# Sin cliente SSH aparte: depura errores 502, edita SFTP y revisa contenedores en MateOne

Cuando un gateway empieza a devolver `502 Bad Gateway`, suele tocar abrir un cliente SSH, una app SFTP para tocar Nginx y otra terminal para Docker o Kubernetes. MateOne integra SSH puro en Rust, SFTP de doble panel, vista de contenedores/K8s y registros unificados en un solo panel con revisión previa obligatoria.

![Banco operativo de MateOne con registros unificados, Contenedores y K8s, SFTP y terminales WebGL.](../../../public/tutorials/v032/mateone-v032-ops-containers.png)

## Escenario real: pico de 502 un viernes por la tarde

Salta una alerta con un 4 % de respuestas `502` en el flujo de compra. Estás en un equipo nuevo sin cliente SSH comercial y no quieres subir claves de producción a servicios externos. Necesitas saber en cinco minutos si un contenedor entra en OOM o si Nginx agotó el tiempo de espera.

## Conecta al bastión reutilizando tu configuración local

1. Abre **Más → SSH Ops**. MateOne sincroniza automáticamente `~/.ssh/config`, incluyendo saltos `ProxyJump` y reenvíos de puerto.
2. La autenticación usa el llavero del sistema y SSH Agent sin pegar claves privadas en texto plano.
3. Abre terminales WebGL `xterm.js` en pestañas o panel dividido; la salida llega en microlotes de `8–16ms` sin congelarse.

## Contenedores, TraceID y edición SFTP sin cambiar de app

- En **Contenedores y K8s** compruebas bucles de reinicio o pods degradados; todo ID, namespace y pod pasa validación estricta sin concatenar `sh -c`.
- En **Registros unificados** filtras por `TraceID` en Docker, K8s y auditoría de BD y pasas el contexto directo a la IA para diagnóstico.
- Si debes ampliar `proxy_read_timeout`, editas el archivo remoto directamente desde **SFTP** conservando saltos LF/CRLF.

## Salvaguardas contra errores costosos

- **Solo lectura primero**: Métricas, logs y estado de contenedores no necesitan permisos de escritura.
- **Tarjeta de revisión adversarial**: Cualquier cambio de configuración o reinicio se detiene para confirmar el comando exacto y su impacto; ver [revisión adversarial SSH](../playbooks/ssh-adversarial-ops.md).
- **Auditoría y reproducción**: Los comandos se guardan redactados en SQLite con reproducción completa para retrospectivas.

## Lista rápida de control

- Agrupa hosts de staging y producción para comprobaciones masivas de solo lectura.
- Si faltan Docker o `kubectl`, la vista se degrada sin errores; consulta [API y herramientas](../workspace/workbench-tools.md).
- Vigila las métricas del host durante un minuto tras cada reinicio para confirmar estabilidad.
