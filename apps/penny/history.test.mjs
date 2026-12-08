import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getKeybindings } from "@earendil-works/pi-tui";
import history from "./history.js";
import { showRun, startRun } from "./records.mjs";

function fixture(t) {
	const root = mkdtempSync(join(tmpdir(), "penny-history-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = join(root, "runs");
	const file = join(root, "notes.txt");
	let handler;
	// Expose only command registration and the store flag; a history action never needs a session or tool API.
	history({
		registerFlag() {},
		getFlag: () => store,
		registerCommand(name, command) {
			assert.equal(name, "penny-history");
			handler = command.handler;
		},
	});
	return {
		store,
		file,
		start: () => startRun(store, { file, mode: "single", modelVersion: "offline", tokenBudget: 0 }),
		open: (id, ui) => handler(id, { cwd: root, mode: "tui", ui }),
	};
}

// #7: switching runs in one browser reads the original evidence after its source has gone.
test("browse two ordinary runs, page through complete output and return to the native editor", async (t) => {
	const { store, file, start, open } = fixture(t);
	const failed = start();
	const text = Array.from({ length: 80 }, (_, i) => `line-${i.toString().padStart(3, "0")}`).join("\n");
	const longLine = `${"x".repeat(300)} END${" ".repeat(75)}界`;
	writeFileSync(file, `${text}\n${longLine}\n\x1b[31m`);
	const ok = start();
	rmSync(file);
	const records = [ok, failed].map((run) => showRun(store, run.runId).record);
	const bytesBefore = readFileSync(join(ok.location, "output.txt"));
	const choices = [ok.runId, 0, 0, undefined, undefined, failed.runId, 0, 0, undefined, undefined, undefined];
	const pages = [];
	const lists = [];
	await open("", {
		select(title, options) {
			assert.ok(choices.length);
			lists.push({ title, options });
			const choice = choices.shift();
			if (choice === 0) return options[0];
			if (choice) assert.ok(options.includes(choice));
			return choice;
		},
		custom(factory) {
			let closed = false;
			const pager = factory({ terminal: { rows: 12 }, requestRender() {} }, {}, getKeybindings(), () => {
				closed = true;
			});
			let view = pager.render(60);
			const reached = [...view.slice(0, -1)];
			pager.handleInput("!");
			assert.deepEqual(pager.render(60), view);
			for (let page = 0; page < 100; page++) {
				const [, end, total] = view.at(-1).match(/^Rows \d+-(\d+)\/(\d+)/);
				if (end === total) break;
				pager.handleInput("\x1b[6~");
				view = pager.render(60);
				const start = Number(view.at(-1).match(/^Rows (\d+)/)[1]);
				reached.push(...view.slice(Math.max(0, reached.length - start + 1), -1));
			}
			pages.push(reached.join("\n"));
			pager.handleInput("\x1b");
			assert.ok(closed);
		},
	});
	assert.deepEqual(choices, []);
	for (const [index, record] of records.entries()) {
		assert.ok(lists.some(({ options }) => options.includes(record.taskId)));
		assert.ok(lists.some(({ options }) => options.includes(`Offline reader: ${record.agentId}`)));
		for (const value of [record.toolCallId, record.result.status, record.result.endReason])
			assert.ok(pages[index].includes(value));
	}
	assert.ok(pages[0].includes(text));
	assert.ok(pages[0].replaceAll("\n", "").includes(longLine));
	assert.match(pages[0], /\\u001b\[31m/);
	assert.doesNotMatch(pages[0], /\x1b/);
	assert.match(pages[1], /Output: not_generated/);
	assert.ok(pages[1].includes(records[1].result.detail.slice(0, 25)));
	assert.deepEqual(readdirSync(store).sort(), [ok.runId, failed.runId].sort());
	assert.deepEqual(readFileSync(join(ok.location, "output.txt")), bytesBefore);
	for (const [i, run] of [ok, failed].entries()) assert.deepEqual(showRun(store, run.runId).record, records[i]);
});

test("direct IDs use the CLI evidence states and an empty store stays absent", async (t) => {
	const { store, file, start, open } = fixture(t);
	const notes = [];
	const ui = { notify: (note) => notes.push(note) };
	await open("", ui);
	assert.match(notes.pop(), /No saved Penny runs/);
	assert.throws(() => readdirSync(store), { code: "ENOENT" });
	await open("../outside", ui);
	assert.match(notes.pop(), /Expected one Run ID/);
	await open("run-00000000-0000-4000-8000-000000000000", ui);
	assert.match(notes.pop(), /^not_generated:/);
	writeFileSync(file, "");
	const run = start();
	for (const state of ["available", "corrupt", "missing"]) {
		if (state === "corrupt") writeFileSync(join(run.location, "output.txt"), "altered");
		if (state === "missing") rmSync(join(run.location, "output.txt"));
		const choices = [true, true, false, false];
		await open(run.runId, {
			select: (_, options) => (choices.shift() ? options[0] : undefined),
			custom(factory) {
				const pager = factory({ terminal: { rows: 50 } }, {}, getKeybindings(), () => {});
				const lines = pager.render(100);
				assert.ok(lines.includes(`Output: ${state}`));
				if (state === "available") assert.equal(lines.at(-2), "");
			},
		});
		assert.deepEqual(choices, []);
	}
	writeFileSync(join(run.location, "record.json"), "{");
	await open(run.runId, ui);
	assert.match(notes.pop(), /^corrupt:/);
});
