# Multi-Database Workbench and Three-Layer Security Audit

Under **More → Database**, MateOne delivers a pure-Rust (zero-OpenSSL) multi-database connector and security audit workbench supporting **PostgreSQL, MySQL, SQLite, ClickHouse, Redis, MSSQL, and MongoDB**. Seven built-in `db_*` MCP tools let local CLIs (see [Local tools](../models/local.md)) and direct models inspect schemas, draft SQL, and run health checks inside strict safety guardrails. Pair change reviews with [Code review](review.md).

![MateOne Database Workbench with auto-discovery, schema and SQL console, health inspection, and security audit tabs.](../../../public/tutorials/v032/mateone-v032-database.png)

## Auto-Discovery and Multi-Engine Access

- **Connection String Detection**: Paste a `postgres://` URI, `jdbc:mysql://` URL, or local `.db` SQLite path to identify driver and connection parameters automatically. **Auto-Discover** scans workspace `.env` and `docker-compose.yml` files without printing plaintext secrets.
- **SSH Tunneling & Pooled Connections**: Route private databases over configured SSH hosts. Singleflight pooling and payload budgets protect the desktop UI from oversized queries.
- **Zero-Dependency Portability**: Pure-Rust drivers mean no external database clients or system OpenSSL libraries are required on macOS, Windows, or Linux.

## Multi-Tab SQL Console and ER Diagrams

- **Persistent Tabs**: SQL tabs persist locally with one-click table/column insertion chips, query history, and favorites.
- **Virtualized Grid & Export**: Large result sets render with virtual scrolling, toggle between Grid and JSON document views, and export to CSV, JSON, or `INSERT SQL`.
- **Interactive ER Diagram**: Loads table metadata and foreign keys in parallel to draw PK/FK badges and SVG relationship lines with search filtering and click-to-query actions.

## Health Inspection and Three Built-In Workflows

The **Health Inspection** tab runs a pure-Rust inspection engine across three database workflows:

- Missing primary keys/indexes, oversized full-scan hazards, bloat estimates, and slow-query hotspots.
- Schema naming consistency and exposed sensitive columns (emails, phone numbers, tokens, IDs).
- Structured inspection reports that can be handed straight to an agent for SQL tuning advice.

## Three-Layer Anti-Bypass Security Audit

Security comes first whenever agents touch live data:

- **AST SQL Guard**: Parses queries before execution to block unauthorized `DROP`, `TRUNCATE`, `DELETE`/`UPDATE` without `WHERE`, and dangerous system functions. SQLite enforces strict path boundary checks.
- **Masking & TOCTOU Approval Tokens**: Outputs pass through three-layer anti-bypass masking. High-risk writes on locked connections require an explicit one-time TOCTOU approval token issued by the Approval Center.
- **SHA-256 Hash-Chained Audit Ledger**: Every executed statement is recorded in a tamper-evident hash-chained ledger viewable and verifiable under **Security & Audit**.

## Troubleshooting

- **Drawer background or icons look low-contrast**: `v0.3.2` enforces opaque semantic surfaces and dark-mode-ready database icons; upgrade to the latest release if you see older styles.
- **Long-running SQLite query**: Click Cancel to trigger native SQLite interrupt immediately without freezing the workbench.
- **Agent reports missing approval token**: Write or DDL calls via `db_execute_guarded` wait for human approval; inspect the SQL and scope in **Security & Audit** before approving.
