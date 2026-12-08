import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { localScoreReceipts } from "./local-score-receipts.mjs";
import { summarize } from "./trial-report.mjs";

const saved = JSON.parse(await readFile(new URL("../docs/trials/evidence/issue-9/local-summary.json", import.meta.url)));
const cli = fileURLToPath(new URL("./trial-report.mjs", import.meta.url));

// #10 / #9: replay archived files through the read-only CLI without a scorer or a sibling checkout.
test("local receipts keep zero, unknown, service errors and missing receipts separate", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "penny-receipts-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	for (const entry of saved.entries) {
		const path = join(root, entry.path);
		await mkdir(dirname(path), { recursive: true });
		await writeFile(join(dirname(path), "config.json"), JSON.stringify({ kind: entry.suite, contract: "penny-local-fixture/1" }));
		if (entry.status === "missing") await mkdir(path);
		else await writeFile(path, JSON.stringify(entry.receipt, null, 2));
	}
	const actual = JSON.parse(execFileSync(process.execPath, [cli, "score-evidence", root]));
	assert.deepEqual(actual, { ...saved, source: root });
	assert.deepEqual(actual.groups.web, { validZero: 2, otherScored: 0, unknown: 2, "service-error": 2, missing: 1 });
	assert.deepEqual(actual.groups["multi-host"], { validZero: 1, otherScored: 1, unknown: 1, "service-error": 1, missing: 0 });
	for (const row of actual.entries) {
		if (row.status === "scored") assert.equal(row.value, row.receipt.scoring.score);
		else assert.equal(row.value, null);
	}
	assert.equal(actual.entries.find((row) => row.value === 0.5).receipt.scoring.mappings.length, 1);
	assert.throws(() => summarize(actual, root), /expected kind sample or archive/);
});

test("a receipt without local provenance is rejected even with the same scoring fields", async (t) => {
	const root = await mkdtemp(join(tmpdir(), "penny-receipts-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	const dir = join(root, "other", "attempt");
	await mkdir(dir, { recursive: true });
	await writeFile(join(dir, "config.json"), JSON.stringify({ kind: "web", contract: "penny-local-fixture/1" }));
	const { receipt } = saved.entries.find((row) => row.suite === "web" && row.status === "scored");
	await writeFile(join(dir, "receipt.json"), JSON.stringify({ ...receipt, source: "other" }));
	await assert.rejects(localScoreReceipts(root), /expected a matching local scoring receipt/);
});
