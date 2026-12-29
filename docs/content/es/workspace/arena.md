# Comparación en Arena

Al terminar esta página podrás ejecutar un mismo prompt en dos modelos o CLI en paralelo, ocultar marcas con el modo ciego, registrar victorias W-L-T y exportar un informe en Markdown.

## Comparativa de modos

| Modo | Visualización | Cuándo usarlo |
| --- | --- | --- |
| Paralelo estándar | Muestra nombre, latencia y tokens en tiempo real | Medir rapidez y precisión |
| Modo ciego (Blind) | Oculta el modelo y mezcla columnas hasta votar | Evitar sesgos en decisiones técnicas |
| Vista Diff en línea | Resalta diferencias entre ambas respuestas | Comparar SQL, parches o requisitos |

## Lanzar una comparación

1. Abre **Arena** y elige dos motores o ajustes rápidos (combina API en la nube, Ollama y las 30 CLI).
2. Activa el **Modo ciego** si deseas evaluar sin sesgo; puedes intercambiar columnas en cualquier momento.
3. Envía un prompt con criterios verificables:

```text
Compara dos diseños para deshacer eliminaciones:
A. Un solo temporizador global; el nuevo borrado reemplaza al anterior.
B. Un temporizador independiente por elemento.
Borra Informe en t=0s, Presupuesto en t=6s y pulsa Deshacer en t=9s.
Muestra una tabla en t=0, 6, 9, 10, 16s y señala los casos límite.
```

4. Al terminar ambos flujos, revisa la barra superior de métricas (latencia, longitud y errores).

![Vista Arena mostrando dos respuestas en paralelo](../../../public/screens/es-arena.webp)

## Votar, adoptar y exportar

- **Ranking W-L-T**: Marca victoria izquierda, derecha o empate para actualizar el historial local.
- **Adoptar ganadora**: Lleva la mejor propuesta al chat principal para aplicarla con tu CLI.
- **Exportar `.md`**: Guarda el prompt, ambas salidas, métricas y conclusión para adjuntar al PR.

> **Nota:** Usar dos modelos de razonamiento costosos consume el doble de cuota. Filtra primero con modelos ligeros o modo `plan`.

## Siguientes pasos

- Revisar y aplicar cambios: [Revisión Diff y aplicación](diff-review.md)
- Gestionar CLI y puente `:8081`: [Gestión unificada de CLI](cli-management.md)
- Ver guía de revisión de diseño: [Revisión ciega en Arena](../playbooks/arena-design-review.md)
