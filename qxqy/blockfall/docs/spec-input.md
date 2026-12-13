# 输入与计时规格（Lua 移植用）

来源：`src/shared/engine.js`（约 11177 行）「输入与计时」相关实现。
目标：在只有 `OnUpdate(dt)`、没有按键事件时间戳的 Lua 环境里，复刻同一套手感。
本文只描述**玩家侧**（左侧场地）的计时；BOT 侧（`F.update` / `fieldStepFall`）走同一份 `fieldStepFall`，口径一致。

标记约定：
- `【常量】` = 原文硬编码或 DEFAULT_TUNE 里的值，逐条可查。
- `【JS】` = 依赖 `performance.now()` / `e.timeStamp` 的行为。
- `【帧】` = 用 `dt` 逐帧累加的行为。
- 所有时间单位：**毫秒（ms）**，除非写明秒。

---

## 0. 结论速览：常量表

| 名称 | 代码字段 | 默认 | 滑块范围 / 步长 | 单位 | 语义 |
|---|---|---|---|---|---|
| DAS | `tune.das` | **150** | 20–300 / 1 | ms | 按住方向键后，**第 2 格**起移所需的最短按住时长（第 1 格按下当帧立刻走） |
| ARR | `tune.arr` | **40** | 0–100 / 5 | ms | 第 2 格之后每格之间的间隔；**0 = 同帧内一路到墙** |
| SDF | `tune.sdf` | **30** | 0–200 / 1 | ms | 软降每格间隔；**0 = 一步到底**（被 20G 封顶） |
| 锁定延迟 | `tune.lock` | **500** | 0–800 / 25 | ms | 触地后自动锁定倒计时 |
| 锁定重置次数 | `tune.resets` | **15** | 1–30 / 1 | 次 | 每次成功横移/旋转消耗 1 次，用尽即强制下落 |
| DCD | `tune.dcd` | **0（关）** | 0–200 / 5 | ms | 跨块接续延迟：出块后冻结 DAS 充能一小段 |
| 出块间隔 | `tune.spawnWait` | **80** | 0–300 / 10 | ms | 锁定后（**没有消行时**）到下一块出现的等待 |
| 消行延迟 | `tune.clearWait` | **220** | 0–600 / 10 | ms | 消行动画时长；0 = 立刻塌落 |
| 硬降保护开 | `tune.hardGuard` | **true** | 开关 | — | 「防止误硬降」总开关 |
| 硬降保护时长 | `tune.hardGuardMs` | **50** | 0–200 / 10 | ms | 自动锁定后这段时间内忽略硬降键 |
| 单帧强制下落上限 | `MAX_FALL` | **20** | 常量 | 格/帧 | 只用于 `forcedFall`，不参与普通重力/软降限速 |
| 20G 每格最短间隔 | `MIN_FALL_MS` | `(1000/60)/20 ≈ **0.83333**` | 常量 | ms/格 | = 1200 格/秒，重力与软降的统一上限 |
| 1G 参考 | — | `16.6667` | 常量 | ms/格 | 600ms 显示用的换算基准 |

`MIN_FALL_MS = (1000/60) / 20 ≈ 0.8333ms/格`，等价 1200 格/秒；60fps 下即「一帧 20 格（20G）」。
「20G」在代码里不是布尔量，而是 `fallMs <= MIN_FALL_MS + 1e-9`。

---

## 1. 时间基准：每个计时量从哪来

### 1.1 JS 侧的三个时钟函数

```
gameNow()          = performance.now()            // 单调毫秒；失败退回 Date.now()
eventClock(evTs)   = 按键事件 e.timeStamp 归一化：
                      · 非数字 / <=0            → gameNow()
                      · > 1e12（epoch 毫秒）    → 减去 performance.timeOrigin
                      · |gameNow() - ts| > 2000 → 判定时基不一致，退回 gameNow()
shiftClock(evTs)   = eventClock(evTs)             // 横移专用
```

要点：**横移计时的基准是「按键真正发生的时刻」，不是「处理到这一下的时刻」**。主线程卡顿只会让这一帧晚点执行，不会把卡顿时长算进 DAS。

### 1.2 计时量来源分类表

| 量 | 单位 | 来源 | 语义 / 备注 |
|---|---|---|---|
| `held[k].downAt` | ms，绝对时刻 | **事件时间戳**（`shiftClock`） | 该方向按下的真实时刻 |
| `held[k].t` | ms，持续时长 | 每帧由 `gameNow() - downAt` **重算** | 已按住多少毫秒 = DAS 充能进度 |
| `held[k].next` | ms，绝对阈值（同样以「按住时长」为轴） | 按下时 = `das`；每次移动 `+= max(arr,1)` 或 `= t`（arr=0） | 下一次允许移动的 `t` 门槛 |
| `held[k].dcdUntil` / `dcdT` | ms，绝对时刻 / 冻结值 | 出块时 `gameNow() + dcd` | DCD 窗口终点 + 冻结的充能进度 |
| `held[k].blocked` | bool | — | DAS 已尝试移动但被挡住，停止续移 |
| `held[k].charged` | bool | `t >= next` 时置真 | 只用于出块接续与日志 |
| `held[k].pending` | bool | 按下时 `!cur` | 窗口期按下、等出块时补 1 格 |
| `held[k].tap` | bool | 按下/出块时判定 | 「按下那 1 格被挡住」，等局面一变就补 |
| `gravityAcc` | ms | **帧累加** `+= dt` | 自然重力/软降共用的时间累加器 |
| `lockAcc` | ms | **帧累加** `+= dt`（仅触地时） | 锁定倒计时 |
| `clearAcc` | ms | **帧累加** | 消行动画计时 |
| `spawnWait` | ms 或 null | **帧累加**（null = 不在窗口） | 出块间隔计时 |
| `playMs` | ms | **帧累加** | 本局有效用时（暂停不计） |
| `lastAutoLockAt` | ms，绝对时刻 | **`gameNow()`** | 上次「非硬降」锁定时刻，供 hardGuard 用 |
| `softCatchUpFrame` | bool（本帧） | 每帧清一次 | 本帧已发生补落，`fieldStepFall` 不再叠加 dt |

一句话：**横移（DAS/ARR）走事件时刻，下落/锁定/消行/出块走帧累加。**

### 1.3 Lua 侧：`OnUpdate(dt)` 模型下的等价实现

Lua 环境没有按键时间戳，只有：
1. 按键回调（按下 / 松开各一次，回调顺序可靠，但没有时刻）；
2. `OnUpdate(dt)`（每帧一次）。

**采用「虚拟单调时钟」`nowMs`**：它是**唯一**的时间轴，横移、重力、锁定、窗口全部用它。

```lua
-- 全局
local nowMs = 0            -- 虚拟单调时钟（毫秒）
local FRAME_CLAMP = 100    -- 与 JS 主循环 dt 上限一致

function OnUpdate(dt)
  local dtMs = dt * 1000                 -- 若实测 OnUpdate 的 dt 已是毫秒，则删掉 *1000
  if dtMs ~= dtMs or dtMs < 0 then dtMs = 0 end
  if dtMs > FRAME_CLAMP then dtMs = FRAME_CLAMP end   -- 【常量】帧长上限 100ms
  nowMs = nowMs + dtMs
  ...
end

-- updateHeldClock（每帧开头）
local function updateHeldClock()
  local now = nowMs
  for _, k in ipairs({"L","R"}) do
    local st = held[k]
    if st.down then
      if st.dcdUntil > 0 then
        if now < st.dcdUntil then
          st.t = st.dcdT
          st.charged = (st.t >= st.next)
          -- continue：本帧不推进
        else
          st.downAt = now - st.dcdT
          st.dcdUntil = 0
        end
      end
      if not (st.dcdUntil > 0) then
        local heldMs = now - st.downAt
        st.t = (heldMs > 0) and heldMs or 0
        if st.t >= st.next then st.charged = true end
      end
    end
  end
end
```

按键回调：

```lua
function OnKeyDown(code)          -- 千星：AddKeyEventListener / 键盘信号回调
  local act = actOf(code)
  if act == "left" or act == "right" then
    pressShift(act == "left" and "L" or "R")   -- downAt = nowMs（上一帧末）
  elseif act == "soft" then
    if inWindow() then held.soft = true        -- 窗口内只登记按住
    else held.soft = true; gravityAcc = fallInterval() end
  elseif act == "hard" then
    if not inWindow() then hardDrop() end
  ...
end
```

**按下需要「立即移动 1 格」时**，两种写法都等价，二选一：

- **A（推荐）**：直接在 `OnKeyDown` 里调用 `pressShift`，与 JS 一样在事件处理里立刻 `tryMove(±1,0)`。此时 `nowMs` 是「上一帧末」，`st.t ≈ 0`，第 1 格当帧生效。
- **B**：回调只置 `keysDown[act] = true` 与 `pressQueued[side] = true`，在下一个 `OnUpdate` 开头、`nowMs += dtMs` **之前**统一处理按下（此时 `st.t = 0`），第 1 格在下一帧生效。**不要**在 `nowMs += dtMs` 之后处理按下，否则第 1 格就吃掉了 1 帧 DAS。

### 1.4 差在哪里（必须写在实现注释里）

| 项目 | JS | Lua 近似 | 最大误差 | 玩家可感知？ |
|---|---|---|---|---|
| 按下时刻 | `e.timeStamp`（真实发生） | `nowMs`（上一帧末 / 本帧初） | ≤ 1 帧（60fps≈16.7ms，30fps≈33ms） | 轻微：DAS 实际触发晚 ≤1 帧 |
| 松开时刻 | 同上 | 同上 | ≤ 1 帧 | 几乎不可感知 |
| 卡顿补偿 | 横移按真实时长算，卡顿不算进 DAS | `dt` 被 clamp 到 100ms，长卡顿**会少算** | 单次卡顿丢 (实际−100)ms | 极端掉帧时 DAS 略慢 |
| 同帧内「松 A → 按 D」的相对顺序 | 时间戳能区分先后 | 只能靠回调顺序（顺序对，时间差被抹成 0） | 0–1 帧 | 几乎不可感知 |
| 重力 / 锁定 / 消行 / 出块 | 帧累加 | 帧累加（完全一致） | 0 | 无 |
| 主循环 dt 上限 | 100ms | 需自己 clamp | — | 不 clamp 会出现「一帧掉 20 格」 |

**近似策略总结（必须遵守）**
1. 全部时间用 `nowMs` 一条轴，不要混用 `os.time()`（秒级）或 `os.clock()`（可能是 CPU 时间）。
2. `dtMs` 必须 clamp 到 100ms；`dtMs <= 0` 时按 0 处理。
3. DAS/ARR/SDF/锁定/窗口**全部用 ms 阈值**，不要写成「每 N 帧」。
4. 横移的 `while` 循环要保留（ARR=0 时同帧多格，最多 30 格/帧，见 2.5）。
5. `arr == 0` 时按 `st.next = st.t` 处理（不是 `+= 0`，否则死循环）。

---

## 2. 横向移动：DAS / ARR 状态机

### 2.1 `held` 结构

```lua
held = {
  L = { down=false, downAt=0, t=0, next=0, blocked=false, charged=false,
        pending=false, tap=false, dcdUntil=0, dcdT=0 },
  R = { ... 同结构 ... },
  active = nil,   -- "L" / "R" / nil：当前生效侧（最后按下且仍按住的那一侧）
  soft = false,   -- 软降物理按住
}
```

字段含义（逐个）：

| 字段 | 含义 |
|---|---|
| `down` | 物理按住（keydown 置真，keyup 置假） |
| `downAt` | 按下时刻（`nowMs` 轴），DCD 结束时会重写 |
| `t` | 已按住的毫秒数（= DAS 充能进度），每帧重算 |
| `next` | 下一次允许移动的 `t` 门槛（按下时 = DAS） |
| `blocked` | DAS 已经尝试过并撞墙/撞块，暂停续移，等「局面变化」解除 |
| `charged` | `t >= next` 的缓存位（只给 rearm / 日志用） |
| `pending` | 按下时场上没有方块（窗口期/倒计时），这 1 格留到出块时补 |
| `tap` | 按下那 1 格被挡住了，等局面一变马上补（不等 DAS） |
| `dcdUntil` / `dcdT` | DCD 窗口终点 / 窗口期内冻结的充能进度 |

### 2.2 `pressShift(side)` —— 按下

**结论：按下当帧立即移动 1 格，与 DAS 无关。DAS 只决定第 2 格及以后。**

```
pressShift(side):
  ① updateHeldClock()                       -- 先刷新另一侧的真实时长（日志/一致性）
  ② at = nowMs                              -- Lua：没有事件时间戳
  ③ st = held[side]
     st.down = true
     st.downAt = at
     st.t = max(0, nowMs - at)              -- ≈ 0
     st.next = tune.das                     -- 【常量】默认 150
     st.blocked = false
     st.charged = false
     st.dcdUntil = 0 ; st.dcdT = 0
  ④ other = (side=="L") and held.R or held.L
     other.tap = false                      -- 换方向：作废另一侧未补的那 1 格
  ⑤ held.active = side                      -- 最后按下的一侧生效
  ⑥ st.pending = (cur == nil)               -- 场上没方块 → 这 1 格留到出块
  ⑦ if cur == nil then st.tap = false; return end   -- 无法移动：pending 已成事实，tap 必为 false
  ⑧ x0 = cur.x
     tryMove(dir, 0)                        -- dir = -1(L) / +1(R)：这是第 1 格
  ⑨ st.tap = (not st.pending) and cur ~= nil and (cur.x == x0)
        -- 只有「真按下且确实没动」才认定为被挡
        -- ⚠ 不能用 tryMove 的返回值：它「移动成功但重置额度耗尽」时也返回 false
```

分支表：

| 情形 | 行为 |
|---|---|
| 正常按下、前方有空间 | 当帧移动 1 格；`tap=false`；之后等 `t >= das` 走第 2 格 |
| 按下、前方被墙/块挡住 | 当帧不动；`tap=true`，`blocked=false`（还没到 DAS，不算 blocked） |
| 按下时 `cur == nil`（消行/出块窗口/倒计时） | 只登记 `down`，`pending=true`；出块时由 `rearmShift` 补 1 格 |
| 另一侧仍按住时按新方向 | 新方向立刻 1 格；`active` 切到新侧；旧侧仍继续充能但不再移动，且 `old.tap=false` |
| 同一方向重复 keydown（系统重复） | **必须忽略**（JS 用 `e.repeat` 过滤）。Lua 侧：`st.down` 已经为真就 return |
| 暂停 / 结束 / 倒计时冻结期 | 按键仍可登记（`running && !paused && !over` 之外不登记） |

### 2.3 `releaseShift(side)` —— 松开

```
releaseShift(side):
  ① updateHeldClock()
  ② st = held[side] ; if not st.down then return end
  ③ st.down = false
     st.pending = false
     st.tap = false
     st.dcdUntil = 0 ; st.dcdT = 0
  ④ if held.active ~= side then return end          -- 松的不是生效侧：只清状态
  ⑤ other = 另一侧
     held.active = other.down and (另一侧名) or nil
        -- 另一侧仍按住 → 生效侧回退到它，**它的充能进度完整保留**（不清零、不重算 DAS）
```

关键点：**换手不重置 DAS**。按住左 100ms 再补按右、然后松右，左侧回到 `t=100ms` 继续充能。

### 2.4 `updateHeldClock()` —— 每帧刷新充能（DCD 核心）

每帧**最先**调用（在主循环里紧接 `dt` 计算之后、任何物理之前）。

```
updateHeldClock():
  now = nowMs
  for k in {L,R}:
    st = held[k]
    if not st.down: continue
    if st.dcdUntil > 0:
       if now < st.dcdUntil:                 -- DCD 窗口内
          st.t = st.dcdT                     -- 冻结进度
          st.charged = (st.t >= st.next)
          continue                           -- 本帧不推进
       st.downAt = now - st.dcdT             -- 窗口结束：把 downAt 平移，使 t 从冻结值继续
       st.dcdUntil = 0
    heldMs = now - st.downAt
    st.t = max(0, heldMs)
    if st.t >= st.next: st.charged = true
```

DCD 的净效果：**出块后 DAS 充能暂停 `dcd` 毫秒，然后从暂停前的进度继续**，窗口时间不计入按住时长。默认 `dcd = 0`（关闭）。

### 2.5 `stepHorizontalMoves()` —— 每帧的 DAS/ARR 横移

```
stepHorizontalMoves():
  softCatchUpFrame = false
  for k in {L,R}:
     st = held[k]
     if not st.down: continue
     if st.dcdUntil > 0 and nowMs < st.dcdUntil: continue     -- DCD 内不移动、不续 ARR
     guard = 0
     while held.active == k and (not st.blocked) and (not forceLock)
           and st.t >= st.next and guard < 30:                -- 【常量】单帧最多 30 格
        guard = guard + 1
        if not tryMove(dir(k), 0) then
           st.blocked = true          -- 撞墙/撞块：停，等局面变化
           break
        end
        st.tap = false                -- 已经移动过（= 按下那格也补上了），别重复补
        if tune.arr == 0 then
           st.next = st.t             -- 【常量】ARR=0：同帧内一路到墙
        else
           st.next = st.next + math.max(tune.arr, 1)   -- 【常量】最小 1ms
        end
        softDropCatchUp()             -- 每横移一格都尝试补落（见 3.3）
     end
  retryTapBuffer()                    -- DAS 之后再处理「按下被挡的那 1 格」
```

节奏（DAS=150、ARR=40、60fps）：

```
t=0ms     第 1 格（按下当帧）
t=150ms   第 2 格（t >= das）
t=190ms   第 3 格
t=230ms   第 4 格 …
ARR=40ms ⇒ 约 25 格/秒；ARR=0 ⇒ 按下一帧内直接贴墙（最多 30 格）
```

`held.active == nil` 时任何一侧都不移动，但两侧的 `t` 仍在涨。

### 2.6 `rearmShift()` —— 出块接续（`spawn()` 末尾调用）

```
rearmShift():
  now = nowMs
  dcd = max(0, tune.dcd)
  any = nil
  for k in {L,R}:
     st = held[k]
     if not st.down: continue
     any = k
     if dcd > 0 and not st.pending:          -- DCD 只作用于「跨块时已经按住」的方向
        st.dcdUntil = now + dcd
        st.dcdT = st.t                       -- 冻结当前进度
     else
        st.dcdUntil = 0 ; st.dcdT = 0        -- 窗口里刚按下的键（pending）：按新按下处理
     if st.blocked or st.charged or st.t >= st.next:
        st.blocked = false
        st.next = st.t                       -- 已充满 → 下一帧就按 ARR 续移
                                             -- 未充满 → next 保持原 DAS 值，接着蓄
     st.tap = false                          -- 上一块遗留的 tap 不带到新块
  if any and not (held.active and held[held.active].down): held.active = any
  -- 窗口期里按下的那一下：补 1 格（当时 cur 为 nil，tryMove 无效）
  if held.active:
     st = held[held.active]
     if st and st.down and st.pending:
        st.pending = false
        x0 = cur and cur.x or nil
        tryMove(dir, 0)
        st.tap = (x0 ~= nil and cur ~= nil and cur.x == x0)   -- 出块位也被挡 → 照样记 tap
```

要点：
- **跨块不清零**：按住不放时 DAS 蓄力是连续的（出块前蓄满 ⇒ 出块后按 ARR 续移，ARR=0 时一出场就贴墙）。
- 只有「松开再按」才会在 `pressShift` 里把 `t` 归零。
- 窗口期按下的那一格在出块时补上，且**只补 1 格**。

### 2.7 `rearmAfterRotate()` / `releaseWallBlock()`

```
rearmAfterRotate():                  -- 旋转成功后调用（tryRotate / tryRotate180 内部）
  for k in {L,R}:
     st = held[k]
     if not st.down or not st.blocked: continue
     st.blocked = false
     st.next = st.t + math.max(tune.arr, 1)
     -- 只解除贴墙暂停：下一次移动仍等一个 ARR，不提前触发、不重置 DAS 充能

releaseWallBlock():                  -- 任何「移动成功」后调用（横移成功 / 下落成功）
  for k in {L,R}:
     st = held[k]
     if st.blocked:
        st.blocked = false
        st.next = st.t               -- 对齐到当前时刻，避免解除后一帧补跳好几格
```

调用点（逐个记清）：
1. `tryMove(dx≠0)` 成功 → `releaseWallBlock()`（两侧都解）。
2. `tryMove(dy>0)` 成功（下落/软降/重力）→ `releaseWallBlock()`。
3. 旋转成功（含 O 块、180°、踢墙）→ `rearmAfterRotate()`。
4. `exhaustLockResets()` 里落到新低行 → `releaseWallBlock()`。
5. `forcedFall` 每帧结算后 → `releaseWallBlock()`。

注意 `releaseWallBlock` 是**双侧**的：左移成功也会解除右侧的撞墙暂停。

### 2.8 `retryTapBuffer()` —— tap 补位（最容易漏）

**问题**：按住方向键时贴着墙/块，按下的那 1 格没走成。旧实现要等 DAS 充满才再试，中途下落/旋转腾出空间也不动。现在：局面一变就立刻补 1 格，**不等 DAS**。

```
retryTapBuffer():
  if cur == nil or clearing or forceLock: return
  for k in {L,R}:
     st = held[k]
     if not st.down: continue
     if not st.tap: continue
     if st.blocked: continue                 -- DAS 已试过并被挡：交给 releaseWallBlock/rearmAfterRotate
     if held.active ~= k: continue            -- 只补当前生效侧
     if st.dcdUntil > 0 and nowMs < st.dcdUntil: continue
     x0 = cur.x
     tryMove(dir(k), 0)
     if cur and cur.x ~= x0: st.tap = false   -- 补上了
  -- 补上之后 DAS 计时不变：继续按原来的 next 走，不因补了这 1 格而重置
```

调用点：`stepHorizontalMoves()` 末尾（每帧一次，DAS 循环之后）。
`tap` 的清零点：①移动成功②按下另一侧③松开该侧④出块（`rearmShift`）。

### 2.9 `clearInputState()` —— 清空所有输入状态

```
clearInputState():
  for k in {L,R}:
     st.down=false; st.downAt=0; st.t=0; st.next=0;
     st.blocked=false; st.charged=false; st.pending=false; st.tap=false;
     st.dcdUntil=0; st.dcdT=0
  held.active = nil
  held.soft = false
  edgeBumpSide = nil        -- 撞墙抖动标记（视觉）
  keyPhys  = {}             -- 物理按住表（旋转/暂存）
  downActs = {}             -- 物理键 → 动作反查表（Lua 侧可省）
  clearPreInput()           -- pre.cwDown/ccwDown/holdDown=false, lastDir=0
```

调用点：重置、结束、暂停、失焦/切后台、改键。

---

## 3. 软降与自然重力

### 3.1 三个速度函数

```
speedMs():                              -- 自然重力：每格毫秒
  if endlessRules() then return Infinity         -- 练习 / 对战：重力 0
  if masterMode()  then return MIN_FALL_MS       -- 大师模式固定 20G
  lv = max(1, level)
  f  = 0.8 - (lv-1)*0.007
  raw = max(0.01, max(0.05, f)^(lv-1) * 1000)
  return max(MIN_FALL_MS, raw)                   -- 封顶 20G

is20GGravity():                         -- 是否已到 20G
  return (not endlessRules()) and speedMs() <= MIN_FALL_MS + 1e-9

fallInterval():                         -- 本帧实际使用的「每格毫秒」
  softMs = max(0, tune.sdf)
  softIv = max(softMs, MIN_FALL_MS)              -- 软降不比 20G 快（sdf=0 也按 20G）
  if endlessRules() then return held.soft and softIv or Infinity
  g = speedMs()
  if not held.soft then return g
  return min(g, softIv)                          -- 软降与重力取更快的那个
```

数值样例（`speedMs`）：L1=1000ms(1G)、L2≈793ms、L5≈355ms、L8≈135ms、L10≈64ms、L18≈1.46ms(≈11.4G)、**L19 起公式值 0.821ms < 0.8333 → 封顶 20G**。
`endlessRules()`（练习 / 1v1 / 反噬 / 核弹，且非混战、非 PPS 预设）⇒ 重力 `Infinity`、锁定 `Infinity`、重置次数 `Infinity`。

**叠加/互斥关系（必须照抄）**：
- 软降**不与重力相加**，而是**取更快的间隔** `min(gravity, sdf)`；二者共用同一个 `gravityAcc` 累加器。
- 练习模式（重力 0）软降仍按 SDF 生效，且同样被 20G 封顶。
- `sdf = 0` 等价「一步到底」，实现上就是 `softIv = MIN_FALL_MS`（20G），不是无限大速度。
- 每自然/软降下落 1 格，若 `held.soft` 为真则 `+1` 分（硬降每格 +2）。

### 3.2 软降按下：立刻推进 1 格（下一帧生效）

```
onSoftDown():
  held.soft = true
  gravityAcc = fallInterval()      -- 预置一个完整间隔 ⇒ 下一次 fieldStepFall 立刻掉 1 格
```

注意：
- 这不是「同帧掉格」，而是**下一帧必然掉 1 格**（因为 `gravAcc` 已被预置到 `iv`，加 dt 后 ≥ iv）。
- 窗口期（`clearing`/`spawnWait`/`spawnHold`）按下软降**只置 `held.soft = true`**，不动 `gravityAcc`；出块时 `spawn()` 里 `gravityAcc = held.soft and fallInterval() or 0` 等效补上。
- 系统按键重复必须忽略；软降靠「按住状态 + 自身间隔」匀速推进，**不走 DAS 充能**。
- `fieldStepFall` 开头会把 `gravAcc` 夹到 `iv`，所以预置最多只兑现 1 格。

### 3.3 `softDropCatchUp()` —— 恢复可下落的立即补落

用途：按住软降时方块本来贴地（`grounded = true`），一旦因为横移 / 旋转 / 局面变化重新出现下落空间，**立刻落下去，不等下一个 SDF 间隔**。

```
softDropCatchUp():
  if cur == nil or clearing: return false
  g20 = is20GGravity()
  if not held.soft and not g20: return false
  -- ⚠ grounded 是「上一次下落结算时的触地标记」，可能已过期（旋转/横移腾出空间后仍为 true）
  if not grounded or not canFall(): return false   -- canFall = fits(cur, y+1)
  if g20:
     -- 【常量】自然 20G：直接落到支撑面，不显示逐格下落过程
     n = 0
     while n < TOT and dropOne(): n = n + 1
     gravityAcc = 0
     softCatchUpFrame = true
     grounded = (not canFall())
     return true
  ok = dropOne()                 -- 只补 1 格
  if ok:
     gravityAcc = 0              -- 这一格算「补落」，下一格重新按 SDF 计时
     softCatchUpFrame = true     -- 本帧 fieldStepFall 不再叠加 dt
     grounded = false
  return ok
```

调用点：①`stepHorizontalMoves()` 里**每横移一格成功后**；②主循环里横移结算之后**无条件再调一次**（覆盖旋转腾出空间的情形）。

### 3.4 `fieldStepFall(dt, fallMs, lockMs)` —— 下落 + 锁定主实现

玩家与 BOT 共用。玩家侧通过适配器读写 `cur/gravityAcc/lockAcc/grounded`，`dropOne` = `tryMove(0,1)` + 软降计分，`lockNow` = `lockPiece()`。

```
fieldStepFall(dt, iv, lockMs):
  if cur == nil: return
  if not (iv > 0): return                         -- 0 / Infinity 非法：不推进
  gravityAcc = min(gravityAcc, iv)                -- 积压最多留一个间隔
  gravityAcc = gravityAcc + dt
  maxSteps = max(1, ceil(dt / iv) + 2)            -- 安全上限
  steps = 0
  while gravityAcc >= iv and steps < maxSteps:
     gravityAcc = gravityAcc - iv
     if not dropOne():
        gravityAcc = 0                            -- 触底清空积压，避免落地瞬间补跳
        break
     steps = steps + 1
  if gravityAcc >= iv and steps >= maxSteps: gravityAcc = 0    -- 异常积压丢弃
  grounded = (not canFall())
  if grounded:
     gravityAcc = 0                               -- 触地即重置重力计时
     lockAcc = lockAcc + dt
     if lockAcc >= lockMs: lockNow()
  -- 空中不清 lockAcc：向上踢墙后落回原高度保留旧计时（防无限刷新）
```

要点：
- 每格单独走碰撞检测 ⇒ 一帧补多格也不会穿模。
- `iv` 已保证 ≥ `MIN_FALL_MS`，所以**不需要按帧限步**；格/秒只由 `iv` 决定，帧率无关。
- **一帧最多下落 `floor(dt/iv)` 格（含余数），自然重力下不是「一帧 1 格」**；20G 时才达 20 格/帧。
- 触地那一帧的 `dt` 会**整帧**加进 `lockAcc`（哪怕方块是本帧中途才落地），这是 JS 原实现的近似，移植照抄即可。

### 3.5 主循环里的 20G 特殊分支

`is20GGravity()` 为真时**不走 `fieldStepFall`**，改为：

```
if is20GGravity():
   n = 0
   while n < TOT and dropOne(): n = n + 1        -- 直接落到支撑面
   gravityAcc = 0
   grounded = (not canFall())
   if grounded:
      lockAcc = lockAcc + dt
      if lockAcc >= lockDelayMs(): lockPiece()
else:
   fieldStepFall(softCatchUpFrame and 0 or dt, fallInterval(), lockDelayMs())
```

- 20G 下落过程不显示；落地后按正常锁定延迟计时。
- 该分支**忽略 `softCatchUpFrame`**（无所谓，已经落底）。
- `dropOne` 内部仍按 `held.soft` 每格 +1 分。

---

## 4. 锁定

### 4.1 `lockDelayMs()`

```
lockDelayMs():
  if endlessRules(): return Infinity           -- 练习 / 1v1：永不自动锁定
  slider = max(0, tune.lock)                    -- 【常量】默认 500
  idx = (level < 20) and -1 or min(21-1, level - 20)
  if idx < 0: return slider                     -- 19 级及以前：完全用滑块
  return min(slider, HIGH_LOCK_MS[idx])         -- 20 级起：取滑块与该级表值的较小者
```

`HIGH_LOCK_MS`（21 档，20 级 = M10 … 40 级 = M30，41 级起封顶 M30）：

```
[491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
 190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6]
```

即 `level 20→491.6, 21→460, 22→420, 23→380, 24→340, 25→291.6, 26→280, 27→260, 28→250, 29→220, 30→191.6, 31→190, 32→180, 33→170, 34→160, 35→141.6, 36→140, 37→130, 38→120, 39→110, 40+→91.6`。

### 4.2 `lockAcc` 的所有清零点（清单）

| 触发 | 动作 |
|---|---|
| 成功横移（`tryMove(dx≠0)` → `touchLockReset`） | `lockAcc = 0`，`lockResets++` |
| 成功旋转（含 O / 180° / 踢墙 → `touchLockReset`） | 同上 |
| 落到**新的最低行**（`pieceLowestRow() > lockFloorRow`） | `lockAcc = 0`，`lockResets = 0`，`lockFloorRow = low` |
| 生成（`spawn`） | `lockAcc = 0`，`lockResets = 0`，`lockFloorRow = pieceLowestRow()` |
| `exhaustLockResets()` 内部 | `lockAcc = 0`（随后可能被设为 `lockDelayMs()`） |
| `forcedFall` 每帧结算 | `lockAcc = 0` |
| 撤销恢复（`restoreState`） | `lockAcc = 0` |
| `reset()` | `lockAcc = 0` |
| **触地**（`fieldStepFall` / 20G 分支） | `lockAcc += dt`（累加，**不清零**） |
| **空中** | **不清零**（踢墙回到原高度保留旧计时） |

### 4.3 锁定重置次数口径（`lockResets` / `lockFloorRow`）

```
resetLimit() = endlessRules() and Infinity or max(0, tune.resets)      -- 【常量】默认 15

touchLockReset():                  -- 每次「成功」横移或旋转后调用
  if cur == nil: return
  lim = resetLimit()
  if lockResets < lim:
     lockAcc = 0                   -- 重置锁定倒计时
     lockResets = lockResets + 1   -- 消耗 1 次
  if lockResets >= lim: return exhaustLockResets()      -- 用尽 → 立即强制下落
  return true
```

口径（逐条）：
1. **空中和地面的成功移动/旋转都消耗额度**，不只是贴地时。
2. 只有「**落到比本块历史最低点更深**」才把 `lockResets` 归零、`lockFloorRow` 抬到新低行。向上踢墙后落回原高度**不刷新**。
3. 生成时 `lockResets = 0`、`lockFloorRow = pieceLowestRow()`（生成姿态的最低格行号，矩阵坐标，向下为正）。
4. 第 15 次移动仍会先把 `lockAcc` 清零、`lockResets` 变 15，然后**立刻**触发 `exhaustLockResets()`。
5. 练习 / 1v1：`lim = Infinity` ⇒ 每次移动都清 `lockAcc`，`locked` 永不发生（配合 `lockDelayMs() = Infinity`）。
6. `resets = 0`（存档可写）时：第一次移动就 `0 >= 0` 直接强制下落。

### 4.4 `exhaustLockResets()` —— 额度用尽

```
exhaustLockResets():
  if cur == nil or clearing: return true
  steps = 0
  while steps < MAX_FALL and pieceLowestRow() <= lockFloorRow and fits(cur, y+1):
     cur.y = cur.y + 1                       -- 逐格检测，不穿模
     steps = steps + 1
  gravityAcc = 0 ; lockAcc = 0
  if pieceLowestRow() > lockFloorRow:        -- 已落到重置高度以下
     forcedFall = false
     lockFloorRow = pieceLowestRow()
     lockResets = 0
     releaseWallBlock()
     return true                             -- 玩家可继续操作（ARR=0 的飞行能接着走）
  if fits(cur, y+1):
     forcedFall = true                       -- 本帧到 20 格上限，下一帧继续
     return true
  forcedFall = false
  lockAcc = lockDelayMs()
  forceLock = true                           -- 下方没空间：下一帧原地立即锁定
  return false
```

`forcedFall` 每帧（主循环，`cur` 存在且不在窗口期时）：

```
if forcedFall:
   steps = 0
   while steps < MAX_FALL and pieceLowestRow() <= lockFloorRow and fits(cur, y+1):
      cur.y = cur.y + 1 ; steps = steps + 1
   gravityAcc = 0 ; lockAcc = 0
   releaseWallBlock()
   if pieceLowestRow() > lockFloorRow:
      forcedFall = false
      lockFloorRow = pieceLowestRow()
      lockResets = 0
      -- 注意：这里不 return，本帧继续走横移
   elseif fits(cur, y+1):
      frameEnd(); return                   -- 本帧到 20 格上限，下一帧继续
   else:
      forcedFall = false
      lockAcc = lockDelayMs()
      forceLock = true                     -- 交给下一帧开头的 forceLock 分支
```

`forceLock` 分支（主循环**最前面**，窗口期判断之前）：

```
if forceLock:
   forceLock = false
   if cur and not clearing: lockPiece()     -- 原地锁定
   frameEnd(); return
```

### 4.5 硬降与 hardGuard

```
hardDrop(force):                    -- 玩家按硬降键：force = false
  if cur == nil or not running or paused or over or clearing: return
  if hardGuardActive(force): return           -- 自动锁定后的保护窗口内忽略
  gy = ghostY()                               -- 能落到的最底行
  d  = gy - cur.y
  if d > 0:
     score = score + d * 2                    -- 【常量】每格 +2 分
     cur.y = gy
     lastAction = "drop"
  hardDropLock = true                         -- 本次锁定归硬降所有（只播硬降音）
  lockPiece()                                 -- 立即锁定，不等 lockAcc

hardGuardActive(force):
  if force: return false                      -- 脚本/AI 的硬降不受保护窗口限制
  if tune.hardGuard == false: return false
  ms = max(0, tune.hardGuardMs)               -- 【常量】默认 50
  if ms <= 0: return false
  return (nowMs - lastAutoLockAt) < ms
```

`lastAutoLockAt` 的写入点：`lockPiece()` 里 **`if not viaHardDrop` 才写 `nowMs`**。
所以：自动锁定（`lockAcc` 到期）、`forceLock` 原地锁定、强制下落后的锁定 → 都会刷新保护窗；**硬降锁定不刷新**（否则连打硬降会自己挡住自己）。

保护窗只在 `spawnWait < hardGuardMs` 时才看得出效果（默认 `spawnWait=80 > 50`，所以默认基本不触发）。窗口期内按硬降键**直接被丢弃**（不是排队）。

另外：`inWindow()` 期间按硬降键根本不会进 `hardDrop`（`onDown` 在窗口分支里只处理左右/软降），所以 `cur == nil` 时硬降天然无效。

### 4.6 一帧内的锁定判定顺序（照抄）

```
1. 若 forceLock → lockPiece()，本帧结束
2. 若在消行/出块窗口 → 只推进窗口计时，本帧结束
3. 若 forcedFall → 强制下落结算（可能落到新低行 / 继续 / 设 forceLock）
4. 横移（DAS/ARR + 每格补落 + tap 补位）
5. 无条件 softDropCatchUp()
6. 下落与锁定：
   20G 分支：直接落底 → grounded 时 lockAcc += dt → 到期 lockPiece
   否则    ：fieldStepFall(dt 或 0, fallInterval(), lockDelayMs())
7. 绘制 / HUD
```

---

## 5. 消行等待、出块间隔、预输入

### 5.1 状态与时长

| 状态 | 变量 | 时长 | 进入条件 | 退出动作 |
|---|---|---|---|---|
| 消行动画 | `clearing ≠ nil`, `clearAcc` | `clearDelayMs()` = `tune.clearWait`（默认 **220**，0 = 立刻塌落；非法值回落 220） | `lockPiece` 时 `full.length > 0` | `collapseRows()` → `clearing = nil` → 直接 `resolvePreInput()`（**不再等 spawnWait**） |
| 出块间隔 | `spawnWait`（ms，null = 不在窗口） | `max(0, tune.spawnWait)`（默认 **80**） | `lockPiece` 时**没有消行** ⇒ `spawnWait = 0` | `spawnWait >= 80` → `spawnWait = nil` → `resolvePreInput()` |
| 回合制延迟出块 | `spawnHold`（bool） | 无固定时长（等对手追平/轮到本侧） | 窗口走完但 `turnSpawnBlockedFor("P")` 为真 | 解除的当帧立刻 `resolvePreInput()`（不重走出块间隔） |

`inWindow() = (clearing ≠ nil) or (spawnWait ≠ nil) or spawnHold`

### 5.2 窗口期的 tick（主循环，物理之前）

```
if clearing or spawnWait ~= nil or spawnHold:
   if clearing:            clearAcc = clearAcc + dt
   elseif spawnWait ~= nil: spawnWait = spawnWait + dt
   -- 窗口期不需要为 DAS 额外累加：updateHeldClock 每帧按 nowMs 重算 t
   if clearing and clearAcc >= clearDelayMs():
      collapseRows()
      clearing = nil
      if turnSpawnBlockedFor("P"): spawnHold = true
      else resolvePreInput()
   elseif (not clearing) and spawnWait ~= nil and spawnWait >= max(0, tune.spawnWait):
      spawnWait = nil
      if turnSpawnBlockedFor("P"): spawnHold = true
      else resolvePreInput()
   elseif (not clearing) and spawnWait == nil and spawnHold
          and not turnSpawnBlockedFor("P"):
      spawnHold = false
      resolvePreInput()
   frameEnd(); return          -- 本帧不做重力/横移/锁定
```

**顺序铁律**：`clearAcc` 用 `dt` 累加（不是真实时刻）；消行塌落后**立刻**出块（无额外 `spawnWait`）；`spawnHold` 解除时**立刻**出块。

### 5.3 窗口期允许 / 禁止的操作

| 操作 | 窗口期（clearing / spawnWait / spawnHold）行为 |
|---|---|
| 左 / 右 | 允许，走 `pressShift`：`cur == nil` ⇒ 只登记 `down` + `pending = true`，不移动、不产生 `tap`；DAS **照常按真实时长充能**（跨块连续） |
| 软降 | 只置 `held.soft = true`，不动 `gravityAcc`；出块时由 `spawn()` 预置一个间隔 ⇒ 出块后第一帧掉 1 格 |
| 旋转 / 暂存 | **效果延迟**：物理状态登记到 `keyPhys`，按预输入规则在窗口结束时结算 |
| 硬降 | 忽略（`onDown` 在窗口分支直接 return） |
| 重开 / 暂停 / 撤销 | 允许（在这些分支之前处理） |

### 5.4 预输入：click / hold 两种模式

```
pre = { cwDown=false, ccwDown=false, lastDir=0, holdDown=false }
preModeOf(act):  act == "hold" and tune.preHoldMode or tune.preRotMode
                 非法值一律按 "click"；"off" = 不收
```

| 模式 | 按下 | 松开 | 触发条件 |
|---|---|---|---|
| `off` | 不记录 | — | 永不生效 |
| `hold` | `pre.X = true`（跟随物理按住） | **立即清除**（`pre.X = false`） | 窗口结束时**仍按住**才生效 |
| `click` | `pre.X = true` 并锁存（只在 `inWindow()` 或 `countdownActive` 时记） | **不解除**（松开不取消） | 窗口结束时结算一次；连点只算一次，旋转取**最后按下**的方向 |

```
setKeyPhys(act, down):
  keyPhys[act] = down
  if over: return
  mode = preModeOf(act)
  if mode == "off": return
  if mode == "click":
     if not down: return                  -- 松开不解除
     if not inWindow() and not countdownActive: return   -- 只在窗口/倒计时里锁存
     if act == "cw":  pre.cwDown = true;  pre.lastDir = 1
     if act == "ccw": pre.ccwDown = true; pre.lastDir = -1
     if act == "hold": pre.holdDown = true
     return
  -- hold 模式：跟随物理按住，窗口内松手即解除
  if act == "cw":  pre.cwDown = down;  if down then pre.lastDir = 1 end
  if act == "ccw": pre.ccwDown = down; if down then pre.lastDir = -1 end
  if act == "hold": pre.holdDown = down

preRotDir():
  if pre.cwDown and pre.ccwDown: return pre.lastDir    -- 两向都按住：取最后按下者
  if pre.cwDown:  return 1
  if pre.ccwDown: return -1
  return 0

capturePreOnLock():            -- lockPiece() 里调用（在 clearing/clearAcc 赋值之后、结算之前）
  if preModeOf("rot") == "hold":
     if keyPhys["cw"]:  pre.cwDown = true
     if keyPhys["ccw"]: pre.ccwDown = true
  if preModeOf("hold") == "hold" and keyPhys["hold"]: pre.holdDown = true
  -- 只补「按住型」；click 型与 off 不补。只置真，不清除。
```

`capturePreOnLock` 的作用：锁定瞬间新窗口才建立，而按键（`keydown`）可能**先于**窗口发生（同一帧锁定前就按住了），所以要在锁定那一刻补捕一次物理按住状态。

### 5.5 `resolvePreInput()` —— 窗口结束的结算顺序

```
resolvePreInput():
  wantHold = pre.holdDown and preModeOf("hold") ~= "off"
  dir      = preRotDir()
  if preModeOf("rot") == "off": dir = 0
  clearPreInput()                       -- 先清，避免结算过程里重入
  if wantHold:
     incoming = queue.shift()           -- 本来要出的那块进 HOLD
     prev = holdType
     holdType = incoming
     spawn(prev, fromHold=true, preRot=dir)     -- 换出的块（可能为空 → 抽新的）
     canHold = playerPracticeLike() and true or false
     return
  spawn(nil, false, dir)
```

**结算顺序（必须照抄）**：`先 HOLD（决定出哪个块）→ 再旋转（决定朝向）→ 再 spawn（初始化计时 + rearmShift）`。
`spawn()` 内部的旋转是「预旋转」：`findSpawn(type, preRot)` 先按目标朝向找生成位，找不到再走 Clutch 抬升；仍放不下 → `finish()`（顶死）。

### 5.6 出块时的状态初始化（`spawn` 末尾，逐条）

```
cur = { type, rot, x, y, uid }
curSpawn = { rot, x, y }                  -- 撤销用
grounded = false
lockAcc  = 0
lockResets = 0
lockFloorRow = pieceLowestRow()
gravityAcc = held.soft and fallInterval() or 0
forcedFall = false
canHold = (not fromHold) 或练习模式恒真
rearmShift()                              -- 接续 DAS + 补 pending 那 1 格（见 2.6）
```

---

## 6. 开局倒计时（可选实现；移植时若不做倒计时，整节跳过）

倒计时期间 `countdownActive = true`，主循环**在 `updateHeldClock` 之前就返回**（只重画），所以物理/横移/锁定全部冻结；但 `keydown` 仍会登记方向与旋转/暂存（`cur == nil`，故只产生 `pending` 与 `pre`）。

```
capHeldAtSpawn():                          -- 倒计时结束、出第一块之前调用
  das = max(0, tune.das)
  for k in {L,R}:
     st = held[k]
     if not st.down: continue
     charged = min(max(0, nowMs - st.downAt), das)     -- 按住时长最多算到 DAS 满
     st.t = charged
     st.downAt = nowMs - charged
     st.next = max(das, charged + max(tune.arr, 1))    -- 别把 3 秒倒计时折算成额外 ARR 位移
     st.charged = false
     st.blocked = false
     st.dcdUntil = 0 ; st.dcdT = 0

spawnFirstWithPre():                       -- 倒计时结束的出块
  rotOn  = preModeOf("rot") ~= "off"
  dir    = rotOn and preRotDir() or 0
  holdOn = pre.holdDown and preModeOf("hold") ~= "off"
  clearPreInput()
  if holdOn:
     spawn(nil, false)                     -- 先出第一块
     if cur then doHold() end              -- 再换进 HOLD
     if cur and dir ~= 0 then tryRotate(dir) end
  else:
     spawn(nil, false, dir)                -- 预旋转作用在最终出场的块上
```

净效果（倒计时按住方向键）：出块瞬间 `pending` 补 1 格（第 1 格），下一次移动要等 `ARR`（因为 `next = das + max(arr,1)`，而 `t = das`）。

---

## 7. 暂停 / 结束 / 重开时的清理

| 场景 | 清理动作 | 备注 |
|---|---|---|
| **暂停**（`togglePause`） | `clearInputState()`；主循环之后每帧直接 return | `gravityAcc`/`lockAcc`/`clearAcc`/`spawnWait` **保留**（暂停期间不累加）。恢复后不会「自己往左走」「软降卡住」，因为按住状态已清空 |
| **失焦 / 切后台**（`blur` / `visibilitychange`） | `clearInputState()` 再 `togglePause()` | keyup 可能收不到，必须先松开所有键 |
| **结束**（`finish` / `finishVersus`） | `over = true; running = false; cur = nil; clearInputState()` | 保留分数/记录；`clearing`/`spawnWait` 不再推进（主循环在 `!running` 分支 return） |
| **重置/重开**（`reset`，被 `start()` 调用） | `clearInputState()`；`gravityAcc=0; lockAcc=0; lockResets=0; grounded=false; forceLock=false; forcedFall=false; hardDropLock=false; lastAutoLockAt=-1e9; clearing=null; spawnWait=null; spawnHold=false; cur=null; curSpawn=null; over=false; paused=false; pausedByModal=false; clutchPending=false; clearUndo()` | 之后 `ensureQueue()`，再 `spawn()`（或 `deferSpawn` 时先不出块） |
| **撤销/重做恢复**（`restoreState`） | `clearing=null; clearAcc=0; spawnWait = cur and null or 0; spawnHold=false; gravityAcc=0; lockAcc=0; lockResets=0; grounded=false; forceLock=false; forcedFall=false; hardDropLock=false; lockFloorRow = cur and pieceLowestRow() or 0` | **不**调 `clearInputState`：按住的方向键继续有效（保持手感） |
| **改键 / 关设置弹窗** | `clearInputState()` | — |
| **倒计时开始** | `running = false`（若之前在跑）→ `clearInputState()` | 见第 6 节 |

Lua 侧的推荐做法（一张表统一清理）：

```lua
local INPUT_ZERO = { down=false, downAt=0, t=0, next=0, blocked=false,
                     charged=false, pending=false, tap=false,
                     dcdUntil=0, dcdT=0 }
local function clearInputState()
  held.L = copy(INPUT_ZERO); held.R = copy(INPUT_ZERO)
  held.active = nil; held.soft = false
  keyPhys = {}; clearPreInput()
end
```

---

## 8. 逐帧主循环（Lua 版，可直接照写）

```lua
function OnUpdate(dt)
  -- 0) 帧钟
  local dtMs = clampDt(dt * 1000)                 -- clamp 到 [0, 100]
  nowMs = nowMs + dtMs

  -- 1) 倒计时：只重画
  if countdownActive then render(); return end

  -- 2) 刷新横移充能（用 nowMs，不用 dt）
  updateHeldClock()

  -- 3) 非运行态
  if (not running) or paused or over then render(); return end

  -- 4) 强制锁定（重置额度耗尽的最后一帧）
  if forceLock then
     forceLock = false
     if cur and not clearing then lockPiece() end
     render(); return
  end

  playMs = playMs + dtMs

  -- 5) 消行 / 出块窗口
  if clearing or spawnWait ~= nil or spawnHold then
     windowTick(dtMs)                            -- 见 5.2，含 resolvePreInput
     render(); return
  end

  if not cur then forcedFall = false; render(); return end

  -- 6) 强制下落（重置额度用尽后）
  if forcedFall then forcedFallTick() end        -- 见 4.4

  -- 7) DAS / ARR 横移 + tap 补位 + 每格补落
  stepHorizontalMoves()

  -- 8) 局面变化后的补落
  softDropCatchUp()

  -- 9) 下落 + 锁定
  if is20GGravity() then
     local n = 0
     while n < TOT and dropOne() do n = n + 1 end
     gravityAcc = 0
     grounded = not canFall()
     if grounded then
        lockAcc = lockAcc + dtMs
        if lockAcc >= lockDelayMs() then lockPiece() end
     end
  else
     fieldStepFall(softCatchUpFrame and 0 or dtMs, fallInterval(), lockDelayMs())
  end

  render()
end
```

---

## 9. 移植时最容易写错的点（与上面的细节一一对应）

1. **按下当帧必须走 1 格**，DAS 只管第 2 格起；写成「等 DAS 满了才动」会让手感整体慢 150ms。
2. **`grounded` 是过期标记**：`softDropCatchUp` 靠「`grounded == true` 但 `canFall()` 现在为真」来识别「旋转/横移腾出了空间」，所以**不要**在横移/旋转后顺手把 `grounded` 改成 `false`，否则补落永远不触发。
3. **`arr == 0` 用 `next = t`（不是 `+= 0`）**，并保留 `guard < 30` 的单帧上限，否则死循环或一帧飞不完。
4. **`tap` 必须用 `cur.x` 前后比较判定**，不能用 `tryMove` 返回值（重置额度耗尽时移动成功也返回 false）。
5. **锁定重置次数在「空中成功横移/旋转」时也消耗**；只有「落到本块新低行」才归零。
6. **消行后不等 `spawnWait`**（直接塌落即出块）；`spawnWait` 只在「锁定没有消行」时置 0 开始计。
7. **DAS 跨块不清零**：`rearmShift` 里「已充满 ⇒ `next = t`」是「出块即续移」的关键，漏了会让连按手感变「每块重新蓄 150ms」。
8. **`hardGuard` 只由非硬降锁定刷新**；硬降锁定不写 `lastAutoLockAt`。
9. **`clearAcc` / `spawnWait` / `lockAcc` / `gravityAcc` 用 dt 累加，DAS 用绝对时长**，两套轴不能混。
10. **`capHeldAtSpawn`（倒计时）把按住时长夹到 DAS 满并额外加一个 ARR**，否则 3 秒倒计时会折算成一串 ARR 位移。

---

## 10. Lua 侧移植检查清单（逐条勾选）

- [ ] 1. `nowMs` 是唯一时间轴，`dtMs` clamp 到 `[0, 100]`，且 `dt ≤ 0` 时按 0 处理。
- [ ] 2. 方向键按下：同帧 `tryMove(±1, 0)` 移动 1 格；`st.t` 从 0 开始；`st.next = 150`。
- [ ] 3. 按住 150ms 后走第 2 格；之后每 `ARR`（默认 40ms）1 格；`ARR=0` 时同帧最多 30 格贴墙。
- [ ] 4. 松开后 `t` 归零（`down=false`）；再按重新从 0 充能；换手时另一侧进度**保留**。
- [ ] 5. 撞墙时 `blocked = true` 停止续移；任何成功移动（横移或下落）后 `blocked` 双侧解除且 `next = t`。
- [ ] 6. 旋转成功后，原本 `blocked` 的一侧 `next = t + max(arr,1)`（要再等一个 ARR，不重置 DAS）。
- [ ] 7. 按下被挡 → `tap = true`；下一帧起，只要「生效侧 + 未 blocked + 不在 DCD」就尝试补 1 格，补到即清 `tap`，且**不改变** `next`。
- [ ] 8. 窗口期（消行/出块/倒计时）按方向键：`down=true, pending=true`，不出手；出块时补 1 格。
- [ ] 9. 出块接续：出块前已充满 DAS ⇒ 出块后按 ARR 续移（`next = t`）；未充满 ⇒ 继续蓄剩余部分。
- [ ] 10. `DCD > 0` 时出块后冻结 `dcd` 毫秒（`t` 停在 `dcdT`），窗口结束后从该进度继续；`DCD = 0` 无副作用。
- [ ] 11. 软降按下：`gravityAcc = fallInterval()` ⇒ 下一帧立刻掉 1 格；软降与重力取 `min`，共用 `gravityAcc`；`SDF=0` 等价 20G。
- [ ] 12. 补落：`grounded` 过期 + 现在可下落 + （按住软降或已 20G）⇒ 立刻补 1 格（`gravityAcc = 0`，本帧不再叠 dt）；20G 时直接落底。
- [ ] 13. 重力：`iv = fallInterval()`；`gravAcc` 先夹到 `iv`；一帧可下落多格（每格独立碰撞检测）；触底清空 `gravAcc`。
- [ ] 14. 触地时 `lockAcc += dt`，达到 `lockDelayMs()`（默认 500；`endlessRules` 为 ∞；20 级起取 `min(滑块, HIGH_LOCK_MS)`）即锁定。
- [ ] 15. 每次成功横移/旋转：`lockAcc = 0`、`lockResets++`；落到本块新低行：`lockResets = 0`、`lockFloorRow` 更新。
- [ ] 16. `lockResets >= resets(15)` 的那次移动后立刻强制下落（≤20 格/帧、逐格检测）：落到新低行 → 继续玩；还有空间但到 20 格上限 → 下帧继续；一格都下不去 → 下帧 `forceLock` 原地锁定。
- [ ] 17. 硬降：保护窗内（`nowMs - lastAutoLockAt < 50`，且非脚本调用）直接丢弃；否则每格 +2 分、立即锁定；自动锁定才刷新 `lastAutoLockAt`。
- [ ] 18. 消行：`clearAcc >= clearWait(220)` → 塌落 → **立刻**出块；无消行：`spawnWait >= 80` → 出块。
- [ ] 19. 预输入：`hold` 模式窗口内松手即解除、结束仍按住才生效；`click` 模式窗口内点一下即锁存、窗口结束结算一次（旋转取最后方向），旋转与暂存可同时生效；结算顺序「先 HOLD 后旋转」。
- [ ] 20. 暂停/结束/重开：`clearInputState()` 清空 `held`/`pre`/`keyPhys`；重开另外清 `gravityAcc/lockAcc/lockResets/grounded/forceLock/forcedFall/clearing/spawnWait/spawnHold/lastAutoLockAt`（`lastAutoLockAt` 回落到 `-1e9`）。
