import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getKeybindings } from "@earendil-works/pi-tui";
import history from "../../history.js";
import { FindingError } from "../../finding-run.mjs";
import { readFindingReport } from "../../findings.mjs";
import { SUPERVISOR_FORMAT, saveSupervisorRecord, showRun } from "../../records.mjs";
import { buildSupervisorReport } from "../supervisor-report.mjs";

const runId = "run-00000000-0000-4000-8000-000000000000";
const report = "Penny supervisor · report body\nsecond line";
const record = {
	format: SUPERVISOR_FORMAT,
	runId,
	objective: "scan the ports",
	model: "faux/alpha",
	scope: ["192.0.2.1"],
	startedAt: 1_700_000_000_000,
	endedAt: 1_700_000_001_000,
	status: "completed",
	endReason: "delivered",
	report,
	transfers: [{ agent: "recon", task: "scan", reply: "done" }],
	executions: ["run-1/recon#1:echoer:1"],
};

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "penny-supervisor-record-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = join(root, "runs");
	return { root, store };
}

test("a saved report survives a fresh read and is visible through /penny-history", async (t) => {
	const { root, store } = fixture(t);
	saveSupervisorRecord(store, record);
	const saved = showRun(store, runId);
	assert.equal(saved.state, "available");
	assert.equal(saved.kind, "supervisor");
	assert.equal(saved.output.text, report);

	let handler;
	history({
		registerFlag() {},
		getFlag: () => store,
		registerCommand(name, command) {
			assert.equal(name, "penny-history");
			handler = command.handler;
		},
	});
	const choices = [runId, undefined];
	const screens = [];
	await handler("", {
		cwd: root,
		mode: "tui",
		ui: {
			notify(message) {
				assert.fail(`unexpected notify: ${message}`);
			},
			select: async () => choices.shift(),
			custom: async (factory) => {
				const pager = factory({ terminal: { rows: 40 }, requestRender() {} }, {}, getKeybindings(), () => {});
				screens.push(pager.render(90).join("\n"));
			},
		},
	});
	assert.ok(screens.some((text) => text.includes("completed / delivered")));
	assert.ok(screens.some((text) => text.includes("scan the ports")));
	assert.ok(screens.some((text) => text.includes(report)));
});

test("a damaged supervisor file is corrupt, not silently accepted", (t) => {
	const { store } = fixture(t);
	saveSupervisorRecord(store, record);
	writeFileSync(join(store, runId, "supervisor.json"), "{");
	assert.equal(showRun(store, runId).state, "corrupt");
	writeFileSync(join(store, runId, "supervisor.json"), JSON.stringify({ ...record, report: "" }));
	assert.equal(showRun(store, runId).state, "corrupt");
});

test("a supervisor run is not a Finding run", (t) => {
	const { store } = fixture(t);
	saveSupervisorRecord(store, record);
	assert.throws(
		() => readFindingReport({ store, runId }),
		(error) => error instanceof FindingError && error.state === "not_a_finding_run",
	);
});

test("completed, cancelled and failed reports survive read-back", (t) => {
	const { store } = fixture(t);
	for (const [status, endReason] of [
		["completed", "delivered"],
		["cancelled", "cancelled"],
		["failed", "error"],
		["failed", "stop_failed"],
	]) {
		const id = `run-${randomUUID()}`;
		const body = `${status}/${endReason}`;
		saveSupervisorRecord(store, { ...record, runId: id, status, endReason, report: body });
		const saved = showRun(store, id);
		assert.equal(saved.state, "available");
		assert.equal(saved.record.status, status);
		assert.equal(saved.record.endReason, endReason);
		assert.equal(saved.output.text, body);
	}
});

test("a report without usage says it is unknown", () => {
	const text = buildSupervisorReport({
		runId,
		objective: "scan",
		model: "faux/alpha",
		scope: ["192.0.2.1"],
		startedAt: 1,
		endedAt: 2,
		status: "completed",
		endReason: "delivered",
		deliverable: "done",
		transfers: [],
		executions: [],
		usage: undefined,
	});
	assert.match(text, /用量:\n未知/);
	assert.match(text, /交付物:\ndone/);
});
