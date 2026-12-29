# 主要 CLI・モデル接続ガイド

以下のコマンドをコピーして、Claude Code・Codex CLI・Gemini CLI・Kimi Code・Qwen Code・DeepSeek Harness、ローカルランタイム（Ollama / LM Studio / Magpie）、カスタム API プロバイダを接続できます。

## Claude Code / Codex CLI / Gemini CLI

端末で導入・ログイン後、MateOne で「ローカル CLI を再スキャン」してください（任意のディレクトリ）：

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

いずれも **ACP 暖プール** に対応し、同一ディレクトリ内の連続質問で常駐プロセスを再利用します：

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

## ローカルランタイム（Ollama / LM Studio / Magpie）

稼働を確認したあと、設定 → モデルプロバイダで自動検出します：

```bash
# Ollama (:11434)
curl -fsS http://127.0.0.1:11434/api/tags

# LM Studio (:1234)
curl -fsS http://127.0.0.1:1234/v1/models

# Magpie (:3425)
curl -fsS http://127.0.0.1:3425/v1/models
```

![エンドポイント疎通確認画面](../../../public/screens/ja-probe.webp)

> **注意**：グローバル HTTP プロキシ使用時は `NO_PROXY` に `127.0.0.1` と `localhost` を追加してください。

## カスタム API プロバイダと 4 方式ブリッジ

CLI の公式契約がなくても、OpenAI・Anthropic・DeepSeek 等の API を登録できます。`:8081` の `llm-bridge` が **OpenAI Chat / Responses / Anthropic Messages / Gemini**（画像含む）をリアルタイム変換します。

![API プロバイダ登録画面：Base URL と API Key](../../../public/screens/ja-provider.webp)

![プロバイダプリセット：主要サービスの既定値を一括入力](../../../public/screens/ja-presets.webp)

![プロトコル切替：OpenAI / Anthropic / Gemini 対応](../../../public/screens/ja-protocol.webp)

![モデルルーティング設定：用途別の既定・代替モデル](../../../public/screens/ja-routing.webp)

## 次のステップ

- 全 30 種の対応一覧：[30 種 CLI 互換マトリクス](supported-clis.md)
- 送信前の機密マスク：[ローカル DLP マスキング](../security/dlp.md)
- 認証・プロキシ・制限エラー対応：[トラブルシューティング](../support/troubleshooting.md)
