// Execute one tool call the way CyberStrike's host serves its Pi worker: argv in, reply out.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { buildArgv } from "./argv.mjs";
import { ToolInputError } from "./catalog.mjs";
import { runCommand } from "./execute.mjs";

export const skillToolDefinition = {
	name: "skill",
	description: "Load the instructions and resource paths of an available skill",
	parameters: {
		type: "object",
		properties: { name: { type: "string", description: "Skill name from the available skills list" } },
		required: ["name"],
	},
};

/** Bind a tool catalogue to a working directory; `call` returns a reply instead of throwing on failure. */
export function createGateway({
	tools,
	skills,
	root = import.meta.dirname,
	cwd,
	timeoutMs,
	maxBytes,
	executionPrefix,
	onExecution,
	processes,
}) {
	let sequence = 0;
	return {
		async call(name, args = {}, signal) {
			if (name === skillToolDefinition.name) return loadSkill(skills, root, args.name);
			const tool = tools.get(name);
			if (!tool) return { content: `unknown or disabled tool: ${name}`, isError: true };
			// A prefix keeps receipts distinct when several sessions run in the same orchestration.
			const executionId = `${executionPrefix ? `${executionPrefix}:` : ""}${name}:${++sequence}`;
			if (name === "exec") {
				const reply = await runExec(args, { cwd, timeoutMs, maxBytes, signal, executionId, processes });
				onExecution?.(executionId);
				return reply;
			}
			let argv;
			try {
				argv = buildArgv(tool, args);
			} catch (error) {
				if (error instanceof ToolInputError) return { content: error.message, isError: true };
				throw error;
			}
			const result = await runCommand({
				command: tool.command,
				argv,
				cwd,
				timeoutMs,
				maxBytes,
				signal,
				processes,
			});
			const reply = replyFor(tool.command, tool.allowedExitCodes, executionId, result, timeoutMs);
			onExecution?.(executionId);
			return reply;
		},
	};
}

// `exec` runs a shell command from its own parameters rather than the YAML argv rules.
async function runExec(args, { cwd, timeoutMs, maxBytes, signal, executionId, processes }) {
	const command = typeof args.command === "string" ? args.command.trim() : "";
	if (!command) return { content: "missing required argument: exec.command", isError: true };
	const shell = typeof args.shell === "string" && args.shell.trim() ? args.shell : "sh";
	const workdir = typeof args.workdir === "string" && args.workdir.trim() ? args.workdir : cwd;
	const result = await runCommand({ command: shell, argv: ["-c", command], cwd: workdir, timeoutMs, maxBytes, signal, processes });
	return replyFor(shell, [], executionId, result, timeoutMs);
}

function replyFor(command, allowedExitCodes, executionId, result, timeoutMs) {
	const preview = result.truncated ? `\n[Output truncated at ${Buffer.byteLength(result.output)} bytes]` : "";
	if (result.cancelled) return { content: "tool call was cancelled", isError: true, executionId };
	if (result.missing) return { content: `command not found: ${command}`, isError: true, executionId };
	if (result.timedOut) {
		const seconds = Math.round((timeoutMs ?? 300_000) / 1000);
		return { content: `timed out after ${seconds}s${preview}`, isError: true, executionId };
	}
	if (result.exitCode !== 0 && !allowedExitCodes.includes(result.exitCode)) {
		// The model needs the command's own output to tell a bad argument from a missing service.
		const output = result.output.trim();
		return {
			content: `exited with code ${result.exitCode}${preview}${output ? `\n${output}` : ""}`,
			isError: true,
			executionId,
		};
	}
	return {
		content: `${result.output}${preview}\n[Execution receipt: ${executionId}]`,
		isError: false,
		executionId,
		exitCode: result.exitCode,
	};
}

async function loadSkill(skills, root, name) {
	const skill = skills.get(name);
	if (!skill) return { content: `unknown skill: ${name}`, isError: true };
	const body = await readFile(join(root, skill.path), "utf8");
	const content = [
		body.trim(),
		`Skill directory: ${join(root, skill.dir)}`,
		`Files: ${skill.files.join(", ")}`,
	].join("\n\n");
	return { content, isError: false };
}
