# トラブルシューティング

エラーコードと症状別に、認証切れ・ポート競合（`8081–8084`）・`127.0.0.1` プロキシ干渉・CLI 未検出・DLP 誤検知を素早く切り分けます。

## エラーコード索引

| コード / 症状 | 主な原因 | 対処 |
| --- | --- | --- |
| `[CLI_LOGIN_REQUIRED]` | ネイティブ認証が未設定または期限切れ | 端末でログインするか、ローカルブリッジ（`:8081`）へ切替 |
| `[CLI_RATE_LIMITED]` | 上流の `429` 制限または枠切れ | 時間をおいて再試行、または別モデルへ切替 |
| `[CLI_MODEL_UNAVAILABLE]` | モデル ID 不正または権限不足 | モデル一覧を確認するか `auto` を選択 |
| `[CLI_UPSTREAM_UNREACHABLE]` | タイムアウト・`502/503/504`・停止中 | `:8081`・Ollama(`:11434`)・Magpie(`:3425`) とプロキシ除外を確認 |
| `[CLI_TOOL_LOOP_DETECTED]` | 進展のない同一種ツール呼び出しが 4 回以上連続 | 依頼範囲を絞るか `default` / `plan` へ戻す |
| `[CLI_TURN_STALLED]` | 120 秒以上 stdout なしのため自動停止 | 再試行、または別 CLI へ切替 |
| `EADDRINUSE` / ポート競合 | `docker compose` 等が `8081–8084` を占有 | `lsof` で PID 確認、または `docker compose stop` |
| 空応答 / タイムアウト | グローバル HTTP プロキシが `127.0.0.1` を捕捉 | `NO_PROXY=127.0.0.1,localhost,::1` を設定 |

## 1 分診断コマンド

任意のターミナルで 4 サービス・ポート・CLI パスを確認できます（リポジトリルートでは `make doctor` も利用可）：

```bash
# 1. Check all four local Rust services
for port in 8081 8082 8083 8084; do
  printf ":%s -> " "$port"
  curl -fsS --max-time 2 "http://127.0.0.1:$port/health" || echo "DOWN"
done

# 2. Find processes occupying 8081-8084 (macOS / Linux)
lsof -nP -iTCP:8081-8084 -sTCP:LISTEN

# 3. Verify CLI binaries on PATH
for bin in claude codex gemini kimi qwen dsh opencode; do
  command -v "$bin" || echo "missing: $bin"
done
```

![診断画面：サービス稼働状態とローカル環境のチェック](../../../public/screens/ja-diagnostics.webp)

![ポート確認画面：8081-8084 の使用状況](../../../public/screens/ja-ports.webp)

## よくある個別トラブル

- **端末で動くのに検出されない**：`command -v <cmd>`（Windows は `where.exe`）のフルパスをカードへ入力します。破損 npm shim は再インストールしてください。
- **DLP の誤検知**：`POST http://127.0.0.1:8081/v1/dlp/scan`（`"record": false`）で一致ルールを確認し、調整中は `audit_only` を使います。
- **外部 CLI が DLP を経由しない**：Base URL を `http://127.0.0.1:8081` に設定するか、MateOne のブリッジモードで実行してください。
- **フォルダ未指定でリポジトリを走査する**：ワークスペース解除時は `~/.mateone/pure-chat-sandbox` が使われることを確認します。

## 次のステップ

- 環境変数とポート一覧：[設定ファイルスキーマ](config-schema.md)
- 30 種 CLI の認証手順：[30 種 CLI 互換マトリクス](../models/supported-clis.md)
- DLP 検証手順：[ローカル DLP マスキング](../security/dlp.md)
