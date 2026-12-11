// Penny TUI: /supervisor collects one task, runs the host model runtime, and saves the report.
import { truncateToWidth } from "@earendil-works/pi-tui";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { displayText, showText } from "../history.js";
import { SUPERVISOR_FORMAT, saveSupervisorRecord } from "../records.mjs";
import { resolveModelContext } from "./runtime-model.mjs";
import { parseSupervisorArgs, splitScope } from "./supervisor-args.mjs";
import { buildSupervisorReport } from "./supervisor-report.mjs";
import { DEFAULT_MAX_TRANSFERS, startSupervisorRun } from "./supervisor-run.mjs";

export default function supervisor(pi, deps = {}) {
	const resolveModel = deps.resolveModel ?? resolveModelContext;
	const start = deps.start ?? startSupervisorRun;
	const save = deps.save ?? saveSupervisorRecord;
	let active = false;

	pi.registerCommand("supervisor", {
		description: "Route one task to Penny specialists: /supervisor <task>",
		handler: (args, ctx) =>
			runCommand(pi, ctx, args, {
				resolveModel,
				start,
				save,
				isActive: () => active,
				setActive: (value) => {
					active = value;
				},
			}),
	});
}

async function runCommand(pi, ctx, args, deps) {
	if (ctx.mode !== "tui") throw new Error("Penny supervisor requires the interactive terminal");
	const ui = ctx.ui;
	if (deps.isActive()) return ui.notify("penny-supervisor: 已有一轮在运行；按 Esc 取消它。", "warning");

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
		`委派预算: ${DEFAULT_MAX_TRANSFERS}`,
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
			maxTransfers: DEFAULT_MAX_TRANSFERS,
			cwd: ctx.cwd,
		});
	} catch (error) {
		return ui.notify(displayText(`supervisor 启动失败：${error.message}`), "error");
	}

	deps.setActive(true);
	try {
		const overlay = ui.custom(
			(tui, _theme, kb, done) => {
				void run.result.then(
					() => done(),
					() => done(),
				);
				return {
					invalidate() {},
					render(width) {
						return renderProgress(run, width);
					},
					handleInput(data) {
						if (!kb.matches(data, "tui.select.cancel")) return;
						void run.cancel().then(
							() => tui.requestRender(),
							() => tui.requestRender(),
						);
						// Show the cancelling state before the process-exit wait can take time.
						tui.requestRender();
					},
				};
			},
			{ overlay: true, overlayOptions: { width: "100%" } },
		);
		const [outcome] = await Promise.all([run.result, overlay]);
		const report = buildSupervisorReport(outcome);
		try {
			deps.save(resolve(ctx.cwd, process.env.PENNY_STORE_DIR ?? join(homedir(), ".penny", "runs")), {
				format: SUPERVISOR_FORMAT,
				...toRecord(outcome, report),
			});
		} catch (error) {
			ui.notify(displayText(`报告未保存：${error.message}`), "warning");
		}
		await showText(ui, displayText(report));
	} finally {
		deps.setActive(false);
	}
}

function renderProgress(run, width) {
	const labels = {
		running: "运行中",
		cancelling: "正在取消",
		cancelled: "已取消",
		stop_failed: "停止失败",
	};
	const lines = [
		`Penny supervisor · ${run.runId}`,
		`状态: ${labels[run.status] ?? run.status}`,
		`任务: ${oneLine(run.objective)}`,
		`委派: ${run.transfers.length} · 预算: ${run.maxTransfers}`,
	];
	if (run.status === "running") lines.push("Esc 取消");
	return lines.map((line) => truncateToWidth(line, width));
}

function oneLine(text) {
	return String(text ?? "").replace(/\s+/g, " ").trim();
}

function toRecord(outcome, report) {
	return {
		runId: outcome.runId,
		objective: outcome.objective,
		model: outcome.model,
		scope: outcome.scope,
		startedAt: outcome.startedAt,
		endedAt: outcome.endedAt,
		status: outcome.status,
		endReason: outcome.endReason,
		report,
		transfers: outcome.transfers.map((transfer) => ({
			agent: transfer.agent,
			task: transfer.task,
			reply: transfer.reply,
			...(transfer.cancelled ? { cancelled: true } : {}),
		})),
		executions: outcome.executions,
		...(outcome.usage ? { usage: outcome.usage } : {}),
	};
}
