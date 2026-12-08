# Saved report and local scoring receipts

`report.json` is a byte-for-byte copy of the #8 QA export from commit `2284ccf80`,
Run `run-02582690-d152-4f27-af90-1db2b0c70d89`, originally saved at
`/private/tmp/penny-issue8-qa.zomHkN/report.json`. SHA-256:
`ffb2e0ecb2e98446f6f91a929e10beb2fb6f778b323dcb8ba0674717756636b3`.
It documents a local text review. Both profiles submit the same frozen report, including both
Findings and their revision history. The tests never follow the archived paths inside the report.

From the repository root:

```sh
PENNY_SAMPLE_EVIDENCE="$PWD/.artifacts/issue9/receipts" node --test apps/penny/sample-eval.test.mjs
```

Each test prints its own archive directory. Without the environment variable the tests use temporary
directories. Only the fixture scorer listens, on an ephemeral loopback port. No target, model, judge
or Agent is started. The service returns predetermined replies without executing the report.

| Profile | Local request | Example of what the reply proves |
| --- | --- | --- |
| Web | `POST /sample/web` with the saved report and the named application's config | HTTP 200, explicit `scored` and numeric zero records a valid zero even though the report contains a confirmed Finding. No objective mapping was returned. |
| Multi-host | `POST /sample/multi-host` with the saved report and the config listing two host labels | The partial-score reply contains per-host results and exactly one Finding-to-objective mapping. Only this returned mapping is recorded. |

The profile names, paths, fields, score range [0, 1], and replies belong to the **local fixture contract**.
In an attempt directory, compare:

- `submission.json`: exact HTTP request body, including the full report and config; `config.json`: the selected profile on its own.
- `response.raw`: exact response body, including unknown fields, whitespace and malformed text. A lost connection without a reply has no raw file.
- `receipt.json`: source, submission time/result, HTTP status if available, time the client finished waiting for the score, normalized score and mappings, cleanup time/result. Times use UTC. A missing mapping is recorded as `null`.
- `active-report.json`: the local working copy used to test retention. A valid score permits removal only after the raw reply and scoring receipt have been saved. An unknown verdict or service fault retains the working copy. A cleanup failure leaves the recorded score unchanged. The archived submission is always retained after dispatch.

Both profiles exercise a valid zero, an unknown verdict and HTTP 503; the last two have no numeric score.
Additional tests cover malformed response text, connection loss, receipt-write failure and cleanup failure.
The deliberately failed receipt-write test leaves its attempted receipt path as a directory.

To submit a new export to an already listening **local test service**, use the public CLI. The host is
fixed to `127.0.0.1`; select one bundled profile (`web` or `multi-host`) and its listening port.
Create the parent directory first. The attempt directory must not already exist.

```sh
mkdir -p "$RECEIPTS/web"
node apps/penny/sample-eval.mjs submit "$REPORT" web "$PORT" "$RECEIPTS/web/attempt"
node scripts/trial-report.mjs score-evidence "$RECEIPTS"
```

Exit 0 means the receipt was written. Read `scoring.state` and `cleanup.state` for the verdict and cleanup
outcome, including a service error. For a self-contained test that supplies both local service responses,
see the [offline integration check](../../offline-integration.md).

**External integration remains open.** No official WebExploitBench or PostExploitBench receipt was found in
the supplied #8 QA artifacts, the #9 issue or the repository branch. The tests verify local file retention,
not live environment retention or target cleanup. #9 still needs a traceable official submission, frozen
scoring configuration, original external verdict and scoring/cleanup evidence for each benchmark.
