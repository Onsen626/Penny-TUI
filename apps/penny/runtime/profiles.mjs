// Read a runtime profile and resolve each role to the tools it may call.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "./catalog.mjs";

const id = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;
const modes = new Set(["single", "supervisor"]);

/** Load `profiles/<mode>.json`; a role without `tools` may call every enabled tool. */
export async function loadProfile(mode, catalog, root = import.meta.dirname) {
	if (!modes.has(mode)) throw new Error(`unknown runtime profile: ${mode}`);
	const path = `profiles/${mode}.json`;
	const bytes = await readFile(join(root, path));
	let profile;
	try {
		profile = JSON.parse(bytes.toString("utf8"));
	} catch (error) {
		throw new Error(`${path}: ${error.message}`, { cause: error });
	}
	if (profile === null || typeof profile !== "object" || Array.isArray(profile))
		throw new Error(`${path}: expected an object`);
	if (typeof profile.version !== "string" || !profile.version.trim())
		throw new Error(`${path}: expected a version`);
	if (profile.roles === null || typeof profile.roles !== "object" || Array.isArray(profile.roles))
		throw new Error(`${path}: expected roles`);
	const entries = Object.entries(profile.roles);
	if (!entries.length) throw new Error(`${path}: no roles`);
	const all = [...catalog.tools.keys()].sort();
	const roles = entries.map(([role, assignment]) => {
		if (!id.test(role)) throw new Error(`${path}: invalid role name ${role}`);
		if (assignment === null || typeof assignment !== "object" || Array.isArray(assignment))
			throw new Error(`${path}: role ${role} must be an object`);
		if (typeof assignment.prompt !== "string" || !assignment.prompt.trim())
			throw new Error(`${path}: role ${role} needs a prompt`);
		if (
			assignment.description !== undefined &&
			(typeof assignment.description !== "string" || !assignment.description.trim())
		)
			throw new Error(`${path}: role ${role} description must be a non-empty string`);
		const listed = assignment.tools;
		if (listed !== undefined) {
			if (!Array.isArray(listed) || !listed.length || listed.some((tool) => typeof tool !== "string"))
				throw new Error(`${path}: role ${role} tools must be a non-empty list`);
			if (new Set(listed).size !== listed.length) throw new Error(`${path}: role ${role} repeats a tool`);
			for (const tool of listed) {
				if (all.includes(tool)) continue;
				const excluded = catalog.unsupported.find((entry) => entry.name === tool);
				throw new Error(`${path}: role ${role} requires ${excluded ? `${excluded.reason} tool ${tool}` : `unknown tool ${tool}`}`);
			}
		}
		return { role, description: assignment.description?.trim(), prompt: assignment.prompt, tools: listed ? [...listed].sort() : all };
	});
	return { mode, path, version: profile.version, sha256: digest(bytes), roles };
}
