import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "penny-cli-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const file = join(root, "example.txt");
	const store = join(root, "runs");
	const text = `\uFEFF示例\r\n${"long line ".repeat(2000)}\n\n`;
	writeFileSync(file, text);
	function invoke(status, ...args) {
		const child = spawnSync(process.execPath, [cli, ...args, "--store", store], { encoding: "utf8" });
		assert.ifError(child.error);
		assert.equal(child.status, status, child.stderr || child.stdout);
		return JSON.parse(child.stdout || child.stderr);
	}
	return { file, text, store, invoke };
}

// #2: each invocation runs in a new process and has only the saved files in common.
test("a new process reads the original output, config and stable identifiers", (t) => {
	const { file, text, store, invoke } = fixture(t);
	const options = ["--mode", "supervisor", "--model-version", "offline-v7", "--token-budget", "23"];
	const run = invoke(0, "start", "--file", file, ...options);
	assert.equal(run.location, join(store, run.runId));
	assert.equal(run.status, "completed");
	assert.equal(run.endReason, "file_read");
	const other = invoke(0, "start", "--file", file);
	rmSync(file);
	const saved = invoke(0, "show", run.runId);
	assert.equal(saved.state, "available");
	assert.deepEqual(saved.output, { state: "available", text });
	assert.deepEqual(saved.record.config, { file, mode: "supervisor", modelVersion: "offline-v7", tokenBudget: 23 });
	assert.equal(saved.record.runId, run.runId);
	assert.equal(saved.record.result.endReason, run.endReason);
	assert.deepEqual(invoke(0, "show", run.runId), saved);
	const ids = ["runId", "taskId", "agentId", "toolCallId"];
	assert.equal(new Set(ids.map((key) => saved.record[key])).size, 4);
	const another = invoke(0, "show", other.runId);
	for (const key of ids) {
		assert.ok(saved.record[key]);
		assert.notEqual(saved.record[key], another.record[key]);
	}
});

test("a failed read retains its reason and marks output as never generated", (t) => {
	const { file, store, invoke } = fixture(t);
	writeFileSync(file, Buffer.from([0xff]));
	for (const path of [join(store, "absent.txt"), store, file]) {
		const run = invoke(1, "start", "--file", path);
		assert.equal(run.status, "failed");
		assert.equal(run.endReason, "input_read_failed");
		const saved = invoke(0, "show", run.runId);
		assert.equal(saved.record.config.file, path);
		assert.equal(saved.record.result.endReason, run.endReason);
		assert.ok(saved.record.result.detail);
		assert.deepEqual(saved.output, { state: "not_generated" });
	}
});

test("empty output is available; a deleted or altered output is reported separately", (t) => {
	const { file, invoke } = fixture(t);
	writeFileSync(file, "");
	const run = invoke(0, "start", "--file", file);
	assert.deepEqual(invoke(0, "show", run.runId).output, { state: "available", text: "" });
	const output = join(run.location, "output.txt");
	writeFileSync(output, "changed");
	assert.equal(invoke(1, "show", run.runId).state, "corrupt");
	rmSync(output);
	const missing = invoke(1, "show", run.runId);
	assert.equal(missing.state, "missing");
	assert.equal(missing.location, output);
});

test("distinguishes unknown runs, missing metadata, malformed JSON and inconsistent fields", (t) => {
	const { file, invoke } = fixture(t);
	assert.equal(invoke(1, "show", "run-00000000-0000-4000-8000-000000000000").state, "not_generated");
	const run = invoke(0, "start", "--file", file);
	const metadata = join(run.location, "record.json");
	const record = JSON.parse(readFileSync(metadata, "utf8"));
	for (const bad of [
		"{",
		"null",
		JSON.stringify({ ...record, taskId: "wrong" }),
		JSON.stringify({ ...record, config: {} }),
	]) {
		writeFileSync(metadata, bad);
		assert.deepEqual(invoke(1, "show", run.runId), { state: "corrupt", location: metadata });
	}
	rmSync(metadata);
	assert.deepEqual(invoke(1, "show", run.runId), { state: "missing", location: metadata });
});

test("invalid input has a distinct usage exit code", (t) => {
	const { file, invoke } = fixture(t);
	for (const args of [
		["start"],
		["start", "--file", file, "--mode", "other"],
		["start", "--file", file, "--token-budget", "-1"],
		["start", "--file", "https://example.invalid"],
		["show", "../escape"],
	])
		assert.equal(invoke(2, ...args).state, "invalid_arguments");
});
