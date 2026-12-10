// Describe a tool's arguments as JSON Schema for Pi, with CyberStrike's type mapping.
const types = { bool: "boolean", int: "number", integer: "number", float: "number", double: "number" };

/** Build the JSON Schema for one tool; parameter order and `required` follow the YAML. */
export function inputSchema(tool) {
	const properties = {};
	const required = [];
	for (const param of tool.parameters) {
		const type = jsonType(param.type);
		const property = { type, description: param.description };
		if (type === "array") property.items = { type: jsonType(param.itemType) };
		if (param.default != null) property.default = param.default;
		if (param.options.length) property.enum = param.options;
		properties[param.name] = property;
		if (param.required) required.push(param.name);
	}
	return { type: "object", properties, required };
}

function jsonType(type) {
	if (!type) return "string";
	return types[type] ?? type;
}
