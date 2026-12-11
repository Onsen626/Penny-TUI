# `/supervisor` 验收记录

本文件记录 #14–#17 的可重复验收结果。模拟模型与真实终端分开记录；**真实服务鉴权与计费尚未执行**（#18 仍为 HITL）。

## 环境

- 日期：2026-12-11
- 仓库：`penny-mode-launcher`
- Node：24.13.1
- 构建：`npm --prefix packages/coding-agent run build`（bundle 含 `ModelRegistry.getRuntime()`）
- 无凭据环境：`HOME=$(mktemp -d)`，`env -i`

## 模拟模型（自动化）

| 命令 | 结果 |
| --- | --- |
| `node --import ./packages/coding-agent/src/experimental/source-resolver.ts --test apps/penny/*.test.mjs apps/penny/tui/test/*.test.mjs` | 54 pass / 0 fail |
| `node --test apps/penny/runtime/test/*.test.mjs` | 75 pass / 0 fail |
| `node ../../node_modules/vitest/dist/cli.js --run test/model-registry.test.ts`（`packages/coding-agent`） | 90 pass / 0 fail |
| `node apps/penny/runtime/check.mjs` | exit 0，`equivalent: true` |

覆盖：

- 启动/输入：任务原文（含首行 `/`）、裸命令打开编辑框、Esc 零请求零记录、帮助可出现 `supervisor`。
- 模型：`getRuntime()` 返回同一实例；两个 faux 模型分别返回各自的固定文本；无模型/无访问器在请求前结束。
- 取消：本地 `sleep 5` 进程启动后取消，进程退出后才报告「已取消」；子会话 `prompt` 抛错仍被释放；预算 0 不建子会话。
- 报告：完成态写入独立 `supervisor.json`，重启后按运行编号读回；损坏文件标记 `corrupt`；用量缺失显示「未知」。

## 已安装 `penny` 的 PTY 冒烟（无凭据）

```sh
HOME=$(mktemp -d) expect apps/penny/supervisor-smoke.exp "$HOME" "$PWD/apps/penny/penny"
```

观察：

- 启动后直接进入 Pi，扩展列表包含 `finding.js, history.js, supervisor.js`，无旧模式菜单。
- `/supervisor smoke test` → 出现「授权范围（逗号分隔…）」。
- 输入 `192.0.2.1` → 出现「未选择模型：先在 Pi 中用 /model 选择一个模型」，未发送模型请求。
- 正常退出（Ctrl-D）。

## 真实服务（待人工）

需在有凭据的环境执行，单独记录鉴权方式、模型、费用与真实回复：

- [ ] `/supervisor` 用真实模型完成一次交付
- [ ] 运行中 Esc，确认目标机进程退出后才显示「已取消」
- [ ] 退出并重启 `penny`，`/penny-history` 读回同一份报告
- [ ] 记录真实鉴权与计费，不并入上表
