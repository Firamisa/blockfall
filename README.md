# 方块狂潮 · 工程结构

> 版本管理：[GitHub · Firamisa/blockfall](https://github.com/Firamisa/blockfall)（main 分支）

两个构建形态：

| 形态 | 文件 | 用途 |
|---|---|---|
| **多文件开发版** | 根目录 `方块狂潮.html` / `AI对打实验室.html` / `挖掘挑战.html` | 日常用。引擎用 `<script src>` 外链，浏览器缓存一次 |
| **单文件分享版** | `dist/*-单文件.html` | 发给别人 / 拷到别处，一个文件就能跑 |

> ⚠️ 根目录的 HTML 依赖 `src/`，**不能单独拷走**；要单独分享请用 `dist/` 里的单文件版。

## 目录

```
根目录
  方块狂潮.html / AI对打实验室.html / 挖掘挑战.html   开发版（外链 src/）
  dist/                      单文件分享版（--share 生成）
  build.cmd / test.cmd       一键构建 / 一键回归测试（Windows 双击即可，自带找 Node）

src/
  shared/
    engine.js                引擎（含 BOT-BEGIN/BOT-END 内联区 + Web Worker 客户端）
    bot/                     ★ BOT 规划器源码：按 manifest 顺序拼接的 16 个模块（见 docs/BOT-STRUCTURE.md）
      manifest.json          模块顺序 + 职责说明（构建时拼成页面内联区）
      00-core.js … 85-inner-plan.js
    ai-a-simple.js           简单攻击型 BOT（“一井四消”）：实验室 AI-A 默认使用
    bgm.js                   背景音乐（玩家页）
    coldclear/               Cold Clear wasm 适配（浏览器侧）
  pages/player|lab|dig/      各页面补丁 / 模板 / 样式 / manifest

tools/
  build.mjs                  构建：拼 BOT 模块 → 注入 BOT_FLAG_NAMES → 三页语法检查
  gen-bots.mjs               生成 bots/ 下「可导入」的独立 BOT 文件（--check 校验是否过期）
  audit-bot.mjs              BOT 代码体检：死函数 / 只读开关 / legacy 段 / 模块概况
  lib/bot-bundle.mjs         BOT 模块拼接器（Node 侧唯一取规划器源码的入口）
  sim/                       离线模拟器（Node，秒级）
    sandbox.mjs              vm 沙箱：engine.js 纯计算函数 + BOT 模块
    lib.mjs                  对战核心（7-bag/垃圾波/攻击/抵消）+ 规划器适配
    lab-sim.mjs              单人模拟（复刻实验室页 AI-A 全流程，6 种子 200 块 ~14s）
    vs-sim.mjs               双人/单人对战模拟（可插 current/simple/portfolio/oldbot/cc）
    planner-sim.mjs          规划器冒烟（秒级抓语法/TDZ/ReferenceError）
    cc/                      Cold Clear wasm（Node 侧）
    probes/                  构建同步检查、页面内联规划器提取、依赖扫描等探针

tests/
  run.mjs                    一键回归：fast(~10s) / --standard(~50s) / --full(~70s) / --update
  config.mjs                 套件定义（哪些模拟器跑哪些种子）
  normalize.mjs              golden 归一化（剔除计时，保留逐块决策/盘面哈希）
  golden/                    固定种子逐块 golden 快照（行为回归基线）
  bot-exports.test.mjs       bots/ 导出文件一致性 + 沙箱加载冒烟
  browser-smoke.mjs          --full：真实浏览器加载页面 + Worker 起来 + 对局推进

bots/                        可导入 BOT 文件（由 tools/gen-bots.mjs 生成，勿手改）
  AI-A-经典BOT.js            旧规划器完整导出（含依赖检查/基因/状态驱动）
  AI-A-简单BOT.js            简单 BOT 完整导出
  基准BOT.js                 手写示例/模板（界面「导入 BOT」可载入）

_debug/                      历史实验与浏览器探针（已大扫除，见 _debug/README.md）
  cdp.js / bench.mjs / run-*.ps1 / probe/   现在仍在用的浏览器驱动
  archive/                   历史产物压缩包（opt 调参扫描 969MB→45MB、历史目录→97MB）
  bot-refactor/              本次重构的审计报告（Qwen/GLM/机械工具）

docs/                        文档（BOT 结构见 docs/BOT-STRUCTURE.md）
demo/                        音效 / 配乐试听页（独立，不参与构建）
old/                         旧版整份文件（仅作回退参考，构建不引用）
```

## 常用命令

```bash
node tools/build.mjs            # 构建三个开发版，写回根目录
node tools/build.mjs --share    # 同时产出 dist/ 下的单文件分享版
node tools/build.mjs --check    # 只做语法检查，不写文件
node tools/build.mjs player     # 只处理某个页面

node tests/run.mjs              # 快速回归（~10s）：语法 + 逐块 golden
node tests/run.mjs --standard   # 标准回归（~50s）：+ 反噬/综合预设
node tests/run.mjs --full       # 完整（~70s）：+ 分享版构建 + 浏览器冒烟
node tests/run.mjs --update     # 行为确实改动后，更新 golden 快照

node tools/gen-bots.mjs         # 重新生成 bots/ 下可导入的 BOT 文件
node tools/gen-bots.mjs --check # 校验 bots/ 是否与当前源码一致
node tools/audit-bot.mjs        # BOT 代码体检（死函数/常量开关/legacy/模块概况）
```

Windows 下也可以直接双击 `build.cmd` / `test.cmd`（优先用系统 node，找不到就用 DSH 自带的）。

## 改 BOT 代码的正确姿势

1. 改 `src/shared/bot/` 下的模块（按职责找文件，见 [docs/BOT-STRUCTURE.md](docs/BOT-STRUCTURE.md)）；
   或改 `src/shared/ai-a-simple.js`（简单 BOT）；
2. **先跑快速回归**：`node tests/run.mjs`（约 10 秒，逐块 golden 会指出第一处行为差异）；
3. 行为确实要变 → `node tests/run.mjs --update` 更新 golden（并在 `docs/STATUS.md` 记录原因）；
4. `node tools/build.mjs --share` 产出开发版 + 单文件分享版；
5. 需要更新「可导入 BOT 文件」时：`node tools/gen-bots.mjs`。

改引擎 / 页面补丁的流程相同（引擎改完必须重新 `node tools/build.mjs`）。

### 开发版的一个特殊点

BOT 规划器（`src/shared/bot/` 模块拼接结果）在开发版里保持**内联**：Web Worker 需要读它的源码文本
（`BOT-BEGIN` … `BOT-END` 标记之间的整段）。引擎其余部分外链成 `_dev/script-1a.js` / `script-1b.js`。
引擎里的 `BOT_FLAG_NAMES`（Worker 同步的开关清单）也由 `tools/build.mjs` 按规划器源码**自动生成**，
不再手工维护（以前 134 个的手写清单长期与真实开关对不上）。

## 现状（2026-12-02 重构后）

- **BOT 已模块化**：原来的 `src/shared/bot-planner.js`（6616 行单体）拆成 `src/shared/bot/` 下
  16 个按职责命名的模块，`manifest.json` 定拼接顺序；拆分时用 sha256 验证过逐字节一致；
- **死代码已清**：删除 legacy 井位打法整段（170 行 / 11 函数）、2 个从未被调用的函数、
  6 个只声明不读的开关，以及 `*.vs-bak` 等陈旧备份；
- **测试提速**：新增 `tests/` 快速回归（固定种子逐块 golden），fast 约 10 秒；
  维护中的离线模拟器从 `_debug/` 移到 `tools/sim/`；
- **导出文件统一**：`bots/` 下不再有手工维护的 100KB×2 stale 快照，改由 `tools/gen-bots.mjs`
  从单一真源生成，并有测试防止过期；实验室页的「导出」按钮现在导出**自包含可导入**文件；
- **_debug 大扫除**：删掉 54 个泄漏的 headless Chrome profile（355MB），历史实验产物压缩归档
  （1.5GB → 约 150MB，其中 142MB 是压缩包），`cdp.js` 已修成跑完自动清理；
- **引擎/BOT 行为未变**：重构前后所有固定种子 golden 逐块一致（单人/对战/反噬/综合/简单 BOT）。

## 背景音乐

玩家页有一套 Trance 背景音乐（`src/shared/bgm.js`，纯 Web Audio 合成、无音频文件）：
140 BPM / A 小调 / Am–F–C–G，和现有消行音效同调域；所有乐器共用一条 16 分音符时钟，
按「地形高度 / 待受垃圾 / 连击 / 等级」实时开/关乐器层（《植物大战僵尸》式分层配乐），
濒危时跳过间奏直接进高潮。主旋律默认是 `fl`（8 小节、48 音、有切分），主音音色默认是 `v2` supersaw；
试听页可实时 A/B（旋律 fl / v6 / qwen / gem-a，音色 v2 / v1）。设置里可分别控制「背景音乐」「音乐音量」「动态配乐」。

- 交付说明与调试接口：[docs/bgm.md](docs/bgm.md)
- 单独试听 / 看分层：`demo/配乐试听.html`（等级 / 段落切换、分层开关、导出 WAV）
- 实验室页 / 挖掘挑战页不加载 `bgm.js`，引擎里的调用在它不存在时全部 no-op

## 注意：自学习会覆盖默认基因

两个页面共用 `localStorage["blockfall.bot.v1"]` 里学到的基因，会优先于默认值。想从干净状态开始：

```js
localStorage.removeItem("blockfall.bot.v1");
```

然后重开一局。
