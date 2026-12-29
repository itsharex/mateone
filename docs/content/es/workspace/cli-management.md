# Gestión unificada de CLI

En esta página aprenderás a detectar 30 CLI de programación con IA desde un solo panel, reutilizar 16 procesos ACP en caliente, alternar entre inicio nativo y el puente local `:8081`, y traspasar sesiones sin perder contexto.

## Detección automática y pool ACP (16 CLI)

Abre Ajustes → Proveedores → Pares CLI locales y escanea `PATH` para reconocer las **30 CLI compatibles** (9 de China + 21 globales). El escáner lee el modelo por defecto desde TOML / JSON / YAML y filtra shims npm rotos.

- **Pool caliente ACP (16 CLI)**: `kimi-code`, `opencode`, `gemini-cli`, `qoder`, `qwen-code`, `codebuddy`, `workbuddy`, `iflow`, `deepseek-harness`, `github-copilot`, `goose`, `kiro`, `auggie`, `kilo`, `vibe`, `rovo-dev` y `codex` App Server. Reutiliza procesos en la misma carpeta y los libera tras 3 min inactivos (máx. 2 por perfil).
- **Prueba por lotes en solo lectura**: El botón de prueba ejecuta comprobaciones en modo `plan` e informa éxitos y latencia.
- **Sandbox de chat puro**: Sin carpeta vinculada se usa `~/.mateone/pure-chat-sandbox` para evitar lecturas accidentales del repositorio actual.

![Panel de pares CLI locales con binarios detectados, protocolo y estado](../../../public/screens/es-cli.webp)

## Modos de credencial y aislamiento de entorno

Cambia de modo desde el selector inferior; las variables de entorno se inyectan por subproceso sin modificar tu shell global.

| Aspecto | Inicio CLI nativo (predeterminado) | Puente local (`:8081`) |
| --- | --- | --- |
| Origen de auth | Sesión local existente (`claude login`, `codex login`, etc.) | API Key en MateOne u Ollama / LM Studio / Magpie |
| Ruta de protocolo | Directo al endpoint oficial de la CLI | Traducido por `llm-bridge` (`:8081`) entre OpenAI / Anthropic / Gemini |
| Imágenes | Flags nativos (`codex -i`, `opencode -f`, `aider --read`) | Conversión automática entre `image_url`, `input_image` e `inlineData` |
| Inspección DLP | Requiere apuntar Base URL a `:8081` | Pasa por DLP local `:8081` por defecto |
| Cuándo usarlo | Aprovechar suscripciones activas | Usar modelos locales o una sola clave con cualquier CLI |

![Modo nativo reutilizando credenciales locales existentes](../../../public/screens/es-native.webp)

![Modo puente local ejecutando una CLI con motores locales o clave propia](../../../public/screens/es-local.webp)

> **Nota:** `qoder` no admite sobrescribir la Base URL. Para las demás CLI compatibles, `agent-runtime` inyecta la dirección local de loopback automáticamente.

## Sesiones, contexto y traspasos

- **Contexto acotado**: Usa `@file`, `@git-diff`, `@memory`, `@skill` o `@mcp` en lugar de enviar todo el repositorio.
- **Traspaso entre motores**: Ejecuta `` `/handoff` `` para cambiar entre Claude Code, Codex, Pi y ACP conservando el contexto.
- **Compactación**: En hilos largos, `` `/compact` `` genera un resumen estructurado.
- **Reanudación tras caída**: Al reabrir la app tras un cierre forzado, recupera tareas pendientes desde disco local.

![Chat con contexto del proyecto y panel de archivos a la derecha](../../../public/screens/es-chat.webp)

![Paleta de comandos / y adjuntos @ en el editor](../../../public/screens/es-palette.webp)

## Siguientes pasos

- Consultar protocolos y capacidades: [Matriz de 30 CLI compatibles](../models/supported-clis.md)
- Copiar comandos de instalación y login: [Guías de conexión de CLI y modelos](../models/cli-setup-guides.md)
- Comparar dos modelos en paralelo: [Comparación en Arena](arena.md)
- Verificar reglas de redacción: [Redacción DLP local](../security/dlp.md)
