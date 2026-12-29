# 30종 지원 CLI 매트릭스

MateOne은 `PATH`에서 **30종 AI 코딩 CLI**(중국 내수 9 + 글로벌 21, **16종 ACP 웜 풀 지원**)를 자동 탐색합니다. 프로토콜, 인증 확인 방식, `:8081` 로컬 브리지 지원 여부를 확인하세요.

## 중국 내수 생태계 CLI(9종)

| `kind` | 도구 이름 | 명령 | 프로토콜 | 로그인 / 설정 점검 | ACP 풀 | 로컬 브리지 |
| --- | --- | --- | --- | --- | --- | --- |
| `kimi-code` | Kimi Code CLI | `kimi` | `acp-stdio` | `kimi login` / `~/.kimi-code/config.toml` | 지원 | 지원 |
| `deepseek-harness` | DeepSeek Harness | `dsh` | `acp-stdio / headless` | `DEEPSEEK_API_KEY` / `~/.deepseek/` | 지원 | 지원 |
| `qoder` | Qoder CLI | `qodercli` | `acp-stdio / stream-json` | `qodercli login` / `~/.qoder*` | 지원 | 기본 URL 전용 |
| `qwen-code` | Qwen Code CLI | `qwen` | `acp-stdio / stream-json` | `~/.qwen` OAuth / `DASHSCOPE_API_KEY` | 지원 | 지원 |
| `codebuddy` | CodeBuddy CLI | `codebuddy` | `acp-stdio / stream-json` | `CODEBUDDY_API_KEY` / `~/.codebuddy` | 지원 | 지원 |
| `workbuddy` | WorkBuddy (Tencent) | `workbuddy` | `acp-stdio / stream-json` | `WORKBUDDY_API_KEY` / `~/.workbuddy` | 지원 | 지원 |
| `taiyi` | Taiyi Work CLI | `taiyi` | `exec-jsonl / mcp` | `taiyi status --json` / `~/.taiyi/desktop.json` | 미지원 | 지원 |
| `iflow` | iFlow CLI | `iflow` | `acp-stdio` | `~/.iflow` 자격 증명 | 지원 | 지원 |
| `trae` | Trae CLI | `trae` | `stdio` | `~/.trae` 자격 증명 | 미지원 | 지원 |

## 글로벌 생태계 CLI(21종)

| `kind` | 도구 이름 | 명령 | 프로토콜 | 로그인 / 설정 점검 | ACP 풀 | 로컬 브리지 |
| --- | --- | --- | --- | --- | --- | --- |
| `claude-code` | Claude Code | `claude` | `stream-json` | `claude login` / `~/.claude/settings*.json` | 미지원 | 지원 |
| `codex` | Codex CLI | `codex` | `app-server-jsonrpc` | `codex login` / `~/.codex/config.toml` | App Server | 지원 |
| `gemini-cli` | Gemini CLI | `gemini` | `acp-stdio` | `~/.gemini/settings.json` / `GEMINI_API_KEY` | 지원 | 지원 |
| `cursor-agent` | Cursor Agent CLI | `cursor-agent` | `stream-json` | `cursor-agent login` / `~/.cursor` | 미지원 | 지원 |
| `opencode` | OpenCode / ACP | `opencode` | `acp-stdio` | `~/.local/share/opencode/auth.json` | 지원 | 지원 |
| `pi` | Pi Coding Agent | `pi` | `pi-json` | `~/.pi/agent/auth.json` | 미지원 | 지원 |
| `aider` | Aider CLI | `aider` | `headless-text` | `~/.aider.conf.yml` / 공급사 키 | 미지원 | 지원 |
| `github-copilot` | GitHub Copilot CLI | `copilot` | `acp-stdio / programmatic` | `copilot /login` / `~/.copilot/config.json` | 지원 | 지원 |
| `goose` | Goose CLI (Block) | `goose` | `acp-stdio / stream-json` | `~/.config/goose/config.yaml` | 지원 | 지원 |
| `amp` | Amp CLI (Sourcegraph) | `amp` | `stream-json` | `amp login` / `AMP_API_KEY` | 미지원 | 지원 |
| `droid` | Factory Droid CLI | `droid` | `exec-jsonl` | `~/.factory/auth.json` | 미지원 | 지원 |
| `cline` | Cline CLI | `cline` | `headless-json` | `cline auth` / `~/.cline/config.json` | 미지원 | 지원 |
| `kiro` | Kiro CLI (AWS) | `kiro-cli` | `acp-stdio / headless` | `kiro-cli login` / `~/.kiro/settings/cli.json` | 지원 | 지원 |
| `auggie` | Augment Code CLI | `auggie` | `acp-stdio / headless` | `auggie login` / `~/.augment/settings.json` | 지원 | 지원 |
| `kilo` | Kilo Code CLI | `kilo` | `acp-stdio / headless` | `kilo auth` / `~/.kilo/config.json` | 지원 | 지원 |
| `crush` | Charm Crush CLI | `crush` | `headless-text` | `~/.config/crush/crush.json` | 미지원 | 지원 |
| `vibe` | Mistral Vibe CLI | `vibe` | `acp-stdio / headless` | `MISTRAL_API_KEY` / `~/.vibe/config.toml` | 지원 | 지원 |
| `openhands` | OpenHands CLI | `openhands` | `headless-text` | `LLM_API_KEY` / `~/.openhands/config.toml` | 미지원 | 지원 |
| `rovo-dev` | Rovo Dev CLI | `acli` | `acp-stdio / headless` | `acli rovodev auth login` / `~/.rovodev/config.yml` | 지원 | 지원 |
| `roo-code` | Roo Code CLI | `roo` | `stream-json` | `roo auth` / `~/.roo/config.json` | 미지원 | 지원 |
| `plandex` | Plandex CLI | `plandex` | `headless-text` | `~/.plandex/auth.json` | 미지원 | 지원 |

## 참고 및 설치 경로 점검

터미널에서 설치 여부를 일괄 점검할 수 있습니다(Windows는 `where.exe`):

```bash
for bin in claude codex gemini kimi qwen dsh opencode aider goose kiro-cli; do
  command -v "$bin" || echo "missing: $bin"
done
```

- **사용자 지정 경로**: 기본 `PATH` 밖에 있다면 CLI 카드에 전체 경로를 입력해 다시 스캔하세요.
- **손상 shim 필터**: 버전 출력을 검사해 크로스 아키텍처 오류 wrapper를 제외합니다.
- **Base URL 제한**: `qoder`는 사용자 지정 Base URL 덮어쓰기를 지원하지 않아 네이티브 로그인만 가능합니다.

## 다음 단계

- 주요 CLI 설정 스니펫: [주요 CLI 및 모델 연결 가이드](cli-setup-guides.md)
- ACP 웜 풀·세션 인계: [다중 CLI 통합 관리](../workspace/cli-management.md)
- `[CLI_LOGIN_REQUIRED]` 등 오류 해결: [문제 해결](../support/troubleshooting.md)
