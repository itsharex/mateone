# Product Managers Without Diagramming Tools: Interactive Canvas Prototypes in Two Hours

Before a 3 PM review, PMs normally sketch flowcharts in one diagram app, assemble wireframes in another, and paste static screenshots into chat. In MateOne, you generate live flowcharts and clickable HTML prototypes right inside the workspace canvas and publish them to **Artifacts** with version diffs, rollbacks, and shareable links.

![MateOne Artifacts Hub organizing versioned interactive web prototypes, reports, and 3D scenes.](../../../public/tutorials/v032/mateone-v032-artifacts.png)

## Scenario: Reworking an Approval Flow Two Hours Before Review

Stakeholders just asked to split expense approvals into auto-approved small amounts and dual-sign large amounts. Your review starts in two hours, you do not have a heavy design suite installed, and static images cannot convey branching rules clearly.

## Build Flowcharts and Clickable HTML Right on the Canvas

1. Describe the roles, thresholds, and states in plain language and ask for a **Mermaid flowchart** first—expand it fullscreen to verify every branch visually.
2. Follow up with a single-file clickable HTML prototype rendered live inside the sandboxed preview. Test thresholds, rejections, and resubmissions right inside chat; see [Chat workflows](../workspace/cli-management.md).
3. Request revisions conversationally (“require a reason modal when rejecting”) to produce v2 immediately without nudging boxes by hand.

## Publish to Artifacts for Version Diffs and Rollback

- Save approved drafts into **More → Artifacts**, served safely from an isolated runtime origin.
- If a stakeholder prefers an earlier layout, inspect the version diff or roll back to v1 in one click.
- Export standalone HTML/ZIP packages or share links for hands-on feedback; see [Artifacts & Devices](../workspace/automation-and-goals.md).

## Hand Off Without Losing Context

- Lock flowcharts, state tables, and edge cases inside one versioned Artifact instead of burying images across chat threads.
- Once signed off, pass the exact Artifact and spec straight to engineering so implementation matches every clicked state.

## Pre-Review Checklist

- Confirm empty, normal, and error states are all clickable before the meeting.
- Replace any sensitive real names or numbers with sample data before sharing externally.
- Pin the final version in Artifacts so future sprints reference the right baseline.
