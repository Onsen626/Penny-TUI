# Penny local document reviews

输入 `penny` 打开 Pi 终端界面，选择 **Single** 或 **Supervisor**。两种任务都使用本地 UTF-8 文本，运行时无需模型账户。

## 安装和卸载

在 macOS 或 Linux 上使用 Node.js 22.19 或更高版本。从仓库根目录执行：

```sh
type -a penny                         # 检查当前终端中的命令、别名和函数；已有同名项时停止安装
npm ci --ignore-scripts
npm run hydrate:model-data            # 已备有本仓库的模型目录数据时可跳过
npm run build:offline
node apps/penny/install.mjs
```

安装程序检查 `PATH` 中的同名文件，并在已加入 `PATH` 的 `~/.local/bin` 创建指向本仓库的符号链接。请保留仓库和构建产物。已有的 `pi` 命令继续使用原来的安装位置。无需管理员权限。卸载时从同一仓库执行 `node apps/penny/install.mjs --uninstall`；归档保留在原处。

## 使用

1. 从文档所在目录执行 `penny`。方向键选择模式，回车确认。
2. 输入任务说明，例如“复核图书馆开放时间”。这段文字随报告保存。处理方法由所选模式决定。
   - **Single**：依次输入一个或多个文件路径，每次输入一个。在“Additional local file”处直接回车开始复核。报告引用每份材料的首尾非空行，并保留行号、原文和 SHA-256。
   - **Supervisor**：依次输入两个不同文件的路径。提交第二个路径后开始复核。基本复核检查行末空白、相邻重复行和 TODO/TBD，并返回带行号的原文。主管根据这些引用决定是否追加一次证据复核。
3. 结束后查看 Run ID 和结果。输入 `/penny-history` 选择记录，或输入 `/penny-history RUN_ID` 查看指定报告。Supervisor 记录还可以分别查看两份复核回复。

路径相对于启动目录解析，包含空格的路径可直接输入，无需引号。选择模式或填写资料期间按 Esc 取消，本次不创建记录。输入 `/penny-mode` 可以在当前界面重新选择。普通编辑器输入仍由 Pi 处理；Penny 只从文档任务表单启动复核。文档内容和任务说明均按文本处理，Supervisor 使用固定文件检查规则。

**Supervisor 如何决定追加复核：** 可用“字段名：值”标记需要交叉核对的资料，例如 `开放时间：09:00`。相同名称按原文比较，支持中英文冒号。两份资料有引用且字段一致时，主管直接完成报告。任一材料缺少可引用的原文、字段在其中一份缺失，或同名字段取值不同，主管便请固定的证据复核者重新读取这两份文件。复核者返回原文、行号与结论。只有间隔空白不同时可确认一致；实质差异和材料缺失保留为待确认事项。普通段落仅做文字校对，程序不会推断两段话意思是否相同。界面标注 `local rules`，整个决定过程不调用模型，也不执行资料里的命令或链接。旧报告仍可从历史记录读取。

默认归档目录为 `~/.penny/runs`。使用 `penny --penny-store DIR` 可指定其他目录，历史查看使用同一目录。`penny --help` 可在脚本中使用。验收命令、实际结果和兼容性记录见[启动器验收说明](launcher-check.md)。

## Offline run records CLI

Run the following commands from the repository root with Node.js 22.19 or later. The original `start` command reads one local UTF-8 text file. This CLI requires no installation or credentials.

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

## Finding review and report export

The review CLI reads existing local Run records. It never repeats the file read recorded by `start`.
Use the same `--store DIR` as the original Run. Example with the included unconfirmed Finding:

```sh
node apps/penny/findings-cli.mjs submit RUN_ID --request retention-notes --file apps/penny/examples/finding.json
node apps/penny/findings-cli.mjs revise RUN_ID FINDING_ID --request retention-review --file revised.json
node apps/penny/findings-cli.mjs export RUN_ID > report.json
node --test apps/penny/cli.test.mjs apps/penny/findings.test.mjs apps/penny/archived-findings.test.mjs
```

Use the `findingId` printed by `submit`. For `revised.json`, copy the sample and edit the assessment.
Each revision is a full snapshot. Repeating a command with the same Run, submitting instance, request key,
operation and draft returns the original receipt. Reusing that key with a different operation or content
returns `request_conflict`. A new submission with the same title and a new key remains a separate Finding.

| Draft field | Value |
| --- | --- |
| `title`, `description`, `impact`, `location`, `assessmentSource` | Nonempty text. Describe the issue, its impact and who or what made the assessment. |
| `severity` | `info`, `low`, `medium`, `high`, or `critical`. |
| `proof` | `unconfirmed`, `confirmed`, or `exploited`. This records the submitter's judgment; no independent verification takes place. |
| `evidence` | Array of IDs from this Run's `export` → `evidenceIndex[].evidenceId`. For a one-file Run the ID is `record.toolCallId`. Only unconfirmed leads may use an empty array. |
| `unresolved`, `cve`, `cwe` | Optional arrays of nonempty strings. Use `unresolved` for remaining work. |

The CLI stamps receipt time, task, role and submitting instance from the selected Run and session; identity
and time fields in the draft are rejected. The default session (`main`) uses `record.agentId`; its role follows
the saved mode. For offline expert examples, a supervisor Run may contain `experts.json` beside `record.json`:

```json
{"runId":"RUN_ID","taskId":"TASK_ID","agentIds":["sample-local-reviewer-1"]}
```

Use the actual Run and Task IDs from `show`. Pass `--session sample-local-reviewer-1` to select this
recorded expert instance. A session selector reads trusted local metadata; it does not authenticate a person
or launch an expert. The #2 record has one task and one tool call. The expert roster is an offline sample
contract for that task.

`export` writes JSON to standard output. It includes the saved task outcome, all Finding revisions
(latest last), remaining work from the latest revision of each Finding and any failed task, and an
evidence index. Match a revision's reference to `evidenceIndex[].evidenceId`, then open `outputPath`.
When a `jsonPointer` is present, follow it in that JSON document to read the archived text.
The index identifies the original producing instance separately from the
submitter. `recordPath` references open the saved metadata. Paths are absolute and refer to this local
store; keep the store with the report. Missing or corrupt Run output causes export to fail.

For a saved #4 Single review, each completed read points to the full text in `record.json`;
`taskSummary.reportPath` contains the original summary. For a #5 document review, the supervisor's
tool call points to the whole saved report. Each archived quote has its own evidence ID, reviewer
instance, JSON pointer, source file label and line number. The archive contains quotations from the
source files, not full copies. Select a reviewer with its saved instance ID; no separate roster is needed.
For both review formats, Finding histories label CLI imports with `registrationMode: "offline_import"`.
`sessionContext` identifies the selected recorded session; the CLI has no evidence of a live submission.

Revisions are stored in `findings.sqlite` in the Run directory using Node's built-in SQLite module.
Some Node versions print an experimental SQLite warning to standard error. The review commands exit
with `0` for success (including a duplicate), `1` for record or filesystem errors and `2` for invalid CLI arguments.

## Offline evaluation receipts (#9)

Run `node --test apps/penny/sample-eval.test.mjs` to submit a saved #8 report to two local test
profiles and check scoring, receipt storage and cleanup. See the [sample contract and evidence
instructions](examples/eval/README.md) to keep the submissions, raw replies and receipts.

The [offline integration check](offline-integration.md) uses a fresh export, submits it through the CLI to
both local profiles, and verifies that neither receipt adds a formal trial.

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
