# 把踩过的坑变成资产：SKILL.md 技能复利法

每次花半小时帮智能体纠正环境路径、打包参数或测试步骤，如果关掉对话就忘了，下次还得重来。把验证过的多步流程抽成 `SKILL.md` 放进 `/skills`，以后同类任务一点就复用，越用越省心。

## 什么放 `/memory`，什么做成 `/skills`

| 沉淀类型 | 适合放的内容 | 举例 |
| --- | --- | --- |
| **`/memory` 记忆** | 短规则、偏好、禁止事项 | 「Rust 生产代码禁 `unwrap()`」「组件用现有 CSS 变量」 |
| **`/skills` 技能** | 可复用的多步 SOP、命令与避坑清单 | 「Blender 5.x 无头建模渲染」「macOS 签名公证打包」「数据库迁移自检」 |
| **`/app` 场景应用** | 面向日常角色的完整开箱打包 | 「Blender 3D 创作」「产品经理」「全栈开发」 |

边界参考[上下文与记忆](./context-and-memory.md)与[Blender 3D 实战教程](../workspace/blender-mcp.md)。

## 一份高质量 `SKILL.md` 的标准结构

每次刚解决完一个难缠问题，直接让智能体在当前会话里整理出一份可导入的 `SKILL.md`：

```text
---
name: rust-xplat-release-check
description: Run MateOne cross-platform checks before promoting a release version.
---
# Trigger
Use when preparing a release, adding OS-specific drivers, or modifying automation modules.

# Steps
1. Run `python3 scripts/check_automation_cross_platform.py`.
2. Run `cargo test -p mateone-agent-runtime --lib`.
3. Inspect `git status --short` to ensure no local scratch files are staged.

# Known pitfalls
- Always check Windows backslash paths when sanitizing uploaded filenames.
- Preserve existing Developer ID signing identity on macOS so TCC permissions survive.
```

## 导入、试跑与挂载到伙伴/应用

1. 打开 `/skills`，导入或粘贴刚生成的 `SKILL.md` 并保存。
2. 另开一条**干净会话**挂载该技能，拿真实小任务跑一遍，确认不依赖旧聊天上下文也能成功。
3. 将常用技能绑定到对应的伙伴或通过 `/app` 做成一键场景应用。

## 工具链升级后及时迭代技能

技能最怕「写完就过期」。当框架升级、命令行参数改名或 CI 脚本调整后，直接在技能页更新步骤并删掉失效命令，也可以结合[自动化工程巡检](./scheduled-engineering-audits.md)定期核对常用脚本是否仍可执行。
