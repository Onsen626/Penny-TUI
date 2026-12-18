import assert from "node:assert/strict";
import { test } from "node:test";
import { stripVTControlCharacters as plain } from "node:util";
import { initTheme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { createSupervisorRenderer, registerSupervisorEntry } from "../supervisor-render.mjs";

initTheme("dark");
function preview(meta = {}) {
	let render, footer;
	const entries = [];
	const pi = {
		registerEntryRenderer(_, fn) { render = fn; },
		appendEntry(_, data) {
			entries.push(render({ data }, { expanded: false }, {
				fg: (color, value) => color === "thinkingText" ? `\x1b[90m${value}\x1b[39m` : value,
			}));
		},
	};
	registerSupervisorEntry(pi);
	const view = createSupervisorRenderer(pi, { ui: { setStatus(_, text) { footer = text; } } });
	const emit = (kind, fields = {}) => view.event({ kind, speaker: "supervisor", ...fields });
	emit("run_start", { runId: "doc", objective: "校对文章", ...meta });
	const screen = (width = 80) => plain(entries.flatMap(c => c.render(width)).join("\n"));
	return { emit, view, screen, entries, footer: () => footer, render };
}

test("live header shows supplied limits and counts pending reviews until replies arrive", () => {
	const { emit, screen } = preview({ maxTurns: 12, toolCallLimit: 7 });
	assert.match(screen(), /每 Agent 12 轮 · 每目标 7 次工具/);
	emit("transfer_start", { agent: "editor", objective: "校对标题" });
	emit("transfer_start", { agent: "reader", objective: "检查目录" });
	assert.match(screen(), /委派 2 · 进行中 2/);
	emit("transfer_end", { agent: "editor" });
	assert.match(screen(), /委派 2 · 进行中 1/);
	emit("transfer_end", { agent: "reader", isError: true });
	assert.match(screen(), /委派 2 · 每 Agent 12 轮/);
	assert.doesNotMatch(screen(), /进行中/);
});

test("native chat shows attributed review messages without blank placeholders or a fake Esc hint", () => {
	const { emit, screen, entries } = preview();
	const initial = entries[0].render(80);
	assert.ok(initial.length <= 5 && initial.every(line => line.trim()));
	assert.doesNotMatch(screen(), /Esc|undefined/);
	emit("message_delta", { messageId: "a", text: "校对计划" });
	emit("transfer_start", { agent: "editor", objective: "检查标题" });
	const editor = { speaker: "specialist", agent: "editor", index: 1 };
	emit("specialist_start", editor);
	emit("message_delta", { ...editor, messageId: "b", text: "标题正确" });
	emit("transfer_end", { agent: "editor", reply: "标题正确" });
	assert.match(screen(), /主管\s+校对计划/);
	assert.match(screen(), /委派 editor · 检查标题/);
	assert.match(screen(), /专家 \[editor#1\] 开始/);
	assert.match(screen(), /\[editor#1\]\s+标题正确/);
	assert.match(screen(), /专家 editor · 已回复/);
});

test("cancellation remains visible in a narrow transcript", () => {
	const { emit, entries, screen } = preview({ maxTurns: 12, toolCallLimit: 7 });
	emit("message_delta", { messageId: "a", text: "标题".repeat(100) });
	emit("status", { status: "cancelling" });
	assert.match(screen(40), /正在取消/);
	assert.ok(entries[0].render(40).every(line => visibleWidth(line) <= 40));
});

test("supervisor thinking streams in gray above the normal Markdown reply", () => {
	const { emit, screen, entries } = preview();
	const a = { messageId: "a" };
	emit("message_delta", { ...a, thinking: "Checking" });
	assert.match(screen(), /Checking/);
	emit("message_delta", { ...a, thinking: " headings" });
	emit("message_delta", { ...a, text: "**Review**" });
	const rows = entries[0].render(80);
	assert.ok(rows.some(row => row.includes("\x1b[90mChecking headings")));
	assert.ok(rows.some(row => row.includes("Review") && !row.includes("\x1b[90m")));
	assert.match(screen(), /Checking headings\s+Review/);
	assert.doesNotMatch(screen(), /已折叠/);
	emit("message_end", { ...a, thinking: "Checked headings", text: "**Done**" });
	assert.match(screen(), /Checked headings\s+Done/);
	assert.doesNotMatch(screen(), /Checking|Review/);
	assert.equal(screen().match(/Checked headings/g).length, 1);
	assert.ok(entries[0].render(12).every(row => visibleWidth(row) <= 12));
});

test("stream replaces partial text by message ID and keeps Markdown and speaker boundaries", () => {
	const { emit, screen, entries } = preview();
	const a = { messageId: "a" };
	emit("message_start", a);
	emit("message_delta", { ...a, text: "draft" });
	emit("message_delta", { ...a, text: "ing" });
	assert.match(screen(), /drafting/);
	emit("message_end", { messageId: "b", text: "Second" });
	emit("message_delta", { speaker: "specialist", agent: "editor", index: 2, messageId: "c", thinking: "private" });
	assert.doesNotMatch(screen(), /private/);
	emit("message_end", { ...a, text: "**First**" });
	emit("message_end", { ...a, text: "**First**" });
	emit("message_end", { speaker: "specialist", agent: "editor", index: 2, messageId: "c", text: "校对".repeat(30) });
	assert.match(screen(), /First[\s\S]*Second[\s\S]*editor#2/);
	assert.equal(screen().match(/First/g).length, 1);
	assert.doesNotMatch(screen(), /draft|\*\*/);
	assert.ok(entries[0].render(16).every(line => visibleWidth(line) <= 16));
});

test("tool cards update independently without argument or output dumps", () => {
	const { emit, screen } = preview();
	for (const index of [1, 2]) emit("tool_start", { speaker:"specialist", agent:"editor", index, toolName:"format", toolCallId:"x", args:{value:"private"} });
	emit("tool_end", { speaker:"specialist", agent:"editor", index:1, toolName:"format", toolCallId:"x", durationMs:32, isError:true, resultText:"private" });
	assert.equal(screen().match(/format/g).length, 2);
	assert.match(screen(), /editor#1.*失败.*32 ms/);
	assert.match(screen(), /editor#2.*执行中/);
	assert.doesNotMatch(screen(), /private/);
});

test("exit does not complete; archival outcome clears status and ignores late events", () => {
	const { emit, view, screen, entries, footer } = preview();
	emit("exit");
	assert.ok(footer());
	emit("status", { status:"cancelling" });
	assert.match(footer(), /正在取消/);
	view.end({ runId:"doc", status:"stop_failed", deliverable:"**Partial**" });
	view.end({ runId:"doc", status:"completed" });
	emit("status", { status:"running" });
	assert.equal(footer(), undefined);
	assert.equal(entries.length, 2);
	assert.match(screen(), /停止失败[\s\S]*Partial/);
	assert.doesNotMatch(screen(), /运行中|\*\*/);
});

test("dispose detaches live display and legacy entries remain readable", () => {
	const { view, emit, screen, render, footer } = preview();
	emit("steer", { text:"校对标题" });
	view.dispose();
	emit("status", { status:"running" });
	assert.equal(footer(), undefined);
	assert.doesNotMatch(screen(), /运行中|校对标题/);
	assert.match(plain(render({data:{runId:"old",final:"Legacy"}}).render(40).join("")), /Legacy/);
});
