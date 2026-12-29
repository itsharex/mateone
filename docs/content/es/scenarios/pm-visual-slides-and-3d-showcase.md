# Entregables ejecutivos sin apps extra: PPTX, tablas CJK legibles, PDF y escenas 3D

El último tramo de una propuesta suele atascarse: tablas que aplastan la primera columna, HTML exportado con sintaxis cruda o impresión PDF rota. MateOne unifica vista previa/descarga PPTX, tablas conscientes de CJK, impresión PDF nativa y escenas Three.js 3D.

![Vista aérea 3D generada con MateOne y Blender 5.3.1, exportable a GLB interactivo.](../../../public/tutorials/blender/yuanmingyuan-aerial.png)

## Escenario: preparar una presentación directiva para mañana

Necesitas un PPTX de 6 diapositivas, una tabla comparativa con descripciones largas, un PDF listo para imprimir y, si el proyecto incluye espacio físico o hardware, una vista 3D interactiva.

## Generación, vista previa y descarga PPTX sin errores

- Apóyate en la app **Diseño PPT** para estructurar y generar `.pptx`.
- El inspector decodifica rutas porcentuales no ASCII, muestra el tamaño real y ofrece abrir con app del sistema, mostrar en carpeta y descargar con nombres UTF-8 (RFC 5987).
- También puedes exportar una baraja HTML navegable en un solo archivo.

## Tablas legibles, HTML GFM completo e impresión PDF nativa

- **Tablas CJK**: Calcula anchos mínimos considerando caracteres anchos y chips para evitar columnas verticales ilegibles; añade degradado de scroll, modal a pantalla completa y copia TSV.
- **Escala real de lectura**: El ajuste `90%–125%` aplica a párrafos, títulos, tablas y bloques de código junto al tema verde descanso.
- **Exportación e impresión**: Convierte todo GFM a HTML e imprime PDF con `desktop_print_webview` en escritorio.

## Añade escenas Blender 3D con pines espaciales

- Sigue la [guía de Blender 3D](../workspace/blender-mcp.md) para exportar `.glb` y girarlo dentro del inspector.
- Publica en **Artifacts** para fijar comentarios en coordenadas 3D ([Artifacts y dispositivos](../workspace/artifacts-and-devices.md)).

## Lista antes de entregar

- Abre el `.pptx` y el PDF una vez en su visor nativo para revisar fuentes y saltos de página.
- Prueba las tablas anchas en pantalla completa antes de compartir capturas.
- Los proyectos gestionados ignoran `*.blend` y `*.glb` automáticamente en `.gitignore`.
