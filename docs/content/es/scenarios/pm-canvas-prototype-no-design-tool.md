# Product managers sin herramientas de dibujo: prototipos interactivos en dos horas

Antes de una revisión, muchos PM dibujan diagramas en una app, arman wireframes en otra y comparten capturas estáticas. En MateOne generas diagramas de flujo y prototipos HTML clicables en el mismo lienzo y los publicas en **Artifacts** con historial, comparación de versiones y enlace compartible.

![Centro Artifacts de MateOne con prototipos interactivos versionados, informes y escenas 3D.](../../../public/tutorials/v032/mateone-v032-artifacts.png)

## Escenario: rediseñar un flujo de aprobación dos horas antes

Negocio pide dividir aprobaciones de gasto en importe bajo automático y alto con doble firma. Tienes dos horas, no dispones de software pesado de diseño y una imagen fija no explica las ramas de rechazo.

## Crea diagramas y HTML interactivo desde el lienzo

1. Describe roles, umbrales y estados en lenguaje claro y genera primero un **diagrama Mermaid** ampliable a pantalla completa.
2. Pide después un prototipo HTML interactivo en un solo archivo dentro de la vista previa aislada para probar botones, rechazos y reenvíos ([Uso del chat](../workspace/cli-management.md)).
3. Ajusta el flujo conversando (“exigir motivo en un modal al rechazar”) y obtén la v2 al instante.

## Publica en Artifacts con diff y reversión

- Guarda el borrador aprobado en **Más → Artifacts**, servido desde un origen aislado seguro.
- Compara diferencias entre v1 y v2 o revierte con un clic si prefieren el diseño anterior.
- Exporta HTML/ZIP o comparte enlaces de prueba; consulta [Artifacts y dispositivos](../workspace/automation-and-goals.md).

## Traspaso limpio a ingeniería

- El diagrama, la tabla de estados y los casos límite quedan reunidos en un mismo Artifact versionado.
- Entrega esa referencia exacta a desarrollo para evitar malentendidos entre documento e interfaz.

## Lista previa a la revisión

- Verifica estados normal, vacío y error de forma interactiva.
- Sustituye cualquier dato sensible por valores de ejemplo antes de compartir.
- Fija la versión aprobada en Artifacts como referencia oficial.
