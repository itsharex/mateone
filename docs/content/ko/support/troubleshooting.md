# 문제 해결

오류 코드와 증상별로 로그인 만료, 포트 충돌(`8081–8084`), `127.0.0.1` 프록시 가로채기, CLI 미탐지, DLP 오탐을 빠르게 진단할 수 있습니다.

## 오류 코드별 색인

| 코드 / 증상 | 주요 원인 | 해결 방법 |
| --- | --- | --- |
| `[CLI_LOGIN_REQUIRED]` | 네이티브 로그인 누락 또는 만료 | 터미널에서 로그인하거나 로컬 브리지(`:8081`)로 전환 |
| `[CLI_RATE_LIMITED]` | 상위 `429` 제한 또는 한도 초과 | 잠시 후 재시도하거나 다른 모델/CLI로 전환 |
| `[CLI_MODEL_UNAVAILABLE]` | 잘못된 모델 ID 또는 권한 없음 | 모델 목록 확인 또는 `auto` 선택 |
| `[CLI_UPSTREAM_UNREACHABLE]` | 타임아웃, `502/503/504`, 포트 미실행 | `:8081`, Ollama(`:11434`), Magpie(`:3425`) 및 프록시 예외 확인 |
| `[CLI_TOOL_LOOP_DETECTED]` | 진전 없는 동일 계열 도구 호출 4회 이상 | 작업 범위를 줄이거나 `default` / `plan` 모드로 전환 |
| `[CLI_TURN_STALLED]` | 120초 이상 stdout 없음(자동 중단) | 재시도하거나 준비된 다른 CLI로 전환 |
| `EADDRINUSE` / 포트 충돌 | `docker compose` 등이 `8081–8084` 점유 | `lsof`로 PID 확인 또는 `docker compose stop` 실행 |
| 빈 응답 / 타임아웃 | 전역 HTTP 프록시가 `127.0.0.1` 가로챔 | `NO_PROXY=127.0.0.1,localhost,::1` 설정 |

## 1분 진단 명령

임의 터미널에서 4개 Rust 서비스·포트·CLI 경로를 점검합니다(저장소 루트에서는 `make doctor` 사용 가능):

```bash
# 1. Check all four local Rust services
for port in 8081 8082 8083 8084; do
  printf ":%s -> " "$port"
  curl -fsS --max-time 2 "http://127.0.0.1:$port/health" || echo "DOWN"
done

# 2. Find processes occupying 8081-8084 (macOS / Linux)
lsof -nP -iTCP:8081-8084 -sTCP:LISTEN

# 3. Verify CLI binaries on PATH
for bin in claude codex gemini kimi qwen dsh opencode; do
  command -v "$bin" || echo "missing: $bin"
done
```

![진단 화면: 로컬 서비스 상태와 환경 점검 결과](../../../public/screens/ko-diagnostics.webp)

![포트 점검 화면: 8081-8084 수신 프로세스 확인](../../../public/screens/ko-ports.webp)

## 상황별 점검

- **터미널에서는 되는데 스캔되지 않음**: `command -v <bin>`(Windows는 `where.exe`) 결과를 카드에 직접 입력하고, 손상된 npm shim은 재설치하세요.
- **DLP 오탐**: `POST http://127.0.0.1:8081/v1/dlp/scan`(`"record": false`)으로 매칭 규칙을 확인하고 튜닝 중엔 `audit_only`를 쓰세요.
- **외부 CLI가 DLP를 우회함**: Base URL을 `http://127.0.0.1:8081`로 지정하거나 MateOne 로컬 브리지 모드를 사용하세요.
- **빈 대화에서 저장소를 스캔함**: 폴더 연결이 해제되어 `~/.mateone/pure-chat-sandbox`를 쓰는지 확인하세요.

## 다음 단계

- 환경 변수·포트 맵: [설정 파일 스키마](config-schema.md)
- 30종 CLI 인증 점검: [30종 지원 CLI 매트릭스](../models/supported-clis.md)
- DLP 사전 검증: [로컬 DLP 마스킹](../security/dlp.md)
