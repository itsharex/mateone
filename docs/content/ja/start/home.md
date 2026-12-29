# MateOne · 複数のエージェントをひとつに

まずモデルを 1 つ選んで質問します。Arena で 2 つの回答を比べ、ローカル CLI で原因を調べて差分を行ごとに確認できます。

[3 分クイックスタート](quickstart.md) [選ぶ理由](product.md) [ローカル DLP](../security/dlp.md)

## 01　プロジェクトへの接続

![01　プロジェクトへの接続](../../../public/diagrams/home-0.webp)

**画面** チームの会話とローカルファイルは異なる経路を通ります。[技術構成](../support/architecture-dev.md)

**Java** アカウント、会話、ワークフローを管理します。[接続設定](../support/config-schema.md)

**Rust** Git、ファイル、CLI、MCP を扱います。Magpie の転送先も確認しましょう。[ローカルツール](../models/supported-clis.md)

## 02　不具合の調査を分担する

![02　不具合の調査を分担する](../../../public/diagrams/home-1.webp)

**分担** 10秒のはずのボタンが6秒で消えます。実行前に権限と作業場所を確かめます。[チーム](../workspace/automation-and-goals.md)

**実装** 2件目の削除で最初のタイマーが解除されるか調べます。[会話](../workspace/cli-management.md)

**テスト** 0秒と6秒に削除し、9秒で最初のメモを戻します。2件目には7秒残ります。[例](product.md)

**確認** 両者の報告を確認し、修正版で再テストします。[レビュー](../workspace/diff-review.md)

## 最近の更新

- [起動手順](quickstart.md) Java 不要・ゼロテレメトリで起動し、30 種の CLI（16 種 ACP）を統一管理できます。
- [ローカルの定期実行](../workspace/automation-and-goals.md) 個人モードでも背後の Cron で動き続け、タブを閉じても実行されます。
- [並行作業・マルチモーダル・Arena PK](../workspace/cli-management.md) 4 プロトコル画像変換、ブラインド比較、差分ビュー、`.md` 出力、キュー送信に対応しました。
- [行コメント](../workspace/diff-review.md) 差分の行を選んで意見を送ります。
