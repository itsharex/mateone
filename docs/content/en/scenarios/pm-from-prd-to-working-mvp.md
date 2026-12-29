# Product Managers Shipping Working MVPs: From PRD to Running App Without Waiting Two Sprints

After writing a PRD, waiting two sprints just to learn whether sales will actually use a feature wastes everyone's time. Inside MateOne, a PM can create a managed project, build a working internal MVP with automatic local snapshots, launch it without touching a terminal, and hand a clean diff to engineering once validated.

![MateOne workspace showing project directory binding, permission mode selector, and scenario app shortcuts.](../../../public/tutorials/v032/mateone-v032-chat-table-theme.png)

## Scenario: Testing a Customer-Feedback Triage Tool

Before asking engineers to prioritize a CSV feedback classifier, you want three sales reps to try uploading a real sample export. A working prototype settles the debate faster than a 20-slide deck.

## Create a Managed Project With Silent Local Snapshots

1. Open **More → Projects** and create a folder. MateOne initializes local Git silently so nothing is pushed externally yet every turn stays reversible.
2. Stay in unbound pure chat while refining specs; bind the project only once you want files written to disk.
3. Start with the **Product Manager** or **Full-Stack Dev** scenario app to draft the PRD and acceptance table before generating code; see [Chat workflows](../workspace/cli-management.md).

## Launch Without a Terminal and Undo Safely

- MateOne auto-detects Node.js, Python, and static HTML projects. Click **Start** to run the app with live logs and **Stop** to terminate cleanly via `SIGTERM`.
- Missing `Node.js`, `Python 3`, `uv`, or `Git`? Check **Settings → General & Appearance → Built-in Runtimes** for guided installs.
- If an edit breaks the page, use **Undo Turn** or restore any earlier silent snapshot from Version History without knowing Git commands.

## Hand Engineering a Clean, Diffable Baseline

- Once real users confirm the workflow, open the Diff view (see [Code review](../workspace/diff-review.md)) and pass engineering the exact files, diff summary, and verified edge cases.
- Engineers skip guesswork and never inherit unversioned zip archives.

## Three Guardrails for PM-Built MVPs

- Use sample or anonymized data only—never wire a prototype directly to production writes.
- Switch the composer to **Plan** mode first so you approve the file list before generation starts.
- If feedback shows the idea misses the mark, archive the project early and save two sprints of engineering effort.
