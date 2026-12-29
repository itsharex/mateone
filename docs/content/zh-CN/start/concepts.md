# 核心概念

读完这页，你可以分清 MateOne 的 6 个核心概念（Workspace、CLI Adapter、Local Bridge、Arena、DLP Rule、Permission Mode），以及本地数据平面与可选团队控制平面的职责边界。

## 核心抽象总览

| 概念 | 定义 | 关键落盘或端口 |
| --- | --- | --- |
| `Workspace` | 绑定到对话的本地 Git 仓库或文件夹，决定文件读取、Diff 审查和 CLI 的工作目录（为空时切至 `~/.mateone/pure-chat-sandbox`） | `~/.mateone/local-workspace.json` |
| `CLI Adapter` | 对 30 款 AI 编程 CLI 的统一封装，负责 `PATH` 探测、登录检查、协议解析与 ACP 暖连接池复用 | `:8082`（`agent-runtime`） |
| `Local Bridge` | 本地多协议 LLM 网关，完成 OpenAI Chat / Responses、Anthropic Messages 与 Gemini 四协议及图片互转 | `:8081`（`llm-bridge`） |
| `Arena` | 同一 Prompt 并行发送给 2 个模型或 CLI，支持盲测隐藏名称、行级差异与 `.md` 结论导出 | 仅当前会话本地保存 |
| `DLP Rule` | 在请求离开 `:8081` 发往云端前执行的脱敏与阻断策略，支持可逆占位符与掩码审计 | `~/.mateone/dlp-policy.json` |
| `Permission Mode` | 统一约束文件写入、数据库操作与终端命令的确认级别 | 按会话独立生效 |

## 数据与控制双平面

个人模式仅启动本地 Rust 数据平面（`:8081–:8084`）。只有团队需要集中账号、配额、共享审批与哈希链审计时，才引入可选的 Java 控制平面（`:18080`）。

```mermaid
flowchart TD
  UI["桌面端 / 浏览器 UI"] --> R81["llm-bridge (:8081) 四协议转发 + DLP"]
  UI --> R82["agent-runtime (:8082) 30 CLI / Git / DB / SSH"]
  UI --> R83["relay (:8083) 多设备远程中继"]
  UI --> R84["mcp-gateway (:8084/mcp) 17+ 本地工具"]
  UI -.->|"可选团队模式"| J["Java 控制平面 (:18080) 账号 / 配额 / 审计"]
```

> **注意**：在混合模式下，远程 Java 后端不会直接挂载你的本机代码目录。文件读取、Git Diff 与本机 CLI 始终由你电脑上的 `:8082` 执行。

## 权限模式与安全边界

| 模式标识 | 界面名称 | 写入文件 / 执行命令行为 | 适用场景 |
| --- | --- | --- | --- |
| `default` | 默认询问 | 每次写入或执行高危命令前暂停等待人工确认 | 首次接入仓库或修改核心逻辑 |
| `plan` | 仅计划 | 只读分析与输出步骤清单，禁止直接改盘 | 架构评估、风险排查、批量 CLI 检活 |
| `auto` | 自动审批 | 低风险读写自动放行，高危破坏性操作仍暂停确认 | 熟悉仓库的常规开发与测试 |
| `bypassPermissions` | 完全访问 | 跳过交互确认直接执行 | 仅限隔离容器或临时 Worktree |

## 下一步

- 跑通安装与首个任务：[3 分钟快速开始](quickstart.md)
- 了解 30 款 CLI 自动探测与会话接力：[统一纳管多款 CLI](../workspace/cli-management.md)
- 配置脱敏策略与 Dry-Run 验证：[本地 DLP 脱敏机制](../security/dlp.md)
- 查看 30 款 CLI 完整能力表：[30 款 CLI 兼容总表](../models/supported-clis.md)
