// Penny-TUI #3: the single-agent system prompt is the upstream text, unedited.
import assert from "node:assert/strict";
import { join } from "node:path";
import test from "node:test";
import { fixture } from "./support.mjs";
import { loadPrompt } from "../prompt.mjs";

const root = join(import.meta.dirname, "..");

test("the single prompt is the upstream text with its behaviour constraints", async () => {
	const prompt = await loadPrompt("single", root);
	assert.ok(prompt);
	assert.equal(prompt.path, "prompts/single.md");
	assert.match(prompt.text, /^你是Penny，是一个专业的网络安全渗透测试专家。/);
	for (const heading of [
		"授权状态：",
		"## 结束条件与停止约束",
		"## 项目黑板（事实）与漏洞记录（分离）",
		"## 技能库（Skills）与知识库",
		"Shell（exec/execute）：",
	]) {
		assert.ok(prompt.text.includes(heading), heading);
	}
	// 5,185 characters of Chinese, about 11 KB of UTF-8.
	assert.equal(Buffer.byteLength(prompt.text) > 11_000, true);
});

test("a mode without a prompt file gets no base prompt", async () => {
	assert.equal(await loadPrompt("supervisor", root), undefined);
});

test("an empty prompt file is refused", async (t) => {
	const dir = await fixture(t);
	await (await import("node:fs/promises")).mkdir(join(dir, "prompts"));
	await (await import("node:fs/promises")).writeFile(join(dir, "prompts/single.md"), "\n\n");
	await assert.rejects(loadPrompt("single", dir), /prompts\/single\.md: empty system prompt/);
});
