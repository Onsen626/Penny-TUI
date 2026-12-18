// Register local assessments against saved run records and export their evidence.
import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { isDeepStrictEqual } from "node:util";
import { FindingError, loadFindingRun } from "./finding-run.mjs";
import { readRegularFile, SUPERVISOR_FORMAT } from "./records.mjs";

export { FindingError };

function readJson(path) {
	const bytes = readRegularFile(path);
	if (!isUtf8(bytes)) throw new FindingError("invalid_record", `Expected UTF-8 JSON in ${path}`);
	try {
		return JSON.parse(bytes.toString("utf8"));
	} catch (error) {
		throw new FindingError("invalid_record", `${path}: ${error.message}`);
	}
}

function text(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function submitter(dir, { record, expertIds }, session) {
	if (record.format === SUPERVISOR_FORMAT) throw new FindingError("invalid_record", "This submission format does not support Supervisor archives");
	if (session === "main") {
		const role = record.config.mode === "supervisor" ? "supervisor" : "main";
		return { agentId: record.agentId, taskId: record.taskId, role };
	}
	if (record.config.kind === "document-review") {
		if (!expertIds.has(session)) throw new FindingError("unknown_session", "Unknown reviewer in the saved handoffs");
		return { agentId: session, taskId: record.taskId, role: "expert" };
	}
	const path = join(dir, "experts.json");
	if (record.config.mode !== "supervisor" || !existsSync(path))
		throw new FindingError("unknown_session", "No saved expert session for this run");
	const roster = readJson(path);
	if (
		roster?.runId !== record.runId ||
		roster.taskId !== record.taskId ||
		!Array.isArray(roster.agentIds) ||
		!roster.agentIds.every((id) => text(id) && id !== record.agentId && id !== "main") ||
		new Set(roster.agentIds).size !== roster.agentIds.length
	)
		throw new FindingError("invalid_record", `Invalid expert session record: ${path}`);
	if (!roster.agentIds.includes(session)) throw new FindingError("unknown_session", "Unknown expert instance");
	return { agentId: session, taskId: roster.taskId, role: "expert" };
}

const reportTextFields = ["prerequisites", "verificationSummary", "remediation", "retest"];
const optionalListFields = ["unresolved", "cve", "cwe", "affectedVersions"];
const draftFields = [
	"title",
	"description",
	"impact",
	"location",
	"severity",
	"proof",
	"assessmentSource",
	"evidence",
	...reportTextFields,
	...optionalListFields,
];

function readDraft(file, evidenceIndex) {
	const draft = readJson(file);
	if (
		!draft ||
		typeof draft !== "object" ||
		Array.isArray(draft) ||
		Object.keys(draft).some((key) => !draftFields.includes(key))
	)
		throw new FindingError("invalid_record", "Expected a Finding draft with only documented fields");
	for (const key of ["title", "description", "impact", "location", "assessmentSource"]) {
		if (!text(draft[key])) throw new FindingError("invalid_record", `Missing or empty ${key}`);
	}
	for (const key of reportTextFields) {
		if (draft[key] !== undefined && !text(draft[key]))
			throw new FindingError("invalid_record", `Expected nonempty text in ${key}`);
	}
	if (
		!["info", "low", "medium", "high", "critical"].includes(draft.severity) ||
		!["unconfirmed", "confirmed", "exploited"].includes(draft.proof)
	)
		throw new FindingError("invalid_record", "Unknown severity or proof");
	for (const key of optionalListFields) {
		if (draft[key] !== undefined && !(Array.isArray(draft[key]) && draft[key].every(text)))
			throw new FindingError("invalid_record", `Expected an array of nonempty strings in ${key}`);
	}
	if (!Array.isArray(draft.evidence) || (draft.proof !== "unconfirmed" && !draft.evidence.length))
		throw new FindingError("invalid_record", "Only an unconfirmed Finding may have an empty evidence array");
	for (const id of draft.evidence) {
		if (!evidenceIndex.some((entry) => entry.evidenceId === id))
			throw new FindingError("invalid_evidence", "Expected a saved evidence reference from this run");
	}
	return draft;
}

const schema = `CREATE TABLE IF NOT EXISTS revisions (
	runId TEXT NOT NULL, findingId TEXT NOT NULL, revision INTEGER NOT NULL,
	request TEXT NOT NULL, agentId TEXT NOT NULL, taskId TEXT NOT NULL, role TEXT NOT NULL,
	receivedAt TEXT NOT NULL, draft TEXT NOT NULL,
	PRIMARY KEY (runId, findingId, revision), UNIQUE (runId, agentId, request)
)`;

export function registerFinding({ store, runId, findingId, session, request, file }) {
	const dir = join(store, runId);
	const run = loadFindingRun(store, runId);
	const actor = submitter(dir, run, session);
	const draft = readDraft(file, run.evidenceIndex);
	return saveRevision(dir, runId, actor, request, draft, findingId);
}

export function registerReportLine({ store, runId, evidenceId }) {
	const run = loadFindingRun(store, runId);
	const ref = run.evidenceIndex.find((item) => item.evidenceId === evidenceId);
	if (run.record.format !== SUPERVISOR_FORMAT || !ref)
		throw new FindingError("invalid_evidence", "The selected report line is no longer available");
	return saveReportObservation(store, runId, ref);
}

export function registerMarkedReportLines(store, runId, lineNumbers) {
	const run = loadFindingRun(store, runId);
	const byLine = new Map(run.evidenceIndex.map((ref) => [ref.sourceLine, ref]));
	for (const number of lineNumbers) {
		const ref = byLine.get(number);
		if (!ref?.sourceText?.startsWith("- [Finding] ")) throw new FindingError("invalid_evidence", "Report marker changed");
		saveReportObservation(store, runId, ref, ref.sourceText.slice("- [Finding] ".length).trim());
	}
}

function saveReportObservation(store, runId, ref, markedTitle) {
	const actor = markedTitle ? { agentId: "report-marker", role: "report", taskId: runId }
		: { agentId: "local-reviewer", role: "reviewer", taskId: runId };
	const draft = {
		title: markedTitle ?? ref.sourceText.trim(), description: ref.sourceText, location: `supervisor.json · 报告第 ${ref.sourceLine} 行`,
		impact: "待复核", severity: "info", proof: "unconfirmed", assessmentSource: markedTitle ? "Supervisor 最终报告的显式标记" : "人工复核已保存的报告",
		evidence: [ref.evidenceId],
	};
	return saveRevision(join(store, runId), runId, actor, ref.evidenceId, draft);
}

function saveRevision(dir, runId, actor, request, draft, findingId) {
	const db = new DatabaseSync(join(dir, "findings.sqlite"));
	try {
		db.exec(schema);
		db.exec("BEGIN IMMEDIATE");
		const previous = db
			.prepare("SELECT * FROM revisions WHERE runId=? AND agentId=? AND request=?")
			.get(runId, actor.agentId, request);
		if (previous) {
			const sameOperation = findingId
				? previous.findingId === findingId && previous.revision > 1
				: previous.revision === 1;
			if (!sameOperation || !isDeepStrictEqual(JSON.parse(previous.draft), draft))
				throw new FindingError("request_conflict", "This submission key was used for another operation or draft");
			return {
				state: "duplicate",
				findingId: previous.findingId,
				revision: previous.revision,
				receivedAt: previous.receivedAt,
			};
		}
		const id = findingId ?? `finding-${randomUUID()}`;
		let revision = 1;
		if (findingId) {
			const latest = db
				.prepare("SELECT MAX(revision) AS n FROM revisions WHERE runId=? AND findingId=?")
				.get(runId, id);
			if (latest.n === null) throw new FindingError("unknown_finding", "Finding does not belong to this run");
			revision += latest.n;
		}
		const receivedAt = new Date().toISOString();
		db.prepare(
			"INSERT INTO revisions (runId, findingId, revision, request, agentId, taskId, role, receivedAt, draft) VALUES (?,?,?,?,?,?,?,?,?)",
		).run(runId, id, revision, request, actor.agentId, actor.taskId, actor.role, receivedAt, JSON.stringify(draft));
		db.exec("COMMIT");
		return { state: "recorded", findingId: id, revision, receivedAt };
	} finally {
		db.close(); // Closing also rolls back an uncommitted submission.
	}
}

export function exportReport(args) {
	return readFindingReport(args).report;
}

export function readFindingReport({ store, runId }) {
	const { record, output, taskSummary, unresolved, evidenceIndex } = loadFindingRun(store, runId);
	const dir = join(store, runId);
	const databasePath = join(dir, "findings.sqlite");
	const findings = new Map();
	if (existsSync(databasePath)) {
		const db = new DatabaseSync(databasePath, { readOnly: true });
		try {
			for (const row of db.prepare("SELECT * FROM revisions WHERE runId=? ORDER BY rowid").iterate(runId)) {
				const { findingId, revision, agentId, role, taskId, receivedAt, request, draft } = row;
				if (!findings.has(findingId)) findings.set(findingId, { findingId, history: [] });
				findings.get(findingId).history.push({
					revision,
					...(record.format === SUPERVISOR_FORMAT
						? { registrationMode: role === "report" ? "report_marker" : "report_review", submittedBy: { agentId, role, taskId } }
						: record.kind === "single-review" || record.config.kind === "document-review"
						? { registrationMode: "offline_import", sessionContext: { agentId, role, taskId } }
						: { submittedBy: { agentId, role, taskId } }),
					receivedAt,
					request,
					...JSON.parse(draft),
				});
			}
		} finally {
			db.close();
		}
	}
	for (const { findingId, history } of findings.values()) {
		const latest = history.at(-1);
		const items = latest.unresolved ?? [];
		for (const detail of items) unresolved.push({ findingId, detail });
		if (latest.proof === "unconfirmed" && !items.length)
			unresolved.push({ findingId, detail: "Unconfirmed finding" });
	}
	return {
		record,
		output,
		report: {
			runId,
			taskSummary,
			unresolved,
			findings: [...findings.values()],
			findingRecordsPath: findings.size ? databasePath : null,
			evidenceIndex,
		},
	};
}
