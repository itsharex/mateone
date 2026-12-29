# 一体化研发工作台

读完这页，你可以直接用 MateOne 内置的多数据库工作台、API/HAR 测试套件、SSH/SFTP、容器与日志中心，以及 `⌘K` 极客离线工具箱，减少在第三方客户端间频繁切换。

## 内置模块替代清单

| 内置模块 | 入口 | 可替代的外部工具 | 核心能力 |
| --- | --- | --- | --- |
| 多数据库工作台 | 更多 → 代码与 Git → 数据库（`` `/db` ``） | 数据库桌面客户端 | 自动识别、SSH 隧道、AST 安全 SQL、ER 关系图 |
| 接口与测试 | 更多 → 接口与测试 | HTTP 调试 / 接口回归工具 | cURL/OpenAPI 3.x 导入、环境变量、4 类断言、HAR 对比 |
| SSH 运维工作台 | 更多 → 运维工作台 | SSH / SFTP 客户端 | 终端、SFTP 文件编辑、AI 命令审查 |
| 容器与统一日志 | 运维工作台 → 容器与 K8s / 统一日志 | Docker/K8s GUI 与日志查看器 | 只读总览、TraceID/级别过滤、一键 AI 归因 |
| `⌘K` 极客离线工具箱 | `⌘K` / `Ctrl+K`（支持嵌入右侧全屏） | 在线 JWT/Cron/JSON/正则小站 | 6 项离线工具，数据不出本机 |

## 多数据库工作台与三层安全审计

输入 `` `/db` `` 或从「更多 → 代码与 Git → 数据库」进入，支持 PostgreSQL、MySQL、SQLite、Redis 与 ClickHouse 自动识别与连接。

- **三层安全门禁**：写操作前经过 AST SQL 解析与只读默认保护，敏感操作需显式确认并记录审计事件。
- **多 Tab SQL 编辑器**：持久化查询标签、表名/字段名一键插入、SQL 历史与收藏夹（`⌘Enter` / `Ctrl+Enter` 执行）。
- **ER 关系图与导出**：自动读取表结构与外键生成带 PK/FK 徽标与连线的 ER 图；查询结果支持表格、JSON 文档视图及 CSV / JSON / `INSERT SQL` 导出。

[TODO: 截图/GIF - 多数据库工作台 SQL 控制台与 ER 关系图切换，标注 AST 安全审计提示与导出按钮]

## 接口测试、HAR 对比与 PRD 验收

- **API 发送器**：支持 `{{var}}` 环境变量替换、多行 cURL / OpenAPI 3.x 导入、2 MiB 响应上限、历史请求头自动脱敏，以及 4 类断言（`status_equals`、`max_latency_ms`、`body_contains`、`json_path_equals`）。
- **HAR 回归对比**：导入 Baseline 与 Candidate 两份抓包文件，筛选慢请求/失败请求并一键重放。
- **PRD 验收清单（AC）**：拆解验收标准、维护状态流转、导出 Markdown 报告并联动对话查漏。

## SSH 运维、容器日志与 `⌘K` 离线工具箱

- **容器与 K8s 只读总览**：严格校验 ID、Namespace 与 Pod 名称，不拼接 `sh -c`；未安装或未启动时优雅降级。
- **统一日志检索**：聚合 `docker`、`k8s`、`db_audit` 与受控本地 `.log` / `.jsonl` 文件，支持 JSON 解析与关键字 / TraceID 过滤。
- **极客离线工具箱（6 项）**：按 `⌘K` / `Ctrl+K` 唤起 JWT 解析、Cron 预览、JSON Diff、正则测试、编解码 / 时间戳互转、本机监听端口扫描（释放端口前二次确认并保护 PID ≤ 1 及 MateOne 核心端口）。

> **注意**：`⌘K` 工具箱完全在浏览器/桌面本地内存运行，不会把待解码的 JWT、正则测试文本或 JSON 载荷发送给任何云端服务。

## 下一步

- 场景实战：[开发免装六大工具](../scenarios/dev-all-in-one-workspace.md) · [免装数据库查与审](../scenarios/dev-zero-db-client-sql.md)
- 测试验收：[HAR 对比与 PRD 验收](../scenarios/qa-har-diff-and-prd-acceptance.md)
- 全部快捷键与命令：[快捷键与斜杠命令](../support/shortcuts.md)
