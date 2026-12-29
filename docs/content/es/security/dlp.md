# Redacción DLP local

Antes de que cualquier solicitud salga hacia un modelo en la nube, el motor DLP local en Rust de MateOne (`127.0.0.1:8081`) inspecciona el JSON saliente, reemplaza secretos por marcadores y puede restaurarlos en local al recibir la respuesta. En esta página verás el flujo de interceptación, las reglas integradas, pruebas `curl` y términos personalizados.

## Flujo de interceptación y límites de datos

La inspección ocurre dentro del puente local (`:8081`). La política y el registro se guardan en `~/.mateone/dlp-policy.json` (configurable con `MATEONE_DATA_DIR`) mediante escritura atómica `.json.tmp`.

```mermaid
sequenceDiagram
  participant C as MateOne / CLI
  participant B as Puente Rust local (:8081)
  participant L as Registro (dlp-policy.json)
  participant U as API LLM en la nube
  C->>B: Solicitud con datos sensibles
  B->>B: sanitize_json_payload()
  B->>L: Solo vista enmascarada y contadores
  B->>U: Envía marcadores <<DLP:CATEGORY:N>>
  U-->>B: Respuesta con marcadores
  B->>B: restore_json_placeholders()
  B-->>C: Restaura valores originales en local
```

- **Exención para destinos locales**: `exemptLocalUpstreams: true` por defecto omite la redacción para `localhost`, `127.0.0.0/8`, `0.0.0.0` y `::1`.
- **Protección de metadatos**: Claves como `model`, `role`, `type`, `id`, `name`, `tool_use_id`, `tool_call_id`, `finish_reason`, `stop_reason`, `object` e `index` no se alteran para mantener intacto el uso de herramientas.

## Acciones y reglas integradas

### Acciones (`action`)

| Valor | Comportamiento | Qué recibe la nube | Cuándo usarlo |
| --- | --- | --- | --- |
| `redact` (predeterminado) | Sustituye por marcadores; restaura en local si `reversibleRedaction` es `true` | Solo `<<DLP:...>>` o `[REDACTED:...]` | Desarrollo diario protegiendo secretos |
| `route_local` | Desvía a un motor local (Ollama / LM Studio / Magpie) | Nada | Repos confidenciales o logs internos |
| `block` | Rechaza la solicitud saliente | Nada | Repositorios con cumplimiento estricto |
| `audit_only` | Deja pasar el texto original y registra evento enmascarado | Texto original | Evaluación previa de falsos positivos |
| `off` | Desactiva DLP | Texto original | Solo comparativas de prueba |

### Reglas integradas (activas por defecto)

| Clave | Patrones detectados | Categoría | Vista enmascarada |
| --- | --- | --- | --- |
| `detectApiKeys` | `sk-ant-`, `sk-proj-`, `sk-`, `github_pat_`, `ghp_`, `gho_`, `glpat-`, `xoxb-`, `xoxp-`, `AIza`, `AKIA` | `API_KEY` | `sk-****cdef` |
| `detectPrivateKeys` | Bloques PEM `-----BEGIN ... PRIVATE KEY-----` | `PRIVATE_KEY` | `PEM-KEY****` |
| `detectCredentialsAndJwts` | `scheme://user:pass@host`, `Bearer <token>` (≥10 caracteres), JWT `eyJ...` de 3 segmentos (≥24 caracteres) y asignaciones `api_key`, `access_token`, `refresh_token`, `client_secret`, `private_key`, `token`, `secret`, `password`, `jwt` | `CREDENTIAL` | `adm****Pass` |
| `detectPrivateIps` | IPv4 privadas RFC 1918: `10.0.0.0/8`, `172.16.0.0/12`, `192.168.0.0/16` | `PRIVATE_IP` | `10.20.*.*` |
| `detectPii` | ID nacional chino de 18 dígitos (GB 11643), móvil chino de 11 dígitos (`1[3-9]...`), tarjeta de 16–19 dígitos (Luhn), SSN de EE. UU. (`ddd-dd-dddd`) | `PII` | `138****5678` |

## Ejemplos antes/después y prueba Dry-Run

| Entrada original | Reversible (`reversibleRedaction: true`) | Irreversible (`reversibleRedaction: false`) |
| --- | --- | --- |
| `sk-proj-demo1234567890abcdef` | `<<DLP:API_KEY:1>>` | `[REDACTED:API_KEY]` |
| `postgres://admin:S3cr3tPass@10.20.3.4:5432/prod` | `postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod` | `postgres://[REDACTED:CREDENTIAL]@[REDACTED:PRIVATE_IP]:5432/prod` |
| `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig` | `Authorization: Bearer <<DLP:CREDENTIAL:1>>` | `Authorization: Bearer [REDACTED:CREDENTIAL]` |
| `http://192.168.10.25:8080` | `http://<<DLP:PRIVATE_IP:1>>:8080` | `http://[REDACTED:PRIVATE_IP]:8080` |

Ejecuta una prueba sin alterar el registro (`record: false`):

```bash
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/scan \
  -H 'Content-Type: application/json' \
  -d '{
    "text": "Connect postgres://admin:S3cr3tPass@10.20.3.4:5432/prod using sk-proj-demo1234567890abcdef",
    "targetUpstream": "https://api.openai.com/v1/chat/completions",
    "record": false
  }'
```

Respuesta de ejemplo:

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

## Política, términos personalizados y registro de auditoría

Actualiza `~/.mateone/dlp-policy.json` con `PUT http://127.0.0.1:8081/v1/dlp/config`:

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

Consulta los contadores y los últimos 50 eventos enmascarados, o reinicia el registro conservando la política:

```bash
# Inspect aggregate counters and latest 50 masked audit events
curl -fsS http://127.0.0.1:8081/v1/dlp/summary

# Reset counters and events while keeping your policy config
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/reset
```

El registro almacena solo `previewMasked`, categoría, recuento, host destino y acción; nunca secretos sin máscara.

> **Límites conocidos:**
> 1. `customTerms` realiza coincidencia **literal sin distinguir mayúsculas** en Unicode (mínimo 2 caracteres, sin duplicados); no admite expresiones regulares arbitrarias.
> 2. El tráfico de CLI externas que no pasa por `:8081` no es inspeccionado por DLP HTTP. Configura su Base URL hacia `http://127.0.0.1:8081` o ejecútalas en modo gestionado.

[TODO: 截图/GIF - Panel Ajustes → Seguridad y DLP con selector de acción, 5 interruptores de reglas, términos personalizados y últimos 50 eventos enmascarados]

## Siguientes pasos

- Completar instalación y primera tarea: [Inicio rápido en 3 minutos](../start/quickstart.md)
- Revisar almacenamiento local de sesiones y config: [Datos locales](data-privacy.md)
- Resolver falsos positivos o problemas del puente: [Diagnóstico](../support/troubleshooting.md)
