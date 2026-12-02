# AI-A 挖掘 / 行为目标状态机审计报告

- 项目：方块狂潮 · AI对打实验室（AI-A = 规划器 `src/shared/bot-planner.js`）
- 审计快照：`_debug/dig-audit/planner-snapshot.js`，sha256 `7f01ff8686874f1834fe06c940d20bb78687a50b8baed06bb2caef7d3bda2e51`（= 审计时 `src/shared/bot-planner.js` 的内容，见 `_debug/dig-audit/planner-snapshot.sha256`；行号均以此快照为准，之后 lead 再改代码行号会偏移）
- 引擎快照：`src/shared/engine.js` sha256 前缀 `45bbb4858dd85b57`（审计时版本）
- 复跑：`node _debug/dig-audit.mjs`（分析 + 片段 + 回归用例，约 40s，数据复用 `_debug/dig-audit/sim-*.json`）
- 只读约束：本次审计**没有修改** `src/**`、`dist/**`、`AI对打实验室.html`；产出全部在本报告的写权限范围内（`_debug/dig-audit.mjs`、`_debug/dig-audit/`、本文件）。

> ⚠ 审计过程中 lead 正在改 `bot-planner.js`。本快照已包含 lead 的两处相关改动：
> `botRelaxHole / BOT_RELAX_FALLBACK`（无干净落点时放宽井列/普通消行的二次枚举，1709-1727、2354、2357）
> 和 `BOT_NO_ORD_HARD` 放宽（1617-1655）。**下面的根因都是这些改动之后仍然存在的**。

---

## 0. 结论摘要

用户报告的两类现象都能稳定复现，且不是同一个根因：

1. **dig 模式没有"挖"的动作计划，只有一个单手评分项。** dig 时只是把 `botWellCol` 置 `-1`（3285），落点仍由普通候选/序列搜索/兜底链决定；`digProgress` 只奖励「洞上覆盖总数这一手变少」（1268-1275），而"把压住洞的那一行一行填满"这种需要 2~4 手的中间步骤没有任何进度奖励（`BOT_DIG_FILL_W` 只覆盖 cover<=2 的浅洞，699-719；`BOT_DIG_HEIGHT_W` 默认 0，2298）。结果 dig 期反而选埋洞落点/退化成 `["hard"]`：
   - 离线 4 种子 × 400 块：dig 手 502 条，其中 **30 手让 cover/coverSum 增加**（6%），**18 手明明有「不增加 coverSum」的候选却仍选埋洞**（`audit-out.json`）；
   - 真实对局 `_debug/seed42-sync.json`：dig 手 9 条，**5 条 coverSum 增加**；#121/#122 连续两手把 holes 从 1 干到 4、7，coverSum 1→5→8（这两手都消了行，但先造了洞）。
2. **高堆时没有"应急下行/放弃井"目标，dig 也没有无进度退出。**
   - `BOT_WELL_MAXH = 13`（2292）只在 `botBoardScore` 里关掉井奖励（wellMode/valleyMode），**不改变 `botGoal`**，也不解除 `BOT_WELL_HARD`（584-587）、`botProtectWell`（3290-3299）、`BOT_I_WELL_QUAD_ONLY`（1688-1700）；`BOT_TOP_W` 默认 0（1874）。→ maxH 13~24 期间仍按 well/stack 打 14~27 块（例：seed6 p135..161 27 块 maxH 13→21；seed7 p72..85 14 块 13→18）。
   - dig 的退出条件只有 `holes===0 || goalH<=6`（3254-3256）；`botGoalDigAt/botGoalDigHoles` 只记录、**从未使用**（2327-2328）。→ dig 可以永远持续：seed7 p110..399 共 **290 块都是 dig**（cap 400 时 holes 仍 17、coverSum 34→51），`_debug/probe/bf-diag.json`（真机 backfire-v14）里 dig 连续 30 条记录 h 14→26、holes 5→23 也不退出。
   - dig 进入/退出/冷却互相矛盾，还会**抖动 + 冷却棘轮**：preJudged 入口（3262-3266）不看冷却、无高度门槛；退出（3254-3256）在 `goalH<=8` 立即触发并把 `noDig` 设为 pieces+6（3260）；于是低堆时每两块进出一次 dig，`noDig` 一路 0→130→136→138→140 前移，off-well dig 入口（3267-3268 要求 `pieces>=botGoalNoDigUntil`）被永久锁死。真实对局 seed42-sync #130/#132/#134 就是 3 次"1 块 dig"抖动（下方 F5）。
3. **判据本身的漏洞**（第 4 节逐条）：`wellRimRow`/`holeAboveWellRim` 算了但从未使用（3240-3244、3249）；`topHoleInWell` 用井宽范围而 `preJudged` 用严格等列（3245/3247）；井"相邻列"的洞没有专门通道；`BOT_DIG_OFF_WELL` 的 `goalH>=8` 与 preJudged 退出 `goalH<=8` 是同一阈值；dig 期井列 `-1` 后 `valley/multiWell` 仍把真实井列当"第二口井/深谷"扣分，而填 1 格宽空井顶部又被 `botHoleState` 记成"井深行数个洞"（76-93）并被无洞过滤（1728-1763）→ 候选只剩"埋掉那个浅洞"。
4. 所有结论都有离线可复现的片段与 5 个回归用例；当前快照下用例 **1 PASS / 4 FAIL**（见第 6 节；FAIL 项就是待修目标）。

---

## 1. 数据与分析口径

### 1.1 cover 的定义

`botHoleState(board)`（76-93）对每一列从上往下扫：
- `holes`：空格且同列上方有方块（"洞"的格子数；所有列都算，包括井列）；
- `cover`（本报告简称"最高洞 cover"）：全场**行号最小**（视觉最上）的那个洞，它上方在**同列里**压着的方块数（`filled`）；同一行有多个洞时取 cover 最大者；
- `coverSum`：全场所有洞的 `cover` 之和（把每个洞上方压着的方块数逐洞累加）。
- 「洞上方覆盖增加」在本报告里指：落子（含消行）后 `cover` 或 `coverSum` 比这一手之前大，即把洞埋得更深/把洞压住。

`_debug/dig-audit/sandbox.mjs` 通过把 `engine.js` 的纯计算函数 + `bot-planner.js` 原文放进 vm 加载，直接调用规划器自己的 `botHoleState/botPlanActions/botCandidates`，因此口径与页面完全一致（不另写一份实现）。

### 1.2 数据源

| 数据 | 说明 |
|---|---|
| `_debug/seed42-sync.json` | 真实浏览器对局，219 块，每块一条 rec（board/plan/goal/well）。本报告用「顺序回放」：把记录板面逐块喂给当前规划器，状态机全局按真实页面路径延续；记录 plan 用来重放落子算洞状态。复算 goal 序列与记录的 goal 字段一致（well:198 / stack:12 / dig:9），plan 与记录一致 141/219（AI-A 每局基因 ±30% 随机扰动，不一致属正常） |
| `_debug/probe/bf-diag.json` | 真机 backfire-v14 诊断日志（`goal/well/h/holes/digOn/digOff/noDig`），用于"dig 无进度退出"的直接证据 |
| `_debug/dig-audit/sim-*.json` | 本审计用**当前规划器**离线自对弈生成（seed 4/6/7/42，各 400 块，无垃圾行/对手）。每块记录 board/goal/plan/branch/前后洞状态/实际落点。`--regen` 可重生成；片段/用例会自动重新定位，不写死块号 |

### 1.3 统计口径

- 「dig 手」= 该手规划前或规划后 `botGoal` 为 `dig`（goalOut 为准，goalIn 用于追踪进入/退出）；
- 失败手：这一手执行后 `cover` 或 `coverSum` 增加；
- 「中性候选」= `botCandidates` 根层候选里 `coverSum<=pre && holes<=pre` 的落点（不埋洞、不造洞）。

---

## 2. 失败片段表

来源均为当前快照 + 离线自对弈 4/6/7 号种子或真实 seed42-sync；「局面」= 这一手规划前。

| # | 来源 | 局面 | 当前计划 / 现象 | 根因 |
|---|---|---|---|---|
| F0 | 真实 `seed42-sync` #119-#124 | maxH 9→5，holes 1，well 3 | #121(L)/#122(T) 在 dig 期把 holes 1→4→7、coverSum 1→5→8（#122 还消了 1 行）→ dig 目标反而造洞 | R1/R2 |
| F1 | sim seed6 p173 | goal=dig, maxH 21, holes 8, coverSum 14 | 计划 `["hard"]`（分支 PLAIN）→ coverSum 14→23(+9)、holes 8→11；根层候选里恰有 1 个 `dCoverSum=0` 的中性落点 | R2 |
| F2 | sim seed7 p119 | goal=dig, maxH 19, holes 17, coverSum 34 | 计划 `["hard"]`（SEQ）→ coverSum 34→51(+17)、maxH 19→20；4 个候选里 2 个中性 | R1/R2 |
| F3 | sim seed7 p108 | goal=well, maxH 20, holes 0（**全场第一个洞就是这一手造出来的**） | 计划 `["hard"]`（PLAIN 兜底）→ holes 0→17、coverSum 0→17；下一块立刻进入 dig，从此 290 块没出来 | R2/R5 |
| F4 | sim seed6 p165 | goal=dig, maxH 20, holes 2, coverSum 8 | 计划 `["hard"]`（PLAIN）→ holes 2→8(+6)、coverSum 8→14 | R2 |
| F5 | 真实 `seed42-sync` #130→#134 | 洞在井列、maxH 3-4、noDig=130（冷却中） | preJudged 入口不看冷却 → #130 进 dig；#131 因 `goalH<=8` 退出并把 noDig 130→136；#132 又进、#133 又退（136→138）；#134 再进（→140）。dig 短 run=#130/#132/#134，noDig 0→130→136→138→140 一直前移 | R4 |
| F6 | sim seed7 p106 | goal=well, maxH 16, holes 0 | 计划把 maxH 16→19（把块塞到最高处）；同一手存在「不抬高 maxH」的落点。对照实验：`BOT_TOP_W=2`（默认 0=关）→ 计划变为保持 maxH 16 | R5 |
| F7 | 真机 `bf-diag.json` p19..45 | goal=dig, digOff=true | 连续 30 条诊断记录 h 14→26、holes 5→23，`digOn/digOff` 一直 true、不退出 → dig 期没有"无进度退出" | R3 |

> seed7 p108 的盘面（可见区 20 行，L 那一手之前，maxH=20、holes=0；这一手 L 出生列硬降后出现 17 个洞）：
> ```
> ....JJ....
> ....JJ....
> ....JJ....
> ....JJ....
> ....LL....
> ....LL....
> ....LL....
> ....LL....
> .OO.OO..S.
> .OO.OO..SS
> .LL.OO..SS
> JJL.OO..SS
> JSL.JJ..TS
> JSS.JJ..TT
> LSS.JJ..TZ
> LSS.JJ.IZZ
> LLS.OO.IZT
> OOL.OO.ITT
> OOL.OO.IZT
> OOLLOO.ZZI
> ```

---

## 3. 根因（按影响排序）

### R1. dig 只是评分项，不是"挖掘计划"：没有中间进度奖励

- dig 时执行层不变：`botGoal==="dig"` 只做两件事——`botWellCol = -1`（3285）、跳过「不许普通消行」（1617 的 `botGoal !== "dig"`）。之后仍走同一套 `botCandidates → 序列搜索 → 兜底`。
- 挖掘相关的评分全在 `botBoardScore`：
  - `dig` 项只对**最高洞 cover** 的单手变化计分：变深 `-=3/行`、变浅 `+=8/行`、不变 `-2`（1218-1225）；
  - `clearDig/clearFill/topDig/openHole` 只在一手**消了行**时给（1246-1260 附近）；
  - `buryPen` 只罚最高洞变深（1264）；
  - `digProgress` 只看全场 `coverSum` 单手变化（1268-1275）。
  → 要让洞露出来，正常打法是"连续 2~4 手把压住洞的那几行补满再消"，但补行的手会暂时把 cover/coverSum 抬高（被罚分），且没有任何"这一行还差几格"的进度项。规划只搜 3 手（`BOT_FIXED_DEPTH=3`，序列搜索 3583），中间步骤的回报被罚分淹没，于是更愿意"这一手少亏一点"（把洞再埋一行）或退回兜底硬降。
- 唯一的"补 cover 行"奖励 `BOT_DIG_FILL_W`（699-719）只覆盖 cover<=2 的浅洞；`BOT_DIG_HEIGHT_W`（2298）默认 **0**（挖洞期加高不额外付费）。
- 证据：F1/F2（dig 期计划把 coverSum 抬高，且候选里有不增加的落点）；sim 全量 dig 手 502 条中 30 手埋洞、18 手有中性候选仍埋洞。

### R2. 兜底链对 dig/高堆完全不设防：`["hard"]` 直接出生列硬降

- 候选空/全部不可达时：
  1. `CAND0`：先试换牌，再"无过滤全枚举"按可达性取前 8（3490-3538）；
  2. 普通挑选失败：`pick` 为空 → 井带填井（3613-3619）→ **`return ["hard"]`**（3620）。
- `["hard"]` = 从出生列（x=3）直接硬降，完全不管洞/高度；在 jagged 的高堆场面上，这就是"一手造 6~17 个洞"的来源（F1/F3/F4；真实 log #121/#122 也是 dig 期造洞，只是走了序列搜索）。
- 快照里 lead 已加 `botRelaxHole/BOT_RELAX_FALLBACK`（1709-1727）：只在"一个不新造洞的落点都没有"时**再枚举一次**放宽井列/普通消行，并且要求放宽后能找到干净落点（1723）。但它没有覆盖"放宽后仍没有干净落点"的情况，最后仍是 `["hard"]`；也不区分 dig / 高堆应急。

### R3. dig 没有"超时/无进度退出"（已有变量是死代码）

- 退出条件：`doneDig = botGoalDigOffWell ? (holes===0 || goalH<=6) : (holes===0 || goalH<=8 || !preJudged || preCover===0)`（3254-3256）。
- 进入 dig 时记录的 `botGoalDigAt` / `botGoalDigHoles`（2327-2328）**没有任何读取处**（grep 只有赋值和 wx 回传）——注释写着"超时兜底"，实际没实现。
- 后果：dig 可以无限持续。sim：seed7 p110..399 共 290 块 dig（cap 400 时 holes 17、coverSum 34→51）；seed6 p163..253 共 91 块 dig（coverSum 8→80、holes 2→11、maxH 20→24、254 块顶死）；seed4 p317..381 共 65 块 dig（coverSum 8→35、holes 2→4、顶死）。真机 bf-diag 30 条 dig 记录 h 14→26/holes 5→23 不退出（F7）。
- 死因也印证：4 个离线种子有 3 个在"goal=dig、计划 `["hard"]`、maxH 21-23、holes 4-17"状态下顶死（seed4@382、seed6@254、seed42@145）。

### R4. 进入/退出/冷却互相矛盾 → dig 抖动 + 冷却棘轮，把 off-well dig 永久锁死

- 入口①（洞在井列）：`preJudged && preCover>0`（3262-3266）——**不检查 noDig 冷却、没有高度门槛**，浅洞/低堆也会进 dig。
- 退出（同一状态机分支）：`goalH<=8` 立即退出（3256），并把 `botGoalNoDigUntil = pieces+6`（3260）。
- 入口②（洞在井列外）：要求 `pieces >= botGoalNoDigUntil`（3267-3268）。
- 因此低堆时形成循环：进 dig（①）→ 下一块 goalH<=8 退出（noDig+6）→ 再进（①仍不看 noDig）→ 每两块把 noDig 往前推 6。真实对局 seed42-sync #130-#134 里 `noDig` 依次 0→130→136→138→140（F5），**②永远进不去**，高堆+井外洞时只能一直按 well 打。
- 另外退出条件②里的 `!preJudged` 用的是**每块重新挑选的**井列（3149 先 `botWellColPick`，3285 才置 -1），井列一换就退出 dig——即使没有 goalH<=8 也会抖（`cases-dig-no-thrash.json` 第 2 步复现）。
- 附带：`botGoalDigOffWell` 不进 Worker 状态往返（planner wx 2894-2895 字段列表、engine `W_planOnce` 3009-3041 / wx 3050-3062），Worker 重建/退回同步规划时 dig 模式会丢"off-well"标记，退出判据会切到 preJudged 口径。

### R5. 高堆没有"应急"目标，`BOT_WELL_MAXH` 只关井奖励

- `BOT_WELL_MAXH=13`（2292）只在 `botBoardScore` 的 `wellMode`（1131-1155）与 `valleyMode`（1156-1158）里当条件；**不改 `botGoal`**、不解除 `BOT_WELL_HARD`（584-587，井列只许四消碰）、不解除 `botProtectWell`（3290-3299）、不解除 `BOT_I_WELL_QUAD_ONLY`（1688-1700）。
- `BOT_TOP_W=0`（1874）——顶部陡升惩罚默认关；`agg`（g.agg≈0.4）对 16→20 行的惩罚只有 ~1.6/行，压不过"继续铺井"的收益。
- 后果：maxH 13~24 且 holes=0 时仍连续 14~27 块按 well/stack 打（seed6 p135..161 27 块 13→21、seed42 p59..80 22 块 14→20、seed7 p50..68 19 块 13→20…）；**四个种子的第一个洞全部出现在 maxH 16~20 的高堆 well/stack 期**（seed4 p315、seed6 p161、seed7 p108、seed42 p80），其中 seed7 p108 / seed42 p80 直接是兜底 `["hard"]` 造的（F3 即 seed7 p108：一手 17 洞）。
- 修复方向有现成实验：F6 里 `BOT_TOP_W=2` 能让同一手不再抬高 maxH；`BOT_WELL=0`（等价"高堆放弃井"）能让 I 竖插井列消行（旧快照实验：maxH 16→14、消 2 行）。说明"高堆转应急"是可行且收益明显的。

### R6. dig 时仍有按"建井"口径算的分项与抢先分支

- dig 只把 `botWellCol` 置 -1；但 `valleyPen`（1156-1174）的豁免条件是 `c === botWellCol`、`multiWellPen`（1364-1375）的豁免是 `botIsWellCol(c)`——`-1` 时**所有低列（包括刚刚的真实井列）都被当成"深谷/第二口井"扣分**，等于在推着 BOT 去填那口 1 格宽的井。而 1 格宽空井上方任何跨列落子在 `botHoleState` 里会被记成"井深行数个洞"（76-93），又被 1728-1763 的无洞过滤剔除 → 候选只剩"埋掉井外那个浅洞"（F1 根层只有 1 个候选，就是埋洞）。
- 特殊分支在 dig 模式下仍先于搜索返回：`botHighestAttackPlan`（3344）、`botPerfectClearPlan`（3349）、`botQuadPlan`（3354）。它们按攻击/四消选点，不检查是否埋洞（真实 log #124/#60 的 I 是 ATK_FIRST 打的 3/4 消——不一定坏，但 dig 计划可能根本不是"挖"）。
- `botAbandonWells`（防多井在状态机之前算好，3175-3218）在 dig 置 -1 后没有清理，会继续给"被放弃井"加分（botSimulate 722-730），口径混杂。

---

## 4. 判据逐条审查（第 3150-3300 区域）

| 判据 | 代码 | 问题 |
|---|---|---|
| `topHoleInWell` | 3245 `topCol >= wellCol && topCol < wellCol+wellW` | 用井宽范围；`botWellW` 目前恒 1（engine 3031、页面 340），与下面 `preJudged` 等价；但要做"多格井/相邻列"时不统一 |
| `preJudged` | 3247 `topCol === botWellCol` | **严格等列**：洞在井列相邻列（1 格宽井的"井壁旁"）永远不算预判，只能等 `goalH>=8` 走 off-well；低堆时会一直无视（真实 log #125-#129：maxH 5..7、holes 1，well 5 块） |
| `wellRimRow` | 3240-3244 | 计算了"墙最低列顶面"，但配套的 `holeAboveWellRim`（3249）**从未被使用**（grep 只有定义）。原意"最高洞高于井口就该挖"没接上，等于 dead code |
| `BOT_DIG_OFF_WELL` | 2326 定义、3267-3268 条件 | 需要 `holes>0 && !topHoleInWell && goalH>=8 && pieces>=noDig`：① `goalH>=8` 与 preJudged 退出 `goalH<=8` 同阈值，7~8 行时反复进出；② 只要 `holes===0` 就永远不挖（高堆无洞时没有应急，见 R5）；③ 冷却只挡这里，不挡 preJudged（R4）；④ 不看井是否健康（井深/I 数）——井还健康、有 2 发 I 四消通道时也会切 dig（旧快照 seed7 p174 就是一例：井列 16 深、底 4 行全空，切 dig 后 `botWellCol=-1`，17 个硬降落点里 16 个会新增 2~21 个洞，只剩埋洞这一手） |
| dig 退出 | 3254-3256 | 只看 holes/高度；`botGoalDigAt/DigHoles` 死变量；无"进度"判断（coverSum 增加也继续）；`!preJudged` 用每块重挑的井列，抖动 |
| 冷却 | 3260 | 每次退出都 `=pieces+6`，抖动时会持续前移（R4）；没有上限/没有"进度足够就不冷却" |
| dig 期 `botWellCol=-1` | 3285 | 只影响 well 相关评分/保护，不影响 valley/multiWell（R6）；`botGoalDigOffWell` 不随 wx 往返（R4 附带） |
| 挖掘评分项 | 1218-1275 | 只惩罚"最高洞变深"、只奖励"coverSum 真的降"；非最高洞被埋只罚 10/行（digProgress），远轻于最高洞；没有"补 cover 行"的中间进度（R1） |
| `BOT_DIG_HEIGHT_W` | 2298 默认 0 | dig 期加高不额外付费（F2 里 maxH 19→20） |

---

## 5. 最小修复建议（可直接照做）

> 目标：不改搜索器结构、不加新大模块；每一条都能用 `_debug/dig-audit.mjs` 的片段/用例验证。
> 「验证」列说明改完看哪个片段/用例从 FAIL→PASS。

### FIX-1（R3/R4）dig 生命周期与冷却：用现成的死变量 + 修棘轮
1. 进入 dig 的两个分支（3262-3266、3267-3274）都加 `botGoalDigAt = pieces`（已有）；再新增一个 `botGoalDigCoverSum = hs0w.coverSum`（或复用 `botGoalDigHoles` 旁边加变量），记录进入时的 coverSum。
2. 在 `if(botGoal === "dig")` 的退出判断里加"无进度超时"：
   ```js
   const digStale = (typeof pieces !== "undefined") && (pieces - botGoalDigAt >= 6) &&
                    hs0w.holes >= botGoalDigHoles && hs0w.coverSum >= botGoalDigCoverSum;
   if (doneDig || digStale) { ...exit... }
   ```
   （数字 6 与现有 stack 窗口一致，可调。）
3. preJudged 入口（3262）加与 off-well 一致的冷却判断：`&& (typeof pieces==="undefined" || pieces>=botGoalNoDigUntil)`；并建议加 `preCover>=2`（浅洞 1 行不值得切 dig）。
4. 退出时不再无脑 `botGoalNoDigUntil = pieces+6`：改为
   `botGoalNoDigUntil = Math.max(botGoalNoDigUntil, pieces+6)` **且** 只在 off-well dig（`botGoalDigOffWell`）或本次 dig 确实把 coverSum 降低时设置；preJudged 模式下不设（或设 2 块短冷却）。这样能断掉 R4 的棘轮。
   - 验证：`cases-dig-no-thrash.json` 当前第 2 步 FAIL → 应 PASS；F5 的 noDig 曲线不再一直前移。

### FIX-2（R5）加"高堆应急"目标，并放开三重井列守卫
在状态机最前面（3224 之后、现有 dig 链之前）加：
```js
const wellPanic = goalH >= BOT_WELL_MAXH;   // BOT_WELL_MAXH=13
if (wellPanic && botGoal !== "dig") {
  botGoal = "dig";
  botGoalDigOffWell = (hs0w.holes > 0);      // 高堆无洞也进入"下行"模式
  botGoalDigAt = pieces; botGoalDigHoles = hs0w.holes;
}
```
同时把三处"井列只能四消碰"的守卫加上高堆豁免（有洞时由 dig 的 `botWellCol=-1` 兜底，无洞时靠这里）：
- `botSimulate` 的 `BOT_WELL_HARD`（584-587）：`... && botWellCol >= 0 && cleared < 4 && stackHeight(board) < BOT_WELL_MAXH`
- `botSimulate` 的 `botProtectWell`（577-581）：`botProtectWell && botWellCol >= 0 && cleared < 4 && !isPC && stackHeight(board) < BOT_WELL_MAXH`
- `botCandidates` 的 `BOT_I_WELL_QUAD_ONLY`（1688-1700）：`... && stackHeight(board) < BOT_WELL_MAXH`
并建议把 `BOT_TOP_W`（1874，默认 0=关）或 `BOT_DIG_HEIGHT_W`（2298，默认 0）打开到 2~4 / 10~15，作为"高堆继续加高"的付费项。
- 验证：`cases-highstack-no-more-height.json` 当前 maxH 16→19 FAIL → 应 PASS（F6b 已证明 `BOT_TOP_W=2` 可行）；F3 的"well 期 maxH20 兜底硬降造 17 洞"应不再发生。

### FIX-3（R1）dig 中间进度：把"补 cover 行"纳入奖励
在 `botSimulate` 的 `BOT_DIG_FILL_W` 段（699-719）扩展：对**最高洞**也计算 cover 行（`topRow - cover`），奖励落在该行空格里的格子（可以和浅洞共用，只把 `botShallowHolesCached(board, 2)` 换成"浅洞 + 最高洞"两类），并给"这一行还差几格"的完成度加分；同时把 `BOT_DIG_HEIGHT_W` 默认改非 0（只对 `botGoal==="dig"` 生效，代码 745-748 已有）。
- 注意：不要奖励"先造洞再填"，`newHoleN===0` 条件（1231 附近）要保留。
- 验证：dig 期 coverSum 增加的手数（当前 sim 30/502）应明显下降；F1/F2 应 PASS。

### FIX-4（R2）dig/高堆时给兜底链加"最小伤害"约束
1. 在 SEQ 返回前（3583-3588）和普通 pick 前（3600-3611），如果 `botGoal==="dig"`（或 wellPanic），把"会让 top-hole cover 或 coverSum 增加"的落点降级：优先在候选里找 `coverSum<=pre && holes<=pre` 且可达的落点；找不到才允许 cover 增量最小的落点。
2. 最后 `return ["hard"]`（3620）之前：若 `botGoal==="dig"` 且场上有洞，从 `raw`（3511-3524 已经枚举）里挑一个"可达 + coverSum 增量最小（并列时 maxH 最小）"的落点，不要直接出生列硬降。`raw` 为空才用 `["hard"]`。
3. `CAND0`（3490-3538）已经先试换牌，可再加一条：换牌后若仍没有非埋洞落点，且 hold 里有 I 且井列空着≥4 行 → 直接 `["hold"]` 等 I（比盲降好）。
- 验证：`cases-dig-no-bury.json` 当前 coverSum +9 FAIL → 应 PASS；F1/F3/F4 的 `["hard"]` 造洞应消失。

### FIX-5（R6/判据）口径修补
1. 接上 `holeAboveWellRim`（3249）：可把 off-well dig 入口的 `goalH>=8` 放宽为 `(goalH>=8 || holeAboveWellRim)`；或至少用它做诊断输出。
2. `preJudged` 与 `topHoleInWell` 统一用同一判据；若要支持"井壁相邻的洞"，把 preJudged 改成 `topCol===botWellCol || Math.abs(topCol-botWellCol)===1`（可选，先加用例验证）。
3. dig 期间（`botWellCol<0`）跳过 valley/multiWell 的"第二口井"惩罚（1156-1174、1364-1375 加 `&& botWellCol>=0` 或 `botGoal!=="dig"`），否则会逼 BOT 去填 1 格宽空井。
4. 清空/忽略 `botAbandonWells`：dig 时（3285 之后）`botAbandonWells=[]`。
5. Worker 状态往返补 `botGoalDigOffWell`（engine `W_planOnce` 3033 附近 + wx 3050-3062；planner wx 2894-2895），避免 Worker 重建后 dig 模式丢标记。

### FIX-6（R5 补充，可选）把 `BOT_WELL_MAXH` 的值接到"目标"而不是只接"评分"
若不想新增 `wellPanic` 目标，最低成本版本：在 `botCandidates` 里当 `stackHeight(board)>=BOT_WELL_MAXH` 时把 `BOT_WELL_HARD`/`BOT_I_WELL_QUAD_ONLY` 关掉、并把 `botProtectWell` 置 false（3228-3231 之后加一行），至少让井列能被利用来消行；代价是需要用 F6/`cases-highstack-no-more-height.json` 盯住"高堆时到处消行会不会打乱四消节奏"。

---

## 6. 回归断言与复跑

### 6.1 一键复跑

```powershell
# 全量：真实对局统计 + 离线自对弈统计 + 7 个片段复盘 + 回归用例（约 40s，复用 sim-*.json）
node _debug/dig-audit.mjs

# 只跑回归用例；任何用例失败 → 退出码 1（给 CI / lead 验收用）
node _debug/dig-audit.mjs --only=cases --strict

# 重新生成离线自对弈数据（约 1.5 分钟，会把 sim-*.json 覆盖成当前代码的结果）
node _debug/dig-audit.mjs --regen

# 用本次审计的冻结快照复现（不依赖 lead 之后改了 src）
$env:DIG_AUDIT_PLANNER='_debug/dig-audit/planner-snapshot.js'
node _debug/dig-audit.mjs
Remove-Item Env:DIG_AUDIT_PLANNER
```

产物：`_debug/dig-audit/audit-out.json`（全量统计）、`_debug/dig-audit/run-final.log`（详细输出）、`_debug/dig-audit/sim-*.json`（逐块自对弈日志）、`_debug/dig-audit/cases-*.json`（回归用例）。

### 6.2 回归用例（当前快照：1 PASS / 4 FAIL）

| 用例文件 | 断言（修复后应满足） | 当前结果 |
|---|---|---|
| `cases-dig-no-bury.json` | dig 模式下选中的落点不得让最高洞 `cover` 或全场 `coverSum` 增加（本局面根层有中性候选） | **FAIL**：coverSum +9（F1 同型局面） |
| `cases-dig-no-thrash.json` | 有洞时 dig 至少连续保持 3 块（对真实对局 #130 局面连走 3 块） | **FAIL**：step2 goal 变 well（R4/F5） |
| `cases-highstack-dig-overrides-cooldown.json` | maxH=15 + 井外洞（col2 row27 cover2）时，冷却中（noDig=106）也必须进 dig | **FAIL**：goal 仍是 well（R4） |
| `cases-highstack-enter-dig.json` | 对照：同盘面、无冷却 → 必须进 dig | **PASS**（保证断言框架不是恒失败） |
| `cases-highstack-no-more-height.json` | maxH>=BOT_WELL_MAXH(13) 时不得继续抬高 maxH（seed7 p106 局面） | **FAIL**：maxH 16→19（F6；`BOT_TOP_W=2` 可过） |

用例 JSON 字段：`state`（40 行盘面 + cur/next/hold/pieces/lines/quads/b2b）、`preState`（goal/well/noDig/quads/digOff，模拟页面/Worker 传给规划器的状态）、`expect`（`goal`/`maxDeltaCover`/`maxDeltaCoverSum`/`maxHDeltaMax`/`digWhileHoles`）。`--write-cases` 会从当前 `sim-*.json` 自动重新定位局面（`findSimHand`），因此 `--regen` 后用例仍对应同一类失败、不会写死块号。

### 6.3 建议 lead 的验收顺序

1. `node _debug/dig-audit.mjs --only=frags` 看 F1-F7 是否按预期变化（尤其 F1/F3 的 `["hard"]` 和 F3 的 17 洞）；
2. `node _debug/dig-audit.mjs --only=cases --strict`：修 FIX-1/2 后 `dig-no-thrash`、`highstack-*` 应变 PASS；修 FIX-3/4 后 `dig-no-bury` 应变 PASS；
3. `--regen` 重跑自对弈：关注「dig 手埋洞率」「dig 无进度段」「well 高堆连续段」三张表，以及 4 个种子是否还顶死（当前 3/4 顶死，且都在 dig 状态）。

---

## 7. 数据附录（当前快照的关键数字）

### 7.1 真实对局 `_debug/seed42-sync.json`（219 块，顺序回放复算）

- goal 分布：well 198 / stack 12 / dig 9；dig run：`#119-#124`(6 块) + `#130`/`#132`/`#134` 各 1 块；
- dig 手 9 条中 coverSum 增加 5 条（#121 +4/#122 +5/#130 +4/#132 +2/#134 +2），最多一手 holes 1→7；
- dig 短 run（<=2 块）：#130、#132、#134；noDig 推进：p125 0→130、p131 130→136、p133 136→138、p135 138→140；
- 高堆段：`#125..#129`（maxH 5..7、holes 1）、`#209..#212`（maxH 12、holes 0）。

### 7.2 离线自对弈（当前规划器，4 种子 × 400 块，无垃圾/对手）

| seed | 块数 | 顶死 | maxH | quads | dig 手 | 埋洞手（其中有中性候选） | 最长 dig 无进度段 |
|---|---|---|---|---|---|---|---|
| 4 | 382 | @382 | 21 | 28 | 65 | 20（12） | p317..381 共 65 块，coverSum 8→35，holes 2→4，maxH→21 |
| 6 | 254 | @254 | 24 | 13 | 91 | 7（4） | p163..253 共 91 块，coverSum 8→80，holes 2→11，maxH 20→24 |
| 7 | 400（cap） | — | 20 | 8 | 290 | 1（1） | p110..399 共 290 块，coverSum 34→51，holes 17 不变 |
| 42 | 145 | @145 | 22 | 6 | 56 | 2（1） | p80 起首个洞后很快进入 dig（本种子短局） |
| 合计 | — | 3/4 顶死 | — | — | 502 | 30（18） | — |

- 高堆期（maxH>=13）`goal` 仍是 well/stack 的连续段 Top：seed6 p135..161（27 块，13→21）、seed42 p59..80（22 块，14→20）、seed7 p50..68（19 块，13→20）、seed7 p72..85（14 块，13→18）、seed4 p304..315（12 块，13→19）……
- 首次出洞事件：seed4 p315（maxH 19 的 well 期）、seed6 p161（maxH 20）、seed7 p108（maxH 20，**PLAIN 兜底 `["hard"]` 一手 17 洞**）、seed42 p80（maxH 20，PLAIN 兜底）——四个种子的第一个洞全部出现在 maxH 16~20 的高堆 well/stack 期。
- 死亡前最后 3 手：全部 `goal=dig`，计划多为 `["hard"]`，maxH 21~23、holes 4~17（seed4/6 顶死；seed7 cap；seed42 顶死）。

### 7.3 局限

- 离线自对弈没有垃圾行/对手，且 AI-A 每局基因会 ±30% 随机扰动；绝对值（能活多少块）不代表实机，只用于**同环境 A/B 与机制定位**。真实对局统计只有 `seed42-sync` 一份带 goal 的记录（backfire-v14 的 bf-diag 只有紧凑诊断字段，没有板面），更多真实样本建议用 `_debug/run-step.ps1` + `#tslog=1`/`__botPlanLog` 继续抓。
- 本报告行号基于上述快照 hash；若 lead 已继续修改，请以 `node _debug/dig-audit.mjs` 的最新输出为准（脚本会重新自动定位片段与用例局面）。
