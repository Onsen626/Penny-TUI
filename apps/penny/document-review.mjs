// Two fixed document handoffs. The file contents and reviewer replies are always data.
import { randomUUID } from "node:crypto";
import { citedField, reviewCitations } from "./citation-review.mjs";
import { loadProfile } from "./offline-review/load.mjs";
import { createRun, finishRun, readTextBytes } from "./records.mjs";

export async function reviewDocuments(store, files, task) {
	const profile = await loadProfile("supervisor");
	const roles = ["review-editor", "records-reviewer", "evidence-reviewer"].map((name) => {
		const role = profile.roles.find((entry) => entry.role === name);
		if (!role) throw new Error(`Missing document review role in ${profile.path}: ${name}`);
		return { role: name, skills: role.skills };
	});
	const run = createRun(store);
	const { taskId, agentId, toolCallId } = run.ids;
	const [editor, basicReviewer, evidenceReviewer] = roles;
	const supervisor = { ...editor, agentId };
	const handoffs = [];
	for (const [index, file] of files.entries()) {
		const reviewer = { ...basicReviewer, agentId: `agent-${randomUUID()}` };
		const assignment = { sequence: index + 1, taskId, supervisorId: agentId, reviewer, file };
		const reply = {
			taskId: assignment.taskId,
			from: reviewer.agentId,
			to: supervisor.agentId,
			...proofreadFile(assignment.file),
		};
		handoffs.push({ assignment, reply });
	}
	const reviewed = handoffs.filter(({ reply }) => reply.status === "reviewed").length;
	const summary = {
		reviewed,
		unavailable: handoffs.length - reviewed,
		conclusions: handoffs.map(({ assignment, reply }) => ({ file: assignment.file, conclusion: reply.conclusion })),
		unresolved: handoffs.flatMap(({ assignment, reply }) =>
			reply.unresolved.map((item) => ({ file: assignment.file, ...item }))),
	};
	const evidenceReview = reviewCitations(handoffs, evidenceReviewer);
	if (evidenceReview.state === "reviewed" && evidenceReview.reply.status !== "consistent") {
		summary.unresolved.push({ agentId: evidenceReview.reply.from, detail: evidenceReview.reply.conclusion });
	}
	const { path, version, sha256 } = profile;
	const report = { task, taskId, toolCallId, supervisor, profile: { path, version, sha256 }, handoffs, evidenceReview, summary };
	const config = { kind: "document-review", files, mode: "supervisor", modelVersion: "offline-no-model", tokenBudget: 0 };
	const result = summary.unavailable
		? { status: "failed", endReason: "material_unavailable" }
		: { status: "completed", endReason: "review_completed" };
	return finishRun(run, config, result, JSON.stringify(report, null, 2));
}

function proofreadFile(file) {
	let text;
	try {
		text = readTextBytes(file).toString("utf8");
	} catch (error) {
		return { status: "unavailable", citations: [], conclusion: "材料读取失败。", unresolved: [{ detail: error.message }] };
	}
	const lines = text.split(/\r\n|\r|\n/);
	const citations = [];
	const unresolved = [];
	let firstText;
	for (const [index, quote] of lines.entries()) {
		const line = index + 1;
		const details = [];
		if (/[ \t]+$/.test(quote)) details.push("行末有空格或制表符。");
		if (quote.trim() && quote === lines[index - 1]) details.push("与上一行文字完全相同，请确认是否重复。");
		if (/\b(?:TODO|TBD)\b/i.test(quote)) details.push("原文包含 TODO 或 TBD 标记，请确认内容是否完整。");
		if (details.length || citedField(quote)) {
			citations.push({ line, quote });
			for (const detail of details) unresolved.push({ line, detail });
		}
		if (!firstText && quote.trim()) firstText = { line, quote };
	}
	if (!firstText) unresolved.push({ detail: "缺少可供校对的正文。" });
	if (!citations.length && firstText) citations.push(firstText);
	const conclusion = unresolved.length
		? `发现 ${unresolved.length} 项需要确认的问题。`
		: "未发现行末空白、相邻重复行或 TODO/TBD 标记。";
	return { status: "reviewed", citations, conclusion, unresolved };
}
