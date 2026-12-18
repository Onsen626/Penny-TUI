# Penny 离线资料复核

Single 和 Supervisor 共用五份 Skill 和两项本地工具。Single 由一名复核人员阅读全部资料；Supervisor 的配置将阅读记录、归档证据和撰写报告分配给三个角色。调用方为选定角色打开一个 Penny 会话；人员之间的交接仍使用文本。

本目录只处理离线资料；从 CyberStrikeAI 导入的真实渗透测试工具与 Skill 见 [../runtime](../runtime/README.md)。

## 检查配置

在仓库根目录使用 Node.js 22.19 或以上版本执行：

```sh
node apps/penny/offline-review/check.mjs
node --test apps/penny/offline-review/review.test.mjs
```

检查程序从 `profiles/` 读取两份配置，按角色读取 Skill 全文，并根据 `catalog.json` 从 `tools.mjs` 查找每份 Skill 需要的工具。每种配置都必须覆盖目录中的全部 Skill。如果某份 Skill 没有分配给任何角色、依赖文件缺失或工具名称不存在，程序会在标准错误中指出原因，以状态码 1 退出。

成功时，标准输出包含两份配置的版本、文件路径和 SHA-256、角色对应的工具和 Skill、实际加载的工具版本，以及各份 Skill 的相对路径和原始文件 SHA-256。程序分别比较两种配置所用工具的版本和 Skill 的文件路径、内容哈希。配置文件本身的哈希分别保留：两份文件记录了不同的角色分工。

实际导出示例见 [inventory.json](examples/inventory.json)。变更配置或 Skill 后，可以将检查命令的标准输出保存到新文件，与此记录比较。

## 本地资料示例

| 资料或操作 | 对应文件 | 复核要点 |
| --- | --- | --- |
| 已保存的服务与命令输出 | [service-output.txt](examples/service-output.txt)、[local-records](skills/local-records/SKILL.md) | 记录来源、行号和当时的状态。 |
| 已保存的 HTTP 响应 | [http.txt](examples/http.txt)、[saved-http](skills/saved-http/SKILL.md) | 分别引用响应状态和正文，标明请求缺失。 |
| 证据归档 | [evidence-archive](skills/evidence-archive/SKILL.md) | 将原始字节复制到新的文件，记录字节数和 SHA-256。 |
| Finding 报告 | [finding-report](skills/finding-report/SKILL.md) | 按证据编号引用原文，标明资料限制。 |
| 文本交接 | [text-handoff](skills/text-handoff/SKILL.md) | 写明接收角色、已知事实和待确认事项。 |

两项工具为 `read-record`（读取指定文件的字节）和 `archive-evidence`（复制至指定的新文件，保留已有文件）。配置检查只读取配置和 Skill，不调用模型。

## 打开角色会话

应用通过 [`createReviewSession()`](session.mjs) 使用 宿主 SDK。调用方提供选定的模型、对应的 `modelRuntime`、角色和资料路径。下面的示例假设应用已经配置模型，并在本目录导入会话入口：

```js
import { createReviewSession } from "./session.mjs";

const session = await createReviewSession({
	mode: "supervisor",
	role: "evidence-reviewer",
	source: "/path/to/saved-http.txt",
	destination: "/path/to/archive/E-17.txt",
	model,
	modelRuntime,
});
try {
	await session.prompt("请归档这份记录，并返回字节数和 SHA-256。");
	console.log(session.getLastAssistantText());
} finally {
	session.dispose();
}
```

角色只加载配置分配给自己的 Skill；操作说明全文随系统提示交给模型。资料复核和报告编辑角色只注册读取工具，证据复核角色和 Single 的 `reviewer` 还注册归档工具。资料路径和归档路径由调用方指定，模型的工具参数中没有路径选项。读取结果按 UTF-8 文本交给模型，归档保留原始字节。选用远程模型时，提示和已读取的资料内容会发送给该模型提供方。

会话使用内存记录，不加载用户扩展、默认 Skill 或内置命令工具，不自动分派任务。构建工作区的 宿主 SDK 后，运行以下测试：

```sh
npm run build:offline
node --test apps/penny/offline-review/*.test.mjs
```

会话测试使用本地模型替身发出工具请求，通过真实 Penny 会话检查读取结果、归档文件和权限错误，不需要模型密钥。
