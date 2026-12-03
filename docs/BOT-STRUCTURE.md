# BOT 结构与维护指南

> 2026-12-02 重整。本文是 BOT 代码的「地图」：改之前先看这里，别再从 6000 行里翻。
> 所有数字以当前源码为准；改完请同步更新本页。

## 一、一句话架构

- **经典规划器**：`src/shared/bot/` 下 16 个模块，按 `manifest.json` 顺序拼接成一段源码，
  构建时注入页面 `/*#BOT-BEGIN*/…/*#BOT-END*/`，由 Web Worker 整段 eval（也可主线程同步跑）。
  入口 `botPlanActions(state) → 动作数组`。
- **简单 BOT**：`src/shared/ai-a-simple.js`（“一井四消”，约 500 行、零全局开关），
  实验室页 AI-A 默认用它；入口 `aiASimplePlan(state)`。
- **可导入 BOT 文件**：`bots/*.js`，由 `tools/gen-bots.mjs` 从上面两个真源生成，
  用 `MatchBot.install({name, next})` 注册，可导入实验室/玩家页。

三条路径共用引擎全局（`TOT/COLS/BUF/TYPES/SHAPES/occupied/kickTable/attackLines/

sfxComboAttack/stackHeight/versusMode/atkTotal/vsStats`），改引擎几何/攻击规则时会同时影响它们。

## 二、策略总览（现在 BOT 有哪些打法）

> 一句话：**经典规划器**走「预设 + 目标状态机 + 深搜」，**简单 BOT** 走「一井四消 + 三模式 + 浅层 beam」，
> **挖掘 BOT** 走「按块数最少 beam 搜索 + Backfire 兜底」；Cold Clear 是外部引擎，导入 BOT 可任意实现。

### 2.1 经典规划器（玩家页内置 AI / 实验室回退 / 挖掘 BOT 兜底）

入口 `botPlanActions(state)` 的优先级（从上到下，命中即返回）：

1. **综合 Portfolio**（仅 `state.portfolio`，实验室「综合 BOT」/ 玩家页「综合 BOT（实验）」）：
   同一局面分别跑 通用 / Backfire / VS 三套预设 + 一个显式 hold 候选，统一评分（洞/高度/垃圾/攻击）取最好的一手，
   再用选中的预设重规划一次。
2. **反噬 Backfire / Nuke**（`state.backfire`，含挖掘页兜底）：`botBackfirePlan2`
   - BF2 基础专用评分：垃圾波识别、挖波/剥 cover、填缺口、安全四消、单消降压、高堆安全等；
   - BF3 自适应相位：**trap**（高堆/洞多/被埋波）启用自伤攻击风险、四消消前行高、高压自救、被埋波剥 cover/禁加高；
     **creep**（中高堆+垃圾多）切陡高度权重；**safe**（低堆）可选火力奖励（默认关）；
   - BF4 相位滞回 + cover 分带（高 cover 用更激进的 A3/A4 权重；滞回默认关）；
   - BFI cover 三档（中/高/超）+ 危险条件加码 + 相位组合；
   - BFK 换牌支线：枚举 hold 后那块的所有落点，得分超过直接落 best 一个 margin 才换。
3. **对战 [VS]**（`state.vs && !state.backfire`）：`botVsPlan` = 复用 BF2 评分但 `vs=true`：
   关掉「自伤攻击风险 / 高堆四消自伤罚」，加大挖波/剥 cover/填缺口权重，加堆高软上限罚，A3 自救/A4 被埋处理常开；
   同样有 2 层前瞻 + BFK 换牌。玩家页「内置 AI」用的就是这套。
4. **通用主策略**（其他情况）：目标状态机 `well`（建井攒四消）/ `dig`（挖洞降压）/ `stack`（四消后整理），
   包含防多井、I-only 干旱换井、预判井底、井废填井等；在此之前有若干**短路径硬优先**：
   AI-A 最高攻击优先 → 全消硬优先 → 预判四消（手上 I 且井口就绪）→ T-Spin 路线（T 到手 atk≥阈值，含 hold T / TSD 换序）
   → hold I 保护/反向取 I；之后是搜索：
   - 默认：`botSequencePlan`（当前块 + 4 手 + hold 支线序列深搜，随时深度）→ `botDeepPlan`（当+5 块 beam8）→ 候选选点兜底；
   - 可选：`BOT_SEARCH_MODE=1` beam 搜索、`=2` Cold Clear 式 DAG 搜索（实验，默认 0=序列深搜）；
   - 兜底：井填充、紧急落点（dig/高堆 panic）。
5. **纯净模式**（`BOT_CLEAN`，AI-A 实验，默认关）：跳过全部手写特例，只用「候选 + CC 式评估 + 序列深搜」；
   `BOT_CC_EVAL` 可单独把评估换成 CC 式（默认关）。

### 2.2 简单 BOT（实验室 AI-A 默认，`src/shared/ai-a-simple.js`）

- **一井四消**：留 1 列宽、4 行深的空井，I 竖放四消（4 攻 + B2B 1 行），其余列铺平；垃圾波缺口列天然当井。
- 三个模式按盘面自动切换：**ATTACK**（无被埋洞，维护井/铺底 4 行攒四消）、
  **DIG**（有被埋洞/高堆，优先填洞消行降压）、**PANIC**（maxH≥17，只考虑能消行的一手）。
- 搜索：BFS 枚举可达落点（含踢墙、T 末步旋转保 T-Spin）→ 当前块 + HOLD 分支 → beam；
  对局 2 层 beam8/expand24，单人 3 层 beam16/expand40 且更早 PANIC。
- 评分：攻击、洞/覆盖、四消进度（底部连续只缺井列行数 + 底部 4 行填充）、
  B2B 保护（1~3 行重罚）、待受垃圾时消行额外奖励、HOLD 存 I；2026-12-03 起对局模式洞罚 72→48（单人保持 72）。

### 2.3 挖掘挑战 BOT（`src/pages/dig/dig.js`）

- **挖掘专用 beam search**：按「最少用块数」搜（beam 320，单次上限 18 块），成功即用；
- 搜索失败回退 **Backfire 预设**（`botPreviewNextPlace(..., {backfire:true})`）；
- 另有「BOT 深度评估」批量试做：按题面深度升序跑 BOT，统计解开数与用块数。

### 2.4 外部引擎 / 导入 / 页面选项

| 入口 | 可选策略 |
|---|---|
| 玩家页对手 AI（`#botOppSel`） | Cold Clear（默认，wasm）/ 内置 AI（经典规划器）/ 综合 BOT（实验） |
| 实验室 AI-A | 简单攻击 BOT（默认）/ 取消勾选回经典规划器 + 可选「综合 BOT」 |
| 实验室右侧对手（`#labOppSel`） | 原基准（经典规划器）/ Cold Clear |
| 实验室实验模式 | Backfire（队列语义）/ Nuke（直返）/ 单人（AI_SOLO）/ 同序列 / 单步 / 异步 |
| 导入 BOT | `MatchBot.install({name,next})`，任意实现；`bots/` 下是官方导出 |
| Cold Clear | 外部引擎（MPL-2.0），玩家页默认对手 / 实验室可选 |

### 2.5 实测强度（2026-12-03，固定种子 vs Cold Clear minNodes=2000）

| 策略 | 攻击/块 | 平均存活块数 | 对 CC 造成垃圾/局 | 对 CC 战绩 |
|---|---|---|---|---|
| 简单 BOT（旧，W_HOLE=72） | 0.369 | 106.8 | 18.3 | 0/6 |
| 简单 BOT（今，W_HOLE=48） | **0.401** | **142.0** | **25.3** | 0/6 |
| 经典规划器 [VS] 预设 | 0.148 | 47.8 | 3.8 | 0/6 |

> 简单 BOT 仍打不赢 CC；下一阶段优先级：TSD 槽构造 > 垃圾波多列埋洞处理 > 自适应搜索深度。
> 细节与实验记录见 [docs/bot-opt-20261203.md](bot-opt-20261203.md)。

---

## 三、文件地图

```
src/shared/bot/
  manifest.json        拼接顺序 + 每块职责（构建/模拟器/导出都用它）
  00-core.js           规划器全局状态、CC 权重、洞/井/垃圾统计
  10-geometry.js       形状格缓存、预计算表、fits/dropY、botSurfaceRows
  20-tspin-predict.js  I 四消潜力、T 槽目标、TSD 预规划
  30-simulate.js       botSimulate：单块模拟（最热函数，改它一定跑 golden）
  31-eval.js           CC 式评分 + botBoardScore 手写评分 + flex/clean 特征
  34-candidates.js     落点候选生成 + 过滤 + 根层候选
  40-flags-hold-lookahead.js  Hold/前瞻/学习评分/井带填充 的开关与工具
  41-flags-backfire-vs.js     BF2/BF3/BF4/BFI/BFK 反噬 + [VS] 对战 的开关块
  42-plan-primitives.js       搜索队列、井带失效、四消/全消/最高攻击等基础计划
  50-sequence-beam.js         序列深搜（botSequencePlan）+ beam 搜索
  35-ts-exec-routes.js        可达集/落地模拟/应急、T-Spin 计划与路线搜索
  75-backfire-plan.js         反噬专用评分与规划（botBackfirePlan2）
  80-vs-plan.js               对战专用规划（botVsPlan）
  85-inner-plan.js            主规划流程 botPlanActionsInner（井/挖掘目标状态机）
  90-entry.js                 对外入口 botPlanActions + 预规划缓存
```

`manifest.json` 的 `items` 顺序 = 拼接顺序（不能随意换：顶层 `let` 初始化有先后依赖）。
每个模块文件头都写了职责和「源文件原行号」，方便对照历史记录。

测试/模拟工具（`tools/sim/`）：

| 文件 | 用途 |
|---|---|
| `sandbox.mjs` | vm 沙箱：从 engine.js 切出规划器依赖 + 拼接 src/shared/bot/ 原文；与页面 Worker 环境同款 |
| `lib.mjs` | 对战核心（同序列 7-bag / 0G / 攻击 / 垃圾波 / 抵消）+ 规划器适配（current/simple/portfolio/oldbot/cc/script） |
| `lab-sim.mjs` | 单人对局模拟，复刻实验室页 AI-A 全流程（6 种子 × 200 块约 14s） |
| `vs-sim.mjs` | 双人/单人对战模拟（可 A/B 两个规划器） |
| `planner-sim.mjs` | 规划器冒烟：秒级抓语法错误 / TDZ / ReferenceError |
| `probes/` | 构建同步检查、页面内联规划器提取、依赖扫描 |

## 四、拼接 / Worker / 开关同步

1. **拼接**：`tools/lib/bot-bundle.mjs` 的 `loadBotBundle()` 按 manifest 读模块并 `join("")`；
   构建（`tools/build.mjs`）、模拟器、测试、导出全部走这一个入口。
2. **注入**：构建把拼接结果塞进引擎的 `BOT-BEGIN…BOT-END`；开发版页面里这段保持内联
   （Worker 靠 `botRegionSource()` 读页面脚本原文再 eval），引擎其余部分外链成 `_dev/script-1a/1b.js`。
3. **开关同步**：Worker 是独立作用域，页面改的 `BOT_*` 开关要序列化进去。
   - 引擎里的 `BOT_FLAG_NAMES` **由构建自动生成**：扫描规划器源码里「初始值是数字/true/false」的
     顶层 `BOT_*` 声明（当前约 289 个），不再手工维护（旧手写清单 134 个，长期与真实开关对不上）；
   - `botFlagSnapshot()` 只序列化 number/boolean，页面改异步/同步行为一致；
   - 新增开关：只要在模块里写 `let BOT_XXX = 默认值;` 就会自动进 Worker 快照，无需改引擎。
4. **规划器全局状态**（`botWellCol/botGoal/botGoalQuads/...`）由调用方在每次规划前后读写；
   页面同步路径、Worker 驱动（引擎内 `W_planOnce`）、离线沙箱（`tools/sim/sandbox.mjs` 的 DRIVER）、
   导出文件的 driver 是同一套映射 —— 改一处时另外两处要同步（测试会抓出来）。

## 五、测试与验证（改 BOT 必跑）

```bash
node tests/run.mjs            # fast ~10s：语法 + bots 导出 + 单人/对战/简单 BOT golden
node tests/run.mjs --standard # ~50s：+ 反噬预设 / 综合预设（更长的固定种子）
node tests/run.mjs --full     # ~70s：+ --share 构建 + 真实浏览器冒烟（Worker/对局推进）
node tests/run.mjs --update   # 行为确实要变时更新 golden（只更新跑到的套件）
```

golden 的口径：
- 固定种子、固定参数；**逐块**记录落点/动作计划/消行/B2B/combo/井与目标状态 + 盘面哈希；
- 剔除计时字段；所以「重构/等价改写」必须逐块一致，任何行为漂移会指出第一处差异（`tests/.artifacts/` 存实际输出）；
- 行为改动请同时更新 `docs/STATUS.md` 说明原因，别偷偷 `--update`。

单看某一路径：`node tools/sim/lab-sim.mjs --seeds=1 --n=200 --json --trace`；
对战：`node tools/sim/vs-sim.mjs --a=current --b=cc --seeds=1-4 --json`；
性能：`PROFILE_FNS=1 node tools/sim/planner-sim.mjs 200 1`（`_debug/opt/perf` 的旧基准已归档）。

## 六、代码体检 / 死代码口径

```bash
node tools/audit-bot.mjs          # 模块概况 + 死函数 + 开关统计 + legacy 段
node tools/audit-bot.mjs --json   # 机器可读
node tools/audit-bot.mjs --refs=BOT_XXX  # 看某开关全部出现位置
```

当前状态（2026-12-02）：108 个顶层函数**全部**从外部入口可达；307 个 `BOT_*` 里 0 个「只声明不读」；
291 个「只读从不赋值」——它们不是死代码，是调参/实验旋钮（页面/hash/离线 `--set` 可改）。
**删除开关的正确姿势**：确认全文件无读取 → 删声明；若还有分支读取，必须把分支一起删（常量折叠），
然后跑 golden 证明行为不变。单个实验层（如某代反噬修法）整体废弃时，删「开关声明 + 该分支」，
不要只删声明留下 `if(undefined)`。

历史清理记录：
- 删除 legacy「目标轮廓 + 井位打法」整段（`USE_PROFILE_WELL=false`，170 行 / 11 函数）；
- 删除从未被调用的 `botTSDTargetPickRelaxed`、`botBuildTSpinPlan`；
- 删除只声明不读的 6 个开关；删除 `src/shared/*.vs-bak` 陈旧备份；
- 归档 `_debug/` 历史产物（见 `_debug/README.md`）。

## 七、导出 / 导入（BOT 文件）

```bash
node tools/gen-bots.mjs          # 生成 bots/AI-A-经典BOT.js、bots/AI-A-简单BOT.js
node tools/gen-bots.mjs --check  # CI/测试：校验 bots/ 是否与源码一致
```

- 生成的文件**自包含**：整段规划器源码 + 引擎依赖检查 + 基因默认值 + 状态驱动 + `MatchBot.install`；
- 实验室页的「导出」按钮也改为导出同样结构的**可移植**文件（用页面内联的规划器原文 + 同一套 driver）；
- 旧版 `bots/AI-A-BOT.js` / `AI-A-BOT-dig.js` 是手工 stale 快照（100KB×2），已移到
  `_debug/archive/bots/`；`tools/sim` 的 `oldbot` 适配器默认读归档文件（历史对照用）；
- 改规划器后如果要把新行为分享出去：`node tools/gen-bots.mjs` + 提交 `bots/` 变更（测试会校验）。

## 八、常见坑

1. **拼接顺序不能乱**：模块里的顶层 `let` 有初始化先后依赖（如 `BOT_CC_WEIGHT` 被后面的函数读取）。
   新增模块时在 manifest 里插到合适位置，并跑 golden。
2. **Worker vs 页面同步路径**：页面能改但快照里没有的开关，会让异步/同步行为不一致（历史 bug 重灾区）。
   现在快照自动生成，但「页面改开关的代码」仍要确认在 `BOT_FLAG_NAMES` 里（`audit-bot --json` 可对比）。
3. **改 `botSimulate` / `botBoardScore` / `botCandidates`** 是最容易影响行为的三个热点，必须跑标准套件；
   只改注释/拆分函数可以只跑 fast。
4. **不要手工改 `bots/*.js` 或 `src/pages/*/_dev/*`**：前者由 gen-bots 生成，后者由 build 生成。
5. **改引擎的 `BOT-BEGIN` 区附近**：Worker 源码是「引擎纯函数 + 规划器整段 + 驱动」拼的，
   新增引擎函数给规划器用时，要同时加进 Worker 的 `extra` 列表（`botBuildWorkerSource`）。

## 九、参考

- 调优历史 / 当前参数与真实水平：`docs/STATUS.md`（末尾是最新记录）
- 单人对局模拟器细节：`docs/lab-sim.md`（历史文档，路径已迁到 `tools/sim/`）
- 本次重构的审计报告：`_debug/bot-refactor/`
  - `qwen-test-audit.md` / `qwen-tests-review.md`：Qwen 的测试体系审计与快速套件复核（建议已采纳）
  - `glm-audit.md` / `glm-deadcode.json` / `glm-legacy-review.md`：GLM 的终版审计（**独立验证拼接束与
    dist 注入源逐字节一致**、BOT_* 全部有声明、legacy 段 0 悬空；并指出 seed.js 失效键与 manifest 行号字段问题，均已修）
  - `my-module-split.json`：机械拆分方案与 sha256 对照
