# Inicio rápido en 3 minutos

En 3–5 minutos pondrás en marcha MateOne en modo local personal (sin Java, sin base de datos y sin telemetría), detectarás tus CLI de programación instaladas y completarás una primera tarea con revisión Diff línea por línea.

## Minuto 1: Instalar e iniciar

| Método | Plataforma y requisitos | Resultado |
| --- | --- | --- |
| Instalador de escritorio (recomendado) | macOS (`.dmg` firmado y notarizado), Windows (`.exe`), Linux (`.deb` / `.rpm`) | Inicia automáticamente el motor Rust local |
| Script CLI | macOS / Linux (x86_64, ARM64) | Instala el binario CLI y el paquete web |
| Desde el código fuente | Git, Make, Rust stable, Node.js 22.12+, npm | Acceso completo para depurar o extender |

Descarga el instalador desde GitHub Releases o ejecuta cualquiera de los comandos siguientes (directorio: raíz del repositorio o cualquier carpeta):

```bash
# Option A: Install release CLI + web bundle (macOS / Linux)
bash scripts/install.sh && "$HOME/.local/bin/mateone" start --open
```

```bash
# Option B: Run from source (repo root)
git clone https://github.com/mateaix/mateone.git
cd mateone
npm --prefix apps/web ci
make start
```

Con el modo fuente abre `http://127.0.0.1:5173/chat?mode=local`.

> **Nota:** El motor Rust local usa los puertos `8081–8084` (`:8081` para `llm-bridge` y DLP, `:8082` para `agent-runtime`, `:8083` para `relay` y `:8084` para `mcp-gateway`). Si tienes Docker Compose en ejecución, detenlo antes con `docker compose stop`.

## Minuto 2: Verificar el motor y detectar CLI

Comprueba que los puertos `:8081` y `:8082` responden:

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
```

Respuesta esperada:

```json
{"status":"ok"}
```

Al arrancar, MateOne escanea `PATH` buscando **30 CLI de programación con IA** (`claude`, `codex`, `gemini`, `kimi`, `qwen`, `dsh`, `aider`, `opencode`, etc.) y detecta `Ollama` (`:11434`), `LM Studio` (`:1234`) y `Magpie`. Reutiliza tus sesiones locales sin copiar credenciales a servidores externos.

| Tu entorno actual | Acción |
| --- | --- |
| Ya tienes `claude`, `codex` o `gemini` | Selecciónalo directamente en el selector inferior |
| Ollama o LM Studio está activo | Confirma los modelos importados en Ajustes → Proveedores |
| Solo tienes API Key en la nube | Configura clave y URL base en [Conectar proveedores API](../models/cli-setup-guides.md) |

[TODO: 截图/GIF - Lista de detección automática de CLI locales en Ajustes, destacando estado listo, protocolo (ACP / JSON-RPC) y acceso rápido a login]

## Minuto 3: Primera tarea y revisión Diff

1. Pulsa **Nuevo**, elige un repositorio Git local y ejecuta `` `/files` `` para confirmar lectura antes de otorgar escritura.
2. Elige una CLI lista (`Claude Code`, `Codex CLI`, etc.) o un modelo en el selector inferior. Mantén el modo de permisos en **Preguntar (predeterminado)**.
3. Envía este prompt de inspección en solo lectura:

```text
Inspecciona este repositorio en modo solo lectura:
1. Enumera los archivos principales en la raíz y su función (máximo 5 líneas).
2. Localiza una errata o texto desactualizado en README.md.
3. Propón solo el diff mínimo sin ejecutar git commit.
```

4. Abre **Código y terminal → Diff** a la derecha, revisa cada línea modificada y aprueba o descarta.

[TODO: 截图/GIF - Chat a la izquierda y panel Diff a la derecha resaltando líneas añadidas/eliminadas y botones Aprobar/Descartar]

> **Nota:** Al usar CLI o API en la nube, los prompts y fragmentos salen hacia ese proveedor. Antes de abrir repositorios privados, confirma que [Redacción DLP local](../security/dlp.md) esté activo (acción predeterminada: `redact`).

## Lista de verificación y siguientes pasos

| Comprobación | Criterio |
| --- | --- |
| Motor local activo | `curl http://127.0.0.1:8081/health` y `:8082/health` devuelven `{"status":"ok"}` |
| CLI o modelo listo | Al menos una opción aparece en el selector |
| Lectura del repo | `` `/files` `` lista los archivos del proyecto |
| Ciclo completo | Respuesta mostrada y panel Diff operativo |

- Configurar reglas y términos confidenciales: [Redacción DLP local](../security/dlp.md)
- Comparar dos modelos en paralelo: [Comparación en Arena](../workspace/arena.md)
- Comentar líneas concretas en un diff: [Revisión de código](../workspace/diff-review.md)
- Resolver puertos ocupados o fallos de detección: [Diagnóstico de problemas](../support/troubleshooting.md)
