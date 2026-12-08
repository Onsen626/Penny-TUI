// Locate evidence and its producer in an existing offline Run, without reopening its input files.
import { join } from "node:path";
import { showRun } from "./records.mjs";

export class FindingError extends Error {
	constructor(state, detail) {
		super(detail);
		this.state = state;
	}
}

export function loadFindingRun(store, runId) {
	const saved = showRun(store, runId);
	if (saved.state !== "available") throw new FindingError(saved.state, saved.location);
	const { record, output } = saved;
	const { taskId, agentId, toolCallId, result } = record;
	const dir = join(store, runId);
	const recordPath = join(dir, "record.json");
	const outputPath = join(dir, "output.txt");
	const context = { runId, taskId, agentId, recordPath };
	const taskSummary = { taskId, ...result, recordPath };
	const unresolved = [];
	const evidenceIndex = [];
	const expertIds = new Set();
	if (record.kind === "single-review") {
		const { reads, review } = record.plan;
		taskSummary.inputs = reads.map((read) => read.file);
		taskSummary.review = review;
		if (result.status === "completed") taskSummary.reportPath = outputPath;
		else unresolved.push({ taskId, detail: result.detail ?? review.detail ?? result.endReason });
		for (const [i, read] of reads.entries()) {
			for (const [j, attempt] of read.attempts.entries()) {
				if (attempt.status !== "completed") continue;
				evidenceIndex.push({
					...context,
					evidenceId: attempt.toolCallId,
					toolCallId: attempt.toolCallId,
					outputPath: recordPath,
					jsonPointer: `/plan/reads/${i}/attempts/${j}/text`,
					sha256: attempt.sha256,
				});
			}
		}
	} else if (record.config.kind === "document-review") {
		const { report } = output;
		const invalid = () => new FindingError("corrupt", outputPath);
		if (
			report?.taskId !== taskId ||
			report.toolCallId !== toolCallId ||
			report.supervisor?.agentId !== agentId ||
			!Array.isArray(report.handoffs) ||
			report.handoffs.length !== record.config.files.length
		)
			throw invalid();
		taskSummary.inputs = record.config.files;
		taskSummary.reportPath = outputPath;
		taskSummary.conclusions = [];
		evidenceIndex.push({ ...context, evidenceId: toolCallId, toolCallId, outputPath, sha256: result.outputSha256 });
		for (const [i, handoff] of report.handoffs.entries()) {
			const assignment = handoff?.assignment;
			const reply = handoff?.reply;
			const reviewerId = assignment?.reviewer?.agentId;
			if (
				typeof reviewerId !== "string" ||
				!reviewerId.trim() ||
				reviewerId === agentId ||
				reviewerId === "main" ||
				expertIds.has(reviewerId) ||
				assignment.taskId !== taskId ||
				assignment.supervisorId !== agentId ||
				assignment.sequence !== i + 1 ||
				assignment.file !== record.config.files[i] ||
				reply?.taskId !== taskId ||
				reply.to !== agentId ||
				reply.from !== reviewerId ||
				!["reviewed", "unavailable"].includes(reply.status) ||
				!Array.isArray(reply.citations) ||
				!Array.isArray(reply.unresolved) ||
				typeof reply.conclusion !== "string" ||
				(reply.status === "unavailable" && reply.citations.length)
			)
				throw invalid();
			expertIds.add(reviewerId);
			taskSummary.conclusions.push({
				agentId: reviewerId,
				file: assignment.file,
				status: reply.status,
				detail: reply.conclusion,
			});
			for (const item of reply.unresolved) {
				if (typeof item?.detail !== "string") throw invalid();
				unresolved.push({ taskId, agentId: reviewerId, file: assignment.file, detail: item.detail });
			}
			for (const [j, citation] of reply.citations.entries()) {
				if (!Number.isSafeInteger(citation?.line) || citation.line < 1 || typeof citation.quote !== "string")
					throw invalid();
				const jsonPointer = `/handoffs/${i}/reply/citations/${j}/quote`;
				evidenceIndex.push({
					...context,
					agentId: reviewerId,
					toolCallId,
					evidenceId: `${toolCallId}#${jsonPointer}`,
					outputPath,
					jsonPointer,
					sourceFile: assignment.file,
					sourceLine: citation.line,
				});
			}
		}
	} else {
		taskSummary.input = record.config.file;
		if (result.status === "completed")
			evidenceIndex.push({
				...context,
				evidenceId: toolCallId,
				toolCallId,
				outputPath,
				sha256: result.outputSha256,
			});
		else unresolved.push({ taskId, detail: result.detail });
	}
	return { record, expertIds, evidenceIndex, taskSummary, unresolved };
}
