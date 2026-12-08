// Decide whether two local documents need an independent check of their quoted fields.
import { randomUUID } from "node:crypto";
import { readTextBytes } from "./records.mjs";

// Named fields such as "Opening time: 09:00" or "开放时间：09:00" can be compared across documents.
export function citedField(quote) {
	const match = /^\s*([\p{L}][\p{L}\p{N} _-]*?)\s*[:：]\s*(.*?)\s*$/u.exec(quote);
	if (!match || /^(TODO|TBD)$/i.test(match[1]) || match[2].startsWith("//")) return;
	return { name: match[1], value: match[2] };
}

export function reviewCitations(handoffs, role) {
	const fields = new Map();
	const missing = [];
	for (const { assignment: { file }, reply } of handoffs) {
		if (!reply.citations.length) missing.push(file);
		for (const { quote } of reply.citations) {
			const field = citedField(quote);
			if (!field) continue;
			const entries = fields.get(field.name) ?? [];
			entries.push({ file, value: field.value });
			fields.set(field.name, entries);
		}
	}
	const disputed = [];
	for (const [name, entries] of fields) {
		if (!entries[0].value || new Set(entries.map((entry) => entry.file)).size !== 2 ||
			entries.some((entry) => entry.value !== entries[0].value)) disputed.push(name);
	}
	if (!missing.length && !disputed.length) return { method: "local-rules", state: "not_needed" };

	const { taskId, supervisorId } = handoffs[0].assignment;
	const assignment = { taskId, supervisorId, reviewer: { ...role, agentId: `agent-${randomUUID()}` },
		files: handoffs.map(({ assignment }) => assignment.file), missing, disputed };
	const reply = checkSources(assignment);
	return { method: "local-rules", state: "reviewed", assignment, reply };
}

// Only the two selected files can be reopened. No text in either file selects a path, tool or recipient.
function checkSources({ files, disputed, reviewer, supervisorId, taskId }) {
	const citations = [];
	const issues = [];
	for (const file of files) {
		let lines;
		try {
			lines = readTextBytes(file).toString("utf8").split(/\r\n|\r|\n/);
		} catch (error) {
			issues.push(`${file}: ${error.message}`);
			continue;
		}
		const first = lines.findIndex((line) => line.trim());
		if (first < 0) {
			issues.push(`${file}: no quotable text`);
			continue;
		}
		if (!disputed.length) citations.push({ file, line: first + 1, quote: lines[first] });
		const found = new Set();
		for (const [index, quote] of lines.entries()) {
			const field = citedField(quote);
			if (!field || !disputed.includes(field.name)) continue;
			citations.push({ file, line: index + 1, quote, field: field.name, value: field.value });
			if (field.value) found.add(field.name);
		}
		for (const name of disputed) if (!found.has(name)) issues.push(`${file}: missing value for ${name}`);
	}
	const incomplete = issues.length > 0;
	for (const name of disputed) {
		const values = new Set(citations.filter((entry) => entry.field === name && entry.value)
			.map((entry) => entry.value.replace(/\s+/gu, " ")));
		if (values.size > 1) issues.push(`${name}: conflicting values ${[...values].map((value) => JSON.stringify(value)).join(" / ")}`);
	}
	const conclusion = issues.length ? issues.join("; ") : "Source lines agree after normalizing spacing.";
	return { taskId, from: reviewer.agentId, to: supervisorId,
		status: incomplete ? "insufficient" : issues.length ? "conflict" : "consistent", citations, conclusion };
}
