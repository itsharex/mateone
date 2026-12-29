# 統合開発ワークベンチ

このページを読むと、MateOne 内蔵の複数 DB ワークベンチ、API/HAR テスト、SSH/SFTP、コンテナ・統合ログ、`⌘K` オフラインツールを使って外部ツールへの切り替えを減らせます。

## 内蔵モジュール一覧

| モジュール | 入口 | 置き換え対象 | 主な機能 |
| --- | --- | --- | --- |
| 複数 DB ワークベンチ | その他 → コードと Git → データベース（`` `/db` ``） | DB クライアント | 自動検出・SSH トンネル・AST 安全 SQL・ER 図 |
| API & QA スタジオ | その他 → API とテスト | HTTP デバッグツール | cURL/OpenAPI 3.x 取込・環境変数・4 アサーション・HAR 比較 |
| SSH 運用ワークベンチ | その他 → 運用ワークベンチ | SSH / SFTP ソフト | 端末・SFTP 編集・AI コマンド検査 |
| コンテナ & 統合ログ | 運用ワークベンチ → コンテナ / ログ | コンテナ GUI・ログビューア | 読み取り専用一覧・TraceID 絞込・AI 原因分析 |
| `⌘K` オフラインツール | `⌘K` / `Ctrl+K`（右ペイン全画面対応） | Web 変換サイト | 6 種のオフラインユーティリティ |

## 複数 DB ワークベンチと 3 層安全監査

`` `/db` `` または「その他 → コードと Git → データベース」から PostgreSQL・MySQL・SQLite・Redis・ClickHouse に接続できます。

- **3 層安全ガード**：AST 解析で既定を読み取り専用に保ち、破壊的操作は明示確認と監査記録を必須化します。
- **複数タブ SQL エディタ**：タブ永続化、テーブル/列のワンクリック挿入、履歴・お気に入り（`⌘Enter` / `Ctrl+Enter` 実行）。
- **ER 図と出力**：外部キーから PK/FK 付きの ER 図を生成し、結果を CSV / JSON / `INSERT SQL` で出力できます。

[TODO: 截图/GIF - 複数 DB ワークベンチの SQL コンソールと ER 図切替。AST 監査表示と出力ボタンを注記]

## API テスト・HAR 比較・PRD 受入

- **HTTP ランナー**：`{{var}}` 置換、複数行 cURL / OpenAPI 3.x 取込、2 MiB 上限、機密ヘッダ自動マスク、4 種アサーション（`status_equals`・`max_latency_ms`・`body_contains`・`json_path_equals`）。
- **HAR 差分比較**：Baseline と Candidate を比較し、遅延・失敗リクエストを抽出して再実行できます。
- **PRD 受入チェック**：AC の状態遷移を管理し、Markdown レポート出力と会話での漏れ調査に対応します。

## SSH 運用・統合ログ・`⌘K` ツール

- **コンテナ & K8s**：ID / Namespace / Pod 名を厳格検証し `sh -c` を使いません。未導入環境では安全に縮退します。
- **統合ログ検索**：`docker`・`k8s`・`db_audit` および許可されたローカル `.log` / `.jsonl` を JSON 解析と TraceID で検索します。
- **オフラインツール 6 種**：`⌘K` / `Ctrl+K` で JWT 解析、Cron 予測、JSON Diff、正規表現、エンコード/日時変換、ローカルポート確認（PID ≤ 1 とコアポートを保護）。

> **注意**：`⌘K` ツールは完全にローカルメモリで動作し、JWT や JSON を外部へ送信しません。

## 次のステップ

- 実践例：[開発ツール 6 種を置換](../scenarios/dev-all-in-one-workspace.md) · [DB クライアント不要の SQL 監査](../scenarios/dev-zero-db-client-sql.md)
- QA 検証：[HAR 比較と PRD 受入](../scenarios/qa-har-diff-and-prd-acceptance.md)
- ショートカット一覧：[ショートカットとコマンド](../support/shortcuts.md)
