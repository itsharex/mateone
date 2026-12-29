# 技術アーキテクチャとビルド

コントリビュータおよびリリース担当者向けに、4 サービス構成のローカル Rust 実行面、ソース開発・検証コマンド、Tauri デスクトップビルド手順をまとめます。

## 4 サービス構成のローカルエンジンと制御平面

MateOne は `rust/`（4 つの常駐ローカルサービス）、`apps/web/`（React 19 + Vite 8）、任意の `java/` 制御平面（JDK 21）、`apps/desktop/`（Tauri シェル）で構成されます。

[![MateOne 全体アーキテクチャ図](../../../public/architecture.ja.png)](../../../public/architecture.ja.svg)

[![デスクトップアプリとローカルエンジンの連携図](../../../public/diagrams/ja-desktop.png)](../../../public/diagrams/ja-desktop.svg)

## ソース開発と検証コマンド

前提環境：Rust `1.95+`、Node.js `22.12+`、Python `3.10+`（Java バックエンドも動かす場合のみ JDK 21 + Maven `3.9+`）。リポジトリルートで実行：

```bash
make doctor        # Check toolchain, ports, Ollama, and 30 CLIs
make dev-local     # Java-free local dev (Rust :8081-8084 + Web :5173)
make dev           # Full stack (Rust + Java :18080 + Web :5173)
make harness       # Fast static architecture & i18n checks
make harness-full  # Static checks + Rust/Java/Web tests and builds
```

> **注意**：`java/` を手動起動する場合、モジュールをまたぐ変更後は `mvn -DskipTests install` を先に実行してください。

## デスクトップビルドと署名・公証

[![デスクトップビルド手順図](../../../public/diagrams/desktop-build.ja.png)](../../../public/diagrams/desktop-build.ja.svg)

マルチプラットフォームビルドとキャッシュ整理コマンド（リポジトリルート）：

```bash
# Build signed & notarized installers (check flags in script header first)
bash scripts/desktop-release.sh --all --notarize --keep-cache

# Clean large local build caches after release verification
bash scripts/desktop-clean.sh --deep
```

## 次のステップ

- チーム・ハイブリッド構築：[セルフホストと監査ガイド](../engineering/self-hosting.md)
- 環境変数と設定一覧：[設定ファイルスキーマ](config-schema.md)
- リリース履歴：[変更履歴](changelog.md)
