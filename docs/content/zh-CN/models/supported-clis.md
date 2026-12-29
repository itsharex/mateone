# 30 款 AI 编程 CLI 兼容总表

MateOne 自动探测本机 `PATH` 中的 **30 款 AI 编程 CLI**（国产 9 款 + 国际 21 款，其中 **16 款支持 ACP 暖连接池**）。读完这页，你可以按协议类型、认证方式、ACP 暖池与本地桥接支持度选型并排查未识别的命令。

## 国产生态 CLI（9 款）

| 标识 (`kind`) | 工具名称 | 命令 | 协议 | 登录 / 配置自检 | ACP 暖池 | 本地桥接 |
| --- | --- | --- | --- | --- | --- | --- |
| `kimi-code` | Kimi Code CLI | `kimi` | `acp-stdio` | `kimi login` / `~/.kimi-code/config.toml` | 是 | 支持 |
| `deepseek-harness` | DeepSeek Harness | `dsh` | `acp-stdio / headless` | `DEEPSEEK_API_KEY` / `~/.deepseek/` | 是 | 支持 |
| `qoder` | Qoder CLI | `qodercli` | `acp-stdio / stream-json` | `qodercli login` / `~/.qoder*` | 是 | 仅原生 URL |
| `qwen-code` | Qwen Code CLI | `qwen` | `acp-stdio / stream-json` | `~/.qwen` OAuth / `DASHSCOPE_API_KEY` | 是 | 支持 |
| `codebuddy` | CodeBuddy CLI | `codebuddy` | `acp-stdio / stream-json` | `CODEBUDDY_API_KEY` / `~/.codebuddy` | 是 | 支持 |
| `workbuddy` | WorkBuddy (腾讯) | `workbuddy` | `acp-stdio / stream-json` | `WORKBUDDY_API_KEY` / `~/.workbuddy` | 是 | 支持 |
| `taiyi` | 太一工作 CLI | `taiyi` | `exec-jsonl / mcp` | `taiyi status --json` / `~/.taiyi/desktop.json` | 否 | 支持 |
| `iflow` | iFlow CLI | `iflow` | `acp-stdio` | `~/.iflow` 凭证 | 是 | 支持 |
| `trae` | Trae CLI | `trae` | `stdio` | `~/.trae` 凭证 | 否 | 支持 |

## 全球生态 CLI（21 款）

| 标识 (`kind`) | 工具名称 | 命令 | 协议 | 登录 / 配置自检 | ACP 暖池 | 本地桥接 |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | Claude Code | `claude` | `stream-json` | `claude login` / `~/.claude/settings*.json` | 否 | 支持 |
| `codex` | Codex CLI | `codex` | `app-server-jsonrpc` | `codex login` / `~/.codex/config.toml` | App Server | 支持 |
| `gemini-cli` | Gemini CLI | `gemini` | `acp-stdio` | `~/.gemini/settings.json` / `GEMINI_API_KEY` | 是 | 支持 |
| `cursor-agent` | Cursor Agent CLI | `cursor-agent` | `stream-json` | `cursor-agent login` / `~/.cursor` | 否 | 支持 |
| `opencode` | OpenCode / ACP | `opencode` | `acp-stdio` | `~/.local/share/opencode/auth.json` | 是 | 支持 |
| `pi` | Pi Coding Agent | `pi` | `pi-json` | `~/.pi/agent/auth.json` | 否 | 支持 |
| `aider` | Aider CLI | `aider` | `headless-text` | `~/.aider.conf.yml` / 供应商 Key | 否 | 支持 |
| `github-copilot` | GitHub Copilot CLI | `copilot` | `acp-stdio / programmatic` | `copilot /login` / `~/.copilot/config.json` | 是 | 支持 |
| `goose` | Goose CLI (Block) | `goose` | `acp-stdio / stream-json` | `~/.config/goose/config.yaml` | 是 | 支持 |
| `amp` | Amp CLI (Sourcegraph) | `amp` | `stream-json` | `amp login` / `AMP_API_KEY` | 否 | 支持 |
| `droid` | Factory Droid CLI | `droid` | `exec-jsonl` | `~/.factory/auth.json` | 否 | 支持 |
| `cline` | Cline CLI | `cline` | `headless-json` | `cline auth` / `~/.cline/config.json` | 否 | 支持 |
| `kiro` | Kiro CLI (AWS) | `kiro-cli` | `acp-stdio / headless` | `kiro-cli login` / `~/.kiro/settings/cli.json` | 是 | 支持 |
| `auggie` | Augment Code CLI | `auggie` | `acp-stdio / headless` | `auggie login` / `~/.augment/settings.json` | 是 | 支持 |
| `kilo` | Kilo Code CLI | `kilo` | `acp-stdio / headless` | `kilo auth` / `~/.kilo/config.json` | 是 | 支持 |
| `crush` | Charm Crush CLI | `crush` | `headless-text` | `~/.config/crush/crush.json` | 否 | 支持 |
| `vibe` | Mistral Vibe CLI | `vibe` | `acp-stdio / headless` | `MISTRAL_API_KEY` / `~/.vibe/config.toml` | 是 | 支持 |
| `openhands` | OpenHands CLI | `openhands` | `headless-text` | `LLM_API_KEY` / `~/.openhands/config.toml` | 否 | 支持 |
| `rovo-dev` | Rovo Dev CLI | `acli` | `acp-stdio / headless` | `acli rovodev auth login` / `~/.rovodev/config.yml` | 是 | 支持 |
| `roo-code` | Roo Code CLI | `roo` | `stream-json` | `roo auth` / `~/.roo/config.json` | 否 | 支持 |
| `plandex` | Plandex CLI | `plandex` | `headless-text` | `~/.plandex/auth.json` | 否 | 支持 |

## 能力说明与探测校验

在任意终端批量检查本机已安装路径（Windows 请改用 `where.exe`）：

```bash
for bin in claude codex gemini kimi qwen dsh opencode aider goose kiro-cli; do
  command -v "$bin" || echo "missing: $bin"
done
```

- **自定义路径**：若工具在自定义目录未被扫描到，填入该 CLI 卡片的「自定义可执行文件路径」后重新扫描。
- **损坏 Shim 过滤**：扫描器会解析版本输出，自动剔除跨架构残留的损坏 npm wrapper。
- **自定义 Base URL 限制**：`qoder` 当前不支持自定义 Base URL，仅使用原生登录通道。

## 下一步

- 复制高频 CLI 与本地模型配置：[主流 CLI 与模型接入指南](cli-setup-guides.md)
- 了解 ACP 暖池与会话接力：[统一纳管多款 CLI](../workspace/cli-management.md)
- 排查 `[CLI_LOGIN_REQUIRED]` 等报错：[常见报错与排查](../support/troubleshooting.md)
