// #7: check the installed launcher's first visible heading, including its actual terminal cell styles.
// Run: node apps/penny/brand-pty.mjs [absolute path to penny]
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import xterm from "@xterm/headless";

const launcher = resolve(process.argv[2] ?? join(import.meta.dirname, "penny"));
const WORDMARK_COLUMNS = 42;
const MIN_WORDMARK_COLUMNS = WORDMARK_COLUMNS + 2;
const PURPLE_BG = 0x372958;
const LAVENDER_FG = 0xa79ee8;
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
				-ex "v0.1.0" {}
				timeout {exit 2}
				eof {exit 3}
			}
			after 250
			log_file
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
		assert.equal(child.status, 0, child.stderr || `launcher did not show the startup heading or quit: ${child.status}`);
		const term = new xterm.Terminal({ cols, rows: 50, allowProposedApi: true });
		let title;
		term.onTitleChange((next) => { title = next; });
		await new Promise((done) => term.write(readFileSync(join(home, "screen")), done));
		assert.match(title ?? "", /^Penny - /, "terminal tab uses the Penny brand");
		const buffer = term.buffer.active;
		const rows = Array.from({ length: term.rows }, (_, i) => buffer.getLine(buffer.viewportY + i));
		const text = (line) => line.translateToString(true);
		assert.doesNotMatch(rows.map(text).join("\n"), /\bpi\b|π/i, "startup must not show upstream branding");
		const isBlockRow = (line) => {
			for (let x = 0; x < cols; x++) {
				const cell = line.getCell(x);
				if (cell?.isBgRGB() && cell.getBgColor() === PURPLE_BG) return true;
			}
			return false;
		};

		if (cols >= MIN_WORDMARK_COLUMNS) {
			// Wide terminal: a lavender PENNY wordmark on a solid purple block, version underneath.
			const top = rows.findIndex(isBlockRow);
			assert.notEqual(top, -1, "missing the purple wordmark block");
			const blockRows = [];
			for (let i = top; i < rows.length && isBlockRow(rows[i]); i++) blockRows.push(rows[i]);
			assert.equal(blockRows.length, 6, "the wordmark block should be six rows tall");
			const glyphRows = blockRows.filter((line) => /[█▀▄]/.test(text(line)));
			assert.equal(glyphRows.length, 4, "expected four glyph rows inside the block");
			let checked = 0;
			for (const line of glyphRows) {
				for (let x = 0; x < cols; x++) {
					const cell = line.getCell(x);
					const chars = cell?.getChars() ?? "";
					if (chars !== "█" && chars !== "▀" && chars !== "▄") continue;
					assert.ok(cell.isFgRGB(), "glyph foreground must be RGB");
					assert.equal(cell.getFgColor(), LAVENDER_FG, "glyph foreground must be lavender");
					assert.ok(cell.isBgRGB(), "glyph background must be RGB");
					assert.equal(cell.getBgColor(), PURPLE_BG, "glyph background must be purple");
					checked++;
					break;
				}
			}
			assert.equal(checked, 4, "expected a colored glyph in each glyph row");
			const versionRow = rows.findIndex((line) => text(line).includes("v0.1.0"));
			assert.notEqual(versionRow, -1, "missing the version line under the wordmark");
			assert.ok(versionRow > top + blockRows.length - 1, "version must sit below the wordmark");
			console.log(
				`${appearance} ${cols} columns: ${blockRows.length}-row wordmark at row ${top + 1}, version at row ${versionRow + 1}`,
			);
			console.log("PASS: lavender glyphs on a purple block, version below");
		} else {
			// Narrow terminal: the text heading must survive without wrapping.
			const row = rows.findIndex((line) => text(line).trim());
			assert.notEqual(row, -1, "missing startup heading");
			const title = rows[row];
			const line = title.translateToString(true);
			console.log(`${appearance} ${cols} columns, row ${row + 1}, column ${line.search(/\S/) + 1}: ${line.trim()}`);
			assert.equal(line.trim(), "Penny v0.1.0", "narrow terminal should fall back to the text heading");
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
				"PASS: text fallback with bold brand and lighter version",
				colors.map((c) => c.toString(16)),
				"contrast against black/white",
				contrast.map((ratio) => ratio.toFixed(2)),
			);
		}
		term.dispose();
	} finally {
		rmSync(home, { recursive: true, force: true });
	}
}
