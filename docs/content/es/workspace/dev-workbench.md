# Estudio API y QA, contenedores/registros y caja de herramientas ⌘K

Para reducir el uso de utilidades externas, MateOne `v0.3.2` incorpora el backend `server_workbench.rs` en Rust puro con **Estudio API y QA**, **Docker / K8s y registros unificados** y la **caja de herramientas offline ⌘K**. Consulta [Tareas programadas](agents.md) y [Herramientas locales](../models/local.md).

![Estudio API y QA de MateOne con variables de entorno, importación cURL/OpenAPI y aserciones.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Ejecutor API y aserciones de contrato

Abre **Más → API y pruebas** en la barra lateral:

- **Cliente HTTP en Rust puro**: Sustitución de variables `{{var}}`, límite de respuesta de 2 MiB, colecciones/entornos/historial, enmascarado automático de cabeceras sensibles y persistencia `0600`.
- **Cuatro tipos de aserciones**: `status_equals`, `max_latency_ms`, `body_contains` y `json_path_equals` con resultado inmediato.
- **Importación e IA**: Parser cURL multilínea e importación OpenAPI 3.x, además de generación de pruebas límite y diagnóstico de errores con IA.

## Comparación HAR y lista de aceptación PRD

Incluye paneles pensados para QA y producto:

- **Captura y comparación HAR**: Compara latencia y estados entre Baseline y Candidate, filtra fallos o peticiones lentas y repítelas en un clic.
- **Criterios de aceptación PRD (AC)**: Desglosa especificaciones, controla estados, exporta informes Markdown y pide a la IA revisar brechas frente al código.

## Contenedores, K8s y centro de registros unificados

Dos nuevas pestañas dentro de **Más → SSH Ops** validan cada ID, namespace y pod con expresiones regulares estrictas (sin `sh -c`) y se degradan con elegancia si falta Docker o Kubernetes:

- **Contenedores y K8s**: Vista de solo lectura de contenedores Docker, Compose y pods Kubernetes con acciones seguras.
- **Registros unificados**: Consulta Docker, K8s, auditoría de base de datos y archivos locales `.log` / `.jsonl` bloqueando rutas sensibles, con filtros por nivel, palabra clave, TraceID y atribución de errores con IA.

![Pestaña de registros unificados dentro de SSH Ops con búsqueda por TraceID.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## Caja de herramientas offline ⌘K y pantalla completa integrada

Sin ocupar espacio fijo en la barra lateral, pulsa **⌘K** en cualquier momento para abrir las utilidades locales:

- **Seis herramientas**: Decodificador JWT, vista previa Cron, JSON Diff, pruebas Regex, códec / marca temporal y puertos locales con liberación confirmada (protege PID ≤ 1, proceso propio y puertos centrales).
- **Ventanas y pantalla completa integrada**: Arrastra o minimiza a una píldora inferior derecha. Al activar pantalla completa o hacer doble clic en la cabecera, se **integra dentro del panel derecho**; al navegar se minimiza automáticamente y `Esc` vuelve al modo flotante.

![Caja de herramientas offline integrada a pantalla completa en el panel derecho con atajos ⌘1–6.](../../../public/tutorials/v032/mateone-v032-dev-toolkit.png)

## Solución de problemas

- **Pestaña Contenedores y K8s vacía**: Comprueba que Docker Desktop o kubeconfig estén activos; su ausencia no genera fallos.
- **Liberación de puerto bloqueada**: PID ≤ 1, el proceso actual y los puertos `:8081–:8084` están protegidos.
- **Archivo de registro rechazado**: Solo se permiten rutas seguras `.log` / `.jsonl` y se bloquean directorios sensibles.
