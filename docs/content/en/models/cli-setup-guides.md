# CLI & Model Setup Guides

Copy the install and login commands below to connect Claude Code, Codex CLI, Gemini CLI, Kimi Code, Qwen Code, DeepSeek Harness, local runtimes (Ollama / LM Studio / Magpie), and custom API providers.

## Claude Code / Codex CLI / Gemini CLI

After installing and authenticating in your terminal, rescan inside MateOne (any shell directory):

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

All three support **ACP warm pooling**, reusing resident processes across follow-up turns in the same workspace:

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

## Local Runtimes (Ollama / LM Studio / Magpie)

Verify your local inference service responds, then probe inside Settings → Model Providers:

```bash
# Ollama (:11434)
curl -fsS http://127.0.0.1:11434/api/tags

# LM Studio (:1234)
curl -fsS http://127.0.0.1:1234/v1/models

# Magpie (:3425)
curl -fsS http://127.0.0.1:3425/v1/models
```

![Endpoint probe verifying connectivity to local and remote model runtimes](../../../public/screens/en-probe.webp)

> **Note:** If a global HTTP proxy is set, add `127.0.0.1` and `localhost` to `NO_PROXY` so loopback probes do not time out.

## Custom API Providers & 4-Way Protocol Bridge

If you do not hold a vendor CLI subscription, configure OpenAI, Anthropic, DeepSeek, or any compatible endpoint. MateOne's `:8081` `llm-bridge` translates **OpenAI Chat / OpenAI Responses / Anthropic Messages / Gemini** (including images) in real time.

![Add API provider screen with base URL and key fields](../../../public/screens/en-provider.webp)

![Provider presets populating default endpoints quickly](../../../public/screens/en-presets.webp)

![Wire protocol selector for OpenAI, Anthropic, and Gemini](../../../public/screens/en-protocol.webp)

![Model routing configuration mapping tasks to fallback routes](../../../public/screens/en-routing.webp)

## Next Steps

- See all 30 CLIs and capability flags: [30 Supported CLIs Matrix](supported-clis.md)
- Redact secrets before cloud egress: [Local DLP Redaction](../security/dlp.md)
- Resolve auth, proxy, or rate-limit errors: [Troubleshooting](../support/troubleshooting.md)
