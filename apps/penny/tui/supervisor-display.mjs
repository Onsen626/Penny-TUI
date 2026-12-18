// Normalize supervisor and specialist session events for the TUI renderer.
//
// This module is the integration seam between the runtime orchestration and the
// renderer. It owns speaker attribution, stable message ids and text/thinking
// deltas. Renderer modules must consume these events instead of parsing raw Pi
// session events.
//
// Event contract (v1):
//   run_start        { runId, objective, scope, model, startedAt, maxTurns, toolCallLimit, maxTransfers }
//                    scope === [] means unrestricted; toolCallLimit === null means no cap
//   specialist_start { speaker:"specialist", agent, index }
//   message_start    { speaker, agent?, index?, messageId }
//   message_delta    { speaker, agent?, index?, messageId, text?, thinking? }
//   message_end      { speaker, agent?, index?, messageId, text, thinking, stopReason }
//   tool_start       { speaker, agent?, index?, toolCallId, toolName, args }
//   tool_end         { speaker, agent?, index?, toolCallId, toolName, resultText, isError, durationMs? }
//   transfer_start   { speaker:"supervisor", agent, objective, scope, knownFacts, constraints, expectedOutput }
//   transfer_end     { speaker:"supervisor", agent, reply, isError }
//   exit             { speaker:"supervisor", deliverable }
//   steer            { text }
//   status           { status }  // running | cancelling | cancelled | stop_failed
//
// `createDisplayAdapter()` is push-based: `runStart()` / `apply()` feed it, and
// `subscribe()` replays the buffer before forwarding live events. A subscriber
// therefore never has to care whether it attached before or after the run began.

const SUPERVISOR = Object.freeze({ speaker: "supervisor" });

function textOf(message) {
	if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return "";
	return message.content
		.filter((block) => block.type === "text")
		.map((block) => block.text ?? "")
		.join("");
}

function thinkingOf(message) {
	if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return "";
	return message.content
		.filter((block) => block.type === "thinking")
		.map((block) => block.thinking ?? block.text ?? "")
		.join("");
}

/** Flatten a tool result into the text a renderer can show. */
export function resultText(result) {
	if (typeof result === "string") return result;
	if (!Array.isArray(result?.content)) return "";
	return result.content.map((block) => block.text ?? "").join("");
}

export function createDisplayAdapter({ bufferLimit = 2000 } = {}) {
	const listeners = new Set();
	const buffered = [];
	const specialists = new Map();
	const activeMessages = new WeakMap();
	const transfers = new Map();
	let nextMessageId = 0;

	function emit(event) {
		buffered.push(event);
		if (buffered.length > bufferLimit) buffered.shift();
		for (const listener of listeners) listener(event);
	}

	function speakerOf({ source, agent, index }) {
		if (source !== "child") return SUPERVISOR;
		let instances = specialists.get(agent);
		if (!instances) {
			instances = new Map();
			specialists.set(agent, instances);
		}
		if (!instances.has(index)) instances.set(index, { speaker: "specialist", agent, index });
		return instances.get(index);
	}

	function messageIdFor(speaker) {
		const existing = activeMessages.get(speaker);
		if (existing) return existing;
		const messageId = `msg-${++nextMessageId}`;
		activeMessages.set(speaker, messageId);
		emit({ kind: "message_start", ...speaker, messageId });
		return messageId;
	}

	return {
		/** Replay buffered events, then forward new ones. Returns an unsubscribe function. */
		subscribe(listener) {
			for (const event of buffered) listener(event);
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		runStart(meta) {
			emit({ kind: "run_start", ...meta });
		},
		apply(update) {
			if (!update) return;
			if (update.type === "child_start") {
				emit({ kind: "specialist_start", speaker: "specialist", agent: update.agent, index: update.index });
				return;
			}
			if (update.type === "user_steer") {
				emit({ kind: "steer", text: update.text });
				return;
			}
			if (update.type === "status") {
				emit({ kind: "status", status: update.status });
				return;
			}
			const event = update.event;
			if (!event) return;
			const speaker = speakerOf(update);
			switch (event.type) {
				case "message_update": {
					if (event.message?.role !== "assistant") return;
					const messageId = messageIdFor(speaker);
					const delta = event.assistantMessageEvent;
					if (delta?.type === "text_delta" && delta.delta)
						emit({ kind: "message_delta", ...speaker, messageId, text: delta.delta });
					else if (delta?.type === "thinking_delta" && delta.delta)
						emit({ kind: "message_delta", ...speaker, messageId, thinking: delta.delta });
					return;
				}
				case "message_end": {
					if (event.message?.role !== "assistant") return;
					const messageId = messageIdFor(speaker);
					activeMessages.delete(speaker);
					emit({
						kind: "message_end",
						...speaker,
						messageId,
						text: textOf(event.message),
						thinking: thinkingOf(event.message),
						stopReason: event.message.stopReason,
					});
					return;
				}
				case "tool_execution_start": {
					if (event.toolName === "transfer_to_agent") {
						transfers.set(event.toolCallId, {
							agent: event.args?.agent_name,
							objective: event.args?.objective,
						});
						emit({
							kind: "transfer_start",
							...SUPERVISOR,
							agent: event.args?.agent_name,
							objective: event.args?.objective,
							scope: event.args?.scope ?? [],
							knownFacts: event.args?.known_facts ?? [],
							constraints: event.args?.constraints ?? [],
							expectedOutput: event.args?.expected_output ?? "",
						});
						return;
					}
					emit({
						kind: "tool_start",
						...speaker,
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						args: event.args,
					});
					return;
				}
				case "tool_execution_end": {
					if (event.toolName === "transfer_to_agent") {
						const transfer = transfers.get(event.toolCallId) ?? {};
						transfers.delete(event.toolCallId);
						emit({
							kind: "transfer_end",
							...SUPERVISOR,
							agent: transfer.agent,
							objective: transfer.objective,
							reply: resultText(event.result),
							isError: event.isError,
						});
						return;
					}
					const result = resultText(event.result);
					emit({
						kind: "tool_end",
						...speaker,
						toolCallId: event.toolCallId,
						toolName: event.toolName,
						resultText: result,
						isError: event.isError,
						durationMs: event.durationMs,
					});
					if (event.toolName === "exit")
						emit({ kind: "exit", ...SUPERVISOR, deliverable: result });
					return;
				}
				default:
					return;
			}
		},
	};
}
