# CC 落点做题页（你 vs BOT）

打开：`docs/cc-quiz.html`

## 规则

1. 随机出一道中期局面题（来自 BOT 垃圾训练对局，30 题/次，顺序每次随机）；
2. 落子前**只显示盘面、当前块、HOLD、NEXT**，不显示 BOT 和 CC；
3. 你用方向键/旋转/硬降放下一块；
4. 落子后显示：
   - 你的落点（橙色）
   - BOT 的落点（青色描边）
   - CC top1（蓝色描边）
   - 双方在 CC root candidates 里的排名
5. 由 CC 排名自动判定：**谁的排名更靠前，谁更好**；双方都不在候选列表时显示「CC 无法区分」。

## 操作

- ← → 移动
- ↓ 软降
- Z / X 逆/顺时针旋转
- 空格 硬降
- C 暂存
- 落子后点「下一题」

## 数据口径

- 题目由 `tools/sim/cc/quiz-gen.mjs` 生成：BOT 垃圾训练，筛 maxH≤13、10～80 块的中期局面；
- CC 候选由独立 `coldclear-topk.wasm`（minNodes=2000）查询，最多 64 个 root candidates；
- 双方落点都按 **绝对格子集合** 匹配 CC 候选，避免坐标/旋转差异；
- 题目内嵌在 HTML 中，不需要联网或启动服务器。

## 重建

```bash
node tools/sim/cc/quiz-gen.mjs   # 生成 _debug/quiz/questions.json
node tools/sim/cc/quiz-html.mjs  # 生成 docs/cc-quiz.html
```

## 局限

- CC 排名只反映 CC 在当前搜索预算下的 root candidates，不是绝对最优；
- 若双方都在 topN 外，当前判为「无法区分」；后续可以扩大候选或引入 CC 评分继续区分；
- 这是分析/教学页，不改变游戏内 BOT。

## 实验室页集成（推荐）

`AI对打实验室.html` 已内置做题模式（真实引擎/棋盘/操作）：

1. 打开实验室页；
2. 展开「实验 / 调试」；
3. 勾选 **做题模式**；
4. 用真实引擎的键盘/按钮放一块；
5. 锁定后下方显示 **CC 判定：你更好 / BOT 更好 / CC 无法区分**，可点「看我的盘面 / 看 BOT 盘面 / 看 CC top1」切换到真实引擎盘面；
6. 点「下一题」。

题目数据在 `src/pages/lab/quiz-data.js`（30 题，内嵌为脚本），不需要额外请求。
