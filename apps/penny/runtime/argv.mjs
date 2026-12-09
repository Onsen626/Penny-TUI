// Turn a tool's YAML parameter list and the model's arguments into an argv, as CyberStrike does.
import { ToolInputError } from "./catalog.mjs";

const special = new Set(["additional_args", "scan_type", "action"]);

/** Build the argv for `tool`; missing required input throws `ToolInputError` naming the parameter. */
export function buildArgv(tool, args = {}) {
	if (!tool.parameters.length) return [...tool.args, ...genericArgs(args)];
	const argv = [];
	const scanType = typeof args.scan_type === "string" ? args.scan_type.trim() : "";
	const positional = tool.parameters.filter((param) => param.position !== undefined);
	const flags = tool.parameters.filter((param) => param.position === undefined);
	// A scan_type replaces the YAML defaults and is inserted again below.
	if (!(scanType && tool.name === "nmap")) argv.push(...tool.args);
	pushSubcommand(tool, positional, args, argv);
	for (const param of flags) pushFlag(tool, param, args, argv);
	pushPositionals(tool, positional, args, argv);
	const extra = typeof args.additional_args === "string" ? args.additional_args : "";
	if (extra.trim()) argv.push(...splitArgs(extra));
	if (scanType) insertScanType(tool, scanType, argv);
	return argv;
}

function genericArgs(args) {
	const argv = [];
	for (const [key, value] of Object.entries(args)) {
		if (key === "_tool_name") continue;
		argv.push(`--${key}`, String(value));
	}
	return argv;
}

// A subcommand (position 0) goes right after the fixed arguments, before every flag.
function pushSubcommand(tool, positional, args, argv) {
	const param = positional.find((entry) => entry.position === 0);
	if (!param) return;
	const value = resolve(tool, param, args);
	if (value == null) {
		if (param.required) throw new ToolInputError(`missing required argument: ${tool.name}.${param.name}`);
		return;
	}
	argv.push(format(param, value));
}

function pushFlag(tool, param, args, argv) {
	if (special.has(param.name)) return;
	const value = resolve(tool, param, args);
	if (value == null) {
		if (param.required) throw new ToolInputError(`missing required argument: ${tool.name}.${param.name}`);
		return;
	}
	if (param.type === "bool") {
		const on = value === true || value === 1 || (typeof value === "string" && /^(true|1|yes)$/i.test(value));
		if (!on) return;
		if (param.flag) argv.push(param.flag);
		return;
	}
	const formatted = format(param, value);
	if (!formatted.trim()) {
		if (param.required) throw new ToolInputError(`missing required argument: ${tool.name}.${param.name}`);
		return;
	}
	switch (param.format || "flag") {
		case "combined":
			argv.push(param.flag ? `${param.flag}=${formatted}` : formatted);
			return;
		case "template": {
			const template = param.template
				.replaceAll("{flag}", param.flag)
				.replaceAll("{value}", formatted)
				.replaceAll("{name}", param.name);
			argv.push(...template.split(/\s+/).filter(Boolean));
			return;
		}
		case "positional":
			argv.push(formatted);
			return;
		default:
			if (param.flag) argv.push(param.flag);
			argv.push(formatted);
	}
}

// Positional values keep their declared order after the flags; gaps use a default or are skipped.
function pushPositionals(tool, positional, args, argv) {
	const highest = positional.reduce((max, param) => Math.max(max, param.position), 0);
	for (let position = 1; position <= highest; position++) {
		const param = positional.find((entry) => entry.position === position);
		if (!param) continue;
		const value = resolve(tool, param, args);
		if (value == null) {
			if (param.required) throw new ToolInputError(`missing required argument: ${tool.name}.${param.name}`);
			continue;
		}
		argv.push(format(param, value));
	}
}

function insertScanType(tool, scanType, argv) {
	const values = splitArgs(scanType);
	if (!values.length) return;
	if (tool.name === "nmap") {
		argv.unshift(...values);
		return;
	}
	// Other tools take scan options before their trailing target argument.
	let insertAt = argv.length;
	for (let index = argv.length - 1; index >= 0; index--) {
		if (!argv[index].startsWith("-")) insertAt = index;
	}
	argv.splice(insertAt, 0, ...values);
}

function resolve(tool, param, args) {
	const value = args[param.name];
	if (value != null) return value;
	if (param.required) return null;
	return param.default ?? null;
}

function format(param, value) {
	if (param.type === "array") return Array.isArray(value) ? value.map(String).join(",") : String(value);
	if (param.type === "object") return JSON.stringify(value);
	const text = String(value);
	return param.name === "ports" ? text.replaceAll(" ", "") : text;
}

/** Split `additional_args` on whitespace, keeping quoted runs together (CyberStrike's rule). */
export function splitArgs(text) {
	const values = [];
	let current = "";
	let quote = "";
	let escape = false;
	for (let index = 0; index < text.length; index++) {
		const char = text[index];
		if (escape) {
			current += char;
			escape = false;
			continue;
		}
		if (char === "\\") {
			const next = text[index + 1];
			if (next === '"' || next === "'") {
				current += next;
				index++;
			} else {
				current += char;
				escape = true;
			}
			continue;
		}
		if (!quote && (char === '"' || char === "'")) {
			quote = char;
			continue;
		}
		if (quote && char === quote) {
			quote = "";
			continue;
		}
		if (!quote && /\s/.test(char)) {
			if (current) values.push(current);
			current = "";
			continue;
		}
		current += char;
	}
	if (current) values.push(current);
	return values.length ? values : text.split(/\s+/).filter(Boolean);
}
