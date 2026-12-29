# Matriz de 30 CLI compatibles

MateOne detecta automáticamente **30 CLI de programación con IA** en `PATH` (9 de China + 21 globales, con **16 CLI con pool ACP persistente**). Consulta protocolos, autenticación y soporte del puente local `:8081`.

## Ecosistema de China (9 CLI)

| `kind` | Nombre | Binario | Protocolo | Verificación auth / config | Pool ACP | Puente |
| --- | --- | --- | --- | --- | --- | --- |
| `kimi-code` | Kimi Code CLI | `kimi` | `acp-stdio` | `kimi login` / `~/.kimi-code/config.toml` | Sí | Sí |
| `deepseek-harness` | DeepSeek Harness | `dsh` | `acp-stdio / headless` | `DEEPSEEK_API_KEY` / `~/.deepseek/` | Sí | Sí |
| `qoder` | Qoder CLI | `qodercli` | `acp-stdio / stream-json` | `qodercli login` / `~/.qoder*` | Sí | Solo URL nativa |
| `qwen-code` | Qwen Code CLI | `qwen` | `acp-stdio / stream-json` | `~/.qwen` OAuth / `DASHSCOPE_API_KEY` | Sí | Sí |
| `codebuddy` | CodeBuddy CLI | `codebuddy` | `acp-stdio / stream-json` | `CODEBUDDY_API_KEY` / `~/.codebuddy` | Sí | Sí |
| `workbuddy` | WorkBuddy (Tencent) | `workbuddy` | `acp-stdio / stream-json` | `WORKBUDDY_API_KEY` / `~/.workbuddy` | Sí | Sí |
| `taiyi` | Taiyi Work CLI | `taiyi` | `exec-jsonl / mcp` | `taiyi status --json` / `~/.taiyi/desktop.json` | No | Sí |
| `iflow` | iFlow CLI | `iflow` | `acp-stdio` | credenciales `~/.iflow` | Sí | Sí |
| `trae` | Trae CLI | `trae` | `stdio` | credenciales `~/.trae` | No | Sí |

## Ecosistema global (21 CLI)

| `kind` | Nombre | Binario | Protocolo | Verificación auth / config | Pool ACP | Puente |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | Claude Code | `claude` | `stream-json` | `claude login` / `~/.claude/settings*.json` | No | Sí |
| `codex` | Codex CLI | `codex` | `app-server-jsonrpc` | `codex login` / `~/.codex/config.toml` | App Server | Sí |
| `gemini-cli` | Gemini CLI | `gemini` | `acp-stdio` | `~/.gemini/settings.json` / `GEMINI_API_KEY` | Sí | Sí |
| `cursor-agent` | Cursor Agent CLI | `cursor-agent` | `stream-json` | `cursor-agent login` / `~/.cursor` | No | Sí |
| `opencode` | OpenCode / ACP | `opencode` | `acp-stdio` | `~/.local/share/opencode/auth.json` | Sí | Sí |
| `pi` | Pi Coding Agent | `pi` | `pi-json` | `~/.pi/agent/auth.json` | No | Sí |
| `aider` | Aider CLI | `aider` | `headless-text` | `~/.aider.conf.yml` / clave proveedor | No | Sí |
| `github-copilot` | GitHub Copilot CLI | `copilot` | `acp-stdio / programmatic` | `copilot /login` / `~/.copilot/config.json` | Sí | Sí |
| `goose` | Goose CLI (Block) | `goose` | `acp-stdio / stream-json` | `~/.config/goose/config.yaml` | Sí | Sí |
| `amp` | Amp CLI (Sourcegraph) | `amp` | `stream-json` | `amp login` / `AMP_API_KEY` | No | Sí |
| `droid` | Factory Droid CLI | `droid` | `exec-jsonl` | `~/.factory/auth.json` | No | Sí |
| `cline` | Cline CLI | `cline` | `headless-json` | `cline auth` / `~/.cline/config.json` | No | Sí |
| `kiro` | Kiro CLI (AWS) | `kiro-cli` | `acp-stdio / headless` | `kiro-cli login` / `~/.kiro/settings/cli.json` | Sí | Sí |
| `auggie` | Augment Code CLI | `auggie` | `acp-stdio / headless` | `auggie login` / `~/.augment/settings.json` | Sí | Sí |
| `kilo` | Kilo Code CLI | `kilo` | `acp-stdio / headless` | `kilo auth` / `~/.kilo/config.json` | Sí | Sí |
| `crush` | Charm Crush CLI | `crush` | `headless-text` | `~/.config/crush/crush.json` | No | Sí |
| `vibe` | Mistral Vibe CLI | `vibe` | `acp-stdio / headless` | `MISTRAL_API_KEY` / `~/.vibe/config.toml` | Sí | Sí |
| `openhands` | OpenHands CLI | `openhands` | `headless-text` | `LLM_API_KEY` / `~/.openhands/config.toml` | No | Sí |
| `rovo-dev` | Rovo Dev CLI | `acli` | `acp-stdio / headless` | `acli rovodev auth login` / `~/.rovodev/config.yml` | Sí | Sí |
| `roo-code` | Roo Code CLI | `roo` | `stream-json` | `roo auth` / `~/.roo/config.json` | No | Sí |
| `plandex` | Plandex CLI | `plandex` | `headless-text` | `~/.plandex/auth.json` | No | Sí |

## Notas y comprobación de rutas

Verifica qué binarios existen en tu `PATH` (en Windows usa `where.exe`):

```bash
for bin in claude codex gemini kimi qwen dsh opencode aider goose kiro-cli; do
  command -v "$bin" || echo "missing: $bin"
done
```

- **Ruta personalizada**: Si una CLI está fuera de `PATH`, pega su ruta completa en la tarjeta correspondiente y vuelve a escanear.
- **Filtro de shims rotos**: El detector valida la salida de versión y descarta wrappers npm incompletos.
- **Límite de Base URL**: `qoder` no permite sobrescribir la URL base y solo opera con inicio nativo.

## Siguientes pasos

- Comandos de configuración rápida: [Guías de conexión de CLI y modelos](cli-setup-guides.md)
- Pool ACP y traspasos: [Gestión unificada de CLI](../workspace/cli-management.md)
- Errores frecuentes de CLI: [Diagnóstico de errores](../support/troubleshooting.md)
