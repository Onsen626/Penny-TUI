# Supervisor renderer handoff

This directory splits supervisor work into two seams. **Rendering owns exactly one
file**; everything else is integration.

| Area | Files | Owner |
| --- | --- | --- |
| Integration (execution + operation form) | `supervisor.js`, `supervisor-run.mjs`, `supervisor-display.mjs` | integration |
| Rendering | `supervisor-render.mjs` | renderer |

Do not change `supervisor.js` or `supervisor-run.mjs` to make rendering work. If a
display field is missing, treat it as an integration bug and report it.

## Renderer interface

`supervisor.js` calls:

```js
const renderer = createSupervisorRenderer(pi, ctx); // from supervisor-render.mjs
run.display.subscribe((event) => renderer.event(event));
// after the run finishes and the report is archived:
renderer.end(outcome);
// on a failed teardown:
renderer.dispose();
```

Keep the export and the three methods. `event()` receives one normalized event
per call; `end()` receives the archival outcome (`runId`, `status`, `deliverable`,
`transfers`, `executions`, `usage`, `timeline`, `compaction`).

`registerSupervisorEntry(pi)` is called once per extension. It currently registers
a plain-text `registerEntryRenderer`. Replace it with Pi's native components
(Markdown message, tool card, thinking block, status footer).

## Display event contract (v1)

Produced by `supervisor-display.mjs`. Every event has `kind`. Speaker fields:

- supervisor: `speaker: "supervisor"`
- specialist: `speaker: "specialist"`, `agent`, `index`

| kind | fields | notes |
| --- | --- | --- |
| `run_start` | `runId, objective, scope, model, startedAt, maxTurns, toolCallLimit, maxTransfers` | first event, always replayed; `scope: []` and `toolCallLimit: null` mean unrestricted |
| `specialist_start` | `speaker, agent, index` | a specialist session opened |
| `message_start` | `speaker, agent?, index?, messageId` | one per assistant message |
| `message_delta` | `speaker, ..., messageId, text? \| thinking?` | append; `text` and `thinking` never mix |
| `message_end` | `speaker, ..., messageId, text, thinking, stopReason` | full text, replace the accumulated deltas |
| `tool_start` | `speaker, ..., toolCallId, toolName, args` | non-transfer tools only |
| `tool_end` | `speaker, ..., toolCallId, toolName, resultText, isError, durationMs?` | pair by `toolCallId` |
| `transfer_start` | `speaker:"supervisor", agent, objective, scope, knownFacts, constraints, expectedOutput` | delegation began |
| `transfer_end` | `speaker:"supervisor", agent, objective, reply, isError` | delegation returned |
| `exit` | `speaker:"supervisor", deliverable` | supervisor called `exit` |
| `steer` | `text` | user appended an instruction |
| `status` | `status` | `running` / `cancelling` / `cancelled` / `stop_failed` |

Rules:

1. **Dedupe by `messageId`.** Streaming deltas share one id; `message_end` closes
   it. Do not append the same message twice.
2. **Keep speaker attribution visible.** The integration already separates
   supervisor from each specialist (`agent` + `index`); do not merge them.
3. **Display must not enter model context.** The run executes in separate
   runtime sessions, so rendering is display-only. Do not call `pi.sendMessage`
   with `triggerTurn`, and do not mutate the host conversation.
4. **`end(outcome)` is the only completion signal.** Do not infer completion from
   a tool event; a cancelled or `stop_failed` run still calls `end`.
5. **Buffer replay is safe.** `run.display.subscribe()` replays every event from
   `run_start`, so the renderer may attach after the run starts.

## Testing

The integration is covered by:

- `test/supervisor-display.test.mjs` — event normalization.
- `test/supervisor-run.test.mjs` — `run.display` wiring against a fake session.
- `test/supervisor-command.test.mjs` — operation form and renderer forwarding.

Rendering tests belong in `test/supervisor-render.test.mjs` (new) and must not
mock the orchestrator.

Run:

```sh
node --import ./packages/coding-agent/src/experimental/source-resolver.ts \
  --test "apps/penny/**/*.test.mjs"
```
