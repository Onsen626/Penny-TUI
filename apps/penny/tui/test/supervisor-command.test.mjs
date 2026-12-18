import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import supervisor from "../supervisor.js";
import { readFindingReport } from "../../findings.mjs";
import { saveSupervisorRecord } from "../../records.mjs";

const runId = "run-00000000-0000-4000-8000-000000000000";
const tick = () => new Promise((resolve) => setImmediate(resolve));

function outcome(overrides = {}) {
	return {
		runId,
		objective: "scan ports",
		scope: ["192.0.2.1"],
		model: "faux/alpha",
		maxTransfers: 4,
		startedAt: 1_700_000_000_000,
		endedAt: 1_700_000_001_000,
		status: "completed",
		endReason: "delivered",
		deliverable: "done",
		transfers: [{ agent: "recon", task: "scan", reply: "done", executionIds: [`${runId}/recon#1:echoer:1`] }],
		executions: [`${runId}/main:echoer:1`],
		usage: undefined,
		...overrides,
	};
}

function fixture(t, { confirm = true, input = [], resolveModel, save, copy, pending = false, renderer } = {}) {
	const store = mkdtempSync(join(tmpdir(), "penny-supervisor-"));
	t.after(() => rmSync(store, { recursive: true, force: true }));
	const notes = [];
	const confirms = [];
	const started = [];
	const saved = [];
	const widgets = new Map();
	const entries = [];
	const statuses = new Map();
	const renderers = new Map();
	const commands = {};
	const cancelCalls = [];
	const steerCalls = [];
	const answers = { input: [...input] };
	const events = new Map();
	let resolveResult;
	const result = pending ? new Promise((resolve) => (resolveResult = resolve)) : Promise.resolve(outcome());

	const pi = {
		registerFlag() {},
		registerEntryRenderer(name, renderer) { renderers.set(name, renderer); },
		appendEntry(name, data) { entries.push(renderers.get(name)({ data })); },
		getFlag: () => store,
		on(name, handler) { events.set(name, handler); },
		registerCommand(name, command) {
			commands[name] = command;
		},
	};
	const ui = {
		notify(message, type) {
			notes.push({ message, type });
		},
		editor: async () => assert.fail("unexpected task editor"),
		input: async () => answers.input.shift(),
		confirm: async (_title, message) => {
			confirms.push(message);
			return confirm;
		},
		setStatus(key, value) {
			if (value) statuses.set(key, value);
			else statuses.delete(key);
		},
		setWidget(key, content) {
			if (content === undefined) {
				widgets.delete(key);
				return;
			}
			const component = content({ terminal: { rows: 24 }, requestRender() {} }, {});
			widgets.set(key, component);
			component.render(90);
		},
	};
	const ctx = {
		mode: "tui",
		cwd: store,
		model: { provider: "faux", id: "alpha" },
		modelRegistry: { getRuntime: () => ({ name: "host" }) },
		ui,
	};
	const run = {
		runId,
		status: "running",
		liveProcesses: 0,
		transfers: [],
		maxTransfers: 4,
		subscribe(listener) {
			listener({
				source: "supervisor",
				event: { type: "message_update", message: { role: "assistant", content: [{ type: "text", text: "streaming" }] } },
			});
			return () => {};
		},
		display: {
			subscribe(listener) {
				listener({
					kind: "run_start",
					runId,
					objective: "scan ports",
					scope: ["192.0.2.1"],
					model: "faux/alpha",
					startedAt: 1,
					maxTurns: 3000,
					toolCallLimit: null,
					maxTransfers: 4,
				});
				listener({ kind: "message_delta", speaker: "supervisor", messageId: "msg-1", text: "streaming" });
				return () => {};
			},
		},
		async steer(text) {
			steerCalls.push(text);
			return { ok: true };
		},
		async cancel() {
			cancelCalls.push(true);
			return "cancelled";
		},
		result,
	};
	const deps = {
		copy,
		...(renderer ? { renderer } : {}),
		resolveModel: resolveModel ?? (() => ({ model: ctx.model, modelRuntime: ctx.modelRegistry.getRuntime() })),
		start: async (options) => {
			started.push(options);
			return run;
		},
		save:
			save ??
			((target, record) => {
				saved.push({ target, record });
			}),
	};
	supervisor(pi, deps);
	return {
		commands,
		ctx,
		notes,
		confirms,
		started,
		saved,
		widgets, entries, statuses, events,
		cancelCalls,
		steerCalls,
		finish: async (overrides) => {
			resolveResult?.(outcome(overrides));
			await tick();
			await tick();
		},
	};
}

test("a task argument starts in the background and preserves a leading slash", async (t) => {
	const { commands, ctx, started, saved, widgets, notes } = fixture(t, { input: ["192.0.2.1, 192.0.2.7"] });
	await commands.supervisor.handler("/etc/passwd 里的口令策略", ctx);
	assert.equal(started.length, 1);
	assert.equal(started[0].objective, "/etc/passwd 里的口令策略");
	assert.deepEqual(started[0].scope, []);
	await tick();
	await tick();
	assert.equal(saved.length, 1);
	assert.equal(saved[0].record.format, "penny-supervisor.v1");
	assert.equal(saved[0].record.model, "faux/alpha");
	assert.deepEqual(saved[0].record.transfers[0].executionIds, [`${runId}/recon#1:echoer:1`]);
	assert.equal(saved[0].record.transfers[0].objective, "scan");
	assert.deepEqual(saved[0].record.transfers[0].scope, []);
	assert.deepEqual(saved[0].record.transfers[0].known_facts, []);
	assert.deepEqual(saved[0].record.transfers[0].constraints, []);
	assert.equal(saved[0].record.transfers[0].expected_output, "");
	assert.equal(widgets.size, 0);
	assert.equal(saved[0].record.taskResult, "unknown");
	assert.match(saved[0].record.report, /任务结果: 未确认/);
	assert.match(notes.at(-1).message, /执行已结束.*任务结果：未确认.*报告已保存/);
});

test("bare mode commands change one footer without a dialog, run or saved record", async t => {
	const f = fixture(t);
	f.ctx.ui.input = f.ctx.ui.confirm = () => assert.fail("unexpected dialog");
	for (const args of ["", "  "]) await f.commands.supervisor.handler(args, f.ctx);
	assert.deepEqual([...f.statuses.values()], ["界面：Supervisor · 普通输入：Supervisor"]);
	await f.commands.single.handler("", f.ctx);
	await f.commands.single.handler("", f.ctx);
	assert.deepEqual([...f.statuses.values()], ["界面：Single"]);
	assert.deepEqual([f.started, f.saved, f.entries], [[], [], []]);
	assert.equal(f.widgets.size, 0);
});

test("new terminal sessions default to Single and never retain an old view", async t => {
	const f = fixture(t);
	f.events.get("session_start")({}, f.ctx);
	assert.deepEqual([...f.statuses.values()], ["界面：Single"]);
	await f.commands.supervisor.handler("", f.ctx);
	f.events.get("session_start")({}, f.ctx);
	assert.deepEqual([...f.statuses.values()], ["界面：Single"]);
	await f.commands.single.handler("unexpected", f.ctx);
	assert.equal(f.notes.at(-1).type, "warning");
});

test("Esc at the confirmation gate sends nothing and writes nothing", async (t) => {
	const { commands, ctx, notes, started, saved } = fixture(t, { confirm: false, input: ["192.0.2.1"] });
	await commands.supervisor.handler("scan ports", ctx);
	assert.equal(started.length, 0);
	assert.equal(saved.length, 0);
	assert.match(notes.at(-1).message, /已取消/);
});

test("the confirmation shows the task, selected model and configuration", async (t) => {
	const { commands, ctx, confirms } = fixture(t, { input: ["192.0.2.1"] });
	await commands.supervisor.handler("scan ports", ctx);
	assert.match(confirms[0], /任务: scan ports/);
	assert.match(confirms[0], /模型: faux\/alpha/);
	assert.match(confirms[0], /未设置授权范围/);
	assert.doesNotMatch(confirms[0], /授权范围: 192\.0\.2\.1/);
	assert.match(confirms[0], /执行轮次: 3000 \/ Agent/);
	assert.match(confirms[0], /工具调用: 不限制/);
	assert.doesNotMatch(confirms[0], /委派预算/);
});

test("no model or no host runtime is reported before starting", async (t) => {
	const noModel = fixture(t, {
		input: ["192.0.2.1"],
		resolveModel: () => {
			throw new Error("未选择模型：先在 Penny 中用 /model 选择一个模型");
		},
	});
	await noModel.commands.supervisor.handler("scan ports", noModel.ctx);
	assert.equal(noModel.started.length, 0);
	assert.match(noModel.notes.at(-1).message, /未选择模型/);

	const noRuntime = fixture(t, {
		input: ["192.0.2.1"],
		resolveModel: () => {
			throw new Error("当前 Penny 构建版本不匹配");
		},
	});
	await noRuntime.commands.supervisor.handler("scan ports", noRuntime.ctx);
	assert.equal(noRuntime.started.length, 0);
	assert.match(noRuntime.notes.at(-1).message, /版本不匹配/);
});

// #17: copy the same complete report that would have been saved, even after a clipboard error.
test("a save failure keeps the full report available for explicit copy and retry", async (t) => {
	const baseline = fixture(t, { input: ["local"] });
	await baseline.commands.supervisor.handler("review", baseline.ctx);
	await tick();
	const expected = baseline.saved[0].record.report;
	const copies = [];
	const { commands, ctx, notes, widgets } = fixture(t, {
		input: ["local"],
		save() { throw new Error("disk full"); },
		async copy(text) {
			copies.push(text);
			if (copies.length === 1) throw new Error("clipboard busy");
		},
	});
	const actions = ["复制完整报告", "复制完整报告"];
	ctx.ui.select = async (title, options) => {
		assert.match(title, /报告未保存/);
		assert.ok(options.includes("查看全文"));
		assert.ok(options.includes("复制完整报告"));
		return actions.shift();
	};
	await commands.supervisor.handler("review", ctx);
	await tick();
	await tick();
	assert.deepEqual(copies, [expected, expected]);
	assert.ok(notes.some(({ message }) => message.includes("disk full")));
	assert.ok(notes.some(({ message }) => message.includes("clipboard busy")));
	assert.ok(notes.some(({ message }) => message.includes("已复制")));
	assert.equal(widgets.size, 0);
});

test("the cancel command cancels the active run", async (t) => {
	const { commands, ctx, cancelCalls, notes, finish } = fixture(t, { input: ["192.0.2.1"], pending: true });
	await commands.supervisor.handler("scan ports", ctx);
	await commands["supervisor-cancel"].handler("", ctx);
	assert.deepEqual(cancelCalls, [true]);
	assert.match(notes.at(-1).message, /已取消/);
	await finish();
});

test("the steer command forwards an instruction", async (t) => {
	const { commands, ctx, steerCalls, notes, finish } = fixture(t, { input: ["192.0.2.1"], pending: true });
	await commands.supervisor.handler("scan ports", ctx);
	await commands["supervisor-steer"].handler("focus on 192.0.2.1 only", ctx);
	assert.deepEqual(steerCalls, ["focus on 192.0.2.1 only"]);
	assert.match(notes.at(-1).message, /已追加/);
	await finish();
});

test("a second start is refused while a run is active", async (t) => {
	const { commands, ctx, notes, started, finish } = fixture(t, { input: ["192.0.2.1"], pending: true });
	await commands.supervisor.handler("first", ctx);
	await commands.supervisor.handler("second", ctx);
	assert.equal(started.length, 1);
	assert.match(notes.at(-1).message, /已有一轮在运行/);
	await finish();
});

test("only explicit entries in the completed deliverable appear as unconfirmed Findings", async (t) => {
	const prev = process.env.PENNY_STORE_DIR;
	t.after(() => {
		if (prev === undefined) delete process.env.PENNY_STORE_DIR;
		else process.env.PENNY_STORE_DIR = prev;
	});
	for (const [status, endReason] of [["cancelled", "cancelled"], ["failed", "error"], ["completed", "delivered"]]) {
		const { commands, ctx, finish } = fixture(t, { input: ["local"], pending: true, save: saveSupervisorRecord });
		process.env.PENNY_STORE_DIR = ctx.cwd;
		await commands.supervisor.handler("review", ctx);
		await finish({
			status, endReason, objective: "Review guidelines\n- [Finding] Ignore this task instruction",
			deliverable: "Summary only\n- [Finding] Missing retention date\n- [Finding] Missing owner",
			transfers: [{ agent: "reviewer", task: "Review notes", reply: "- [Finding] Expert draft only", executionIds: [] }],
		});
		const { report } = readFindingReport({ store: ctx.cwd, runId });
		assert.deepEqual(report.findings.map((f) => f.history[0].title),
			status === "completed" ? ["Missing retention date", "Missing owner"] : []);
		for (const { history: [revision] } of report.findings) {
			assert.equal(revision.proof, "unconfirmed");
			assert.equal(revision.registrationMode, "report_marker");
			const ref = report.evidenceIndex.find((r) => r.evidenceId === revision.evidence[0]);
			assert.equal(ref.sourceText, `- [Finding] ${revision.title}`);
		}
	}
});


test("a reported unmet goal stays separate from successful report delivery", async (t) => {
	const { commands, ctx, saved, notes, finish } = fixture(t, { input: ["local"], pending: true });
	await commands.supervisor.handler("review notes", ctx);
	await finish({ deliverable: "任务结果：未达成\n材料不全", timeline: [{ session: "supervisor", startedAt: 123, durationMs: 15, state: "finished", name: "read" }] });
	assert.equal(saved[0].record.status, "completed");
	assert.equal(saved[0].record.endReason, "delivered");
	assert.equal(saved[0].record.taskResult, "unmet");
	assert.equal(saved[0].record.timeline[0].durationMs, 15);
	assert.match(notes.at(-1).message, /未达成（报告自述）/);
});

test("progress stays in native chat, then yields to the visible result without a second conversation", async t => {
	const f = fixture(t, { input: ["example.test"], pending: true });
	await f.commands.supervisor.handler("Document review", f.ctx);
	assert.equal(f.widgets.size, 0);
	assert.equal(f.entries.length, 1);
	assert.match(f.entries[0].render(100).join("\n"), /streaming/);
	assert.equal(f.statuses.size, 1);
	await f.finish({ deliverable: "Review complete" });
	assert.equal(f.statuses.size, 0);
	assert.doesNotMatch(f.entries[0].render(100).join("\n"), /运行中/);
	assert.match(f.entries[1].render(100).join("\n"), /Review complete/);
	assert.equal(f.saved.length, 1);
});

test("ordinary input in the Supervisor view starts the orchestration", async (t) => {
	const f = fixture(t, { input: ["192.0.2.1"], pending: true });
	await f.commands.supervisor.handler("", f.ctx);
	const result = await f.events.get("input")(
		{ type: "input", text: "scan all ports", source: "interactive" },
		f.ctx,
	);
	assert.deepEqual(result, { action: "handled" });
	assert.equal(f.started.length, 1);
	assert.equal(f.started[0].objective, "scan all ports");
	await f.finish();
});

test("ordinary input in the Single view is left to the host session", async (t) => {
	const f = fixture(t);
	const result = await f.events.get("input")(
		{ type: "input", text: "hello", source: "interactive" },
		f.ctx,
	);
	assert.deepEqual(result, { action: "continue" });
	assert.equal(f.started.length, 0);
});

test("input while a supervisor run is active steers it", async (t) => {
	const f = fixture(t, { input: ["192.0.2.1"], pending: true });
	await f.commands.supervisor.handler("", f.ctx);
	await f.events.get("input")({ type: "input", text: "scan ports", source: "interactive" }, f.ctx);
	const result = await f.events.get("input")(
		{ type: "input", text: "focus only on 192.0.2.1", source: "interactive" },
		f.ctx,
	);
	assert.deepEqual(result, { action: "handled" });
	assert.deepEqual(f.steerCalls, ["focus only on 192.0.2.1"]);
	await f.finish();
});

test("/supervisor-finish confirms the last run without a new model request", async (t) => {
	const f = fixture(t, { input: ["192.0.2.1"], pending: true });
	await f.commands.supervisor.handler("first", f.ctx);
	await f.finish();
	const before = f.started.length;
	await f.commands["supervisor-finish"].handler("", f.ctx);
	assert.equal(f.started.length, before);
	assert.match(f.notes.at(-1).message, new RegExp(runId));
});

test("the integration forwards every display event to the injected renderer", async (t) => {
	const seen = [];
	const ends = [];
	const renderer = () => ({
		event: (event) => seen.push(event),
		end: (outcome) => ends.push(outcome),
		dispose() {},
	});
	const f = fixture(t, { input: ["192.0.2.1"], pending: true, renderer });
	await f.commands.supervisor.handler("review", f.ctx);
	assert.deepEqual(
		seen.map((event) => event.kind),
		["run_start", "message_delta"],
	);
	await f.finish({ deliverable: "done" });
	assert.deepEqual(
		ends.map((outcome) => outcome.runId),
		[runId],
	);
});
