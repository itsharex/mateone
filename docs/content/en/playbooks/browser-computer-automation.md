# Browser & Computer Use: Observe, Act & Verify

Blindly clicking coordinates on websites or desktop apps fails quickly. Follow an **Observe → Act → Verify** cadence across the Chrome extension, isolated Chrome, and 3-OS Computer Use for reliable results.

## Choose the Right Target and OS Permissions

Open `/settings` → **Automation** (connection overview in [Connection settings](../support/config-schema.md)):

- **My Browser (Chrome/Edge extension)**: Reuses your existing logins via the bundled MV3 extension (6-digit pairing code, ZIP download, or open folder).
- **Isolated Browser (built-in Chrome CDP)**: Clean dedicated window separate from daily tabs. When set to Sidebar or when the extension is disconnected, automation automatically falls back to isolated Chrome and normalizes bare hostnames (e.g. `baidu.com` → `https://baidu.com`).
- **Computer Use (macOS / Windows / Linux)**: Disabled by default; grant Accessibility and Screen Recording permissions before enabling, and use the Pause switch anytime.

## The Observe → Act → Verify Prompt Template

Pair [4-part prompt engineering](./prompt-engineering.md) with explicit verification steps:

```text
Complete this task using Observe -> Act -> Verify on every step:
Goal: Open https://www.baidu.com, search "MateOne", and return the top 3 result titles.
Rules:
1. Call `browser_open` first, then `browser_snapshot` to read fresh element refs (`eN`).
2. Never reuse stale refs or blind coordinates; snapshot again after submitting to verify results.
3. Stop immediately and inform me if you encounter login walls, CAPTCHAs, or payment prompts—never bypass them.
```

## Domain Policies and Built-in Safety Guards

- Configure read blocklists and interact allow/block lists in Settings to stop redirects to restricted domains and block sensitive uploads.
- Computer Use enforces **host-window refusal** (never clicks/types into MateOne itself), **blocked dangerous hotkeys**, **password-field refusal**, and **stale snapshot checks**.
- Apply the same read-only-first discipline covered in [Safe SSH ops](./ssh-adversarial-ops.md).

## Direct Cloud, Local & BYOK Models Work Too

Not just local CLIs: Cloud models (like `DeepSeek Flash`), local models, and custom BYOK providers automatically attach enabled local `:8084/mcp` tools and display live tool-call cards. If a model says it cannot open a browser or app, check three things: (1) automation is enabled in `/settings`, (2) OS permissions show `granted`, and (3) a tool-call card appears (confirming the endpoint supports `tools`).
