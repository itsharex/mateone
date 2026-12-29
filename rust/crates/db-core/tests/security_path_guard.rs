use mateone_db_core::drivers::sqlite::{validate_sqlite_path, SqliteDriver};

#[test]
fn rejects_sensitive_vault_and_browser_credential_sqlite_paths() {
    let blocked_paths = [
        "/Users/alice/.mateone/db/audit.db",
        "/Users/alice/.mateone/db/connections.json",
        "/Users/alice/.mateone/ssh/audit.db",
        "/Users/alice/.mateone/ssh/hosts.json",
        "/Users/alice/Library/Keychains/login.keychain-db",
        "/Users/alice/Library/Application Support/Google/Chrome/Default/Login Data",
        "/Users/alice/Library/Application Support/Google/Chrome/Default/Cookies",
        "/Users/alice/Library/Application Support/Google/Chrome/Default/Web Data",
        "/Users/alice/Library/Application Support/Firefox/Profiles/abc/key4.db",
        "/Users/alice/Library/Application Support/Firefox/Profiles/abc/logins.json",
        "/Users/alice/Library/Application Support/Firefox/Profiles/abc/cert9.db",
        "/etc/passwd",
        "/etc/shadow",
        "C:\\Windows\\System32\\config\\SAM",
        "C:\\Windows\\NTDS\\NTDS.dit",
    ];

    for p in blocked_paths {
        assert!(
            validate_sqlite_path(p).is_err(),
            "expected blocked sensitive path: {p}"
        );
        assert!(
            SqliteDriver::new(p.to_string(), true).is_err(),
            "expected SqliteDriver::new to reject: {p}"
        );
    }
}

#[test]
fn allows_normal_workspace_sqlite_path() {
    let dir = std::env::temp_dir().join(format!(
        "mateone-sqlite-path-ok-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap()
            .as_nanos()
    ));
    std::fs::create_dir_all(&dir).unwrap();
    let ok_path = dir.join("app_data.sqlite");
    let ok_str = ok_path.to_string_lossy().into_owned();
    assert!(validate_sqlite_path(&ok_str).is_ok());
    assert!(SqliteDriver::new(ok_str, true).is_ok());
    let _ = std::fs::remove_dir_all(&dir);
}
