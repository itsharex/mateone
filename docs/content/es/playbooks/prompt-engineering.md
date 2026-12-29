# Prompts en 4 partes: de una idea vaga a un cambio exacto

Pedir "arregla el fallo de inicio de sesión" suele provocar cambios innecesarios o suposiciones sobre el servidor. Divide la petición en **evidencia, límites, aceptación y punto de parada**, y adjunta solo los archivos clave con `@` para obtener un parche mínimo a la primera.

## Por qué fallan los prompts vagos

Compara los cuatro errores más habituales junto con `/files` y `/diff`, descritos en [Consejos de chat](../workspace/cli-management.md).

| Prompt vago | Por qué falla | Prompt preciso |
| --- | --- | --- |
| "Arregla el login" | Faltan pasos, alcance y criterio de éxito | Adjunta el formulario y el cliente API con los pasos exactos |
| "Ya que estás, optimízalo" | Mete refactors grandes difíciles de revisar | Indica "sin reformateo, renombrados ni refactors ajenos" |
| "Pruébalo al terminar" | Puede omitir pruebas o relajar aserciones | Pide prueba que falle primero, cambio mínimo y salida real |
| "Lee todo el proyecto" | Llena el contexto de ruido y oculta lo importante | Adjunta solo 2–4 archivos relevantes con `@` |

## Plantilla de prompt en 4 partes

Antes de editar, escribe `/plan` para preparar el borrador y completa los cuatro bloques. Si el impacto no está claro, ejecuta antes una revisión de solo lectura siguiendo [Planificar antes de programar](./plan-before-code.md).

```text
[1. Evidencia y objetivo]
Síntoma: Al enviar una contraseña incorrecta solo se muestra "Error de inicio de sesión", sin distinguir fallo de red frente a credenciales.
Alcance: Basarte solo en AuthView.tsx y api.ts adjuntos.

[2. Investigación y límites]
Traza el recorrido del mensaje de error con referencias exactas file:line.
No modifiques archivos ajenos, no refactorices y no debilites aserciones existentes.

[3. Criterios de aceptación]
- HTTP 401 muestra "Usuario o contraseña incorrectos".
- Timeout o error de red muestra "Error de conexión".
- Añade pruebas unitarias para ambos casos: deben fallar antes y pasar después del cambio.

[4. Entrega y parada]
Primero muestra solo el análisis y la lista exacta de archivos a tocar. Espera mi aprobación antes de editar.
```

## Acorta los prompts usando 3 capas

Deja de pegar las mismas reglas del equipo en cada conversación:

1. **Reglas del proyecto (Memoria)**: Guarda convenciones y zonas prohibidas una vez y adjúntalas con `@` — ver [Contexto y memoria](./context-and-memory.md).
2. **Rol y permisos (Compañeros)**: Separa Revisor de solo lectura, Autor de pruebas y Editor mínimo en compañeros distintos.
3. **Tarea actual (Sesión)**: Deja el prompt solo con el objetivo, los archivos y la verificación final con `/diff`.

## Comprobación de 15 segundos antes de enviar

- ¿Está activo el directorio correcto? (Verifícalo con `/files` si tienes copias duplicadas.)
- ¿Adjuntaste solo los archivos necesarios con `@` indicando no adivinar el servidor?
- ¿Definiste qué NO debe cambiar y qué prueba demuestra que quedó resuelto?
- Si puede tocar más de 3 archivos, ¿pusiste un punto de parada antes de editar?
