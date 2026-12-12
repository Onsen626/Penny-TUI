// Penny-TUI #3: the startup check exports both modes' effective tools, Skills and hashes.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cp, readFile, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fixture, shellTool, skillFiles } from "./support.mjs";

const root = join(import.meta.dirname, "..");

function check(directory) {
	return spawnSync(process.execPath, [join(directory, "check.mjs")], { encoding: "utf8" });
}

test("the startup check matches the recorded inventory", async () => {
	const result = check(root);
	assert.equal(result.status, 0, result.stderr);
	assert.deepEqual(JSON.parse(result.stdout), JSON.parse(await readFile(join(root, "examples/inventory.json"), "utf8")));
});

test("the inventory lists every imported tool and Skill with its hash", async () => {
	const report = JSON.parse(check(root).stdout);
	assert.equal(report.equivalent, true);
	assert.deepEqual(
		{ tools: report.catalog.tools, skills: report.catalog.skills, unsupported: report.catalog.unsupported.length },
		{ tools: 55, skills: 16, unsupported: 9 },
	);
	const [single, supervisor] = report.profiles;
	assert.deepEqual(
		[report.profiles.map((profile) => profile.roles.length), single.tools.length, single.skills.length],
		[[1, 13], 52, 16],
	);
	for (const profile of report.profiles) {
		assert.equal(profile.tools.some((tool) => tool.name === "exec"), false);
		for (const tool of profile.tools) {
			const bytes = await readFile(join(root, tool.path));
			assert.equal(tool.sha256, createHash("sha256").update(bytes).digest("hex"), tool.name);
		}
	}
	assert.deepEqual(
		supervisor.tools.map((tool) => [tool.name, tool.sha256]),
		single.tools.map((tool) => [tool.name, tool.sha256]),
	);
});

test("the startup check fails when one mode loads a different tool set", async (t) => {
	const directory = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles(),
		profiles: {
			single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Go" } } }),
			supervisor: JSON.stringify({ version: "1.0.0", roles: { recon: { prompt: "Go" } } }),
		},
	});
	for (const file of ["check.mjs", "catalog.mjs", "profiles.mjs", "prompt.mjs"]) {
		await cp(join(root, file), join(directory, file));
	}
	// The copy resolves its `yaml` import through the workspace install.
	await symlink(join(root, "../../../node_modules"), join(directory, "node_modules"), "dir");
	await writeFile(
		join(directory, "profiles/supervisor.json"),
		JSON.stringify({ version: "1.0.0", roles: { recon: { prompt: "Go", tools: ["echoer"] } } }),
	);
	assert.equal(check(directory).status, 0);
	await writeFile(
		join(directory, "tools/extra.yaml"),
		'name: "extra"\ncommand: "true"\nenabled: true\ndescription: "Extra"\n',
	);
	const result = check(directory);
	assert.equal(result.status, 1);
	assert.equal(result.stdout, "");
	assert.match(result.stderr, /mode mismatch for tool extra/);
});
