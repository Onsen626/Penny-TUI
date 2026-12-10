// Penny-TUI #3: arguments follow the YAML parameter list the way CyberStrike builds argv.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { buildArgv, splitArgs } from "../argv.mjs";
import { loadCatalog, ToolInputError } from "../catalog.mjs";
import { fixture, shellTool } from "./support.mjs";

const catalog = await loadCatalog(join(import.meta.dirname, ".."));
const tool = (name) => catalog.tools.get(name);

test("nmap keeps each scan option next to its value", () => {
	assert.deepEqual(
		buildArgv(tool("nmap"), {
			target: "192.0.2.1",
			ports: "18081",
			scan_type: "-sT -sV -sC",
			additional_args: "-Pn --script http-headers,http-title,http-server-header",
		}),
		["-sT", "-sV", "-sC", "-p", "18081", "192.0.2.1", "-Pn", "--script", "http-headers,http-title,http-server-header"],
	);
	assert.deepEqual(
		buildArgv(tool("nmap"), {
			target: "192.0.2.1",
			ports: "18081",
			scan_type: "-sT -sV -sC",
			nse_scripts: "http-title",
			additional_args: "-Pn --max-retries 3",
		}),
		["-sT", "-sV", "-sC", "-p", "18081", "--script", "http-title", "192.0.2.1", "-Pn", "--max-retries", "3"],
	);
});

test("flag, combined, template and boolean parameters render their declared form", async (t) => {
	const dir = await fixture(t, {
		tools: {
			forms: `
name: "forms"
command: "true"
args: ["run"]
enabled: true
description: "Every parameter form"
parameters:
  - name: "level"
    type: "int"
    description: "Level"
    flag: "--level"
    format: "combined"
  - name: "timing"
    type: "string"
    description: "Timing"
    format: "template"
    template: "-T{value}"
  - name: "verbose"
    type: "bool"
    description: "Verbose"
    flag: "-v"
  - name: "quiet"
    type: "bool"
    description: "Quiet"
    flag: "-q"
  - name: "ports"
    type: "string"
    description: "Ports"
    flag: "-p"
`,
		},
	});
	const forms = (await loadCatalog(dir)).tools.get("forms");
	assert.deepEqual(buildArgv(forms, { level: 3, timing: "4", verbose: true, quiet: false, ports: "80, 443" }), [
		"run",
		"--level=3",
		"-T4",
		"-v",
		"-p",
		"80,443",
	]);
});

test("positional gaps keep declared order and fall back to defaults", async (t) => {
	const dir = await fixture(t, {
		tools: {
			order: `
name: "order"
command: "true"
enabled: true
description: "Positional order"
parameters:
  - name: "target"
    type: "string"
    description: "Target"
    required: true
    position: 1
  - name: "output"
    type: "string"
    description: "Output"
    position: 2
    default: "out.txt"
  - name: "extra"
    type: "string"
    description: "Extra"
    position: 3
`,
		},
	});
	const order = (await loadCatalog(dir)).tools.get("order");
	assert.deepEqual(buildArgv(order, { target: "example.com" }), ["example.com", "out.txt"]);
	assert.deepEqual(buildArgv(order, { target: "example.com", extra: "x" }), ["example.com", "out.txt", "x"]);
});

test("missing required input is refused by name", async (t) => {
	const dir = await fixture(t, { tools: { echoer: shellTool() } });
	const echoer = (await loadCatalog(dir)).tools.get("echoer");
	assert.throws(() => buildArgv(echoer, {}), (error) => {
		assert.equal(error instanceof ToolInputError, true);
		assert.equal(error.message, "missing required argument: echoer.script");
		return true;
	});
});

test("additional_args keeps quoted runs together", () => {
	assert.deepEqual(splitArgs('-Pn --header "X-Test: yes" -o=a,b'), ["-Pn", "--header", "X-Test: yes", "-o=a,b"]);
	assert.deepEqual(splitArgs(""), []);
});

test("a tool without declared parameters maps arguments to --name value", async (t) => {
	const dir = await fixture(t, {
		tools: {
			plain: `
name: "plain"
command: "true"
args: ["--flag"]
enabled: true
description: "No parameter list"
`,
		},
	});
	const plain = (await loadCatalog(dir)).tools.get("plain");
	assert.deepEqual(buildArgv(plain, { query: "x", limit: 2 }), ["--flag", "--query", "x", "--limit", "2"]);
});
