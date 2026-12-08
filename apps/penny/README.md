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
