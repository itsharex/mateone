use std::sync::Arc;

use base64::engine::general_purpose::STANDARD as B64;
use base64::Engine;
use mateone_ops_platform::{EncryptedFileVault, SecretStore};
use mateone_ssh_core::{
    resolve_dial_order, AuthMethod, HostAssetStore, MicroBatcher, PtySessionManager,
    UpsertHostRequest, DEFAULT_MICRO_BATCH_MS, MAX_BATCH_BYTES,
};

#[test]
fn micro_batcher_burst_ten_thousand_tiny_writes() {
    let mut batcher = MicroBatcher::new(
        "sess-burst".into(),
        "stdout",
        DEFAULT_MICRO_BATCH_MS,
        MAX_BATCH_BYTES,
    );
    let mut batches = Vec::new();
    for _ in 0..10_000 {
        batches.extend(batcher.push(b"x", 0));
    }
    if let Some(last) = batcher.flush(0) {
        batches.push(last);
    }

    assert!(!batches.is_empty());
    let mut total_bytes = 0usize;
    let mut prev_seq = 0u64;
    for b in &batches {
        assert!(b.seq > prev_seq, "seq must be strictly increasing");
        prev_seq = b.seq;
        let raw = B64.decode(b.data_base64.as_bytes()).expect("valid base64");
        assert!(raw.len() <= MAX_BATCH_BYTES, "batch exceeded MAX_BATCH_BYTES");
        total_bytes += raw.len();
    }
    assert_eq!(total_bytes, 10_000);
}

#[tokio::test]
async fn pty_manager_handles_20_concurrent_loopback_sessions_without_leak() {
    let mgr = Arc::new(PtySessionManager::new(DEFAULT_MICRO_BATCH_MS));
    let mut handles = Vec::with_capacity(20);
    for i in 0..20 {
        let m = Arc::clone(&mgr);
        handles.push(tokio::spawn(async move {
            let (meta, mut rx) = m
                .open_loopback_session(&format!("host-{i}"), 100, 30)
                .await;
            m.write(&meta.session_id, b"echo stress-ok\n".to_vec())
                .await
                .expect("write succeeds");
            m.resize(&meta.session_id, 120, 40)
                .await
                .expect("resize succeeds");
            let _ = tokio::time::timeout(std::time::Duration::from_millis(200), rx.recv()).await;
            assert!(m.close(&meta.session_id).await, "close should remove session");
        }));
    }
    for h in handles {
        h.await.expect("task joins cleanly");
    }
    assert!(mgr.list_sessions().await.is_empty(), "expected zero leaked PTY sessions");
}

#[test]
fn jump_chain_four_hops_and_fail_closed_cases() {
    let dir = std::env::temp_dir().join(format!("mateone_jump_stress_{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&dir);
    let secrets: Arc<dyn SecretStore> = Arc::new(EncryptedFileVault::new(
        dir.join("vault.json"),
        "test-jump-secret",
    ));
    let store = HostAssetStore::open_at(dir.join("hosts.json"), secrets);

    let j1 = store
        .upsert(UpsertHostRequest {
            id: Some("j1".into()),
            name: "Jump 1".into(),
            hostname: "10.0.0.1".into(),
            ..Default::default()
        })
        .expect("j1");
    let j2 = store
        .upsert(UpsertHostRequest {
            id: Some("j2".into()),
            name: "Jump 2".into(),
            hostname: "10.0.0.2".into(),
            jump_host_id: Some(j1.id.clone()),
            ..Default::default()
        })
        .expect("j2");
    let j3 = store
        .upsert(UpsertHostRequest {
            id: Some("j3".into()),
            name: "Jump 3".into(),
            hostname: "10.0.0.3".into(),
            jump_host_id: Some(j2.id.clone()),
            ..Default::default()
        })
        .expect("j3");
    let target = store
        .upsert(UpsertHostRequest {
            id: Some("target".into()),
            name: "Target".into(),
            hostname: "10.0.0.4".into(),
            jump_host_id: Some(j3.id.clone()),
            ..Default::default()
        })
        .expect("target");

    let all_hosts = store.list().expect("list hosts");
    let chain = resolve_dial_order(&all_hosts, &target.id).expect("4-hop chain");
    let ids: Vec<&str> = chain.iter().map(|h| h.id.as_str()).collect();
    assert_eq!(ids, vec!["j1", "j2", "j3", "target"]);

    // Missing jump target fails closed both at upsert time and in resolve_dial_order
    assert!(store
        .upsert(UpsertHostRequest {
            id: Some("broken".into()),
            name: "Broken".into(),
            hostname: "10.0.0.9".into(),
            jump_host_id: Some("nonexistent-bastion".into()),
            ..Default::default()
        })
        .is_err());
    let mut dangling_hosts = all_hosts.clone();
    let mut dangling = target.clone();
    dangling.id = "dangling".into();
    dangling.jump_host_id = Some("nonexistent-bastion".into());
    dangling_hosts.push(dangling);
    assert!(resolve_dial_order(&dangling_hosts, "dangling").is_err());

    // Direct cycle rejected at upsert time
    assert!(store
        .upsert(UpsertHostRequest {
            id: Some("j1".into()),
            name: "Jump 1".into(),
            hostname: "10.0.0.1".into(),
            jump_host_id: Some("target".into()),
            ..Default::default()
        })
        .is_err());

    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn host_asset_store_and_encrypted_vault_roundtrip_without_plaintext_leak() {
    let dir = std::env::temp_dir().join(format!("mateone_vault_stress_{}", uuid::Uuid::new_v4()));
    let _ = std::fs::create_dir_all(&dir);
    let hosts_path = dir.join("hosts.json");
    let vault_path = dir.join("vault.json");
    let pw = "UltraSecretPass!2026";

    let secrets: Arc<dyn SecretStore> =
        Arc::new(EncryptedFileVault::new(&vault_path, "master-key-123"));
    let store = HostAssetStore::open_at(&hosts_path, Arc::clone(&secrets));
    let host = store
        .upsert(UpsertHostRequest {
            name: "Prod DB".into(),
            hostname: "db.internal".into(),
            port: Some(2222),
            username: Some("ops".into()),
            auth_method: Some(AuthMethod::Password),
            password_secret: Some(pw.into()),
            ..Default::default()
        })
        .expect("upsert host");
    assert!(host.has_password_secret);

    let hosts_disk = std::fs::read_to_string(&hosts_path).expect("read hosts.json");
    assert!(!hosts_disk.contains(pw), "hosts.json must never contain plaintext password");
    let vault_disk = std::fs::read_to_string(&vault_path).expect("read vault.json");
    assert!(!vault_disk.contains(pw), "vault.json must never contain plaintext password");

    // Reload from disk
    let reloaded_secrets: Arc<dyn SecretStore> =
        Arc::new(EncryptedFileVault::new(&vault_path, "master-key-123"));
    let reloaded = HostAssetStore::open_at(&hosts_path, reloaded_secrets);
    let loaded_pw = reloaded.get_password(&host.id).expect("load password");
    assert_eq!(loaded_pw.as_deref().map(String::as_str), Some(pw));

    assert!(reloaded.delete(&host.id).expect("delete host"));
    assert!(reloaded
        .get_password(&host.id)
        .expect("load after delete")
        .is_none());

    let _ = std::fs::remove_dir_all(&dir);
}
