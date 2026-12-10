import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFile, cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { compareProfiles, loadProfile } from "./load.mjs";

const root = import.meta.dirname;

async function fixture(t) {
	const dir = await mkdtemp(join(tmpdir(), "penny-review-"));
	t.after(() => rm(dir, { recursive: true, force: true }));
	await cp(root, dir, { recursive: true });
	return dir;
}

function check(root) {
	return spawnSync(process.execPath, [join(root, "check.mjs")], { encoding: "utf8" });
}

// Penny-TUI #3: compare loaded dependencies, including byte hashes and actual tool versions.
test("startup exports both configurations and matches the recorded inventory", async () => {
	const result = check(root);
	assert.equal(result.status, 0, result.stderr);
	const report = JSON.parse(result.stdout);
	assert.deepEqual(report, JSON.parse(await readFile(join(root, "examples/inventory.json"), "utf8")));
	assert.equal(report.equivalent, true);
	const [single, supervisor] = report.profiles;
	assert.deepEqual(single.skills, supervisor.skills);
	assert.deepEqual(single.tools, supervisor.tools);
	assert.equal(single.roles.length, 1);
	assert.equal(supervisor.roles.length, 3);
	assert.equal(single.skills.length, 5);
	for (const item of [...report.profiles, ...single.skills]) {
		const bytes = await readFile(join(root, item.path));
		assert.equal(item.sha256, createHash("sha256").update(bytes).digest("hex"));
	}
});

test("both profiles can read the saved HTTP record and archive the original bytes", async (t) => {
	const dir = await fixture(t);
	for (const mode of ["single", "supervisor"]) {
		const profile = await loadProfile(mode, dir);
		const source = join(dir, "examples/http.txt");
		const record = await profile.tools.get("read-record").run(source);
		assert.match(record.toString(), /^HTTP\/1\.1 200 OK/);
		assert.match(profile.skills.get("saved-http").content, /HTTP/);
		const destination = join(dir, mode + ".txt");
		const archive = profile.tools.get("archive-evidence");
		const receipt = await archive.run(source, destination);
		assert.deepEqual(await readFile(destination), record);
		assert.deepEqual(receipt, { bytes: record.length, sha256: createHash("sha256").update(record).digest("hex") });
		await assert.rejects(archive.run(source, destination), { code: "EEXIST" });
	}
});

test("startup names the removed Skill file and emits no successful inventory", async (t) => {
	const dir = await fixture(t);
	await rm(join(dir, "skills/saved-http/SKILL.md"));
	const result = check(dir);
	assert.equal(result.status, 1);
	assert.equal(result.stdout, "");
	assert.match(result.stderr, /ENOENT.*skills[/\\]saved-http[/\\]SKILL\.md/);
});

test("startup identifies an unavailable tool and its dependent role and Skill", async (t) => {
	const dir = await fixture(t);
	const path = join(dir, "catalog.json");
	const catalog = JSON.parse(await readFile(path, "utf8"));
	catalog["saved-http"] = ["missing-reader"];
	await writeFile(path, JSON.stringify(catalog));
	const result = check(dir);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /profiles\/single\.json: reviewer\/saved-http requires missing tool missing-reader/);
});

test("startup names a required Skill omitted from one configuration", async (t) => {
	const dir = await fixture(t);
	const path = join(dir, "profiles/supervisor.json");
	const profile = JSON.parse(await readFile(path, "utf8"));
	profile.roles["records-reviewer"] = ["local-records"];
	await writeFile(path, JSON.stringify(profile));
	const result = check(dir);
	assert.equal(result.status, 1);
	assert.match(result.stderr, /profiles\/supervisor\.json: no role covers required Skill saved-http/);
});

test("comparing independently loaded profiles detects a changed Skill with the same name", async (t) => {
	const dir = await fixture(t);
	await appendFile(join(dir, "skills/saved-http/SKILL.md"), "\nDifferent text.\n");
	const single = await loadProfile("single");
	const supervisor = await loadProfile("supervisor", dir);
	assert.throws(() => compareProfiles(single, supervisor), /Skill mismatch: saved-http/);
});
