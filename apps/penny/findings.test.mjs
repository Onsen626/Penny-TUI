import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import finding from "./finding.js";

const cli = fileURLToPath(new URL("./cli.mjs", import.meta.url));
const findingsCli = fileURLToPath(new URL("./findings-cli.mjs", import.meta.url));
const sample = JSON.parse(readFileSync(new URL("./examples/finding.json", import.meta.url), "utf8"));

function fixture(t, mode = "supervisor", failed = false) {
	const root = mkdtempSync(join(tmpdir(), "penny-finding-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = join(root, "runs");
	const input = join(root, "notes.txt");
	const draft = join(root, "review.json");
	function invoke(script, code, ...args) {
		const child = spawnSync(
			process.execPath,
			["--disable-warning=ExperimentalWarning", script, ...args, "--store", store],
			{ encoding: "utf8" },
		);
		assert.ifError(child.error);
		assert.equal(child.status, code, child.stderr || child.stdout);
		return JSON.parse(code === 2 || !child.stdout ? child.stderr : child.stdout);
	}
	if (!failed) writeFileSync(input, "Local review notes: retention period pending.\n");
	const run = invoke(cli, failed ? 1 : 0, "start", "--file", input, "--mode", mode);
	const { record } = invoke(cli, 0, "show", run.runId);
	const review = (code, command, ...args) => invoke(findingsCli, code, command, run.runId, ...args);
	function submit(code, request, data, ...args) {
		writeFileSync(draft, JSON.stringify(data));
		return review(code, "submit", "--file", draft, "--request", request, ...args);
	}
	return { dir: run.location, run, record, review, submit, draft, input };
}

// #8: every operation, including an old retry after revision, opens the same saved run in a new process.
test("supervisor and recorded expert submit directly; retries preserve IDs, distinct submissions and history", (t) => {
	const { dir, run, record, review, submit, draft, input } = fixture(t);
	const roster = { runId: run.runId, taskId: record.taskId, agentIds: ["local-reviewer-1"] };
	writeFileSync(join(dir, "experts.json"), JSON.stringify(roster));
	const options = ["--session", roster.agentIds[0]];
	const start = Date.now();
	const original = submit(0, "A", sample);
	const expert = submit(0, "A", sample, ...options);
	assert.notEqual(original.findingId, expert.findingId);
	const updated = {
		...sample,
		proof: "confirmed",
		assessmentSource: "Manual review of saved output",
		evidence: [record.toolCallId],
		unresolved: [],
	};
	writeFileSync(draft, JSON.stringify(updated));
	const change = ["--request", "B", "--file", draft, ...options];
	const edited = review(0, "revise", original.findingId, ...change);
	assert.equal(edited.revision, 2);
	assert.deepEqual(review(0, "revise", original.findingId, ...change), { ...edited, state: "duplicate" });
	assert.equal(review(1, "revise", expert.findingId, ...change).state, "request_conflict");
	assert.deepEqual(submit(0, "A", sample), { ...original, state: "duplicate" });
	assert.equal(submit(1, "A", updated).state, "request_conflict");
	rmSync(input);
	rmSync(join(dir, "experts.json"));
	const report = review(0, "export");
	assert.equal(report.findings.length, 2);
	const [first, second] = report.findings;
	assert.equal(first.findingId, original.findingId);
	assert.deepEqual(
		first.history.map((entry) => entry.revision),
		[1, 2],
	);
	assert.equal(second.history.length, 1);
	for (const [index, expected] of [sample, updated].entries()) {
		const entry = first.history[index];
		for (const [key, value] of Object.entries(expected)) assert.deepEqual(entry[key], value);
		assert.equal(entry.submittedBy.taskId, record.taskId);
		assert.ok(Date.parse(entry.receivedAt) >= start && Date.parse(entry.receivedAt) <= Date.now());
	}
	assert.equal(first.history[0].submittedBy.agentId, record.agentId);
	assert.equal(first.history[0].submittedBy.role, "supervisor");
	const actor = first.history[1].submittedBy;
	assert.equal(actor.role, "expert");
	assert.equal(actor.agentId, roster.agentIds[0]);
	assert.deepEqual(report.unresolved, [{ findingId: expert.findingId, detail: sample.unresolved[0] }]);
	assert.equal(report.taskSummary.status, "completed");
	const [evidence] = report.evidenceIndex;
	assert.equal(evidence.toolCallId, first.history[1].evidence[0]);
	assert.equal(evidence.sha256, record.result.outputSha256);
	assert.deepEqual(JSON.parse(readFileSync(evidence.recordPath, "utf8")), record);
	assert.equal(readFileSync(evidence.outputPath, "utf8"), "Local review notes: retention period pending.\n");
	assert.ok(existsSync(report.findingRecordsPath));
});

test("foreign references, unavailable outputs, unknown actors and forged identity do not register findings", (t) => {
	const { dir, run, record, submit, review } = fixture(t);
	const other = fixture(t);
	const otherFinding = other.submit(0, "a", sample);
	assert.equal(submit(1, "foreign", { ...sample, evidence: [other.record.toolCallId] }).state, "invalid_evidence");
	assert.equal(submit(1, "path", { ...sample, evidence: ["../output.txt"] }).state, "invalid_evidence");
	assert.equal(submit(1, "unknown", sample, "--session", "expert").state, "unknown_session");
	for (const key of ["submittedBy", "receivedAt", "runId", "taskId", "agentId"]) {
		assert.equal(submit(1, "forged", { ...sample, [key]: "forged" }).state, "invalid_record");
	}
	writeFileSync(
		join(dir, "experts.json"),
		JSON.stringify({ runId: other.run.runId, taskId: record.taskId, agentIds: ["expert"] }),
	);
	assert.equal(submit(1, "other", sample, "--session", "expert").state, "invalid_record");
	writeFileSync(
		join(dir, "experts.json"),
		JSON.stringify({ runId: run.runId, taskId: other.record.taskId, agentIds: ["expert"] }),
	);
	assert.equal(submit(1, "other", sample, "--session", "expert").state, "invalid_record");
	assert.equal(
		review(1, "revise", otherFinding.findingId, "--file", other.draft, "--request", "X").state,
		"unknown_finding",
	);
	assert.deepEqual(review(0, "export").findings, []);
	const valid = { ...sample, evidence: [record.toolCallId] };
	assert.equal(submit(0, "valid", valid).state, "recorded");
	const output = join(dir, "output.txt");
	writeFileSync(output, "changed");
	assert.equal(submit(1, "corrupt", valid).state, "corrupt");
	assert.equal(review(1, "export").state, "corrupt");
	rmSync(output);
	assert.equal(review(1, "export").state, "missing");
});

test("failed local task and unconfirmed lead remain open without invented evidence", (t) => {
	const { record, review, submit } = fixture(t, "single", true);
	assert.equal(submit(1, "complete", { ...sample, proof: "confirmed" }).state, "invalid_record");
	assert.equal(submit(1, "output", { ...sample, evidence: [record.toolCallId] }).state, "invalid_evidence");
	assert.equal(submit(1, "role", sample, "--session", "expert").state, "unknown_session");
	const lead = submit(0, "lead", { ...sample, unresolved: [] });
	const report = review(0, "export");
	assert.deepEqual(report.evidenceIndex, []);
	assert.equal(report.taskSummary.status, "failed");
	assert.deepEqual(report.unresolved, [
		{ taskId: record.taskId, detail: record.result.detail },
		{ findingId: lead.findingId, detail: "Unconfirmed finding" },
	]);
	assert.equal(report.findings[0].history[0].submittedBy.role, "main");
});

test("export of an untouched run is read only; invalid arguments keep the usage exit code", (t) => {
	const { dir, review } = fixture(t);
	assert.deepEqual(review(0, "export").findings, []);
	assert.equal(existsSync(join(dir, "findings.sqlite")), false);
	assert.equal(review(2, "submit", "--file", "https://example.invalid", "--request", "x").state, "invalid_arguments");
	assert.equal(review(2, "revise", "--request", "x").state, "invalid_arguments");
});

// Pi only exposes registered flags to their owning extension. The launcher shares the store.
test("/finding reads the launcher's selected directory without owning the history flag", async (t) => {
	const { run, dir, submit } = fixture(t);
	submit(0, "selected-store", sample);
	const previous = process.env.PENNY_STORE_DIR;
	process.env.PENNY_STORE_DIR = dirname(dir);
	t.after(() => {
		if (previous === undefined) delete process.env.PENNY_STORE_DIR;
		else process.env.PENNY_STORE_DIR = previous;
	});
	let handler;
	finding({
		getFlag: () => undefined,
		registerCommand(name, command) {
			assert.equal(name, "finding");
			handler = command.handler;
		},
	});
	let choices;
	await handler(run.runId, {
		mode: "tui", cwd: dirname(dir),
		ui: {
			select(_title, options) { choices = options; },
			notify(message) { assert.fail(message); },
		},
	});
	assert.ok(choices.some((item) => item.includes(sample.title)));
});
