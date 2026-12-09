// Penny-TUI #3: the model sees each tool's YAML parameters as JSON Schema.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { loadCatalog } from "../catalog.mjs";
import { inputSchema } from "../schema.mjs";
import { fixture } from "./support.mjs";

const catalog = await loadCatalog(join(import.meta.dirname, ".."));

test("nmap exposes its target as the only required argument", () => {
	const schema = inputSchema(catalog.tools.get("nmap"));
	assert.deepEqual(schema.required, ["target"]);
	assert.deepEqual(Object.keys(schema.properties), [
		"target",
		"ports",
		"timing",
		"nse_scripts",
		"os_detection",
		"aggressive",
		"scan_type",
		"additional_args",
	]);
	assert.equal(schema.properties.target.type, "string");
	assert.equal(schema.properties.os_detection.type, "boolean");
});

test("types, defaults, enums and array items follow the parameter definition", async (t) => {
	const dir = await fixture(t, {
		tools: {
			shapes: `
name: "shapes"
command: "true"
enabled: true
description: "Schema shapes"
parameters:
  - name: "retries"
    type: "int"
    description: "Retries"
    default: 3
  - name: "mode"
    type: "string"
    description: "Mode"
    options: ["fast", "slow"]
  - name: "hosts"
    type: "array"
    item_type: "int"
    description: "Hosts"
  - name: "note"
    type: ""
    description: "Untyped"
  - name: "extra"
    type: "string"
    description: "Extra"
`,
		},
	});
	const schema = inputSchema((await loadCatalog(dir)).tools.get("shapes"));
	assert.equal(schema.properties.retries.type, "number");
	assert.equal(schema.properties.retries.default, 3);
	assert.deepEqual(schema.properties.mode.enum, ["fast", "slow"]);
	assert.equal(schema.properties.hosts.type, "array");
	assert.deepEqual(schema.properties.hosts.items, { type: "number" });
	assert.equal(schema.properties.note.type, "string");
	assert.deepEqual(schema.required, []);
});
