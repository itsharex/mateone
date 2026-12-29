# Esquema de configuración

Referencia de todos los archivos bajo `~/.mateone/`, ejemplo completo de `dlp-policy.json`, variables de entorno y mapa de puertos.

## Archivos principales en `~/.mateone/`

La ruta predeterminada es `~/.mateone/` (variable `MATEONE_DATA_DIR`):

| Archivo | Servicio | Formato | Propósito | Respaldar |
| --- | --- | --- | --- | --- |
| `dlp-policy.json` | `llm-bridge` (`:8081`) | JSON | Política DLP y últimos 50 eventos | Sí |
| `local-workspace.json` | `agent-runtime` (`:8082`) | JSON | Sesiones locales y preferencias | Sí |
| `memory.db` | `agent-runtime` (`:8082`) | SQLite | Memoria del proyecto | Sí |
| `schedules.json` | `agent-runtime` (`:8082`) | JSON | Tareas Cron locales | Sí |
| `workflows.json` | `agent-runtime` (`:8082`) | JSON | Registro de flujos | Sí |
| `api_studio.json` | `agent-runtime` (`:8082`) | JSON (`0600`) | Colecciones API e historial redactado | Opcional |
| `ssh-secrets.vault.json` | `agent-runtime` (`:8082`) | JSON | Bóveda SSH | Cifrado |
| `known-hosts.json` | `agent-runtime` (`:8082`) | JSON | Huellas de hosts SSH | Sí |
| `remote-access.json` | `relay` (`:8083`) | JSON | Configuración remota | Opcional |
| `agent-cli-state.json` | `agent-runtime` (`:8082`) | JSON | Caché de escaneo CLI | No |
| `desktop-daemon.log` | Desktop / Daemon | Log | Registro del demonio | No (depuración) |

## Ejemplo completo de `dlp-policy.json`

Archivo: `~/.mateone/dlp-policy.json` (`config` corresponde a `DlpConfig` en `rust/crates/llm-bridge/src/dlp.rs`):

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

| Campo | Tipo | Defecto | Descripción |
| --- | --- | --- | --- |
| `action` | string | `"redact"` | `off` / `audit_only` / `redact` / `route_local` / `block` |
| `reversibleRedaction` | bool | `true` | `true` usa `<<DLP:CAT:N>>` y restaura en local; `false` usa `[REDACTED:CAT]` |
| `strictLocalOnly` | bool | `false` | Fuerza tráfico sensible a local o bloquea salida |
| `exemptLocalUpstreams` | bool | `true` | Omite escaneo en `localhost`, `127.0.0.0/8`, `0.0.0.0`, `::1` |
| `customTerms` | string[] | `[]` | Subcadenas literales sin mayúsculas (mínimo 2 caracteres) |

## Variables de entorno y puertos

| Variable / Puerto | Defecto | Ámbito | Uso |
| --- | --- | --- | --- |
| `MATEONE_DATA_DIR` | `~/.mateone` | Servicios Rust | Cambia el directorio local |
| `MATEONE_BRIDGE_ADDR` | `127.0.0.1:8081` | `llm-bridge` | Dirección del puente y DLP |
| `MATEONE_LOCAL_TOKEN` | vacío | `mcp-gateway` / `agent-runtime` | Token Bearer opcional para `:8084/mcp` |
| `POSTGRES_PASSWORD` | ninguno | Java / Compose | Contraseña Postgres (obligatoria en prod) |
| `MATEONE_JWT_SECRET` | ninguno | Java / Compose | Clave JWT (≥32 bytes) |
| `MATEONE_CRYPTO_KEY` | ninguno | Java / Compose | Clave AES-256 (32 bytes) |
| `MATEONE_CORS_ALLOWED_ORIGINS` | ninguno | Java / Compose | Orígenes web permitidos |
| `MATEONE_LOCAL_SKIP_ENABLED` | `true` (dev) | Java / Compose | Debe ser `false` en producción |
| `:8081` / `:8082` / `:8083` / `:8084` | loopback | Plano Rust | `llm-bridge` / `agent-runtime` / `relay` / `mcp-gateway` |
| `:5173` / `:3000` / `:18080` | dev / Compose | Web y Java | Vite Dev / Web Compose / Plano Java |

## Siguientes pasos

- Probar la política DLP: [Redacción DLP local](../security/dlp.md)
- Variables para despliegue en equipo: [Autohospedaje y auditoría](../engineering/self-hosting.md)
- Resolver conflictos de puertos: [Diagnóstico de errores](troubleshooting.md)
