# 开发者免装数据库客户端：PostgreSQL/MySQL/Redis 自动识别、ER 图与安全审计

接手一个新微服务，往往同时用着 PostgreSQL 业务库、Redis 缓存和 ClickHouse 分析表。以往你得分别装客户端、手抄连接串，还得担心 AI 写 SQL 一不小心把生产表 `DROP` 掉。MateOne 的纯 Rust 数据库工作台零 OpenSSL 依赖，连库、看 ER 图、做巡检和防篡改审计全在一处完成。

![MateOne 数据库工作台：连接串自动识别、多 Tab SQL、数据源巡检与安全审计账本。](../../../public/tutorials/v032/mateone-v032-database.png)

## 场景：第一天接手 3 套不同数据库的服务

仓库刚拉下来，`.env` 里写着 PostgreSQL、`docker-compose.yml` 里起了 Redis，还有个本地 SQLite 审计库。你的任务是摸清订单和支付表的外键关系、定位一条慢查询，并核查有没有明文存手机号的字段。

## 不用抄密码，一键探测自动接入

1. 打开 **更多 → 数据库**，点击 **一键探测**，工作台会自动扫描项目里的 `.env` 与 `docker-compose.yml` 并识别数据库类型，不会把明文密码打印到聊天或日志里。
2. 也可以直接把 `postgres://`、`jdbc:mysql://` 或本地 `.db` 路径贴进识别框，一键生成连接；内网数据库可直接绑定已配置的 SSH 主机走隧道。
3. 所有驱动均为纯 Rust 实现（覆盖 PostgreSQL、MySQL、SQLite、ClickHouse、Redis、MSSQL、MongoDB），本机不用另装 `psql`、`mysql` 或 OpenSSL。

## 多 Tab SQL、虚拟化网格与交互式 ER 图

- 切到 **表结构与查询**，并行加载外键后自动绘制带 PK/FK 徽标与 SVG 关联线的 ER 图；点一下表名或字段芯片就能把名称插进 SQL 编辑器。
- 结果集超过几万行也不用怕卡死：前端用虚拟滚动网格渲染，支持切换表格 / JSON 视图，并一键导出 CSV、JSON 或 `INSERT SQL`。
- SQLite 查询跑偏时点中断按钮会触发底层 interrupt 即时停掉，不必强杀软件。

## 让智能体进数据库前的三层安全底线

把 `db_*` MCP 工具交给智能体排查数据，必须先防住误删和脱敏绕过：

- **AST 语法树守卫**：在真正发往数据库之前拦下未授权的 `DROP`、`TRUNCATE`、缺少 `WHERE` 的批量 `DELETE`/`UPDATE` 及危险函数；SQLite 连接额外锁死路径边界。
- **三层脱敏与 TOCTOU 审批**：手机号、邮箱、密钥等字段自动脱敏；高危写操作必须在审批中心签发一次性 TOCTOU 令牌才能执行，配合[代码审查](../workspace/diff-review.md)的核对习惯非常稳妥。
- **SHA-256 哈希链审计账本**：每条执行过的 SQL 都带哈希链签名落盘，随时在 **安全与审计** 页签验证是否被篡改；完整参数见[多数据库工作台](../workspace/workbench-tools.md)。

## 新手避坑清单

- 第一次排查先只让智能体跑 **数据源巡检**（3 条内置工作流）和 `db_explain`，不要一上来就开写权限。
- 给团队共享结论时，直接导出脱敏后的 CSV / JSON 或巡检报告，不要截图原始未脱敏表数据。
- 若发现长查询拖慢窗口，优先加上 `LIMIT` 并核对 ER 图上的外键索引是否缺失。
