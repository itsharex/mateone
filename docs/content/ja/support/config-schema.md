# 設定ファイルスキーマ

`~/.mateone/` 配下の主要設定ファイル、`dlp-policy.json` の完全な JSON 例、環境変数とデフォルトポート割り当てのリファレンスです。

## `~/.mateone/` 主要ファイル一覧

既定のルートは `~/.mateone/` です（`MATEONE_DATA_DIR` で上書き可能）：

| ファイル | 担当サービス | 形式 | 用途 | バックアップ |
| --- | --- | --- | --- | --- |
| `dlp-policy.json` | `llm-bridge` (`:8081`) | JSON | DLP ポリシーと直近 50 件のマスク監査ログ | 推奨 |
| `local-workspace.json` | `agent-runtime` (`:8082`) | JSON | 個人セッション・作業領域設定 | 推奨 |
| `memory.db` | `agent-runtime` (`:8082`) | SQLite | プロジェクト記憶・索引 | 推奨 |
| `schedules.json` | `agent-runtime` (`:8082`) | JSON | ローカル Cron 定義 | 推奨 |
| `workflows.json` | `agent-runtime` (`:8082`) | JSON | ワークフロー登録情報 | 推奨 |
| `api_studio.json` | `agent-runtime` (`:8082`) | JSON (`0600`) | API コレクション・環境・マスク履歴 | 任意 |
| `ssh-secrets.vault.json` | `agent-runtime` (`:8082`) | JSON | SSH 認証情報保管庫 | 暗号化保管推奨 |
| `known-hosts.json` | `agent-runtime` (`:8082`) | JSON | SSH ホスト鍵情報 | 推奨 |
| `remote-access.json` | `relay` (`:8083`) | JSON | リモート端末接続設定 | 任意 |
| `agent-cli-state.json` | `agent-runtime` (`:8082`) | JSON | CLI スキャンキャッシュ | 不要 |
| `desktop-daemon.log` | Desktop / Daemon | Log | デーモン稼働ログ | 不要（調査用） |

## `dlp-policy.json` 完全例

ファイル名：`~/.mateone/dlp-policy.json`（`config` は `rust/crates/llm-bridge/src/dlp.rs` の `DlpConfig` に対応）：

```json
{
  "config": {
    "enabled": true,
    "action": "redact",
    "reversibleRedaction": true,
    "strictLocalOnly": false,
    "exemptLocalUpstreams": true,
    "detectApiKeys": true,
    "detectPrivateKeys": true,
    "detectCredentialsAndJwts": true,
    "detectPrivateIps": true,
    "detectPii": true,
    "customTerms": ["Project-Apollo", "internal.corp.local"]
  },
  "totalScanned": 0,
  "totalHits": 0,
  "totalRedacted": 0,
  "totalLocalRerouted": 0,
  "totalBlocked": 0,
  "categoryCounts": {},
  "recentEvents": []
}
```

| フィールド | 型 | 既定値 | 説明 |
| --- | --- | --- | --- |
| `action` | string | `"redact"` | `off` / `audit_only` / `redact` / `route_local` / `block` |
| `reversibleRedaction` | bool | `true` | `true` は `<<DLP:CAT:N>>` で応答時に復元、`false` は `[REDACTED:CAT]` |
| `strictLocalOnly` | bool | `false` | 機密送信をローカル強制または遮断 |
| `exemptLocalUpstreams` | bool | `true` | `localhost`・`127.0.0.0/8`・`0.0.0.0`・`::1` を検査除外 |
| `customTerms` | string[] | `[]` | Unicode 大文字小文字無視の文字列部分一致（2 文字以上） |

## 環境変数とポート一覧

| 変数 / ポート | 既定値 | 対象 | 説明 |
| --- | --- | --- | --- |
| `MATEONE_DATA_DIR` | `~/.mateone` | Rust 全サービス | ローカル保存先を上書き |
| `MATEONE_BRIDGE_ADDR` | `127.0.0.1:8081` | `llm-bridge` | プロキシ・DLP の待機アドレス |
| `MATEONE_LOCAL_TOKEN` | 空 | `mcp-gateway` / `agent-runtime` | ループバック `:8084/mcp` 用トークン |
| `POSTGRES_PASSWORD` | なし | Java / Compose | DB パスワード（本番必須） |
| `MATEONE_JWT_SECRET` | なし | Java / Compose | JWT 秘密鍵（32 バイト以上） |
| `MATEONE_CRYPTO_KEY` | なし | Java / Compose | AES-256 主鍵（32 バイト） |
| `MATEONE_CORS_ALLOWED_ORIGINS` | なし | Java / Compose | 許可する Web オリジン |
| `MATEONE_LOCAL_SKIP_ENABLED` | `true`（開発） | Java / Compose | 本番は `false` 必須 |
| `:8081` / `:8082` / `:8083` / `:8084` | ループバック | Rust 実行面 | `llm-bridge` / `agent-runtime` / `relay` / `mcp-gateway` |
| `:5173` / `:3000` / `:18080` | 開発 / Compose | Web & Java | Vite Dev / Compose Web / Java 制御平面 |

## 次のステップ

- DLP 設定のドライラン検証：[ローカル DLP マスキング](../security/dlp.md)
- Compose 環境変数の設定：[セルフホストと監査ガイド](../engineering/self-hosting.md)
- ポート競合や設定エラー対応：[トラブルシューティング](troubleshooting.md)
