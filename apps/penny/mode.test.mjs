// Exercise the public /penny-mode command with the same UI answers that Pi supplies.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import pennyMode from "./mode.js";
import { showRun } from "./records.mjs";

function fixture(t) {
	const cwd = mkdtempSync(join(tmpdir(), "penny-menu-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	let command;
	pennyMode({
		on() {},
		registerCommand(name, options) {
			assert.equal(name, "penny-mode");
			command = options.handler;
		},
		getFlag: () => "archive",
	});
	const store = join(cwd, "archive");
	return { cwd, store, async run(mode, ...answers) {
		let message;
		await command("", { mode: "tui", cwd, ui: {
			select: () => mode,
			input() {
				assert.ok(answers.length, "unexpected file prompt");
				return answers.shift();
			},
			notify(text) { message = text; },
		} });
		assert.deepEqual(answers, []);
		return message;
	} };
}

test("a second-file cancellation, duplicate local path and URL each leave the archive empty", async (t) => {
	const { run, cwd } = fixture(t);
	assert.match(await run("Supervisor", "Review notes", "first file", undefined), /Cancelled/);
	assert.match(await run("Supervisor", "Review notes", "first file", "./first file"), /different local files/);
	assert.match(await run("Single", "Quote notes", "https://example.invalid"), /local filesystem path/);
	assert.deepEqual(readdirSync(cwd), []);
});

test("Supervisor uses the basic reviewers' citations to decide whether evidence needs another review", async (t) => {
	for (const [name, second, needed] of [["matching hours", "09:00", false], ["conflicting hours", "10:00", true]]) {
		await t.test(name, async (t) => {
			const { cwd, store, run } = fixture(t);
			writeFileSync(join(cwd, "notice"), "Schedule\nOpening time: 09:00\n");
			writeFileSync(join(cwd, "minutes"), `Meeting minutes\nAgreed hours\nOpening time: ${second}\n`);
			const message = await run("Supervisor", "Compare opening times", "notice", "minutes");
			const [, id] = message.match(/Run ID: (run-[\da-f-]+)/);
			const { output: { report } } = showRun(store, id);
			const roles = report.handoffs.map(({ assignment }) => assignment.reviewer.role);
			assert.ok(!roles.includes("evidence-reviewer"), "basic review still unconditionally assigns the evidence reviewer");
			assert.equal(report.evidenceReview.state, needed ? "reviewed" : "not_needed");
			assert.equal(report.evidenceReview.method, "local-rules");
			if (!needed) {
				assert.equal(report.evidenceReview.reply, undefined);
				assert.match(message, /Evidence review: not needed/);
				return;
			}
			const { assignment, reply } = report.evidenceReview;
			assert.equal(assignment.reviewer.role, "evidence-reviewer");
			assert.equal(reply.from, assignment.reviewer.agentId);
			assert.deepEqual(reply.citations.map(({ line, quote }) => [line, quote]),
				[[2, "Opening time: 09:00"], [3, "Opening time: 10:00"]]);
			assert.match(reply.conclusion, /Opening time.*09:00.*10:00/);
			assert.ok(report.summary.unresolved.some(({ detail }) => detail === reply.conclusion));
			assert.ok(message.includes(reply.conclusion), "supervisor must present the returned conclusion");
			const exported = JSON.parse(execFileSync(process.execPath, [
				join(import.meta.dirname, "findings-cli.mjs"), "export", id, "--store", store,
			]));
			assert.deepEqual(exported.evidenceIndex.filter(({ agentId }) => agentId === reply.from)
				.map(({ sourceLine }) => sourceLine), [2, 3]);
			assert.ok(exported.unresolved.some(({ detail }) => detail === reply.conclusion));
		});
	}
});

test("a source recheck resolves internal spacing but retains a field missing from the second document", async (t) => {
	const { cwd, store, run } = fixture(t);
	writeFileSync(join(cwd, "notice"), "Place: North Hall");
	for (const [minutes, expected] of [["Place: North   Hall", "consistent"], ["Meeting adjourned.", "insufficient"]]) {
		writeFileSync(join(cwd, "minutes"), minutes);
		const message = await run("Supervisor", "Compare venues", "notice", "minutes");
		const [, id] = message.match(/Run ID: (run-[\da-f-]+)/);
		const { report } = showRun(store, id).output;
		assert.equal(report.evidenceReview.reply.status, expected);
		assert.equal(report.summary.unresolved.length, expected === "consistent" ? 0 : 1);
		assert.ok(message.includes(report.evidenceReview.reply.conclusion));
	}
});

test("the history reader rejects a follow-up reply attributed to a different reviewer", async (t) => {
	const { cwd, store, run } = fixture(t);
	writeFileSync(join(cwd, "draft"), "Time: noon");
	writeFileSync(join(cwd, "minutes"), "Time: midnight");
	const message = await run("Supervisor", "Check the time", "draft", "minutes");
	const [, id] = message.match(/Run ID: (run-[\da-f-]+)/);
	const { record, output: { report } } = showRun(store, id);
	report.evidenceReview.reply.from = record.agentId;
	const text = JSON.stringify(report);
	writeFileSync(join(store, id, "output.txt"), text);
	record.result.outputSha256 = createHash("sha256").update(text).digest("hex");
	writeFileSync(join(store, id, "record.json"), JSON.stringify(record));
	assert.equal(showRun(store, id).state, "corrupt");
});

test("a missing second file keeps the Single read and the Supervisor reply in their respective archives", async (t) => {
	const { store, cwd, run } = fixture(t);
	writeFileSync(join(cwd, "present.txt"), "TODO: ask the editor.\n");
	for (const mode of ["Single", "Supervisor"]) {
		const answers = ["Review the notices", "present.txt", "absent.txt"];
		if (mode === "Single") answers.push("");
		const message = await run(mode, ...answers);
		const [, id] = message.match(/Run ID: (run-[\da-f-]+)/);
		const { record, state, output } = showRun(store, id);
		assert.equal(state, "available");
		if (mode === "Single") {
			assert.match(message, /incomplete \/ input_read_failed/);
			assert.equal(record.config.task, "Review the notices");
			assert.equal(record.plan.reads[0].attempts[0].text, "TODO: ask the editor.\n");
			assert.equal(output.state, "not_generated");
		} else {
			assert.match(message, /failed \/ material_unavailable/);
			assert.equal(output.report.task, "Review the notices");
			assert.equal(output.report.evidenceReview.state, "reviewed");
			assert.equal(output.report.evidenceReview.reply.status, "insufficient");
			assert.ok(output.report.summary.unresolved.some(({ detail }) => detail.includes("absent.txt")));
			assert.deepEqual(output.report.handoffs.map(({ reply }) => reply.status), ["reviewed", "unavailable"]);
			assert.equal(output.report.handoffs[0].reply.citations[0].quote, "TODO: ask the editor.");
		}
	}
});
