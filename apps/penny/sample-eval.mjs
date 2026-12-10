// Submit a saved report to a loopback fixture and archive the exact submission and reply.
import { once } from "node:events";
import { copyFileSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { localPath } from "./records.mjs";

// directory must be new: each attempt keeps its own submission and receipt.
export async function submitSample({ reportPath, config, port, directory }) {
	const route = { web: "/sample/web", "multi-host": "/sample/multi-host" }[config.kind];
	if (!route) throw new Error("Unknown sample contract");
	mkdirSync(directory);
	const active = join(directory, "active-report.json");
	copyFileSync(reportPath, active);
	const report = JSON.parse(readFileSync(active, "utf8"));
	const submission = JSON.stringify({ config, report });
	writeFileSync(join(directory, "submission.json"), submission);
	saveJson(join(directory, "config.json"), config);

	const submittedAt = new Date().toISOString();
	let response;
	let transportError;
	try {
		response = await postReport(port, route, submission);
	} catch (error) {
		transportError = error.message;
	}
	const finishedAt = new Date().toISOString();
	if (response) writeFileSync(join(directory, "response.raw"), response.bytes);
	const receipt = {
		source: "local-fixture",
		submission: { route, submittedAt, result: response ? "responded" : "transport_error" },
		response: response ? { httpStatus: response.status, file: "response.raw" } : null,
		scoring: { finishedAt, ...interpretReply(response, transportError) },
		cleanup: { state: "pending" },
	};
	const receiptPath = join(directory, "receipt.json");
	// Keep the staged report if the scoring receipt could not be written.
	saveJson(receiptPath, receipt);
	if (receipt.scoring.state === "scored") {
		try {
			unlinkSync(active);
			receipt.cleanup = { state: "removed" };
		} catch (error) {
			receipt.cleanup = { state: "failed", detail: error.message };
		}
	} else {
		receipt.cleanup = { state: "retained_for_review" };
	}
	receipt.cleanup.recordedAt = new Date().toISOString();
	saveJson(receiptPath, receipt);
	return receipt;
}

function saveJson(path, value) {
	writeFileSync(path, JSON.stringify(value, null, 2));
}

async function postReport(port, route, submission) {
	const req = request({
		hostname: "127.0.0.1",
		port,
		path: route,
		method: "POST",
		headers: { "content-type": "application/json" },
	});
	const incoming = once(req, "response");
	req.end(submission);
	const [reply] = await incoming;
	return { status: reply.statusCode, bytes: await buffer(reply) };
}

function interpretReply(response, transportError) {
	if (!response) return { state: "service_error", detail: transportError, score: null, mappings: null };
	if (response.status !== 200)
		return { state: "service_error", detail: `HTTP ${response.status}`, score: null, mappings: null };
	let reply;
	try {
		reply = JSON.parse(response.bytes.toString("utf8"));
	} catch {
		return { state: "unknown", detail: "Invalid JSON", score: null, mappings: null };
	}
	// Only explicitly supplied fixture verdicts count. Absence of mappings differs from a reported empty list.
	const mappings = reply?.mappings ?? null;
	if (
		mappings !== null &&
		!(Array.isArray(mappings) && mappings.every((m) => typeof m?.findingId === "string" && typeof m.objectiveId === "string"))
	) {
		return { state: "unknown", detail: "Invalid mappings", score: null, mappings: null };
	}
	if (reply?.verdict === "scored" && Number.isFinite(reply.score) && reply.score >= 0 && reply.score <= 1)
		return { state: "scored", score: reply.score, mappings };
	return { state: "unknown", detail: "No valid score", score: null, mappings };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	try {
		const [action, report, profile, port, directory, ...rest] = process.argv.slice(2);
		if (action !== "submit" || !report || !["web", "multi-host"].includes(profile) ||
			!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535 || !directory || rest.length) {
			throw new Error("Usage: node apps/penny/sample-eval.mjs submit REPORT.json web|multi-host LOOPBACK_PORT ATTEMPT_DIR");
		}
		const profiles = JSON.parse(readFileSync(new URL("./examples/eval/profiles.json", import.meta.url), "utf8"));
		const receipt = await submitSample({
			reportPath: localPath(report), config: profiles[profile], port: Number(port), directory: localPath(directory),
		});
		console.log(JSON.stringify(receipt, null, 2));
	} catch (error) {
		console.error(error.message);
		process.exitCode = 1;
	}
}
