// Supervisor view: ordinary input drives the runtime orchestration.
//
// Integration only. The run owns the execution flow (runtime orchestrator,
// profiles, gateway, archival); rendering is a separate seam in
// supervisor-render.mjs and display events come from supervisor-display.mjs.
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { copyToClipboard } from "@earendil-works/pi-coding-agent";
import { displayText, showText } from "../history.js";
import { registerMarkedReportLines } from "../findings.mjs";
import { SUPERVISOR_FORMAT, saveSupervisorRecord } from "../records.mjs";
import { resolveModelContext } from "./runtime-model.mjs";
import { parseSupervisorArgs } from "./supervisor-args.mjs";
import { composeSupervisorReport } from "./supervisor-report.mjs";
import { startSupervisorRun } from "./supervisor-run.mjs";
import { DEFAULT_AGENT_MAX_TURNS } from "../runtime/session.mjs";
import { createSupervisorRenderer, registerSupervisorEntry } from "./supervisor-render.mjs";

const VIEW_KEY = "penny-view";
const STATUS_LABEL = { completed: "执行已结束", cancelled: "已取消", failed: "失败" };

export default function supervisor(pi, deps = {}) {
	const resolveModel = deps.resolveModel ?? resolveModelContext;
	const start = deps.start ?? startSupervisorRun;
	const save = deps.save ?? saveSupervisorRecord;
	const copy = deps.copy ?? copyToClipboard;
	const makeRenderer = deps.renderer ?? createSupervisorRenderer;
	let active = null;
	let last = null;
	let view = "Single";
	const getActive = () => active;
	const setActive = (value) => {
		active = value;
	};
	const setLast = (outcome) => {
		last = outcome;
	};

	registerSupervisorEntry(pi);

	// The native footer owns the view label; it never starts or stops work.
	function selectView(ctx, next) {
		view = next;
		if (ctx.mode !== "tui") return;
		ctx.ui.setStatus(
			VIEW_KEY,
			next === "Supervisor" ? "界面：Supervisor · 普通输入：Supervisor" : "界面：Single",
		);
	}

	pi.on("session_start", (_event, ctx) => {
		last = null;
		selectView(ctx, "Single");
	});

	// Ordinary input belongs to the selected view: Supervisor starts or steers a
	// run, Single is left to the host session untouched.
	pi.on("input", async (event, ctx) => {
		if (ctx.mode !== "tui" || event.source !== "interactive" || view !== "Supervisor")
			return { action: "continue" };
		const text = String(event.text ?? "");
		if (!text.trim()) return { action: "continue" };
		if (getActive()) {
			try {
				await getActive().run.steer(text);
				ctx.ui.notify("已追加给 supervisor", "info");
			} catch (error) {
				ctx.ui.notify(displayText(`追加失败：${error.message}`), "error");
			}
			return { action: "handled" };
		}
		await startCommand(pi, ctx, text, { resolveModel, start, save, copy, getActive, setActive, makeRenderer, setLast });
		return { action: "handled" };
	});

	pi.registerCommand("single", {
		description: "切换到 Single 界面",
		handler(args, ctx) {
			if (args.trim()) return ctx.ui.notify("用法：/single", "warning");
			selectView(ctx, "Single");
		},
	});
	pi.registerCommand("supervisor", {
		description: "切换到 Supervisor 界面（普通输入交给主管编排）",
		handler(args, ctx) {
			if (!args.trim()) return selectView(ctx, "Supervisor");
			return startCommand(pi, ctx, args, { resolveModel, start, save, copy, getActive, setActive, makeRenderer, setLast });
		},
	});
	pi.registerCommand("supervisor-cancel", {
		description: "Cancel the running Penny supervisor",
		handler: (_args, ctx) => cancelCommand(ctx, getActive),
	});
	pi.registerCommand("supervisor-steer", {
		description: "Add an instruction to the running supervisor: /supervisor-steer <text>",
		handler: (args, ctx) => steerCommand(ctx, getActive, args),
	});
	pi.registerCommand("supervisor-finish", {
		description: "确认结束最近一轮 Supervisor 并归档",
		handler(_args, ctx) {
			if (getActive()) return ctx.ui.notify("Supervisor 运行中，请等待结束或使用 /supervisor-cancel", "warning");
			if (!last) return ctx.ui.notify("没有可结束的 Supervisor 记录", "info");
			const runId = last.runId;
			last = null;
			ctx.ui.notify(`Supervisor 已结束 · /penny-history ${runId}`, "info");
		},
	});
	pi.on("session_shutdown", () => {
		void getActive()?.run.cancel();
	});
}

async function startCommand(pi, ctx, args, deps) {
	const { objective } = parseSupervisorArgs(args);
	if (!objective.trim()) return ctx.ui.notify("任务描述不能为空", "warning");
	return launch(pi, ctx, objective, deps);
}

async function launch(pi, ctx, objective, deps) {
	if (ctx.mode !== "tui") throw new Error("Penny supervisor requires the interactive terminal");
	const ui = ctx.ui;
	if (deps.getActive()) return ui.notify("penny-supervisor: 已有一轮在运行；/supervisor-cancel 取消它。", "warning");

	const scope = [];

	let resolved;
	try {
		resolved = deps.resolveModel(ctx);
	} catch (error) {
		return ui.notify(displayText(error.message), "error");
	}

	const summary = [
		`任务: ${objective}`,
		`模型: ${resolved.model.provider}/${resolved.model.id}`,
		`执行轮次: ${DEFAULT_AGENT_MAX_TURNS} / Agent`,
		"工具调用: 不限制",
		"委派次数: 不限制",
		"未设置授权范围；target/url 不做越界拦截。工具调用不会请求批准。",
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

	const renderer = deps.makeRenderer(pi, ctx);
	const entry = { run, renderer, watch: null };
	deps.setActive(entry);
	entry.watch = attachRenderer(run, renderer);
	ui.notify("supervisor 已启动；/supervisor-cancel 取消，/supervisor-steer <文本> 追加指令。", "info");

	void run.result
		.then(async (outcome) => {
			await finish(ctx, entry, outcome, deps);
			entry.renderer.end(outcome);
			deps.setLast(outcome);
		})
		.catch((error) => {
			entry.watch.dispose();
			deps.setActive(null);
			entry.renderer.dispose();
			ui.notify(displayText(`supervisor 收尾失败：${error.message}`), "error");
		});
}

/** Forward normalized display events to the renderer; the integration never parses them. */
function attachRenderer(run, renderer) {
	const off = run.display.subscribe((event) => renderer.event(event));
	return {
		dispose() {
			off();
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
	ctx.ui.notify(
		`supervisor ${label} · 任务结果：${resultLabel} · 报告已保存 · ${outcome.runId}；/penny-history 查看报告，/finding ${outcome.runId} 查看已登记的发现`,
		"info",
	);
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
