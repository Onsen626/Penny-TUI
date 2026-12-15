// Record final TUI replies on completion. Browsing history is read-only.
import { readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { isRunId, showRun } from "./records.mjs";
import { closeAnswer, readAnswer, saveAnswer, SINGLE_END_LABELS, singleChoices } from "./single-history.mjs";

export function runStore(pi, ctx) {
	return resolve(ctx.cwd, pi.getFlag("penny-store") ?? process.env.PENNY_STORE_DIR ?? join(homedir(), ".penny", "runs"));
}

export function registerSingleHistory(pi, processes) {
	let current;
	pi.on("session_start", () => { current = undefined; });
	pi.on("agent_start", (_, ctx) => {
		if (ctx.mode === "tui") current = { running: true };
	});
	pi.on("agent_end", ({ messages }, ctx) => {
		if (ctx.mode !== "tui" || current?.closing) return;
		current = undefined;
		const message = messages.at(-1);
		if (message?.role !== "assistant" || !["stop", "length"].includes(message.stopReason)) return;
		try {
			const store = runStore(pi, ctx);
			const id = saveAnswer(store, message);
			if (!id) return ctx.ui.notify("Single 没有可保存的正文", "warning");
			current = { store, id };
			const truncated = message.stopReason === "length";
			ctx.ui.notify(`Single ${truncated ? "达到输出上限，已保存部分回复" : "已保存"} · /penny-history ${id}`, truncated ? "warning" : "info");
		} catch (error) {
			ctx.ui.notify(`Single 历史保存失败：${displayText(error.message)}`, "warning");
		}
	});

	function archive(ctx, item, reason) {
		const label = SINGLE_END_LABELS[reason];
		try {
			const id = closeAnswer(item.store ?? runStore(pi, ctx), item.id, reason);
			if (current === item && reason !== "stop_failed") current = undefined;
			ctx.ui.notify(`Single ${label} · /penny-history ${id}`, reason === "stop_failed" ? "warning" : "info");
			item.id = id;
		} catch (error) {
			ctx.ui.notify(`Single ${label}，归档失败：${displayText(error.message)}`, "warning");
		}
	}

	pi.registerCommand("single-finish", {
		description: "确认结束最近一次 Single 回复并归档",
		handler(_args, ctx) {
			if (!current) return ctx.ui.notify("没有可结束的 Single 记录", "info");
			if (current.closing || current.running || !ctx.isIdle() || processes.size) {
				return ctx.ui.notify("Single 运行中，请等待回复或使用 /single-cancel", "warning");
			}
			archive(ctx, current, "manual_finish");
		},
	});

	pi.registerCommand("single-cancel", {
		description: "取消当前 Single 运行并记录停止状态",
		async handler(_args, ctx) {
			const item = current;
			if (!item?.running) return ctx.ui.notify("没有运行中的 Single 任务", "info");
			if (item.closing) return ctx.ui.notify("Single 正在取消", "info");
			item.closing = true;
			ctx.ui.notify("Single 正在取消", "info");
			let stopped = false;
			try {
				if (!ctx.isIdle()) ctx.abort();
				await ctx.waitForIdle();
				stopped = ctx.isIdle() && await processes.waitForExit();
			} finally {
				archive(ctx, item, stopped ? "cancelled" : "stop_failed");
				item.closing = false;
			}
		},
	});
}

export default function history(pi) {
	pi.registerFlag("penny-store", { type: "string", description: "Local Penny run directory (same as CLI --store)" });
	pi.registerCommand("penny-history", {
		description: "Inspect saved Penny output: /penny-history [Run ID]",
		handler: (args, ctx) => {
			if (ctx.mode !== "tui") throw new Error("Penny history requires the interactive terminal");
			return browseRuns(runStore(pi, ctx), args, ctx.ui, inspectRun);
		},
	});
}

export async function browseRuns(store, args, ui, inspect) {
	const id = args.trim();
	if (id) {
		if (!isRunId(id)) return ui.notify("Expected one Run ID from start", "error");
		await inspect(store, id, ui);
		return;
	}
	let ids;
	let singles = new Map();
	try {
		ids = readdirSync(store).filter(isRunId).sort();
		if (inspect === inspectRun) singles = new Map(singleChoices(store));
		ids = [...singles.keys(), ...ids];
	} catch (error) {
		if (error.code !== "ENOENT") return ui.notify(`io_error: ${displayText(error.message)}`, "error");
		ids = [];
	}
	if (!ids.length) return ui.notify("No saved Penny runs in this directory", "info");
	for (;;) {
		const runId = await ui.select("Saved Penny runs", ids);
		if (!runId) return;
		await inspect(store, singles.get(runId) ?? runId, ui);
	}
}

async function inspectRun(store, runId, ui) {
	let saved;
	try {
		const answer = readAnswer(store, runId);
		if (answer) return showText(ui, displayText(answer));
		saved = showRun(store, runId);
	} catch (error) {
		ui.notify(`io_error: ${displayText(error.message)}`, "error");
		return;
	}
	const { record } = saved;
	if (saved.kind === "supervisor") {
		const scope = Array.isArray(record.scope)
			? record.scope.filter(item => typeof item === "string" && item.trim()).join(", ")
			: "";
		const header = [
			record.runId,
			record.model,
			`${record.status} / ${record.endReason}`,
			`Task: ${record.objective}`,
			`Scope: ${scope || "未记录"}`,
		].join("\n");
		await showText(ui, displayText(`${header}\n\n${saved.output.text}`));
		return;
	}
	if (!record) {
		ui.notify(`${saved.state}: ${displayText(saved.location)}`, "warning");
		return;
	}
	const outcome = `${record.result.status} / ${record.result.endReason}`;
	const state = saved.state === "available" ? saved.output.state : saved.state;
	const header = [runId, record.taskId, record.toolCallId, outcome, `Output: ${state}`].join("\n");
	const views = recordedViews(saved);
	const labels = [...views.keys()];
	while (await ui.select(`Tasks in ${runId} · ${outcome}`, [record.taskId])) {
		for (;;) {
			const selected = await ui.select(`Recorded agents for ${record.taskId}`, labels);
			if (!selected) break;
			const renderBody = views.get(selected);
			await showText(ui, displayText(`${header}\n${selected}\n\n${renderBody()}`));
		}
	}
}

function recordedViews(saved) {
	const { record } = saved;
	const views = new Map();
	if (record.config.kind === "document-review") {
		const supervisor = `Supervisor: ${record.agentId}`;
		if (saved.state !== "available") return views.set(supervisor, () => saved.location);
		const report = saved.output.report;
		views.set(supervisor, () => JSON.stringify(report, null, 2));
		const handoffs = report.evidenceReview?.state === "reviewed" ? [...report.handoffs, report.evidenceReview] : report.handoffs;
		for (const handoff of handoffs) {
			const { role, agentId } = handoff.assignment.reviewer;
			views.set(displayText(`${role}: ${agentId}`), () => JSON.stringify(handoff === report.evidenceReview
				? { reply: handoff.reply, assignment: handoff.assignment, method: handoff.method } : handoff, null, 2));
		}
		return views;
	}
	const single = record.kind === "single-review";
	return views.set(`${single ? "Single reviewer" : "Offline reader"}: ${record.agentId}`, () => {
		if (saved.state !== "available") return saved.location;
		if (saved.output.state === "available") return saved.output.text;
		return record.result.detail ?? (single ? record.plan.review.detail : undefined) ?? "";
	});
}

// A saved terminal sequence is evidence to display literally, never terminal input.
export function displayText(text) {
	return text.replace(/\p{Cc}/gu, (c) => (c === "\n" ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`));
}

// Preserve indentation and trailing spaces across soft wraps, including lines made entirely of spaces.
function wrapEvidence(text, width) {
	const rows = [];
	const graphemes = new Intl.Segmenter();
	for (const line of text.split("\n")) {
		let start = 0;
		if (visibleWidth(line) > width) {
			let cells = 0;
			for (const { index, segment } of graphemes.segment(line)) {
				const size = visibleWidth(segment);
				if (cells + size > width && index > start) {
					rows.push(line.slice(start, index));
					start = index;
					cells = 0;
				}
				cells += size;
			}
		}
		rows.push(line.slice(start));
	}
	return rows;
}

export async function showText(ui, text) {
	await ui.custom(
		(tui, _theme, kb, done) => {
			let lastWidth;
			let lines = [];
			let top = 0;
			let height = 1;
			const hint = ["pageUp", "pageDown", "top", "bottom", "cancel"]
				.map((action) => kb.getKeys(`tui.select.${action}`)[0])
				.join("/");
			return {
				invalidate() {
					lastWidth = undefined;
				},
				render(width) {
					if (width !== lastWidth) {
						lines = wrapEvidence(text, width);
						lastWidth = width;
					}
					height = Math.max(1, tui.terminal.rows - 3);
					top = Math.max(0, Math.min(top, lines.length - height));
					const end = Math.min(lines.length, top + height);
					const percent = lines.length <= height ? 100 : Math.round((top / (lines.length - height)) * 100);
					return [
						...lines.slice(top, end),
						truncateToWidth(`Rows ${top + 1}-${end}/${lines.length} · ${percent}% · ${hint}`, width),
					];
				},
				handleInput(data) {
					if (kb.matches(data, "tui.select.cancel")) return done();
					if (kb.matches(data, "tui.select.top")) top = 0;
					else if (kb.matches(data, "tui.select.bottom")) top = lines.length - 1;
					else if (kb.matches(data, "tui.select.pageDown")) top += height;
					else if (kb.matches(data, "tui.select.pageUp")) top -= height;
					else if (kb.matches(data, "tui.select.down")) top++;
					else if (kb.matches(data, "tui.select.up")) top--;
					else return;
					tui.requestRender();
				},
				handleMouse(event) {
					if (event.type !== "wheel" || !event.wheelDelta) return;
					top += event.wheelDelta;
					tui.requestRender();
					return { handled: true };
				},
			};
		},
		{ overlay: true, overlayOptions: { width: "100%" } },
	);
}
