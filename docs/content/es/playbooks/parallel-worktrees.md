# Carrera en Worktrees paralelos: sal del cuello de botella serie

Esperar a que un agente pruebe la opción A, falle y luego pruebe la B desperdicia tiempo y ensucia el repositorio. Con Git worktrees aislados y `/teams` puedes lanzar dos CLI a la vez y fusionar solo la solución ganadora.

## Cuándo lanzar una carrera paralela

- **Errores ambiguos**: Prueba dos hipótesis de causa raíz en carpetas distintas al mismo tiempo.
- **Comparar implementaciones**: Evalúa dos enfoques frente exactamente a la misma suite de pruebas.
- **Bloques independientes**: Un miembro implementa el backend y pruebas, otro la interfaz.

Si solo buscas debatir arquitectura sin editar código, usa primero [Revisión de diseño en modo ciego](./arena-design-review.md).

## Iniciar la carrera en `/teams`

Abre `/teams` (ver [Equipos de agentes](../workspace/automation-and-goals.md)), activa **Worktree aislado** para cada miembro y envía el mismo contrato de aceptación:

```text
Mismo fallo, resuelto en paralelo dentro de worktrees aislados:
Reproducción: Borrar nota A en 0s, nota B en 6s, deshacer B en 9s. La nota A debe seguir siendo recuperable hasta los 10s.
Reglas:
1. Explica la estrategia elegida y los archivos tocados.
2. Ejecuta la misma prueba de regresión y pega la salida real.
3. Haz el cambio mínimo y detente en tu worktree para revisión.
```

## Comparación justa y puertos sin colisiones

Los worktrees aíslan archivos, **pero no puertos locales**. Si ambos levantan servidores de desarrollo, asigna puertos distintos (por ejemplo `5173` y `5174`) o puertos efímeros.

Antes de elegir ganador, ejecuta esta comprobación en cada worktree y en el repositorio destino:

```bash
git status --short
git diff --stat
```

Compara tamaño del diff, resultado idéntico de las pruebas y ausencia de archivos sueltos o dependencias nuevas. Revisa [Revisión de código](../workspace/diff-review.md) para validar el área de staging.

## Fusionar el ganador y limpiar el resto

1. Revisa el worktree ganador línea a línea con `/diff` para quitar logs o archivos temporales.
2. Ejecuta de nuevo las pruebas antes de fusionar y limpiar.
3. Elimina los worktrees descartados para mantener el repositorio ordenado.
