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
| `attackLines` | 同名 | 含 Combo 附加攻击表（`comboAttack`＝engine.js `sfxComboAttack`，玩家/BOT/联机全路径已接入；「暂按 0」为过时说法，见 `docs/交接/HANDOFF-20261216-移植版领先本体盘点.md` §4） |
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

## 11. 2026-12-20 规则/引擎同步（对齐 Web `engine.js` 12-19/20）

> 交接与验收见 `docs/交接/HANDOFF-20261220-千星同步最新规则与练习AI提示修复.md`；新增回归 `tests/engine_sync_test.lua`（初版 85 断言，12-21 动作节拍同步后 87 断言）。
> 本节优先于上面历史章节里「BOT 软降 20ms / 无锁定重置 / 玩家消行立即出块 / 固定粉色 T-Spin 文案」等旧描述。

- **All-Mini / Spin 判定**：`game.lua` 新增全局纯函数 `isImmobileOn / detectSpinOn / spinDisplayText / spinColorOf`（`BF` 同名导出）。
  `tune.allMini` 默认 `false`；玩家 `detectSpin()` 与 `botLock()` 共用 `detectSpinOn`：T 三角优先（`lastKick==4` 仍升级完整），
  三角不成立且 All-Mini 开启时任意方块（含 T/O）四向不可动 → 通用 Mini Spin（`kind="mini-spin"`, `piece=实际方块`）。
  `lastClearInfo` 新增 `kind / piece`；撤销 / 重做快照携带消行卡（重做回来文案与颜色依据仍在）。
- **Mini 攻击 / 计分**：`attackLines` Mini 家族 0/1/2/3 行 = **0/0/2/3**；计分 Mini 0/1/2/3 行 = **100/200/400/800**。
  完整 T-Spin（2/4/6）、普通消行、B2B+1、PC+5、Combo 附加表不变。BOT 与玩家共用同一份 `attackLines / detectSpinOn`。
- **Spin 栏表现**：`(MINI) {方块类型}-SPIN`（`T-SPIN`、`MINI T-SPIN`、`MINI L-SPIN`、`MINI O-SPIN`…），颜色跟随实际方块
  （T 紫 `c05cff`、L `ffab3d`、O `ffd93d`、I `2ee6f6`…）；普通消行清空文案并回默认色。设置页新增 `All-Mini 全旋判定`（默认关，
  16 行行距 42，`K.SAVED_TUNE.allMini` / `V.exportTune()` 支持）。新 Mini Double/Triple 乐音在千星只能播资产索引：
  `K.SFX.miniDouble / miniTriple` 留 0=未配置，未配置时沿用 `clearB2B` 兜底；平台没有 WebAudio 合成接口，不能复刻 Web 旋律。
- **出块窗口统一**：玩家与 BOT 都是 消行 `clearWait=220ms` 动画 → 塌陷并进入 `spawnWait=0` → 满 `spawnWait=80ms` → 被 lead/alt 挡则
  `spawnHold`，否则出块；`spawnHold` 解除当帧立即出块、不重走间隔。玩家旧「塌陷当帧立即出块」已移除。
- **玩家 / BOT 落块状态机统一**：
  - 玩家每帧先处理玩家物理，再由 `frameBot()` 推进 BOT（与 Web loop 的 `frameEnd → tickBot` 同顺序）；暂停 / 倒计时双方都冻结。
  - `playMs` 在活动帧开头统一推进，随后 `matureAtkStaged()`，再跑玩家与 BOT；两边所有操作 / 到期看到同一个 `playMs`（旧实现 BOT 先用上一帧时间）。
  - BOT `Bot.update(dt)` 移植 Web `F.update`：`forceLock` → 出块窗口 → 强制下落（每帧≤20 格，落到新最低补满重置，仍需继续才提前返回）
    → PPS/混战 1G `fieldStepFall`（同一 `gravityAcc/lockAcc`、同一夹取与锁定延迟；lead/alt 仍 0G 无限锁定）。
  - BOT `dropOne/drop/rotate/touchLockReset/exhaustLockReset` 走同一套规则：自然重力与显式 soft 都置 `lastAction="fall"`（旋转后自然落一格取消 Spin），
    只在落到新历史最低行刷新 `lockFloorRow/lockResets/lockAcc`；成功横移 / ±90° / 180° / O 原地旋转消耗 15 次重置并清 `lockAcc`，
    耗尽立即按最高重力下压 / 写 `forceLock`；`soft` 与自然重力同帧只落 1 格、成功后 `gravityAcc=0`；soft 动作冷却在 12-20 初版曾读 `softFallIntervalMs()`，12-21 已统一为基础节拍（见 §13）：所有动作（含 soft）都返回 `botActionTickMs(act)` / `BOT_ACT_MS` = 30ms。
  - BOT 每帧最多执行一个动作（`Bot.actWaitMs` 冷却），不再用 `actAcc while` 一帧补多个；`hard` 后旧计划随 `botSpawn` 作废，`hold` 换牌重置计划。
  - BOT 出块支持 `clutchPending`（锁定时按本次是否消行刷新，出块 / Hold 均可 Clutch）；`botLock` 用 `detectSpinOn(..., tune.allMini)`。
  - BOT 动作新增 `"180" / "flip"`：与玩家共用 `KICK_180` 六段，成功 `lastKick=0`、消耗重置；O 原地成功姿态不变。`Bot.doAction=botDo` 供回归逐动作验证。
  - PPS 限速改为平均输入锁（`Bot.seenPieces/playMs` 对比目标 PPS，超速只推后 `Bot.actLockMs` 解锁下一次输入）：**不挡出块 / 重力 / 成熟 / 锁定**；
    旧 `botPpsWaitOk`（按「出块→出块」最小间隔直接挡出块）已移除。`pps_test` 仍通过。
- **精确计时边界**：千星只有 `OnUpdate(dt)` 帧时钟，没有 `performance.now()`；本轮已把双方统一到同一活动 `playMs`、到期用同一 `<=` 判定且到点当帧即成熟（含等号），
  暂停 / 倒计时 / 结束不累计。它仍是帧粒度而非 Web 的亚毫秒墙钟：同帧内不再有玩家/BOT 相位差，跨帧最坏约一帧误差；`dt` 单帧上限 100ms 保留。
- **未同步 / 不适用**：Web 新 WebAudio 音效无法在千星合成；`allMini` 是本地设置、不随 `BF_Settings` 12 字段节点图存档（本局有效，可按 `K.SAVED_TUNE` 固化默认）。
  Web 的 `staged` 诊断字段 / staged 可见性未扩展；千星联机仍使用自身 `V.net` staged 队列（视图层直接写入 `playerAtkStaged`，本轮未改协议）。
  qxqy BOT 规划器 `bot/quad.lua`、`bot/hydrogen.lua` 未改（只同步规则 / 引擎；Web Hydrogen 的 180/Hold-Clutch 策略优化不在此次范围）。

## 12. 2026-12-21 方块描边改为双层正方形

> 交接见 `docs/交接/HANDOFF-20261221-描边双层正方形.md`；构建标记 `BF BUILD 20261221-gcell-default`。

- **画法**：不再用细长矩形拼每个外轮廓段。每个需要描边的格先在底层摆一个描边色（块色 ×0.52）正方形，上层继续用原有纯色格；上层只在「上下左右没有同组邻格」的边上缩进，露出底层即可。同一四连方内部不缩进，仍是整块；相邻不同 id 的块各自有外露边，组间边界保留。
- **保形**：棋盘按设备像素计算 `tD=round(2×SCALE)`，底层右/下各多盖 1px（压住网格线），上层左/上缩 `tD`、右/下缩 `tD-1`，最终四边可见描边都是 `tD` 设备px。HOLD/NEXT 预览沿轮廓四边各缩 `tD`，不加跨边界 1px。
- **控件预算**：旧方案 `olEdge 520 + olTop 110 + olMe 84 + olMt 24 + view.edge 200 = 938` 个细线段；新方案 `olBase 220（20 可见行 + 超屏 2 行）+ olHoldBase 4 + olNextBase 20 = 244` 个正方形，净减 **694** 个。桌面 mock 完整计数 4847→4153；宽屏手机布局 2721→2027。运行时仍不新建控件。
- **图层顺序**：底层池必须先于上层纯色格创建（千星后创建的同级在上）。棋盘底池在网格/底色之后、`view.cells` 与超屏半格之前；HOLD/NEXT 底池在各自卡片底色之后、对应预览纯色格之前。`raiseWarn` 不再把描边池提到最上层（否则会盖住纯色格）。
- **动态几何**：`V.syncOutline` 为可见 20 行 + 超屏 2 行建 `id -> 外露边掩码`，可见格掩码不变时跳过重摆（`view.cellGeo` 缓存）；`V.applyStageShift` 清缓存后重算。超屏 `-1` 行的上下半格分别处理顶/底缩进。`renderMini` 每槽只用 4 个底层，HOLD 清空时同槽隐藏；关掉描边时底池隐藏、上层恢复完整矩形。
- **垃圾行「每格」默认**：`tune.garbageOutline` 默认改为 `"cell"`。`riseGarbageRows` / `botRiseGarbage` 给每个垃圾格分配独立 `pieceUid`，同一格的四个方向因无同组邻格而全部外露，形成每格独立四边框；`none/wave/row` 保留，设置页顺序为「无 / 每格 / 每波 / 每行」。仍复用同一组 220 个棋盘底层，每格模式只增加可见底层数量、不增加控件；22 行 ×10 列极端满场正好用满 220 个池位、0 次运行时新建。
- **保留项**：幽灵块仍是 8% 填充 + 16 条 1px 内描边，不参与底层；消行闪白、垃圾 `none/cell/wave/row` 分组、半透明不可用 HOLD 的描边 alpha 同旧口径。
- **回归**：`tests/skin_test.lua` 重写为双层断言，共 **49 项 / 0 失败**，覆盖组内无缝/组间保留、四边 2px、预览/清空、超屏当前块与固定块、垃圾 none/cell/wave/row 四态与默认「每格」、设置页显示、极端满场 220 格、开关恢复、不新建控件与预算；`layout`（宽屏手机控件 2027）、`melee`（176）、`warnview`、`touchinput`、`pad`、`settle`、`engine_sync`（87）、`warn_diff`（6841）等快速回归均 0 失败。
- **模拟器实测**：`pc-16-9` 与 `mobile-16-9` 单人连续硬降 7 块后截图，`VIEW ready cells=200 olBase=220`；截图里 8 种描边色均出现实际像素，说明 Host 的层级顺序与 mock 一致。另以反噬练习触发 1 行默认「每格」垃圾并截图（`qxqy-garbage-cell-pc/mobile.png`），单元格之间的竖向描边与行内横向描边均可见。证据见交接文档。

## 13. 2026-12-21（晚）BOT 动作节拍统一（对齐 Web `botActionTickMs`）

> 交接见 `docs/交接/HANDOFF-20261221-千星同步BOT动作节拍.md`；构建标记 `BF BUILD 20261221-bottick-a`。
> 本轮只同步 12-20 交接之后 Web `engine.js` 新增的规则/引擎增量，**不包含** Helium-PC BOT、实验室 BOT 列表 / CC 工厂、Web 挖掘页实时试做等 BOT 策略或页面功能。

- **Web 更新**：`botActionTickMs(act, baseMs)` 不再区分动作，所有动作（含 `soft`）统一返回基础节拍（未传或非法 `baseMs` 时用 `VS_BOT_TICK_MS`）。
  玩家页 / 实验室 / 混战 BOT 为 30ms，Web 挖掘页实时试做整页改为 60ms（旧版 `soft` 单独读 `softFallIntervalMs()`、其余 30ms；挖掘页旧版软降 30ms / 其它 60ms）。
  `README.md` 的混战说明、`VERSUS_PRESETS` / `menu.js` 的「领先 2 块」说明同步改为「所有动作（含软降）统一 30ms」。
- **千星改动**：`game.lua` 新增全局纯函数 `botActionTickMs(act, baseMs)`（`number >= 1` 的 `baseMs` 优先，否则 `BOT_ACT_MS` = 30ms；与 Web 同口径），并导出到 `BF.botActionTickMs`；
  `botTick` 的动作冷却由 `(act == "soft") and softFallIntervalMs() or BOT_ACT_MS` 改为 `botActionTickMs(act)`。
  `softDropIntervalMs()` / `softFallIntervalMs()` 保留且语义不变，只给玩家按住软降使用，BOT 不再读。
  千星没有 Web 挖掘页 / 实验室页面，BOT 动作基础节拍只有 `BOT_ACT_MS = 30` 一档，没有按页覆盖的钩子。
- **规则效果**：软降不再因玩家 `tune.sdf` 调小或自然重力更快（如大师 20G）而缩短 BOT 动作冷却；每帧最多执行一个动作的调度不变（60fps 下 30ms 目标实际约每 2 帧一次）。
  玩家侧 SDF / 软降 / 重力逻辑未改；BOT 规划器 `bot/quad.lua`、`bot/hydrogen.lua` 与夹具未改。
- **回归**：`tests/engine_sync_test.lua` 的 D3 改为新口径并新增「`botActionTickMs('soft',60)=60`」「SDF=8 与 20G 下 BOT soft 冷却仍为 30ms」断言，**87 断言 / 0 失败**；
  17 个快速套件（rules / botspin / garbage / dcd / prehold / noco / pps / mock_run / layout / melee / warnview / touchinput / pad / settle / touchmode / skin / warn_diff）全 0 失败；
  `quad_test` **200/200**、`quad_slice_test` **24/24**；`hydrogen_test` 本轮未重跑（规划器未改）。
- **真机同步（2026-12-22 14:04）**：`blockfall-real.lua`（572,444 字节，SHA256 `0C8024D182D793C3A36866CB62009688ED04EF4F9802D9C9AC50FEF4F7C48007`，`BF BUILD 20261221-bottick-a`）已覆盖真实千星奇域工程 `...\原神\BeyondLocal\239751613\Beyond_Local_Save_Level\1073741826\external_lua_file\blockfall.lua`（与源逐字节一致）；旧版 `20261216-onlinefix-a` 备份为同目录 `blockfall.lua.bak-20261216-onlinefix-a-20261222-140410`。本次把 12-16 之后累积的 12-20 规则同步、12-21 描边 / 垃圾行「每格」与本轮节拍统一一起带到真机工程。同步时原神在运行，需在千星沙箱编辑器重新载入 / 切换脚本（或重开编辑器）确认 marker 后再保存 / 试玩，避免旧文本盖回。
- **未做**：真机（原神客户端）人工复测与模拟器 E2E 未重跑；本轮不涉及视图层，控件数不变（layout 2027 / warnview 4153）。`版本更新记录.md` 的 0.0.5 是给玩家看的更新条目（作者已精简，只保留玩家可感知的变化、省略技术细节）；完整技术口径见本节与 §11。

## 14. 2026-12-22 真机像素网格（构建 `20261222-physgrid-a`）

> 交接见 `docs/交接/HANDOFF-20261222-真机像素对齐.md`。用户要的是**对齐真机像素**，不是画布像素。

- **实测**：真机客户端日志是 `VIEW build canvas=1600x900 designW=1920 scale=0.833 cell=40`，`GetUICanvasSize()` 返回 `1599.9996×899.9997`；本机 Windows 显示 / 原神注册表都是 **1920×1080 全屏**（`HKCU\Software\miHoYo\原神` 的 Screenmanager Resolution）。即引擎把 1600×900 画布放大约 **1.2 倍**到 1920×1080 物理像素。
  旧 `V.snapRect` 吸附到画布整数 px：496 设计 → 413 画布 → 495.6 真机（半像素），相邻边各自四舍五入就会差 1～2px。
- **API 边界**：客户端 Lua 只有只读 `game.GetUICanvasSize()`，没有设置画布 / 读 DPI / 读物理屏幕宽高的接口；真机分辨率只能作为常量配置。
- **改动**：
  - `K.PHYS_W = 1920`（真机渲染宽度；`nil` = 退回画布整数吸附）；`applyCanvasLayout` 里 `K.PHYS_K = K.PHYS_W / cw`（真机 px / 画布 px）。`cw,ch` 先四舍五入成整数（实测浮点 1599.9996 → 1600）。
  - `V.snapRect` 用 `kd = SCALE × PHYS_K`（1 设计 px 对应的真机 px）吸附：`floor(x*kd+0.5)/PHYS_K`，返回画布坐标（可以是小数，引擎 ×1.2 后正好整数真机 px）；最小 1 真机 px。
  - 描边 / 预览：`tD = round(OL_LINE×SCALE×PHYS_K)/PHYS_K`（画布单位）、`sD = 1/PHYS_K`；`V.placeDev` 最小 1 真机 px。
  - `V.placeRaw` 最小尺寸 1 真机 px；`V.syncGhostEdges` 先在真机 px 算整数矩形（上/下整格宽 `cs`、左/右 `cs-2` 且 y+1 起，避开上下边不叠半透明），再换回设计单位；1 真机 px 线宽。
  - `V.TEXT` / `V.place`：文本最小高度向上取到真机网格并**固定顶边**（原来按中线放大，顶/底会半像素）。
  - 启动日志多一行：`VIEW pixel grid physW=1920 physK=1.2000 designToPhys=1.0000`；`BF.layoutInfo()` 增加 `physW/physK`。
- **回归**：`layout_test` 新增 8.5 节——1600×900 画布重载，断言 `physK=1.2`、格 40 画布px=48 真机px，并扫全部可见图片 132 / 文本框 66 的四条边 ×1.2 均为整数；`skin_test` 幽灵线 47 → 上/下 48（8 条）、左/右 46（8 条），仍 49 断言 / 0 失败。17 个快速套件全 0 失败（layout 2027 控件、warnview 4153 控件）。浮点画布 1599.9996×899.9997 临时探针也是 0 个非整数边。
- **真机同步（2026-12-22 14:38）**：`blockfall-real.lua` 574,992 字节 SHA256 `64829F027D21710B23D0A522C8702B495F81992C702D4D1D764EE2AF7026FEE4`（`BF BUILD 20261222-physgrid-a`）覆盖 `...\external_lua_file\blockfall.lua`；上一版 `20261221-bottick-a` 备份为 `blockfall.lua.bak-20261221-bottick-a-20261222-143822`。编辑器需重新载入脚本后再保存 / 试玩；真机观感仍待人工复核。
- **限制**：`K.PHYS_W` 按已实测的 1920×1080 设置；若换 2560×1440 等真机分辨率而画布仍是 1600×900，改成实际渲染宽度（2560）；若某设备画布已等于真机像素，设为 `nil` 即退回画布吸附（等价物理网格）。垃圾预览虚线 `gpSteps` 仍按设计像素，1920×1080 真机下 1 设计 px = 1 真机 px。
- **2026-12-23 真机 API 探针**：临时构建 `20261223-pixprobe-a` 在 `OnStart` 打印 `pairs(game)` / `pairs(script)` / `Enum` 命中、根控件 `GetLocalScale()/GetSizeDelta()` 并 `pcall` 试 27 个候选名。用户真机日志：canvas raw `1599.9996337891 × 899.99975585938`；root localScale `1,1,1`、size `1599.9996×899.9998`；`pairs(game)=0` / `pairs(script)=0` / enum hits 0（宿主对象不可枚举）；**没有任何 candidate 行**（候选函数全不存在）。→ 当前版本没有真机物理分辨率 / DPI getter，`K.PHYS_W=1920` 常量保留。探针已从源码删除；收尾构建 `BF BUILD 20261223-physgrid-b`（574,992 字节，SHA256 `2D0125B6AB44D37B8CF4C7FBA9A13602F21DC596644D19DA8A2D6B7226E4BD5F`）已覆盖真机工程。

## 15. 2026-12-23 游戏内「实机像素分辨率」选项（构建 `20261223-physres-b`）

> Lua 没有真机分辨率 API，改为在设置页手动选；切换后立即整屏重建。

- `game.lua`：`tune.physRes = "1920"`；`"auto"` = 关闭（按画布整数像素吸附）；`"1280" / "1600" / "1920" / "2560" / "3440" / "3840"` = 真机渲染宽度。
- `_real_view.lua`
  - `V.ROWS` 新增第 17 行「实机像素分辨率」：`opts = {"关闭","1280×720","1600×900","1920×1080","2560×1440","3440×1440","3840×2160"}`、`values = {"auto","1280","1600","1920","2560","3440","3840"}`、`rebuild = true`。设置页行距 42→40（17 行 200..880，底部按钮 884），行高 / 箭头按钮 / 热区同步改。
  - `V.applyCanvasLayout`：`tune.physRes` 覆盖 `K.PHYS_W`（auto → nil），`K.PHYS_K = PHYS_W / cw` 的物理网格算法不变。
  - `V.adjust` 在 `physRes` 改完后设 `V.pendingPhysRebuild = true`，**下一帧 `OnUpdate` 开头**调 `V.rebuildViewForPhys()`（不在按钮点击回调里销毁正在派发事件的控件）：拷贝子控件列表 → `game.DestroyClientUIControl` 全部旧控件 → 保留 view 的 4 个加载期函数（refresh/tick/setOver/actionTip）清其余缓存 → `buildView` → `buildUI` → 恢复原 screen → `view.refresh()`；`V.ui.bindMode = nil` 触发输入监听重绑。对局状态保留。
  - `V.exportTune` / `V.applySavedTune` 增加 `physRes`；`OnStart` 在 `V.buildView` **之前**先应用 `K.SAVED_TUNE.physRes`（`loadSettings` 在 buildView 之后才跑）。
  - `V.GLOW` 改用 `snapRect`（原来 `cx * SCALE` 直出），背景光斑也吸附物理网格。
- 生效范围：`physRes` 与 `allMini` 一样**本局有效**（12 字段 `BF_Settings` 协议未扩）；跨局默认用 `K.SAVED_TUNE.physRes` 固化，或下次再选。选项按宽度折算 `PHYS_K = 宽度 / 画布宽`（等比、不单独拉伸）；"关闭" = auto。
- 回归：`layout_test` 新增 8.6 —— 默认 1920×1080；切到 2560 后设置页仍在、`physK=1.6`、设置行显示 2560×1440、可见图片/文本四边 ×1.6 全整、score/pieces 保留；切回 1920 后 `physK=1.2` 再全整；`exportTune` 含 `physRes`。mock 补 `GetChildren` / `DestroyClientUIControl`。`skin_test` 控件预算 4153→**4161**（+8），`layout` 2027→**2035**；17 快速套件全 0 失败。
- 真机同步（2026-12-23 13:15）：`blockfall-real.lua` **578,979 字节**，SHA256 `20FE7DCBE034920D1E644FADE99596DB84C4F73CD424613C8B24D54C2913CE14`，`BF BUILD 20261223-physres-b`，已覆盖真机工程；上一版 `physres-a` 备份为 `blockfall.lua.bak-20261223-physres-a-20261223-131503`。真机设置页观感 / 重建流程待用户重载后确认。
