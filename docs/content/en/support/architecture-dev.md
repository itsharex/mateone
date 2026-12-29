# Architecture & Desktop Build

For contributors and release maintainers: covers the four-service local Rust data plane, source dev and gate commands, and Tauri desktop packaging and notarization.

## Four-Service Local Engine & Control Plane

MateOne combines `rust/` (four local services and core crates), `apps/web/` (React 19 + Vite 8), an optional `java/` control plane (JDK 21), and `apps/desktop/` (Tauri shell).

[![MateOne overall architecture diagram](../../../public/architecture.png)](../../../public/architecture.svg)

[![Desktop shell and local Rust engine flow](../../../public/diagrams/en-desktop.png)](../../../public/diagrams/en-desktop.svg)

## Source Dev Stack & Gate Commands

Prerequisites: Rust `1.95+`, Node.js `22.12+`, Python `3.10+` (plus JDK 21 + Maven `3.9+` only for full-stack Java work). Run from the repo root:

```bash
make doctor        # Check toolchain, ports, Ollama, and 30 CLIs
make dev-local     # Java-free local dev (Rust :8081-8084 + Web :5173)
make dev           # Full stack (Rust + Java :18080 + Web :5173)
make harness       # Fast static architecture & i18n checks
make harness-full  # Static checks + Rust/Java/Web tests and builds
```

> **Note:** When running `java/` manually across terminals, run `mvn -DskipTests install` after cross-module edits before `spring-boot:run`.

## Desktop Packaging & Notarization

[![Desktop build and packaging pipeline](../../../public/diagrams/desktop-build.png)](../../../public/diagrams/desktop-build.svg)

Multi-platform release packaging and cache cleanup commands (repo root):

```bash
# Build signed & notarized installers (check flags in script header first)
bash scripts/desktop-release.sh --all --notarize --keep-cache

# Clean large local build caches after release verification
bash scripts/desktop-clean.sh --deep
```

## Next Steps

- Deploy team or hybrid stacks: [Self-Hosting & Audit Guide](../engineering/self-hosting.md)
- Check env vars and file schemas: [Configuration Schema](config-schema.md)
- Review release history: [Changelog](changelog.md)
