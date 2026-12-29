# Conceptos clave

Al terminar esta página distinguirás las 6 abstracciones centrales de MateOne (`Workspace`, `CLI Adapter`, `Local Bridge`, `Arena`, `DLP Rule` y `Permission Mode`) y la frontera entre el plano de datos local y el plano de control opcional.

## Resumen de conceptos

| Concepto | Definición | Puerto o ruta |
| --- | --- | --- |
| `Workspace` | Repositorio Git o carpeta vinculada al chat; define lectura, Diff y directorio de trabajo (usa `~/.mateone/pure-chat-sandbox` si está vacío) | `~/.mateone/local-workspace.json` |
| `CLI Adapter` | Capa común sobre 30 CLI de código con detección en `PATH`, estado de sesión y pool ACP persistente | `:8082` (`agent-runtime`) |
| `Local Bridge` | Proxy local multiprotocolo que traduce OpenAI Chat / Responses, Anthropic Messages, Gemini e imágenes | `:8081` (`llm-bridge`) |
| `Arena` | Ejecuta el mismo prompt en dos modelos o CLI en paralelo con modo ciego, Diff y exportación `.md` | Sesión local |
| `DLP Rule` | Política de inspección en `:8081` antes de salir a la nube, con marcadores reversibles y auditoría enmascarada | `~/.mateone/dlp-policy.json` |
| `Permission Mode` | Nivel común de confirmación para edición de archivos, BD y comandos de terminal | Por sesión |

## Arquitectura de doble plano

El modo personal ejecuta solo el plano Rust local (`:8081–:8084`). El plano de control Java (`:18080`) solo se añade cuando un equipo necesita cuentas, cuotas y auditoría centralizada.

```mermaid
flowchart TD
  UI["UI Escritorio / Web"] --> R81["llm-bridge (:8081) Proxy 4 prot. + DLP"]
  UI --> R82["agent-runtime (:8082) 30 CLI / Git / BD / SSH"]
  UI --> R83["relay (:8083) Relé multidispositivo"]
  UI --> R84["mcp-gateway (:8084/mcp) 17+ herramientas"]
  UI -.->|"Modo equipo opcional"| J["Plano Java (:18080) Auth / Cuotas / Auditoría"]
```

> **Nota:** En modo híbrido, el servidor Java remoto nunca monta tu repositorio local. Lectura, Git Diff y CLI locales siempre corren en tu `:8082`.

## Modos de permiso y límites de seguridad

| Clave | Nombre | Comportamiento | Cuándo usarlo |
| --- | --- | --- | --- |
| `default` | Preguntar | Pausa antes de escribir archivos o lanzar comandos sensibles | Primer uso o código crítico |
| `plan` | Solo plan | Lectura y lista de pasos sin modificar el disco | Diseño, evaluación y pruebas de CLI |
| `auto` | Automático | Permite bajo riesgo; pausa acciones destructivas | Desarrollo habitual y pruebas |
| `bypassPermissions` | Acceso total | Ejecuta sin pausas interactivas | Solo contenedores o Worktrees aislados |

## Siguientes pasos

- Instalar y lanzar tu primera tarea: [Inicio rápido en 3 minutos](quickstart.md)
- Detección, credenciales y traspasos: [Gestión unificada de CLI](../workspace/cli-management.md)
- Configurar inspección DLP saliente: [Redacción DLP local](../security/dlp.md)
- Ver matriz de 30 CLI: [Matriz de 30 CLI compatibles](../models/supported-clis.md)
