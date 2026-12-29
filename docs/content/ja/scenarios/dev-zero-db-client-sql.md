# DB クライアント不要：PostgreSQL・MySQL・Redis を自動検出し安全に監査

新しいマイクロサービスを引き継ぐと、PostgreSQL、Redis、ClickHouse、ローカル SQLite が混在していることは珍しくありません。別々の GUI ツールへ接続情報を転記するのは面倒ですし、AI に無防備で SQL を実行させるのも危険です。MateOne は OpenSSL 不要の純 Rust DB ワークベンチに自動検出・ER 図・3 層監査を内蔵しています。

![MateOne データベースワークベンチ：接続自動検出、複数タブ SQL、健全性診断、監査台帳。](../../../public/tutorials/v032/mateone-v032-database.png)

## シナリオ：初日に 3 種類の DB を把握する

クローンしたばかりの課金サービスは、`.env` に PostgreSQL、`docker-compose.yml` に Redis、監査用にローカル SQLite を持っています。コードを書く前に外部キー関係、遅いクエリの実行計画、生データの個人情報カラムを確認したい場面です。

## パスワードを貼らずに一括検出

1. **その他 → データベース** で **一括検出** を押すと、平文パスワードを出さずに `.env` や `docker-compose.yml` から接続先を認識します。
2. `postgres://`、`jdbc:mysql://`、ローカル `.db` パスを貼るだけでも自動識別でき、社内 DB は SSH トンネル経由で接続可能です。
3. PostgreSQL・MySQL・SQLite・ClickHouse・Redis・MSSQL・MongoDB すべて純 Rust 実装のため、`psql` や OpenSSL の別途導入は不要です。

## 複数タブ SQL・仮想グリッド・ER 図

- **スキーマとクエリ** ではテーブルと外部キーを並列取得し、PK/FK バッジ付きの SVG ER 図を描画します。チップをクリックして SQL に素早く挿入できます。
- 大量データも仮想スクロールで軽快に扱い、グリッド / JSON 表示切替や CSV・JSON・`INSERT SQL` 出力に対応します。
- 長引く SQLite クエリはネイティブ interrupt で即座に停止できます。

## エージェントに DB を触らせる前の 3 層ガード

- **AST SQL ガード**：実行前に構文解析し、未承認の `DROP`、`TRUNCATE`、`WHERE` なし `DELETE`/`UPDATE`、危険関数を遮断。SQLite はパス境界も強制します。
- **マスクと TOCTOU 承認**：機密列を 3 層でマスクし、書き込み系操作は **セキュリティと監査** の一回限り TOCTOU トークンが必須です（[コードレビュー](../workspace/diff-review.md)と同じ確認習慣）。
- **SHA-256 ハッシュチェーン台帳**：全実行クエリを改ざん検知可能な台帳に記録します。詳細は[マルチ DB ワークベンチ](../workspace/workbench-tools.md)。

## 実務のコツ

- 初回の調査は **データソース診断** と読み取り専用の `db_explain` から始める。
- 共有時は生スクリーンショットではなく、マスク済み CSV/JSON や診断レポートを渡す。
- 探索クエリには必ず `LIMIT` を付け、ER 図で外部キーのインデックス漏れを確認する。
