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
