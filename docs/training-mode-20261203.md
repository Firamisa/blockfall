# 确定性单人「垃圾训练」模式（对战 BOT 优化用） · 2026-12-03

## 为什么需要它

对战表现调参需要可复现的评分环境，但 **Cold Clear 的搜索步数/最终解不固定**，
同一 seed 两次对局可能走出不同轨迹；Backfire 的垃圾又和自己的消行绑定（攻击多才吃垃圾），
实测不能代表真实对战压力。

这里加了一个**单人、固定波次、按块数触发**的垃圾训练环境：

- 只有一块 AI-A 场地，右侧对手冻结（不再产生垃圾/攻击）；
- 第 10 块之后，每 12 块往 A 的「待受攻击队列」push 一波垃圾：每波 4 行，每 6 波 +1 行，封顶 6 行；
- 完全走引擎真实对战语义：消行会正常**抵消**待受攻击；0 消行时最老一波进 `playerGarbagePending`，
  下一块出块前抬起；垃圾缺口列由当前种子派生的 `garbRand` 决定；
- 触发只看**块数**，不看墙钟/对手速度，所以同 seed + 同 BOT = 完全可复现。

## 页面里怎么用

- 实验室页 → 实验/调试 → 勾选「垃圾训练」（会自动切到单人并冻结右侧）；
- 或直接开：`AI对打实验室.html#garbagetrain=1&seed=12345`；
- 状态栏显示当前波次/下一波在第几块；右侧 BotField 冻结、不再影响垃圾时间。

## 离线跑分（推荐用于优化）

`tools/sim/lib.mjs` 新增 `runTraining({seed, planner, eng, maxPieces, waveEvery, waveStart, waveRows, waveGrowthEvery, waveRowsCap})`；
`_debug/bot-opt/tune-simple.mjs` 支持：

```
node _debug/bot-opt/tune-simple.mjs --opp=training --seeds=1-3 --n=300
# 可调波次：--wave-every=12 --wave-rows=4 --wave-start=10 --wave-growth-every=6 --wave-cap=6
```

输出增加 pieces / atkOut / taken / garbageRises / holesAvg / ioAvg 等；
综合分（training）= 0.5×atkOut + 0.02×pieces + 0.05×holesAvg（越小洞越少；只用于同环境 A/B 排序）。

## 校准

目标是让默认压力接近 vs CC（存活 ~140 块、攻击/块 ~0.40）：

| 配置（起始/间隔/行数/成长） | 平均存活块数 | 攻击/块 | 备注 |
|---|---|---|---|
| 8/8/4/每4波 | 75 | 0.36 | 太狠 |
| **10/12/4/每6波（默认）** | **143.7** | **0.4152** | 接近 vs CC |
| 10/10/3/每6波 | 243.7 | 0.4485 | 太轻松 |

实测同一配置连跑两次，pieces/atk/taken/waves/holes 完全一致（见 `tests/training.test.mjs`）。

## 已用它发现的结论

- hold-I 两步四消前瞻（截图局面）在 shot 约束下需要 ≥10 的 bonus；
- 但全局放开（任何局面都追 I 四消）在固定垃圾训练下明显掉分：
  `W_HOLD_I_QUAD=160` 时 143.7 块 / atk 0.4152；关闭时 215.7 块 / 0.483。
- 最终改为**只在无井列（ctx.well<0）时启用**该前瞻，固定垃圾训练结果与关闭完全一致，
  同时保留截图局面「T 放最右 → 换回 I 四消」的修复——这是实现「可稳定 A/B」后的第一次真实收益。

## 局限

- 没有真实对手的互动（不反击、不根据你的攻击调整），适合比攻击/存活/挖垃圾，不等价于对 CC 胜率；
- 波次是固定模式，后续可加「按攻击量响应」的假想敌（收到攻击后按比例回击）作为第二个环境。
