import { backgroundAnsi, foregroundAnsi, isAppleTerminalSession, rgbColor } from "@earendil-works/pi-tui";
import { theme } from "../theme/theme.ts";

const CORAL = rgbColor(228, 138, 122);
const BLUE = rgbColor(79, 142, 179);
const YELLOW = rgbColor(234, 182, 93);
const RESET = "\x1b[0m";

/**
 * The pi logo: 4 cells wide and 2 lines tall. Each cell shows two square pixels with half blocks:
 *
 *   coral coral coral .
 *   blue  .     coral .
 *   blue  blue  .     yellow
 *   blue  .     .     yellow
 *
 * The brand colors stay fixed across themes; they follow the terminal's color mode.
 */
export function piLogoLines(): [string, string] {
	const mode = theme.getColorMode();
	const fg = (color: typeof CORAL) => foregroundAnsi(color, mode);
	// The fourth cell of the top line is empty, so it is padded to the same width as the bottom line.
	const top = `${fg(CORAL)}${backgroundAnsi(BLUE, mode)}▀${RESET}${fg(CORAL)}▀█${RESET} `;
	const bottom = `${fg(BLUE)}█▀${RESET} ${fg(YELLOW)}█${RESET}`;
	return [top, bottom];
}

/**
 * Whether the terminal renders the half-block logo correctly. Apple Terminal draws gaps between rows and
 * misaligns the half blocks, so it gets the text wordmark instead.
 */
export function supportsPiLogo(): boolean {
	return !isAppleTerminalSession();
}

/** Text fallback for the logo: "Pi" with the logo's coral and yellow. */
export function piWordmark(): string {
	const mode = theme.getColorMode();
	return `${foregroundAnsi(CORAL, mode)}P${RESET}${foregroundAnsi(YELLOW, mode)}i${RESET}`;
}

const PENNY_BG = rgbColor(55, 41, 88);
const PENNY_FG = rgbColor(167, 158, 232);

// Blocky wordmark glyphs: 6 cells wide, 8 pixels tall. "#" is a letter pixel, "." the purple block.
const PENNY_GLYPHS: Record<string, readonly string[]> = {
	P: ["######", "######", "##..##", "##..##", "######", "######", "##....", "##...."],
	E: ["######", "######", "##....", "######", "######", "##....", "######", "######"],
	N: ["###.##", "###.##", "###.##", "###.##", "##.###", "##.###", "##.###", "##.###"],
	Y: ["##..##", "##..##", "##..##", ".####.", "..##..", "..##..", "..##..", "..##.."],
};
const PENNY_WORD = "PENNY";
const PENNY_GLYPH_WIDTH = 6;
const PENNY_GLYPH_HEIGHT = 8;
const PENNY_GAP = 2;
const PENNY_PAD_X = 2;
const PENNY_PAD_Y = 2;
const PENNY_WORDMARK_COLUMNS =
	PENNY_PAD_X * 2 + PENNY_WORD.length * PENNY_GLYPH_WIDTH + (PENNY_WORD.length - 1) * PENNY_GAP;

function pennyWordmarkBitmap(): boolean[][] {
	const width = PENNY_WORDMARK_COLUMNS;
	const height = PENNY_GLYPH_HEIGHT + PENNY_PAD_Y * 2;
	const grid = Array.from({ length: height }, () => new Array<boolean>(width).fill(false));
	let left = PENNY_PAD_X;
	for (const char of PENNY_WORD) {
		const glyph = PENNY_GLYPHS[char];
		for (let y = 0; y < PENNY_GLYPH_HEIGHT; y++) {
			for (let x = 0; x < PENNY_GLYPH_WIDTH; x++) {
				if (glyph[y][x] === "#") grid[y + PENNY_PAD_Y][left + x] = true;
			}
		}
		left += PENNY_GLYPH_WIDTH + PENNY_GAP;
	}
	return grid;
}

/** Two pixels per terminal cell: lavender glyphs on a solid purple block. */
function pennyWordmarkLines(): string[] {
	const mode = theme.getColorMode();
	const grid = pennyWordmarkBitmap();
	const block = `${backgroundAnsi(PENNY_BG, mode)}${foregroundAnsi(PENNY_FG, mode)}`;
	const lines: string[] = [];
	for (let row = 0; row < grid.length; row += 2) {
		let line = "";
		for (let x = 0; x < grid[row].length; x++) {
			const top = grid[row][x];
			const bottom = grid[row + 1][x];
			line += top && bottom ? "█" : top ? "▀" : bottom ? "▄" : " ";
		}
		lines.push(`${block}${line}${RESET}`);
	}
	return lines;
}

function terminalColumns(): number {
	return process.stdout.columns || Number(process.env.COLUMNS) || 80;
}

/**
 * The local Penny launcher's heading: a blocky PURPLE wordmark, or "Penny vX" when the terminal
 * cannot draw half blocks or is too narrow. The version always sits on its own line.
 */
export function pennyHeading(): string {
	const dark = theme.appearance === "dark";
	const version = theme.style("v0.1.0", { fg: dark ? rgbColor(216, 186, 255) : rgbColor(131, 82, 171) });
	if (supportsPiLogo() && terminalColumns() >= PENNY_WORDMARK_COLUMNS + 2) {
		return `${pennyWordmarkLines().join("\n")}\n  ${version}`;
	}
	const name = theme.style("Penny", { bold: true, fg: dark ? rgbColor(187, 128, 255) : rgbColor(96, 37, 163) });
	return `${name} ${version}`;
}
