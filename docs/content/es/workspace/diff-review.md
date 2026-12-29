# Revisión Diff y aplicación

En esta página verás cómo inspeccionar repositorios grandes en el panel nativo Rust de Código y Git, consultar el grafo Git y blame, añadir comentarios por línea y aplicar o revertir cambios con Worktrees aislados.

## Capacidades del panel Código y Git

Abre **Más → Código y Git** (o la pestaña derecha **Código y terminal → Diff**) para confirmar y revisar cambios sin abrir un IDE pesado.

| Módulo | Funciones | Atajo / Entrada |
| --- | --- | --- |
| Panel Commit | Preparar/quitar archivos, eliminar sin seguimiento con clic derecho, refresco automático | `⌘Enter` / `Ctrl+Enter` |
| Grafo Git Log | Líneas de ramas y merges (`--no-ff` con Diff completo), filtrado por commit | Código y Git → Historial |
| Diff en dos columnas | Vista dividida/unificada y comentarios por línea antes de enviar | `` `/diff` `` / `` `/review` `` |
| Lector y Blame | Apertura rápida de repos grandes y autor/fecha por línea | Árbol / clic derecho del SO |
| Panel PR | Integrado junto al lector de código y enlazado al chat activo | Código y Git → PR |

## Revisión, comentarios y aplicación parcial

1. Ejecuta `` `/diff` `` para abrir los cambios actuales o `` `/review` `` para adjuntar `@git-diff` y lanzar una revisión.
2. Selecciona líneas concretas, escribe la observación y verifica el borrador en el editor antes de enviarlo.
3. Conserva solo los bloques validados y descarta o deja sin preparar los demás archivos.

![Panel de revisión Diff con cambios línea por línea y comentarios](../../../public/screens/es-diff.webp)

[TODO: 截图/GIF - Panel nativo Rust de Código y Git mostrando el grafo Git Log, Diff en dos columnas y menú contextual]

## Aislamiento con Worktrees y reversión

Para refactors grandes o pruebas en paralelo, usa un Git Worktree aislado. Antes de fusionar o revertir, comprueba el estado en la raíz del repositorio:

```bash
# Inspect branch status, worktrees, and merge commit diff safely
git status -s
git worktree list
git log --oneline --graph -n 10
```

> **Nota:** Los merges `--no-ff` se inspeccionan con `-m --first-parent` para mostrar todos los archivos. Si un Worktree se borra externamente, la interfaz vuelve al repo padre sin devolver `500`.

## Siguientes pasos

- SSH, bases de datos y pruebas API: [Entorno de desarrollo integrado](workbench-tools.md)
- Revisión con puertas automáticas: [Revisión adversarial](../playbooks/adversarial-review.md)
- Trabajo paralelo sin colisiones: [Worktrees paralelos](../playbooks/parallel-worktrees.md)
