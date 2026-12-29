# Diff Review 与代码落盘

读完这页，你可以直接在 MateOne 的纯 Rust 代码与 Git 工作台里浏览大仓库、查看 Git Log 拓扑图与 Blame、在 Diff 上做逐行批注，并利用 Worktree 隔离安全落盘或一键回滚。

## 纯 Rust 代码与 Git 工作台能力

打开左侧「更多 → 代码与 Git」（或右侧栏「代码与终端 → Diff 变更」），无需再启动重型 IDE 即可完成常见提交与审查工作。

| 模块 | 核心能力 | 快捷键 / 入口 |
| --- | --- | --- |
| 待提交（Commit）面板 | 暂存/取消暂存、右键删除未跟踪文件、提交后工作台自动刷新 | `⌘Enter` / `Ctrl+Enter` 提交 |
| Git Log 拓扑图 | 分支合并连线（支持 `--no-ff` 合并提交 Diff 完整展示）、按提交筛选 | 代码与 Git → 提交历史 |
| 双栏 Diff 与逐行批注 | 并排/行内切换、选中代码行附加修改意见并回填对话框核对 | `` `/diff` `` / `` `/review` `` |
| 代码阅读器与 Blame | Rust 原生大文件秒开、行级提交作者与时间追溯 | 左侧文件树 / OS 右键直达 `.md` 及代码文件 |
| PR 工作台 | 与代码阅读合并为同一工作台，直接联动对话生成修复 | 代码与 Git → PR |

## 变更审查、逐行批注与局部采纳

1. 在对话中输入 `` `/diff` `` 打开当前仓库改动，或输入 `` `/review` `` 自动附带 `@git-diff` 发起审查。
2. 在 Diff 视图中选中可疑代码行，填写批注并放回输入框，核对措辞后再发给 CLI 修改。
3. 仅采纳通过检查的改动块，其余文件保留未暂存状态或直接丢弃。

![Diff 审查面板：逐行核对代码改动并附带批注](../../../public/screens/zh-CN-diff.webp)

[TODO: 截图/GIF - 纯 Rust 代码与 Git 工作台界面，标注 Git Log 拓扑图、双栏 Diff 对比与文件右键「删除 / 用代码与 Git 打开」菜单]

## Worktree 隔离与安全回滚

执行跨多文件重构或并行实验时，建议先切到独立 Git Worktree，避免覆盖主工作区未提交代码。验收或回滚前，可在仓库根目录执行以下命令核对状态：

```bash
# Inspect branch status, worktrees, and merge commit diff safely
git status -s
git worktree list
git log --oneline --graph -n 10
```

> **注意**：MateOne 在合入隔离副本产生的 `--no-ff` 合并提交时，已启用 `-m --first-parent` 以完整展示变更文件列表。若某隔离副本目录被外部删除，前端会自动回退至父项目主目录而不会报 `500`。

## 下一步

- 在同一窗口操作 SSH、数据库与 API 测试：[一体化研发工作台](workbench-tools.md)
- 落实机械门禁与对抗式审查：[对抗式 Review](../playbooks/adversarial-review.md)
- 多智能体并行改代码不互踩：[并行 Worktree 竞速](../playbooks/parallel-worktrees.md)
