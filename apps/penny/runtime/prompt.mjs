// Read the system prompt shipped for one mode; a mode without one composes from its role prompts.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { digest } from "./catalog.mjs";

/** Load `prompts/<mode>.md`; returns undefined when the mode ships no prompt file. */
export async function loadPrompt(mode, root = import.meta.dirname) {
	const path = `prompts/${mode}.md`;
	let bytes;
	try {
		bytes = await readFile(join(root, path));
	} catch (error) {
		if (error.code === "ENOENT") return undefined;
		throw error;
	}
	const text = bytes.toString("utf8");
	if (!text.trim()) throw new Error(`${path}: empty system prompt`);
	return { path, text: text.trimEnd(), sha256: digest(bytes) };
}
