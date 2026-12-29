# Atajos y comandos

Referencia rápida de todos los atajos de teclado, los 14 comandos `/` integrados y los disparadores `@` en MateOne de escritorio y web.

## Atajos globales y del espacio de trabajo

| Acción | macOS | Windows / Linux | Contexto |
| --- | --- | --- | --- |
| Paleta de comandos / utilidades offline | `⌘K` | `Ctrl+K` | Global |
| Mostrar / ocultar barra lateral | `⌘B` | `Ctrl+B` | Panel principal |
| Mostrar / ocultar panel derecho de código y terminal | `⌘\` | `Ctrl+\` | Chat |
| Buscar en la conversación | `⌘F` | `Ctrl+F` | Chat |
| Enviar mensaje | `Enter` | `Enter` | Editor |
| Salto de línea | `Shift+Enter` | `Shift+Enter` | Editor |
| Detener respuesta en curso | `Esc` | `Esc` | Durante stream sin diálogo |
| Ejecutar SQL / Commit / enviar nota / guardar edición | `⌘Enter` | `Ctrl+Enter` | SQL / Git / Diff / Edición |
| Guardar archivo SFTP remoto | `⌘S` | `Ctrl+S` | Editor SFTP |
| Deshacer / rehacer anotación en imagen | `⌘Z` / `⌘Y` | `Ctrl+Z` / `Ctrl+Y` | Visor de imagen |

## 14 comandos `/` integrados

Escribe `/` en el cuadro de texto para abrir el menú:

| Comando | Tipo | Acción |
| --- | --- | --- |
| `` `/new` `` | Acción | Iniciar una conversación nueva |
| `` `/connect` `` | Plantilla | Configurar bots IM, API, backend remoto o CLI |
| `` `/hire` `` | Plantilla | Crear un compañero vinculado a una CLI local |
| `` `/app` `` | Acción | Crear o ajustar una app de escenario |
| `` `/task` `` | Plantilla | Crear tarea, objetivo o revisión programada |
| `` `/goal` `` | Plantilla | Gestionar objetivos largos con puntos de control |
| `` `/files` `` | Acción | Abrir explorador de archivos a la derecha |
| `` `/diff` `` | Acción | Ver el Git Diff actual a la derecha |
| `` `/terminal` `` | Acción | Abrir terminal protegida del proyecto |
| `` `/workflow` `` | Acción | Ejecutar o crear flujos (`.mateone/workflows`) |
| `` `/db` `` | Acción | Abrir conector multi-base de datos |
| `` `/review` `` | Acción | Adjuntar `@git-diff` y lanzar revisión |
| `` `/handoff` `` | Acción | Cambiar entre Claude Code / Codex / Pi / ACP |
| `` `/compact` `` | Acción | Compactar el hilo en un resumen estructurado |

## Disparadores de contexto `@`

Escribe `@` para adjuntar únicamente el contexto necesario:

| Disparador | Contenido | Uso típico |
| --- | --- | --- |
| `@file` | Archivo buscado en el proyecto | `@file src/router.ts` para depurar |
| `@git-diff` | Cambios Git sin confirmar | Combinar con `` `/review` `` |
| `@bot` | Instrucciones de un compañero | Delegar en chats de grupo |
| `@memory` | Entradas de `memory.db` | Reutilizar acuerdos técnicos |
| `@skill` | Procedimiento `SKILL.md` | Seguir un runbook existente |
| `@mcp` | Herramientas de `:8084/mcp` o MCP externo | Autorizar herramientas por turno |

## Siguientes pasos

- Cambio de motores y credenciales: [Gestión unificada de CLI](../workspace/cli-management.md)
- Inspección de cambios por línea: [Revisión Diff y aplicación](../workspace/diff-review.md)
- Módulos BD, API y utilidades: [Entorno de desarrollo integrado](../workspace/workbench-tools.md)
