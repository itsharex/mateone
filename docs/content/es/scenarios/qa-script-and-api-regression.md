# QA escribiendo scripts automáticos y regresión API: de OpenAPI a pruebas de borde

Antes de publicar, suele faltar tiempo para probar casos límite tras validar manualmente un cURL suelto. En MateOne puedes importar OpenAPI 3.x o cURL multilínea, definir cuatro tipos de aserciones, generar pruebas límite con IA y guardar scripts ejecutables en tu repositorio.

![Estudio API y QA de MateOne con importación cURL/OpenAPI, variables y aserciones.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Escenario: regresión de webhooks de pago tres horas antes del despliegue

El equipo de pagos cambió la validación de firmas y te compartió un OpenAPI parcial más un cURL. Debes cubrir payloads válidos, idempotencia ante duplicados, firma ausente, timeouts e importes inválidos.

## Importa OpenAPI o cURL y asegura contratos

1. Abre **Más → API y pruebas** e importa cURL multilínea u OpenAPI 3.x para generar la colección.
2. Usa variables como `{{BASE_URL}}`; el historial redacta cabeceras sensibles con permisos `0600`.
3. Añade `status_equals`, `max_latency_ms`, `body_contains` y `json_path_equals` para detectar fallos y lentitud al instante.

## Genera casos límite y scripts listos para CI

- Con **Generar pruebas límite** cubres campos nulos, permisos, envíos duplicados y valores no válidos.
- Vincula tu carpeta de pruebas y pide scripts ejecutables en `pytest`, `vitest` o Node siguiendo [Depuración con evidencia y TDD](../playbooks/tdd-bug-hunting.md).
- Mantén la auditoría de huecos en solo lectura para no alterar código de producción.

## Conserva suites y programa controles diarios

- Los scripts dentro de proyectos gestionados cuentan con instantáneas locales automáticas.
- Programa las pruebas de humo antes de la reunión diaria; consulta [API y herramientas](../workspace/workbench-tools.md).

## Lista previa a la regresión

- Verifica que el entorno apunte a staging o sandbox y nunca a pagos en producción.
- Combina `max_latency_ms` y validaciones JSON en lugar de revisar solo HTTP `200`.
- Adjunta peticiones y respuestas redactadas en cada ticket de error.
