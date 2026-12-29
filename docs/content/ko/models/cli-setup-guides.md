# 주요 CLI 및 모델 연결 가이드

아래 명령을 복사해 Claude Code, Codex CLI, Gemini CLI, Kimi Code, Qwen Code, DeepSeek Harness, 로컬 런타임(Ollama / LM Studio / Magpie), 사용자 지정 API 제공사를 연결할 수 있습니다.

## Claude Code / Codex CLI / Gemini CLI

터미널에서 설치·로그인한 뒤 MateOne에서 로컬 CLI 다시 스캔을 실행하세요(임의 디렉터리):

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

세 도구 모두 **ACP 웜 풀**을 지원해 동일 디렉터리 후속 요청에서 프로세스를 재사용합니다:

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

## 로컬 런타임(Ollama / LM Studio / Magpie)

로컬 추론 서비스 응답을 확인한 뒤 설정 → 모델 제공사에서 탐색하세요:

```bash
# Ollama (:11434)
curl -fsS http://127.0.0.1:11434/api/tags

# LM Studio (:1234)
curl -fsS http://127.0.0.1:1234/v1/models

# Magpie (:3425)
curl -fsS http://127.0.0.1:3425/v1/models
```

![모델 엔드포인트 연결 점검 화면](../../../public/screens/ko-probe.webp)

> **참고:** 전역 HTTP 프록시가 켜져 있다면 `NO_PROXY`에 `127.0.0.1`과 `localhost`를 추가하세요.

## 사용자 지정 API 제공사 및 4프로토콜 브리지

공식 CLI 구독이 없어도 OpenAI, Anthropic, DeepSeek 등 호환 API를 등록할 수 있습니다. `:8081`의 `llm-bridge`가 **OpenAI Chat / Responses / Anthropic Messages / Gemini**(이미지 포함)를 실시간 변환합니다.

![API 제공사 연결 화면: Base URL 및 API Key](../../../public/screens/ko-provider.webp)

![주요 제공사 기본값 프리셋](../../../public/screens/ko-presets.webp)

![OpenAI / Anthropic / Gemini 프로토콜 선택](../../../public/screens/ko-protocol.webp)

![모델 라우팅 및 대체 경로 설정](../../../public/screens/ko-routing.webp)

## 다음 단계

- 전체 30종 호환표: [30종 지원 CLI 매트릭스](supported-clis.md)
- 외부 전송 전 민감값 보호: [로컬 DLP 마스킹](../security/dlp.md)
- 로그인·프록시·한도 오류 해결: [문제 해결](../support/troubleshooting.md)
