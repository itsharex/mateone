# 다중 CLI 통합 관리

이 문서를 읽으면 한 패널에서 30종 로컬 AI 코딩 CLI를 자동 탐색하고, 16종 ACP 웜 풀로 콜드 스타트를 줄이며, 네이티브 로그인과 `:8081` 로컬 브리지를 전환하고 문맥을 유지한 채 엔진을 인계할 수 있습니다.

## 자동 탐색과 16종 ACP 웜 풀

설정 → 모델 제공사 → 로컬 CLI 피어에서 다시 스캔하면 `PATH`의 **30종 CLI**(중국 내수 9 + 글로벌 21)를 감지합니다. TOML / JSON / YAML 설정에서 기본 모델을 읽고 손상된 npm shim을 걸러냅니다.

- **16종 ACP 웜 풀**: `kimi-code`, `opencode`, `gemini-cli`, `qoder`, `qwen-code`, `codebuddy`, `workbuddy`, `iflow`, `deepseek-harness`, `github-copilot`, `goose`, `kiro`, `auggie`, `kilo`, `vibe`, `rovo-dev` 및 `codex` App Server. 동일 디렉터리 후속 질문은 프로세스를 재사용하고 3분 유휴 시 자동 회수합니다(구성당 최대 2개).
- **읽기 전용 일괄 테스트**: 준비된 CLI를 `plan` 모드로 순차 점검해 통과 수와 지연 시간을 표시합니다.
- **순수 대화 샌드박스**: 폴더를 연결하지 않으면 `~/.mateone/pure-chat-sandbox`를 사용해 저장소 오탐을 막습니다.

![로컬 CLI 피어 패널: 감지된 바이너리, 프로토콜, 인증 상태](../../../public/screens/ko-cli.webp)

## 자격 증명 모드 및 환경 변수 격리

입력창 하단에서 언제든 전환할 수 있으며, 환경 변수는 하위 프로세스별로 격리 주입됩니다.

| 비교 항목 | 네이티브 CLI 로그인(기본) | 로컬 브리지(`:8081`) |
| --- | --- | --- |
| 인증 출처 | 기존 로컬 로그인(`claude login`, `codex login` 등) | MateOne API Key 또는 Ollama / LM Studio / Magpie |
| 프로토콜 경로 | CLI 공식 엔드포인트로 직접 연결 | `llm-bridge`(`:8081`)가 OpenAI / Anthropic / Gemini 변환 |
| 이미지 입력 | 네이티브 옵션(`codex -i`, `opencode -f`, `aider --read`) | `image_url` / `input_image` / `inlineData` 자동 변환 |
| DLP 검사 | Base URL을 `:8081`로 지정한 경우에만 적용 | 기본으로 `:8081` 로컬 DLP 통과 |
| 적합한 경우 | 기존 구독 한도 그대로 활용 | 로컬 모델이나 단일 키로 모든 CLI 실행 |

![네이티브 CLI 로그인 모드: 기존 로컬 자격 증명 재사용](../../../public/screens/ko-native.webp)

![로컬 브리지 모드: 로컬 런타임이나 API Key로 CLI 실행](../../../public/screens/ko-local.webp)

> **참고:** `qoder`는 사용자 지정 Base URL 덮어쓰기를 지원하지 않습니다. 나머지 지원 CLI는 브리지 모드에서 `agent-runtime`이 루프백 주소를 자동 주입합니다.

## 세션 관리, 문맥 주입 및 엔진 인계

- **최소 문맥 첨부**: `@file`, `@git-diff`, `@memory`, `@skill`, `@mcp`로 필요한 자료만 지정합니다.
- **엔진 인계**: `` `/handoff` ``로 Claude Code, Codex, Pi, ACP 엔진 간 문맥을 유지하며 전환합니다.
- **문맥 압축**: 긴 대화는 `` `/compact` ``로 구조화된 요약 체크포인트를 만듭니다.
- **비정상 종료 자동 복구**: 강제 종료 후 재실행하면 로컬 저장 기록에서 미완료 작업을 이어받습니다.

![프로젝트 자료가 연결된 대화 화면과 오른쪽 파일 탐색기](../../../public/screens/ko-chat.webp)

![/ 명령과 @ 컨텍스트 첨부 팔레트](../../../public/screens/ko-palette.webp)

## 다음 단계

- 프로토콜 및 기능 플래그 확인: [30종 지원 CLI 매트릭스](../models/supported-clis.md)
- 설치·로그인 명령 복사: [주요 CLI 및 모델 연결 가이드](../models/cli-setup-guides.md)
- 두 모델 답변 병렬 비교: [Arena 모델 비교](arena.md)
- 외부 전송 마스킹 검증: [로컬 DLP 마스킹](../security/dlp.md)
