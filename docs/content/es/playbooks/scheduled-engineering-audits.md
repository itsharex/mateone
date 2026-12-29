# Auditorías automáticas de ingeniería y mantenimiento nocturno

Enlaces rotos en la documentación, dependencias viejas, pruebas intermitentes y habilidades obsoletas se escapan cuando dependes de la memoria. Deja las **auditorías de solo lectura** en `/scheduler` o en tarjetas sin Cron para empezar cada mañana con un resumen claro.

## Qué comprobaciones encajan en tareas nocturnas

- **Integridad de documentación**: Verifica enlaces, estructura multilingüe y prerender estático.
- **Guardias multiplataforma**: Confirma cero `unwrap()` en producción, límites de tamaño y paridad entre SO.
- **Deriva de habilidades y dependencias**: Detecta comandos caducados en `/skills` ([Acumular habilidades](./skill-compounding.md)) y paquetes desactualizados.
- **Resumen de regresiones**: Agrupa fallos recientes sin hacer **nunca commits ni merges automáticos**.

## Tarjetas sin Cron frente a `/scheduler` visual

- **Un solo proyecto**: Elige un preajuste (`Diario 08:30`, `Laborables 09:00`, `Cada hora`) en la ficha del proyecto.
- **Varios proyectos**: Abre `/scheduler` (ver [Tareas programadas](../workspace/automation-and-goals.md)) con el constructor visual Cron y modo script; el historial se conserva aunque borres la tarea.

## Plantilla para un resumen matutino accionable

```text
Ejecuta una auditoría de ingeniería de solo lectura. No edites archivos, ni hagas commit o push.
Ejecuta en orden:
1. git log -n 10 --oneline
2. python3 docs/check.py
3. python3 scripts/check_automation_cross_platform.py

Entrega un resumen de máximo 20 líneas:
- Estado: OK / FALLO (solo las líneas exactas del error).
- Añade pasos sugeridos y severidad P0/P1 únicamente si algo falla.
- Si todo pasa, responde una sola línea: "Auditoría correcta" + tiempo.
```

## Conectar alertas a IM y aprobación humana

- En equipos, envía las alertas a canales IM para revisarlas en el flujo diario.
- Lanza las correcciones de forma explícita y pasa cualquier publicación por `/workflows` ([Aprobaciones de flujo](../workspace/automation-and-goals.md)).
