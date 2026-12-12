// Drive one supervisor run: prompt, cancel, confirm process exit, and hand back a pure outcome.
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createSupervisorSession } from "../runtime/orchestrator.mjs";

export const DEFAULT_MAX_TRANSFERS = 4;
export const MAX_TRANSFERS_LIMIT = 12;
export const CANCEL_TIMEOUT_MS = 10_000;

export function newRunId() {
	return `run-${randomUUID()}`;
}

export async function startSupervisorRun({
	objective,
	scope,
	model,
	modelRuntime,
	maxTransfers = DEFAULT_MAX_TRANSFERS,
	runId = newRunId(),
	root = fileURLToPath(new URL("../runtime/", import.meta.url)),
	cwd = process.cwd(),
	cancelTimeoutMs = CANCEL_TIMEOUT_MS,
	create = createSupervisorSession,
}) {
	const startedAt = Date.now();
	const listeners = new Set();
	const buffered = [];
	const attached = [];
	const emit = (update) => {
		buffered.push(update);
		if (buffered.length > 500) buffered.shift();
		for (const listener of listeners) listener(update);
	};
	const orchestration = await create({
		scope,
		objective,
		model,
		modelRuntime,
		maxTransfers,
		runId,
		root,
		cwd,
		onChildSession: ({ agent, index, session }) => {
			emit({ type: "child_start", agent, index });
			if (session.subscribe) attached.push(session.subscribe((event) => emit({ source: "child", agent, index, event })));
		},
	});
	if (orchestration.session.subscribe)
		attached.push(orchestration.session.subscribe((event) => emit({ source: "supervisor", event })));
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
			try {
				await orchestration.abort();
			} catch (error) {
				cancelError = error;
			}
			await prompt;
			const exited = cancelError ? false : await orchestration.waitForProcessesExit(cancelTimeoutMs);
			status = !cancelError && exited ? "cancelled" : "stop_failed";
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
		const endedAt = Date.now();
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
		const usage = collectUsage(orchestration);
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
			startedAt,
			endedAt,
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
		startedAt,
		get status() {
			return status;
		},
		get transfers() {
			return orchestration.transfers;
		},
		get liveProcesses() {
			return orchestration.processes.size;
		},
		subscribe(listener) {
			for (const update of buffered) listener(update);
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		cancel,
		steer,
		result,
	};
}

function collectUsage({ session, transfers }) {
	const totals = new Map();
	for (const item of [session, ...transfers.map((transfer) => transfer.session)]) {
		for (const message of item?.messages ?? []) {
			if (message.role !== "assistant" || !message.usage) continue;
			const key = `${message.provider}/${message.model}`;
			const entry = totals.get(key) ?? {
				provider: message.provider,
				model: message.model,
				input: 0,
				output: 0,
				totalTokens: 0,
			};
			entry.input += message.usage.input ?? 0;
			entry.output += message.usage.output ?? 0;
			entry.totalTokens += message.usage.totalTokens ?? 0;
			totals.set(key, entry);
		}
	}
	return totals.size ? [...totals.values()] : undefined;
}
