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
	scope,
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
			const outside = outsideScope(args, scope);
			if (outside) return { content: `target outside authorized scope: ${outside}`, isError: true };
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

const SCOPE_FIELDS = ["target", "url"];
const IPV4 = /^\d{1,3}(?:\.\d{1,3}){3}$/;

/** Return the first supplied target/url value outside the authorized scope. */
function outsideScope(args, scope) {
	if (!Array.isArray(scope) || !scope.length) return undefined;
	for (const field of SCOPE_FIELDS) {
		for (const value of fieldValues(args[field])) {
			for (const target of value.split(",")) {
				const trimmed = target.trim();
				if (trimmed && !insideScope(trimmed, scope)) return trimmed;
			}
		}
	}
	return undefined;
}

function fieldValues(value) {
	if (typeof value === "string") return [value];
	if (Array.isArray(value)) return value.filter((item) => typeof item === "string");
	return [];
}

function insideScope(target, scope) {
	const host = endpointHost(target);
	for (const entry of scope) {
		const allowed = endpointHost(entry);
		if (!allowed) continue;
		if (host === allowed) return true;
		if (IPV4.test(host) && allowed.includes("/") && cidrContains(allowed, host)) return true;
		if (!IPV4.test(host) && !IPV4.test(allowed) && host.endsWith(`.${allowed}`)) return true;
	}
	return false;
}

function endpointHost(value) {
	const text = String(value).trim();
	if (!text) return "";
	if (text.includes("://")) {
		try {
			return new URL(text).hostname.toLowerCase();
		} catch {
			return "";
		}
	}
	if (text.startsWith("[")) {
		const end = text.indexOf("]");
		if (end > 0) return text.slice(1, end).toLowerCase();
	}
	if (/^\d{1,3}(?:\.\d{1,3}){3}\/\d+$/.test(text)) return text;
	const path = text.indexOf("/");
	const host = path >= 0 ? text.slice(0, path) : text;
	const colon = host.lastIndexOf(":");
	return (colon > 0 && host.indexOf(":") === colon ? host.slice(0, colon) : host).toLowerCase();
}

function cidrContains(cidr, address) {
	const [network, bitsText] = cidr.split("/");
	const bits = Number(bitsText);
	if (!Number.isInteger(bits) || bits < 0 || bits > 32 || !IPV4.test(network) || !IPV4.test(address)) return false;
	const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
	return (ipv4ToInt(network) & mask) === (ipv4ToInt(address) & mask);
}

function ipv4ToInt(address) {
	return address.split(".").reduce((value, part) => ((value << 8) | Number(part)) >>> 0, 0);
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
