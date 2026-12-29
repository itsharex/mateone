# 主流 CLI 与模型接入指南

读完这页，你可以直接复制安装与登录命令，快速接入 Claude Code、Codex CLI、Gemini CLI、Kimi Code、Qwen Code、DeepSeek Harness，以及本地 Ollama / LM Studio / Magpie 与云端 API 供应商。

## Claude Code / Codex CLI / Gemini CLI

在终端安装并登录任意一款后，回到 MateOne 点击「重新扫描本机 CLI」即可识别（运行目录：任意终端）：

```bash
# Install & authenticate Claude Code
npm i -g @anthropic-ai/claude-code
claude login

# Install & authenticate Codex CLI (App Server JSON-RPC)
npm i -g @openai/codex
codex login

# Install & authenticate Gemini CLI (ACP warm pool)
npm i -g @google/gemini-cli
gemini
```

## Kimi Code / Qwen Code / DeepSeek Harness

这三款均支持 **ACP 暖连接池**，同目录追问直接复用常驻进程（运行目录：任意终端）：

```bash
# Kimi Code CLI
curl -fsSL https://code.kimi.com/install.sh | bash
kimi login

# Qwen Code CLI
npm i -g @qwen-code/qwen-code
qwen

# DeepSeek Harness (dsh)
npm i -g @deepseek-ai/dsh
export DEEPSEEK_API_KEY="sk-your-key"
```

## 本地运行时（Ollama / LM Studio / Magpie）

启动本地模型服务后，在「设置 → 模型供应商」点击探测即可自动导入可用模型：

```bash
# Ollama (:11434)
curl -fsS http://127.0.0.1:11434/api/tags

# LM Studio (:1234)
curl -fsS http://127.0.0.1:1234/v1/models

# Magpie (:3425)
curl -fsS http://127.0.0.1:3425/v1/models
```

![模型端点探测：自动验证本地与远程推理服务连通性](../../../public/screens/zh-CN-probe.webp)

> **注意**：若系统开启了全局 HTTP 代理，请把 `127.0.0.1` 和 `localhost` 加入 `NO_PROXY`，避免本地探测返回空结果或超时。

## 自定义 API 供应商与四协议桥接

没有 CLI 官方订阅时，可以在 MateOne 中添加 OpenAI、Anthropic、DeepSeek 或任意兼容端点，并让 `:8081` 的 `llm-bridge` 在 **OpenAI Chat / OpenAI Responses / Anthropic Messages / Gemini** 之间实时互转（含图片多模态字段）。

![接入 API 供应商：填写 Base URL 与 API Key](../../../public/screens/zh-CN-provider.webp)

![供应商预设：一键填入主流服务商默认端点](../../../public/screens/zh-CN-presets.webp)

![协议选择：支持 OpenAI / Anthropic / Gemini 格式切换](../../../public/screens/zh-CN-protocol.webp)

![模型路由策略：按场景指定默认模型与备用路由](../../../public/screens/zh-CN-routing.webp)

## 下一步

- 查全量 30 款 CLI 的协议与登录自检表：[30 款 CLI 兼容总表](supported-clis.md)
- 开启云端请求离机前脱敏：[本地 DLP 脱敏机制](../security/dlp.md)
- 解决登录失效、代理劫持或限流：[常见报错与排查](../support/troubleshooting.md)
