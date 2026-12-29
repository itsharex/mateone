# 自动化、目标循环与产物

读完这页，你可以用「伙伴 + 群聊」和 `` `/goal` `` 自治循环替代旧版独立团队页面，用本地 Cron 与 `.mateone/workflows` 运行带人工审批的巡检任务，并管理 Artifacts 产物和远程设备状态。

## 伙伴群聊与 `/goal` 自治循环

新版已移除冗余的独立“智能体团队”菜单，统一收敛为左侧「伙伴与群聊」和输入框 `` `/goal` `` 指令：

- **伙伴与群聊**：给每个伙伴绑定默认 CLI、角色指令和目录范围，在群聊中分工协作并保留各自上下文。
- **`` `/goal` `` 自治循环**：为跨步骤任务设置目标与周期检查点；支持桌面端强制退出后自动恢复继续执行。

![伙伴配置界面：绑定默认引擎、角色说明与可用技能](../../../public/screens/zh-CN-companion.webp)

![创建伙伴对话框：用对话快速创建角色并绑定本机 CLI](../../../public/screens/zh-CN-hire.webp)

## 本机定时巡检与内嵌工作流

- **后台 Cron（纯本地可用）**：任务持久化在 `~/.mateone/schedules.json`，即使关闭浏览器标签页，只要本地 `agent-runtime`（`:8082`）仍在运行，就会按计划触发。
- **确定性工作流（`` `/workflow` ``）**：将可复用的多步骤研发流程写入仓库 `.mateone/workflows`，直接与 MCP 和应用插件组合调用。
- **人工审批门禁**：涉及写库、发版或外部通知的步骤会在执行前暂停等待人工确认。

![定时任务管理：设置 Cron 表达式与执行目标](../../../public/screens/zh-CN-schedule.webp)

![工作流审批节点：查看步骤状态并执行确认](../../../public/screens/zh-CN-workflow.webp)

![工具调用审批：在敏感操作前暂停并展示参数详情](../../../public/screens/zh-CN-approval.webp)

## Artifacts 产物库与多设备状态

- **Artifacts 产物预览**：集中管理对话生成的 HTML 原型、SVG 图表、React 组件、PPTX 规格书和 3D 交互场景（3D 建模详见 [Blender 3D 与 MCP](blender-mcp.md)）。
- **状态与远程设备**：通过本地 `relay`（`:8083`）查看在线设备状态、远端任务进度与断线重连信息。

> **注意**：旧版 `orca` 和独立 `workflow` 文档路径已自动重定向到本页。

## 下一步

- 3D 建模场景与 MCP 接入：[Blender 3D 与 MCP](blender-mcp.md)
- 配置团队审批与私有部署：[私有化部署与权限审计](../engineering/self-hosting.md)
- 夜间巡检实操方案：[自动化工程巡检](../playbooks/scheduled-engineering-audits.md)
