# Terminal check: Penny history (#7)

2026-12-08, macOS, Node 24.13.1, Pi 1.8.0 from the checkout based on `e9251079e`. This check drove the running Pi process through a 100-column, 28-row pseudoterminal.

## Setup

Used a temporary store. The #2 CLI read a text file containing `BEGIN EVIDENCE`, rows 000–099 and `END EVIDENCE`. Deleted that input, then used the CLI to record the failed read of the same path. Pi opened one existing sample JSONL transcript containing a saved user message, read call and tool result.

```sh
"$REPO/pi-test.sh" --no-env --offline --session "$SESSION" --session-dir "$SESSIONS" \
  --no-extensions --no-skills --no-prompt-templates --no-context-files --no-tools \
  -e "$REPO/apps/penny/history.js" --penny-store "$STORE"
```

## Observed interaction

1. The native transcript displayed `NATIVE MESSAGE EXAMPLE` and `read notes.txt`. Ctrl+O expanded the saved result `NATIVE TOOL EXAMPLE`.
2. Submitted `/penny-history`, chose the completed run, its task, then `Offline reader: agent-811c650f-f6bf-4b6c-8f31-a83b70fb87c2`. Page Down advanced through `Rows 1-25/110`, `26-50/110`, `51-75/110`, `76-100/110` and `86-110/110`. The first and last evidence markers were visible.
3. Escape returned through the agent, task and run selectors to the native editor. Submitted `/penny-history run-3197e336-7dd7-4885-9c83-ffdc9baade1b`, selected its offline reader, and saw `Output: not_generated` and the saved `ENOENT` detail.
4. Returned to the native editor, typed `NATIVE EDITOR RESTORED`, cleared it without submission and exited Pi with `/quit` (exit 0). Ran `node apps/penny/cli.mjs show RUN_ID --store "$STORE"` in fresh processes for both IDs:

| Run ID | TUI status / end reason | CLI status / end reason | CLI output state | CLI exit |
| --- | --- | --- | --- | --- |
| `run-811c650f-f6bf-4b6c-8f31-a83b70fb87c2` | completed / file_read | completed / file_read | available | 0 |
| `run-3197e336-7dd7-4885-9c83-ffdc9baade1b` | failed / input_read_failed | failed / input_read_failed | not_generated | 0 |

Compared file names and SHA-256 digests immediately before entering history and after Pi exited. Both run records, the one output file and the one session file were unchanged. Output SHA-256: `d3ae80f80a7ea45fdd7b62b6f5c8d76c5f65d131c84b08ae710506dd6788544b`. The original input remained absent. Before this comparison, Pi startup had appended its normal thinking-level setting to the sample session.

## Outstanding acceptance

These records cover a single offline reader per run. The sample Pi transcript checks native display only. #4 and #5 must supply actual task-to-expert session references and transcripts to verify choosing between multiple expert sessions in one run, opening each complete output and returning to the original session without replay. No live model or expert delegation was exercised here.
