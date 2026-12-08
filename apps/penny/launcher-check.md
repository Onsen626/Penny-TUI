# Penny launcher acceptance

Worktree: `Onsen626/penny-mode-launcher`, macOS arm64, Node 24.13.1. Development began at
`99a5381f9` and fast-forwarded to OAuth fix `ec76b897e` before delivery. The checkout builds
Pi 1.8.0; the pre-existing user command resolves to Pi 1.7.0.

## Repeat

From this checkout after the [installation steps](README.md#安装和卸载):

```sh
export PATH="$HOME/.pi/agent/bin:$HOME/.cargo/bin:$PATH"
npm run build:offline
node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test \
  apps/penny/*.test.mjs apps/penny/offline-review/review.test.mjs scripts/trial-report.test.mjs scripts/local-score-receipts.test.mjs
export ROOT="$PWD"
zsh -lic 'cd /private/tmp && command -v penny && penny --help && pi --version && expect "$ROOT/apps/penny/launcher-pty.exp"'
npm run check
./test.sh
```

The Expect test drives a real Pi terminal (140 columns, 40 rows), using a temporary home without model
credentials and a separate project directory. It prints the fixture path: inspect `terminal.log` and
`.penny/runs/RUN_ID/{record.json,output.txt}` there. It removes the two input documents before viewing
the reports. A fresh test generates fresh IDs. On Linux use an external directory such as `/tmp`.
For a checkout-only terminal test, pass the absolute path of `apps/penny/penny` to the Expect script.

## Red and green observations

The same public test step was repeated after each change. The logs are retained locally under
`.artifacts/penny-launcher/NN-*-{red,green}.log`.

| Step | Observed failure (exit 1) | Passing observation |
| --- | --- | --- |
| 01 help | From outside the checkout, spawning the launcher returned ENOENT. | Both mode names and the history command printed; exit 0 without a terminal. |
| 02 startup | Launcher exited before the Single option appeared. | Both choices appeared in the Pi terminal. |
| 03 Single | Selecting Single timed out waiting for the task description. | Report contained the actual first line of a filename containing a space. |
| 04 cancel/reselect | After the report, entering /penny-mode did not reopen the selector. | Escape returned to the editor, native chat added no Run, the command reopened the selector. |
| 05 Supervisor | Selecting Supervisor timed out waiting for the task description. | Two documents reviewed, one unresolved TODO; a different Run ID. |
| 06 install | Installer module did not exist. | Temporary user PATH entry linked to this checkout. |
| 07 conflict | An existing command elsewhere on PATH still allowed installation (exit 0). | Existing command unchanged and no new link. |
| 08 uninstall | Uninstall went through the install path and reported a conflict. | Removed the owned link, kept archives and unrelated files. |
| 09 arbitrary project | In a directory with project extension resources, startup timed out before Single. | Launcher ignores project-local resources for this run; menu and both workflows work there. |

Testing the history overlay also exposed an error in the PTY driver: terminal redraws repeat earlier
Run IDs and earlier report text. The driver now requires distinct receipts and waits for the history
pager and each menu when returning. No archive reader condition was relaxed.

## Archive, installation and source review

On the corrected base, the installed command started from a fresh login shell outside the checkout:

| Mode | Run ID | Verified |
| --- | --- | --- |
| Single | `run-b51efa10-f081-469a-8a01-c9acb8002954` | `completed / report_written`, quoted `Library opens at nine.`, reopened the archived text in Pi. |
| Supervisor | `run-86a6e9f2-69a5-4da2-9e5f-81dda4083696` | `completed / review_completed`, two reviews and one unresolved item; reopened supervisor report in Pi. |

Both reports exported after removal of their inputs. Separately, four original #4/#5 archives listed
in [offline-integration.md](offline-integration.md#direct-archive-and-terminal-checks) returned
`available` from `show`. Their exports contained respectively 2, 1, 3 and 2 evidence entries;
file lists and SHA-256 digests remained identical. See `.artifacts/penny-launcher/old-archives.log`.
No external service, model or OAuth login was needed for these document tasks.

Before installation, a login shell found no `penny`. The user link is `~/.local/bin/penny`.
The existing `pi` executable remained in `~/.npm-global/bin`. To remove only the new link, run
`node apps/penny/install.mjs --uninstall` from this checkout. The installation tests exercise that
operation in a temporary home, including preservation of unrelated commands and archive data.

**Standards review:** compared the writer changes against both original runners and the integrated
reader. Used the #3 profile and its tests unchanged, and the offline read, plan and report operations
from #4 (`2a255a5dd`). The launcher does not include #4's optional model caller. The #5 proofreading
rules and role handoffs come from `573b89739`. Startup is a Pi extension, with no changes to Pi's
native editor, OAuth code, package dependencies or command installation.

**Spec review:** checked the command, both archived outcomes, failure and cancellation paths, external
working directory, ordinary chat, legacy exports and uninstall against the task. Both review axes
were performed by the assigned worker. Logs from restricted tests on the original OAuth base are
historical evidence; `final-*` logs in `.artifacts/penny-launcher/` belong to the final checkout.

## Conditional Supervisor follow-up

The separate launcher commit `e28670baa` used #5's fixed pair. From that public `/penny-mode`
command, two samples (notice and meeting minutes) both failed the same assertion: the evidence
reviewer had been assigned even before checking the citations. The missing-material test also found
no recorded review decision. On the updated command, the same assertions passed:

| Source texts | Observable decision and result |
| --- | --- |
| Both give `Opening time: 09:00` | Two basic replies; no evidence-reviewer assignment or reply. PTY Run `run-2463421f-ff56-4cef-87ce-43b5cd1a1dbd`. |
| Notice gives 09:00, minutes give 10:00 | The fixed evidence reviewer reopened both selected files. Its returned source quotes, file names and line numbers support the supervisor's unresolved conclusion. PTY Run `run-38ffdaaf-97c9-49fe-a299-87591ab58150`. |
| One source missing or missing the named field | The extra reply reports insufficient evidence. Earlier readable material and unresolved items remain in the archive. |
| `Place: North Hall` vs. `Place: North   Hall` | The extra reply confirmed equivalence after normalizing spacing; no disagreement remained open. |

The decision is a local comparison of named fields and quote availability. The reviewer uses only
the two supplied paths. Its conclusion concerns what the sources say, not which source is true.
It does not contact a model. Older Supervisor archives retain their original role names and views.

The PTY initially timed out selecting the extra reviewer's archived reply. After adding its
history view, the same test displayed its own quotation after both documents had been deleted.
Export originally returned no evidence for that reviewer; the same assertion now verifies both
source lines and the unresolved conclusion. A modified test archive with a mismatched reply sender
initially appeared available and now returns corrupt. Logs: `10-conditional`, `11-history`,
`12-export`, and `13-archive` red/green pairs alongside the original launcher evidence.

**Standards review:** checked the conditional branch, stored-file validation and exports against
the existing #5 reader and #8 evidence indices. The extra role has a fixed recipient, fixed local
reader and a single return; the export points to its exact saved quotes. No generic scheduler,
model/tool selection or additional process was introduced.
**Spec review:** exercised matching, conflicting and missing materials; reopened the archived reply
in Pi; verified the new conclusion is used by the supervisor and exported. The older `pi` 1.7.0
also opened its native editor and exited via `/quit`; its installed binary digest remained
`e79626f2dd6f94aa45d30f3fa63cd84319a6eefcd150b353cfaf274366926774`.
