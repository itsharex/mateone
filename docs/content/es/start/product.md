# Por qué MateOne

MateOne reúne **30 CLI de programación con IA** (16 mediante ACP), un proxy DLP local en Rust, comparación paralela en Arena y revisión Diff de Git línea por línea en un único entorno de escritorio autoalojable. Tras leer esta página sabrás qué cuellos de botella resuelve frente a usar varias CLI sueltas en terminales y si encaja en tu flujo.

## CLI sueltas vs MateOne

Cuando trabajas con varios repositorios y combinas modelos locales con CLI en la nube, la fricción aparece al cambiar de herramienta, filtrar secretos y revisar cambios sin un criterio común.

| Aspecto | CLI sueltas en terminal | Espacio MateOne |
| --- | --- | --- |
| Detección y autenticación | Recordar 30 juegos de flags, variables de entorno y sesiones | Escanea `PATH` para 30 CLI (9 de China + 21 globales, 16 ACP) y reutiliza sesiones locales |
| Protección de secretos salientes | Claves API, IP privadas, JWT y DSN salen en texto plano | DLP local en Rust (`127.0.0.1:8081`) oculta valores antes de salir y los restaura al volver |
| Evaluación entre modelos | Abrir varias pestañas y copiar prompts a mano | Arena ejecuta el mismo prompt en paralelo con modo ciego y exportación `.md` |
| Escritura y revisión de código | La CLI escribe directo en disco o abres un IDE pesado | Lector de código Rust, grafo Git, blame y comentarios por línea antes de aplicar |
| Herramientas de apoyo | Aplicaciones aparte para SSH, bases de datos, API y utilidades web | SSH/SFTP, auditoría multi-BD, pruebas HTTP/HAR y utilidades offline `⌘K` en una ventana |
| Límites de permisos | Cada herramienta usa reglas distintas para acciones sensibles | 4 modos uniformes (Preguntar / Plan / Auto / Acceso total) y puertas de aprobación |
| Recuperación ante caídas | Cerrar la terminal pierde contexto y tareas largas | Persistencia local, reanudación tras fallos y bucle en segundo plano `/goal` |
| Uso personal y de equipo | Configuración individual separada de auditoría | Modo personal sin Java ni telemetría; modo equipo autoalojable con auditoría |

## Arquitectura y ciclo principal

En modo local personal, la aplicación de escritorio controla directamente el motor Rust local (`127.0.0.1:8081–8084`), sin Java ni base de datos. Todo tráfico en la nube que pasa por el puente `:8081` atraviesa el filtro DLP antes de llegar a la CLI o API.

```mermaid
flowchart LR
  W["Proyecto y Prompt"] --> R["Motor Rust local (:8081-:8084)"]
  R --> D["Puerta DLP local (dlp-policy.json)"]
  D -->|"Carga redactada"| C["30 adaptadores CLI / API LLM en la nube"]
  D -->|"exemptLocalUpstreams"| L["Ollama / LM Studio / Magpie"]
  C -->|"Restaura marcadores en local"| G["Revisión Git Diff y escritura"]
  L --> G
```

Envía la misma especificación a dos modelos en paralelo para detectar omisiones antes de editar código.

![Arena: salidas en paralelo de dos modelos para un mismo prompt](../../../public/screens/es-arena.webp)

Cuando una tarea modifica archivos, revisa el cambio línea por línea y añade notas antes de aceptarlo.

![Revisión Diff: inspecciona cambios por línea y deja comentarios](../../../public/screens/es-diff.webp)

Las acciones con impacto esperan confirmación explícita según el modo de permisos activo.

![Aprobación: pausa la ejecución de herramientas hasta confirmar](../../../public/screens/es-approval.webp)

## Cuándo usar MateOne (y cuándo no)

| Caso | Opción recomendada | Motivo |
| --- | --- | --- |
| Usas ≥ 2 CLI de código o mezclas API en la nube y modelos locales | MateOne (modo local) | Sin Java, sin telemetría, detección y sesiones centralizadas |
| Los repositorios tienen secretos, IP internas o datos personales | MateOne + DLP local | `:8081` usa `redact` por defecto y guarda solo vistas enmascaradas |
| El equipo requiere rutas API compartidas, cuotas y auditoría | MateOne (equipo autoalojado) | Docker Compose con Java, Postgres y motor Rust |
| Solo ejecutas un comando ocasional en una TTY remota sin escritorio | CLI nativa directamente | No hace falta abrir una interfaz gráfica |

> **Nota:** MateOne no incluye pesos de modelos en la nube ni sustituye tus suscripciones o facturas de API. Las credenciales locales de cada CLI permanecen en tu equipo.

## Siguientes pasos

| Objetivo | Guía |
| --- | --- |
| Instalar, detectar CLI locales y cerrar una primera tarea en 3–5 minutos | [Inicio rápido en 3 minutos](quickstart.md) |
| Ver reglas DLP, ejemplos antes/después y prueba con `curl` | [Redacción DLP local](../security/dlp.md) |
| Conectar CLI locales, Ollama, LM Studio o Magpie | [Herramientas y modelos locales](../models/supported-clis.md) |
| Comparar en Arena y revisar Diff en repositorios reales | [Comparación en Arena](../workspace/arena.md) · [Revisión de código](../workspace/diff-review.md) |
