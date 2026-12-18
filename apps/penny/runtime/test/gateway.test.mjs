// Penny-TUI #3: the gateway turns tool calls into argv, a receipt and a readable failure.
import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { createGateway } from "../gateway.mjs";
import { execTool, fixture, skillFiles, shellTool } from "./support.mjs";

async function gateway(t, options = {}) {
	const { tools, ...rest } = options;
	const root = await fixture(t, {
		tools: { echoer: shellTool(), ...tools },
		skills: skillFiles(),
	});
	const catalog = await loadCatalog(root);
	const workdir = join(root, "work");
	await mkdir(workdir);
	return { root, ...createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: workdir, ...rest }) };
}

test("a tool call returns its output with an execution receipt", async (t) => {
	const { call } = await gateway(t);
	const reply = await call("echoer", { script: "printf hello" });
	assert.equal(reply.isError, false);
	assert.equal(reply.content, "hello\n[Execution receipt: echoer:1]");
	assert.equal(reply.executionId, "echoer:1");
	assert.equal(reply.exitCode, 0);
});

test("a target's catalog tool calls are not capped", async (t) => {
	const { call } = await gateway(t, {
		scope: ["192.0.2.1"],
		tools: {
			probe: `
name: "probe"
command: "true"
enabled: true
description: "Probe a target"
parameters:
  - name: "target"
    type: "string"
    description: "Target"
    required: true
    position: 0
`,
		},
	});
	for (let index = 0; index < 45; index += 1) {
		assert.equal((await call("probe", { target: "192.0.2.1" })).isError, false, `call ${index + 1}`);
	}
});

test("target and url arguments outside the authorized scope are refused", async (t) => {
	const { call } = await gateway(t, {
		scope: ["192.0.2.1", "example.com"],
		tools: {
			probe: `
name: "probe"
command: "true"
enabled: true
description: "Probe a target"
parameters:
  - name: "target"
    type: "string"
    description: "Target"
    required: false
    position: 0
  - name: "url"
    type: "string"
    description: "URL"
    required: false
    flag: "--url"
    format: "flag"
`,
		},
	});
	assert.equal((await call("probe", { target: "192.0.2.2" })).isError, true);
	assert.match((await call("probe", { target: "192.0.2.2" })).content, /outside authorized scope: 192\.0\.2\.2/);
	assert.equal((await call("probe", { target: "192.0.2.1" })).isError, false);
	assert.equal((await call("probe", { url: "https://sub.example.com/path" })).isError, false);
	assert.equal((await call("probe", { url: "https://example.net/" })).isError, true);
});

test("missing required input is refused without running the command", async (t) => {
	const { call } = await gateway(t);
	const reply = await call("echoer", {});
	assert.deepEqual(reply, { content: "missing required argument: echoer.script", isError: true });
});

test("an unknown tool is refused", async (t) => {
	const { call } = await gateway(t);
	assert.deepEqual(await call("missing", {}), { content: "unknown or disabled tool: missing", isError: true });
});

test("a failing command reports its exit code and its own output", async (t) => {
	const { call } = await gateway(t);
	const reply = await call("echoer", { script: "printf no; exit 3" });
	assert.equal(reply.isError, true);
	assert.equal(reply.content, "exited with code 3\nno");
});

test("a declared allowed exit code counts as success", async (t) => {
	const { call } = await gateway(t, {
		tools: {
			picky: `
name: "picky"
command: "sh"
args: ["-c"]
enabled: true
description: "Exits with an allowed code"
allowed_exit_codes: [3]
parameters:
  - name: "script"
    type: "string"
    description: "Script"
    required: true
    position: 0
`,
		},
	});
	const reply = await call("picky", { script: "printf done; exit 3" });
	assert.equal(reply.isError, false);
	assert.equal(reply.content, "done\n[Execution receipt: picky:1]");
	assert.equal(reply.exitCode, 3);
});

test("a missing binary names the command", async (t) => {
	const { call } = await gateway(t, {
		tools: {
			absent: `
name: "absent"
command: "penny-command-that-does-not-exist"
enabled: true
description: "Missing binary"
parameters:
  - name: "target"
    type: "string"
    description: "Target"
    required: true
    position: 0
`,
		},
	});
	const reply = await call("absent", { target: "example.com" });
	assert.equal(reply.isError, true);
	assert.equal(reply.content, "command not found: penny-command-that-does-not-exist");
});

test("a slow tool is stopped and reports the timeout", async (t) => {
	const { call } = await gateway(t, { timeoutMs: 1000 });
	const reply = await call("echoer", { script: "sleep 5" });
	assert.equal(reply.isError, true);
	assert.match(reply.content, /^timed out after 1s/);
});

test("exec runs its command in the requested workdir", async (t) => {
	const root = await fixture(t, { tools: { exec: execTool } });
	const catalog = await loadCatalog(root);
	await mkdir(join(root, "work"));
	await mkdir(join(root, "elsewhere"));
	const { call } = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: join(root, "work") });
	const reply = await call("exec", { command: "pwd", workdir: join(root, "elsewhere") });
	assert.equal(reply.isError, false);
	assert.match(reply.content, /\/elsewhere/);
	assert.deepEqual(await call("exec", { command: " " }), {
		content: "missing required argument: exec.command",
		isError: true,
	});
});

test("skill returns its instructions, directory and bundled files", async (t) => {
	const { root, call } = await gateway(t);
	const reply = await call("skill", { name: "demo" });
	assert.equal(reply.isError, false);
	assert.match(reply.content, /# Demo\n\nUse the demo skill\./);
	assert.ok(reply.content.includes(`Skill directory: ${join(root, "skills/demo")}`));
	assert.match(reply.content, /Files: SKILL\.md, references\/notes\.md/);
	assert.deepEqual(await call("skill", { name: "absent" }), { content: "unknown skill: absent", isError: true });
});
