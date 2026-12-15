import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { fixture, shellTool, skillFiles } from "../../runtime/test/support.mjs";
import { registerSingle } from "../single.js";

test("the default session loads the Single role, its tools and its Skills", async (t) => {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles(),
		profiles: {
			single: JSON.stringify({
				version: "1.0.0",
				roles: { operator: { prompt: "Operator role.", tools: ["echoer"] } },
			}),
		},
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/single.md"), "# Single\n\nUse the available tools.\n");

	const registered = [];
	const handlers = new Map();
	const active = [];
	const pi = {
		registerCommand() {},
		registerTool(tool) {
			registered.push(tool);
		},
		getAllTools() {
			throw new Error("Action methods cannot be called during extension loading");
		},
		on(name, handler) {
			handlers.set(name, handler);
		},
		getActiveTools() {
			return ["read", "bash", "edit", "write"];
		},
		setActiveTools(names) {
			active.push(names);
		},
	};

	await registerSingle(pi, { root, cwd: root, scope: ["192.0.2.1"] });

	assert.deepEqual(registered.map((tool) => tool.name).sort(), ["echoer", "skill"]);
	assert.equal(handlers.has("session_start"), true);
	assert.equal(handlers.has("agent_end"), true);
	assert.equal(handlers.has("before_agent_start"), true);

	handlers.get("session_start")({}, {});
	assert.deepEqual(active.at(-1), ["read", "bash", "edit", "write", "echoer", "skill"]);

	const { systemPrompt } = handlers.get("before_agent_start")({}, {});
	assert.match(systemPrompt, /^# Single/);
	assert.match(systemPrompt, /Operator role\./);
	assert.match(systemPrompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.match(systemPrompt, /<name>demo<\/name>/);
});

test("the default session refuses targets outside its scope", async (t) => {
	const root = await fixture(t, {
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
		skills: skillFiles(),
		profiles: {
			single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Operator role.", tools: ["probe"] } } }),
		},
	});
	await mkdir(join(root, "prompts"), { recursive: true });
	await writeFile(join(root, "prompts/single.md"), "# Single\n");
	const registered = [];
	const pi = {
		registerCommand() {},
		registerTool(tool) {
			registered.push(tool);
		},
		on() {},
		getActiveTools: () => [],
		setActiveTools() {},
	};
	await registerSingle(pi, { root, cwd: root, scope: ["192.0.2.1"] });
	const reply = await registered.find((tool) => tool.name === "probe").execute("call", { target: "192.0.2.2" });
	assert.equal(reply.isError, true);
	assert.match(reply.content[0].text, /target outside authorized scope: 192\.0\.2\.2/);
});
