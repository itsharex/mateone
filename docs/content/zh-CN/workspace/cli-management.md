# 统一纳管多款 CLI

读完这页，你可以用同一个面板自动探测本机 30 款 AI 编程 CLI、通过 16 款 ACP 暖连接池消除冷启动、在「原生登录」与「本地桥接 `:8081`」间切换，并跨引擎接力会话而不丢上下文。

## 自动发现与 16 款 ACP 暖连接池

打开「设置 → 模型供应商 → 本机 CLI 对端」，点击重新扫描即可识别本机 `PATH` 中的 **30 款 CLI**（国产 9 + 国际 21）。面板自动读取 TOML / JSON / YAML 配置中的默认模型标签，并过滤跨架构损坏的 npm shim。

- **ACP 暖连接池（16 款）**：包括 `kimi-code`、`opencode`、`gemini-cli`、`qoder`、`qwen-code`、`codebuddy`、`workbuddy`、`iflow`、`deepseek-harness`、`github-copilot`、`goose`、`kiro`、`auggie`、`kilo`、`vibe`、`rovo-dev` 及 `codex` App Server。同目录追问直接复用常驻进程，闲置 3 分钟自动回收（每组最多 2 个）。
- **只读批量检活**：点击「批量测试」会以 `plan` 只读模式顺序探测所有就绪 CLI，显示通过数与首包耗时。
- **纯对话沙箱**：未绑定项目目录时自动切至 `~/.mateone/pure-chat-sandbox`，避免 CLI 误扫当前仓库或乱写文件。

![本机 CLI 对端扫描面板：查看已探测命令、协议标签与登录状态](../../../public/screens/zh-CN-cli.webp)

## 两种凭证模式与环境变量隔离

在输入框底部选定 CLI 后，可随时切换凭证模式。环境变量按会话进程独立注入，互不污染。

| 对比项 | 原生 CLI 登录（默认） | 本地桥接模式（`:8081`） |
| --- | --- | --- |
| 认证来源 | 本机已有官方登录态（如 `claude login`、`codex login`） | MateOne 配置的 API Key 或本地 Ollama / LM Studio / Magpie |
| 协议转发 | 直连上游 CLI 自身端点 | 经 `llm-bridge`（`:8081`）实时完成 OpenAI Chat / Responses、Anthropic、Gemini 互转 |
| 图片多模态 | 依 CLI 原生能力直传（如 `codex -i`、`opencode -f`、`aider --read`） | 桥接层自动互转 `image_url` / `input_image` / `inlineData` |
| DLP 脱敏 | 需 CLI 本身支持自定义 Base URL 并指向 `:8081` | 默认经过 `:8081` 本地 DLP 扫描 |
| 适用场景 | 已有官网订阅且希望沿用原额度 | 无官方订阅，或想用本地模型/统一密钥驱动任意 CLI |

![原生 CLI 登录模式：复用本机已有凭证](../../../public/screens/zh-CN-native.webp)

![本地桥接模式：用本地运行时或自定义 Key 驱动 CLI](../../../public/screens/zh-CN-local.webp)

> **注意**：`qoder` 不支持自定义 Base URL 覆盖；其他支持覆盖的 CLI 在桥接模式下会由 `agent-runtime` 自动注入回环地址，无需手动改写全局 shell 配置。

## 会话管理、上下文注入与跨引擎接力

- **精准注入上下文**：使用 `@file`、`@git-diff`、`@memory`、`@skill`、`@mcp` 附带最小必要资料，避免把整个仓库塞进 Prompt。
- **跨引擎接力**：输入 `` `/handoff` `` 在 Claude Code、Codex、Pi、ACP 引擎间切换，保留当前对话上下文与工作区。
- **上下文压缩**：长会话输入 `` `/compact` `` 生成结构化摘要检查点，降低 Token 占用并避免漂移。
- **崩溃自动续传**：桌面端强制退出后，重新打开会从本地持久化记录恢复未完成任务，无需重新输入。

![带项目资料的对话界面：右侧可同步查看文件与差异](../../../public/screens/zh-CN-chat.webp)

![命令与上下文面板：通过 / 与 @ 快速调用命令和附加文件](../../../public/screens/zh-CN-palette.webp)

## 下一步

- 查 30 款 CLI 的协议与能力位：[30 款 CLI 兼容总表](../models/supported-clis.md)
- 复制各主流 CLI 的安装与登录命令：[主流 CLI 与模型接入指南](../models/cli-setup-guides.md)
- 同一问题并行比较两份答案：[Arena 多模型横评](arena.md)
- 验证出站密钥脱敏规则：[本地 DLP 脱敏机制](../security/dlp.md)
