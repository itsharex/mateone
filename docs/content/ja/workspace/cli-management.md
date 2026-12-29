# 複数 CLI の統合管理

このページを読むと、1 つのパネルで 30 種のローカル AI コーディング CLI を自動検出し、16 種の ACP 暖プールでコールドスタートを抑え、ネイティブ認証と `:8081` ローカルブリッジを切り替えてセッションを引き継げます。

## 自動検出と 16 種 ACP 暖プール

設定 → モデルプロバイダ → ローカル CLI ピアから再スキャンすると、`PATH` 上の **30 種 CLI**（国内向け 9 + グローバル 21）を検出します。TOML / JSON / YAML 設定の既定モデルを読み取り、破損したクロスアーキテクチャ npm shim を除外します。

- **ACP 暖プール（16 種）**：`kimi-code`、`opencode`、`gemini-cli`、`qoder`、`qwen-code`、`codebuddy`、`workbuddy`、`iflow`、`deepseek-harness`、`github-copilot`、`goose`、`kiro`、`auggie`、`kilo`、`vibe`、`rovo-dev`、および `codex` App Server。同一ディレクトリの追質問でプロセスを再利用し、3 分アイドルで自動解放します（各構成最大 2）。
- **読み取り専用の一括確認**：「一括テスト」は `plan` モードで順に疎通確認し、成功数と応答時間を表示します。
- **純粋チャット用サンドボックス**：ディレクトリ未指定時は `~/.mateone/pure-chat-sandbox` を使用し、無関係なリポジトリの走査を防ぎます。

![ローカル CLI ピア画面：検出済みバイナリ・プロトコル・認証状態](../../../public/screens/ja-cli.webp)

## 認証モードと環境変数の分離

入力欄下部でいつでも切り替えられます。環境変数は子プロセスごとに注入され、グローバルシェル設定を汚しません。

| 比較項目 | ネイティブ CLI 認証（既定） | ローカルブリッジ（`:8081`） |
| --- | --- | --- |
| 認証元 | 既存のローカルログイン（`claude login`、`codex login` 等） | MateOne 登録済みの API Key または Ollama / LM Studio / Magpie |
| 通信経路 | CLI 提供元の公式エンドポイントへ直接接続 | `llm-bridge`（`:8081`）が OpenAI / Anthropic / Gemini を相互変換 |
| 画像入力 | CLI ネイティブ引数（`codex -i`、`opencode -f`、`aider --read`） | `image_url` / `input_image` / `inlineData` を自動変換 |
| DLP 検査 | Base URL を `:8081` に向けた場合のみ対象 | 既定で `:8081` のローカル DLP を通過 |
| 向いている用途 | 既存サブスクリプション枠の活用 | ローカルモデルや単一 Key で全 CLI を駆動 |

![ネイティブ CLI 認証モード：既存ログインを再利用](../../../public/screens/ja-native.webp)

![ローカルブリッジモード：ローカルモデルや独自 Key で駆動](../../../public/screens/ja-local.webp)

> **注意**：`qoder` はカスタム Base URL の上書きに対応していません。その他の対応 CLI はブリッジ選択時に `agent-runtime` がループバック URL を自動注入します。

## セッション管理・文脈注入・エンジン引き継ぎ

- **必要最小限の文脈**：`@file`、`@git-diff`、`@memory`、`@skill`、`@mcp` で対象資料だけを添付します。
- **エンジン引き継ぎ**：`` `/handoff` `` で Claude Code・Codex・Pi・ACP 間で文脈を保ったまま切り替えます。
- **文脈圧縮**：長い会話は `` `/compact` `` で構造化サマリーへ圧縮します。
- **クラッシュ自動再開**：強制終了後の再起動時に、ローカル永続データから未完了タスクを再開します。

![プロジェクト資料を添付したチャット画面](../../../public/screens/ja-chat.webp)

![/ コマンドと @ コンテキスト添付パレット](../../../public/screens/ja-palette.webp)

## 次のステップ

- 30 種 CLI の対応状況：[30 種 CLI 互換マトリクス](../models/supported-clis.md)
- インストール・認証コマンド：[主要 CLI・モデル接続ガイド](../models/cli-setup-guides.md)
- 2 モデルの並列比較：[Arena モデル比較](arena.md)
- 送信前の機密マスク確認：[ローカル DLP マスキング](../security/dlp.md)
