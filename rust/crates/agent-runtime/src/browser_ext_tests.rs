use super::*;
use tokio::sync::mpsc;

const SAMPLE_EXT_ID: &str = "abcdefghijklmnopabcdefghijklmnop";

#[tokio::test]
async fn pairing_rate_limits_hashes_tokens_and_verifies_origin() {
    let (mgr, dir) = make_browser_ext_manager_for_test();
    let origin = format!("chrome-extension://{SAMPLE_EXT_ID}");
    let code_view = mgr.ensure_pair_code().await;

    let paired = mgr
        .pair_client(&code_view.code, SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", Some("Work"), None)
        .await
        .expect("valid pair");
    assert!(paired.ok);

    let raw_disk = std::fs::read_to_string(dir.join("browser-ext-state.json")).unwrap();
    assert!(!raw_disk.contains(&paired.session_token));

    assert!(matches!(
        mgr.pair_client(&code_view.code, SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
            .await,
        Err(PairError::InvalidCode)
    ));

    assert!(mgr.authenticate_ws(&paired.client_id, &paired.session_token, Some(&origin)).await.is_ok());
    assert!(mgr.authenticate_ws(&paired.client_id, "wrong-token", Some(&origin)).await.is_err());
    assert!(mgr
        .authenticate_ws(
            &paired.client_id,
            &paired.session_token,
            Some("chrome-extension://pppppppppppppppppppppppppppppppp")
        )
        .await
        .is_err());

    for _ in 0..7 {
        let _ = mgr
            .pair_client("000000", SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
            .await;
    }
    assert!(matches!(
        mgr.pair_client("000000", SAMPLE_EXT_ID, &origin, "chrome", "0.3.1", None, None)
            .await,
        Err(PairError::RateLimited)
    ));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn dispatch_roundtrip_and_pause_kill_switch() {
    let (mgr, dir) = make_browser_ext_manager_for_test();
    let origin = format!("chrome-extension://{SAMPLE_EXT_ID}");
    let code = mgr.ensure_pair_code().await.code;
    let paired = mgr
        .pair_client(&code, SAMPLE_EXT_ID, &origin, "edge", "0.3.1", None, None)
        .await
        .unwrap();

    let (tx, mut rx) = mpsc::unbounded_channel::<String>();
    let (shutdown_tx, _shutdown_rx) = oneshot::channel();
    mgr.register_live_conn(
        paired.client_id.clone(),
        LiveExtensionConn {
            conn_id: "c1".to_string(),
            sender: tx,
            shutdown_tx: Some(shutdown_tx),
            boot_id: Some("b1".to_string()),
            version: "0.3.1".to_string(),
            browser: "edge".to_string(),
            profile_label: paired.profile_label.clone(),
            paused: false,
            agent_tab_count: 1,
            last_seen: Instant::now(),
            last_seen_at: Utc::now(),
        },
    )
    .await;

    let mgr_responder = Arc::clone(&mgr);
    let responder = tokio::spawn(async move {
        let raw = rx.recv().await.expect("receive job");
        let msg: Value = serde_json::from_str(&raw).unwrap();
        let job_id = msg["id"].as_str().unwrap().to_string();
        mgr_responder
            .resolve_job_result(
                &job_id,
                json!({ "ok": true, "tabs": [{ "id": 7, "title": "Docs", "url": "https://docs.example.com?token=secret" }] }),
            )
            .await;
    });

    let result = mgr
        .dispatch_action(None, "tabs", json!({}), 5_000)
        .await
        .expect("dispatch ok");
    responder.await.unwrap();
    assert_eq!(result["ok"], true);
    assert_eq!(result["tabs"][0]["url"], "https://docs.example.com?token=[REDACTED]");

    mgr.update_live_state(&paired.client_id, "c1", None, None, None, None, Some(true), None)
        .await;
    assert!(matches!(
        mgr.dispatch_action(None, "click", json!({ "selector": "button" }), 5_000)
            .await,
        Err(DispatchError::Paused(_))
    ));

    let _ = std::fs::remove_dir_all(&dir);
}

#[tokio::test]
async fn clip_ring_buffer_redacts_url_and_caps_at_thirty() {
    let (mgr, dir) = make_browser_ext_manager_for_test();
    assert!(mgr
        .add_clip("c1", "summarize", "file:///etc/passwd", "Bad", "", "")
        .await
        .is_err());

    for i in 0..35 {
        let clip = mgr
            .add_clip(
                "c1",
                "summarize",
                &format!("https://example.com/p/{i}?token=sec{i}"),
                &format!("Page {i}"),
                "hello",
                "body",
            )
            .await
            .unwrap();
        assert!(clip.url.contains("token=[REDACTED]"));
    }
    let all = mgr.list_clips().await;
    assert_eq!(all.len(), MAX_CLIPS);
    assert_eq!(all[0].title, "Page 34");
    assert!(mgr.delete_clip(&all[0].id).await);
    assert_eq!(mgr.list_clips().await.len(), MAX_CLIPS - 1);

    let _ = std::fs::remove_dir_all(&dir);
}
