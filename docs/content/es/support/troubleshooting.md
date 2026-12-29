# Diagnóstico de errores

Índice por código de error y síntoma para resolver sesiones caducadas, conflictos de puertos (`8081–8084`), proxies sobre `127.0.0.1`, CLI no detectadas y falsos positivos de DLP.

## Índice por código de error

| Código / Síntoma | Causa probable | Solución |
| --- | --- | --- |
| `[CLI_LOGIN_REQUIRED]` | Falta login nativo o expiró | Ejecuta el comando de login en terminal o cambia al puente local (`:8081`) |
| `[CLI_RATE_LIMITED]` | `429` o cuota agotada | Espera y reintenta o cambia de modelo/CLI |
| `[CLI_MODEL_UNAVAILABLE]` | ID de modelo inválido o sin permiso | Revisa la lista de modelos o elige `auto` |
| `[CLI_UPSTREAM_UNREACHABLE]` | Timeout, `502/503/504` o servicio parado | Revisa `:8081`, Ollama (`:11434`), Magpie (`:3425`) y exclusiones de proxy |
| `[CLI_TOOL_LOOP_DETECTED]` | 4+ llamadas repetidas sin avance | Acota el prompt o vuelve a modo `default` / `plan` |
| `[CLI_TURN_STALLED]` | Sin stdout >120 s (detenido) | Reintenta o prueba otra CLI lista |
| `EADDRINUSE` / puerto ocupado | `docker compose` u otro proceso usa `8081–8084` | Comprueba con `lsof` o ejecuta `docker compose stop` |
| Respuesta vacía / timeout | Proxy HTTP interceptando `127.0.0.1` | Define `NO_PROXY=127.0.0.1,localhost,::1` |

## Comandos de diagnóstico (1 minuto)

Comprueba los cuatro servicios Rust, puertos y binarios CLI (en la raíz del repo también tienes `make doctor`):

```bash
# 1. Check all four local Rust services
for port in 8081 8082 8083 8084; do
  printf ":%s -> " "$port"
  curl -fsS --max-time 2 "http://127.0.0.1:$port/health" || echo "DOWN"
done

# 2. Find processes occupying 8081-8084 (macOS / Linux)
lsof -nP -iTCP:8081-8084 -sTCP:LISTEN

# 3. Verify CLI binaries on PATH
for bin in claude codex gemini kimi qwen dsh opencode; do
  command -v "$bin" || echo "missing: $bin"
done
```

![Pantalla de diagnóstico mostrando salud de servicios locales](../../../public/screens/es-diagnostics.webp)

![Verificación de puertos escuchando en 8081-8084](../../../public/screens/es-ports.webp)

## Comprobaciones específicas

- **La CLI funciona en terminal pero no aparece**: Usa `command -v <bin>` (`where.exe` en Windows) y pega la ruta completa en la tarjeta; reinstala si el shim npm está dañado.
- **Falso positivo de DLP**: Prueba con `POST http://127.0.0.1:8081/v1/dlp/scan` (`"record": false`); usa `audit_only` temporalmente mientras ajustas reglas.
- **CLI externa sin pasar por DLP**: Apunta su Base URL a `http://127.0.0.1:8081` o úsala en modo puente local.
- **Chat libre leyendo un repo**: Comprueba que no haya carpeta vinculada (debe usar `~/.mateone/pure-chat-sandbox`).

## Siguientes pasos

- Variables y puertos: [Esquema de configuración](config-schema.md)
- Autenticación de las 30 CLI: [Matriz de 30 CLI compatibles](../models/supported-clis.md)
- Pruebas DLP: [Redacción DLP local](../security/dlp.md)
