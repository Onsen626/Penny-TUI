import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { getKeybindings } from "@earendil-works/pi-tui";
import supervisor from "../supervisor.js";

const runId = "run-00000000-0000-4000-8000-000000000000";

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

function fixture(t, { confirm = true, editor = [], input = [], resolveModel, start, save } = {}) {
	const store = mkdtempSync(join(tmpdir(), "penny-supervisor-"));
	t.after(() => rmSync(store, { recursive: true, force: true }));
	const notes = [];
	const confirms = [];
	const screens = [];
	const started = [];
	const saved = [];
	const answers = { editor: [...editor], input: [...input] };
	let handler;
	const pi = {
		registerFlag() {},
		getFlag: () => store,
		registerCommand(name, command) {
			assert.equal(name, "supervisor");
			handler = command.handler;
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
		custom: async (factory) => {
			const pager = factory({ terminal: { rows: 30 }, requestRender() {} }, {}, getKeybindings(), () => {});
			screens.push(pager.render(90).join("\n"));
		},
	};
	const ctx = {
		mode: "tui",
		cwd: store,
		model: { provider: "faux", id: "alpha" },
		modelRegistry: { getRuntime: () => ({ name: "host" }) },
		ui,
	};
	const deps = {
		resolveModel: resolveModel ?? (() => ({ model: ctx.model, modelRuntime: ctx.modelRegistry.getRuntime() })),
		start:
			start ??
			(async (options) => {
				started.push(options);
				return {
					runId,
					objective: options.objective,
					scope: options.scope,
					maxTransfers: options.maxTransfers,
					status: "running",
					liveProcesses: 0,
					transfers: [],
					cancel: async () => "cancelled",
					result: Promise.resolve(outcome({ objective: options.objective, scope: options.scope })),
				};
			}),
		save:
			save ??
			((target, record) => {
				saved.push({ target, record });
			}),
	};
	supervisor(pi, deps);
	return { handler, ctx, notes, confirms, screens, started, saved, store };
}

test("a task argument starts directly and preserves a leading slash", async (t) => {
	const { handler, ctx, started, saved, screens } = fixture(t, { input: ["192.0.2.1, 192.0.2.7"] });
	await handler("/etc/passwd 里的口令策略", ctx);
	assert.equal(started.length, 1);
	assert.equal(started[0].objective, "/etc/passwd 里的口令策略");
	assert.deepEqual(started[0].scope, ["192.0.2.1", "192.0.2.7"]);
	assert.equal(saved.length, 1);
	assert.equal(saved[0].record.format, "penny-supervisor.v1");
	assert.equal(saved[0].record.model, "faux/alpha");
	assert.ok(screens.some((text) => text.includes("Penny supervisor")));
	assert.ok(screens.some((text) => text.includes("done")));
});

test("a bare command opens the multiline editor", async (t) => {
	const { handler, ctx, started } = fixture(t, { editor: ["scan the ports"], input: ["192.0.2.1"] });
	await handler("", ctx);
	assert.equal(started[0].objective, "scan the ports");
});

test("an empty task is refused before any request or record", async (t) => {
	const { handler, ctx, notes, started, saved } = fixture(t, { editor: [""] });
	await handler("", ctx);
	assert.equal(started.length, 0);
	assert.equal(saved.length, 0);
	assert.match(notes.at(-1).message, /任务描述不能为空/);
});

test("Esc at the confirmation gate sends nothing and writes nothing", async (t) => {
	const { handler, ctx, notes, started, saved } = fixture(t, { confirm: false, input: ["192.0.2.1"] });
	await handler("scan ports", ctx);
	assert.equal(started.length, 0);
	assert.equal(saved.length, 0);
	assert.match(notes.at(-1).message, /已取消/);
});

test("the confirmation shows the task, selected model and configuration", async (t) => {
	const { handler, ctx, confirms } = fixture(t, { input: ["192.0.2.1"] });
	await handler("scan ports", ctx);
	assert.match(confirms[0], /任务: scan ports/);
	assert.match(confirms[0], /模型: faux\/alpha/);
	assert.match(confirms[0], /授权范围: 192\.0\.2\.1/);
	assert.match(confirms[0], /委派预算: 4/);
});

test("no model or no host runtime is reported before starting", async (t) => {
	const noModel = fixture(t, { input: ["192.0.2.1"], resolveModel: () => {
		throw new Error("未选择模型：先在 Pi 中用 /model 选择一个模型");
	} });
	await noModel.handler("scan ports", noModel.ctx);
	assert.equal(noModel.started.length, 0);
	assert.match(noModel.notes.at(-1).message, /未选择模型/);

	const noRuntime = fixture(t, { input: ["192.0.2.1"], resolveModel: () => {
		throw new Error("当前 Penny 构建版本不匹配");
	} });
	await noRuntime.handler("scan ports", noRuntime.ctx);
	assert.equal(noRuntime.started.length, 0);
	assert.match(noRuntime.notes.at(-1).message, /版本不匹配/);
});

test("a save failure is reported and the report is still shown", async (t) => {
	const { handler, ctx, notes, screens } = fixture(t, {
		input: ["192.0.2.1"],
		save: () => {
			throw new Error("disk full");
		},
	});
	await handler("scan ports", ctx);
	assert.match(notes.at(-1).message, /报告未保存/);
	assert.ok(screens.some((text) => text.includes("交付物")));
});
