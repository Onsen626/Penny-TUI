// Only local byte operations are registered. Neither tool interprets its input as instructions.
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";

export const tools = new Map([
	["read-record", { version: "1.0.0", run: (path) => readFile(path) }],
	["archive-evidence", { version: "1.0.0", run: archiveEvidence }],
]);

async function archiveEvidence(source, destination) {
	const bytes = await readFile(source);
	await writeFile(destination, bytes, { flag: "wx" });
	return { bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") };
}
