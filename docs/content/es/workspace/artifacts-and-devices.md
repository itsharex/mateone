# Estudio Artifacts, estado y dispositivos y mejoras del espacio

La versión `v0.3.2` integra entregables versionados, conexión multidispositivo, bucles autónomos y lectura refinada en un solo flujo. Para escenas 3D consulta [Guía de Blender 3D](blender-mcp.md) y para trucos de chat [Uso del chat](chat.md).

![Centro Artifacts de MateOne con activos versionados, estado MCP y acceso a escenas Blender 3D.](../../../public/tutorials/v032/mateone-v032-artifacts.png)

## Estudio Artifacts y escenas 3D PBR

Abre **Más → Artifacts** para gestionar entregables con el motor `mateone-artifact-engine` en Rust puro:

- **Ejecución aislada y versiones**: Muestra webs, gráficos e informes en un origen aislado con comparación de versiones, reversión, exportación HTML/ZIP y 11 herramientas MCP `artifact_*`.
- **Escenas 3D / Blender PBR**: Compatible con la canalización de Blender, visor Three.js y pines espaciales de comentarios 3D accesibles directamente desde el chat.

## Estado y dispositivos y pasarela remota doméstica

Gestiona el estado local y la red de dispositivos desde la esquina inferior izquierda o **Ajustes → Conexión remota**:

- **Sincronización SSE y agrupación**: Estado en vivo, matriz de versiones, agrupación por prioridad, emparejamiento QR, Wake-on-LAN (WOL) y terminales aisladas por equipo.
- **Pasarela doméstica de puerto único**: Accede de forma segura a tu MateOne de casa desde otro navegador con interruptores explícitos para escritorio remoto, terminal y claves SSH.

![Panel de estado y dispositivos de MateOne con detalles del equipo, red local y pasarela remota.](../../../public/tutorials/v032/mateone-v032-devices.png)

## Bucle autónomo `/goal` y flujos integrados

- **Bucle `/goal` por sesión**: Las antiguas páginas independientes de equipos y objetivos se simplifican en compañeros/grupos y comandos barra. Usa `/goal` para definir hitos verificables con recuperación automática y resúmenes.
- **Flujos deterministas en Rust (`/workflow`)**: Sustituyen la página DAG simulada integrándose dentro de Aplicaciones, Complementos y `/workflow`.

## Modos de permiso, bandeja y reanudación automática

- **Cuatro modos de permiso**: Cambia entre Predeterminado, Auto (clasificador local), Acceso total y Plan desde el editor de mensajes, conectado a CLI, ACP y MCP.
- **Bandeja y reanudación tras cierre forzoso**: Corrige vistas en blanco al remontar, analiza fragmentos pegados y reanuda tareas interrumpidas tras un cierre inesperado manteniendo un arranque rápido.
- **Precalentamiento Codex CLI y estado en vivo**: Añade grupo `app-server` con TTL de 600s, barra de fases en tiempo real, salida reciente de comandos y avisos ámbar tranquilos para reintentos recuperados.

## Tema verde descanso, exportación y tablas CJK

![Espacio principal de MateOne con el menú Más expandido mostrando Proyectos, Código y Git, Base de datos, API, Artifacts y SSH.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

- **Verde descanso y escala tipográfica**: Nuevo ajuste visual verde descanso y escala `90%–125%` aplicada directamente a párrafos, títulos, tablas y bloques de código Markdown.
- **Tablas conscientes de CJK y pantalla completa**: Calcula anchos considerando caracteres anchos y chips para evitar que la columna izquierda se comprima; incluye degradado lateral al desplazarse, modal a pantalla completa y copia TSV.
- **Exportación, impresión y binarios**: Exportación HTML GFM completa, impresión/PDF nativa (`desktop_print_webview`), vista previa/descarga de Office/PPTX y decodificación de rutas porcentuales no ASCII.
