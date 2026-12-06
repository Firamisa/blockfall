# DeepSeek-Zero 描述与训练管线（2026-12-06）

> 学习版对战 BOT。当前是「手写特征 54 维 → MLP(512/256) → 落点打分」的 policy prior，
> **int8 量化 + base64 内嵌**（约 249KB），推理纯 JS；页面里由 `window.DeepSeekZeroPlan(state)` 提供规划。
> 历史实验快照，强度仍明显低于 DeepSeek-Quad / Cold Clear。

## 1. 模型与体积

| 项 | 值 |
|---|---|
| 特征 | 54 维（地形 stats、井/T 槽、当前/候选块 one-hot、垃圾、落点等） |
| 网络 | 54 → 512 → 256 → 1，**ReLU**（与训练一致；2026-12-06 前的 tanh 是 bug，见 §4） |
| 权重 | int8 每行量化 + base64 字符串，加载时解码成普通数组（vm 沙箱里没有 atob/Uint8Array） |
| 体积 | `src/shared/deepseek-zero.js` ≈ 249KB（此前浮点内嵌 3.3MB） |
| 页面 | `src/pages/player/patch.js` / `src/pages/lab/script-5.js` 内联同一份（exporter 同步，测试校验逐字节一致） |
| bots | `bots/DeepSeek-Zero.js` 只有 1KB 的 MatchBot 适配器，复用页面内置的 `DeepSeekZeroPlan`，不再重复内嵌权重 |
| 推理耗时 | 约 27~31ms/块（枚举全部可达落点 + HOLD 分支，逐候选过 MLP） |

导出：`node _debug/bot-opt/export-zero.mjs <policy.json>`（同时同步两个页面内联副本 + 生成轻量 bots 文件）。

## 2. 训练管线

1. **数据生成**（teacher = 当前 DeepSeek-Quad，环境 = 单人固定垃圾波次）：
   `node _debug/bot-opt/gen-teacher-quad-roots.mjs <out> <seedFrom> <seedTo> <maxPieces>`
   - 逐块取 `rootsOf(state)` 的根候选（当前块 + HOLD），记录 Quad 对每个候选的评分排名 `rank` 与 54 维特征；
   - 10 seeds / 220 块 → 1560 个局面、14.7 万候选（`teacher-quad-roots.jsonl`）。
2. **训练**（GPU，RTX 2080 / torch 2.14 cu126）：
   `python _debug/bot-opt/train-quad-roots-policy.py`
   - 软目标 `exp(-rank/1.5)` 归一化；listwise softmax；2000 步 batch 16；
   - 验证集（seed 8-10，全候选）**top1 72.7% / top3 88.0%**（float；int8 复测 top1 73.3%）。
3. **导出/部署**：`export-zero.mjs` → int8 模块 + 页面内联 + bots 适配器。
4. **评测**：
   - `node _debug/bot-opt/bench-zero-modes.mjs <garbage|cc|quad|solo> [seeds] [maxPieces] [seedBase] [模型文件]`
   - `node _debug/bot-opt/bench-policy-json.mjs <policy.json>`（训练侧特征管线直接跑 policy，用于排查部署不一致）
   - `node _debug/bot-opt/bench-policy-beam.mjs <policy.json> <beam> <depth>`（policy 当叶评估 + beam 的上限测试）

## 3. 当前强度（2026-12-06 实测）

- **单人固定垃圾（随机缺口，150 块）**：新模型 **0/10 存活**（旧 geo 模型 1/20）；主要死在 maxH 17~22 的垃圾堆。
- **vs Cold Clear（minNodes=2000，150 块）**：0 胜 6 负，存活 33~59 块。
- **vs DeepSeek-Quad（150 块）**：1 胜 4 负 1 平，2/6 存活（Quad 是 4 层堆叠 beam，Zero 只是 1-ply 贪心）。
- 结论：**把 Quad 的 1-ply 根评分蒸馏出来（top1 72.7%）远不等于 Quad 的水平**——Quad 的强度主要来自 stack beam（depth 4）；
  纯 1-ply 贪心在固定垃圾下依然会死。下一步必须把搜索加回来（2 层 beam 用 policy 当叶评估，node 侧已接测试脚本）。

## 4. 2026-12-06 的两个关键修复

- **训练/推理激活不一致（bug）**：历史训练脚本（`train-teacher-policy-geo.py` 等）用 **ReLU**，但 `deepseek-zero.js` 的 `mlp` 用 **tanh**。
  在 teacher 数据上复测：同一份权重 ReLU top1 **94.8%** vs tanh **35.8%** —— 旧版 Zero 一直在用错误激活推理。已改 ReLU，并加回归测试。
- **体积失控（用户指出「学习版 BOT 比游戏本体都大」）**：旧权重以浮点 JSON 内嵌，3.3MB × 页面内联 × bots 导出。
  现改为 int8 量化 + base64（249KB），bots 只留适配器；测试里加了体积上限（模块 < 600KB、bots < 20KB）防回归。

## 5. 已知局限 / 下一步

1. **1-ply 贪心天花板**：policy+value 的 depth1 也只有 ~5% 垃圾存活；需要 depth 2~3 的 beam（页面耗时约 60~120ms/块，需评估可接受性）。
2. 数据只有 10 个 teacher seed，Quad 自己在部分 seed 也死；需要更多 seed / 更多垃圾波形。
3. 网络小（512/256）且 int8；若上搜索，叶评估可先用更小网络（256/128）换预算。
4. 还没有 value head 的正式训练数据（`value-survival-gpu.json` 是旧 value 模型，可直接做 1-ply 重排，但收益有限）。
