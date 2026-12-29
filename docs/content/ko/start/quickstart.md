# 3분 빠른 시작

3~5분 안에 MateOne을 개인 로컬 모드(Java·DB·텔레메트리 없음)로 실행하고, 설치된 AI 코딩 CLI를 자동 탐색한 뒤 줄 단위 Diff 리뷰까지 첫 작업을 마칠 수 있습니다.

## 1분: 설치 및 실행

| 설치 방식 | 지원 환경 및 조건 | 특징 |
| --- | --- | --- |
| 데스크톱 설치 파일(권장) | macOS(서명·공증 `.dmg`), Windows(`.exe`), Linux(`.deb` / `.rpm`) | 로컬 Rust 엔진 자동 시작 |
| CLI 스크립트 | macOS / Linux(x86_64, ARM64) | 바이너리와 웹 번들을 한 번에 설치 |
| 소스에서 실행 | Git, Make, Rust stable, Node.js 22.12+, npm | 디버깅 및 직접 수정 가능 |

GitHub Releases에서 설치 파일을 내려받거나 아래 명령 중 하나를 실행하세요(실행 경로: 저장소 루트 또는 임의 디렉터리):

```bash
# Option A: Install release CLI + web bundle (macOS / Linux)
bash scripts/install.sh && "$HOME/.local/bin/mateone" start --open
```

```bash
# Option B: Run from source (repo root)
git clone https://github.com/mateaix/mateone.git
cd mateone
npm --prefix apps/web ci
make start
```

소스 실행 시 브라우저에서 `http://127.0.0.1:5173/chat?mode=local`을 엽니다.

> **참고:** 로컬 Rust 엔진은 `8081–8084` 포트를 사용합니다(`:8081` `llm-bridge`/DLP, `:8082` `agent-runtime`, `:8083` `relay`, `:8084` `mcp-gateway`). Docker Compose 스택이 실행 중이라면 먼저 `docker compose stop`으로 종료하세요.

## 2분: 엔진 확인 및 CLI 자동 탐색

다른 터미널에서 `:8081`과 `:8082` 상태를 확인합니다:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
```

정상 응답:

```json
{"status":"ok"}
```

시작 시 MateOne은 `PATH`에서 **30종 AI 코딩 CLI**(`claude`, `codex`, `gemini`, `kimi`, `qwen`, `dsh`, `aider`, `opencode` 등)와 `Ollama`(`:11434`), `LM Studio`(`:1234`), `Magpie`를 자동 탐색합니다. 기존 로컬 로그인을 재사용하며 자격 증명을 외부 서버로 복사하지 않습니다.

| 현재 로컬 환경 | 수행할 작업 |
| --- | --- |
| `claude` / `codex` / `gemini` 이미 설치됨 | 입력창 하단 엔진 선택기에서 바로 선택 |
| Ollama / LM Studio 실행 중 | 설정 → 모델 제공사에서 자동 가져온 모델 확인 |
| 클라우드 API Key만 보유 | [API 제공사 연결](../models/cli-setup-guides.md)에서 키와 Base URL 입력 |

[TODO: 截图/GIF - 설정의 로컬 CLI 자동 탐색 목록(준비 완료 표시, ACP/JSON-RPC 프로토콜 태그, 로그인 버튼 강조)]

## 3분: 첫 작업 실행 및 Diff 리뷰

1. **새 대화**를 누르고 로컬 Git 저장소를 작업 공간으로 선택한 뒤 `` `/files` ``로 읽기 가능 여부를 먼저 확인합니다.
2. 입력창 하단에서 준비된 CLI(`Claude Code`, `Codex CLI` 등) 또는 모델을 선택하고, 권한 모드는 **기본(확인)**으로 유지합니다.
3. 아래 읽기 전용 점검 프롬프트를 전송합니다:

```text
현재 저장소를 읽기 전용으로 먼저 확인해 주세요:
1. 최상위 핵심 진입 파일과 역할을 5줄 이내로 나열하세요.
2. README.md에서 오탈자나 오래된 설명을 1곳 찾으세요.
3. git commit은 실행하지 말고 수정 Diff만 제안하세요.
```

4. 오른쪽 **코드 및 터미널 → Diff**에서 줄별 변경 사항을 확인한 뒤 승인 또는 폐기합니다.

[TODO: 截图/GIF - 왼쪽 대화 입력과 오른쪽 Diff 패널(추가/삭제 줄 강조 및 승인/폐기 버튼)]

> **참고:** 클라우드 CLI나 API 제공사를 사용하면 프롬프트와 코드 조각이 해당 서버로 전송됩니다. 비공개 저장소를 다루기 전에 [로컬 DLP 마스킹](../security/dlp.md) 활성화 여부(기본값 `redact`)를 확인하세요.

## 검증 체크리스트 및 다음 단계

| 확인 항목 | 통과 기준 |
| --- | --- |
| 로컬 엔진 상태 | `curl http://127.0.0.1:8081/health`와 `:8082/health`가 `{"status":"ok"}` 반환 |
| CLI / 모델 준비 | 입력창 하단에 최소 1개 CLI 또는 모델 표시 |
| 작업 공간 읽기 | `` `/files` ``가 Git 저장소 파일 목록 출력 |
| 첫 루프 완료 | 응답 표시 및 Diff 패널 변경 줄 확인 완료 |

- 민감정보 차단 및 사용자 지정 용어: [로컬 DLP 마스킹](../security/dlp.md)
- 두 모델 답변 병렬 비교: [Arena 모델 비교](../workspace/arena.md)
- Diff 줄별 코멘트 작성: [코드 리뷰](../workspace/diff-review.md)
- 포트 충돌 및 탐색 실패 해결: [문제 해결](../support/troubleshooting.md)
