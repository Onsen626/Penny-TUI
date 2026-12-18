// Penny-TUI #3: a real Pi session uses the role's tools, loads skills on demand and needs a scope.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { fauxAssistantMessage, fauxProvider, fauxToolCall, InMemoryCredentialStore, InMemoryModelsStore } from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createToolSession } from "../session.mjs";
import { fixture, shellTool, skillFiles } from "./support.mjs";

async function model() {
	const modelRuntime = await ModelRuntime.create({
		credentials: new InMemoryCredentialStore(),
		modelsStore: new InMemoryModelsStore(),
		modelsPath: null,
		allowModelNetwork: false,
	});
	const faux = fauxProvider();
	modelRuntime.registerNativeProvider(faux.provider);
	await modelRuntime.refresh({ allowNetwork: false });
	return { modelRuntime, faux, model: faux.getModel() };
}

async function open(t, { role = "operator", mode = "single", scope = ["192.0.2.1"], profile, maxTurns } = {}) {
	const root = await fixture(t, {
		tools: { echoer: shellTool() },
		skills: skillFiles(),
		profiles: {
			single:
				profile ??
				JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Test role.", tools: ["echoer"] } } }),
		},
	});
	const runtime = await model();
	const session = await createToolSession({
		mode,
		role,
		scope,
		root,
		cwd: root,
		maxTurns,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	t.after(() => session.dispose());
	return { session, root, faux: runtime.faux };
}

async function call(session, faux, name, args) {
	faux.setResponses([
		fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }),
		fauxAssistantMessage("Done"),
	]);
	await session.prompt("Continue.");
	const reply = session.messages.findLast((message) => message.role === "toolResult");
	assert.equal(reply?.toolName, name, JSON.stringify(session.messages));
	return reply;
}

// Catalogue tools are deferred, so a test loads one through tool_search first, as the model does.
async function load(session, faux, name) {
	const reply = await call(session, faux, "tool_search", { query: name });
	assert.equal(reply.isError, false);
	assert.match(reply.content[0].text, new RegExp(`Loaded \\d+ tools?[^\\n]*\\n- ${name}:`), reply.content[0].text);
	return session.getActiveToolNames().includes(name);
}

// Penny-TUI #3: exercise the real Pi dispatcher, substituting only the model provider.
test("an empty scope means unrestricted; blank entries are refused", async (t) => {
	const { session } = await open(t, { scope: [] });
	assert.doesNotMatch(session.systemPrompt, /Authorized scope/);
	await assert.rejects(open(t, { scope: [" "] }), /scope must list the authorized targets/);
});

test("the role's tools are registered and skills are advertised, not inlined", async (t) => {
	const { session } = await open(t);
	assert.deepEqual(session.getActiveToolNames().sort(), ["skill", "tool_search"]);
	const prompt = session.systemPrompt;
	assert.match(prompt, /^Test role\./);
	assert.match(prompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.match(prompt, /<name>demo<\/name>/);
	assert.match(prompt, /Demo skill for tests/);
	assert.equal(prompt.includes("Use the demo skill."), false);
});

test("a tool call runs the command and returns a receipt", async (t) => {
	const { session, faux } = await open(t);
	await load(session, faux, "echoer");
	const reply = await call(session, faux, "echoer", { script: "printf hi" });
	assert.equal(reply.isError, false);
	assert.equal(reply.content[0].text, "hi\n[Execution receipt: echoer:1]");
});

test("the skill tool returns the instructions and bundled files", async (t) => {
	const { session, root, faux } = await open(t);
	const reply = await call(session, faux, "skill", { name: "demo" });
	assert.equal(reply.isError, false);
	assert.match(reply.content[0].text, /# Demo/);
	assert.ok(reply.content[0].text.includes(`Skill directory: ${join(root, "skills/demo")}`));
	assert.match(reply.content[0].text, /references\/notes\.md/);
});

test("a role that does not list a tool cannot call it", async (t) => {
	const { session, faux } = await open(t);
	const reply = await call(session, faux, "exec", { command: "id" });
	assert.equal(reply.isError, true);
	assert.match(reply.content[0].text, /Tool exec not found/);
});

test("an unknown role is refused", async (t) => {
	await assert.rejects(open(t, { role: "reviewer" }), /unknown role in single: reviewer/);
});

test("the imported catalogue starts a real Pi session with every profile tool", async (t) => {
	const runtime = await model();
	const session = await createToolSession({
		mode: "single",
		role: "operator",
		scope: ["192.0.2.1"],
		root: join(import.meta.dirname, ".."),
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	t.after(() => session.dispose());
	assert.deepEqual(session.getActiveToolNames().sort(), ["skill", "tool_search"]);
	const deferred = session.getAllTools().filter((tool) => tool.exposure === "deferred").map((tool) => tool.name);
	assert.equal(deferred.length, 52);
	assert.equal(deferred.includes("exec"), false);
	const prompt = session.systemPrompt;
	assert.match(prompt, /^你是Penny/);
	assert.match(prompt, /## 结束条件与停止约束/);
	assert.match(prompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.ok(prompt.indexOf("你是Penny") < prompt.indexOf("你负责一次完整的授权渗透测试"));
	assert.ok(prompt.indexOf("你负责一次完整的授权渗透测试") < prompt.indexOf("<available_skills>"));
	assert.match(prompt, /<name>pentest-output-standards<\/name>/);
});

test("only tool_search and skill are declared before a search", async (t) => {
	const { session } = await open(t);
	assert.deepEqual(session.getActiveToolNames().sort(), ["skill", "tool_search"]);
	const deferred = session.getAllTools().filter((tool) => tool.exposure === "deferred").map((tool) => tool.name);
	assert.deepEqual(deferred.sort(), ["echoer"]);
});

test("tool_search loads a deferred tool for the next model call", async (t) => {
	const { session, faux } = await open(t);
	assert.equal(await load(session, faux, "echoer"), true);
	const result = await call(session, faux, "echoer", { script: "printf after-search" });
	assert.equal(result.isError, false);
	assert.match(result.content[0].text, /after-search/);
});

test("the skill tool stays directly declared", async (t) => {
	const { session } = await open(t);
	assert.deepEqual(session.getAllTools().filter((tool) => tool.name === "skill").map((tool) => tool.exposure), ["direct"]);
});

test("a session refuses a tool target outside its scope", async (t) => {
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
		profiles: { single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Go", tools: ["probe"] } } }) },
	});
	const runtime = await model();
	const session = await createToolSession({
		mode: "single",
		role: "operator",
		scope: ["192.0.2.1"],
		root,
		cwd: root,
		model: runtime.model,
		modelRuntime: runtime.modelRuntime,
	});
	t.after(() => session.dispose());
	await load(session, runtime.faux, "probe");
	const reply = await call(session, runtime.faux, "probe", { target: "192.0.2.2" });
	assert.equal(reply.isError, true);
	assert.match(reply.content[0].text, /target outside authorized scope: 192\.0\.2\.2/);
});

test("a session stops after its configured execution turns", async (t) => {
	const { session, faux } = await open(t, { maxTurns: 1 });
	faux.setResponses([
		fauxAssistantMessage(fauxToolCall("tool_search", { query: "echoer" }), { stopReason: "toolUse" }),
		fauxAssistantMessage("too late"),
	]);
	await session.prompt("Continue.").catch(() => {});
	assert.equal(session.turnLimitReached, true);
	assert.equal(session.turnsUsed, 2);
});
