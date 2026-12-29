# 4-Part Prompt Engineering: From Vague Ideas to Exact Delivery

Writing "fix the login bug" usually sends a coding agent across unrelated files or pushes it to guess server behavior. Split the request into **evidence, boundaries, acceptance, and a stop-gate**, and attach only relevant files with `@` to get a minimal patch on the first pass.

## Why Vague Prompts Fail

Compare the four most common pitfalls with concrete rewrites. Pair these patterns with `/files` and `/diff` as described in [Chat tips](../workspace/cli-management.md).

| Vague Prompt | Why It Breaks | Better Prompt |
| --- | --- | --- |
| "Fix the login failure" | No repro steps, file scope, or pass criteria | Attach the form and API client; describe the exact error path |
| "Clean up the code too" | Invites large drive-by refactors that bloat diffs | State "no unrelated formatting, renaming, or refactoring" |
| "Test it when done" | Agent may skip checks or weaken assertions | Ask for a failing test first, minimal fix second, and raw output |
| "Read the whole repo" | Fills context with noise and hides key lines | Pick only 2–4 relevant files with `@` |

## The 4-Part Prompt Template

Before editing code, type `/plan` to draft a message and fill in all four blocks. When the blast radius is unclear, run a read-only pass first following [Plan before code](./plan-before-code.md).

```text
[1. Evidence & Goal]
Symptom: Submitting a wrong password only displays "Login failed", hiding network vs auth errors.
Scope: Rely strictly on the attached AuthView.tsx and api.ts.

[2. Investigation & Boundaries]
Trace where the error string travels with exact file:line references.
Do not edit unrelated files, do not refactor, and do not weaken existing assertions.

[3. Acceptance Criteria]
- HTTP 401 renders "Invalid username or password".
- Timeout or network failure renders "Network request failed".
- Add unit tests covering both paths: failing before the fix, passing after.

[4. Deliverable & Stop-Gate]
Start with the analysis and exact file change list only. Wait for my approval before editing.
```

## Keep Prompts Short with 3 Layers

Stop pasting the same team conventions into every thread. Push stable rules downward so each prompt only carries the current change:

1. **Project rules (Memory layer)**: Store directory conventions, error handling rules, and off-limits files once, then attach with `@` — see [Context and memory](./context-and-memory.md).
2. **Role & permissions (Companion layer)**: Separate Read-Only Reviewer, Test Writer, and Minimal Fixer into distinct companions with locked permission modes.
3. **Current task (Session layer)**: Keep the prompt focused on today's goal, target files, and pass criteria, then verify with `/diff`.

## 15-Second Pre-Send Checklist

- Is the right workspace directory active? (Spot-check with `/files` if you have duplicate clones.)
- Are the exact target files attached with `@`, with a note not to guess unseen backend behavior?
- Did you specify both what must NOT change and the exact test command that proves completion?
- If more than 3 files may change, did you add a stop-gate before edits begin?
