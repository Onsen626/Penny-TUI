// Pi dialogs for starting a local document review.
import { reviewDocuments } from "./document-review.mjs";
import { displayText, runStore } from "./history.js";
import { localPath, showRun } from "./records.mjs";
import { singleRun } from "./single.mjs";

export default function pennyMode(pi) {
	pi.registerCommand("penny-mode", {
		description: "Choose and run a local document review",
		handler: (_args, ctx) => choose(pi, ctx),
	});
	pi.on("session_start", async (event, ctx) => {
		if (event.reason === "startup") await choose(pi, ctx);
	});
}

async function choose(pi, ctx) {
	if (ctx.mode !== "tui") return;
	const { ui } = ctx;
	const cancel = () => ui.notify("Cancelled. Use /penny-mode to choose again.", "info");
	const mode = await ui.select("Penny document review · Esc to cancel · /penny-mode to choose again", ["Single", "Supervisor"]);
	if (!mode) return cancel();
	const action = mode === "Single" ? "Single quotes the first and last nonblank lines" : "Supervisor proofreads two documents in order";
	const task = (await ui.input(`Task description · ${action}`))?.trim();
	if (!task) return cancel();

	try {
		const files = await chooseFiles(mode, ctx);
		if (!files) return cancel();
		const store = runStore(pi, ctx);
		const receipt = mode === "Single" ? await singleRun(store, files, task) : await reviewDocuments(store, files, task);
		const result = describeResult(showRun(store, receipt.runId));
		const lines = [`Run ID: ${receipt.runId}`, `${receipt.status} / ${receipt.endReason}`, result,
			`/penny-history ${receipt.runId} · /penny-mode to choose again`];
		ui.notify(displayText(lines.join("\n")), receipt.status === "completed" ? "info" : "warning");
	} catch (error) {
		ui.notify(displayText(`${error.message}\nUse /penny-mode to choose again.`), "error");
	}
}

async function chooseFiles(mode, ctx) {
	const files = [];
	for (;;) {
		let prompt;
		if (mode === "Single") prompt = files.length ? "Additional local file · leave empty to run" : "Local file · UTF-8 text";
		else prompt = files.length ? "Local file 2 of 2 · Enter to run" : "Local file 1 of 2";
		const value = await ctx.ui.input(prompt);
		if (value === undefined) return;
		if (!value.trim()) {
			if (mode === "Single" && files.length) return files;
			throw new Error("Enter a local file path");
		}
		const file = localPath(value, ctx.cwd);
		if (mode === "Supervisor" && file === files[0]) throw new Error("Select two different local files");
		files.push(file);
		if (mode === "Supervisor" && files.length === 2) return files;
	}
}

function describeResult(saved) {
	if (saved.state !== "available") return `Saved output: ${saved.state}`;
	if (saved.record.kind === "single-review") {
		return saved.output.text ?? saved.record.result.detail ?? saved.record.plan.reads
			.filter((read) => read.status === "failed").map((read) => read.attempts.at(-1).detail).join("\n");
	}
	const { summary, evidenceReview } = saved.output.report;
	const decision = evidenceReview.state === "not_needed" ? "Evidence review: not needed (local rules)"
		: `Evidence review (local rules): ${evidenceReview.reply.conclusion}`;
	return [`Reviewed: ${summary.reviewed} · Unavailable: ${summary.unavailable} · Unresolved: ${summary.unresolved.length}`,
		...summary.conclusions.map(({ file, conclusion }) => `${file}: ${conclusion}`), decision].join("\n");
}
