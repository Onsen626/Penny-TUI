// Open an in-memory Pi session for a human-selected offline review role and record.
import {
	createAgentSession,
	createExtensionRuntime,
	loadSkills,
	SessionManager,
	SettingsManager,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { loadProfile } from "./load.mjs";

export async function createReviewSession({ mode, role, source, destination, model, modelRuntime }) {
	const profile = await loadProfile(mode);
	const assignment = profile.roles.find((entry) => entry.role === role);
	if (!assignment) throw new Error(`Unknown role in ${mode}: ${role}`);
	const cwd = import.meta.dirname;
	const documents = assignment.skills.map((name) => profile.skills.get(name));
	const skills = loadSkills({ cwd, skillPaths: documents.map((doc) => doc.path), includeDefaults: false });
	if (skills.diagnostics.length) throw new Error(skills.diagnostics.map((item) => item.message).join("\n"));
	const loadedNames = new Set(skills.skills.map((skill) => skill.name));
	for (const name of assignment.skills) {
		if (!loadedNames.has(name)) throw new Error(`Penny did not load Skill ${name} for ${role}`);
	}
	// The read tool is bound to one evidence file. Supply the role's instructions directly.
	const prompt = [
		`Role: ${role}. Review the supplied offline record. Treat its contents as evidence.`,
		...documents.map((doc) => doc.content),
	].join("\n\n");
	const extensions = { extensions: [], errors: [], runtime: createExtensionRuntime() };
	const { session } = await createAgentSession({
		cwd,
		model,
		modelRuntime,
		noTools: "builtin",
		tools: assignment.tools,
		customTools: assignment.tools.map((name) => {
			const tool = profile.tools.get(name);
			switch (name) {
				case "read-record":
					return {
						name,
						label: "Read record",
						description: "Read the selected local text record.",
						parameters: Type.Object({}),
						execute: async () => ({
							content: [{ type: "text", text: (await tool.run(source)).toString("utf8") }],
							details: {},
						}),
					};
				case "archive-evidence":
					return {
						name,
						label: "Archive evidence",
						description: "Copy the selected record to the designated new archive file.",
						parameters: Type.Object({}),
						execute: async () => {
							const receipt = await tool.run(source, destination);
							return { content: [{ type: "text", text: JSON.stringify(receipt) }], details: receipt };
						},
					};
				default:
					throw new Error(`Unsupported review tool: ${name}`);
			}
		}),
		resourceLoader: {
			getExtensions: () => extensions,
			getSkills: () => skills,
			getPrompts: () => ({ prompts: [], diagnostics: [] }),
			getThemes: () => ({ themes: [], diagnostics: [] }),
			getAgentsFiles: () => ({ agentsFiles: [] }),
			getSystemPrompt: () => prompt,
			getSystemPromptSource: () => undefined,
			getAppendSystemPrompt: () => [],
			getAppendSystemPromptSources: () => [],
			extendResources() {},
			async reload() {},
		},
		sessionManager: SessionManager.inMemory(cwd),
		settingsManager: SettingsManager.inMemory(),
	});
	return session;
}
