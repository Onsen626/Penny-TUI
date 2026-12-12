// Penny-TUI: cancellation reaches specialists and their tool processes; failed children are still cleaned.
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createSupervisorSession } from "../orchestrator.mjs";
import { fixture, shellTool } from "./support.mjs";

const roles = {
	recon: { prompt: "Recon role.", tools: ["echoer"] },
};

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

async function scaffold(t, options = {}) {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/orchestrator-supervisor.md"), "# Supervisor\n\nDelegate.\n");
	const runtime = await model();
	const orchestration = await createSupervisorSession({
		scope: ["192.0.2.1"],
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
		...options,
	});
	t.after(() => orchestration.dispose());
	return { orchestration, faux: runtime.faux, root };
}

function script(faux, { parent = [], child = [] }) {
	const queues = { parent: [...parent], child: [...child] };
	const step = (context) => {
		const side = JSON.stringify(context.messages).includes("Available specialists:") ? "parent" : "child";
		const next = queues[side].shift();
		assert.ok(next, `no scripted ${side} response left`);
		return next;
	};
	faux.setResponses(Array.from({ length: 12 }, () => step));
}

async function until(check, timeoutMs = 4000) {
	const started = Date.now();
	while (!check()) {
		if (Date.now() - started > timeoutMs) throw new Error("condition not reached");
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
}

test("abort stops the specialist and its running tool process", async (t) => {
	const { orchestration, faux } = await scaffold(t);
	script(faux, {
		parent: [fauxAssistantMessage(fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Run a slow tool", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }), { stopReason: "toolUse" })],
		child: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "sleep 5" }), { stopReason: "toolUse" }),
		],
	});
	const running = orchestration.session.prompt("Route it.", { expandPromptTemplates: false }).catch((error) => error);
	await until(() => orchestration.processes.size > 0);
	const started = Date.now();
	await orchestration.abort();
	await running;
	assert.equal(orchestration.processes.size, 0);
	assert.ok(Date.now() - started < 4000, "the tool process should be killed, not awaited");
	assert.equal(orchestration.transfers.length, 1);
	assert.equal(orchestration.transfers[0].cancelled, true);
});

test("a child whose prompt throws is recorded and disposed", async (t) => {
	const disposed = [];
	const { orchestration, faux } = await scaffold(t, {
		createSession: async () => ({
			prompt: async () => {
				throw new Error("child exploded");
			},
			getLastAssistantText: () => "",
			dispose: () => disposed.push("child"),
		}),
	});
	script(faux, {
		parent: [
			fauxAssistantMessage(fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Fail", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Gave up."),
		],
	});
	await orchestration.session.prompt("Route it.", { expandPromptTemplates: false });
	assert.equal(orchestration.transfers.length, 1);
	assert.equal(orchestration.transfers[0].reply, "");
	const result = orchestration.session.messages.findLast(
		(message) => message.role === "toolResult" && message.toolName === "transfer_to_agent",
	);
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /specialist failed: child exploded/);
	orchestration.dispose();
	assert.deepEqual(disposed, ["child"]);
});

test("a zero transfer budget refuses the first handoff without creating a child", async (t) => {
	const { orchestration, faux } = await scaffold(t, { maxTransfers: 0 });
	script(faux, {
		parent: [
			fauxAssistantMessage(fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Try", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }), { stopReason: "toolUse" }),
			fauxAssistantMessage("Done."),
		],
	});
	await orchestration.session.prompt("Route it.", { expandPromptTemplates: false });
	assert.equal(orchestration.transfers.length, 0);
	assert.equal(orchestration.children.length, 0);
	const result = orchestration.session.messages.findLast(
		(message) => message.role === "toolResult" && message.toolName === "transfer_to_agent",
	);
	assert.equal(result.isError, true);
	assert.match(result.content[0].text, /transfer budget reached \(0\)/);
});
