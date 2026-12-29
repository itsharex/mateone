# Solo vs Private Team Mode

Use this comparison to pick between solo local mode, the Java-free container, full-stack team Compose, and hybrid deployment (cloud control plane + local desktop runtime).

## Four Deployment Shapes Compared

| Dimension | Solo Local (Desktop / CLI) | Java-Free Container | Full-Stack Team Compose | Hybrid (Cloud Plane + Local Desktop) |
| --- | --- | --- | --- | --- |
| Java / Postgres required | No | No | Yes (`docker-compose.yml`) | Cloud control plane only |
| Code & Git execution | Developer laptop | Inside container (no host mount) | Inside container | Developer laptop (`:8082`) |
| 30 local CLI discovery | Yes | Container-installed only | Container-installed only | Yes (direct local `PATH`) |
| Accounts & RBAC | None | None | Yes | Yes |
| Shared quotas & approvals | No | No | Yes | Yes |
| Local DLP (`:8081`) | Yes | Yes | Yes | Yes (runs on laptop) |
| SHA-256 audit chain | Local masked log only | Local masked log only | Yes (`/api/v1/audit/verify`) | Yes (control plane) |
| Telemetry | 0 | 0 | Optional aggregate metrics | Optional aggregate metrics |
| Host ports | `8081–8084` | `8081–8084`, `3000` | `8081–8084`, `3000`, `18080` | Laptop `8081–8084`, cloud `18080` |
| Best for | Individual devs | Quick sandbox trial | Small internal teams | Teams keeping source on laptops |

## Hybrid Mode Data Flow

Hybrid mode centralizes logins, quotas, and approvals on a private server while keeping source code, Git diffs, and local CLIs strictly on each developer's machine.

```mermaid
flowchart LR
  D["Desktop UI"] --> LR["Local Rust (:8081-:8084)"]
  LR --> Repo["Local Repo & 30 CLIs"]
  D --> RJ["Private Java Plane (:18080)"]
  RJ --> PG["PostgreSQL (Flyway V1..V7)"]
```

![Connection settings switching between local, remote-only, and hybrid mode](../../../public/screens/en-settings.webp)

![Login page verifying the target remote backend URL](../../../public/screens/en-login.webp)

> **Note:** Only one Rust engine can bind ports `8081–8084` per host. Run `docker compose stop` before switching back to solo local mode.

## When to Move to Private Team Mode

Upgrade when any of the following applies:

- More than three engineers need shared API keys, budgets, and provider routing.
- Compliance requires centralized login, approval cards, and SHA-256 tamper-evident audit logs.
- You want shared memory or pipelines without uploading local source code off developer laptops.

Back up `~/.mateone/` before migrating.

## Next Steps

- Deploy Compose stacks and production baselines: [Self-Hosting & Audit Guide](self-hosting.md)
- Verify local storage boundaries: [Data Boundaries & Privacy](../security/data-privacy.md)
- Launch solo mode first: [3-Minute Quickstart](../start/quickstart.md)
