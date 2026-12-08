// Offline review commands operate only on records already present in the selected store.
import { homedir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { exportReport, FindingError, registerFinding } from "./findings.mjs";
import { isRunId, localPath } from "./records.mjs";

const usage = `node apps/penny/findings-cli.mjs submit RUN_ID --request KEY --file DRAFT [--session main|EXPERT_ID] [--store DIR]
node apps/penny/findings-cli.mjs revise RUN_ID FINDING_ID --request KEY --file DRAFT [--session main|EXPERT_ID] [--store DIR]
node apps/penny/findings-cli.mjs export RUN_ID [--store DIR]`;

function parse(argv) {
	const [command, ...args] = argv;
	if (!["submit", "revise", "export"].includes(command)) throw new Error(usage);
	const options = { store: { type: "string", default: join(homedir(), ".penny", "runs") } };
	if (command !== "export")
		Object.assign(options, {
			request: { type: "string" },
			file: { type: "string" },
			session: { type: "string", default: "main" },
		});
	const { values, positionals } = parseArgs({ args, options, allowPositionals: true });
	const [runId, findingId] = positionals;
	if (!isRunId(runId) || positionals.length !== (command === "revise" ? 2 : 1)) throw new Error(usage);
	const store = localPath(values.store);
	if (command === "export") return { command, runId, store };
	if (!values.request?.trim() || !values.session.trim() || (command === "revise" && !findingId.trim()))
		throw new Error(usage);
	return {
		command,
		runId,
		store,
		findingId,
		request: values.request,
		session: values.session,
		file: localPath(values.file),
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
		const result = args.command === "export" ? exportReport(args) : registerFinding(args);
		console.log(JSON.stringify(result, null, 2));
	} catch (error) {
		console.error(
			JSON.stringify({ state: error instanceof FindingError ? error.state : "io_error", detail: error.message }),
		);
		process.exitCode = 1;
	}
}

main(process.argv.slice(2));
