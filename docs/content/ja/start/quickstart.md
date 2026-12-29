# 3 分クイックスタート

3〜5 分で MateOne を個人ローカルモード（Java 不要・DB 不要・テレメトリなし）で起動し、端末内のコーディング CLI を自動検出して、行単位の Diff レビュー付き初回タスクまで完了できます。

## 1 分目：インストールと起動

| 導入方法 | 対応環境・前提 | 特徴 |
| --- | --- | --- |
| デスクトップ版（推奨） | macOS（署名・公証済み `.dmg`）、Windows（`.exe`）、Linux（`.deb` / `.rpm`） | ローカル Rust エンジンを自動起動 |
| CLI スクリプト | macOS / Linux（x86_64、ARM64） | バイナリと Web バンドルをまとめて導入 |
| ソースから起動 | Git、Make、Rust stable、Node.js 22.12+、npm | デバッグや改変が可能 |

デスクトップ版は GitHub Releases から取得してください。CLI スクリプトまたはソース版は次のいずれかを実行します（実行場所：リポジトリルートまたは任意ディレクトリ）：

```bash
# Option A: Install release CLI + web bundle (macOS / Linux)
bash scripts/install.sh && "$HOME/.local/bin/mateone" start --open
```

```bash
# Option B: Run from source (repo root)
git clone https://github.com/mateaix/mateone.git
cd mateone
npm --prefix apps/web ci
make start
```

ソース版を起動したら `http://127.0.0.1:5173/chat?mode=local` を開きます。

> **注意**：ローカル Rust エンジンは `8081–8084` 番ポートを使います（`:8081` は `llm-bridge` と DLP、`:8082` は `agent-runtime`、`:8083` は `relay`、`:8084` は `mcp-gateway`）。Docker Compose 版を起動中の場合は先に `docker compose stop` で停止してください。

## 2 分目：エンジン確認と CLI 自動検出

別ターミナルで `:8081` と `:8082` の稼働を確認します：

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
```

正常応答の例：

```json
{"status":"ok"}
```

起動時に MateOne は `PATH` 上の **30 種の AI コーディング CLI**（`claude`、`codex`、`gemini`、`kimi`、`qwen`、`dsh`、`aider`、`opencode` など）と `Ollama`（`:11434`）、`LM Studio`（`:1234`）、`Magpie` を自動検出します。既存のログイン状態をそのまま利用し、認証情報を外部へコピーしません。

| 現在の端末環境 | 操作 |
| --- | --- |
| `claude` / `codex` / `gemini` 導入済み | 入力欄下のエンジン切替から直接選択 |
| Ollama / LM Studio 稼働中 | 設定 → モデルプロバイダで検出結果を確認 |
| クラウド API Key のみ保有 | [API プロバイダ接続](../models/cli-setup-guides.md) で Key と URL を登録 |

[TODO: 截图/GIF - MateOne 設定画面のローカル CLI 自動検出一覧。準備完了ドット・プロトコル種別（ACP / JSON-RPC）・ログインボタンを注記]

## 3 分目：初回タスクと Diff レビュー

1. 「新規」を押し、ローカルの Git リポジトリを選択します。まず `` `/files` `` を送信して書き込み権限なしでファイル一覧が読めることを確認します。
2. 入力欄下で検出済みの CLI（`Claude Code` や `Codex CLI` など）またはモデルを選び、権限モードは「毎回確認（既定）」のままにします。
3. 以下の読み取り専用プロンプトを送信します：

```text
まず読み取り専用で現在のリポジトリを確認してください：
1. トップレベルの主要エントリファイルと役割を 5 行以内で列挙する。
2. README.md 内の誤字または古い記述を 1 か所見つける。
3. git commit は実行せず、修正案の Diff のみ提示する。
```

4. 右側の「コードと端末 → Diff」で行ごとの差分を確認し、問題なければ適用または破棄します。

[TODO: 截图/GIF - 左のチャット送信と右の Diff パネル（追加・削除行の強調と承認／破棄ボタン）]

> **注意**：クラウド CLI や API プロバイダを使う場合、プロンプトとコード片は提供元へ送信されます。非公開リポジトリを扱う前に [ローカル DLP マスキング](../security/dlp.md) の有効状態（既定 `redact`）を確認してください。

## 確認チェックリストと次のステップ

| 確認項目 | 合格条件 |
| --- | --- |
| ローカルエンジン稼働 | `curl http://127.0.0.1:8081/health` と `:8082/health` が `{"status":"ok"}` を返す |
| CLI / モデル準備完了 | 入力欄下に 1 件以上の CLI またはモデルが表示される |
| リポジトリ読取 | `` `/files` `` でファイル一覧を取得できる |
| 初回ループ完了 | 応答が表示され、Diff パネルで変更行を確認できる |

- 機密値のマスキングとカスタム語句設定：[ローカル DLP マスキング](../security/dlp.md)
- 2 つのモデルの回答を並列比較：[Arena モデル比較](../workspace/arena.md)
- Diff 行へのインラインコメント：[コードレビュー](../workspace/diff-review.md)
- ポート競合や検出失敗の解決：[トラブルシューティング](../support/troubleshooting.md)
