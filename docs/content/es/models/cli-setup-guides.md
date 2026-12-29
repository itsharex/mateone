# Guías de conexión de CLI y modelos

Copia los comandos siguientes para instalar y conectar Claude Code, Codex CLI, Gemini CLI, Kimi Code, Qwen Code, DeepSeek Harness, motores locales (Ollama / LM Studio / Magpie) y proveedores API personalizados.

## Claude Code / Codex CLI / Gemini CLI

Tras instalar e iniciar sesión en tu terminal, vuelve a escanear en MateOne (cualquier carpeta):

```bash
# Install & authenticate Claude Code
npm i -g @anthropic-ai/claude-code
claude login

# Install & authenticate Codex CLI (App Server JSON-RPC)
npm i -g @openai/codex
codex login

# Install & authenticate Gemini CLI (ACP warm pool)
npm i -g @google/gemini-cli
gemini
```

## Kimi Code / Qwen Code / DeepSeek Harness

Los tres admiten **pool caliente ACP** para reutilizar procesos en turnos sucesivos del mismo proyecto:

```bash
# Kimi Code CLI
curl -fsSL https://code.kimi.com/install.sh | bash
kimi login

# Qwen Code CLI
npm i -g @qwen-code/qwen-code
qwen

# DeepSeek Harness (dsh)
npm i -g @deepseek-ai/dsh
export DEEPSEEK_API_KEY="sk-your-key"
```

## Motores locales (Ollama / LM Studio / Magpie)

Comprueba que el servicio local responde antes de detectarlo en Ajustes → Proveedores:

```bash
# Ollama (:11434)
curl -fsS http://127.0.0.1:11434/api/tags

# LM Studio (:1234)
curl -fsS http://127.0.0.1:1234/v1/models

# Magpie (:3425)
curl -fsS http://127.0.0.1:3425/v1/models
```

![Sondeo de endpoint verificando conectividad con servicios locales y remotos](../../../public/screens/es-probe.webp)

> **Nota:** Si usas un proxy HTTP global, incluye `127.0.0.1` y `localhost` en `NO_PROXY` para evitar fallos de conexión local.

## Proveedores API y puente de 4 protocolos

Si no tienes suscripción oficial de CLI, añade OpenAI, Anthropic, DeepSeek u otro endpoint compatible. El servicio `llm-bridge` (`:8081`) traduce **OpenAI Chat / Responses / Anthropic Messages / Gemini** (incluyendo imágenes) en tiempo real.

![Alta de proveedor API con URL base y clave](../../../public/screens/es-provider.webp)

![Ajustes predefinidos para proveedores habituales](../../../public/screens/es-presets.webp)

![Selector de protocolo para OpenAI, Anthropic y Gemini](../../../public/screens/es-protocol.webp)

![Configuración de rutas y modelos de respaldo](../../../public/screens/es-routing.webp)

## Siguientes pasos

- Tabla de las 30 CLI compatibles: [Matriz de 30 CLI compatibles](supported-clis.md)
- Redacción previa a la nube: [Redacción DLP local](../security/dlp.md)
- Fallos de login, proxy o cuota: [Diagnóstico de errores](../support/troubleshooting.md)
