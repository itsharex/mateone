# Comparación HAR y lista de aceptación PRD: detecta lentitud y huecos antes de publicar

En la mayoría de lanzamientos se cuelan dos fallos: endpoints que se vuelven el doble de lentos y cláusulas del PRD que nunca se implementaron. MateOne reúne **comparación HAR** y **criterios de aceptación (AC)** dentro de **API y pruebas**, exportando un informe Markdown listo para firmar.

![Estudio API y QA de MateOne alternando entre ejecutor API, comparación HAR y criterios PRD.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Escenario: última revisión antes de liberar una versión grande

Acaba de cerrar la rama de release. Antes de aprobar la salida a producción debes confirmar si hay peticiones más lentas o con errores respecto a la versión previa y si se cumplen las 18 cláusulas del PRD.

## Compara capturas HAR Baseline frente a Candidate

1. Exporta desde el navegador el archivo `.har` de la versión anterior (Baseline) y el de la nueva (Candidate).
2. Cárgalos en **Más → API y pruebas → Comparación HAR** para detectar cambios de estado y latencia.
3. Filtra fallos o respuestas lentas y pulsa **Reenviar** para distinguir un fallo puntual de una regresión ([API y herramientas](../workspace/workbench-tools.md)).

## Desglosa el PRD en criterios verificables

- Pega la especificación en **Lista PRD** para seguir cada ítem (pendiente, aprobado, bloqueado).
- Ejecuta la auditoría de brechas contra el código con enfoque de [revisión adversarial](../playbooks/adversarial-review.md) para comprobar validaciones, permisos y mensajes de error.

## Exporta un informe de aceptación en Markdown

- Genera el informe final con porcentaje de aprobación, bloqueos, diferencias de latencia y riesgos pendientes para adjuntarlo al PR o acta de despliegue.

## Lista de control de publicación

- Elimina dominios de analítica externos antes de comparar latencias.
- Revisa permisos, estados vacíos, idempotencia y degradaciones superiores al 30 %.
- Documenta responsable de rollback si decides desplegar con incidencias menores.
