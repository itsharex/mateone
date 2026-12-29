# Entorno de desarrollo integrado

En esta página verás cómo utilizar el panel multi-BD, las pruebas API/HAR, SSH/SFTP, contenedores, logs unificados y las herramientas offline `⌘K` integradas en MateOne sin cambiar de aplicación.

## Módulos integrados

| Módulo | Entrada | Sustituye a | Capacidades clave |
| --- | --- | --- | --- |
| Panel multi-BD | Más → Código y Git → Base de datos (`` `/db` ``) | Clientes SQL externos | Detección automática, túnel SSH, AST seguro, diagrama ER |
| API y QA | Más → API y pruebas | Clientes HTTP / regresión | Importar cURL/OpenAPI 3.x, `{{var}}`, 4 aserciones, HAR diff |
| Operaciones SSH | Más → Operaciones | Clientes SSH / SFTP | Terminal, editor SFTP, revisión IA |
| Contenedores y logs | Operaciones → Contenedores / Logs | GUI Docker/K8s y visores | Vista solo lectura, filtro TraceID, análisis IA |
| Utilidades `⌘K` | `⌘K` / `Ctrl+K` (pantalla completa) | Webs de utilidades | 6 herramientas offline sin salida de red |

## Panel multi-BD y auditoría AST

Ejecuta `` `/db` `` o abre **Más → Código y Git → Base de datos** para trabajar con PostgreSQL, MySQL, SQLite, Redis y ClickHouse.

- **Protección en tres capas**: Análisis AST con modo solo lectura por defecto; las operaciones destructivas exigen confirmación y registro de auditoría.
- **Editor SQL multipestaña**: Guarda pestañas en local, inserta tablas/columnas con un clic e incluye historial y favoritos (`⌘Enter` / `Ctrl+Enter`).
- **Diagrama ER y exportación**: Genera relaciones PK/FK a partir de claves foráneas y exporta resultados a CSV, JSON o `INSERT SQL`.

[TODO: 截图/GIF - Panel multi-BD alternando entre consola SQL y diagrama ER con indicador AST y botones de exportación]

## Pruebas API, HAR y aceptación PRD

- **Cliente HTTP**: Variables `{{var}}`, importación de cURL / OpenAPI 3.x, límite de 2 MiB, ocultación de cabeceras sensibles y 4 aserciones (`status_equals`, `max_latency_ms`, `body_contains`, `json_path_equals`).
- **Comparación HAR**: Contrasta capturas Baseline y Candidate, filtra peticiones lentas o fallidas y repítelas.
- **Criterios PRD (AC)**: Control de estados, exportación Markdown y envío al chat para detectar huecos.

## SSH, logs unificados y utilidades `⌘K`

- **Contenedores y K8s**: Valida IDs, namespaces y pods sin usar `sh -c`; degrada sin fallos si falta Docker o kubectl.
- **Búsqueda de logs**: Agrega `docker`, `k8s`, `db_audit` y archivos `.log`/`.jsonl` locales permitidos con filtro por nivel y TraceID.
- **6 utilidades offline**: Pulsa `⌘K` / `Ctrl+K` para JWT, vista Cron, JSON Diff, Regex, codificación/timestamp y escáner de puertos locales (protege PID ≤ 1 y puertos clave).

> **Nota:** Las herramientas `⌘K` se ejecutan exclusivamente en memoria local; ningún token JWT ni JSON sale del equipo.

## Siguientes pasos

- Escenarios: [Sustituir 6 herramientas](../scenarios/dev-all-in-one-workspace.md) · [SQL sin cliente externo](../scenarios/dev-zero-db-client-sql.md)
- Calidad: [HAR diff y aceptación PRD](../scenarios/qa-har-diff-and-prd-acceptance.md)
- Lista de atajos: [Atajos y comandos](../support/shortcuts.md)
