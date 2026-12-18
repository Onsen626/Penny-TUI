import assert from "node:assert/strict";
import test from "node:test";
import { ModelContextError, resolveModelContext } from "../runtime-model.mjs";

const model = { provider: "faux", id: "alpha" };

test("a model and the host runtime are returned together", () => {
	const runtime = { name: "host" };
	const ctx = { model, modelRegistry: { getRuntime: () => runtime } };
	const result = resolveModelContext(ctx);
	assert.equal(result.model, model);
	assert.equal(result.modelRuntime, runtime);
});

test("no selected model stops before the request", () => {
	assert.throws(
		() => resolveModelContext({ model: undefined, modelRegistry: { getRuntime: () => ({}) } }),
		ModelContextError,
	);
	assert.throws(() => resolveModelContext({}), /未选择模型/);
	assert.throws(
		() => resolveModelContext({
			model: { provider: "unknown", id: "unknown" },
			modelRegistry: { getRuntime: () => ({}) },
		}),
		/未选择模型/,
	);
});

test("a build without getRuntime is refused instead of reading a private field", () => {
	const ctx = { model, modelRegistry: { runtime: { name: "private" } } };
	assert.throws(() => resolveModelContext(ctx), /版本不匹配/);
	assert.throws(() => resolveModelContext(ctx), ModelContextError);
});
