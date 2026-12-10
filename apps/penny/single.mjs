// Run one reviewer's plan: read each listed text, review the saved evidence, then write a local report.
import { isUtf8 } from "node:buffer";
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { loadProfile } from "./offline-review/load.mjs";
import { createRun, digest, saveRecord } from "./records.mjs";

export async function singleRun(store, files, task) {
	const profile = await loadProfile("single");
	const { ids, location } = createRun(store);
	const record = {
		...ids, kind: "single-review", config: { mode: "single", modelVersion: "offline-no-model", task },
		profile: {
			path: profile.path, version: profile.version, sha256: profile.sha256, role: profile.roles[0].role,
			skills: [...profile.skills].map(([name, skill]) => ({ name, sha256: skill.sha256 })),
			readerVersion: profile.tools.get("read-record").version,
		},
		plan: {
			reads: files.map((file) => ({ file, status: "pending", attempts: [] })),
			review: { status: "pending" }, report: "pending",
		},
		result: { status: "incomplete", endReason: "plan_pending" },
	};
	saveRecord(location, record);
	const { plan } = record;
	const reader = profile.tools.get("read-record");
	for (const [index, read] of plan.reads.entries()) {
		const toolCallId = index === 0 ? record.toolCallId : `call-${randomUUID()}`;
		const attempt = await readEvidence(reader, read.file, toolCallId);
		read.attempts.push(attempt);
		read.status = attempt.status;
		saveRecord(location, record);
	}
	if (plan.reads.some((read) => read.status === "failed")) {
		record.result = { status: "incomplete", endReason: "input_read_failed" };
	} else {
		plan.review = { status: "completed", summary: "Quoted the first and last nonblank lines of each listed text. No model was called." };
		saveRecord(location, record);
		const report = renderReport(record);
		try {
			await writeFile(join(location, "output.txt"), report, { mode: 0o600, flag: "wx" });
			plan.report = "completed";
			record.result = { status: "completed", endReason: "report_written", outputSha256: digest(report) };
		} catch (error) {
			record.result = { status: "incomplete", endReason: "report_write_failed", detail: error.message };
		}
	}
	saveRecord(location, record);
	return { runId: record.runId, location, ...record.result };
}

async function readEvidence(reader, file, toolCallId) {
	try {
		// Only a listed path reaches the reader. Open nonblocking so a named pipe cannot stall the plan.
		const handle = await open(file, constants.O_RDONLY | constants.O_NONBLOCK);
		try {
			if (!(await handle.stat()).isFile()) throw new Error("Expected a regular file");
			const bytes = await reader.run(handle);
			if (!isUtf8(bytes)) throw new Error("Expected UTF-8 text");
			return { toolCallId, status: "completed", text: bytes.toString("utf8"), sha256: digest(bytes) };
		} finally {
			await handle.close();
		}
	} catch (error) {
		return { toolCallId, status: "failed", detail: error.message };
	}
}

function renderReport(record) {
	const sections = record.plan.reads.map(({ file, attempts }, index) => {
		const { text, sha256 } = attempts.at(-1);
		const lines = text.split(/\r\n|\r|\n/);
		const first = lines.findIndex((line) => line.trim());
		const last = lines.findLastIndex((line) => line.trim());
		const citations = first === last ? [first] : [first, last];
		const quote = first < 0 ? "No nonblank lines." :
			citations.map((i) => `Line ${i + 1}: ${JSON.stringify(lines[i])}`).join("\n");
		return `E${index + 1}: ${JSON.stringify(file)}\nSHA-256: ${sha256}\n${quote}`;
	});
	return [`Single review: ${record.runId}`, `Task: ${record.config.task}`,
		`Reviewer: ${record.agentId}`, ...sections,
		`Review (${record.config.modelVersion}): ${record.plan.review.summary}`,
		"Limitations: local text only. The source, collection time and current conditions were not independently verified.", "",
	].join("\n\n");
}
