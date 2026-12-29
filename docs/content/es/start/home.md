# MateOne · Varios agentes, un solo espacio

Empieza con un modelo. Compara dos respuestas en Arena y usa una CLI local para investigar el fallo y revisar los cambios línea por línea.

[Inicio en 3 min](quickstart.md) [Por qué MateOne](product.md) [DLP local](../security/dlp.md)

## 01　Cómo se accede al proyecto

![01　Cómo se accede al proyecto](../../../public/diagrams/home-0.webp)

**Panel** Los chats del equipo y los archivos locales siguen rutas distintas. [Arquitectura](../support/architecture-dev.md)

**Java** Gestiona cuentas, chats y flujos. Puede usar servicios Rust del servidor. [Conexión](../support/config-schema.md)

**Rust** Gestiona Git, archivos, CLI y MCP. Comprueba si Magpie reenvía datos a la nube. [Herramientas](../models/supported-clis.md)

## 02　Dos agentes investigan un fallo

![02　Dos agentes investigan un fallo](../../../public/diagrams/home-1.webp)

**Asignar** Deshacer desaparece a los seis segundos. Comprueba permisos y carpetas antes de iniciar. [Equipo](../workspace/automation-and-goals.md)

**Código** Localiza el código que cancela el temporizador anterior al borrar otra nota. [Chat](../workspace/cli-management.md)

**Prueba** Borra dos notas a los cero y seis segundos. Recupera la primera a los nueve. A la segunda le quedan siete segundos. [Ejemplo](product.md)

**Revisar** Comprueba ambos informes y repite la prueba sobre la versión corregida. [Revisión](../workspace/diff-review.md)

## Novedades

- [Inicio local](quickstart.md) Modo local sin Java ni telemetría con 30 CLI locales (16 ACP).
- [Tareas Cron en segundo plano](../workspace/automation-and-goals.md) También en modo local se ejecutan de forma persistente aunque cierres la pestaña.
- [Chats en paralelo, multimodal y Arena PK](../workspace/cli-management.md) Traducción de imágenes en 4 protocolos, modo ciego, Diff, clasificación W-L-T y descarga `.md`.
- [Comentarios](../workspace/diff-review.md) Selecciona líneas y revisa las notas antes de enviarlas.
