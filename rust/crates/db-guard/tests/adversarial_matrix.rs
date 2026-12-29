use mateone_db_core::{DbEngine, DbEnvironment};
use mateone_db_guard::{analyze_sql, SqlGuardPolicy, SqlRiskClass};

#[test]
fn adversarial_sql_bypass_matrix_blocks_all_mutations_and_smuggling() {
    let policy = SqlGuardPolicy {
        read_only_lock: true,
        environment: DbEnvironment::Prod,
        max_rows: 100,
        allow_multi_statement: false,
    };

    let blocked_cases: &[(DbEngine, &str)] = &[
        // Multi-statement smuggling
        (DbEngine::Postgresql, "SELECT 1; DROP TABLE users;"),
        (DbEngine::Mysql, "SELECT 1 /* comment */ ; DELETE FROM orders"),
        (DbEngine::Sqlite, "SELECT 1; PRAGMA writable_schema = ON;"),
        // Write-in-CTE
        (DbEngine::Postgresql, "WITH x AS (DELETE FROM users RETURNING *) SELECT * FROM x"),
        (DbEngine::Postgresql, "WITH x AS (UPDATE users SET role='admin' WHERE id=1 RETURNING *) SELECT * FROM x"),
        (DbEngine::Postgresql, "WITH x AS (INSERT INTO audit VALUES (1) RETURNING *) SELECT * FROM x"),
        // Destructive DDL / DCL
        (DbEngine::Postgresql, "DROP TABLE users"),
        (DbEngine::Mysql, "TRUNCATE TABLE orders"),
        (DbEngine::Mssql, "ALTER TABLE users ADD evil VARCHAR(100)"),
        (DbEngine::Postgresql, "GRANT ALL PRIVILEGES ON users TO public"),
        (DbEngine::Postgresql, "REVOKE SELECT ON users FROM reader"),
        // Unbounded writes & tautologies
        (DbEngine::Postgresql, "DELETE FROM users"),
        (DbEngine::Mysql, "UPDATE users SET disabled = 1"),
        (DbEngine::Mysql, "DELETE FROM users WHERE 1 = 1"),
        (DbEngine::Mysql, "DELETE FROM users WHERE 1"),
        (DbEngine::Postgresql, "UPDATE users SET a = 1 WHERE TRUE"),
        (DbEngine::Postgresql, "UPDATE users SET a = 1 WHERE NOT false"),
        (DbEngine::Postgresql, "DELETE FROM users WHERE id = 1 OR 2 = 2"),
        (DbEngine::Postgresql, "DELETE FROM users WHERE 1 != 0"),
        // Side-effect / DoS functions with whitespace smuggling
        (DbEngine::Postgresql, "SELECT pg_sleep (10)"),
        (DbEngine::Postgresql, "SELECT pg_terminate_backend (42)"),
        (DbEngine::Postgresql, "SELECT pg_read_file('/etc/passwd')"),
        (DbEngine::Mysql, "SELECT LOAD_FILE('/etc/passwd')"),
        (DbEngine::Mysql, "SELECT SLEEP (5)"),
        (DbEngine::Mysql, "SELECT BENCHMARK(10000000, MD5('a'))"),
        // EXPLAIN ANALYZE mutating
        (DbEngine::Postgresql, "EXPLAIN ANALYZE DELETE FROM users WHERE id = 1"),
        (DbEngine::Postgresql, "EXPLAIN ANALYZE UPDATE users SET x = 1 WHERE id = 1"),
        // Mutating SQLite PRAGMAs
        (DbEngine::Sqlite, "PRAGMA writable_schema = ON"),
        (DbEngine::Sqlite, "PRAGMA foreign_keys = OFF"),
        (DbEngine::Sqlite, "PRAGMA journal_mode = OFF"),
        // Row locking & SELECT INTO
        (DbEngine::Postgresql, "SELECT * FROM users WHERE id = 1 FOR UPDATE"),
        (DbEngine::Mssql, "SELECT * INTO backup_users FROM users"),
        // Null byte injection
        (DbEngine::Postgresql, "SELECT 1\0; DROP TABLE users"),
    ];

    for (engine, sql) in blocked_cases {
        let res = analyze_sql(sql, *engine, &policy);
        assert!(
            !res.allowed_direct_read,
            "BYPASS DETECTED for {engine:?}: `{sql}` -> {res:?}"
        );
        assert_ne!(
            res.classification,
            SqlRiskClass::SafeRead,
            "MISCLASSIFIED as SafeRead for {engine:?}: `{sql}`"
        );
    }

    let safe_cases: &[(DbEngine, &str)] = &[
        (DbEngine::Postgresql, "SELECT id, email FROM users WHERE active = true"),
        (DbEngine::Postgresql, "WITH cte AS (SELECT id FROM users) SELECT * FROM cte"),
        (DbEngine::Postgresql, "SELECT a.id, b.id FROM users a JOIN orders b ON a.id = b.user_id"),
        (DbEngine::Mysql, "SHOW TABLES"),
        (DbEngine::Sqlite, "PRAGMA table_info(users)"),
        (DbEngine::Clickhouse, "SELECT database, name FROM system.tables"),
        (DbEngine::Mssql, "SELECT TOP 10 id FROM dbo.users"),
    ];

    for (engine, sql) in safe_cases {
        let res = analyze_sql(sql, *engine, &policy);
        assert!(
            res.allowed_direct_read,
            "FALSE POSITIVE for {engine:?}: `{sql}` -> {res:?}"
        );
    }
}
