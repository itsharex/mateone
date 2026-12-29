# 私有化部署与权限审计

读完这页，你可以用 Docker Compose 部署全栈团队版或「云端控台 + 本机桌面端」混合架构，满足生产密钥校验基线，并验证租户操作审计的 SHA-256 哈希链。

## 方式 A：全栈一体自托管

适用于内网小团队自行构建并运行完整工作台（运行目录：仓库根目录）。启动前先替换 `.env` 中的默认密钥：

```bash
test -f .env || cp .env.example .env
# Edit .env: set strong POSTGRES_PASSWORD, MATEONE_JWT_SECRET, MATEONE_CRYPTO_KEY
docker compose up --build -d
docker compose ps
```

若使用预构建镜像且免本地编译，可改用 `docker-compose.prebuilt.yml`（可按需加 `--profile ollama`）：

```bash
docker compose -f docker-compose.prebuilt.yml up -d
```

## 方式 B：云端控台 + 本机桌面端混合部署

只把登录、配额和审批部署在私有服务器，源码和 CLI 留在员工本机（运行目录：仓库根目录）：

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

## 生产安全基线与反向代理

| 安全项 | 要求 | 说明 |
| --- | --- | --- |
| 启动密钥校验 | 禁止使用默认弱密钥 | Java 控制平面在后端/生产模式下会直接拒绝启动 |
| `MATEONE_LOCAL_SKIP_ENABLED` | 生产环境必须设为 `false` | 禁用免登录 `local-skip` 接口 |
| `MATEONE_CORS_ALLOWED_ORIGINS` | 显式列出可信 Web 域名 | `tauri://localhost` 等桌面端源已内置放行 |
| 数据库迁移 | 自动执行 Flyway `V1..V7` | 含企业策略治理、共享记忆、流水线、审批卡与聚合指标表 |
| TLS 反向代理 | 仅暴露 HTTPS 入口 | 不要把 Postgres、Rust 执行端口或管理接口直接开放到公网 |

## 运维健康检查与 SHA-256 审计校验

部署完成后，在运维终端检查服务健康与审计链完整性：

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
curl -fsS http://127.0.0.1:18080/actuator/health
# Verify SHA-256 audit hash chain (requires valid admin JWT)
curl -fsS -H "Authorization: Bearer $ADMIN_TOKEN" http://127.0.0.1:18080/api/v1/audit/verify
```

> **注意**：`docker-compose.yml` 与本机个人模式共用宿主机 `8081–8084` 端口。切回个人模式前请运行 `docker compose stop`。

## 下一步

- 对比四种运行形态与执行位置：[单机模式 vs 私有团队模式](deployment-modes.md)
- 查看环境变量与本地文件清单：[配置文件 Schema](../support/config-schema.md)
- 了解四服务本地引擎与构建方式：[技术架构与桌面端构建](../support/architecture-dev.md)
