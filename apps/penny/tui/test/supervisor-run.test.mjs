import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall, InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { fixture, shellTool } from "../../runtime/test/support.mjs";
import { createSupervisorSession } from "../../runtime/orchestrator.mjs";
import { startSupervisorRun } from "../supervisor-run.mjs";

const runtimeRoot = fileURLToPath(new URL("../../runtime/", import.meta.url));
const roles = { recon: { prompt: "Recon role.", tools: ["echoer"] } };

async function fauxRuntime(t) {
	const modelRuntime = await ModelRuntime.create({
		credentials: new InMemoryCredentialStore(),
		modelsStore: new InMemoryModelsStore(),
		modelsPath: null,
		allowModelNetwork: false,
	});
	const faux = fauxProvider({ models: [{ id: "alpha" }, { id: "beta" }] });
	modelRuntime.registerNativeProvider(faux.provider);
	await modelRuntime.refresh({ allowNetwork: false });
	t.after(() => modelRuntime.unregisterProvider(faux.provider.id));
	return { modelRuntime, faux, alpha: faux.getModel("alpha"), beta: faux.getModel("beta") };
}

test("the run uses the model the user selected, not another one", async (t) => {
	const { modelRuntime, faux, alpha, beta } = await fauxRuntime(t);
	const calls = [];
	faux.setResponses(
		Array.from({ length: 10 }, () => (_context, _options, _state, requestModel) => {
			calls.push(requestModel.id);
			return fauxAssistantMessage(`reply:${requestModel.id}`);
		}),
	);

	for (const model of [alpha, beta]) {
		const run = await startSupervisorRun({
			objective: "say hello",
			scope: ["192.0.2.1"],
			model,
			modelRuntime,
			root: runtimeRoot,
			cwd: runtimeRoot,
		});
		const outcome = await run.result;
		assert.equal(outcome.model, `faux/${model.id}`);
		assert.equal(outcome.lastText, `reply:${model.id}`);
		assert.equal(outcome.status, "completed");
		assert.equal(outcome.endReason, "no_deliverable");
	}
	assert.deepEqual(calls, ["alpha", "beta"]);
});

test("a run has no delegation count limit and gives each agent 3000 turns", async () => {
	const makeOrchestration = () => ({
		session: {
			prompt: async () => undefined,
			getLastAssistantText: () => "",
			dispose() {},
		},
		transfers: [],
		executions: [],
		processes: { size: 0 },
		async abort() {},
		async waitForProcessesExit() {
			return true;
		},
		getDeliverable: () => undefined,
		dispose() {},
	});
	const received = [];
	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: { provider: "faux", id: "alpha" },
		modelRuntime: {},
		create: async (options) => {
			received.push(options);
			return makeOrchestration();
		},
	});
	assert.equal(run.maxTransfers, Infinity);
	assert.equal(run.maxTurns, 3000);
	assert.equal(run.toolCallLimit, null);
	assert.equal(received[0].maxTransfers, Infinity);
	assert.equal(received[0].maxTurns, 3000);
	await run.result;
});

test("cancel waits for the specialist tool process before reporting cancellation", async (t) => {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/orchestrator-supervisor.md"), "# Supervisor\n\nDelegate.\n");
	const { modelRuntime, faux, alpha } = await fauxRuntime(t);
	const queues = {
		parent: [
			fauxAssistantMessage(fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Run slow tool", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }), {
				stopReason: "toolUse",
			}),
		],
		child: [
			fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(fauxToolCall("echoer", { script: "sleep 5" }), { stopReason: "toolUse" }),
		],
	};
	faux.setResponses(
		Array.from({ length: 12 }, () => (context) => {
			const side = JSON.stringify(context.messages).includes("Available specialists:") ? "parent" : "child";
			const next = queues[side].shift();
			assert.ok(next, `no scripted ${side} response left`);
			return next;
		}),
	);

	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: alpha,
		modelRuntime,
		root,
		cwd: root,
	});
	const started = Date.now();
	while (run.liveProcesses === 0) {
		if (Date.now() - started > 4000) throw new Error("the test process never started");
		await new Promise((resolve) => setTimeout(resolve, 10));
	}
	assert.equal(run.transfersUsed, 1);
	const status = await run.cancel();
	const outcome = await run.result;
	assert.equal(status, "cancelled");
	assert.equal(outcome.status, "cancelled");
	assert.equal(outcome.endReason, "cancelled");
	assert.equal(run.liveProcesses, 0);
	assert.equal(outcome.transfers.length, 1);
	assert.equal(outcome.transfers[0].cancelled, true);
	assert.ok(Date.now() - started < 4000, "cancellation must not wait for the full sleep");
});

test("the TUI supervisor run cannot execute a specialist tool in the main session", async (t) => {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/orchestrator-supervisor.md"), "# Supervisor\n\nDelegate.\n");
	const { modelRuntime, faux, alpha } = await fauxRuntime(t);
	const queues = {
		parent: [
			fauxAssistantMessage(fauxToolCall("echoer", { script: "printf direct" }), { stopReason: "toolUse" }),
			fauxAssistantMessage(
				fauxToolCall("transfer_to_agent", {
					agent_name: "recon",
					objective: "Run echoer",
					expected_output: "Evidence-backed reply",
				}),
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage(fauxToolCall("exit", { final_result: "done" }), { stopReason: "toolUse" }),
		],
		child: [fauxAssistantMessage("child done")],
	};
	faux.setResponses(
		Array.from({ length: 10 }, () => (context) => {
			const side = JSON.stringify(context.messages).includes("Available specialists:") ? "parent" : "child";
			const next = queues[side].shift();
			assert.ok(next, `no scripted ${side} response left`);
			return next;
		}),
	);

	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: alpha,
		modelRuntime,
		root,
		cwd: root,
	});
	const outcome = await run.result;
	assert.equal(outcome.status, "completed");
	assert.equal(outcome.endReason, "delivered");
	assert.equal(outcome.transfers.length, 1);
	assert.equal(
		outcome.executions.some((id) => id.includes("/main:echoer")),
		false,
	);
});

test("repeated cancel keeps one attempt and records stop_failed when processes do not exit", async () => {
	let release;
	const orchestration = {
		session: {
			prompt: () =>
				new Promise((resolve) => {
					release = resolve;
				}),
			getLastAssistantText: () => "",
			dispose() {},
		},
		transfers: [],
		executions: [],
		processes: { size: 0 },
		async abort() {
			release?.();
		},
		async waitForProcessesExit() {
			return false;
		},
		getDeliverable: () => undefined,
		dispose() {},
	};
	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: { provider: "faux", id: "alpha" },
		modelRuntime: {},
		create: async () => orchestration,
	});
	const first = run.cancel();
	const second = run.cancel();
	assert.equal(first, second);
	assert.equal(await first, "stop_failed");
	const outcome = await run.result;
	assert.equal(outcome.status, "failed");
	assert.equal(outcome.endReason, "stop_failed");
});

test("subscribers receive the supervisor and specialist streams", async (t) => {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { supervisor: JSON.stringify({ version: "1.0.0", roles }) },
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/orchestrator-supervisor.md"), "# Supervisor\n\nDelegate.\n");
	const { modelRuntime, faux, alpha } = await fauxRuntime(t);
	const queues = {
		parent: [
			fauxAssistantMessage(
				[
					fauxText("planning"),
					fauxToolCall("transfer_to_agent", { agent_name: "recon", objective: "Say hello", scope: ["192.0.2.1"], known_facts: [], constraints: [], expected_output: "Evidence-backed reply" }),
				],
				{ stopReason: "toolUse" },
			),
			fauxAssistantMessage("done"),
		],
		child: [fauxAssistantMessage("child says hello")],
	};
	faux.setResponses(
		Array.from({ length: 12 }, () => (context) => {
			const side = JSON.stringify(context.messages).includes("Available specialists:") ? "parent" : "child";
			const next = queues[side].shift();
			assert.ok(next, `no scripted ${side} response left`);
			return next;
		}),
	);

	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: alpha,
		modelRuntime,
		root,
		cwd: root,
	});
	const updates = [];
	const off = run.subscribe((update) => updates.push(update));
	const outcome = await run.result;
	off();

	assert.equal(outcome.status, "completed");
	assert.ok(
		updates.some(
			(update) =>
				update.source === "supervisor" &&
				update.event.type === "message_update" &&
				messageText(update.event.message).includes("planning"),
		),
	);
	assert.ok(updates.some((update) => update.type === "child_start" && update.agent === "recon"));
	assert.ok(
		updates.some(
			(update) =>
				update.source === "child" &&
				update.agent === "recon" &&
				messageText(update.event.message ?? {}).includes("child says hello"),
		),
	);
});

function messageText(message) {
	if (!Array.isArray(message?.content)) return "";
	return message.content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("");
}

test("steer forwards an instruction to a streaming supervisor", async () => {
	const prompts = [];
	const orchestration = {
		session: {
			isStreaming: true,
			prompt: async (text, options) => {
				prompts.push({ text, options });
			},
			getLastAssistantText: () => "",
			dispose() {},
		},
		transfers: [],
		executions: [],
		processes: { size: 0 },
		async abort() {},
		async waitForProcessesExit() {
			return true;
		},
		getDeliverable: () => undefined,
		dispose() {},
	};
	const run = await startSupervisorRun({
		objective: "route it",
		scope: ["192.0.2.1"],
		model: { provider: "faux", id: "alpha" },
		modelRuntime: {},
		create: async () => orchestration,
	});
	const result = await run.steer("focus on the gateway");
	assert.deepEqual(result, { ok: true });
	assert.deepEqual(prompts[1], {
		text: "focus on the gateway",
		options: { expandPromptTemplates: false, streamingBehavior: "steer" },
	});
	await run.result;
});

test("an in-memory session actually emits a successful automatic compaction above threshold", async (t) => {
	const { modelRuntime, faux, alpha } = await fauxRuntime(t);
	faux.setResponses(Array.from({ length: 6 }, () => fauxAssistantMessage("Offline summary.")));
	const run = await startSupervisorRun({
		modelRuntime, model: alpha, root: runtimeRoot, cwd: runtimeRoot,
		scope: ["offline"], objective: "Review these sample notes. " + "note ".repeat(46000),
		create: async (options) => {
			const host = await createSupervisorSession(options);
			await host.session.prompt("Earlier notes. " + "note ".repeat(46000));
			return host;
		},
	});
	const out = await run.result;
	assert.equal(out.compaction[0].enabled, true);
	assert.equal(out.compaction[0].succeeded, 1, JSON.stringify([alpha.contextWindow,out.usage,out.timeline,out.error]));
	const compact = out.timeline.find(row => row.name === "自动压缩：threshold");
	assert.ok(compact.tokensBefore > alpha.contextWindow - 16384);
	assert.ok(compact.estimatedTokensAfter < compact.tokensBefore);
	assert.ok(compact.summaryUsage.totalTokens > 0);
	assert.ok(out.usage[0].totalTokens > 110000);
});

test("the run exposes normalized display events from the start", async () => {
	const sessionListeners = [];
	const childListeners = [];
	const child = {
		prompt: async () => undefined,
		getLastAssistantText: () => "child reply",
		dispose() {},
		subscribe(listener) {
			childListeners.push(listener);
			return () => {};
		},
	};
	const session = {
		prompt: async () => {
			for (const listener of sessionListeners)
				listener({
					type: "message_update",
					message: { role: "assistant", content: [] },
					assistantMessageEvent: { type: "text_delta", delta: "plan" },
				});
			for (const listener of sessionListeners)
				listener({
					type: "tool_execution_start",
					toolCallId: "xfer",
					toolName: "transfer_to_agent",
					args: { agent_name: "recon", objective: "scan", scope: ["192.0.2.1"] },
				});
			for (const listener of childListeners)
				listener({ type: "tool_execution_start", toolCallId: "c1", toolName: "echo", args: {} });
			for (const listener of sessionListeners)
				listener({
					type: "tool_execution_end",
					toolCallId: "xfer",
					toolName: "transfer_to_agent",
					result: { content: [{ type: "text", text: "open" }] },
					isError: false,
				});
		},
		getLastAssistantText: () => "",
		dispose() {},
		subscribe(listener) {
			sessionListeners.push(listener);
			return () => {};
		},
	};
	const run = await startSupervisorRun({
		objective: "inspect",
		scope: ["192.0.2.1"],
		model: { provider: "faux", id: "alpha" },
		modelRuntime: {},
		create: async ({ onChildSession }) => {
			onChildSession({ agent: "recon", index: 1, session: child });
			return {
				session,
				transfers: [],
				executions: [],
				processes: { size: 0 },
				async abort() {},
				async waitForProcessesExit() {
					return true;
				},
				getDeliverable: () => undefined,
				dispose() {},
			};
		},
	});

	const events = [];
	run.display.subscribe((event) => events.push(event));
	await run.result;
	assert.equal(events[0].kind, "run_start");
	assert.equal(events[0].runId, run.runId);
	assert.ok(events.some((e) => e.kind === "message_delta" && e.speaker === "supervisor" && e.text === "plan"));
	assert.ok(events.some((e) => e.kind === "transfer_start" && e.agent === "recon"));
	assert.ok(events.some((e) => e.kind === "tool_start" && e.speaker === "specialist" && e.agent === "recon"));
	assert.ok(events.some((e) => e.kind === "transfer_end" && e.reply === "open"));
});
