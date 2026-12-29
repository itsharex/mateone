# コア概念

このページを読むと、MateOne の 6 つの基本概念（Workspace、CLI Adapter、Local Bridge、Arena、DLP Rule、Permission Mode）と、ローカルデータ平面・チーム制御平面の境界を整理できます。

## 基本概念一覧

| 概念 | 役割 | 保存先またはポート |
| --- | --- | --- |
| `Workspace` | 会話に紐づくローカル Git リポジトリやフォルダ。未指定時は `~/.mateone/pure-chat-sandbox` を使用 | `~/.mateone/local-workspace.json` |
| `CLI Adapter` | 30 種の AI コーディング CLI を統一管理し、`PATH` 検出・認証確認・ACP 暖プールを担う | `:8082`（`agent-runtime`） |
| `Local Bridge` | OpenAI Chat / Responses、Anthropic Messages、Gemini の 4 プロトコルと画像を相互変換 | `:8081`（`llm-bridge`） |
| `Arena` | 同一プロンプトを 2 モデル/CLI で並列実行し、ブラインド比較・差分・`.md` 出力に対応 | ローカルセッション保存 |
| `DLP Rule` | `:8081` からクラウドへ送信する前に機密情報をマスク・遮断し、マスク済み監査ログを記録 | `~/.mateone/dlp-policy.json` |
| `Permission Mode` | ファイル書き込み・DB 操作・コマンド実行時の確認レベルを統一制御 | セッション単位 |

## データ平面と制御平面

個人モードはローカル Rust データ平面（`:8081–:8084`）のみで動作します。チームでのアカウント・枠・監査が必要な場合のみ Java 制御平面（`:18080`）を追加します。

```mermaid
flowchart TD
  UI["デスクトップ / Web UI"] --> R81["llm-bridge (:8081) 4 方式変換 + DLP"]
  UI --> R82["agent-runtime (:8082) 30 CLI / Git / DB / SSH"]
  UI --> R83["relay (:8083) マルチデバイス中継"]
  UI --> R84["mcp-gateway (:8084/mcp) 17+ ローカルツール"]
  UI -.->|"チーム運用時"| J["Java 制御平面 (:18080) 認証 / 枠 / 監査"]
```

> **注意**：ハイブリッド構成でもリモートの Java サーバーが端末のリポジトリを直接マウントすることはありません。ファイル操作と CLI 実行は常に手元の `:8082` で行われます。

## 権限モードと安全境界

| モード値 | 表示名 | ファイル変更・コマンド実行 | 推奨シーン |
| --- | --- | --- | --- |
| `default` | 毎回確認 | 書き込みや高影響コマンドの前に一時停止 | 初回利用や重要コードの編集 |
| `plan` | 計画のみ | 読み取りと計画提示のみ。書き込み不可 | 設計確認・CLI 一括疎通確認 |
| `auto` | 自動承認 | 低リスク操作は通過、破壊的操作は確認停止 | 通常の機能開発とテスト |
| `bypassPermissions` | フルアクセス | 対話確認をスキップして実行 | 隔離コンテナや一時 Worktree 限定 |

## 次のステップ

- 導入から初回タスクまで：[3 分クイックスタート](quickstart.md)
- CLI 検出・認証・引き継ぎ：[複数 CLI の統合管理](../workspace/cli-management.md)
- 送信前の機密マスク設定：[ローカル DLP マスキング](../security/dlp.md)
- 30 種 CLI 対応表：[30 種 CLI 互換マトリクス](../models/supported-clis.md)
