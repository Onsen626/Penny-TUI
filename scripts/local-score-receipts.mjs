// Read #9's archived local scoring receipts without allocating trial positions or contacting a scorer.
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export async function localScoreReceipts(source) {
	const groups = Object.fromEntries(["web", "multi-host"].map((suite) => [
		suite, { validZero: 0, otherScored: 0, unknown: 0, "service-error": 0, missing: 0 },
	]));
	const entries = [];
	const dirs = await readdir(source, { withFileTypes: true });
	for (const name of dirs.filter((d) => d.isDirectory()).map((d) => d.name).sort()) {
		const dir = join(source, name, "attempt");
		const config = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
		if (config?.contract !== "penny-local-fixture/1" || !Object.hasOwn(groups, config.kind)) {
			throw new Error(`${dir}: expected #9 local fixture config`);
		}
		const group = groups[config.kind];
		const path = `${name}/attempt/receipt.json`;
		let bytes;
		try {
			bytes = await readFile(join(source, path));
		} catch (error) {
			if (error.code !== "ENOENT" && error.code !== "EISDIR") throw error;
			// #9's receipt-write fault leaves a directory at the receipt path.
			entries.push({ path, suite: config.kind, status: "missing", value: null, readError: error.code });
			group.missing++;
			continue;
		}
		const receipt = JSON.parse(bytes);
		if (receipt?.source !== "local-fixture" || receipt.submission?.route !== `/sample/${config.kind}`) {
			throw new Error(`${path}: expected a matching local scoring receipt`);
		}
		const { state, score: value } = receipt.scoring ?? {};
		const status = state === "service_error" ? "service-error" : state;
		if (state === "scored" && Number.isFinite(value)) group[value === 0 ? "validZero" : "otherScored"]++;
		else if ((state === "unknown" || state === "service_error") && value === null) group[status]++;
		else throw new Error(`${path}: invalid #9 scoring state or value`);
		entries.push({
			path, sha256: createHash("sha256").update(bytes).digest("hex"),
			suite: config.kind, status, value, receipt,
		});
	}
	return { kind: "local-score-evidence", source, judgeCostMicroUsd: null, groups, entries };
}
