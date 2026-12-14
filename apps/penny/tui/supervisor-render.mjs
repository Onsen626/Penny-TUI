// Display-only transcript. The host persists the run reference and final report.
import { getMarkdownTheme } from "@earendil-works/pi-coding-agent";
import { Box, Markdown, Text } from "@earendil-works/pi-tui";
import { displayText } from "../history.js";

export const SUPERVISOR_ENTRY = "penny-supervisor";
const STATUS = {
	running: "运行中", cancelling: "正在取消", cancelled: "已取消",
	stop_failed: "停止失败", completed: "执行已结束", failed: "失败", incomplete: "未完成",
};
const hosts = new WeakMap();
const safe = value => displayText(String(value ?? ""));
const label = status => STATUS[status] ?? safe(status);
const text = value => new Text(safe(value), 0, 0);
const body = (value, theme) => theme ? new Markdown(safe(value), 0, 0, getMarkdownTheme()) : text(value);

function speaker(event) {
	return event.speaker === "specialist" ? `[${event.agent}#${event.index}]` : "主管";
}

function blockComponent(block, theme, expanded) {
	const box = new Box(0, 0);
	if (block.tool) {
		const { tool, who, result, durationMs } = block;
		const duration = Number.isFinite(durationMs) ? ` · ${durationMs} ms` : "";
		const row = safe(`▸ ${who} · ${tool} · ${result}${duration}`);
		box.addChild(new Text(theme?.fg ? theme.fg(block.color, row) : row, 0, 0));
	} else if (block.who) {
		const thinking = block.hiddenThinking && (!block.value || expanded) ? (block.closed ? " · 思考已折叠" : " · 思考中") : "";
		box.addChild(text(block.who + thinking));
		if (block.thinkingText) {
			const content = safe(block.thinkingText);
			box.addChild(new Text(theme?.fg ? theme.fg("thinkingText", content) : content, 0, 0));
		}
		if (block.value) box.addChild(body(block.value, theme));
	} else {
		box.addChild(text(block.line));
	}
	return box;
}

function transcript(active, runId, theme, expanded) {
	const summary = text(`Supervisor · ${runId}`);
	// Cache unchanged native components between frames, scoped to this entry.
	let cache = new WeakMap();
	return {
		invalidate() {
			summary.invalidate();
			cache = new WeakMap();
		},
		render(width) {
			const state = active.get(runId);
			if (!state) return summary.render(width);
			const lines = summary.render(width);
			const header = [label(state.status), `委派 ${state.started}`];
			if (state.pending) header.push(`进行中 ${state.pending}`);
			if (state.maxTurns != null) header.push(`每 Agent ${state.maxTurns} 轮`);
			if (state.toolCallLimit != null) header.push(`每目标 ${state.toolCallLimit} 次工具`);
			const output = [...lines, ...text(header.join(" · ")).render(width), ...state.task.render(width)];
			for (const block of state.blocks) {
				if (!cache.has(block)) cache.set(block, blockComponent(block, theme, expanded));
				output.push(...cache.get(block).render(width));
			}
			return output;
		},
	};
}

export function registerSupervisorEntry(pi) {
	if (hosts.has(pi)) return;
	const active = new Map();
	hosts.set(pi, active);
	pi.registerEntryRenderer(SUPERVISOR_ENTRY, ({ data }, options, theme) => {
		if (data.final !== undefined) return body(data.final, theme);
		return transcript(active, data.runId, theme, options?.expanded);
	});
}

function update(state, e) {
	const { blocks, messages, tools } = state;
	switch (e.kind) {
		case "message_start":
		case "message_delta":
		case "message_end": {
			const index = messages.get(e.messageId) ?? blocks.length;
			const old = blocks[index];
			if (old?.closed) return;
			messages.set(e.messageId, index);
			const closed = e.kind === "message_end";
			blocks[index] = {
				who: speaker(e), closed,
				hiddenThinking: e.speaker === "specialist" && Boolean(old?.hiddenThinking || e.thinking),
				thinkingText: e.speaker === "supervisor"
					? (closed ? e.thinking : (old?.thinkingText ?? "") + (e.thinking ?? ""))
					: undefined,
				value: closed ? e.text : (old?.value ?? "") + (e.text ?? ""),
			};
			break;
		}
		case "tool_start":
		case "tool_end": {
			const key = JSON.stringify([e.speaker, e.agent, e.index, e.toolCallId]);
			const index = tools.get(key) ?? blocks.length;
			const done = e.kind === "tool_end";
			tools.set(key, index);
			blocks[index] = {
				who: speaker(e), tool: e.toolName, durationMs: e.durationMs,
				result: !done ? "执行中" : e.isError ? "失败" : "完成",
				color: !done ? "accent" : e.isError ? "error" : "success",
			};
			break;
		}
		case "specialist_start": blocks.push({ line: `↳ 专家 ${speaker(e)} 开始` }); break;
		case "transfer_start":
			state.started++;
			state.pending++;
			blocks.push({ line: `→ 委派 ${e.agent} · ${e.objective ?? ""}` });
			break;
		case "transfer_end":
			if (state.pending) state.pending--;
			blocks.push({ line: `← 专家 ${e.agent} · ${e.isError ? "回复失败" : "已回复"}` });
			break;
		case "steer": blocks.push({ line: `用户: ${e.text}` }); break;
		case "exit": blocks.push({ line: "已收到报告，等待归档结果" }); break;
		case "status": state.status = e.status; break;
	}
}

export function createSupervisorRenderer(pi, ctx) {
	const active = hosts.get(pi);
	let state;
	let detached = false;
	function dispose() {
		if (detached) return;
		detached = true;
		if (state) active.delete(state.runId);
		state = undefined;
		ctx.ui.setStatus(SUPERVISOR_ENTRY, undefined);
	}
	return {
		event(e) {
			if (detached) return;
			if (e.kind === "run_start") {
				if (state) return;
				state = {
					runId: e.runId, task: text(`任务: ${e.objective}`), status: "running",
					started: 0, pending: 0, maxTurns: e.maxTurns, toolCallLimit: e.toolCallLimit,
					blocks: [], messages: new Map(), tools: new Map(),
				};
				active.set(e.runId, state);
				pi.appendEntry(SUPERVISOR_ENTRY, { runId: e.runId });
			} else if (state) {
				update(state, e);
			} else return;
			ctx.ui.setStatus(SUPERVISOR_ENTRY, `Supervisor · ${label(state.status)}`);
		},
		end(outcome) {
			if (detached) return;
			dispose();
			const final = [`Supervisor · ${label(outcome.status)}`, outcome.deliverable].filter(Boolean).join("\n\n");
			pi.appendEntry(SUPERVISOR_ENTRY, { runId: outcome.runId, final: safe(final) });
		},
		dispose,
	};
}
