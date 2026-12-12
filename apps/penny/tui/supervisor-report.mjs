// Turn one supervisor outcome into the report shown in the terminal and saved on disk.
export function buildSupervisorReport(outcome) {
	return composeSupervisorReport(outcome).report;
}

export function composeSupervisorReport(outcome) {
	const lines = [
		`Penny supervisor · ${outcome.runId}`,
		`任务: ${outcome.objective}`,
		`模型: ${outcome.model}`,
		`授权范围: ${outcome.scope.join(", ")}`,
		`开始: ${new Date(outcome.startedAt).toISOString()}`,
		`结束: ${new Date(outcome.endedAt).toISOString()}`,
		`状态: ${outcome.status}`,
		`结束原因: ${outcome.endReason}`,
	];
	if (outcome.error) lines.push(`错误: ${outcome.error}`);

	lines.push("", "交付物:");
	const markedLines = [];
	if (outcome.status === "completed" && outcome.endReason === "delivered" && outcome.deliverable) {
		const headerLines = lines.join("\n").split("\n").length;
		for (const [index, line] of outcome.deliverable.split("\n").entries()) {
			if (line.startsWith("- [Finding] ") && line.slice("- [Finding] ".length).trim())
				markedLines.push(headerLines + index + 1);
		}
	}
	lines.push(outcome.deliverable || "（未交付）");
	lines.push("", `委派记录（${outcome.transfers.length}）:`);
	if (!outcome.transfers.length) lines.push("（无）");
	for (const [index, transfer] of outcome.transfers.entries()) {
		lines.push(`${index + 1}. ${transfer.agent}${transfer.cancelled ? "（已取消）" : ""}`);
		lines.push(`   任务: ${transfer.task}`);
		if (transfer.scope?.length) lines.push(`   范围: ${transfer.scope.join(", ")}`);
		if (transfer.known_facts?.length) lines.push(`   已知事实: ${transfer.known_facts.join("；")}`);
		if (transfer.constraints?.length) lines.push(`   约束: ${transfer.constraints.join("；")}`);
		if (transfer.expected_output) lines.push(`   期望输出: ${transfer.expected_output}`);
		lines.push(`   回复: ${transfer.reply || "（空）"}`);
		if (transfer.executionIds.length) lines.push(`   回执: ${transfer.executionIds.join(", ")}`);
	}

	lines.push("", `执行回执（${outcome.executions.length}）:`);
	if (outcome.executions.length) lines.push(...outcome.executions.map((id) => `  ${id}`));
	else lines.push("（无）");

	lines.push("", "用量:");
	if (outcome.usage?.length) {
		for (const item of outcome.usage)
			lines.push(`  ${item.provider}/${item.model}: in ${item.input} / out ${item.output} / total ${item.totalTokens}`);
	} else {
		lines.push("未知");
	}

	lines.push(
		"",
		"限制:",
		"- 授权范围只写入提示词，运行时不拦截工具调用的越界参数（handoff 的 scope 会校验）。",
		"- 专家会话不能再委派。",
		"- 报告成功保存后，可通过 /penny-history 查看。",
	);
	return { report: lines.join("\n"), markedLines };
}
