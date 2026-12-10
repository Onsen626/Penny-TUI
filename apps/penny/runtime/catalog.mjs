// Read the imported CyberStrike tool and Skill files; register only enabled, runnable tools.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { parse } from "yaml";

const id = /^[a-zA-Z0-9_.-]+$/;
const formats = new Set(["", "flag", "positional", "combined", "template"]);

/** Tool input errors carry the offending parameter so the model can retry once. */
export class ToolInputError extends Error {}

/**
 * Load `tools/*.yaml` and `skills/<name>/SKILL.md` under `root`.
 * Excluded entries stay in `unsupported` with a reason so the inventory can report them.
 */
export async function loadCatalog(root = import.meta.dirname) {
	const tools = new Map();
	const unsupported = [];
	for (const file of (await readdir(join(root, "tools"))).filter((name) => name.endsWith(".yaml")).sort()) {
		const path = `tools/${file}`;
		const bytes = await readFile(join(root, path));
		const tool = describeTool(readYaml(bytes, path), path);
		if (tools.has(tool.name)) throw new Error(`${path}: duplicate tool name ${tool.name}`);
		if (!tool.enabled) unsupported.push({ name: tool.name, path, reason: "disabled" });
		else if (tool.command.startsWith("internal:")) unsupported.push({ name: tool.name, path, reason: "internal" });
		else tools.set(tool.name, { ...tool, path, sha256: digest(bytes) });
	}
	return { tools, skills: await describeSkills(root), unsupported };
}

function readYaml(bytes, path) {
	try {
		return parse(bytes.toString("utf8"));
	} catch (error) {
		throw new Error(`${path}: ${error.message}`, { cause: error });
	}
}

function describeTool(doc, path) {
	if (doc === null || typeof doc !== "object" || Array.isArray(doc)) throw new Error(`${path}: expected a mapping`);
	const text = (value, field) => {
		if (typeof value !== "string" || !value.trim()) throw new Error(`${path}: ${field} must be a non-empty string`);
		return value;
	};
	const name = text(doc.name, "name");
	if (!id.test(name)) throw new Error(`${path}: name ${name} is not a tool id`);
	if (typeof doc.enabled !== "boolean") throw new Error(`${path}: enabled must be a boolean`);
	const command = text(doc.command, "command");
	const description = text(doc.description, "description");
	const args = doc.args ?? [];
	if (!Array.isArray(args) || args.some((item) => typeof item !== "string"))
		throw new Error(`${path}: args must be a list of strings`);
	const allowedExitCodes = doc.allowed_exit_codes ?? [];
	if (!Array.isArray(allowedExitCodes) || allowedExitCodes.some((item) => !Number.isInteger(item)))
		throw new Error(`${path}: allowed_exit_codes must be a list of integers`);
	const parameters = describeParameters(doc.parameters ?? [], path);
	return {
		name,
		command,
		args,
		description,
		shortDescription: typeof doc.short_description === "string" ? doc.short_description : undefined,
		enabled: doc.enabled,
		allowedExitCodes,
		parameters,
	};
}

function describeParameters(list, path) {
	if (!Array.isArray(list)) throw new Error(`${path}: parameters must be a list`);
	const seen = new Set();
	return list.map((entry, index) => {
		if (entry === null || typeof entry !== "object" || Array.isArray(entry))
			throw new Error(`${path}: parameters[${index}] must be a mapping`);
		const name = typeof entry.name === "string" ? entry.name.trim() : "";
		if (!name) throw new Error(`${path}: parameters[${index}] has no name`);
		if (seen.has(name)) throw new Error(`${path}: duplicate parameter ${name}`);
		seen.add(name);
		const type = typeof entry.type === "string" ? entry.type.trim() : "";
		const flag = typeof entry.flag === "string" ? entry.flag : "";
		const format = typeof entry.format === "string" ? entry.format.trim() : "";
		if (!formats.has(format)) throw new Error(`${path}: parameter ${name} has format ${format}`);
		const position = entry.position;
		if (position !== undefined && position !== null && (!Number.isInteger(position) || position < 0))
			throw new Error(`${path}: parameter ${name} has an invalid position`);
		const template = typeof entry.template === "string" ? entry.template : "";
		if (format === "template" && !template) throw new Error(`${path}: parameter ${name} has no template`);
		const options = entry.options ?? [];
		if (!Array.isArray(options) || options.some((item) => typeof item !== "string"))
			throw new Error(`${path}: parameter ${name} options must be strings`);
		return {
			name,
			type,
			description: typeof entry.description === "string" ? entry.description : "",
			required: entry.required === true,
			default: entry.default,
			itemType: typeof entry.item_type === "string" ? entry.item_type : "",
			flag,
			position: Number.isInteger(position) ? position : undefined,
			format,
			template,
			options,
		};
	});
}

async function describeSkills(root) {
	const skills = new Map();
	const directory = join(root, "skills");
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
		const name = entry.name;
		if (!id.test(name)) throw new Error(`skills/${name}: name is not a Skill id`);
		const files = await listFiles(join(directory, name));
		if (!files.includes("SKILL.md")) throw new Error(`skills/${name}: missing SKILL.md`);
		const hash = createHash("sha256");
		for (const file of files) {
			hash.update(file).update("\0");
			hash.update(await readFile(join(directory, name, file))).update("\0");
		}
		skills.set(name, {
			name,
			dir: `skills/${name}`,
			path: `skills/${name}/SKILL.md`,
			files,
			sha256: hash.digest("hex"),
		});
	}
	return skills;
}

async function listFiles(directory, prefix = "") {
	const files = [];
	for (const entry of await readdir(directory, { withFileTypes: true })) {
		const path = prefix ? `${prefix}/${entry.name}` : entry.name;
		if (entry.isDirectory()) files.push(...(await listFiles(join(directory, entry.name), path)));
		else files.push(path);
	}
	return files.sort();
}

/** Hash one file's bytes, used by the inventory and the offline review profiles. */
export function digest(bytes) {
	return createHash("sha256").update(bytes).digest("hex");
}
