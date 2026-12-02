# T-Spin 执行链路审计报告（AI-A / AI对打实验室）

> 审计对象：`src/shared/bot-planner.js` + `src/shared/engine.js` + `AI对打实验室.html` 的 AI-A 执行链路
> 源码快照：`bot-planner.js` sha256 `7f01ff8686874f18…`（4358 行）、`engine.js` sha256 `45bbb4858dd85b57…`（4216 行）
> 快照文件：`_debug/ts-audit/snapshot/bot-planner.7f01ff86.js`、`engine.45bbb485.js`、`lab.7f01ff86.html`
> 方法：`_debug/ts-audit.mjs` 用 vm 把 **原文** `bot-planner.js` 与 engine 的纯函数拼进同一沙箱，
> 规划/枚举用真实实现；执行结果用 **engine.js 的 `detectSpin()` 原文**判定（不是近似实现）。
> 复跑：`node _debug/ts-audit.mjs`（约 35 秒，产出 `_debug/ts-audit/report.json / fix.json / scan.json / perf.json`）

---

## 0. 结论（TL;DR）

1. **「有现成 TSD/TST 却从不去吃」= `BOT_TS_INPLACE_ONLY=1` 一刀切，且是 100% 的**。
   28 条真实 T-Spin 记录（25×TSD + 1×TST + 1×T-Spin Single + 1 条 DT 炮 TSD）：
   当前 flags 下 `botTSpinOptions` 命中目标落点 **0/28**、`findTSpinPlanAtLeast(4)` **0/28**、
   根层 `botPlanActions` 实际执行出 spin **0/28**（其中 10/28 反而把 T 存进 hold）。
   把 `BOT_TS_INPLACE_ONLY` 改 0：命中 **26/28** 且执行后 engine 真判 spin（26/28）；
   再加 `BOT_TS_BFS=1`：`find(≥1)` **28/28**、`find(≥4)` **27/28**（= 全部 27 条 TSD/TST），根层执行 spin **27/28**。
2. **「根本打不成 T-Spin 却一直去做」= 评估层与执行层不一致**。
   执行层收不到踢墙型（见 1），但评估层 `botTSpinPotential()`（**没有 INPLACE 门控**）仍然把
   「踢墙型 TSD/TST 潜力」当成加分项乘进每个落点分（AI-A 基因 `tspin=3` + 距离权重 8）。
   28 条真实 TSD 盘面里 **25/28 评估潜力 ≥4（可打 TSD）而执行器 0 候选** ——
   结果就是「为了 T-Spin 堆形/留槽，却永远兑现不了」，看起来在乱转、白转。
   另外根层「现成槽直接吃」的代码（3475 行）被默认 `BOT_HOLD_PLAN=true` 短路成**死代码**，
   连 T-Spin 单消也永远不会执行。
3. **打开踢墙型后必须补一道「引擎同款守卫」**，否则会出现真正的执行假阳性：
   `botTSpinOptions` 的路线回退（`botPlanRoute`）只校验**终点位置**、不校验**最后一步是不是旋转**。
   232 个真实盘面扫描：踢墙模式下 atk≥4 的计划共 187 个，其中 **18 个执行后 engine 判不出 spin**
   （计划以 `soft/move + hard` 收尾，`lastAction` 是 `fall/drop` 而不是 `rotate`）——
   这正是用户说的「转完不是 T-Spin」。当前 flags 下也有 8 个同类计划潜伏（atk=1，被 MIN_ATK=4 挡住没执行）。
   本报告步骤 2 的守卫原型已在 harness 里实测：**426 个候选计划上「守卫通过/拦截」与 engine `detectSpin` 判定 100% 一致
   （不一致 0、mini 不一致 0）**；atk≥4 的 187 个计划里守卫通过 169 个（全是真 spin）、拦下 18 个（全是假 spin）。

推荐的最小修复 = **INPLACE_ONLY=0 + BFS=1 + 不动 MIN_ATK(4)**，并加
**`botPlanSpinOK()` 守卫（终点贴地 + 最后一步旋转 + 3 角 + 按实际 lastKick 判 mini）**。
A/B 证据：V0 现状 0/28 → V2 修复后 27/28；反例盘面（平场、2 角凹口等）before/after 都是 0 候选，不产生新的假执行。

---

## 1. 审计方法与可复跑性

`_debug/ts-audit.mjs`：

| 部分 | 做法 |
|---|---|
| 加载规划器 | 读 `src/shared/bot-planner.js` **原文**，整段拼进 vm 沙箱，不复制/不改写 |
| engine 依赖 | 从 `src/shared/engine.js` 原文按名字切出 `COLS/TOT/BUF/SHAPES/BASE_MATRIX/KICK_*/occupied/fits/attackLines/kickTable/cellState/detectSpin` 等纯函数 |
| 执行判定 | 自写 `__exec()`：逐动作按 engine 的真实语义执行（`tryRotate` 748 / `tryMove` 715 / `hardDrop` 852 的 `lastAction/lastKick` 规则），**锁定时调用 engine 原文 `detectSpin()`** |
| 上下文还原 | 每个盘面先调一次真实入口 `botPlanActions(state)`，把 `botWellCol/botProtectWell/botSpawnProbe/botGarbage/botPrev*` 初始化成真实规划时的样子，再问 `botTSpinOptions` |
| 测试集 | ① 用户 TSD 几何 ② 5 类「不能 T-Spin」反例 ③ `_debug/play-merged.json` 的 28 条真实 T-Spin 记录 ④ 同文件 232 个真实盘面（全量假阳性扫描）⑤ A/B 修复候选 ⑥ 性能 |

复跑命令：

```powershell
# 一键全量（约 35s）：几何 + 28 真实记录 + 根层 A/B + 5 类反例 + 232 盘面扫描 + 性能
& "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe" _debug/ts-audit.mjs

# 只跑秒级部分（几何 + 真实记录命中率）
node _debug/ts-audit.mjs --quick
# 量一次 botPlanActions 实际耗时
node _debug/ts-audit.mjs --time
# 实验室式短模拟（可选，规划器较慢，默认 40 块）
node _debug/ts-audit.mjs --sim 20
```

输出：`_debug/ts-audit/report.json`（主数据）、`fix.json`（A/B 组合）、`scan.json`（232 盘面假阳性）、`perf.json`（耗时）。
每次运行都会把源码 sha256 + 关键函数行号表打印/写入 report.json（`source.lineMap`），
**行号会随 lead 的并行编辑漂移，以函数名 + 代码锚点为准**。

---

## 2. 现状配置与数据流（已确认）

### 2.1 flags（bot-planner 默认值，lab 未覆盖）

| flag | 值 | 位置（快照行号） | 影响 |
|---|---|---|---|
| `BOT_TS_A` | 1 | — | AI-A 保留整套 T-Spin 机制 |
| `BOT_TS_MIN_ATK` | **4** | 2200 | 根层只认 atk≥4（TSD/TST） |
| `BOT_TS_INPLACE_ONLY` | **1** | 2224 | 踢墙型全部跳过 → 本次根因 |
| `BOT_TS_BFS` | **0** | 2222 | 通用 BFS 路线关闭 |
| `BOT_TS_REST_ONLY` | 1 | 2229 | 转完必须贴地（否则 hardDrop 清掉 rotate），与 engine 一致，保留 |
| `BOT_TS_WELL_OK` | 1 | — | atk≥4 的 TSD/TST 允许碰井列 |
| `BOT_TS_POT_A` | 1 | — | 评估层计算「T 槽潜力」 |
| `BOT_TS_WAIVE` | 1（lab 已被 lead 改为 AI-A 关） | 2340 | 造洞换 T-Spin 豁免 |
| `BOT_HOLD_PLAN` | **true** | 1848 | 使根层 3475/3477 两条「现成槽」分支变成死代码 |
| `BOT_ATK_FIRST` / `BOT_PC_HARD` | 1 / 1 | 2368/2369 | 排在 T-Spin 分支之前（有 PC/4 攻会先打） |

### 2.2 AI-A 基因

- `src/pages/lab/script-3.js:222`：`LAB_A.plan()` 里 `g.tspin = 3; g.atk += 0.6`，然后调 `botPlanActions`；
  `src/pages/lab/script-5.js:499`：Worker 路径同样 `ga.tspin = 3`。
- 因此 AI-A 的每个候选落点都带 `tsW = gene.tspin(3) + BOT_TS_PRED_W×(1-T距离/4)`（planner 1185）的 T-Spin 潜力分，
  **即使执行器根本打不出踢墙型**（见 3.2）。

### 2.3 执行器（AI 对打实验室左侧 = engine 玩家侧）

- 对局模式 `versus` → `endlessRules()` 为真（engine 106-107）：
  `fallInterval()` 返回 **Infinity**（1287-1292）、`lockDelayMs()` 返回 **Infinity**（128-134）
  → **0 重力、不自动锁定**，计划动作是唯一位移来源，执行结果基本可离线精确推演。
- 计划每 16ms 生效一个动作（`src/pages/lab/script-5.js:200` `applyAct`，`:214` `tick`）；
  旋转失败会被识别并作废计划（`:417` 旋转失败守卫），横移/软降失败被**静默忽略**。
- engine 判定（engine 866-883）：`cur.type==="T"` && `lastAction==="rotate"` && 3 角 +
  `mini = !frontBoth`；`lastKick===4` 时 mini=false。
  `hardDrop()`（852-859）只在**空中发生位移**时把 `lastAction` 改成 `"drop"` ——
  所以「旋转入位后原地硬降」才是 T-Spin，「先转再掉」不是。

---

## 3. 根因（带行号）

### R1（主因）执行层：`BOT_TS_INPLACE_ONLY=1` 把踢墙型全部跳过

`botTSpinOptions()`（3882）三处结构：

- **单段旋转主循环**：`if(BOT_TS_INPLACE_ONLY) continue;` → 行 **3900**，踢墙表 5 个偏移全跳过；
- **两段旋转**（TST 常见入口）：`if(BOT_TS_INPLACE_ONLY) continue;` → 行 **3962**；
- 只剩 **direct 分支**（3998-4019）：「T 能直接硬降落到 3 角位置，再原地 cw/ccw 转一下」。
  经典 TSD/TST 的最终位置都在屋檐/凹槽下面，**不可能直接硬降进去**，必须先旋转踢墙 → 一旦 INPLACE_ONLY=1 就全部消失。

实测（28 条真实记录，全部先用 engine 校验「落点合法且消行数=记录值」）：

| 配置 | `botTSpinOptions` 命中目标落点 | `find(≥1)` | `find(≥4)` | 执行后 engine 判 spin |
|---|---|---|---|---|
| **现状 INPLACE_ONLY=1** | **0/28** | **0/28** | **0/28** | **0/28** |
| INPLACE_ONLY=0 | 26/28 | 26/28 | 26/28 | 26/28 |
| INPLACE_ONLY=0 + BFS=1 | 26/28 | **28/28** | **27/28** | **27/28** |

> 唯一被 INPLACE_ONLY=0 漏掉的 #161 是「DT 炮」型（需要先踢两次墙→软降→再旋进），`BOT_TS_BFS=1` 后命中；
> #104 是 T-Spin Single（2 行以下），属于根层门槛问题（见 R3）。

**用户几何靶子**（`docs/STATUS.md` 256-266 的 R-1 单侧屋檐 / R 三格空 / R+1 仅 stem 空缺口的可执行最小版）：
`botTSpinOptions` 现状 **0 个候选**；INPLACE_ONLY=0 后 **6 个候选**（4 个两段旋转），best = `atk4 / lines2 / 非mini / rot2 x6 y37`，
执行 `["cw","right","right","right","soft"×18,"cw","hard"]` 后 engine 判 `spin=true, lines=2`（真 TSD）。

### R2 评估层没跟着关：`botTSpinPotential` 无条件枚举踢墙型 T-Spin

- `botTSpinPotential()`（475-516）里两段枚举（自由落体落点 + 一次踢墙旋转）**没有任何 INPLACE 门控**；
- `botSimulate()` 用它给每个落点评分：行 **595** `const tsPot = (!noTSpot && botTSpotOn) ? botTSpinPotential(remain) : 0;`
  → `botBoardScore()` 行 **1181** 乘上 `tsW`（1185：`gene.tspin(3) + 8×临近度`）→ 直接进候选排序；
- AI-A 的 `tspin=3`（script-3.js:222 / script-5.js:499）让它**全程偏好「能打踢墙型 TSD/TST」的地形**。

实测：28 条真实 TSD/TST 盘面里，**25/28** 的 `botTSpinPotential >= 4`（评估层认为「这里有 TSD」），
而现状执行器 `botTSpinOptions` 是 0 候选。→ 用户看到的「为了 T-Spin 去摆、去转，但从不兑现」。
（用户几何靶子的 potential=4，现状执行器 0 候选，同一矛盾。）

### R3 根层：唯一能执行 T-Spin 的入口只有 atk≥4，且「现成槽直接吃」是死代码

`botPlanActionsInner()`（3080）里 T-Spin 相关分支顺序：

| 顺序 | 行号 | 条件 | 现状是否可达 |
|---|---|---|---|
| 攻击最高硬优先 | 2523 | atk≥4 的普通消行 / 全消 | 可达，排在 T 前 |
| 全消硬优先 | 2548 | 能 Perfect Clear | 可达，排在 T 前 |
| T-Spin 优先（TSD/TST） | **3361** `botFindTSpinPlanAtLeast(…, BOT_TS_MIN_ATK=4)` | `cur.type==="T"` | **唯一可达入口**（但被 R1 废掉） |
| 预判 TSD 换牌 | 3457 | 下一块能补出 atk≥4 的 TSD | 可达，但预测与实际执行可能脱节（见 R6） |
| **现成槽直接吃** | **3475** `const tspin = BOT_HOLD_PLAN ? null : botFindTSpinPlan(…)` | 手上 T 有任意 atk 的 T-Spin | **不可达**（`BOT_HOLD_PLAN=true`） |
| 换 T 吃现成槽 | **3477** | 槽就绪但手上不是 T | **不可达**（同上） |

即：即使把 INPLACE_ONLY=0，**T-Spin Single / Mini（atk<4）也永远不会执行**（#104 实测漏掉）。
A/B：V3（MIN_ATK=1）能打到 28/28（多出的 1 条就是 #104 单消）；V4（恢复 3475 分支）对 27 条 TSD/TST 没有额外收益。

### R4（打开踢墙型后必现的假阳性）路线回退只校验终点，不校验 lastAction

`botTSpinOptions()` 末尾给候选配路线（**4024-4035**）：

```js
let plan = botRouteToTSpin(board, cur, c);      // 单次旋转入位（末步一定是 rotate）
let end  = plan ? botPlanEnd(board, cur, plan) : null;
if(!(end && end.rot===c.rot && end.x===c.x && end.y===c.y)){
  plan = botPlanRoute(board, cur, c);           // ← BFS 兜底：任意动作顺序
  end  = plan ? botPlanEnd(board, cur, plan) : null;
}
if(!plan || !end || end.rot!==c.rot || end.x!==c.x || end.y!==c.y) continue;   // 4033：只看终点
c.plan = plan;
```

`botPlanRoute()`（3803）只要求「到达目标 (rot,x,y)」，**不要求最后一步是旋转**；
`botPlanEnd()`（3769）也不返回最后动作。于是 BFS 计划可以用 `…, soft, hard` 收尾：
engine 里 hardDrop 如果在空中发生位移 → `lastAction="drop"`，或软降后原地硬降 → `lastAction="fall"`，
**detectSpin 直接返回 false** —— 打到的是普通落点，不是 T-Spin。

232 个真实盘面扫描（全部盘面 + 手上 T 在生成位）：

| 模式 | 有候选盘面 | 候选 | 有 plan | 执行后 spin | 执行后 **无** spin | atk≥4 计划 | 其中假 spin | 计划末尾非旋转 |
|---|---|---|---|---|---|---|---|---|
| 现状 | 8 | 8 | 8 | 0 | **8** | 0 | 0 | **8** |
| INPLACE_ONLY=0 | 70 | 660 | 426 | 354 | **72** | 187 | **18** | **72** |
| + BFS | 70 | 660 | 426 | 354 | **72** | 187 | **18** | **72** |

具体案例（`scan.json`，atk=4 的假 TSD/TST）：

```text
board #77  plan ["cw","right","right","right","soft"×6,"hard"]
           bot 认为 atk=4 / lines=2，执行终点 {rot:1,x:6,y:26}，lastAction=drop → engine spin=false
board #89  plan ["cw","right","right","right","soft"×5,"hard"]  同型
board #90 / #91 同型（这 4 个盘面各出现 2 次 → 共 18 个假计划里的 8 个样本）
现状 flags 的 8 个潜伏案例（atk=1、mini TSD）：
board #77/#89/#90/#91/#95/#96/#140/#206：plan 以 soft/move 结束 → engine 不判 spin；
因为 MIN_ATK=4 目前不会被执行（atk=1 < 4），但一旦有人调低门槛或启用 3475，
它们就会变成「转了却不是 T-Spin」。
```

### R5 判定口径的小差异（次要，但和「同款守卫」有关）

| 项 | engine（distinguish） | bot 现状 | 影响 |
|---|---|---|---|
| 角判越界 | `cellState`（861-864）：`c<0/c≥COLS/r≥TOT → 实心`，**`r<0 → 空`** | `botCellFilled`（3670）：**`r<0` 也返回 true（实心）** | 仅当候选 fy<0（贴顶）时可能多算角；实测样本未触发，但守卫应统一 |
| mini | `mini = !frontBoth`；**`lastKick===4` 才取消 mini**（engine 881） | 用候选自己的踢墙索引：单段 `i !== 4`（3926）、两段 `ib !== 4`（3983） | 计划若被 BFS 改路线，实际最后一段旋转的 kick 索引可能 ≠ 候选的 i/ib → mini/攻击估计可能错（232 盘面实测 0 例，但属潜在错误） |
| lastAction | 只认 `rotate`（866-867）；`hardDrop` 空中位移会清掉（852-859） | 路线校验只看位置（4033），不看最后动作 | 就是 R4 的 18 个假阳性 |
| `botTSpinIsKickIn`（3853） | —（engine 没有这个概念） | 要求：① 该朝向在 y=0 能放下；② **最终 y 必须严格低于该朝向纯硬降落点**；③ 中心上一行**至少一侧有实块**（屋檐） | 这是**策略分类器**不是判定器：engine 对「原地转」「没有屋檐」同样算 T-Spin。所以 bot 只在 `kicked` 为假时套用户的行数限制（3915-3921、3973-3982），比 engine 更严；而 direct 分支（3998-4019）完全不套这个限制（政策不一致） |

补充：`botCellFilled` 与 `cellState` 对 `r<0` 的差异建议顺手统一（见修复步骤 5）。

### R6 TSD 换牌预判与实际执行脱节（强化「有槽不打」的观感）

- `BOT_TSD_HOLD` 分支（3457-3472）：手上是 T 时，把**下一块的若干候选落点**模拟出来，若某落点后
  `botTSpinOptions(g)` 有 atk≥4 路线 → 返回 `["hold"]`。
- 但真正执行时下一块会由另一轮完整规划决定落点（可能选的是另一个候选），预测的 `g` 与实际棋盘不一致 → TSD 没出现。
- 现状 28 条「T 在手且 TSD 就绪」的盘面中，根层有 **10/28 返回 `["hold"]`**（why=SEQ 等）——
  用户看到的就是「场上有 TSD 槽，AI-A 却把 T 存起来」；修复（V2）后 hold 降为 **0/28**。

---

## 4. 证据总表（before / after）

### T1 用户 TSD 几何靶子（`docs/STATUS.md` 256-266 的可执行最小版）

| 配置 | `botTSpinOptions` 候选 | best | 执行（engine 判定） |
|---|---|---|---|
| 现状 | **0** | — | 无 |
| INPLACE_ONLY=0 | **6**（4 个两段旋转） | `atk4 / lines2 / 非mini` | `find(4)` → plan → **spin=true, lines=2** |
| + BFS | 6 | 同上 | 同上 |

### T2 「不能 T-Spin」反例盘面（lead 要求的负例类）

| 盘面 | 现状候选 | INPLACE_ONLY=0 | +BFS | 结论 |
|---|---|---|---|---|
| 平场地（底部 2 行全满） | 0 | 0 | 0 | 不会假 T-Spin |
| 平场地 + 只有 2 角的单点坑 | 0 | 0 | 0 | 不会假 T-Spin |
| 1 行深 / 3 格宽的表面凹口 | 0 | 0 | 0 | 不会假 T-Spin |
| 1 格宽竖槽（I 井） | 0 | 0 | 0 | 不会假 T-Spin |
| 空盘 | 0 | 0 | 0 | 不会假 T-Spin |

→ 踢墙型本身不会在「没有 T-Spin」的盘面上凭空造出候选；**唯一要防的是 R4 的路线假阳性**（用守卫解决）。

### T3 28 条真实 T-Spin 记录（`_debug/play-merged.json`）

全部 232 条记录里有 28 条 `spin` 且 `type==="T"`；落点合法性/消行数已用 engine `occupied`+满行判定校验 **28/28 通过**。
逐条结果（简写：I=现状命中，K=INPLACE_ONLY=0，KB=再加 BFS；`find4` 指门槛 4 下找到计划）：

| # | 期望(rot,x,y) | 消行 | I 命中 | K 命中 | KB find4 | KB 执行 spin |
|---|---|---|---|---|---|---|
| 5 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 13 | (2,6,36) | 2 | ✗ | ✓ | ✓ | ✓ |
| 19 | (2,6,35) | 2 | ✗ | ✓ | ✓ | ✓ |
| 26 | (2,6,34) | 2 | ✗ | ✓ | ✓ | ✓ |
| 33 | (2,6,32) | 2 | ✗ | ✓ | ✓ | ✓ |
| 40 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 47 | (2,6,34) | 2 | ✗ | ✓ | ✓ | ✓ |
| 52 | (2,6,34) | 2 | ✗ | ✓ | ✓ | ✓ |
| 62 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 69 | (2,6,30) | 2 | ✗ | ✓ | ✓ | ✓ |
| 76 | (2,6,25) | 2 | ✗ | ✓ | ✓ | ✓ |
| 82 | (2,6,24) | 2 | ✗ | ✓ | ✓ | ✓ |
| 88 | (2,6,24) | 2 | ✗ | ✓ | ✓ | ✓ |
| 104 | (2,6,23) | **1** | ✗ | ✗（atk=2<4） | ✗（门槛） | ✗（T-Spin Single，门槛外） |
| 115 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 124 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 131 | (2,6,31) | 2 | ✗ | ✓ | ✓ | ✓ |
| 139 | (2,6,27) | 2 | ✗ | ✓ | ✓ | ✓ |
| 145 | (2,6,25) | 2 | ✗ | ✓ | ✓ | ✓ |
| 161 | (2,6,24) | 2 | ✗ | ✗（BFS 才能到） | ✓ | ✓ |
| 172 | (2,6,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 178 | (2,6,34) | 2 | ✗ | ✓ | ✓ | ✓ |
| 191 | (2,1,37) | 2 | ✗ | ✓ | ✓ | ✓ |
| 198 | (2,4,35) | 2 | ✗ | ✓ | ✓ | ✓ |
| 205 | (2,6,31) | 2 | ✗ | ✓ | ✓ | ✓ |
| 214 | (2,2,30) | 2 | ✗ | ✓ | ✓ | ✓ |
| 228 | (1,2,36) | **3** | ✗ | ✓ | ✓（TST atk6） | ✓ |
| 231 | (2,3,37) | 2 | ✗ | ✓ | ✓ | ✓ |

**命中率：现状 0.0% → INPLACE_ONLY=0 92.9%(26/28) → +BFS 96.4%(27/28)**。
（27/28 = **全部** TSD/TST；唯一未命中的 #104 是 T-Spin Single，属于根层 MIN_ATK/死分支政策。）
`find(≥1)` 在 +BFS 下 **28/28**，且执行后 engine 全部真判 spin。

### T4 根层 A/B（28 条真实记录，`botPlanActions` 实际返回 + engine 执行判定）

| 变体 | flags | 执行出 spin | 落点完全一致 | T-Spin单消 | 返回 hold | 意图假阳性 | 规划中位耗时 |
|---|---|---|---|---|---|---|---|
| V0 | 现状（INPLACE_ONLY=1） | **0/28** | 0 | 0 | 10 | 0 | 31ms |
| V1 | INPLACE_ONLY=0 | 26/28 | 26 | 0 | 0 | 0 | 11ms |
| **V2** | **INPLACE_ONLY=0 + BFS=1** | **27/28** | 27 | 0 | 0 | 0 | 11ms |
| V3 | V2 + MIN_ATK=1 | 28/28 | 28 | 1 | 0 | 0 | 11ms |
| V4 | V2 + BOT_HOLD_PLAN=false（恢复 3475 分支） | 27/28 | 27 | 0 | 1 | 0 | 11ms |
| V5 | V2 + HOLD_PLAN=false + MIN_ATK=1 | 28/28 | 28 | 1 | 0 | 0 | 11ms |
| V6 | V2 + BOT_TSD_HOLD=false | 27/28 | 27 | 0 | 0 | 0 | 11ms |

> 规划耗时为 28 个盘面的中位数（单次运行，跑之间有 ±30% 抖动）。

- V2 未打出 = #104（T-Spin Single，被 MIN_ATK=4 挡掉）；
- V4 未打出仍是 #104（恢复 3475 分支也帮不了它，因为该分支只吃「现成槽」而 #104 需要 kick 路线；且 V4 里仍出现 1 次 hold）；
- **关掉 TSD_HOLD（V6）不影响 27/27 TSD/TST** → 它不是必需机制，但会增加「hold 了却没打成」的风险，可考虑关。

### T5 232 个真实盘面的假阳性扫描（`scan.json`）

| 模式 | 有候选盘面 | 候选 | 有 plan | 执行 spin | 执行无 spin | atk≥4 计划 | 真 spin | **假 spin** | 末尾非旋转 | 守卫通过 | 守卫拦截 | **守卫≠engine** | atk≥4 守卫通过/拦截 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 现状 | 8 | 8 | 8 | 0 | 8 | 0 | 0 | 0 | 8 | 0 | 8 | **0** | 0 / 0 |
| INPLACE_ONLY=0 | 70 | 660 | 426 | 354 | **72** | 187 | 169 | **18** | **72** | 354 | 72 | **0** | **169 / 18** |
| + BFS | 70 | 660 | 426 | 354 | **72** | 187 | 169 | **18** | **72** | 354 | 72 | **0** | **169 / 18** |

- `mini 不一致 = 0`、`atk 不一致 = 0`（这批样本上）；**18/187 = 9.6% 的 atk≥4 计划是「执行后不是 T-Spin」**，
  全部因「计划末尾不是旋转」；
- 「守卫」= 报告 §5 步骤 2 的 `botPlanSpinOK()` 原型（已在 `_debug/ts-audit.mjs` 沙箱里实现并实测）：
  在 426 个计划上与 engine `detectSpin()` **判定完全一致**（通过 354 / 拦截 72，不一致 0；mini 也不一致 0），
  atk≥4 的 187 个计划里通过 169（全部真 spin）、拦截 18（全部假 spin）→ **加守卫后假阳性执行 = 0，真 TSD/TST 一个不误杀**。

### T6 规划预算（58 个真实盘面平均）

| 模式 | `botTSpinOptions` 平均候选 | 平均耗时（枚举） | `find(4)` 平均耗时（含 BFS） |
|---|---|---|---|
| 现状 | 0.02 | **0.54 ms** | 0.60 ms |
| INPLACE_ONLY=0 | 1.38 | **2.43 ms** | 2.32 ms |
| + BFS | 1.38 | 2.34 ms（同一段代码，差异是噪声） | **3.48 ms** |

- T-Spin 搜索只在「手上是 T」时才进（外加 WAIVE/评估里的 `botTSpinPotential` 一直有，但那是另一个函数）；
- 打开踢墙型后 `botTSpinOptions` 每块 T 多 ~2ms、`find(4)` 多 ~3ms（BFS 只在无候选时触发）；
- 但根层整体规划中位反而从 ≈31ms → ≈11ms：一旦找到 TSD/TST 就提前 return，省掉后续深搜。
- 结论：**预算不是问题**，不需要为省这点时间保留 INPLACE_ONLY。

### T7 评估层 vs 执行层不一致（`report.json.potential`）

- 28 条真实 TSD/TST 盘面：**25/28** `botTSpinPotential>=4`，而 INPLACE 执行器 0 候选；
- 用户 TSD 几何：potential=4，INPLACE 执行器 0 候选。

---

## 5. 最小修复建议（可直接照做，伪代码）

> 目标：(a) 有真 TSD/TST 时带踢墙转进去并执行；(b) 不能 T-Spin 时不再「转了却不是 T-Spin」；
> (c) 不打乱现有 0G / REST_ONLY / MIN_ATK=4 的政策。
> 行号基于快照 sha `7f01ff86`（会随 lead 并行编辑漂移，请用函数名/代码锚点定位）。

### 步骤 1（必做）：打开踢墙型 + BFS，保持门槛 4

```js
// bot-planner.js 2222 / 2224
let BOT_TS_BFS = 1;              // 原 0：打开通用 BFS（#161 这类 DT 炮需要）
let BOT_TS_INPLACE_ONLY = 0;     // 原 1：允许踢墙型 T-Spin
// 2200 BOT_TS_MIN_ATK = 4 保持不变（AI-A 只打 TSD/TST）
// 2229 BOT_TS_REST_ONLY = 1 保持不变（否则 hardDrop 会清掉 rotate，等于制造假阳性）
```

- 若想保留 A/B 开关：保留这两个变量即可，只是默认值改成上面；
- 打开后 `botTSpinOptions` 命中 26/28 → +BFS 27/28；根层执行 spin 0→27/28。

### 步骤 2（必做）：新增「引擎同款」计划守卫 `botPlanSpinOK()`（放在 `botPlanEnd` 3769 之后）

```js
/* 计划是否真的能满足 engine 的 T-Spin 判定（detectSpin 866-883 + hardDrop 852-859 的语义）：
   ① 去掉末尾 hard/drop 后，最后一步必须是 cw/ccw（lastAction=rotate）；
   ② 终点必须贴地（不能再往下掉；否则执行 hard 时 lastAction 变 drop）；
   ③ 3 斜角 >=3（用与 engine cellState 一致的越界规则：墙/地板/越界=实心，r<0=空）；
   ④ mini 用 **实际最后一段旋转的踢墙索引**（engine: lastKick===4 → mini=false）。 */
function botPlanSpinOK(board, cur, plan){
  const type = (cur && cur.type) || "T";
  if(type !== "T") return null;
  /* ① 末步：跳过 hard/drop 后必须停在旋转上 */
  let i = plan.length - 1;
  while(i >= 0 && (plan[i] === "hard" || plan[i] === "drop")) i--;
  if(i < 0 || (plan[i] !== "cw" && plan[i] !== "ccw")) return null;
  const lastRotIdx = i;
  /* ② 终点 */
  const end = botPlanEnd(board, cur, plan, type);
  if(!end) return null;
  if(botFitsBoard(board, "T", end.rot, end.x, end.y + 1)) return null;   // 必须贴地
  /* ③ 角判 */
  const cs = botTCorners(board, end.rot, end.x, end.y);
  if(cs.filled < 3) return null;
  /* ④ 实际 lastKick：先重放到最后一步旋转之前，再按 engine 的 first-fit 求索引 */
  const pre = botPlanEnd(board, cur, plan.slice(0, lastRotIdx), type);
  if(!pre) return null;
  const to = (plan[lastRotIdx] === "cw") ? (pre.rot + 1) % 4 : (pre.rot + 3) % 4;
  const table = kickTable("T")[String(pre.rot) + String(to)] || [[0,0]];
  let ki = -1;
  for(let t = 0; t < table.length; t++){
    if(botFitsBoard(board, "T", to, pre.x + table[t][0], pre.y + table[t][1])){ ki = t; break; }
  }
  if(ki < 0) return null;
  const mini = !cs.frontBoth && ki !== 4;   // 和 engine detectSpin 的 lastKick===4 规则一致
  return { rot: end.rot, x: end.x, y: end.y, mini: mini, ki: ki };
}
```

> 注意：`botTCorners` 的 `botCellFilled`（3670）对 `r<0` 返回实心，engine 返回空（见步骤 5），
> 守卫里如果要 100% 同款，可先统一 `botCellFilled`（推荐）。

### 步骤 3（必做）：在路线配发处（4024-4035）用它替换终点校验，并按实际 ki 重算 mini/atk

```js
// 原 4022-4035：
for(let i=0;i<cands.length && i<8;i++){
  const c = cands[i];
  let plan = botRouteToTSpin(board, cur, c);
  let end = plan ? botPlanEnd(board, cur, plan) : null;
  const match = end && end.rot===c.rot && end.x===c.x && end.y===c.y;
  if(!match){ plan = botPlanRoute(board, cur, c); end = plan ? botPlanEnd(...) : null; }
  if(!plan || !end || end.rot!==c.rot || end.x!==c.x || end.y!==c.y) continue;
  c.plan = plan;
}

// 改成：
for(let i=0;i<cands.length && i<8;i++){
  const c = cands[i];
  let plan = botRouteToTSpin(board, cur, c);
  let end = plan ? botPlanEnd(board, cur, plan) : null;
  const match = end && end.rot===c.rot && end.x===c.x && end.y===c.y;
  if(!match) plan = botPlanRoute(board, cur, c);
  const ok = plan ? botPlanSpinOK(board, cur, plan) : null;
  if(!ok) continue;
  if(ok.rot !== c.rot || ok.x !== c.x || ok.y !== c.y) continue;
  c.plan = plan;
  /* 引擎口径重算 mini / atk：门槛 BOT_TS_MIN_ATK 用的是这个 atk */
  c.mini = ok.mini;
  c.atk = attackLines((c.sim && c.sim.lines) | 0, { spin:true, mini:ok.mini }, false, false);
}
```

- 这一处是**所有 T-Spin 消费者的唯一出口**（根层 3361/3475、TSD_HOLD 3457、WAIVE 2586、`LAB_A.tsdNow` 都经过它）；
- 232 盘面实测（守卫原型与 engine 判定 **100% 一致**）：**169 个真 atk≥4 spin 全部放行、18 个假 atk≥4 计划全部拦下、
  8 个现状潜伏假计划全部拦下**；426 个计划上「守卫通过/拦截」与 engine `detectSpin()` 不一致 = 0、mini 不一致 = 0；
- 顺手修掉「BFS 改路线后 mini 与候选 i/ib 不一致」的潜在错误。

### 步骤 4（可选：要不要打 T-Spin Single）

- 默认**保持 `BOT_TS_MIN_ATK=4`**，只打 TSD/TST；#104 这种单消不打（用户目标就是 TSD/TST）；
- 若以后想让 AI-A 也吃单消：把 3361 的 `botFindTSpinPlanAtLeast(..., BOT_TS_MIN_ATK)` 门槛降到 1 即可（V3=28/28），
  **同时**把 3475 的死分支改成有门槛、可用的形态（否则它永远不生效）：
  ```js
  // 3475（BOT_HOLD_PLAN 短路导致死代码）
  const tspin = state.cur.type === "T"
    ? botFindTSpinPlanAtLeast(state.board, state.cur, BOT_TS_MIN_ATK)
    : null;
  if(tspin) return tspin;
  ```
  并把 3477 的 `botFindTSpinPlan` 也换成 `botFindTSpinPlanAtLeast(..., BOT_TS_MIN_ATK)`（否则 atk<4 的槽会白换 T）。
- **不建议**在 MIN_ATK=4 时打开 3475 的 `atk<4` 路径：那等于把 R4 的 8 个假计划放出来。

### 步骤 5（建议顺手）：统一角判/越界口径

```js
// botCellFilled 3670：和 engine cellState(861-864) 对齐
function botCellFilled(board, r, c){
  if(c < 0 || c >= COLS || r >= TOT) return true;   // 墙 / 地板 / 越界算实心
  if(r < 0) return false;                           // 棋盘上方算空（engine 同款）
  return !!board[r][c];
}
```

### 步骤 6（可选，政策一致性）：direct 分支套用户规则

- 4007 的 `if((rot + 1) % 4 === 0 && rot === 0) continue;` 是**死代码**（`rot===0` 时 `(0+1)%4!==0`，永远不成立），
  推测本意是「跳过某个朝向」，建议删除或写明意图；
- direct 分支（3998-4019）目前对 rot1/rot3 的原地转不套「朝左/朝右最多单消」的用户规则（主循环 3915-3921 有）：
  若用户规则要严格执行，在 direct 候选处补 `const lr=(rot===1||rot===3); if(lr && sim.lines>1) continue;`。

### 步骤 7（可选）：根层双保险

在 3361 拿到 plan 后也过一遍 `botPlanSpinOK`（成本 <0.1ms），防止其他 flag 组合绕过步骤 3 的守卫。

---

## 6. 测试命令与产物

```powershell
$NODE = "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"

# 一键全量（约 35s）：几何靶子 + 28 真实记录 + A/B 修复候选 + 5 类反例 + 232 盘面扫描 + 性能
& $NODE _debug/ts-audit.mjs

# 秒级：只看几何 + 28 真实记录命中率
& $NODE _debug/ts-audit.mjs --quick

# 改完代码后回归用：修复候选 A/B（V0…V6）
& $NODE _debug/ts-audit.mjs --quick --fix

# 假阳性扫描（232 盘面）
& $NODE _debug/ts-audit.mjs --quick --scan
```

产物（全部在 `_debug/ts-audit/`）：

| 文件 | 内容 |
|---|---|
| `report.json` | 源码 sha/行号表、几何靶子、28 记录逐条、根层 A/B、假阳性/假阴性清单 |
| `fix.json` | V0…V6 修复组合逐条结果（含未打出记录号、规划耗时） |
| `scan.json` | 232 盘面候选/计划/engine 判定统计 + 具体假阳性案例 |
| `perf.json` | 候选数/耗时/`find(4)` 耗时 |
| `full-run.log` | 最近一次全量运行的控制台输出（可直接贴给 lead） |
| `snapshot/` | 审计时刻的 bot-planner/engine/lab html 副本（行号基准） |

---

## 7. 风险与未覆盖

1. **未跑浏览器全量回归**（按分工由 lead 跑 6 种子×200 块）。本报告的 before/after 是**离线静态盘面**结果；
   线上还要观察 `vsStats.P.spin`、`window.__botRotFail`、`#tslog=1` 的 TS 日志。
2. 静态盘面假设「T 在标准生成位、0G 逐动作执行」。实验室执行器还有两个真实偏差没在静态集覆盖：
   - 横移/软降失败被**静默忽略**（计划会原地错位，之后可能仍以旋转+hard 收尾 → 落点偏离但 engine 仍按实际落点判）；
   - 旋转失败守卫会**作废整个计划**（script-5.js 417 附近），随后重新规划——线上表现是「有时动作做一半」。
   建议改完后在实验室开 `#tslog=1` 单种子观察 `[TS]` 行 + `__botRotFail`/`__botPlanAbort`。
3. `classic-TSD`（两侧都有屋檐的更窄变体）在 4 个候选上恒无 plan：单段旋转模型（botRouteToTSpin 4116）到不了，
   BFS 回退也没找到可达路线。这属于「路线模型覆盖」限制，不在本轮 28 条真实记录里，可后续再看。
4. 性能：踢墙型只在「手上 T」时增加约 2~4ms；若未来一局 T 密度高、且 Worker 发版预算很紧，可用
   `BOT_TS_MIN_ATK=4` 保持「无 atk≥4 就早退」；当前 0G 对战下不构成压力。
5. 行号漂移：lead 正在并行改 `bot-planner.js`（本报告基于 sha `7f01ff86` / 4358 行）。
   若代码已变，用 **函数名 + 步骤中的代码锚点** 定位；`node _debug/ts-audit.mjs` 会在 `report.json.source.lineMap` 重新打印行号。

---

## 8. 追加验证（用户提的练习模式校验法 + 修复后回归）

### 8.1 用户验证法 & 已实现的工具

思路：**用玩家在练习模式里真打出来的 T-Spin 当靶子**——
(1) 打成了 T-Spin 但 BOT 检测不到形状/路线 → 弹提示；
(2) BOT 认为这里能做 TSD/TST 但玩家直接放置了 → 弹提示。

已实现为**可运行时注入的探针**（无需改源码）：
`_debug/ts-audit/practice-ts-verify.js`，使用说明见 `_debug/ts-audit/practice-ts-verify.md`。

- 注入：控制台粘贴，或用 `_debug/cdp.js` 的 `DSH_PRE_FILE`；默认只在 `#tsverify=1` + 练习模式生效；
- 判定：出块前棋盘取自 engine 的 `window.playSnap.board`，用规划器原文
  `botTSpinOptions(board, 生成位T)` 枚举候选（要求有 plan 且 rot/x 与玩家落点一致），
  再用 `botFindTSpinPlanAtLeast`（含 `BOT_TS_BFS`）做第二层路线兜底；
- 提示 4 类：`✓ BOT 能识别` / `× 检测不到形状` / `× 看得到形状但没路线` / `△ 有别的 T-Spin 但没枚举到你打的落点` /
  `info BOT 认为能做 TSD/TST 但你直接放置了`；
- 运行时 API：`__tsVerify.report() / entries / selfTest() / enable() / disable() / config.minAtk`。

### 8.2 当前 build（lead 已应用修复）的回归结果

审计时刻源码：`bot-planner.js` sha256 `99ee1d7fad1f9afd`（4493 行）。
lead 已落地的修复（与 §5 建议一致）：
- `BOT_TS_INPLACE_ONLY = 0`（行 2234）、`BOT_TS_BFS = 1`（行 2226），`BOT_TS_MIN_ATK = 4` 保持；
- 新增 `botPlanSpinOK()`（行 3902）；路线配发处（约 4155-4169）用它替换终点校验，并按实际 `ki` 重算 mini/atk；
- 根层 TSD 分支也加了守卫（行 3419）。

复跑：`node _debug/ts-audit.mjs --only-verify`（产物 `verify.postfix.json` / `live.postfix.json`）。

| 指标（28 条真人 T-Spin 记录） | 修复前（sha 7f01ff86，INPLACE_ONLY=1） | **当前 build（99ee1d7f）** |
|---|---|---|
| 根层 `botPlanActions` 实际打出 spin | 0/28 | **27/28**（唯一 #104 是 T-Spin Single，atk=2<4，属政策） |
| 落点与记录完全一致 | 0 | **27/28** |
| 探针判定「BOT 能识别」（含 BFS 兜底） | 0/28 | **28/28 bot_ok** |
| 探针判定「BOT 能识别」（关掉 BFS 对照） | 0/28 | 27/28（#161 DT 炮型需要 BFS） |
| 负例盘面（平场 / 2 角凹口 / 空盘，假装打 T-Spin） | 不误报 | **不误报**（都判 `bot_miss_shape`，无 `bot_ok`） |
| 用 TSD 几何靶子 | 0 候选（探针会弹「检测不到」） | 18 个候选 / 6 个 atk4、目标落点精确命中 |
| 232 盘面扫描：atk≥4 计划里的「执行后不是 T-Spin」假计划 | 18/187（9.6%） | **0/169**（守卫全部拦掉；354 个有 plan 的候选 100% 执行后判 spin） |
| 规划中位耗时（T 到手） | ~38ms | ~14–20ms（找到 TSD 提前 return，反而更快） |

**真机烟测**（对 20:56 重建的 `方块狂潮.html`，headless Chrome + CDP，无页面异常）：
探针安装成功、钩子齐全；userTSD 靶子 → `bot_ok`；假装普通落子 → `bot_can_human_not`；
平场地 → 无提示；**真机 `playRecord` 钩子路径**（伪造 `playSnap` 后调用）也能正确弹提示（toast DOM 有 3 条）。
→ 用户这个验证方法**可行且已可用**：练习模式里手打 T-Spin 会即时告诉你「BOT 认不认」。

### 8.3 剩余已知缺口（可用本工具继续收集）

1. **#104（T-Spin Single，atk=2）**：探针能识别（bot_ok），但根层 `MIN_ATK=4` 不会主动执行——政策选择，不是执行 bug；
   若以后要打单消，把 3361 分支门槛降到 1 即可（见 §5 步骤 4）。
2. **#161 DT 炮型**：必须 `BOT_TS_BFS=1` 才能识别（当前 build 已开）；关掉 BFS 时探针会如实弹「检测不到」。
3. 练习模式里若 T 是**从暂存换出 / Clutch 抬高 / 预旋转生成**，探针按标准生成位检测可能偏严（误报「检测不到」）；
   `__tsVerify.config.spawn` 可临时覆盖，或把案例交给维护者核对。
4. 探针验证的是「BOT 的候选/路线模型」；玩家打出的 T-Spin 本身由引擎判定（游戏内提示即 ground truth），两者对照使用。

### 8.4 真实练习模式一局数据（用户 2026-11-27，v1.0 口径）

用户在练习模式实测一局：**340 锁 / 50 个 T / 32 个引擎判定的 T-Spin**，v1.0 探针结果：

| 项 | 数量 | 说明 |
|---|---|---|
| `humanSpin` | 32 | 引擎真正判成 T-Spin |
| `humanSpinOk` | **24** | BOT 能识别 → **75%** |
| `missShape` | 5 | 其中至少 1 例是 **0 行 T-Spin**（`rot3 x3 y36 lines0`）——BOT 的 `atk<1` 过滤政策上不枚举 0 攻击 T-Spin，属口径噪声 |
| `missTarget` | 3 | 其中 1 例是 **T-Spin Single（`rot3 x3 y37 lines1`）**：BOT 只有「别的 T-Spin 路线」，没覆盖该落点 → 真实模型覆盖缺口 |
| `botCanHumanNot` | 0 | 这局非 T-Spin 的 T 落子里，BOT 没有一次认为「有可执行 TSD/TST」；其中 1 例 `shape=true route=false bestAtk=4`（BOT 看到 TSD 形状但找不到路线，故正确不提示） |

> ⚠ v1.3 起攻击值按 B2B/Combo/Perfect Clear 换算（见 §8.6）：这批 v1.0 数据里若有
> 「B2B 下的 Mini 单消」会被重新归类为有攻击（1 攻），不再当成 0 攻忽略；真实漏检率需要重新打一局按 v1.3 口径统计。

据此把探针升级到 **v1.1**：0 攻击 T-Spin 归为 `bot_ignore_zero_atk`（默认静默、单独计数），
漏检案例自动记录**出块前盘面**并可用 `__tsVerify.exportMisses()` 导出，可直接交给审计脚本离线复现。
下一步：用户用 v1.1 重打一局并导出 `exportMisses()`，把真实漏检盘面补进测试集（`_debug/play-merged.json`），
逐条定位是「枚举模型缺口 / 路线模型缺口 / 生成位假设不符」，再决定是否需要修 `botTSpinOptions`。

### 8.5 BT炮 / 皇家十字 地形审计（fumen → 盘面 → BOT 三套模型）

审计时刻源码 `bot-planner.js` sha256 `d87625865525ec14`（4587 行）。
工具：`node _debug/ts-audit.mjs --fumen "<fumen>"`（单块）或 `--fumen-all`（读 `_debug/ts-audit/fumen-cases.json`）。
它把 fumen 解码成 40 行盘面、把 fumen 里画出的 T 当作目标 T-Spin（从场地清掉 = 出块前盘面），
然后分别跑 BOT 的**枚举模型**、**通用路线 BFS**、**根层 `botPlanActions`**，并给出探针会弹的提示。

| 地形 | 目标（引擎校验） | 真实路线 | `botTSpinOptions` | `botTSpinRoutes` | 根层实际执行 | 结论 |
|---|---|---|---|---|---|---|
| **BT炮** `v115@igA8CeG8DeI8AeH8BeG8ywH8wwJ8AeB8JeAgH` | **rot2 x5 y36，3 角、贴地、消 2 行（TSD，atk4）** | `right → soft×13 → right → ccw(ki4) → ccw(ki2) → hard`（先落底、再深处横移、再两段旋转） | 只枚举到 1 个**别的** T-Spin（rot3 x6 y35），目标不在 | **能到目标**（routes4 target=true，ki=2） | 打 rot3 x6 y35 的 TSD，engine 判 spin/消 2 行，但清的是 **35/36 行**（目标清 **37/38**）→ 结果**不等价** | 识别层缺口在枚举模型；AI 能 T-Spin 但姿态/清行不同 |
| **皇家十字** `v115@kgA8IeA8CeC8BeD8AeC8CeI8wwH8AexwH8wwE8JeAg?H` | **rot1 x3 y37，4 角、贴地、消 2 行（TSD，atk4）** | `cw → left×2 → soft×14 → ccw → ccw → cw → cw → hard`（落底后原地转 4 圈） | 只枚举到 1 个别的 T-Spin | **能到目标**（4 条路线含目标，ki=0） | 打 rot3 x3 y37（同 x/y 的 180° 姿态），清**同样的 37/39 行** → **等价** | 识别层缺口同上；AI 实际等价完成了这个 T-Spin |

**根因（枚举模型的两个盲区）**：`botTSpinOptions` 的候选模型是
「`preRot` 在生成高度 → **横移**到 `px` → 自由落体到 `py` → 最多两段旋转」。
它假设**横移发生在自由落体之前**，因此表达不了：
1. **晚横移**（先落到深处再横移一格 → BT炮）；
2. **落底后原地多段旋转**（皇家十字）。
这两类只有 `botTSpinRoutes`（BFS：任意交错旋转/横移/下落）能覆盖。
另外也确认了：这两块盘面**不需要 180° 翻转**——`botTSpinRoutes` 的纯 cw/ccw 路线即可命中
（皇家十字含 flip 的路线只是短 1 步，但引擎/规划器都不用 flip，不影响结论）。

**探针侧修复（v1.2）**：识别新增第二层 `botTSpinRoutes` 扫描（之后才是 `findTSpinPlanAtLeast` 兜底），
两块地形在真实页面烟测里都判 `✓ BOT 能识别（通用路线搜索）`；用户截图里
「`△ BOT 有 8 个可执行 T-Spin，但没枚举到你打的 rot1 x3`」正是皇家十字这一类，升级后不再误报。

**规划器侧（可选，按需再做）**：如果希望 AI **精确**打出 BT炮 那种姿态（清指定行），
当前根层不会选它（枚举候选优先且 `botFindTSpinPlanAtLeast` 一看到枚举计划就 return）。
建议改法（成本低、只在手上是 T 时）：在 `botTSpinOptions` 末尾、对排序后的候选配发路线之后，
若 `BOT_TS_BFS` 打开则把 `botTSpinRoutes(board, cur, 1)` 的结果转成同类候选追加进 `cands`
（`{rot,x,y,atk,mini,sim,plan,score: sim.score + atk*10 + (atk>=4?10:0)}`），
再统一排序——这样根层就能在「枚举 TSD」与「BFS 路线 TSD」之间按分数比较（BT炮 的清行结果可能更优）。
因为 BFS 结果本身满足 `lastAction=rotate + 贴地 + 3 角`（§8.2 的 232 盘面扫描：354/354 真 spin），
不需要再套 `botPlanSpinOK`，但加上也无害。风险：多了每块 T 一次 BFS（实测 visited≈400~450 状态，
子毫秒级；`find(4)` 从 ~3ms 增到 ~4.4ms，仍远低于 300ms 预算）。

### 8.6 攻击表修正：B2B 下的 Mini T-Spin Single = 1 攻（用户指出）

引擎攻击表（`attackLines`，engine 3422 行）+ `applyScore`（engine 1086-1090）：
`Mini T-Spin Single` 基础攻击 **0**；但有 **B2B 时 +1 → 1**，再叠加 Combo 附加（0~3）与 Perfect Clear（+5）。
所以：

| 情形 | 真实攻击 | 旧探针 v1.2 | 探针 v1.3 |
|---|---|---|---|
| Mini Single，无 B2B | 0 | 忽略（正确） | 忽略（正确） |
| **Mini Single + B2B** | **1** | **误判 0、被当「0 攻 T-Spin」忽略** | 按 1 攻计入 |
| Mini Single + B2B + comboAtk=3 | **4** | 误判 0 | 按 4 攻计 |
| TSD + B2B | 5 | 误判 4 | 5 |
| 任意 T-Spin + Perfect Clear | +5 | 漏算 | 计入 |

探针 v1.3 已改为：自己跟踪 B2B/Combo（每块锁定按 `applyScore` 规则推进；`setState()` 可校准），
用 `attackLines(n,{spin,mini},isB2B,perfect,comboAtk)` 算攻击；真机烟测通过：
`mini_single_b2b → expectedAtk=1`、`mini_single_no_b2b → 0`、`tsd_b2b → 5`。

**BOT 规划器有同款漏算（建议 lead 修）**：`botTSpinOptions` 估计候选攻击时固定
`isB2B=false, perfect=false, comboAtk=0`（bot-planner **4152 / 4209 / 4238 / 4263 / 4299** 行），
`botTSpinPotential` 同样（**508 / 528** 行）。后果：
1. B2B 下的 Mini 单消真值 1 攻，却被 `if(atk < 1) continue`（4153 行等）过滤 → 永远进不了候选；
2. B2B + comboAtk=3 时 Mini 单消真值 **4 攻**，本可满足根层 `BOT_TS_MIN_ATK=4`，但 BOT 估成 0 → 门槛漏掉。
改法：这几处改传 `attackLines(lines, {spin:true, mini}, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1))`
（`botLiveB2B/botLiveCombo` 是规划器已有实时状态；`botBoardScore` 里第 1129 行的普通消行攻击已经这么算了，
T-Spin 枚举处漏了）。
