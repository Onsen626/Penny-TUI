// Resolve the model the user picked in Pi and the runtime the host is already using.
export class ModelContextError extends Error {}

export function resolveModelContext(ctx) {
	const model = ctx?.model;
	// Pi uses provider/id "unknown" when no model is selected.
	if (!model || model.provider === "unknown" || model.id === "unknown")
		throw new ModelContextError("未选择模型：先在 Penny 中用 /model 选择一个模型，再运行 /supervisor");
	const getRuntime = ctx?.modelRegistry?.getRuntime;
	if (typeof getRuntime !== "function")
		throw new ModelContextError("当前 Penny 构建版本不匹配：缺少 ModelRegistry.getRuntime()，无法复用宿主模型运行时");
	const modelRuntime = getRuntime.call(ctx.modelRegistry);
	if (!modelRuntime) throw new ModelContextError("当前 Penny 构建没有可用的模型运行时");
	return { model, modelRuntime };
}
