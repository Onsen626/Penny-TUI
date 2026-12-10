// Print the tools and skills both runtime modes load, and fail when they differ.
import { loadCatalog } from "./catalog.mjs";
import { loadProfile } from "./profiles.mjs";
import { loadPrompt } from "./prompt.mjs";

try {
	const catalog = await loadCatalog();
	const profiles = [];
	for (const mode of ["single", "supervisor"]) {
		const profile = await loadProfile(mode, catalog);
		const prompt = await loadPrompt(mode);
		const loaded = new Map();
		for (const role of profile.roles) for (const name of role.tools) loaded.set(name, catalog.tools.get(name));
		profiles.push({
			mode,
			path: profile.path,
			version: profile.version,
			sha256: profile.sha256,
			prompt: prompt ? { path: prompt.path, sha256: prompt.sha256 } : null,
			roles: profile.roles.map(({ role, tools }) => ({ role, tools })),
			tools: [...loaded.keys()].sort().map((name) => {
				const tool = loaded.get(name);
				return { name, path: tool.path, sha256: tool.sha256 };
			}),
			skills: [...catalog.skills.values()].map(({ name, path, files, sha256 }) => ({
				name,
				path,
				files,
				sha256,
			})),
		});
	}
	compare(profiles[0], profiles[1]);
	console.log(
		JSON.stringify(
			{
				equivalent: true,
				catalog: {
					tools: catalog.tools.size,
					skills: catalog.skills.size,
					unsupported: catalog.unsupported,
				},
				profiles,
			},
			null,
			2,
		),
	);
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}

// Both modes must load the same tool bytes and the same Skill packages.
function compare(single, supervisor) {
	for (const { mode, tools, skills } of [single, supervisor]) {
		if (!tools.length) throw new Error(`${mode} loads no tools`);
		if (!skills.length) throw new Error(`${mode} loads no skills`);
	}
	const left = new Map(single.tools.map((tool) => [tool.name, tool.sha256]));
	const right = new Map(supervisor.tools.map((tool) => [tool.name, tool.sha256]));
	for (const [name, sha256] of left) {
		if (right.get(name) !== sha256) throw new Error(`mode mismatch for tool ${name}`);
	}
	for (const name of right.keys()) {
		if (!left.has(name)) throw new Error(`mode mismatch for tool ${name}`);
	}
	for (const [name, sha256] of single.skills.map((skill) => [skill.name, skill.sha256])) {
		const other = supervisor.skills.find((skill) => skill.name === name);
		if (other?.sha256 !== sha256) throw new Error(`mode mismatch for Skill ${name}`);
	}
}
