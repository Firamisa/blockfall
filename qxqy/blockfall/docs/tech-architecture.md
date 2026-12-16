# 方块狂潮 · 千星奇域（2D + Lua）技术架构

> 版本：2026-12-12 第一版（单人 P0 + 多人半成品）
> 代码单一真源：`qxqy/blockfall/game.lua`（约 1230 行）；存档：`qxqy/blockfall/blockfall.save.json`

## 1. 职责划分

| 层 | 载体 | 职责 |
|---|---|---|
| 规则 | `game.lua` 第 1–8 节 | 棋盘 / 7-bag / SRS 踢墙 / 生成与 Clutch / 移动 / 锁定 / 消行 / 计分 / 等级 / 速度 / DAS-ARR / 软降补落 / 抬垃圾 |
| 视图 | `game.lua` 第 9 节 `view` | 全部控件都由 Lua 实例化：棋盘格、网格线、HOLD/NEXT 迷你格、HUD、触摸按钮、结束文字 |
| 输入 | `game.lua` 第 10 节 | 键盘（奇匠按键 + 玩法按键，含多种别名）→ `pressShift/releaseShift/tryRotate/hardDrop/doHold`；触摸按钮走 CursorDown/Up/Click |
| 生命周期 | `game.lua` 第 11 节 | `OnStart` 建视图 + 绑输入 + 开局；`OnUpdate(dt)` 驱动主循环（显式 `script:EnableUpdate(true)`） |
| 服务端 | 模拟器「服务端逻辑」1 条规则 | `BF_Atk` → 广播 `BF_Hit`（参数原样透传），见存档 `serverLogic` |
| 测试 | `tests/rules_test.lua` | 不依赖模拟器的规则回归（luanode CLI 直接跑） |

## 2. 控件与模板（客户端控件模板列表）

| 索引 | 名称 | 用途 |
|---|---|---|
| 1073742100 | Lua实例化面板 | 遗留示例模板（未使用，保留） |
| 1073742101–1073742104 | 模板标题 / 图标 / 按钮 / 按钮文字 | 遗留示例模板的子控件（未使用） |
| 1073742105 | imageWithFill | 未使用 |
| 1073741908（真机）/ 1073742106（模拟器） | imageWithoutFill | **唯一图片模板**：`SetImage("StaticReference", 100001)` 变成 rect 图元，再用 `imageColor` 上色 → 所有格子、面板底、网格线 |
| 1073741909（真机）/ 1073742107（模拟器） | T_Text | **裸文本框**：HUD / HOLD / NEXT / 结束文字 |
| 1073741853（真机）/ 1073742108（模拟器） | T_Btn | **裸按钮**：手机触摸按钮（左/右/下/转/落/H/R） |

> 图元 ID：`100001=rect`、`100002=circle`、`100003=triangle`、`100004=fourstar`、`100005=fivestar`、`100006=ring`。

## 3. 服务端变量与信号

| 名称 | 方向 | 参数 | 说明 |
|---|---|---|---|
| `BF_Atk` | 客户端 → 服务器 | `[rows:Int, token:String]` | 消行产生攻击时发送；`token` 是每个客户端 OnStart 生成的随机串 |
| `BF_Hit` | 服务器 → 客户端 | `[rows:Int, token:String]` | 服务端规则把 `BF_Atk` 原样广播给 `AllPlayers`；客户端用 token 过滤掉自己 |

客户端注册：`script:RegisterServerSignalHandler("BF_Hit", function(name, params) ... end)`
（**回调签名是 `(signalName, params[])`，不是 `(rows, token)`**——第一版踩过。）

## 4. 关键数据流

```
键盘/触摸 ──► pressShift/tryRotate/hardDrop/doHold
                     │
                     ▼
             规则层（board / cur / held …）
                     │  lockPiece → applyScore
                     ├──► view.refresh()（只改可见性 + imageColor，不重建控件）
                     └──► game.ServerSignal("BF_Atk") → 服务端规则 → BF_Hit → 其他客户端
                                                              └──► pendingGarbage → 下次 spawn 前 riseGarbageRows
```

## 5. 与 engine.js 的对应关系

| engine.js | game.lua | 说明 |
|---|---|---|
| `COLS/ROWS/FIELD_ROWS/BUF/TOT/SPAWN_UP/MAX_FALL` | 同名常量 | 一致 |
| `BASE_MATRIX` / `SHAPES` / `occupied` | 同名 | 0 基格坐标，旋转顺序一致 |
| `KICK_JLSTZ` / `KICK_I` / `KICK_I_PLUS` / `KICK_180` / `kickTable` | 同名 | 逐项一致（默认 SRS+） |
| `TYPES` / `COLOR` | `TYPES` / `COLOR_HEX` | 配色一致（`#2ee6f6` 等） |
| `DEFAULT_TUNE.das/arr/sdf/lock/resets/spawnWait/clearWait` | `tune` | 150 / 40 / 30 / 500 / 15 / 80 / 220 |
| `refill/takeType/ensureQueue` | `refill/ensureQueue` | 7-bag；xorshift32 固定种子可复现 |
| `findSpawnSpotOn/findSpawnClutchOn` | 同名 | 生成位向上 2 格 + Clutch 无限上抬 |
| `tryMove/tryRotate/tryRotate180/touchLockReset/exhaustLockResets` | 同名 | 锁定重置次数口径一致 |
| `lockPiece/detectSpin/tSpinCornersOn` | 同名 | T-Spin / mini 判定一致 |
| `applyScore` | 同名 | 计分表、B2B ×1.5、Combo、Perfect Clear 一致 |
| `speedMs/fallInterval/fieldStepFall/softDropCatchUp` | 同名 | 20G 上限 0.8333ms/格、时间累加器 |
| `attackLines` | 同名 | Combo 附加攻击暂按 0（见差异） |
| `riseGarbageRowsOn` | `riseGarbageRows` | 同波同一缺口列、顶出判定 |

## 6. 视图布局（设计基准 1280×720，按 `min(cw/1280, ch/720)` 缩放）

- 棋盘：10×20 格；`cell = 26`（手机画布，底部留触摸按钮）或 `30`（PC）；棋盘中心 (0, +30)。
- 左列：HOLD 面板 140×64 + HUD（得分/消行/等级/速度/用时）。
- 右列：NEXT 面板 140×380（5 个预览）。
- 手机画布底部：7 个触摸按钮。
- 层级：**先创建的在下面**（背景最先建，格子/文字/按钮后建）。

## 7. 存储与挂载

- 存档：`qxqy/blockfall/blockfall.save.json`（`format: qxqy-simulator-save`，含服务端 UI、客户端模板列表、脚本挂载、服务端逻辑）。
- 脚本挂载：`game.lua` → 服务端控件 `n1`（容器节点，`controlAsset: server-control-template`）。
- 脚本用 `path` 存储（`source` 为空），试玩时从工作区读文件；改完 `.lua` 直接重新 start 即可。

## 8. 联机 1v1（混战规则）— 2026-12-15

> 本节优先于 §3/§4 里 12-12 的 `BF_Atk/BF_Hit` 旧描述（旧「人数>1 就自动互打」已停用）。
> 实现细节、测试证据、真机清单与限制见 `docs/交接/HANDOFF-20261215-千星联机1v1.md`。

### 8.1 数据流

```
菜单「联机对战（1v1）」(V.MODES[9]) ──「进入联机」──► V.netEnterLobby
│  显示场地（空场、不出块）；场地中间遮罩：「准备/取消准备」+「返回菜单」+ 胜利/第X名大字；对手场地中心始终显示准备状态（青色「已准备」/ 灰色「未准备」）
      │  点场中「准备」──► V.netStartReady ──► BF_Atk(0, "R|myToken", "")
      ▼                                      ▲
服务端：监听 BF_Atk(Int rows, String meta, String target)
   → 获取在场玩家实体列表 → 列表迭代循环 → 发送客户端脚本信号 BF_Hit(rows,meta,target) 给每个迭代值
      │
      ▼ 每个客户端 BF_Hit → V.netOnHit(rows, meta, target)（先按 target 过滤）
      ├─ R|token      准备（每秒重发；1 个 ready 对端 → 0.8s 后 V.netBeginMatch）
      ├─ X|token      取消准备
      ├─ A|from|to    来击 → playerAtkStaged{rows, at=playMs+500}（500ms 后成 playerAtk）
      ├─ S|from|seq|board|cur|pieces|lines|score|wins|atk|pending|staged → V.net.panel（对手面板，5Hz；lobby 也发）
      └─ O|token      对方顶出 → V.netEndMatch(true)

自己消行：applyScore 的 netMelee 分支
   cancelAtk(playerAtk) → cancelStagedAtk(playerAtkStaged) → meleeSendAttack(剩余)
   → V.netSendAttack → BF_Atk(剩余, "A|me|对手", "对手token")   ← 第 3 参 target
自己顶出：spawn() → view.setOver(true) → V.netOnSelfOut → BF_Atk(0,"O|me","") → V.netEndMatch(false)
结束：V.netEndMatch(win)：仅 win 时 V.ui.wins+1 / V.settleRecord / 补发快照 wins
      → 立即 V.netReturnToLobby()（= netResetToMenu + netEnterLobby）→ **自动回大厅**（场地 + 场中「准备」按钮）
      → V.net.last = {result,place,win,wins,oppWins} → 大厅遮罩第一行「上一局：你赢了 / 你被顶出（第 N 名）」
      （不经过结算遮罩；点大厅「返回菜单」才离开）
```

### 8.2 模块职责（本次新增）

| 模块 | 位置 | 职责 |
|---|---|---|
| 规则：混战口径 | `game.lua` `netMelee`/`endlessRules`/`ppsAtkStagedMode`/`matureAtkStaged` | 联机时 1G+锁定照常；500ms 待生效到点转正 |
| 规则：攻击结算 | `game.lua` `applyScore` 的 `elseif netMelee` | 先抵消自己（已生效→待生效），剩余经 `meleeSendAttack` 发对手 |
| 网络状态机/协议 | `_real_view.lua` §16（`V.net*`/`V.netTick`/`V.netOnHit`…） | 握手、快照、攻击收发、结束、重赛、人数保护 |
| 对手面板 | `_real_view.lua` `V.syncPanelFrom(P)` + `V.syncNetPanel()` | 面板绘制从 BOT 专用改成可由 BOT 或 `V.net.panel` 驱动 |
| 联机大厅 | `_real_view.lua` `V.netEnterLobby`/`netLeaveLobby`/`netReturnToLobby`；`syncOverlay` 的 `lobby` 模式 | 先显示场地；场地中间「准备/取消准备」+「返回菜单」；`V.net.lobby` 挡切屏/键盘；HUD 预览 1000ms/格 |
| 胜场/状态显示 | 名字+胜场在各自场地下方（`view.myWins/botWins`，`V.syncNetWins`）；中央结果：自己遮罩 `O.title` + 对手 `view.botCenter`（**48 号**；胜方「胜利」金色、其他人「第X名」）；对手准备 `view.botReady`（**36 号，始终显示：青色「已准备」/ 灰色「未准备」**，mobile-b 最终口径） | 线上仅赢家 +1；快照第 9 段 wins；lobby 也发快照；melee-f 曾全部搬中间，melee-g 恢复下方名字/胜场，melee-h 定稿措辞/字号 |
| 菜单/遮罩 | `_real_view.lua` `V.MODES[9]`、`buildUI`、`refreshNetLine`、`syncOverlay`、`overlaySecondary` | 第 9 张跨列卡、状态行、按钮「进入联机」；大厅遮罩（准备/取消准备/上一局结果/返回菜单）；单人与 BOT 的胜负遮罩不变 |
| 结束自动回大厅 | `V.netEndMatch` 末尾 `netReturnToLobby()` + `V.net.last`；`syncOverlay` lobby 分支正文第一行 | 不再停「你赢了/你被顶出」+「返回联机大厅」遮罩；`view.tick` 在 lobby 也 `syncNetPanel`，对手面板清空 |
| 测试 | `tests/melee_test.lua`；`tools/sim_melee_e2e.mjs` + `make_sim_save.mjs` | luanode **85** 断言；模拟器 2 人手动时钟 E2E **31** 断言（含大厅/胜场/自动回大厅重赛/对手攻击条/结算 wins 参数） |

### 8.3 信号/参数（仍复用现有信号管理器）

| 名称 | 方向 | 参数 | 说明 |
|---|---|---|---|
| `BF_Atk` | 客户端→服务端 | `[rows:Int, meta:String, target:String]` | rows：攻击行数（非 A 为 0）；meta 首字符是类型 R/X/A/S/O；target：目标接收方 token，空串=广播 |
| `BF_Hit` | 服务端→所有客户端 | `[rows:Int, meta:String, target:String]` | 中继 3 个参数原样透传；`V.netOnHit(rows,meta,target)` 先用 target 过滤（非空且非我→丢掉） |

`meta` 具体格式：`R|token`、`X|token`、`O|token`（target="" 广播）、`A|from|to`、`S|from|seq|board|cur|pieces|lines|score|wins|atk|pending|staged`（target=对手 token；旧 7/9 段快照仍可读）。
`atk` = 发送者 `playerAtk` 的行数（逗号分隔）、`pending` = `playerGarbagePending`、`staged` = `playerAtkStaged` 的行数（500ms 待受，半透明）。
解析先试 12 段再回退 9/7 段；`N.panel.atkQueue/pending/staged` 由快照写入，`syncPanelFrom` 在 netMelee 也会画 staged。
攻击 **必须**有目标：显式 target==myToken 才收；旧 2 参中继（target=nil）从 `A|from|to` 的 to 回退，没有/不是我→丢弃。
没有目标的旧纯 token 协议不再接受。旧 2 参中继仍能跑 1v1（回退），但要把 target 当独立字段需给 BF_Atk/BF_Hit 各加第 3 个字符串参数并接上。
`board` 是可见 20 行×10 列，`I/J/L/O/S/T/Z/G/.`，行间 `/`；`cur` 是 `type,rot,x,y` 或 `-`。
**注意**：客户端 Lua 只能收**服务端节点图**通过【发送客户端脚本信号】发来的消息，收不到别的客户端直发的信号。
因此前提是真机上已有 BF_Atk→BF_Hit 广播中继节点图；有则不需要新节点，没有就必须先搭（见交接 §2.0）。
真机节点【发送客户端脚本信号】的「目标玩家」是**单个玩家实体**引脚：全服分发要接
`获取在场玩家实体列表 → 列表迭代循环 → 目标玩家=迭代值`；直接空着或接字符串参数都不会发出去。
**target 是逻辑接收方，不是服务端 unicast**：中继仍广播，客户端按 target 过滤；真 unicast 需要服务端把 target（要改成玩家序号）
解析成玩家实体再只发给他，见交接 §8。

### 8.4 注意

- 联机中对局禁止暂停 / 切菜单 / 本地重开（`NET 联机对局中不能…`）；**联机大厅**里键盘输入忽略、顶栏菜单/暂停被挡，主按钮「准备/取消准备」、次按钮「返回菜单」；
  **设置子树（settings/keys/touchpage）在联机大厅和对局中都放行**，且开局/比赛中 `OnUpdate` 在设置页也继续跑 `update(dt)`（比赛在设置页背后继续，不是本地暂停），进入设置时清按住状态。单机打开设置仍暂停。
  对局结束**自动回大厅，保留最终场地与对手面板**（`V.netPostMatchLobby`：不 reset；`netBeginMatch` 的 reset(false) 才清空），
场中显示「准备」按钮；**玩家名+胜场显示在各自场地下方**；**每回合中央结果：胜方只写「胜利」、其他人只写「第X名」（自己：遮罩标题 48 号；对手：`view.botCenter` 48 号）**；对手准备状态用独立控件 `view.botReady` 始终显示：青色「已准备」/ 灰色「未准备」（36 号）；不用再点「返回联机大厅」。点大厅次按钮「返回菜单」才回主菜单。
- `V.detectPlayers()` 只把 `BF_Players` 当人数上限提示（>2 拒绝 1v1 准备），不再置 `netActive`；旧 `applyScore` 的
  `netActive` 分支是死代码。旧纯 token 的 `BF_Hit` 不再被接受（攻击必须带类型和目标）。
- 快照每 0.2s，最多滞后约 0.2s+网络；面板显示棋盘+当前块+落块/消行/得分+**胜场**+**对手攻击条**（atkQueue/pending/staged；duel-a 起快照第 13~14 段还带对手 HOLD/NEXT，电脑端单挑布局显示）。
  **`snapSeq` 不在开局归零**（大厅已发 S，对方 seq 去重；归零会让开局后一段时间的 S 被丢 → 对手场地空白）。melee-d 修。
  **对手攻击条 `sig` 加 `stagedFrom`**（同波数从 staged 110 透明度变 active 217 时也重画）。melee-e 修。
  线上「胜场」= 赢下的对局数（只给赢家 +1；单人/BOT 仍是每局 +1，未改）。
- **待办（用户 2026-12-15 晚）**：移植单挑布局；电脑端 1v1 显示对手的 NEXT/HOLD（快照还要带 holdType + queue）。
- **2026-12-16 mobile-a 手机端适配**：`V.applyCanvasLayout(cw,ch)`（buildView 开头）按高度等比缩放后，
  宽屏手机（aspect>16:9）把多出来的宽度扩成逻辑 `K.DESIGN_W=max(1920,cw/sc)`，重算整套几何（棋盘居中、`K.BOT_X=DESIGN_W-440` 贴右、顶栏提示右对齐、设置/触控页平移 `K.UI_OX`），
  方块/字号不拉伸；16:9 及更窄画布仍 1920 逻辑宽。触屏按钮 `V.TOUCH_BTN` 宽屏档 200/168、普通档 190/140（网格/十字），字号 28，`marginBottom=28`；
  **修复 `V.TEXT(..., alpha 0)` 导致触屏按钮文字全透明**，并去掉真机字体渲染成方块的 ◀▶↻↺⤓（改：左移/右移/软降/硬降/顺旋/逆旋/180°/暂存）。
  `showTouch` 时对手 board 宽屏 cell18 / 普通 22；`layoutBotPanel` 的标题/数据/胜场保持 400 宽（不截字），底板随 cell 收短。
回归：`layout_test` 新增 1560×720 宽屏子运行 + `7h` 标签 alpha/字号断言；详见 `docs/交接/HANDOFF-20261216-手机端宽度与触屏按钮.md`。
- **2026-12-16 mobile-c 手机端联机 1v1 布局**：`sim_melee_e2e.mjs` 支持 `BF_E2E_CANVAS=mobile-19.5-9`（双人手机 E2E 31/31，截图前缀 `qxqy-melee-mobile-`）；
  `V.layoutOverlayForMode(mode)` 在触屏 + lobby 时把主/次按钮从 140×46 放大到 220×72（热区同步）、上移 `BY+BH*.58`，主/次按钮字 32/28、正文 26、标题 48；
  离开大厅（倒计时/暂停/其他结算）自动恢复桌面尺寸；`overlayInfo()` 新增按钮尺寸/字号字段供测试。详见 `docs/交接/HANDOFF-20261216-手机端联机1v1布局.md`。
- **2026-12-16 duel-a 电脑端单挑布局 / 对手 HOLD+NEXT**：快照 `S` 增第 13~14 段（`hold | next 队列`，旧 12/9/7 段 fallback；`N.panel.holdType/queue`，BOT 用 `Bot.holdType/queue`）；
  非触屏对手面板改为 `HOLD | 攻击条 | 棋盘(26) | NEXT`（`V.layoutBotPanel(cell>=32)`；HOLD/NEXT mini 格 14、各 56 宽、NEXT 5 槽；新增 50 个控件，`K.BOT_MINI_ON` 控显隐）；
  触屏 `cell<32` 仍是原紧凑棋盘（不显示 HOLD/NEXT）；`K.BOT_BOARD_X_CUR / K.BOT_ATK_X_CUR` 取代「右对齐」公式（垃圾预览/阻挡预警/对手中央字幕同改）；
  `syncPanelFrom` 调 `V.drawBotMini(P)`（BOT 与联机共用）。详见 `docs/交接/HANDOFF-20261216-电脑端单挑布局-对手HOLD-NEXT.md`。
- 3~8 人、观战、房间码、断线检测、服务器权威都未做。真机验证先做 `HANDOFF-20261215-千星联机1v1.md` §7。
- `blockfall.save.json` 是 12-12 的旧工程（旧模板 guid、脚本指 `game.lua`），本轮未改；模拟器用
  `tools/make_sim_save.mjs` 派生 `_debug/melee/sim.save.json`（模板 guid 对齐真机 + 脚本临时副本去 `imageType` 行）。

## 9. 电脑端 3~8 人联机混战（melee-a，2026-12-16）

> 详细交接、截图、真机核对清单见
> `docs/交接/HANDOFF-20261216-电脑端混战3-8人.md`。本节只记架构，便于改下一轮。

### 9.1 菜单与模式

- `V.MODES[10] = { id="melee_online", name="联机混战（3~8 人）" }`，和第 9 张 1v1 并排占最后一行；
  10 张卡仍为 2 列 × 5 行。`V.netIsOnlineDef(def)` 同时识别两张联机卡；`V.net.mode` 取 `"duel"` / `"melee"`。
- `V.startGame()` 的 `online` → `V.netEnterLobby("duel")`，`melee_online` → `V.netEnterLobby("melee")`。
- 混战门槛：`V.playerCount==2` 或 `>8` 拒绝、`V.ui.touchDevice` 拒绝（触屏暂不适配混战）；
  返回菜单/切回 1v1 时 `V.hideMeleeLayout()` + `applyStageShift(0)` 复位主舞台。

### 9.2 布局：主舞台平移 + N-1 面板池

- `buildView` 在棋盘..预警之间置 `view.trackStage=true`；`V.RECT / V.TEXT / V.place` 首次登记控件初始矩形
  (`view.stageBase`)。进入混战时 `V.applyStageShift(shift)` 同步平移 K 的舞台 X 坐标 + 登记控件
  + `V.shiftLeft(K.LEFT_DX)`（左栏再 -26 攻击条让位）。1920 宽：`shift=-454`，主棋盘 x=266，对手网格 x=982..1904。
- `V.layoutOverlayForMode` 的缓存 key 是 `V.ui.ovBig`，所以 `applyStageShift` 还要把它和 `V.ovKey` 清空，
  并在函数里重摆 `O.bg`；否则大厅遮罩按旧 K 留在屏幕中间（会压暗前两列对手面板、按钮不可点）。
- `V.buildMeleePanels()` 建 7 块 `view.meleePanels`（`mp.bgOuter/bgInner/boardBg/cells[200]/atkBg/atkWave[24]/holdCells[8]/nextCells[40]/centerBg/center/name`），
  触屏不建；默认隐藏。`view.meleeCtl` 是所有混战控件 + `meRankBg/meRank` 的隐藏列表。
- `V.meleeGridSpec(gridW,gridH,n)` 纯几何：枚举 cols，最多 2 行；完整档 `HOLD(4.5c)+gap+atk10+gap+board(10c)+gap+NEXT(4.5c)+padding+3gap`，
  紧凑档 `atk+gap+board`；先选可放下的完整档最大 c，否则紧凑档，`c=floor(raw)`；门限 10/4。
  `V.showMeleeLayout(n)` 按该 spec 算每个 panel 的 slot/body/board/hold/next/atk/name/center 坐标；
  `V.syncMeleeLayout(n)` 缓存（active+count 未变直接返回，view.tick 每帧可调）。
- 每 panel 渲染 `V.syncMeleePanel(mp,P,idx)`：200 格 key 缓存；攻击条缓存 sig；`V.drawMeleeMini` 画 HOLD + 5个 NEXT（每个 4×2 格池）；
  name「对手 i · 胜场 N」；中央按 `N.lobby/ready/N.last/place` 显示「已准备/未准备/胜利/第X名」；
  `hitAt` 1s 内黄底（a89a2e/6b6220）；出局格 alpha105 + 中央名次。
- 占位：`V.netMeleeShownCount()` 大厅 `max(2, #order, want)`，`want=BF_Players-1`（3~8 已知时），
  所以还没来的人显示「等待玩家…」空面板；对局/赛后大厅用 `max(2,#order)`。

### 9.3 状态机与协议

- `V.net.order`：混战按第一次见到的 token 次序（R 或 S 都会 `netEnsurePeer`/`netOrderAdd`，最多 7）。
- `V.netWantPeers()`：`melee` 时 `BF_Players` 3..8 → `N-1`，否则 nil；`duel` →1。
  `V.netCheckStart()`：混战 `want` 已知时必须 `readyPeers==want`；未知时至少 2 名 ready 且所有已发现 peer 都 ready（兜底，有提前开局边界）。
  `netPeerReady/Cancel`、`netTick` 每秒重发 R、`startAt=clock+0.8`，到点 `netBeginMatch` 保持原框架。
- 混战 `netBeginMatch`：复位 peer 的 alive/place/棋盘/HOLD/NEXT/攻击条、保持 wins；`N.last=nil`；不改 snapSeq；
  `startGameCountdown("联机混战")`；进入后 `syncMeleeLayout(#order)`。
- 快照 `S` 14 段不变；混战 `netSendSnapshot` 用 `target=""` 广播，duel 仍发唯一对手；
  `netOnSnapshot` 中混战 `vp=from`（每个 peer 自己一份 board/cur/stats/hold/queue/atk），不再写 `N.panel`；
  对手出局后阻止其后续 S 把面板改回比赛数据（保留最终盘）。
- 攻击 `netSendAttack(rows)`：duel 发 `N.opponent`；melee 从 `V.netAlivePeers()` 随机选，`A|me|target` + target 参同旧。
  `netStageIncoming` 混战只接受 alive peer；`p.hitAt=clock` 供逐 panel 黄闪（不走单面板 flash）。
- `O`：duel 仍是 `O|token`；melee 发 `O|token|place`。
  自己顶出 `netOnSelfOut`：混战 `place=#alivePeers+1`，发 O、停自己场但不结束（`over=false`、清 staged、显示 meRank），
  剩余≤1 才 `netEndMatch(false)` 并给最后一个对手 place=1。
  `netPeerOut(from,claimed)`：标 `alive=false, place`；自己存活且无其他 alive peer → win；
  自己已出局且剩余≤1 → lose（最终对手 place=1）。
- `netEndMatch` 按模式算 `N.result/N.place`，仅 win 时 wins+1；混战 summary.standings 记录对手 place/wins/alive；
  补发快照后进 `netPostMatchLobby`。混战不清 peers/order，只把 ready 清零、保留 place/棋盘/wins；
  duel 仍清 peers/order。下次 `netBeginMatch` 才把混战对手 alive/place/棋盘复位。

### 9.4 测试入口

- `BF.meleeSpec(w,h,n)` → 纯几何 `spec`；`BF.meleeLayout()` → active/count/grid/spec/panels（含每 panel 的 x/y/w/h/cell/body/name/center/miniKey 等探针）用于测试。
- `tests/melee_test.lua` §10（130 断言）；`tools/sim_melee_multi_e2e.mjs`（4 人 29 断言 + 截图）；
  `tools/sim_melee_layout8.mjs`（8 人 7 面板大厅截图）。

## 10. 电脑端 1v1 六列单挑布局 + HOLD/NEXT 同隐（duel-full-a）

> 详细交接与真机清单见 `docs/交接/HANDOFF-20261216-电脑端1v1单挑六列布局.md`。
> 本轮把 §8 的「只在小面板里放对手 HOLD/NEXT」升级为原版六列；联机协议（14 段 S）不变。

### 10.1 六列几何

- `V.duelGridSpec(designW)`：`need=4*SIDE_W+2*BOARD_W+3*STAGE_GAP+2*DUEL_GAP_HB=1896`；
  `designW>=1920` → full；`origin=(designW-need)/2=12`。否则 compact。
- `V.layoutDuelFull(spec)`（仅电脑端非触屏）：主舞台 `applyStageShift(-470)` + `LEFT_DX=-14`；
  六列 x（1920 设计宽）：自己 HOLD 12 / 棋盘 250 / NEXT 742 / 对手 HOLD 966 / 棋盘 1204 / NEXT 1696；
  两块棋盘都 cell48、480×984；HOLD 卡212×138，NEXT 卡212×642；对手 NEXT 下方信息卡 y721 高122（`botLabel/botInfo/botWins`）。
- `V.drawBotMini(P)`：`K.BOT_FULL_UI=true` 时用 `K.CELL`、`HOLD_CANVAS_W`、`SLOT_PITCH` 画同尺寸的对手 HOLD 与 5 个 NEXT；
  紧凑档才用旧的 `K.BOT_MINI_*`（且 `K.BOT_MINI_ON=false` 整组隐藏）。

### 10.2 紧凑档 / 降级（HOLD 与 NEXT 同时隐藏）

- `V.layoutBotPanel(cell)` 现在只做紧凑档：`K.BOT_FULL_UI=false, K.BOT_MINI_ON=false`；
  `botHoldCardOuter/Inner`、`botNextCardOuter/Inner`、`botMetaBg` 全隐藏；`botHoldLabel/botNextLabel/botHoldCells/botNextCells` 全隐藏
  （`showBotMini(false)`）。保留 `botCells`（cell=40，400×800；触屏18/22）+ `botAtkBg/atkWave`。
- `V.showDuelLayout(forceCompact)`：`V.ui.touchDevice` 或 `duelGridSpec` 非 full（或测试 `forceCompact=true`）→ compact，
  自己的场地保持单人居中（stageShift0, LEFT_DX=-26）；否则 full。`V.hideDuelLayout()` 复位 stageShift/LEFT_DX、清卡片与 full 标记。
- `V.showTouch(on)` 只在触屏设备调 `layoutBotPanel`；电脑端 `showScreen` 不再冲掉六列布局。
- 进入/退出接入：`startGame`（BOT 模式 showDuelLayout，其他 hideDuelLayout）；`netEnterLobby("duel")`/`netBeginMatch`/`netPostMatchLobby`（duel）
  → `hideMeleeLayout(); showDuelLayout(); showBotPanel(true)`；混战与单人分支先 `hideDuelLayout`。`netAbort/netLeaveLobby/netResetToMenu` 清理两者。
- `showBotPanel(on)`：`full = (touchDevice~=true and K.BOT_FULL_UI==true)`；卡片/信息卡只在 on 且 full 时可见；
  `showBotMini(on)` 只看 `on and K.BOT_MINI_ON`（HOLD/NEXT 小格和两个标签同进同出）。
- `netSetPanelFlash` 在完整档同时给 `botBgOuter` 与 `botBoardBg` 上黄色（棋盘受击黄框）；`K.BOT_Y=K.BOARD_Y`（full）/96（compact）。
- 垃圾预览池：`K.BOT_GP_HSEG=floor(K.CELL/8)=6`、`K.BOT_GP_VBUDGET=128`（188格）；warnview 期望 60+90=150。

### 10.3 混战可读性门槛

- `K.MP_MIN_FULL=12`（原10）。8人=7块对手：完整档候选棋盘只有10px → 落到紧凑档 `4×2, cell19`；
  `drawMeleeMini` 在 `mp.full=false` 时隐藏 HOLD/NEXT 两套池，只保留 atk+board。3人`2×1 c22`、5人`2×2 c21` 仍 full。

### 10.4 探针与测试

- `BF.duelSpec(w)` / `BF.duelLayout()` / `BF.applyDuelLayout(forceCompact)`；`BF.meleeLayout()`。
- `tests/melee_test.lua` §11（10条）：full 六列坐标/尺寸/不重叠、完整档 HOLD/NEXT 卡与标签可见50小格、强制 compact 隐藏全部、
  full恢复、回单人复位。`tests/warnview_test.lua` 对手预览线 60+90=150。
- 模拟器：`tools/sim_duel_bot_shot.mjs`（人机六列截图 `qxqy-duel-bot-full.png`）；
  `tools/sim_melee_e2e.mjs`（桌面点击大厅主按钮改409，31/31；手机仍31/31）；
  `tools/sim_melee_multi_e2e.mjs`（29/29）；`tools/sim_melee_layout8.mjs`（8人大厅，现在7块紧凑面板）。
