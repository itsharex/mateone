# De PRD a MVP funcional sin esperar dos sprints: crea, ejecuta y valida en MateOne

Escribir un PRD y esperar dos sprints para descubrir que nadie necesita la función sale caro. Con MateOne, un product manager crea un proyecto gestionado, construye un MVP funcional con instantáneas locales automáticas, lo arranca sin tocar la terminal y entrega un diff limpio a ingeniería una vez validado.

![Espacio de trabajo de MateOne con vínculo de proyecto, selector de permisos y accesos a apps.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

## Escenario: validar una herramienta de clasificación de feedback

Antes de comprometer capacidad de desarrollo en un clasificador de CSV de soporte, quieres que tres comerciales prueben subir un archivo real. Un prototipo operativo resuelve la duda mucho antes que una presentación larga.

## Proyecto gestionado con instantáneas automáticas

1. Abre **Más → Proyectos** y crea una carpeta. MateOne prepara Git local de forma silenciosa para deshacer cambios sin publicar nada fuera.
2. Mantén el chat sin carpeta mientras defines el alcance; vincula el proyecto solo al pasar a código.
3. Parte de la app **Product Manager** o **Full-Stack Dev** para redactar el PRD y criterios antes de implementar ([Uso del chat](../workspace/cli-management.md)).

## Arranque sin terminal y reversión segura

- Detecta proyectos Node.js, Python y HTML estático para iniciar, ver logs y detener limpiamente con `SIGTERM`.
- Si falta un runtime, revísalo en **Ajustes → General y apariencia → Entornos integrados**.
- Si un cambio rompe la pantalla, pulsa deshacer turno o restaura una instantánea anterior sin usar Git por consola.

## Entrega un diff limpio al equipo de ingeniería

- Cuando la prueba confirme valor, comparte la vista de diferencias ([Revisión de código](../workspace/diff-review.md)) junto con los casos ya validados.
- Ingeniería parte de una base versionada en lugar de un archivo comprimido suelto.

## Tres reglas básicas para MVP creados por PM

- Usa datos de ejemplo o anonimizados; nunca conectes escrituras directas a producción.
- Activa el modo **Plan** primero para revisar qué archivos se van a crear.
- Si los usuarios no encuentran valor, archiva el proyecto a tiempo y ahorra dos sprints.
