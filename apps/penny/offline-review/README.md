# Penny 离线资料复核

Single 和 Supervisor 共用五份 Skill 和两项本地工具。Single 由一名复核人员阅读全部资料；Supervisor 的配置将阅读记录、归档证据和撰写报告分配给三个角色。角色配置只描述分工，交接示例是供人阅读的文本。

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

两项工具为 `read-record`（读取指定文件的字节）和 `archive-evidence`（复制至指定的新文件，保留已有文件）。检查程序只读取配置和 Skill；专项测试在临时目录实际读取、归档示例资料，并删除一份 Skill 检查缺失提示。整个流程不连接模型或目标服务，不重放请求，不执行资料中的命令。
