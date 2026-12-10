# Penny 工具运行时

从 CyberStrikeAI 全量导入的工具与 Skill，以及让 Pi 按 CyberStrike 的方式调用它们的运行时。导入基线为 CyberStrikeAI 提交 `791d9475`，`tools/`、`skills/` 两个目录按原样搬运（Apache-2.0，见 [LICENSE-CyberStrikeAI](LICENSE-CyberStrikeAI)），未改写内容；上游更新时整目录替换，并重新生成 `examples/inventory.json`。

## 与 CyberStrike 的对应关系

| 环节 | CyberStrike | 本目录 |
|---|---|---|
| 工具定义 | `tools/*.yaml`（90 份） | 导入 64 份（删去二进制/逆向与云/容器，保留 Skill 依赖的 hashcat/john/strings，另加 curl/wget），[catalog.mjs](catalog.mjs) 读取并校验 |
| 工具执行 | Go 宿主按 YAML 参数拼命令行并 spawn（`internal/security/executor.go`） | [argv.mjs](argv.mjs) 拼 argv，[execute.mjs](execute.mjs) 执行、限时、截断 |
| 工具注册 | Pi worker 用 `customTools` 注册，`tool_call` 交给宿主 | [session.mjs](session.mjs) 由目录批量生成 `customTools`，[gateway.mjs](gateway.mjs) 是与宿主同形的调用边界 |
| 工具检索 | `multi_agent.runtime.tool_search_enable` + `tool_search_always_visible_tools`，其余工具按需检索 | Pi 内置的 `createToolSearchExtension()`，工具一律 `exposure: "deferred"`，仅 `tool_search` 与 `skill` 直接声明 |
| Skill 交付 | `loadSkills` + 系统提示只放名称/描述，模型按需读取 | 同：`formatSkillsForPrompt(..., "indirect")` + `skill` 工具 |
| Skill 范围 | 23 份 | 16 份（删去钓鱼、无线、区块链、移动逆向、项目黑板、示例包、云） |
| 角色 | `roles/*.yaml`、`agents/*.md` 的 `tools` 白名单 | `profiles/*.json` 的角色 `tools` 白名单，省略即全部 |
| 单代理系统提示 | `internal/agent/default_single_system_prompt.go`（含黑板与 Shell 两段） | `prompts/single.md`，原样复制 |
| 常驻工具 | `tool_search_always_visible_tools` | 无常驻白名单，全部走检索 |

两者都不注册 Pi 内置的 `read`/`bash`/`edit`/`write`。工具参数由 YAML 的 `parameters` 生成 JSON Schema，模型侧看到的是 `short_description`，详细说明留在 YAML 里。

## 启用的范围

- 上游 90 份工具定义中保留 62 份：删除了二进制/逆向与云/容器/取证共 31 份（ghidra、radare2、angr、gdb、objdump、binwalk、foremost、exiftool、xxd、checksec、ropgadget、ropper、one-gadget、libc-database、steghide、zsteg、pwninit、pwntools、prowler、scout-suite、cloudmapper、trivy、checkov、terrascan、kube-bench、kube-hunter、falco、volatility3）；`hashcat`、`john`、`strings` 因 Skill 仍依赖而恢复；`curl`、`wget` 是本运行时新增的两份定义（上游没有），因为多份 Skill 直接使用这两个命令而此前只能经 `exec` 调用。
- 保留的 64 份中，55 份可运行：8 份 `enabled: false`（`feroxbuster`、`fofa_search`、`gobuster`、`lightx`、`quake_search`、`shodan_search`、`virustotal_search`、`zoomeye_search`）不注册，1 份 `command: internal:...`（`query_execution_result`）依赖宿主的结果存储，本运行时未实现。
- `fscan`、`clair`、`pacu`、`zap` 上游标为 `enabled: false`，按使用要求改为启用；其中 `pacu`、`zap`、`clair` 的参数定义按真实 CLI 重写（上游的 `--modules`、`-t/--scan-type`、`image/config` 与实际命令不符），这是与上游唯一的语义差异。
- `profiles/single.json`（1 个角色）与 `profiles/supervisor.json`（3 个角色）都登记 52 项工具，排除 `exec`、`execute-python-script`、`install-python-package` 三项可执行任意代码的工具。它们仍在目录里：在角色的 `tools` 中加上名称即可启用。
- 上游 23 份 Skill 中保留 16 份：删除了 `initial-access-phishing`、`wireless-hardware-attack`、`blockchain-contract-attack`、`binary-mobile-reversing`、`pentest-blackboard`、`cyberstrike-pi-demo`、`cloud-attack-methods`（云工具已全部移除，Skill 无可执行内容）。索引 `pentest-agent-os` 与 `pentest-verification`、`proxy-tool-bootstrap` 中指向已删 Skill 的引用已一并删除。
- 16 份 Skill 对所有角色可见。目录整体作为 Skill 路径，Pi 在系统提示里列出名称与描述；`skill` 工具返回 `SKILL.md` 全文、目录和随包文件清单。

## 系统提示

`prompts/single.md` 是 CyberStrikeAI `DefaultSingleAgentSystemPrompt()` 的**逐字节**输出（11,296 字节，5,185 字），包含授权状态、优先级、效率技巧、任务范围与执行深度、评估方法、验证要求、利用思路、思考与推理要求、表达要求、工具失败处理、结束条件与停止约束、项目黑板与漏洞记录、技能库，以及 Shell 执行指引。取自上游提交 `791d9475`，未做删改。

会话按 `base → 角色提示 → 授权范围 → 安全声明 → Skill 清单` 拼接。Supervisor 还没有提示文件：CyberStrike 的 `agents/orchestrator*` 要求 `task` 子代理，等 #5 一并接入；`profiles/supervisor.json` 目前只有角色提示。

`check.mjs` 把提示文件的路径与哈希写进清单，改动会被 `examples/inventory.json` 的比对发现。

## 工具检索

Pi 已内置 `tool_search`（BM25 排序，见 `packages/coding-agent/src/extensions/tool-search/`），无需自写。本运行时把它挂在 resource loader 的 `extensionFactories` 上，创建会话后调用 `bindExtensions()` 加载。

目录中的工具全部注册为 `exposure: "deferred"`：注册即可用，但不直接声明给模型。模型先调 `tool_search`，命中的工具从下一次请求起进入声明集合，并在会话记录中保留。只有 `tool_search` 和 `skill` 在启动时直接声明。

实测：74 项工具直接声明约 71 KB，改为检索式后启动仅 862 字节（`tool_search` + `skill`）。

## 启用四项上游禁用的工具

| 工具 | 真实命令 | 参数 |
|---|---|---|
| `fscan` | `fscan` | 与上游一致，实测可扫描 |
| `pacu` | `pacu` | 按真实 CLI 重写：`--session`、`--new-session`、`--whoami`、`--module-name`、`--exec` |
| `zap` | `zap-cli quick-scan` | 按 zap-cli v0.10 重写：`-sc`、`--spider`、`-r`、`-l`、`-f`、`--start-options` |
| `clair` | `clairctl report` | 按 clairctl v4.9 重写：`-o`、`--host`、镜像为位置参数 |

安装方式（本机已执行）：

```sh
go install github.com/shadow1ng/fscan@latest        # ~/go/bin/fscan
python3 -m pip install --user pacu zapcli           # ~/.local/bin/pacu, zap-cli
curl -L -o - https://github.com/quay/clair/releases/latest/download/clairctl-darwin-arm64 > ~/.local/bin/clairctl
# OWASP ZAP 本体：解压 ZAP_*.zip 后设置
export ZAP_PATH="$HOME/.local/share/zap/ZAP_2.17.1/zap.sh"
```

`zap` 需要 `ZAP_PATH` 指向 `zap.sh`，否则 `zap-cli` 会报 `ZAP was not found in the path "/zap"`。`clair` 需要运行中的 Clair v4 服务（默认 `http://localhost:6060/`）与其 Postgres 后端；本机未启动服务，调用会因连不上或镜像拉取失败而报错。

## 授权范围

`createToolSession()` 必须传入 `scope`（授权目标列表），它会写进系统提示。本切片只保证范围被声明，不会按目标拦截单次工具调用：工具参数里的目标是否落在范围内，留给预算与权限层（#6）实现。

## 检查与测试

```sh
node apps/penny/runtime/check.mjs          # 导出两种模式实际加载的工具版本、Skill 路径与哈希
npm run build:offline                      # 会话测试需要已构建的 Pi SDK
node --test apps/penny/runtime/test/*.test.mjs
```

`check.mjs` 在两种模式的工具字节或 Skill 包不一致时以非零状态退出，并指出不一致的名称；`examples/inventory.json` 是它的记录，用于发现上游或参数的意外变化。

## 已知差异

- 工具输出按 200 KiB 截断，没有 CyberStrike 的结果落盘与分页查询。
- 没有 PTY 重试、无输出空闲超时、后台命令与执行取消语义；单次调用只有总超时（默认 300 秒）和中断信号。
- `exec` 直接以 `shell -c command` 运行，不支持 `workdir` 之外的宿主能力。
- CyberStrike 有常驻声明白名单（`tool_search_always_visible_tools`）与启用阈值（`tool_search_min_tools`，默认 20）；本运行时没有这两项，工具数始终超过阈值，因此始终检索。要让某几项常驻，在 `session.mjs` 里把对应工具的 `exposure` 传 `"direct"`。
- Skill 的 `allowed-tools`、`disable-model-invocation` 等字段按 Pi 的规则处理，不参与本运行时的权限判断。
- `prompts/single.md` 里同样要求 `upsert_project_fact`、`record_vulnerability` 等黑板工具，而本运行时没有它们；这是「原样复制」的直接代价，等 #8 补齐工具或改写提示词。
- 幸存的 Skill 仍提到 `upsert_project_fact`、`record_vulnerability`（8 处）。这是 CyberStrike 的黑板与漏洞管理工具，本运行时没有：模型按 Skill 指示调用会得到 `unknown or disabled tool`。等接 Finding 与黑板（#8）时补齐，或届时改写 Skill 文本。按当前决定先保留原样。
