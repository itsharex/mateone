# ローカル DLP マスキング

リクエストがクラウド LLM に送信される前に、MateOne のローカル Rust DLP エンジン（`127.0.0.1:8081`）が送信 JSON を走査し、秘密情報をプレースホルダーへ置換します。このページでは検査フロー、5 種の組み込みルール、`curl` によるドライラン検証、カスタム語句の設定方法を説明します。

## 検査フローとデータ境界

DLP 検査はローカルブリッジ（`:8081`）内で実行され、ポリシーと監査記録は `~/.mateone/dlp-policy.json`（環境変数 `MATEONE_DATA_DIR` で変更可能）へ一時ファイル経由で原子的に保存されます。

```mermaid
sequenceDiagram
  participant C as MateOne / CLI
  participant B as ローカル Rust ブリッジ (:8081)
  participant L as 監査記録 (dlp-policy.json)
  participant U as クラウド LLM API
  C->>B: 機密値を含むリクエストを送信
  B->>B: sanitize_json_payload()
  B->>L: マスク済みプレビューと件数のみ記録
  B->>U: <<DLP:CATEGORY:N>> のみを転送
  U-->>B: プレースホルダー付き応答を返却
  B->>B: restore_json_placeholders()
  B-->>C: ローカルで元の値を復元
```

- **ローカル宛て除外**：既定の `exemptLocalUpstreams: true` では `localhost`、`127.0.0.0/8`、`0.0.0.0`、`::1` 宛ての検査を省略します。
- **プロトコル項目保護**：`model`、`role`、`type`、`id`、`name`、`tool_use_id`、`tool_call_id`、`finish_reason`、`stop_reason`、`object`、`index` は置換対象外とし、ツール呼び出しを壊しません。

## 5 種の動作ポリシーと組み込みルール

### 動作ポリシー（`action`）

| 値 | 一致時の処理 | クラウド側の受信内容 | 用途 |
| --- | --- | --- | --- |
| `redact`（既定） | プレースホルダーへ置換。`reversibleRedaction` 有効時は応答時に復元 | `<<DLP:...>>` または `[REDACTED:...]` のみ | 日常開発で秘密値を外に出さない |
| `route_local` | ローカルモデル（Ollama / LM Studio / Magpie）へ迂回 | なし | 機密コードや社内障害ログ |
| `block` | 送信リクエストを拒否 | なし | 厳格なコンプライアンス環境 |
| `audit_only` | 原文を通過させ、マスク済み監査ログのみ記録 | 元のテキスト | 本格適用前の誤検知確認 |
| `off` | DLP 走査を無効化 | 元のテキスト | 検証用の基準測定のみ |

### 組み込みルール（既定ですべて有効）

| 設定キー | 検出対象 | 分類 | 監査マスク例 |
| --- | --- | --- | --- |
| `detectApiKeys` | `sk-ant-`、`sk-proj-`、`sk-`、`github_pat_`、`ghp_`、`gho_`、`glpat-`、`xoxb-`、`xoxp-`、`AIza`、`AKIA` | `API_KEY` | `sk-****cdef` |
| `detectPrivateKeys` | `-----BEGIN ... PRIVATE KEY-----` PEM ブロック | `PRIVATE_KEY` | `PEM-KEY****` |
| `detectCredentialsAndJwts` | `scheme://user:pass@host`、`Bearer <token>`（10 文字以上）、`eyJ...` JWT（24 文字以上）、`api_key` / `access_token` / `refresh_token` / `client_secret` / `private_key` / `token` / `secret` / `password` / `jwt` の代入 | `CREDENTIAL` | `adm****Pass` |
| `detectPrivateIps` | RFC 1918 プライベート IPv4：`10.0.0.0/8`、`172.16.0.0/12`、`192.168.0.0/16` | `PRIVATE_IP` | `10.20.*.*` |
| `detectPii` | 中国 18 桁身分証（GB 11643 検査）、11 桁携帯（`1[3-9]...`）、16–19 桁カード番号（Luhn 検査）、米国 SSN（`ddd-dd-dddd`） | `PII` | `138****5678` |

## 前後比較とドライラン検証

| 元の入力 | 可逆モード（`reversibleRedaction: true`） | 非可逆モード（`reversibleRedaction: false`） |
| --- | --- | --- |
| `sk-proj-demo1234567890abcdef` | `<<DLP:API_KEY:1>>` | `[REDACTED:API_KEY]` |
| `postgres://admin:S3cr3tPass@10.20.3.4:5432/prod` | `postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod` | `postgres://[REDACTED:CREDENTIAL]@[REDACTED:PRIVATE_IP]:5432/prod` |
| `Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.sig` | `Authorization: Bearer <<DLP:CREDENTIAL:1>>` | `Authorization: Bearer [REDACTED:CREDENTIAL]` |
| `http://192.168.10.25:8080` | `http://<<DLP:PRIVATE_IP:1>>:8080` | `http://[REDACTED:PRIVATE_IP]:8080` |

任意のターミナルでドライラン検査を実行できます（`record: false` で統計を汚しません）：

```bash
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/scan \
  -H 'Content-Type: application/json' \
  -d '{
    "text": "Connect postgres://admin:S3cr3tPass@10.20.3.4:5432/prod using sk-proj-demo1234567890abcdef",
    "targetUpstream": "https://api.openai.com/v1/chat/completions",
    "record": false
  }'
```

応答例：

```json
{
  "hit": true,
  "localExempt": false,
  "wouldAction": "redacted",
  "findings": [
    {
      "category": "api_key",
      "label": "OpenAI Project Key",
      "previewMasked": "sk-****cdef",
      "count": 1
    },
    {
      "category": "credential",
      "label": "URL Credential",
      "previewMasked": "adm****Pass",
      "count": 1
    },
    {
      "category": "private_ip",
      "label": "Private IPv4",
      "previewMasked": "10.20.*.*",
      "count": 1
    }
  ],
  "redactedText": "Connect postgres://<<DLP:CREDENTIAL:2>>@<<DLP:PRIVATE_IP:3>>:5432/prod using <<DLP:API_KEY:1>>",
  "replacementCount": 3
}
```

## ポリシー設定・カスタム語句・監査記録

`PUT http://127.0.0.1:8081/v1/dlp/config` で `~/.mateone/dlp-policy.json` を更新します：

```bash
curl -fsS -X PUT http://127.0.0.1:8081/v1/dlp/config \
  -H 'Content-Type: application/json' \
  -d '{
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
  }'
```

集計と直近 50 件のマスク済みイベントを取得、またはポリシーを残したままリセットします：

```bash
# Inspect aggregate counters and latest 50 masked audit events
curl -fsS http://127.0.0.1:8081/v1/dlp/summary

# Reset counters and events while keeping your policy config
curl -fsS -X POST http://127.0.0.1:8081/v1/dlp/reset
```

監査記録には `previewMasked`・分類・件数・宛先ホスト・処理結果のみを保存し、元の秘密値は保存しません。

> **既知の境界**：
> 1. `customTerms` は Unicode 大文字小文字を区別しない**文字列部分一致**（2 文字以上・重複除去）で、正規表現ではありません。
> 2. `:8081` を経由せずクラウドへ直接通信する外部 CLI は HTTP DLP の対象外です。Base URL を変更できる CLI は `http://127.0.0.1:8081` に向けるか、MateOne 管理モードで実行してください。

[TODO: 截图/GIF - 設定 → セキュリティと DLP パネル。動作切替・5 ルールトグル・カスタム語句・直近 50 件の監査ログを注記]

## 次のステップ

- 導入から初回タスクまで：[3 分クイックスタート](../start/quickstart.md)
- ローカル保存先の確認：[ローカルデータと保存境界](data-privacy.md)
- 誤検知や接続トラブルの解決：[トラブルシューティング](../support/troubleshooting.md)
