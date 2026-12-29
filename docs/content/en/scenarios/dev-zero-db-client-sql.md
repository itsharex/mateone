# No Database GUI Needed: Auto-Discover PostgreSQL, MySQL & Redis with AST Security Audit

Joining a new microservice repo usually means dealing with PostgreSQL, Redis, ClickHouse, and a local SQLite file all at once. Copying connection URIs into separate GUI clients is tedious—and letting an agent touch live SQL without guardrails is risky. MateOne ships a pure-Rust, zero-OpenSSL database workbench with auto-discovery, ER diagrams, and three-layer auditing built in.

![MateOne Database Workbench with URI auto-detection, multi-tab SQL console, health inspection, and audit log.](../../../public/tutorials/v032/mateone-v032-database.png)

## Scenario: Day One With Three Different Databases

You just cloned a billing service whose `.env` points at PostgreSQL, `docker-compose.yml` launches Redis, and tests keep a local SQLite audit file. Before writing code, you need the order-to-payment foreign keys, an `EXPLAIN` plan for a slow query, and a check for unmasked phone numbers.

## Auto-Discover Without Pasting Plaintext Passwords

1. Open **More → Database** and click **Auto-Discover**. MateOne scans `.env` and `docker-compose.yml` for connection settings without echoing plaintext passwords into chat or logs.
2. You can also paste `postgres://`, `jdbc:mysql://`, or a local `.db` path into the detector box. Private hosts connect over SSH tunnels using your configured hosts.
3. All drivers—PostgreSQL, MySQL, SQLite, ClickHouse, Redis, MSSQL, and MongoDB—are pure Rust, so you never need to install `psql`, `mysql`, or system OpenSSL.

## Multi-Tab SQL, Virtualized Grids, and SVG ER Diagrams

- In **Schema & Query**, MateOne fetches tables and foreign keys in parallel to draw an interactive SVG ER diagram with PK/FK badges. Click table or column chips to insert identifiers into SQL tabs.
- Large result sets stay smooth via virtual scrolling, switch between Grid and JSON document views, and export to CSV, JSON, or `INSERT SQL`.
- Long SQLite queries cancel immediately via native SQLite interrupt instead of freezing the UI.

## Three Guardrails Before Any Agent Touches Live Data

Exposing `db_*` MCP tools safely requires strict runtime checks:

- **AST SQL guard**: Parses statements before execution to block unauthorized `DROP`, `TRUNCATE`, `DELETE`/`UPDATE` without `WHERE`, and unsafe functions. SQLite enforces strict path boundaries.
- **Masking & TOCTOU tokens**: Sensitive fields are masked across three anti-bypass layers. Guarded writes require a one-time TOCTOU approval token issued in **Security & Audit**—matching the discipline of [Code review](../workspace/diff-review.md).
- **SHA-256 hash-chained audit ledger**: Every executed query chains into a tamper-evident log verifiable anytime inside the workbench. Full details live in [Multi-Database Workbench](../workspace/workbench-tools.md).

## Practical Tips

- Start every investigation with the **Health Inspection** workflows and `db_explain` in read-only mode before enabling writes.
- Share masked CSV/JSON exports or inspection reports instead of raw unmasked table screenshots.
- Always cap exploratory queries with `LIMIT` and inspect missing FK indexes directly on the ER diagram.
