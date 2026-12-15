// Penny-TUI #3: profiles resolve roles to tools, and only to tools the catalogue can run.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { loadProfile } from "../profiles.mjs";
import { fixture, shellTool } from "./support.mjs";

const root = join(import.meta.dirname, "..");
const catalog = await loadCatalog(root);

test("Single exposes every real tool while Supervisor roles use capability subsets", async () => {
	const single = await loadProfile("single", catalog);
	const supervisor = await loadProfile("supervisor", catalog);
	assert.equal(single.roles.length, 1);
	assert.equal(supervisor.roles.length, 13);
	assert.equal(single.roles[0].tools.length, 52);
	assert.equal(single.roles[0].tools.includes("exec"), false);
	const union = [...new Set(supervisor.roles.flatMap((role) => role.tools))].sort();
	assert.deepEqual(union, single.roles[0].tools);
	assert.equal(new Set(supervisor.roles.map((role) => role.tools.join(","))).size, 13);
	const byRole = Object.fromEntries(supervisor.roles.map((role) => [role.role, role.tools]));
	assert.equal(byRole.recon.includes("metasploit"), false);
	assert.equal(byRole.recon.includes("nmap"), true);
	assert.equal(byRole["reporting-remediation"].includes("nmap"), false);
	assert.equal(byRole.penetration.includes("metasploit"), true);
	for (const profile of [single, supervisor]) {
		assert.equal(profile.version, "1.0.0");
		assert.equal(profile.sha256.length, 64);
	}
});

test("port discovery tools are reserved for the recon role", async () => {
	const supervisor = await loadProfile("supervisor", catalog);
	for (const role of supervisor.roles) {
		for (const tool of ["nmap", "masscan", "rustscan", "fscan"]) {
			assert.equal(role.tools.includes(tool), role.role === "recon", `${role.role}: ${tool}`);
		}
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
