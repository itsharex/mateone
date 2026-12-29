# Relevo multiagente: Ingeniero, Revisor y QA

Dejar que un solo rol diseñe, programe, pruebe y apruebe su propio cambio reduce la fiabilidad. Separa **Ingeniero → Revisor de solo lectura → QA → Aprobación humana** usando compañeros, equipos y flujos de trabajo.

## Separar permisos de escritura y lectura en `/bots`

Configura tres compañeros reutilizables una sola vez:

1. **Ingeniero mínimo**: Permiso de edición; aplica la spec con el menor diff y pruebas locales.
2. **Revisor adversarial**: Solo lectura (`Plan`); entrega hallazgos P0/P1 según [Revisión Adversarial](./adversarial-review.md).
3. **Verificador QA**: Añade pruebas de bordes y regresión asegurando coherencia con la regla.

## Propiedad de archivos sin solapamientos en `/teams`

Abre `/teams` (ver [Equipos de agentes](../workspace/automation-and-goals.md)), usa worktrees aislados para quienes editan y define contratos claros:

```text
Objetivo: Añadir el parámetro maxLines (por defecto 500) al endpoint de logs del proyecto.
Responsabilidades:
- Ingeniero: Editar solo el handler del runtime y los tipos; listar archivos y salida de tests.
- Revisor (solo lectura): Validar valores negativos/enormes, memoria y saltos CRLF; reportar P0/P1.
- QA: Añadir pruebas de borde para 0, 500 y 50000 líneas y pegar la salida real.

Regla de relevo: No editar archivos ajenos. Marcar explícitamente cualquier prueba no ejecutada como "sin verificar".
```

## Comprobar todos los informes antes de resumir

- Revisa en la línea de tiempo que los tres roles entregaron su parte.
- Si falta el informe de QA, **vuelve a ejecutar solo ese miembro** antes de fusionar.
- Si Ingeniero y QA usaron worktrees separados, corre las pruebas de QA sobre la rama con la corrección.

## Añadir una puerta humana antes de publicar

En `/workflows` (ver [Aprobaciones de flujo](../workspace/automation-and-goals.md)), une los nodos paralelos en un nodo `APPROVAL`. Aprueba solo cuando el diff, cero P0/P1 pendientes y pruebas en verde estén completos.
