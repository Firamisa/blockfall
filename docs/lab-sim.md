# 离线快速对局模拟器（`tools/sim/lab-sim.mjs`）

> **历史文档说明（2026-12-02）**：BOT 规划器已拆成 `src/shared/bot/` 模块、离线模拟器已从 `_debug/`
> 迁到 `tools/sim/`，本文正文里的命令路径已同步替换。文中提到的 `_debug/lab-sim/*.js` 规划器/引擎快照、
> `scan/` 调参产物、`compare-trace.mjs`、`scan-batch.mjs` 等一次性工具已归档到
> `_debug/archive/history-20261202.zip`（解压可查）。新流程与快速回归见
> [docs/BOT-STRUCTURE.md](BOT-STRUCTURE.md) 与 [tests/README.md](../tests/README.md)。

> 复刻「AI 对打实验室」页 **AI-A · 单人 · 无垃圾 · 0G · 单步同步** 的整局行为。
> 目标：把「6 个种子 × 2 分钟 headless Chrome」的回归压到 **秒级 Node** 运行，
> 作为后续所有策略修改的 A/B 测试台。
> 验收口径：`_debug/run-step.ps1 -Cases "#maxd=3" -Seeds 1,2,3,4,5,6 -Pieces 200` 的基线
> （pieces / quads / ordinary / firstHole 逐 seed 一致；能做到逐块盘面一致）。

---

## 0. TL;DR

```powershell
# 跑 6 个种子（默认加载当前 src/shared/bot/ 模块，n=200）
node tools/sim/lab-sim.mjs

# 复现 run-step 基线（用「上次 build 进页面的规划器版本」，见 §4 版本说明）
node tools/sim/lab-sim.mjs --planner=page

# 机器可读 / 逐块 trace / 写到文件（方便和存档对比）
node tools/sim/lab-sim.mjs --json
node tools/sim/lab-sim.mjs --trace --seeds=2
node tools/sim/lab-sim.mjs --json --trace --out=_debug/lab-sim/run.json
```

当前验证结果（页面构建版规划器 `f47cbd59ed82`）：

| seed | 实测 pieces/quads/ordinary/holes | 基线 | firstHole |
|-----:|----------------------------------|------|-----------|
| 1 | 200 / 19 / 0 / 0 | 200 / 19 / 0 / 0 | — |
| 2 | 140 / 13 / 0 / 1 | 140 / 13 / 0 / 1 | 第 140 块后 · 列 7 |
| 3 | 200 / 19 / 0 / 0 | 200 / 19 / 0 / 0 | — |
| 4 | 200 / 19 / 0 / 0 | 200 / 19 / 0 / 0 | — |
| 5 |  39 /  2 / 0 / 1 | 39 / 2 / 0 / 1 | 第 39 块后 · 列 8 |
| 6 | 200 / 19 / 0 / 0 | 200 / 19 / 0 / 0 | — |

**6/6 与基线完全一致**（含 firstHole 的块号与列）。6 seed 合计约 27–33 秒；
每块规划 p50 ≤ 30ms、单块 ≤ 150ms（Node vm，`maxd=3`）。

逐块验证（对照真实页面导出的 `playLog` 存档）：

| 存档 | 块数 | 落点 type/rot/x/y | board 快照 | plan | hold/canHold/next | well |
|------|------|-------------------|-----------|------|-------------------|------|
| `_debug/hole-audit/seed-2.json` | 140 | **0 分歧** | **0** | **0** | **0** | **0** |
| `_debug/hole-audit/seed-5.json` |  39 | **0 分歧** | **0** | **0** | **0** | **0** |

即：不只是总数对上，而是**计划、落点、落块前盘面、换牌状态、井列状态逐块一致**。

---

## 1. 它复刻了什么（实现要点）

### 1.1 规划器：vm 沙箱 + 规划器原文
`tools/sim/sandbox.mjs` 从 `src/shared/engine.js` 按名字切出规划器依赖的纯计算部分，
再拼上 `src/shared/bot/ 模块` **原文**（不复制规划器），在 `vm` 里跑。沙箱环境与页面
Worker 里 `engine.js botBuildWorkerSource()` 拼出来的完全同款：

`TOT/COLS/BUF/TYPES/SPAWN_UP/SHAPES/KICK_JLSTZ/KICK_I/KICK_I_PLUS/BASE_MATRIX/tune{srsPlus:true}/
vsStats/versusMode()/occupied/kickTable/attackLines/sfxComboAttack/stackHeight/atkTotal/botGene/
b2b/combo/lines/pieces` + `BOT_GENE_DEFAULT`。

页面同步路径（script-5 `tick` 的 sync 分支）也照做：

- 规划前把页面侧 `wellA/goalA/quads/stack/digAt/digHoles/noDig` 写进
  `botWellCol/botWellW=1/botGoal/...`、`botGoalSide="P"`、`botAtkQueue=[]`（单人无垃圾），
  规划后回读作为下一块的状态 —— 沙箱 driver 里的 `W_*`；
- `LAB_A.plan()` 的基因调整：复制 `genes.A`，`atk += 0.6`、`tspin = 3`，调 `botPlanActions`，还原；
- 计划为空 → 退回 `botPlanActions(playerState())`（genes.A，不再 +0.6/tspin3）；
- 旋转失败守卫：`cw/ccw` 执行后姿态没变 → 清空计划、下一拍重规划；
- 计划用完但块没落 → 每块一次「紧急同步重规划」（页面这条路径用的是页面 `botGene`，
  即 `BOT_GENE_DEFAULT`，**不带** +0.6/tspin3 调优），仍不行才原地硬降。

### 1.2 AI-A 的基因（含页面噪声）
页面 `beginGenes()`（script-5）：

```js
genes = { A: botGeneNoise(BOT_GENE_DEFAULT, 0.30), B: ... }
```

`botGeneNoise` 用 `Math.random()`；页面里 `Math.random` 已被 `_debug/probe/seed.js` 换成
**splitmix（种子 = URL hash 的 seed）**。在它之前 `BotField.reset()` 会用 `Math.random` 洗
B 侧那一袋方块，正好 **6 次**抽取（7 个元素 Fisher-Yates → 6 次）。
所以模拟器默认 `--gene-offset=6 --gene-sigma=0.30`：

```powershell
node tools/sim/lab-sim.mjs --gene-offset=6 --gene-sigma=0.30   # 默认值
node tools/sim/lab-sim.mjs --gene=default                      # 不做噪声（调试对照用）
```

> 基因 clamp 到 `[0.02, 3]` 是 `botGeneNoise` 原文行为（`high/dig/holes` 这类大权重会被压到 3）。
> LAB_A 再把 `atk+0.6`、`tspin=3` 覆盖上去。

### 1.3 方块序列 / 几何 / 操作（engine.js 复刻）
- **序列**：`xorshift32`（初值 `seed>>>0`；`x^=x<<13; x>>>=0; x^=x>>>17; x^=x<<5; x>>>=0; /2^32`）
  → 每袋 Fisher-Yates 洗 `TYPES=["I","J","L","O","S","T","Z"]` → `bag.pop()`（与
  engine.js `refill()/takeType()` 一致）。seed 1 第一袋 = `IZOTJSL`。
- **几何**：`SHAPES` 直接用沙箱里 engine.js 原文生成的（`BASE_MATRIX + rotateMatrix`），
  不是手抄；`occupied/fits/fitsSpawn` 逐行照 engine.js。
- **操作**：`tryMove`（左右/soft）、`tryRotate`（`kickTable("T"/"JLSTZ"/"I")`，tune.srsPlus=true
  → I 用 `KICK_I_PLUS`；**第一个放得下的偏移**）、`doHold`（canHold 规则 / hold 空时从队列头取 /
  换牌后重置 x/rot）、`hardDrop`（ghostY 到底 + 锁定）。
- **生成**：`findSpawn`（O 生成列 x=4，其余 x=3，y=BUF=20，被占时最多向上 `SPAWN_UP=2` 格）。
- **锁定**：写盘 → 满行 → 消行、`splitPiecesOnClear` 等价（只关心盘面占用时等价为塌陷）→
  `detectSpin`（T + `lastAction==="rotate"` + 中心 4 斜角 ≥3；mini 规则照 engine.js，
  `lastKick===4` 按完整 T-Spin）→ `applyScore` 里与 AI 决策相关的部分
  （`lines/b2b/combo/vsStats.P.clear[n]`、perfect clear 也算 hard）→ `pieces++`。
- **0G 对局时序**：页面每次 tick 只执行一个动作（15ms 节拍）；0G 下不涉及重力/锁定延迟，
  一次性执行整条计划等价。`spawnWait(80ms)` / `clearDelay(220ms)` 在 0G 单步下不影响落点，
  模拟器直接「锁定 → 结算 → 出下一块」。

### 1.4 失败判定（复刻 `_debug/probe/autostep.js` + 2026-11-27 新口径）
每锁定一块后（先看目标）：`pieces >= n` → 正常结束；否则跑 `failCheck()`：

- **洞**：每列从上往下找「第一个实心格之后的空格」，统计列数/列号；
  **排除井列**（页面用 `lastWorkerWx.well`，见 §4 差异 2）—— `--hole-well=first` 默认按
  开局那张异步计划回传的 well 固定排除；`current` = 当前 wellA；`none` = 不排除。
- **普通消行（新口径）**：`ordinaryNonspin = clear[1]+clear[2]+clear[3] - spinClears`，
  **T-Spin 消行不算普通消行**（`spinClears` 按 engine `tspins` 全局语义：`spin && n>0`；
  同时输出 TSS/TSD/TST/mini 分布）。旧口径（raw clear 1~3）里 TSD 会被当成普通双消。
- **T-Spin 覆盖豁免**：洞所在列如果存在可执行的 T-Spin 路线，不算失败
  （调用规划器的 `botTSpinOptions`，与 autostep 同一条路径）。`--no-ts-exempt` 可关。
- 只有 `pieces > 30` 之后才因 fail 收工（autostep 的守卫阈值，防止开局就判死）。

> ⚠ 页面侧注意：`engine.js applyScore()` 的玩家/AI-A 分支**没有** `vsStats.P.spin++`
> （只有右侧 `BotField.lock` 里给 `vsStats.B.spin++`），所以 `autostep` 读的
> `vsStats.P.spin` 恒为 0 —— 页面上没法用它算 `ordinaryNonspin`。
> 若要在 Chrome/autostep 里用新口径，需要给 engine 玩家分支补 `st.spin++`
> （或改读全局 `tspins`，它只统计 n>0 的旋转消除）。模拟器内部已按 `tspins` 口径统计。
>
> **maxH**：`maxH` = 对局过程中 `engine.stackHeight(board)` 的最大值（干净局的最大 maxH
> 是给「高堆应急阈值」调参用的指标）：每块锁定结算后更新一次。

### 1.5 playLog 快照语义（`--trace` 可逐块对照页面存档）
页面 `engine.js playRecord()` 里每块的 `board/next/hold/canHold` 来自 `playSnap`，
而 `playSnap` 在 `spawn()` 里、**`canHold` 重置之前**抓取，且换牌时被 `doHold → spawn()`
再覆盖一次 —— 所以它是「这一块最后一次 spawn 那一刻」的状态（和规划时的 `playerState()`
不完全一样，这是已知的 playLog 记录限制，不表示执行错）。模拟器照此实现，
`--trace` 的字段与页面导出的 `playLog.recs` 一一对应，可以直接 diff
（`_debug/lab-sim/compare-trace.mjs`）。

---

## 2. 用法

```
node tools/sim/lab-sim.mjs [选项]

  --seeds=1,2,3,4,5,6  种子列表（也支持范围：--seeds=1-16）
  --n=200              每局目标块数（默认 200）
  --json               输出机器可读 JSON
  --out=文件           把 JSON 写到文件（配合 --json/--trace 做逐块对比）
  --trace              逐块记录：type rot x y lines spin lastAction plan + playSnap 字段
  --planner=page       用 AI对打实验室.html 里内联的规划器（= 上次 build 进页面的版本）
  --planner=文件       用指定规划器快照文件（A/B、复现旧版本）
  --engine=文件        用指定 engine.js 快照（默认 src/shared/engine.js；扫描时冻结用）
  --save-planner=文件  把本次实际加载的规划器原文另存快照（推荐做 A/B 前先存一份）
  --set "A=1;B=0"      跑之前给规划器全局赋值（A/B 开关，等价 --hash 参数）
  --gene=default       不做 ±30% 噪声（默认 --gene=noise）
  --gene-offset=6      botGeneNoise 之前 Math.random 已经被消耗的次数（默认 6）
  --gene-sigma=0.30    噪声幅度（默认 0.30，页面写死 0.30）
  --lab-gene=off       关掉页面 LAB_A.plan 的 atk+0.6 / tspin=3（默认 on，A/B 用）
  --well=N             强制井列 N（会每块压回 botWellForce；A/B 井列用）
  --garbage=N --garbage-every=K   垃圾行工况：每 K 块抬 N 行（近似对手持续攻击）
  --backfire           垃圾行工况：自己打出的攻击下一块抬回自己（页面 #backfire=1）
  --bf-cap=16          Backfire 地形上限（只抬到这么高，超出丢弃；engine BF_CAP_H 同口径）
  --no-ts-exempt       关掉 T-Spin 覆盖豁免的失败判定
  --hole-well=first|current|none   洞统计排除哪一列（默认 first，见 §4 差异 2）
  --no-baseline        不打印基线对照
  --debug-spawn        打印每次 spawn/hold 的队列细节（调试用）
  --probe-plan=文件    对给定局面跑一次「规划+执行」并打印落点/旋转消除判定（调试）
  --help

输出表列：seed | pieces | quads | ordNoSpin | spin | holes | maxH | 失败原因 | 基线 | 判定；
末尾汇总：干净率、干净局 maxH、旋转消除合计（TSS/TSD/TST）、quads/ordNoSpin/holes 合计、
规划异常/旋转失败守卫/计划用完兜底次数、耗时与规划 p50/max。

退出码：0 = 全部与基线一致；1 = 有差异；2 = 规划异常 / 加载失败。
```

### 扫描调参（自动 A/B）

```powershell
# 1) 冻结当前 src（避免扫描中途源码漂移）：把规划器 + engine 各复制一份快照
node -e "const fs=require('fs');fs.copyFileSync('src/shared/bot/ 模块','_debug/lab-sim/planner-scan-wip1.js');fs.copyFileSync('src/shared/engine.js','_debug/lab-sim/engine-scan-wip1.js');"
#    扫描全程用：--planner=_debug/lab-sim/planner-scan-wip1.js --engine=_debug/lab-sim/engine-scan-wip1.js
#    （--planner=page 是另一回事：取「上次 build 进页面的规划器」，用于复现 run-step 基线）

# 2) 跑单个 config（结果 JSON 落盘）：
node tools/sim/lab-sim.mjs --planner=_debug/lab-sim/planner-scan-wip1.js `
  --engine=_debug/lab-sim/engine-scan-wip1.js `
  --seeds=1-16 --n=200 --set "BOT_FLEX_W=1;BOT_TOP_W=2" `
  --json --out=_debug/lab-sim/scan/scan-myconfig.json

# 3) 汇总 _debug/lab-sim/scan/*.json（按文件名排序 = 轮次顺序）
node _debug/lab-sim/scan-report.mjs
node _debug/lab-sim/scan-report.mjs --json
```

扫描脚本把「干净率（到 n 块无洞 / 无 T-Spin 外的普通消行 / 无顶死）」作为主指标，
同时给出 quads/spin/holes 合计、干净局 maxH、首个失败种子+块号+原因、规划耗时。

### A/B 用法（改策略前后对比）

```powershell
# 1) 先把「基线版」规划器原文存一份（防止被并发修改 / src 继续演进）
node tools/sim/lab-sim.mjs --planner=page --save-planner=_debug/lab-sim/planner-baseline.js --seeds=1 --n=1

# 2) 改完 src/shared/bot/ 模块 后直接跑（默认就是 src 原文，进程内只读一次保证自洽）
node tools/sim/lab-sim.mjs --seeds=1,2,3,4,5,6 --n=200

# 3) 只改个别开关的 A/B（不写文件）
node tools/sim/lab-sim.mjs --set "BOT_TS_WAIVE_A=1" --seeds=1,2,3
node tools/sim/lab-sim.mjs --set "BOT_RELAX_FALLBACK=0" --seeds=1,2,3

# 4) 和旧/新规划器文件对跑
node tools/sim/lab-sim.mjs --planner=_debug/lab-sim/planner-baseline.js --json --out=old.json
node tools/sim/lab-sim.mjs --json --out=new.json
```

输出表里的 `seed / pieces / quads / ordinary / holes / firstHole` 直接和
`run-step.ps1` 基线对照；`--json` 里还有每块的 trace、每块规划耗时、
`rotFails`（旋转失败守卫次数）、`planAborts/emergencyReplans`（计划用完兜底次数）、
实际加载的规划器 sha1（`meta.plannerSha`）。

---

## 3. 文件清单

| 路径 | 作用 |
|------|------|
| `tools/sim/lab-sim.mjs` | 主程序（CLI + 对局模拟 + 基线对照） |
| `tools/sim/sandbox.mjs` | 规划器 vm 沙箱（从 engine.js 切依赖 + bot-planner.js 原文） |
| `_debug/lab-sim/planner-page-build.js` | **基线版规划器快照**：上次 build 进页面的 `bot-planner.js` 原文（`--planner` 用） |
| `_debug/lab-sim/extract-page-planner.mjs` | 把 `AI对打实验室.html` 内联的规划器原文导出成快照文件 |
| `_debug/lab-sim/check-build-sync.mjs` | 检查「HTML 内联规划器 / `_dev` 拆分引擎」和 `src/` 是否同版本（每次 build 后跑一下） |
| `_debug/lab-sim/compare-trace.mjs` | 把 `--json --trace` 的结果与页面导出的 playLog 存档逐块 diff |
| `_debug/lab-sim/scan-batch.mjs` | 并发跑一批 config（每 config 一个 JSON 到 `_debug/lab-sim/scan/`） |
| `_debug/lab-sim/scan-report.mjs` | 汇总 `_debug/lab-sim/scan/*.json`：clean/quads/spin/holes/maxH/失败明细 |
| `_debug/lab-sim/planner-scan-wip1.js`、`planner-scan-wip2.js` | 调参扫描用的规划器快照（冻结 src 漂移） |
| `_debug/lab-sim/engine-scan-wip1.js`、`engine-scan-wip2.js` | 对应的 engine 快照 |
| `_debug/lab-sim/scan/scan-summary.md` | 16-seed 调参扫描的完整结果（23 组，含最佳 config 明细） |
| `_debug/lab-sim/probe-*.mjs`、`dump-json.mjs`、`scan-deps.mjs` | 开发探针（基因 offset 反推 / 规划器存档回放 / 依赖扫描等），保留作调试 |

> 维护提示：`src/pages/lab/_dev/script-1a.js/1b.js` 是 `engine.js` 的 build 产物；
> `check-build-sync.mjs` 会核对它们与 `src/shared/engine.js` 是否一致（不一致说明页面是旧引擎）。

---

## 4. 与页面的已知差异 / 注意事项

1. **规划器版本必须和「基线测量时」的一致。**
   模拟器默认加载 **当前** `src/shared/bot/ 模块`（符合任务要求），但 `run-step` 基线
   实际跑的是**页面里内联的那份**（= 上次 `build` 时的规划器）。两者可能不同版本，
   此时默认跑出来会和基线不一致 —— 这不是模拟器的问题。做法：
   - 复现基线：`--planner=page`（或先用 `extract-page-planner.mjs` 存快照再 `--planner=`）；
   - A/B 新的 src：默认（不传 `--planner`）；
   - 每次输出都会打印 `plannerSha`，先核对版本再下结论。
   （2026-11-27 20:52 实测：页面内联规划器 249616B sha `f47cbd59ed82`，默认
   `BOT_RELAX_FALLBACK=0 / BOT_TS_BFS=0`，6/6 对基线；当时 src 是 253049B sha
   `a1a37564102d`，默认 `relax=1 / BFS=1`，6 个 seed 结果明显不同，且 seed2 第 4 块就与基线
   轨迹分歧 —— 属于该版本规划器自身的行为变化。）
2. **井列的「固定排除」**：页面 autostep 的洞统计用 `lastWorkerWx.well`，它只在**开局
   ~1.2s 的异步规划**回传一次，之后整个对局固定不变（同步模式不会更新它）。模拟器不跑
   Worker，所以默认用「第一块规划回读的 well」近似这个值（`--hole-well=first`）。
   如果某局第一个计划没有走成 Worker（`wxA` 为空），页面实际会按 `well=-1` 统计；
   调试时可用 `--hole-well=none`（不排除）或 `--hole-well=current` 对比。
   当前 6 个基线 seed 的洞都不在井列上，这个选择不影响结果。
3. **开局 ~1.2s 的异步阶段**：页面在切到「单人/单步/同步」之前可能已经让 Worker 算过
   开局第一块的计划。模拟器不做 Worker 时序，直接从头按同步路径规划；由于同一局面 +
   同一基因 + 同一 flags 下 Worker 和同步路径结果相同，逐块验证（seed2/seed5）证实无差异。
4. **动作节拍 / 消行动画 / 出块间隔**：页面 15ms 一个动作、`spawnWait=80ms`、`clearWait=220ms`；
   0G 单步下这些只影响 UI 时间，不影响落点。模拟器一次性执行完整计划、立即塌陷+出块。
5. **页面独有、未纳入模拟的部分**（单人无垃圾对局用不到）：
   垃圾行/Backfire、右侧 BOT 推进、导入的 BOT、异步 Worker 的失败回退/竞态、
   ATKEXP 对比模式、其它 URL hash 参数（模拟器只内置 `maxd=3`，其余用 `--set`）。
6. **基因噪声依赖页面初始化顺序**：如果以后 `BotField.reset()` 洗一袋的抽取次数变了
   （改 `ensureQueue`/随机源），或 `beginGenes()` 前后增加了别的 `Math.random` 消耗，
   `--gene-offset` 需要跟着改。验证方法：拿一局真实 playLog（或基线表）对一下前几块的
   plan/落点；不一致先试不同 offset。
7. **失败判定阈值**沿用 autostep 探针：`pieces>30` 后才因洞/普通消行收工；
   T-Spin 覆盖豁免依赖所加载规划器版本的 `botTSpinOptions`（与页面同一函数）。
8. **存档 JSON 的版本差异**：`_debug/hole-audit/seed-*.json` 是 20:24 左右旧引擎导出的
   playLog（缺 `b2b/combo` 字段），但 `board/next/hold/canHold/plan/well/rot/x/y` 与当前
   引擎语义一致；模拟器对这两份存档做到了 100% 逐块一致。

---

## 5. 验收记录（2026-11-27 21:00 前后）

- 模拟器版本：`tools/sim/lab-sim.mjs` + `sandbox.mjs`；engine.js 202405B sha `a31238ee89f9`。
- 基线版规划器：HTML 内联 `f47cbd59ed82`（249616B）→ 6/6 match（见 §0 表），
  firstHole：seed2 = 第 140 块后列 7、seed5 = 第 39 块后列 8。
- 逐块存档对照：seed2 140/140、seed5 39/39 全字段 0 分歧。
- 规划异常 0、旋转失败守卫 0；「计划用完兜底」次数 seed1/2/4/6 各有 2~6 次，
  与页面一致（这是真实存在的紧急重规划路径，不是模拟器异常）。
- 耗时：6 seed ≈ 27–33s（Node 单进程）；对照 Chrome 6 seed 约 12 分钟。

复跑命令：

```powershell
$node = "C:\Users\Firamisa\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\node\bin\node.exe"
& $node _debug\lab-sim.mjs --planner=page
& $node _debug\lab-sim.mjs --planner=page --json --trace --out=_debug\lab-sim\sim-check.json
& $node _debug\lab-sim\compare-trace.mjs _debug\lab-sim\sim-check.json _debug\hole-audit\seed-5.json 999 5
```

---

## 6. 16-seed 调参扫描（WIP2 快照，2026-11-27）

详细总表 / 最佳 config 的 16 种子明细见 **`_debug/lab-sim/scan/scan-summary.md`**（原始 JSON 在
`_debug/lab-sim/scan/scan-*.json`）。扫描口径：`--seeds=1-16 --n=200`，
clean = 无洞 / 无非 T-Spin 普通消行 / 无顶死；快照 planner sha `800ad5eada5a`、engine sha
`4a246f48eb2b`（`planner-scan-wip2.js` / `engine-scan-wip2.js`）。

关键结论：

- 默认（WIP2）16 seeds = **11/16** clean（失败 s5@39 洞、s8@70 普消、s9@85 洞 maxH20、
  s14@79 洞、s15@146 洞）。
- **`BOT_DEEP_W` 6 → 16 是唯一显著收益**：11/16 → **14/16**，quadsΣ 242 → 269，
  ordNΣ 1 → 0，holesΣ 5 → 2，干净局/全种子 maxH 均 ≤16；非单调（10→9/16、24→12/16）。
- `BOT_FLEX_W` / `BOT_TOP_W` / `BOT_STEP_W` 不敏感（STEP_W=5 更差）；
  `BOT_TS_POT_A=1` 优于 0；`BOT_WELL_PANIC=1` 更差。
- 另有一组 `BOT_DEEP_W=16;BOT_VALLEY_W=10` 同样 14/16、quadsΣ 276（s5 治好、s8 变高堆失败）。
- 顽固失败：`seed14@79 洞列5` 在全部 23 组 config 里都没治好（结构性）。
- 对局里 spin 计数为 0：当前计划结尾是 rotate 后仍有下落，engine 判 `lastAction="drop"`；
  用 `--probe-plan` 喂 ts-audit 的真实 TSD 盘面可复现 spin=true（判定链路本身正确）。

复跑扫描：

```powershell
# 冻结 src 后批量跑（每 config 一个 JSON）：
node _debug/lab-sim/scan-batch.mjs --configs=_debug/lab-sim/scan-batch-r8.json `
  --planner=_debug/lab-sim/planner-scan-wip2.js --engine=_debug/lab-sim/engine-scan-wip2.js `
  --seeds=1-16 --n=200 --par=3 --outdir=_debug/lab-sim/scan
# 汇总：
node _debug/lab-sim/scan-report.mjs
```

> 注意：`src/shared/bot/ 模块` 一直在被并行修改；扫描用的都是 `planner-scan-wip2.js`
> 冻结快照，换最终 src 复验时请重新快照并记录 sha。
