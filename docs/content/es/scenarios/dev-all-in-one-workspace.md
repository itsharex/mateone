# Un solo banco de trabajo para desarrolladores: adiós a instalar clientes SSH, DB, API y Git por separado

Al estrenar equipo, lo habitual es instalar un cliente SSH, una GUI de base de datos, una herramienta de pruebas API, un cliente Git y guardar varias webs para decodificar JWT o validar Cron. MateOne reúne esas utilidades en un solo entorno local en Rust puro para evitar cambiar de ventana y copiar datos sin parar.

![Espacio principal de MateOne con el menú Más mostrando Proyectos, Código y Git, Base de datos, API, Artifacts y SSH.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

## Seis cambios de ventana que rompen la concentración

Cuando un endpoint de pagos tarda demasiado, el flujo clásico exige abrir terminal para ver logs, saltar con un cliente SSH, ejecutar `EXPLAIN` en un visor SQL, repetir la llamada en un cliente HTTP, revisar Blame en Git y pegar un token JWT en una web externa. Se pierde más tiempo moviendo fragmentos entre apps que encontrando el problema.

## Qué software independiente sustituye MateOne

| Herramienta diaria | Entrada en MateOne | Qué te ahorras |
| --- | --- | --- |
| Cliente SSH / SFTP | Más → SSH Ops | Lee tu configuración SSH, terminal WebGL dividida, SFTP y guardia de comandos |
| Cliente GUI de BD | Más → Base de datos | 7 motores en Rust puro, SQL multipestaña, diagrama ER y auditoría |
| Cliente de pruebas API | Más → API y pruebas | Variables de entorno, 4 aserciones, cURL/OpenAPI y ocultación de cabeceras |
| Cliente Git y lector | Más → Código y Git | Lista virtualizada, grafo SVG, Blame y PR de GitHub/GitLab/Gitee |
| Utilidades web y puertos | ⌘K → Herramientas offline | JWT, Cron, JSON Diff, Regex, fechas y puertos locales sin conexión |
| Terminales CLI dispersas | Chat principal | 30 CLI locales con modos de permiso y reanudación tras cierre forzoso |

## Configuración del primer día en diez minutos

1. Abre **Más → Código y Git**, selecciona tu repositorio principal y revisa el [estudio de Código y Git](../workspace/diff-review.md).
2. Entra en **Más → Base de datos** y usa la autodetección sobre `.env` o `docker-compose.yml`; consulta [Banco multibases de datos](../workspace/workbench-tools.md).
3. Pulsa `⌘K` para abrir las **herramientas offline** y decodificar JWT, probar expresiones regulares o liberar puertos. Doble clic en la cabecera para acoplarla a pantalla completa; más en [API y herramientas](../workspace/workbench-tools.md).

## Por qué consolidar mejora la seguridad

- **Credenciales en local**: SSH reutiliza el llavero del sistema, JWT y códecs no envían nada a internet y el historial API redacta cabeceras con permisos `0600`.
- **Controles explícitos**: Las escrituras SQL pasan guardia AST y tokens TOCTOU; los comandos sensibles piden revisión previa.
- **Consumo ligero**: Todo corre en Rust puro sin OpenSSL externo ni necesidad de levantar Java en uso individual.

## Lista de verificación rápida

- Desinstala las utilidades duplicadas que ya no abras y conserva solo tu compilador o IDE pesado habitual.
- Registra los repos activos en **Más → Proyectos** para guardar instantáneas locales automáticas.
- Ajusta tema claro, verde descanso u oscuro y el tamaño de lectura antes de sesiones largas.
