# BOT 合并记录 · 2026-12-03

本轮按用户要求把 BOT 种类收拢，并调整搜索/模式：

## 1. 合并结果

| 旧入口/策略 | 现在 |
|---|---|
| 玩家页「内置 AI」（经典 [VS] 预设） | **对战 BOT**（简单攻击规划器） |
| 玩家页「综合 BOT（实验）」（portfolio） | 删除（合并进对战 BOT） |
| 实验室「简单攻击 BOT」勾选 | 删除（对战 BOT 恒为 AI-A） |
| 实验室「综合 BOT」勾选 | 删除 |
| 实验室「Backfire」勾选 | 删除（引擎 hash/反噬评分保留给 Nuke/挖掘兜底） |
| 实验室 AI-A 取消勾选回经典规划器 | 删除（经典规划器仅在「单人（6-3 堆叠）」/Nuke/挖掘兜底内部使用） |
| 实验室「单人」 | 改为 **单人（6-3 堆叠）BOT**（经典规划器，state.vs=false） |
| 实验室对手「原基准」 | 改为 **对战 BOT（镜像）** |
| 挖掘挑战 BOT | 不变 |
| Cold Clear 对手 | 不变（外部引擎，不算 BOT 种类） |
| 导入/导出 BOT | 不变 |

## 2. 对战 BOT（简单攻击规划器）改动

1. **删除 PANIC 模式**：原来 maxH≥17 只考虑能消行的一手；用户指出「纯消行反而可能挖不开洞」，
   高堆统一交给 DIG 评估（洞/覆盖/高度罚分自然权衡）。
2. **软降落点**：BFS 搜索本来就覆盖「软降 + 横移/旋转进屋檐凹槽」的落点，本轮补了回归测试
   `tests/soft-landing.test.mjs`（屋檐下 2×2 洞：O 块 tuck 计划含 soft；纯硬降落屋顶的候选同时存在）。
3. 删除单人分支（AI_SOLO：3 层 beam / 提前 PANIC / I-only 罚分）——单人已改走 6-3 BOT，避免两套单人逻辑。
4. 清理所有「简单/综合/经典」UI 开关与页面分支；引擎 DEFAULT_BOT 改为「对战 BOT 优先，没加载时回退经典」。

## 3. 页面/引擎接线

- `src/pages/player/manifest.json` 增加 `ai-a-simple.js`（玩家页也能用对战 BOT）；
- `engine.js` 的 `DEFAULT_BOT`：`aiASimplePlan` 存在时优先用它，否则回退 `botPlanActions`（旧路径保底）；
- `patch.js`：内置对手选择 = 对战 BOT / Cold Clear；对战 BOT 走主线程同步规划（旧 Worker 只含经典规划器，
  不再用于对战 BOT）；删除 portfolio 选项；
- `lab/script-5.js`：AI-A 对局恒为对战 BOT；单人勾选走经典 6-3；删除简单/综合/Backfire 勾选；
  右侧对手 = 对战 BOT（镜像）/ Cold Clear；导入 BOT 仍最高优先级。

## 4. 验证

- `node tests/run.mjs --full`：11 套件全绿（新增 `softland`），三页构建 0 错误；
- 浏览器 CDP：
  - 玩家页 `#ccautotest=builtin`：`NAME=对战 BOT BOT_PIECES=11 CC_PLANS=0 ERR=-`，无异常；
  - 实验室勾选单人：左侧推进 56 块、无异常（经典 6-3 / Worker 正常）；
  - 实验室默认对局：`tests/run.mjs --full` 的浏览器冒烟通过（对战 BOT 两侧推进、Worker 就绪）；
- 对战 BOT 战力复查（2 种子×300 vs CC）：0.3925 攻击/块（与合并前一致；PANIC 在这两个种子未触发，无回归）。

## 5. 说明 / 后续

- 经典规划器的 [VS]/portfolio/纯净/反噬代码**暂时保留**（历史回归测试仍跑），但不再有任何 UI 入口；
  如果确认不需要，下一轮整体删除（`tests` 里 vs/backfire/portfolio 三个套件也应一起删）。
- 6-3 单人搜索目前仍是经典硬降候选枚举（没有软降落点）；本轮先保证对战 BOT 支持并加了测试。
  若要让 6-3 也能 tuck，需要把同样的 BFS 落点接进经典 `botCandidates`（注意每块 ~900 次评估的性能）。
- Backfire 训练模式已从 UI 移除（用户只保留 Nuke）；引擎 hash `#backfire=1` 能力还在，需要可恢复。
