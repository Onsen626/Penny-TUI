# Offline archive and receipt acceptance

On 2026-12-08 (macOS, Node 24.13.1), the public commands read a saved Single archive, registered one
explicitly marked test Finding, exported its report, submitted that export to both local service
profiles, and summarized the two saved receipts. **Formal executions added: 0.**

## Repeat the check

From the repository root, with the normal workspace dependencies installed:

```sh
PENNY_INTEGRATION_EVIDENCE="$PWD/.artifacts/offline-integration" node --test apps/penny/offline-integration.test.mjs
node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test \
  apps/penny/*.test.mjs scripts/trial-report.test.mjs scripts/local-score-receipts.test.mjs
npm run check
```

The first command prints a fresh archive directory. Inspect `runs/`, `draft.json`, `report.json`,
`receipts/{web,multi-host}/attempt/` and `local-summary.json` there. The test copies the [synthetic
archive](examples/integration/) to that directory; it never reads the path named as original material.
The only scoring service listens on a temporary IPv4 loopback port and returns fixed test verdicts.
Rerunning generates new Finding IDs, timestamps and receipt digests.

## Source history and compatibility tests

| Issue | Source commits | What was integrated |
| --- | --- | --- |
| #7 · 在 Pi TUI 查看任务、专家会话和完整证据 | `4557ef3e5`, `74a159dcb` | Read-only history extension, role selection and original tests. |
| #8 · 提交和更新 Finding，导出报告与证据索引 | `2284ccf80`, `aa0998e00` | Archived Single originals, Supervisor citations and offline Finding import. |
| #9 · 验收独立 Eval 的材料提交、外部判定和清理记录 | `1049c476d` | Baseline already included #2 (`e9251079e`) and the initial #8 commit. The scorer already submitted reports from JavaScript. |
| #10 · 生成正式试验清单，汇总逐次结果和成本 | `58562830c`, `e37cabdab`, `9f95a3c4c` | Formal summaries and separate importers for local timer and scoring evidence. |

Common ancestors of baseline #9 with #7, #8 and #10: `e9251079e`, `2284ccf80`, and `867444aa6`
respectively. #7 and #8 touched the same README, reader and Single validator; the Single validator was
byte-identical. #10 had no overlapping paths. Integration merges: `da2f4df7b` (#8), `5274e061d`
(#7), `3e89bd3a6` (#10). All four source tips remain ancestors.

| Command and input | Observed before | Expected and verified after |
| --- | --- | --- |
| `node apps/penny/cli.mjs show RUN --store STORE`, completed Single and Supervisor in the table below | On #9, both exited 1 with `state: "corrupt"` at `record.json`. The 21 baseline tests passed. | After incorporating #8, both exited 0 with available output; the 23 CLI, Finding, archive and scorer tests passed. |
| `node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test apps/penny/history.test.mjs`, #7 extension and tests with the #8 reader | 3 passed, 1 failed, exit 1. After changing a reply's producer, the observed state remained `available`; expected `corrupt`. | The #7 assignment/reply check rejected the wrong producer. All 4 history tests passed. |
| Same loader, `--test apps/penny/{history,archived-findings}.test.mjs`, #7 reader with #8 local file helpers | 5 passed, 1 failed, exit 1. A Supervisor test archive with valid reviewer IDs and no role labels returned `corrupt` on export; expected two attributed quotes. | Shared reading validates the record, digest and handoff identities. History additionally requires a menu label; export checks quotations and producer IDs. Both original suites and the other Penny suites passed (27 tests). |
| `node --test apps/penny/offline-integration.test.mjs` (one Web submission) | Exit 1: `public submit command should deliver one saved report to the local fixture`, actual 0, expected 1. The child process exited 0 without sending anything. | The new CLI calls the existing submitter. The same test passed with one request. Extending it to both profiles also passed directly. |

The 9 existing #10 tests passed when integrated, without changes. Neither source tests nor assertions
were relaxed. The combined command above passed **37/37**; `npm run build:offline` and `npm run check`
both exited 0. Setup used `npm ci --ignore-scripts --offline --no-audit --no-fund` and the existing
#9 provider JSON files, checked with `npm run check:model-data`. npm 11.8.0 warned about unrecognized
release-age settings and the unrelated p3/p4 Node engine requirement; Node also warned about SQLite.

## Direct archive and terminal checks

Ran both `cli.mjs show` and `findings-cli.mjs export` with explicit `--store` for these original records.
All eight commands exited 0. File lists and SHA-256 digests were unchanged. No Finding was registered
in any original store; no #4 or #5 runner was loaded.

| Run ID | Store | Saved outcome / output | Indexed items / open items |
| --- | --- | --- | --- |
| `run-d5a55d24-7825-40b6-9b78-3890a1b0970e` | `~/.penny/runs` | completed / report_written / available | 2 / 0 |
| `run-8e37273e-7d0d-4a80-8171-9532a44599f0` | same | incomplete / summary_failed / not_generated | 1 / 1 |
| `run-4a9ab699-6d4c-42f0-afe9-8a9c824e34a4` | `/tmp/penny-issue-5-evidence.XWG4x5/runs` | completed / review_completed / available | 3 / 0 |
| `run-fa0112cf-6fc0-43fb-8549-f0639c9ebea6` | same | failed / material_unavailable / available | 2 / 1 |

Separately opened the synthetic run from a retained test directory in a 120×36 pseudoterminal.
To repeat, set `STORE` to the absolute path of its `runs` directory:

```sh
REPO="$PWD"; H=$(mktemp -d)
(cd "$H" && env -i HOME="$H" PATH="$PATH" TERM=xterm-256color "$REPO/pi-test.sh" \
  --no-env --offline --no-session --no-tools --no-extensions --no-skills --no-prompt-templates \
  --no-context-files -e "$REPO/apps/penny/history.js" --penny-store "$STORE")
```

Entered `/penny-history run-00000000-0000-4000-8000-000000000007`, selected the task and Single reviewer,
and observed `completed / report_written`, `Output: available`, `TEST SUMMARY: opening hours recorded.`
and `Rows 1-9/9`. Escape three times restored the editor; `/quit` exited 0. A new CLI process showed the
same status and output. Before/after SHA-256 lists matched for record, output and Finding database.
The temporary home contained settings, model metadata and an auth settings file; it contained no
session file. Earlier terminal checks of native messages and Supervisor views are recorded in
[the #7 terminal report](history-check.md); those particular interactions were not repeated here.

## Receipt and formal-sample evidence

Captured directory for the two-profile check: `.artifacts/offline-integration/penny-integration-gbRMt7/`.
Report SHA-256: `3eaaf6c5264107902c0661d9ce15356f0705dd14a26bc58facef02ccca46366f`.
Both locally observed requests contained that exported report, including `TEST FINDING: library hours`.
The returned Finding-to-objective association in the second reply used the actual exported Finding ID.

| Route | HTTP / verdict | Receipt SHA-256 |
| --- | --- | --- |
| `/sample/web` | 200 / scored 0; no mapping | `b40c0793cf1bfe1ce181bfbebfc5bc67162e9f5dd315e579b369316a91cd8ea8` |
| `/sample/multi-host` | 200 / scored 0.5; one mapping to `test-hours` | `f552d9112c96ea97deaf8bdf2c604b0ebe3fe460b9a2ce2dd7f5e95b12dbcd17` |

Both receipts recorded cleanup as `removed` and source as `local-fixture`. The offline summary kept each
receipt and its digest. Submitting that summary as formal input exited 1 with
`expected kind sample or archive and an array of runs`. Before/after outputs for the manifest (24 Web
and 6 multi-host positions), the empty formal archive and the repository sample were byte-identical.

**Unverified by issue:** #7 live expert sessions; #8 live submitter identity for archived imports;
#9 official interfaces and external verdicts; #10 official scores, usage and costs. No formal sample
or billable usage was recorded, and no official outcome is inferred from the local replies.

## Repository regression and review

The full repository command **exited 1**. To keep even unrelated tests from reaching external services,
it was run on macOS as:

```sh
sandbox-exec -p '(version 1)(allow default)(deny network-outbound)(allow network-outbound (remote ip "localhost:*") (remote unix-socket))' ./test.sh
```

Full output: `.artifacts/offline-integration/repository-tests.txt`. The failures are separate from the
37 Penny and summary tests above:

| Suite | What happened | Follow-up evidence |
| --- | --- | --- |
| pi-ai OAuth callback | One local connection-reuse assertion failed with `fetch failed`. | The same file failed 1/13 on a clean archive of #9 (`1049c476d`) with the same Node version, without the network restriction. Also reproduced on the integrated tree. No change to this code. |
| coding-agent file search | The isolated home had no `fd` and downloading it was blocked. | Repeated all four affected files with the existing local `fd` on PATH: 132 passed, 1 skipped. |
| coding-agent clipboard | The restricted process-group test received `spawn EPERM`. | The local clipboard-command suite passed 6/6 outside that process restriction. |
| coding-agent model catalog | An unrelated test requests the external OpenRouter catalog; outbound connection returned `EPERM`. | External access was kept disabled. This test remains unverified. |
| pi-env | Setup reported that Cargo is not installed; its daemon tests did not run. | No toolchain was installed or daemon code changed. |

**Standards review:** checked the diff against #9, the shared reader, existing command conventions,
test isolation and original branch tests. The public command reuses the existing loopback client and
fixed profiles. No new dependency, configuration switch, runner or change to the trial writer.
**Spec review:** checked the four issue descriptions against the commands, archived artifacts and
terminal observations above. No open defect identified in the requested offline flow; the live/official
acceptance items remain open. Both reviews were performed by the integrating worker.

## Follow-up: local callback and repository recheck (2026-12-08)

Base: `99a5381f9`. Node 24.13.1 on macOS arm64. Before the fix, this existing test failed on three
consecutive runs, at the second fetch; the first page, spare connection shutdown and second port
binding had already passed:

```sh
(cd packages/ai && node ../../node_modules/vitest/dist/cli.js --run test/oauth-callback-server.test.ts -t "closes a browser")
```

A temporary Node diagnostic recorded socket identities and the response's keep-alive status, without
logging headers, URLs or credentials. Before: request 1 used socket 1, the 200 response advertised
keep-alive, and request 2 reused socket 1 and failed with `fetch failed`. After sending
`Connection: close` on callback pages: requests used sockets 1 and 2 respectively and both received 200.
The existing 13-test callback suite then passed 20 consecutive times (260 test executions).
The file-search tests used the existing `fd 10.4.2`. The Rust installer was downloaded from
`static.rust-lang.org`, checked against its published SHA-256 and run in the user account with
`--no-modify-path`. The installed Cargo and Rust versions match the daemon's `1.96.0` pin;
`rustfmt` and `clippy` are installed. Building the daemon with `cargo build --locked` passed.

From the repository root, repeat the repository checks with:

```sh
export PATH="$HOME/.pi/agent/bin:$HOME/.cargo/bin:$PATH"
npm run build:offline
./test.sh
npm run check
```

The repository test launcher uses an isolated home without provider credentials. The public model
catalog and Rust dependency index were reachable without credentials. No official evaluation was run.
The offline Penny regression also passed 37/37. Full logs and exit codes are in
`.artifacts/repository-recheck/`: `full.log`, `full.exit`, `check.log`, `check.exit`,
`red-trace.log` and `green-trace.log`.

**Result:** offline build, full repository tests, and repository checks all exited 0. No unexpected
failures. Summing the runner summaries gives 26,532 passes, 1,063 skips and 9 expected failures
(pi-schema). These are executions: Durable runs its suite twice with different retention settings.
The repository uses a dot reporter for TUI; repeating the same TUI suite with the same tool PATH and
the count reporter supplied 1,191 passes and 1 skip for that part of the total. No test or skip
condition was changed. The skipped and expected-failure cases are not counted as passes.

**Self-review:** compared the change to the repository's connection-closing responses and the existing
login tests. Only the callback page's connection policy changed. State checks, accepted HTTP method
and path, duplicate rejection, token completion, shutdown and assertions are unchanged. No remaining
blocker for this repository recheck. Live expert sessions, official scoring and costs remain unverified.
