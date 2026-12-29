# Automation, Goals & Artifacts

After reading this page, you can use Companions + Groups and `` `/goal` `` loops (which replace legacy standalone team screens), run local Cron schedules and `.mateone/workflows` with human approvals, and manage Artifacts and device status.

## Companions, Groups & `/goal` Loops

Legacy standalone team views have been consolidated into **Companions & Groups** and the `` `/goal` `` slash command:

- **Companions & Groups**: Bind each companion to a default CLI, prompt, and scoped directory to collaborate with separate histories.
- **`` `/goal` `` autonomous loop**: Track multi-step objectives with periodic checkpoints and auto-resume after unexpected app exits.

![Companion settings linking a role prompt, default CLI, and skills](../../../public/screens/en-companion.webp)

![Create companion dialog for adding a new agent bound to a local CLI](../../../public/screens/en-hire.webp)

## Local Cron & Embedded Workflows

- **Local Cron**: Schedules persist in `~/.mateone/schedules.json` and keep running while `agent-runtime` (`:8082`) is active, even after closing the web tab.
- **Deterministic workflows (`` `/workflow` ``)**: Store repeatable steps in `.mateone/workflows` and combine them with MCP tools and plugins.
- **Human approval gate**: High-risk steps pause for confirmation before writing data or triggering external actions.

![Scheduled task panel configuring Cron cadence and target prompt](../../../public/screens/en-schedule.webp)

![Workflow approval step displaying status before proceeding](../../../public/screens/en-workflow.webp)

![Approval gate pausing sensitive tool execution for review](../../../public/screens/en-approval.webp)

## Artifacts & Multi-Device Status

- **Artifacts library**: Browse generated HTML prototypes, SVG diagrams, React views, PPTX decks, and interactive 3D scenes (see [Blender 3D & MCP](blender-mcp.md)).
- **Devices & relay**: Monitor connected devices and remote task status over `relay` (`:8083`).

> **Note:** Legacy `orca` and standalone `workflow` URLs now redirect to this page.

## Next Steps

- 3D scene modeling with MCP: [Blender 3D & MCP](blender-mcp.md)
- Team approvals and self-hosting: [Self-Hosting & Audit Guide](../engineering/self-hosting.md)
- Nightly audit workflow: [Scheduled Engineering Audits](../playbooks/scheduled-engineering-audits.md)
