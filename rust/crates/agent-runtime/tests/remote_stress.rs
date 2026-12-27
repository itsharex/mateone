use std::convert::Infallible;
use std::path::PathBuf;
use std::sync::Arc;
use std::time::{Duration, Instant};

use axum::{
    body::Bytes,
    extract::DefaultBodyLimit,
    http::{header, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse,
    },
    routing::{get, post},
    Json, Router,
};
use futures::StreamExt;
use mateone_agent_runtime::local_store::LocalWorkspaceStore;
use mateone_agent_runtime::remote_access::{RemoteAccessManager, RemoteConfigPatch};
use mateone_agent_runtime::remote_gateway::{GatewayUpstreamPorts, RemoteGatewayManager};
use mateone_agent_runtime::server::RuntimeAppState;
use serde_json::json;
use tokio::net::TcpListener;
use tokio::task::JoinHandle;
use tokio_stream::wrappers::UnboundedReceiverStream;
use uuid::Uuid;

struct StressHarness {
    dir: PathBuf,
    access: Arc<RemoteAccessManager>,
    gateway: RemoteGatewayManager,
    gw_addr: String,
    mock_task: JoinHandle<()>,
}

impl StressHarness {
    async fn start(mock_router: Router, web_dir: Option<PathBuf>) -> Self {
        let dir = std::env::temp_dir().join(format!("mateone_stress_{}", Uuid::new_v4().simple()));
        let _ = std::fs::create_dir_all(&dir);

        let mock_listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let mock_port = mock_listener.local_addr().unwrap().port();
        let mock_task = tokio::spawn(async move {
            let _ = axum::serve(mock_listener, mock_router).await;
        });

        let access = Arc::new(RemoteAccessManager::open_at(dir.join("remote-access.json")));
        access
            .update_config(RemoteConfigPatch {
                remote_control_enabled: Some(true),
                ..Default::default()
            })
            .unwrap();

        let runtime_state = RuntimeAppState::with_local_store(Arc::new(
            LocalWorkspaceStore::open_at(dir.join("local.json")),
        ));
        let gateway = RemoteGatewayManager::new();
        let status = gateway
            .start_with_options(
                Arc::clone(&access),
                runtime_state,
                "127.0.0.1",
                0,
                web_dir,
                GatewayUpstreamPorts {
                    bridge_port: mock_port,
                    runtime_port: mock_port,
                    relay_port: mock_port,
                    mcp_port: mock_port,
                },
            )
            .await
            .unwrap();
        let gw_addr = status.bind_addr.expect("gateway bound addr");
        Self {
            dir,
            access,
            gateway,
            gw_addr,
            mock_task,
        }
    }

    fn pair_peer(&self, name: &str) -> (String, String) {
        let code = self.access.issue_fresh_pair_code();
        let claimed = self
            .access
            .claim_auth(Some(&code.code), None, name, "macos", "127.0.0.1", "lan")
            .unwrap();
        (
            claimed.peer.peer_id,
            format!("mateone_remote_session={}", claimed.session_token),
        )
    }

    async fn shutdown(self) {
        self.gateway.stop().await;
        self.mock_task.abort();
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

fn tuned_client() -> reqwest::Client {
    reqwest::Client::builder()
        .no_proxy()
        .tcp_nodelay(true)
        .pool_max_idle_per_host(128)
        .pool_idle_timeout(Duration::from_secs(60))
        .build()
        .unwrap()
}

fn percentile_ms(sorted_us: &[u64], pct: f64) -> f64 {
    if sorted_us.is_empty() {
        return 0.0;
    }
    let idx = (((sorted_us.len() - 1) as f64) * pct).round() as usize;
    (sorted_us[idx] as f64) / 1000.0
}

#[tokio::test]
async fn stress_1_10k_concurrent_proxied_requests() {
    let mock = Router::new().route("/ping", get(|| async { Json(json!({ "ok": true })) }));
    let h = StressHarness::start(mock, None).await;
    let (_peer_id, cookie) = h.pair_peer("Stress-10K");
    let client = tuned_client();
    let url = format!("http://{}/_gw/runtime/ping", h.gw_addr);

    let workers = 100usize;
    let per_worker = 100usize;
    let total = workers * per_worker;
    let start = Instant::now();

    let mut handles = Vec::with_capacity(workers);
    for _ in 0..workers {
        let c = client.clone();
        let u = url.clone();
        let ck = cookie.clone();
        handles.push(tokio::spawn(async move {
            let mut lats = Vec::with_capacity(per_worker);
            let mut ok = 0usize;
            for _ in 0..per_worker {
                let t0 = Instant::now();
                let resp = c.get(&u).header("Cookie", &ck).send().await.unwrap();
                if resp.status() == StatusCode::OK {
                    let body = resp.bytes().await.unwrap();
                    assert_eq!(&body[..], br#"{"ok":true}"#);
                    ok += 1;
                }
                lats.push(t0.elapsed().as_micros() as u64);
            }
            (ok, lats)
        }));
    }

    let mut all_lats = Vec::with_capacity(total);
    let mut succeeded = 0usize;
    for handle in handles {
        let (ok, lats) = handle.await.unwrap();
        succeeded += ok;
        all_lats.extend(lats);
    }
    let elapsed = start.elapsed();
    all_lats.sort_unstable();
    let qps = (succeeded as f64) / elapsed.as_secs_f64();
    let summary = h.access.telemetry.summarize("5m");
    let expected_tx = (total as u64) * 11; // "{\"ok\":true}"

    println!(
        "[STRESS-1] 10k reqs (100 conc): ok={succeeded}/{total}, elapsed={:.2}ms, QPS={:.0}, P50={:.3}ms, P95={:.3}ms, P99={:.3}ms, Max={:.3}ms, tx={}B",
        elapsed.as_secs_f64() * 1000.0,
        qps,
        percentile_ms(&all_lats, 0.50),
        percentile_ms(&all_lats, 0.95),
        percentile_ms(&all_lats, 0.99),
        percentile_ms(&all_lats, 1.00),
        summary[0].tx_bytes
    );
    assert_eq!(succeeded, total);
    assert_eq!(summary[0].tx_bytes, expected_tx);
    h.shutdown().await;
}

#[tokio::test]
async fn stress_2_large_streaming_payloads_and_50mib_guard() {
    let mock = Router::new()
        .route("/echo", post(|body: Bytes| async move { body.into_response() }))
        .layer(DefaultBodyLimit::max(50 * 1024 * 1024));
    let h = StressHarness::start(mock, None).await;
    let (_peer_id, cookie) = h.pair_peer("Stress-Stream");
    let client = tuned_client();
    let url = format!("http://{}/_gw/runtime/echo", h.gw_addr);

    let payload_size = 4 * 1024 * 1024; // 4 MiB
    let payload = Bytes::from(vec![0xABu8; payload_size]);
    let workers = 20usize;
    let start = Instant::now();

    let mut handles = Vec::with_capacity(workers);
    for _ in 0..workers {
        let c = client.clone();
        let u = url.clone();
        let ck = cookie.clone();
        let p = payload.clone();
        handles.push(tokio::spawn(async move {
            let t0 = Instant::now();
            let resp = c
                .post(&u)
                .header("Cookie", &ck)
                .header("Content-Type", "application/octet-stream")
                .body(p)
                .send()
                .await
                .unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            let echoed = resp.bytes().await.unwrap();
            assert_eq!(echoed.len(), payload_size);
            t0.elapsed().as_micros() as u64
        }));
    }

    let mut lats = Vec::with_capacity(workers);
    for handle in handles {
        lats.push(handle.await.unwrap());
    }
    let elapsed = start.elapsed();
    lats.sort_unstable();
    let total_each = (workers as u64) * (payload_size as u64);
    let agg_mbps = ((total_each * 2) as f64) / (1024.0 * 1024.0) / elapsed.as_secs_f64();
    let summary = h.access.telemetry.summarize("5m");

    println!(
        "[STRESS-2] 20x4MiB echo (160MiB duplex): elapsed={:.2}ms, throughput={:.1} MB/s, P50={:.2}ms, P99={:.2}ms, Max={:.2}ms, rx={}B, tx={}B",
        elapsed.as_secs_f64() * 1000.0,
        agg_mbps,
        percentile_ms(&lats, 0.50),
        percentile_ms(&lats, 0.99),
        percentile_ms(&lats, 1.00),
        summary[0].rx_bytes,
        summary[0].tx_bytes
    );
    assert_eq!(summary[0].rx_bytes, total_each);
    assert_eq!(summary[0].tx_bytes, total_each);

    // 51 MiB Content-Length guard -> 413 Payload Too Large
    let over_resp = client
        .post(&url)
        .header("Cookie", &cookie)
        .header(header::CONTENT_LENGTH, (51 * 1024 * 1024usize).to_string())
        .send()
        .await;
    // Note: reqwest validates declared length vs body if sending empty body; use raw TCP request
    drop(over_resp);
    let mut tcp = tokio::net::TcpStream::connect(&h.gw_addr).await.unwrap();
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let req = format!(
        "POST /_gw/runtime/echo HTTP/1.1\r\nHost: {}\r\nCookie: {cookie}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
        h.gw_addr,
        51 * 1024 * 1024usize
    );
    tcp.write_all(req.as_bytes()).await.unwrap();
    let mut buf = vec![0u8; 512];
    let n = tcp.read(&mut buf).await.unwrap();
    let resp_head = String::from_utf8_lossy(&buf[..n]);
    assert!(resp_head.starts_with("HTTP/1.1 413"), "expected 413 got {resp_head}");
    println!("[STRESS-2] 51MiB Content-Length rejected immediately with 413 Payload Too Large");

    h.shutdown().await;
}

#[tokio::test]
async fn stress_3_50_concurrent_sse_streams() {
    let mock = Router::new().route(
        "/sse",
        get(|| async {
            let (tx, rx) = tokio::sync::mpsc::unbounded_channel::<Result<Event, Infallible>>();
            tokio::spawn(async move {
                for i in 0..200usize {
                    if tx
                        .send(Ok(Event::default().data(format!("evt-{i}"))))
                        .is_err()
                    {
                        break;
                    }
                    if i % 25 == 0 {
                        tokio::task::yield_now().await;
                    }
                }
            });
            Sse::new(UnboundedReceiverStream::new(rx)).keep_alive(KeepAlive::default())
        }),
    );
    let h = StressHarness::start(mock, None).await;
    let (_peer_id, cookie) = h.pair_peer("Stress-SSE");
    let client = tuned_client();
    let url = format!("http://{}/_gw/runtime/sse", h.gw_addr);

    let streams = 50usize;
    let start = Instant::now();
    let mut handles = Vec::with_capacity(streams);
    for _ in 0..streams {
        let c = client.clone();
        let u = url.clone();
        let ck = cookie.clone();
        handles.push(tokio::spawn(async move {
            let t0 = Instant::now();
            let resp = c.get(&u).header("Cookie", &ck).send().await.unwrap();
            assert_eq!(resp.status(), StatusCode::OK);
            let xab = resp
                .headers()
                .get("x-accel-buffering")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("");
            assert_eq!(xab, "no");

            let mut ttfb_us = 0u64;
            let mut body_acc = String::new();
            let mut bs = resp.bytes_stream();
            while let Some(chunk) = bs.next().await {
                if ttfb_us == 0 {
                    ttfb_us = t0.elapsed().as_micros() as u64;
                }
                let bytes = chunk.unwrap();
                body_acc.push_str(&String::from_utf8_lossy(&bytes));
            }
            let event_count = body_acc.matches("data:").count();
            assert_eq!(event_count, 200);
            (ttfb_us, event_count)
        }));
    }

    let mut ttfbs = Vec::with_capacity(streams);
    let mut total_events = 0usize;
    for handle in handles {
        let (ttfb, count) = handle.await.unwrap();
        ttfbs.push(ttfb);
        total_events += count;
    }
    let elapsed = start.elapsed();
    ttfbs.sort_unstable();
    let ev_per_sec = (total_events as f64) / elapsed.as_secs_f64();
    println!(
        "[STRESS-3] 50 concurrent SSE x 200 events: total={total_events}, dropped=0, elapsed={:.2}ms, rate={:.0} events/s, TTFB P50={:.2}ms, P99={:.2}ms",
        elapsed.as_secs_f64() * 1000.0,
        ev_per_sec,
        percentile_ms(&ttfbs, 0.50),
        percentile_ms(&ttfbs, 0.99)
    );
    assert_eq!(total_events, 10_000);
    h.shutdown().await;
}

#[tokio::test]
async fn stress_4_kill_switch_and_selective_revocation_under_load() {
    let mock = Router::new().route("/ping", get(|| async { Json(json!({ "ok": true })) }));
    let h = StressHarness::start(mock, None).await;
    let client = tuned_client();
    let url = format!("http://{}/_gw/runtime/ping", h.gw_addr);

    let mut peers = Vec::new();
    for i in 0..16usize {
        peers.push(h.pair_peer(&format!("Peer-{i}")));
    }
    // Revoke first 8 peers; last 8 must stay 200 OK
    for (pid, _) in peers.iter().take(8) {
        assert!(h.access.revoke_peer(pid).unwrap());
    }

    let mut handles = Vec::with_capacity(16);
    for (idx, (_, cookie)) in peers.iter().enumerate() {
        let c = client.clone();
        let u = url.clone();
        let ck = cookie.clone();
        let expect_revoked = idx < 8;
        handles.push(tokio::spawn(async move {
            for _ in 0..50 {
                let st = c.get(&u).header("Cookie", &ck).send().await.unwrap().status();
                if expect_revoked {
                    assert_eq!(st, StatusCode::UNAUTHORIZED);
                } else {
                    assert_eq!(st, StatusCode::OK);
                }
            }
        }));
    }
    for handle in handles {
        handle.await.unwrap();
    }

    // Flip master kill switch OFF -> measure immediate cutover to 403
    let cut_start = Instant::now();
    h.access
        .update_config(RemoteConfigPatch {
            remote_control_enabled: Some(false),
            ..Default::default()
        })
        .unwrap();
    for (_, cookie) in peers.iter().skip(8) {
        let st = client.get(&url).header("Cookie", cookie).send().await.unwrap().status();
        assert_eq!(st, StatusCode::FORBIDDEN);
    }
    let cut_ms = cut_start.elapsed().as_secs_f64() * 1000.0;
    println!(
        "[STRESS-4] 16 peers (8 revoked / 8 active x 50 reqs = 800 reqs): 0 false allows, 0 false rejects, kill-switch cutover={cut_ms:.2}ms"
    );
    h.shutdown().await;
}

#[tokio::test]
async fn stress_5_multi_ip_brute_force_isolation() {
    let mock = Router::new().route("/ping", get(|| async { Json(json!({ "ok": true })) }));
    let h = StressHarness::start(mock, None).await;
    let valid_code = h.access.issue_fresh_pair_code().code;
    let client = tuned_client();
    let claim_url = format!("http://{}/_gw/auth/claim", h.gw_addr);
    let ping_url = format!("http://{}/_gw/runtime/ping", h.gw_addr);

    let attackers = 20usize;
    let mut handles = Vec::with_capacity(attackers + 1);
    for i in 0..attackers {
        let c = client.clone();
        let u = claim_url.clone();
        let ip = format!("198.51.100.{}", i + 1);
        handles.push(tokio::spawn(async move {
            let mut c401 = 0usize;
            let mut c429 = 0usize;
            for _ in 0..15 {
                let resp = c
                    .post(&u)
                    .header("Cf-Connecting-Ip", &ip)
                    .json(&json!({ "code": "000000", "deviceName": "Attacker" }))
                    .send()
                    .await
                    .unwrap();
                match resp.status() {
                    StatusCode::UNAUTHORIZED => c401 += 1,
                    StatusCode::TOO_MANY_REQUESTS => c429 += 1,
                    other => panic!("unexpected status {other}"),
                }
            }
            (c401, c429)
        }));
    }

    // Legitimate user from separate IP must succeed 100%
    let legit_c = client.clone();
    let legit_claim = claim_url.clone();
    let legit_ping = ping_url.clone();
    let legit_task = tokio::spawn(async move {
        let resp = legit_c
            .post(&legit_claim)
            .header("Cf-Connecting-Ip", "203.0.113.42")
            .json(&json!({ "code": valid_code, "deviceName": "Legit" }))
            .send()
            .await
            .unwrap();
        assert_eq!(resp.status(), StatusCode::OK);
        let set_cookie = resp
            .headers()
            .get(header::SET_COOKIE)
            .unwrap()
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_string();
        for _ in 0..50 {
            let st = legit_c
                .get(&legit_ping)
                .header("Cookie", &set_cookie)
                .header("Cf-Connecting-Ip", "203.0.113.42")
                .send()
                .await
                .unwrap()
                .status();
            assert_eq!(st, StatusCode::OK);
        }
    });

    let mut total_401 = 0usize;
    let mut total_429 = 0usize;
    for handle in handles {
        let (a, b) = handle.await.unwrap();
        assert_eq!(a, 10);
        assert_eq!(b, 5);
        total_401 += a;
        total_429 += b;
    }
    legit_task.await.unwrap();
    println!(
        "[STRESS-5] 20 attacker IPs x 15 reqs (300 total): 401={total_401}, 429={total_429}; legitimate IP 50/50 200 OK (0 false blocks)"
    );
    h.shutdown().await;
}

#[tokio::test]
async fn stress_6_static_etag_304_storm() {
    let web_dir = std::env::temp_dir().join(format!("mateone_stress_web_{}", Uuid::new_v4().simple()));
    std::fs::create_dir_all(web_dir.join("assets")).unwrap();
    std::fs::write(web_dir.join("index.html"), "<html><head></head><body>ok</body></html>").unwrap();
    let asset_bytes = vec![b'x'; 1024 * 1024]; // 1 MiB static JS
    std::fs::write(web_dir.join("assets").join("bundle.js"), &asset_bytes).unwrap();

    let h = StressHarness::start(Router::new(), Some(web_dir.clone())).await;
    let client = tuned_client();
    let url = format!("http://{}/assets/bundle.js", h.gw_addr);

    // Phase A: 100 full 1 MiB reads (20 concurrent)
    let start_full = Instant::now();
    let mut full_handles = Vec::with_capacity(20);
    let seed_resp = client.get(&url).send().await.unwrap();
    assert_eq!(seed_resp.status(), StatusCode::OK);
    let captured_etag = seed_resp
        .headers()
        .get(header::ETAG)
        .unwrap()
        .to_str()
        .unwrap()
        .to_string();
    let _ = seed_resp.bytes().await.unwrap();

    for _ in 0..20 {
        let c = client.clone();
        let u = url.clone();
        full_handles.push(tokio::spawn(async move {
            let mut lats = Vec::with_capacity(5);
            for _ in 0..5 {
                let t0 = Instant::now();
                let r = c.get(&u).send().await.unwrap();
                assert_eq!(r.status(), StatusCode::OK);
                let b = r.bytes().await.unwrap();
                assert_eq!(b.len(), 1024 * 1024);
                lats.push(t0.elapsed().as_micros() as u64);
            }
            lats
        }));
    }
    let mut full_lats = Vec::with_capacity(100);
    for handle in full_handles {
        full_lats.extend(handle.await.unwrap());
    }
    let full_elapsed = start_full.elapsed();
    full_lats.sort_unstable();
    let full_mbps = 100.0 / full_elapsed.as_secs_f64();

    // Phase B: 5,000 conditional ETag 304 requests (50 concurrent)
    let start_304 = Instant::now();
    let mut cond_handles = Vec::with_capacity(50);
    for _ in 0..50 {
        let c = client.clone();
        let u = url.clone();
        let etag = captured_etag.clone();
        cond_handles.push(tokio::spawn(async move {
            let mut lats = Vec::with_capacity(100);
            for _ in 0..100 {
                let t0 = Instant::now();
                let r = c
                    .get(&u)
                    .header(header::IF_NONE_MATCH, &etag)
                    .send()
                    .await
                    .unwrap();
                assert_eq!(r.status(), StatusCode::NOT_MODIFIED);
                lats.push(t0.elapsed().as_micros() as u64);
            }
            lats
        }));
    }
    let mut cond_lats = Vec::with_capacity(5000);
    for handle in cond_handles {
        cond_lats.extend(handle.await.unwrap());
    }
    let cond_elapsed = start_304.elapsed();
    cond_lats.sort_unstable();
    let qps_304 = 5000.0 / cond_elapsed.as_secs_f64();

    println!(
        "[STRESS-6] Static 1MiB full (100x, 20 conc): {:.1} MB/s, P95={:.2}ms | ETag 304 (5000x, 50 conc): elapsed={:.2}ms, QPS={:.0}, P50={:.3}ms, P95={:.3}ms, P99={:.3}ms",
        full_mbps,
        percentile_ms(&full_lats, 0.95),
        cond_elapsed.as_secs_f64() * 1000.0,
        qps_304,
        percentile_ms(&cond_lats, 0.50),
        percentile_ms(&cond_lats, 0.95),
        percentile_ms(&cond_lats, 0.99)
    );

    h.shutdown().await;
    let _ = std::fs::remove_dir_all(&web_dir);
}
