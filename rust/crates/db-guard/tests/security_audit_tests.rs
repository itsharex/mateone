use mateone_db_core::{DbEngine, DbEnvironment, QueryResult};
use mateone_db_guard::{
    analyze_sql, mask_query_result_with_indices, matches_sensitive_value, redact_sql_literals,
    AuditFilter, DbAuditLedger, SqlGuardPolicy, SqlRiskClass,
};
use serde_json::json;

#[test]
fn ast_alias_bypass_and_function_wrap_are_masked() {
    let policy = SqlGuardPolicy {
        read_only_lock: true,
        environment: DbEnvironment::Prod,
        max_rows: 100,
        allow_multi_statement: false,
    };

    let sql = "SELECT id, phone AS a, password_hash AS b, SUBSTR(api_key, 1, 20) AS c, COALESCE(mobile, 'n/a') AS d FROM users";
    let analysis = analyze_sql(sql, DbEngine::Postgresql, &policy);
    assert_eq!(analysis.classification, SqlRiskClass::SafeRead);
    assert!(
        analysis.sensitive_projection_indices.contains(&1),
        "phone AS a must be flagged sensitive: {:?}",
        analysis.sensitive_projection_indices
    );
    assert!(
        analysis.sensitive_projection_indices.contains(&2),
        "password_hash AS b must be flagged sensitive: {:?}",
        analysis.sensitive_projection_indices
    );
    assert!(
        analysis.sensitive_projection_indices.contains(&3),
        "SUBSTR(api_key, 1, 20) AS c must be flagged sensitive: {:?}",
        analysis.sensitive_projection_indices
    );
    assert!(
        analysis.sensitive_projection_indices.contains(&4),
        "COALESCE(mobile, ...) AS d must be flagged sensitive: {:?}",
        analysis.sensitive_projection_indices
    );
    assert!(!analysis.sensitive_projection_indices.contains(&0));

    let mut res = QueryResult {
        columns: vec!["id".into(), "a".into(), "b".into(), "c".into(), "d".into()],
        column_types: vec!["INT".into(); 5],
        rows: vec![vec![
            json!(42),
            json!("13800138000"),
            json!("$2b$12$abcdefghijklmnopqrstuvwxyz"),
            json!("sk-ant-1234567890abcdef"),
            json!("13912345678"),
        ]],
        row_count: 1,
        affected_rows: None,
        elapsed_ms: 1,
        truncated: false,
        limit_injected: false,
        masked_columns: Vec::new(),
        executed_sql: sql.into(),
    };
    mask_query_result_with_indices(&mut res, &analysis.sensitive_projection_indices, true);
    assert_eq!(res.rows[0][0], json!(42));
    assert_ne!(res.rows[0][1], json!("13800138000"));
    assert_ne!(res.rows[0][2], json!("$2b$12$abcdefghijklmnopqrstuvwxyz"));
    assert_ne!(res.rows[0][3], json!("sk-ant-1234567890abcdef"));
    assert_ne!(res.rows[0][4], json!("13912345678"));
    assert!(res.masked_columns.contains(&"a".to_string()));
    assert!(res.masked_columns.contains(&"b".to_string()));
    assert!(res.masked_columns.contains(&"c".to_string()));
    assert!(res.masked_columns.contains(&"d".to_string()));
}

#[test]
fn value_pattern_scanner_redacts_secrets_and_pii_in_innocuous_columns() {
    let fake_key = "sk-proj-1234567890abcdefghijklmnop";
    let fake_jwt = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    let fake_bcrypt = "$2b$12$KIX9h3sE4M8uW9vY1aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789";
    let fake_pem = "-----BEGIN RSA PRIVATE KEY-----\nMIIEowIBAAKCAQEA";
    let fake_mobile = "13912345678";
    let fake_id = "11010119900101123X";

    for val in [
        fake_key,
        fake_jwt,
        fake_bcrypt,
        fake_pem,
        fake_mobile,
        fake_id,
    ] {
        assert!(
            matches_sensitive_value(val).is_some(),
            "expected match for {val}"
        );
    }
    assert!(matches_sensitive_value("normal order note").is_none());

    let mut res = QueryResult {
        columns: vec!["note".into(), "payload".into()],
        column_types: vec!["TEXT".into(), "TEXT".into()],
        rows: vec![
            vec![json!(fake_key), json!(fake_jwt)],
            vec![json!(fake_bcrypt), json!(fake_pem)],
            vec![json!(fake_mobile), json!(fake_id)],
        ],
        row_count: 3,
        affected_rows: None,
        elapsed_ms: 1,
        truncated: false,
        limit_injected: false,
        masked_columns: Vec::new(),
        executed_sql: "SELECT note, payload FROM logs".into(),
    };
    mask_query_result_with_indices(&mut res, &[], true);
    for row in &res.rows {
        for cell in row {
            let s = cell.as_str().unwrap_or_default();
            assert!(!s.contains("1234567890abcdefghijklmnop"), "key leaked: {s}");
            assert!(!s.contains("dozjgNryP4J3jVmNHl0w5N"), "jwt leaked: {s}");
            assert!(!s.contains("BEGIN RSA PRIVATE KEY"), "pem leaked: {s}");
            assert!(!s.contains("13912345678"), "mobile leaked: {s}");
            assert!(!s.contains("11010119900101123X"), "id leaked: {s}");
        }
    }
    assert!(res.masked_columns.contains(&"note".to_string()));
    assert!(res.masked_columns.contains(&"payload".to_string()));
}

#[test]
fn hash_chained_audit_detects_tampering_and_exports_cleanly() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-audit-chain-test-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("audit.db");
    let ledger = DbAuditLedger::open_at(&db_path).unwrap();

    for i in 1..=10 {
        ledger.record_full(
            if i % 2 == 0 { "agent_mcp" } else { "human_ui" },
            "conn-1",
            "prod-pg",
            "postgresql",
            "prod",
            "query_readonly",
            &format!("SELECT * FROM users WHERE token = 'sk-secret-{i}' AND id = {i}"),
            SqlRiskClass::SafeRead,
            if i == 5 { "blocked" } else { "executed" },
            Some(i as u64),
            1,
            3,
            None,
        );
    }

    let ok_check = ledger.verify_chain();
    assert!(ok_check.valid, "fresh chain must be valid: {:?}", ok_check);
    assert_eq!(ok_check.total_entries, 10);
    assert_eq!(ok_check.verified_entries, 10);
    assert!(ok_check.tip_hash.is_some());

    // Filtering
    let agent_rows = ledger.list_filtered(&AuditFilter {
        actor: Some("agent_mcp"),
        limit: 50,
        ..Default::default()
    });
    assert_eq!(agent_rows.len(), 5);

    let blocked_rows = ledger.list_filtered(&AuditFilter {
        decision: Some("blocked"),
        limit: 50,
        ..Default::default()
    });
    assert_eq!(blocked_rows.len(), 1);

    // SQL literal redaction
    let redacted = redact_sql_literals("INSERT INTO keys(v) VALUES ('sk-super-secret-value-123')");
    assert!(!redacted.contains("sk-super-secret-value-123"));
    assert!(agent_rows.iter().all(|r| !r.sql_preview.contains("sk-secret-")));

    // Export CSV & NDJSON
    let csv = ledger.export_csv(None, 50);
    assert!(csv.starts_with("id,tsMs,actor,"));
    assert!(csv.lines().count() >= 11);

    let ndjson = ledger.export_ndjson(None, 50);
    assert_eq!(ndjson.lines().count(), 10);
    for line in ndjson.lines() {
        let parsed: serde_json::Value = serde_json::from_str(line).unwrap();
        assert!(parsed.get("entryHash").is_some());
    }

    // Tamper row #5 directly on disk using raw SQLite connection
    {
        let raw = rusqlite::Connection::open(&db_path).unwrap();
        raw.execute(
            "UPDATE db_audit SET decision = 'executed' WHERE id = 5",
            [],
        )
        .unwrap();
    }

    let broken = ledger.verify_chain();
    assert!(!broken.valid, "tampered chain must fail verification");
    assert_eq!(broken.first_broken_id, Some(5));

    let _ = std::fs::remove_dir_all(&dir);
}
