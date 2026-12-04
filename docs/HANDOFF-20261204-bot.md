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
