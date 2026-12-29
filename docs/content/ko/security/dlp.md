# 로컬 DLP 마스킹

요청이 클라우드 LLM으로 나가기 전에 MateOne의 로컬 Rust DLP 엔진(`127.0.0.1:8081`)이 JSON 페이로드를 검사해 비밀값을 플레이스홀더로 치환하고, 응답 시 로컬에서 복원합니다. 이 문서에서는 차단 흐름, 내장 규칙, `curl` 사전 검증, 사용자 지정 용어 설정을 다룹니다.

## 차단 흐름과 데이터 경계

DLP 검사는 로컬 브리지(`:8081`) 안에서 실행되며, 정책과 감사 기록은 `~/.mateone/dlp-policy.json`(환경 변수 `MATEONE_DATA_DIR`로 변경 가능)에 임시 파일 rename으로 원자 저장됩니다.

```mermaid
sequenceDiagram
  participant C as MateOne / CLI
  participant B as 로컬 Rust 브리지 (:8081)
  participant L as 감사 기록 (dlp-policy.json)
  participant U as 클라우드 LLM API
  C->>B: 민감값이 포함된 요청 전송
  B->>B: sanitize_json_payload()
  B->>L: 마스킹 미리보기와 건수만 기록
  B->>U: <<DLP:CATEGORY:N>>만 전송
  U-->>B: 플레이스홀더 포함 응답 반환
  B->>B: restore_json_placeholders()
  B-->>C: 로컬에서 원문 값 복원
```

- **로컬 대상 예외**: 기본값 `exemptLocalUpstreams: true`일 때 `localhost`, `127.0.0.0/8`, `0.0.0.0`, `::1` 대상은 검사를 건너뜁니다.
- **프로토콜 키 보호**: `model`, `role`, `type`, `id`, `name`, `tool_use_id`, `tool_call_id`, `finish_reason`, `stop_reason`, `object`, `index` 키는 치환하지 않아 도구 호출 형식을 유지합니다.

## 5가지 동작과 내장 탐지 규칙

### 동작 정책(`action`)

| 값 | 탐지 시 처리 | 클라우드가 받는 값 | 권장 상황 |
| --- | --- | --- | --- |
| `redact`(기본) | 플레이스홀더로 치환, `reversibleRedaction` 활성 시 응답에서 복원 | `<<DLP:...>>` 또는 `[REDACTED:...]`만 | 비밀값을 숨긴 일상 개발 |
| `route_local` | 로컬 엔진(Ollama / LM Studio / Magpie)으로 우회 | 없음 | 기밀 코드·내부 장애 로그 |
| `block` | 외부 요청 자체를 거부 | 없음 | 엄격한 보안 준수 저장소 |
| `audit_only` | 원문을 통과시키고 마스킹 감사 로그만 기록 | 원문 텍스트 | 오탐률 사전 점검 |
| `off` | DLP 검사 비활성화 | 원문 텍스트 | 테스트 기준선 측정 전용 |

### 내장 규칙(모두 기본 활성)

| 설정 키 | 탐지 패턴 | 분류 | 마스킹 미리보기 |
| --- | --- | --- | --- |
| `detectApiKeys` | `sk-ant-`, `sk-proj-`, `sk-`, `github_pat_`, `ghp_`, `gho_`, `glpat-`, `xoxb-`, `xoxp-`, `AIza`, `AKIA` | `API_KEY` | `sk-****cdef` |
| `detectPrivateKeys` | `-----BEGIN ... PRIVATE KEY-----` PEM 블록 | `PRIVATE_KEY` | `PEM-KEY****` |
| `detectCredentialsAndJwts` | `scheme://user:pass@host`, `Bearer <token>`(10자 이상), `eyJ...` JWT(24자 이상), `api_key`/`access_token`/`refresh_token`/`client_secret`/`private_key`/`token`/`secret`/`password`/`jwt` 할당 | `CREDENTIAL` | `adm****Pass` |
| `detectPrivateIps` | RFC 1918 사설 IPv4: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | `PRIVATE_IP` | `10.20.*.*` |
| `detectPii` | 중국 18자리 신분증(GB 11643 검증), 11자리 휴대전화(`1[3-9]...`), 16~19자리 카드번호(Luhn 검증), 미국 SSN(`ddd-dd-dddd`) | `PII` | `138****5678` |

## 마스킹 전후 예시 및 Dry-Run 검증

| 원본 입력 | 가역 모드(`reversibleRedaction: true`) | 비가역 모드(`reversibleRedaction: false`) |
| --- | --- | --- |
| `sk-proj-demo1234567890abcdef` | `<<DLP:API_KEY:1>>` | `[REDACTED:API_KEY]` |
| `postgres://admin:S3cr3tPass@10.20.3.4:5432/prod` | `postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod` | `postgres://[REDACTED:CREDENTIAL]@[REDACTED:PRIVATE_IP]:5432/prod` |
| `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig` | `Authorization: Bearer <<DLP:CREDENTIAL:1>>` | `Authorization: Bearer [REDACTED:CREDENTIAL]` |
| `http://192.168.10.25:8080` | `http://<<DLP:PRIVATE_IP:1>>:8080` | `http://[REDACTED:PRIVATE_IP]:8080` |

감사 기록을 바꾸지 않고(`record: false`) 터미널에서 바로 점검합니다:

```bash
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/scan \
  -H 'Content-Type: application/json' \
  -d '{
    "text": "Connect postgres://admin:S3cr3tPass@10.20.3.4:5432/prod using sk-proj-demo1234567890abcdef",
    "targetUpstream": "https://api.openai.com/v1/chat/completions",
    "record": false
  }'
```

응답 예시:

```json
{
  "hit": true,
  "localExempt": false,
  "wouldAction": "redacted",
  "findings": [
    {
      "category": "api_key",
      "label": "OpenAI Project Key",
      "previewMasked": "sk-****cdef",
      "count": 1
    },
    {
      "category": "credential",
      "label": "URL Credential",
      "previewMasked": "adm****Pass",
      "count": 1
    },
    {
      "category": "private_ip",
      "label": "Private IPv4",
      "previewMasked": "10.20.*.*",
      "count": 1
    }
  ],
  "redactedText": "Connect postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod using <<DLP:API_KEY:1>>",
  "replacementCount": 3
}
```

## 정책 설정, 사용자 지정 용어 및 감사 기록

`PUT http://127.0.0.1:8081/v1/dlp/config`로 `~/.mateone/dlp-policy.json`을 갱신합니다:

```bash
curl -fsS -X PUT http://127.0.0.1:8081/v1/dlp/config \
  -H 'Content-Type: application/json' \
  -d '{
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
  }'
```

누적 통계와 최근 50건의 마스킹 이벤트를 조회하거나, 정책을 유지한 채 기록만 초기화합니다:

```bash
# Inspect aggregate counters and latest 50 masked audit events
curl -fsS http://127.0.0.1:8081/v1/dlp/summary

# Reset counters and events while keeping your policy config
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/reset
```

감사 기록에는 `previewMasked`, 분류, 건수, 대상 호스트, 조치 결과만 저장되며 원문 비밀값은 남지 않습니다.

> **알려진 경계:**
> 1. `customTerms`는 Unicode 대소문자 구분 없는 **리터럴 부분 문자열 일치**(최소 2자, 중복 제거)이며 임의 정규식을 지원하지 않습니다.
> 2. `:8081` 브리지를 거치지 않고 클라우드에 직접 연결하는 외부 CLI 트래픽은 HTTP DLP 대상이 아닙니다. Base URL을 `http://127.0.0.1:8081`로 지정하거나 MateOne 관리 모드에서 실행하세요.

[TODO: 截图/GIF - 설정 → 보안 및 DLP 패널(동작 선택, 5개 규칙 토글, 사용자 지정 용어, 최근 50건 감사 기록)]

## 다음 단계

- 설치와 첫 작업 완료: [3분 빠른 시작](../start/quickstart.md)
- 세션·설정 로컬 저장 위치 확인: [로컬 데이터](data-privacy.md)
- 오탐 및 브리지 연결 문제 해결: [문제 해결](../support/troubleshooting.md)
