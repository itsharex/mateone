# 常见报错与排查

本页按报错码与典型故障现象索引，帮你用最短命令定位登录失效、端口冲突、代理劫持 `127.0.0.1`、CLI 未识别及 DLP 误拦问题。

## 按报错码快速索引

| 报错码 / 现象 | 常见原因 | 处理步骤 |
| --- | --- | --- |
| `[CLI_LOGIN_REQUIRED]` | 原生 CLI 登录态缺失或过期 | 在终端运行对应登录命令，或切至「本地桥接（`:8081`）」重试 |
| `[CLI_RATE_LIMITED]` | 上游返回 `429` 限流或额度耗尽 | 稍后重试，或换用其他模型/CLI |
| `[CLI_MODEL_UNAVAILABLE]` | 模型 ID 错误或无权访问 | 核对供应商模型列表，或切换为 `auto` |
| `[CLI_UPSTREAM_UNREACHABLE]` | 超时、`502/503/504` 或本地端口未监听 | 检查网络与 `:8081` / Ollama(`:11434`) / Magpie(`:3425`)，绕过本机代理 |
| `[CLI_TOOL_LOOP_DETECTED]` | 连续 4 次以上发起不同 ID 的同类工具调用且无进展 | 缩小任务范围，或切回 `default` / `plan` 权限模式 |
| `[CLI_TURN_STALLED]` | 超过 120s 无 stdout 输出，已自动熔断 | 重试一次，或改用其他已就绪 CLI |
| `EADDRINUSE` / 端口被占用 | `docker compose` 或旧进程占用了 `8081–8084` | 用 `lsof` 查出 PID 后释放端口，或运行 `docker compose stop` |
| 回复为空 / 探测超时 | 全局 HTTP 代理拦截了 `127.0.0.1` | 设置 `NO_PROXY=127.0.0.1,localhost,::1` |

## 1 分钟诊断命令

在任意终端执行以下命令，逐项核对工具链、端口与 CLI 路径（仓库根目录可执行 `make doctor`）：

```bash
# 1. Check all four local Rust services
for port in 8081 8082 8083 8084; do
  printf ":%s -> " "$port"
  curl -fsS --max-time 2 "http://127.0.0.1:$port/health" || echo "DOWN"
done

# 2. Find processes occupying 8081-8084 (macOS / Linux)
lsof -nP -iTCP:8081-8084 -sTCP:LISTEN

# 3. Verify CLI binaries on PATH
for bin in claude codex gemini kimi qwen dsh opencode; do
  command -v "$bin" || echo "missing: $bin"
done
```

![环境诊断面板：查看服务健康状态与本地依赖检查结果](../../../public/screens/zh-CN-diagnostics.webp)

![端口监听检查：定位占用 8081-8084 的进程](../../../public/screens/zh-CN-ports.webp)

## 常见场景专项排查

- **终端能用但扫描不到 CLI**：用 `command -v <命令>`（Windows 用 `where.exe`）查出完整路径填入卡片；若是跨架构损坏 npm shim，请重装对应 CLI。
- **DLP 误拦正常文本**：先用 `POST http://127.0.0.1:8081/v1/dlp/scan`（`"record": false`）定位命中的规则分类；临时评估可切至 `audit_only`。
- **外部 CLI 流量没走 DLP**：确保该 CLI 支持自定义 Base URL 并指向 `http://127.0.0.1:8081`，或直接在 MateOne 内切换为「本地桥接」模式。
- **纯对话时 CLI 误扫当前仓库**：确认未绑定项目目录（正常情况下应运行于 `~/.mateone/pure-chat-sandbox`）。

## 下一步

- 核对环境变量与端口分配：[配置文件 Schema](config-schema.md)
- 查看 30 款 CLI 登录与协议说明：[30 款 CLI 兼容总表](../models/supported-clis.md)
- 调整 DLP 规则与 Dry-Run 测试：[本地 DLP 脱敏机制](../security/dlp.md)
