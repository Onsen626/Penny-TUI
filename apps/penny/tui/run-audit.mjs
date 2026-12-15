// Archive timing metadata only. Never retain request bodies, arguments or streamed text here.
export function createRunAudit(now) {
	const timeline = [];
	const totals = new Map();
	function recordUsage({ provider, model, usage }) {
		const key = `${provider}/${model}`;
		const entry = totals.get(key) ?? {
			provider, model, input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, messages: 0, missingUsage: 0,
		};
		entry.messages++;
		if (!usage) entry.missingUsage++;
		for (const field of ["input", "output", "cacheRead", "cacheWrite", "totalTokens"]) {
			const value = usage?.[field];
			entry[field] = entry[field] !== null && Number.isFinite(value) ? entry[field] + value : null;
		}
		totals.set(key, entry);
	}
	const compaction = [];
	function observe(session, enabled) {
		const counts = { session, enabled: enabled ?? null, succeeded: 0, failed: 0, unfinished: 0 };
		compaction.push(counts);
		const open = new Map();
		return (event) => {
			if (event.type === "message_update" || event.type === "tool_execution_update") return;
			const at = now();
			const begin = (id, name) => {
				const row = { session, name, startedAt: at, endedAt: null, durationMs: null, state: "unfinished" };
				open.set(id, row);
				timeline.push(row);
				return row;
			};
			const end = (id, state) => {
				const row = open.get(id);
				if (!row) return;
				Object.assign(row, { endedAt: at, durationMs: Math.max(0, at - row.startedAt), state });
				open.delete(id);
			};
			switch (event.type) {
				case "tool_execution_start":
					begin("call:" + event.toolCallId, event.toolName).callId = event.toolCallId;
					break;
				case "tool_execution_end": end("call:" + event.toolCallId, event.isError ? "error" : "finished"); break;
				case "compaction_start":
					if (event.reason === "manual") break;
					counts.unfinished++;
					begin("compact", "自动压缩：" + event.reason);
					break;
				case "compaction_end": {
					if (event.reason === "manual") break;
					const row = open.get("compact");
					if (row && event.result) {
						const { tokensBefore, estimatedTokensAfter, usage } = event.result;
						row.tokensBefore = tokensBefore;
						row.estimatedTokensAfter = estimatedTokensAfter;
						if (usage) {
							const { input, output, cacheRead, cacheWrite, totalTokens } = usage;
							row.summaryUsage = { input, output, cacheRead, cacheWrite, totalTokens };
						}
					}
					if (row) counts.unfinished--;
					const success = Boolean(event.result) && !event.aborted && !event.errorMessage;
					if (success) counts.succeeded++;
					else counts.failed++;
					end("compact", success ? "finished" : event.aborted ? "aborted" : "error");
					break;
				}
				case "message_end":
					if (event.message.role === "assistant") {
						recordUsage(event.message);
						const reason = event.message.stopReason;
						end("model", reason === "error" || reason === "aborted" ? reason : "finished");
					}
					break;
				case "turn_start":
					begin("turn", "会话轮次");
					begin("model", "模型回复");
					break;
				case "turn_end": end("turn", "finished"); break;
			}
		};
	}
	return { timeline, compaction, observe, usage: () => totals.size ? [...totals.values()] : undefined };
}
