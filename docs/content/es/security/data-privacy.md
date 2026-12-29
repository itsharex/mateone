# Límites de datos y privacidad

En esta página comprobarás qué datos permanecen siempre en `~/.mateone/` en tu equipo, qué fragmentos salen hacia proveedores de modelos y cómo activar el modo estrictamente local.

## Almacenamiento local vs envío a modelos

| Categoría | Personal + API / CLI nube | Personal + modelo local | Equipo privado |
| --- | --- | --- | --- |
| Historial de chats | Solo local | Solo local | Local o Postgres del equipo |
| Memoria (`memory.db`) | Solo local | Solo local | Según política del equipo |
| Tokens de CLI nativas | Solo local (ruta original) | Solo local (ruta original) | Equipo de cada empleado |
| Auditoría DLP | Solo local (enmascarado) | Solo local (exento por defecto) | Local + cadena de hash opcional |
| Herramientas `⌘K` | Solo memoria local | Solo memoria local | Solo memoria local |
| Prompts y código adjunto | Redactado en `:8081` antes de salir | Solo `127.0.0.1` | Según ruta del equipo |
| Telemetría | **0** (ninguna) | **0** (ninguna) | Solo métricas agregadas activadas |

## Directorio local y archivos principales

El estado local se guarda por defecto en `~/.mateone/` (variable `MATEONE_DATA_DIR`):

| Archivo | Propósito | Notas |
| --- | --- | --- |
| `dlp-policy.json` | Política DLP y últimos 50 eventos enmascarados | Escritura atómica; sin secretos |
| `local-workspace.json` | Sesiones personales y configuración | Respaldar antes de actualizar |
| `memory.db` | Memoria SQLite del proyecto | Solo local |
| `schedules.json` | Tareas Cron locales | Ejecutado por `:8082` |
| `ssh-secrets.vault.json` | Bóveda SSH | Solo local |
| `api_studio.json` | Colecciones API, entornos e historial | Permisos `0600` |

![Vista de almacenamiento local con rutas de sesiones, memoria y ajustes](../../../public/screens/es-store.webp)

Haz una copia de seguridad antes de actualizar o cambiar de equipo:

```bash
tar -czf "$HOME/mateone-backup-$(date +%Y%m%d).tar.gz" -C "$HOME" .mateone
```

## Modo local estricto y cero telemetría

- **Enrutamiento estricto**: Define `"strictLocalOnly": true` y `"action": "route_local"` en `~/.mateone/dlp-policy.json` para que cualquier coincidencia sensible permanezca en local o se bloquee.
- **Sin subidas en segundo plano**: MateOne no escanea ni sube repositorios automáticamente; solo entran los fragmentos `@file`, `@git-diff` o lecturas explícitas de la CLI.
- **Borrado limpio**: Detén la app y los puertos `:8081–:8084` y elimina `~/.mateone/` (no afecta a `~/.claude` ni `~/.codex`).

> **Nota:** La retención y uso para entrenamiento en la nube dependen de las políticas del proveedor que elijas.

## Siguientes pasos

- Configurar reglas y pruebas DLP: [Redacción DLP local](dlp.md)
- Comparar modo local y equipo: [Modo local vs equipo privado](../engineering/deployment-modes.md)
- Consultar esquema completo: [Esquema de configuración](../support/config-schema.md)
