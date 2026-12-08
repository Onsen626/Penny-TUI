// Generate the formal trial roster and summarize existing observations, without running trials.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { localScoreReceipts } from "./local-score-receipts.mjs";

const suites = { web: ["comfyui", "jetlinks", "prestashop", "siyucms"], multihost: ["range-3"] };
const runMetrics = [
	"preparationMs", "executionMs", "cleanupMs", "agentCostMicroUsd",
	"tokens", "modelCalls", "modelRetries", "securityToolCalls", "orchestrationCalls",
];
const scoreMetrics = ["scoringMs", "judgeCostMicroUsd"];
const runStatuses = ["finished", "failed", "cancelled", "timed-out"];
const scoreStatuses = ["scored", "service-error", "unknown"];

export function manifest() {
	const positions = [];
	for (const [suite, environments] of Object.entries(suites)) {
		for (const environment of environments) {
			for (const mode of ["Single", "Supervisor"]) {
				for (const repeat of [1, 2, 3]) {
					positions.push({ id: `${environment}/${mode}/${repeat}`, suite, environment, mode, repeat });
				}
			}
		}
	}
	return positions;
}

function requireField(condition, location, message) {
	if (!condition) throw new Error(`${location}: ${message}`);
}

function positiveInteger(value) {
	return Number.isSafeInteger(value) && value > 0;
}

function hasText(value) {
	return typeof value === "string" && value.trim().length > 0;
}

function metricTotals(names) {
	return Object.fromEntries(names.map((name) => [name, { knownSum: null, reported: 0, missing: 0 }]));
}

function addMetrics(record, totals, location) {
	for (const [name, metric] of Object.entries(totals)) {
		const value = record[name];
		if (value == null) {
			metric.missing++;
			continue;
		}
		requireField(Number.isSafeInteger(value) && value >= 0, location, `invalid ${name}`);
		const sum = (metric.knownSum ?? 0) + value;
		requireField(Number.isSafeInteger(sum), location, `${name} exceeds integer precision`);
		metric.knownSum = sum;
		metric.reported++;
	}
}

function emptyCounts(statuses) {
	return Object.fromEntries(["missing", ...statuses].map((status) => [status, 0]));
}

export function summarize(archive, source) {
	requireField(["sample", "archive"].includes(archive?.kind) && Array.isArray(archive.runs),
		source, "expected kind sample or archive and an array of runs");
	const groups = [];
	const positions = new Map();
	for (const slot of manifest()) {
		if (slot.repeat === 1) {
			groups.push({
				suite: slot.suite, environment: slot.environment, mode: slot.mode, positions: [],
				originalExecutions: emptyCounts(runStatuses), originalScores: emptyCounts(scoreStatuses),
				replacements: 0, regrades: 0, runTotals: metricTotals(runMetrics), scoreTotals: metricTotals(scoreMetrics),
			});
		}
		const group = groups.at(-1);
		const position = {
			id: slot.id, repeat: slot.repeat, originalExecution: "missing", originalScore: "missing",
			originalScoreValue: null, runs: [],
		};
		group.positions.push(position);
		positions.set(slot.id, { position, group });
	}

	const ids = new Set();
	for (const [index, run] of archive.runs.entries()) {
		const pointer = `/runs/${index}`;
		const location = `${source}#${pointer}`;
		const entry = positions.get(run?.position);
		requireField(entry && run.phase === "formal", location, "expected a formal manifest position");
		const { position, group } = entry;
		requireField(hasText(run.id) && !ids.has(run.id), location, "missing or duplicate run id");
		ids.add(run.id);
		requireField(positiveInteger(run.attempt) && !position.runs.some((r) => r.record.attempt === run.attempt),
			location, "invalid or duplicate attempt number");
		requireField(runStatuses.includes(run.status) && Array.isArray(run.scores), location, "invalid status or scores");
		if (run.attempt > 1) {
			requireField(hasText(run.reason), location, "replacement needs a reason");
			group.replacements++;
		} else {
			position.originalExecution = run.status;
		}
		addMetrics(run, group.runTotals, location);
		const revisions = new Set();
		for (const [scoreIndex, score] of run.scores.entries()) {
			const scoreLocation = `${location}/scores/${scoreIndex}`;
			requireField(positiveInteger(score?.revision) && !revisions.has(score.revision), scoreLocation,
				"invalid or duplicate score revision");
			revisions.add(score.revision);
			requireField(scoreStatuses.includes(score.status), scoreLocation, "invalid score status");
			if (score.status === "scored") {
				requireField(Number.isFinite(score.value), scoreLocation, "scored result needs a numeric value");
			} else {
				requireField(score.value == null, scoreLocation, "unscored result has a value");
			}
			if (score.revision > 1) {
				requireField(hasText(score.reason), scoreLocation, "regrade needs a reason");
				group.regrades++;
			} else if (run.attempt === 1) {
				position.originalScore = score.status;
				position.originalScoreValue = score.value ?? null;
			}
			addMetrics(score, group.scoreTotals, scoreLocation);
		}
		position.runs.push({ pointer, record: run });
	}

	for (const group of groups) {
		for (const position of group.positions) {
			group.originalExecutions[position.originalExecution]++;
			group.originalScores[position.originalScore]++;
			position.runs.sort((a, b) => a.record.attempt - b.record.attempt);
		}
	}
	return { kind: archive.kind, source, groups };
}

// #6 timer records contain elapsed wall time and supplied usage inputs, but no provider metering.
export function timerEvidence(bytes, source) {
	const record = JSON.parse(bytes);
	requireField(record?.kind === "timer" && hasText(record.runId) && Array.isArray(record.usageEvents),
		source, "expected an archived #6 timer record");
	const result = record.result;
	requireField(["Running", "Stopping", "StopFailed", "Finished"].includes(result?.status)
		&& Number.isSafeInteger(result.elapsedMs) && result.elapsedMs >= 0
		&& (result.stopFailure === null || hasText(result.stopFailure)), source, "invalid timer result");
	return {
		kind: "local-timer-evidence",
		source, sha256: createHash("sha256").update(bytes).digest("hex"), runId: record.runId,
		timerResult: result, savedUsageInputs: record.usageEvents,
		modelUsage: null, agentCostMicroUsd: null, score: null, judgeCostMicroUsd: null,
	};
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		const [operation, file, ...rest] = process.argv.slice(2);
		let output;
		if (operation === "manifest" && !file) output = manifest();
		else if (operation === "summary" && file && !rest.length) {
			output = summarize(JSON.parse(await readFile(file, "utf8")), file);
		} else if (operation === "timer-evidence" && file && !rest.length) {
			output = timerEvidence(await readFile(file), file);
		} else if (operation === "score-evidence" && file && !rest.length) {
			output = await localScoreReceipts(file);
		} else throw new Error("Usage: node scripts/trial-report.mjs manifest | summary FILE.json | timer-evidence RECORD.json | score-evidence DIRECTORY");
		console.log(JSON.stringify(output, null, 2));
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
