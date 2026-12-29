# Planificar antes de programar: Specs en 2 etapas y alcance

Cuanto más grande es una tarea, peor resulta dejar que el agente edite desde el primer turno. Separar **Etapa 1 (spec de solo lectura)** y **Etapa 2 (implementación aprobada)** evita rehacer trabajo por un enfoque equivocado.

## Cuándo separar planificación y código

- El cambio afecta a **más de 3 archivos** o cruza frontend, Rust y Java.
- Modifica esquemas de base de datos, autenticación, contratos de API o compatibilidad de datos.
- Aún faltan por definir bordes (timeouts, reintentos, estados vacíos o reversión).

Para un ajuste trivial de una línea, basta seguir [Prompts en 4 partes](./prompt-engineering.md).

## Etapa 1: Prompt de spec en solo lectura

Cambia a modo `Plan` (solo lectura), escribe `/plan` y pide una especificación corta antes de editar.

```text
Investiga en solo lectura. No modifiques ningún archivo todavía.
Objetivo: Añadir un interruptor "autoscroll de logs / pausar" al visor de ejecución del proyecto.

Devuelve una spec breve con solo estas 5 secciones:
1. Lista exacta de archivos a tocar (qué cambia y líneas aproximadas).
2. Qué queda fuera (Non-goals).
3. Invariantes a preservar (si el usuario sube manualmente, no forzar el scroll hacia abajo).
4. Casos borde y degradación (logs vacíos, truncado, limpieza al desmontar).
5. Plan de verificación (pruebas unitarias exactas o pasos manuales).
```

## Qué revisar antes de aprobar

No apruebes por inercia; un minuto basta para evitar la mayoría de los desvíos:

1. **Llamadores omitidos**: Comprueba que todos los consumidores del tipo o endpoint estén en la lista.
2. **Sobreingeniería**: Recorta dependencias nuevas o estado global si un estado local lo resuelve.
3. **Verificación concreta**: Exige rutas exactas de pruebas en lugar de un genérico "ejecutar tests".

## Etapa 2: Bloquear el alcance y avanzar en pasos cortos

Cuando la spec sea sólida, habilita la edición solo para el primer bloque:

```text
Spec aprobada. Ejecuta solo el paso 1 (componente de logs y su test unitario).
No toques archivos fuera de la lista. Ejecuta las pruebas, pega la salida y detente en /diff.
```

Divide cambios grandes en 2–4 entregas revertibles y revisa `/diff` tras cada una. Consulta [Consejos de chat](../workspace/cli-management.md) y [Refactorización segura de código legado](./legacy-refactoring.md).
