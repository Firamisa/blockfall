# _debug/ · 历史实验与浏览器探针

> 2026-12-02 大扫除后的保留清单。**日常开发请优先用 `tools/` 和 `tests/`**；
> 这里是历史资产：要么是仍在用的浏览器驱动，要么是压缩归档。

## 还在用（保留）

| 路径 | 用途 |
|---|---|
| `cdp.js` | headless Chrome + CDP 通用驱动（`run-step.ps1`/`bench.mjs`/浏览器冒烟都靠它；跑完自动清理临时 profile） |
| `bench.mjs` | 实时口径基准（CDP，45~60s/seed） |
| `run-step.ps1` / `run-cases.ps1` / `run-lab.ps1` | 页面单步/批量/实时跑分（依赖 `probe/`） |
| `probe/` | 页面注入探针（固定 Math.random / 自动单步 / poll / 输出状态） |
| `replay-case.mjs` | 把页面上某一手局面离线重放，看候选落点与选择原因（`node _debug/replay-case.mjs <case.json>`） |
| `experiments/simple-bot-core.js` | 简单 BOT 的可调参实验核心（常量集中 `AI_CFG`；生产值以 `src/shared/ai-a-simple.js` 为准） |
| `experiments/ts-audit.mjs` | T-Spin 执行链路专项审计（历史：依赖的 `_debug/ts-audit/` 记录已归档，需先解压 `history-20261202.zip`） |
| `experiments/dig-audit*` | 挖掘/行为目标状态机专项审计（历史：依赖的 `_debug/seed42-sync.json` 已归档） |
| `bot-refactor/` | 本次重构的审计报告：`qwen-test-audit.md`/`qwen-tests-review.md`（Qwen）、`glm-audit.md`/`glm-deadcode.json`/`glm-legacy-review.md`（GLM）、`my-module-split.json`（机械拆分 + sha 对照） |

## 已归档（压缩包，可解压查历史）

| 压缩包 | 内容 | 原始大小 |
|---|---|---|
| `archive/opt-20261202.zip` | 调参/扫描/诊断产物（`opt/bfwork` 等） | 969 MB → 45 MB |
| `archive/history-20261202.zip` | 历史实验目录（ai-a / nuke / overflow / bgm / pixel-align / cc / dig / lab-sim 快照…）与 `_debug` 根目录一次性脚本/JSON/截图 | ~200 MB → 98 MB |
| `archive/pre-bot-refactor-20261202-*.zip` | BOT 模块化重构前的 `src/tools/bots` 完整快照（可回退） | 1.7 MB |
| `archive/bots/` | 旧的手工 BOT 导出（`AI-A-BOT.js`、`AI-A-BOT-dig.js` 等），仅供历史对照 | 0.3 MB |

## 已删除

- 54 个泄漏的 headless Chrome 临时 profile（`.cdp-profile-*` / `.pa-profile-*`，355 MB）：
  以前 Windows 上 `fs.rmSync` 偶发 EPERM 被静默吞掉；`cdp.js` 已修成「重试 + rmdir 兜底 + 启动清扫 24h 前残留」。

## 迁移到 tools/ 的（这些不再是 _debug 的）

- 离线模拟器：`_debug/lab-sim.mjs`、`_debug/vs-sim.mjs`、`_debug/planner-sim.mjs`、
  `_debug/lab-sim/sandbox.mjs`、`_debug/vs-sim/lib.mjs`、`_debug/cc/cc-planner-node.mjs`
  → `tools/sim/`（导入路径已更新）
- 快速回归：`tests/run.mjs`（见 `tests/README.md`）
