// Store and read the complete result of one offline UTF-8 file read.
import { isUtf8 } from "node:buffer";
import { createHash, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, mkdirSync, openSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { validSingleRecord } from "./single-record.mjs";

const runIdPattern = /^run-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function localPath(value, cwd = process.cwd()) {
	if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^[\\/]{2}/.test(value)) {
		throw new Error("Expected a local filesystem path");
	}
	return resolve(cwd, value);
}

export function isRunId(value) {
	return typeof value === "string" && runIdPattern.test(value);
}

export function isMode(value) {
	return value === "single" || value === "supervisor";
}

export function isBudget(value) {
	return Number.isSafeInteger(value) && value >= 0;
}

export const SUPERVISOR_FORMAT = "penny-supervisor.v1";

/** Write one supervisor report in its own file; never touch the offline record.json schema. */
export function saveSupervisorRecord(store, record) {
	const location = join(store, record.runId);
	mkdirSync(location, { recursive: true, mode: 0o700 });
	const temp = join(location, "supervisor.tmp");
	writeFileSync(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
	renameSync(temp, join(location, "supervisor.json"));
	return { runId: record.runId, location };
}

function identifiers(runId) {
	const suffix = runId.slice(4);
	return { runId, taskId: `task-${suffix}`, agentId: `agent-${suffix}`, toolCallId: `call-${suffix}` };
}

export function digest(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

export function readRegularFile(path) {
	// Opening a FIFO for a regular blocking read would wait for another writer before we could inspect it.
	const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK);
	try {
		if (!fstatSync(fd).isFile()) throw new Error("Expected a regular file");
		return readFileSync(fd);
	} finally {
		closeSync(fd);
	}
}

export function createRun(store) {
	const ids = identifiers(`run-${randomUUID()}`);
	const location = join(store, ids.runId);
	mkdirSync(store, { recursive: true, mode: 0o700 });
	mkdirSync(location, { mode: 0o700 });
	return { ids, location };
}

export function saveRecord(location, record) {
	const temp = join(location, "record.tmp");
	writeFileSync(temp, JSON.stringify(record, null, 2), { mode: 0o600 });
	renameSync(temp, join(location, "record.json"));
}

export function readTextBytes(path) {
	const bytes = readRegularFile(path);
	if (!isUtf8(bytes)) throw new Error("Expected UTF-8 text");
	return bytes;
}

export function finishRun({ ids, location }, config, result, output) {
	if (output !== undefined) {
		writeFileSync(join(location, "output.txt"), output, { mode: 0o600 });
		result = { ...result, outputSha256: digest(output) };
	}
	const record = { ...ids, config, result };
	saveRecord(location, record);
	return { runId: ids.runId, status: result.status, endReason: result.endReason, location };
}

export function startRun(store, config) {
	const run = createRun(store);
	let bytes;
	let result;
	try {
		bytes = readTextBytes(config.file);
		result = { status: "completed", endReason: "file_read" };
	} catch (error) {
		result = { status: "failed", endReason: "input_read_failed", detail: error.message };
	}
	return finishRun(run, config, result, bytes);
}

function validRecord(record, runId) {
	// The JSON on disk is editable: check its fields and their relationship to the requested run.
	const ids = identifiers(runId);
	const config = record?.config;
	const result = record?.result;
	if (!Object.entries(ids).every(([key, value]) => record?.[key] === value)) return false;
	if (record.kind === "single-review") return validSingleRecord(record);
	const hashedOutput = typeof result?.outputSha256 === "string" && /^[a-f0-9]{64}$/.test(result.outputSha256);
	if (config?.kind === "document-review") {
		return (
			config.mode === "supervisor" &&
			config.modelVersion === "offline-no-model" &&
			config.tokenBudget === 0 &&
			Array.isArray(config.files) &&
			config.files.length === 2 &&
			config.files[0] !== config.files[1] &&
			config.files.every((file) => typeof file === "string" && file.length > 0) &&
			hashedOutput &&
			((result.status === "completed" && result.endReason === "review_completed") ||
				(result.status === "failed" && result.endReason === "material_unavailable"))
		);
	}
	return (
		typeof config?.file === "string" &&
		config.file.length > 0 &&
		isMode(config.mode) &&
		typeof config.modelVersion === "string" &&
		config.modelVersion.trim().length > 0 &&
		isBudget(config.tokenBudget) &&
		((result?.status === "completed" && result.endReason === "file_read" && hashedOutput) ||
			(result?.status === "failed" && result.endReason === "input_read_failed" && typeof result.detail === "string"))
	);
}

// A reviewer view must show the assignment and reply for that agent in the selected task.
function validDocumentHandoffs(report, record) {
	if (
		report?.taskId !== record.taskId ||
		report.toolCallId !== record.toolCallId ||
		report.supervisor?.agentId !== record.agentId ||
		!Array.isArray(report.handoffs) ||
		report.handoffs.length !== 2
	)
		return false;
	const basicValid = report.handoffs.every((handoff, index) => {
		const assignment = handoff?.assignment;
		const reply = handoff?.reply;
		return (
			assignment?.sequence === index + 1 &&
			assignment.taskId === record.taskId &&
			assignment.file === record.config.files[index] &&
			assignment.supervisorId === record.agentId &&
			typeof assignment.reviewer?.agentId === "string" &&
			reply?.taskId === record.taskId &&
			reply.from === assignment.reviewer.agentId &&
			reply.to === record.agentId
		);
	});
	if (!basicValid) return false;
	const review = report.evidenceReview;
	if (review === undefined) return true; // Original #5 reports contain only the two mandatory handoffs.
	if (review?.method !== "local-rules") return false;
	if (review.state === "not_needed") return review.assignment === undefined && review.reply === undefined;
	if (review.state !== "reviewed") return false;
	const { assignment, reply } = review;
	const reviewer = assignment?.reviewer;
	return assignment?.taskId === record.taskId && assignment.supervisorId === record.agentId &&
		Array.isArray(assignment.files) && assignment.files.length === 2 &&
		assignment.files.every((file, index) => file === record.config.files[index]) &&
		reviewer?.role === "evidence-reviewer" && typeof reviewer.agentId === "string" && reviewer.agentId.startsWith("agent-") &&
		reviewer.agentId !== record.agentId && report.handoffs.every((item) => item.assignment.reviewer.agentId !== reviewer.agentId) &&
		reply?.taskId === record.taskId && reply.from === reviewer.agentId && reply.to === record.agentId &&
		["consistent", "conflict", "insufficient"].includes(reply.status) && typeof reply.conclusion === "string" &&
		Array.isArray(reply.citations) && reply.citations.every((item) => record.config.files.includes(item?.file) &&
			Number.isSafeInteger(item.line) && item.line > 0 && typeof item.quote === "string");
}

function validSupervisorRecord(record, runId) {
	if (record?.format !== SUPERVISOR_FORMAT || record.runId !== runId) return false;
	if (!["objective", "model", "report"].every((key) => typeof record[key] === "string" && record[key].length))
		return false;
	if (!Array.isArray(record.scope) || !record.scope.length) return false;
	if (record.scope.some((item) => typeof item !== "string" || !item.trim())) return false;
	if (!Number.isFinite(record.startedAt) || !Number.isFinite(record.endedAt)) return false;
	if (record.endedAt < record.startedAt) return false;
	if (!["completed", "cancelled", "failed"].includes(record.status)) return false;
	if (!["delivered", "no_deliverable", "cancelled", "stop_failed", "error"].includes(record.endReason)) return false;
	if (!Array.isArray(record.transfers)) return false;
	if (record.transfers.some((item) => !item || typeof item.agent !== "string" || typeof item.task !== "string"))
		return false;
	if (
		record.transfers.some((item) => {
			if (item.objective !== undefined && typeof item.objective !== "string") return true;
			for (const key of ["scope", "known_facts", "constraints"]) {
				if (
					item[key] !== undefined &&
					(!Array.isArray(item[key]) || item[key].some((value) => typeof value !== "string"))
				)
					return true;
			}
			return item.expected_output !== undefined && typeof item.expected_output !== "string";
		})
	)
		return false;
	if (
		record.transfers.some(
			(item) =>
				item.executionIds !== undefined &&
				(!Array.isArray(item.executionIds) || item.executionIds.some((id) => typeof id !== "string")),
		)
	)
		return false;
	if (!Array.isArray(record.executions) || record.executions.some((item) => typeof item !== "string")) return false;
	return true;
}

export function showRun(store, runId) {
	const saved = readArchivedRun(store, runId);
	// The history menu needs the recorded role label; finding exports only need the producer ID.
	if (saved.state === "available" && saved.kind !== "supervisor" && saved.record.config.kind === "document-review" &&
		!saved.output.report.handoffs.every(({ assignment }) => typeof assignment.reviewer.role === "string")) {
		return { state: "corrupt", location: join(store, runId, "output.txt"), record: saved.record };
	}
	return saved;
}

export function readArchivedRun(store, runId) {
	const location = join(store, runId);
	const directory = statSync(location, { throwIfNoEntry: false });
	if (!directory) return { state: "not_generated", location };
	if (!directory.isDirectory()) return { state: "corrupt", location };

	// Supervisor runs use their own file and format; the offline record.json stays untouched.
	const supervisorPath = join(location, "supervisor.json");
	const supervisorFile = statSync(supervisorPath, { throwIfNoEntry: false });
	if (supervisorFile?.isFile()) {
		const bytes = readRegularFile(supervisorPath);
		let record;
		try {
			record = JSON.parse(bytes.toString("utf8"));
		} catch (error) {
			if (error instanceof SyntaxError) return { state: "corrupt", location: supervisorPath };
			throw error;
		}
		if (!isUtf8(bytes) || !validSupervisorRecord(record, runId))
			return { state: "corrupt", location: supervisorPath };
		return { state: "available", kind: "supervisor", record, output: { state: "available", text: record.report } };
	}

	const recordPath = join(location, "record.json");
	let bytes;
	try {
		bytes = readRegularFile(recordPath);
	} catch (error) {
		if (error.code === "ENOENT") return { state: "missing", location: recordPath };
		throw error;
	}
	let record;
	try {
		record = JSON.parse(bytes.toString("utf8"));
	} catch (error) {
		if (error instanceof SyntaxError) return { state: "corrupt", location: recordPath };
		throw error;
	}
	if (!isUtf8(bytes) || !validRecord(record, runId)) return { state: "corrupt", location: recordPath };
	if (record.result.status !== "completed" && record.config.kind !== "document-review")
		return { state: "available", record, output: { state: "not_generated" } };

	const outputPath = join(location, "output.txt");
	try {
		bytes = readRegularFile(outputPath);
	} catch (error) {
		if (error.code === "ENOENT") return { state: "missing", location: outputPath, record };
		throw error;
	}
	if (digest(bytes) !== record.result.outputSha256 || !isUtf8(bytes))
		return { state: "corrupt", location: outputPath, record };
	const text = bytes.toString("utf8");
	if (record.config.kind === "document-review") {
		let report;
		try {
			report = JSON.parse(text);
		} catch {
			return { state: "corrupt", location: outputPath, record };
		}
		if (!validDocumentHandoffs(report, record)) return { state: "corrupt", location: outputPath, record };
		return { state: "available", record, output: { state: "available", report } };
	}
	return { state: "available", record, output: { state: "available", text } };
}
