# Compounding Engineering Knowledge with SKILL.md

Every time you spend thirty minutes walking an agent through signing flags, build steps, or flaky test setup, closing the thread erases that work. Distill verified multi-step procedures into a `SKILL.md` inside `/skills` so future sessions start ahead instead of from zero.

## Memory vs Skill vs App

| Artifact | Best For | Examples |
| --- | --- | --- |
| **`/memory`** | Short rules, invariants, forbidden patterns | "No `unwrap()` in production Rust", "Reuse existing design tokens" |
| **`/skills`** | Reusable multi-step SOPs, commands & pitfalls | "Blender 5.x headless render", "macOS signing & notarization", "Migration check" |
| **`/app`** | Packaged one-click workflow for a role | "Blender 3D Studio", "Product Manager", "Full-Stack Dev" |

See [Context and memory](./context-and-memory.md) and [Blender 3D & MCP](../workspace/blender-mcp.md) for real-world examples.

## Anatomy of a High-Value `SKILL.md`

Right after solving a tricky problem, ask the agent to emit a portable `SKILL.md`:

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

## Import, Smoke-Test, and Equip

1. Open `/skills`, import or paste the `SKILL.md`, and save it.
2. Open a **fresh thread** with that skill enabled and test it on a small real task so you know it works without prior chat context.
3. Attach verified skills to companions or bundle them into a reusable `/app` card.

## Keep Skills Honest as Toolchains Change

Stale skills cause worse errors than missing ones. Whenever a CLI flag, framework version, or script changes, edit the skill immediately and delete obsolete steps. Pair this with [Automated engineering audits](./scheduled-engineering-audits.md) to catch drifting scripts early.
