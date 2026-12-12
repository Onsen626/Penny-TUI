// Locate evidence and its producer in an existing offline Run, without reopening its input files.
import { join } from "node:path";
import { digest, readArchivedRun } from "./records.mjs";

export class FindingError extends Error {
	constructor(state, detail) {
		super(detail);
		this.state = state;
	}
}

export function loadFindingRun(store, runId) {
	const saved = readArchivedRun(store, runId);
	if (saved.state !== "available") throw new FindingError(saved.state, saved.location);
	if (saved.kind === "supervisor") {
		const { record, output } = saved;
		const path = join(store, runId, "supervisor.json");
		const evidenceIndex = [];
		for (const [index, sourceText] of record.report.split("\n").entries()) {
			if (!sourceText.trim()) continue;
			const sourceLine = index + 1;
			const sha256 = digest(sourceText);
			evidenceIndex.push({ runId, evidenceId: `${runId}/report:${sourceLine}:${sha256}`, sourceLine,
				sourceText, sha256, outputPath: path, recordPath: path });
		}
		return { record, output, evidenceIndex, unresolved: [],
			taskSummary: { runId, status: record.status, endReason: record.endReason, reportPath: path } };
	}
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
		taskSummary.inputs = record.config.files;
		taskSummary.reportPath = outputPath;
		taskSummary.conclusions = [];
		evidenceIndex.push({ ...context, evidenceId: toolCallId, toolCallId, outputPath, sha256: result.outputSha256 });
		for (const [i, handoff] of report.handoffs.entries()) {
			const { assignment, reply } = handoff;
			const reviewerId = assignment.reviewer.agentId;
			if (
				!reviewerId.trim() ||
				reviewerId === agentId ||
				reviewerId === "main" ||
				expertIds.has(reviewerId) ||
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
			indexCitations(reply.citations, `/handoffs/${i}/reply/citations`, reviewerId, assignment.file);
		}
		const review = report.evidenceReview;
		if (review?.state === "reviewed") {
			const { from, status, conclusion, citations } = review.reply;
			expertIds.add(from);
			taskSummary.conclusions.push({ agentId: from, files: record.config.files, status, detail: conclusion });
			if (status !== "consistent") unresolved.push({ taskId, agentId: from, detail: conclusion });
			indexCitations(citations, "/evidenceReview/reply/citations", from);
		}
		function indexCitations(citations, pointer, producer, file) {
			for (const [index, citation] of citations.entries()) {
				if (!Number.isSafeInteger(citation?.line) || citation.line < 1 || typeof citation.quote !== "string")
					throw invalid();
				const jsonPointer = `${pointer}/${index}/quote`;
				evidenceIndex.push({ ...context, agentId: producer, toolCallId, evidenceId: `${toolCallId}#${jsonPointer}`,
					outputPath, jsonPointer, sourceFile: file ?? citation.file, sourceLine: citation.line });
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
	return { record, output, expertIds, evidenceIndex, taskSummary, unresolved };
}

export function archivedEvidenceText({ record, output }, reference) {
	if (reference.sourceText !== undefined) return reference.sourceText;
	if (!reference.jsonPointer) return output.text ?? JSON.stringify(output.report, null, 2);
	// The index emits only plain property names and array offsets into the already validated archive.
	let value = reference.outputPath === reference.recordPath ? record : output.report;
	for (const segment of reference.jsonPointer.slice(1).split("/")) value = value[segment];
	return value;
}
