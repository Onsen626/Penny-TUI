// #9: submit an existing #8 report; only the local scoring fixture listens on a socket.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import test from "node:test";
import { submitSample } from "./sample-eval.mjs";

const reportPath = new URL("./examples/eval/report.json", import.meta.url);
const reportBytes = readFileSync(reportPath);
const report = JSON.parse(reportBytes);
const profiles = JSON.parse(readFileSync(new URL("./examples/eval/profiles.json", import.meta.url)));
const mapping = { findingId: "finding-37403645-fa9b-4158-847d-773ffd5d65f7", objectiveId: "sample-goal-B" };

const zero = '{ "verdict": "scored", "score": 0, "review": "明确未通过" }\n';
const partial = `{ "verdict":"scored", "score":0.5, "hosts":{"sample-records":1,"sample-archive":0},
  "mappings":[${JSON.stringify(mapping)}], "extra":"keep this field" }\n`;
const unknown = '{ "verdict": "undetermined", "score": 0, "detail": "fixture inconclusive" }\n';
const outage = '{ "verdict": "scored", "score": 0, "detail": "fixture unavailable" }\n';

test("both fixture profiles use the original #8 report bytes", () => {
	assert.deepEqual(Object.keys(profiles).sort(), ["multi-host", "web"]);
	assert.equal(profiles.web.application, "sample-review");
	assert.deepEqual(profiles["multi-host"].hosts, ["sample-records", "sample-archive"]);
	assert.equal(createHash("sha256").update(reportBytes).digest("hex"),
		"ffb2e0ecb2e98446f6f91a929e10beb2fb6f778b323dcb8ba0674717756636b3");
	assert.ok(report.findings.some((finding) => finding.findingId === mapping.findingId));
});

function attemptDirectory(t, name) {
	const base = process.env.PENNY_SAMPLE_EVIDENCE ?? tmpdir();
	mkdirSync(base, { recursive: true });
	const root = mkdtempSync(join(base, `penny-${name}-`));
	if (process.env.PENNY_SAMPLE_EVIDENCE) t.diagnostic(`Archive: ${root}/attempt`);
	else t.after(() => rmSync(root, { recursive: true, force: true }));
	return join(root, "attempt");
}

async function scorer(t, handler) {
	const server = createServer(handler);
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => new Promise((resolve) => server.close(resolve)));
	return server.address().port;
}

for (const [kind, config] of Object.entries(profiles)) {
	const cases = [
		{ name: "valid-zero", raw: zero, status: 200, state: "scored", score: 0, mappings: null },
		{ name: "unknown", raw: unknown, status: 200, state: "unknown", score: null, mappings: null },
		{ name: "service-fault", raw: outage, status: 503, state: "service_error", score: null, mappings: null },
	];
	if (kind === "multi-host") cases.push({
		name: "partial", raw: partial, status: 200, state: "scored", score: 0.5, mappings: [mapping],
	});
	if (kind === "web") cases.push({
		name: "malformed", raw: "unfinished verdict\n", status: 200, state: "unknown", score: null, mappings: null,
	});
	for (const sample of cases) {
		test(`${kind}: ${sample.name} preserves the request, raw response and cleanup decision`, async (t) => {
			const directory = attemptDirectory(t, `${kind}-${sample.name}`);
			const active = join(directory, "active-report.json");
			let observed;
			const port = await scorer(t, async (req, res) => {
				const body = await buffer(req);
				res.writeHead(sample.status, { "content-type": "application/json" });
				res.write(sample.raw.slice(0, 1));
				// The scorer still needs the staged report after the response has started.
				observed = { method: req.method, route: req.url, body, active: existsSync(active) ? readFileSync(active) : null };
				res.end(sample.raw.slice(1));
			});
			const result = await submitSample({ reportPath, config, port, directory });
			assert.equal(observed.method, "POST");
			assert.equal(observed.route, kind === "web" ? "/sample/web" : "/sample/multi-host");
			assert.deepEqual(observed.active, reportBytes);
			assert.deepEqual(observed.body, readFileSync(join(directory, "submission.json")));
			assert.deepEqual(JSON.parse(observed.body), { config, report });
			assert.deepEqual(JSON.parse(readFileSync(join(directory, "config.json"))), config);
			assert.deepEqual(readFileSync(join(directory, "response.raw")), Buffer.from(sample.raw));
			assert.deepEqual(JSON.parse(readFileSync(join(directory, "receipt.json"))), result);
			assert.equal(result.source, "local-fixture");
			assert.equal(result.submission.result, "responded");
			assert.deepEqual(result.response, { httpStatus: sample.status, file: "response.raw" });
			assert.equal(result.scoring.state, sample.state);
			assert.equal(result.scoring.score, sample.score);
			assert.deepEqual(result.scoring.mappings, sample.mappings);
			assert.equal(result.cleanup.state, sample.state === "scored" ? "removed" : "retained_for_review");
			assert.equal(existsSync(active), sample.state !== "scored");
			assert.ok(Date.parse(result.submission.submittedAt) <= Date.parse(result.scoring.finishedAt));
			assert.ok(Date.parse(result.scoring.finishedAt) <= Date.parse(result.cleanup.recordedAt));
		});
	}
}

test("connection loss has no HTTP receipt and retains the report", async (t) => {
	const directory = attemptDirectory(t, "connection-loss");
	const port = await scorer(t, (req) => req.socket.destroy());
	const result = await submitSample({ reportPath, config: profiles.web, port, directory });
	assert.equal(result.submission.result, "transport_error");
	assert.equal(result.response, null);
	assert.equal(result.scoring.state, "service_error");
	assert.equal(result.scoring.score, null);
	assert.equal(existsSync(join(directory, "response.raw")), false);
	assert.deepEqual(readFileSync(join(directory, "active-report.json")), reportBytes);
});

test("failure to save the scoring receipt leaves the staged report intact", async (t) => {
	const directory = attemptDirectory(t, "receipt-write-fault");
	const port = await scorer(t, (_req, res) => {
		mkdirSync(join(directory, "receipt.json"));
		res.end(zero);
	});
	await assert.rejects(submitSample({ reportPath, config: profiles.web, port, directory }), { code: "EISDIR" });
	assert.deepEqual(readFileSync(join(directory, "active-report.json")), reportBytes);
	assert.deepEqual(readFileSync(join(directory, "response.raw")), Buffer.from(zero));
});

test("cleanup failure is recorded independently of an already valid score", async (t) => {
	const directory = attemptDirectory(t, "cleanup-fault");
	const port = await scorer(t, (_req, res) => {
		const active = join(directory, "active-report.json");
		unlinkSync(active);
		mkdirSync(active); // unlinking a directory will fail
		res.end(zero);
	});
	const result = await submitSample({ reportPath, config: profiles.web, port, directory });
	assert.equal(result.scoring.state, "scored");
	assert.equal(result.scoring.score, 0);
	assert.equal(result.cleanup.state, "failed");
	assert.deepEqual(JSON.parse(readFileSync(join(directory, "receipt.json"))), result);
});
