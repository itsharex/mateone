# Modo local vs equipo privado

Elige entre modo local personal, contenedor sin Java, Compose completo de equipo o despliegue híbrido (plano de control en la nube + ejecución local).

## Comparativa de cuatro modos

| Dimensión | Local personal (Desktop / CLI) | Contenedor sin Java | Equipo Compose completo | Híbrido (nube + escritorio local) |
| --- | --- | --- | --- | --- |
| Requiere Java / Postgres | No | No | Sí (`docker-compose.yml`) | Solo plano de control |
| Ejecución de código y Git | Equipo local | Dentro del contenedor | Dentro del contenedor | Equipo local (`:8082`) |
| 30 CLI locales | Sí | Solo en contenedor | Solo en contenedor | Sí (`PATH` local) |
| Cuentas y RBAC | No | No | Sí | Sí |
| Cuotas y aprobaciones | No | No | Sí | Sí |
| DLP local (`:8081`) | Sí | Sí | Sí | Sí (en el equipo) |
| Cadena de auditoría SHA-256 | Solo log local | Solo log local | Sí (`/api/v1/audit/verify`) | Sí (plano de control) |
| Telemetría | 0 | 0 | Solo métricas agregadas opcionales | Solo métricas agregadas opcionales |
| Puertos | `8081–8084` | `8081–8084`, `3000` | `8081–8084`, `3000`, `18080` | Local `8081–8084`, nube `18080` |
| Uso ideal | Desarrollo individual | Prueba rápida | Equipo interno pequeño | Equipos sin subir código |

## Flujo en modo híbrido

El servidor privado gestiona cuentas, cuotas y aprobaciones, mientras los repositorios y las CLI locales permanecen en cada equipo.

```mermaid
flowchart LR
  D["UI Escritorio"] --> LR["Rust local (:8081-:8084)"]
  LR --> Repo["Repo local y 30 CLI"]
  D --> RJ["Plano Java privado (:18080)"]
  RJ --> PG["PostgreSQL (Flyway V1..V7)"]
```

![Ajustes de conexión entre modo local, solo remoto e híbrido](../../../public/screens/es-settings.webp)

![Pantalla de inicio de sesión verificando el servidor remoto](../../../public/screens/es-login.webp)

> **Nota:** Solo un motor Rust puede usar `8081–8084` por máquina. Ejecuta `docker compose stop` antes de volver al modo local.

## Cuándo migrar a equipo privado

Considera migrar cuando ocurra alguno de estos casos:

- Más de 3 personas necesitan compartir claves API, presupuestos y rutas.
- Se requiere inicio centralizado, aprobaciones y auditoría verificable (SHA-256).
- Desean compartir memoria o flujos manteniendo el código en los portátiles.

Respalda `~/.mateone/` antes de migrar.

## Siguientes pasos

- Pasos con Docker Compose y auditoría: [Autohospedaje y auditoría](self-hosting.md)
- Límites de almacenamiento local: [Límites de datos y privacidad](../security/data-privacy.md)
- Empezar en modo local: [Inicio rápido en 3 minutos](../start/quickstart.md)
