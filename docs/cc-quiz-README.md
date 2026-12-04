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

旧的自绘页 `docs/cc-quiz.html` 已被本页取代（保留作对照）。
