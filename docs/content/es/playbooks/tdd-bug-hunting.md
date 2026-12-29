# Depuración basada en evidencia y ciclo TDD de regresión

El error más caro es dejar que un agente parchee código al primer presentimiento y diga "debería estar listo". Sigue cuatro pasos estrictos: **separar hechos de hipótesis → prueba en rojo → arreglo mínimo en verde → revisión antitrampas**.

## Separa hechos probados de hipótesis

Antes de editar, pide que divida el diagnóstico en dos bloques:

- **Probado en el código**: con referencias exactas `file:line` y orden de llamada.
- **Hipótesis sin verificar**: todo lo que dependa de logs, respuestas reales o entorno.

Si aún no hay evidencia directa, consigue primero logs o una reproducción mínima.

## Paso 1: Reproducir con una prueba que falle (Red)

Escribe `/test` para preparar el borrador o usa esta plantilla:

```text
Escribe solo la prueba mínima que reproduzca este bug de forma estable. Aún no toques código de producción.
Reproducción: Borra la nota A y luego la B; deshaz B en el segundo 9 y comprueba que A sigue siendo recuperable en el 9.5.
Ejecuta la prueba y pega la salida real en rojo (Red) con la línea del fallo.
```

**Ver fallar la prueba antes de arreglar es obligatorio.** Un test que pasa desde el inicio no demuestra nada.

## Paso 2: Arreglo mínimo (Green) y control antitrampas

Con el fallo confirmado, autoriza solo el cambio mínimo:

```text
Fallo Red confirmado. Aplica el arreglo mínimo para pasar la prueba (Green).
Estrictamente prohibido:
1. Borrar, omitir (skip) o debilitar aserciones nuevas o existentes.
2. Tragar errores con try/catch vacíos para ocultar la causa raíz.
3. Refactorizar funciones ajenas.
Pega la salida real de las pruebas y detente en /diff para revisión.
```

## Paso 3: Verificación de regresión y resumen

- Ejecuta toda la suite del módulo modificado para asegurar que no rompiste nada vecino.
- Inspecciona `/diff` buscando aserciones debilitadas o valores por defecto sospechosos (ver [Revisión de código](../workspace/diff-review.md) y [Revisión Adversarial](./adversarial-review.md)).
- En código heredado frágil, fija primero el comportamiento según [Refactorización segura de código legado](./legacy-refactoring.md).
- Cierra con 3 líneas: **causa raíz, por qué no se detectó antes y cómo evitar que se repita**.
