// Penny-TUI #3: the imported CyberStrike catalogue keeps its files, hashes and exclusions.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { fixture, skillFiles, shellTool } from "./support.mjs";

const root = join(import.meta.dirname, "..");

test("every imported tool and Skill is registered with its content hash", async () => {
	const catalog = await loadCatalog(root);
	assert.equal(catalog.tools.size, 55);
	assert.equal(catalog.skills.size, 16);
	// Phishing, wireless, blockchain, mobile reverse engineering and the blackboard were removed.
	for (const name of [
		"cloud-attack-methods",
		"initial-access-phishing",
		"wireless-hardware-attack",
		"blockchain-contract-attack",
		"binary-mobile-reversing",
		"pentest-blackboard",
		"cyberstrike-pi-demo",
	]) {
		assert.equal(catalog.skills.has(name), false, name);
	}
	for (const tool of catalog.tools.values()) {
		const bytes = await readFile(join(root, tool.path));
		assert.equal(tool.sha256, createHash("sha256").update(bytes).digest("hex"), tool.name);
		assert.ok(tool.parameters.length > 0, tool.name);
	}
	for (const skill of catalog.skills.values()) {
		const files = skill.files;
		assert.ok(files.includes("SKILL.md"), skill.name);
		assert.equal(skill.sha256.length, 64);
	}
});

test("disabled and internal tools are reported instead of registered", async () => {
	const catalog = await loadCatalog(root);
	const unsupported = new Map(catalog.unsupported.map((entry) => [entry.name, entry.reason]));
	assert.equal(unsupported.size, 9);
	// Binary, reverse-engineering, cloud and container tools were removed from the import, except the
	// three whose skills still need them: hashcat, john and strings.
	for (const name of ["ghidra", "radare2", "angr", "gdb", "objdump", "trivy", "falco"]) {
		assert.equal(catalog.tools.has(name), false, name);
	}
	for (const name of ["hashcat", "john", "strings", "curl", "wget"]) {
		assert.equal(catalog.tools.has(name), true, name);
	}
	// Enabled by request; upstream ships them disabled.
	for (const name of ["fscan", "clair", "pacu", "zap"]) {
		assert.equal(catalog.tools.has(name), true, name);
		assert.equal(unsupported.has(name), false, name);
	}
	assert.equal(unsupported.get("gobuster"), "disabled");
	assert.equal(unsupported.get("query_execution_result"), "internal");
	assert.equal(catalog.tools.has("nmap"), true);
	for (const name of unsupported.keys()) assert.equal(catalog.tools.has(name), false, name);
});

test("the loader rejects a tool without a description", async (t) => {
	const dir = await fixture(t, {
		tools: { broken: 'name: "broken"\ncommand: "true"\nenabled: true\n' },
		skills: skillFiles(),
	});
	await assert.rejects(loadCatalog(dir), /tools\/broken\.yaml: description must be a non-empty string/);
});

test("the loader rejects two tools with the same name", async (t) => {
	const dir = await fixture(t, {
		tools: { one: shellTool(), two: shellTool() },
		skills: skillFiles(),
	});
	await assert.rejects(loadCatalog(dir), /duplicate tool name echoer/);
});

test("the loader rejects a parameter with an unknown format", async (t) => {
	const dir = await fixture(t, {
		tools: {
			broken: `
name: "broken"
command: "true"
enabled: true
description: "Broken"
parameters:
  - name: "target"
    type: "string"
    format: "magic"
`,
		},
		skills: skillFiles(),
	});
	await assert.rejects(loadCatalog(dir), /parameter target has format magic/);
});

test("the loader names a Skill directory without SKILL.md", async (t) => {
	const dir = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: { broken: { "README.md": "no skill here\n" } },
	});
	await assert.rejects(loadCatalog(dir), /skills\/broken: missing SKILL\.md/);
});

test("a Skill package hash covers every bundled file", async (t) => {
	const dir = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles("demo", "# Demo\n\nBody.\n"),
	});
	const before = await loadCatalog(dir);
	await rm(join(dir, "skills/demo/references/notes.md"));
	const after = await loadCatalog(dir);
	assert.notEqual(before.skills.get("demo").sha256, after.skills.get("demo").sha256);
});
