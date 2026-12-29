# Sin clientes API pesados ni webs de conversión: aserciones y utilidades offline con ⌘K

Depurar una API con autenticación suele implicar abrir un cliente HTTP pesado, pegar un JWT en una web externa y buscar un puerto ocupado en otra consola. MateOne combina un cliente HTTP en Rust puro con herramientas offline en `⌘K` para mantener tokens y cabeceras seguros en local.

![Estudio API y QA de MateOne con variables, importación cURL/OpenAPI y aserciones.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Escenario: 401 intermitente en renovación de sesión

Frontend reporta errores `401` ocasionales en `/auth/refresh`. Necesitas repetir un cURL multilínea, comprobar latencia y campos JSON, inspeccionar `exp` dentro del JWT y confirmar cuándo dispara realmente el Cron de limpieza.

## Importa cURL u OpenAPI y define aserciones

1. Abre **Más → API y pruebas** y usa **Importar cURL** o **Importar OpenAPI** 3.x para crear colecciones reutilizables.
2. Guarda host y tokens en variables como `{{BASE_URL}}` para alternar entornos sin editar el cuerpo.
3. Añade `status_equals`, `max_latency_ms`, `body_contains` y `json_path_equals`. El historial redacta cabeceras sensibles con permisos `0600` y limita la respuesta a 2 MiB.

## Pulsa ⌘K para seis herramientas offline acoplables

- **JWT (`⌘1`)**: Decodifica cabecera, claims y expiración sin hacer peticiones externas.
- **Cron (`⌘2`)**: Prueba expresiones como `*/15 9-18 * * 1-5` y copia las próximas ejecuciones.
- **JSON Diff, Regex, Códec/Fecha y Puertos (`⌘3–6`)**: Escanea y libera puertos con confirmación (protege PID ≤ 1, proceso propio y puertos centrales). Doble clic en la cabecera lo acopla a pantalla completa en el panel derecho.

![Herramientas offline de MateOne integradas a pantalla completa en el panel derecho.](../../../public/tutorials/v032/mateone-v032-dev-toolkit.png)

## Pasa fallos directamente a tu CLI de código

- Envía la petición y respuesta redactadas al chat para que tu CLI local ([Herramientas locales](../models/supported-clis.md)) ubique el controlador afectado.
- Usa la generación de pruebas límite para cubrir parámetros vacíos o inválidos; ver [API y herramientas](../workspace/workbench-tools.md).

## Lista rápida

- Evita pegar JWT de producción en decodificadores públicos cuando `⌘1` corre en local.
- Guarda tus comprobaciones de humo en una colección y ejecútalas antes de fusionar.
- Verifica el nombre del proceso antes de liberar un puerto ocupado.
