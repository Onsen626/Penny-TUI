// Penny-TUI #3: profiles resolve roles to tools, and only to tools the catalogue can run.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { loadProfile } from "../profiles.mjs";
import { fixture, shellTool } from "./support.mjs";

const root = join(import.meta.dirname, "..");
const catalog = await loadCatalog(root);

test("Single and Supervisor expose the same real tool set", async () => {
	const single = await loadProfile("single", catalog);
	const supervisor = await loadProfile("supervisor", catalog);
	assert.equal(single.roles.length, 1);
	assert.equal(supervisor.roles.length, 13);
	assert.equal(single.roles[0].tools.length, 52);
	assert.equal(single.roles[0].tools.includes("exec"), false);
	for (const role of supervisor.roles) assert.deepEqual(role.tools, single.roles[0].tools);
	for (const profile of [single, supervisor]) {
		assert.equal(profile.version, "1.0.0");
		assert.equal(profile.sha256.length, 64);
	}
});

test("a role without tools may call every enabled tool", async (t) => {
	const dir = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Go" } } }) },
	});
	const profile = await loadProfile("single", await loadCatalog(dir), dir);
	assert.deepEqual(profile.roles[0].tools, ["echoer"]);
});

test("an unknown tool in a profile names the role and the tool", async (t) => {
	const dir = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: {
			single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Go", tools: ["ghost"] } } }),
		},
	});
	await assert.rejects(
		loadProfile("single", await loadCatalog(dir), dir),
		/profiles\/single\.json: role operator requires unknown tool ghost/,
	);
});

test("a disabled tool in a profile is refused with its reason", async (t) => {
	const dir = await fixture(t, {
		tools: {
			off: 'name: "off"\ncommand: "true"\nenabled: false\ndescription: "Off"\n',
		},
		profiles: {
			single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "Go", tools: ["off"] } } }),
		},
	});
	await assert.rejects(
		loadProfile("single", await loadCatalog(dir), dir),
		/profiles\/single\.json: role operator requires disabled tool off/,
	);
});

test("a profile without a role prompt is refused", async (t) => {
	const dir = await fixture(t, {
		tools: { echoer: shellTool() },
		profiles: { single: JSON.stringify({ version: "1.0.0", roles: { operator: { prompt: "" } } }) },
	});
	await assert.rejects(loadProfile("single", await loadCatalog(dir), dir), /role operator needs a prompt/);
});

test("an unknown mode is refused", async () => {
	await assert.rejects(loadProfile("experiment", catalog), /unknown runtime profile: experiment/);
});
