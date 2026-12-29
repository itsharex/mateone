# 자체 호스팅 및 감사 가이드

Docker Compose로 팀 전체 스택 또는 혼합(클라우드 제어 + 로컬 데스크톱) 구조를 배포하고, 보안 기준과 SHA-256 감사 해시 체인을 검증할 수 있습니다.

## 방식 A: 전체 스택 팀 Compose

신뢰할 수 있는 사내 네트워크에서 소규모 팀이 직접 운영할 때 사용합니다(실행 경로: 저장소 루트). 시작 전 `.env` 기본 비밀값을 교체하세요:

```bash
test -f .env || cp .env.example .env
# Edit .env: set strong POSTGRES_PASSWORD, MATEONE_JWT_SECRET, MATEONE_CRYPTO_KEY
docker compose up --build -d
docker compose ps
```

사전 빌드 이미지를 쓸 경우(`--profile ollama` 추가 가능):

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

## 방식 B: 클라우드 제어 평면 + 로컬 데스크톱(혼합)

로그인·할당량·승인은 서버에 두고 소스와 CLI는 개발자 기기 안에 유지합니다(저장소 루트):

```bash
export POSTGRES_PASSWORD="replace-with-strong-db-password"
export MATEONE_JWT_SECRET="replace-with-32plus-random-bytes"
export MATEONE_CRYPTO_KEY="replace-with-32-byte-aes256-key"
export MATEONE_CORS_ALLOWED_ORIGINS="https://mateone.example.com,http://localhost:5173,tauri://localhost"
export MATEONE_LOCAL_SKIP_ENABLED="false"

docker compose -f docker-compose.backend.yml up --build -d
# Optional headless cloud Rust node:
# docker compose -f docker-compose.backend.yml --profile cloud-rust up --build -d
```

## 운영 보안 기준 및 리버스 프록시

| 항목 | 요구사항 | 설명 |
| --- | --- | --- |
| 시작 시 비밀값 검사 | 기본·약한 키 금지 | Java 제어 평면이 취약한 기본값이면 시작을 거부 |
| `MATEONE_LOCAL_SKIP_ENABLED` | 운영 환경에서 `false` 필수 | 무로그인 `local-skip` 비활성화 |
| `MATEONE_CORS_ALLOWED_ORIGINS` | 신뢰 도메인 명시 | `tauri://localhost` 등 데스크톱 출처 자동 허용 |
| DB 마이그레이션 | Flyway `V1..V7` 자동 실행 | 정책·공유 기억·파이프라인·승인·집계 지표 포함 |
| TLS 리버스 프록시 | HTTPS만 외부 공개 | Postgres나 Rust 실행 포트 직접 노출 금지 |

## 상태 점검 및 SHA-256 감사 검증

운영 터미널에서 헬스 체크와 감사 체인 무결성을 점검합니다:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
curl -fsS http://127.0.0.1:18080/actuator/health
# Verify SHA-256 audit hash chain (requires valid admin JWT)
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:18080/api/v1/audit/verify
```

> **참고:** `docker-compose.yml`은 개인 로컬과 `8081–8084` 포트를 공유합니다. 전환 전 `docker compose stop`을 실행하세요.

## 다음 단계

- 배포 형태 비교: [개인 모드 vs 프라이빗 팀 모드](deployment-modes.md)
- 환경 변수·파일 목록: [설정 파일 스키마](../support/config-schema.md)
- 아키텍처 및 빌드: [기술 아키텍처 및 빌드](../support/architecture-dev.md)
