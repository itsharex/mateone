# Arena Comparison

After reading this page, you can run one prompt across two models or coding CLIs in parallel, hide provider names with Blind Mode, record W-L-T results, and export a Markdown review report.

## Modes Compared

| Mode | Display | Best For |
| --- | --- | --- |
| Standard side-by-side | Shows model names, latency, and token counts in real time | Quick checks of speed and completeness |
| Blind Mode | Hides labels and randomizes left/right placement until you vote | Removing brand bias during architecture selection |
| Inline Diff view | Highlights divergent lines and clauses between answers | Comparing SQL queries, patches, or PRD edge cases |

## Run a Parallel Comparison

1. Open **Arena** and choose two engines or presets (mix cloud APIs, local Ollama, and any of the 30 CLIs).
2. Enable **Blind Mode** when evaluating quality without bias; swap sides anytime.
3. Paste a prompt with explicit acceptance checks:

```text
Compare two undo-delete designs:
A. Single global timer; a new delete replaces the previous toast.
B. Independent timer per item.
Delete Report at 0s, Budget at 6s, click Undo at 9s.
Show a state table for t = 0, 6, 9, 10, 16s and call out edge-case bugs.
```

4. Wait for both streams to finish and review the summary metrics bar (latency, output size, error status).

![Arena comparison view displaying two model responses side by side](../../../public/screens/en-arena.webp)

## Vote, Adopt & Export

- **W-L-T leaderboard**: Mark left win, right win, or tie to update local win-loss-tie counts.
- **Adopt winner**: Copy the stronger proposal back into your main chat so a CLI can implement it.
- **Export `.md` report**: Save the prompt, both outputs, metrics, and verdict as Markdown for PR discussions.

> **Note:** Running two flagship reasoning models consumes twice the upstream quota. Use lightweight models or `plan` mode first to filter weak approaches.

## Next Steps

- Review and apply resulting code changes: [Diff Review & Code Apply](diff-review.md)
- Configure CLIs and `:8081` bridge routing: [Unified CLI Management](cli-management.md)
- Follow the design review playbook: [Blind Arena Design Review](../playbooks/arena-design-review.md)
