# Artifacts Studio, Status & Devices, and Workspace Polish

Release `v0.3.2` connects versioned deliverables, multi-device access, autonomous goal loops, and everyday reading polish into one workflow. For 3D modeling walkthroughs see [Blender 3D guide](blender-mcp.md); for prompt tips see [Chat workflows](chat.md).

![MateOne Artifacts Hub showing versioned web/report assets, MCP readiness badge, and Blender 3D entry.](../../../public/tutorials/v032/mateone-v032-artifacts.png)

## Artifacts Studio and 3D PBR Scenes

Open **More → Artifacts** to manage versioned deliverables powered by the pure-Rust `mateone-artifact-engine`:

- **Sandboxed Runtime & Versioning**: Serves interactive web pages, charts, and reports in an isolated origin with version diffs, rollback, HTML/ZIP export, and 11 `artifact_*` MCP tools.
- **3D / Blender PBR Studio**: Supports the Blender compilation pipeline and Three.js inspection with spatial 3D comment pins. Clicking artifact links in chat jumps straight into the studio or opens external URLs natively on desktop.

## Status & Devices and Home Remote Gateway

Manage local device health and multi-device links from the bottom-left account pill or **Settings → Remote Connection**:

- **Live Sync & Grouping**: Streams online state, fleet versions, and topology over SSE with priority grouping, QR pairing, Wake-on-LAN (WOL), and isolated per-peer terminals.
- **Single-Port Home Gateway**: Keep MateOne running on your home machine and reach it securely from another browser, with explicit toggles for remote desktop, remote terminal, and SSH key distribution.

![MateOne Status & Devices panel displaying host metadata, paired devices, LAN permission, and home gateway controls.](../../../public/tutorials/v032/mateone-v032-devices.png)

## Autonomous `/goal` Loop and Embedded Workflows

- **Session-Bound `/goal` Loop**: Legacy standalone team and goal pages have been streamlined into Companions/Groups plus slash commands. Invoke `/goal` in chat to bind verifiable milestones with automatic backoff recovery and safety-net summaries.
- **Embedded Rust Workflows (`/workflow`)**: Deterministic pure-Rust workflows live directly inside Apps, Plugins, and `/workflow` instead of a standalone mock DAG page.

## Permission Modes, Inbox Triage, and Auto-Resume

- **Four Permission Modes**: Switch between Default, Auto (backed by the loopback-guarded classifier), Full Access, and Plan right from the composer, wired end to end across CLIs, ACP, and MCP tools.
- **Inbox & Force-Quit Resume**: Fixes blank workspace remounts and parses pasted text chips cleanly. Interrupted tasks auto-resume after unexpected termination or restart while keeping cold start fast.
- **Codex CLI Prewarm & Live Status**: Adds a 600s TTL `app-server` prewarm pool, live lifecycle phase bar, rolling command output tail, and calm amber badges for recovered retries.

## Eye-Care Theme, Export, and CJK-Aware Tables

![MateOne main workspace with expanded More menu housing Projects, Code & Git, Database, API Studio, Artifacts, and SSH Ops.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

- **Eye-Care Green & Reading Scale**: Adds an Eye-Care Green preset in the appearance popover and applies `90%–125%` scaling directly to Markdown prose, headings, tables, and code blocks.
- **CJK-Aware Tables & Fullscreen Modal**: Measures CJK wide glyphs and inline chips so prose columns never crush label columns into vertical ribbons. Wide tables scroll smoothly with edge fade indicators, fullscreen modal reading, and auto-resetting TSV copy.
- **Export, Print & Binary Previews**: Ships complete GFM HTML export, native desktop Print/PDF (`desktop_print_webview`), Office/PPTX binary preview/download, and automatic percent-decoded non-ASCII file links.
