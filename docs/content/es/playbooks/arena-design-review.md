# Revisiones técnicas con Arena ciega y debate de consenso

Al decidir entre WebSocket o SSE, caché local o servidor, preguntar a un solo modelo suele dar una respuesta complaciente. Usa el modo ciego y el debate de consenso de Arena para que dos fuentes se cuestionen mutuamente.

## Elegir el enfrentamiento adecuado

Abre **Arena** (ver [Comparar modelos](../workspace/arena.md)) y escoge un preset:

- **Local vs Nube**: Comprueba si un modelo local basta para tareas diarias o triaje.
- **Modelo vs CLI**: Compara razonamiento puro frente a una propuesta basada en el repositorio.
- **CLI vs CLI**: Haz que dos CLI propongan arquitecturas independientes sobre el mismo código.

## Usar modo ciego (`Alt+B`) y vista Diff (`Alt+D`)

1. Pulsa `Alt+B` para ocultar identidades en las respuestas, críticas y veredicto del juez.
2. Pulsa `Alt+D` al terminar y activa **Solo diferencias**.
3. **Lee primero las divergencias**: Donde coinciden suele haber consenso; donde discrepan aparecen los riesgos de concurrencia, permisos, compatibilidad o recuperación.

## Ejecutar un debate de 3 rondas

Envía una consulta estructurada (solo lectura) y luego pulsa **Iniciar debate de consenso**:

```text
Recomienda un diseño para sincronizar tareas largas de automatización (solo revisión, sin editar):
Opciones: A. Polling REST; B. WebSocket; C. Server-Sent Events (SSE).
Responde en 4 bloques breves:
1. Opción recomendada y 3 razones clave.
2. Debilidades reales de las otras dos en reconexión, proxies y memoria.
3. Los 2 fallos más probables de tu opción y cómo mitigarlos.
4. El experimento más pequeño para validar la decisión.
```

Lleva la decisión a [Planificar antes de programar](./plan-before-code.md) o compara implementaciones con [Worktrees paralelos](./parallel-worktrees.md).

## Convertir el veredicto en un ADR breve

Descarga `mateone-pk-comparison.md` y resúmelo en medio folio (Contexto, Opciones, Decisión, Costes, Verificación). Adjúntalo con `@` en futuras sesiones `/plan` para conservar el criterio original.
