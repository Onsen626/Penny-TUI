# Penny terminal launcher

输入 `penny` 后直接打开 Penny 的输入界面，保留紫色 `Penny v0.1.0` 标题。启动器暂时关闭本地文档复核菜单和 `/penny-mode`，旧记录仍可查看。

## 安装和卸载

在 macOS 或 Linux 上使用 Node.js 22.19 或更高版本。从仓库根目录执行：

```sh
type -a penny                         # 检查当前终端中的命令、别名和函数；已有同名项时停止安装
npm ci --ignore-scripts
npm run hydrate:model-data            # 已备有本仓库的模型目录数据时可跳过
npm run build:offline
node apps/penny/install.mjs
```

安装程序检查 `PATH` 中的同名文件，并在已加入 `PATH` 的 `~/.local/bin` 创建指向本仓库的符号链接。请保留仓库和构建产物。无需管理员权限。卸载时从同一仓库执行 `node apps/penny/install.mjs --uninstall`；归档保留在原处。

## 使用

- 输入 `penny` 启动。启动参数保持离线模式；宿主会话使用 Pi 默认工具，直接输入任务即可执行。`/supervisor` 保持不变，仍只使用运行时目录工具和独立专家会话。
- Single 普通会话每次生成最终文本后，自动保存到记录目录的 `single/<Run ID>.json`。历史列表中 Single 项显示时间和编号。达到输出上限时标记为部分回复；空文本、失败和取消不生成正常回复报告。记录仅包含最终可见回复和元数据，回复中出现的敏感内容也会原样保存。浏览历史不会触发新会话或登记 Finding。
- `/single-finish`：在本次 Single 回复完成后确认结束，沿用原 Run ID 更新结束原因。不会调用模型、合并历史回复或清空会话。截断标记仍保留，任务结果为未确认。
- `/single-cancel`：运行中请求取消，等待宿主空闲；如有进程跟踪器，还需确认受跟踪进程退出。历史中记录“已取消”或“停止未确认”，不保存中途输出。命令仅作用于当前 Single。
- 输入 `/penny-history` 选择记录，或输入 `/penny-history RUN_ID` 查看指定报告。报告分页器支持鼠标滚轮、↑/↓、PageUp/PageDown、`g`/`G` 跳到首尾，页脚显示滚动百分比。
- 输入 `/finding` 选择运行记录，或输入 `/finding RUN_ID` 直接打开该次运行的 Finding 列表。列表显示最新修订的严重程度、证据状态和标题。选中条目后可打开中文报告正文、当前修订的证据、历史修订；按 Esc 返回。查看不会生成 Finding 或重新执行任务。Supervisor 运行没有已登记的发现时，选择「查看完整报告」即可阅读原文。
- 输入 `/supervisor 任务描述` 启动一轮主管编排；只输入 `/supervisor` 时先打开多行编辑框。提交前会显示任务、当前模型、授权范围和委派预算，Esc 直接取消且不发请求。命令立即返回，宿主编辑器保持可用；编辑器上方的 widget 实时显示主管文本、工具调用、委派和专家回复，固定占半屏。运行中用 `/supervisor-cancel` 取消，用 `/supervisor-steer <文本>` 追加指令。取消时先进入「正在取消」，确认子会话空闲、本次启动的工具进程退出后才显示「已取消」；清理失败显示「停止失败」。任务和范围都按原文使用，范围只写入提示词。
- `/supervisor` 需要先在 Penny 中用 `/model` 选定模型。报告保存在与 `/penny-history` 相同的 `--penny-store` 目录（默认 `~/.penny/runs`），退出并重新启动 Penny 后仍可通过 `/penny-history` 按运行编号读回；旧记录保持可读。

成功完成的 Supervisor 最终交付物中，每个以 `- [Finding] ` 开头且带有正文的独立行都会登记为一条 `info / unconfirmed` 记录。例如：`- [Finding] 文档没有列出保留期限`。如需自动登记，可在任务描述中要求使用此格式。普通报告文字、任务描述、专家中间回复及取消或失败的交付物不会自动登记。浏览旧报告不会补登记录。

Finding 正文沿用 CyberStrikeAI 的单条报告顺序，保留 Penny 的编号、证据程度、判断来源和接收时间。报告中缺少的内容显示「未记录」。证据菜单可按修订打开同一次运行保存的完整输出或引述原文，并显示来源实例、工具调用编号和归档位置。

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
| `affectedVersions` | Optional array of nonempty version labels. |
| `prerequisites`, `verificationSummary`, `remediation`, `retest` | Optional nonempty text for preconditions, a high-level verification summary, remediation and retest notes. |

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

## Inspect history inside Penny

Start `penny`, or run `penny --penny-store DIR` to browse a custom archive. The default is `~/.penny/runs`.

Enter `/penny-history` to choose a saved Run ID, its task and its recorded agent. Enter `/penny-history RUN_ID` to open that run directly, including after restarting Penny. The viewer shows the original status, end reason, tool call ID and saved output or its availability state. Use the arrow keys or Page Up / Page Down to read. Escape returns one level; leaving the browser restores the native editor. These keys follow the configured selection keys.

Viewing history reads the same local files as `show`. It never sends the displayed text to the editor, runs a tool, or creates or switches an agent session. Terminal control characters other than line feeds appear as visible Unicode escapes. The CLI still returns the original text.

The #2 format records one offline reader per task, including runs labeled `supervisor`. Saved #4 Single reviews appear as `Single reviewer`: a completed review shows its report; an incomplete review shows the end reason and any saved summary error. Neither format contains multiple expert sessions. See the [terminal check and outstanding acceptance evidence](history-check.md).

For a saved #5 local document review, choose the supervisor to read the entire archived report, or select a reviewer to read just that assignment and reply. The reply includes citations with their saved line numbers and quotations. If a material was unavailable, the supervisor report and both replies remain readable. Opening these views does not access the original documents.

```sh
node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test apps/penny/history.test.mjs
```
