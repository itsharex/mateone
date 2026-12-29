# 本地 DLP 脱敏机制

在任何请求离开本机发往云端模型之前，MateOne 的本地 Rust DLP 引擎（`127.0.0.1:8081`）会扫描出站 JSON 载荷，将密钥、凭证、内网 IP 与 PII 替换为占位符，并在响应返回时于本地按需还原。读完这页，你可以看清拦截流向、5 类内置规则、通过 `curl` 做 Dry-Run 验证，以及配置自定义敏感词。

## 拦截原理与数据流向

DLP 检查运行在本地桥接服务（`:8081`）内，策略与审计台账保存在 `~/.mateone/dlp-policy.json`（可通过环境变量 `MATEONE_DATA_DIR` 覆盖目录），写入时使用临时文件原子替换。

```mermaid
sequenceDiagram
  participant C as MateOne / CLI
  participant B as 本地 Rust 桥接 (:8081)
  participant L as 审计台账 (dlp-policy.json)
  participant U as 云端 LLM API
  C->>B: 发送包含敏感字段的请求
  B->>B: sanitize_json_payload()
  B->>L: 仅记录掩码预览与计数
  B->>U: 发送 <<DLP:CATEGORY:N>> 占位符
  U-->>B: 返回含占位符的模型响应
  B->>B: restore_json_placeholders()
  B-->>C: 本地还原原始值
```

- **本地上游免检**：默认 `exemptLocalUpstreams: true`。目标地址解析为 `localhost`、`127.0.0.0/8`、`0.0.0.0` 或 `::1` 时跳过脱敏。
- **协议元数据保护**：`model`、`role`、`type`、`id`、`name`、`tool_use_id`、`tool_call_id`、`finish_reason`、`stop_reason`、`object`、`index` 等键不参与文本替换，避免破坏工具调用协议。

## 5 种处置动作与内置检测规则

### 处置动作（`action`）

| 取值 | 命中后行为 | 云端接收到的内容 | 适用场景 |
| --- | --- | --- | --- |
| `redact`（默认） | 替换为占位符并放行；开启 `reversibleRedaction` 时在响应中还原 | 仅 `<<DLP:...>>` 或 `[REDACTED:...]` | 日常开发，兼顾上下文连续与密钥不离机 |
| `route_local` | 将请求改路由至本机可用模型（Ollama / LM Studio / Magpie） | 无（不发往云端） | 强保密代码或内网故障日志 |
| `block` | 直接拒绝本次出站请求 | 无（不发往云端） | 合规红线仓库，宁可中断也不外发 |
| `audit_only` | 放行原文，仅写入脱敏审计事件 | 原始文本 | 上线前灰度评估误报率 |
| `off` | 关闭 DLP 扫描 | 原始文本 | 仅用于纯脱敏测试对照 |

### 内置规则开关（全部默认开启）

| 配置键 | 检测范围与匹配特征 | 占位符类别 | 审计掩码预览 |
| --- | --- | --- | --- |
| `detectApiKeys` | `sk-ant-`、`sk-proj-`、`sk-`、`github_pat_`、`ghp_`、`gho_`、`glpat-`、`xoxb-`、`xoxp-`、`AIza`、`AKIA` | `API_KEY` | `sk-****cdef` |
| `detectPrivateKeys` | `-----BEGIN ... PRIVATE KEY-----` PEM 私钥块 | `PRIVATE_KEY` | `PEM-KEY****` |
| `detectCredentialsAndJwts` | `scheme://user:pass@host` URL 凭证、`Bearer <token>`（≥10 字符）、`eyJ...` 三段式 JWT（≥24 字符），以及键名含 `api_key`、`access_token`、`refresh_token`、`client_secret`、`private_key`、`token`、`secret`、`password`、`jwt` 的赋值 | `CREDENTIAL` | `adm****Pass` |
| `detectPrivateIps` | RFC 1918 内网 IPv4：`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16` | `PRIVATE_IP` | `10.20.*.*` |
| `detectPii` | 18 位中国身份证号（GB 11643 校验位）、11 位手机号（`1[3-9]...`）、16–19 位银行卡号（Luhn 校验）、美国 SSN（`ddd-dd-dddd`） | `PII` | `138****5678` |

## 脱敏前后对比示例与 Dry-Run 验证

| 原始输入片段 | 可逆模式（`reversibleRedaction: true`） | 不可逆模式（`reversibleRedaction: false`） |
| --- | --- | --- |
| `sk-proj-demo1234567890abcdef` | `<<DLP:API_KEY:1>>` | `[REDACTED:API_KEY]` |
| `postgres://admin:S3cr3tPass@10.20.3.4:5432/prod` | `postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod` | `postgres://[REDACTED:CREDENTIAL]@[REDACTED:PRIVATE_IP]:5432/prod` |
| `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig` | `Authorization: Bearer <<DLP:CREDENTIAL:1>>` | `Authorization: Bearer [REDACTED:CREDENTIAL]` |
| `http://192.168.10.25:8080` | `http://<<DLP:PRIVATE_IP:1>>:8080` | `http://[REDACTED:PRIVATE_IP]:8080` |

在任意终端调用 `:8081` 的 Dry-Run 扫描接口（`record: false` 表示不计入审计统计）：

```bash
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/scan \
  -H 'Content-Type: application/json' \
  -d '{
    "text": "Connect postgres://admin:S3cr3tPass@10.20.3.4:5432/prod using sk-proj-demo1234567890abcdef",
    "targetUpstream": "https://api.openai.com/v1/chat/completions",
    "record": false
  }'
```

返回结果示例：

```json
{
  "hit": true,
  "localExempt": false,
  "wouldAction": "redacted",
  "findings": [
    {
      "category": "api_key",
      "label": "OpenAI Project Key",
      "previewMasked": "sk-****cdef",
      "count": 1
    },
    {
      "category": "credential",
      "label": "URL Credential",
      "previewMasked": "adm****Pass",
      "count": 1
    },
    {
      "category": "private_ip",
      "label": "Private IPv4",
      "previewMasked": "10.20.*.*",
      "count": 1
    }
  ],
  "redactedText": "Connect postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod using <<DLP:API_KEY:1>>",
  "replacementCount": 3
}
```

## 配置策略、自定义敏感词与审计台账

通过 `PUT http://127.0.0.1:8081/v1/dlp/config` 更新 `~/.mateone/dlp-policy.json`（运行目录：任意终端）：

```bash
curl -fsS -X PUT http://127.0.0.1:8081/v1/dlp/config \
  -H 'Content-Type: application/json' \
  -d '{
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
  }'
```

查看累计统计与最近 50 条掩码审计事件，或重置台账（保留策略配置）：

```bash
# Inspect aggregate counters and latest 50 masked audit events
curl -fsS http://127.0.0.1:8081/v1/dlp/summary

# Reset counters and events while keeping your policy config
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/reset
```

审计台账仅记录 `previewMasked`、分类名、计数、目标主机与处置动作，不会把原始密钥写入 `dlp-policy.json`。

> **已知边界**：
> 1. `customTerms` 执行 Unicode 大小写不敏感的**字面子串匹配**（最短 2 个字符，自动去重），不支持任意正则表达式。
> 2. 绕过 `:8081` 本地桥接直接直连云端的外部 CLI 流量不会被 HTTP DLP 拦截。请将支持自定义 Base URL 的 CLI 指向 `http://127.0.0.1:8081`，或在 MateOne 托管桥接模式下运行。

[TODO: 截图/GIF - 设置 → 安全与 DLP 面板，标注动作策略切换、5 类规则开关、自定义敏感词输入框与最近 50 条脱敏审计记录表]

## 下一步

- 跑通安装与首个任务：[3 分钟快速开始](../start/quickstart.md)
- 查看会话与配置本地落盘目录：[本地数据与存储边界](data-privacy.md)
- 排查误拦或桥接连接问题：[常见问题排查](../support/troubleshooting.md)
