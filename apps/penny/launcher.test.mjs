// Public launcher checks use an external working directory and no terminal.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("penny", import.meta.url));
const installer = fileURLToPath(new URL("install.mjs", import.meta.url));

function fixture(t) {
	const home = mkdtempSync(join(tmpdir(), "penny-install-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const bin = join(home, ".local/bin");
	mkdirSync(bin, { recursive: true });
	const path = join(bin, "penny");
	const install = (...args) => spawnSync(process.execPath, [installer, ...args], {
		encoding: "utf8", cwd: home, env: { HOME: home, PATH: [home, bin].join(delimiter) },
	});
	return { home, path, install };
}

test("install creates a user-owned PATH entry pointing to this checkout", (t) => {
	const { install, path } = fixture(t);
	const result = install();
	assert.equal(result.status, 0, result.stderr);
	assert.equal(readlinkSync(path), launcher);
});

test("install stops before creating a conflicting command elsewhere on PATH", (t) => {
	const { home, install, path } = fixture(t);
	const other = join(home, "penny");
	writeFileSync(other, "original", { mode: 0o755 });
	const result = install();
	assert.notEqual(result.status, 0);
	assert.match(result.stderr, /already exists/);
	assert.equal(existsSync(path), false);
	assert.equal(readFileSync(other, "utf8"), "original");
});

test("uninstall removes only this checkout's link and preserves the archive", (t) => {
	const { home, path, install } = fixture(t);
	const store = join(home, ".penny", "runs");
	mkdirSync(store, { recursive: true });
	writeFileSync(join(store, "evidence"), "retain");
	assert.equal(install().status, 0);
	const result = install("--uninstall");
	assert.equal(result.status, 0, result.stderr);
	assert.equal(existsSync(path), false);
	assert.equal(readFileSync(join(store, "evidence"), "utf8"), "retain");
	writeFileSync(path, "another program");
	assert.notEqual(install("--uninstall").status, 0);
	assert.equal(readFileSync(path, "utf8"), "another program");
});

test("the host session starts with Pi's default tools enabled", (t) => {
	const home = mkdtempSync(join(tmpdir(), "penny-launch-"));
	t.after(() => rmSync(home, { recursive: true, force: true }));
	const bin = join(home, "bin");
	mkdirSync(bin, { recursive: true });
	const fakeNode = join(bin, "node");
	writeFileSync(
		fakeNode,
		`#!/bin/sh
if [ "$1" = "-p" ]; then
  target=$3
  while [ -L "$target" ]; do
    link=$(readlink "$target")
    case "$link" in
      /*) target=$link ;;
      *) target=$(dirname "$target")/$link ;;
    esac
  done
  cd "$(dirname "$target")" && pwd
  exit 0
fi
for arg in "$@"; do printf '%s\\n' "$arg"; done
`,
		{ mode: 0o755 },
	);
	const result = spawnSync(launcher, [], {
		cwd: home,
		encoding: "utf8",
		timeout: 5000,
		env: { HOME: home, PATH: [bin, process.env.PATH].join(delimiter) },
	});
	assert.ifError(result.error);
	assert.equal(result.status, 0, result.stderr);
	const args = result.stdout.split("\n").filter(Boolean);
	assert.ok(args[0].endsWith("packages/coding-agent/dist/bundle/cli.js"));
	assert.ok(args.includes("--offline"));
	assert.ok(args.includes("--no-approve"));
	assert.ok(!args.includes("--no-tools"), "the host session should keep Pi's default tools");
	assert.ok(args.some((arg) => arg.endsWith("/single.js")));
	assert.ok(args.some((arg) => arg.endsWith("/history.js")));
	assert.ok(args.some((arg) => arg.endsWith("/supervisor.js")));
});

test("penny --help describes direct terminal startup and retained commands", () => {
	const result = spawnSync(launcher, ["--help"], { cwd: tmpdir(), encoding: "utf8", timeout: 5000 });
	assert.ifError(result.error);
	assert.equal(result.status, 0);
	assert.match(result.stdout, /Open the Penny terminal with the Single role and tools/);
	assert.doesNotMatch(result.stdout, /penny-mode|\bpi\b|π/i);
	assert.match(result.stdout, /\/supervisor/);
	assert.match(result.stdout, /\/penny-history/);
});
