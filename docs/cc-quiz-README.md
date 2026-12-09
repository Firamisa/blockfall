# CC 落点做题（独立页）

打开：`CC落点做题.html`

这是独立页面，但**复用游戏引擎与玩家页样式**，不是自绘棋盘：

- 引擎：`src/shared/engine.js`（同一套真实碰撞/旋转/踢墙/渲染/HOLD/NEXT）
- 样式：`src/pages/player/style.css` + `src/pages/quiz/style.css`
- 题库：`src/shared/quiz/quiz-data.js`（30 题，内嵌，不需要请求）
- 页面脚本：`src/pages/quiz/script-quiz.js`

## 规则

1. 每次打开随机顺序出题；
2. 落子前只显示真实引擎盘面、当前块、HOLD、NEXT，不显示 BOT/CC；
3. 你落子后，按 CC root candidates 排名自动判定：
   - 你更好 / BOT 更好 / CC 无法区分；
4. 可点「看我的 / 看 BOT / 看 CC top1」切换真实引擎盘面；
5. 结果可导出 JSON。

## 操作

- ← → 移动，↓ 软降
- Z / X 旋转
- 空格 硬降
- C 暂存
- 落子后点「下一题」

## 实现

- 载入题目时直接写引擎的 `board/cur/holdType/queue`，真实引擎渲染与手感；
- 0G（练习模式）给足思考时间；
- 锁定瞬间由引擎 hook 回报真实落点，不靠轮询；
- 双方落点按绝对格子集匹配 CC 候选，CC 排名更靠前者胜；
- 双方都在候选外 → CC 无法区分。

## 重建

```bash
node tools/sim/cc/quiz-gen.mjs      # 生成 _debug/quiz/questions.json
# 用生成结果更新 src/shared/quiz/quiz-data.js
node tools/build.mjs quiz           # 生成 CC落点做题.html
```

旧的自绘页 `_debug/cc-quiz/cc-quiz.html` 已被本页取代（保留作对照；它是 `tools/sim/cc/quiz-html.mjs` 的生成物，属调试产物，不放在 docs/）。

## 重要修正（CC 输入队列）

CC 的输入队列约定是 **next = [当前块, 后续队列...]**。之前生成题库时漏了当前块，
CC 实际把 NEXT 第一块当成当前块，所以候选/落点对不上当前块；HOLD 看起来也就更奇怪。

现在已修正并重新生成题库：

- 题目快照在 BOT 落子前取：cur / hold / canHold / next / pieces；
- CC 输入固定为 `[cur.type, ...next]`；
- 验证：每个 hold=false 候选的块 = 当前块，hold=true 候选的块 = HOLD 块；
- 页面对需要 Hold 的候选会标「需先按 C 换牌」。

旧的 top-K 排名报告也受同一 bug 影响，需重新跑。

## 导出字段（2026-12-04 之后）

导出的每题记录包含：

- `question`: 当前块 / HOLD / NEXT / canHold
- `user`: 你的落点 type/rot/x/y/cells
- `bot`: BOT 落点、rank、是否用了 Hold
- `ccTop`: CC top1
- `userRank` / `botRank` / `verdict`

同档会显示「同档 CC #N」，双方都不在候选外才显示「双方都在候选外」；一轮 30 题结束会停止，不再循环重复。

## 种子自动生成（2026-12-04 更新）

- 页面内置浏览器版 CC top-K wasm 与 BOT 规划器；
- 输入种子 → CC 完整打一局**垃圾测试约 200 块**（CC 自己换 HOLD、自己清垃圾）；记录第 15 块之后的每个局面，再固定随机抽 30 题；每题另算 BOT 落点与 CC top-K 候选；
- **同一个种子生成完全相同的题**（盘面/当前块/HOLD/NEXT 已验证一致）；
- 每次打开默认随机种子；改种子后点「生成新题」即可换一组；
- 由于题目是现场生成的，页面不再依赖固定 30 题；固定题库只作为生成失败兜底。

## 坐标修正

种子生成器早期用引擎 `occupied()` 直接把 CC 候选的 x/y/rotation 换算成格子，锚点/旋转偏移与 CC 不一致，
会与盘面重叠。现已改用 CC 的 `BASE_CELLS + ROTEN` 映射（与 Node 探针一致），
并验证候选格子：盘面重叠 0、hold=false 的块=当前块、hold=true 的块=HOLD 块。

## T-Spin 4 块题（2026-12-04）

- 地表仍由 CC 完整打垃圾测试约 200 块产生；
- 记录 CC 实际打出 **T-Spin** 的块 P，并把题目局面回退到 **P-4**（T-Spin 前 4 块）；
- 页面让你和 BOT 各从该局面打 **5 块**（P-4、P-3、P-2、P-1、P，第 5 块才是 T-Spin）；你由引擎检测真实 T-Spin，BOT 由生成器预演 5 块并检测；
- CC 原局的 T-Spin 目标在落子后揭示；
- 因为一局里实际 T-Spin 事件有限，每个种子通常生成约 20~25 题（上限 30），页面会显示实际数量；
- 单块落点题仍可在「题型」下拉里切换。

## 可操作性修复

- 生成期间显示遮罩「正在生成题目」，避免看起来能操作但实际没有当前块；
- 不再强制隐藏引擎暂停遮罩：按 Esc/P 暂停后能看到并恢复；
- 顶出会自动结算并允许下一题；
- 题目载入后自动 focus 页面。

本页复用玩家页的真实引擎与样式（engine.js/player style），没有引入 AI 对打页的 BOT 补丁代码。

## CC 解法回放 + Mini T-Spin 统计（2026-12-04）

- 每题保存 CC 从第 P-4 块到第 P 块（T-Spin）的 5 步解法，含每步落子和该步后的盘面；
- 结算面板显示「CC 5 步解法」按钮，点击可在真实引擎里回放任意一步；
- T-Spin 统计拆成 **Full T-Spin / Mini T-Spin** 两项，分别计次数和行数：
  - 用户侧由引擎 spin 的 mini 标记判定；
  - BOT 侧按同样的前角规则检测；
  - CC 原局目标也显示是 Mini 还是 Full；
- 导出 summary 增加 userFullTs / userMiniTs / botFullTs / botMiniTs。

## 垃圾行与面板高度修正（2026-12-04）

- T-Spin 题只截取同时满足以下条件的局面：
  - 开局时 garbage=0（没有待受垃圾）；
  - 之后 5 块内不会触发新的垃圾波（nextWave > pieces+4）；
- 题目不会再出现“接下来会涨垃圾行”的情况；
- CC 5 步解法按钮固定在结算面板内；
- 结算卡片设置 max-height: calc(100vh - 32px) 并内部滚动，展开解法/5块列表不会再撑出屏幕高度。

## T-Spin 判定语义修正（2026-12-04）

- 题目只保证「回退后的 5 块内存在 T-Spin 机会」，不要求必须第 5 块才做；
- 5 块内任意一步做出 T-Spin 都计入成绩；
- CC 的 5 步解法只是参考解，不是唯一解，也不会因为提前 T-Spin 而扣分；
- 结算显示双方「首次做出 T-Spin 的步数」；
- CC 参考解法按钮点击只用于查看盘面。
