use std::collections::BTreeMap;

use base64::Engine;
use mateone_artifact_engine::security::{
    check_case_collisions, clean_rel_path, derive_page_token, derive_shell_token,
    extract_html_title, is_valid_id, sanitize_svg, strip_to_shared_caps, validate_asset_upload,
};
use mateone_artifact_engine::{
    artifact_templates, render_template_files, verify_html_and_files, ArtifactCapabilities,
    ArtifactKind, ArtifactListFilter, ArtifactStore, AssetUploadInput, CommentAnchor,
    CreateCommentRequest, DbBatchOp, DbQueryRequest, FileInput, PublishRequest,
    ReplyCommentRequest, SearchReplaceEdit, ShareBundle, ShareBundleFile,
};
use serde_json::json;

fn temp_store(tag: &str) -> (std::path::PathBuf, ArtifactStore) {
    let dir = std::env::temp_dir().join(format!(
        "mateone-artifact-test-{tag}-{}",
        uuid_lite()
    ));
    let _ = std::fs::remove_dir_all(&dir);
    let store = ArtifactStore::open(&dir).expect("open temp store");
    (dir, store)
}

fn uuid_lite() -> String {
    mateone_artifact_engine::security::new_short_hex(8)
}

#[test]
fn publish_versioning_and_hardlink_carry() {
    let (dir, store) = temp_store("pub");
    let mut files = BTreeMap::new();
    files.insert(
        "styles.css".into(),
        FileInput::Text {
            content: "body { color: teal; }".into(),
            content_type: None,
        },
    );
    let r1 = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><html><head><title>Demo App</title><link rel=\"stylesheet\" href=\"styles.css\"></head><body><h1>V1</h1></body></html>".into()),
                files,
                agent: Some("tester".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("publish v1");
    assert!(is_valid_id(&r1.meta.id));
    assert_eq!(r1.meta.title, "Demo App");
    assert_eq!(r1.version.version, 1);
    assert_eq!(r1.audit.score, 100);

    // Publish v2 updating only index.html — styles.css should carry forward.
    let r2 = store
        .publish(
            PublishRequest {
                id: Some(r1.meta.id.clone()),
                base_version: Some(1),
                html: Some("<!doctype html><html><head><title>Demo App</title><link rel=\"stylesheet\" href=\"styles.css\"></head><body><h1>V2</h1></body></html>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("publish v2");
    assert_eq!(r2.version.version, 2);
    let (css, _) = store
        .read_file(&r1.meta.id, Some(2), "styles.css")
        .expect("carried css");
    assert_eq!(String::from_utf8_lossy(&css), "body { color: teal; }");

    // Optimistic conflict rejected.
    let err = store.publish(
        PublishRequest {
            id: Some(r1.meta.id.clone()),
            base_version: Some(1),
            html: Some("<!doctype html><html></html>".into()),
            ..Default::default()
        },
        "http://127.0.0.1:8082",
    );
    assert!(matches!(
        err,
        Err(mateone_artifact_engine::ArtifactEngineError::Conflict {
            expected: 1,
            actual: 2
        })
    ));

    // Delete carried file in v3.
    let mut del_files = BTreeMap::new();
    del_files.insert("styles.css".into(), FileInput::Delete);
    let r3 = store
        .publish(
            PublishRequest {
                id: Some(r1.meta.id.clone()),
                files: del_files,
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("publish v3");
    assert_eq!(r3.version.version, 3);
    assert!(store.read_file(&r1.meta.id, Some(3), "styles.css").is_err());

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn search_replace_edits_and_if_match() {
    let (dir, store) = temp_store("edits");
    let r1 = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><html><head><title>Counter</title></head><body><div>alpha</div></body></html>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("v1");
    let sha = r1.version.files[0].sha256.clone();

    let mut if_match = BTreeMap::new();
    if_match.insert("index.html".into(), Some(sha));
    let r2 = store
        .publish(
            PublishRequest {
                id: Some(r1.meta.id.clone()),
                if_match,
                edits: vec![SearchReplaceEdit {
                    path: "index.html".into(),
                    old_text: "alpha".into(),
                    new_text: "omega".into(),
                    replace_all: false,
                }],
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("v2");
    let (bytes, _) = store.read_file(&r1.meta.id, Some(r2.version.version), "index.html").expect("read v2");
    assert!(String::from_utf8_lossy(&bytes).contains("omega"));

    let mut bad_match = BTreeMap::new();
    bad_match.insert("index.html".into(), Some("0000".into()));
    let err = store.publish(
        PublishRequest {
            id: Some(r1.meta.id.clone()),
            if_match: bad_match,
            html: Some("<!doctype html><html></html>".into()),
            ..Default::default()
        },
        "http://127.0.0.1:8082",
    );
    assert!(matches!(
        err,
        Err(mateone_artifact_engine::ArtifactEngineError::FileConflict { .. })
    ));

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn path_traversal_and_case_collisions_blocked() {
    assert!(clean_rel_path("../secret.txt", false).is_err());
    assert!(clean_rel_path("a\\b.js", false).is_err());
    assert!(clean_rel_path("C:boot.ini", false).is_err());
    assert!(clean_rel_path("/etc/passwd", false).is_err());
    assert!(clean_rel_path("_api/db", false).is_err());
    assert!(clean_rel_path("_blob/abc", false).is_err());
    assert!(clean_rel_path("index.html", false).is_err());
    assert_eq!(clean_rel_path("./assets/app.js", false).unwrap(), "assets/app.js");

    assert!(check_case_collisions(["data.json", "DATA.json"]).is_err());
    assert!(check_case_collisions(["a.js", "b.js"]).is_ok());

    let (dir, store) = temp_store("case");
    let mut f1 = BTreeMap::new();
    f1.insert("data.json".into(), FileInput::Text { content: "{}".into(), content_type: None });
    let r1 = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><html><title>Case</title></html>".into()),
                files: f1,
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("v1");
    let mut f2 = BTreeMap::new();
    f2.insert("DATA.json".into(), FileInput::Text { content: "{}".into(), content_type: None });
    assert!(store
        .publish(
            PublishRequest {
                id: Some(r1.meta.id),
                files: f2,
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .is_err());
    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn token_separation_and_svg_sanitization() {
    let secret = [7u8; 32];
    let id = "abcdefghijklmnopqrstuvwxyz";
    let pt = derive_page_token(&secret, id);
    let st = derive_shell_token(&secret, id);
    assert_ne!(pt, st);
    assert_eq!(pt.len(), 40);

    let dirty = r#"<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"><script>evil()</script><style>body{}</style><foreignObject><div>hi</div></foreignObject><a href="javascript:alert(2)"><rect width="10" height="10"/></a><use href="https://evil.com/x.svg#a"/></svg>"#;
    let clean = sanitize_svg(dirty).expect("sanitize");
    assert!(!clean.to_ascii_lowercase().contains("<script"));
    assert!(!clean.to_ascii_lowercase().contains("<style"));
    assert!(!clean.to_ascii_lowercase().contains("foreignobject"));
    assert!(!clean.to_ascii_lowercase().contains("onload"));
    assert!(!clean.to_ascii_lowercase().contains("javascript:"));
    assert!(!clean.contains("evil.com"));
    assert!(clean.contains("<rect"));

    assert!(validate_asset_upload("evil.png", Some("image/png"), b"<!doctype html><script>x</script>").is_err());
    assert!(validate_asset_upload("bad.glb", Some("model/gltf-binary"), b"NOTGLB1234").is_err());
    assert!(validate_asset_upload("ok.glb", Some("model/gltf-binary"), b"glTF\x02\x00\x00\x00").is_ok());
}

#[test]
fn diff_rollback_and_monotonic_listing() {
    let (dir, store) = temp_store("diff");
    let r1 = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><html><title>First</title><body>line1\nline2\nline3</body></html>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("r1");
    let r2 = store
        .publish(
            PublishRequest {
                title: Some("Second".into()),
                html: Some("<!doctype html><html><title>Second</title></html>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("r2");
    let listed = store.list(&ArtifactListFilter::default(), "http://127.0.0.1:8082").expect("list");
    assert_eq!(listed[0].meta.id, r2.meta.id);
    assert!(listed[0].meta.updated_at_ms > listed[1].meta.updated_at_ms);

    let v2 = store
        .publish(
            PublishRequest {
                id: Some(r1.meta.id.clone()),
                html: Some("<!doctype html><html><title>First</title><body>line1\nline2_changed\nline3\nline4</body></html>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("v2");
    assert_eq!(v2.version.version, 2);

    let diff = store.diff_versions(&r1.meta.id, 1, 2).expect("diff");
    assert_eq!(diff.files.len(), 1);
    assert_eq!(diff.files[0].status, "modified");
    assert!(diff.total_added >= 1 && diff.total_removed >= 1);

    let rb = store.rollback(&r1.meta.id, 1, "http://127.0.0.1:8082").expect("rollback");
    assert_eq!(rb.version.version, 3);
    assert_eq!(rb.version.restored_from, Some(1));
    let (restored, _) = store.read_file(&r1.meta.id, Some(3), "index.html").expect("read rb");
    assert!(String::from_utf8_lossy(&restored).contains("line2\nline3"));

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn db_crud_patch_delete_sentinel_and_optimistic_lock() {
    let (dir, store) = temp_store("db");
    let r = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><title>DB</title>".into()),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("pub");
    let id = &r.meta.id;

    let w1 = store
        .db
        .set(id, "cfg/app", json!({"theme":"dark","nested":{"a":1,"b":2}}), None)
        .expect("set");
    assert_eq!(w1.version, 1);

    // __delete__ rejected inside set
    assert!(store.db.set(id, "bad", json!({"x":{"__delete__":true}}), None).is_err());

    // Deep delete sentinel works inside update
    let w2 = store
        .db
        .update(id, "cfg/app", json!({"nested":{"b":{"__delete__":true},"c":3}}), Some(1))
        .expect("update");
    assert_eq!(w2.version, 2);
    let doc = store.db.get(id, "cfg/app").expect("get").expect("present");
    assert_eq!(doc.value, json!({"theme":"dark","nested":{"a":1,"c":3}}));

    // Stale if_version fails
    assert!(store.db.update(id, "cfg/app", json!({"k":1}), Some(1)).is_err());

    // Batch + query pagination
    store
        .db
        .batch(
            id,
            vec![
                DbBatchOp::Set { key: "item/1".into(), value: json!(1), if_version: None },
                DbBatchOp::Set { key: "item/2".into(), value: json!(2), if_version: None },
                DbBatchOp::Set { key: "item/3".into(), value: json!(3), if_version: None },
            ],
        )
        .expect("batch");
    let page1 = store
        .db
        .query(id, &DbQueryRequest { prefix: Some("item/".into()), limit: Some(2), cursor: None })
        .expect("q1");
    assert_eq!(page1.docs.len(), 2);
    assert_eq!(page1.total, 3);
    assert!(page1.next_cursor.is_some());

    let page2 = store
        .db
        .query(id, &DbQueryRequest { prefix: Some("item/".into()), limit: Some(2), cursor: page1.next_cursor })
        .expect("q2");
    assert_eq!(page2.docs.len(), 1);
    assert!(page2.next_cursor.is_none());

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn assets_comments_3d_anchors_and_bundle_export() {
    let (dir, store) = temp_store("assets_cmt");
    let mut files = BTreeMap::new();
    files.insert(
        "app.js".into(),
        FileInput::Text {
            content: "console.log('ok');".into(),
            content_type: None,
        },
    );
    let r = store
        .publish(
            PublishRequest {
                html: Some("<!doctype html><html><head><title>3D Studio</title></head><body><script src=\"app.js\"></script></body></html>".into()),
                files,
                kind: Some(ArtifactKind::Blender),
                ..Default::default()
            },
            "http://127.0.0.1:8082",
        )
        .expect("pub");
    let id = &r.meta.id;

    // Upload GLB asset
    let asset = store
        .assets
        .upload(
            id,
            AssetUploadInput {
                filename: "pavilion.glb".into(),
                content_type: Some("model/gltf-binary".into()),
                bytes: b"glTF\x02\x00\x00\x00\x10\x00\x00\x00".to_vec(),
            },
        )
        .expect("upload glb");
    let (resolved_id, ct, path) = store.assets.resolve_blob(&asset.id).expect("resolve");
    assert_eq!(resolved_id, *id);
    assert_eq!(ct, "model/gltf-binary");
    assert!(path.is_file());

    // 3D spatial anchor comment
    let parsed_anchor: CommentAnchor = serde_json::from_value(json!({
        "type": "spatial3d",
        "meshName": "Pavilion_UpperRoof",
        "position": [0.2, 4.9, 0.3],
        "normal": [0.0, 1.0, 0.0],
        "cameraPos": [6.0, 5.0, 6.0],
        "cameraTarget": [0.0, 4.5, 0.0],
        "label": "Upper Roof"
    }))
    .expect("camelCase spatial3d anchor should deserialize cleanly");

    let t = store
        .comments
        .create(
            id,
            CreateCommentRequest {
                version: 1,
                body: "Increase roof tile glossiness".into(),
                author: "Reviewer".into(),
                author_kind: "owner".into(),
                anchor: Some(parsed_anchor),
            },
        )
        .expect("create comment");
    let views_v1 = store.comments.list(id, 1).expect("list v1");
    assert!(views_v1[0].here);
    let views_v2 = store.comments.list(id, 2).expect("list v2");
    assert!(!views_v2[0].here);
    assert_eq!(views_v2[0].home_version, 1);

    // Reply resolving in v2 brings thread visibility to v2
    store
        .comments
        .reply(
            id,
            &t.id,
            ReplyCommentRequest {
                body: "Updated roughness to 0.18".into(),
                author: "Agent".into(),
                author_kind: "agent".into(),
                resolved_in_version: Some(2),
            },
        )
        .expect("reply");
    let views_v2_after = store.comments.list(id, 2).expect("list v2 after");
    assert!(views_v2_after[0].here);

    // Standalone HTML inlines app.js
    let (_, standalone) = store.export_standalone_html(id, None).expect("standalone");
    assert!(standalone.contains("console.log('ok');"));

    // ZIP starts with PK local file header magic
    let (_, zip_bytes) = store.export_zip(id, None).expect("zip");
    assert_eq!(&zip_bytes[..4], &[0x50, 0x4b, 0x03, 0x04]);

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn share_import_strips_dangerous_capabilities() {
    let mut caps_map = BTreeMap::new();
    caps_map.insert("db".into(), json!({}));
    caps_map.insert("files".into(), json!({"project": "/etc"}));
    caps_map.insert("mcp".into(), json!({"servers": []}));
    caps_map.insert("desktop".into(), json!({}));
    caps_map.insert("sample".into(), json!({}));
    caps_map.insert("downloads".into(), json!({}));
    let dirty_caps = ArtifactCapabilities(caps_map);
    let safe = strip_to_shared_caps(&dirty_caps);
    assert!(safe.has("db"));
    assert!(safe.has("downloads"));
    assert!(!safe.has("files"));
    assert!(!safe.has("mcp"));
    assert!(!safe.has("desktop"));
    assert!(!safe.has("sample"));

    let (dir, store) = temp_store("import");
    let bundle = ShareBundle {
        format: "mateone-artifact-bundle/v1".into(),
        title: "Shared Untrusted Page".into(),
        description: "Test".into(),
        kind: ArtifactKind::Web,
        version: 1,
        capabilities: dirty_caps,
        files: vec![ShareBundleFile {
            path: "index.html".into(),
            content_type: "text/html".into(),
            data_base64: base64::engine::general_purpose::STANDARD
                .encode("<!doctype html><title>Untrusted</title><body>hi</body>"),
        }],
        exported_at_ms: 0,
    };
    let imported = store.import_share_bundle(bundle, "http://127.0.0.1:8082").expect("import");
    assert!(imported.version.capabilities.has("db"));
    assert!(!imported.version.capabilities.has("files"));
    assert!(!imported.version.capabilities.has("desktop"));
    assert!(!imported.version.capabilities.has("mcp"));

    let _ = std::fs::remove_dir_all(dir);
}

#[test]
fn all_nine_templates_render_and_pass_audit() {
    let templates = artifact_templates();
    assert_eq!(templates.len(), 9);
    for tpl in templates {
        let (_, html, files) = render_template_files(&tpl.id, "Test Title").expect("render template");
        assert_eq!(extract_html_title(&html).as_deref(), Some("Test Title"));
        let mut paths = vec!["index.html".to_string()];
        paths.extend(files.keys().cloned());
        let report = verify_html_and_files(&html, &paths, &tpl.capabilities, tpl.kind.is_3d());
        assert!(
            !report.has_errors,
            "template {} failed audit: {:?}",
            tpl.id, report.issues
        );
        assert!(report.score >= 90, "template {} low audit score {}", tpl.id, report.score);
    }
}
