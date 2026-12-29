# Presupuesto de contexto y memoria: menos tokens, más precisión

Una ventana de contexto enorme no arregla un prompt ruidoso. Mezclar logs ajenos o sesiones viejas oculta las reglas importantes. Adjunta solo lo necesario con `@` y mueve las convenciones fijas a `/memory` para responder más rápido y con menos fallos.

## Contexto quirúrgico con `@` y Extra Dirs

1. Confirma el directorio activo con `/files` y monta Extra Dirs solo si realmente necesitas otro repositorio.
2. Selecciona entre 2 y 4 archivos clave con `@` en lugar de pedir un escaneo completo.
3. Recorta los logs repetidos y conserva solo la traza relevante y las últimas 30 líneas.
4. Revisa [Consejos de chat](../workspace/cli-management.md) para gestionar adjuntos y textos largos.

## Cómo escribir reglas útiles en `/memory`

Guarda las convenciones repetitivas con una sola regla por nota:

```text
Título: Reglas de errores en el runtime Rust
Alcance: rust/crates/agent-runtime/**
Obligatorio:
- Prohibido .unwrap() y .expect() en producción; devuelve Result o códigos estructurados.
- Nunca filtres rutas absolutas ni tokens en respuestas externas.
Verificación: python3 scripts/check_automation_cross_platform.py
```

Las notas puntuales no van en memoria; los procedimientos reutilizables con pasos fijos se convierten en habilidad en [Acumular habilidades](./skill-compounding.md).

## Vigilar el contexto y reiniciar a tiempo

- Pulsa el indicador superior de uso para ver cuánto ocupan instrucciones, historial y salidas de herramientas.
- Cuando cierres una tarea, abre un hilo nuevo con `/new` para dejar atrás salidas antiguas.
- Usa `/clear` si solo quieres vaciar el borrador actual y sus adjuntos.
- Abre siempre una sesión nueva al cambiar de proyecto para evitar mezclar nombres o puertos.

## 3 hábitos para mantener alta la señal

- **Un hilo, un objetivo**: Separa arreglos de código de notas de versión u otras tareas.
- **Descarta caminos muertos**: Tras un intento fallido, empieza de cero indicando qué se descartó con [Prompts en 4 partes](./prompt-engineering.md).
- **Resume salidas grandes**: Pide una tabla compacta o un archivo guardado en lugar de volcar cientos de líneas en el chat.
