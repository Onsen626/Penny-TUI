import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import supervisor from "../supervisor.js";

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

function fixture(t, { confirm = true, editor = [], input = [], resolveModel, save, pending = false } = {}) {
	const store = mkdtempSync(join(tmpdir(), "penny-supervisor-"));
	t.after(() => rmSync(store, { recursive: true, force: true }));
	const notes = [];
	const confirms = [];
	const started = [];
	const saved = [];
	const widgets = new Map();
	const commands = {};
	const cancelCalls = [];
	const steerCalls = [];
	const answers = { editor: [...editor], input: [...input] };
	let resolveResult;
	const result = pending ? new Promise((resolve) => (resolveResult = resolve)) : Promise.resolve(outcome());

	const pi = {
		registerFlag() {},
		getFlag: () => store,
		on() {},
		registerCommand(name, command) {
			commands[name] = command;
		},
	};
	const ui = {
		notify(message, type) {
			notes.push({ message, type });
		},
		editor: async () => answers.editor.shift(),
		input: async () => answers.input.shift(),
		confirm: async (_title, message) => {
			confirms.push(message);
			return confirm;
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
		widgets,
		cancelCalls,
		steerCalls,
		finish: async () => {
			resolveResult?.(outcome());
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
	assert.deepEqual(started[0].scope, ["192.0.2.1", "192.0.2.7"]);
	await tick();
	await tick();
	assert.equal(saved.length, 1);
	assert.equal(saved[0].record.format, "penny-supervisor.v1");
	assert.equal(saved[0].record.model, "faux/alpha");
	assert.equal(widgets.size, 0);
	assert.ok(notes.some((note) => note.message.includes("已完成")));
});

test("a bare command opens the multiline editor", async (t) => {
	const { commands, ctx, started } = fixture(t, { editor: ["scan the ports"], input: ["192.0.2.1"] });
	await commands.supervisor.handler("", ctx);
	assert.equal(started[0].objective, "scan the ports");
});

test("an empty task is refused before any request or record", async (t) => {
	const { commands, ctx, notes, started, saved } = fixture(t, { editor: [""] });
	await commands.supervisor.handler("", ctx);
	assert.equal(started.length, 0);
	assert.equal(saved.length, 0);
	assert.match(notes.at(-1).message, /任务描述不能为空/);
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
	assert.match(confirms[0], /授权范围: 192\.0\.2\.1/);
	assert.match(confirms[0], /委派预算: 4/);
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

test("a save failure is reported after the run ends", async (t) => {
	const { commands, ctx, notes, widgets } = fixture(t, {
		input: ["192.0.2.1"],
		save: () => {
			throw new Error("disk full");
		},
	});
	await commands.supervisor.handler("scan ports", ctx);
	await tick();
	await tick();
	assert.match(notes.at(-1).message, /报告未保存/);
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
