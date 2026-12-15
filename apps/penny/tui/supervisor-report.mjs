// Turn one supervisor outcome into the report shown in the terminal and saved on disk.
export function buildSupervisorReport(outcome) {
	return composeSupervisorReport(outcome).report;
}

export function composeSupervisorReport(outcome) {
	// A delivery is not an independent evaluation. Only an explicit first line is a self-report.
	const result = outcome.endReason === "delivered"
		? /^任务结果[：:]\s*(已达成|未达成|部分达成)\s*$/.exec(outcome.deliverable?.split("\n", 1)[0] ?? "")?.[1]
		: undefined;
	const taskResult = ({ 已达成: "met", 未达成: "unmet", 部分达成: "partial" })[result] ?? "unknown";
	const resultLabel = result ? `${result}（报告自述）` : "未确认";
	const lines = [
		`Penny supervisor · ${outcome.runId}`,
		`任务: ${outcome.objective}`,
		`模型: ${outcome.model}`,
		...(outcome.scope?.length ? [`授权范围: ${outcome.scope.join(", ")}`] : []),
		`开始: ${new Date(outcome.startedAt).toISOString()}`,
		`结束: ${new Date(outcome.endedAt).toISOString()}`,
		`执行状态: ${outcome.status}`,
		`任务结果: ${resultLabel}`,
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

	for (const c of outcome.compaction ?? []) {
		const state = c.enabled === null ? "配置未知" : c.enabled ? "已启用" : "已关闭";
		lines.push(`自动压缩 · ${c.session}：${state}，成功 ${c.succeeded}，失败或中止 ${c.failed}，未结束 ${c.unfinished}`);
	}
	if (outcome.timeline?.length) {
		lines.push("", "时间记录（模型回复从轮次开始计时，各项时间可能重叠，压缩摘要用量单列）:");
		for (const row of outcome.timeline) {
			const time = row.durationMs === null ? "缺少结束事件" : `${row.durationMs} ms`;
			lines.push(`  ${new Date(row.startedAt).toISOString()} ${row.session} · ${row.name} · ${time} · ${row.state}`);
			if (row.tokensBefore !== undefined)
				lines.push(`    压缩前 ${row.tokensBefore}，压缩后估计 ${row.estimatedTokensAfter ?? "未知"}，摘要用量 ${row.summaryUsage?.totalTokens ?? "未知"} Token`);
		}
	}
	lines.push("", "会话回复用量:");
	if (outcome.usage?.length) {
		for (const item of outcome.usage) {
			const { input, output, cacheRead, cacheWrite, totalTokens } = item;
			const parts = [input, output, cacheRead, cacheWrite];
			lines.push(`  ${item.provider}/${item.model}: 输入 ${input ?? "未知"} / 输出 ${output ?? "未知"} / 缓存读取 ${cacheRead ?? "未知"} / 缓存写入 ${cacheWrite ?? "未知"} / 总量 ${totalTokens ?? "未知"}`);
			if (item.missingUsage) lines.push(`  缺少用量的回复：${item.missingUsage} 条`);
			if (parts.every(Number.isFinite) && Number.isFinite(totalTokens)) {
				const difference = totalTokens - parts.reduce((sum, value) => sum + value, 0);
				if (difference) lines.push(`  分项与总量相差 ${Math.abs(difference)} Token，保留服务商总量`);
			}
		}
	} else {
		lines.push("未知");
	}

	lines.push(
		"",
		"限制:",
		"- 未设置授权范围时，target/url 不做越界拦截；显式传入 scope 时仍会校验。",
		"- 专家会话不能再委派。",
		"- 报告成功保存后，可通过 /penny-history 查看。",
	);
	return { report: lines.join("\n"), markedLines, taskResult, resultLabel };
}
