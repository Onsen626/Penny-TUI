// Drive one supervisor run: prompt, cancel, confirm process exit, and hand back a pure outcome.
import { createRunAudit } from "./run-audit.mjs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createSupervisorSession } from "../runtime/orchestrator.mjs";
import { DEFAULT_AGENT_MAX_TURNS } from "../runtime/session.mjs";
import { createDisplayAdapter } from "./supervisor-display.mjs";

export const CANCEL_TIMEOUT_MS = 10_000;

export function newRunId() {
	return `run-${randomUUID()}`;
}

export async function startSupervisorRun({
	objective,
	scope,
	model,
	modelRuntime,
	maxTransfers = Number.POSITIVE_INFINITY,
	maxTurns = DEFAULT_AGENT_MAX_TURNS,
	runId = newRunId(),
	root = fileURLToPath(new URL("../runtime/", import.meta.url)),
	cwd = process.cwd(),
	cancelTimeoutMs = CANCEL_TIMEOUT_MS,
	create = createSupervisorSession,
	now = Date.now,
}) {
	const startedAt = now();
	const audit = createRunAudit(now);
	const display = createDisplayAdapter();
	display.runStart({
		runId,
		objective,
		scope: [...scope],
		model: `${model.provider}/${model.id}`,
		startedAt,
		maxTurns,
		toolCallLimit: null,
		maxTransfers,
	});
	const listeners = new Set();
	const buffered = [];
	const attached = [];
	const emit = (update) => {
		buffered.push(update);
		if (buffered.length > 500) buffered.shift();
		display.apply(update);
		for (const listener of listeners) listener(update);
	};
	function listen(session, label, source) {
		if (!session.subscribe) return;
		const observe = audit.observe(label, session.autoCompactionEnabled);
		attached.push(session.subscribe((event) => {
			observe(event);
			emit({ ...source, event });
		}));
	}
	const orchestration = await create({
		scope,
		objective,
		model,
		modelRuntime,
		maxTransfers,
		maxTurns,
		runId,
		root,
		cwd,
		onChildSession: ({ agent, index, session }) => {
			emit({ type: "child_start", agent, index });
			listen(session, `${agent}#${index}`, { source: "child", agent, index });
		},
	});
	listen(orchestration.session, "supervisor", { source: "supervisor" });
	let status = "running";
	let cancelPromise;
	let cancelError;
	const prompt = orchestration.session.prompt(objective, { expandPromptTemplates: false }).then(
		() => undefined,
		(error) => error,
	);

	const cancel = () =>
		(cancelPromise ??= (async () => {
			status = "cancelling";
			emit({ type: "status", status });
			try {
				await orchestration.abort();
			} catch (error) {
				cancelError = error;
			}
			await prompt;
			const exited = cancelError ? false : await orchestration.waitForProcessesExit(cancelTimeoutMs);
			status = !cancelError && exited ? "cancelled" : "stop_failed";
			emit({ type: "status", status });
			return status;
		})());

	const steer = async (text) => {
		const trimmed = String(text ?? "").trim();
		if (status !== "running") return { ok: false, reason: status };
		if (!trimmed) return { ok: false, reason: "empty instruction" };
		const options = { expandPromptTemplates: false };
		if (orchestration.session.isStreaming) options.streamingBehavior = "steer";
		await orchestration.session.prompt(trimmed, options);
		emit({ type: "user_steer", text: trimmed });
		return { ok: true };
	};

	const result = (async () => {
		const error = await prompt;
		if (cancelPromise) await cancelPromise;
		const endedAt = now();
		const deliverable = orchestration.getDeliverable();
		const transfers = orchestration.transfers.map(
			({
				agent,
				task,
				objective,
				scope,
				known_facts,
				constraints,
				expected_output,
				reply,
				executionIds,
				cancelled,
			}) => ({
				agent,
				task,
				objective: objective ?? task,
				scope: scope ?? [],
				known_facts: known_facts ?? [],
				constraints: constraints ?? [],
				expected_output: expected_output ?? "",
				reply: reply ?? "",
				executionIds: [...executionIds],
				...(cancelled ? { cancelled: true } : {}),
			}),
		);
		const executions = [...orchestration.executions];
		const usage = audit.usage();
		const lastText = orchestration.session.getLastAssistantText() ?? "";
		for (const off of attached) off();
		attached.length = 0;
		orchestration.dispose();

		const cancelled = Boolean(cancelPromise);
		const failed = Boolean(error) && !cancelled;
		return {
			runId,
			objective,
			scope,
			model: `${model.provider}/${model.id}`,
			maxTransfers,
			maxTurns,
			toolCallLimit: null,
			startedAt,
			endedAt,
			timeline: audit.timeline,
			compaction: audit.compaction,
			// A failed cleanup is recorded as a failure; `run.status` keeps "stop_failed" for the UI.
			status: cancelled ? (status === "cancelled" ? "cancelled" : "failed") : failed ? "failed" : "completed",
			endReason: cancelled
				? status === "cancelled"
					? "cancelled"
					: "stop_failed"
				: failed
					? "error"
					: deliverable
						? "delivered"
						: "no_deliverable",
			deliverable,
			lastText,
			transfers,
			executions,
			usage,
			error: cancelError?.message ?? (failed ? error?.message : undefined),
		};
	})();

	return {
		runId,
		objective,
		scope,
		maxTransfers,
		maxTurns,
		toolCallLimit: null,
		startedAt,
		get status() {
			return status;
		},
		get transfers() {
			return orchestration.transfers;
		},
		get transfersUsed() {
			return orchestration.transfersUsed ?? orchestration.transfers.length;
		},
		get liveProcesses() {
			return orchestration.processes.size;
		},
		subscribe(listener) {
			for (const update of buffered) listener(update);
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		/** Normalized display events for the TUI renderer (speaker attribution kept). */
		display: {
			subscribe: (listener) => display.subscribe(listener),
		},
		cancel,
		steer,
		result,
	};
}
