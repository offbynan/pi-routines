# Plan: pi-routines — Claude Code's cron system ported to pi

**Goal:** Create a pi extension that replicates Claude Code's internal scheduling system as closely as possible, using direct code from the leaked source.

## Architecture (mirrors Claude Code exactly)

```
~/repos/pi-routines/
├── package.json              # pi extension metadata + deps (chokidar, zod)
├── tsconfig.json
├── src/
│   ├── index.ts              # Pi extension entry point (session_start/shutdown → scheduler lifecycle)
│   ├── cron.ts               # Direct port of src/utils/cron.ts (parser + computeNextCronRun)
│   ├── cronTasks.ts          # Direct port of src/utils/cronTasks.ts (storage layer)
│   ├── cronTasksLock.ts      # Direct port of src/utils/cronTasksLock.ts (cross-session lock)
│   ├── cronScheduler.ts      # Direct port of src/utils/cronScheduler.ts (1s poll + chokidar + jitter)
│   ├── tools/
│   │   ├── cronCreate.ts     # CronCreate tool adapted to pi's tool API
│   │   ├── cronDelete.ts     # CronDelete tool
│   │   └── cronList.ts       # CronList tool
│   └── commands/
│       └── loop.ts           # /loop command (interval parsing + immediate execution)
└── README.md
```

## What gets ported directly (minimal changes)

| Claude Code file | Pi-routines file | Adaptation needed |
|---|---|---|
| `src/utils/cron.ts` | `src/cron.ts` | None — pure logic, no deps |
| `src/utils/cronTasks.ts` | `src/cronTasks.ts` | Replace `getProjectRoot()` with pi's `ctx.cwd`, remove GrowthBook |
| `src/utils/cronTasksLock.ts` | `src/cronTasksLock.ts` | Replace `getSessionId()` with pi's session ID, remove zod (use manual validation) |
| `src/utils/cronScheduler.ts` | `src/cronScheduler.ts` | Remove GrowthBook jitter config (hardcode defaults), replace `logEvent` with console |
| `CronCreateTool.ts` | `src/tools/cronCreate.ts` | Adapt to pi's `registerTool` API instead of `buildTool` |
| `CronDeleteTool.ts` | `src/tools/cronDelete.ts` | Same |
| `CronListTool.ts` | `src/tools/cronList.ts` | Same |
| `loop.ts` skill | `src/commands/loop.ts` | Adapt to pi's `registerCommand` API |

## Key design decisions

1. **File-backed storage** in `.pi/scheduled_tasks.json` (same pattern as Claude's `.claude/scheduled_tasks.json`)
2. **Cross-session lock** so multiple pi instances in the same directory don't double-fire
3. **Jitter** hardcoded to Claude's defaults (no GrowthBook dependency)
4. **Session-scoped tasks** stored in memory (die with the process) + durable tasks on disk
5. **Missed task recovery** — prompts user on startup if one-shot tasks were missed
6. **`/loop` command** — same parsing logic as Claude Code's

## Dependencies

- `chokidar` (file watching — already in pi's dep tree)
- `zod` (schema validation — already in pi's dep tree)
- `@earendil-works/pi-coding-agent` (peer dep for ExtensionAPI types)

## Porting strategy

### Phase 1: Core scheduling engine (no pi dependency)
- `src/cron.ts` — verbatim copy, zero changes needed
- `src/cronTasks.ts` — replace bootstrap/state imports with passed-in `cwd` parameter
- `src/cronTasksLock.ts` — replace `getSessionId()`/`getProjectRoot()` with constructor params
- `src/cronScheduler.ts` — remove GrowthBook, hardcode DEFAULT_CRON_JITTER_CONFIG, remove analytics

### Phase 2: Pi integration layer
- `src/tools/cronCreate.ts` — pi's `registerTool` with TypeBox schema
- `src/tools/cronDelete.ts` — same
- `src/tools/cronList.ts` — same
- `src/commands/loop.ts` — pi's `registerCommand`

### Phase 3: Extension wiring
- `src/index.ts` — listen to `session_start`/`session_shutdown`, create scheduler, pass `onFire` → `pi.sendUserMessage`

## Claude Code's scheduler details (reference)

- Polls every 1s (`CHECK_INTERVAL_MS = 1000`)
- File watcher (chokidar) hot-reloads `.claude/scheduled_tasks.json` on change
- Lock file (`.claude/scheduled_tasks.lock`) prevents double-fire across sessions
- Non-owning sessions probe lock every 5s, take over if owner PID is dead
- Two task types: durable (file-backed, survives restart) and session-only (in-memory)
- Jitter: recurring tasks get forward delay (10% of interval, max 15min); one-shots get backward lead on :00/:30 marks (max 90s)
- Missed tasks: on startup, one-shots whose fire time passed are surfaced to user for confirmation
- Recurring max age: 7 days (auto-expire unless marked permanent)
- `/loop` skill: parses interval from natural language, converts to cron, schedules recurring + executes immediately
