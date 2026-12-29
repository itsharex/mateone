# 핵심 개념

이 문서를 읽으면 MateOne의 6가지 핵심 개념(`Workspace`, `CLI Adapter`, `Local Bridge`, `Arena`, `DLP Rule`, `Permission Mode`)과 로컬 데이터 평면·팀 제어 평면의 경계를 구분할 수 있습니다.

## 핵심 추상화 요약

| 개념 | 설명 | 포트 또는 저장 경로 |
| --- | --- | --- |
| `Workspace` | 대화에 연결된 로컬 Git 저장소 또는 폴더(비어 있으면 `~/.mateone/pure-chat-sandbox` 사용) | `~/.mateone/local-workspace.json` |
| `CLI Adapter` | 30종 AI 코딩 CLI를 공통 인터페이스로 감싸 `PATH` 탐색, 로그인 점검, ACP 웜 풀 재사용 담당 | `:8082`(`agent-runtime`) |
| `Local Bridge` | OpenAI Chat / Responses, Anthropic Messages, Gemini 4개 프로토콜과 이미지를 상호 변환 | `:8081`(`llm-bridge`) |
| `Arena` | 동일 프롬프트를 2개 모델/CLI에서 병렬 실행하고 블라인드 비교·Diff·`.md` 내보내기 제공 | 로컬 세션 저장 |
| `DLP Rule` | `:8081`에서 클라우드로 나가기 전 비밀값을 마스킹·차단하고 마스킹 감사 로그를 남기는 정책 | `~/.mateone/dlp-policy.json` |
| `Permission Mode` | 파일 수정, DB 질의, 셸 명령의 확인 수준을 통합 제어 | 세션별 독립 적용 |

## 데이터·제어 이중 평면

개인 모드는 로컬 Rust 데이터 평면(`:8081–:8084`)만 실행합니다. 팀 계정, 할당량, 해시 체인 감사가 필요할 때만 Java 제어 평면(`:18080`)을 추가합니다.

```mermaid
flowchart TD
  UI["데스크톱 / 웹 UI"] --> R81["llm-bridge (:8081) 4프로토콜 변환 + DLP"]
  UI --> R82["agent-runtime (:8082) 30 CLI / Git / DB / SSH"]
  UI --> R83["relay (:8083) 다중 기기 릴레이"]
  UI --> R84["mcp-gateway (:8084/mcp) 17+ 로컬 도구"]
  UI -.->|"선택적 팀 모드"| J["Java 제어 평면 (:18080) 계정 / 할당량 / 감사"]
```

> **참고:** 혼합 모드에서도 원격 Java 서버는 로컬 저장소를 직접 마운트하지 않습니다. 파일 읽기, Git Diff, 로컬 CLI 실행은 항상 내 PC의 `:8082`에서 처리됩니다.

## 권한 모드와 안전 경계

| 모드 값 | 표시명 | 파일 쓰기·명령 동작 | 권장 상황 |
| --- | --- | --- | --- |
| `default` | 기본 확인 | 쓰기나 위험 명령 전 사용자 확인 대기 | 처음 연결한 저장소 또는 핵심 코드 |
| `plan` | 계획 전용 | 읽기 전용 분석과 단계 목록만 출력 | 아키텍처 검토 및 CLI 점검 |
| `auto` | 자동 승인 | 저위험 작업은 자동 진행, 파괴적 명령만 확인 | 일상 개발 및 테스트 |
| `bypassPermissions` | 전체 접근 | 대화형 확인 없이 즉시 실행 | 격리 컨테이너·임시 Worktree 전용 |

## 다음 단계

- 설치와 첫 작업 완료: [3분 빠른 시작](quickstart.md)
- 탐색·자격 증명·엔진 인계: [다중 CLI 통합 관리](../workspace/cli-management.md)
- 민감정보 마스킹 설정: [로컬 DLP 마스킹](../security/dlp.md)
- 30종 CLI 호환표: [30종 지원 CLI 매트릭스](../models/supported-clis.md)
