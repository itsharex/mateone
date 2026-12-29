# セルフホストと監査ガイド

Docker Compose でチーム全構成またはハイブリッド構成を構築し、本番セキュリティ基準と SHA-256 監査ハッシュチェーン検証を有効化できます。

## 方式 A：フルスタック一括セルフホスト

社内ネットワークで全サービスを起動する手順です（実行場所：リポジトリルート）。起動前に `.env` の既定秘密値を差し替えてください：

```bash
test -f .env || cp .env.example .env
# Edit .env: set strong POSTGRES_PASSWORD, MATEONE_JWT_SECRET, MATEONE_CRYPTO_KEY
docker compose up --build -d
docker compose ps
```

ビルド済みイメージを使う場合（任意で `--profile ollama` を追加可能）：

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

## 方式 B：クラウド制御 + ローカルデスクトップ構成

認証・予算・承認だけをサーバーに置き、コードと CLI は各端末で動かします（リポジトリルート）：

```bash
export POSTGRES_PASSWORD="replace-with-strong-db-password"
export MATEONE_JWT_SECRET="replace-with-32plus-random-bytes"
export MATEONE_CRYPTO_KEY="replace-with-32-byte-aes256-key"
export MATEONE_CORS_ALLOWED_ORIGINS="https://mateone.example.com,http://localhost:5173,tauri://localhost"
export MATEONE_LOCAL_SKIP_ENABLED="false"

docker compose -f docker-compose.backend.yml up --build -d
# Optional headless cloud Rust node:
# docker compose -f docker-compose.backend.yml --profile cloud-rust up --build -d
```

## 本番セキュリティ基準とリバースプロキシ

| 項目 | 要件 | 補足 |
| --- | --- | --- |
| 起動時シークレット検査 | 弱い既定値を禁止 | Java 制御平面は不備があると起動を拒否します |
| `MATEONE_LOCAL_SKIP_ENABLED` | 本番は `false` 必須 | 認証なし `local-skip` を無効化します |
| `MATEONE_CORS_ALLOWED_ORIGINS` | 信頼できるオリジンのみ指定 | `tauri://localhost` 等のデスクトップ送信元は自動許可 |
| DB マイグレーション | Flyway `V1..V7` 自動適用 | ポリシー・共有記憶・承認・集計指標テーブルを含む |
| TLS リバースプロキシ | HTTPS 入口のみ公開 | Postgres や Rust ポートを直接公開しないでください |

## 稼働確認と SHA-256 監査検証

運用端末からヘルスチェックと監査チェーン検証を実行します：

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
curl -fsS http://127.0.0.1:18080/actuator/health
# Verify SHA-256 audit hash chain (requires valid admin JWT)
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:18080/api/v1/audit/verify
```

> **注意**：`docker-compose.yml` は個人ローカルと同じ `8081–8084` を使用します。切り替える前に `docker compose stop` を実行してください。

## 次のステップ

- 4 つの構成比較：[個人モード vs プライベートチーム](deployment-modes.md)
- 環境変数とファイル一覧：[設定ファイルスキーマ](../support/config-schema.md)
- 技術構成とデスクトップビルド：[技術アーキテクチャとビルド](../support/architecture-dev.md)
