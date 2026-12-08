# Penny offline run records

Run from the repository root with Node.js 22.19 or later. The only task is to read one local UTF-8 text file. No installation or credentials are needed.

```sh
node apps/penny/cli.mjs start --file apps/penny/README.md --mode single --model-version offline-no-model --token-budget 0
node apps/penny/cli.mjs show RUN_ID
node --test apps/penny/cli.test.mjs
```

Replace `RUN_ID` with the `runId` printed by `start`. Both commands accept `--store DIR` (default: `~/.penny/runs`). Use the same directory for both. The mode (`single` or `supervisor`), model version label, and nonnegative token budget are saved configuration. Neither mode calls a model or executes a command. The Agent ID identifies the one offline reader.

`start` prints JSON with the Run ID, final status, end reason and absolute record directory. That directory holds `record.json` with the input path, configuration, IDs for Run, Task, Agent and tool call, and the outcome. A successful read saves every input byte to `output.txt`. Reading the run later uses only these saved files. A failed read still creates a record with a reason and error detail.

`show` prints the full record and text output as JSON. An empty file produces an empty string. The following states describe what could be read:

| State | Meaning |
| --- | --- |
| `available` | The record can be read. Inspect `record.result` for the task outcome. |
| `not_generated` | No directory exists for this ID in the selected store, or the recorded task failed before producing output. Deleting a whole run directory also removes evidence it existed. |
| `missing` | The run directory exists, but its record or expected output file is absent. |
| `corrupt` | Metadata is malformed or inconsistent, or the saved output differs from its recorded SHA-256 digest. |
| `io_error` | A filesystem operation failed for another reason; see `detail`. |

Exit codes: `0` for a completed task or readable record (including a recorded failed task), `1` for a failed task, unavailable record or filesystem error, and `2` for invalid arguments.

## Inspect history inside Pi

With the Pi 1.8 terminal installed, load the extension when opening Pi:

```sh
pi -e ./apps/penny/history.js
```

For a custom CLI `--store DIR`, pass `--penny-store DIR` to Pi. Both default to `~/.penny/runs`. From a development checkout with Pi's dependencies and model catalog installed, use `./pi-test.sh --no-env --offline -e ./apps/penny/history.js`.

Enter `/penny-history` to choose a saved Run ID, its task and its recorded agent. Enter `/penny-history RUN_ID` to open that run directly, including after restarting Pi. The viewer shows the original status, end reason, tool call ID and saved output or its availability state. Use the arrow keys or Page Up / Page Down to read. Escape returns one level; leaving the browser restores the native editor. These keys follow Pi's selection bindings.

Viewing history reads the same local files as `show`. It never sends the displayed text to the editor, runs a tool, or creates or switches an agent session. Terminal control characters other than line feeds appear as visible Unicode escapes. The CLI still returns the original text.

The #2 format records one offline reader per task, including runs labeled `supervisor`. Saved #4 Single reviews appear as `Single reviewer`: a completed review shows its report; an incomplete review shows the end reason and any saved summary error. Neither format contains multiple expert sessions. See the [terminal check and outstanding acceptance evidence](history-check.md).

For a saved #5 local document review, choose the supervisor to read the entire archived report, or select a reviewer to read just that assignment and reply. The reply includes citations with their saved line numbers and quotations. If a material was unavailable, the supervisor report and both replies remain readable. Opening these views does not access the original documents.

```sh
node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test apps/penny/history.test.mjs
```
