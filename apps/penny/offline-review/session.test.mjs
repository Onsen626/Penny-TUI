import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import {
	fauxAssistantMessage,
	fauxProvider,
	fauxToolCall,
	InMemoryCredentialStore,
	InMemoryModelsStore,
} from "@earendil-works/pi-ai";
import { ModelRuntime } from "@earendil-works/pi-coding-agent";
import { createReviewSession } from "./session.mjs";

const source = join(import.meta.dirname, "examples/http.txt");

async function open(t, role, mode = "supervisor") {
	const directory = await mkdtemp(join(tmpdir(), "penny-session-"));
	t.after(() => rm(directory, { recursive: true, force: true }));
	const destination = join(directory, "E-17.txt");
	const modelRuntime = await ModelRuntime.create({
		credentials: new InMemoryCredentialStore(),
		modelsStore: new InMemoryModelsStore(),
		modelsPath: null,
		allowModelNetwork: false,
	});
	const faux = fauxProvider();
	modelRuntime.registerNativeProvider(faux.provider);
	await modelRuntime.refresh({ allowNetwork: false });
	const session = await createReviewSession({ mode, role, source, destination, model: faux.getModel(), modelRuntime });
	t.after(() => session.dispose());
	return {
		session,
		destination,
		async call(tool) {
			faux.setResponses([
				fauxAssistantMessage(fauxToolCall(tool, {}), { stopReason: "toolUse" }),
				fauxAssistantMessage("Done"),
			]);
			await session.prompt("Review E-17.");
			const reply = session.messages.findLast((message) => message.role === "toolResult");
			assert.equal(reply?.toolName, tool, JSON.stringify(session.messages));
			return reply;
		},
	};
}

// Penny-TUI #3: exercise the real Pi dispatcher, substituting only the model provider.
test("Pi exposes only the assigned Skills and gives the model their instructions", async (t) => {
	const cases = [
		["supervisor", "review-editor", ["finding-report", "text-handoff"]],
		["supervisor", "records-reviewer", ["local-records", "saved-http"]],
		["supervisor", "evidence-reviewer", ["evidence-archive"]],
		["single", "reviewer", ["evidence-archive", "finding-report", "local-records", "saved-http", "text-handoff"]],
	];
	for (const [mode, role, names] of cases) {
		const { session } = await open(t, role, mode);
		assert.deepEqual(
			session.resourceLoader
				.getSkills()
				.skills.map((skill) => skill.name)
				.sort(),
			names,
		);
		for (const name of cases[3][2]) {
			const instructions = await readFile(join(import.meta.dirname, "skills", name, "SKILL.md"), "utf8");
			assert.equal(session.systemPrompt.includes(instructions.trim()), names.includes(name), role + "/" + name);
		}
	}
});

test("records reviewer reads the selected HTTP response through Pi", async (t) => {
	const { call } = await open(t, "records-reviewer");
	const reply = await call("read-record");
	assert.equal(reply.isError, false);
	assert.match(reply.content[0].text, /X-Record-Id: demo-17\n\nready/);
});

test("Pi enforces the archive permission for every configured role", async (t) => {
	for (const [mode, role, permitted] of [
		["supervisor", "records-reviewer", false],
		["supervisor", "review-editor", false],
		["supervisor", "evidence-reviewer", true],
		["single", "reviewer", true],
	]) {
		await t.test(role, async (t) => {
			const { call, session, destination } = await open(t, role, mode);
			const reply = await call("archive-evidence");
			assert.deepEqual(
				session.getActiveToolNames().sort(),
				permitted ? ["archive-evidence", "read-record"] : ["read-record"],
			);
			assert.equal(reply.isError, !permitted);
			if (permitted) {
				assert.deepEqual(await readFile(destination), await readFile(source));
				assert.match(reply.content[0].text, /sha256/);
			} else {
				assert.match(reply.content[0].text, /Tool archive-evidence not found/);
				await assert.rejects(stat(destination), { code: "ENOENT" });
			}
		});
	}
});
