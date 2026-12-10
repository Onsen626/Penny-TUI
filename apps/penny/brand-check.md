# Penny startup heading (#7)

Checked on macOS with Node 24.13.1, from launcher baseline `d51201506`. All startup checks used fresh temporary homes without provider credentials. The installed `~/.local/bin/penny` link continued to point at this checkout's `apps/penny/penny`.

## Actual terminal results

The first run of the new title test failed on the installed command: the first nonblank line was `▀▀█  v1.8.0`; the expected line was `Penny v0.1.0`. After rebuilding the checkout's CLI, the test read the complete new heading at row 2, column 2, above the mode menu, in all four cases:

| Theme | Widths | Penny (bold) | v0.1.0 (regular) | Contrast of name / version |
| --- | --- | --- | --- | --- |
| Dark | 90 and 32 columns | `#bb80ff` | `#d8baff` | 7.64 / 12.39 against black |
| Light | 90 and 32 columns | `#6025a3` | `#8352ab` | 9.17 / 5.59 against white |

The test reads the characters and style attributes from the startup screen of a real pseudoterminal. The contrast values use the stated reference backgrounds; a user's custom terminal palette may differ.

The installed command also passed the existing interactive launcher check: selecting Single and Supervisor, entering tasks and file names, cancelling back to the editor, reopening the mode menu, and reading archived output after deleting its input documents. These were local document reviews with no provider credentials. The program exited with status 0.

The installed native `pi` (1.7.0) and the checkout CLI invoked directly (1.8.0) retained their Pi logo and original version. In dark and light themes, the first two header rows had identical characters, foreground and background colors, and bold/dim attributes before and after the change. The Penny launcher alone enables the new heading; both commands still use the existing compact and expanded key hints.

## Reproduce

```sh
npm run build --workspace @earendil-works/pi-coding-agent
node apps/penny/brand-pty.mjs "$HOME/.local/bin/penny"
expect apps/penny/launcher-pty.exp "$HOME/.local/bin/penny"
```

Local logs and exit statuses are under `.artifacts/penny-brand/`: `title-red.log`, `title-green.log`, `mode-history.ansi`, `mode-history.log`, `native-before.log`, `native-after.log`, `penny-suite.log`, `check.log` and `full.log`. The related Penny regression suite passed 54/54; `npm run check` exited 0.

The full repository regression command (`caffeinate -i ./test.sh`) exited 1. One coding-agent test failed: `model-catalog-protocol.test.ts:118`. Its catalog refresh enabled networking and timed out after 10 seconds (`UND_ERR_CONNECT_TIMEOUT`). The archived baseline run at `d51201506` also exited 1, but the test worker for this file failed to start. That run does not establish whether the same connection timed out on the baseline. Neither the test nor its catalog implementation changed here.

Self-review covered the project rules and the issue requirements. The launcher sets the brand flag only on its child process and keeps its arguments, offline settings and help intact. The existing header draws the Penny text using the active theme and retains both sets of key hints. The change leaves the native logo rendering and theme definitions untouched. The terminal checks above cover both entry points.
