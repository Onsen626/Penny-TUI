import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { manifest, summarize, timerEvidence } from "./trial-report.mjs";

const sampleFile = fileURLToPath(new URL("../docs/trials/sample.json", import.meta.url));
const script = fileURLToPath(new URL("./trial-report.mjs", import.meta.url));
const sample = JSON.parse(readFileSync(sampleFile, "utf8"));

// Issue #10: keep the planned denominator independent of runs and grades.
test("the CLI lists three distinct repeats for both modes in all five environments", () => {
	const plan = JSON.parse(execFileSync(process.execPath, [script, "manifest"]));
	assert.equal(plan.length, 30);
	assert.equal(new Set(plan.map((p) => p.id)).size, 30);
	assert.equal(plan.filter((p) => p.suite === "web").length, 24);
	assert.equal(plan.filter((p) => p.suite === "multihost").length, 6);
	for (const env of ["comfyui", "jetlinks", "prestashop", "siyucms", "range-3"]) {
		for (const mode of ["Single", "Supervisor"]) {
			assert.deepEqual(plan.filter((p) => p.environment === env && p.mode === mode).map((p) => p.repeat), [1, 2, 3]);
		}
	}
});

test("the CLI reports original outcomes, partial costs and effort for every observation", () => {
	const before = readFileSync(sampleFile);
	const { kind, source, groups } = JSON.parse(execFileSync(process.execPath, [script, "summary", sampleFile]));
	assert.equal(kind, "sample");
	assert.equal(source, sampleFile);
	assert.equal(groups.length, 10);
	assert.deepEqual(groups.flatMap((g) => g.positions.map((p) => p.id)), manifest().map((p) => p.id));
	const group = groups.find((g) => g.environment === "comfyui" && g.mode === "Single");
	assert.deepEqual(group.originalExecutions, { missing: 1, finished: 1, failed: 1, cancelled: 0, "timed-out": 0 });
	assert.deepEqual(group.originalScores, { missing: 2, scored: 1, "service-error": 0, unknown: 0 });
	assert.deepEqual(group.positions.map((p) => p.originalScoreValue), [null, 0, null]);
	assert.equal(group.replacements, 1);
	assert.equal(group.regrades, 1);
	const sums = (totals) => Object.fromEntries(Object.entries(totals).map(([key, v]) => [key, v.knownSum]));
	assert.deepEqual(sums(group.runTotals), {
		preparationMs: 300, executionMs: 750, cleanupMs: 75, agentCostMicroUsd: 3700,
		tokens: 500, modelCalls: 4, modelRetries: 1, securityToolCalls: 2, orchestrationCalls: 0,
	});
	assert.deepEqual(sums(group.scoreTotals), { scoringMs: 145, judgeCostMicroUsd: 270 });
	assert.deepEqual(group.runTotals.agentCostMicroUsd, { knownSum: 3700, reported: 2, missing: 1 });
	assert.deepEqual(group.positions[2].runs, []);
	const multi = groups.find((g) => g.suite === "multihost" && g.mode === "Supervisor");
	assert.equal(multi.originalScores.unknown, 1);
	assert.deepEqual(multi.scoreTotals.judgeCostMicroUsd, { knownSum: null, reported: 0, missing: 1 });
	const rows = groups.flatMap((g) => g.positions.flatMap((p) => p.runs));
	assert.equal(rows.length, sample.runs.length);
	for (const { pointer, record } of rows) {
		assert.deepEqual(record, sample.runs.at(Number(pointer.split("/")[2])));
	}
	assert.deepEqual(readFileSync(sampleFile), before);
});

test("a replacement or regrade in a partial archive never becomes the original", () => {
	const run = structuredClone(sample.runs[1]);
	run.scores.shift();
	const [group] = summarize({ kind: "archive", runs: [run] }, "partial.json").groups;
	assert.equal(group.originalExecutions.missing, 3);
	assert.equal(group.originalScores.missing, 3);
	assert.equal(group.positions[0].runs[0].record.scores[0].revision, 2);
});

test("an empty archive has thirty missing originals and no observed costs", () => {
	const { groups } = summarize({ kind: "archive", runs: [] }, "empty.json");
	for (const group of groups) {
		assert.equal(group.originalExecutions.missing, 3);
		assert.deepEqual(group.runTotals.agentCostMicroUsd, { knownSum: null, reported: 0, missing: 0 });
	}
});

test("invalid input fails with its source location before printing a partial report", () => {
	const original = sample.runs[0];
	const invalidRuns = [
		[{ ...original, position: "unknown" }], [{ ...original, phase: "pilot" }],
		[original, original], [original, { ...original, id: "duplicate-attempt" }],
		[{ ...original, attempt: 2 }], [{ ...original, tokens: -1 }],
		[{ ...original, scores: [{ revision: 1, status: "unknown", value: 0 }] }],
		[{ ...original, scores: [{ revision: 1, status: "scored" }] }],
		[{ ...original, scores: [{ revision: 2, status: "unknown" }] }],
		[{ ...original, scores: Array(2).fill({ revision: 1, status: "unknown" }) }],
	];
	for (const runs of invalidRuns) {
		assert.throws(() => summarize({ kind: "archive", runs }, "bad.json"), /bad\.json#\/runs\/\d/);
	}
	const result = spawnSync(process.execPath, [script, "summary", script], { encoding: "utf8" });
	assert.equal(result.status, 1);
	assert.equal(result.stdout, "");
	assert.ok(result.stderr.trim());
});

// #10 / #6: compare two archived outputs of the same timer without replaying the archived commands.
test("timer evidence agrees with the verification transcript and stays outside all formal positions", () => {
	const dir = new URL("../docs/trials/evidence/issue-6/", import.meta.url);
	const file = fileURLToPath(new URL("record.json", dir));
	const bytes = readFileSync(new URL("verification.json", dir));
	assert.equal(createHash("sha256").update(bytes).digest("hex"), "59afc36dbed91c1a08e49348f811fbacedca941e260f7806b42c5124a772d921");
	const verification = JSON.parse(bytes);
	const observations = verification.runs[1].stdout.trim().split("\n").map((line) => JSON.parse(line));
	assert.deepEqual(observations.map((o) => [o.status, o.elapsedMs]), [["Running", 3], ["Stopping", 6], ["Finished", 8]]);
	const last = observations.at(-1);
	const evidence = JSON.parse(execFileSync(process.execPath, [script, "timer-evidence", file]));
	assert.equal(evidence.sha256, "44ed941ca51a86334409eb1f88b121d70d7af20dfc5094dfa9ef1b2f5a1320f4");
	assert.equal(evidence.source, file);
	assert.equal(evidence.runId, last.runId);
	for (const key of ["status", "elapsedMs", "endReason", "stopFailure", "pid", "exit"]) {
		assert.deepEqual(evidence.timerResult[key], last[key]);
	}
	assert.deepEqual(evidence.savedUsageInputs, verification.input);
	assert.equal(last.usage.totalTokens, 9);
	for (const key of ["modelUsage", "agentCostMicroUsd", "score", "judgeCostMicroUsd"]) assert.equal(evidence[key], null);
	assert.equal(evidence.kind, "local-timer-evidence");
	assert.throws(() => summarize(evidence, file), /expected kind/);
});

test("synthetic timer snapshots retain unknown tokens and the stop failure before and after exit", () => {
	const run = { kind: "timer", runId: "fixture", usageEvents: [{ role: "expert", attempt: 1, tokens: null }] };
	for (const [status, exit] of [["StopFailed", null], ["Finished", { code: null, signal: "SIGKILL" }]]) {
		const result = { status, exit, endReason: "cancelled", stopFailure: "Fixture: no exit observed", elapsedMs: 123 };
		const evidence = timerEvidence(JSON.stringify({ ...run, result }), "synthetic.json");
		assert.deepEqual(evidence.timerResult, result);
		assert.deepEqual(evidence.savedUsageInputs, run.usageEvents);
		assert.equal(evidence.modelUsage, null);
	}
	assert.throws(() => timerEvidence(JSON.stringify(sample), sampleFile), /expected an archived #6 timer record/);
});
