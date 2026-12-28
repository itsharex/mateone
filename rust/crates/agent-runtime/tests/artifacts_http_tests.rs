use std::sync::Arc;

use axum::body::{to_bytes, Body};
use axum::http::{header, Method, Request, StatusCode};
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::server::{build_router, RuntimeAppState};
use mateone_artifact_engine::blender::{compile_blender_scene, detect_blender_binary, BlenderCompileRequest};
use serde_json::{json, Value};
use tower::ServiceExt;

fn test_app() -> (std::path::PathBuf, RuntimeAppState, axum::Router) {
    let dir = std::env::temp_dir().join(format!(
        "mateone-art-http-{}",
        uuid::Uuid::new_v4().simple()
    ));
    std::fs::create_dir_all(&dir).expect("mkdir");
    let store = Arc::new(LocalWorkspaceStore::open_at(dir.join("store.db")));
    let state = RuntimeAppState::with_local_store(store);
    let app = build_router(state.clone());
    (dir, state, app)
}

#[tokio::test]
async fn sandbox_csp_opaque_origin_and_db_token_isolation() {
    let (dir, state, app) = test_app();

    // 1. Create artifact from data template
    let resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri("/v1/artifacts/from-template")
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from(
                    json!({ "templateId": "data", "title": "QA Dashboard" }).to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(resp.status(), StatusCode::OK);
    let body = to_bytes(resp.into_body(), 4 * 1024 * 1024).await.expect("collect");
    let created: Value = serde_json::from_slice(&body).expect("json");
    let id = created["meta"]["id"].as_str().expect("id").to_string();

    // 2. Serving `/a/<id>/` with Origin: null succeeds with strict sandbox CSP (NO allow-same-origin)
    let page = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(format!("/a/{id}/"))
                .header(header::ORIGIN, "null")
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(page.status(), StatusCode::OK);
    let csp = page
        .headers()
        .get(header::CONTENT_SECURITY_POLICY)
        .and_then(|v| v.to_str().ok())
        .expect("csp");
    assert!(csp.contains("sandbox"));
    assert!(!csp.contains("allow-same-origin"));
    let html = String::from_utf8_lossy(
        &to_bytes(page.into_body(), 4 * 1024 * 1024).await.expect("bytes"),
    )
    .into_owned();
    assert!(html.contains("data-mateone-runtime=\"v1\""));

    // 3. Origin: null MUST remain blocked on management APIs
    let blocked = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri("/v1/artifacts")
                .header(header::ORIGIN, "null")
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(blocked.status(), StatusCode::FORBIDDEN);

    // 4. DB RPC with wrong token is rejected, valid pageToken succeeds
    let bad_db = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri(format!("/a/{id}/_api/db"))
                .header(header::ORIGIN, "null")
                .header(header::CONTENT_TYPE, "text/plain")
                .body(Body::from(
                    json!({ "op": "set", "token": "wrong", "key": "k", "value": 1 }).to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(bad_db.status(), StatusCode::FORBIDDEN);

    let pt = state.artifacts.store.page_token(&id);
    let good_db = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri(format!("/a/{id}/_api/db"))
                .header(header::ORIGIN, "null")
                .header(header::CONTENT_TYPE, "text/plain")
                .body(Body::from(
                    json!({ "op": "set", "token": pt, "key": "k", "value": 42 }).to_string(),
                ))
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(good_db.status(), StatusCode::OK);

    // 5. Create share link, fetch bundle, and confirm read-only share serves with no pageToken
    let share_resp = app
        .clone()
        .oneshot(
            Request::builder()
                .method(Method::POST)
                .uri(format!("/v1/artifacts/{id}/share"))
                .header(header::CONTENT_TYPE, "application/json")
                .body(Body::from("{}"))
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(share_resp.status(), StatusCode::OK);
    let share_val: Value = serde_json::from_slice(
        &to_bytes(share_resp.into_body(), 4 * 1024 * 1024).await.expect("b"),
    )
    .expect("json");
    let tok = share_val["share"]["token"].as_str().expect("token");

    let shared_page = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(format!("/s/{tok}/"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(shared_page.status(), StatusCode::OK);
    let shared_html = String::from_utf8_lossy(
        &to_bytes(shared_page.into_body(), 4 * 1024 * 1024).await.expect("b"),
    )
    .into_owned();
    assert!(shared_html.contains("\"readOnly\":true"));
    assert!(!shared_html.contains(&pt));

    let _ = std::fs::remove_dir_all(dir);
}

#[tokio::test]
async fn real_blender_compiles_pavilion_to_glb_if_installed() {
    if detect_blender_binary().is_none() {
        eprintln!("Blender not installed on this runner; skipping live compile test");
        return;
    }
    let (dir, state, app) = test_app();
    let res = compile_blender_scene(
        &state.artifacts.store,
        BlenderCompileRequest {
            artifact_id: None,
            title: Some("QA Classical Pavilion".into()),
            description: None,
            preset: Some("architectural_pavilion".into()),
            script: None,
            lighting: Some("sunset".into()),
            render_preview: false,
            preview_width: None,
            preview_height: None,
            timeout_secs: Some(60),
            label: Some("Live Blender test".into()),
            agent: Some("test".into()),
        },
        "http://127.0.0.1:8082",
    )
    .await
    .expect("blender compile should succeed");

    assert!(res.used_blender);
    assert!(res.manifest.mesh_count >= 6);
    let glb_id = res.manifest.glb_asset_id.expect("glb asset id");
    assert!(res.manifest.blend_asset_id.is_some());

    // Verify /_blob/<glb_id> serves valid glTF binary bytes
    let blob = app
        .oneshot(
            Request::builder()
                .method(Method::GET)
                .uri(format!("/_blob/{glb_id}"))
                .body(Body::empty())
                .expect("req"),
        )
        .await
        .expect("resp");
    assert_eq!(blob.status(), StatusCode::OK);
    let glb_bytes = to_bytes(blob.into_body(), 32 * 1024 * 1024).await.expect("b");
    assert!(glb_bytes.len() > 1024);
    assert_eq!(&glb_bytes[..4], b"glTF");

    let _ = std::fs::remove_dir_all(dir);
}
