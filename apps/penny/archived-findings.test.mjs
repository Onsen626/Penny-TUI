// #8: import test inputs into copies of saved #4/#5 formats. No run is started or continued.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { exportReport, registerFinding } from "./findings.mjs";

const digest = (s) => createHash("sha256").update(s).digest("hex");

function archive(t, kind) {
	const store = mkdtempSync(join(tmpdir(), "penny-archive-"));
	t.after(() => rmSync(store, { recursive: true, force: true }));
	const id = randomUUID();
	const runId = `run-${id}`;
	const taskId = `task-${id}`;
	const agentId = `agent-${id}`;
	const toolCallId = `call-${id}`;
	const record = { runId, taskId, agentId, toolCallId };
	const files = ["first", "second"].map((name) => join(store, name));
	const dir = join(store, runId);
	mkdirSync(dir);
	let output;
	if (kind === "single-review") {
		const reads = files.map((file, i) => {
			const text = `Test original ${i}\nMiddle line omitted from summary\n`;
			return {
				file,
				status: "completed",
				attempts: [
					{
						toolCallId: i === 0 ? toolCallId : `call-${randomUUID()}`,
						status: "completed",
						text,
						sha256: digest(text),
					},
				],
			};
		});
		Object.assign(record, {
			kind,
			config: { mode: "single", modelVersion: "offline-no-model" },
			profile: { sha256: digest("fixture"), readerVersion: "1", skills: [] },
			plan: { reads, review: { status: "completed", summary: "Test summary" }, report: "completed" },
		});
		output = "Test summary only";
	} else {
		record.config = { kind, mode: "supervisor", modelVersion: "offline-no-model", tokenBudget: 0, files };
		const handoffs = files.map((file, i) => {
			const reviewer = { agentId: `agent-${randomUUID()}` };
			return {
				assignment: { file, taskId, sequence: i + 1, supervisorId: agentId, reviewer },
				reply: {
					from: reviewer.agentId,
					to: agentId,
					taskId,
					status: "reviewed",
					unresolved: [],
					citations: [{ line: 2, quote: `Test quote ${i}` }],
					conclusion: "Test conclusion",
				},
			};
		});
		output = JSON.stringify({ taskId, toolCallId, supervisor: { agentId }, handoffs });
	}
	record.result = {
		status: "completed",
		endReason: kind === "single-review" ? "report_written" : "review_completed",
		outputSha256: digest(output),
	};
	writeFileSync(join(dir, "record.json"), JSON.stringify(record));
	writeFileSync(join(dir, "output.txt"), output);
	const args = { store, runId };
	function submit(evidence, session = "main") {
		const file = join(store, "draft.json");
		writeFileSync(
			file,
			JSON.stringify({
				title: "TEST INPUT: archive import",
				description: "Offline test input",
				location: "Test record",
				impact: "No assessed impact",
				severity: "info",
				proof: "unconfirmed",
				assessmentSource: "Post-run test import",
				evidence,
			}),
		);
		return registerFinding({ ...args, file, request: "test-input", session });
	}
	return { args, dir, record, submit };
}

function savedValue(ref) {
	const document = JSON.parse(readFileSync(ref.outputPath, "utf8"));
	return ref.jsonPointer
		.slice(1)
		.split("/")
		.reduce((value, key) => value[key], document);
}

test("Single references recover both saved originals; the supervisor report identifies each quote's producer", (t) => {
	const single = archive(t, "single-review");
	const supervisor = archive(t, "document-review");
	const singleReport = exportReport(single.args);
	const supervisorReport = exportReport(supervisor.args);
	const reads = singleReport.evidenceIndex;
	assert.equal(reads.length, 2);
	assert.equal(readFileSync(singleReport.taskSummary.reportPath, "utf8"), "Test summary only");
	for (const [i, entry] of reads.entries()) {
		assert.equal(savedValue(entry), single.record.plan.reads[i].attempts[0].text);
		assert.equal(digest(savedValue(entry)), entry.sha256);
	}
	const [wholeReport, ...quotes] = supervisorReport.evidenceIndex;
	assert.equal(wholeReport.agentId, supervisor.record.agentId);
	assert.equal(quotes.length, 2);
	assert.equal(new Set(supervisorReport.evidenceIndex.map((entry) => entry.agentId)).size, 3);
	assert.throws(() => single.submit([quotes[0].evidenceId]), { state: "invalid_evidence" });
	assert.throws(() => supervisor.submit([reads[1].evidenceId]), { state: "invalid_evidence" });
	assert.throws(() => supervisor.submit([], single.record.agentId), { state: "unknown_session" });
	single.submit(reads.map((entry) => entry.evidenceId));
	supervisor.submit([wholeReport.evidenceId]);
	for (const [i, quote] of quotes.entries()) {
		assert.equal(savedValue(quote), `Test quote ${i}`);
		assert.equal(quote.toolCallId, wholeReport.toolCallId);
		supervisor.submit([quote.evidenceId], quote.agentId);
	}
	for (const sample of [single, supervisor]) {
		const exported = exportReport(sample.args);
		assert.equal(exported.findings.length, sample === single ? 1 : 3);
		for (const {
			history: [entry],
		} of exported.findings) {
			assert.equal(entry.registrationMode, "offline_import");
			assert.equal(entry.submittedBy, undefined);
			assert.equal(
				entry.sessionContext.agentId,
				exported.evidenceIndex.find((ref) => ref.evidenceId === entry.evidence[0]).agentId,
			);
		}
	}
});

test("modified Single text and misattributed Supervisor replies are rejected", (t) => {
	const single = archive(t, "single-review");
	single.record.plan.reads[1].attempts[0].text = "not the archived bytes";
	writeFileSync(join(single.dir, "record.json"), JSON.stringify(single.record));
	assert.throws(() => exportReport(single.args), { state: "corrupt" });
	const supervisor = archive(t, "document-review");
	const path = join(supervisor.dir, "output.txt");
	const report = JSON.parse(readFileSync(path, "utf8"));
	report.handoffs[1].reply.from = report.handoffs[0].reply.from;
	const bytes = JSON.stringify(report);
	supervisor.record.result.outputSha256 = digest(bytes);
	writeFileSync(join(supervisor.dir, "record.json"), JSON.stringify(supervisor.record));
	writeFileSync(path, bytes);
	assert.throws(() => exportReport(supervisor.args), { state: "corrupt" });
});
