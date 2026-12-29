# Multi-Agent Role Handoffs: Engineer, Reviewer & QA

Letting one agent architect, code, test, and approve its own patch erodes quality quickly. Split delivery into **Engineer → Read-only Reviewer → QA → Human Gate** using Companions, Teams, and Workflows so the process stays repeatable.

## Separate Write and Read-Only Roles in `/bots`

Create three reusable companions once instead of repeating role prompts every session:

1. **Minimal Engineer**: Edit access; implements the agreed spec with minimal diffs and module tests.
2. **Adversarial Reviewer**: Read-only `Plan` mode; outputs P0/P1 findings per [Adversarial review](./adversarial-review.md).
3. **QA Verifier**: Adds boundary and regression tests verifying code and tests share the same rule.

## Define Non-Overlapping Ownership in `/teams`

Open `/teams` (overview in [Agent Teams](../workspace/automation-and-goals.md)), assign isolated worktrees for editing roles, and specify exact handoff contracts:

```text
Goal: Add a maxLines truncation option (default 500) to the project log endpoint.
Ownership:
- Engineer: Edit only the runtime handler and request types; list files changed and test output.
- Reviewer (read-only): Check negative/huge values, memory spikes, and CRLF handling; report P0/P1.
- QA: Add boundary tests for 0, 500, and 50000 lines; paste real pass/fail output.

Handoff rule: Do not edit another role's files. Mark any unrun check explicitly as "unverified".
```

## Verify Complete Reports Before Summarizing

- Confirm all three roles returned results in the timeline before accepting the summary.
- If QA failed or missed the checkout, **re-run only that member** rather than merging without tests.
- When Engineer and QA used separate worktrees, re-run QA's tests on the fix branch before merging.

## Gate Releases with Human Approval

In `/workflows` (see [Workflow approvals](../workspace/automation-and-goals.md)), join parallel review and check nodes into a single `APPROVAL` node. Approve only when the implementation diff, zero open P0/P1 items, and passing tests are all visible.
