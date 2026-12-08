// Validate a saved Single plan before displaying it or continuing its unfinished steps.
import { createHash } from "node:crypto";
import { isAbsolute } from "node:path";

const hash = /^[a-f0-9]{64}$/;

export function isLocalPath(value) {
	return typeof value === "string" && value.length > 0 && !/^[a-z][a-z0-9+.-]*:\/\//i.test(value) && !/^[\\/]{2}/.test(value);
}

export function validSingleRecord(record) {
	const { config, plan, profile, result } = record;
	if (config?.mode !== "single" || typeof config.modelVersion !== "string" || !config.modelVersion.trim()
		|| !hash.test(profile?.sha256) || typeof profile.readerVersion !== "string" || !Array.isArray(profile.skills)
		|| !profile.skills.every((skill) => typeof skill?.name === "string" && hash.test(skill.sha256))
		|| !Array.isArray(plan?.reads) || !plan.reads.length) return false;
	for (const read of plan.reads) {
		if (!isLocalPath(read?.file) || !isAbsolute(read.file) || !Array.isArray(read.attempts)) return false;
		for (const attempt of read.attempts) {
			if (typeof attempt?.toolCallId !== "string") return false;
			if (attempt.status === "failed" && typeof attempt.detail === "string") continue;
			if (attempt.status !== "completed" || typeof attempt.text !== "string"
				|| createHash("sha256").update(attempt.text).digest("hex") !== attempt.sha256) return false;
		}
		if (read.status !== (read.attempts.at(-1)?.status ?? "pending")) return false;
	}
	const review = plan.review;
	if (!["pending", "completed", "failed"].includes(review?.status)) return false;
	if (review.status === "completed" && typeof review.summary !== "string") return false;
	if (review.status === "failed" && typeof review.detail !== "string") return false;
	if (review.status !== "pending" && !plan.reads.every((read) => read.status === "completed")) return false;
	if (result?.status === "completed") return review.status === "completed" && plan.report === "completed"
		&& result.endReason === "report_written" && hash.test(result.outputSha256);
	return result?.status === "incomplete" && plan.report === "pending"
		&& ["plan_pending", "input_read_failed", "summary_failed", "report_write_failed"].includes(result.endReason);
}
