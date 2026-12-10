// Install a link to this checkout without replacing other commands.
import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const launcher = fileURLToPath(new URL("./penny", import.meta.url));
const bin = join(homedir(), ".local", "bin");
const destination = join(bin, "penny");
const directories = (process.env.PATH ?? "").split(delimiter).map((dir) => resolve(dir));

function install() {
	if (!directories.includes(bin)) throw new Error(`Add ${bin} to PATH before installing penny`);
	for (const directory of directories) {
		const entry = join(directory, "penny");
		if (lstatSync(entry, { throwIfNoEntry: false })) throw new Error(`PATH entry already exists: ${entry}`);
	}
	mkdirSync(bin, { recursive: true });
	symlinkSync(launcher, destination);
	console.log(`Installed ${destination} -> ${launcher}`);
}

try {
	const args = process.argv.slice(2);
	if (!args.length) install();
	else if (args.length === 1 && args[0] === "--uninstall") {
		if (readlinkSync(destination) !== launcher) throw new Error(`Unrelated link at ${destination}; leaving it in place`);
		unlinkSync(destination);
		console.log(`Removed ${destination}; saved runs are unchanged`);
	} else throw new Error("Usage: node apps/penny/install.mjs [--uninstall]");
} catch (error) {
	console.error(error.message);
	process.exitCode = 1;
}
