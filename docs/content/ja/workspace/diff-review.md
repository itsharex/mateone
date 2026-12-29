# Diff レビューとコード反映

このページを読むと、MateOne 内蔵の Rust 製コード＆Git ワークベンチで大規模リポジトリを高速に閲覧し、Git ロググラフ・Blame・行単位コメントを使って Worktree 分離で安全に反映・ロールバックできます。

## Rust 製コード＆Git ワークベンチ機能

「その他 → コードと Git」（または右パネル「コードと端末 → Diff」）を開くと、重い IDE を起動せずにコミットとレビューを完結できます。

| モジュール | 主な機能 | ショートカット / 入口 |
| --- | --- | --- |
| Commit パネル | ステージ切替・未追跡ファイルの右クリック削除・コミット後自動更新 | `⌘Enter` / `Ctrl+Enter` でコミット |
| Git Log グラフ | ブランチ・マージ線（`--no-ff` の完全 Diff 含む）、履歴絞り込み | コードと Git → 履歴 |
| 2 ペイン Diff と行コメント | 分割/統合切替、対象行への指摘コメント作成 | `` `/diff` `` / `` `/review` `` |
| コードリーダー＆Blame | 大規模ファイルの高速表示、行ごとの作成者・日時表示 | ファイルツリー / OS 右クリック連携 |
| PR ワークベンチ | コード閲覧画面に統合し、会話からの修正と直結 | コードと Git → PR |

## 差分レビュー・行コメント・部分反映

1. `` `/diff` `` で現在の変更を開き、`` `/review` `` で `@git-diff` を添付してレビューを開始します。
2. 気になる行を選択してコメントを記入し、入力欄で内容を確認してから CLI へ送信します。
3. 検証済みの変更だけを取り込み、不要なファイルは未ステージのままにするか破棄します。

![Diff レビュー画面：行ごとの差分確認とコメント添付](../../../public/screens/ja-diff.webp)

[TODO: 截图/GIF - Rust 製コード＆Git ワークベンチ。Git Log トポロジ、2 ペイン Diff、右クリックメニューを注記]

## Worktree 分離と安全なロールバック

複数ファイルのリファクタリングや並列実験では独立した Git Worktree を使い、メイン作業ツリーを保護します。マージ・差し戻し前にリポジトリルートで状態を確認できます：

```bash
# Inspect branch status, worktrees, and merge commit diff safely
git status -s
git worktree list
git log --oneline --graph -n 10
```

> **注意**：`--no-ff` マージコミットの差分取得には `-m --first-parent` を使用しています。Worktree フォルダが外部で削除された場合は `500` を出さず親リポジトリへ自動フォールバックします。

## 次のステップ

- SSH・DB・API テストを同画面で使う：[統合開発ワークベンチ](workbench-tools.md)
- 機械ゲート付きレビュー手順：[敵対的レビュー](../playbooks/adversarial-review.md)
- 衝突しない並列実装：[並列 Worktree](../playbooks/parallel-worktrees.md)
