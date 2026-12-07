<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:project-memory -->
## Project memory (shared with Claude Code and Codex)

Scope (see `docs/MAIN_GOAL.md`):
- Live forward signal display and alerts: the live engine (`lib/signal/live/`, `docs/STRATEGY_RULES.md`) on the dashboard and in Telegram / FCM alerts, each locked setup once. Untested for edge; never automated order execution.
- XAUUSD offline historical research and educational paper simulation, with research integrity intact: never edit the hash-pinned files in `research/src/dataset.mts` SOURCE_FILES (e.g. `lib/server/mt5.ts`, `lib/signal/setups/*`, `lib/alerts.ts`); build beside them.
- No deployment unless asked.

Read first, in order: `docs/INDEX.md` (map), then `docs/MAIN_GOAL.md`, `docs/PROJECT_STATE.md`, `docs/NEXT_TASK.md`, `docs/AI_HANDOFF.md`.

- Claude Code implements approved tasks; Codex independently validates and tests.
- Read only files relevant to the task. Do not bulk-load `docs/research/` or `pdf books/`.
- Never run backtests or inspect the sealed reserve unless the task explicitly authorizes it.
- Preserve earlier research reports and frozen artifacts; unrelated changes (e.g. `mt5_bridge/`) stay untouched.
- Memory upkeep (Claude Code and Codex, automatic):
  - Before each task: read `docs/PROJECT_STATE.md`, `docs/NEXT_TASK.md` and `docs/AI_HANDOFF.md`.
  - After each completed task: update `PROJECT_STATE.md` (verified progress), `NEXT_TASK.md` (next approved task) and `AI_HANDOFF.md` (changes, test results, blockers). Update `INDEX.md` only when a new relevant document is created.
  - Keep updates concise; edit in place, do not duplicate information or load unneeded files.
  - Never mark unverified work as passed; record what was actually run and its result.
- No secrets or private data in memory files. No commit, push or deploy unless asked.
<!-- END:project-memory -->
