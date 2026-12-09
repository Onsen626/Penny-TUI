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

async function open(t, { role = "operator", mode = "single", scope = ["192.0.2.1"], profile } = {}) {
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

// Penny-TUI #3: exercise the real Pi dispatcher, substituting only the model provider.
test("a session needs an authorized scope before it starts", async (t) => {
	await assert.rejects(open(t, { scope: [] }), /scope must list the authorized targets/);
	await assert.rejects(open(t, { scope: [" "] }), /scope must list the authorized targets/);
});

test("the role's tools are registered and skills are advertised, not inlined", async (t) => {
	const { session } = await open(t);
	assert.deepEqual(session.getActiveToolNames().sort(), ["echoer", "skill"]);
	const prompt = session.systemPrompt;
	assert.match(prompt, /Test role\./);
	assert.match(prompt, /Authorized scope \(act only within it\): 192\.0\.2\.1/);
	assert.match(prompt, /<name>demo<\/name>/);
	assert.match(prompt, /Demo skill for tests/);
	assert.equal(prompt.includes("Use the demo skill."), false);
});

test("a tool call runs the command and returns a receipt", async (t) => {
	const { session, faux } = await open(t);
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
	const names = session.getActiveToolNames();
	assert.equal(names.length, 75);
	assert.equal(names.includes("nmap"), true);
	assert.equal(names.includes("exec"), false);
	assert.match(session.systemPrompt, /<name>pentest-output-standards<\/name>/);
});
