# 交接文档：对战 BOT 优化（2026-12-04）

> 用途：在新对话中继续优化时，先读本文档，不需要重新摸索上下文。
> 当前结论：MiniMax-M4 在本 session 不可用（provider 白名单无 minimax；dashscope 只有 MiniMax-M2.5，且调用未产出有效评审）。

## 1. 目标

- 自研对战 BOT，目标接近并最终超过 CC（Cold Clear wasm）；
- **对战模式弱化四消/洞/平均高度指标**；核心看：胜率、送出攻击/攻击密度、B2B/Combo、存活/防守；
- 不接受纯蒸馏 CC 作为上限；可以 CC 作 teacher/benchmark；
- 用户水平基准（两轮导出）：存活 305/321 块，atk/100 78~80，四消/100 9.2~10.6，
  攻击/消行 1.08~1.14，洞 3.5~4.9，平均高度 9~11（手动结算时盘面干净）。

## 2. 当前代码状态

- `src/shared/ai-a-simple.js`：对战 BOT（IIFE）。当前 `DEPTH=3`, `BEAM=8`, `EXPAND2=24`；
  规划中位 ~147ms；手写评估 + BFS 软降/旋转候选；hold-I 前瞻；DIG 挖掘救援（只对有垃圾局面启用，默认预算 20）；
  `W_BREAK_B2B=0`（放开普通消行/Combo）；井列逻辑/多井处理见文件内注释。
- `tools/sim/lib.mjs`：确定性模拟：`runTraining`（单人固定垃圾波次）、`runGame`（双人同种子）、
  `makeCcPlannerAdapter`（CC wasm，minNodes 可调）；已加 `comboMax`/`b2bChainMax` 统计。
- `_debug/bot-opt/evolve-simple.mjs`：路线 A 离线进化调参器（多种子、并行 worker）。
- 文档：
  - `docs/bot-deep-search-20261204.md`（depth3 验证）
  - `docs/bot-next-phase-20261204.md`（失败实验与下一阶段）
  - `docs/bot-training-route-a-20261204.md`（权重进化过拟合结论）
  - `docs/bot-ordinary-clears-20261204.md`（放开普通消行）

## 3. 已验证结果

- depth3 vs depth2 同门自对弈（seeds1-6，250 上限）：**3 胜 2 负 1 平**，平均送出攻击 **36.8 vs 22.3**；
- 对 CC（minNodes2000，seeds1-6）：depth2 0 胜 6 负、平均存活 93；
  depth3 **0 胜 5 负 1 平、平均存活 122（+31%）**，单局最高攻击 117 vs CC 106；
- 训练环境：depth3 攻击/100 43.9→51.4，攻击/消行 .741→.83，四消 6.99→9.04（仅诊断，非对战目标）；
- 仍明显低于 CC：差距是架构级，不是权重。

## 4. 已失败/不可采纳实验（别再重复）

1. 单纯调 `W_BREAK_B2B`（0/80/160/320）在这些局面行为完全一样 → 不敏感；
2. 更宽 beam/expand（depth3 BEAM12/16、EXPAND32/40）自对弈跑测超时或小样本无改善 → 未采纳；
3. 累计盘面分修复（原来 beam 只累计最后一层）实测对 CC 更差（depth3 平均存活 122→66）→ 已回滚；
4. “井不适合立即切 DIG”开关：训练存活 229→155、攻击 50→40 → 已回滚；
5. `W_GARBAGE_HEIGHT`（有垃圾时高堆额外罚）在 CC seeds1/3 无任何行为变化 → 已回滚；
6. 路线 A 全局权重进化：训练集能满存活，独立种子池失效（单套全局权重不泛化）。

## 5. 最新线索（下一步优先做）

### DIG 预算扫描（对 CC）

在 `src/shared/ai-a-simple.js` 的 `DIG_THINK_DEFAULT` 上试 20/40/80/160（seeds1-3）：

- dig20（默认）：seed1 62 块死、seed2 40 块死、seed3 250 cap；
- dig40/80：基本同 dig20；
- **dig160：seed1 存活到 250 cap（攻击 69），seed2 仍 40 块死，seed3 cap（攻击 117）**。

线索：更深挖掘搜索可能救回部分死局，但还不是稳定胜势；需要：
1. 扩到 8~10 个 CC seeds + 自对弈，确认不是种子偶然；
2. 做**自适应 DIG 预算**：只在“高洞/高堆/有垃圾且普通评估无解”时给 160，其余保持 20，避免规划时间失控；
3. 若有效，再考虑与 depth3 组合。

### 真正的下一步架构

1. **versus 自对弈作为唯一优化目标**：胜率、送出攻击、存活；四消/洞/高度只诊断；
2. 迭代加深/多手 beam（固定规划预算），修复搜索评估（不要只累计最后一层）；
3. 学习算法：自对弈数据训练攻击密度/防守价值（价值网络或离线进化），再反哺搜索；CC 只作 benchmark；
4. 需要用户提供带盘面/操作的 replay 时可加行为克隆，但仅辅助。

## 6. 常用命令

- 构建三页：`node tools/build.mjs`
- 全量回归：`node tests/run.mjs --full`
- 更新 simple golden：`node tests/run.mjs --update --only=simple`（fast），`--standard` 同理
- 生成可导入 BOT：`node tools/gen-bots.mjs`
- 对 CC 基准：参考 `_debug/bot-opt/probe-versus-cc-depth.mjs`（改 seeds/配置）
- DIG 预算探针：`_debug/bot-opt/probe-dig-budget-cc.mjs`

## 7. 风险/注意事项

- 浏览器/主线程规划时间：depth3 ~147ms；depth4 ~185ms，再深要评估掉帧；
- 生产 BOT 改动后必须更新 `tests/golden/simple-*.json` 并跑 full 回归；
- 不要提交用户 WIP：`README.md`、`AI对打实验室.html`、BGM/DCD 模板等；生成物 `dist/` 视需要；
- 当前 git：本地领先 origin **21 个提交**，未 push；最新提交 `08d5b42`（depth3 为 `ade518c`）。

## 8. 新对话建议开场

> 继续优化对战 BOT（方案 2）。先读 `docs/HANDOFF-20261204-bot.md`；从「DIG160 多种子验证 + 自适应 DIG 预算」开始，然后是「versus 自对弈基准 + 迭代加深搜索」。不要继续手调四消/洞/高度权重；不要提交用户 WIP。

## 9. MiniMax 调用记录

- 尝试 `provider=minimax`：报 “LLM provider minimax is not allowed for this Session”；
- dashscope 只有 `MiniMax-M2.5`，调用后只返回半截 tool-call 文本，无有效评审；
- 因此本文件为交接替代。
,## 10. MiniMax-M4 分析与会话内实测（2026-12-04 晚追加）,,工作区里出现了并行代理留下的 `_debug/bot-opt/minimax-m4-analysis.md` 和 `bench-cc.mjs`；,`src/shared/ai-a-simple.js` 里也已加入四个默认 0 的实验开关（未提交）：,`BEAM_FRESH` / `HOLD_BONUS_IN_BEAM` / `DIG_RESCUE_V2` / `EFF_H_GARBAGE`，,以及 `W_OCC_WELL_EMERGENCY` / `W_RISE_HOLE` 等实验项。**默认全 0 时行为与生产 depth3 一致。**,,### 对 CC 的 10 seeds 实测（maxPieces=250，minNodes=2000）,,| 变体 | 胜/负/平 | 平均存活 | 平均送出攻击 | 结论 |,|---|---|---|---|---|,| base（depth3） | 0/8/2 | 114.2 | 41.4 | 当前基线 |,| BEAM_FRESH=1 | 0/6/0（前6 seeds） | 64.8 | 15.3 | 更差，拒绝 |,| W_OCC_WELL_EMERGENCY=700 | 0/5/1（前6） | 110.0 | 35.8 | 更差，拒绝 |,| BEAM_FRESH+EMERGENCY | 0/6/0（前6） | 64.8 | 15.3 | 更差，拒绝 |,| DIG_RESCUE_V2=1 | 0/9/1 | 122.0 | 38.3 | seeds1-6 +33%，seeds7-10 变差；整体 +7% 存活 / -7% 攻击 → 不达标，拒绝 |,,- 判定口径：平均存活 ≥ 基线×1.10 **且** atkSent 降幅 ≤5%；DIG_V2 不满足；,- DIG_V2 的收益集中在 seed1/5/6（62→204、44→103、89→119），但 seed7-10 回退（250→106、70→48 等），,  说明它仍是“修局部死法”，不是稳定的通用策略；,- 四个开关继续保留默认 0；下一步若继续 DIG 方向，必须**先改接受判据/自适应预算并用 10+ seeds 复验**，,  不要直接把 DIG_RESCUE_V2 设为 1。,,### 下一步（按 M4 + GLM 的共同结论）,,1. **性能重构 E8 优先**：behavior-equivalent 优化 candidates/simPlace/boardStats/reachSet，,   用同 seed 计划序列哈希证明无行为变化；目标 planMs p50 145→60~80ms；,2. 再测 **DEPTH=4 / EXPAND2=48**（只有这两个，不再盲扫 BEAM）；,3. 迭代加深 + 固定展开预算（E10）；,4. 任何变体必须用 vs-CC seeds1-10 判胜负/存活/攻击，训练环境只做灾难回退快筛；,5. 自对弈学习（E11）放最后，适应度只用 versus 指标，洞/高度做硬约束。,,### 工作区注意,,- `src/shared/ai-a-simple.js` 当前含上面未提交的实验开关（默认 0），不是你上次提交的版本可以随意 reset；,- 提交前先确认这些实验代码是否保留/整理，不要和用户 BGM/页面 WIP 一起 add；,- `bench-m4-a.jsonl` / `bench-m4-b.jsonl` 是本次对 CC 原始数据，可直接复现。,## 11. 用户纠错数据（59 条）分析 & T-Spin 槽实验（2026-12-04 晚追加）,,数据：`D:\Downloads\blockfall-corrections-1796377268832.json`（seed 3960219581，59 条，pieces 1~237）。,,### 纠错数据揭示的行为,,- BOT 计划以 `hold` 开头 36/59；20 条是「BOT 换牌、用户选择不换」；用户明显更少换牌；,- 与 BOT 相比，userAfter 有 **更多 T 槽** 的 9 条；其中 5 条是**保住已有槽**（p149/179/180/196-199 等），,  4 条是从零搭槽（p81/93/234 等）；22 条 before 的 next3 内已有 T；,- 用户还有 4 条直接比 BOT 多消行/多四消（p45 +3、p66 +4、p82 +4、p215 +1），,  另有若干条 BOT 立即消行、用户选择暂不消（为后续 T-Spin/攻击留结构）；,- 典型 T-Spin 序列：p179/180 保住第 7 列 T1/pit 槽、p196-199 保住第 5 列 T1/pit 槽，next 里 T 逐块靠近。,,### 已做实验（全部不采纳）,,1. **全局 T 槽奖励**（W_TSLOT/W_TSLOT_PIT，100~800）——vs-CC 明显变差：,   平均存活 150→94（ts100）/90（ts300）/80（ts800）；训练环境也混有退化；,2. **只奖励保住已有槽**（preservation-only，keep100/300）——vs-CC 4 seeds 平均存活 64/60（base150），,   仅 seed1 赢 1 局；同样不能上线；,3. **提高 HOLD_PENALTY**（20/40/80）——全部更差（平均存活 75/122/…，攻击也下降）；,   说明「BOT 换牌多」不是简单加 hold 罚能修的。,,### 结论,,- 纠错里的 T-Spin 意图是**跨 1~3 块的目标**（搭槽→T 到手→旋转进槽→B2B/攻击）；,  当前简单 BOT 是 2~3 层 beam + 静态评估，没有「T 槽目标/持 T 等待/TSD 路线」表示，,  靠加权静态槽数会为了槽牺牲当前生存，**不能再用调权重硬修**；,- 正确方向：在候选层加入 **T-Spin 路线生成**（TSD/TSF，含 hold/next T 的前瞻），,  用「搭槽后 T 在 1~2 块内」作为有期限的目标，而不是永久奖励槽；,- 纠错数据可转成**偏好对**（before→botAfter vs userAfter）做行为克隆/重排训练，但 59 条太少，,  需要继续积累（尤其记录 T-Spin 槽和后续 1~3 块）。,,### 工作区状态,,- `src/shared/ai-a-simple.js` 里有未提交的 T 槽实验代码（W_TSLOT/W_TSLOT_PIT 默认 0），**行为与生产 depth3 一致**；,- 本次没有提交 BOT 行为改动；只更新本交接文档；,- 纠错数据/基准原始文件在 `_debug/bot-opt/bench-tslot*.jsonl`、`bench-corr-hold.jsonl`。,## 12. T-Spin 路线生成尝试（2026-12-04 夜）,,按用户纠错方向实现了三档实验（都默认 0，行为不变）：,,- 全局 T 槽奖励（W_TSLOT/PIT）：vs-CC 4~6 seeds 平均存活 150→94/90/80；,- 仅保槽（preservation-only，next3 内的 T）：平均存活 64/60，只赢 1 局；,- **有限期限版本**：T 在 next[0] 才给搭槽价值 + 实际 T-Spin 消除奖励（W_TSPIN_EXEC=300）：,  vs-CC 4 seeds 平均存活 **88.5 / 64.3 / 70**（base150.3），全部更差。,,结论：,,- 不是 T 槽价值方向错误，而是**静态评估项无法表达「搭槽 → T 到达 → 旋转进槽 → B2B」的多步计划**；,  任何提前给槽/给 T-Spin 奖励都会让 BOT 在没有完整路线/生存约束时提前投资，直接掉生存；,- 正确实现需要**路线级 T-Spin 计划器**：,  1) 生成 TSD/TSF 的完整旋转进槽路径（含 hold/next T 的前瞻）；,  2) 目标价值按「T 还有几块到达」折现，并在槽被破坏/高度失控时撤销目标；,  3) 执行前用生存/垃圾压力约束做 gate，避免为了 T-Spin 放弃当下必消行；,  4) 用纠错数据 p149/179/180/196-199 做正样本，用 vs-CC 做否决条件。,,当前生产 BOT 仍是 depth3；T-Spin 实验代码未启用，未提交行为改动。