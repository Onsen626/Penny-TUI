// Read the two offline review profiles; resolve every role to local documents and tools.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { tools } from "./tools.mjs";

const id = /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/;

function isTable(value) {
	return value !== null && typeof value === "object" && !Array.isArray(value) && Object.keys(value).length > 0;
}

function isIdList(value) {
	return Array.isArray(value) && value.length > 0 && value.every((item) => typeof item === "string" && id.test(item))
		&& new Set(value).size === value.length;
}

async function readJson(root, path) {
	const bytes = await readFile(join(root, path));
	try {
		return { value: JSON.parse(bytes.toString("utf8")), sha256: digest(bytes) };
	} catch (error) {
		throw new Error(`${path}: ${error.message}`, { cause: error });
	}
}

function digest(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}

/** Load only the tools and Skill text reached from the selected profile's roles. */
export async function loadProfile(mode, root = import.meta.dirname) {
	if (mode !== "single" && mode !== "supervisor") throw new Error(`Unknown offline profile: ${mode}`);
	const path = `profiles/${mode}.json`;
	const { value: profile, sha256 } = await readJson(root, path);
	if (!isTable(profile) || typeof profile.version !== "string" || !profile.version.trim() || !isTable(profile.roles)) {
		throw new Error(`${path}: expected a version and roles`);
	}
	const { value: catalog } = await readJson(root, "catalog.json");
	if (!isTable(catalog)) throw new Error("catalog.json: expected Skill names and tool dependencies");
	const skills = new Map();
	const loadedTools = new Map();
	const roles = [];
	for (const [role, names] of Object.entries(profile.roles)) {
		if (!id.test(role) || !isIdList(names)) throw new Error(`${path}: invalid role or Skill list for ${role}`);
		const roleTools = new Set();
		for (const name of names) {
			if (!Object.hasOwn(catalog, name)) throw new Error(`${path}: ${role} requires missing Skill ${name}`);
			const requiredTools = catalog[name];
			if (!isIdList(requiredTools)) throw new Error(`catalog.json: invalid tool list for ${name}`);
			for (const toolName of requiredTools) {
				const tool = tools.get(toolName);
				if (!tool) throw new Error(`${path}: ${role}/${name} requires missing tool ${toolName}`);
				roleTools.add(toolName);
				loadedTools.set(toolName, tool);
			}
			if (skills.has(name)) continue;
			const skillPath = `skills/${name}/SKILL.md`;
			const bytes = await readFile(join(root, skillPath));
			const content = bytes.toString("utf8");
			if (!content.trim()) throw new Error(`${skillPath}: empty Skill`);
			skills.set(name, { path: skillPath, sha256: digest(bytes), content });
		}
		roles.push({ role, skills: names, tools: [...roleTools].sort() });
	}
	for (const name of Object.keys(catalog)) {
		if (!skills.has(name)) throw new Error(`${path}: no role covers required Skill ${name}`);
	}
	return { mode, path, version: profile.version, sha256, roles, skills, tools: loadedTools };
}

/** Compare effective tool versions and Skill files; return a portable inventory for both profiles. */
export function compareProfiles(single, supervisor) {
	for (const name of new Set([...single.tools.keys(), ...supervisor.tools.keys()])) {
		if (single.tools.get(name)?.version !== supervisor.tools.get(name)?.version) {
			throw new Error(`Tool version mismatch: ${name}`);
		}
	}
	for (const name of new Set([...single.skills.keys(), ...supervisor.skills.keys()])) {
		const a = single.skills.get(name);
		const b = supervisor.skills.get(name);
		if (!a || !b || a.sha256 !== b.sha256 || a.path !== b.path) throw new Error(`Skill mismatch: ${name}`);
	}
	return [single, supervisor].map(({ mode, path, version, sha256, roles, tools, skills }) => ({
		mode, path, version, sha256, roles,
		tools: [...tools.keys()].sort().map((name) => ({ name, version: tools.get(name).version })),
		skills: [...skills.keys()].sort().map((name) => {
			const { path, sha256 } = skills.get(name);
			return { name, path, sha256 };
		}),
	}));
}
