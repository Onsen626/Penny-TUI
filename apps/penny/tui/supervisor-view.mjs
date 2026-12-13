// Turn supervisor and specialist session events into the lines shown in the streaming overlay.
import { truncateToWidth } from "@earendil-works/pi-tui";

const STATUS = { running: "运行中", cancelling: "正在取消", cancelled: "已取消", stop_failed: "停止失败" };

export function createFeed({ maxLines = 200, previewChars = 160 } = {}) {
	const lines = [];
	const live = new Map();
	const push = (line) => {
		lines.push(line);
		if (lines.length > maxLines) lines.shift();
	};
	const label = (update) =>
		update.source === "child" ? `[${update.agent}#${update.index}] ` : "主管: ";

	return {
		apply(update) {
			if (update.type === "child_start") {
				push(`↳ 专家 ${update.agent}#${update.index} 开始`);
				return;
			}
			if (update.type === "user_steer") {
				push(`用户: ${clip(update.text, 120)}`);
				return;
			}
			const { source, agent, index, event } = update;
			const prefix = source === "child" ? `[${agent}#${index}] ` : "";
			const key = source === "child" ? `child:${agent}:${index}` : "supervisor";
			switch (event.type) {
				case "message_update": {
					const text = assistantText(event.message);
					if (text) live.set(key, `${label(update)}${clip(text, previewChars)}`);
					break;
				}
				case "message_end": {
					const text = assistantText(event.message);
					live.delete(key);
					if (text) push(`${label(update)}${clip(text, previewChars)}`);
					break;
				}
				case "tool_execution_start": {
					if (event.toolName === "transfer_to_agent") {
						const who = event.args?.agent_name ?? "?";
						push(`→ 委派 ${who}: ${clip(event.args?.description ?? "", 100)}`);
					} else if (event.toolName === "exit") {
						push("→ 主管 exit");
					} else {
						push(`${prefix}· ${event.toolName}`);
					}
					break;
				}
				case "tool_execution_end": {
					const text = clip(resultText(event.result), 120);
					if (event.toolName === "transfer_to_agent") {
						push(`← 专家回复: ${text || "（空）"}${event.isError ? " [失败]" : ""}`);
					} else if (event.toolName === "exit") {
						push("✓ 交付物已记录");
					} else {
						push(`${prefix}${event.isError ? "✗" : "✓"} ${event.toolName}${text ? ` ${text}` : ""}`);
					}
					break;
				}
				case "agent_settled":
					if (source === "supervisor") push("· 主管结束本轮");
					break;
				default:
					break;
			}
		},
		render(run, width, rows = 24) {
			const used = run.transfersUsed ?? run.transfers.length;
			const active = Math.max(0, used - run.transfers.length);
			const turnLimit = run.maxTurns ? ` · 每 Agent ${run.maxTurns} 轮` : "";
			const header = [
				`Penny supervisor · ${run.runId}`,
				`状态: ${STATUS[run.status] ?? run.status} · 委派 ${used}${active ? ` · 进行中 ${active}` : ""}${turnLimit}`,
				`任务: ${clip(run.objective, 120)}`,
				"",
			];
			const total = Math.max(header.length + 2, Math.floor(rows / 2));
			const height = Math.max(1, total - header.length - 1);
			const body = [...lines, ...live.values()].slice(-height);
			if (!body.length) body.push("（等待主管输出…）");
			while (body.length < height) body.push("");
			const hint = "Esc 取消";
			return [...header, ...body, hint].map((line) => truncateToWidth(line, width));
		},
	};
}

function assistantText(message) {
	if (!message || message.role !== "assistant" || !Array.isArray(message.content)) return "";
	return message.content
		.filter((block) => block.type === "text")
		.map((block) => block.text)
		.join("");
}

function resultText(result) {
	if (typeof result === "string") return result;
	if (!Array.isArray(result?.content)) return "";
	return result.content.map((block) => block.text ?? "").join("");
}

function clip(text, size) {
	const one = String(text ?? "").replace(/\s+/g, " ").trim();
	return one.length > size ? `…${one.slice(-size)}` : one;
}
