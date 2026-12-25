# 方块狂潮 · 工程结构

> 版本管理：[GitHub · Firamisa/blockfall](https://github.com/Firamisa/blockfall)（main 分支）

两个构建形态：

| 形态 | 文件 | 用途 |
|---|---|---|
| **多文件开发版** | 根目录 `方块狂潮.html` / `AI对打实验室.html` / `挖掘挑战.html` | 日常用。引擎用 `<script src>` 外链，浏览器缓存一次 |
| **单文件分享版** | `dist/*-单文件.html`（本地生成，不进版本库） | 发给别人 / 拷到别处，一个文件就能跑；对外发布走 [GitHub Releases](https://github.com/Firamisa/blockfall/releases) |

> ⚠️ 根目录的 HTML 依赖 `src/`，**不能单独拷走**；要单独分享请用 `dist/` 里的单文件版（或直接从 Releases 下载）。
>
> 🗑️ CC 落点做题页已弃用：页面文件移至 `demo/`，不再参与构建，也不再产出分享版。

## 目录

```
根目录
  方块狂潮.html / AI对打实验室.html / 挖掘挑战.html   开发版（外链 src/）
  dist/                      单文件分享版（--share 生成，本地产物，不进版本库；对外发布走 GitHub Releases）
  build.cmd / test.cmd       一键构建 / 一键回归测试（Windows 双击即可，自带找 Node）
  联机测试.cmd               一键起本地联机服务器 + 打开本地玩家页（多人 → 混战 → 在线房间）

src/
  shared/
    engine.js                引擎（含 BOT-BEGIN/BOT-END 内联区 + Web Worker 客户端）
    bot/                     ★ BOT 规划器源码：按 manifest 顺序拼接的 16 个模块（见 docs/BOT-STRUCTURE.md）
      manifest.json          模块顺序 + 职责说明（构建时拼成页面内联区）
      00-core.js … 85-inner-plan.js
    deepseek-quad.js          对战 BOT 之一（位棋盘深搜重写版，稳定四消/保守档）：玩家页「对手 AI」/ 实验室 AI-A 使用
    hydrogen-tspin.js         对战 BOT 之二（整行位棋盘，高攻档，页面里叫 Hydrogen-TSpin）
    menu.js                   主菜单 / 全站启动器（首屏单人·多人 → 二级玩法 + 分层返回，三个页面共用）
    bgm.js                   背景音乐（玩家页）
    coldclear/               Cold Clear wasm 适配（浏览器侧）
    quiz/                    答题页题库数据
  pages/player|lab|dig|quiz/ 各页面补丁 / 模板 / 样式 / manifest
    player/melee.js           3~8 人混战（BOT 补位）+ 在线混战的对手面板 / 待生效攻击
    player/online.js          在线混战网络层（房间 UI 在混战开局设置里；场地/布局复用引擎+melee）

tools/
  server/
    relay-server.mjs          ★ 游戏内联机服务器：房间 / 全员准备 / 快照转发 / 攻击路由
    melee-online-server.mjs   第一轮「服务器权威」小样服务器（保留给 online.html + test-online.mjs）
    field-rules-node.mjs      从 engine.js 抽规则在 Node 里跑（旧权威服务器用）
    test-online.mjs           旧联机协议回归（攻击延迟 / 无伤害穿透）
    online.html               旧「联机小样」页（旧权威服务器的 / 仍可打开；relay 的 / 跳 /game）
  build.mjs                  构建：拼 BOT 模块 → 注入 BOT_FLAG_NAMES → 各页语法检查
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
  DeepSeek-Quad.js           对战 BOT 完整导出（策略与现状见 [docs/DEEPSEEK-QUAD.md](docs/DEEPSEEK-QUAD.md)）
  DeepSeek-Zero.js           学习版对战 BOT（policy prior，实验；由 _debug/bot-opt/export-zero.mjs 生成）
  基准BOT.js                 手写示例/模板（界面「导入 BOT」可载入）

_debug/                      调试与实验产物（本地保留，多数不进版本库）
  cdp.js / bench.mjs / run-*.ps1 / probe/   仍在用的浏览器驱动
  archive/                   历史产物压缩包 + 旧版快照（gitignore）
  bot-opt/                   BOT 调参与分析：arena 擂台、诊断探针、外部模型报告、交接简报
  cc-quiz/ cc-worst-moves/ screenshots/ root-misc/   各类调试产物（gitignore）

docs/                        活文档（BOT 结构见 docs/BOT-STRUCTURE.md）
  交接/                      交接文档（README.md 是索引；已完成/ 归档；img/ 截图；本地保留，不进版本库）
demo/                        音效 / 配乐试听页（独立，不参与构建）；含已弃用的 CC 落点做题页及其旧单文件版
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
   或改 `src/shared/deepseek-quad.js`（简单 BOT）；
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

## 主菜单与返回导航（2026-12-11）

以前「开始遮罩」= 主菜单：一排模式按钮（马拉松 / 大师 / 练习 / 人机对战 / 混战 / 反噬 / 核弹 / 垃圾训练）平铺，不区分真人数，也没有「退出」。现在是 `src/shared/menu.js` 这一份**全站启动器**：

- **两级导航**：首屏先选 **单人模式**（真人 1 人）/ **多人模式**（真人 ≥2 人），进去再选具体玩法；
  「混战」再往下一级是**开局设置**（人数 3~8 + 对手 PPS）。面包屑 + 「← 返回」+ <kbd>Esc</kbd> 都能逐级退回；
- **随时回主菜单**：顶栏最左侧常驻「← 主菜单」（已在主菜单时隐藏）。对局中点击会先问
  「放弃本局并返回主菜单？」，选「继续游戏」不丢进度；暂停 / 结算遮罩里也有一枚「返回主菜单」。
  <kbd>Esc</kbd> 的优先级：先关设置弹窗 → 再退一级菜单 → 对局里仍然是暂停/继续；
- **多人模式**：只有一个 **混战**；其余玩家由 BOT 补位，玩家页的混战开局设置里还能
  **加入在线房间**和真人同场。玩家页多人卡片角标是**「可加在线房间」**；其它页没有
  `online.js`，仍显示「联机开发中」。用法见下面「混战 + 在线房间」一节；
- **跨页启动**：单人模式里也列出 AI 对打实验室 / 挖掘挑战，点一下直接跳过去；
  跳到玩家页的玩法用 `#play=<玩法>`（落地即开局），跳到混战设置用 `#menu=melee`；
  **CC 落点做题页已弃用**：不再出现在菜单里，页面文件已移至 `demo/`（不再参与构建，根目录直链失效）；
- 四个页面（玩家 / 实验室 / 挖掘 / 答题）都挂了同一个菜单：玩家页首屏就是主菜单；
  实验室 / 挖掘 / 答题页保持「打开即进入自己的流程」，顶栏「← 主菜单」把启动器盖上来时
  **对局会暂停**，点 ✕ 或空白处关掉菜单就继续（这几页不丢进度）。

实现与交互细节见 [`docs/交接/已完成/HANDOFF-20261211-main-menu.md`](docs/交接/已完成/HANDOFF-20261211-main-menu.md)；
回归覆盖在 `tests/browser-smoke.mjs` 第 11 项（单人/多人两级、返回、确认框、混战人数、中途退出）
与第 24 项（混战设置 → 在线房间 → 全员准备 → 真人/BOT 快照 → 退出）。

## 手感与输入（2026-12-11）

- **DAS 按下那格被挡住不会丢**：按住方向键贴墙/贴方块时，被挡住的那 1 格会记住；局面一变
  （下落一格、旋转、左右移动、出块）就**立刻补上**，不等 DAS 充满。补上后 DAS 计时不变。
- **防止误硬降**（设置 → 手感参数，默认开 / 50ms）：**自动锁定**后的一小段时间内按硬降键不生效，
  避免「这一块刚自己锁上、下一块刚出场就被连打的硬降键秒落」。只有「出块间隔」比窗口短时才看得出来
  （出块间隔更长时，下一块出场时窗口早就结束了）；硬降造成的锁定不算，连按硬降不会被自己挡住；
  可调窗口 0~200ms，0 = 关闭。实验室 AI / 自测脚本的硬降走 `hardDrop(true)`，不受影响。
- **重开防误触**（对局中）：顶栏「重开」单击只提示（红框 + toast），**双击**或**按住不放**（按钮底部
  进度条走满，650ms）才重开；`R` 键改成**连按两次**（2 秒内，第一次只提示）。不在对局中（还没开始 /
  已结算）时单击「开始」照常立刻开局。
- **锁定重置次数口径**（已审计）：左移 / 右移 / 顺转 / 逆转 / 180° 翻转成功各消耗 1 次重置、清空锁定计时；
  被挡住的操作不消耗；落到新的最低行会把次数补满；tap 补上的那 1 格同样计 1 次；
  按住不放的 DAS 续移每移动一格计一次；**空中横移也会计数**（引擎原有口径）；次数用尽时移动照常发生，
  然后强制下落补满或原地锁定。

细节见 [`docs/交接/已完成/HANDOFF-20261211-das-tap.md`](docs/交接/已完成/HANDOFF-20261211-das-tap.md) 与
[`docs/交接/已完成/HANDOFF-20261211-hard-guard-reset-audit.md`](docs/交接/已完成/HANDOFF-20261211-hard-guard-reset-audit.md)。

## 软降补落（2026-12-12）

- 按住软降时如果方块本来贴地/被挡，后来因为横移、旋转或局面变化重新出现下落空间，
  会在同一帧立刻补落 1 格（不等下一个 SDF 间隔），之后继续按 SDF 匀速下落。
- 横移时**每走一格都会检查一次**；补落后 `grounded` 变 false，同一帧后续格不再触发，
  所以一帧最多补落 1 格；补落那一帧不再叠加整帧 `dt`，SDF 从补落时刻重新计时。
- **自然重力到 20G（马拉松 19 级起）**：不再逐格显示下落过程，直接落到支撑面；补落也直接落地。
  其他等级仍按重力间隔逐格下落。
- 回归：`node tests/run.mjs --only=softdrop`（`tests/softdrop-catchup.test.mjs`）。

## 开局倒计时（2026-12-12）

- 训练场（练习 / 反噬 / 核弹 / 垃圾训练）之外的玩家页模式：**马拉松、大师、人机对战、混战**，
  点开始后先重置空场地 / HOLD / NEXT，第一块延迟到 **3-2-1** 倒计时结束才出；倒计时数字显示在场地正中。
- 倒计时期间输入照常接收；因为没有当前块，不会误操作。方向键按住会计入 DAS 蓄力，
  旋转 / 暂存按预输入规则锁存，第一块出现时直接结算；软降也会接上。
- 训练场模式直接开始；实验室 / 挖掘页、自测脚本不经过倒计时。
- 顶栏「重开」/ R 键重开也走同一个倒计时（训练场模式除外），不再瞬间清空本局。
- 在线混战仍走自己的准备 / 倒计时流程。

## 人机对战 PPS 控速（2026-12-12）

- 「PPS 控速」预设按**混战规则**：1 级下落 1000ms/格、锁定 500ms、重置 15 次。
- 攻击额外带 **500ms 待生效**：消行打出的攻击先进待生效队列，到点才进攻击条；
  期间可被自己的消行抵消，0 消行落块只吃已生效的波，不会提前抬垃圾。
- 待生效波在攻击条上以 50% 透明度显示；其他预设（领先 2 块 / 绝对回合制）仍即时生效。

## 大师模式（2026-12-12）

- **全程 20G**：`speedMs()` 固定返回 20G；下落同样是“直接落到支撑面”，软降补落也适用。
- **从 M10 开始**：内部等级 20 = M10（锁定延迟 491.6ms），每 10 行升一档，
  40 = M30（91.6ms），之后封顶；等级只影响锁定延迟，不影响速度。
- 马拉松 20–40 级使用同一张锁延表（M10–M30）；19 级及以前仍用设置里的锁定延迟滑块。
- **单独排行榜**：大师成绩存在 `blockfall.records.master.v1`，设置 → 本地记录里用
  「马拉松 / 大师」切换；清空记录也按当前榜单独清。
- 消行延迟仍由设置里的「消行延迟」控制，不做逐级表。

## 3~8 人混战（2026-12-11，先只做电脑端）

玩家页主菜单「多人模式 → 混战」+ 人数（3~8）：

- **你的场地**保持和单人模式完全相同的尺寸（`layout()` 的 melee 分支用同一套宽度预算 + 满高）；
- 其余玩家由 **BOT** 代替，排在右侧网格里，**最多 2 行**（8 人 = 4 列 × 2 行、5~6 人 = 3×2、4 人 = 2×2）；
  每块场地 = **攻击条 + Board + HOLD + NEXT + 名字（场地下方）**，攻击条始终显示；
  其他玩家的 HOLD 方块上下、NEXT 方块上方各留 **0.5 行**（方块与预览框之间的留白；你自己的布局不变）；
- 其他玩家把垃圾行发给你时，会按对方这次消行**完整重放**同一套音效（消除音含 B2B 音级、B2B 镲、连击、全消）；对手会**随机使用不同 BOT**（DeepSeek-Quad / Hydrogen-TSpin / DeepSeek-Zero，面板名标出类型）；
  开始界面可设「其他玩家 **块/秒**」（PPS，默认 1.2），HUD 显示当前值；
- 面板只有两档：**完整（HOLD + NEXT 都显示）**或**紧凑（HOLD + NEXT 同时隐藏）**，
  没有「只藏一个」的中间态；人数多、格子放不下完整面板时整体退到紧凑档（棋盘永远显示，8 人时约 14px/格）；
- 所有场地（你 / 1v1 的 BOT / 混战里每个对手）共用 **`FieldView`** 一份渲染实现，
  加玩家 = 多建一个 `makeBotField()` 实例，不再复制绘制代码；每个玩家都有自己独立、完整的 7-bag 序列；
- **BOT 规划在 Web Worker 里跑**（2026-12-11）：按 BOT 类型开 Worker（Quad / Hydrogen-TSpin /
  DeepSeek-Zero；同类型有多个 BOT 时最多并列 3 个轮流用），主线程只收发消息 + 推进动作。
  以前 7 个 BOT 都在主线程同步规划，同一帧里几个 BOT 一起锁块会把整帧拖到 80~250ms ——
  这就是 8 人混战卡的根因（实测 8 人全 Zero：49fps / 最长帧 250ms → 60fps / 16.8ms、
  长任务 5 次 → 0 次）；Worker 源码由构建注入 `window.__BOT_WORKER_SRC`
  （`file://` 下 Worker 不能加载本地文件），起不来 / 报错 / 超时自动回退主线程同步规划。
  细节见 [`docs/交接/HANDOFF-20261211-melee-workers.md`](docs/交接/HANDOFF-20261211-melee-workers.md)；
- 简化互打：消行攻击先抵消自己的待受，剩下的随机打给一名存活对手，**顶出即淘汰**，最后一人获胜；被顶出的场地（含你自己）会标出**最终名次**，你出局后会继续观战到整场结束；
  攻击进入攻击条后有 **500ms 生效延迟**（期间 50% 透明、仍可被抵消）；
- **受击来源**：谁把垃圾行打到你身上，谁的面板就**黄底闪 1s**（1v1 是 BOT 场地黄框）；
  攻击条的每一波严格按场地的行高对齐，多波叠在一起也不会从第 2 波起往上漂。
  攻击条**不显示行数** —— 已有「垃圾行抬升预览」和「方块阻挡预警」能直接看到将受高度与危险；
  细节见 [`docs/交接/已完成/HANDOFF-20261211-attack-source.md`](docs/交接/已完成/HANDOFF-20261211-attack-source.md)；
- 序列：**「同序列」开启时每名玩家的第 N 块完全相同**；关闭时每人独立 7-bag，**同一 seed 可复现每人的序列**；
- 规则是**马拉松 1 级**（不是 0G 回合制）：1000ms/格、锁定延迟与重置次数生效、等级固定 1 不升级；
  **BOT 场地同样按 1 级速度下落 + 锁定延迟**（1v1 仍是 0G）；
  其他玩家是 BOT，速度用 **PPS（块/秒）** 控：每放下一块算平均 PPS，超速只延迟「下一块的输入」，出块不延迟；
  BOT 的**动作节拍**：软降 20ms、其它 30ms（按时间累加调度，不会被帧率量化成 33ms）；
- 移动端适配是明确的待办，其余待办见 [`docs/交接/TODO-20261211-melee.md`](docs/交接/TODO-20261211-melee.md)；实现细节见 [`docs/交接/已完成/HANDOFF-20261211-melee-fields.md`](docs/交接/已完成/HANDOFF-20261211-melee-fields.md)。

## 混战 + 在线房间（2026-12-12 第三轮）

**一句话**：双击根目录 `联机测试.cmd` → 自动打开本地 `方块狂潮.html`（保留原设置）→
**多人模式 → 混战 → 开局设置** → 在「在线房间」里填服务器/名字 → 加入 →
所有人点「我准备好了」→ 3 秒倒计时开打。人数里空出的位置由 BOT 补。
局域网朋友打开 `http://<你的IP>:8787/game`。

- **没有独立的在线场景**：房间表单就在原来的「混战 · 开局设置」里，用的还是原来的
  **总人数**（3~8）和**对手速度**（BOT PPS）控件；「＋ 添加 BOT」就是加人数。
  开局后菜单关闭，直接是原来的混战布局（你的引擎主场地 + 右侧对手面板），
  没有顶栏 chip、没有自定义结算卡；暂停/重开在在线局里隐藏。
- **复用引擎 / 混战**：在线和混战共用 `Melee.enter(n, { online:true, remotes, net })`；
  `buildPanels / layoutBots / drawPanel / youStaged / playerAtk / FieldView` 全是混战那一份，
  你的输入/下落/锁定/渲染/音效/HUD 全是 `engine.js`；`online.js` 只做网络与数据源适配。
  游戏设置（键位 / DAS / ARR 等）仍走顶栏「键位 / 设置」的原引擎弹窗。
- **BOT 在服务器上跑**：`relay-server.mjs` 用 `field-rules-node.mjs`（同一份引擎规则）+
  `tools/sim` 的 DeepSeek-Quad 规划器跑 BOT，按房间「对手速度」节流；BOT 的棋盘、攻击、
  出局名次都随 `/state` 快照下发。真人客户端只跑自己的引擎，服务器转发快照/攻击。
- **全员准备才开局**：加入是房间不是开局；真人全部就绪 → 服务器 3 秒 countdown →
  才启动引擎；倒计时里取消准备会回等待；对局中加入的人等下一局；只剩 1 人结束本局，
  3 秒后回到同一个混战开局设置。出局名次由服务器算。
- **启动服务器**（三选一）：双击 `联机测试.cmd`（`--lan` 允许局域网，`--dist` 改用单文件版）
  会起 relay 并打开**本地玩家页**；或 `node tools/server/relay-server.mjs --open`
  （`--port=` / `--host=` 可调）；也可以直接双击根目录 `方块狂潮.html`（relay 所有响应带 CORS，
  `file://` 能连）。一台电脑多开：房间表单里有「再开一个窗口」；局域网：`--lan` 后朋友开
  `http://<你的IP>:8787/game`。
- **设置是按 origin 存的**：`file:///.../方块狂潮.html` 和 `http://127.0.0.1:8787` 是不同 origin，
  localStorage 不互通，所以直接开 `/game` 会看到默认设置。`联机测试.cmd` 现在默认打开本地
  玩家页，保留你原来的键位/DAS/设置；如果你平时用 `dist` 的单文件版，运行
  `联机测试.cmd --dist`。局域网朋友第一次用 `/game` 是默认设置，设一次即可。
- **架构取舍**：真人场地是客户端权威（引擎本地跑，手感/音效完全一致，但可作弊）；
  BOT 由服务器权威。旧的「服务器权威 + 客户端只渲染快照」小样仍保留在
  `tools/server/melee-online-server.mjs` + `online.html` + `test-online.mjs`，作为对照和
  `online` 套件回归，不是游戏内入口。
- **攻击**：真人消行把 rows/已抵消/left/info 报给服务器；服务器给目标 **500ms 待生效**，
  客户端从 `/state` 的 `pending` 自己计时成熟；取消按 wave id 精确撤回，迟到波用 claim。
  高延迟下「已经成熟才到的波」边界仍存在。
- **已知限制**：真人客户端权威（可作弊/改规则）；断线靠 60s 超时或 pagehide leave，
  没有重连恢复；一个房间、没有房间码/观战；对手快照 10Hz；在线局禁用暂停/重开。
- **自动化测试**：`node tests/online-game.test.mjs`（relay：准备/倒计时/快照/攻击/
  出局名次/中途加入/leave/服务器 BOT）+ `node tools/server/test-online.mjs`（旧权威协议）；
  浏览器第 24 项：混战开局设置 → 加入房间 → 全员准备 → 倒计时 → 引擎落块 →
  真人/BOT 快照 → 攻击 → 结算 → 回设置。套件 `online` / `onlinegame`。
- 交接文档：[`docs/交接/HANDOFF-20261212-melee-room-bots.md`](docs/交接/HANDOFF-20261212-melee-room-bots.md)。
- 交接文档：[`docs/交接/HANDOFF-20261212-online-ready-relay.md`](docs/交接/HANDOFF-20261212-online-ready-relay.md)。

## 背景音乐（J-Trance v14 完整曲）

玩家页带一首 **可直接作为完整作品播放的 J-Trance 曲**（`src/shared/bgm.js`，纯 Web Audio 合成、无音频文件）：
**140 BPM / F# 小调 / 176 小节 ≈ 5:05**，
曲式 `Intro 16 → Verse 16 → VerseB 16 → Build1 16 → Drop1 32 → Break 16 → Build2 16 → Drop2 32 → Outro 16`（不转调）。

- **游戏模式不依赖 Outro**：Intro→Drop2 播一遍后，在 **Build1–Drop2** 之间持续循环；全曲试听/全曲模式才播 Outro；
- **v14 混合编曲**：v13 骨架 + v12 的 Build1/Build2/Drop 鼓组；Drop1 鼓组第 1 小节全出、后 16 小节反拍 Bass、
  P3/P4 用瞬态更强的 snap Snare + v7 Clap；Hats / MidBass 全曲 v7 音色（MidBass 保持 16 分）；
- **Drop 新增 crystal 高频晶莹钢琴层**：跟 Bass 根音 + 4 个八度，落在第 2/4 拍的反拍（16 分步 6/14）；
- Drop1 前 16 小节 Piano 与后 16 小节同为 chords 写法，音量对齐主音；Drop Bass 统一到 0.24（与 Verse 同水平）；
- **全曲不用 Choir**（与 Strings 定位重叠）；descant M8 保留为高音旋律线；
- 母带链：pre-clip 0.72 → soft clip → limiter → makeup 1.50；离线渲染峰值 Drop1 0.842 / Drop2 0.846 / Outro 0.531（<0.95）；
- 游戏内曲式固定不跳段，局势风险等级只控制第 2–4 级加花层（详见 `docs/bgm.md`）；
- 设置里可分别控制「背景音乐」「音乐音量」「动态配乐」。

- 试听：`demo/J-Trance-v14.html`（全曲）；地址后加 `?loop=1` 听 Build1–Drop2 游戏循环
- 逐段旋律/音色编排表：[docs/交接/已过时/bgm-arrangement-v12.md](docs/交接/已过时/bgm-arrangement-v12.md)（v12 历史，已归档；v14 差异见交接文档）
- 引擎接口 / 调试 / 验证记录：[docs/bgm.md](docs/bgm.md)
- v14 合并/尾奏/crystal 记录：[docs/交接/HANDOFF-20261210-bgm-consolidation.md](docs/交接/HANDOFF-20261210-bgm-consolidation.md)
- 实验室页 / 挖掘挑战页不加载 `bgm.js`，引擎里的调用在它不存在时全部 no-op

> 试听页提示：点「播放完整作品」从 Intro 听到 Outro；右上音量默认 85%（游戏内默认 55%）。
> 「导出 WAV」走离线渲染，比实时慢，页面会显示提示。


## 注意：自学习会覆盖默认基因

两个页面共用 `localStorage["blockfall.bot.v1"]` 里学到的基因，会优先于默认值。想从干净状态开始：

```js
localStorage.removeItem("blockfall.bot.v1");
```

然后重开一局。
## 千星奇域 2D + Lua 移植（2026-12-12）

《原神》千星奇域版的移植在 `qxqy/blockfall/`：`game.lua` 是唯一真源（规则/视图/输入），
`blockfall.save.json` 是千星沙箱模拟器存档，`tests/rules_test.lua` 是不依赖模拟器的规则回归（14 项）。
模拟器插件已装（`dsh-plugin-beyond-simulator`），`qxqy_studio_*` 工具可用。
**现状**：单人模式可在模拟器完整游玩；多人接收链路已通、发送链路待实测；音效/结算/真机导入未做。
细节与踩坑见 [`docs/交接/HANDOFF-20261212-qxqy-blockfall.md`](docs/交接/HANDOFF-20261212-qxqy-blockfall.md)
与 [`qxqy/blockfall/docs/tech-architecture.md`](qxqy/blockfall/docs/tech-architecture.md)。
