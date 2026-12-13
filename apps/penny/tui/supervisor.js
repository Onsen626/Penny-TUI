// Penny TUI: /supervisor starts a background run; a widget streams while commands control it.
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { displayText, showText } from "../history.js";
import { registerMarkedReportLines } from "../findings.mjs";
import { SUPERVISOR_FORMAT, saveSupervisorRecord } from "../records.mjs";
import { resolveModelContext } from "./runtime-model.mjs";
import { parseSupervisorArgs, splitScope } from "./supervisor-args.mjs";
import { composeSupervisorReport } from "./supervisor-report.mjs";
import { startSupervisorRun } from "./supervisor-run.mjs";
import { DEFAULT_AGENT_MAX_TURNS } from "../runtime/session.mjs";
import { createFeed } from "./supervisor-view.mjs";

const WIDGET_KEY = "penny-supervisor";
const STATUS_LABEL = { completed: "执行已结束", cancelled: "已取消", failed: "失败" };

export default function supervisor(pi, deps = {}) {
	const resolveModel = deps.resolveModel ?? resolveModelContext;
	const start = deps.start ?? startSupervisorRun;
	const save = deps.save ?? saveSupervisorRecord;
	const copy = deps.copy ?? copyToClipboard;
	let active = null;
	const getActive = () => active;
	const setActive = (value) => {
		active = value;
	};

	pi.registerCommand("supervisor", {
		description: "Start the Penny supervisor in the background: /supervisor <task>",
		handler: (args, ctx) => startCommand(pi, ctx, args, { resolveModel, start, save, copy, getActive, setActive }),
	});
	pi.registerCommand("supervisor-cancel", {
		description: "Cancel the running Penny supervisor",
		handler: (_args, ctx) => cancelCommand(ctx, getActive),
	});
	pi.registerCommand("supervisor-steer", {
		description: "Add an instruction to the running supervisor: /supervisor-steer <text>",
		handler: (args, ctx) => steerCommand(ctx, getActive, args),
	});
	pi.on("session_shutdown", () => {
		void getActive()?.run.cancel();
	});
}

async function startCommand(pi, ctx, args, deps) {
	if (ctx.mode !== "tui") throw new Error("Penny supervisor requires the interactive terminal");
	const ui = ctx.ui;
	if (deps.getActive()) return ui.notify("penny-supervisor: 已有一轮在运行；/supervisor-cancel 取消它。", "warning");

	let { objective } = parseSupervisorArgs(args);
	if (!objective.trim()) objective = (await ui.editor("Penny supervisor · 任务描述（必填）")) ?? "";
	if (!objective.trim()) return ui.notify("任务描述不能为空", "warning");

	const scope = splitScope(await ui.input("授权范围（逗号分隔；仅写入提示词，不拦截越界参数）"));
	if (!scope.length) return ui.notify("授权范围不能为空", "warning");

	let resolved;
	try {
		resolved = deps.resolveModel(ctx);
	} catch (error) {
		return ui.notify(displayText(error.message), "error");
	}

	const summary = [
		`任务: ${objective}`,
		`模型: ${resolved.model.provider}/${resolved.model.id}`,
		`授权范围: ${scope.join(", ")}`,
		`执行轮次: ${DEFAULT_AGENT_MAX_TURNS} / Agent`,
		"委派次数: 不限制",
		"范围只写入提示词，运行时不拦截越界参数；工具调用不会请求批准。",
	].join("\n");
	if (!(await ui.confirm("Penny supervisor 确认", summary)))
		return ui.notify("已取消，未发送模型请求", "info");

	let run;
	try {
		run = await deps.start({
			objective,
			scope,
			model: resolved.model,
			modelRuntime: resolved.modelRuntime,
			cwd: ctx.cwd,
		});
	} catch (error) {
		return ui.notify(displayText(`supervisor 启动失败：${error.message}`), "error");
	}

	const entry = { run, feed: createFeed(), watch: null };
	entry.watch = attachWidget(ui, run, entry.feed);
	deps.setActive(entry);
	ui.notify(
		"supervisor 已启动；/supervisor-cancel 取消，/supervisor-steer <文本> 追加指令。",
		"info",
	);

	void run.result
		.then((outcome) => finish(ctx, entry, outcome, deps))
		.catch((error) => {
			entry.watch.dispose();
			deps.setActive(null);
			ui.notify(displayText(`supervisor 收尾失败：${error.message}`), "error");
		});
}

function attachWidget(ui, run, feed) {
	let render = () => {};
	let scheduled;
	const off = run.subscribe?.((update) => {
		feed.apply(update);
		if (scheduled) return;
		// Token updates arrive faster than the terminal can repaint; coalesce them.
		scheduled = setTimeout(() => {
			scheduled = undefined;
			render();
		}, 50);
	}) ?? (() => {});
	ui.setWidget(WIDGET_KEY, (tui) => {
		render = () => tui.requestRender();
		return {
			invalidate() {},
			render(width) {
				return feed.render(run, width, tui.terminal.rows ?? 24);
			},
		};
	});
	return {
		dispose() {
			if (scheduled) clearTimeout(scheduled);
			off();
			ui.setWidget(WIDGET_KEY, undefined);
		},
	};
}

async function finish(ctx, entry, outcome, { save, copy, setActive }) {
	entry.watch.dispose();
	setActive(null);
	const { report, markedLines, taskResult, resultLabel } = composeSupervisorReport(outcome);
	const store = resolve(ctx.cwd, process.env.PENNY_STORE_DIR ?? join(homedir(), ".penny", "runs"));
	try {
		save(store, { format: SUPERVISOR_FORMAT, taskResult, ...toRecord(outcome, report) });
	} catch (error) {
		ctx.ui.notify(displayText(`报告未保存：${error.message}`), "warning");
		const title = `报告未保存 · ${outcome.runId}`;
		for (;;) {
			const choice = await ctx.ui.select(title, ["复制完整报告", "查看全文", "关闭"]);
			if (choice === "查看全文") {
				await showText(ctx.ui, displayText(report));
			} else if (choice === "复制完整报告") {
				try {
					await copy(report);
					ctx.ui.notify("已复制完整报告；磁盘记录未保存", "info");
					return;
				} catch (error) {
					ctx.ui.notify(displayText(`复制失败：${error.message}`), "warning");
				}
			} else return;
		}
	}
	if (markedLines.length) {
		try {
			registerMarkedReportLines(store, outcome.runId, markedLines);
		} catch (error) {
			ctx.ui.notify(displayText(`报告已保存，Finding 登记未完成：${error.message}`), "warning");
		}
	}
	const label = STATUS_LABEL[outcome.status] ?? outcome.status;
	ctx.ui.notify(`supervisor ${label} · 任务结果：${resultLabel} · 报告已保存 · ${outcome.runId}；/penny-history 查看报告，/finding ${outcome.runId} 查看已登记的发现`, "info");
}

async function cancelCommand(ctx, getActive) {
	const entry = getActive();
	if (!entry) return ctx.ui.notify("没有正在运行的 supervisor", "info");
	const status = await entry.run.cancel();
	ctx.ui.notify(`supervisor ${status === "cancelled" ? "已取消" : "停止失败"}`, "info");
}

async function steerCommand(ctx, getActive, args) {
	const text = String(args ?? "").trim();
	if (!text) return ctx.ui.notify("用法：/supervisor-steer <追加指令>", "warning");
	const entry = getActive();
	if (!entry) return ctx.ui.notify("没有正在运行的 supervisor", "info");
	try {
		const result = await entry.run.steer(text);
		if (!result.ok) return ctx.ui.notify(`无法追加指令：${result.reason}`, "warning");
		ctx.ui.notify("已追加给 supervisor", "info");
	} catch (error) {
		ctx.ui.notify(displayText(`追加失败：${error.message}`), "error");
	}
}

function toRecord(outcome, report) {
	return {
		runId: outcome.runId,
		objective: outcome.objective,
		model: outcome.model,
		scope: outcome.scope,
		startedAt: outcome.startedAt,
		endedAt: outcome.endedAt,
		timeline: outcome.timeline,
		compaction: outcome.compaction,
		status: outcome.status,
		endReason: outcome.endReason,
		report,
		transfers: outcome.transfers.map((transfer) => ({
			agent: transfer.agent,
			task: transfer.task,
			objective: transfer.objective ?? transfer.task,
			scope: transfer.scope ?? [],
			known_facts: transfer.known_facts ?? [],
			constraints: transfer.constraints ?? [],
			expected_output: transfer.expected_output ?? "",
			reply: transfer.reply,
			executionIds: [...transfer.executionIds],
			...(transfer.cancelled ? { cancelled: true } : {}),
		})),
		executions: outcome.executions,
		...(outcome.usage ? { usage: outcome.usage } : {}),
	};
}
