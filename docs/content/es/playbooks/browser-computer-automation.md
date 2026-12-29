# Automatización de navegador y escritorio: Observar, Actuar y Verificar

Hacer clic a ciegas en coordenadas casi siempre falla. Sigue el ciclo **Observar → Actuar → Verificar** tanto con la extensión de Chrome como con Chrome aislado y Computer Use en los 3 sistemas operativos.

## Elegir objetivo y permisos del sistema

Ve a `/settings` → **Automatización** (ver [Configuración de conexión](../support/config-schema.md)):

- **Mi navegador (extensión Chrome/Edge)**: Reutiliza tus sesiones iniciadas mediante la extensión MV3 incluida (código de 6 dígitos, ZIP o abrir carpeta).
- **Navegador aislado (Chrome CDP integrado)**: Ventana independiente sin tocar tus pestañas diarias. Si está en barra lateral o sin extensión conectada, cae automáticamente a Chrome aislado y normaliza dominios sin esquema (`baidu.com` → `https://baidu.com`).
- **Computer Use (macOS / Windows / Linux)**: Apagado por defecto; otorga permisos de Accesibilidad y Grabación de pantalla y usa la pausa cuando lo necesites.

## Plantilla Observar → Actuar → Verificar

Combina [Prompts en 4 partes](./prompt-engineering.md) con verificación explícita:

```text
Completa esta tarea siguiendo Observar -> Actuar -> Verificar en cada paso:
Objetivo: Abrir https://www.baidu.com, buscar "MateOne" y devolver los 3 primeros títulos.
Reglas:
1. Llama primero a browser_open y luego a browser_snapshot para obtener referencias frescas (eN).
2. No reutilices referencias antiguas ni coordenadas ciegas; haz otro snapshot tras enviar.
3. Si aparece inicio de sesión, CAPTCHA o pago, detente y avísame sin intentar saltarlo.
```

## Políticas de dominio y protecciones integradas

- Configura listas de bloqueo de lectura y permisos de interacción para frenar redirecciones peligrosas y cargas sensibles.
- Computer Use aplica **rechazo sobre la ventana de MateOne**, **bloqueo de atajos críticos**, **rechazo en campos de contraseña** y **validación de capturas caducadas**.
- Aplica la misma disciplina de solo lectura primero de [Operaciones SSH seguras](./ssh-adversarial-ops.md).

## También funciona en modelos directos Cloud, Local y BYOK

No se limita a CLIs locales: los modelos en la nube (como `DeepSeek Flash`), locales y BYOK enlazan automáticamente las herramientas de `:8084/mcp` activadas en `/settings`. Si un modelo dice que no puede abrir apps o páginas, revisa: (1) interruptor activo, (2) permisos en `granted` y (3) aparición de la tarjeta de herramienta (soporte de `tools`).
