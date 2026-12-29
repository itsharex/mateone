# 自動化・目標ループ・成果物

このページを読むと、旧チーム画面を置き換える「パートナー＆グループ」と `` `/goal` `` ループ、ローカル Cron、`.mateone/workflows`、承認ゲート、Artifacts とデバイス状態を扱えます。

## パートナー連携と `/goal` 自律ループ

独立した旧「エージェントチーム」画面は廃止し、左サイドバーの「パートナーとグループ」と `` `/goal` `` に統合しました。

- **パートナーとグループ**：既定 CLI・役割プロンプト・作業ディレクトリを個別設定し、履歴を分けて協業します。
- **`` `/goal` `` ループ**：複数ステップの目標に定期チェックポイントを設定し、強制終了後の再起動時に自動再開します。

![パートナー設定：既定エンジン・役割説明・スキルを紐付け](../../../public/screens/ja-companion.webp)

![パートナー作成ダイアログ：ローカル CLI を指定して追加](../../../public/screens/ja-hire.webp)

## ローカル Cron と組み込みワークフロー

- **ローカル Cron**：`~/.mateone/schedules.json` に保存され、タブを閉じても `agent-runtime`（`:8082`）が稼働していれば定期実行されます。
- **ワークフロー（`` `/workflow` ``）**：再現性の高い手順を `.mateone/workflows` に定義し、MCP やプラグインと組み合わせます。
- **承認ゲート**：書き込み・公開・外部通知の前で一時停止し、人間の確認を求めます。

![定期タスク管理：Cron 式と実行内容の設定](../../../public/screens/ja-schedule.webp)

![ワークフロー承認ステップ：状態確認と実行判断](../../../public/screens/ja-workflow.webp)

![ツール実行承認：高リスク操作前の確認画面](../../../public/screens/ja-approval.webp)

## Artifacts 成果物とデバイス状態

- **Artifacts**：HTML プロトタイプ、SVG、React、PPTX、3D シーンを一覧管理します（詳細は [Blender 3D と MCP](blender-mcp.md)）。
- **デバイス状態**：`relay`（`:8083`）経由で接続済み端末やリモートタスクの状態を確認できます。

> **注意**：旧 `orca` および旧 `workflow` URL はこのページへ自動リダイレクトされます。

## 次のステップ

- MCP 連携 3D モデリング：[Blender 3D と MCP](blender-mcp.md)
- チーム承認とセルフホスト：[セルフホストと監査ガイド](../engineering/self-hosting.md)
- 夜間監査の運用例：[自動化エンジニアリング巡回](../playbooks/scheduled-engineering-audits.md)
