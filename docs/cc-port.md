# Cold Clear 移植（进行中）

> 目标（用户 2026-11-28 指示）：把 Cold Clear 的**评估 + 搜索整体移植**过来，
> 不再在现有手写评估上继续调权重。
> 本文记录移植设计、已完成部分、实测结果和下一步。

## 0. 参考

- CC 权重：`_debug/tools/options.yaml`（`bot_config.weights`，已抄进 `BOT_CC_WEIGHT`）。
- CC 搜索结构：`https://komorinfo.com/blog/cold-clear-search-algorithm/`
  （2021-09-30 版，commit 7babc93）。
- CC 源码结构：`bot/src/evaluation/*.rs`、`bot/src/dag.rs`、`bot/src/modes/*.rs`。
  ⚠ 本机只能拿到 Cold Clear 底层库的 board/piece（`_debug/ref/cc-board.rs` / `cc-piece.rs`），
  `standard.rs` / `dag.rs` 的原文抓不到（网络受限），搜索部分按博客描述实现。

## 1. CC 搜索的关键点（博客）

- 每个节点有 **Reward（这一手的消行/火力，局部）** 和 **Value（地形特征 + 子树期望）** 两个值；
- 从根往下按 `R_i + E_i` 选子节点（带随机权重，不是纯 max），直到未展开的叶子；
- 展开叶子的**所有落点**，挂到 DAG 上；
- 反向传播：`E ← max_i (R_i + E_i)`（未知 next 时取 bag 期望，我们有 5 个 Next，不需要）；
- 预算是**展开节点数**，不是时间；
- T-Spin / Perfect Clear 是评估和奖励的重点（tslot 权重 8/148/192/407，tspin2=410 > clear4=390）。

## 2. 已移植的部分（`src/shared/bot/ 模块`）

| 模块 | 位置 | 说明 |
|---|---|---|
| 特征评估 | `botCCScore` | 已有，权重与 options.yaml 一致（height/bumpiness/bumpiness_sq/covered/cavity/overhang/top_half/top_quarter/jeopardy/well_depth/well_column/tslot/clears） |
| DAG 搜索 | `botCCSearch` + `ccNode/ccExpand/ccBackprop/ccDescend` | 新的：best-first 展开 `max(R+E)` 的叶子、反向传播、节点预算 `BOT_CC_NODES`、深度 `BOT_CC_DEPTH`、根层暂存 `BOT_CC_HOLD`、DAG 节点缓存 |
| 落点枚举 | `ccPlacements` | 所有旋转 × 横移的硬降落点，落子+消行，返回 `{grid, lines, perfect}`（**不做 T-Spin**） |
| 奖励 | `ccClearReward` | CC 口径：clear1/2/3/4 = -143/-100/-58/390、perfect 999、b2b 104 |
| 手写口径奖励 | `ccHandReward` | `BOT_CC_USE_HAND=2` 时用：攻击值 × `BOT_CLEAR_W`（单消另罚），并在堆高 ≤ `BOT_NO_ORD_MAXH` 时禁 1~3 行消行 |
| 计划重建 | `botCCSearch` 尾部 | 用 `botReachSet` 把根落点翻成可执行动作；暂存支线加 `["hold", ...]` |

开关：

```js
BOT_SEARCH_MODE = 0   // 0=现有 DFS；1=beam；2=CC DAG
BOT_CC_NODES = 300    // 展开节点预算
BOT_CC_DEPTH = 5
BOT_CC_HOLD = 1
BOT_CC_USE_HAND = 0   // 0=CC 特征分；1=手写特征分；2=手写特征+手写消行奖励+禁普通消行
```

跑法：

```powershell
node tools/sim/lab-sim.mjs --seeds=1-4 --n=80 --set "BOT_MAX_DEPTH=5;BOT_SEARCH_MODE=2;BOT_CC_USE_HAND=2"
```

## 3. 实测（种子 1-4，80 块）

| 模式 | 结果 |
|---|---|
| CC 特征（tslot 开，300 节点） | 全部第 31 块前失败；0 四消、6~9 次普通消行；**前 4 块就造洞** |
| CC 特征 + `BOT_CC_TSLOT_ON=0` | 仍 6~10 次普通消行，`maxH` 只有 4~5——退化成"平推单/双消" |
| 手写特征（mode 1） | 6~7 次普通消行，0 四消 |
| 手写特征 + 手写奖励 + 禁普通（mode 2，300 节点） | 1~2 四消、1~3 普通，31~36 块失败 |

**原因（重要）**：

1. CC 评估的 `tslot` 权重大（407 > 四消 390），它默认 **T-Spin 是可执行的**。
   我们的落点枚举只有硬降、没有旋转进槽，于是 BOT 会为"能凑出 T 槽"而把地形搭坏，却永远打不出 T-Spin。
2. 去掉 tslot 后，CC 的 clear1 = -143 相对 height = -39 太小：消 1 行能换回 ~10 格高度（+390），
   扣完 -143 还是赚——所以它会不断单/双消。CC 真实对局里之所以不这样，是因为它有 TSD/TST
   和 Perfect Clear 的高价值路线，而不是靠 clear 惩罚。
3. 因此**半套移植（只搬特征+DAG、不搬 T-Spin）必然退化**。这不是搜索结构的问题。

## 4. 下一步（按优先级）

1. **T-Spin 落点接入**：在 `ccExpand` 里对 T 块追加 `botTSpinOptions` 的旋转路线（已有执行器，
   能给出 rot/x/y/plan/atk）；`ccPlacements` 变成"硬降 + 旋转进槽"两类。
   奖励改用 `ccSpinReward`：tspin1/2/3 = 121/410/602、mini 1/2 = -158/-93，并按最终朝向/踢墙判定。
2. **DAG 的选择改成 CC 的概率采样**：现在 `ccDescend` 是纯 max，容易只挖一条线；
   CC 用 `P(i) ∝ ((E_i-min)^2+10)/((i-1)^2+1)`。加一个确定性 RNG（seed 来自局面签名）保持 A/B 可复现。
3. **预算/速度**：现在 300 节点约 15~23ms/块；T-Spin 接入后候选变多，需要重测 p50，
   实时页面目标 ≤150ms/块。
4. 通过 1-3 后，在 1-32 + 33-64 上和 DFS 对比干净率/四消；只有超过 83/96 才改默认。

## 5. 当前结论

- CC 的 DAG 结构已经能跑（快、无异常），但**没有 T-Spin 的 CC 评估会退化**，不能直接替换现有 DFS；
- 移植是一个多轮工程：本轮完成"结构 + 评估 + 奖励"的骨架，下一轮做 T-Spin 落点与奖励，
  再下一轮做概率选择/预算调优；
- 现有页面默认（`BOT_SEARCH_MODE=0`）行为不变。

## 6. 2026-11-28 下午：T-Spin 落点接入 + 首轮结果

在 `ccExpand` 里对 T 块追加 `botTSpinOptions(node.board, {type:"T"})` 的旋转路线
（`op.plan` 直接可执行），奖励用 `ccSpinReward`（tspin1/2/3 = 121/410/602、mini1/2 = -158/-93、b2b 104）。

| 配置（种子 1-4、80 块） | 结果 |
|---|---|
| 默认 CC clear 权重（-143/-100/-58/390） | 0 次 spin，6~9 次普通，31 块前崩（BOT 一直在单/双消，长不出 T 槽） |
| `BOT_CC_CLEAR1/2/3 = -800/-600/-400` | **开始出 T-Spin**（seed1 s1=1/mini=1、seed2 s1=1），但普通仍有 1~5 次、洞 1~6，31 块崩 |
| `BOT_CC_USE_HAND=2`（手写奖励+禁普通） | 0 spin；四消 1~2，31~36 块崩 |

关键点：

- **T-Spin 执行链路已经接进 DAG**（能选中并 replay 出 spin），但"稳定打 T-Spin"还差：
  1. 主动搭 TSD 槽（tslot 特征有分，但 DAG 深度 5 + 纯 max 选择看不到 2~3 块后的槽）；
  2. clear1/2/3 惩罚要调对（CC 默认 -143 太软 → 一直单消；-800 又太硬 → 为不单消而堆高）；
  3. `ccDescend` 从纯 max 改成 CC 的概率采样（预算 300/1000/2000 结果完全相同 = 只挖了一条线）。
- 下一步优先级：**概率采样 + tslot 权重扫描 + 根层 T-Spin 优先**，然后在 1-32 上和 DFS 比。

## 7. 概率采样 + clear 权重校准（负结果）

已实现 `ccDescend` 的 CC 概率采样（`P(i)∝((E_i-min)²+10)/((i-1)²+1)`，确定性 RNG 由
盘面签名+块+pieces 派生，`BOT_CC_PROB` 默认 **0**）。种子 1-4、80 块：

| 配置 | 结果 |
|---|---|
| 纯 max + 默认 clear | 0~1 spin、3~5 普通、洞 3~6、p50 15~23ms |
| 概率采样 + 默认 clear | 0~1 spin、3~5 普通、洞 3~6、**p50 51~81ms** |
| 概率采样 + clear -300/-220/-140 | 0 spin、5~7 普通、洞 0~2、p50 29~75ms |
| 概率采样 + clear -500/-350/-200 | 0~1 spin、4~5 普通、洞 0~3、p50 55~65ms |
| 概率采样 + clear -500 + tslot×1.5 | 0 spin、4~8 普通、洞 2~8、p50 46~64ms |
| 概率采样 + clear -800/-600/-400 | 0~1 spin、3~5 普通、洞 3~6、p50 50~98ms |

结论：

- 概率采样在**当前 300 节点预算**下是负收益（探索把确定的路线打散，p50 也翻倍）；
- clear 权重从 -143 到 -800 都救不了：要么单消、要么堆高，**没有中间值能让它稳定搭 TSD**；
- 缺的不是"选择方式/惩罚权重"，而是 **CC 的 TSD 形状构造能力**：
  CC 有 30+ 个形状特征（T-spin fin / overhang / cavity / tslot 明细）+ 遗传算法调出来的权重，
  我们只搬了其中一部分，且没有"TSD 槽形成"的显式特征。

## 8. 战略结论（重要）

**继续整体移植 CC 的成本已经超出合理范围**：要补 TSD 形状特征、T-Spin 落点、权重再训练、
CC 式 DAG/采样和调参，等于在 JS 里重写一个 CC（多周工作量），而且我们已有执行器验证过
T-Spin 能打（ts-audit 26/28）。

更务实的方向（推荐）：**用现有规划器 + 一个 TSD 搭槽器**——
- 复用已验证的 `botTSpinOptions` / `botPlanSpinOK` 执行链；
- 在"下一块/两块内能拿到 T"时进入 `goal=tsd` 状态机，按 STATUS 里已确认的 TSD 几何
  （单侧屋檐 + 3 格横杆位 + stem）主动铺 2~3 块，T 到手立刻转进去；
- 验收口径改成用户认可的 "**稳定 T-Spin/四消混合**"：200 块内 0 洞、0 非 T-Spin 普通消行、
  spin 次数 ≥ 四消次数的一半（具体阈值可以再定）。

这样比继续补 CC 的特征/训练成本低一个量级，而且直接复用现有搜索/硬约束。
