// Penny-TUI #3: tool commands run with a hard timeout, a byte cap and no thrown failures.
import assert from "node:assert/strict";
import test from "node:test";
import { runCommand } from "../execute.mjs";

test("a command returns its combined output and exit code", async () => {
	const result = await runCommand({ command: "sh", argv: ["-c", "printf out; printf err >&2"] });
	assert.equal(result.exitCode, 0);
	assert.equal(result.output, "outerr");
	assert.equal(result.timedOut, false);
	assert.equal(result.missing, false);
	assert.equal(result.truncated, false);
});

test("a non-zero exit reports the code instead of throwing", async () => {
	const result = await runCommand({ command: "sh", argv: ["-c", "exit 7"] });
	assert.equal(result.exitCode, 7);
});

test("an unknown command is reported as missing", async () => {
	const result = await runCommand({ command: "penny-command-that-does-not-exist", argv: [] });
	assert.equal(result.missing, true);
	assert.equal(result.exitCode, null);
});

test("a slow command is stopped at the timeout", async () => {
	const result = await runCommand({ command: "sh", argv: ["-c", "sleep 5"], timeoutMs: 100 });
	assert.equal(result.timedOut, true);
	assert.equal(result.exitCode, null);
});

test("output is cut at the byte limit", async () => {
	const result = await runCommand({ command: "sh", argv: ["-c", "printf 1234567890"], maxBytes: 4 });
	assert.equal(result.output, "1234");
	assert.equal(result.truncated, true);
});

test("an aborted run stops the command", async () => {
	const controller = new AbortController();
	const started = Date.now();
	const pending = runCommand({ command: "sh", argv: ["-c", "sleep 5"], signal: controller.signal });
	controller.abort();
	const result = await pending;
	assert.equal(result.cancelled, true);
	assert.equal(result.exitCode, null);
	assert.ok(Date.now() - started < 4000);
});
