# 远程连接与单端口家庭访问网关压力测试报告

> 测试日期：2026-12-27 · 目标分支：`main`（基于 `f67a8d8`）

本文档记录 MateOne「远程连接」模块与单端口家庭访问网关（`:19080`）的 Rust `--release` 基准压测、实机守护进程压测、安全隔离验证与复现命令，用于后续版本性能回归对比。

## 1. 测试环境

| 项目 | 配置 |
| :--- | :--- |
| 机型 / 芯片架构 | Apple `Mac15,10`（14 核 CPU） |
| 内存 | 36 GB（`38,654,705,664` Bytes） |
| 操作系统 | macOS `26.5.1` |
| Rust 工具链 | `rustc 1.96.0 (ac68faa20 2026-05-25)` |
| 客户端与网关 | 同机回环 `127.0.0.1`（消除公网抖动，聚焦网关自身吞吐与并发边界） |

## 2. 压测链路与核心优化

```mermaid
flowchart LR
  C["并发客户端 / 浏览器"] -->|"Cookie / ConnectInfo IP"| G["单端口家庭网关 (:19080)"]
  G -->|"共享读锁 + AtomicBool"| A["内存 hot_peers 鉴权 & 限流"]
  G -->|"AtomicU64 Relaxed"| T["无锁流量计数器"]
  G -->|"ReceiverStream 零缓冲"| U["本地 Rust 服务 (:8081-:8084)"]
  G -->|"预规范化 + 弱 ETag 304"| S["静态 Web 资源"]
```

本轮压测覆盖的 Rust 关键优化：

- **无锁热路径流量统计**：每块流式数据仅执行 `AtomicU64::fetch_add(Ordering::Relaxed)`，按分钟切换或查询时再刷入 24 小时环形缓冲区，消除高频 SSE 与大文件传输时的 `Mutex` 争用。
- **零写锁、零系统调用鉴权**：`hot_peers` 驻留内存并用原子变量维护总控/桌面/终端开关与活跃时间，避免每次请求执行磁盘 `stat` 或竞争写锁。
- **全双工零缓冲流式代理**：请求体由 `to_bytes` 整包缓冲改为 `ReceiverStream` + `reqwest::Body::wrap_stream` 边收边发（强制 50 MiB 流式上限）；启用 `tcp_nodelay(true)` 与 `pool_max_idle_per_host(32)` 连接池。
- **真实来源 IP 与防爆破隔离**：通过 `ConnectInfo<SocketAddr>` 获取真实对端 TCP IP，按 IP 滑动窗口限制 60 秒内最多 10 次失败配对（超限返回 `429 Too Many Requests`）。
- **静态资源弱 ETag 与 `304` 短路**：启动时一次性 `canonicalize` 资源目录；非 `index.html` 命中 `If-None-Match` 直接返回 `304 Not Modified`，零磁盘读取。
- **硬件与网络信息分级缓存**：不可变硬件参数通过 `OnceLock` 仅探测一次；局域网 IP / Tailscale / `cloudflared` / `sshd` 采用 15 秒 TTL 缓存并在失效时移入 `tokio::task::spawn_blocking`，不阻塞 Tokio 工作线程。

## 3. Rust `--release` 压力测试结果（6 / 6 通过）

测试套件位置：[remote_stress.rs](../../rust/crates/agent-runtime/tests/remote_stress.rs) · 整套运行耗时：**0.84 s**

| 编号 | 压测场景 | 并发与总量 | 总耗时 | 吞吐 / 速率 | P50 | P95 | P99 | Max | 校验结果 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `STRESS-1` | 高并发鉴权反向代理 | 100 并发 × 100（10,000 req） | 365.69 ms | **27,346 QPS** | 3.467 ms | 4.811 ms | 8.039 ms | 12.089 ms | 10,000/10,000 `200`，TX 精确 `110,000 B` |
| `STRESS-2` | 大文件全双工流式回显与上限拦截 | 20 并发 × 4 MiB（160 MiB 双向） | 100.21 ms | **1,596.7 MB/s** | 99.18 ms | — | 99.90 ms | 99.90 ms | RX/TX 均精确 `83,886,080 B`；`51 MiB` 直接 `413` |
| `STRESS-3` | 并发 SSE 实时流转发 | 50 路并发 × 200 事件（10,000 事件） | 54.27 ms | **184,276 events/s** | TTFB 4.90 ms | — | TTFB 5.12 ms | — | 0 丢事件，保留 `x-accel-buffering: no` |
| `STRESS-4` | 运行中精准撤销与总控熔断 | 16 对端（8 撤销 / 8 存活 × 50） | — | — | — | — | — | — | 0 误放行 / 0 误拦截，总控熔断切换 **0.69 ms** |
| `STRESS-5` | 多 IP 配对爆破隔离 | 20 攻击 IP × 15 次 + 1 正常 IP × 50 | — | — | — | — | — | — | `401=200` / `429=100`，正常 IP 50/50 `200` |
| `STRESS-6` | 1 MiB 静态资源与 ETag `304` 风暴 | 全量 100 次 / `304` 5,000 次（50 并发） | `304`: 163.01 ms | 全量 **2,779.6 MB/s** / `304` **30,672 QPS** | 1.656 ms | 全量 8.36 ms / `304` 2.211 ms | 2.498 ms | — | 全量字节精确，`304` 零磁盘读取 |

### 压测中发现并修正的细节

- 在 `STRESS-2` 中发现测试 mock 路由未覆盖 Axum 默认 `2 MiB` 的 `DefaultBodyLimit`，导致 4 MiB 请求体被 mock 提前拒绝为 `413`。网关自身的代理处理器直接消费 `Request<Body>`，不受 2 MiB 默认值影响，可正常流式转发至 **50 MiB**；修正测试 mock 的 `DefaultBodyLimit` 后，20 × 4 MiB 全部通过且 51 MiB 按预期返回 `413 Payload Too Large`。

## 4. 实机守护进程压测（Debug 构建，`mateone` 进程）

通过 Python 多线程客户端与原生 RFC6455 WebSocket 压测本地运行中的 `mateone` 守护进程（`pid=63928`，`:8082` + 动态启动 `:19080`）：

| 压测项 | 规模 | 总耗时 | 吞吐 | P50 | P95 | P99 | Max | 备注 |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| `/_gw/runtime/health` 代理 | 40 线程 × 2,000 req | 479.2 ms | **4,174 QPS** | 8.52 ms | 15.19 ms | 18.30 ms | 28.90 ms | 2,000/2,000 `200` |
| `/_gw/runtime/v1/remote/overview` | 20 线程 × 500 req | 119.9 ms | **4,171 QPS** | 4.39 ms | 7.22 ms | 8.62 ms | 9.55 ms | 命中 15s 缓存，500/500 `200` |
| 5 路并发远程终端 WS 强杀 | 5 路并发 Shell | — | — | — | — | — | **1.85 ms** | 平均 **1.84 ms** 全数收到 `closed/disabled` 并断开 |

### 内存水位与统计一致性

- **进程 RSS（Debug 构建）**：压测前 **9.34 MiB** → 压测后 **34.25 MiB**（增量 **+24.91 MiB**，主要为首次启动 `:19080` 网关、连接池初始化、2,500 次请求及 5 路并发 `/bin/zsh` 会话分配）。
- **流量账本**：`{"transport":"lan","rxBytes":75,"txBytes":1197768,"totalBytes":1197843}`（精确记录双向字节）。
- **收尾状态**：压测结束后自动撤销测试设备、停止 `:19080` 网关并将所有远程开关恢复为 `false`。

## 5. 功能与安全回归（10 轮验收摘要）

| 维度 | 验证内容 | 结果 |
| :--- | :--- | :--- |
| 网卡过滤 | 自动过滤虚拟代理网段（`198.18.*` / `198.19.*`），优先展示 `192.168.*` 真实局域网 IP | 通过 |
| 鉴权与路径穿越 | 未登录访问 4 个 `/_gw/*` 代理均 `401`；`/../etc/passwd` 与 `/assets/%2e%2e/secret` 均 `403` | 通过 |
| 一次性配对码 | `HttpOnly` Cookie 签发，重放失效（`401`），总控关闭即时 `403 REMOTE_CONTROL_DISABLED` | 通过 |
| 权限隔离 | 桌面、终端、电源、SSH 密钥均独立开关门禁；WOL 独立可用；电源动作需二次确认挑战（含 `dryRun`） | 通过 |
| SSH 公钥校验 | 拒绝含换行符或非法前缀的公钥（`400`），撤销设备同步清理对应 `authorized_keys` 标记行 | 通过 |
| 浏览器全链路 | `:19080` 解锁页、错码拦阻、`/chat` `/apps` `/ssh` `/devices` 访问、主机暂停提示与 `820×840` 窄屏适配 | 通过 |

## 6. 复现命令

```bash
# 运行全部 6 项 Rust --release 远程网关压力测试
cargo test --manifest-path rust/Cargo.toml --release -p mateone-agent-runtime --test remote_stress -- --nocapture --test-threads=1

# 运行远程引擎与网关单元测试（含 1,000 并发快速基准）
cargo test --manifest-path rust/Cargo.toml -p mateone-agent-runtime remote_ -- --nocapture
cargo test --manifest-path rust/Cargo.toml -p mateone-agent-runtime gateway_ -- --nocapture

# 静态架构、洁净度与多语言一致性校验
python3 .harness/verify.py --static
```

## 7. 安全与使用边界

- **单请求体上限**：`50 MiB`（`Content-Length` 超限立即返回 `413`，分块流超限在转发时主动中断）。
- **防爆破限流**：每个真实客户端 IP 滑动 60 秒窗口最多允许 10 次失败配对，超限返回 `429`，成功配对后自动清零。
- **公网暴露建议**：跨网访问家里电脑时，优先使用 **Tailscale** 组网、`cloudflared` HTTPS 隧道或 SSH 反向隧道，避免直接将明文 HTTP 端口裸露到公网。
- **无人值守自恢复**：系统开机自启默认启动 `mateone daemon`，仅在用户曾显式开启远程网关时自动恢复监听并全程保持鉴权门禁。
