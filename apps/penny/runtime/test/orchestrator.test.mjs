// Penny-TUI: the supervisor routes work to specialists and never runs their tools itself.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createSupervisorSession, runSupervisor } from "../orchestrator.mjs";
import { fixture, shellTool, skillFiles } from "./support.mjs";

async function model() {
	const modelRuntime = await ModelRuntime.create({
		credentials: new InMemoryCredentialStore(),
		modelsStore: new InMemoryModelsStore(),
		modelsPath: null,
		allowModelNetwork: false,
	});
	const faux = fauxProvider();
	modelRuntime.registerNativeProvider(faux.provider);
	await modelRuntime.refresh({ allowNetwork: false });
	return { modelRuntime, faux, model: faux.getModel() };
}

const roles = {
	recon: { prompt: "Recon role.", tools: ["echoer"] },
	validation: { prompt: "Validation role.", tools: ["echoer"] },
};

async function scaffold(t) {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles(),
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/orchestrator-supervisor.md"), "# Supervisor\n\nDelegate to specialists.\n");
	const runtime = await model();
	return { root, runtime };
}

async function open(t, { scope = ["192.0.2.1"], maxTransfers, runId, objective } = {}) {
	const { root, runtime } = await scaffold(t);
	const orchestration = await createSupervisorSession({
		scope,
		objective,
		maxTransfers,
		runId,
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	t.after(() => orchestration.dispose());
	return { ...orchestration, root, faux: runtime.faux };
}

test("the supervisor declares its own tools plus the orchestration tools", async (t) => {
	const { session } = await open(t);
	assert.deepEqual(session.getActiveToolNames().sort(), ["exit", "skill", "tool_search", "transfer_to_agent"]);
	assert.deepEqual(
		session.getAllTools().filter((tool) => tool.exposure === "deferred").map((tool) => tool.name),
		[],
	);
	const prompt = session.systemPrompt;
	assert.match(prompt, /^# Supervisor/);
	assert.match(prompt, /Available specialists:/);
	assert.match(prompt, /- recon: Recon role\./);
	assert.match(prompt, /- validation: Validation role\./);
	assert.match(prompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.match(prompt, /<name>demo<\/name>/);
	assert.match(prompt, /只要任务涉及实际目标资产/);
});

test("the supervisor cannot run specialist tools directly", async (t) => {
	const { session, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf direct" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Done."),
		],
	});
	await session.prompt("Check it yourself.");
	const echo = session.messages.findLast((message) => message.role === "toolResult" && message.toolName === "echoer");
	assert.equal(echo?.isError, true);
	assert.match(echo.content[0].text, /Tool echoer not found|not allowed|unknown tool/i);
});

test("each specialist's receipts are prefixed and collected per transfer", async (t) => {
	const { session, transfers, faux } = await open(t, { runId: "run-1" });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Run echoer", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "validation", objective: "Run echoer too", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf recon" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("recon done"),
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf validation" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("validation done"),
		],
	});
	await session.prompt("Route it.");
	assert.deepEqual(
		transfers.map((transfer) => transfer.executionIds),
		[["run-1/recon#1:echoer:1"], ["run-1/validation#2:echoer:1"]],
	);
	const receipts = transfers.map(
		(transfer) =>
			transfer.session.messages.findLast(
				(message) => message.role === "toolResult" && message.toolName === "echoer",
			).content[0].text,
	);
	assert.match(receipts[0], /run-1\/recon#1:echoer:1/);
	assert.match(receipts[1], /run-1\/validation#2:echoer:1/);
	assert.notEqual(receipts[0], receipts[1]);
});

test("a supervisor run aggregates the receipts of every session", async (t) => {
	const { root, runtime } = await scaffold(t);
	script(runtime.faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Run echoer", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(fauxToolCall("exit", { final_result: "done" }), { stopReason: "toolUse" }),
		],
		child: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf recon" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("recon done"),
		],
	});
	const result = await runSupervisor({
		scope: ["192.0.2.1"],
		objective: "Check it",
		runId: "run-1",
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	assert.deepEqual(result.executionIds, ["run-1/recon#1:echoer:1"]);
	assert.deepEqual(
		result.transfers.map((transfer) => transfer.executionIds),
		[["run-1/recon#1:echoer:1"]],
	);
	assert.equal(result.deliverable, "done");
});

// One faux provider drives both sides; the system prompt tells them apart.
function script(faux, { parent = [], child = [] }) {
	const queues = { parent: [...parent], child: [...child] };
	const step = (context) => {
		const side = JSON.stringify(context.messages).includes("Available specialists:") ? "parent" : "child";
		const next = queues[side].shift();
		assert.ok(next, `no scripted ${side} response left`);
		return next;
	};
	faux.setResponses(Array.from({ length: 8 }, () => step));
}

test("transferring runs the specialist in its own session and returns its reply", async (t) => {
	const { session, transfers, faux } = await open(t, { objective: "Top-level objective" });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Scan 192.0.2.1 ports", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [fauxAssistantMessage("Recon done: 22 open")],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, false);
	assert.match(result.content[0].text, /Recon done: 22 open/);
	assert.equal(transfers.length, 1);
	assert.deepEqual(
		{
			agent: transfers[0].agent,
			task: transfers[0].task,
			objective: transfers[0].objective,
			scope: transfers[0].scope,
			known_facts: transfers[0].known_facts,
			constraints: transfers[0].constraints,
			expected_output: transfers[0].expected_output,
			reply: transfers[0].reply,
		},
		{
			agent: "recon",
			task: "Scan 192.0.2.1 ports",
			objective: "Scan 192.0.2.1 ports",
			scope: ["192.0.2.1"],
			known_facts: [],
			constraints: [],
			expected_output: "Evidence-backed reply",
			reply: "Recon done: 22 open",
		},
	);
	const child = transfers[0].session;
	assert.deepEqual(child.getActiveToolNames().sort(), ["skill", "tool_search"]);
	assert.deepEqual(
		child.getAllTools().filter((tool) => tool.exposure === "deferred").map((tool) => tool.name),
		["echoer"],
	);
	assert.equal(
		child.getAllTools().some((tool) => tool.name === "transfer_to_agent" || tool.name === "exit"),
		false,
	);
	assert.match(child.systemPrompt, /^Recon role\./);
	assert.match(child.systemPrompt, /Original user task:\nTop-level objective/);
	assert.equal(child.systemPrompt.includes("Available specialists:"), false);
	assert.equal(child.systemPrompt.includes("# Supervisor"), false);
	assert.match(child.systemPrompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	const transcript = JSON.stringify(child.messages);
	assert.ok(transcript.includes("Scan 192.0.2.1 ports"));
	assert.equal(transcript.includes("Route the port scan."), false);
});

test("an unknown specialist is refused without starting a session", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "ghost", objective: "Scan 192.0.2.1 ports", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /unknown specialist: ghost/);
	assert.equal(transfers.length, 0);
});

test("a minimal handoff defaults its optional fields", async (t) => {
	const { session, transfers, faux } = await open(t, { scope: ["192.0.2.1", "192.0.2.2"] });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Scan 192.0.2.1 ports",
					expected_output: "Evidence-backed reply",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [fauxAssistantMessage("Recon done")],
	});
	await session.prompt("Route it.");
	assert.equal(transfers.length, 1);
	assert.deepEqual(transfers[0].scope, ["192.0.2.1", "192.0.2.2"]);
	assert.deepEqual(transfers[0].known_facts, []);
	assert.deepEqual(transfers[0].constraints, []);
});

test("a specialist receives only its handoff scope", async (t) => {
	const { session, transfers, faux } = await open(t, { scope: ["192.0.2.1", "192.0.2.2"] });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Scan 192.0.2.1 ports",
					scope: ["192.0.2.1"],
					expected_output: "Evidence-backed reply",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [fauxAssistantMessage("Recon done")],
	});
	await session.prompt("Route it.");
	assert.equal(transfers.length, 1);
	assert.match(transfers[0].session.systemPrompt, /192\.0\.2\.1/);
	assert.doesNotMatch(transfers[0].session.systemPrompt, /192\.0\.2\.2/);
});

test("an empty handoff is refused", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "   ", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /handoff needs an objective/);
	assert.equal(transfers.length, 0);
});

test("a handoff outside the supervisor scope is refused", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Scan a target",
					scope: ["192.0.2.99"],
					known_facts: [],
					constraints: [],
					expected_output: "Evidence-backed reply",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /handoff scope must list targets inside the supervisor scope/);
	assert.equal(transfers.length, 0);
});

test("an empty supervisor scope accepts a handoff with any target", async (t) => {
	const { session, transfers, faux } = await open(t, { scope: [] });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Scan a target",
					scope: ["192.0.2.99"],
					known_facts: [],
					constraints: [],
					expected_output: "Evidence-backed reply",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf ok" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("recon done"),
		],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, false, result.content[0].text);
	assert.equal(transfers.length, 1);
	assert.equal(session.systemPrompt.includes("Authorized scope"), false);
});

test("a handoff without expected_output is refused", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Scan a target",
					scope: ["192.0.2.1"],
					known_facts: [],
					constraints: [],
					expected_output: "  ",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
	});
	await session.prompt("Route the port scan.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "transfer_to_agent");
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /handoff needs an expected_output/);
	assert.equal(transfers.length, 0);
});

test("exit records the deliverable and stops the run", async (t) => {
	const { session, faux, getDeliverable } = await open(t);
	// Only one scripted parent response: a second model call fails the test.
	script(faux, {
		parent: [
			fauxAssistantMessage(fauxToolCall("exit", { final_result: "Verified: only 22/tcp open." }), {
				stopReason: "toolUse",
			}),
		],
	});
	await session.prompt("Deliver the result.");
	assert.equal(getDeliverable(), "Verified: only 22/tcp open.");
	const result = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(result?.toolName, "exit");
	assert.equal(result.isError, false);
	assert.equal(session.messages.filter((message) => message.role === "assistant").length, 1);
});

test("a supervisor without an orchestrator prompt is refused", async (t) => {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles(),
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	const runtime = await model();
	await assert.rejects(
		createSupervisorSession({
			scope: ["192.0.2.1"],
			root,
			cwd: root,
			model: runtime.model,
			modelRuntime: runtime.modelRuntime,
		}),
		/prompts\/orchestrator-supervisor\.md: missing system prompt/,
	);
});

test("a specialist cannot delegate", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Scan 192.0.2.1 ports", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "validation", objective: "Nested handoff", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Recon done: 22 open"),
		],
	});
	await session.prompt("Route the port scan.");
	assert.equal(transfers.length, 1);
	const child = transfers[0].session;
	const childResult = child.messages.findLast((message) => message.role === "toolResult");
	assert.equal(childResult?.toolName, "transfer_to_agent");
	assert.equal(childResult.isError, true);
	assert.match(childResult.content[0].text, /Tool transfer_to_agent not found/);
});

test("sequential transfers record every specialist and keep their sessions apart", async (t) => {
	const { session, transfers, faux } = await open(t);
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Scan 192.0.2.1 ports", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "validation", objective: "Verify 22/tcp banner", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [fauxAssistantMessage("Recon done: 22 open"), fauxAssistantMessage("Banner: OpenSSH 9")],
	});
	await session.prompt("Route the work.");
	assert.deepEqual(
		transfers.map((transfer) => [transfer.agent, transfer.task, transfer.reply]),
		[
			["recon", "Scan 192.0.2.1 ports", "Recon done: 22 open"],
			["validation", "Verify 22/tcp banner", "Banner: OpenSSH 9"],
		],
	);
	assert.notEqual(transfers[0].session, transfers[1].session);
	assert.equal(JSON.stringify(transfers[0].session.messages).includes("Verify 22/tcp banner"), false);
});

test("the catalogue says what each specialist does", async (t) => {
	const { session } = await open(t);
	assert.match(session.systemPrompt, /- recon: Recon role\./);
	assert.match(session.systemPrompt, /- validation: Validation role\./);
});

test("transfers stop at the configured budget", async (t) => {
	const { session, transfers, faux } = await open(t, { maxTransfers: 1 });
	script(faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "First handoff", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "validation", objective: "Second handoff", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("Summarized."),
		],
		child: [fauxAssistantMessage("First done")],
	});
	await session.prompt("Route the work.");
	const results = session.messages.filter(
		(message) => message.role === "toolResult" && message.toolName === "transfer_to_agent",
	);
	assert.equal(results.length, 2);
	assert.equal(results[0].isError, false);
	assert.equal(results[1].isError, true);
	assert.match(results[1].content[0].text, /transfer budget reached \(1\)/);
	assert.equal(transfers.length, 1);
});

test("the shipped supervisor prompt lists the real specialists", async (t) => {
	const runtime = await model();
	const root = join(import.meta.dirname, "..");
	const orchestration = await createSupervisorSession({
		scope: ["192.0.2.1"],
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	t.after(() => orchestration.dispose());
	const prompt = orchestration.session.systemPrompt;
	assert.match(prompt, /Available specialists:/);
	for (const role of ["recon", "vulnerability-triage", "reporting-remediation"])
		assert.match(prompt, new RegExp(`- ${role}:`));
	assert.match(prompt, /transfer_to_agent/);
	assert.match(prompt, /exit/);
	assert.match(prompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.doesNotMatch(prompt, /简单查询、单步工具调用/);
	assert.doesNotMatch(prompt, /亲自执行：仅在/);
});

test("a supervisor run returns the deliverable and its transfers", async (t) => {
	const { root, runtime } = await scaffold(t);
	script(runtime.faux, {
		parent: [
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Scan 192.0.2.1 ports", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(fauxToolCall("exit", { final_result: "Only 22/tcp open." }), { stopReason: "toolUse" }),
		],
		child: [fauxAssistantMessage("Recon done: 22 open")],
	});
	const result = await runSupervisor({
		scope: ["192.0.2.1"],
		objective: "Find the open ports",
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	assert.equal(result.deliverable, "Only 22/tcp open.");
	assert.deepEqual(
		result.transfers.map((transfer) => [transfer.agent, transfer.task, transfer.reply]),
		[["recon", "Scan 192.0.2.1 ports", "Recon done: 22 open"]],
	);
});

test("a run that never calls exit has no deliverable", async (t) => {
	const { root, runtime } = await scaffold(t);
	script(runtime.faux, { parent: [fauxAssistantMessage("I stopped without a deliverable.")] });
	const result = await runSupervisor({
		scope: ["192.0.2.1"],
		objective: "Find the open ports",
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	assert.equal(result.deliverable, undefined);
	assert.deepEqual(result.transfers, []);
});
