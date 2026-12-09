// #7: check the installed launcher's first visible heading, including its actual terminal cell styles.
// Run: node apps/penny/brand-pty.mjs [absolute path to penny]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import xterm from "@xterm/headless";

const launcher = resolve(process.argv[2] ?? join(import.meta.dirname, "penny"));
for (const [appearance, cols] of [
	["dark", 90],
	["light", 90],
	["dark", 32],
	["light", 32],
]) {
	const home = mkdtempSync(join(tmpdir(), "penny-brand-"));
	try {
		mkdirSync(join(home, ".pi", "agent"), { recursive: true });
		writeFileSync(join(home, ".pi", "agent", "settings.json"), JSON.stringify({ theme: appearance }));
		const child = spawnSync(
			"expect",
			[
				"-c",
				`
			log_user 0
			set timeout 15
			set stty_init "rows 50 columns $env(COLS)"
			log_file -a $env(HOME)/screen
			spawn -noecho $env(LAUNCHER)
			expect {
				-ex "Supervisor" {}
				timeout {exit 2}
				eof {exit 3}
			}
			log_file
			send -- "\\033"
			after 250
			send -- "/quit"
			after 150
			send -- "\\r"
			expect {
				eof {}
				timeout {exit 4}
			}
			exit [lindex [wait] 3]
		`,
			],
			{
				cwd: home,
				timeout: 35000,
				encoding: "utf8",
				env: {
					HOME: home,
					PATH: process.env.PATH,
					TERM: "xterm-256color",
					COLORTERM: "truecolor",
					COLS: String(cols),
					LAUNCHER: launcher,
					PI_NO_LOCAL_LLM: "1",
					AWS_EC2_METADATA_DISABLED: "true",
				},
			},
		);
		assert.ifError(child.error);
		assert.equal(child.status, 0, child.stderr || `launcher did not reach the mode menu or quit: ${child.status}`);
		const term = new xterm.Terminal({ cols, rows: 50, allowProposedApi: true });
		await new Promise((done) => term.write(readFileSync(join(home, "screen")), done));
		const buffer = term.buffer.active;
		const rows = Array.from({ length: term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i));
		const row = rows.findIndex((line) => line.translateToString(true).trim());
		assert.notEqual(row, -1, "missing startup heading");
		const title = rows[row];
		const line = title.translateToString(true);
		console.log(`${appearance} ${cols} columns, row ${row + 1}, column ${line.search(/\S/) + 1}: ${line.trim()}`);
		assert.equal(line.trim(), "Penny v0.1.0");
		const at = title.translateToString().indexOf("Penny");
		const colors = [];
		for (let i = 0; i < "Penny v0.1.0".length; i++) {
			if (i === 5) continue;
			const cell = title.getCell(at + i);
			assert.equal(Boolean(cell.isBold()), i < 5);
			assert.ok(cell.isFgRGB());
			const color = cell.getFgColor();
			const group = Number(i > 5);
			colors[group] ??= color;
			assert.equal(color, colors[group]);
		}
		const luminances = colors.map((color) => {
			const rgb = [color >> 16, (color >> 8) & 255, color & 255];
			assert.ok(rgb[2] > rgb[0] && rgb[0] > rgb[1], "expected purple");
			const [r, g, b] = rgb.map((n) => (n <= 10 ? n / 3294.6 : ((n / 255 + 0.055) / 1.055) ** 2.4));
			return 0.2126 * r + 0.7152 * g + 0.0722 * b;
		});
		assert.ok(luminances[1] > luminances[0], "version must be lighter than the brand");
		const contrast = luminances.map((l) => (appearance === "dark" ? (l + 0.05) / 0.05 : 1.05 / (l + 0.05)));
		assert.ok(
			contrast.every((ratio) => ratio >= 4.5),
			"low contrast against the reference background",
		);
		console.log(
			"PASS: bold brand and lighter regular version",
			colors.map((c) => c.toString(16)),
			"contrast against black/white",
			contrast.map((ratio) => ratio.toFixed(2)),
		);
		term.dispose();
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}
