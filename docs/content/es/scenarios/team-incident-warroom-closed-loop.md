# Desarrollo, QA y Ops en un solo espacio: resuelve un incidente en 15 minutos

El jueves a las 16:40 la latencia del webhook de pagos salta a cuatro segundos. En lugar de mover capturas entre chat, SSH, cliente SQL, Git y cliente API, esta línea de tiempo muestra cómo MateOne permite investigar, corregir y verificar dentro de un entorno auditable.

![Estudio de Código y Git en MateOne ubicando el commit culpable con diff en dos columnas.](../../../public/tutorials/v032/mateone-v032-git-studio.png)

## 16:40–16:44: QA aísla el TraceID lento en registros unificados

Tras saltar la alerta, QA abre **Más → SSH Ops → Registros unificados**, filtra por endpoint y `TraceID`, descarta reinicios de contenedores y detecta el retraso en una consulta sobre `order_settlement` ([API y herramientas](../workspace/workbench-tools.md)).

## 16:45–16:47: Backend confirma el índice faltante en solo lectura

Backend abre **Más → Base de datos** ([Banco multibases de datos](../workspace/workbench-tools.md)) y lanza `db_explain` en solo lectura. El nuevo filtro no usa el índice compuesto y provoca escaneo completo. Todo queda en el libro SHA-256.

![Banco de base de datos de MateOne con consola SQL, inspección y libro de auditoría.](../../../public/tutorials/v032/mateone-v032-database.png)

## 16:48–16:51: Blame, corrección mínima y PR

- En **Más → Código y Git** ([Código y Git](../workspace/diff-review.md)) activa Blame para identificar el commit exacto.
- Añade la migración del índice y la prueba, revisa el diff lado a lado y abre el PR desde la misma pestaña.

## 16:52–16:55: Reenvío de aserciones API y archivo de evidencias

- Desplegado en staging, QA repite la petición con `max_latency_ms` en **API y pruebas** y verifica la caída de P95 de 4,1 s a 120 ms.
- Exporta trazas redactadas, referencias de auditoría y el enlace del PR para el informe post-incidente.

## Lista post-incidente

- Construye la cronología desde **Auditoría y reproducción** y **Seguridad y auditoría**.
- Lanza la inspección de salud en tablas relacionadas para evitar fallos gemelos.
- Incluye este endpoint en las aserciones obligatorias previas al despliegue.
