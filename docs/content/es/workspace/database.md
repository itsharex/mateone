# Banco multibases de datos y auditoría de seguridad en 3 capas

Bajo **Más → Base de datos**, MateOne ofrece un conector multibases de datos puro en Rust (sin OpenSSL) compatible con **PostgreSQL, MySQL, SQLite, ClickHouse, Redis, MSSQL y MongoDB**. Siete herramientas MCP `db_*` permiten que las CLI locales (ver [Herramientas locales](../models/local.md)) y los modelos directos inspeccionen esquemas y ejecuten diagnósticos bajo controles estrictos. Combínalo con [Revisión de código](review.md).

![Banco de base de datos de MateOne con autodetección, consola SQL, inspección y auditoría de seguridad.](../../../public/tutorials/v032/mateone-v032-database.png)

## Autodetección y conexión multi-motor

- **Detección por cadena de conexión**: Pega `postgres://`, `jdbc:mysql://` o una ruta local `.db` de SQLite para identificar el controlador automáticamente. La detección automática escanea `.env` y `docker-compose.yml` sin exponer contraseñas.
- **Túnel SSH y pool compartido**: Conecta bases privadas mediante hosts SSH configurados. El pool Singleflight y el límite de carga evitan bloqueos de la interfaz.
- **Portabilidad sin dependencias**: Los controladores en Rust puro no requieren OpenSSL ni clientes externos en macOS, Windows o Linux.

## Consola SQL multipestaña y diagramas ER

- **Pestañas persistentes**: Las consultas se guardan localmente con chips de tablas/columnas, historial y favoritos.
- **Rejilla virtualizada y exportación**: Las consultas grandes usan desplazamiento virtual, alternan entre tabla y JSON, y exportan a CSV, JSON o `INSERT SQL`.
- **Diagrama ER interactivo**: Carga esquemas y claves foráneas en paralelo, dibuja insignias PK/FK y líneas SVG, y permite filtrar o generar consultas con un clic.

## Inspección de salud y 3 flujos integrados

La pestaña de inspección ejecuta un motor Rust en tres flujos:

- Detección de claves primarias/índices ausentes, riesgos de escaneo completo y consultas lentas.
- Coherencia de nombres y exposición de columnas sensibles.
- Informes estructurados listos para enviar al agente y obtener sugerencias de optimización SQL.

## Auditoría de seguridad en 3 capas

La seguridad es prioritaria cuando un agente accede a datos reales:

- **Guardia SQL por AST**: Analiza la consulta antes de ejecutarla para bloquear `DROP`, `TRUNCATE`, `DELETE`/`UPDATE` sin `WHERE` y funciones peligrosas. SQLite impone límites estrictos de ruta.
- **Enmascarado y tokens TOCTOU**: Las respuestas atraviesan un enmascarado de tres capas. Las escrituras de alto riesgo requieren un token de un solo uso emitido desde el centro de aprobación.
- **Libro de auditoría con cadena SHA-256**: Cada ejecución queda registrada en una cadena verificable dentro de **Seguridad y auditoría**.

## Solución de problemas

- **Fondo o iconos poco claros**: `v0.3.2` usa superficies opacas e iconos adaptados al modo oscuro.
- **Consulta SQLite lenta**: Pulsa cancelar para activar el interrupt nativo de SQLite sin congelar el panel.
- **Se requiere token de aprobación**: Las llamadas de escritura o DDL mediante `db_execute_guarded` esperan confirmación humana en **Seguridad y auditoría**.
