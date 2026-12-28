# Revisa cambios

Necesitas el motor local y un repositorio Git con cambios pendientes.

## Confirma la carpeta

Selecciona la raíz y compara `/diff` con `git status --short`. Los archivos sin seguimiento pueden faltar en las diferencias.

![Alterna entre los cambios preparados y sin preparar.](../../../public/screens/es-diff.webp)

## Solicita la revisión

> Al seleccionar `/review` se envían de inmediato los **cambios sin preparar**, incluso si ves la pestaña de cambios preparados. Para revisar estos últimos, inspecciona `git diff --cached` y pega solo las líneas necesarias sin datos sensibles en un mensaje normal.

Descarta secretos y datos privados antes de usar `/review`. Para un solo archivo, selecciónalo con `@` y pide análisis sin ediciones.

```bash
git status --short
git diff --stat
git diff --cached --stat
```

**Ejemplo** Con `MM undo.ts` hay cambios preparados y sin preparar. `?? undo.test.ts` aún no se sigue en Git. Revisa el contenido de la prueba y adjúntala por separado.

## Verifica los hallazgos

Pide el archivo, las condiciones y los pasos de reproducción. Lee el código, ejecuta las pruebas y revisa `/diff` antes de confirmar.

## Comentar líneas del cambio

En Diff, selecciona una línea y usa Mayús + clic para ampliar el intervalo. Guarda la nota con Cmd/Ctrl + Intro. Pásala al cuadro de texto para comprobar la ruta antes de enviarla. Preparar el mensaje de commit no ejecuta Git.

## Usa el banco integrado de Código y Git

Para leer código, confirmar cambios y revisar PR en un solo lugar, abre **Más → Código y Git** (`/git`), impulsado por Rust puro:

- **Commit (`⌘1`)**: Diferencias Split / Unified, gestión por hunk y borrador de mensajes. El menú contextual de cada archivo permite abrirlo en el lector, preparar o quitar del stage, descartar cambios, eliminarlo del disco (con confirmación), añadirlo a `.gitignore`, copiar rutas o mostrarlo en el explorador.
- **Historial (`⌘2`)**: Grafo topológico SVG en color cargado por defecto desde `HEAD` para repositorios grandes, con filtros, cherry-pick y revert.
- **Lector (`⌘3`)**: Pestañas virtualizadas con Blame bajo demanda, `⌘P`, búsqueda global `⌘⇧F`, búsqueda en archivo `⌘F`, esquema `⌘⇧O` y guardado `⌘S`. Haz clic derecho en una pestaña para cerrar esa, las demás, izquierda, derecha o todas (también clic central); mantiene hasta `8` pestañas inactivas limpias en memoria.
- **PR (`⌘4`)**: Lista, inspecciona, comenta, crea, fusiona y cambia de rama para GitHub, GitLab y Gitee.
- **Actualización automática**: Tras commits, guardados o cambios de rama, la caché Rust se invalida al instante y el historial, las insignias y el contexto de PR se sincronizan; al volver a la ventana tras un commit externo también se actualiza silenciosamente.
