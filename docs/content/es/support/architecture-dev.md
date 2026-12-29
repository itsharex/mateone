# Arquitectura y compilación

Guía para colaboradores y mantenedores: plano Rust de cuatro servicios, comandos de desarrollo y verificación, y empaquetado de escritorio con Tauri.

## Motor local de cuatro servicios y plano de control

MateOne se compone de `rust/` (cuatro servicios locales), `apps/web/` (React 19 + Vite 8), el plano opcional `java/` (JDK 21) y `apps/desktop/` (Tauri).

[![Diagrama de arquitectura general de MateOne](../../../public/architecture.es.png)](../../../public/architecture.es.svg)

[![Flujo entre escritorio y motor Rust local](../../../public/diagrams/es-desktop.png)](../../../public/diagrams/es-desktop.svg)

## Desarrollo desde código y puertas de calidad

Requisitos: Rust `1.95+`, Node.js `22.12+` y Python `3.10+` (JDK 21 + Maven `3.9+` solo para el plano Java). Desde la raíz del repositorio:

```bash
make doctor        # Check toolchain, ports, Ollama, and 30 CLIs
make dev-local     # Java-free local dev (Rust :8081-8084 + Web :5173)
make dev           # Full stack (Rust + Java :18080 + Web :5173)
make harness       # Fast static architecture & i18n checks
make harness-full  # Static checks + Rust/Java/Web tests and builds
```

> **Nota:** Si ejecutas `java/` manualmente, lanza `mvn -DskipTests install` tras cambios entre módulos antes de `spring-boot:run`.

## Empaquetado de escritorio y notarización

[![Flujo de compilación de escritorio](../../../public/diagrams/desktop-build.es.png)](../../../public/diagrams/desktop-build.es.svg)

Comandos de publicación multiplataforma y limpieza de caché (raíz del repositorio):

```bash
# Build signed & notarized installers (check flags in script header first)
bash scripts/desktop-release.sh --all --notarize --keep-cache

# Clean large local build caches after release verification
bash scripts/desktop-clean.sh --deep
```

## Siguientes pasos

- Despliegue en equipo e híbrido: [Autohospedaje y auditoría](../engineering/self-hosting.md)
- Esquema de archivos y variables: [Esquema de configuración](config-schema.md)
- Historial de versiones: [Registro de cambios](changelog.md)
