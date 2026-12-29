# 配置文件 Schema

读完这页，你可以对照 `~/.mateone/` 下的全部核心配置文件、`dlp-policy.json` 完整 JSON 结构，以及所有环境变量与默认端口分配表。

## `~/.mateone/` 核心配置文件总表

默认根目录为 `~/.mateone/`（可通过 `MATEONE_DATA_DIR` 覆盖）：

| 文件路径 | 所属服务 | 格式 | 用途 | 是否建议备份 |
| --- | --- | --- | --- | --- |
| `dlp-policy.json` | `llm-bridge` (`:8081`) | JSON | DLP 策略与最近 50 条掩码审计事件 | 是 |
| `local-workspace.json` | `agent-runtime` (`:8082`) | JSON | 个人模式会话、工作区与偏好 | 是 |
| `memory.db` | `agent-runtime` (`:8082`) | SQLite | 项目记忆与检索索引 | 是 |
| `schedules.json` | `agent-runtime` (`:8082`) | JSON | 本机 Cron 定时任务 | 是 |
| `workflows.json` | `agent-runtime` (`:8082`) | JSON | 工作流注册表 | 是 |
| `api_studio.json` | `agent-runtime` (`:8082`) | JSON (`0600`) | API 调试集合、环境与脱敏历史 | 按需 |
| `ssh-secrets.vault.json` | `agent-runtime` (`:8082`) | JSON | SSH 凭据保险库 | 谨慎加密备份 |
| `known-hosts.json` | `agent-runtime` (`:8082`) | JSON | SSH 主机指纹 | 是 |
| `remote-access.json` | `relay` (`:8083`) | JSON | 远程设备接入配置 | 按需 |
| `agent-cli-state.json` | `agent-runtime` (`:8082`) | JSON | 本机 CLI 扫描缓存状态 | 否（可重建） |
| `desktop-daemon.log` | Desktop / Daemon | Log | 桌面端守护进程运行日志 | 否（排障用） |

## `dlp-policy.json` 完整示例

文件名：`~/.mateone/dlp-policy.json`（其中 `config` 对应 `rust/crates/llm-bridge/src/dlp.rs` 的 `DlpConfig` 结构）：

```json
{
  "config": {
    "enabled": true,
    "action": "redact",
    "reversibleRedaction": true,
    "strictLocalOnly": false,
    "exemptLocalUpstreams": true,
    "detectApiKeys": true,
    "detectPrivateKeys": true,
    "detectCredentialsAndJwts": true,
    "detectPrivateIps": true,
    "detectPii": true,
    "customTerms": ["Project-Apollo", "internal.corp.local"]
  },
  "totalScanned": 0,
  "totalHits": 0,
  "totalRedacted": 0,
  "totalLocalRerouted": 0,
  "totalBlocked": 0,
  "categoryCounts": {},
  "recentEvents": []
}
```

| 字段 | 类型 | 默认值 | 说明 |
| --- | --- | --- | --- |
| `action` | string | `"redact"` | 可选：`off` / `audit_only` / `redact` / `route_local` / `block` |
| `reversibleRedaction` | bool | `true` | `true` 使用 `<<DLP:CAT:N>>` 并在响应中本地还原；`false` 使用 `[REDACTED:CAT]` |
| `strictLocalOnly` | bool | `false` | 强制敏感流量走本地模型或拒绝外发 |
| `exemptLocalUpstreams` | bool | `true` | 对 `localhost`、`127.0.0.0/8`、`0.0.0.0`、`::1` 跳过脱敏 |
| `customTerms` | string[] | `[]` | Unicode 大小写不敏感字面子串（最短 2 字符） |

## 环境变量与端口分配表

| 环境变量 / 端口 | 默认值 | 作用范围 | 说明 |
| --- | --- | --- | --- |
| `MATEONE_DATA_DIR` | `~/.mateone` | Rust 全服务 | 覆盖本地状态与配置根目录 |
| `MATEONE_BRIDGE_ADDR` | `127.0.0.1:8081` | `llm-bridge` | 四协议桥接与 DLP HTTP 监听地址 |
| `MATEONE_LOCAL_TOKEN` | 空 | `mcp-gateway` / `agent-runtime` | 回环地址访问 `:8084/mcp` 的可选 Bearer 令牌 |
| `POSTGRES_PASSWORD` | 无 | Java / Compose | 数据库密码（生产必填） |
| `MATEONE_JWT_SECRET` | 无 | Java / Compose | JWT 签名密钥（≥32 字节） |
| `MATEONE_CRYPTO_KEY` | 无 | Java / Compose | AES-256 主密钥（32 字节） |
| `MATEONE_CORS_ALLOWED_ORIGINS` | 无 | Java / Compose | 允许访问控台的 Web 域名列表 |
| `MATEONE_LOCAL_SKIP_ENABLED` | `true`（开发） | Java / Compose | 生产环境必须设为 `false` |
| `:8081` / `:8082` / `:8083` / `:8084` | 本机回环 | Rust 数据平面 | `llm-bridge` / `agent-runtime` / `relay` / `mcp-gateway` |
| `:5173` / `:3000` / `:18080` | 开发 / 容器 | Web & Java | Vite Dev / Compose Web / Java 控制平面 |

## 下一步

- 测试 DLP 配置与 Dry-Run 接口：[本地 DLP 脱敏机制](../security/dlp.md)
- 配置团队 Compose 环境变量：[私有化部署与权限审计](../engineering/self-hosting.md)
- 排查端口占用与配置异常：[常见报错与排查](troubleshooting.md)
