// Present a saved Finding revision as a human-readable report, keeping unknown facts explicit.
export function formatFindingReport(runId, findingId, revision) {
	const actor = revision.sessionContext ?? revision.submittedBy;
	const list = (items) => items?.length ? items.map((item) => `- ${item}`).join("\n") : "未记录";
	const sections = [
		["描述", revision.description],
		["影响版本", list(revision.affectedVersions)],
		["前置条件", revision.prerequisites],
		["复现要点", revision.verificationSummary],
		["验证证据", revision.evidence.length ? list(revision.evidence) : "没有归档证据"],
		["影响", revision.impact],
		["修复建议", revision.remediation],
		["复测记录", revision.retest],
		["未解决项", list(revision.unresolved)],
	];
	return [
		`# ${revision.title}`,
		`严重程度：${revision.severity} · 证据程度：${revision.proof}`,
		`位置：${revision.location}`,
		`判断来源：${revision.assessmentSource}`,
		`Finding ID：${findingId}`,
		`Run ID：${runId}`,
		...(revision.registrationMode === "report_review" ? ["登记人：本地复核者"]
			: revision.registrationMode === "report_marker" ? ["登记来源：Supervisor 最终交付物"]
			: [`Task ID：${actor.taskId}`, `Agent ID：${actor.agentId} (${actor.role})`]),
		`修订：v${revision.revision} · 接收时间：${revision.receivedAt}`,
		...(revision.registrationMode ? [`提交方式：${revision.registrationMode}`] : []),
		...(revision.cve?.length ? [`CVE：${revision.cve.join(", ")}`] : []),
		...(revision.cwe?.length ? [`CWE：${revision.cwe.join(", ")}`] : []),
		"",
		...sections.map(([heading, content]) => `## ${heading}\n${content ?? "未记录"}`),
	].join("\n");
}
