// Exercise the public /penny-mode command with the same UI answers that Pi supplies.
import assert from "node:assert/strict";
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
			assert.deepEqual(output.report.handoffs.map(({ reply }) => reply.status), ["reviewed", "unavailable"]);
			assert.equal(output.report.handoffs[0].reply.citations[0].quote, "TODO: ask the editor.");
		}
	}
});
