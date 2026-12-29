# Automatización, objetivos y artefactos

En esta página aprenderás a usar Compañeros + Grupos y bucles `` `/goal` `` (que sustituyen las antiguas pantallas de equipos), ejecutar Cron local y `.mateone/workflows` con aprobaciones humanas, y gestionar Artifacts y dispositivos.

## Compañeros, grupos y bucles `/goal`

Las vistas independientes de equipos se unificaron en **Compañeros y grupos** y el comando `` `/goal` ``:

- **Compañeros y grupos**: Asigna CLI predeterminada, prompt y carpeta a cada perfil con historial propio.
- **Bucle `` `/goal` ``**: Divide tareas largas con puntos de control periódicos y reanudación automática tras cierres inesperados.

![Configuración de compañero con motor por defecto, rol y habilidades](../../../public/screens/es-companion.webp)

![Diálogo de creación rápida de compañero vinculado a una CLI local](../../../public/screens/es-hire.webp)

## Cron local y flujos integrados

- **Cron en segundo plano**: Guardado en `~/.mateone/schedules.json`; sigue ejecutándose mientras `agent-runtime` (`:8082`) siga activo aunque cierres la pestaña.
- **Flujos deterministas (`` `/workflow` ``)**: Define pasos repetibles en `.mateone/workflows` junto con MCP y complementos.
- **Puerta de aprobación**: Pausa acciones sensibles antes de escribir o notificar fuera.

![Panel de tareas programadas con expresión Cron y objetivo](../../../public/screens/es-schedule.webp)

![Paso de aprobación de flujo con estado actual](../../../public/screens/es-workflow.webp)

![Aprobación de herramienta sensible antes de ejecutar](../../../public/screens/es-approval.webp)

## Artifacts y estado de dispositivos

- **Biblioteca Artifacts**: Gestiona prototipos HTML, diagramas SVG, vistas React, presentaciones PPTX y escenas 3D (ver [Blender 3D y MCP](blender-mcp.md)).
- **Dispositivos y relé**: Consulta dispositivos conectados y tareas remotas a través de `relay` (`:8083`).

> **Nota:** Las rutas antiguas `orca` y `workflow` redirigen automáticamente a esta página.

## Siguientes pasos

- Modelado 3D con MCP: [Blender 3D y MCP](blender-mcp.md)
- Aprobaciones y autohospedaje: [Autohospedaje y auditoría](../engineering/self-hosting.md)
- Auditorías nocturnas: [Auditorías automatizadas](../playbooks/scheduled-engineering-audits.md)
