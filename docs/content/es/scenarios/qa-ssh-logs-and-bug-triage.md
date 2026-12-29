# QA entrando por SSH a ver logs: rastrea errores 500 intermitentes con TraceID

Abrir un bug con solo una captura del navegador obliga al equipo de desarrollo a buscar los logs aparte. Con MateOne, QA se conecta en solo lectura a staging sin instalar un cliente SSH, busca por `TraceID` en **Registros unificados** y adjunta trazas exactas con archivo y línea.

![Pestaña de registros unificados dentro de SSH Ops filtrando por nivel, palabra clave y TraceID.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## Escenario: un 500 intermitente que nadie logra reproducir

Uno de cada diez clics al finalizar un pedido devuelve `500` en staging. Esperar a que un desarrollador copie los logs tarda horas y la rotación puede borrar la evidencia.

## Conexión segura en solo lectura

1. Abre **Más → SSH Ops** y selecciona el host de staging o bastión sincronizado.
2. Usa el llavero del sistema y SSH Agent; cualquier comando de escritura o reinicio se frena en la tarjeta de revisión ([revisión adversarial SSH](../playbooks/ssh-adversarial-ops.md)).
3. Revisa **Contenedores y K8s** primero para descartar reinicios durante la prueba.

## Filtra contenedores y auditoría de BD por TraceID

- En **Registros unificados** elige Docker, K8s, auditoría de base de datos o archivos `.log`/`.jsonl` seguros.
- Introduce el `TraceID` o excepción; el visor analiza líneas JSON y bloquea rutas sensibles del sistema ([API y herramientas](../workspace/workbench-tools.md)).

## Atribución de errores con IA lista para el ticket

- Pasa el fragmento con un clic a la IA para identificar la causa raíz.
- Con el repositorio vinculado, MateOne señala archivo, línea y datos de entrada para redactar un ticket accionable.

## Lista tras el triaje

- Mantén el entorno de staging en solo lectura durante la investigación.
- Adjunta el fragmento redactado con el `TraceID` en el reporte de fallo.
- Anota la hora exacta si detectas bloqueos o agotamiento de conexiones.
