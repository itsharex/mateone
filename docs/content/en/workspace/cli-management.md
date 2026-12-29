# Unified CLI Management

After reading this page, you can auto-discover 30 local AI coding CLIs from one panel, reuse 16 ACP warm-pooled processes to cut cold-start latency, switch between native login and the `:8081` local bridge, and hand off sessions across engines without losing context.

## Auto-Discovery & 16 ACP Warm-Pooled CLIs

Open Settings → Model Providers → Local CLI Peers and scan `PATH` to detect all **30 supported CLIs** (9 domestic + 21 global). The scanner reads default model names from TOML / JSON / YAML configs and filters broken cross-architecture npm shims.

- **16 ACP warm-pooled CLIs**: `kimi-code`, `opencode`, `gemini-cli`, `qoder`, `qwen-code`, `codebuddy`, `workbuddy`, `iflow`, `deepseek-harness`, `github-copilot`, `goose`, `kiro`, `auggie`, `kilo`, `vibe`, `rovo-dev`, plus `codex` App Server. Follow-up turns reuse warm processes (up to 2 per profile, recycled after 3 min idle).
- **Read-only batch probe**: Click Batch Test to check ready CLIs sequentially in `plan` mode and report pass count and latency.
- **Pure-chat sandbox**: When no project folder is bound, sessions run inside `~/.mateone/pure-chat-sandbox` so CLIs do not scan unrelated repos or write stray files.

![Local CLI Peers panel showing detected binaries, protocol tags, and auth state](../../../public/screens/en-cli.webp)

## Credential Modes & Env Isolation

Toggle credential mode directly in the composer. Environment variables are injected per child process without mutating your global shell profile.

| Aspect | Native CLI Auth (Default) | Local Bridge (`:8081`) |
| --- | --- | --- |
| Auth source | Existing local login (`claude login`, `codex login`, etc.) | API keys or local Ollama / LM Studio / Magpie in MateOne |
| Protocol path | Connects straight to the CLI vendor endpoint | Translated via `llm-bridge` (`:8081`) across OpenAI Chat / Responses, Anthropic, and Gemini |
| Multimodal images | Native CLI flags (`codex -i`, `opencode -f`, `aider --read`) | Converts `image_url`, `input_image`, and `inlineData` automatically |
| DLP scanning | Requires custom base URL pointing to `:8081` | Routed through `:8081` local DLP by default |
| Best for | Reusing an existing vendor subscription | Driving any CLI with local models or a single API key |

![Native CLI auth mode reusing existing local credentials](../../../public/screens/en-native.webp)

![Local bridge mode driving a CLI through local runtimes or custom API keys](../../../public/screens/en-local.webp)

> **Note:** `qoder` does not allow custom base URL overrides. For all other supported CLIs, `agent-runtime` injects loopback bridge URLs per process in Bridge mode.

## Sessions, Context Injection & Handoffs

- **Scoped context**: Attach `@file`, `@git-diff`, `@memory`, `@skill`, or `@mcp` instead of dumping an entire repo into the prompt.
- **Cross-engine handoff**: Run `` `/handoff` `` to switch between Claude Code, Codex, Pi, and ACP peers while keeping session context and workspace.
- **Context compaction**: Run `` `/compact` `` on long threads to create a structured summary checkpoint.
- **Crash recovery**: After an unexpected exit, reopening MateOne resumes unfinished tasks from local persistent state.

![Chat workspace with attached project context and right-hand file inspector](../../../public/screens/en-chat.webp)

![Slash command and @ context palette in the composer](../../../public/screens/en-palette.webp)

## Next Steps

- Check protocol and capability flags: [30 Supported CLIs Matrix](../models/supported-clis.md)
- Copy install and login snippets: [CLI & Model Setup Guides](../models/cli-setup-guides.md)
- Compare two models side by side: [Arena Comparison](arena.md)
- Verify outbound redaction: [Local DLP Redaction](../security/dlp.md)
