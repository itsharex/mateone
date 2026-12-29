# Sin cliente GUI de base de datos: autodetecta PostgreSQL, MySQL y Redis con auditoría AST

Al incorporarte a un microservicio nuevo es común encontrar PostgreSQL, Redis, ClickHouse y un archivo SQLite al mismo tiempo. Copiar credenciales en varios clientes resulta pesado y dejar que un agente ejecute SQL sin límites es peligroso. MateOne ofrece un banco en Rust puro (sin OpenSSL) con autodetección, diagrama ER y auditoría en tres capas.

![Banco de base de datos de MateOne con autodetección, SQL multipestaña, inspección y libro de auditoría.](../../../public/tutorials/v032/mateone-v032-database.png)

## Escenario: primer día con tres motores distintos

Acabas de clonar un servicio de facturación cuyo `.env` apunta a PostgreSQL, `docker-compose.yml` levanta Redis y las pruebas usan SQLite. Antes de tocar código necesitas ver las claves foráneas, un `EXPLAIN` de una consulta lenta y detectar columnas sensibles expuestas.

## Autodetección sin pegar contraseñas en el chat

1. Abre **Más → Base de datos** y pulsa **Autodetectar** para escanear `.env` y `docker-compose.yml` sin imprimir contraseñas en texto plano.
2. También puedes pegar `postgres://`, `jdbc:mysql://` o una ruta `.db` local; las bases internas se enlazan mediante túnel SSH.
3. PostgreSQL, MySQL, SQLite, ClickHouse, Redis, MSSQL y MongoDB funcionan en Rust puro, sin instalar `psql`, `mysql` ni OpenSSL.

## SQL multipestaña, rejilla virtual y diagrama ER

- **Esquema y consulta** carga claves foráneas en paralelo para dibujar un diagrama ER en SVG con insignias PK/FK y chips clicables.
- Las consultas extensas usan scroll virtual, cambian entre tabla y JSON y exportan CSV, JSON o `INSERT SQL`.
- Si una consulta SQLite tarda demasiado, el botón de cancelación usa interrupt nativo al instante.

## Tres capas de seguridad antes de abrir datos a un agente

- **Guardia SQL por AST**: Bloquea `DROP`, `TRUNCATE`, `DELETE`/`UPDATE` sin `WHERE` y funciones riesgosas; SQLite restringe las rutas permitidas.
- **Enmascarado y tokens TOCTOU**: Las columnas sensibles se enmascaran y las escrituras requieren un token de un solo uso desde **Seguridad y auditoría**, igual que una buena [revisión de código](../workspace/diff-review.md).
- **Cadena SHA-256 verificable**: Cada sentencia queda registrada en un libro a prueba de alteraciones. Consulta [Banco multibases de datos](../workspace/workbench-tools.md).

## Consejos prácticos

- Empieza siempre en solo lectura con los flujos de inspección y `db_explain`.
- Comparte exportaciones enmascaradas o informes en lugar de capturas sin filtrar.
- Limita tus consultas exploratorias con `LIMIT` y revisa índices faltantes en el diagrama ER.
