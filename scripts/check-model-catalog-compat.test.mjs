// The model-catalog compatibility check skips a release this checkout has no git tag for.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./check-model-catalog-compat.mjs", import.meta.url));

/** Run the script with an `npm` that only answers `view … version`, and the repository's real git. */
function check(t, version) {
	const directory = mkdtempSync(join(tmpdir(), "pi-model-catalog-compat-test-"));
	t.after(() => rmSync(directory, { recursive: true, force: true }));
	const npm = join(directory, "npm");
	writeFileSync(
		npm,
		`#!/bin/sh\nif [ "$1" = "view" ]; then printf '%s\\n' "${version}"; exit 0; fi\necho "unexpected npm call: $*" >&2\nexit 1\n`,
	);
	chmodSync(npm, 0o755);
	return spawnSync(process.execPath, [script], {
		encoding: "utf8",
		env: { ...process.env, PATH: `${directory}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}` },
	});
}

test("skips a release whose tag this checkout lacks", (t) => {
	if (process.platform === "win32") {
		t.skip("the npm shim is a shell script");
		return;
	}
	const result = check(t, "9.9.9");
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /Skipped: this checkout has no v9\.9\.9 tag/);
});

test("skips a release older than the minimum before looking for its tag", (t) => {
	if (process.platform === "win32") {
		t.skip("the npm shim is a shell script");
		return;
	}
	const result = check(t, "1.0.0");
	assert.equal(result.status, 0, result.stderr);
	assert.match(result.stdout, /older than MINIMUM_PI_VERSION/);
});
