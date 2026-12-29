# 통합 개발 워크벤치

이 문서를 읽으면 별도 클라이언트 전환 없이 MateOne 내장 다중 DB 워크벤치, API/HAR 테스트, SSH/SFTP, 컨테이너·통합 로그, `⌘K` 오프라인 도구함을 바로 사용할 수 있습니다.

## 내장 모듈 요약

| 모듈 | 진입 경로 | 대체 도구 | 핵심 기능 |
| --- | --- | --- | --- |
| 다중 DB 워크벤치 | 더보기 → 코드 및 Git → 데이터베이스(`` `/db` ``) | DB 데스크톱 클라이언트 | 자동 탐색, SSH 터널, AST 안전 SQL, ER 다이어그램 |
| API·테스트 스튜디오 | 더보기 → API 및 테스트 | HTTP 디버깅·회귀 도구 | cURL/OpenAPI 3.x 가져오기, `{{var}}`, 4종 단언, HAR 비교 |
| SSH 운영 워크벤치 | 더보기 → 운영 워크벤치 | SSH / SFTP 클라이언트 | 터미널, SFTP 편집, AI 명령 검토 |
| 컨테이너·통합 로그 | 운영 워크벤치 → 컨테이너 / 로그 | Docker/K8s GUI·로그 뷰어 | 읽기 전용 개요, TraceID 필터, AI 원인 분석 |
| `⌘K` 오프라인 도구 | `⌘K` / `Ctrl+K`(우측 전체 화면 지원) | 웹 변환 사이트 | 6종 오프라인 도구, 외부 전송 없음 |

## 다중 DB 워크벤치 및 3계층 보안 감사

`` `/db` ``를 입력하거나 **더보기 → 코드 및 Git → 데이터베이스**에서 PostgreSQL, MySQL, SQLite, Redis, ClickHouse에 연결합니다.

- **3계층 안전 게이트**: AST SQL 파싱으로 기본 읽기 전용을 유지하며, 파괴적 변경은 확인 및 감사 기록을 남깁니다.
- **멀티 탭 SQL 편집기**: 탭 유지, 테이블/컬럼 클릭 삽입, 이력 및 즐겨찾기(`⌘Enter` / `Ctrl+Enter` 실행).
- **ER 다이어그램·내보내기**: 외래 키를 읽어 PK/FK 다이어그램을 만들고 CSV / JSON / `INSERT SQL`로 내보냅니다.

[TODO: 截图/GIF - 다중 DB 워크벤치의 SQL 콘솔·ER 다이어그램 전환 화면(AST 감사 배너와 내보내기 강조)]

## API 테스트, HAR 비교 및 PRD 인수

- **HTTP 실행기**: `{{var}}` 치환, cURL/OpenAPI 3.x 가져오기, 2 MiB 응답 제한, 민감 헤더 자동 마스킹, 4종 단언(`status_equals`, `max_latency_ms`, `body_contains`, `json_path_equals`).
- **HAR 회귀 비교**: Baseline/Candidate 캡처를 비교해 느리거나 실패한 요청을 필터링·재실행합니다.
- **PRD 인수 기준(AC)**: 상태 관리, Markdown 보고서 내보내기, 누락 점검 연동.

## SSH 운영, 통합 로그 및 `⌘K` 도구함

- **컨테이너·K8s**: ID/Namespace/Pod 이름을 엄격 검증하며 `sh -c`를 사용하지 않습니다. 미설치 시 안전하게 축소 동작합니다.
- **통합 로그 검색**: `docker`, `k8s`, `db_audit` 및 허용된 로컬 `.log`/`.jsonl`을 JSON 파싱과 TraceID로 조회합니다.
- **오프라인 도구 6종**: `⌘K` / `Ctrl+K`로 JWT 디코더, Cron 미리보기, JSON Diff, 정규식, 인코딩/타임스탬프, 로컬 포트 스캔(PID ≤ 1 및 핵심 포트 보호).

> **참고:** `⌘K` 도구함은 전적으로 로컬 메모리에서 동작합니다. JWT나 JSON 데이터가 외부로 전송되지 않습니다.

## 다음 단계

- 실전 시나리오: [개발 도구 6종 대체](../scenarios/dev-all-in-one-workspace.md) · [클라이언트 없는 DB 조회](../scenarios/dev-zero-db-client-sql.md)
- QA 활용: [HAR 비교 및 PRD 인수](../scenarios/qa-har-diff-and-prd-acceptance.md)
- 전체 단축키: [단축키 및 슬래시 명령](../support/shortcuts.md)
