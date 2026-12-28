# 解決ノウハウを資産化する：SKILL.md スキル複利術

環境構築や署名オプション、テスト手順を毎回エージェントに教え直していませんか？検証済みの複数ステップ手順を `SKILL.md` として `/skills` に残すと、次回からゼロではなく途中から始められます。

## `/memory`・`/skills`・`/app` の使い分け

| 種類 | 向いている内容 | 例 |
| --- | --- | --- |
| **`/memory`** | 短い規約・不変条件・禁止事項 | 「Rust 本番コードで `unwrap()` 禁止」 |
| **`/skills`** | 再利用する多段階手順・コマンド・落とし穴 | 「Blender 5.x ヘッドレス描画」「macOS 署名と公証」 |
| **`/app`** | 役割向けにまとめたワンクリックパッケージ | 「Blender 3D 制作」「フルスタック開発」 |

実例は[文脈と記憶](./context-and-memory.md)と[Blender 3D と MCP](../workspace/blender-mcp.md)を参照してください。

## 価値の高い `SKILL.md` テンプレート

難しいトラブルを解消した直後に、そのまま `SKILL.md` を作らせます。

```text
---
name: rust-xplat-release-check
description: Run MateOne cross-platform checks before promoting a release version.
---
# Trigger
Use when preparing a release, adding OS-specific drivers, or modifying automation modules.

# Steps
1. Run `python3 scripts/check_automation_cross_platform.py`.
2. Run `cargo test -p mateone-agent-runtime --lib`.
3. Inspect `git status --short` to ensure no local scratch files are staged.

# Known pitfalls
- Always check Windows backslash paths when sanitizing uploaded filenames.
- Preserve existing Developer ID signing identity on macOS so TCC permissions survive.
```

## インポート・単体検証・パートナー連携

1. `/skills` で `SKILL.md` を取り込んで保存します。
2. **新規スレッド**でそのスキルを有効化し、過去の会話なしで再現できるか確認します。
3. よく使うスキルはパートナーや `/app` カードに紐づけて再利用します。

## ツール更新に合わせて保守する

古いスキルは無いより危険です。引数やスクリプト名が変わったらすぐ更新し、不要手順を削ります。[自動エンジニアリング監査](./scheduled-engineering-audits.md)と組み合わせると劣化を早期に見つけられます。
