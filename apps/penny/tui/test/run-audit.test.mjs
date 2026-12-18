import assert from "node:assert/strict";
import test from "node:test";
import { startSupervisorRun } from "../supervisor-run.mjs";
import { buildSupervisorReport } from "../supervisor-report.mjs";

async function simulate(play) {
	let now = 1000;
	const session = () => ({
		messages: [], autoCompactionEnabled: true, getLastAssistantText: () => "done",
		subscribe(fn) { this.emit = (ms, event) => { now = ms; fn(event); }; return () => {}; },
	});
	const parent = session(), child = session();
	const run = await startSupervisorRun({
		objective: "Review notes", scope: ["local"], model: { provider: "faux", id: "demo" },
		now: () => now,
		create: async ({ onChildSession }) => {
			parent.prompt = async () => {
				onChildSession({ agent: "editor", index: 1, session: child });
				play(parent, child);
			};
			return { session: parent, transfers: [], executions: [], dispose() {}, getDeliverable: () => "done" };
		},
	});
	return run.result;
}

test("time overlapping calls per session, leaving unfinished work open", async () => {
	const out = await simulate((a, b) => {
		const event = { type: "tool_execution_start", toolCallId: "same", toolName: "format" };
		a.emit(1000, event);
		b.emit(1020, event);
		b.emit(1090, { ...event, type: "tool_execution_end", isError: true });
	});
	assert.deepEqual(out.timeline.map(x => [x.session, x.startedAt, x.durationMs, x.state]),
		[["supervisor", 1000, null, "unfinished"], ["editor#1", 1020, 70, "error"]]);
	assert.match(buildSupervisorReport(out), /editor#1.*format.*70 ms/);
});

function reply(session, at, usage) {
	session.emit(at, { type: "message_end", message: { role: "assistant", provider: "faux", model: "demo", usage } });
}

test("count completed messages once across sessions, even after compaction removes earlier messages", async () => {
	const out = await simulate((a, b) => {
		reply(a, 1200, { input: 10, output: 4, cacheRead: 5, cacheWrite: 1, totalTokens: 20 });
		reply(b, 1400, { input: 2, output: 3, cacheRead: 7, cacheWrite: 0, totalTokens: 12 });
	});
	assert.deepEqual(out.usage, [{ provider: "faux", model: "demo", input: 12, output: 7, cacheRead: 12, cacheWrite: 1, totalTokens: 32, messages: 2, missingUsage: 0 }]);
	assert.match(buildSupervisorReport(out), /缓存读取 12.*缓存写入 1.*总量 32/);
});

test("missing counters stay unknown; reported totals are preserved even when inconsistent", async () => {
	const out = await simulate((a) => reply(a, 1200, { input: 0, output: 4, totalTokens: 20 }));
	assert.equal(out.usage[0].cacheRead, null);
	assert.match(buildSupervisorReport(out), /输入 0.*缓存读取 未知.*总量 20/);
	const missing = await simulate((a) => reply(a, 1200));
	assert.equal(missing.usage[0].missingUsage, 1);
	assert.equal(missing.usage[0].totalTokens, null);
	const mismatch = await simulate((a) => reply(a, 1200, { input: 1, output: 2, cacheRead: 3, cacheWrite: 4, totalTokens: 15 }));
	assert.match(buildSupervisorReport(mismatch), /分项与总量相差 5/);
});

test("distinguish enabled, successful, failed and interrupted automatic compactions", async () => {
	const out = await simulate((a, b) => {
		a.emit(1400, { type: "compaction_start", reason: "threshold" });
		a.emit(1500, { type: "compaction_end", reason: "threshold", result: { tokensBefore: 123, summary: "private" } });
		b.emit(1600, { type: "compaction_start", reason: "overflow" });
		b.emit(1750, { type: "compaction_end", reason: "overflow", errorMessage: "error" });
		b.emit(1800, { type: "compaction_start", reason: "threshold" });
	});
	assert.deepEqual(out.compaction.map(c => [c.session, c.enabled, c.succeeded, c.failed, c.unfinished]),
		[["supervisor", true, 1, 0, 0], ["editor#1", true, 0, 1, 1]]);
	assert.match(buildSupervisorReport(out), /自动压缩.*启用.*成功 1/);
	assert.equal(out.timeline[0].tokensBefore, 123);
	assert.doesNotMatch(JSON.stringify(out), /private/);
});

test("persist model wait and separate call IDs without recording payloads", async () => {
	const out = await simulate((a) => {
		a.emit(1000, { type: "turn_start" });
		a.emit(1210, { type: "message_start", message: { role: "assistant" } });
		reply(a, 1400, { input: 2, output: 3, totalTokens: 5 });
		a.emit(1410, { type: "tool_execution_start", toolCallId: "call1", toolName: "review", args: { content: "private" } });
		a.emit(1450, { type: "tool_execution_end", toolCallId: "call1" });
		a.emit(1500, { type: "turn_end" });
	});
	assert.equal(out.timeline.find(row => row.name === "模型回复").durationMs, 400);
	assert.equal(out.timeline.find(row => row.name === "review").callId, "call1");
	assert.doesNotMatch(JSON.stringify(out.timeline), /private/);
});
