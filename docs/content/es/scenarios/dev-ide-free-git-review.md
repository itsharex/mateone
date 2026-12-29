# Revisar un PR de 400 líneas sin IDE pesado: Blame rápido, grafo SVG y «Abrir con»

Esperar medio minuto a que un IDE pesado indexe un repo solo para leer un PR de 400 líneas rompe el ritmo. El estudio **Código y Git** en Rust puro de MateOne abre primero la rama actual en repos grandes, combina Diff dual con gestión PR y se integra con el menú «Abrir con» del sistema.

![Estudio de Código y Git de MateOne con grafo SVG, lista de archivos y diff lado a lado.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## Escenario: revisar un PR en diez minutos dentro de un repo enorme

Te llega un PR que toca cinco archivos en un repositorio de decenas de miles de ficheros. Quieres saber quién tocó esa línea antes, revisar las diferencias lado a lado, comentar y fusionar sin abrir un IDE completo.

## Grafo, diff dual y PR unificado en la misma pantalla

1. Abre **Más → Código y Git** y elige el repositorio y rama con los selectores dedicados.
2. **Historial (⌘2)** filtra por `HEAD` por defecto para abrir al instante en repos enormes; cada commit muestra diff en dos columnas o unificado.
3. En **PR (⌘4)** gestionas GitHub, GitLab y Gitee directamente: leer cambios, comentar, cambiar de rama o fusionar.

## Lector: Blame bajo demanda, atajos y gestión de pestañas

- Usa `⌘P`, `⌘⇧F`, `⌘F` y `⌘⇧O` para navegar rápido; los archivos Markdown incluyen vista previa y tablas adaptadas a CJK.
- **Blame** se carga solo bajo demanda. El clic derecho en pestañas permite cerrar otras, izquierda, derecha o todas con límite LRU de 8 pestañas.
- En **Pendientes (⌘1)** puedes descartar, eliminar, añadir a `.gitignore` o mostrar en carpeta con actualización automática de cachés en Rust.

## Abrir código y Markdown con clic derecho del sistema

La app de escritorio registra 14 grupos de asociaciones para lenguajes, Markdown y carpetas. Al elegir **Abrir con → MateOne**, detecta la raíz `.git`/worktree y abre una pestaña en la ventana activa.

## Consejos para repos grandes

- Mantén el historial en `HEAD` y cambia a **Todas las ramas** solo cuando lo necesites ([Código y Git](../workspace/diff-review.md)).
- Complementa la lectura con [Revisión de código](../workspace/diff-review.md) para detectar fallos P0/P1.
- Tras operar desde terminal externa, basta con volver a enfocar la ventana para sincronizar.
