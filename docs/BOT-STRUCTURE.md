# BOT 结构

> DeepSeek-Quad 的现状总结（策略/权重/实测/局限）见 [DEEPSEEK-QUAD.md](DEEPSEEK-QUAD.md)。与维护指南

> 2026-12-02 重整。本文是 BOT 代码的「地图」：改之前先看这里，别再从 6000 行里翻。
> 所有数字以当前源码为准；改完请同步更新本页。

## 一、一句话架构

- **经典规划器**：`src/shared/bot/` 下 16 个模块，按 `manifest.json` 顺序拼接成一段源码，
  构建时注入页面 `/*#BOT-BEGIN*/…/*#BOT-END*/`，由 Web Worker 整段 eval（也可主线程同步跑）。
  入口 `botPlanActions(state) → 动作数组`。
- **对战 BOT / DeepSeek-Quad**：`src/shared/deepseek-quad.js`（“一井四消” + 堆叠 beam），
  玩家页「对战 BOT」与实验室 AI-A 默认用它；入口 `aiASimplePlan(state)`（历史 API 名）。
- **可导入 BOT 文件**：`bots/*.js`，由 `tools/gen-bots.mjs` 从上面两个真源生成，
  用 `MatchBot.install({name, next})` 注册，可导入实验室/玩家页。

三条路径共用引擎全局（`TOT/COLS/BUF/TYPES/SHAPES/occupied/kickTable/attackLines/

sfxComboAttack/stackHeight/versusMode/atkTotal/vsStats`），改引擎几何/攻击规则时会同时影响它们。

## 二、BOT 种类与策略（2026-12-03 合并后）

> 合并原则：**对战只留一个 BOT**；单人、挖掘、Nuke 是模式专用策略；Cold Clear 是外部对手，导入 BOT 走 MatchBot 接口。

### 2.1 现在只有三种 BOT + 一种外部对手

| 种类 | 用在哪 | 实现 | 搜索 |
|---|---|---|---|
| **对战 BOT** | 玩家页对手「对战 BOT」、实验室 AI-A（对局）、实验室右侧「对战 BOT（镜像）」 | `src/shared/deepseek-quad.js`（一井四消） | 根层 BFS 枚举所有可达**软降/横移/旋转落点**（含 tuck）；堆叠 beam（STACK_DEPTH=4 / STACK_BEAM=8 / 每个节点硬降枚举）；DIG 时 7 块挖掘 beam |
| **单人（6-3 堆叠）BOT** | 实验室「单人（6-3 堆叠）」勾选时 | 经典规划器 `botPlanActions` 通用路径（井列优先级 6-3 最前，历史基线 83/96） | 经典深搜：候选评估 + `botSequencePlan`（4 手）+ deep plan；sync / Worker |
| **挖掘 BOT** | 挖掘挑战页「让 BOT 试做 / 深度评估」 | `src/pages/dig/dig.js` 专用 beam search | 按「最少用块数」搜索（beam 220，**硬降+旋转踢墙/180° 落点模型**，确定性展开预算 maxExpands，失败回退反噬预设并标注） |
| **Nuke（模式）** | 实验室实验/调试里的 Nuke 勾选（攻击直返自己） | 对战 BOT 在 Nuke 盘面下打；反噬评分保留在经典规划器里（Nuke/挖掘兜底内部使用） | 同对战 BOT |
| **Cold Clear** | 玩家页/实验室对手选项 | 外部 wasm 引擎（MPL-2.0） | 引擎自带搜索 |

### 2.2 对战 BOT（唯一对战策略，`deepseek-quad.js`）

- **一井四消**：留 1 列宽、4 行深空井，I 竖放四消（4 攻 + B2B 1 行）；垃圾波缺口列天然当井；
- **两个模式自动切换**：ATTACK（维护井/铺底 4 行攒四消）、DIG（有被埋洞/高堆 → 填洞消行降压）；
  PANIC 模式已删除：纯消行可能反而挖不开洞，高堆统一交给 DIG 评估；
- **搜索**：从生成位 BFS，动作含 left/right/cw/ccw/soft，枚举**所有可达静止落点**；
  因此软降后横移钻进屋檐/凹槽的落点（纯硬降 ghost 到不了的）也在候选里 ——
  回归测试见 `tests/soft-landing.test.mjs`（屋檐下 2×2 洞，O 块 tuck 计划含 soft）；
- **HOLD-I 两步前瞻**：当前 I 存 HOLD 时，除 immediate 分外还检查「换出来的块落点 → 下一块换回 I 能否立即四消」，能则加固定奖励（避免只选 immediate 最平的一手，见 `tests/hold-i-quad.test.mjs` 的截图局面）；
- **T-Spin 策略**：TSD/TST 优先；TSS/Mini 不直接排除，但「新造洞/增加覆盖/占井列」的 TSS 重罚 400，干净的 TSS 照常可用；
- **评估**：攻击、洞/覆盖、四消进度、B2B 保护、待受垃圾消行奖励、HOLD 存 I；
  当前默认（2026-12-06）：`W_HOLE=20`、`W_COVER=2`（**cover 口径 = 每列最上方洞埋深，截断 6**，
  `COVER_TOPMOST=1`；旧口径「每个洞埋深求和」可设 0 回退）、`W_DEAD_H=30`、`W_HIGH_RISK=200`、
  `W_OCC_WELL=1000`、`W_HOLD_I_QUAD=50`、`W_GARBAGE_CANCEL=1`（按消行攻击奖励）、`W_DIG_COST=0`。
  地形补充项（实测无收益，默认关）：`W_COVER_SQ`（每列封埋深度封顶 6 的平方和）、`W_BURN`（带洞行数）、
  `W_GAP_SEAL`（新增封堵垃圾缺口罚分）；调研与 A/B 见 `docs/STATUS.md` 2026-12-06「地形评估专项」。
- **顶出安全（2026-12-05，默认生效）**：候选不再按「全局 `maxH >= MAX_H`」硬过滤（以前抬到 19~21 后会把
  所有候选过滤空 → `fallbackPlan()=["hard"]` 盲落，用户看到的高地形「降智」）；`MAX_H` 只做 `scoreBoard` 软惩罚。
  每个候选都会模拟「这一手 0 消行 → 吃下最老一波垃圾 → 下一块出块前抬起」后标准生成位还能不能放下下一块
  （`canSpawnAfterLift` / `spawnSafetyPenalty`；BOT 侧没有 Clutch），会顶出的落点重罚 `SPAWN_SAFE_PENALTY`。
  离线数据：std 300 块上限存活 214.0→231.5（+8.2%），heavy 86.4→88.4（+2.3%），攻击/100 约 -1%；
  根因与 A/B 见 `_debug/bot-opt/lead-a-report.md`、`lead-b-report.md`。
- 不再有单人分支（单人走下面的 6-3），也不再分「简单 BOT / 综合 BOT / 经典对战 / 纯净模式」入口；
- **垃圾压力安全兜底（2026-12-05）**：有垃圾待受时改走旧 `beamSearch`（`STACK_OLD_FALLBACK=1`）。
  堆叠 beam 在无压力时更会堆四消，但早期吃 4 行垃圾后容易把形状带坏；旧 beam 在种子 7/8 这种局能先把四消垫好。
  p50 从 ~36ms 升到 ~60ms（只在有垃圾时），250 块上限评分反而更高。可用 MIN/MAX/BIG_H 三个实验门控做细分。
- **挖掘救援（2026-12-05 改为无时间预算）**：DIG 模式下若评估「卡死」（高堆且消不到行、也减不了洞），
  会跑和挖掘挑战同款的 beam 搜索找「当前块」的挖洞动作（仅当有垃圾/盘面有 G 时；无垃圾压力不启用，避免越挖越高）。
  搜索边界 = 页面上可见的信息：当前块 + HOLD + 5 NEXT（最多 7 块），用完或挖通为止；**不再有「挖掘思考 ms」预算**，
  同局面完全确定。beam 宽度固定 8（DIG_BEAM）。实验室页的「挖掘思考」输入已删除。

### 2.3 单人（6-3 堆叠）BOT（经典规划器）

- 实验室「单人（6-3 堆叠）」勾选后生效：`state.vs=false`，经典规划器走通用路径：
  目标状态机（well/dig/stack）+ 井列优先级（6-3 井位最优先）+ 序列深搜；
- 经典规划器仍保留在 `src/shared/bot/`，除单人外只给 **Nuke 反噬评分** 与 **挖掘兜底** 内部使用；
  旧「综合 Portfolio / [VS] 对战预设 / 纯净模式」不再作为 BOT 入口（代码暂留作历史回归，不参与 UI）。

### 2.4 Nuke / 挖掘 / 导入 / Cold Clear

- **Nuke**：实验室「实验 / 调试 → Nuke」勾选，攻击直接变自己的垃圾；BOT 用对战 BOT 在 Nuke 盘面下打；
- **挖掘**：上述专用 beam search，与对战 BOT 无关；
- **导入 BOT**：MatchBot.install({name,next}) 任意实现，优先级最高（覆盖对战 BOT）；`bots/` 下是官方导出；
- **Cold Clear**：玩家页「对手 AI → Cold Clear（默认）」/ 实验室对手选 CC；是对手引擎，不算 BOT 种类。

### 2.5 页面入口对照

| 页面 | 入口 | 现在效果 |
|---|---|---|
| 玩家页 | 设置 → 对手 AI | Cold Clear（默认）/ **对战 BOT**（原「内置 AI」「综合 BOT」合并） |
| 玩家页 | 规划：异步 | 对战 BOT 使用同步规划（Worker 里只有经典规划器，旧路径不再使用）；导入 BOT 仍同步 |
| 实验室 | AI-A | **对战 BOT**（不再有简单/综合勾选）；落点预览=当前块实线 + 后续 2 块虚线预测（用同一套简单 BOT 评估；更新/放置后 100ms 节流；单步冻结时也预规划并刷新） |
| 实验室 | 单人（6-3 堆叠） | 切换为**单人 6-3 BOT**（经典规划器） |
| 实验室 | 实验 / 调试 | Nuke / 单步 / 同序列 / **垃圾训练**（单人固定波次，不依赖对手/CC）/ 导入导出；Backfire 勾选已移除（引擎 hash 能力保留） |
| 实验室 | 右侧对手 AI | 对战 BOT（镜像）/ Cold Clear |
| 挖掘挑战 | 让 BOT 试做 | 挖掘 BOT（专用 beam，失败回退反噬预设） |

### 2.6 实测强度（2026-12-03）

| 策略 | 攻击/块 | 平均存活块数 | 对 CC 造成垃圾/局 | 对 CC 战绩 |
|---|---|---|---|---|
| 对战 BOT（W_HOLE=48） | **0.40** | ~142（6 seeds×500） | ~25 | 0/6（仍未赢 CC） |
| 单人 6-3（经典，历史基线） | — | 200 块存活 83/96 ≈86.5% | — | — |

> 对战 BOT 的下一步优化优先级：TSD 槽构造 > 垃圾波多列埋洞 > 自适应搜索深度；
> 6-3 单人搜索目前仍是经典硬降候选枚举（软降点只在 BOT 搜索里验证支持），需要时可再接入。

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
node tools/gen-bots.mjs          # 生成 bots/AI-A-经典BOT.js、bots/DeepSeek-Quad.js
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
