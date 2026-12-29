# Self-Hosting & Audit Guide

Use this guide to deploy either the full-stack team Compose stack or the hybrid control plane + local desktop setup, apply production security baselines, and verify the SHA-256 audit log chain.

## Option A: Full-Stack Team Compose

Best for small internal teams running all services on a trusted private host (working directory: repo root). Replace default secrets in `.env` before starting:

```bash
test -f .env || cp .env.example .env
# Edit .env: set strong POSTGRES_PASSWORD, MATEONE_JWT_SECRET, MATEONE_CRYPTO_KEY
docker compose up --build -d
docker compose ps
```

To skip local compilation using prebuilt images (optionally add `--profile ollama`):

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

## Option B: Hybrid Cloud Control Plane + Local Desktop

Host login, quotas, and approvals centrally while keeping repos and CLIs on developer laptops (repo root):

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

## Production Security Baseline & Reverse Proxy

| Control | Requirement | Notes |
| --- | --- | --- |
| Startup secret check | No default/weak secrets | The Java control plane refuses to start with weak defaults |
| `MATEONE_LOCAL_SKIP_ENABLED` | Set to `false` in production | Disables passwordless `local-skip` auth |
| `MATEONE_CORS_ALLOWED_ORIGINS` | Explicit allow-list of web origins | Tauri origins (`tauri://localhost`, etc.) are allowed automatically |
| Database migrations | Automatic Flyway `V1..V7` | Policies, shared memory, pipelines, approvals, and aggregate metrics |
| TLS reverse proxy | Expose HTTPS only | Never expose Postgres or raw Rust execution ports to the public internet |

## Health Checks & SHA-256 Audit Verification

Run health probes and verify the tamper-evident audit hash chain from an ops shell:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
curl -fsS http://127.0.0.1:18080/actuator/health
# Verify SHA-256 audit hash chain (requires valid admin JWT)
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:18080/api/v1/audit/verify
```

> **Note:** `docker-compose.yml` shares host ports `8081–8084` with solo local mode. Stop containers with `docker compose stop` before switching back.

## Next Steps

- Compare deployment shapes: [Solo vs Private Team Mode](deployment-modes.md)
- Check env vars and local files: [Configuration Schema](../support/config-schema.md)
- Review architecture and desktop builds: [Architecture & Desktop Build](../support/architecture-dev.md)
