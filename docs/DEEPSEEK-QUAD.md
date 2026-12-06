# DeepSeek-Quad 描述文件（2026-12-06）

> 本文件是「当前 DeepSeek-Quad 到底是什么、怎么工作、现在什么水平、还差什么」的现状总结。
> 源码：`src/shared/deepseek-quad.js`；可导入导出：`bots/DeepSeek-Quad.js`（由 `node tools/gen-bots.mjs` 生成）。
> 结构细节见 [BOT-STRUCTURE.md](BOT-STRUCTURE.md)，逐轮实验记录见 [STATUS.md](STATUS.md)。

## 1. 定位

- 玩家页「人机对战」的对手 AI（下拉里叫 **DeepSeek-Quad**）、实验室页左侧 **AI-A**、
  以及「导入 BOT」用的 `bots/DeepSeek-Quad.js`，三者同一份源码。
- 纯手写评估 + 浅层 beam 搜索，无神经网络、无外部数据依赖；对外接口 `window.aiASimplePlan(state)`
  （历史函数名保留），返回动作数组，末尾一定是 `"hard"`。
- 单人 6-3 堆叠不用本文件（走 `src/shared/bot/` 经典规划器）。

## 2. 策略：一井四消

- 留 1 列宽的**完全空列**当井（深度 ≥4 才能四消），I 块竖放 → 四消（4 行攻 + B2B 1 行 = 5 攻）；
- 垃圾波的缺口列天然就是井：波抬起后缺口列若仍为空列，优先拿它做四消（免费深度）；
- I 没到位时把 I 存进 HOLD 等井深够了再用，并对「换出来的块落点 → 下一块换回 I 立即四消」做 2 步前瞻；
- 模式自动切换：
  - **ATTACK**：无被埋洞 → 维护井、铺底部 4 行、攒四消；
  - **DIG**：有被埋洞 / maxH≥16 / 洞≥3（或 12 行以上且有洞）→ 优先填洞、消行降压；
  - **RECOVER / REPAIR**：默认关闭（`RECOVER_ON=0` / `REPAIR_ON=0`，历史实验未通过随机种子验证）。

## 3. 搜索架构（当前默认）

| 层 | 做法 |
|---|---|
| 可达落点 | 从生成位做 BFS：left/right/cw/ccw/soft，含踢墙；枚举全部可达静止落点（含软降 tuck 进凹槽），硬降到底的落点优先最短计划 |
| 根候选 | 当前块所有可达落点 + HOLD 分支（换出来的块）；hold-I 分支带「换回 I 四消」前瞻奖励 |
| 主搜索 | 堆叠 beam：`STACK_DEPTH=4`、`STACK_BEAM=8`、`STACK_ROOT_KEEP=8`；每层枚举硬降落点，按「累计攻击×100 + 落完 scoreBoard」保留 8 条路线 |
| 垃圾兜底 | 有垃圾待受时（`STACK_OLD_FALLBACK=1`）退回旧 `beamSearch`（当前块+下 1 块，beam 8），它在垃圾局更保守 |
| 挖掘救援 | 只在「高堆/洞多 + 这一手消不到行 + 洞没减少」时触发；信息边界 = 当前块 + HOLD + 5 NEXT（最多 7 块），硬降 beam（`DIG_BEAM=8`）、**无时间预算**、确定性 |
| 顶出安全 | 每个候选模拟「0 消行 → 吃下最老一波 → 下一块出块前抬起」后还能否出块；会顶出的落点 `SPAWN_SAFE_PENALTY=1e6` 重罚（去掉旧的 MAX_H 硬过滤，避免高地形无候选） |

## 4. 评估函数（scoreBoard，1 行攻击 = 100 分）

当前默认权重：

| 项 | 权重 | 说明 |
|---|---|---|
| 攻击 atk | +100/行 | 引擎 attackLines 原口径（四消/T-Spin/B2B/combo/全消） |
| 洞 holes | −20/格 | 2026-12-06 按用户方向下调，洞数不再主导 |
| cover | −2 | **口径 = 每列「最上方洞」埋深（截断 6）**，`COVER_TOPMOST=1`；旧口径「每个洞埋深求和」可设 0 回退 |
| 崎岖 bump | −1 | 相邻列高差 |
| 高度 | −30/行（maxH>15）、−200/行（maxH≥16）、maxH≥19 再 −200000 | 危险高度 |
| 非四消占井列 | −1000 | 有垃圾待受时可用紧急权重（默认同值） |
| 四消进度 | run 16/行（上限 4）、fill 12/格（底部 4 行除井列） | |
| 断 B2B | −0 | 默认放开，允许 Combo |
| 有垃圾待受消行奖励 | 攻击×160×gScale（gScale=min(3,1+garbage/6)） | `W_GARBAGE_CANCEL=1`：直接按**消行产生的攻击**给奖励，单消 0 攻击不奖励 |
| 存 I | +600 | 井深不够时 |
| hold-I 四消前瞻 | +50 | 换出来的块落点若能让「换回 I」立即四消（且清垃圾行） |
| DIG 模式 | 只算洞/cover/高度/崎岖 + 每行 60 | 不再算井列/填充项，避免危险局面被四消幻想拖住 |

**2026-12-06 cover 口径修正**：旧 cover 对同列每个洞累加同一摞实心格（多行垃圾封死时会到 200+），
改为「每列只看最上方洞的埋深、截断 6」后：44 seeds 随机垃圾存活 **68.2%→81.8%**、固定垃圾 **63.6%→86.4%**。

## 5. 当前水平（2026-12-06 实测）

- **随机种子单人固定垃圾（150 块）**：44 seeds/口径 随机垃圾 81.8%、固定垃圾 86.4%
  （4 行起每 6 波 +1 行，封顶 6 行；piece seed 随机、垃圾缺口随机/固定两种口径）。
- **对 Cold Clear（minNodes=2000，200 块上限，6 seeds）**：0 胜 4 负 2 平；2/6 能撑到 200 块上限，
  平均存活 165.5 块；**攻击仍明显低于 CC**（atkSent 48.8 vs 87.2）。
- **单人无垃圾**：回归里 150~300 块可稳定堆四消（golden 见 `tests/golden/`）。
- 规划耗时：p50 约 28~35ms（堆叠 beam 深度 4；有垃圾走旧 beam 时更高）。

## 6. 已知局限（这一轮已经证伪的方向）

- 静态地形项继续加权重基本到顶：洞数/高度/cover 大幅调整都在种子噪声内或更差；
- 照搬 CC 的静态特征（capped-square cover、burn rows、gap seal）**全部让随机垃圾存活变差**；
- 「跨列最上方洞」作为状态罚分有反向激励（填掉最容易的洞会让指标变差 → BOT 不填洞，存活 15~30%），
  作为候选奖励又会牺牲四消节奏（随机垃圾 45~50%）；
- 7 块硬降挖掘够不到「垃圾抬升后缺口列被旧堆封死」的洞，这是当前主要死因；
- 与 CC 的差距是架构级：CC 是 MCTS + 30+ 特征 + 深搜，本 BOT 是手写评估 + 4 层 beam。

## 7. 开关与实验项（全部默认关/保持生产行为）

- 已上线默认：`COVER_TOPMOST=1`、`STACK_BEAM_ON=1`、`STACK_OLD_FALLBACK=1`、`W_GARBAGE_CANCEL=1`；
- 保留但默认关：`W_COVER_SQ`、`W_BURN`、`W_GAP_SEAL`、`W_COVER_TOP`、`W_MIN_HOLE`、`DIG_MIN_HOLE`、
  `W_FILL_SHALLOW`、`W_FILL_DEEP`、`W_DIG_COST`、`RECOVER_ON`、`REPAIR_ON`、`RECOVERY_ON`、
  `DIG_GARBAGE_TRIGGER`、`DIG_RESCUE_V2`、`EFF_H_GARBAGE`、`W_RISE_HOLE` 等（见文件顶部常量区）。

## 8. 文件与回归

- 源码：`src/shared/deepseek-quad.js`；导出：`bots/DeepSeek-Quad.js`（`node tools/gen-bots.mjs`）。
- 相关测试：`tests/hold-i-quad.test.mjs`（hold-I 截图局面）、`tests/stack-beam.test.mjs`（beam 可执行/确定性）、
  `tests/battle-dig.test.mjs`（7 块无预算挖掘）、`tests/soft-landing.test.mjs`（tuck 落点）、`tests/simple.test.mjs`（同门对打 golden）。
- 一键回归：`node tests/run.mjs`（fast 10 套件，约 8~10s）；行为改动后 `node tests/run.mjs --update` 更新 golden；
- 构建：开发版页面外链 `src/shared/deepseek-quad.js`，改完刷新页面即可；分享版需 `node tools/build.mjs --share`。
