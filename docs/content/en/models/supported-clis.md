# 30 Supported CLIs Matrix

MateOne auto-detects **30 AI coding CLIs** in `PATH` (9 domestic + 21 global, including **16 ACP warm-pooled CLIs**). Use this matrix to compare protocol type, auth inspection, warm-pool reuse, and local `:8081` bridge support.

## Domestic Ecosystem CLIs (9)

| `kind` | Display Name | Binary | Protocol | Auth / Config Check | ACP Pool | Local Bridge |
| --- | --- | --- | --- | --- | --- | --- |
| `kimi-code` | Kimi Code CLI | `kimi` | `acp-stdio` | `kimi login` / `~/.kimi-code/config.toml` | Yes | Yes |
| `deepseek-harness` | DeepSeek Harness | `dsh` | `acp-stdio / headless` | `DEEPSEEK_API_KEY` / `~/.deepseek/` | Yes | Yes |
| `qoder` | Qoder CLI | `qodercli` | `acp-stdio / stream-json` | `qodercli login` / `~/.qoder*` | Yes | Native URL only |
| `qwen-code` | Qwen Code CLI | `qwen` | `acp-stdio / stream-json` | `~/.qwen` OAuth / `DASHSCOPE_API_KEY` | Yes | Yes |
| `codebuddy` | CodeBuddy CLI | `codebuddy` | `acp-stdio / stream-json` | `CODEBUDDY_API_KEY` / `~/.codebuddy` | Yes | Yes |
| `workbuddy` | WorkBuddy (Tencent) | `workbuddy` | `acp-stdio / stream-json` | `WORKBUDDY_API_KEY` / `~/.workbuddy` | Yes | Yes |
| `taiyi` | Taiyi Work CLI | `taiyi` | `exec-jsonl / mcp` | `taiyi status --json` / `~/.taiyi/desktop.json` | No | Yes |
| `iflow` | iFlow CLI | `iflow` | `acp-stdio` | `~/.iflow` credentials | Yes | Yes |
| `trae` | Trae CLI | `trae` | `stdio` | `~/.trae` credentials | No | Yes |

## Global Ecosystem CLIs (21)

| `kind` | Display Name | Binary | Protocol | Auth / Config Check | ACP Pool | Local Bridge |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | Claude Code | `claude` | `stream-json` | `claude login` / `~/.claude/settings*.json` | No | Yes |
| `codex` | Codex CLI | `codex` | `app-server-jsonrpc` | `codex login` / `~/.codex/config.toml` | App Server | Yes |
| `gemini-cli` | Gemini CLI | `gemini` | `acp-stdio` | `~/.gemini/settings.json` / `GEMINI_API_KEY` | Yes | Yes |
| `cursor-agent` | Cursor Agent CLI | `cursor-agent` | `stream-json` | `cursor-agent login` / `~/.cursor` | No | Yes |
| `opencode` | OpenCode / ACP | `opencode` | `acp-stdio` | `~/.local/share/opencode/auth.json` | Yes | Yes |
| `pi` | Pi Coding Agent | `pi` | `pi-json` | `~/.pi/agent/auth.json` | No | Yes |
| `aider` | Aider CLI | `aider` | `headless-text` | `~/.aider.conf.yml` / provider key | No | Yes |
| `github-copilot` | GitHub Copilot CLI | `copilot` | `acp-stdio / programmatic` | `copilot /login` / `~/.copilot/config.json` | Yes | Yes |
| `goose` | Goose CLI (Block) | `goose` | `acp-stdio / stream-json` | `~/.config/goose/config.yaml` | Yes | Yes |
| `amp` | Amp CLI (Sourcegraph) | `amp` | `stream-json` | `amp login` / `AMP_API_KEY` | No | Yes |
| `droid` | Factory Droid CLI | `droid` | `exec-jsonl` | `~/.factory/auth.json` | No | Yes |
| `cline` | Cline CLI | `cline` | `headless-json` | `cline auth` / `~/.cline/config.json` | No | Yes |
| `kiro` | Kiro CLI (AWS) | `kiro-cli` | `acp-stdio / headless` | `kiro-cli login` / `~/.kiro/settings/cli.json` | Yes | Yes |
| `auggie` | Augment Code CLI | `auggie` | `acp-stdio / headless` | `auggie login` / `~/.augment/settings.json` | Yes | Yes |
| `kilo` | Kilo Code CLI | `kilo` | `acp-stdio / headless` | `kilo auth` / `~/.kilo/config.json` | Yes | Yes |
| `crush` | Charm Crush CLI | `crush` | `headless-text` | `~/.config/crush/crush.json` | No | Yes |
| `vibe` | Mistral Vibe CLI | `vibe` | `acp-stdio / headless` | `MISTRAL_API_KEY` / `~/.vibe/config.toml` | Yes | Yes |
| `openhands` | OpenHands CLI | `openhands` | `headless-text` | `LLM_API_KEY` / `~/.openhands/config.toml` | No | Yes |
| `rovo-dev` | Rovo Dev CLI | `acli` | `acp-stdio / headless` | `acli rovodev auth login` / `~/.rovodev/config.yml` | Yes | Yes |
| `roo-code` | Roo Code CLI | `roo` | `stream-json` | `roo auth` / `~/.roo/config.json` | No | Yes |
| `plandex` | Plandex CLI | `plandex` | `headless-text` | `~/.plandex/auth.json` | No | Yes |

## Notes & Local Discovery Check

Check installed CLI paths from any shell (use `where.exe` on Windows):

```bash
for bin in claude codex gemini kimi qwen dsh opencode aider goose kiro-cli; do
  command -v "$bin" || echo "missing: $bin"
done
```

- **Custom binary path**: If a CLI sits outside standard `PATH`, paste its full path into that peer card and rescan.
- **Broken shim filtering**: The probe parses version output and excludes broken cross-architecture npm wrappers.
- **Base URL restriction**: `qoder` disables custom base URL overrides and runs with native auth only.

## Next Steps

- Copy setup snippets for popular CLIs: [CLI & Model Setup Guides](cli-setup-guides.md)
- Learn ACP warm pooling and handoffs: [Unified CLI Management](../workspace/cli-management.md)
- Fix `[CLI_LOGIN_REQUIRED]` and probe errors: [Troubleshooting](../support/troubleshooting.md)
