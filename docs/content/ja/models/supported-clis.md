# 30 種 CLI 互換マトリクス

MateOne は `PATH` 上の **30 種の AI コーディング CLI**（中国国内向け 9 + グローバル 21、うち **16 種が ACP 暖プール対応**）を自動検出します。通信方式・認証確認・ローカル `:8081` ブリッジ対応状況の一覧です。

## 国内エコシステム CLI（9 種）

| `kind` | ツール名 | コマンド | プロトコル | 認証 / 設定確認 | ACP 暖プール | ブリッジ |
| --- | --- | --- | --- | --- | --- | --- |
| `kimi-code` | Kimi Code CLI | `kimi` | `acp-stdio` | `kimi login` / `~/.kimi-code/config.toml` | 対応 | 対応 |
| `deepseek-harness` | DeepSeek Harness | `dsh` | `acp-stdio / headless` | `DEEPSEEK_API_KEY` / `~/.deepseek/` | 対応 | 対応 |
| `qoder` | Qoder CLI | `qodercli` | `acp-stdio / stream-json` | `qodercli login` / `~/.qoder*` | 対応 | 純正 URL のみ |
| `qwen-code` | Qwen Code CLI | `qwen` | `acp-stdio / stream-json` | `~/.qwen` OAuth / `DASHSCOPE_API_KEY` | 対応 | 対応 |
| `codebuddy` | CodeBuddy CLI | `codebuddy` | `acp-stdio / stream-json` | `CODEBUDDY_API_KEY` / `~/.codebuddy` | 対応 | 対応 |
| `workbuddy` | WorkBuddy (Tencent) | `workbuddy` | `acp-stdio / stream-json` | `WORKBUDDY_API_KEY` / `~/.workbuddy` | 対応 | 対応 |
| `taiyi` | Taiyi Work CLI | `taiyi` | `exec-jsonl / mcp` | `taiyi status --json` / `~/.taiyi/desktop.json` | 非対応 | 対応 |
| `iflow` | iFlow CLI | `iflow` | `acp-stdio` | `~/.iflow` 認証情報 | 対応 | 対応 |
| `trae` | Trae CLI | `trae` | `stdio` | `~/.trae` 認証情報 | 非対応 | 対応 |

## グローバル CLI（21 種）

| `kind` | ツール名 | コマンド | プロトコル | 認証 / 設定確認 | ACP 暖プール | ブリッジ |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | Claude Code | `claude` | `stream-json` | `claude login` / `~/.claude/settings*.json` | 非対応 | 対応 |
| `codex` | Codex CLI | `codex` | `app-server-jsonrpc` | `codex login` / `~/.codex/config.toml` | App Server | 対応 |
| `gemini-cli` | Gemini CLI | `gemini` | `acp-stdio` | `~/.gemini/settings.json` / `GEMINI_API_KEY` | 対応 | 対応 |
| `cursor-agent` | Cursor Agent CLI | `cursor-agent` | `stream-json` | `cursor-agent login` / `~/.cursor` | 非対応 | 対応 |
| `opencode` | OpenCode / ACP | `opencode` | `acp-stdio` | `~/.local/share/opencode/auth.json` | 対応 | 対応 |
| `pi` | Pi Coding Agent | `pi` | `pi-json` | `~/.pi/agent/auth.json` | 非対応 | 対応 |
| `aider` | Aider CLI | `aider` | `headless-text` | `~/.aider.conf.yml` / プロバイダ Key | 非対応 | 対応 |
| `github-copilot` | GitHub Copilot CLI | `copilot` | `acp-stdio / programmatic` | `copilot /login` / `~/.copilot/config.json` | 対応 | 対応 |
| `goose` | Goose CLI (Block) | `goose` | `acp-stdio / stream-json` | `~/.config/goose/config.yaml` | 対応 | 対応 |
| `amp` | Amp CLI (Sourcegraph) | `amp` | `stream-json` | `amp login` / `AMP_API_KEY` | 非対応 | 対応 |
| `droid` | Factory Droid CLI | `droid` | `exec-jsonl` | `~/.factory/auth.json` | 非対応 | 対応 |
| `cline` | Cline CLI | `cline` | `headless-json` | `cline auth` / `~/.cline/config.json` | 非対応 | 対応 |
| `kiro` | Kiro CLI (AWS) | `kiro-cli` | `acp-stdio / headless` | `kiro-cli login` / `~/.kiro/settings/cli.json` | 対応 | 対応 |
| `auggie` | Augment Code CLI | `auggie` | `acp-stdio / headless` | `auggie login` / `~/.augment/settings.json` | 対応 | 対応 |
| `kilo` | Kilo Code CLI | `kilo` | `acp-stdio / headless` | `kilo auth` / `~/.kilo/config.json` | 対応 | 対応 |
| `crush` | Charm Crush CLI | `crush` | `headless-text` | `~/.config/crush/crush.json` | 非対応 | 対応 |
| `vibe` | Mistral Vibe CLI | `vibe` | `acp-stdio / headless` | `MISTRAL_API_KEY` / `~/.vibe/config.toml` | 対応 | 対応 |
| `openhands` | OpenHands CLI | `openhands` | `headless-text` | `LLM_API_KEY` / `~/.openhands/config.toml` | 非対応 | 対応 |
| `rovo-dev` | Rovo Dev CLI | `acli` | `acp-stdio / headless` | `acli rovodev auth login` / `~/.rovodev/config.yml` | 対応 | 対応 |
| `roo-code` | Roo Code CLI | `roo` | `stream-json` | `roo auth` / `~/.roo/config.json` | 非対応 | 対応 |
| `plandex` | Plandex CLI | `plandex` | `headless-text` | `~/.plandex/auth.json` | 非対応 | 対応 |

## 補足とローカル検出コマンド

ターミナルで導入済みコマンドを一括確認できます（Windows は `where.exe`）：

```bash
for bin in claude codex gemini kimi qwen dsh opencode aider goose kiro-cli; do
  command -v "$bin" || echo "missing: $bin"
done
```

- **カスタムパス**：標準 `PATH` 外にある場合はカード内のカスタム実行パスに入力して再スキャンしてください。
- **破損 shim の除外**：バージョン出力を検査し、不完全な npm ラッパーを除外します。
- **Base URL 制限**：`qoder` はカスタム Base URL 上書き非対応のためネイティブ認証のみ対応です。

## 次のステップ

- 主要 CLI の導入手順：[主要 CLI・モデル接続ガイド](cli-setup-guides.md)
- ACP 暖プールと引き継ぎ：[複数 CLI の統合管理](../workspace/cli-management.md)
- `[CLI_LOGIN_REQUIRED]` 等の解決：[トラブルシューティング](../support/troubleshooting.md)
