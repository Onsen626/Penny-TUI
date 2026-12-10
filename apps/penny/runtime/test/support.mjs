// Build a throwaway runtime root for tests: tool YAML, skills and profiles written from fixtures.
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";

export async function fixture(t, { tools = {}, skills = {}, profiles = {} } = {}) {
	const root = await mkdtemp(join(tmpdir(), "penny-runtime-"));
	t.after(() => rm(root, { recursive: true, force: true }));
	await mkdir(join(root, "tools"), { recursive: true });
	await mkdir(join(root, "skills"), { recursive: true });
	await mkdir(join(root, "profiles"), { recursive: true });
	for (const [name, text] of Object.entries(tools)) await writeFile(join(root, "tools", `${name}.yaml`), text);
	for (const [name, files] of Object.entries(skills)) {
		for (const [file, text] of Object.entries(files)) {
			await mkdir(join(root, "skills", name, dirname(file)), { recursive: true });
			await writeFile(join(root, "skills", name, file), text);
		}
	}
	for (const [mode, text] of Object.entries(profiles)) {
		await writeFile(join(root, "profiles", `${mode}.json`), text);
	}
	return root;
}

// A `sh -c <script>` tool: one required positional parameter, no flags.
export const shellTool = (extra = "") => `
name: "echoer"
command: "sh"
args: ["-c"]
enabled: true
short_description: "Run a short shell script"
description: |
  Run a short shell script.
parameters:
  - name: "script"
    type: "string"
    description: "Script to run"
    required: true
    position: 0
${extra}`;

export const skillFiles = (name = "demo", body = "# Demo\n\nUse the demo skill.\n") => ({
	[name]: {
		"SKILL.md": `---\nname: ${name}\ndescription: Demo skill for tests\n---\n\n${body}`,
		"references/notes.md": "notes\n",
	},
});

// The `exec` tool's real YAML shape: a shell, a required command and an optional workdir.
export const execTool = `
name: "exec"
command: "sh"
args: ["-c"]
enabled: true
short_description: "Run a shell command"
description: |
  Run a shell command.
parameters:
  - name: "command"
    type: "string"
    description: "Command"
    required: true
    position: 0
  - name: "shell"
    type: "string"
    description: "Shell"
    default: "sh"
  - name: "workdir"
    type: "string"
    description: "Working directory"
`;
