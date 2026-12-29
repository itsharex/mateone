# Refactorización segura de código legado: pasos cortos y rollback

Pedir "ordena este archivo de 1800 líneas" suele alterar reglas de negocio sin querer y complicar la vuelta atrás. Refactoriza con seguridad aplicando tres normas: **fijar el comportamiento, mover un bloque cada vez y mantener el rollback inmediato**.

## Fija el comportamiento actual con pruebas

Antes de dividir archivos, protege las rutas críticas (ver [Depuración basada en evidencia y TDD](./tdd-bug-hunting.md)):

- Entradas y salidas principales, incluyendo vacíos, tamaños grandes y errores.
- Rutas públicas, eventos y nombres exactos en JSON.
- Diferencias entre sistemas (barras invertidas en Windows, LF/CRLF).

Si falta cobertura, añade primero pruebas de caracterización en verde antes de mover código.

## Divide en bloques que no cambien el comportamiento

Redacta el plan con `/plan` ([Planificar antes de programar](./plan-before-code.md)) y ejecuta un solo movimiento mecánico por turno, sin mezclar nuevas funciones:

```text
Extrae las funciones puras de este archivo grande a un módulo hermano sin alterar el comportamiento.
Restricciones:
1. Mueve solo helpers puros y tipos. No cambies lógica, mensajes de error ni exports públicos.
2. Re-exporta desde el archivo original para no tocar a los llamadores.
3. Ejecuta las pruebas y el chequeo de tipos, pega la salida y detente en /diff.
```

## Apóyate en instantáneas, worktrees y reversión

- **Instantáneas locales automáticas**: En proyectos gestionados puedes revertir un turno o un archivo al instante si algo se desvía.
- **Cambios en varios archivos**: Usa un worktree aislado y fusiona solo con todo en verde.
- **Qué vigilar en `/diff`**: Consulta [Revisión de código](../workspace/diff-review.md) y busca cambios silenciosos de valores por defecto, ramas o manejo de errores.

## Elimina compatibilidad temporal solo al final

Cuando pruebas, tipos y compilación pasen limpiamente y hayas verificado los exports públicos, retira los re-exports temporales en un commit final independiente.
