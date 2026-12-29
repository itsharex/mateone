# 3 分钟快速开始

读完这页，你会在 3–5 分钟内以单机模式启动 MateOne（免 Java、免数据库、零遥测），自动发现本机已安装的编程 CLI，并跑通第一个带逐行 Diff 审查的任务。

## 第 1 分钟：安装并启动

| 安装方式 | 适用平台与前提 | 特点 |
| --- | --- | --- |
| 桌面安装包（推荐） | macOS（Apple Silicon / Intel 已签名公证 `.dmg`）、Windows（`.exe`）、Linux（`.deb` / `.rpm`） | 开箱即用，自动拉起本地 Rust 引擎 |
| CLI 一键脚本 | macOS / Linux（x86_64、ARM64） | 安装命令行与前端静态包，无需手动装依赖 |
| 源码构建 | Git、Make、Rust stable、Node.js 22.12+、npm | 可直接调试或二次开发 |

桌面安装包请从 GitHub Releases 下载并安装。使用 CLI 脚本或源码启动时，在终端中执行以下任一命令（运行目录：仓库根目录或任意目录）：

```bash
# Option A: Install release CLI + web bundle (macOS / Linux)
bash scripts/install.sh && "$HOME/.local/bin/mateone" start --open
```

```bash
# Option B: Run from source (repo root)
git clone https://github.com/mateaix/mateone.git
cd mateone
npm --prefix apps/web ci
make start
```

源码启动后，在浏览器打开 `http://127.0.0.1:5173/chat?mode=local`。

> **注意**：本地 Rust 引擎默认占用 `8081–8084` 端口（`:8081` 为 `llm-bridge` 与 DLP 网关，`:8082` 为 `agent-runtime`，`:8083` 为 `relay` 远程中继，`:8084` 为 `mcp-gateway`）。若本机已运行 Docker Compose 团队栈，请先执行 `docker compose stop` 释放端口。

## 第 2 分钟：验证本地引擎与自动发现 CLI

启动后，在任意终端检查 `:8081` 与 `:8082` 健康状态：

```bash
curl -fsS http://127.0.0.1:8081/health
curl -fsS http://127.0.0.1:8082/health
```

正常返回如下：

```json
{"status":"ok"}
```

MateOne 启动时会自动扫描 `PATH` 中的 **30 款 AI 编程 CLI**（如 `claude`、`codex`、`gemini`、`kimi`、`qwen`、`dsh`、`aider`、`opencode`），并探测 `Ollama`（`:11434`）、`LM Studio`（`:1234`）与 `Magpie`。整个过程直接复用本机已有登录态，不会把凭证复制到外部服务器。

| 本机当前环境 | 你要做的操作 |
| --- | --- |
| 已安装并登录 `claude` / `codex` / `gemini` 等 CLI | 直接在输入框底部选择对应引擎开聊 |
| 本机正在运行 Ollama 或 LM Studio | 进入「设置 → 模型供应商」确认自动导入的模型 |
| 仅持有云端 API Key | 进入「设置 → 模型供应商」填写 Key 与 Base URL，详见 [接入 API 供应商](../models/cli-setup-guides.md) |

[TODO: 截图/GIF - MateOne 设置页「本机 CLI 自动探测」列表，标注已就绪状态点、协议类型（ACP / JSON-RPC）与一键登录按钮]

## 第 3 分钟：跑通首个任务并审查 Diff

1. 点击左上角「新建」，选择一个本地 Git 仓库作为工作区。先发送 `` `/files` `` 确认可以读取仓库目录，暂不授予写入权限。
2. 在输入框底部选择一个已就绪的 CLI（如 `Claude Code` 或 `Codex CLI`）或模型。首次运行保持权限模式为「默认询问」。
3. 粘贴下面这段只读分析 + 建议补丁的验证提示词：

```text
请先只读检查当前仓库：
1. 列出顶层目录中的核心入口文件及各自职责（不超过 5 行）。
2. 在 README.md 中找出一处可以修正的错别字或过时表述。
3. 仅给出修改建议 Diff，不要直接执行 git commit。
```

4. 打开右侧「代码与终端 → Diff 变更」查看逐行增删，确认无误后再点击批准应用或直接丢弃。

[TODO: 截图/GIF - 左侧对话发送任务 + 右侧 Diff 变更面板高亮逐行增删与「批准 / 拒绝」操作栏]

> **注意**：使用云端 CLI 或 API 供应商时，Prompt 与代码片段会发往对应服务商。提交私有仓库代码前，请先确认 [本地 DLP 脱敏机制](../security/dlp.md) 已启用（默认动作 `redact`）。

## 验证清单与下一步

| 检查项 | 通过标准 |
| --- | --- |
| 本地引擎存活 | `curl http://127.0.0.1:8081/health` 与 `:8082/health` 均返回 `{"status":"ok"}` |
| 引擎或模型就绪 | 输入框底部可见至少 1 款已探测 CLI 或可用模型 |
| 工作区可读 | `` `/files` `` 能列出目标 Git 仓库文件 |
| 完整闭环 | 收到结构化回复，且 Diff 面板正常展示变更行 |

- 配置敏感信息拦截与自定义敏感词：[本地 DLP 脱敏机制](../security/dlp.md)
- 并行比较两个模型的方案差异：[Arena 模型对比](../workspace/arena.md)
- 逐行批注并审查仓库改动：[代码审查](../workspace/diff-review.md)
- 遇到端口冲突或探测失败：[常见问题排查](../support/troubleshooting.md)
