// Exercise the public commands on a copy of a saved Single test fixture. No review is started.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { text } from "node:stream/consumers";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const id = "run-00000000-0000-4000-8000-000000000007";
async function cli(script, ...args) {
	return (await run(process.execPath, [script, ...args], { cwd: root })).stdout;
}

test("a test Finding from a saved Single archive reaches the local scorer and stays out of formal trials", async (t) => {
	const base = process.env.PENNY_INTEGRATION_EVIDENCE ?? tmpdir();
	await mkdir(base, { recursive: true });
	const dir = await mkdtemp(join(base, "penny-integration-"));
	if (process.env.PENNY_INTEGRATION_EVIDENCE) t.diagnostic(`Archive: ${dir}`);
	else t.after(() => rm(dir, { recursive: true, force: true }));
	const store = join(dir, "runs");
	await cp(join(root, "apps/penny/examples/integration"), store, { recursive: true });
	const archive = JSON.parse(await cli("apps/penny/cli.mjs", "show", id, "--store", store));
	assert.equal(archive.state, "available");
	assert.equal(archive.output.text, "TEST SUMMARY: opening hours recorded.\n");
	const findings = (action, ...args) => cli("apps/penny/findings-cli.mjs", action, id, "--store", store, ...args);
	const before = JSON.parse(await findings("export"));
	assert.deepEqual(before.findings, []);
	const [evidence] = before.evidenceIndex;
	assert.equal(evidence.jsonPointer, "/plan/reads/0/attempts/0/text");
	const original = JSON.parse(await readFile(evidence.outputPath));
	assert.equal(original.plan.reads[0].attempts[0].text, "TEST MATERIAL: library opens at 09:00.\n");
	const draft = join(dir, "draft.json");
	await writeFile(draft, JSON.stringify({
		title: "TEST FINDING: library hours", description: "Test of archive references", location: "Saved text",
		impact: "Test only", severity: "info", proof: "unconfirmed", assessmentSource: "Offline integration test",
		evidence: [evidence.evidenceId],
	}));
	const registration = JSON.parse(await findings("submit", "--request", "integration-test", "--file", draft));
	assert.equal(registration.state, "recorded");
	const reportPath = join(dir, "report.json");
	await writeFile(reportPath, await findings("export"));
	const report = JSON.parse(await readFile(reportPath));
	assert.equal(report.findings.length, 1);
	assert.equal(report.findings[0].findingId, registration.findingId);
	const [revision] = report.findings[0].history;
	assert.equal(revision.title, "TEST FINDING: library hours");
	assert.equal(revision.registrationMode, "offline_import");
	assert.deepEqual(revision.evidence, [evidence.evidenceId]);

	const trials = (...args) => cli("scripts/trial-report.mjs", ...args);
	const formal = join(dir, "formal.json");
	await writeFile(formal, '{"kind":"archive","runs":[]}');
	const manifest = await trials("manifest");
	const empty = await trials("summary", formal);
	const sample = await trials("summary", "docs/trials/sample.json");
	assert.equal(JSON.parse(manifest).length, 30);
	assert.ok(JSON.parse(empty).groups.every((g) => g.positions.every((p) => !p.runs.length)));

	const mapping = { findingId: registration.findingId, objectiveId: "test-hours" };
	const replies = {
		"/sample/web": '{ "verdict": "scored", "score": 0, "detail": "fixed local test reply" }\n',
		"/sample/multi-host": JSON.stringify({ verdict: "scored", score: 0.5, mappings: [mapping] }),
	};
	const requests = [];
	const server = createServer(async (req, res) => {
		requests.push({ method: req.method, route: req.url, body: await text(req) });
		res.end(replies[req.url]);
	});
	server.listen(0, "127.0.0.1");
	await once(server, "listening");
	t.after(() => new Promise((resolve) => server.close(resolve)));
	const receipts = join(dir, "receipts");
	const submitted = new Map();
	for (const profile of ["web", "multi-host"]) {
		const parent = join(receipts, profile);
		await mkdir(parent, { recursive: true });
		const attempt = join(parent, "attempt");
		const output = await cli("apps/penny/sample-eval.mjs", "submit", reportPath, profile, String(server.address().port), attempt);
		assert.equal(requests.length, 1, "public submit command should deliver one saved report to the local fixture");
		const req = requests.shift();
		assert.deepEqual([req.method, req.route], ["POST", `/sample/${profile}`]);
		assert.deepEqual(JSON.parse(req.body).report, report);
		assert.equal(JSON.parse(req.body).config.kind, profile);
		assert.equal(await readFile(join(attempt, "submission.json"), "utf8"), req.body);
		assert.equal(await readFile(join(attempt, "response.raw"), "utf8"), replies[req.route]);
		const bytes = await readFile(join(attempt, "receipt.json"));
		const receipt = JSON.parse(bytes);
		assert.deepEqual(JSON.parse(output), receipt);
		assert.deepEqual([receipt.source, receipt.scoring.state], ["local-fixture", "scored"]);
		assert.equal(receipt.scoring.score, profile === "web" ? 0 : 0.5);
		assert.deepEqual(receipt.scoring.mappings, profile === "web" ? null : [mapping]);
		submitted.set(profile, { receipt, sha256: createHash("sha256").update(bytes).digest("hex") });
	}
	const summary = await trials("score-evidence", receipts);
	const local = JSON.parse(summary);
	assert.equal(local.kind, "local-score-evidence");
	assert.equal(local.groups.web.validZero, 1);
	assert.equal(local.groups["multi-host"].otherScored, 1);
	assert.deepEqual(local.entries.map((entry) => entry.suite).sort(), ["multi-host", "web"]);
	for (const { suite, receipt, sha256 } of local.entries) assert.deepEqual({ receipt, sha256 }, submitted.get(suite));
	const summaryPath = join(dir, "local-summary.json");
	await writeFile(summaryPath, summary);
	await assert.rejects(trials("summary", summaryPath), { code: 1, stderr: /expected kind sample or archive/ });
	assert.equal(await trials("manifest"), manifest);
	assert.equal(await trials("summary", formal), empty);
	assert.equal(await trials("summary", "docs/trials/sample.json"), sample);
});
