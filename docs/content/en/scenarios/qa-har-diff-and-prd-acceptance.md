# HAR Diff & PRD Acceptance Checklist: Catch Slow APIs and Spec Gaps Before Release

Two issues slip past most releases: endpoints that quietly get twice as slow, and PRD edge clauses nobody implemented. MateOne puts **HAR Baseline-vs-Candidate Diff** and a **PRD Acceptance Criteria (AC) tracker** right inside **API & QA Studio**, exporting a clean Markdown sign-off report.

![MateOne API & QA Studio switching between API Runner, HAR Diff, and PRD Acceptance Checklist.](../../../public/tutorials/v032/mateone-v032-api-studio.png)

## Scenario: Final Half-Day Gate Before a Major Release

Code freeze just landed. Before green-lighting production, you need concrete answers to two questions: did any key endpoint fail or slow down versus the previous release, and does the codebase actually cover all 18 PRD clauses?

## Compare Baseline vs Candidate HAR Captures

1. Export a `.har` capture from the previous build (Baseline) and one from the release candidate (Candidate).
2. Open **More → API & QA Studio → HAR Diff** to compare status-code changes and latency shifts across endpoints.
3. Filter slow or failing calls and click **Replay** immediately to separate network blips from code regressions; see [API & DevToolkit](../workspace/workbench-tools.md).

## Turn the PRD Into Trackable Acceptance Criteria

- In **PRD Acceptance Checklist**, paste the spec to break it into trackable AC items (Pending / Passed / Blocked).
- For sensitive rules, run **Audit Gaps Against Code** using the mindset of [Adversarial review](../playbooks/adversarial-review.md) so an agent checks read-only whether validations, permissions, and error paths truly exist.

## Export a Markdown Release Sign-Off Report

- Export the final checklist as Markdown capturing pass rates, blockers, slow-endpoint deltas, and open risks—ready for PRs or release approvals.
- Decisions stay documented instead of buried in chat threads.

## Release-Gate Checklist

- Strip unrelated third-party analytics domains before comparing HAR latency.
- Scrutinize four high-risk areas: permissions, empty states, idempotent retries, and latency regressions over 30%.
- Document rollback owners whenever shipping with a waived minor issue.
