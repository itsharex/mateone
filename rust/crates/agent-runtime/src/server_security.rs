use axum::{
    body::Body,
    http::{header, HeaderValue, Request, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use mateone_core::http_security::{
    check_local_request_headers, configured_local_token, extra_allowed_origins_from_env,
    is_allowed_local_origin_env,
};
use tower_http::cors::{AllowOrigin, Any, CorsLayer};

fn is_browser_ext_client_path(path: &str) -> bool {
    matches!(
        path,
        "/api/local/browser-ext/pair"
            | "/api/local/browser-ext/ws"
            | "/api/local/browser-ext/clip"
    )
}

pub fn local_cors_layer() -> CorsLayer {
    CorsLayer::new()
        .allow_origin(AllowOrigin::predicate(|origin: &HeaderValue, parts| {
            let Ok(o) = origin.to_str() else {
                return false;
            };
            if is_allowed_local_origin_env(o) {
                return true;
            }
            if o == "null"
                && crate::server_artifacts::is_artifact_public_read_path(
                    parts.method.as_str(),
                    parts.uri.path(),
                )
            {
                return true;
            }
            is_browser_ext_client_path(parts.uri.path())
                && crate::browser_ext::is_valid_extension_origin(o)
        }))
        .allow_methods(Any)
        .allow_headers(Any)
}

pub async fn enforce_local_http_security(req: Request<Body>, next: Next) -> Response {
    let headers = req.headers();
    let path = req.uri().path();
    let origin = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok());

    // Only the pairing and authenticated WS endpoints accept valid chrome-extension:// origins.
    // They enforce their own per-client pairing code / paired session token auth.
    if is_browser_ext_client_path(path) {
        if let Some(o) = origin {
            if crate::browser_ext::is_valid_extension_origin(o) {
                return next.run(req).await;
            }
            let extra = extra_allowed_origins_from_env();
            if !is_allowed_local_origin_env(o) && !extra.iter().any(|a| a == "*" || a == o) {
                return (StatusCode::FORBIDDEN, "Forbidden origin").into_response();
            }
        }
        return next.run(req).await;
    }

    // Opaque-origin sandboxed artifact pages send `Origin: null`; permit ONLY safe artifact
    // reads and token-authenticated `/a/<ref>/_api/db` POSTs (never any other API route).
    if crate::server_artifacts::is_artifact_public_read_path(req.method().as_str(), path) {
        if origin.is_none() || origin == Some("null") {
            return next.run(req).await;
        }
        if let Some(o) = origin {
            let extra = extra_allowed_origins_from_env();
            if is_allowed_local_origin_env(o) || extra.iter().any(|a| a == "*" || a == o) {
                return next.run(req).await;
            }
        }
        return (StatusCode::FORBIDDEN, "Forbidden origin").into_response();
    }

    let auth = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok());
    let x_token = headers
        .get("x-mateone-token")
        .and_then(|v| v.to_str().ok());
    let extra = extra_allowed_origins_from_env();
    let token = configured_local_token();
    let verdict = check_local_request_headers(
        req.method().as_str(),
        path,
        origin,
        auth,
        x_token,
        &extra,
        token.as_deref(),
    );
    if let Some((code, msg)) = verdict.into_http_error() {
        let status = StatusCode::from_u16(code).unwrap_or(StatusCode::FORBIDDEN);
        return (status, msg).into_response();
    }
    next.run(req).await
}

#[cfg(test)]
mod tests {
    use std::sync::Arc;

    use axum::http::Method;
    use tower::ServiceExt;

    use crate::local_store::LocalWorkspaceStore;
    use crate::server::{build_router, RuntimeAppState};

    fn test_router() -> axum::Router {
        let dir = std::env::temp_dir().join(format!(
            "mateone-sec-test-{}",
            uuid::Uuid::new_v4().simple()
        ));
        std::fs::create_dir_all(&dir).unwrap();
        let store = Arc::new(LocalWorkspaceStore::open_at(dir.join("store.db")));
        build_router(RuntimeAppState::with_local_store(store))
    }

    #[tokio::test]
    async fn blocks_untrusted_origin_and_allows_loopback_origin() {
        let app = test_router();

        let blocked = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::GET)
                    .uri("/health")
                    .header("origin", "https://evil.example.com")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked.status(), axum::http::StatusCode::FORBIDDEN);

        let allowed = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::GET)
                    .uri("/health")
                    .header("origin", "http://127.0.0.1:5173")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(allowed.status(), axum::http::StatusCode::OK);
        assert_eq!(
            allowed
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("http://127.0.0.1:5173")
        );

        let no_origin = app
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::GET)
                    .uri("/health")
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(no_origin.status(), axum::http::StatusCode::OK);
    }

    #[tokio::test]
    async fn allows_extension_origin_only_on_browser_ext_pair_and_ws() {
        let app = test_router();
        let ext_origin = "chrome-extension://abcdefghijklmnopabcdefghijklmnop";

        let blocked_health = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::GET)
                    .uri("/health")
                    .header("origin", ext_origin)
                    .body(axum::body::Body::empty())
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked_health.status(), axum::http::StatusCode::FORBIDDEN);

        let blocked_exec = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::POST)
                    .uri("/api/local/exec")
                    .header("origin", ext_origin)
                    .header("content-type", "application/json")
                    .body(axum::body::Body::from("{}"))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(blocked_exec.status(), axum::http::StatusCode::FORBIDDEN);

        let pair_bad_code = app
            .clone()
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::POST)
                    .uri("/api/local/browser-ext/pair")
                    .header("origin", ext_origin)
                    .header("content-type", "application/json")
                    .body(axum::body::Body::from(
                        r#"{"code":"000000","extensionId":"abcdefghijklmnopabcdefghijklmnop","browser":"chrome","version":"0.3.1"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(pair_bad_code.status(), axum::http::StatusCode::UNAUTHORIZED);
        assert_eq!(
            pair_bad_code
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some(ext_origin)
        );

        let clip_unauth = app
            .oneshot(
                axum::http::Request::builder()
                    .method(Method::POST)
                    .uri("/api/local/browser-ext/clip")
                    .header("origin", ext_origin)
                    .header("content-type", "application/json")
                    .body(axum::body::Body::from(
                        r#"{"op":"summarize","url":"https://example.com","title":"Ex"}"#,
                    ))
                    .unwrap(),
            )
            .await
            .unwrap();
        assert_eq!(clip_unauth.status(), axum::http::StatusCode::UNAUTHORIZED);
    }
}
