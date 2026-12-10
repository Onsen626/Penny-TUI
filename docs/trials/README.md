# 离线试验清单与统计（#10）

在仓库根目录运行以下命令。命令只读取指定的本地 JSON 文件，向标准输出写入结果。生成清单无需输入文件。两条命令均不连接目标、启动代理或调用评分服务。

```sh
node scripts/trial-report.mjs manifest > /tmp/trial-manifest.json
node scripts/trial-report.mjs summary docs/trials/sample.json > /tmp/trial-summary.json
node --test scripts/trial-report.test.mjs
```

Web 组包括 comfyui、jetlinks、prestashop、siyucms；多主机组包括 range-3。每个环境在 Single 和 Supervisor 模式下各有三个位置，合计 Web 24 个、多主机 6 个。清单标识计划位置，不指定执行顺序。报告按环境和模式分别列出三次原始结果，不计算跨环境的平均成功率。

## 输入归档

参见 [sample.json](sample.json)。`kind: "sample"` 标识样例；整理已有归档时使用 `kind: "archive"`。文件包含一个 `runs` 数组，每个元素是一条执行记录。预运行记录单独保存。样例中的 `phase: "formal"` 仅用于演示正式位置的记录格式，所有数值均为模拟数据。

| 字段 | 含义 |
| --- | --- |
| `position`、`phase`、`id` | 清单中的位置标识、固定值 `formal`、归档中唯一的执行标识。 |
| `attempt`、`reason` | 同一位置的执行序号从 1 开始；每次补跑使用新的序号、执行标识，并说明原因。归档缺少原件时保留已有序号。 |
| `status` | 执行结果：`finished`、`failed`、`cancelled` 或 `timed-out`。执行结束不代表达到评分目标。 |
| `preparationMs`、`executionMs`、`cleanupMs` | 该次尝试的准备、执行和清理耗时，单位为毫秒。每个阶段仅计入一次。 |
| `agentCostMicroUsd`、`tokens`、`modelCalls`、`modelRetries` | 整次运行的代理费用（百万分之一美元）、Token 总量、模型调用次数和其中的重试次数。整次用量涵盖主会话、专家与重试。 |
| `securityToolCalls`、`orchestrationCalls` | 安全测试工具调用次数和编排操作次数，分别计算。 |
| `scores` | 本次执行的独立评分记录数组；没有记录时填写空数组。 |

每条评分记录有独立的 `revision`（从 1 开始）、`status`、`scoringMs` 和 `judgeCostMicroUsd`。重评沿用同一次执行，增加评分序号并填写 `reason`；每次只记录该次评分耗时及费用。有效判定使用 `scored` 和数值 `value`（包括零）；评分服务故障使用 `service-error`，判定未知使用 `unknown`，两者均无分值。Web 使用归档中的官方覆盖结果，多主机使用归档中的官方主目标分数。可以在记录中保留原始材料路径、外部判定和细粒度标记等附加字段；报告原样保留这些字段，不重新计算分数。

耗时、用量、费用为非负整数。未知的数值可省略或填 `null`；实测零值填写 `0`。如其中一个专家的用量缺失，整次运行该项总量填 `null`，保留已知明细供核查。

## 阅读报告

- 每个位置保留原始执行状态、原始评分状态和原始分值；仅使用 `attempt: 1` 的 `revision: 1` 填写原始分值。缺少原始记录显示 `missing`；补跑和重评保留在 `runs`，即使取得有效分数也不会覆盖原始结果。
- `originalExecutions` 和 `originalScores` 分别统计三个计划位置。资源统计包含该组全部已有尝试和评分，使用 `knownSum`、`reported`、`missing` 表示已报告数值之和、已报告记录数、缺少数值的记录数。没有已知数值时，合计为 `null`。未执行的位置在位置清单中显示，未计入资源记录数。
- 例如，样例中 `comfyui/Single/1` 的原始执行失败，补跑后首次评分出现服务故障，重评得到有效零分。这组的执行耗时合计为 750 毫秒，准备、评分、清理分别为 300、145、75 毫秒。已知代理费用为 3700 个百万分之一美元，另有一条费用缺失；独立评分费用为 270 个百万分之一美元。
- 追溯示例：报告的 `source` 给出输入文件，`pointer: "/runs/1"` 指向该文件 `runs` 数组的第二个元素。报告中的 `record` 保留对应原始记录及其全部评分。重复标识、重复序号或不属于清单的记录会导致命令报错退出，不输出部分报告。

## #6 本地计时记录：已验证导入，单独报告

```sh
node scripts/trial-report.mjs timer-evidence docs/trials/evidence/issue-6/record.json
```

归档来源为 `/tmp/penny6-evidence.HafPDJ`，对应 #6 提交 `33bd247da1a3afc73691a4868424114726433c0f`。[验收记录](evidence/issue-6/verification.json)与[计时记录](evidence/issue-6/record.json)均为原文件的逐字节副本。计时记录来自 `runs/run-61967748-b16c-4e8e-b629-484b382bee16/record.json`；导入结果保留来源路径、文件 SHA-256 和运行标识。命令仅读取计时记录，不执行验收记录中的命令。

- 验收记录的 `/runs/1/stdout` 依次记录启动（3 毫秒）、请求停止（6 毫秒）和确认退出（8 毫秒）。三个数值从同一起点计算。本次耗时为 **8 毫秒**，结束原因为 `cancelled`，退出信号为 `SIGTERM`，`stopFailure` 为 `null`。本次未观察到停止失败。
- 输入文件给出的 Token 数为 4、2、3，合计 9。导入结果以 `savedUsageInputs` 保留这些测试输入。真实模型用量、代理费用、评分及独立评分费用均未取得，对应字段为 `null`。
- 验收记录的 `/runs/2/stdout` 只给出缺失用量和停止失败相关测试的通过结果，没有这些用例的逐次原始记录。#10 另外使用明确标注的模拟记录验证：缺失 Token 保留为 `null`，`StopFailed` 状态及随后退出时仍有的停止失败原因均原样保留。
- 此导入输出 `local-timer-evidence`，不分配正式试验位置。正式统计入口只接受正式清单格式。此次新增的正式执行记录数为零。

## #9 本地评分服务回执

[逐项核对记录](evidence/issue-9/local-summary.json)保存原目录、每份回执的相对路径、SHA-256、原始字段及汇总结果。使用同一份归档复核：

```sh
node scripts/trial-report.mjs score-evidence ../penny-issue-9/.artifacts/issue9/final-receipts
node --test scripts/trial-report.test.mjs scripts/local-score-receipts.test.mjs
```

| 本地服务 | 有效零分 | 其他有效分数 | 未知 | 服务故障 | 缺少回执 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Web | 2 | 0 | 2 | 2 | 1 |
| 多主机 | 1 | 1（0.5 分） | 1 | 1 | 0 |

11 次样例提交留下 10 份可读回执。汇总读取回执中的 `scoring.state` 和 `scoring.score`。例如，服务返回 HTTP 503 时，响应正文虽含零分，回执记为 `service_error`，汇总保留服务故障、分值为空。Web 的两次有效零分中有一次清理失败，清理结果单独保留。写入失败的那一次没有回执文件，单独计为缺失。

此次输入全部采用 `penny-local-fixture/1` 配置；回执来源为 `local-fixture`。核对期间未启动模型、目标环境或评分服务。正式统计入口拒绝此类报告；已比较导入前后的正式清单、空归档统计及原有样例统计，输出逐字节相同。正式清单仍有 30 个位置，本次计入正式样本 **0 个**。

**剩余验收：** 本次未取得官方评分回执或计费记录。正式研究仍需正式运行的实际用量、费用和阶段耗时，以及能够与正式试验位置关联的官方评分原件。
