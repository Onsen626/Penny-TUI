import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getKeybindings } from "@earendil-works/pi-tui";
import history, { registerSingleHistory, showText } from "./history.js";
import { showRun, startRun } from "./records.mjs";

function fixture(t, existing) {
	const root = mkdtempSync(join(tmpdir(), "penny-history-"));
	t.after(() => rmSync(root, { recursive: true, force: true }));
	const store = existing ?? join(root, "runs");
	const file = join(root, "notes.txt");
	let handler;
	const events = new Map();
	const commands = new Map();
	const notices = [];
	const pi = {
		on(name, fn) { events.set(name, fn); },
		registerFlag() {},
		getFlag: () => store,
		registerCommand(name, command) {
			if (name !== "penny-history") return commands.set(name, command.handler);
			handler = command.handler;
		},
	};
	history(pi);
	const tracker = { size: 0, waitForExit: async () => true };
	registerSingleHistory(pi, tracker);
	return {
		store,
		notices, tracker,
		begin: () => events.get("agent_start")({}, { mode: "tui" }),
		command: (name, options) => commands.get(name)("", { mode: "tui", cwd: root, isIdle: () => true,
			ui: { notify: (...args) => notices.push(args) }, ...options }),
		end: messages => events.get("agent_end")({ messages }, { mode: "tui", cwd: root, ui: { notify: (...args) => notices.push(args) } }),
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
			const firstView = pager.render(60);
			let view = firstView;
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
			pager.handleInput("g");
			const topView = pager.render(60);
			assert.match(topView.at(-1), /^Rows 1-/);
			assert.deepEqual(topView, firstView);
			pager.handleInput("G");
			const bottomView = pager.render(60);
			assert.deepEqual(bottomView, view);
			const [, bottomEnd, bottomTotal] = bottomView.at(-1).match(/^Rows \d+-(\d+)\/(\d+)/);
			assert.equal(bottomEnd, bottomTotal);
			assert.match(bottomView.at(-1), /· 100% ·/);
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

// PR #19: a short temporary path can make a failed run fit exactly on one page.
test("history progress stays complete when all rows fit and tracks scrolling with one extra row", async () => {
	const text = Array.from({ length: 9 }, (_, i) => `line-${i}`).join("\n");
	const terminal = { rows: 12 };
	await showText({
		custom(factory) {
			const pager = factory({ terminal, requestRender() {} }, {}, getKeybindings(), () => {});
			const fullPage = pager.render(60);
			assert.match(fullPage.at(-1), /^Rows 1-9\/9 · 100% ·/);
			pager.handleInput("G");
			assert.deepEqual(pager.render(60), fullPage);
			pager.handleInput("g");
			assert.deepEqual(pager.render(60), fullPage);

			terminal.rows = 11;
			assert.match(pager.render(60).at(-1), /^Rows 1-8\/9 · 0% ·/);
			pager.handleInput("G");
			assert.match(pager.render(60).at(-1), /^Rows 2-9\/9 · 100% ·/);
			pager.handleInput("g");
			assert.match(pager.render(60).at(-1), /^Rows 1-8\/9 · 0% ·/);
		},
	}, text);
});

test("the history pager scrolls with the mouse wheel", async () => {
	const text = Array.from({ length: 40 }, (_, i) => `line-${i.toString().padStart(2, "0")}`).join("\n");
	let pager;
	await showText(
		{
			custom(factory) {
				pager = factory({ terminal: { rows: 10 }, requestRender() {} }, {}, getKeybindings(), () => {});
			},
		},
		text,
	);
	assert.match(pager.render(40).at(-1), /^Rows 1-7\/40/);
	assert.deepEqual(pager.handleMouse({ type: "wheel", wheelDelta: 5 }), { handled: true });
	assert.match(pager.render(40).at(-1), /^Rows 6-12\/40/);
	pager.handleMouse({ type: "wheel", wheelDelta: -3 });
	assert.match(pager.render(40).at(-1), /^Rows 3-9\/40/);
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

// #7: the #4 Single writer stores a report or a failed summary step; viewing either must not continue the plan.
test("inspect saved Single reports and incomplete summaries", async (t) => {
	const { file, store, open } = fixture(t);
	const id = randomUUID();
	const runId = `run-${id}`;
	const dir = join(store, runId);
	mkdirSync(dir, { recursive: true });
	const report = "Example review\nSecond line.";
	const sha = createHash("sha256").update(report).digest("hex");
	const agentId = `agent-${id}`;
	const toolCallId = `call-${id}`;
	const record = {
		kind: "single-review",
		runId,
		agentId,
		toolCallId,
		taskId: `task-${id}`,
		config: { mode: "single", modelVersion: "fixture" },
		profile: { readerVersion: "fixture", skills: [], sha256: sha },
		plan: {
			reads: [
				{ file, status: "completed", attempts: [{ toolCallId, status: "completed", text: report, sha256: sha }] },
			],
			review: { status: "completed", summary: report },
			report: "completed",
		},
		result: { status: "completed", endReason: "report_written", outputSha256: sha },
	};
	const metadata = join(dir, "record.json");
	const output = join(dir, "output.txt");
	writeFileSync(output, report);
	for (const expected of ["available", "not_generated"]) {
		if (expected === "not_generated") {
			rmSync(output);
			record.plan.review = { status: "failed", detail: "Example credential is missing" };
			record.plan.report = "pending";
			record.result = { status: "incomplete", endReason: "summary_failed" };
		}
		writeFileSync(metadata, JSON.stringify(record));
		const saved = showRun(store, runId);
		assert.equal(saved.state, "available");
		assert.equal(saved.output.state, expected);
		const selections = [record.taskId, `Single reviewer: ${agentId}`, undefined, undefined];
		let opened = 0;
		await open(runId, {
			select(_title, options) {
				const choice = selections.shift();
				if (choice) assert.ok(options.includes(choice));
				return choice;
			},
			custom(factory) {
				const page = factory({ terminal: { rows: 50 } }, {}, getKeybindings(), () => {}).render(100);
				assert.ok(page.includes(`${record.result.status} / ${record.result.endReason}`));
				assert.ok(page.includes(`Output: ${expected}`));
				assert.ok(page.join("\n").includes(expected === "available" ? report : record.plan.review.detail));
				opened++;
			},
		});
		assert.equal(opened, 1);
	}
	record.plan.reads[0].attempts[0].text = "Different text";
	writeFileSync(metadata, JSON.stringify(record));
	assert.equal(showRun(store, runId).state, "corrupt");
});

// #7 / #5: a failed review can still have a complete saved supervisor report and two separate replies.
test("select the supervisor and both document reviewers without opening the original materials", async (t) => {
	const { store, open } = fixture(t);
	const id = randomUUID();
	const runId = `run-${id}`,
		taskId = `task-${id}`,
		agentId = `agent-${id}`,
		toolCallId = `call-${id}`;
	const dir = join(store, runId);
	mkdirSync(dir, { recursive: true });
	const files = ["first.txt", "absent.txt"];
	const handoffs = ["records-reviewer", "evidence-reviewer"].map((role, i) => {
		const reviewer = { role, agentId: `agent-${randomUUID()}` };
		return {
			assignment: { sequence: i + 1, taskId, supervisorId: agentId, file: files[i], reviewer },
			reply: {
				taskId,
				from: reviewer.agentId,
				to: agentId,
				status: i ? "unavailable" : "reviewed",
				citations: i ? [] : [{ line: 3, quote: "Saved line." }],
				unresolved: i ? [{ detail: "No source." }] : [],
			},
		};
	});
	const report = {
		taskId,
		toolCallId,
		supervisor: { role: "review-editor", agentId },
		handoffs,
		summary: { reviewed: 1, unavailable: 1 },
	};
	const record = {
		runId,
		taskId,
		agentId,
		toolCallId,
		config: { kind: "document-review", mode: "supervisor", modelVersion: "offline-no-model", tokenBudget: 0, files },
		result: { status: "failed", endReason: "material_unavailable" },
	};
	function save() {
		const output = JSON.stringify(report, null, 2);
		record.result.outputSha256 = createHash("sha256").update(output).digest("hex");
		writeFileSync(join(dir, "output.txt"), output);
		writeFileSync(join(dir, "record.json"), JSON.stringify(record));
	}
	save();
	const labels = [
		`Supervisor: ${agentId}`,
		...handoffs.map(({ assignment: { reviewer } }) => `${reviewer.role}: ${reviewer.agentId}`),
	];
	const choices = [taskId, ...labels, undefined, undefined];
	const views = [];
	await open(runId, {
		select(_title, options) {
			assert.ok(choices.length);
			if (options[0] !== taskId) assert.deepEqual(options, labels);
			return choices.shift();
		},
		custom(factory) {
			const rows = factory({ terminal: { rows: 200 } }, {}, getKeybindings(), () => {}).render(160);
			assert.ok(rows.includes("failed / material_unavailable"));
			assert.ok(rows.includes("Output: available"));
			views.push(JSON.parse(rows.slice(rows.indexOf("") + 1, -1).join("\n")));
		},
	});
	assert.deepEqual(views, [report, ...handoffs]);
	assert.deepEqual(choices, []);
	handoffs[0].reply.from = handoffs[1].assignment.reviewer.agentId;
	save();
	assert.equal(showRun(store, runId).state, "corrupt");
});

test("Single final replies survive reopening via the history menu and Run ID", async (t) => {
	const { store, end } = fixture(t);
	const reply = (text) => ({ role: "assistant", stopReason: "stop", content: [{ type: "thinking", thinking: "private" }, { type: "text", text }] });
	await end([{ role: "user", content: "private" }, reply("private"), { role: "toolResult", content: "private" }, reply("最终答复\n第二行")]);
	await end([reply("另一条")]);
	const names = readdirSync(join(store, "single"));
	assert.equal(names.length, 2);
	const saved = names.map(name => readFileSync(join(store, "single", name), "utf8"));
	assert.ok(saved.every(s => !s.includes("private")));
	const id = JSON.parse(saved.find(s => s.includes("最终答复"))).runId;
	const pages = [];
	let selected = false;
	const ui = {
		select(_, items) {
			if (selected) return;
			selected = true;
			return items.find(item => item.includes("Single") && item.includes(id));
		},
		custom(factory) {
			pages.push(factory({ terminal: { rows: 30 } }, {}, getKeybindings(), () => {}).render(120).join("\n"));
		},
	};
	const open = fixture(t, store).open;
	await open("", ui);
	await open(id, ui);
	assert.equal(pages.length, 2);
	assert.equal(pages[0], pages[1]);
	assert.match(pages[0], /最终答复\n第二行/);
});

test("Single ignores non-final events and warns when the result cannot be saved", async t => {
	const { store, end, notices } = fixture(t);
	const content = [{ type: "text", text: "partial" }];
	for (const stopReason of ["toolUse", "error", "aborted"]) await end([{ role: "assistant", content, stopReason }]);
	assert.equal(notices.length, 0);
	writeFileSync(store, "blocked");
	await end([{ role: "assistant", content, stopReason: "stop" }]);
	assert.equal(notices.at(-1)[1], "warning");
	assert.equal(readFileSync(store, "utf8"), "blocked");
});

test("Single labels truncated text and warns on empty replies", async t => {
	const { end, open, notices, store } = fixture(t);
	await end([{ role: "assistant", stopReason: "stop", content: [] }]);
	assert.equal(notices.at(-1)?.[1], "warning");
	await end([{ role: "assistant", stopReason: "length", model: "example", content: [{ type: "text", text: "摘录" }] }]);
	const [name] = readdirSync(join(store, "single"));
	assert.equal(notices.at(-1)[1], "warning");
	let page;
	await open(name.slice(0, -5), {
		custom(factory) {
			page = factory({ terminal: { rows: 30 } }, {}, getKeybindings(), () => {}).render(120).join("\n");
		},
	});
	assert.match(page, /达到输出上限/);
	assert.match(page, /摘录/);
});

async function checkEndLabel(f, label) {
	const notice = f.notices.at(-1)[0];
	const prefix = `Single ${label} · /penny-history `;
	assert.ok(notice.startsWith(prefix), notice);
	let page;
	await f.open(notice.slice(prefix.length), {
		custom(factory) {
			page = factory({ terminal: { rows: 30 } }, {}, getKeybindings(), () => {}).render(120).join("\n");
		},
	});
	assert.ok(page.includes(`结束原因：${label} ·`), page);
}

test("manual finish updates only the latest Single reply and keeps its Run ID", async t => {
	const f = fixture(t);
	await f.command("single-finish");
	assert.match(f.notices.at(-1)[0], /没有/);
	f.begin();
	await f.command("single-finish", { isIdle: () => false });
	assert.match(f.notices.at(-1)[0], /运行中/);
	await f.end([{ role: "assistant", stopReason: "stop", content: [{ type: "text", text: "sample" }] }]);
	const dir = join(f.store, "single");
	const [file] = readdirSync(dir);
	await f.command("single-finish");
	await checkEndLabel(f, "用户确认结束");
	const saved = JSON.parse(readFileSync(join(dir, file)));
	assert.equal(saved.endReason, "manual_finish");
	assert.equal(saved.text, "sample");
	await f.command("single-finish");
	assert.match(f.notices.at(-1)[0], /没有/);
	assert.deepEqual(readdirSync(dir), [file]);
});

test("cancel waits for idle and process exit before recording cancellation", async t => {
	const f = fixture(t);
	f.begin();
	let idle = false;
	const calls = [];
	f.tracker.waitForExit = async () => { calls.push("exit"); return true; };
	await f.command("single-cancel", {
		isIdle: () => idle,
		abort: () => calls.push("abort"),
		waitForIdle: async () => {
			calls.push("idle");
			await f.end([{ role: "assistant", stopReason: "aborted", content: [] }]);
			idle = true;
		},
	});
	assert.deepEqual(calls, ["abort", "idle", "exit"]);
	const dir = join(f.store, "single");
	const [file] = readdirSync(dir);
	assert.equal(JSON.parse(readFileSync(join(dir, file))).endReason, "cancelled");
	await checkEndLabel(f, "已取消");
});

test("unconfirmed cancellation never reports success", async t => {
	const f = fixture(t);
	f.begin();
	f.tracker.waitForExit = async () => false;
	let idle = false;
	await f.command("single-cancel", { isIdle: () => idle, abort() {}, waitForIdle: async () => { idle = true; } });
	await checkEndLabel(f, "停止未确认");
	const dir = join(f.store, "single");
	assert.equal(JSON.parse(readFileSync(join(dir, readdirSync(dir)[0]))).endReason, "stop_failed");
});
