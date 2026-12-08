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

## Read-only check of the two #4 Single runs

On the #7 branch at `4557ef3e5`, both the CLI and Pi initially reported `corrupt` for these IDs. The reader recognized only the #2 file-read format. The repair reuses #4's saved Single record validator from `2a255a5dd`. It does not load the Single runner.

Opened the same two IDs directly with `/penny-history RUN_ID` in a 220-column, 48-row pseudoterminal. Pi used a temporary home and session directory, `--no-session --offline --no-tools`, no provider credentials, and only the explicitly loaded history extension. The store was `~/.penny/runs` from the original home. No terminal transcript or report text was saved.

| Run ID | Status / end reason in both Pi and CLI | Observation |
| --- | --- | --- |
| `run-d5a55d24-7825-40b6-9b78-3890a1b0970e` | `completed / report_written` | Selected the task and Single reviewer. Pi displayed `Output: available`. All nonblank lines of the 847-byte saved report appeared in order. CLI output matched the file byte for byte and its SHA-256 matched the record. |
| `run-8e37273e-7d0d-4a80-8171-9532a44599f0` | `incomplete / summary_failed` | Pi displayed `Output: not_generated` and the recorded missing-credential explanation. The saved review step was failed, the report was pending, and no output file existed. |

Both CLI `show` calls and Pi exited with status 0. File names, SHA-256 digests and modification times in both run directories were unchanged after viewing. No Pi session file was created. Neither run was started or resumed.

## #5 local document reviews: supervisor and two reviewers

Used the two archived runs and CLI receipts supplied in `/tmp/penny-issue-5-evidence.XWG4x5/verification.json` (producer commit `573b89739`). The store was its adjacent `runs` directory. With the same isolation as above, opened each Run ID in a 220-column, 36-row Pi pseudoterminal, selected the task, and switched from the supervisor to `records-reviewer` and then to `evidence-reviewer` using the agent menu.

| Run ID | CLI and TUI status / reason | Records reviewer | Evidence reviewer |
| --- | --- | --- | --- |
| `run-4a9ab699-6d4c-42f0-afe9-8a9c824e34a4` | completed / review_completed | reviewed; 1 citation, line 1 | reviewed; 1 citation, line 1 |
| `run-fa0112cf-6fc0-43fb-8549-f0639c9ebea6` | failed / material_unavailable | reviewed; 1 citation, line 1 | unavailable; 0 citations, 1 recorded error |

Read all pages from the terminal screen. For each run, the supervisor view matched the full archived JSON report; each reviewer view matched its own assignment and reply, including task, sender, recipient, citations and unresolved items. Both CLI `show` results matched the original receipts. A separate read-only check compared all three quotations to the specified lines of their respective source files and confirmed those files matched commit `573b89739`. The unavailable material was absent and had no quotation.

Before and after viewing, SHA-256 matched for all four run files, both cited source files and the verification receipt. The run file lists and modification times were unchanged; no session file was created. Pi exited with status 0. No private quotation or transcript is included here.

## Outstanding acceptance

The #5 archive demonstrates switching among three recorded roles in one task. Its two replies came from local document rules. It contains no model-backed expert sessions. Verifying live expert delegation, return and historical transcripts still requires an actual run that records those sessions.
