// Command-line entry point for offline run records.
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { isBudget, isMode, isRunId, showRun, startRun } from "./records.mjs";

const usage = `node apps/penny/cli.mjs start --file PATH [--mode single|supervisor] [--model-version LABEL] [--token-budget N] [--store DIR]
node apps/penny/cli.mjs show RUN_ID [--store DIR]`;

function localPath(value) {
	if (!value || /^[a-z][a-z0-9+.-]*:\/\//i.test(value) || /^[\\/]{2}/.test(value)) {
		throw new Error("Expected a local filesystem path");
	}
	return resolve(value);
}

function parse(argv) {
	const [command, ...args] = argv;
	if (command !== "start" && command !== "show") throw new Error(usage);
	const options = { store: { type: "string", default: join(homedir(), ".penny", "runs") } };
	if (command === "start")
		Object.assign(options, {
			file: { type: "string" },
			mode: { type: "string", default: "single" },
			"model-version": { type: "string", default: "offline-no-model" },
			"token-budget": { type: "string", default: "0" },
		});
	const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
	const store = localPath(values.store);
	if (command === "show") {
		if (positionals.length !== 1 || !isRunId(positionals[0])) throw new Error("Expected one Run ID from start");
		return { command, store, runId: positionals[0] };
	}
	if (positionals.length || !isMode(values.mode) || !values["model-version"].trim()) throw new Error(usage);
	const tokenBudget = Number(values["token-budget"]);
	if (!/^\d+$/.test(values["token-budget"]) || !isBudget(tokenBudget))
		throw new Error("Expected a nonnegative integer token budget");
	return {
		command,
		store,
		config: { file: localPath(values.file), mode: values.mode, modelVersion: values["model-version"], tokenBudget },
	};
}

function main(argv) {
	if (argv.length === 1 && argv[0] === "--help") {
		console.log(usage);
		return;
	}
	let args;
	try {
		args = parse(argv);
	} catch (error) {
		console.error(JSON.stringify({ state: "invalid_arguments", detail: error.message }));
		process.exitCode = 2;
		return;
	}
	try {
		const result = args.command === "start" ? startRun(args.store, args.config) : showRun(args.store, args.runId);
		console.log(JSON.stringify(result));
		if (args.command === "start" ? result.status !== "completed" : result.state !== "available") process.exitCode = 1;
	} catch (error) {
		console.error(JSON.stringify({ state: "io_error", detail: error.message }));
		process.exitCode = 1;
	}
}

main(process.argv.slice(2));
