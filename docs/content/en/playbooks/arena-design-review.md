# Technical Design Reviews with Blind Arena & Debate

When deciding between WebSocket vs SSE, local cache vs server state, or splitting a service, asking a single model often produces agreeable hand-waving. Use Arena Blind Mode and Consensus Debate to force two sources to expose each other's blind spots.

## Pick the Right Matchup Preset

Open **Arena** (overview in [Model comparison](../workspace/arena.md)) and match the preset to your question:

- **Local vs Cloud**: Test whether a local model handles routine scripts or triage reliably.
- **Model vs CLI**: Compare a pure reasoning answer against one grounded in your repository.
- **CLI vs CLI**: Have two coding CLIs independently propose an architecture from the same checkout.

## Use Blind Mode (`Alt+B`) and Diff View (`Alt+D`)

1. Press `Alt+B` to hide model identities across answers, critiques, and the judge verdict.
2. Press `Alt+D` once both finish and toggle **Only Differences**.
3. **Read the divergences first**: Overlap usually signals safe ground; disagreement spotlights edge cases around concurrency, permissions, compatibility, or recovery.

## Run a 3-Round Consensus Debate

Send a structured decision prompt first (read-only), then click **Start Consensus Debate**:

```text
Recommend a design for syncing long-running desktop automation status (review only, no edits):
Options: A. REST polling; B. WebSocket; C. Server-Sent Events (SSE).
Answer in 4 short blocks:
1. Recommended option and top 3 reasons.
2. Concrete weaknesses of the other two on reconnect, proxies, and memory use.
3. The 2 likeliest failure modes in your pick and how to mitigate them.
4. The smallest experiment that validates the choice.
```

Take the verdict into [Plan before code](./plan-before-code.md) to lock file changes, or into [Parallel worktrees](./parallel-worktrees.md) to benchmark both implementations.

## Turn the Verdict into a Short ADR

Click **Download .md** to save `mateone-pk-comparison.md` and trim it into a half-page ADR (Context, Options, Decision, Trade-offs, Verification). Attach it via `@` inside future `/plan` sessions so later edits respect the original decision.
