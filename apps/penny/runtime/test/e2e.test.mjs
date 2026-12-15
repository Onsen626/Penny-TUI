// Offline catalog integration checks.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { createGateway } from "../gateway.mjs";

const root = join(import.meta.dirname, "..");
const catalog = await loadCatalog(root);

test("an argument the YAML requires is refused before the command starts", async () => {
	const gateway = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: "/tmp", timeoutMs: 30_000 });
	assert.deepEqual(await gateway.call("nmap", {}), {
		content: "missing required argument: nmap.target",
		isError: true,
	});
});

test("every imported skill loads with its instructions and files", async () => {
	const gateway = createGateway({ tools: catalog.tools, skills: catalog.skills, root, cwd: "/tmp" });
	for (const name of catalog.skills.keys()) {
		const reply = await gateway.call("skill", { name });
		assert.equal(reply.isError, false, name);
		assert.ok(reply.content.includes(`Skill directory: ${join(root, "skills", name)}`), name);
		assert.ok(reply.content.includes("---\nname:"), name);
	}
});
