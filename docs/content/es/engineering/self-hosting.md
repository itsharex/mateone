# Autohospedaje y auditoría

Esta guía muestra cómo desplegar MateOne con Docker Compose (equipo completo o arquitectura híbrida), aplicar controles de producción y verificar la cadena de auditoría SHA-256.

## Opción A: Compose completo para equipo

Pensado para equipos pequeños en red privada (directorio: raíz del repositorio). Cambia los valores por defecto en `.env` antes de levantar:

```bash
test -f .env || cp .env.example .env
# Edit .env: set strong POSTGRES_PASSWORD, MATEONE_JWT_SECRET, MATEONE_CRYPTO_KEY
docker compose up --build -d
docker compose ps
```

Con imágenes precompiladas (admite `--profile ollama`):

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

## Opción B: Plano de control + escritorio local (híbrido)

Centraliza acceso, cuotas y aprobaciones manteniendo código y CLI en cada portátil (raíz del repositorio):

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

## Base de seguridad y proxy inverso

| Control | Requisito | Nota |
| --- | --- | --- |
| Validación de secretos | Prohibir valores débiles | El plano Java rechaza iniciar con secretos por defecto |
| `MATEONE_LOCAL_SKIP_ENABLED` | `false` en producción | Desactiva el acceso sin login `local-skip` |
| `MATEONE_CORS_ALLOWED_ORIGINS` | Lista explícita de orígenes | Los orígenes Tauri (`tauri://localhost`) ya se permiten |
| Migraciones BD | Flyway `V1..V7` automático | Políticas, memoria compartida, flujos, aprobaciones y métricas |
| Proxy TLS | Exponer solo HTTPS | No expongas Postgres ni puertos Rust directamente |

## Comprobación de salud y auditoría SHA-256

Ejecuta las pruebas de salud y verifica la integridad del registro desde consola:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
curl -fsS http://127.0.0.1:18080/actuator/health
# Verify SHA-256 audit hash chain (requires valid admin JWT)
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:18080/api/v1/audit/verify
```

> **Nota:** `docker-compose.yml` comparte los puertos `8081–8084` con el modo local. Ejecuta `docker compose stop` antes de volver al escritorio local.

## Siguientes pasos

- Comparativa de modos: [Modo local vs equipo privado](deployment-modes.md)
- Variables y esquema de archivos: [Esquema de configuración](../support/config-schema.md)
- Arquitectura y compilación: [Arquitectura y compilación](../support/architecture-dev.md)
