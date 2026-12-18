// Browse saved Finding revisions without starting or changing a Run.
import { formatFindingReport } from "./finding-report.mjs";
import { archivedEvidenceText } from "./finding-run.mjs";
import { FindingError, readFindingReport } from "./findings.mjs";
import { browseRuns, displayText, runStore, showText } from "./history.js";
import { SUPERVISOR_FORMAT } from "./records.mjs";

export default function finding(pi) {
	pi.registerCommand("finding", {
		description: "View saved Findings: /finding [Run ID]",
		handler: (args, ctx) => {
			if (ctx.mode !== "tui") throw new Error("Penny Findings require the interactive terminal");
			return browseRuns(runStore(pi, ctx), args, ctx.ui, inspectFindings);
		},
	});
}

async function inspectFindings(store, runId, ui) {
	for (;;) {
		try {
			const archive = readFindingReport({ store, runId });
			const choices = new Map();
			for (const [index, entry] of archive.report.findings.entries()) {
				const { severity, proof, title } = entry.history.at(-1);
				const label = displayText(`${index + 1}. [${severity} / ${proof}] ${title}`).replaceAll("\n", " ");
				choices.set(label, entry);
			}
			const labels = [...choices.keys()];
			if (!labels.length) {
				if (archive.record.format !== SUPERVISOR_FORMAT) return ui.notify(`No saved Findings for ${runId}`, "info");
				const action = await ui.select("本次运行没有已登记的发现", ["查看完整报告"]);
				if (action) await showText(ui, displayText(archive.record.report));
				return;
			}
			const selected = await ui.select(`Findings in ${runId} (${choices.size})`, labels);
			if (!selected) return;
			const { findingId, history } = choices.get(selected);
			await inspectRevision(ui, archive, findingId, history.at(-1), history.slice(0, -1).reverse());
		} catch (error) {
			const state = error instanceof FindingError ? error.state : "io_error";
			return ui.notify(`${state}: ${displayText(error.message)}`, "warning");
		}
	}
}

async function inspectRevision(ui, archive, findingId, revision, older) {
	const { runId, evidenceIndex } = archive.report;
	const actions = new Map([
		["报告正文", () => showText(ui, displayText(formatFindingReport(runId, findingId, revision)))],
	]);
	for (const [i, id] of revision.evidence.entries()) {
		const reference = evidenceIndex.find((entry) => entry.evidenceId === id);
		if (!reference) {
			actions.set(`证据 ${i + 1} · 归档引用缺失`, () => ui.notify(displayText(id), "warning"));
			continue;
		}
		const label = reference.sourceLine ? `原文引述 · 第 ${reference.sourceLine} 行` : "完整保存输出";
		actions.set(`证据 ${i + 1} · ${label}`, () => showEvidence(ui, archive, reference));
	}
	for (const previous of older) {
		actions.set(`历史修订 v${previous.revision}`, () => inspectRevision(ui, archive, findingId, previous, []));
	}
	const options = [...actions.keys()];
	for (;;) {
		const selected = await ui.select(`Finding v${revision.revision} · ${findingId}`, options);
		if (!selected) return;
		await actions.get(selected)();
	}
}

function showEvidence(ui, archive, reference) {
	const { evidenceId, agentId, toolCallId, outputPath, sourceFile, sourceLine, jsonPointer } = reference;
	const lines = [
		`证据编号：${evidenceId}`,
		...(agentId ? [`来源 Agent：${agentId}`] : []),
		...(toolCallId ? [`工具调用：${toolCallId}`] : []),
		`归档文件：${outputPath}`,
		...(jsonPointer ? [`归档位置：${jsonPointer}`] : []),
		...(reference.sourceText !== undefined ? [`报告行号：${sourceLine}`] : []),
		...(sourceFile ? [`原文来源：${sourceFile}:${sourceLine}`] : []),
		"",
		archivedEvidenceText(archive, reference),
	];
	return showText(ui, displayText(lines.join("\n")));
}
