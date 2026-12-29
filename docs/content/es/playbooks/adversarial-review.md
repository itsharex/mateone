# Puertas mecánicas + ciclo de Revisión Adversarial

Pedir al mismo hilo que escribió el código que se revise rara vez detecta sus propios supuestos. Combina **puertas mecánicas deterministas** (compilación, pruebas y análisis estático) con un **revisor adversarial independiente de solo lectura** enfocado en errores semánticos reales.

## Ejecuta primero las puertas mecánicas

Antes de lanzar `/review`, pasa verificación de tipos, pruebas unitarias y estos comandos de solo lectura:

```bash
git status --short
git diff --stat
git diff --cached --stat
```

Deja que las herramientas detecten formato, variables sin usar y errores de compilación. Recuerda que `/review` envía de inmediato el diff **sin preparar**; revisa lo preparado en la pestaña correspondiente de `/diff` (ver [Revisión de código](../workspace/diff-review.md)).

## Clasifica con P0 / P1 / P2

| Nivel | Criterio | Acción |
| --- | --- | --- |
| **P0 Bloqueante** | Caídas, pérdida de datos, fugas de secretos/permisos, rotura de actualización, fallo entre SO | Obligatorio antes de fusionar |
| **P1 Obligatorio** | Bugs reales, carreras de concurrencia, excepciones tragadas, falta de pruebas | Corregir en esta ronda |
| **P2 Opcional** | Preferencias de estilo o refactors especulativos | Omitir por defecto |

Centra la revisión en cinco áreas: **excepciones silenciadas**, **omisión de validación/permisos**, **diferencias de rutas/saltos entre Windows, macOS y Linux**, **carreras y fugas asíncronas** y **compatibilidad con datos antiguos**.

## Prompt de revisor adversarial de solo lectura

Abre un hilo nuevo o crea un compañero de solo lectura en `/bots` y usa esta plantilla:

```text
Actúa como revisor adversarial independiente de solo lectura. No modifiques ningún archivo.
Asume que el parche tiene errores reales. Reporta solo P0 (caída/seguridad/pérdida/fallo multi-SO) y P1 (bug lógico/carrera/error silenciado/falta de test).
Ignora estilo y mejoras subjetivas (P2).

Cada hallazgo debe incluir 4 datos:
1. Severidad (P0 / P1) y file:line exacto.
2. Pasos mínimos de reproducción.
3. Por qué las pruebas actuales no lo detectaron.
4. Dirección mínima de arreglo y una prueba que falle antes del arreglo.

Si no tienes evidencia directa en el código, ponlo en "Por verificar" en lugar de adivinar.
```

Continúa los bugs confirmados con [Depuración basada en evidencia y TDD](./tdd-bug-hunting.md) o formaliza los relevos en [Relevo multiagente](./multi-agent-handoff.md).

## Cerrar el ciclo con anotaciones por línea

1. En `/diff`, haz clic en cada línea afectada para dejar comentarios sobre los P0/P1 reales (`Cmd/Ctrl+Enter`).
2. Envía todos los comentarios junto con la salida de pruebas fallidas en un solo turno al hilo de implementación.
3. Vuelve a ejecutar las puertas mecánicas y revisa `/diff` para confirmar que no entraron cambios ajenos.
