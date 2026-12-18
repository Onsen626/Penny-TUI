// Local history contains only the visible final answer, never the conversation transcript.
import { randomUUID } from "node:crypto";
import { mkdirSync, readdirSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { isRunId, readRegularFile } from "./records.mjs";

export const SINGLE_END_LABELS = Object.freeze({
	manual_finish: "用户确认结束",
	cancelled: "已取消",
	stop_failed: "停止未确认",
});

export function saveAnswer(store, message) {
	const text = message.content.filter(part => part.type === "text").map(part => part.text).join("\n");
	if (!text.trim()) return;
	const runId = `run-${randomUUID()}`;
	const record = { runId, endedAt: new Date().toISOString(), model: message.model, stopReason: message.stopReason, text };
	writeAnswer(store, record);
	return runId;
}

function writeAnswer(store, record) {
	const dir = join(store, "single");
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const path = join(dir, record.runId + ".json");
	const tmp = path + "." + randomUUID() + ".tmp";
	writeFileSync(tmp, JSON.stringify(record), { mode: 0o600, flag: "wx" });
	renameSync(tmp, path);
}

export function closeAnswer(store, id, endReason) {
	const record = id ? loadAnswer(store, id) : { runId: `run-${randomUUID()}`, text: "本次未生成最终回复" };
	if (!record) throw new Error("原始回复记录缺失");
	record.endReason = endReason;
	record.closedAt = new Date().toISOString();
	record.endedAt ??= record.closedAt;
	writeAnswer(store, record);
	return record.runId;
}

export function singleChoices(store) {
	const dir = join(store, "single");
	let files;
	try {
		files = readdirSync(dir, { withFileTypes: true });
	} catch (error) {
		if (error.code === "ENOENT") return [];
		throw error;
	}
	return files.filter(file => file.isFile() && file.name.endsWith(".json") && isRunId(file.name.slice(0, -5)))
		.map(file => ({ id: file.name.slice(0, -5), time: statSync(join(dir, file.name)).mtimeMs }))
		.sort((a, b) => b.time - a.time)
		.map(({ id, time }) => [`Single · ${new Date(time).toLocaleString()} · ${id}`, id]);
}

function loadAnswer(store, id) {
	if (!isRunId(id)) return;
	let raw;
	try {
		raw = readRegularFile(join(store, "single", id + ".json")).toString("utf8");
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
	const record = JSON.parse(raw);
	if (record?.runId !== id || typeof record.text !== "string" || !record.text.trim()) throw new Error("corrupt Single record");
	return record;
}

export function readAnswer(store, id) {
	const record = loadAnswer(store, id);
	if (!record) return;
	const header = [`Single · ${id}`, record.endedAt, record.model];
	if (record.stopReason) header.push(record.stopReason === "length" ? "达到输出上限" : "回复完成");
	if (record.endReason) {
		header.push(`结束原因：${SINGLE_END_LABELS[record.endReason]} · ${record.closedAt}`, "任务结果：未确认");
	}
	return [...header, "", record.text].join("\n");
}
