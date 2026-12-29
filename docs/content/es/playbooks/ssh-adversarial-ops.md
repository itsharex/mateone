# Operaciones SSH seguras y Revisión Adversarial en producción

Permitir que un agente ejecute comandos directos en producción expone a borrados accidentales, reinicios o configuraciones dañadas. En `/ssh` de MateOne sigue tres pasos: **observar en solo lectura → aprobar con Revisión Adversarial → auditar y reproducir**.

## Conectar hosts y JumpHost de forma segura

- Abre `/ssh` para sincronizar `~/.ssh/config` usando el llavero del sistema o SSH Agent en vez de contraseñas en texto plano.
- Los saltos JumpHost y reenvíos de puerto corren en el motor Rust puro. Agrupa los equipos antes de lanzar comprobaciones por lotes.
- Aplica el mismo criterio P0/P1 de [Revisión Adversarial](./adversarial-review.md) antes de aprobar cambios remotos.

## Observar primero: métricas, logs y contenedores en solo lectura

Durante una incidencia, limita primero al agente a herramientas de consulta:

```text
Diagnostica por qué prod-app-01 responde lento usando solo lecturas. No reinicies servicios ni edites archivos.
Revisa en orden:
1. CPU, memoria, espacio en disco y carga (ssh_metrics).
2. Últimas 200 líneas de errores (ssh_logs).
3. Estado de contenedores o servicios (ssh_containers / ssh_service status).
Entrega una tabla con hechos, posibles causas y próximos pasos (propón los cambios para revisión, no los ejecutes).
```

## Cambios seguros con Revisión Adversarial y editor SFTP

- Los comandos peligrosos o cambios de servicio se detienen automáticamente en una **tarjeta de Revisión Adversarial**.
- Revisa el comando, riesgos resaltados, impacto y Diff antes de aprobar; ajusta scripts desde el editor SFTP (manejo automático LF/CRLF).
- En despliegues críticos deja constancia en [Aprobaciones de flujo](../workspace/automation-and-goals.md).

## Registro de auditoría y reproducción de sesiones

1. Cada comando se guarda en SQLite con secretos redactados y filtros por host, fecha y riesgo.
2. Usa el reproductor de sesiones o exporta archivos `.cast` para post-mortems o formación interna.
3. Mueve las comprobaciones rutinarias a [Auditorías automáticas](./scheduled-engineering-audits.md).
