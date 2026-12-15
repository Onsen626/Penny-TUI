import assert from "node:assert/strict";
import test from "node:test";
import { createDisplayAdapter } from "../supervisor-display.mjs";

const supervisorText = (text) => ({
	source: "supervisor",
	event: {
		type: "message_update",
		message: { role: "assistant", content: [{ type: "text", text }] },
		assistantMessageEvent: { type: "text_delta", delta: text },
	},
});

test("interleaved reviewers retain their message until their own reply ends", () => {
	const display = createDisplayAdapter();
	const deltas = [];
	display.subscribe(event => {
		if (event.kind === "message_delta") deltas.push(event);
	});
	const send = (agent, index, text) => display.apply({ ...supervisorText(text), source: "child", agent, index });
	send("editor", 1, "一");
	send("editor", 2, "二");
	send("reader", 1, "三");
	send("editor", 1, "四");
	display.apply({ source: "child", agent: "editor", index: 1,
		event: { type: "message_end", message: { role: "assistant", content: [] } } });
	send("editor", 1, "五");
	send("reader", 1, "六");
	assert.deepEqual(deltas.map(e => [e.agent, e.index, e.text]), [
		["editor", 1, "一"], ["editor", 2, "二"], ["reader", 1, "三"],
		["editor", 1, "四"], ["editor", 1, "五"], ["reader", 1, "六"],
	]);
	const ids = deltas.map(e => e.messageId);
	assert.equal(new Set(ids).size, 4);
	assert.equal(ids[0], ids[3]);
	assert.equal(ids[2], ids[5]);
});

test("streaming deltas carry a stable message id and speaker attribution", () => {
	const display = createDisplayAdapter();
	const events = [];
	display.subscribe((event) => events.push(event));
	display.apply(supervisorText("plan"));
	display.apply(supervisorText("ning"));

	const deltas = events.filter((event) => event.kind === "message_delta");
	assert.equal(deltas.length, 2);
	assert.equal(deltas[0].messageId, deltas[1].messageId);
	assert.deepEqual(deltas[0].speaker, "supervisor");
	assert.equal(deltas[0].text, "plan");
	// message_start precedes the deltas exactly once.
	assert.equal(events.filter((event) => event.kind === "message_start").length, 1);
});

test("specialist messages are attributed and do not share the supervisor message id", () => {
	const display = createDisplayAdapter();
	const events = [];
	display.subscribe((event) => events.push(event));
	display.apply(supervisorText("supervisor"));
	display.apply({ type: "child_start", agent: "recon", index: 1 });
	display.apply({
		source: "child",
		agent: "recon",
		index: 1,
		event: {
			type: "message_update",
			message: { role: "assistant", content: [{ type: "text", text: "scanning" }] },
			assistantMessageEvent: { type: "text_delta", delta: "scanning" },
		},
	});

	const specialist = events.find((event) => event.kind === "message_delta" && event.speaker === "specialist");
	assert.deepEqual(specialist, {
		kind: "message_delta",
		speaker: "specialist",
		agent: "recon",
		index: 1,
		messageId: specialist.messageId,
		text: "scanning",
	});
	const supervisor = events.find((event) => event.kind === "message_delta" && event.speaker === "supervisor");
	assert.notEqual(supervisor.messageId, specialist.messageId);
});

test("thinking deltas stay separate from text deltas", () => {
	const display = createDisplayAdapter();
	const events = [];
	display.subscribe((event) => events.push(event));
	display.apply({
		source: "supervisor",
		event: {
			type: "message_update",
			message: { role: "assistant", content: [] },
			assistantMessageEvent: { type: "thinking_delta", delta: "considering" },
		},
	});
	const thinking = events.find((event) => event.kind === "message_delta");
	assert.deepEqual(thinking, {
		kind: "message_delta",
		speaker: "supervisor",
		messageId: thinking.messageId,
		thinking: "considering",
	});
});

test("tool calls and results are forwarded with their toolCallId", () => {
	const display = createDisplayAdapter();
	const events = [];
	display.subscribe((event) => events.push(event));
	display.apply({
		source: "supervisor",
		event: { type: "tool_execution_start", toolCallId: "t1", toolName: "skill", args: { name: "recon" } },
	});
	display.apply({
		source: "supervisor",
		event: {
			type: "tool_execution_end",
			toolCallId: "t1",
			toolName: "skill",
			result: { content: [{ type: "text", text: "instructions" }] },
			isError: false,
			durationMs: 7,
		},
	});
	const start = events.find((event) => event.kind === "tool_start");
	const end = events.find((event) => event.kind === "tool_end");
	assert.equal(start.toolCallId, "t1");
	assert.equal(start.toolName, "skill");
	assert.equal(end.toolCallId, "t1");
	assert.equal(end.resultText, "instructions");
	assert.equal(end.durationMs, 7);
});

test("transfer start and end are one transfer with the specialist objective", () => {
	const display = createDisplayAdapter();
	const events = [];
	display.subscribe((event) => events.push(event));
	display.apply({
		source: "supervisor",
		event: {
			type: "tool_execution_start",
			toolCallId: "xfer",
			toolName: "transfer_to_agent",
			args: { agent_name: "recon", objective: "scan 192.0.2.1", scope: ["192.0.2.1"] },
		},
	});
	display.apply({
		source: "supervisor",
		event: {
			type: "tool_execution_end",
			toolCallId: "xfer",
			toolName: "transfer_to_agent",
			result: { content: [{ type: "text", text: "port 80 open" }] },
			isError: false,
		},
	});
	assert.deepEqual(events[0], {
		kind: "transfer_start",
		speaker: "supervisor",
		agent: "recon",
		objective: "scan 192.0.2.1",
		scope: ["192.0.2.1"],
		knownFacts: [],
		constraints: [],
		expectedOutput: "",
	});
	assert.deepEqual(events[1], {
		kind: "transfer_end",
		speaker: "supervisor",
		agent: "recon",
		objective: "scan 192.0.2.1",
		reply: "port 80 open",
		isError: false,
	});
});

test("late subscribers receive the buffered events without duplicates", () => {
	const display = createDisplayAdapter();
	display.apply(supervisorText("a"));
	display.apply(supervisorText("b"));
	const first = [];
	display.subscribe((event) => first.push(event));
	const second = [];
	display.subscribe((event) => second.push(event));
	assert.deepEqual(
		first.map((event) => event.kind),
		second.map((event) => event.kind),
	);
	assert.equal(first.filter((event) => event.kind === "message_delta").length, 2);
});
