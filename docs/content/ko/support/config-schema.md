# 설정 파일 스키마

`~/.mateone/` 아래 핵심 설정 파일, `dlp-policy.json` 전체 JSON 예시, 환경 변수 및 기본 포트 맵을 확인할 수 있습니다.

## `~/.mateone/` 핵심 파일 목록

기본 경로는 `~/.mateone/`입니다(`MATEONE_DATA_DIR`로 변경 가능):

| 파일명 | 담당 서비스 | 형식 | 용도 | 백업 권장 |
| --- | --- | --- | --- | --- |
| `dlp-policy.json` | `llm-bridge` (`:8081`) | JSON | DLP 정책 및 최근 50건 마스킹 로그 | 예 |
| `local-workspace.json` | `agent-runtime` (`:8082`) | JSON | 개인 세션·작업 공간 설정 | 예 |
| `memory.db` | `agent-runtime` (`:8082`) | SQLite | 프로젝트 기억 및 인덱스 | 예 |
| `schedules.json` | `agent-runtime` (`:8082`) | JSON | 로컬 Cron 정의 | 예 |
| `workflows.json` | `agent-runtime` (`:8082`) | JSON | 워크플로우 레지스트리 | 예 |
| `api_studio.json` | `agent-runtime` (`:8082`) | JSON (`0600`) | API 컬렉션·환경·마스킹 이력 | 선택 |
| `ssh-secrets.vault.json` | `agent-runtime` (`:8082`) | JSON | SSH 자격 증명 금고 | 암호화 백업 |
| `known-hosts.json` | `agent-runtime` (`:8082`) | JSON | SSH 호스트 지문 | 예 |
| `remote-access.json` | `relay` (`:8083`) | JSON | 원격 기기 접속 설정 | 선택 |
| `agent-cli-state.json` | `agent-runtime` (`:8082`) | JSON | CLI 스캔 캐시 | 아니요 |
| `desktop-daemon.log` | Desktop / Daemon | Log | 데몬 실행 로그 | 아니요(진단용) |

## `dlp-policy.json` 전체 예시

파일: `~/.mateone/dlp-policy.json`(`config`는 `rust/crates/llm-bridge/src/dlp.rs`의 `DlpConfig` 구조체 대응):

```json
{
  "config": {
    "enabled": true,
    "action": "redact",
    "reversibleRedaction": true,
    "strictLocalOnly": false,
    "exemptLocalUpstreams": true,
    "detectApiKeys": true,
    "detectPrivateKeys": true,
    "detectCredentialsAndJwts": true,
    "detectPrivateIps": true,
    "detectPii": true,
    "customTerms": ["Project-Apollo", "internal.corp.local"]
  },
  "totalScanned": 0,
  "totalHits": 0,
  "totalRedacted": 0,
  "totalLocalRerouted": 0,
  "totalBlocked": 0,
  "categoryCounts": {},
  "recentEvents": []
}
```

| 필드 | 타입 | 기본값 | 설명 |
| --- | --- | --- | --- |
| `action` | string | `"redact"` | `off` / `audit_only` / `redact` / `route_local` / `block` |
| `reversibleRedaction` | bool | `true` | `true`는 `<<DLP:CAT:N>>` 사용 후 로컬 복원, `false`는 `[REDACTED:CAT]` |
| `strictLocalOnly` | bool | `false` | 민감 요청을 로컬로 강제하거나 차단 |
| `exemptLocalUpstreams` | bool | `true` | `localhost`, `127.0.0.0/8`, `0.0.0.0`, `::1` 검사 제외 |
| `customTerms` | string[] | `[]` | Unicode 대소문자 무시 리터럴 부분 문자열(최소 2자) |

## 환경 변수 및 포트 표

| 변수 / 포트 | 기본값 | 범위 | 설명 |
| --- | --- | --- | --- |
| `MATEONE_DATA_DIR` | `~/.mateone` | Rust 전체 | 로컬 데이터 경로 재지정 |
| `MATEONE_BRIDGE_ADDR` | `127.0.0.1:8081` | `llm-bridge` | 프록시·DLP 바인드 주소 |
| `MATEONE_LOCAL_TOKEN` | 비어 있음 | `mcp-gateway` / `agent-runtime` | 루프백 `:8084/mcp` 선택 Bearer 토큰 |
| `POSTGRES_PASSWORD` | 없음 | Java / Compose | DB 비밀번호(운영 필수) |
| `MATEONE_JWT_SECRET` | 없음 | Java / Compose | JWT 비밀키(32바이트 이상) |
| `MATEONE_CRYPTO_KEY` | 없음 | Java / Compose | AES-256 마스터 키(32바이트) |
| `MATEONE_CORS_ALLOWED_ORIGINS` | 없음 | Java / Compose | 허용 웹 출처 목록 |
| `MATEONE_LOCAL_SKIP_ENABLED` | `true`(개발) | Java / Compose | 운영에서는 `false` 필수 |
| `:8081` / `:8082` / `:8083` / `:8084` | 루프백 | Rust 평면 | `llm-bridge` / `agent-runtime` / `relay` / `mcp-gateway` |
| `:5173` / `:3000` / `:18080` | 개발 / Compose | Web & Java | Vite Dev / Compose Web / Java 제어 평면 |

## 다음 단계

- DLP 드라이런 검증: [로컬 DLP 마스킹](../security/dlp.md)
- 팀 Compose 환경 변수 설정: [자체 호스팅 및 감사 가이드](../engineering/self-hosting.md)
- 포트 충돌 해결: [문제 해결](troubleshooting.md)
