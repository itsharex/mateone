# Revisar y confirmar sin IDE con el estudio puro en Rust de Código y Git

MateOne incluye en **Más → Código y Git** un banco de trabajo de 4 pestañas impulsado por el motor `mateone-git-studio` en Rust puro. Permite preparar cambios por bloque, explorar el grafo de commits, leer código en múltiples pestañas con Blame bajo demanda y gestionar solicitudes PR de GitHub, GitLab o Gitee sin abrir otro IDE. Consulta [Revisión de código](review.md) y [Herramientas locales](../models/local.md).

![Estudio de Código y Git en MateOne con grafo SVG de commits, lista de archivos modificados y diff en dos columnas.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## Cuatro pestañas integradas

- **Pendientes (⌘1)**: Lista virtualizada para repositorios con miles de cambios, vista Split o Unified, stage/discard por hunk, borrador de mensaje de commit con IA y envío rápido a revisión.
- **Historial (⌘2)**: Grafo topológico SVG en color filtrado por defecto a la rama actual para apertura instantánea en repos grandes, con filtros por rama, autor y ruta más Cherry-pick y Revert.
- **Lector de código (⌘3)**: Árbol de directorios diferido con insignias O(1) y lector multipestaña virtualizado con Blame bajo demanda, apertura rápida (⌘P), búsqueda global (⌘⇧F), búsqueda en archivo (⌘F), esquema de símbolos (⌘⇧O) y guardado en línea (⌘S). Los Markdown incluyen vista previa y tablas adaptadas a CJK.
- **Panel PR (⌘4)**: Integrado junto al lector con clientes Rust para GitHub, GitLab y Gitee: listar, ver diffs, comentar, crear, fusionar y cambiar a la rama del PR.

## Menús contextuales y actualización automática

- **Clic derecho en pestañas**: Cerrar, cerrar otras, cerrar izquierda, cerrar derecha, cerrar todas, copiar ruta, historial del archivo y mostrar en el explorador, además de cierre con clic central. Un presupuesto LRU de 8 pestañas acota la memoria.
- **Clic derecho en archivos pendientes**: Abrir en lector, stage/unstage, descartar, eliminar archivo, añadir a `.gitignore`, copiar ruta relativa/completa y mostrar en carpeta, con confirmación y limpieza automática del índice.
- **Refresco automático tras commit**: Al confirmar, hacer pull/push, cambiar de rama o guardar archivos se invalidan las cachés en Rust y se actualiza la vista; volver desde una terminal externa sincroniza por huella de estado.

## Integración con «Abrir con» del sistema

La app de escritorio registra 14 grupos de asociaciones para código fuente, Markdown y carpetas. Haz clic derecho en el explorador del sistema y elige **Abrir con → MateOne** para abrirlo directamente en el lector de Código y Git:

- Decodifica rutas UTF-8 con escape porcentual y detecta automáticamente la raíz `.git` o worktree.
- Envía la petición por un canal de instancia única para abrir pestañas en la ventana activa sin duplicar procesos.

## Rendimiento en repositorios grandes y verificación

En repositorios enormes, el backend Rust combina lecturas acotadas `File::take` en `spawn_blocking`, caché de estado `Arc` de copia cero y caché LRU/TTL de PR (máximo 64 entradas). Puedes comprobar el estado en terminal:

```bash
git rev-parse --show-toplevel
git status --short
git log -n 10 --oneline --graph
```

## Solución de problemas

- **Se muestran pocas ramas en el historial inicial**: Por velocidad se muestra solo `HEAD`; selecciona **Todas las ramas** en la barra izquierda para ver el grafo completo.
- **Enlaces Markdown con caracteres no ASCII no abren**: Desde `v0.3.2` tanto el inspector como el lector decodifican automáticamente rutas porcentuales.
- **Cambios externos no aparecen**: Pulsa el icono de recargar o vuelve a enfocar la ventana de MateOne para sincronizar.
