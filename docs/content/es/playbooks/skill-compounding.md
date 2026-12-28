# Convertir aprendizajes en activos: método SKILL.md

Si pierdes media hora explicando a un agente cómo firmar un binario o preparar un entorno de pruebas, cerrar el hilo borra ese trabajo. Destila los pasos verificados en un `SKILL.md` dentro de `/skills` para reutilizarlos en segundos.

## Cuándo usar `/memory`, `/skills` o `/app`

| Pieza | Ideal para | Ejemplo |
| --- | --- | --- |
| **`/memory`** | Reglas cortas y prohibiciones | "Prohibido `unwrap()` en Rust de producción" |
| **`/skills`** | Procedimientos repetibles, comandos y trampas | "Render sin ventana Blender 5.x", "Firma y notarización macOS" |
| **`/app`** | Flujo completo empaquetado en un clic | "Estudio Blender 3D", "Desarrollo full-stack" |

Consulta [Contexto y memoria](./context-and-memory.md) y [Blender 3D y MCP](../workspace/blender-mcp.md).

## Anatomía de un buen `SKILL.md`

Nada más resolver un problema complejo, pide al agente que genere el `SKILL.md` portable:

```text
---
name: rust-xplat-release-check
description: Run MateOne cross-platform checks before promoting a release version.
---
# Trigger
Use when preparing a release, adding OS-specific drivers, or modifying automation modules.

# Steps
1. Run `python3 scripts/check_automation_cross_platform.py`.
2. Run `cargo test -p mateone-agent-runtime --lib`.
3. Inspect `git status --short` to ensure no local scratch files are staged.

# Known pitfalls
- Always check Windows backslash paths when sanitizing uploaded filenames.
- Preserve existing Developer ID signing identity on macOS so TCC permissions survive.
```

## Importar, probar y vincular

1. Abre `/skills`, importa o pega el `SKILL.md` y guárdalo.
2. Pruébalo en una **sesión limpia** con una tarea real para confirmar que no depende del historial previo.
3. Asocia las habilidades estables a tus compañeros o empaquétalas en `/app`.

## Mantener las habilidades al día

Una habilidad obsoleta engaña peor que no tener ninguna. Cuando cambie una bandera CLI o un script, actualiza el documento al momento y apóyate en [Auditorías automáticas](./scheduled-engineering-audits.md) para detectar derivas.
