// Parse the /supervisor command line. Everything after the command is the task text.
export function parseSupervisorArgs(args) {
	return { objective: String(args ?? "") };
}

/** Split the authorized scope; the runtime requires at least one non-empty target. */
export function splitScope(value) {
	return [...new Set(String(value ?? "").split(/[,\s]+/).map((item) => item.trim()).filter(Boolean))];
}
