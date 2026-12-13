import assert from "node:assert/strict";
import test from "node:test";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createFeed } from "../supervisor-view.mjs";

const run = {
	runId: "run-1",
	status: "running",
	transfers: [],
	maxTurns: 3000,
	objective: "scan the gateway",
};

test("supervisor and specialist streams become overlay lines", () => {
	const feed = createFeed();
	feed.apply({
		source: "supervisor",
		event: { type: "message_update", message: { role: "assistant", content: [{ type: "text", text: "planning" }] } },
	});
	feed.apply({ type: "child_start", agent: "recon", index: 1 });
	feed.apply({
		source: "supervisor",
		event: {
			type: "tool_execution_start",
			toolName: "transfer_to_agent",
			args: { agent_name: "recon", description: "scan ports" },
		},
	});
	feed.apply({
		source: "child",
		agent: "recon",
		index: 1,
		event: { type: "message_update", message: { role: "assistant", content: [{ type: "text", text: "child says" }] } },
	});
	feed.apply({
		source: "supervisor",
		event: {
			type: "tool_execution_end",
			toolName: "transfer_to_agent",
			isError: false,
			result: { content: [{ type: "text", text: "child reply" }] },
		},
	});
	const text = feed.render(run, 80, 20).join("\n");
	assert.match(text, /主管: planning/);
	assert.match(text, /↳ 专家 recon#1 开始/);
	assert.match(text, /→ 委派 recon: scan ports/);
	assert.match(text, /\[recon#1\] child says/);
	assert.match(text, /← 专家回复: child reply/);
});

test("the widget always stays at half height", () => {
	const feed = createFeed();
	assert.equal(feed.render(run, 80, 24).length, 12);
	assert.match(feed.render(run, 80, 24).at(-1), /Esc 取消/);
	assert.doesNotMatch(feed.render(run, 80, 24).at(-1), /supervisor-expand/);
});

test("the header counts a delegation as soon as it starts", () => {
	const feed = createFeed();
	const running = { ...run, transfers: [], transfersUsed: 2 };
	assert.match(feed.render(running, 80, 24)[1], /委派 2 · 进行中 2 · 每 Agent 3000 轮/);
	const done = { ...run, transfers: [{}, {}], transfersUsed: 2 };
	assert.match(feed.render(done, 80, 24)[1], /委派 2 · 每 Agent 3000 轮$/);
});

test("the overlay shows the cancelling state and stays within the width", () => {
	const feed = createFeed();
	feed.apply({
		source: "supervisor",
		event: { type: "message_update", message: { role: "assistant", content: [{ type: "text", text: "x".repeat(200) }] } },
	});
	const lines = feed.render({ ...run, status: "cancelling" }, 40, 12);
	assert.ok(lines.some((line) => line.includes("正在取消")));
	assert.ok(lines.every((line) => visibleWidth(line) <= 40));
});
