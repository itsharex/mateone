# Trabaja desde cualquier lugar con tu equipo de casa: pasarela remota, `/goal` y reanudación automática

Dejar compilaciones pesadas en casa y seguir desde un portátil ligero suele fallar por dos motivos: accesos remotos frágiles y tareas largas que se pierden tras un cierre inesperado. MateOne resuelve ambos con una pasarela doméstica de puerto único, bucles `/goal`, precalentamiento Codex y reanudación automática.

![Panel de estado y dispositivos de MateOne con datos del equipo, red local y pasarela remota.](../../../public/tutorials/v032/mateone-v032-devices.png)

## Escenario: salir de casa en mitad de un refactor largo

Lanzas un refactor multimódulo con toda la suite de pruebas veinte minutos antes de salir. Quieres seguir el avance desde fuera, despertar el equipo si se suspende y no perder el trabajo si la app se reinicia.

## Activa la pasarela remota de puerto único

1. Abre la esquina inferior izquierda o **Ajustes → Conexión remota** para activar el acceso remoto protegido por código de emparejamiento. Controla por separado escritorio remoto, terminal y claves SSH.
2. El estado, versiones y topología de tus equipos se sincronizan en vivo por SSE con agrupación y Wake-on-LAN (WOL).
3. Revisa [App de escritorio](../start/quickstart.md) y [Artifacts y dispositivos](../workspace/automation-and-goals.md).

## Define hitos verificables con `/goal`

- Escribe `/goal` en el chat con criterios claros (por ejemplo, «todas las pruebas pasan sin errores de tipos»).
- Los fallos transitorios aplican reintento con retroceso y resumen seguro en lugar de consumir tokens sin fin.

## Precalentamiento Codex y recuperación tras cierre forzoso

- **Menor espera**: El pool `app-server` con TTL de `600s` muestra fases en tiempo real y cola de salida de comandos sin paredes rojas para reintentos ya recuperados.
- **Reanudación automática**: Si la app se cierra a la fuerza, al volver a abrirla retoma tareas inconclusas con arranque rápido.

## Hábitos de seguridad fuera de casa

- Mantén apagados escritorio remoto y terminal cuando no los estés usando.
- Ejecuta refactors largos dentro de proyectos gestionados o ramas aisladas.
- Comprueba los ajustes de energía y WOL antes de salir.
