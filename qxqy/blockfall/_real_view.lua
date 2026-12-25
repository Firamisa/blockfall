-- ============================================================ 9. view（真机版·原版 1920×1080 全屏布局为标准）
-- 标准 = 原版网页在 1920×1080 全屏下的样子。布局按 engine.js 的公式重算：
--   cell = min( floor((availW-2*20-2*12)/18), floor((availH-8)/20.5) )，取偶数
--   1920×1080 → availW=1888, availH=995 → cellW=101, cellH=48 → cell=48
--   棋盘 480×984 @ (720,76.5)；侧栏 212；左栏 x=496，右栏 x=1212；内容区 71..1066
--   HOLD 卡 212×138 @ (496,71)，画布 216×96；NEXT 卡 212×642 @ (1212,71)，画布 216×600（5 槽，步进 120）
--   HUD 卡 212×197 贴底 y=869；消行信息 y=219
-- 千星限制下的近似：无渐变 → 分段色带；无块级裁剪 → 每格纯色 + 上沿亮线；矩形无圆角

local PF = { img = 1073741852 }
PF.txt = 1073741850
PF.white = 100001   -- 纯白矩形（基础形状）；107016 是「底板-彩色」自带明暗

-- 全部布局常量收进表 K（Lua 主 chunk 局部变量上限 200，含千星 preamble）
local K = {}
local V = {}
K.DESIGN_W, K.DESIGN_H = 1920, 1080
K.TOPBAR_H = 59
K.PAD_X, K.PAD_T, K.PAD_B = 16, 12, 14
K.SIDE_PAD, K.STAGE_GAP = 20, 12
K.AVAIL_W = K.DESIGN_W - 2 * K.PAD_X
K.AVAIL_H = (K.DESIGN_H - K.TOPBAR_H) - K.PAD_T - K.PAD_B
K.CELL = math.min(math.floor((K.AVAIL_W - 2 * K.SIDE_PAD - 2 * K.STAGE_GAP) / 18),
  math.floor((K.AVAIL_H - 8) / 20.5))
if K.CELL % 2 == 1 then K.CELL = K.CELL - 1 end
if K.CELL < 8 then K.CELL = 8 end
K.SIDE_W = K.CELL * 4 + K.SIDE_PAD
K.BOARD_W, K.BOARD_H = K.CELL * 10, K.CELL * 20.5
K.STAGE_W = K.SIDE_W * 2 + K.STAGE_GAP * 2 + K.BOARD_W
K.COL_X = K.PAD_X + (K.AVAIL_W - K.STAGE_W) / 2
K.BOARD_X = K.COL_X + K.SIDE_W + K.STAGE_GAP
K.RIGHT_X = K.BOARD_X + K.BOARD_W + K.STAGE_GAP
K.CONTENT_TOP = K.TOPBAR_H + K.PAD_T
K.CONTENT_BOTTOM = K.DESIGN_H - K.PAD_B
-- 上移 10px：在场地最下方腾出一行「你 · 胜场 N」（联机大厅 / 联机对局时显示，见 view.myWins）
K.BOARD_Y = K.CONTENT_TOP + (K.AVAIL_H - K.BOARD_H) / 2 - 10
K.ROW0_Y = K.BOARD_Y + K.CELL * 0.5
K.HOLD_W = K.SIDE_W
K.HOLD_CANVAS_W, K.HOLD_CANVAS_H = K.CELL * 4.5, K.CELL * 2
K.SLOT_GAP = K.CELL * 0.5
K.SLOT_PITCH = K.CELL * 2 + K.SLOT_GAP
K.PANEL_PAD_TOP = 32
K.HOLD_H = K.PANEL_PAD_TOP + K.HOLD_CANVAS_H + 10
K.HOLD_X, K.HOLD_Y = K.COL_X, K.CONTENT_TOP
K.HOLD_CX = K.COL_X + (K.HOLD_W - K.HOLD_CANVAS_W) / 2
K.HOLD_CY = K.HOLD_Y + K.PANEL_PAD_TOP
K.CLEAR_X, K.CLEAR_Y = K.COL_X, K.CONTENT_TOP + K.HOLD_H + 10
K.CLEAR_W = K.SIDE_W
K.HUD_W, K.HUD_H = K.SIDE_W, 218      -- 八行（多一行「胜场」）
K.HUD_X = K.COL_X
K.HUD_Y = K.CONTENT_BOTTOM - K.HUD_H
K.NEXT_W = K.SIDE_W
K.NEXT_CANVAS_W, K.NEXT_CANVAS_H = K.CELL * 4.5, 5 * K.SLOT_PITCH
K.NEXT_H = K.PANEL_PAD_TOP + K.NEXT_CANVAS_H + 10
K.NEXT_X, K.NEXT_Y = K.RIGHT_X, K.CONTENT_TOP
K.NEXT_CX = K.RIGHT_X + (K.NEXT_W - K.NEXT_CANVAS_W) / 2
K.NEXT_CY = K.NEXT_Y + K.PANEL_PAD_TOP
K.NEXT_SLOTS = 5
K.SCALE = 1
K.HALF_W, K.HALF_H = K.DESIGN_W / 2, K.DESIGN_H / 2
-- 「真机像素」网格（物理渲染分辨率）。实测原神 PC 全屏 1920×1080 时
-- game.GetUICanvasSize() 返回 1600×900：引擎会把画布再放大 1.2 倍。
-- 只吸附到画布整数像素时，画布 1px 会落到 1.2 个物理像素上（半像素、1~2px 抖动）；
-- snapRect 改为先吸附到物理像素网格再换回画布坐标。若真机分辨率不是 1920×1080，
-- 设置页「实机像素分辨率」（tune.physRes，1280/1600/1920/2560/3440/3840，auto=按画布）
-- 会覆盖这里的默认值；K.PHYS_W 仅作缺省兜底。
K.PHYS_W = 1920

-- 手机横屏（比 16:9 更宽）的宽度适配：
--   * 仍按高度等比缩放（方块保持正方形、字号不拉伸）；
--   * 但把横向多出来的屏幕宽度扩成逻辑设计宽度 K.DESIGN_W（其余坐标按居中公式重算），
--     不再是 1920×1080 画布在中间、两边留一大条空边。
-- 这样 1920×843 的手机上逻辑宽 ≈2461，棋盘/侧栏居中，右下对手面板贴右边，
-- 触屏按钮能真正贴到屏幕左右下角。16:9 及更窄的画布行为与旧版一致。
function V.applyCanvasLayout(cw, ch)
  cw, ch = cw or 1920, ch or 1080
  -- 真机 GetUICanvasSize() 会返回 1599.9996×899.9997 这类带误差的浮点：先四舍五入成整数像素，
  -- 后面的 SCALE / 物理像素网格（kd = SCALE × PHYS_K 应为 1）才不会被 1e-7 的误差带偏。
  cw, ch = math.floor(cw + 0.5), math.floor(ch + 0.5)
  if cw <= 1 then cw = 1920 end
  if ch <= 1 then ch = 1080 end
  -- 设置页的「实机像素分辨率」：tune.physRes = "auto" → 按画布整数像素吸附；数字 → 该真机渲染宽度。
  local pr = (tune ~= nil) and tune.physRes or nil
  if pr ~= nil then
    if pr == "auto" then K.PHYS_W = nil else K.PHYS_W = tonumber(pr) or K.PHYS_W end
  end
  local sc = math.min(cw / 1920, ch / 1080)
  if sc <= 0 then sc = 1 end
  -- 真机物理像素 / 画布像素。设计画布为 1920 基准时，kd = SCALE * PHYS_K 即「1 设计px 对应的物理 px」。
  K.PHYS_K = (K.PHYS_W ~= nil) and (K.PHYS_W / cw) or 1
  K.SCALE = sc
  K.DESIGN_H = 1080
  K.DESIGN_W = math.max(1920, cw / sc)
  K.HALF_W, K.HALF_H = K.DESIGN_W / 2, K.DESIGN_H / 2
  K.AVAIL_W = K.DESIGN_W - 2 * K.PAD_X
  K.AVAIL_H = (K.DESIGN_H - K.TOPBAR_H) - K.PAD_T - K.PAD_B
  K.CELL = math.min(math.floor((K.AVAIL_W - 2 * K.SIDE_PAD - 2 * K.STAGE_GAP) / 18),
    math.floor((K.AVAIL_H - 8) / 20.5))
  if K.CELL % 2 == 1 then K.CELL = K.CELL - 1 end
  if K.CELL < 8 then K.CELL = 8 end
  K.SIDE_W = K.CELL * 4 + K.SIDE_PAD
  K.BOARD_W, K.BOARD_H = K.CELL * 10, K.CELL * 20.5
  K.STAGE_W = K.SIDE_W * 2 + K.STAGE_GAP * 2 + K.BOARD_W
  K.COL_X = K.PAD_X + (K.AVAIL_W - K.STAGE_W) / 2
  K.BOARD_X = K.COL_X + K.SIDE_W + K.STAGE_GAP
  K.RIGHT_X = K.BOARD_X + K.BOARD_W + K.STAGE_GAP
  K.CONTENT_TOP = K.TOPBAR_H + K.PAD_T
  K.CONTENT_BOTTOM = K.DESIGN_H - K.PAD_B
  K.BOARD_Y = K.CONTENT_TOP + (K.AVAIL_H - K.BOARD_H) / 2 - 10
  K.ROW0_Y = K.BOARD_Y + K.CELL * 0.5
  K.HOLD_W = K.SIDE_W
  K.HOLD_CANVAS_W, K.HOLD_CANVAS_H = K.CELL * 4.5, K.CELL * 2
  K.SLOT_GAP = K.CELL * 0.5
  K.SLOT_PITCH = K.CELL * 2 + K.SLOT_GAP
  K.HOLD_H = K.PANEL_PAD_TOP + K.HOLD_CANVAS_H + 10
  K.HOLD_X, K.HOLD_Y = K.COL_X, K.CONTENT_TOP
  K.HOLD_CX = K.COL_X + (K.HOLD_W - K.HOLD_CANVAS_W) / 2
  K.HOLD_CY = K.HOLD_Y + K.PANEL_PAD_TOP
  K.CLEAR_X, K.CLEAR_Y = K.COL_X, K.CONTENT_TOP + K.HOLD_H + 10
  K.CLEAR_W = K.SIDE_W
  K.HUD_W, K.HUD_X = K.SIDE_W, K.COL_X
  K.HUD_Y = K.CONTENT_BOTTOM - K.HUD_H
  K.NEXT_W = K.SIDE_W
  K.NEXT_CANVAS_W, K.NEXT_CANVAS_H = K.CELL * 4.5, 5 * K.SLOT_PITCH
  K.NEXT_H = K.PANEL_PAD_TOP + K.NEXT_CANVAS_H + 10
  K.NEXT_X, K.NEXT_Y = K.RIGHT_X, K.CONTENT_TOP
  K.NEXT_CX = K.RIGHT_X + (K.NEXT_W - K.NEXT_CANVAS_W) / 2
  K.NEXT_CY = K.NEXT_Y + K.PANEL_PAD_TOP
  K.TOPHINT_RIGHT = K.DESIGN_W - 16
  -- 固定 1920 宽居中排的那些设置/触控布局页元素，整体平移到新的屏幕中心
  K.UI_OX = (K.DESIGN_W - 1920) / 2
  -- 宽屏手机（19.5:9 等）横向多出来的空间：把触屏按钮再放大一档，对手面板缩到 18 格给按钮让位
  local wide = K.DESIGN_W >= 2200
  if V.TOUCH_BTN ~= nil then
    if wide then
      V.TOUCH_BTN = { w = 200, h = 200, gap = 14, crossW = 168, crossH = 168, crossGap = 12 }
    else
      V.TOUCH_BTN = { w = 190, h = 190, gap = 14, crossW = 140, crossH = 140, crossGap = 12 }
    end
  end
  K.TOUCH_BOT_CELL = wide and 18 or 22
end
K.STAGE_SHIFT = 0
-- 主舞台会随平移改变的横向坐标（其余 X 如顶栏提示/UI_OX 不动）。
K.STAGE_X_KEYS = { "COL_X", "BOARD_X", "RIGHT_X", "HOLD_X", "HOLD_CX", "CLEAR_X",
  "HUD_X", "NEXT_X", "NEXT_CX", "ATK_X" }
function V.applyStageShift(shift)
  shift = shift or 0
  local old = K.STAGE_SHIFT or 0
  if math.abs(shift - old) < 0.001 then return end
  local dx = shift - old
  K.STAGE_SHIFT = shift
  for i = 1, #K.STAGE_X_KEYS do
    local key = K.STAGE_X_KEYS[i]
    K[key] = K[key] + dx
  end
  -- 攻击条右缘离棋盘的距离由 OWN_ATK_OFFSET 决定（默认 26 = 原版外侧余量；
  -- 1v1 完整档改成“攻击条宽 + 5”，左右各留 5px，既不压 HOLD 也不碰棋盘）。
  K.ATK_X = K.BOARD_X - (K.OWN_ATK_OFFSET or K.ATK_OFFSET or 26)
  local base = view.stageBase or {}
  for i = 1, #base do
    local r = base[i]
    if r.c ~= nil then V.place(r.c, r.x + shift, r.y, r.w, r.h) end
  end
  if V.syncOwnAtkX ~= nil then V.syncOwnAtkX() end
  -- 左栏（HOLD / 消行信息 / HUD）另有 -26 的攻击条让位；按原始登记坐标重摆
  V.shiftLeft(K.LEFT_DX or 0)
  view.lastHold, view.lastNext = nil, nil
  -- 上层纯色格被描边裁过尺寸；平移后要按新棋盘坐标重新套用外露边掩码。
  if view ~= nil then view.cellGeo = {} end
  -- 重开提示的键帽没有登记 stageBase，跟两段文字一起按当前棋盘重新排布（1v1/混战平移后不再留在旧位置）。
  if V.layoutRestartHint ~= nil then V.layoutRestartHint() end
  if view.ready and view.refresh ~= nil then view.refresh() end
  if view.ovCtl ~= nil then V.ovKey = nil end
  -- 遮罩控件位置按当前 K.BOARD_* 计算；K 变了必须让 layoutOverlayForMode 重跑（它自己按 ovBig 缓存）
  if V.ui ~= nil then V.ui.ovBig = nil end
end
K.SKIN = "outline"
K.TEST_NET_KEYS = false   -- 仅联机自测用（模拟器 E2E 会生成一份把它置 true 的临时脚本）：CraftspersonKey43=铺两行可消行 / 42=铺顶两行测顶出；正式发布保持 false
K.GHOST_ALPHA = 20      -- engine.js ghostBlock 的 8% 填充（0.08 × 255 ≈ 20）
K.GHOST_LINE_ALPHA = 128 -- engine.js ghostBlock 的 50% 描边
K.GHOST_EDGE_POOL = 16  -- 幽灵最多 4 格 × 每格 4 条内描边
K.KEYHINT_PREFAB = 1073741856   -- 「按键提示」客户端控件模板
K.CURSOR_PREFAB = 1073741854     -- 「光标检测区域」客户端控件模板（点击热区）
-- 音效资产索引：在服务器节点图「玩家播放单次2D音效」的音效资产索引里选，选完能看到数字，填这里；0 = 静音
K.SFX = {
  lock = 30067,   -- 通用魔物_脚步声_G_02
  hard = 30068,   -- 通用魔物_脚步声_G_03
  clear = 40062,      -- 普通消行
  clearB2B = 40039,   -- 可续 B2B 的消行（叠加层）
  clearB2B2 = 40047,  -- 已经在 B2B 链中时的叠加音
  garbage = 40034,    -- 受到垃圾行
  level = 50926,  -- 提示性UI_重_提示_01
  over = 50922,   -- 提示性UI_重_页面关闭_01
  -- Web 的 sfxMiniDouble / sfxMiniTriple 是 WebAudio 现场合成的乐音（A4 起 / B4→D5→F5→G5），
  -- 千星只能播固定音效资产索引，无法在这里合成。留两个槽位：0 = 未配置，沿用上面的消行音兜底；
  -- 作者在千星音效资产里选定合适音效后填入 ID，Mini Spin Double / Triple 会自动优先播它们。
  miniDouble = 0,
  miniTriple = 0,
}
-- 每个事件默认的半音偏移（正=高、负=低），speed = 2^(半音/12)
K.SFX_SEMIS = { lock = 0, hard = 0, clear = 0, level = 0, over = 0 }   -- 不使用音高，全部原速
-- 高阶锁定延迟表（engine.js HIGH_LOCK_MS）：内部 20 级 = M10 起逐级收紧，41 级起封顶 M30
K.HIGH_LOCK = { 491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
  190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6 }
-- 触屏按钮（移动端横屏）：与键盘完全同一套动作映射（V.doAction / V.endAction），
-- 所以 DAS/ARR、锁定重置、预输入、防误硬降、暂停忽略操作 全部自动一致。
-- 布局来自用户 2026-12-14 的规格（十字键 / 网格左手移动 / 网格右手移动 / 作者专用）。
V.TOUCH_LAYOUTS = {
  -- 十字键：左块 = 硬降/左移/右移/软降；右块 = 180°/暂存/顺旋/逆旋
  { name = "十字键", cross = true,
    L = { hard = { 1, 0 }, left = { 0, 1 }, right = { 2, 1 }, soft = { 1, 2 } },
    R = { flip = { 1, 0 }, hold = { 0, 1 }, cw = { 2, 1 }, ccw = { 1, 2 } } },
  -- 网格（左手移动）
  { name = "左手移动", cross = false,
    L = { left = { 0, 0 }, right = { 1, 0 }, hold = { 0, 1 }, soft = { 1, 1 } },
    R = { ccw = { 0, 0 }, cw = { 1, 0 }, hard = { 0, 1 }, flip = { 1, 1 } } },
  -- 网格（右手移动）
  { name = "右手移动", cross = false,
    L = { ccw = { 0, 0 }, cw = { 1, 0 }, flip = { 0, 1 }, hard = { 1, 1 } },
    R = { left = { 0, 0 }, right = { 1, 0 }, soft = { 0, 1 }, hold = { 1, 1 } } },
  -- 作者专用
  { name = "作者专用", cross = false,
    L = { ccw = { 0, 0 }, cw = { 1, 0 }, flip = { 0, 1 }, hard = { 1, 1 } },
    R = { soft = { 0, 0 }, hold = { 1, 0 }, left = { 0, 1 }, right = { 1, 1 } } },
}

-- 触屏按钮上的文字（不写死键名，写动作）
V.TOUCH_LABEL = {
  -- 只用真机能渲染的中文/ASCII（◀▶↻↺⤓ 在游戏字体里是方块，手机截图实测）
  left = "左移", right = "右移", soft = "软降", hard = "硬降",
  cw = "顺旋", ccw = "逆旋", flip = "180°", hold = "暂存",
}

K.root = nil

-- ============================================================ 作者侧固化默认手感（不依赖局内存档）
-- 千星只有「局内存档」能给玩家级持久化，而它要奇匠 Lv.4；客户端 Lua 没有任何本地存储接口。
-- 所以在 Lv.4 之前，作者可以用这条通道把**当前调好的参数锁进脚本**：
--   设置页点「导出默认」→ 日志里会打出一行 `BF_SAVED = {...}` → 把它贴到下面这行 → 重装配发布。
-- 没有局内存档时，loadSettings 会先用它当默认值（玩家仍可在本局内继续调，只是不跨局保留）。
K.SAVED_TUNE = nil
-- 例：K.SAVED_TUNE = { das = 150, arr = 40, sdf = 30, lock = 500, resets = 15, spawnWait = 80,
--                     clearWait = 220, ghost = true, hardGuard = true, preset = 1, preMode = "click", bfCap = 14 }

function V.hex2rgb(hex)
  local n = tonumber(hex, 16) or 0xFFFFFF
  return math.floor(n / 65536) % 256, math.floor(n / 256) % 256, n % 256
end
function V.col(hex, a)
  local r, g, b = V.hex2rgb(hex)
  return Color(r, g, b, a or 255)
end

function V.logErr(msg)
  if printerr ~= nil then printerr(msg) else print("ERR " .. tostring(msg)) end
end

-- 设计坐标（左上原点）→ 实际像素，并按整数像素对齐边缘，避免半像素接缝
-- 每局重新播种：规则层的 7-bag 用 xorshift32 + 固定种子，不重播则每局序列完全相同
function V.reseed()
  local t = 0
  if os ~= nil and os.time ~= nil then t = tonumber(os.time()) or 0 end
  local c = 0
  if os ~= nil and os.clock ~= nil then c = math.floor(((tonumber(os.clock()) or 0) % 1) * 100000) end
  local r = 0
  if math.random ~= nil then r = math.random(1, 1000000) end
  local seed = (t * 7919 + c * 131 + r * 17) % 4294967295
  if seed <= 0 then seed = 2463534242 end
  bagSeedIn = seed
  bagSeedState = seed
  if garbSetSeed then garbSetSeed(seed) end   -- 垃圾行缺口列的独立随机流
  print("RESEED " .. tostring(seed))
end

function V.snapRect(x, y, w, h)
  -- 边缘吸附到「真机像素」网格（物理像素 = 画布 px × K.PHYS_K），再换回画布坐标交给引擎。
  -- 画布 1600×900、真机 1920×1080 时：设计 496 → 画布 413.333（物理 496，整数）。
  -- 旧实现吸附到画布整数 px（413 → 物理 495.6），相邻边会出现 1~2px 误差。
  local pk = K.PHYS_K or 1
  local kd = (K.SCALE or 1) * pk              -- 1 设计 px 对应的物理 px
  local l = math.floor(x * kd + 0.5) / pk
  local t = math.floor(y * kd + 0.5) / pk
  local r = math.floor((x + w) * kd + 0.5) / pk
  local b = math.floor((y + h) * kd + 0.5) / pk
  local one = 1 / pk                           -- 1 真机 px 在画布坐标里的长度
  if r - l < one then r = l + one end
  if b - t < one then b = t + one end
  return l, t, r, b
end

function V.OFFX(px) return px - K.HALF_W * K.SCALE end
function V.OFFY(py) return K.HALF_H * K.SCALE - py end

-- 主舞台整体平移（联机混战：把自己的场地靠左，右侧留给 2~7 块对手面板）。
-- buildView 在「棋盘」到「预警」之间建的主舞台控件在这里登记一次初始矩形；
-- 之后切进/切出混战只需把这些控件和 K 里的舞台 X 坐标一起平移，不改其它页面。
function V.trackStageCtl(c, x, y, w, h)
  if c == nil or view == nil or not view.trackStage then return end
  view.stageSeen = view.stageSeen or {}
  if view.stageSeen[c] then return end
  view.stageSeen[c] = true
  view.stageBase = view.stageBase or {}
  view.stageBase[#view.stageBase + 1] = { c = c, x = x, y = y, w = w, h = h }
end

function V.RECT(x, y, w, h, hex, a, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, PF.white)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex, a)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  V.trackStageCtl(c, x, y, w, h)
  return c
end

-- 用指定图片资源（不是纯白矩形）摆一个图标；用于方块阻挡预警的 ❌（用户给的 ID 110052）
K.IMG_CROSS = 110052
function V.ICON(x, y, w, h, assetId, hex, a, visible)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, assetId)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex or "ffffff", a or 255)
    c:SetActive(true)
    c:SetVisible(visible ~= false)
  end)
  V.trackStageCtl(c, x, y, w, h)
  return c
end

function V.GLOW(cx, cy, d, hex, a)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(cx - d / 2, cy - d / 2, d, d)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c:SetImage(Enum.ImageSource.StaticReference, 100002)
    c.imageType = Enum.ImageType.Stretch
    c.imageColor = V.col(hex, a)
    c:SetActive(true)
    c:SetVisible(true)
    c:SetAsFirstSibling()
  end)
  return c
end

-- 字号只接受离散值。写 11 / 13 / 15 这类值，控件会创建成功但**完全不渲染**。
-- 真机实测（2026-12-13 第二次）：**10 / 12 / 14 也全都不渲染**，16 号起才正常 ——
-- 编辑器下拉框里能选到 10/12/14，但运行时下限是 16。所以这里吸附后再夹到 K.MIN_FONT。
-- 设计稿字号按 1920×1080 的 CSS px 给出，先按画布缩放再吸附到最近档位。
K.FONT_STEPS = { 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30, 32, 36, 48, 72, 96, 128, 256, 512 }
K.MIN_FONT = 16
function V.fs(px)
  local want = (px or 14) * (K.SCALE or 1)
  local best, bd = K.FONT_STEPS[1], math.huge
  for i = 1, #K.FONT_STEPS do
    local d = math.abs(K.FONT_STEPS[i] - want)
    if d < bd - 1e-9 then best, bd = K.FONT_STEPS[i], d end
  end
  if best < K.MIN_FONT then best = K.MIN_FONT end
  return best
end

function V.TEXT(x, y, w, h, str, size, hex, align, a)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.txt, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  local fs = V.fs(size)
  -- 文本框高度必须 ≥ fontSize*1.45+4，否则 visibleLineCount=0（整行不渲染）
  -- 最小高度也吸附到真机像素网格，并使顶边不动（底边在网格上）。
  local one = 1 / (K.PHYS_K or 1)
  local minH = math.ceil((fs * 1.45 + 4) / one - 1e-9) * one
  local hh = math.max(b - t, minH)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY(t + hh / 2))
    c:SetSizeDelta(r - l, hh)
    c.adaptiveFontSize = false
    c.enableOutline = false
    c.fontSize = fs
    c.fontColor = V.col(hex or "e8ecff", a)
    c.text = str or ""
    c.horizontalAlignment = Enum.TextHorizontalAlignment[align or "Left"]
    c.verticalAlignment = Enum.TextVerticalAlignment.Middle
    c:SetActive(true)
    c:SetVisible(true)
  end)
  V.trackStageCtl(c, x, y, w, h)
  return c
end

function V.setText(c, str, hex, a)
  if c == nil then return end
  pcall(function()
    c.text = str
    if hex then c.fontColor = V.col(hex, a) end
  end)
end

-- ---------------------------------------------------------------- 状态

-- 按键提示：显示玩家在千星设置里实际绑定的键（按键提示控件会自动按当前设备渲染）
K.HINTS = {
  { act = "left",  label = "左移", k = "MoveLeftKey" },
  { act = "right", label = "右移", k = "MoveRightKey" },
  { act = "soft",  label = "软降", k = "MoveBackwardKey" },
  { act = "cw",    label = "顺旋", k = "CraftspersonKey36" },
  { act = "hard",  label = "硬降", k = "JumpKey", c = "JumpKey" },
  { act = "hold",  label = "暂存", k = "InteractKey", c = "InteractKey" },
}

-- 找「按键提示」原型：先按名字 keyhint，再按字段特征扫一遍
function V.findKeyHintProto(r)
  local ok, c = pcall(function() return r:GetChild("keyhint") end)
  if ok and c ~= nil then return c end
  local okk, kids = pcall(function() return r:GetChildren() end)
  if not okk or kids == nil then return nil end
  for i = 1, #kids do
    local k = kids[i]
    local ok1, kk = pcall(function() return k.keyboardKeyCode end)
    if ok1 and kk ~= nil then return k end
    local ok2, ck = pcall(function() return k.controllerKeyCode end)
    if ok2 and ck ~= nil then return k end
  end
  return nil
end


-- 顶栏按键提示：8 个动作，全部用官方「按键提示」控件显示真实绑定
-- （不允许把按键名写成文字 —— 玩家改键 / 换设备后文字就是错的）
-- 标签写成能直接看懂的完整叫法：不开设置、不看帮助的玩家瞄一眼顶栏就知道怎么操作。
V.TOPHINTS = {
  -- lw = 标签框宽度。实测：文本框左右各有约 5px 内边距，可用宽度 ≈ lw − 10，
  -- 所以「2 个汉字 = 32px」要 56 的框；「180°旋」约 65px 要 88 的框。
  { act = "left",  label = "左移",    lw = 56 },
  { act = "right", label = "右移",    lw = 56 },
  { act = "ccw",   label = "逆旋",    lw = 56 },
  { act = "cw",    label = "顺旋",    lw = 56 },
  { act = "flip",  label = "180°旋",  lw = 88 },
  { act = "soft",  label = "软降",    lw = 56 },
  { act = "hard",  label = "硬降",    lw = 56 },
  { act = "hold",  label = "暂存",    lw = 56 },
}

-- 按键提示控件的宽度随键名变化（Space / 右Shift 明显更宽），写死 x 步进会重叠。
-- 这里按「该键名显示的字数」估宽，再从右往左整体排布：换预设 / 改键后重新排一次。
K.TOPHINT_Y, K.TOPHINT_H = 10, 38
-- 标签框宽度必须给够：真机上 16 号中文单字在**宽度 22** 的框里会被判「放不下」而整行不渲染
-- （实测能显示的文字框最窄是 86；顶栏那 8 个 22 宽的中文标签一个字都不显示，
--   而同一批控件里高 42 的 DOUBLE 能显示 → 问题在宽度，不在高度）。
-- 现在标签是「左移 / 180°旋 / 暂存」这类 2~4 字说法，最长的 180°旋 约 51px → 留到 72。
-- 默认标签框宽（每项也可以用 TOPHINTS[i].lw 单独指定）
K.TOPHINT_LABEL_W, K.TOPHINT_GAP = 56, 12
K.TOPHINT_RIGHT = K.DESIGN_W - 16
K.TOPHINT_BASE_W = 58          -- 单字符键帽的基准宽度
K.TOPHINT_CHAR_W = 12          -- 每多一个字加宽多少
K.KEY_TEXT_LEN = {
  MoveLeftKey = 1, MoveRightKey = 1, MoveForwardKey = 1, MoveBackwardKey = 1,
  JumpKey = 5,          -- Space
  SprintKey = 6,        -- 鼠标右键 / 右 Shift 之类较长的键名
  InteractKey = 1, DropKey = 1,
  CharacterSkill1Key = 1, CharacterSkill2Key = 1, CharacterSkill3Key = 1,
}
function V.keyHintW(code)
  local n = 1
  if code ~= nil then n = K.KEY_TEXT_LEN[code] or 1 end
  if n < 1 then n = 1 end
  return K.TOPHINT_BASE_W + (n - 1) * K.TOPHINT_CHAR_W
end

-- 重新摆放某个控件（设计坐标）
function V.place(ctl, x, y, w, h)
  if ctl == nil then return end
  V.trackStageCtl(ctl, x, y, w, h)
  local l, t, r, b = V.snapRect(x, y, w, h)
  local hh = b - t
  -- 文本框高度必须 ≥ fontSize*1.45+4（否则整行不渲染）；改过字号的控件要按当前字号重算
  local okfs, fs = pcall(function() return ctl.fontSize end)
  if okfs and type(fs) == "number" then
    local one = 1 / (K.PHYS_K or 1)
    local need = math.ceil((fs * 1.45 + 4) / one - 1e-9) * one
    if hh < need then hh = need end
  end
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY(t + hh / 2))
    ctl:SetSizeDelta(r - l, hh)
  end)
end

-- 把自己的攻击条底板与当前 K.BOARD_X / OWN_ATK_OFFSET 对齐，并让下一帧 syncAtkBar 重摆波次。
-- 1v1 完整档用它给攻击条右移 5px：HOLD 右缘 → 5px → 攻击条(16) → 5px → 棋盘左缘。
function V.syncOwnAtkX()
  K.ATK_X = K.BOARD_X - (K.OWN_ATK_OFFSET or K.ATK_OFFSET or 26)
  if view.atkBg ~= nil then
    V.place(view.atkBg, K.ATK_X, K.BOARD_Y, K.ATK_W, K.BOARD_H)
  end
  view.atkSig = nil
end

-- 所有场地统一 20.5 行（20 个完整可见行 + 顶部半行缓冲）；对手完整/紧凑档共用这一口径。
-- 第0行顶边从场地顶下方半格开始，格行底边与20.5行背景齐平。
function V.botVisRows()
  return 20.5
end

function V.botRow0Y()
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  return K.BOT_Y + bc * 0.5
end

-- 「设计像素直出」：不吸附画布像素，按设计坐标 × SCALE 直接给位置/尺寸。
-- 用于描边 / 预览虚线：画布 1600×900 时吸附会把线落到 1.2px 网格上 → 屏幕上 2~3px 抖动。
function V.placeRaw(ctl, x, y, w, h)
  if ctl == nil then return end
  local D = K.SCALE
  local one = 1 / (K.PHYS_K or 1)
  local cx, cy = (x + w / 2) * D, (y + h / 2) * D
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX(cx), V.OFFY(cy))
    ctl:SetSizeDelta(math.max(one, w * D), math.max(one, h * D))
  end)
end

-- 生成一个按键提示控件
function V.codeForAct(act)
  for _, k in ipairs(V.KEYMAP) do
    if k.act == act then return k.binds[1] end
  end
  if act == "pause" then return "CraftspersonKey18" end   -- 暂停键固定 P（不进键位表）
  return nil
end

function V.kh(list, x, y, w, h, codeName, act)
  local ok, c = pcall(game.InstantiateClientUIControl, K.KEYHINT_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    if codeName ~= nil and Enum.KeyboardKeyCode[codeName] ~= nil then
      c.keyboardKeyCode = Enum.KeyboardKeyCode[codeName]
    end
    c:SetActive(true)
    c:SetVisible(true)
  end)
  if list ~= nil then list[#list + 1] = c end
  if act ~= nil then
    V.ui.dynHint = V.ui.dynHint or {}
    V.ui.dynHint[#V.ui.dynHint + 1] = { c = c, act = act }
  end
  return c
end

-- 重开待确认提示（「再按一次 [键帽] 重开本局（2 秒内）」）：每次场景平移后按当前棋盘重新居中布局。
-- 键帽控件不经过 V.TEXT 登记 stageBase，必须和两段文字一起显式重摆，否则 1v1 时会留在旧的居中位置。
function V.layoutRestartHint()
  local hc = view.hintCtl
  if hc == nil then return end
  local w1, w2, w3, gap = 88, 58, 180, 8
  local total = w1 + gap + w2 + gap + w3
  local x = K.BOARD_X + (K.BOARD_W - total) / 2
  local y = K.BOARD_Y + K.BOARD_H * 0.06
  if hc[1] ~= nil then V.place(hc[1], x, y, w1, 44) end
  if hc[2] ~= nil then V.place(hc[2], x + w1 + gap, y, w2, 44) end
  if hc[3] ~= nil then V.place(hc[3], x + w1 + gap + w2 + gap, y, w3, 44) end
end

-- 重开提示显示时提到最前，避免被方块 / 顶栏按键提示遮住。
function V.raiseRestartHint()
  local hc = view.hintCtl or {}
  for i = 1, #hc do
    if hc[i] ~= nil then pcall(function() hc[i]:SetAsLastSibling() end) end
  end
end

-- 把一组控件插到主棋盘首个格子图层之前：仍在页面/顶栏/棋盘底色之上，但方块（含超屏两行）会盖住它。
-- 注意不能直接 SetAsFirstSibling：那会被页面背景和顶栏底色挡住。
function V.moveControlsBeforeBlocks(list)
  local anchor = view.cells and view.cells[1]
  if anchor == nil or list == nil then return end
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then
      pcall(function()
        local ai = anchor:GetSiblingIndex()
        local ci = c:GetSiblingIndex()
        if ai ~= nil and ci ~= nil then
          -- SetSiblingIndex 先把 c 从原位置移除再插入：c 原本在 anchor 后面时 anchor 索引不变；
          -- 原本在前面时 anchor 索引随移除 -1。两种情况都应插到 anchor 当前索引（即它前面）。
          local target = (ci < ai) and (ai - 1) or ai
          c:SetSiblingIndex(math.max(0, target))
        end
      end)
    end
  end
end

-- 顶栏 8 组按键提示：始终在方块图层之后（不可被方块顶到前面）。建完 keyHints 后调用一次。
function V.buryTopHints()
  local th = V.ui and V.ui.topHint or nil
  if th == nil then return end
  local list = {}
  for i = 1, #th do
    local g = th[i]
    if g ~= nil then
      if g.cap ~= nil then list[#list + 1] = g.cap end
      if g.label ~= nil then list[#list + 1] = g.label end
    end
  end
  V.moveControlsBeforeBlocks(list)
end

-- 顶栏 3 个按钮（含各自热区）：对局进行中放到方块图层之后；结束/离开对局恢复置顶。
function V.setHudButtonsBehind(behind)
  local hc = V.ui and V.ui.hudCtl or nil
  if hc == nil then return end
  if behind then
    V.moveControlsBeforeBlocks(hc)
  else
    for i = 1, #hc do
      if hc[i] ~= nil then pcall(function() hc[i]:SetAsLastSibling() end) end
    end
  end
end

function V.syncTopHints()
  if V.ui == nil then return end
  if V.ui.topHint == nil then return end   -- 触屏设备没建顶栏提示
  -- 手柄设备（且不是触屏）：提示控件显示**手柄图标**；否则显示键位
  local padHints = (V.ui ~= nil and V.ui.padDevice == true and V.ui.touchDevice ~= true)
  local function setHint(ctl, act)
    if ctl == nil then return end
    if padHints then
      local pc = V.padCodeForAct(act)
      if pc ~= nil and Enum.ControllerKeyCode ~= nil and Enum.ControllerKeyCode[pc] ~= nil then
        pcall(function() ctl.controllerKeyCode = Enum.ControllerKeyCode[pc] end)
        return
      end
    end
    local code = V.codeForAct(act)
    if code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() ctl.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
  end
  if V.ui.dynHint ~= nil then
    for i = 1, #V.ui.dynHint do
      local d = V.ui.dynHint[i]
      setHint(d.c, d.act)
    end
  end
  if V.ui.topHint == nil then return end
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    if g ~= nil then setHint(g.cap, h.act) end
  end
  -- 重开待确认提示里的那个键也跟着走
  if view.hintCtl ~= nil and view.hintCtl[2] ~= nil then
    setHint(view.hintCtl[2], "restart")
  end
end

-- 按当前键位重新排布顶栏 8 组提示（换预设 / 手动改键后都要调一次）
function V.layoutTopHints()
  if V.ui == nil or V.ui.topHint == nil then return end
  local widths, lws, total = {}, {}, 0
  for i, h in ipairs(V.TOPHINTS) do
    local w = V.keyHintW(V.codeForAct(h.act))
    widths[i] = w
    lws[i] = h.lw or K.TOPHINT_LABEL_W
    total = total + w + 8 + lws[i] + K.TOPHINT_GAP
  end
  total = total - K.TOPHINT_GAP
  local x = K.TOPHINT_RIGHT - total
  for i, h in ipairs(V.TOPHINTS) do
    local g = V.ui.topHint[i]
    if g ~= nil then
      V.place(g.cap, x, K.TOPHINT_Y, widths[i], K.TOPHINT_H)
      V.place(g.label, x + widths[i] + 8, K.TOPHINT_Y, lws[i], K.TOPHINT_H)
      x = x + widths[i] + 8 + lws[i] + K.TOPHINT_GAP
    end
  end
end

function V.buildKeyHints(r)
  V.ui.topHint = {}
  -- ★ 触屏设备：顶栏那 8 组键盘键位提示毫无意义，直接不建（连控件都省了）
  if V.ui ~= nil and V.ui.touchDevice then
    V.ui.topHint = nil
    print("KEYHINT 顶栏跳过（触屏设备）")
    return
  end
  for i, h in ipairs(V.TOPHINTS) do
    local cap = V.kh(nil, 0, K.TOPHINT_Y, K.TOPHINT_BASE_W, K.TOPHINT_H)
    local label = V.TEXT(0, K.TOPHINT_Y, h.lw or K.TOPHINT_LABEL_W, K.TOPHINT_H,
      h.label, 15, "8f9ac4", "Left")
    V.ui.topHint[i] = { cap = cap, label = label, act = h.act }
  end
  V.syncTopHints()
  V.layoutTopHints()
  print("KEYHINT 顶栏 " .. #V.TOPHINTS .. " 个（动态排布）")
end

function V.buildView(r)
  K.root = r
  local cw, ch = game.GetUICanvasSize()
  if not cw or cw <= 1 then cw = 1600 end
  if not ch or ch <= 1 then ch = 900 end
  V.applyCanvasLayout(cw, ch)
  print(string.format("VIEW build canvas=%.0fx%.0f designW=%.0f scale=%.3f cell=%.1f board=%.0fx%.0f@(%.0f,%.0f)",
    cw, ch, K.DESIGN_W, K.SCALE, K.CELL * K.SCALE, K.BOARD_W * K.SCALE, K.BOARD_H * K.SCALE,
    K.BOARD_X * K.SCALE, K.BOARD_Y * K.SCALE))
  print(string.format("VIEW pixel grid physW=%s physK=%.4f designToPhys=%.4f",
    tostring(K.PHYS_W), K.PHYS_K or 1, K.SCALE * (K.PHYS_K or 1)))

  -- 模板可用性自检：真机 4 个模板（图片 / 文本框 / 按键提示 / 光标检测区域）缺任何一个，
  -- 对应控件全部返回 nil → 界面静默变空白。日志里先看到哪一行是 MISSING 就能定位。
  do
    local ids = { PF.img, PF.txt, K.KEYHINT_PREFAB, K.CURSOR_PREFAB }
    local names = { "IMG", "TXT", "KEYHINT", "CURSOR" }
    for i = 1, #ids do
      local ok, c = pcall(game.InstantiateClientUIControl, ids[i], r)
      local good = ok and c ~= nil
      print(string.format("PREFAB %s(%d) %s", names[i], ids[i], good and "ok" or "MISSING"))
      if good then
        pcall(function()
          c.name = "__probe"        -- 自检用的探针控件：隐藏，且不参与布局检查
          c:SetActive(false)
          c:SetVisible(false)
        end)
      end
    end
  end

  view.ready = false
  view.cells, view.cellShown, view.cellKey = {}, {}, {}
  view.miniOn = {}
  view.miniHold, view.miniNext = {}, {}
  view.lastScore, view.lastLevel, view.lastLines = -1, -1, -1
  view.lastHold, view.lastNext, view.lastClearKey = "\0", "\0", ""
  view.overlayText = ""
  view.clearT = 99
  view.clearA = nil
  view.clearInfo = { spin = nil, word = nil, b2b = false, combo = -1 }

  -- 页面背景 + 两个径向光斑
  V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "070913")
  V.GLOW(230, -108, 1650, "1b2450", 96)
  V.GLOW(2016, 216, 1350, "2a1350", 80)

  -- 顶栏
  V.RECT(0, 0, K.DESIGN_W, K.TOPBAR_H, "070913", 184)
  V.RECT(0, K.TOPBAR_H - 1, K.DESIGN_W, 1, "242c4d")
  V.TEXT(16, 12, 200, 28, "方块狂潮", 19, "2ee6f6", "Left")
  V.TEXT(150, 16, 140, 20, "BLOCKFALL", 11, "8f9ac4", "Left")

  -- 从这里开始到 buildKeyHints 之前都是主舞台控件：登记它们的初始矩形，
  -- 联机混战时才能整体左移给右侧的对手面板网格让位（切回单人/1v1 时原样复位）。
  view.stageBase, view.stageSeen = {}, {}
  view.trackStage = true

  -- 棋盘
  V.RECT(K.BOARD_X - 1, K.BOARD_Y - 1, K.BOARD_W + 2, K.BOARD_H + 2, "242c4d")
  V.RECT(K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H, "080b18")   -- 原版 #board 底色
  for i = 1, 9 do
    V.RECT(K.BOARD_X + i * K.CELL, K.BOARD_Y, 1, K.BOARD_H, "788cc8", 26)
  end
  for k = 0, 19 do
    V.RECT(K.BOARD_X, K.ROW0_Y + k * K.CELL, K.BOARD_W, 1, "788cc8", 26)
  end
  -- 顶部生成区 2.5 格：5 段 alpha 递减 + 底边 hair
  local bandH = K.CELL / 2
  local alphas = { 32, 29, 26, 23, 20 }
  for i = 1, 5 do
    V.RECT(K.BOARD_X, K.BOARD_Y + (i - 1) * bandH, K.BOARD_W, bandH, "2ee6f6", alphas[i])
  end
  V.RECT(K.BOARD_X, K.BOARD_Y + K.CELL * 2.5 - 1, K.BOARD_W, 1, "2ee6f6", 56)
  -- 联机时在「你的场地下方」显示胜场数（平时隐藏；底部留白 = 上移的 10px + 原边距）
  view.myWins = V.TEXT(K.BOARD_X, K.BOARD_Y + K.BOARD_H + 1, K.BOARD_W, 26, "", 16, "ffd23f", "Middle")
  pcall(function() view.myWins:SetVisible(false) end)

  -- ---------------------------------------------------------------- 描边皮肤控件池
  -- 双层正方形：底层每格一个「描边色正方形」，上层复用原有的纯色格子；
  -- 只在没有同组邻格的边上把上层格缩进，露出底层描边即可。
  -- 底层必须比纯色格先创建（后创建的在上），所以池子在这里预分配。
  K.OUTLINE = true
  K.OL_LINE = 2          -- 目标描边线宽（设计 px）；实际按设备像素取整
  K.OL_BOARD_POOL = 220  -- 22 行（可见 20 行 + 超屏 2 行）× 10 列
  view.olBase = {}
  for i = 1, K.OL_BOARD_POOL do
    view.olBase[i] = V.RECT(K.BOARD_X, K.BOARD_Y, K.CELL, K.CELL, "000000", 255, false)
  end
  view.olBaseN = 0
  view.cellGeo = {}

  -- 棋盘格（纯色上层；描边底层已经先行建好）
  for rr = 0, 19 do
    for cc = 0, 9 do
      local ctl = V.RECT(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, K.CELL, "0c1024", nil, false)
      view.cells[rr * 10 + cc + 1] = ctl
      view.cellShown[rr * 10 + cc + 1] = false
    end
  end

  -- 场地上方两行（原版「超屏视野」默认开启）：矩阵 BUF-1 上半 + BUF-2 整行，
  -- 画在棋盘底外面，背景透明，只显示越顶的方块 / 幽灵
  local halfH = K.CELL * 0.5
  view.cellInHalf, view.cellUpHalf, view.cellUp = {}, {}, {}
  for cc = 0, 9 do
    view.cellInHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y, K.CELL, halfH, "0c1024", nil, false)
  end
  for cc = 0, 9 do
    view.cellUpHalf[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH, K.CELL, halfH, "0c1024", nil, false)
    view.cellUp[cc + 1] = V.RECT(K.BOARD_X + cc * K.CELL, K.BOARD_Y - halfH - K.CELL, K.CELL, K.CELL, "0c1024", nil, false)
  end
  view.midKey, view.upKey = {}, {}

  -- 幽灵块描边池（engine.js ghostBlock）：1px 50% 内描边 + 8% 填充。
  -- 固定 16 段（最多 4 格 × 4 条边），预分配建在棋盘格 / 溢出格之后，不运行时新建。
  view.ghostEdge = {}
  for i = 1, K.GHOST_EDGE_POOL do
    view.ghostEdge[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 2, 1, "000000", 255, false)
  end
  view.ghostEdgeN = 0

  -- 左栏（HOLD / 消行卡 / 本局状态）统一登记，人机对战时整体左移给攻击条让位。
  -- 原版是给场地包一层 `padding-left:14px` 把战场整体右移，这里等价地左移左栏。
  view.leftItems = {}
  local function L(c, x, y, w, h)
    if c ~= nil then view.leftItems[#view.leftItems + 1] = { c = c, x = x, y = y, w = w, h = h } end
    return c
  end
  local function Lr(x, y, w, h, hex, a, vis) return L(V.RECT(x, y, w, h, hex, a, vis), x, y, w, h) end
  local function Lt(x, y, w, h, str, size, hex, align, a)
    return L(V.TEXT(x, y, w, h, str, size, hex, align, a), x, y, w, h)
  end

  -- HOLD 卡
  Lr(K.HOLD_X - 1, K.HOLD_Y - 1, K.HOLD_W + 2, K.HOLD_H + 2, "242c4d")   -- 卡片 1px 描边
  Lr(K.HOLD_X, K.HOLD_Y, K.HOLD_W, K.HOLD_H, "12172e")
  view.holdLabel = Lt(K.HOLD_X + 10, K.HOLD_Y + 10, K.HOLD_W - 20, 15, "HOLD", 11, "8f9ac4", "Left")
  -- HOLD 的描边底层：每块四连方最多 4 个正方形，先建在纯色小格下面。
  view.olHoldBase = {}
  for i = 1, 4 do
    view.olHoldBase[i] = Lr(K.HOLD_CX, K.HOLD_CY, K.CELL, K.CELL, "000000", 255, false)
  end
  for i = 1, 16 do
    local rr, cc = math.floor((i - 1) / 4), (i - 1) % 4
    view.miniHold[i] = Lr(K.HOLD_CX + cc * K.CELL, K.HOLD_CY + rr * K.CELL, K.CELL, K.CELL, "12172e", nil, false)
  end

  -- 消行信息（从上到下：T-Spin / 行数 / B2B / Combo，靠右对齐）
  -- 原版：#clrSpin 15px #ff6fb5 字距3 / #clrLines 27px ink 字距1 / #clrB2b 18px #ffd23f /
  --      #clrCombo 是「22px 数字 + 12px COMBO」混排。千星文本框只有一种字号 → Combo 拆两个控件。
  view.tSpin = Lt(K.CLEAR_X, K.CLEAR_Y + 3, K.CLEAR_W - 4, 20, "", 15, "ff6fb5", "Right")
  view.tWord = Lt(K.CLEAR_X, K.CLEAR_Y + 25, K.CLEAR_W - 4, 34, "", 27, "e8ecff", "Right")
  view.tB2B = Lt(K.CLEAR_X, K.CLEAR_Y + 61, K.CLEAR_W - 4, 24, "", 18, "ffd23f", "Right")
  -- Combo 用**一个**控件写「N COMBO」：原版是「22px 数字 + 12px COMBO」混排，
  -- 但千星文本框只有一种字号，拆成两个控件时既拼不齐（不知道字宽）又容易被截断
  -- （实测框宽 64 只显示得下 `COM`）。单控件右对齐最稳。
  view.tCombo = Lt(K.CLEAR_X, K.CLEAR_Y + 87, K.CLEAR_W - 4, 30, "", 16, "e8ecff", "Right")

  -- 全消演出（engine.js:3132）：场地正中弹「ALL / CLEAR」两行大字（font-size = cell*2.15、
  -- line-height .92、白色），常显 1.3 秒后 0.5 秒淡出。原版是把 CLEAR 词留在消行卡里、
  -- 这里**不往消行词后面拼 PC**。
  K.ALLCLEAR_FONT = K.CELL * 2.15
  K.ALLCLEAR_GAP = K.ALLCLEAR_FONT * 0.92
  local acCy = K.BOARD_Y + K.BOARD_H / 2
  view.acA = V.TEXT(K.BOARD_X, acCy - K.ALLCLEAR_GAP - K.ALLCLEAR_FONT / 2,
    K.BOARD_W, K.ALLCLEAR_FONT, "ALL", K.ALLCLEAR_FONT, "ffffff", "Middle", 0)
  view.acB = V.TEXT(K.BOARD_X, acCy - K.ALLCLEAR_FONT / 2,
    K.BOARD_W, K.ALLCLEAR_FONT, "CLEAR", K.ALLCLEAR_FONT, "ffffff", "Middle", 0)
  view.acT = nil
  view.acAlpha = nil

  -- 本局状态卡
  Lr(K.HUD_X - 1, K.HUD_Y - 1, K.HUD_W + 2, K.HUD_H + 2, "242c4d")
  Lr(K.HUD_X, K.HUD_Y, K.HUD_W, K.HUD_H, "12172e")
  -- 字号下限 16（见 V.fs），所以标题 / 八行的行距按 16 号重排：
  -- 标题 6..34，八行从 36 起、步进 21 → 最后一行 183..207，卡高 218 放得下
  Lt(K.HUD_X + 10, K.HUD_Y + 6, K.HUD_W - 20, 18, "本局状态", 12, "8f9ac4", "Left")
  local rows = { "模式", "得分", "消行", "等级", "速度", "PPS", "用时", "胜场" }
  view.hudVal = {}
  for i, name in ipairs(rows) do
    local y = K.HUD_Y + 36 + (i - 1) * 21
    -- 值框给满卡片内宽（196）：16 号的 "1000ms/格" 实测约 103px，框宽 112 时
    -- 扣掉左右各 5px 内边距只剩 102px，正好差 1px 把「格」切掉。
    -- 标签是 2 个汉字（32px），70 够用。
    Lt(K.HUD_X + 10, y, 70, 24, name, 14, "e8ecff", "Left")
    view.hudVal[i] = Lt(K.HUD_X + 8, y, K.HUD_W - 16, 24, "", 14, "2ee6f6", "Right")
  end

  -- NEXT 卡
  V.RECT(K.NEXT_X - 1, K.NEXT_Y - 1, K.NEXT_W + 2, K.NEXT_H + 2, "242c4d")
  V.RECT(K.NEXT_X, K.NEXT_Y, K.NEXT_W, K.NEXT_H, "12172e")
  view.nextLabel = V.TEXT(K.NEXT_X + 10, K.NEXT_Y + 10, K.NEXT_W - 20, 15, "NEXT", 11, "8f9ac4", "Left")
  -- NEXT 五个槽各 4 个描边底层正方形（先于预览纯色格创建）。
  view.olNextBase = {}
  for i = 1, 20 do
    view.olNextBase[i] = V.RECT(K.NEXT_CX, K.NEXT_CY, K.CELL, K.CELL, "000000", 255, false)
  end
  for slot = 1, 5 do
    local sy = K.NEXT_CY + (slot - 1) * K.SLOT_PITCH
    for i = 1, 16 do
      local rr, cc = math.floor((i - 1) / 4), (i - 1) % 4
      view.miniNext[(slot - 1) * 16 + i] = V.RECT(K.NEXT_CX + cc * K.CELL, sy + rr * K.CELL, K.CELL, K.CELL, "12172e", nil, false)
    end
  end
  view.bagLine = {}
  for i = 1, 4 do
    view.bagLine[i] = V.RECT(K.NEXT_CX, K.NEXT_CY + i * K.SLOT_PITCH - K.SLOT_GAP / 2, K.NEXT_CANVAS_W, 1, "8f9ac4", 140, false)
  end

  -- 对手场地（人机对战）：放在右栏之外的空区，10×20 小棋盘 + 标题 / 数据行。
  -- 不参与玩家侧布局，所以不会影响单人模式的任何坐标。
  K.BOT_CELL = 40
  K.BOT_W, K.BOT_H = K.BOT_CELL * 10, K.BOT_CELL * 20.5
  K.BOT_X = K.DESIGN_W - 440   -- 1920 设计宽时 =1480；宽屏手机贴右边缘（离开中间主舞台）
  K.BOT_Y = 96
  -- 触屏紧凑档 / 1v1 六列完整档（电脑端）共用同一批对手控件；下面记两份基准。
  K.BOT_X_HOME, K.BOT_Y_HOME = K.BOT_X, K.BOT_Y
  K.BOT_W_HOME, K.BOT_H_HOME = K.BOT_W, K.BOT_H
  K.BOT_FULL_UI = false
  K.DUEL_GAP_HB = 26          -- 原版 1v1：HOLD 与棋盘之间留给攻击条的间距
  V.ui.botCtl = {}
  local BC = V.ui.botCtl
  view.botBgOuter = V.RECT(K.BOT_X - 6, K.BOT_Y - 38, K.BOT_W + 12, K.BOT_H + 38 + 66, "242c4d")
  view.botBgInner = V.RECT(K.BOT_X - 5, K.BOT_Y - 37, K.BOT_W + 10, K.BOT_H + 38 + 64, "12172e")
  BC[#BC + 1] = view.botBgOuter
  BC[#BC + 1] = view.botBgInner
  view.botBoardBg = V.RECT(K.BOT_X, K.BOT_Y, K.BOT_W, K.BOT_H, "080b18")
  BC[#BC + 1] = view.botBoardBg
  -- 电脑端 1v1 完整布局：对手的 HOLD / NEXT 两块整尺寸卡片底板（仿玩家 HOLD/NEXT 卡）。
  view.botFullBgCtl = {}
  view.botHoldCardOuter = V.RECT(0, 0, 10, 10, "242c4d", 255, false)
  view.botHoldCardInner = V.RECT(0, 0, 10, 10, "12172e", 255, false)
  view.botNextCardOuter = V.RECT(0, 0, 10, 10, "242c4d", 255, false)
  view.botNextCardInner = V.RECT(0, 0, 10, 10, "12172e", 255, false)
  view.botFullBgCtl = { view.botHoldCardOuter, view.botHoldCardInner,
    view.botNextCardOuter, view.botNextCardInner }
  -- 对手数据卡（原版 BOT 侧 NEXT 下方还有一张 BOT 信息卡；千星没有导入/AI 选择，只显示名字/数据/胜场）
  view.botMetaBg = V.RECT(0, 0, 10, 10, "12172e", 255, false)
  view.botLabel = V.TEXT(K.BOT_X, K.BOT_Y - 32, K.BOT_W, 26, "对手", 16, "8f9ac4", "Left")
  view.botInfo = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H + 10, K.BOT_W, 24, "", 16, "2ee6f6", "Left")
  view.botWins = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H + 36, K.BOT_W, 24, "", 16, "ffd23f", "Left")
  BC[#BC + 1] = view.botLabel
  BC[#BC + 1] = view.botInfo
  BC[#BC + 1] = view.botWins
  view.botCells, view.botKey = {}, {}
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = V.RECT(K.BOT_X + c * K.BOT_CELL, K.BOT_Y + r * K.BOT_CELL,
        K.BOT_CELL, K.BOT_CELL, "080b18", nil, false)
      view.botCells[r * 10 + c + 1] = ctl
      BC[#BC + 1] = ctl
    end
  end
  -- 对手顶部超屏两行（矩阵 BUF-2 / BUF-1）：与玩家侧一样画在盘面上方。
  -- 它们不进 botCtl（那个列表由 showBotPanel 统一 SetVisible），由 syncBotOverflow 按色块显隐。
  view.botOverCells, view.botOverCtl, view.botOverKey = {}, {}, {}
  for k = 1, 20 do
    local ctl = V.RECT(0, 0, 10, 10, "080b18", nil, false)
    view.botOverCells[k] = ctl
    view.botOverCtl[#view.botOverCtl + 1] = ctl
  end
  -- 对手 mini HOLD / NEXT（电脑端完整布局显示；触屏紧凑布局隐藏）
  K.BOT_MINI_CELL, K.BOT_MINI_W, K.BOT_MINI_H = 14, 56, 28
  K.BOT_MINI_LABEL_W = 72
  K.BOT_MINI_PITCH = 34
  view.botMiniCtl = {}
  view.botHoldCells, view.botNextCells = {}, {}
  view.botHoldLabel = V.TEXT(K.BOT_X, K.BOT_Y, K.BOT_MINI_LABEL_W, 20, "HOLD", 11, "8f9ac4", "Left")
  view.botNextLabel = V.TEXT(K.BOT_X, K.BOT_Y, K.BOT_MINI_LABEL_W, 20, "NEXT", 11, "8f9ac4", "Left")
  view.botMiniCtl[#view.botMiniCtl + 1] = view.botHoldLabel
  view.botMiniCtl[#view.botMiniCtl + 1] = view.botNextLabel
  for i = 1, 8 do
    local ctl = V.RECT(0, 0, K.BOT_MINI_CELL, K.BOT_MINI_CELL, "12172e", nil, false)
    view.botHoldCells[i] = ctl
    view.botMiniCtl[#view.botMiniCtl + 1] = ctl
  end
  for slot = 1, 5 do
    for i = 1, 8 do
      local ctl = V.RECT(0, 0, K.BOT_MINI_CELL, K.BOT_MINI_CELL, "12172e", nil, false)
      view.botNextCells[(slot - 1) * 8 + i] = ctl
      view.botMiniCtl[#view.botMiniCtl + 1] = ctl
    end
  end
  -- 对手场地中央字幕（准备状态 / 上局排名）；只在联机大厅显示，由 V.syncNetCenter 控制
  view.botCenterBg = V.RECT(K.BOT_X + K.BOT_W * 0.08, K.BOT_Y + K.BOT_H / 2 - 80,
    K.BOT_W * 0.84, 160, "080b18", 190, false)
  view.botCenter = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H / 2 - 38, K.BOT_W, 80, "", 48, "e8ecff", "Middle")
  view.botReady = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H / 2 - 30, K.BOT_W, 60, "", 36, "2ee6f6", "Middle")
  pcall(function()
    view.botCenter:SetVisible(false)
    view.botReady:SetVisible(false)
  end)
  view.botCenterOn = false
  view.botCenterRankOn = false
  view.botReadyOn = false
  V.showBotPanel(false)

  -- 对手攻击条（engine.js botAtkBar）：贴在对手场地左侧，口同玩家条
  K.BOT_ATK_W = 14
  K.BOT_ATK_X = K.BOT_X - 20
  view.botAtkBg = V.RECT(K.BOT_ATK_X, K.BOT_Y, K.BOT_ATK_W, K.BOT_H, "ffffff", 13, false)
  view.botAtkWave, view.botAtkKey = {}, {}
  for i = 1, 24 do
    view.botAtkWave[i] = V.RECT(K.BOT_ATK_X, K.BOT_Y, K.BOT_ATK_W, 1, "ff5c7a", 217, false)
  end
  V.ui.botCtl[#V.ui.botCtl + 1] = view.botAtkBg   -- 跟着对手面板一起隐藏

  -- 攻击条（人机对战 / 反噬 / 核弹）：贴在场地左边缘外侧，从场地底边往上按「每行 = 1 格」堆，
  -- 奇数波 #ff5c7a / 偶数波 #ff965a、顶部留 1px 分隔（engine.js drawAtkBar 同口径）。
  K.ATK_W = 16
  K.ATK_OFFSET = K.ATK_W + 10          -- 单人/混战原口径：左外 10px（底板 x=BOARD_X-26）
  K.DUEL_ATK_INSET = 5                 -- 1v1 完整档：HOLD→5→攻击条→5→棋盘
  K.OWN_ATK_OFFSET = K.ATK_OFFSET
  K.ATK_X = K.BOARD_X - K.ATK_OFFSET
  -- 攻击条底板：整条场地高度、5% 白（engine.js drawAtkBar 的 fillStyle rgba(255,255,255,.05)）
  view.atkBg = V.RECT(K.ATK_X, K.BOARD_Y, K.ATK_W, K.BOARD_H, "ffffff", 13, false)
  view.atkWave = {}
  for i = 1, 24 do
    view.atkWave[i] = V.RECT(K.ATK_X, K.BOARD_Y, K.ATK_W, 1, "ff5c7a", 217, false)
  end
  view.atkSig = nil
  K.LEFT_DX = 0   -- 左栏整体偏移（人机对战时 -26，给攻击条让位）

  -- 垃圾行抬升预览（engine.js drawGarbagePreview）：按「抬升后每列顶部」画阶梯虚线。
  -- 千星画不了矢量虚线，用「每列 5 段水平短划 + 列间竖向短划」近似（短划 = 空隙等长）。
  view.gpSeg = {}
  -- 横向段数由「格宽 / 8px」算（48px 格 → 6 段，和原版 4/4 完全一致）；
  -- 竖向给一个**总预算** 240 段（≈30 行 4/4，通常够一到两个高落差列铺满；
  -- 预算用完只拉大间隔，不拉长短划 —— 短划永远 4px）
  K.GP_VBUDGET = 240
  K.GP_HSEG = math.max(1, math.floor(K.CELL / 8 + 0.001))
  K.GP_COLOR = "80848c"    -- engine.js GP_COLOR  rgb(128,132,140)
  K.GP_WARN = "eb465a"     -- engine.js GP_WARN_COLOR  rgb(235,70,90)
  for i = 1, COLS * K.GP_HSEG + K.GP_VBUDGET do
    view.gpSeg[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, K.GP_COLOR, 235, false)
  end
  -- 方块阻挡预警（engine.js blockWarn ①）：maxH + G ≥ 17 时在「预测生成位」每格画 ❌。
  -- 用**两条旋转 45° 的细矩形**画（千星控件支持 SetLocalRotation），
  -- 和原版 bwStrokeX 一样是两条对角线（线宽 = 10% 格宽、端点内缩 20%），比叉图资源更可控。
  -- 每格 2 条，一块 4 格 → 8 个控件；对手面板同样 8 个。
  K.BW_X_LINE = 0.10     -- 线宽 = 10% 格宽（engine.js bwStyleX）
  K.BW_X_INSET = 0.20    -- 端点内缩 = 20% 格宽（engine.js bwStrokeX 的 pad）
  view.bwCell = V.bwCrossPool()
  -- 场地 / HOLD / 对手场地的红色外发光（engine.js 是 box-shadow，这里用 3 层描边近似：
  -- 近处浓、远处淡，观感接近原版 0 0 22px 6px / 0 0 46px 16px 的两层光晕）
  K.BW_GLOW = { { 3, 235 }, { 9, 120 }, { 16, 55 } }
  view.warnEdge = V.bwGlowPool()
  view.holdWarn = V.bwGlowPool()
  view.botWarn = V.bwGlowPool()
  -- 对手面板的垃圾预览线（engine.js 对右场地同样调用 drawGarbagePreview）：
  -- 面板格子小，横向 3 段、竖向最多 4 段就够
  view.botGpSeg = {}
  -- 对手棋盘在电脑端完整档是 cell48（每列 6 短划），紧凑档才是 18/22/26/40；
  -- 池子按完整档的用量分配：6*10 水平 + 128 竖向（20 行*48px ≈ 120 段）。
  K.BOT_GP_HSEG = math.max(1, math.floor(K.CELL / 8 + 0.001))
  K.BOT_GP_VBUDGET = 128
  for i = 1, COLS * K.BOT_GP_HSEG + K.BOT_GP_VBUDGET do
    view.botGpSeg[i] = V.RECT(K.BOT_X, K.BOT_Y, 4, 2, K.GP_COLOR, 235, false)
  end
  view.botCross = V.bwCrossPool()
  view.gpLast = nil
  view.bwLast = nil
  K.BW_DANGER_ROWS = 17         -- engine.js BW_DANGER_ROWS
  K.FIELD_TOP_ROW = BUF - 0.5   -- 场地顶对应的矩阵行（可见区 20.5 行 = 20 + 半格缓冲）
  -- ❌ 的线宽 / 端点内缩见上面的 K.BW_X_LINE / K.BW_X_INSET（原版口径）：
  -- 48px 格 → 线宽 5px、每条对角线长 (48-2*10)*1.414 ≈ 39.6px，两条拼成一个 ❌。

  -- 重开待确认提示（原版是场地顶部 14% 处的 toast：「再按一次 R 重开本局（2 秒内）」）
  -- 键名用「按键提示」控件显示，不写死文字
  do
    -- 字号下限 16（见 V.fs）+ 文本框左右各约 5px 内边距：
    -- 「再按一次」需 ~76、「重开本局（2 秒内）」需 ~159，各留余量
    local w1, w2, w3, gap = 88, 58, 180, 8
    local total = w1 + gap + w2 + gap + w3
    local x = K.BOARD_X + (K.BOARD_W - total) / 2
    local y = K.BOARD_Y + K.BOARD_H * 0.06
    view.hintCtl = {}
    view.hintCtl[1] = V.TEXT(x, y, w1, 44, "再按一次", 16, "e8ecff", "Left")
    view.hintCtl[2] = V.kh(nil, x + w1 + gap, y, w2, 44, V.codeForAct("restart"))
    view.hintCtl[3] = V.TEXT(x + w1 + gap + w2 + gap, y, w3, 44, "重开本局（2 秒内）", 16, "e8ecff", "Left")
    for i = 1, #view.hintCtl do
      if view.hintCtl[i] ~= nil then pcall(function() view.hintCtl[i]:SetVisible(false) end) end
    end
    view.hintOn = false
  end

  -- 操作反馈（撤销 / 重做）：场地中上方闪一行字，600ms 后消失。
  -- 撤销后这一块会回到生成位，但光看棋盘容易以为「没反应」，所以给一个明确提示。
  view.actionTipCtl = V.TEXT(K.BOARD_X, K.BOARD_Y + K.BOARD_H * 0.16, K.BOARD_W, 40,
    "", 22, "2ee6f6", "Middle", 0)
  view.actionTipT = 0
  view.actionTip = function(text)
    if view.actionTipCtl == nil then return end
    V.setText(view.actionTipCtl, text, "2ee6f6", 255)
    view.actionTipT = 0.6
  end

  view.trackStage = false
  V.buildKeyHints(r)
  -- 顶栏按键提示始终在方块之下：直接在方块图层之前，不被超屏方块盖反。
  V.buryTopHints()
  -- 预警 / 预览控件提到最上层：原版这些东西画在「盖住顶栏」的场地画布上，
  -- 千星里靠 z 序等价 —— 顶栏按键提示是后建的，不抬的话会把场地上方的 ❌ 盖住。
  V.raiseWarn()
  -- 联机混战的 7 块对手面板池（默认全部隐藏；进入 3~8 人混战时按人数显示）
  V.buildMeleePanels()
  view.topButtonsBehind = false

  view.ready = true
  print(string.format("VIEW ready cells=%d olBase=%d hold=%d next=%d",
    #view.cells, #(view.olBase or {}), #view.miniHold, #view.miniNext))
end

-- ---------------------------------------------------------------- 格子渲染
function V.hideMini(list)
  for i = 1, #list do
    local c = list[i]
    if c and view.miniOn[c] then
      pcall(function() c:SetVisible(false) end)
      view.miniOn[c] = false
    end
  end
end

function V.renderMini(list, ptype, bx, by, bw, bh, alpha, slot)
  V.hideMini(list)
  -- 先清掉这个 slot 上一帧的描边底层（重开局 ptype 变 nil 时也不能残留）
  local basePool, baseOff = nil, 0
  if slot == 1 and view.olHoldBase ~= nil then
    basePool, baseOff = view.olHoldBase, 0
  elseif slot ~= nil and slot >= 2 and slot <= 6 and view.olNextBase ~= nil then
    basePool, baseOff = view.olNextBase, (slot - 2) * 4
  end
  if basePool ~= nil then
    for i = 1, 4 do
      local bc = basePool[baseOff + i]
      if bc ~= nil then pcall(function() bc:SetVisible(false) end) end
    end
  end
  if not ptype then return end
  local st = SHAPES[ptype] and SHAPES[ptype][0]
  if not st then return end
  local minr, maxr, minc, maxc = 99, -99, 99, -99
  for _, p in ipairs(st.cells) do
    if p[1] < minr then minr = p[1] end
    if p[1] > maxr then maxr = p[1] end
    if p[2] < minc then minc = p[2] end
    if p[2] > maxc then maxc = p[2] end
  end
  local pw = (maxc - minc + 1) * K.CELL
  local ph = (maxr - minr + 1) * K.CELL
  local ox = bx + (bw - pw) / 2
  local oy = by + (bh - ph) / 2
  local hex = COLOR_HEX[ptype] or COLOR_HEX.G
  local D = K.SCALE or 1
  local pk = K.PHYS_K or 1
  local one = 1 / pk                                  -- 1 真机 px 的画布长度
  local tD = math.max(1, math.floor((K.OL_LINE or 2) * D * pk + 0.5)) * one
  local outlineOn = K.OUTLINE ~= false and tune.outline ~= false and basePool ~= nil
  local present = {}
  for _, p in ipairs(st.cells) do
    present[(p[1] - minr) * 4 + (p[2] - minc)] = true
  end
  local baseN = 0
  for _, p in ipairs(st.cells) do
    local rr, cc = p[1] - minr, p[2] - minc
    local ctl = list[rr * 4 + cc + 1]
    local l, t, r, b = V.snapRect(ox + cc * K.CELL, oy + rr * K.CELL, K.CELL, K.CELL)
    local l0, t0, r0, b0 = l, t, r, b
    if outlineOn then
      if not present[(rr - 1) * 4 + cc] then t = t + tD end
      if not present[(rr + 1) * 4 + cc] then b = b - tD end
      if cc == 0 or not present[rr * 4 + (cc - 1)] then l = l + tD end
      if cc == 3 or not present[rr * 4 + (cc + 1)] then r = r - tD end
      if r <= l then r = l + one end
      if b <= t then b = t + one end
    end
    if ctl then
      pcall(function()
        ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
        ctl:SetSizeDelta(r - l, b - t)
        ctl.imageColor = V.col(hex, alpha)
        ctl:SetVisible(true)
      end)
      view.miniOn[ctl] = true
    end
    if outlineOn then
      baseN = baseN + 1
      local bc = basePool[baseOff + baseN]
      if bc ~= nil then
        pcall(function()
          bc:SetAnchoredPosition(V.OFFX((l0 + r0) / 2), V.OFFY((t0 + b0) / 2))
          bc:SetSizeDelta(r0 - l0, b0 - t0)
          bc.imageColor = V.col(V.shadeHex(hex, 0.52), alpha)
          bc:SetVisible(true)
        end)
      end
    end
  end
end

function V.miniSlice(list, slot)
  local out = {}
  for i = 1, 16 do out[i] = list[(slot - 1) * 16 + i] end
  return out
end

-- ---------------------------------------------------------------- 描边皮肤（engine.js drawOutlinePiece）
-- 颜色明暗：原版 shadeHex(hex, f) —— 每个通道乘 f 再夹到 0..255
function V.shadeHex(hex, f)
  local r = tonumber(hex:sub(1, 2), 16) or 0
  local g = tonumber(hex:sub(3, 4), 16) or 0
  local b = tonumber(hex:sub(5, 6), 16) or 0
  local function c(v)
    local x = math.floor(v * f + 0.5)
    if x < 0 then x = 0 elseif x > 255 then x = 255 end
    return x
  end
  return string.format("%02x%02x%02x", c(r), c(g), c(b))
end

-- ---------------------------------------------------------------- 描边双层正方形
-- 底层每格一个「描边色正方形」，上层复用原来的纯色格；只在没有同组邻格的
-- 边上把上层格缩进，露出底层描边。棋盘下/右沿的底层多盖 1 设备px，压住网格线：
-- 左/上缩进 tD，右/下缩进 tD-1，最终可见描边仍是 tD 设备px。
-- 同组相邻格不缩进，内部不会出现四宫格线；不同组相邻时两边各自缩进，边界保留。
function V.placeDev(ctl, l, t, r, b)
  if ctl == nil then return end
  local one = 1 / (K.PHYS_K or 1)
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    ctl:SetSizeDelta(math.max(one, r - l), math.max(one, b - t))
  end)
end

local function olTrim(l, t, r, b, mask, tD, sD)
  if (mask & 1) ~= 0 then l = l + tD end       -- 左暴露
  if (mask & 2) ~= 0 then r = r - tD + sD end  -- 右暴露
  if (mask & 4) ~= 0 then t = t + tD end       -- 上暴露
  if (mask & 8) ~= 0 then b = b - tD + sD end  -- 下暴露
  if r <= l then r = l + sD end
  if b <= t then b = t + sD end
  return l, t, r, b
end

-- 棋盘描边（可见 20 行 + 超屏两行）。idBy 的键 = (rr+2)*10+cc+1，rr=-2..19。
-- 上层纯色格的几何只在「外露边掩码」变化时重摆，缓存 view.cellGeo。
function V.syncOutline(wantHex, wantAlpha, wantPiece)
  local D = K.SCALE or 1
  local pk = K.PHYS_K or 1
  local sD = 1 / pk                                  -- 1 真机 px 的画布长度
  local tD = math.max(1, math.floor((K.OL_LINE or 2) * D * pk + 0.5)) * sD
  local enabled = K.OUTLINE ~= false and tune.outline ~= false
  local idBy, hexBy, trim = {}, {}, {}

  -- 可见 20 行：沿用 wantPiece，跳过幽灵 / 闪白 / 无障碍垃圾
  for i = 1, 200 do
    local pc = wantPiece[i]
    if pc ~= nil and pc ~= -3 and pc ~= -1 and pc ~= -99 and wantAlpha[i] == 255 then
      idBy[i + 20] = pc
      hexBy[i + 20] = wantHex[i] or COLOR_HEX.G
    end
  end
  -- 超屏固定块：不在 wantPiece 里，但同样需要参与同组邻接与底层描边
  for rr = -2, -1 do
    local row = board[BUF + rr + 1]
    if row ~= nil then
      for cc = 0, 9 do
        local cell = row[cc + 1]
        if cell ~= 0 and cell ~= nil then
          local id = cell.id or 0
          if id ~= -99 then
            local k = (rr + 2) * 10 + cc + 1
            idBy[k] = id
            hexBy[k] = COLOR_HEX[cell.t] or COLOR_HEX.G
          end
        end
      end
    end
  end
  -- 超屏当前块：整块共用一个 -2，与可见区同一口径
  if cur ~= nil then
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
      local cc, r = p[1], p[2]
      if r >= BUF - 2 and r < BUF and cc >= 0 and cc < 10 then
        local k = (r - BUF + 2) * 10 + cc + 1
        idBy[k] = -2
        hexBy[k] = COLOR_HEX[cur.type] or COLOR_HEX.G
      end
    end
  end

  local function maskAt(k, cc, id)
    local m = 0
    if cc == 0 or idBy[k - 1] ~= id then m = m + 1 end
    if cc == 9 or idBy[k + 1] ~= id then m = m + 2 end
    if idBy[k - 10] ~= id then m = m + 4 end
    if idBy[k + 10] ~= id then m = m + 8 end
    return m
  end

  local n = 0
  if enabled then
    for rr = -2, 19 do
      for cc = 0, 9 do
        local k = (rr + 2) * 10 + cc + 1
        local id = idBy[k]
        if id ~= nil then
          n = n + 1
          local bc = view.olBase[n]
          if bc ~= nil then
            local x = K.BOARD_X + cc * K.CELL
            local y = K.ROW0_Y + rr * K.CELL
            local l, t, r, b = V.snapRect(x, y, K.CELL, K.CELL)
            V.placeDev(bc, l, t, r + sD, b + sD)
            pcall(function()
              bc.imageColor = V.col(V.shadeHex(hexBy[k] or "7c8698", 0.52), 255)
              bc:SetVisible(true)
            end)
          end
          trim[k] = maskAt(k, cc, id)
        end
      end
    end
  end
  -- 底层数量变少时，只隐藏「上次用到、这次没用」的一段
  for i = n + 1, view.olBaseN or 0 do
    local c = view.olBase[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  view.olBaseN = math.min(n, K.OL_BOARD_POOL or 0)

  -- 可见区上层纯色格：按掩码缩进；掩码不变就不重摆
  view.cellGeo = view.cellGeo or {}
  for i = 1, 200 do
    local m = trim[i + 20] or 0
    local old = view.cellGeo[i]
    if old ~= m then
      if old ~= nil or m ~= 0 then
        local rr = (i - 1) // 10
        local cc = (i - 1) % 10
        local l, t, r, b = V.snapRect(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, K.CELL)
        l, t, r, b = olTrim(l, t, r, b, m, tD, sD)
        V.placeDev(view.cells[i], l, t, r, b)
      end
      view.cellGeo[i] = m
    end
  end

  -- 超屏两行：上层格是分开的控件（-1 行拆成上下半格），只重摆 30 个，直接每帧刷新
  for cc = 0, 9 do
    local x = K.BOARD_X + cc * K.CELL
    local mUp = trim[cc + 1] or 0
    local l, t, r, b = V.snapRect(x, K.ROW0_Y - 2 * K.CELL, K.CELL, K.CELL)
    l, t, r, b = olTrim(l, t, r, b, mUp, tD, sD)
    local cu = view.cellUp and view.cellUp[cc + 1]
    if cu ~= nil then V.placeDev(cu, l, t, r, b) end

    local mMid = trim[cc + 11] or 0
    local y = K.ROW0_Y - K.CELL
    local tl, tt, tr, tb = V.snapRect(x, y, K.CELL, K.CELL * 0.5)
    local bl, bt, br, bb = V.snapRect(x, y + K.CELL * 0.5, K.CELL, K.CELL * 0.5)
    if (mMid & 1) ~= 0 then tl = tl + tD; bl = bl + tD end
    if (mMid & 2) ~= 0 then tr = tr - tD + sD; br = br - tD + sD end
    if (mMid & 4) ~= 0 then tt = tt + tD end
    if (mMid & 8) ~= 0 then bb = bb - tD + sD end
    if tr <= tl then tr = tl + sD end
    if tb <= tt then tb = tt + sD end
    if br <= bl then br = bl + sD end
    if bb <= bt then bb = bt + sD end
    local cuh = view.cellUpHalf and view.cellUpHalf[cc + 1]
    local cin = view.cellInHalf and view.cellInHalf[cc + 1]
    if cuh ~= nil then V.placeDev(cuh, tl, tt, tr, tb) end
    if cin ~= nil then V.placeDev(cin, bl, bt, br, bb) end
  end
end

-- 幽灵块描边（engine.js ghostBlock）：每格四边各一条 1px（设备像素）50% 线，
-- 线心内缩半像素、贴着格子内侧 —— 与 canvas strokeRect(g+dpr, h+dpr, w-2dpr, h-2dpr) 同几何。
-- cells = { { rr, cc }, ... }，rr 可以是 -2 / -1（超屏视野的两行）。固定池，不运行时新建。
function V.syncGhostEdges(cells)
  local used = 0
  local D = K.SCALE or 1
  local dpx = D * (K.PHYS_K or 1)                    -- 1 设计 px 对应的真机 px
  local hex = (cur ~= nil and COLOR_HEX[cur.type]) or COLOR_HEX.I
  -- 坐标先在真机像素上算整数，再换回设计单位交给 placeRaw（× SCALE 得画布坐标）。
  local function put(px, py, pw, ph)
    used = used + 1
    local ctl = view.ghostEdge ~= nil and view.ghostEdge[used] or nil
    if ctl == nil then return end
    V.placeRaw(ctl, px / dpx, py / dpx, pw / dpx, ph / dpx)
    pcall(function()
      ctl.imageColor = V.col(hex, K.GHOST_LINE_ALPHA)
      ctl:SetVisible(true)
    end)
  end
  if cells ~= nil then
    for i = 1, #cells do
      local rr, cc = cells[i][1], cells[i][2]
      local x = math.floor((K.BOARD_X + cc * K.CELL) * dpx + 0.5)
      local y = math.floor((K.ROW0_Y + rr * K.CELL) * dpx + 0.5)
      local cs = math.floor(K.CELL * dpx + 0.5)
      put(x, y, cs, 1)                        -- 上（整格宽）
      put(x, y + cs - 1, cs, 1)               -- 下
      put(x, y + 1, 1, cs - 2)                -- 左（避开上下边，不叠色）
      put(x + cs - 1, y + 1, 1, cs - 2)       -- 右
    end
  end
  for i = used + 1, view.ghostEdgeN or 0 do
    local ctl = view.ghostEdge[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  view.ghostEdgeN = math.min(used, K.GHOST_EDGE_POOL)
end

-- ---------------------------------------------------------------- refresh

-- 对手面板：显示 / 隐藏（人机对战才显示）
-- 左栏整体左移（人机对战时给攻击条让位）：所有左栏控件按登记的设计坐标重新摆一次
function V.shiftLeft(dx)
  if view.leftItems == nil then return end
  K.LEFT_DX = dx or 0
  for i = 1, #view.leftItems do
    local it = view.leftItems[i]
    -- 混战时主舞台先整体平移 K.STAGE_SHIFT，左栏再叠加攻击条让位的 LEFT_DX
    V.place(it.c, it.x + (K.STAGE_SHIFT or 0) + K.LEFT_DX, it.y, it.w, it.h)
  end
  -- HOLD 迷你格是逐帧重摆的，要让它跟着偏移
  if view.lastHold ~= nil then view.lastHold = nil end   -- 强制下一帧重画
end

function V.showBotPanel(on)
  local list = V.ui and V.ui.botCtl
  if list == nil then return end
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then pcall(function() c:SetVisible(on and true or false) end) end
  end
  -- 玩家名+胜场数仍显示在各自场地下方（只放名字+胜场；准备/排名在场地中间）
  if view.botWins ~= nil then
    pcall(function()
      view.botWins:SetVisible(on and (netMelee or (V.net ~= nil and V.net.lobby) or V.botKind ~= nil) and true or false)
    end)
  end
  V.ui.botShown = on and true or false
  -- 整尺寸对手 HOLD/NEXT 卡片与数据卡只在电脑端 1v1 完整档显示；
  -- 紧凑档 / 触屏一律隐藏（HOLD 与 NEXT 同时消失，不给棋盘添乱）。
  local full = (V.ui.touchDevice ~= true and K.BOT_FULL_UI == true)
  local fullCtl = view.botFullBgCtl or {}
  for i = 1, #fullCtl do
    local c = fullCtl[i]
    if c ~= nil then pcall(function() c:SetVisible(on and full or false) end) end
  end
  if view.botMetaBg ~= nil then
    pcall(function() view.botMetaBg:SetVisible(on and full or false) end)
  end
  if V.showBotMini ~= nil then V.showBotMini(V.ui.botShown) end
  -- 超屏两行不挂 botCtl：每次开关面板都先隐藏并清 key，下一次 syncBotOverflow 按实际色块重画。
  local over = view.botOverCtl or {}
  for i = 1, #over do pcall(function() over[i]:SetVisible(false) end) end
  view.botOverKey = {}
  -- botCells 也是差分显隐（view.botKey）。这里统一 SetVisible(on) 会把之前已隐藏的空格重新显示，
  -- 而旧 key 仍是 "-"、下一次差分不会再隐藏它们，导致对局结束回大厅时残留上一帧当前块。
  -- 清空缓存，让下一次 syncPanelFrom 按实际盘面逐格重画/隐藏。
  view.botKey = {}
  if view.botAtkKey ~= nil then view.botAtkKey.sig = nil end   -- 重开/重进时强制重画
end

-- 垃圾行抬升预览 + 方块阻挡预警
-- 判定全部来自 game.lua 第 7.9 节（与 engine.js 逐字段差分：tests/warn_diff_test.lua），
-- 这里只负责「把结果摆到控件上」。两个功能各有独立开关（engine.js DEFAULT_TUNE 同义）：
--   tune.garbagePreview → 阶梯虚线；tune.blockWarn → 生成位 ❌ / HOLD 红框 / 场地红框。
K.VIS_ROWS = 20.5

-- 「行」→ 设计像素：0 = 场地可见顶（矩阵行 19.5），负数 = 场地顶之上
function V.gpY(rowY) return K.BOARD_Y + (rowY or 0) * K.CELL end

-- 红发光控件池：每层 4 条边（上 / 下 / 左 / 右）
function V.bwGlowPool()
  local pool = {}
  for _, g in ipairs(K.BW_GLOW) do
    local t = g[1]
    pool[#pool + 1] = V.RECT(0, 0, 10, t, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, 10, t, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, t, 10, "ff4056", g[2], false)
    pool[#pool + 1] = V.RECT(0, 0, t, 10, "ff4056", g[2], false)
  end
  return pool
end

-- 把发光池摆到矩形外面（不放里面：原版是 box-shadow，只往外扩）
function V.placeGlow(pool, x, y, w, h)
  if pool == nil or K.BW_GLOW == nil then return end
  local i = 1
  for _, g in ipairs(K.BW_GLOW) do
    local t = g[1]
    V.place(pool[i], x - t, y - t, w + t * 2, t)
    V.place(pool[i + 1], x - t, y + h, w + t * 2, t)
    V.place(pool[i + 2], x - t, y, t, h)
    V.place(pool[i + 3], x + w, y, t, h)
    i = i + 4
  end
end

function V.showGlow(pool, on)
  if pool == nil then return end
  for i = 1, #pool do
    local c = pool[i]
    if c ~= nil then pcall(function() c:SetVisible(on and true or false) end) end
  end
end

-- ---------------------------------------------------------------- ❌（两条对角线）
-- engine.js bwStrokeX / bwStyleX：每格两条对角线，线宽 = 10% 格宽、端点内缩 20% 格宽。
-- 千星控件可以用 SetLocalRotation 旋转，所以不再用「叉图资源」（那个带透明边，看起来偏小）。
-- 一块 4 格 → 8 个控件（每格 2 条）。
function V.bwCrossPool()
  local pool = {}
  for i = 1, 8 do
    local c = V.RECT(0, 0, 10, 4, "ff4056", 235, false)
    if c ~= nil then
      -- 交替 +45 / -45：第 1、2 条 = 一格的「\」和「/」
      pcall(function() c:SetLocalRotation(0, 0, (i % 2 == 1) and 45 or -45) end)
    end
    pool[i] = c
  end
  return pool
end

-- 在一格里摆 ❌：pool 从 base+1 开始用 2 个控件，返回新的 base
function V.placeCross(pool, base, cell, left, top, hex, alpha)
  if pool == nil then return base end
  local inset = math.floor(cell * K.BW_X_INSET + 0.5)
  local len = (cell - inset * 2) * 1.4142          -- 两条对角线的长度
  local w = math.max(2, math.floor(cell * K.BW_X_LINE + 0.5))
  local cx, cy = left + cell / 2, top + cell / 2
  for k = 0, 1 do
    local ctl = pool[base + 1 + k]
    if ctl ~= nil then
      V.place(ctl, cx - len / 2, cy - w / 2, len, w)
      pcall(function()
        ctl.imageColor = V.col(hex or "ff4056", alpha or 235)
        ctl:SetLocalRotation(0, 0, (k == 0) and 45 or -45)
        ctl:SetVisible(true)
      end)
    end
  end
  return base + 2
end

-- 把预警 / 预览控件提到最上层（等价于原版「场地画布盖在顶栏上面」的层级）
function V.raiseWarn()
    local pools = { view.gpSeg, view.botGpSeg, view.bwCell, view.botCross,
                    view.warnEdge, view.holdWarn, view.botWarn }
  for i = 1, #pools do
    local pool = pools[i]
    if pool ~= nil then
      for j = 1, #pool do
        local c = pool[j]
        if c ~= nil then pcall(function() c:SetAsLastSibling() end) end
      end
    end
  end
end

-- ---------------------------------------------------------------- 垃圾行抬升预览
-- 阶梯虚线（engine.js drawGarbagePreview / gpFillSteps）：在 (x0, yTop) 起、cell 大小的场地里，
-- 按每列「抬升后的顶部」画水平短划 + 列间竖向短划。返回占用了多少个控件。
--   rows : 该场地的可见行数（玩家 20.5 / 对手面板 20，面板没有半格缓冲）
--   vbudget : 竖向短划**总预算**：跨得高的列先按 4/4 铺满，预算用完才拉大间隔（短划始终 4px）
-- 对齐原版：线宽 1px、短划 4px + 空隙 4px（与格宽无关，按格子左/上边逐格起算，
-- 所以「垂直时每格都单独绘制」）。画得下就画到场地外（只夹画布上边界 0）。
K.GP_DASH_PX = 4      -- engine.js GP_DASH_CSS
K.GP_LINE_PX = 1      -- engine.js GP_LINE_CSS
function V.gpSteps(pool, x0, yTop, cell, rows, m, hex, vbudget)
  if pool == nil or m == nil then return 0 end
  local idx = 0
  local td = K.GP_LINE_PX                 -- 1 设计px = 屏幕 1px（V.placeRaw 直出，不吸附画布像素）
  local dash, period = K.GP_DASH_PX, K.GP_DASH_PX * 2
  local nH = math.max(1, math.floor(cell / period + 0.001))   -- 一格能放几段（48px → 6 段）
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = pool[idx]
    if ctl ~= nil then
      V.placeRaw(ctl, math.floor(x + 0.5), math.floor(y + 0.5),
        math.max(1, math.floor(w + 0.5)), math.max(1, math.floor(h + 0.5)))
      pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
    end
  end
  local ys = {}
  for c = 0, COLS - 1 do
    local y = yTop + (rows - (m.heights[c] or 0) - m.G) * cell
    ys[c] = math.max(0, y)
  end
  -- 水平：从每格左边起 4px 短划 + 4px 空隙，逐格重新起算（原版 gpFillDashH 同口径）
  for c = 0, COLS - 1 do
    local y, x = ys[c], x0 + c * cell
    for k = 0, nH - 1 do put(x + k * period, y, dash, td) end
  end
  -- 竖向：从高的一列顶部往下按 4/4 排（= 原版 gpFillDashV）；总预算用完只增大间隔，短划始终 4px
  local vleft = math.max(0, math.floor(vbudget or 0))
  for c = 0, COLS - 2 do
    local y0, y1 = ys[c], ys[c + 1]
    if math.abs(y1 - y0) >= 1 then
      local top, bot = math.min(y0, y1), math.max(y0, y1)
      local h = bot - top
      local want = math.max(1, math.floor(h / period + 0.001))
      local n = math.min(want, vleft)
      vleft = vleft - n
      local step = h / n
      local dl = math.min(dash, step * 0.5)
      local bx = x0 + (c + 1) * cell          -- 正好落在两列之间的网格线上
      for k = 0, n - 1 do
        local ya = top + k * step
        put(bx, ya, td, math.min(dl, bot - ya))
      end
    end
  end
  return idx
end

-- 隐藏池子里第 from+1 个之后的控件（上一帧画得多、这一帧画得少）
function V.hideSegs(pool, from)
  if pool == nil then return end
  for i = from + 1, #pool do
    local ctl = pool[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
end

-- 对齐 engine.js：drawGarbagePreview（模型 gpPreviewModel、变红 gpFieldRed）
-- 左右两场地各画一条：玩家 G=gpPendingLines()，对手 G=gpPendingLinesBot()
function V.syncGarbagePreview()
  if view.gpSeg == nil then return end
  -- 不按 paused / over 隐藏：原版是「画布停止重画 → 冻结在最后一帧」，
  -- 这里保持控件原样，遮罩层盖在上面，观感一致
  local on = (tune.garbagePreview ~= false)
    and (versusMode() or soloBackfireMode() or soloNukeMode())
  local m = on and gpPreviewModelOn(board, gpPendingLines()) or nil
  -- 变红规则 = 方块阻挡预警的场地红框规则（不是「折线超出可见顶」）
  local red = (m ~= nil) and fieldRiskTopout() and true or false
  -- 对手场地（只在人机对战且对手面板可见时）
  local showBot = on and Bot.on and versusMode() and Bot.board ~= nil
  local bm = showBot and gpPreviewModelOn(Bot.board, gpPendingLinesBot()) or nil
  local bred = (bm ~= nil) and botFieldRisk() and true or false
  -- ★ key 必须含「每列列高」：否则「盘面变了但 G / clamped / red 都没变」时不重画，
  --   虚线会停在旧位置（以前就是这样，换块后线不跟着走）。对手线同理。
  local key = "off"
  if m ~= nil or bm ~= nil then
    key = table.concat({
      m and string.format("%d|%s|%s|%s", m.G, tostring(m.clamped), tostring(red),
        table.concat(m.heights, ",")) or "-",
      bm and string.format("%d|%s|%s", bm.G, tostring(bred), table.concat(bm.heights, ",")) or "-",
    }, "#")
  end
  if view.gpLast == key then return end
  view.gpLast = key

  -- 玩家：可见 20.5 行；堆太高时线照原版画到场地顶上方
  local n = V.gpSteps(view.gpSeg, K.BOARD_X, K.BOARD_Y, K.CELL, BW_VIS_ROWS, m,
    red and K.GP_WARN or K.GP_COLOR, K.GP_VBUDGET)
  V.hideSegs(view.gpSeg, n)
  -- 对手：面板只有 20 行、没有半格缓冲
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  local bxx = K.BOT_BOARD_X_CUR or (K.BOT_X + K.BOT_W - bc * 10)
  local bn = V.gpSteps(view.botGpSeg, bxx, K.BOT_Y, bc, V.botVisRows(), bm,
    bred and K.GP_WARN or K.GP_COLOR, K.BOT_GP_VBUDGET)
  V.hideSegs(view.botGpSeg, bn)
end

-- ---------------------------------------------------------------- 方块阻挡预警
-- 对齐 engine.js bwUpdateSide / bwDrawSpawnX：
--   ① 生成位 ❌：maxH + G ≥ 17 → 在「预测生成位」每格画 ❌（含当前块锁定 / 消行 / 抬垃圾）
--   ② HOLD 卡红框：换牌会顶出
--   ③ 场地红框：当前块硬降锁定后下一块会顶出
--   对手场地（人机对战）同样有 ①③。
function V.syncBlockWarn()
  if view.bwCell == nil then return end
  local on = (tune.blockWarn ~= false)
  -- ① 玩家生成位
  local danger = on and playerDanger() or false
  local pred = danger and playerSpawnPred() or nil
  -- ②③ 玩家 HOLD / 场地
  local holdWarn = on and holdTopout() and true or false
  local fieldWarn = on and fieldRiskTopout() and true or false
  -- 对手场地
  local showBot = on and Bot.on and versusMode() and Bot.board ~= nil
  local botRisk, bpred = false, nil
  if showBot then
    botRisk = botFieldRisk() and true or false
    if botDanger() then bpred = botSpawnPred() end
  end
  -- 缓存 key：包含预测的每一格（同一 x0/y 换块时图标位置会变）
  local function cellSig(p)
    if p == nil then return "-" end
    local t = {}
    for i = 1, #p.cells do t[#t + 1] = p.cells[i].c .. "," .. p.cells[i].r end
    return (p.x0 or 0) .. ":" .. (p.y or 0) .. ":" .. table.concat(t, ";")
  end
  local key = table.concat({
    tostring(pred ~= nil), tostring(holdWarn), tostring(fieldWarn),
    tostring(showBot), tostring(botRisk), tostring(bpred ~= nil),
    cellSig(pred), cellSig(bpred),
  }, "|")
  if view.bwLast == key then return end
  view.bwLast = key

  -- ① 玩家 ❌：整格画在「预测生成位」上，**允许超出场地顶**（和原版一样画在场地上方）。
  --   只做屏幕边界保护（y < 0 时贴着画布顶），不再裁成半格。
  local used = 0
  for i = 1, 4 do
    local q = pred and pred.cells[i] or nil
    if q ~= nil then
      local x = K.BOARD_X + q.c * K.CELL
      local y = math.max(0, V.gpY(q.r - K.FIELD_TOP_ROW))
      used = V.placeCross(view.bwCell, used, K.CELL, x, y)
    end
  end
  for i = used + 1, #(view.bwCell or {}) do
    local ctl = view.bwCell[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  -- ② HOLD 卡红框（跟着左栏偏移）
  local hx = K.HOLD_X - 1 + (K.LEFT_DX or 0)
  local hy = K.HOLD_Y - 1
  V.placeGlow(view.holdWarn, hx, hy, K.HOLD_W + 2, K.HOLD_H + 2)
  V.showGlow(view.holdWarn, holdWarn)
  -- ③ 场地红框
  V.placeGlow(view.warnEdge, K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H)
  V.showGlow(view.warnEdge, fieldWarn)

  -- 对手场地：红框 + ❌（格子尺寸在触屏布局下会变小，统一用 BOT_CELL_CUR）
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  local bx = K.BOT_BOARD_X_CUR or (K.BOT_X + K.BOT_W - bc * 10)
  V.placeGlow(view.botWarn, bx, K.BOT_Y, bc * 10, bc * V.botVisRows())
  V.showGlow(view.botWarn, showBot and botRisk)
  local bused = 0
  for i = 1, 4 do
    local q = bpred and bpred.cells[i] or nil
    if q ~= nil then
      local x = bx + q.c * bc
      -- 同样允许画到对手面板上方（原版右场地的 ❌ 也画在画布溢出区）
      -- 完整档格子从 ROW0_Y 开始（盘面顶到第0行之间还有半格）；旧 20 行紧凑档从 K.BOT_Y 开始。
      local y = math.max(0, V.botRow0Y() + (q.r - BUF) * bc)
      bused = V.placeCross(view.botCross, bused, bc, x, y)
    end
  end
  for i = bused + 1, #(view.botCross or {}) do
    local ctl = view.botCross[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
end

-- 攻击条：每波 = 行数 × 格高，从场地底边往上堆；只在这些模式显示
function V.syncAtkBar()
  if view.atkWave == nil then return end
  local show = Bot.on or soloBackfireMode() or soloNukeMode() or netMelee
    or (V.net ~= nil and V.net.lobby == true)
  local waves, alphas = {}, {}
  if show then
    for i = 1, #playerAtk do waves[#waves + 1] = playerAtk[i]; alphas[#alphas + 1] = 217 end
    local tail = (playerGarbagePending or 0) + (backfirePending or 0)
    if tail > 0 then waves[#waves + 1] = tail; alphas[#alphas + 1] = 217 end
    -- 混战规则（PPS 控速）：500ms 待生效的攻击画在最后、半透明（engine.js drawAtkBar alphas）
    if ppsAtkStagedMode() or netMelee then
      for i = 1, #playerAtkStaged do
        waves[#waves + 1] = playerAtkStaged[i].rows
        alphas[#alphas + 1] = 110
      end
    end
  end
  local sig = table.concat(waves, ",") .. "#" .. table.concat(alphas, ",") .. (show and "|1" or "|0")
  if view.atkSig == sig then return end
  view.atkSig = sig
  if view.atkBg ~= nil then
    pcall(function() view.atkBg:SetVisible(show) end)
  end
  local bottom = K.BOARD_Y + K.BOARD_H
  local cum = 0
  for i = 1, #view.atkWave do
    local ctl = view.atkWave[i]
    local rows = waves[i]
    if ctl ~= nil then
      if rows ~= nil and rows > 0 then
        local yTop = bottom - (cum + rows) * K.CELL
        local yBot = bottom - cum * K.CELL
        V.place(ctl, K.ATK_X, yTop + 1, K.ATK_W, math.max(2, yBot - yTop - 1))
        pcall(function()
          ctl.imageColor = V.col((i % 2 == 1) and "ff5c7a" or "ff965a", alphas[i] or 217)
          ctl:SetVisible(true)
        end)
        cum = cum + rows
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
end

-- 对手顶部超屏两行（矩阵 BUF-2 / BUF-1）：与玩家侧一样，允许画到场地顶上方。
-- 行 BUF-2 画在 row0 - 2c（完整一格），行 BUF-1 画在 row0 - c（跨过场地顶边的那一格）。
function V.syncBotOverflow(P)
  if view.botOverCells == nil then return end
  local upHex, midHex = {}, {}
  if P ~= nil and P.board ~= nil then
    local rowUp = P.board[BUF - 1]   -- 矩阵行 BUF-2
    local rowMid = P.board[BUF]      -- 矩阵行 BUF-1（场地顶上的半格缓冲 + 第0行上方半格）
    for cc = 0, 9 do
      local cu = rowUp and rowUp[cc + 1]
      if cu ~= nil and cu ~= 0 then upHex[cc + 1] = COLOR_HEX[cu.t] or COLOR_HEX.G end
      local cm = rowMid and rowMid[cc + 1]
      if cm ~= nil and cm ~= 0 then midHex[cc + 1] = COLOR_HEX[cm.t] or COLOR_HEX.G end
    end
    if P.cur ~= nil then
      local hx = COLOR_HEX[P.cur.type] or COLOR_HEX.G
      for _, p in ipairs(occupied(P.cur.type, P.cur.rot, P.cur.x, P.cur.y)) do
        local cc, r = p[1], p[2]
        if cc >= 0 and cc < 10 then
          if r == BUF - 2 then upHex[cc + 1] = hx
          elseif r == BUF - 1 then midHex[cc + 1] = hx end
        end
      end
    end
  end
  local dead = (P ~= nil and P.alive == false)
  local alpha = dead and 105 or 255
  local function upd(idx, hex)
    local k = (hex or "-") .. (dead and "~" or "")
    if view.botOverKey[idx] ~= k then
      view.botOverKey[idx] = k
      local ctl = view.botOverCells[idx]
      if ctl ~= nil then
        if hex == nil then
          pcall(function() ctl:SetVisible(false) end)
        else
          pcall(function() ctl.imageColor = V.col(hex, alpha); ctl:SetVisible(true) end)
        end
      end
    end
  end
  for cc = 0, 9 do
    upd(cc + 1, upHex[cc + 1])
    upd(10 + cc + 1, midHex[cc + 1])
  end
end

-- 每帧把对手棋盘画到小面板上（只改变化的格子）。P 可以是 BOT 场地 Bot，
-- 也可以是联机 1v1 里由对手快照拼出来的 V.net.panel（同一块面板复用一套绘制）。
function V.syncPanelFrom(P)
  if P == nil or view.botCells == nil or V.ui.botShown ~= true then return end
  local curSet = {}
  if P.cur then
    for _, p in ipairs(occupied(P.cur.type, P.cur.rot, P.cur.x, P.cur.y)) do
      if p[2] >= BUF and p[2] < TOT and p[1] >= 0 and p[1] < 10 then
        curSet[(p[2] - BUF) * 10 + p[1] + 1] = true
      end
    end
  end
  local clearSet = {}
  if P.clearing then
    local ph = math.floor((P.clearAcc or 0) / 55) % 3
    local fh = (ph == 0) and "FFFFFF" or ((ph == 1) and "D6F2FF" or "7FA6C8")
    for _, r in ipairs(P.clearing) do
      local rr = r - BUF
      if rr >= 0 and rr < 20 then clearSet[rr] = fh end
    end
  end
  for r = 0, 19 do
    local row = P.board and P.board[r + BUF + 1]
    local flash = clearSet[r]
    for c = 0, 9 do
      local i = r * 10 + c + 1
      local hex = nil
      if flash then
        hex = flash
      else
        local cell = row and row[c + 1]
        if cell ~= 0 and cell ~= nil then hex = COLOR_HEX[cell.t] or COLOR_HEX.G end
        if curSet[i] then hex = COLOR_HEX[P.cur.type] end
      end
      local k = hex or "-"
      if view.botKey[i] ~= k then
        view.botKey[i] = k
        local ctl = view.botCells[i]
        if ctl ~= nil then
          if hex == nil then
            pcall(function() ctl:SetVisible(false) end)
          else
            pcall(function()
              ctl.imageColor = V.col(hex)
              ctl:SetVisible(true)
            end)
          end
        end
      end
    end
  end
  V.syncBotOverflow(P)
  -- 对手的攻击条：atkQueue（打过去的，还没吃）+ pending（已吃下待抬）
  if view.botAtkWave ~= nil then
    local aq = P.atkQueue or {}
    local waves = {}
    for i = 1, #aq do waves[#waves + 1] = aq[i] end
    if (P.pending or 0) > 0 then waves[#waves + 1] = P.pending end
    local stagedFrom
    if (ppsAtkStagedMode() or netMelee) and P.staged ~= nil then
      stagedFrom = #waves + 1
      for i = 1, #P.staged do waves[#waves + 1] = P.staged[i].rows end
    end
    -- 透明度取决于 stagedFrom：同样的行数从 staged 变成 active 时也要重画，否则透明度不更新
    local sig = table.concat(waves, ",") .. "#" .. tostring(stagedFrom or 0)
    if view.botAtkKey.sig ~= sig then
      view.botAtkKey.sig = sig
      local bottom = K.BOT_Y + (K.BOT_CELL_CUR or K.BOT_CELL) * V.botVisRows()
      local cum = 0
      for i = 1, #view.botAtkWave do
        local ctl = view.botAtkWave[i]
        local rows = waves[i]
        if ctl ~= nil then
          if rows ~= nil and rows > 0 then
            local bc = K.BOT_CELL_CUR or K.BOT_CELL
            local yTop = bottom - (cum + rows) * bc
            local yBot = bottom - cum * bc
            V.place(ctl, K.BOT_ATK_X_CUR or K.BOT_ATK_X, yTop + 1,
              K.BOT_ATK_W_CUR or K.BOT_ATK_W, math.max(2, yBot - yTop - 1))
            pcall(function()
              ctl.imageColor = V.col((i % 2 == 1) and "ff5c7a" or "ff965a",
                (stagedFrom ~= nil and i >= stagedFrom) and 110 or 217)
              ctl:SetVisible(true)
            end)
            cum = cum + rows
          else
            pcall(function() ctl:SetVisible(false) end)
          end
        end
      end
    end
  end
  -- 对手不计分（原版 BOT 统计里就没有 score：要算对得连软降/硬降的分数一起算）；
  -- 联机对手的快照带 score 字段，就顺带显示出来。
  local info = string.format("落块 %d · 消行 %d", P.pieces or 0, P.lines or 0)
  if P.score ~= nil then info = info .. string.format(" · 得分 %d", P.score) end
  if view.botInfoText ~= info then
    view.botInfoText = info
    V.setText(view.botInfo, info, "2ee6f6")
  end
  if V.drawBotMini ~= nil then V.drawBotMini(P) end
end

function V.syncBotPanel()
  if not Bot.on then return end
  V.syncPanelFrom(Bot)
end

view.refresh = function()
  if not view.ready then return end

  local wantHex, wantAlpha, wantPiece = {}, {}, {}
  local ghostDraw = {}
  for rr = 0, 19 do
    local row = board[rr + BUF + 1]
    if row then
      for cc = 0, 9 do
        local cell = row[cc + 1]
        if cell ~= 0 and cell ~= nil then
          local i = rr * 10 + cc + 1
          wantHex[i] = COLOR_HEX[cell.t] or COLOR_HEX.G
          wantAlpha[i] = 255
          wantPiece[i] = cell.id or 0
        end
      end
    end
  end

  -- 消行闪光：等待清行的这段时间把待消的行整行闪烁（不然看起来像卡住）
  if clearing ~= nil and #clearing > 0 then
    local ph = math.floor((clearAcc or 0) / 55) % 3
    local fh = (ph == 0) and "FFFFFF" or ((ph == 1) and "D6F2FF" or "7FA6C8")
    for _, r in ipairs(clearing) do
      local rr = r - BUF
      if rr >= 0 and rr < 20 then
        for cc = 0, 9 do
          local i = rr * 10 + cc + 1
          wantHex[i] = fh
          wantAlpha[i] = 255
          wantPiece[i] = -3
        end
      end
    end
  end

  if cur then
    if tune.ghost then
      local gy = ghostY()
      if gy and gy ~= cur.y then
        for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, gy)) do
          local cc, r = p[1], p[2]
          if r >= BUF and r < TOT and cc >= 0 and cc < 10 then
            local i = (r - BUF) * 10 + cc + 1
            if wantHex[i] == nil then
              wantHex[i] = COLOR_HEX[cur.type]
              wantAlpha[i] = K.GHOST_ALPHA
              wantPiece[i] = -1
            end
          end
        end
      end
    end
    for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
      local cc, r = p[1], p[2]
      if r >= BUF and r < TOT and cc >= 0 and cc < 10 then
        local i = (r - BUF) * 10 + cc + 1
        wantHex[i] = COLOR_HEX[cur.type]
        wantAlpha[i] = 255
        wantPiece[i] = -2
      end
    end
    -- 真正显示出来的幽灵格（没被当前块 / 棋盘盖住）；稍后给它们画 1px 描边
    for i = 1, 200 do
      if wantPiece[i] == -1 then
        ghostDraw[#ghostDraw + 1] = { math.floor((i - 1) / 10), (i - 1) % 10 }
      end
    end
  end

  -- 描边皮肤：先摆底层描边方块，再按外露边裁上层纯色格（写颜色之前调用）
  V.syncOutline(wantHex, wantAlpha, wantPiece)

  for i = 1, 200 do
    local ctl = view.cells[i]
    if ctl then
      local hex = wantHex[i]
      if hex == nil then
        if view.cellShown[i] then
          pcall(function() ctl:SetVisible(false) end)
          view.cellShown[i] = false
        end
      else
        if not view.cellShown[i] then
          pcall(function() ctl:SetVisible(true) end)
          view.cellShown[i] = true
        end
        local key = hex .. ":" .. tostring(wantAlpha[i])
        if view.cellKey[i] ~= key then
          view.cellKey[i] = key
          pcall(function() ctl.imageColor = V.col(hex, wantAlpha[i]) end)
        end
      end
    end
  end

  -- 顶部溢出两行（矩阵 BUF-2 / BUF-1）
  do
    local upHex, upA, midHex, midA = {}, {}, {}, {}
    for rr = BUF - 2, BUF - 1 do
      local row = board[rr + 1]
      for cc = 0, 9 do
        local cell = row and row[cc + 1]
        if cell ~= 0 and cell ~= nil then
          local hx = COLOR_HEX[cell.t] or COLOR_HEX.G
          if rr == BUF - 1 then midHex[cc + 1] = hx; midA[cc + 1] = 255
          else upHex[cc + 1] = hx; upA[cc + 1] = 255 end
        end
      end
    end
    if cur then
      local function mark(list, alpha, onlyIfEmpty)
        for _, p in ipairs(list) do
          local cc, r = p[1], p[2]
          if (r == BUF - 2 or r == BUF - 1) and cc >= 0 and cc < 10 then
            local hx = COLOR_HEX[cur.type]
            if r == BUF - 1 then
              if not onlyIfEmpty or midHex[cc + 1] == nil then midHex[cc + 1] = hx; midA[cc + 1] = alpha end
            else
              if not onlyIfEmpty or upHex[cc + 1] == nil then upHex[cc + 1] = hx; upA[cc + 1] = alpha end
            end
          end
        end
      end
      if tune.ghost then
        local gy = ghostY()
        if gy and gy ~= cur.y then mark(occupied(cur.type, cur.rot, cur.x, gy), K.GHOST_ALPHA, true) end
      end
      mark(occupied(cur.type, cur.rot, cur.x, cur.y), 255, false)
    end
    -- 超屏两行的幽灵也纳入 1px 描边（只收真正留下 8% 填充的格子）
    for cc = 1, 10 do
      if upHex[cc] ~= nil and upA[cc] == K.GHOST_ALPHA then
        ghostDraw[#ghostDraw + 1] = { -2, cc - 1 }
      end
      if midHex[cc] ~= nil and midA[cc] == K.GHOST_ALPHA then
        ghostDraw[#ghostDraw + 1] = { -1, cc - 1 }
      end
    end
    for cc = 1, 10 do
      local hx, a = midHex[cc], midA[cc]
      local c1, c2 = view.cellInHalf[cc], view.cellUpHalf[cc]
      local key = tostring(hx) .. ":" .. tostring(a)
      if view.midKey[cc] ~= key then
        view.midKey[cc] = key
        for _, ctl in ipairs({ c1, c2 }) do
          if ctl then
            if hx == nil then
              pcall(function() ctl:SetVisible(false) end)
            else
              pcall(function()
                ctl.imageColor = V.col(hx, a)
                ctl:SetVisible(true)
              end)
            end
          end
        end
      end
      local hx2, a2 = upHex[cc], upA[cc]
      local c3 = view.cellUp[cc]
      local key2 = tostring(hx2) .. ":" .. tostring(a2)
      if view.upKey[cc] ~= key2 then
        view.upKey[cc] = key2
        if c3 then
          if hx2 == nil then
            pcall(function() c3:SetVisible(false) end)
          else
            pcall(function()
              c3.imageColor = V.col(hx2, a2)
              c3:SetVisible(true)
            end)
          end
        end
      end
    end
  end

  -- 幽灵块：8% 填充已写进格 / 溢出格；这里补上独立的 1px 50% 内描边
  V.syncGhostEdges(ghostDraw)

  -- HOLD
  local holdKey = tostring(holdType) .. (canHold and "1" or "0")
  if view.lastHold ~= holdKey then
    view.lastHold = holdKey
    V.renderMini(view.miniHold, holdType, K.HOLD_CX + (K.LEFT_DX or 0), K.HOLD_CY,
      K.HOLD_CANVAS_W, K.HOLD_CANVAS_H,
      canHold and 255 or 89, 1)
  end

  -- NEXT + 7-bag 分隔线
  local parts = {}
  for i = 1, 5 do parts[i] = tostring(queue[i]) end
  local nextKey = table.concat(parts, ",") ..
    "|" .. tostring(queueEnd[1]) .. tostring(queueEnd[2]) .. tostring(queueEnd[3]) .. tostring(queueEnd[4])
  if view.lastNext ~= nextKey then
    view.lastNext = nextKey
    for slot = 1, 5 do
    V.renderMini(V.miniSlice(view.miniNext, slot), queue[slot],
      K.NEXT_CX, K.NEXT_CY + (slot - 1) * K.SLOT_PITCH, K.NEXT_CANVAS_W, K.CELL * 2, 255, slot + 1)
    end
    for i = 1, 4 do
      local line = view.bagLine[i]
      if line then
        local on = queueEnd[i] and true or false
        pcall(function() line:SetVisible(on) end)
      end
    end
  end

  -- 消行信息：规则层在「消了行 / T-Spin」时重建 lastClearInfo（含 seq），这里按 seq 变化重新计时常显
  local ci = lastClearInfo
  local ciKey = "nil"
  if ci ~= nil then
    ciKey = table.concat({ tostring(ci.seq), tostring(ci.rows), tostring(ci.spin),
      tostring(ci.mini), tostring(ci.kind), tostring(ci.piece), tostring(ci.combo), tostring(ci.b2bChain),
      tostring(ci.perfect) }, "|")
  end
  if ciKey ~= view.lastClearKey then
    view.lastClearKey = ciKey
    if ci ~= nil then view.clearT = 0 end
    view.clearInfo = ci
  end

  -- HUD 7 行
  -- 重力文案（engine.js gravityText）：无限规则（练习/反噬/核弹/1v1）直接显示 0G；
  -- 否则 1G 以上用 G、19 级起由 20G 封顶统一显示 20G，不到 1G 才写 ms/格。
  local speedText
  do
    if V.net ~= nil and V.net.lobby then
      speedText = "1000ms/格"        -- 大厅预览：实际对局是混战 1G（不是 0G）
    elseif endlessRules() then
      speedText = "0G"
    else
      local ms = speedMs()
      local g = 16.6667 / ms
      if g >= 20 then
        speedText = "20G"
      elseif g >= 1 then
        speedText = string.format("%.2fG", g)
      else
        speedText = string.format("%dms/格", math.floor(ms + 0.5))
      end
    end
  end
  local secs = math.floor(playMs / 1000)
  local timeText
  if secs >= 3600 then
    timeText = string.format("%d:%02d:%02d", secs // 3600, (secs % 3600) // 60, secs % 60)
  else
    timeText = string.format("%d:%02d", secs // 60, secs % 60)
  end
  local pps = (playMs > 500) and (pieces / (playMs / 1000)) or 0
  -- 模式文案（engine.js:3858 同口径）
  local modeText
  if tune.mode == "master" then modeText = "大师"
  elseif tune.mode == "practice" then modeText = "练习"
  elseif tune.mode == "nuke" then modeText = "核弹练习"
  elseif tune.mode == "backfire" then
    modeText = garbageTrainMode() and ("垃圾训练 波" .. tostring(gtWaves or 0)) or "反噬练习"
  elseif tune.mode == "versus" then
    if netMelee or (V.net ~= nil and V.net.lobby) then
      modeText = V.netIsMelee() and "联机混战" or "联机 1v1"
    else
      modeText = "人机对战"
    end
  else modeText = "马拉松" end
  local lvDisp = (tune.mode == "master") and ("M" .. tostring(math.max(10, level - 10))) or tostring(level)
  local vals = {
    modeText, tostring(score), tostring(lines), lvDisp, speedText,
    string.format("%.2f", pps), timeText,
    -- 胜场：本关内「玩完一局」的次数（结算永远是胜利，胜场只在游戏内区分玩家）
    tostring(V.ui.wins or 0),
  }
  for i = 1, #view.hudVal do
    if view.hudCache[i] ~= vals[i] then
      view.hudCache[i] = vals[i]
      V.setText(view.hudVal[i], vals[i])
    end
  end
end

-- 一局结束：本地遮罩 + **只记录胜场**（V.settleRecord；真正的结算要玩家按「结算并结束」）
-- 胜场：本关内「玩完一局」就 +1（不管谁先顶出），结算永远按胜利 →
-- 想区分玩家就看这个数（结算信号第 6 个参数）
view.setOver = function(isOver)
  view.over = isOver and true or false
  if isOver then
    -- 联机 1v1：自己顶出 → 发 BF_Atk(0, "O|token") 通知对手，本局判负（由 V.netOnSelfOut 处理）
    if netMelee and V.net.inMatch then
      V.netOnSelfOut()
      return
    end
    V.ui.wins = (V.ui.wins or 0) + 1
    -- 人机对战：对手（BOT）胜场 = 玩家这一局被顶出的次数；自己的胜场 = 完成局数 - BOT 胜场。
    if V.botKind ~= nil and vsResult == "lose" then
      view.botLosses = (view.botLosses or 0) + 1
    end
    V.settleRecord()           -- 只记录胜场，不结束关卡（结算要玩家手动点按钮）
  else
    -- 新一局（reset 会调 setOver(false)）→ 允许再记录 / 再结算一次
    V.ui.recordedSeq, V.ui.settleReq = nil, nil
  end
end

view.tick = function(dt)
  if not view.ready then return end
  -- 顶栏菜单/设置/暂停三按钮：对局进行中（含倒计时/暂停）在方块图层之后，方块超屏时盖住它们；
  -- 对局结束或离开对局后恢复置顶（仍保留各自的热区顺序）。
  local topBehind = (V.ui ~= nil and V.ui.screen == "playing" and not over)
  if view.topButtonsBehind ~= topBehind then
    view.topButtonsBehind = topBehind
    V.setHudButtonsBehind(topBehind)
  end
  -- 多人对战（含大厅/准备/对局）隐藏顶栏「暂停」文字+底色+热区；返回单人/BOT/菜单后恢复。
  local multiUi = (V.net.lobby or netMelee or V.net.inMatch) and true or false
  if view.pauseButtonHidden ~= multiUi then
    view.pauseButtonHidden = multiUi
    V.setTopPauseVisible(not multiUi)
  end
  -- 联机 1v1：准备握手计时 / 快照发送 / 受击来源闪烁（不改规则层）
  if V.netTick ~= nil then V.netTick(dt) end
  -- 事件音（侦测状态变化，不改规则层）
  if view.sfxPieces ~= pieces then
    if view.sfxPieces ~= nil and pieces > view.sfxPieces then V.sfx("lock") end
    view.sfxPieces = pieces
  end
  if view.sfxLevel ~= level then
    if view.sfxLevel ~= nil and level > view.sfxLevel then V.sfx("level") end
    view.sfxLevel = level
  end
  if lastClearInfo ~= nil and lastClearInfo.seq ~= view.sfxClearSeq then
    view.sfxClearSeq = lastClearInfo.seq
    local ci = lastClearInfo
    if ci.n > 0 then                       -- Spin 空转（0 行）不播音效
      -- Mini Spin Double/Triple：有配置专用资产 ID 就优先播；否则与其它困难线一样落到 clearB2B 兜底。
      local miniKey = (ci.spin and ci.mini) and ((ci.n >= 3 and "miniTriple") or (ci.n == 2 and "miniDouble") or nil) or nil
      if miniKey ~= nil and (K.SFX[miniKey] or 0) > 0 then
        V.sfx(miniKey)
      elseif ci.hard then
        V.sfx("clearB2B")                  -- 可续 B2B 的消行
        if ci.chain then V.sfx("clearB2B2") end   -- 已在 B2B 链中，叠加 40047
      else
        V.sfx("clear")                     -- 普通消行：只播 40062
      end
    end
  end
  if garbageRaiseCount ~= nil and view.sfxGarbage ~= garbageRaiseCount then
    view.sfxGarbage = garbageRaiseCount
    if garbageRaiseCount > 0 then V.sfx("garbage") end
  end
  if over and not view.sfxOver then
    view.sfxOver = true
    V.sfx("over")
  elseif not over then
    view.sfxOver = false
  end   -- 大师/高阶锁定延迟随等级收紧
  local d = dt or 0

  if clearing ~= nil then view.refresh() end   -- 消行闪光需要逐帧刷新

  -- 消行卡：常显 1.0s + 淡出 2.0s（engine.js CLEAR_HOLD_MS / CLEAR_FADE_MS 同值）
  view.clearT = (view.clearT or 99) + d
  local a = 0
  if view.clearT < 1.0 then a = 255
  elseif view.clearT < 3.0 then a = math.floor(255 * (1 - (view.clearT - 1.0) / 2.0)) end
  local ci = view.clearInfo or {}
  -- Spin 栏（engine.js spinDisplayText / spinColorOf）：`(MINI) {方块类型}-SPIN`，
  -- 颜色跟随造成本次 Spin 的实际方块（T-Spin 与其 Mini 都是 T 紫 c05cff；通用 Mini Spin 取 L/O/I… 本块色）。
  -- 普通消行 / 无 Spin 时 spinTx 为空且颜色回退默认（文字不可见，不残留上一次的方块色）。
  local spinTx = ""
  if a > 0 and ci.spin then spinTx = spinDisplayText(ci) end
  local spinHex = (a > 0 and ci.spin and spinColorOf(ci) ~= "") and spinColorOf(ci) or "ff6fb5"
  local wordTx = ""
  if a > 0 and ci.rows and ci.rows > 0 then
    wordTx = CLEAR_WORD[ci.rows] or (ci.rows .. " LINES")
  end
  local comboNum = ""
  if a > 0 and ci.combo and ci.combo > 0 then comboNum = tostring(ci.combo) .. " COMBO" end
  -- B2B 常驻行：只要当前 B2B 链还在就一直显示「B2B ×N」，不参与淡出
  local b2bTx = ""
  if b2bShown and (b2bChainShown or 0) >= 1 then b2bTx = "B2B ×" .. b2bChainShown end
  -- 内容变化也要立刻刷新（连续消行时 alpha 一直是 255，只比 alpha 会漏更新）
  local contentKey = spinTx .. "|" .. spinHex .. "|" .. wordTx .. "|" .. comboNum .. "|" .. b2bTx
  if view.clearA ~= a or view.clearKey ~= contentKey then
    view.clearA = a
    view.clearKey = contentKey
    V.setText(view.tSpin, spinTx, spinHex, a)
    V.setText(view.tWord, wordTx, "e8ecff", a)
    V.setText(view.tB2B, b2bTx, "ffd23f", 255)
    V.setText(view.tCombo, comboNum, "e8ecff", a)
  end

  -- 全消演出：每次「全消」重新计时；1.3s 常显 + 0.5s 淡出（engine.js:showAllClear）
  local ciAc = lastClearInfo
  if ciAc == nil then
    view.acSeq = nil
  elseif ciAc.seq ~= view.acSeq then
    view.acSeq = ciAc.seq
    if ciAc.perfect then view.acT = 0 end
  end
  local acA = 0
  if view.acT ~= nil then
    view.acT = view.acT + d
    if view.acT < 1.3 then
      acA = 255
    elseif view.acT < 1.8 then
      acA = math.floor(255 * (1 - (view.acT - 1.3) / 0.5))
    else
      view.acT = nil
      acA = 0
    end
  end
  if view.acAlpha ~= acA then
    view.acAlpha = acA
    if view.acA then pcall(function() view.acA.fontColor = V.col("ffffff", acA) end) end
    if view.acB then pcall(function() view.acB.fontColor = V.col("ffffff", acA) end) end
  end

  -- 重开待确认提示（自动在 2 秒后消失，与确认窗口一致）
  if V.ui.restartHint ~= nil and V.ui.restartHint > 0 then
    V.ui.restartHint = V.ui.restartHint - (dt or 0)
  end

  -- 重开待确认提示（2 秒后自动消失，与确认窗口一致）
  local showHint = (V.ui.restartHint ~= nil and V.ui.restartHint > 0
                    and not countdownActive and not over)
  if view.hintOn ~= showHint then
    view.hintOn = showHint
    local hc = view.hintCtl or {}
    for i = 1, #hc do
      local c = hc[i]
      if c ~= nil then pcall(function() c:SetVisible(showHint) end) end
    end
    if showHint then
      V.layoutRestartHint()
      V.raiseRestartHint()
    end
  end
  -- 菜单上的临时提示（例如 BOT 还没装配）
  if V.ui.tip ~= nil and V.ui.tip > 0 then
    V.ui.tip = V.ui.tip - d
    if V.ui.tip <= 0 and V.ui.menuTip ~= nil then V.setText(V.ui.menuTip, "") end
  end
  -- 撤销 / 重做的短暂反馈
  if view.actionTipT ~= nil and view.actionTipT > 0 then
    view.actionTipT = view.actionTipT - d
    if view.actionTipT <= 0 and view.actionTipCtl ~= nil then
      V.setText(view.actionTipCtl, "", "2ee6f6", 0)
    end
  end
  -- 设置页「导出默认」的结果（8 秒后清掉，方便截图）
  if V.ui.tipExport ~= nil and V.ui.tipExport > 0 then
    V.ui.tipExport = V.ui.tipExport - d
    if V.ui.tipExport <= 0 and V.ui.exportTx ~= nil then V.setText(V.ui.exportTx, "") end
  end
  -- 对手场地
  if Bot.on then V.syncBotPanel()
  elseif netMelee or (V.net ~= nil and V.net.lobby) then V.syncNetPanel() end
  if V.syncNetWins ~= nil then V.syncNetWins() end
  if V.syncNetCenter ~= nil then V.syncNetCenter() end
  V.syncAtkBar()
  V.syncGarbagePreview()
  V.syncBlockWarn()
  V.syncOverlay()
end

-- ============================================================ 15. 遮罩（暂停 / 结算 / 倒计时）
-- 对齐原版 #overlay：贴在**场地矩形**上（不是全屏），背景 rgba(6,8,18,.78)；
-- 标题 26px / 字距 3、正文 13px 暗色居中、主按钮强调色渐变；倒计时模式背景透明、
-- 标题 56px 强调色、正文隐藏。暂停正文里的暂停键一律用「按键提示」控件显示。
V.BEST = { marathon = 0, master = 0 }   -- 本会话内最高分（局内存档到位后再持久化）
V.gameSeq = 0

function V.fmtTime(ms)
  local secs = math.floor((ms or 0) / 1000)
  if secs >= 3600 then
    return string.format("%d:%02d:%02d", secs // 3600, (secs % 3600) // 60, secs % 60)
  end
  return string.format("%d:%02d", secs // 60, secs % 60)
end

function V.buildOverlay()
  local BX, BY, BW, BH = K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H
  local O = {}
  V.ui.ovCtl = O
  O.bg = V.RECT(BX, BY, BW, BH, "060812", 199)
  O.title = V.TEXT(BX, BY + BH * 0.34, BW, 52, "", 26, "e8ecff", "Middle")
  -- 正文要多行：宽度留足（结算那行长分数 + 多个中文标签约 350px）
  O.text = V.TEXT(BX + 8, BY + BH * 0.34 + 52, BW - 16, 150, "", 13, "8f9ac4", "Middle")
  -- 暂停正文：「按 [暂停键] 继续」居中一行，按键提示用控件
  local rowY = BY + BH * 0.34 + 56
  -- 文字框宽度不要小于 ~60：真机上过窄的框（22）会把整行判成放不下而不渲染
  local w1, w2, w3, gap = 64, 58, 64, 10
  local total = w1 + gap + w2 + gap + w3
  local x = BX + (BW - total) / 2
  O.pressPre = V.TEXT(x, rowY, w1, 44, "按", 16, "8f9ac4", "Left")
  O.pressKey = V.kh(nil, x + w1 + gap, rowY, w2, 44, "CraftspersonKey18")
  O.pressPost = V.TEXT(x + w1 + gap + w2 + gap, rowY, w3, 44, "继续", 16, "8f9ac4", "Left")
  -- 两个按钮：[继续 / 再来一局] + [结算并结束]
  -- 主按钮：强调色渐变（上 #2ee6f6 / 下 #1b9ecb）+ 深色文字
  local bw, bh, gap2 = 140, 46, 22
  local bx, by = BX + (BW - (bw * 2 + gap2)) / 2, BY + BH * 0.63
  -- 主按钮：更亮的纯色（用户 2026-12-14：不要上下双色渐变）
  O.btnA = V.RECT(bx, by, bw, bh, "2ee6f6")
  O.btnTx = V.TEXT(bx, by, bw, bh, "", 18, "04121b", "Middle")
  O.btnHot = V.hot(bx, by, bw, bh, function() V.overlayAction() end)
  -- 次按钮：深色底 + 强调色文字 → 手动结算（服务端「结算关卡」，会结束整局）
  local sx = bx + bw + gap2
  -- 次按钮：纯色底（用户 2026-12-14：不要双色渐变），和顶栏「菜单/设置/暂停」同一套
  -- 文字放同一个框里居中，不要再加 y 偏移（之前 +5 导致文字没居中）
  O.sBtnA = V.RECT(sx, by, bw, bh, "1b2245")
  O.sBtnTx = V.TEXT(sx, by, bw, bh, "结算并结束", 15, "e8ecff", "Middle")
  O.sBtnHot = V.hot(sx, by, bw, bh, function() V.overlaySecondary() end)
  O.all = { O.bg, O.title, O.text, O.pressPre, O.pressKey, O.pressPost,
            O.btnA, O.btnTx, O.btnHot,
            O.sBtnA, O.sBtnTx, O.sBtnHot }
  for i = 1, #O.all do
    if O.all[i] ~= nil then pcall(function() O.all[i]:SetVisible(false) end) end
  end
end

function V.overlayAction()
  if over then
    if netMelee or V.net.inMatch then
      -- 联机对局结束：不能本地「再来一局」（会和对手不同步）→ 回联机大厅（场地 + 场中准备按钮）
      V.netReturnToLobby()
      return
    end
    V.startGame()
  elseif paused then
    paused = false
    V.clearHeld()
  elseif V.net.lobby then
    -- 联机大厅：场地中间的「准备 / 取消准备」按钮
    V.netStartReady()
  end
end

-- 遮罩次按钮：联机大厅里是「返回菜单」，其余仍是「结算并结束」
function V.overlaySecondary()
  if V.net.lobby then
    V.netLeaveLobby()
    return
  end
  V.settleNow()
end

-- 暂停 / 继续：清空按住状态，避免恢复后「自己往左走」「软降卡住」（engine.js:clearInputState）
function V.clearHeld()
  for _, k in ipairs({ "L", "R" }) do
    local st = held[k]
    st.down, st.t, st.next = false, 0, 0
    st.blocked, st.charged, st.pending, st.tap = false, false, false, false
    st.dcd, st.dcdT = 0, 0
  end
  held.active, held.soft = nil, false
  if preClear then preClear() end
  if phys ~= nil then phys.cw, phys.ccw, phys.hold = false, false, false end
end

function V.togglePause()
  if countdownActive or not running or over then return end
  if netMelee then
    -- 联机 1v1 不能本地暂停：对手不会停，暂停等于单方面冻结自己的场地
    print("NET 联机对局中不能暂停")
    return
  end
  paused = not paused
  if paused then V.clearHeld() end
  print("PAUSE " .. tostring(paused))
end

-- 手机端联机大厅：场地中间的「准备 / 返回菜单」按钮和标题/正文都要放大（原来在手机上只有 ~93×31px）
function V.layoutOverlayForMode(mode)
  local O = V.ui.ovCtl
  if O == nil then return end
  local big = (mode == "lobby" and V.ui.touchDevice == true)
  if V.ui.ovBig == big then return end
  V.ui.ovBig = big
  local BX, BY, BW, BH = K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H
  if O.bg ~= nil then V.place(O.bg, BX, BY, BW, BH) end
  local bw, bh, gap, by, fMain, fSub, fTxt
  if big then
    bw, bh, gap, by = 220, 72, 20, BY + BH * 0.58
    fMain, fSub, fTxt = 32, 28, 26
  else
    bw, bh, gap, by = 140, 46, 22, BY + BH * 0.63
    fMain, fSub, fTxt = 18, 15, 13
  end
  local bx = BX + (BW - (bw * 2 + gap)) / 2
  local sx = bx + bw + gap
  V.place(O.btnA, bx, by, bw, bh)
  if O.btnTx ~= nil then
    pcall(function() O.btnTx.fontSize = V.fs(fMain) end)
    V.place(O.btnTx, bx, by, bw, bh)
  end
  V.place(O.btnHot, bx, by, bw, bh)
  V.place(O.sBtnA, sx, by, bw, bh)
  if O.sBtnTx ~= nil then
    pcall(function() O.sBtnTx.fontSize = V.fs(fSub) end)
    V.place(O.sBtnTx, sx, by, bw, bh)
  end
  V.place(O.sBtnHot, sx, by, bw, bh)
  if O.text ~= nil then
    pcall(function() O.text.fontSize = V.fs(fTxt) end)
    V.place(O.text, BX + 8, BY + BH * 0.34 + 52, BW - 16, 150)
  end
end

-- 每帧同步遮罩状态；内容只在 key 变化时重写（避免每帧写文本）
function V.syncOverlay()
  local O = V.ui.ovCtl
  if O == nil then return end
  local mode = nil
  if over then mode = "over"
  elseif paused then mode = "pause"
  elseif countdownActive then mode = "countdown"
  elseif V.net.lobby then mode = "lobby" end
  local key = tostring(mode)
  if mode == "countdown" then
    key = key .. ":" .. tostring(countdownN) .. ":" .. tostring(countdownLabel)
  elseif mode == "over" then
    local opp = (netMelee and V.net.opponent ~= nil) and V.net.peers[V.net.opponent] or nil
    key = table.concat({ key, tostring(V.gameSeq), tostring(score), tostring(lines),
      tostring(level), tostring(pieces), tostring(tspins), tostring(netMelee),
      tostring(V.net.ended), tostring(V.net.result), tostring(V.net.place),
      tostring(opp and opp.pieces or -1), tostring(opp and opp.lines or -1),
      tostring(opp and opp.score or -1) }, ":")
  elseif mode == "lobby" then
    key = table.concat({ key, tostring(V.net.readySent), tostring(V.net.tooMany),
      tostring(V.net.startAt ~= nil), tostring(V.ui.wins or 0),
      tostring(V.net.mode), tostring(#(V.net.order or {})),
      tostring(V.net.panel and V.net.panel.wins or 0),
      tostring(V.net.last and V.net.last.result or ""),
      tostring(V.net.last and V.net.last.place or ""),
      tostring(V.netReadyPeers()) }, ":")
  end
  if key == V.ovKey then return end
  V.ovKey = key
  V.layoutOverlayForMode(mode)

  local function vis(c, v) if c ~= nil then pcall(function() c:SetVisible(v) end) end end
  local on = (mode ~= nil)
  local isCd = (mode == "countdown")
  local isPause = (mode == "pause")
  vis(O.bg, on and not isCd)
  vis(O.title, on)
  vis(O.text, on and not isPause and not isCd)
  vis(O.pressPre, isPause)
  vis(O.pressKey, isPause)
  vis(O.pressPost, isPause)
  vis(O.btnA, on and not isCd)
  vis(O.btnTx, on and not isCd)
  vis(O.btnHot, on and not isCd)
  vis(O.sBtnA, on and not isCd)
  vis(O.sBtnTx, on and not isCd)
  vis(O.sBtnHot, on and not isCd)
  if not on then return end

  local BX, BY, BW, BH = K.BOARD_X, K.BOARD_Y, K.BOARD_W, K.BOARD_H
  if isCd then
    -- 倒计时：场地正中一个大数字（56px / 强调色），正文隐藏
    -- 先改字号再摆位：V.place 会按当前字号补足文本框高度
    if O.title ~= nil then pcall(function() O.title.fontSize = V.fs(56) end) end
    V.place(O.title, BX, BY + BH / 2 - 30, BW, 96)
    V.setText(O.title, tostring(countdownN), "2ee6f6")
    return
  end
  if O.title ~= nil then pcall(function() O.title.fontSize = V.fs(26) end) end
  V.place(O.title, BX, BY + BH * 0.34, BW, 52)
  if isPause then
    V.setText(O.title, "已暂停", "e8ecff")
    local code = V.codeForAct("pause")
    if code ~= nil and O.pressKey ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
      pcall(function() O.pressKey.keyboardKeyCode = Enum.KeyboardKeyCode[code] end)
    end
    V.setText(O.btnTx, "继续")
    V.setText(O.sBtnTx, "结算并结束")
    return
  end
  if mode == "lobby" then
    -- 联机大厅：场地已显示，遮罩只在场地中间给「准备 / 取消准备」和「返回菜单」
    local myReady = V.net.readySent and true or false
    local readyN = V.netReadyPeers() or 0
    local peerReady = readyN > 0
    local melee = V.netIsMelee()
    local title, tcol, tfs, th = melee and "联机混战" or "联机 1v1", "e8ecff", 26, 60
    if V.net.last ~= nil then
      tfs, th = 48, 84
      if V.net.last.win then title = "胜利"; tcol = "ffd23f"
      else title = "第" .. tostring(math.floor(tonumber(V.net.last.place) or 2)) .. "名" end
    end
    if V.ui.ovBig then tfs, th = 48, 84 end   -- 手机端大厅标题也放大（原来 26 号 → 手机只有 17px）
    if O.title ~= nil then pcall(function() O.title.fontSize = V.fs(tfs) end) end
    V.place(O.title, BX, BY + BH * 0.28, BW, th)
    V.setText(O.title, title, tcol)
    local txt
    if melee then
      local want = V.netWantPeers()
      local total = want ~= nil and (want + 1) or math.max(3, #(V.net.order or {}) + 1)
      if V.net.tooMany then txt = "准备人数超过本局人数 · 请多余玩家取消准备"
      elseif V.net.startAt ~= nil then txt = "全员已准备 · 即将开始…"
      elseif myReady then
        txt = string.format("已准备 · 等待其他玩家（%d/%d 人已准备）…", readyN + 1, total)
      elseif peerReady then
        txt = string.format("已有 %d 名玩家准备 · 点下方「准备」，全员准备后开局", readyN)
      else
        txt = "点下方「准备」；3~8 名玩家全部准备后倒计时开局"
      end
    else
      if V.net.tooMany then txt = "超过 2 名玩家已准备 · 1v1 仅支持两人"
      elseif V.net.startAt ~= nil then txt = "双方已准备 · 即将开始…"
      elseif myReady then txt = "已准备 · 等待对手准备…"
      elseif peerReady then txt = "对手已准备 · 点下方「准备」开局"
      else txt = "点下方「准备」；双方都准备后倒计时开局" end
    end
    if V.ui.ovBig and not myReady and not peerReady and not V.net.tooMany and V.net.startAt == nil then
      txt = "点下方「准备」\n双方都准备后倒计时开局"   -- 手机大字号时手动换行，避免「开局」两字单独掉到第二行
    end
    -- 自己的名字+胜场在场地下方字幕；场地中间只留操作提示 / 上局排名大标题
    V.setText(O.text, txt, "8f9ac4")
    V.setText(O.btnTx, V.net.readySent and "取消准备" or "准备")
    V.setText(O.sBtnTx, "返回菜单")
    return
  end
  -- 结算（只有马拉松 / 大师计入本会话最高分，engine.js:1964-1973 同口径）
  local lvTxt = (tune.mode == "master") and ("M" .. tostring(math.max(10, level - 10))) or tostring(level)
  local pps = (playMs > 500) and (pieces / (playMs / 1000)) or 0
  local ranked = (tune.mode == "marathon" or tune.mode == "master")
  local record = false
  if ranked then
    local bestKey = (tune.mode == "master") and "master" or "marathon"
    local bestNow = V.BEST[bestKey] or 0
    record = score > bestNow
    if record then V.BEST[bestKey] = score end
  end
  V.setText(O.title, "本局结束", "e8ecff")
  local body = string.format("得分 %d · 消行 %d · 等级 %s\nT-Spin %d 次 · 落块 %d\n用时 %s · PPS %.2f",
    score, lines, lvTxt, tspins, pieces, V.fmtTime(playMs), pps)
  if record then body = body .. "\n★ 本会话新纪录" end
  if not ranked then body = body .. "\n（本模式不计入记录）" end
  if netMelee and V.net.inMatch then
    -- 联机 1v1 结算：胜负 + 双方快照数据；按钮回大厅重新准备（不能本地直接再开一局）
    local win = (V.net.result == "win")
    local opp = V.net.peers[V.net.opponent] or {}
    V.setText(O.title, win and "你赢了" or "你被顶出", win and "2ee6f6" or "e8ecff")
    body = string.format("联机 1v1 · 第 %d 名\n你：得分 %d · 消行 %d · 落块 %d\n对手：得分 %d · 消行 %d · 落块 %d\n%s",
      V.net.place or (win and 1 or 2), score, lines, pieces,
      math.floor(tonumber(opp.score) or 0), math.floor(tonumber(opp.lines) or 0),
      math.floor(tonumber(opp.pieces) or 0),
      win and "对手被顶出" or "你的场地被顶出")
    body = body .. "\n（本局成绩不会保存）"
    V.setText(O.text, body, "8f9ac4")
    V.setText(O.btnTx, "返回联机大厅")
    V.setText(O.sBtnTx, "结算并结束")
    return
  end
  if vsResult ~= nil then
    -- 人机对战：胜负 + 双方数据（engine.js finishVersus）
    V.setText(O.title, (vsResult == "win") and "你赢了" or "你输了", "e8ecff")
    body = string.format("你：得分 %d · 消行 %d · 落块 %d\n对手：落块 %d · 消行 %d\n%s",
      score, lines, pieces, Bot.pieces, Bot.lines,
      (vsResult == "win") and "对手被顶出" or "你的场地被顶出")
  end
  -- 现在没有玩家级持久化：必须在玩家最可能误以为成绩被保存的地方说清楚
  body = body .. "\n（本局成绩不会保存）"
  V.setText(O.text, body, "8f9ac4")
  V.setText(O.btnTx, "再来一局")
  V.setText(O.sBtnTx, "结算并结束")
end

-- ============================================================ 10. input
K.BINDS = {
  { down = "KeyboardCraftspersonKey38Down", up = "KeyboardCraftspersonKey38Up", act = "left" },
  { down = "KeyboardMoveLeftKeyDown", up = "KeyboardMoveLeftKeyUp", act = "left" },
  { down = "KeyboardCraftspersonKey39Down", up = "KeyboardCraftspersonKey39Up", act = "right" },
  { down = "KeyboardMoveRightKeyDown", up = "KeyboardMoveRightKeyUp", act = "right" },
  { down = "KeyboardCraftspersonKey37Down", up = "KeyboardCraftspersonKey37Up", act = "soft" },
  { down = "KeyboardMoveBackwardKeyDown", up = "KeyboardMoveBackwardKeyUp", act = "soft" },
  { down = "KeyboardCraftspersonKey36Down", act = "cw" },
  { down = "KeyboardCraftspersonKey12Down", act = "cw" },
  { down = "KeyboardDropKeyDown", act = "ccw" },
  { down = "KeyboardCraftspersonKey13Down", act = "flip" },
  { down = "KeyboardJumpKeyDown", act = "hard" },
  { down = "KeyboardInteractKeyDown", act = "hold" },
  { down = "KeyboardCraftspersonKey18Down", act = "pause" },
}

-- ============================================================ 13. 主菜单 & 设置
V.ui = { screen = "menu", sel = 1, row = 1, mode = "marathon", lockSlider = 500, preset = 1 }
V.MODES = {
  { id = "marathon", name = "马拉松模式", desc = "标准重力曲线，随消行升级" },
  { id = "master", name = "大师模式", desc = "全程 20G，从 M10 开始" },
  { id = "practice", name = "练习模式", desc = "0G 不自动锁定 · 可撤销重做" },
  { id = "backfire", name = "反噬练习", desc = "打出的攻击回到自己场上" },
  { id = "nuke", name = "核弹练习", desc = "攻击直接变成自己的垃圾" },
  { id = "garbage", name = "垃圾训练", desc = "固定波次垃圾 · 无高度上限" },
  { id = "bot_quad", name = "人机对战（困难）", desc = "DeepSeek-Quad · 稳定四消" },
  { id = "bot_hydrogen", name = "人机对战（地狱）", desc = "Hydrogen-TSpin · 强挖垃圾" },
  { id = "online", name = "联机对战（1v1）", desc = "与另一名玩家实时对战 · 先顶出对手获胜" },
  { id = "melee_online", name = "联机混战（3~8 人）", desc = "3~8 人实时乱斗 · 最后存活者获胜" },
}
-- 联机 1v1 / 3~8 人混战状态机（协议 / 逻辑见文件末尾「16. 联机」一节）
-- mode="duel"：单挑（唯一对手）；mode="melee"：3~8 人混战（N-1 面板 + 随机目标 + 淘汰名次）。
V.net = {
  clock = 0, peers = {}, readySent = false, startAt = nil, lastReadyAt = nil,
  inMatch = false, ended = false, result = nil, opponent = nil, selfOut = false,
  snapSeq = 0, lastSnapAt = nil, panel = nil, srcFlash = 0, tooMany = false,
  lobby = false, viewPeer = nil,   -- lobby=已进入场地准备（未开局）；viewPeer=大厅面板显示的对手 token
  last = nil,                      -- 上一局结果摘要（对局结束自动回大厅时显示；进新局/离开大厅清空）
  mode = "duel", order = {}, place = nil, lastTarget = nil, meleeActive = false,
}
function V.netIsMelee() return V.net ~= nil and V.net.mode == "melee" end
function V.netIsOnlineDef(def)
  return def ~= nil and (def.id == "online" or def.id == "melee_online")
end
V.FRAME_MS = 1000 / 60
V.ROWS = {
  { key = "das", label = "DAS 首次重复", minf = 0, maxf = 18 },
  { key = "arr", label = "ARR 横移间隔", minf = 0, maxf = 6 },
  { key = "sdf", label = "软降间隔", minf = 0, maxf = 6 },
  -- 锁定延迟 / 移动重置上限：按用户要求不再给玩家调（固定用默认值，随规则/等级变化）
  { key = "dcd", label = "跨块接续延迟", minf = 0, maxf = 12 },
  { key = "spawnWait", label = "出块间隔", minf = 0, maxf = 18 },
  { key = "clearWait", label = "消行延迟", minf = 0, maxf = 30 },
  { key = "ghost", label = "幽灵落点", bool = true },
  { key = "hardGuardMs", label = "防误硬降窗口", minf = 0, maxf = 12 },
  { key = "garbagePreview", label = "垃圾行抬升预览", bool = true },
  { key = "blockWarn", label = "方块阻挡预警", bool = true },
  { key = "preRotate", label = "预旋转", opts = { "关闭", "点击", "按住" } },
  { key = "preHold", label = "预暂存", opts = { "关闭", "点击", "按住" } },
  { key = "outline", label = "方块描边", bool = true },
  -- All-Mini 全旋判定（engine.js tune.allMini，默认关）：T 三角优先，不成立后再看四向不可动
  { key = "allMini", label = "All-Mini 全旋判定", bool = true },
  { key = "garbageOutline", label = "垃圾行描边", opts = { "无", "每格", "每波", "每行" },
    values = { "none", "cell", "wave", "row" } },
  { key = "bfCap", label = "反噬上限", count = true, min = 8, max = 20, unit = "行" },
  -- 实机像素基准：手动告诉脚本「这台设备的物理渲染宽度」，切换后立即重建界面并重新吸附；
  -- "auto" = 关闭（按逻辑画布整数像素吸附）。本局有效，跨局可用 K.SAVED_TUNE.physRes 固化。
  { key = "physRes", label = "实机像素分辨率", rebuild = true,
    opts = { "关闭", "1280×720", "1600×900", "1920×1080", "2560×1440", "3440×1440", "3840×2160" },
    values = { "auto", "1280", "1600", "1920", "2560", "3440", "3840" } },
}

-- 键位预设（顺序对齐 V.KEYMAP：left/right/soft/cw/ccw/flip/hard/hold）
-- 顺序对齐 V.KEYMAP：左移/右移/逆时针旋转/顺时针旋转/180°旋转/软降/硬降/暂存
V.PRESETS = {
  { name = "左手移动",
    map = {
      { "MoveLeftKey" },                                    -- 左移 A
      { "MoveRightKey" },                                   -- 右移 D
      { "CraftspersonKey19", "CraftspersonKey38" },         -- 逆时针 J / ←
      { "CraftspersonKey20", "CraftspersonKey39" },         -- 顺时针 K / →
      { "CraftspersonKey16", "CraftspersonKey36" },         -- 180 I / ↑
      { "MoveBackwardKey" },                                -- 软降 S
      { "JumpKey", "MoveForwardKey" },                      -- 硬降 空格 / W
      { "CraftspersonKey21", "SprintKey" },                 -- 暂存 L / Shift
      { "CharacterSkill3Key" },                             -- 重开 R
    } },
  { name = "右手移动",
    map = {
      { "CraftspersonKey38", "CraftspersonKey19" },         -- 左移 ← / J
      { "CraftspersonKey39", "CraftspersonKey21" },         -- 右移 → / L
      { "MoveLeftKey" },                                    -- 逆时针 A
      { "MoveBackwardKey" },                                -- 顺时针 S
      { "CharacterSkill2Key" },                             -- 180 Q
      { "CraftspersonKey37", "CraftspersonKey20" },         -- 软降 ↓ / K
      { "JumpKey", "CraftspersonKey36" },                   -- 硬降 空格 / ↑
      { "MoveRightKey" },                                   -- 暂存 D
      { "CharacterSkill3Key" },                             -- 重开 R
    } },
  { name = "作者专用",
    map = {
      { "CraftspersonKey19" },                              -- 左移 J
      { "CraftspersonKey21" },                              -- 右移 L
      { "MoveLeftKey" },                                    -- 逆时针 A
      { "MoveBackwardKey" },                                -- 顺时针 S
      { "InteractKey" },                                    -- 180 F
      { "CraftspersonKey20" },                              -- 软降 K
      { "JumpKey" },                                        -- 硬降 空格
      { "MoveRightKey" },                                   -- 暂存 D
      { "CharacterSkill1Key" },                              -- 重开 E（技能1）
    } },
}

-- 键位页每个键格的取值与可见性统一在这里算；顺带控制「鼠标右键可由左Shift触发」说明行
function V.syncKeyHints()
  if V.ui.keyHint == nil then return end
  local on = (V.ui.screen == "keys")
  local usesRightClick = false
  for _, k in ipairs(V.KEYMAP) do
    for bi = 1, #k.binds do
      if k.binds[bi] == "SprintKey" then usesRightClick = true end
    end
  end
  if V.ui.shiftNote ~= nil then
    pcall(function() V.ui.shiftNote:SetVisible(on and usesRightClick) end)
  end
  for i, k in ipairs(V.KEYMAP) do
    local row = V.ui.keyHint[i]
    if row ~= nil then
      for slot = 1, 2 do
        local c = row[slot]
        if c ~= nil then
          local code = k.binds[slot]
          local has = (code ~= nil and Enum.KeyboardKeyCode[code] ~= nil)
          pcall(function()
            if has then c.keyboardKeyCode = Enum.KeyboardKeyCode[code] end
            c:SetVisible(on and has)
          end)
        end
      end
    end
  end
end

function V.applyPreset(idx)
  local p = V.PRESETS[idx]
  if p == nil then return end
  V.ui.preset = idx
  for i, k in ipairs(V.KEYMAP) do
    local want = p.map[i]
    if want ~= nil then
      k.binds = {}
      for j = 1, #want do k.binds[j] = want[j] end
      -- 按键提示的取值/可见性统一交给 V.syncKeyHints()
    end
  end
  V.ui.bindMode = "menu"
  V.menuBind()
  V.syncTopHints()
  V.layoutTopHints()
  V.syncKeyHints()
  if V.ui.presetTx then pcall(function() V.ui.presetTx.text = "预设：" .. p.name end) end
  print("PRESET " .. p.name)
  V.saveSettings()
end

-- 每个动作可绑 1~2 个键（binds）；cands 是手动换键时 binds[1] 的候选池
V.KEYMAP = {
  -- 候选列表规则：
  --   ① 第 1 个是默认值；
  --   ② **必须**包含三个预设里该动作可能用到的所有键（否则玩家切了预设后
  --      在键位页轮换就找不回来）—— 由 layout_test 的「候选覆盖预设」用例守着；
  --   ③ 除用户明确指定的键之外不要自行添加。
  { act = "left",  label = "左移",        binds = { "MoveLeftKey" },
    cands = { "MoveLeftKey", "CraftspersonKey38", "CraftspersonKey19" } },
  { act = "right", label = "右移",        binds = { "MoveRightKey" },
    cands = { "MoveRightKey", "CraftspersonKey39", "CraftspersonKey21" } },
  { act = "ccw",   label = "逆时针旋转",  binds = { "CraftspersonKey19" },
    cands = { "CraftspersonKey19", "CraftspersonKey12", "CraftspersonKey38", "MoveLeftKey" } },
  { act = "cw",    label = "顺时针旋转",  binds = { "CraftspersonKey20" },
    cands = { "CraftspersonKey20", "DropKey", "CraftspersonKey36", "CraftspersonKey39",
              "MoveBackwardKey" } },
  { act = "flip",  label = "180°旋转",    binds = { "CraftspersonKey16" },
    cands = { "CraftspersonKey16", "MoveLeftKey", "CraftspersonKey36", "CharacterSkill2Key",
              "CraftspersonKey15", "InteractKey" } },
  { act = "soft",  label = "软降",        binds = { "MoveBackwardKey" },
    cands = { "MoveBackwardKey", "CraftspersonKey37", "CraftspersonKey20" } },
  { act = "hard",  label = "硬降",        binds = { "JumpKey" },
    cands = { "JumpKey", "MoveForwardKey", "CraftspersonKey36" } },
  { act = "hold",  label = "暂存",        binds = { "CraftspersonKey21" },
    cands = { "CraftspersonKey21", "CraftspersonKey22", "SprintKey", "MoveRightKey",
              "CraftspersonKey41" } },
  { act = "restart", label = "重开",      binds = { "CharacterSkill3Key" },
    -- 注：千星键位枚举里**没有 F1~F4**（只有 F5~F10），所以用 F5 顶替
    cands = { "CharacterSkill3Key", "CharacterSkill1Key", "CraftspersonKey23" } },
  -- 撤销 / 重做只在练习模式生效（原版是 Ctrl+Z / Ctrl+Y，千星没有组合键 → 用单键）
  { act = "undo",  label = "撤销",        binds = { "CraftspersonKey12" },
    cands = { "CraftspersonKey12", "CraftspersonKey42" } },   -- Z / Backspace
  { act = "redo",  label = "重做",        binds = { "CraftspersonKey13" },
    cands = { "CraftspersonKey13" } },
}

-- ============================================================ 暂存键：C（装备）
-- 千星奇域 7.3（2026-12-16）起，键鼠快捷键选项新增「B-背包」「C-装备」「M-地图」。
-- 以前 C 被系统「装备」占用，Lua 只能给暂存绑其他键；更新后改用 C（装备）对应的枚举。
-- 真机已确认实际枚举名：Enum.KeyboardKeyCode.EquipmentKey；直接使用，不再遍历候选/扫描枚举。
function V.findEquipHoldKey()
  local kc = Enum ~= nil and Enum.KeyboardKeyCode or nil
  if kc ~= nil and kc.EquipmentKey ~= nil then return "EquipmentKey" end
  return nil
end

-- 只把暂存可选按键列表里的 V（CraftspersonKey22）原位换成 C（装备）。
-- 不改默认暂存绑定、不改三套预设的暂存键（L+冲刺键 / D / D），也不动其他动作。
-- 找不到新枚举（旧模拟器）时整段不改，候选列表保留原样。
function V.applyEquipHoldKey()
  local ck = V.findEquipHoldKey()
  if ck == nil then
    V.HOLD_C_KEY = nil
    print("KEY 暂存：当前枚举无 C（装备）键（旧版/旧模拟器）→ 候选列表保留原样")
    return false
  end
  V.HOLD_C_KEY = ck
  local hk = V.KEYMAP[8]
  if hk ~= nil and hk.act == "hold" then
    local cands = {}
    local replaced = false
    for _, c in ipairs(hk.cands or {}) do
      if c == "CraftspersonKey22" then
        if not replaced then
          cands[#cands + 1] = ck
          replaced = true
        end
      else
        cands[#cands + 1] = c
      end
    end
    hk.cands = cands
  end
  print("KEY 暂存候选：V → C（装备）枚举 " .. tostring(ck) .. "（默认与三套预设均未改）")
  return true
end

function V.hot(x, y, w, h, fn)
  local ok, c = pcall(game.InstantiateClientUIControl, K.CURSOR_PREFAB, K.root)
  if not ok or c == nil then return nil end
  local l, t, r, b = V.snapRect(x, y, w, h)
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    c:SetSizeDelta(r - l, b - t)
    c.raycastTarget = true
    c:SetActive(true)
    c:SetVisible(true)
    c:AddCursorEventListener(Enum.CursorEventType.CursorClick, fn)
  end)
  return c
end

-- ---------------------------------------------------------------- 触屏按钮（移动端横屏）
-- 一个按钮 = 图标 + 文字 + 按/抬监听；按下调 V.doAction(act)、抬起调 V.endAction(act)，
-- 与键盘**完全同一条路径**（所以 DAS/ARR、锁定重置、预输入、防误硬降都自动一致）。
-- 触屏按钮**必须是正方形**（用户 2026-12-14 要求）：w = h、crossW = crossH。
-- 2026-12-16 手机反馈「按钮太小」：网格 150→190、十字键 120→140，文字 18→28。
-- 触屏时对手面板缩到 cell 22（底边 536、数据/胜场到 596），按钮块顶 608/658 不压字。
V.TOUCH_BTN = { w = 190, h = 190, gap = 14, crossW = 140, crossH = 140, crossGap = 12 }
V.ui = V.ui or {}

function V.buildTouch()
  local B = V.TOUCH_BTN
  V.ui.touch = {}
  local list = V.ui.touch
  local acts = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold" }
  for _, act in ipairs(acts) do
    local bg = V.RECT(0, 0, B.w, B.h, "1b2245", 200, false)
    local tx = V.TEXT(0, 0, B.w, B.h, V.TOUCH_LABEL[act] or act, 28, "e8ecff", "Middle")
    local hit = nil
    local ok, c = pcall(game.InstantiateClientUIControl, K.CURSOR_PREFAB, K.root)
    if ok and c ~= nil then
      hit = c
      pcall(function()
        c:SetPivot(0.5, 0.5)
        c:SetAnchorMin(0.5, 0.5)
        c:SetAnchorMax(0.5, 0.5)
        c.raycastTarget = true
        c:SetActive(true)
        c:SetVisible(false)
        c:AddCursorEventListener(Enum.CursorEventType.CursorDown, function()
          if not V.ui.touchOn then return end
          pcall(function() bg.imageColor = V.col("2ee6f6", 200) end)
          V.doAction(act)
        end)
        c:AddCursorEventListener(Enum.CursorEventType.CursorUp, function()
          if not V.ui.touchOn then return end
          pcall(function() bg.imageColor = V.col("1b2245", 200) end)
          V.endAction(act)
        end)
      end)
    end
    list[act] = { bg = bg, tx = tx, hit = hit }
  end
end

-- 预设 → 「格子→动作」映射（编辑与摆放都用这个）
function V.touchCellMap(idx)
  local L = V.TOUCH_LAYOUTS[idx or V.ui.touchLayout or 1]
  if L == nil then return nil end
  local out = { L = {}, R = {}, cols = L.cross and 3 or 2, rows = L.cross and 3 or 2,
                cross = L.cross and true or false }
  for act, cell in pairs(L.L) do out.L[cell[1] .. "," .. cell[2]] = act end
  for act, cell in pairs(L.R) do out.R[cell[1] .. "," .. cell[2]] = act end
  return out
end

-- 当前生效的映射：玩家自定义过就用自定义，否则用预设
function V.touchActive()
  if V.ui.touchCustom ~= nil then return V.ui.touchCustom end
  return V.touchCellMap(V.ui.touchLayout or 1)
end

function V.applyTouchPreset(idx)
  V.ui.touchLayout = idx
  V.ui.touchCustom = nil
  V.layoutTouch(idx)
end

-- 运行时触屏按钮的几何：**预览页必须用同一份**，否则「设置里看到的」和「手上按到的」不一致
function V.touchGeo(map)
  local B = V.TOUCH_BTN
  local cross = map ~= nil and map.cross == true
  local bw = cross and B.crossW or B.w
  local bh = cross and B.crossH or B.h
  local gap = cross and B.crossGap or B.gap
  local cols = map and map.cols or 2
  local rows = map and map.rows or 2
  local blockW = cols * bw + (cols - 1) * gap
  local blockH = rows * bh + (rows - 1) * gap
  local marginX, marginBottom = 56, 28
  local topY = K.DESIGN_H - marginBottom - blockH
  return {
    bw = bw, bh = bh, gap = gap, cols = cols, rows = rows,
    blockW = blockW, blockH = blockH, topY = topY,
    leftX = marginX, rightX = K.DESIGN_W - marginX - blockW,
    bottom = K.DESIGN_H - marginBottom,
  }
end

-- 把当前映射的按钮摆好（设计坐标 1920×1080；左右各一块贴角，避开棋盘）
function V.layoutTouch(idx)
  local M = V.touchActive()
  if M == nil or V.ui.touch == nil then return end
  local g = V.touchGeo(M)
  local bw, bh, gap = g.bw, g.bh, g.gap
  local leftX, rightX, topY = g.leftX, g.rightX, g.topY
  -- 先全部藏起来
  for _, it in pairs(V.ui.touch) do
    pcall(function() it.bg:SetVisible(false) end)
    pcall(function() it.tx:SetVisible(false) end)
    if it.hit ~= nil then pcall(function() it.hit:SetVisible(false) end) end
  end
  local function place(block, x0)
    for cell, act in pairs(block) do
      local it = V.ui.touch[act]
      if it ~= nil then
        local cc, rr = cell:match("(%d+),(%d+)")
        cc, rr = tonumber(cc), tonumber(rr)
        local x = x0 + cc * (bw + gap)
        local y = topY + rr * (bh + gap)
        V.place(it.bg, x, y, bw, bh)
        V.place(it.tx, x, y, bw, bh)
        pcall(function() it.tx.text = V.TOUCH_LABEL[act] or act end)
        if it.hit ~= nil then
          local l, t, r, b = V.snapRect(x, y, bw, bh)
          pcall(function()
            it.hit:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
            it.hit:SetSizeDelta(r - l, b - t)
          end)
        end
        if V.ui.touchOn then
          pcall(function() it.bg:SetVisible(true) end)
          pcall(function() it.tx:SetVisible(true) end)
          if it.hit ~= nil then pcall(function() it.hit:SetVisible(true) end) end
        end
      end
    end
  end
  place(M.L, leftX)
  place(M.R, rightX)
end

function V.showTouch(on)
  V.ui.touchOn = on and true or false
  V.layoutTouch(V.ui.touchLayout)
  -- 触屏时右下角要放按钮：对手面板缩到 K.TOUCH_BOT_CELL（宽屏 18 / 普通 22），整体右对齐。
  -- 电脑端不走这里（电脑的 1v1 完整/紧凑档由 V.showDuelLayout 管理），否则切屏会把六列布局冲掉。
  if V.ui.touchDevice and V.layoutBotPanel ~= nil then
    V.layoutBotPanel(on and (K.TOUCH_BOT_CELL or 22) or K.BOT_CELL)
  end
end

-- 对手 mini HOLD / NEXT：只在电脑端完整布局显示，触屏紧凑布局隐藏
function V.showBotMini(on)
  local list = view.botMiniCtl
  if list == nil then return end
  local show = (on and K.BOT_MINI_ON) and true or false
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then pcall(function() c:SetVisible(show) end) end
  end
end

function V.drawBotMini(P)
  if not K.BOT_MINI_ON or view.botHoldCells == nil then return end
  local q = P.queue or {}
  local parts = {}
  for i = 1, 5 do parts[i] = tostring(q[i] or "-") end
  local key = tostring(P.holdType or "-") .. "|" .. table.concat(parts, ",")
  if view.botMiniKey == key then return end
  view.botMiniKey = key
  for i = 1, #view.botHoldCells do
    pcall(function() view.botHoldCells[i]:SetVisible(false) end)
  end
  for i = 1, #view.botNextCells do
    pcall(function() view.botNextCells[i]:SetVisible(false) end)
  end
  -- 电脑端 1v1 完整档：和玩家 HOLD / NEXT 卡片同尺寸（小格 = 棋盘格 48），
  -- 触屏紧凑档仍用旧的小 HOLD/NEXT（K.BOT_MINI_*；实际在触屏下整组隐藏）。
  local full = (K.BOT_FULL_UI == true)
  local c, boxW, boxH, y0, holdX, nextX, pitch
  if full then
    c = K.CELL
    boxW, boxH = K.HOLD_CANVAS_W, K.CELL * 2
    y0 = K.CONTENT_TOP + K.PANEL_PAD_TOP
    holdX = K.BOT_FULL_HOLD_X + (K.SIDE_W - boxW) / 2
    nextX = K.BOT_FULL_NEXT_X + (K.SIDE_W - K.NEXT_CANVAS_W) / 2
    boxW = K.HOLD_CANVAS_W
    pitch = K.SLOT_PITCH
  else
    c = K.BOT_MINI_CELL
    boxW, boxH = K.BOT_MINI_W, K.BOT_MINI_H
    y0 = K.BOT_Y + 30
    holdX = K.BOT_MINI_HOLD_X or K.BOT_X
    nextX = K.BOT_MINI_NEXT_X or (K.BOT_X + 340)
    pitch = K.BOT_MINI_PITCH
  end
  local function draw(list, base, ptype, x, y, bw, bh)
    if ptype == nil then return end
    local st = SHAPES[ptype] and SHAPES[ptype][0]
    if st == nil then return end
    local minr, maxr, minc, maxc = 99, -99, 99, -99
    for _, p in ipairs(st.cells) do
      if p[1] < minr then minr = p[1] end
      if p[1] > maxr then maxr = p[1] end
      if p[2] < minc then minc = p[2] end
      if p[2] > maxc then maxc = p[2] end
    end
    local pw, ph = (maxc - minc + 1) * c, (maxr - minr + 1) * c
    local ox, oy = x + (bw - pw) / 2, y + (bh - ph) / 2
    local hex = COLOR_HEX[ptype] or COLOR_HEX.G
    for _, p in ipairs(st.cells) do
      local idx = base + (p[1] - minr) * 4 + (p[2] - minc) + 1
      local ctl = list[idx]
      if ctl ~= nil then
        V.place(ctl, ox + (p[2] - minc) * c, oy + (p[1] - minr) * c, c, c)
        pcall(function() ctl.imageColor = V.col(hex); ctl:SetVisible(true) end)
      end
    end
  end
  draw(view.botHoldCells, 0, P.holdType, holdX, y0, boxW, boxH)
  for slot = 1, 5 do
    draw(view.botNextCells, (slot - 1) * 8, q[slot],
      nextX, y0 + (slot - 1) * pitch, boxW, boxH)
  end
end

-- ============================================================ 15c. 电脑端 1v1 单挑完整布局
-- 对照网页版原版 1v1（人机 / 联机共用）：
--   [自己的 HOLD][自己的棋盘][自己的 NEXT][对手 HOLD][对手棋盘][对手 NEXT]
--   · 棋盘、HOLD、NEXT 全是与单人同尺寸的整卡（cell=K.CELL），不再把对手 HOLD/NEXT 塞进小框；
--   · 六列总宽 4*SIDE_W + 2*BOARD_W + 3*STAGE_GAP + 2*26 = 1896（1920 设计宽时左右各留 12）；
--   · 空间不足（或触屏按钮占位）时整组隐藏对手 HOLD 与 NEXT，只保留自己的场地与对手棋盘/攻击条；
--     绝不出现只显示其中一个的中间态。
function V.duelGridSpec(designW)
  designW = designW or K.DESIGN_W
  local need = 4 * K.SIDE_W + 2 * K.BOARD_W + 3 * K.STAGE_GAP + 2 * K.DUEL_GAP_HB
  local margin = 12
  local full = (designW >= need + margin * 2 - 0.001)
  return { tier = full and "full" or "compact", need = need, width = full and need or 0,
    origin = full and ((designW - need) / 2) or 0, margin = margin, designW = designW }
end

-- 紧凑档（触屏 18/22；或电脑端宽度不够时的降级）：只有对手棋盘 + 攻击条，HOLD/NEXT 同时隐藏。
-- K.BOT_X / K.BOT_W 用的是初始 400 宽面板基准（触屏时贴设计宽右侧）。
function V.layoutBotPanel(cell)
  if view.botCells == nil then return end
  K.BOT_FULL_UI = false
  K.BOT_MINI_ON = false
  -- 统一 20.5 行后紧凑面板比旧的 20 行高半格（cell18 时多9px）；整块上移2px给底部文字留出与触屏按钮的安全间距。
  K.BOT_Y = (K.BOT_Y_HOME or 96) - 2
  K.BOT_W = K.BOT_W_HOME or 400
  cell = cell or K.BOT_CELL
  local boardCell = cell
  K.BOT_H = boardCell * 20.5
  local boardX = K.BOT_X + K.BOT_W - boardCell * 10
  local atkX, atkW = boardX - 20, 14
  K.BOT_CELL_CUR = boardCell
  K.BOT_BOARD_X_CUR = boardX
  K.BOT_ATK_X_CUR = atkX
  K.BOT_ATK_W_CUR = atkW
  local row0 = K.BOT_Y + boardCell * 0.5
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = view.botCells[r * 10 + c + 1]
      if ctl ~= nil then V.place(ctl, boardX + c * boardCell, row0 + r * boardCell, boardCell, boardCell) end
    end
  end
  for k = 1, 20 do
    local ctl = view.botOverCells and view.botOverCells[k]
    if ctl ~= nil then
      local rr = (k <= 10) and -2 or -1
      V.place(ctl, boardX + ((k - 1) % 10) * boardCell, row0 + rr * boardCell, boardCell, boardCell)
      pcall(function() ctl:SetVisible(false) end)
    end
  end
  view.botOverKey = {}
  if view.botBgOuter ~= nil then
    V.place(view.botBgOuter, K.BOT_X - 6, K.BOT_Y - 38, K.BOT_W + 12, boardCell * 20.5 + 38 + 66)
  end
  if view.botBgInner ~= nil then
    V.place(view.botBgInner, K.BOT_X - 5, K.BOT_Y - 37, K.BOT_W + 10, boardCell * 20.5 + 38 + 64)
  end
  if view.botBoardBg ~= nil then
    V.place(view.botBoardBg, K.BOT_X, K.BOT_Y, K.BOT_W, K.BOT_H)
  end
  if view.botAtkBg ~= nil then V.place(view.botAtkBg, atkX, K.BOT_Y, atkW, boardCell * 20.5) end
  if view.botLabel ~= nil then V.place(view.botLabel, K.BOT_X, K.BOT_Y - 32, K.BOT_W, 26) end
  if view.botInfo ~= nil then V.place(view.botInfo, K.BOT_X, K.BOT_Y + boardCell * 20.5 + 10, K.BOT_W, 24) end
  if view.botWins ~= nil then V.place(view.botWins, K.BOT_X, K.BOT_Y + boardCell * 20.5 + 36, K.BOT_W, 24) end
  local bc = view.botFullBgCtl or {}
  for i = 1, #bc do
    local ctl = bc[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  if view.botMetaBg ~= nil then pcall(function() view.botMetaBg:SetVisible(false) end) end
  view.botMiniKey = nil
  if view.botAtkKey ~= nil then view.botAtkKey.sig = nil end
  V.showBotMini(false)
  -- botCenterBg / botCenter / botReady 的位置由 V.syncNetCenter 按当前 board 摆
end

function V.layoutDuelFull(spec)
  if view.botCells == nil then return end
  spec = spec or V.duelGridSpec(K.DESIGN_W)
  local gapHB = K.DUEL_GAP_HB
  local baseBoard = K.BOARD_X - (K.STAGE_SHIFT or 0)
  local baseCol = K.COL_X - (K.STAGE_SHIFT or 0)
  local ownBoardX = spec.origin + K.SIDE_W + gapHB
  local shift = ownBoardX - baseBoard
  local leftDx = baseBoard - baseCol - K.SIDE_W - gapHB
  K.LEFT_DX = leftDx
  V.shiftLeft(leftDx)
  -- 1v1 完整档：自己的攻击条也要避开 HOLD 的右边框；右缘距棋盘 5px
  K.OWN_ATK_OFFSET = (K.ATK_W or 16) + (K.DUEL_ATK_INSET or 5)
  V.applyStageShift(shift)
  V.syncOwnAtkX()
  -- K.BOARD_X 现在已是 ownBoardX；K.NEXT_X 自己 NEXT 左缘
  -- 顺序：自己的 NEXT → 对手 HOLD → 对手棋盘（前留攻击条）→ 对手 NEXT
  local bHoldX = K.NEXT_X + K.NEXT_W + K.STAGE_GAP
  local bx = bHoldX + K.SIDE_W + gapHB
  local bNextX = bx + K.BOARD_W + K.STAGE_GAP
  local by, cell = K.BOARD_Y, K.CELL
  local bw, bh = K.BOARD_W, K.BOARD_H
  local atkW = K.ATK_W or 16
  K.BOT_FULL_UI = true
  K.BOT_Y = by
  K.BOT_CELL_CUR = cell
  K.BOT_BOARD_X_CUR = bx
  K.BOT_ATK_X_CUR = bx - atkW - (K.DUEL_ATK_INSET or 5)
  K.BOT_ATK_W_CUR = atkW
  K.BOT_MINI_ON = true
  K.BOT_FULL_HOLD_X, K.BOT_FULL_NEXT_X = bHoldX, bNextX
  K.BOT_MINI_HOLD_X, K.BOT_MINI_NEXT_X = bHoldX, bNextX
  local row0 = by + cell * 0.5
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = view.botCells[r * 10 + c + 1]
      if ctl ~= nil then V.place(ctl, bx + c * cell, row0 + r * cell, cell, cell) end
    end
  end
  for k = 1, 20 do
    local ctl = view.botOverCells and view.botOverCells[k]
    if ctl ~= nil then
      local rr = (k <= 10) and -2 or -1
      V.place(ctl, bx + ((k - 1) % 10) * cell, row0 + rr * cell, cell, cell)
    end
  end
  -- 对手棋盘外框：outer 略大 2px（受击黄框也改它），inner/boardBg 与棋盘同大
  if view.botBgOuter ~= nil then V.place(view.botBgOuter, bx - 2, by - 2, bw + 4, bh + 4) end
  if view.botBgInner ~= nil then V.place(view.botBgInner, bx, by, bw, bh) end
  if view.botBoardBg ~= nil then V.place(view.botBoardBg, bx, by, bw, bh) end
  if view.botAtkBg ~= nil then V.place(view.botAtkBg, K.BOT_ATK_X_CUR, by, atkW, bh) end
  local top = K.CONTENT_TOP
  local hOuterX, hOuterW, hOuterH = bHoldX - 1, K.SIDE_W + 2, K.HOLD_H + 2
  if view.botHoldCardOuter ~= nil then V.place(view.botHoldCardOuter, hOuterX, top - 1, hOuterW, hOuterH) end
  if view.botHoldCardInner ~= nil then V.place(view.botHoldCardInner, bHoldX, top, K.SIDE_W, K.HOLD_H) end
  if view.botHoldLabel ~= nil then V.place(view.botHoldLabel, bHoldX + 10, top + 10, K.SIDE_W - 20, 15) end
  if view.botNextCardOuter ~= nil then V.place(view.botNextCardOuter, bNextX - 1, top - 1, K.SIDE_W + 2, K.NEXT_H + 2) end
  if view.botNextCardInner ~= nil then V.place(view.botNextCardInner, bNextX, top, K.SIDE_W, K.NEXT_H) end
  if view.botNextLabel ~= nil then V.place(view.botNextLabel, bNextX + 10, top + 10, K.SIDE_W - 20, 15) end
  -- 对手信息卡放在对手 NEXT 卡下方（对应原版 BOT 侧 NEXT 下方的 AI 卡）：名字 / 数据两行。
  -- 玩家名+胜场数按用户口径统一放在各自场地下方（与自己的 view.myWins 同高）。
  local my = top + K.NEXT_H + 8
  if view.botMetaBg ~= nil then V.place(view.botMetaBg, bNextX - 1, my, K.SIDE_W + 2, 88) end
  local tx = bNextX + 10
  local tw = K.SIDE_W - 20
  if view.botLabel ~= nil then V.place(view.botLabel, tx, my + 10, tw, 28) end
  if view.botInfo ~= nil then V.place(view.botInfo, tx, my + 44, tw, 28) end
  if view.botWins ~= nil then V.place(view.botWins, bx, by + bh + 1, bw, 26) end
  view.botMiniKey = nil
  if view.botAtkKey ~= nil then view.botAtkKey.sig = nil end
  view.duelGeom = { tier = "full", origin = spec.origin, need = spec.need,
    ownHoldX = spec.origin, ownBoardX = K.BOARD_X, ownNextX = K.NEXT_X,
    botHoldX = bHoldX, botBoardX = bx, botNextX = bNextX,
    boardY = by, boardW = bw, boardH = bh, cell = cell, atkW = atkW,
    botHoldW = K.SIDE_W, botHoldH = K.HOLD_H, botNextW = K.SIDE_W, botNextH = K.NEXT_H,
    botLabelX = tx, botLabelY = my + 10, right = bNextX + K.SIDE_W }
  V.showBotMini(V.ui.botShown)
end

function V.hideDuelFullVisual()
  local bc = view.botFullBgCtl or {}
  for i = 1, #bc do
    local ctl = bc[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end
  if view.botMetaBg ~= nil then pcall(function() view.botMetaBg:SetVisible(false) end) end
end

function V.hideDuelLayout()
  K.OWN_ATK_OFFSET = K.ATK_OFFSET or 26
  if view.duelActive then
    if (K.STAGE_SHIFT or 0) ~= 0 then V.applyStageShift(0) end
    K.LEFT_DX = 0
    V.shiftLeft(0)
    if V.syncOwnAtkX ~= nil then V.syncOwnAtkX() end
  end
  K.BOT_FULL_UI = false
  K.BOT_MINI_ON = false
  view.duelActive = false
  view.duelGeom = nil
  V.hideDuelFullVisual()
  V.showBotMini(false)
  if V.syncAtkBar ~= nil then V.syncAtkBar() end
end

-- 人机对战 / 联机 1v1（电脑端）：切到原版六列单挑布局；宽度不足或触屏自动整组隐藏对手 HOLD/NEXT。
function V.showDuelLayout(forceCompact)
  if view.meleeActive then V.hideMeleeLayout() end
  local spec = V.duelGridSpec(K.DESIGN_W)
  local touch = (V.ui.touchDevice == true)
  if touch or spec.tier ~= "full" or forceCompact == true then
    -- 紧凑档：自己的场地保持单人居中（触屏时）；对手只留棋盘 + 攻击条，HOLD/NEXT 都隐藏
    K.OWN_ATK_OFFSET = K.ATK_OFFSET or 26
    if view.duelActive then
      if (K.STAGE_SHIFT or 0) ~= 0 then V.applyStageShift(0) end
    end
    if V.syncOwnAtkX ~= nil then V.syncOwnAtkX() end
    K.LEFT_DX = -26
    V.shiftLeft(-26)
    K.BOT_FULL_UI = false
    local cell = touch and (K.TOUCH_BOT_CELL or 22) or K.BOT_CELL
    V.layoutBotPanel(cell)
    view.duelActive = true
    view.duelGeom = { tier = "compact", designW = K.DESIGN_W, need = spec.need,
      ownHoldX = K.HOLD_X + (K.LEFT_DX or 0), ownBoardX = K.BOARD_X, ownNextX = K.NEXT_X,
      botBoardX = K.BOT_BOARD_X_CUR, boardY = K.BOT_Y, boardW = K.BOT_CELL_CUR * 10,
      boardH = K.BOT_CELL_CUR * 20.5, cell = K.BOT_CELL_CUR, atkW = K.BOT_ATK_W_CUR }
    if V.syncAtkBar ~= nil then V.syncAtkBar() end
    return
  end
  V.layoutDuelFull(spec)
  view.duelActive = true
  if V.ui.botShown then V.showBotPanel(true) end
  if V.syncAtkBar ~= nil then V.syncAtkBar() end
end

-- ============================================================ 16. 联机混战（3~8 人）对手网格
-- 原版 melee.js layoutBots 的同口径移植（电脑端）：
--   * 自己的场地尺寸不变，整块主舞台靠左；其余 N-1 块场地排在右侧网格；
--   * 对手面板最多 2 行；列数在可行方案里选能让棋盘最大的那个；
--   * 优先完整档 HOLD | 攻击条 | 棋盘 | NEXT；完整档挤不下才整组隐藏 HOLD/NEXT（不会只藏一个），
--     退化档仍保留攻击条 + 棋盘；棋盘至少 4px，完整档要求棋盘 ≥12px（2026-12-16 用户口径：
--     显示不下时宁可同时隐藏 HOLD/NEXT，也要让棋盘清晰可见；8 人时 7 块完整面板会把棋盘压到 10px，
--     因此自动落到紧凑档，棋盘放大到 19px）。
-- 与网页版唯一的小差异：千星字号下限 16，名字行高取 28（网页是 16/10 号）。
V.MELEE_MAX = 7
K.MP_PAD, K.MP_GAP, K.MP_GRID_GAP, K.MP_NAME_H = 6, 4, 8, 28
K.MP_ATK_W, K.MP_MIN_FULL, K.MP_MIN_BOARD = 10, 12, 4
K.MP_VIS_ROWS = 20.5

function V.meleeGridSpec(gridW, gridH, n)
  n = math.max(1, math.min(V.MELEE_MAX, math.floor(tonumber(n) or 1)))
  local highest = K.MP_PAD * 2 + K.MP_NAME_H + K.MP_GAP
  local bestFull, bestBoard = nil, nil
  for cols = 1, n do
    local rows = math.ceil(n / cols)
    if rows <= 2 then
      local pw = (gridW - K.MP_GRID_GAP * (cols - 1)) / cols
      local ph = (gridH - K.MP_GRID_GAP * (rows - 1)) / rows
      if pw >= 60 and ph >= 90 then
        -- 完整档：内边距 12 + 三条 4px 间隔 + 攻击条 10 + HOLD/NEXT 各 4.5 格 + 棋盘 10 格
        local cellF = math.min((pw - (K.MP_PAD * 2 + K.MP_GAP * 3 + K.MP_ATK_W)) / 19,
          (ph - highest) / K.MP_VIS_ROWS)
        -- 紧凑档：内边距 12 + 一条 4px 间隔 + 攻击条 10 + 棋盘 10 格
        local cellB = math.min((pw - (K.MP_PAD * 2 + K.MP_GAP + K.MP_ATK_W)) / 10,
          (ph - highest) / K.MP_VIS_ROWS)
        if cellF >= K.MP_MIN_FULL and (bestFull == nil or cellF > bestFull.cellRaw + 0.001) then
          bestFull = { cols = cols, rows = rows, cellRaw = cellF, tier = "full", pw = pw, ph = ph }
        end
        if cellB >= K.MP_MIN_BOARD and (bestBoard == nil or cellB > bestBoard.cellRaw + 0.001) then
          bestBoard = { cols = cols, rows = rows, cellRaw = cellB, tier = "board", pw = pw, ph = ph }
        end
      end
    end
  end
  local best = bestFull or bestBoard
  if best == nil then
    local rows = math.min(2, n)
    local cols = math.ceil(n / rows)
    best = { cols = cols, rows = rows, cellRaw = K.MP_MIN_BOARD, tier = "board",
      pw = (gridW - K.MP_GRID_GAP * (cols - 1)) / cols,
      ph = (gridH - K.MP_GRID_GAP * (rows - 1)) / rows }
  end
  best.n = n
  best.cell = math.max(K.MP_MIN_BOARD, math.floor(best.cellRaw + 1e-6))
  return best
end

function V.buildMeleePanels()
  view.meleePanels, view.meleeCtl = {}, {}
  -- 混战本轮只适配电脑端；触屏设备不建这 6 块额外面板池，避免手机白白多 1000+ 个隐藏控件
  if V.ui ~= nil and V.ui.touchDevice then return end
  for i = 1, V.MELEE_MAX do
    local mp = { idx = i, cells = {}, key = {}, atkWave = {}, holdCells = {}, nextCells = {},
      all = {}, active = false }
    local function add(c)
      if c ~= nil then
        mp.all[#mp.all + 1] = c
        view.meleeCtl[#view.meleeCtl + 1] = c
      end
      return c
    end
    mp.bgOuter = add(V.RECT(0, 0, 10, 10, "242c4d", 255, false))
    mp.bgInner = add(V.RECT(0, 0, 10, 10, "12172e", 255, false))
    mp.boardBg = add(V.RECT(0, 0, 10, 10, "080b18", 255, false))
    for k = 1, 200 do mp.cells[k] = add(V.RECT(0, 0, 10, 10, "080b18", nil, false)) end
    mp.overCells = {}
    for k = 1, 20 do mp.overCells[k] = add(V.RECT(0, 0, 10, 10, "0c1024", nil, false)) end
    mp.atkBg = add(V.RECT(0, 0, 10, 10, "ffffff", 13, false))
    for k = 1, 24 do mp.atkWave[k] = add(V.RECT(0, 0, 10, 10, "ff5c7a", 217, false)) end
    for k = 1, 8 do mp.holdCells[k] = add(V.RECT(0, 0, 10, 10, "12172e", nil, false)) end
    for k = 1, 40 do mp.nextCells[k] = add(V.RECT(0, 0, 10, 10, "12172e", nil, false)) end
    mp.centerBg = add(V.RECT(0, 0, 10, 10, "050810", 190, false))
    mp.center = add(V.TEXT(0, 0, 10, 10, "", 24, "e8ecff", "Middle", 0))
    mp.name = add(V.TEXT(0, 0, 10, 10, "", 16, "8f9ac4", "Middle", 0))
    for k = 1, #mp.all do pcall(function() mp.all[k]:SetVisible(false) end) end
    view.meleePanels[i] = mp
  end
  -- 自己出局后在自己的场地中央叠加「第 N 名」（原版 #meleeYouRank；不随对手面板隐藏）
  view.meRankBg = V.RECT(0, 0, 10, 10, "050810", 190, false)
  view.meRank = V.TEXT(0, 0, 10, 10, "", 48, "ffd23f", "Middle", 255)
  pcall(function() view.meRankBg:SetVisible(false); view.meRank:SetVisible(false) end)
  view.meleeCtl[#view.meleeCtl + 1] = view.meRankBg
  view.meleeCtl[#view.meleeCtl + 1] = view.meRank
end

function V.meleeStageShift()
  local baseCol = K.COL_X - (K.STAGE_SHIFT or 0)
  return K.PAD_X - (baseCol + (K.LEFT_DX or 0))
end

function V.hideMeleeLayout()
  local list = view.meleeCtl or {}
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  view.meleeActive, view.meleeCount = false, 0
  view.meRankKey = nil
  V.applyStageShift(0)
end

function V.showMeleeLayout(n)
  n = math.floor(tonumber(n) or 0)
  if n <= 0 then V.hideMeleeLayout(); return end
  n = math.min(V.MELEE_MAX, n)
  -- 从电脑端 1v1 六列布局切过来时，先把主舞台复位并把左栏让位恢复成 -26；
  -- 混战仍然是「自己的场地尺寸不变、整块靠左」，只在自己舞台上做平移。
  if view.duelActive then V.hideDuelLayout() end
  K.LEFT_DX = -26
  V.shiftLeft(-26)
  local list = view.meleeCtl or {}
  for i = 1, #list do
    local c = list[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  V.applyStageShift(V.meleeStageShift())
  local gridX = K.NEXT_X + K.NEXT_W + K.STAGE_GAP
  local gridW = K.DESIGN_W - K.PAD_X - gridX
  local gridY, gridH = K.CONTENT_TOP, K.AVAIL_H
  local spec = V.meleeGridSpec(gridW, gridH, n)
  local c = spec.cell
  local rows = K.MP_VIS_ROWS
  local full = spec.tier == "full"
  local holdW = math.floor(c * 4.5 + 0.5)
  local bodyW
  if full then
    bodyW = holdW * 2 + K.MP_GAP * 3 + K.MP_ATK_W + c * 10
  else
    bodyW = K.MP_ATK_W + K.MP_GAP + c * 10
  end
  local gridGap = K.MP_GRID_GAP
  for i = 1, V.MELEE_MAX do
    local mp = view.meleePanels[i]
    if i <= n then
      local row, col = (i - 1) // spec.cols, (i - 1) % spec.cols
      local sx = gridX + col * (spec.pw + gridGap)
      local sy = gridY + row * (spec.ph + gridGap)
      local pw, ph = spec.pw, spec.ph
      local bodyX = sx + (pw - bodyW) / 2
      local bodyY = sy + K.MP_PAD
      local boardX, boardY = bodyX, bodyY
      local atkX = bodyX
      mp.holdX, mp.holdY, mp.holdW = nil, nil, nil
      mp.nextX, mp.nextY, mp.nextW = nil, nil, nil
      if full then
        mp.holdX, mp.holdY, mp.holdW = bodyX, bodyY, holdW
        atkX = bodyX + holdW + K.MP_GAP
        boardX = atkX + K.MP_ATK_W + K.MP_GAP
        mp.nextX = boardX + c * 10 + K.MP_GAP
        mp.nextY, mp.nextW = bodyY, holdW
      else
        boardX = bodyX + K.MP_ATK_W + K.MP_GAP
      end
      mp.active, mp.full, mp.cell = true, full, c
      mp.slotX, mp.slotY, mp.slotW, mp.slotH = sx, sy, pw, ph
      mp.bodyX, mp.bodyY, mp.bodyW = bodyX, bodyY, bodyW
      mp.boardX, mp.boardY, mp.atkX = boardX, boardY, atkX
      mp.key, mp.overKey, mp.miniKey, mp.atkSig, mp.lastName, mp.centerState, mp.flash = {}, {}, nil, nil, nil, nil, nil
      V.place(mp.bgOuter, sx, sy, pw, ph)
      V.place(mp.bgInner, sx + 1, sy + 1, math.max(1, pw - 2), math.max(1, ph - 2))
      V.place(mp.boardBg, boardX, boardY, c * 10, c * rows)
      pcall(function()
        mp.bgOuter:SetVisible(true); mp.bgInner:SetVisible(true); mp.boardBg:SetVisible(true)
      end)
      local row0 = boardY + c * 0.5
      for k = 1, 200 do
        local r, cc = (k - 1) // 10, (k - 1) % 10
        V.place(mp.cells[k], boardX + cc * c, row0 + r * c, c, c)
      end
      for k = 1, 20 do
        local rr = (k <= 10) and -2 or -1
        V.place(mp.overCells[k], boardX + ((k - 1) % 10) * c, row0 + rr * c, c, c)
      end
      V.place(mp.atkBg, atkX, bodyY, K.MP_ATK_W, c * rows)
      pcall(function() mp.atkBg:SetVisible(true) end)
      for k = 1, 24 do pcall(function() mp.atkWave[k]:SetVisible(false) end) end
      for k = 1, 8 do pcall(function() mp.holdCells[k]:SetVisible(false) end) end
      for k = 1, 40 do pcall(function() mp.nextCells[k]:SetVisible(false) end) end
      local nx, ny, nw, nh = sx + 2, bodyY + c * rows + K.MP_GAP, math.max(1, pw - 4), K.MP_NAME_H
      V.place(mp.name, nx, ny, nw, nh)
      mp.nameY = ny
      local midX, midY = boardX, bodyY + c * rows / 2
      mp.centerX, mp.centerY = boardX, midY - 40
      mp.centerW, mp.centerH = c * 10, 80
      local fpx = (c <= 14) and 16 or ((c <= 18) and 20 or 24)
      pcall(function() mp.center.fontSize = V.fs(fpx) end)
      V.place(mp.centerBg, mp.centerX, mp.centerY, mp.centerW, mp.centerH)
      V.place(mp.center, mp.centerX, mp.centerY, mp.centerW, mp.centerH)
      pcall(function()
        mp.center:SetVisible(false); mp.centerBg:SetVisible(false); mp.name:SetVisible(true)
      end)
    else
      mp.active = false
    end
  end
  view.meleeActive, view.meleeCount, view.meleeSpec = true, n, spec
  view.meleeGrid = { x = gridX, y = gridY, w = gridW, h = gridH }
  view.meRankKey = nil
  V.syncMeleePanels()
end

function V.syncMeleeLayout(n)
  n = math.floor(tonumber(n) or 0)
  if n <= 0 then
    if view.meleeActive then V.hideMeleeLayout() end
    return
  end
  if view.meleeActive and view.meleeCount == n then return end
  V.showMeleeLayout(n)
end

function V.drawMeleeMini(mp, P)
  local function hideAll()
    for k = 1, #mp.holdCells do pcall(function() mp.holdCells[k]:SetVisible(false) end) end
    for k = 1, #mp.nextCells do pcall(function() mp.nextCells[k]:SetVisible(false) end) end
  end
  if not mp.full or P == nil then hideAll(); mp.miniKey = "nil"; return end
  local q = P.queue or {}
  local key = tostring(P.holdType or "-") .. "|" .. table.concat(q, ",")
  if mp.miniKey == key then return end
  mp.miniKey = key
  hideAll()
  local cell = mp.cell
  local function draw(list, base, ptype, bx, by, bw, bh)
    if ptype == nil then return end
    local st = SHAPES[ptype] and SHAPES[ptype][0]
    if st == nil then return end
    local minr, maxr, minc, maxc = 99, -99, 99, -99
    for _, p in ipairs(st.cells) do
      if p[1] < minr then minr = p[1] end
      if p[1] > maxr then maxr = p[1] end
      if p[2] < minc then minc = p[2] end
      if p[2] > maxc then maxc = p[2] end
    end
    local pw, ph = (maxc - minc + 1) * cell, (maxr - minr + 1) * cell
    local ox, oy = bx + (bw - pw) / 2, by + (bh - ph) / 2
    local hex = COLOR_HEX[ptype] or COLOR_HEX.G
    for _, p in ipairs(st.cells) do
      local idx = base + (p[1] - minr) * 4 + (p[2] - minc) + 1
      local ctl = list[idx]
      if ctl ~= nil then
        V.place(ctl, ox + (p[2] - minc) * cell, oy + (p[1] - minr) * cell, cell, cell)
        pcall(function() ctl.imageColor = V.col(hex); ctl:SetVisible(true) end)
      end
    end
  end
  draw(mp.holdCells, 0, P.holdType, mp.holdX, mp.holdY, mp.holdW, cell * 2)
  for slot = 1, 5 do
    draw(mp.nextCells, (slot - 1) * 8, q[slot], mp.nextX, mp.nextY + (slot - 1) * cell * 2.5, mp.nextW, cell * 2)
  end
end

function V.syncMeRank()
  local show = false
  local txt = ""
  if view.meRankBg ~= nil and netMelee and V.net.inMatch and V.net.selfOut then
    show = true
    txt = "第" .. tostring(math.floor(tonumber(V.net.place) or 2)) .. "名"
  end
  local key = show and txt or "nil"
  if view.meRankKey == key then return end
  view.meRankKey = key
  if view.meRankBg ~= nil then
    V.place(view.meRankBg, K.BOARD_X + K.BOARD_W * 0.08, K.BOARD_Y + K.BOARD_H / 2 - 80,
      K.BOARD_W * 0.84, 160)
    pcall(function() view.meRankBg:SetVisible(show) end)
  end
  if view.meRank ~= nil then
    V.place(view.meRank, K.BOARD_X, K.BOARD_Y + K.BOARD_H / 2 - 56, K.BOARD_W, 112)
    if show then V.setText(view.meRank, txt, "ffd23f") else V.setText(view.meRank, "", "ffd23f") end
    pcall(function() view.meRank:SetVisible(show) end)
  end
end

function V.syncMeleePanel(mp, P, idx)
  if mp == nil or not mp.active then return end
  local N = V.net
  local c = mp.cell
  local dead = (P ~= nil and P.alive == false)
  local curSet = {}
  if P ~= nil and P.cur ~= nil then
    for _, p in ipairs(occupied(P.cur.type, P.cur.rot, P.cur.x, P.cur.y)) do
      if p[2] >= BUF and p[2] < TOT and p[1] >= 0 and p[1] < 10 then
        curSet[(p[2] - BUF) * 10 + p[1] + 1] = true
      end
    end
  end
  for r = 0, 19 do
    local row = P and P.board and P.board[r + BUF + 1] or nil
    for cc = 0, 9 do
      local i = r * 10 + cc + 1
      local hex = nil
      if P ~= nil then
        local cell = row and row[cc + 1]
        if cell ~= 0 and cell ~= nil then hex = COLOR_HEX[cell.t] or COLOR_HEX.G end
        if curSet[i] then hex = COLOR_HEX[P.cur.type] end
      end
      local k = (hex or "-") .. (dead and "~" or "")
      if mp.key[i] ~= k then
        mp.key[i] = k
        local ctl = mp.cells[i]
        if ctl ~= nil then
          if hex == nil then
            pcall(function() ctl:SetVisible(false) end)
          else
            local a = dead and 105 or 255
            pcall(function() ctl.imageColor = V.col(hex, a); ctl:SetVisible(true) end)
          end
        end
      end
    end
  end
  -- 混战对手面板顶部超屏两行（矩阵 BUF-2 / BUF-1）：能堆到场地上方时也画出来
  do
    local upHex, midHex = {}, {}
    if P ~= nil and P.board ~= nil then
      local rowUp, rowMid = P.board[BUF - 1], P.board[BUF]
      for cc = 0, 9 do
        local cu = rowUp and rowUp[cc + 1]
        if cu ~= nil and cu ~= 0 then upHex[cc + 1] = COLOR_HEX[cu.t] or COLOR_HEX.G end
        local cm = rowMid and rowMid[cc + 1]
        if cm ~= nil and cm ~= 0 then midHex[cc + 1] = COLOR_HEX[cm.t] or COLOR_HEX.G end
      end
      if P.cur ~= nil then
        local hx = COLOR_HEX[P.cur.type] or COLOR_HEX.G
        for _, p in ipairs(occupied(P.cur.type, P.cur.rot, P.cur.x, P.cur.y)) do
          local cc, r = p[1], p[2]
          if cc >= 0 and cc < 10 then
            if r == BUF - 2 then upHex[cc + 1] = hx
            elseif r == BUF - 1 then midHex[cc + 1] = hx end
          end
        end
      end
    end
    local alpha = dead and 105 or 255
    local function upd(idx, hex)
      local k = (hex or "-") .. (dead and "~" or "")
      if mp.overKey[idx] ~= k then
        mp.overKey[idx] = k
        local ctl = mp.overCells and mp.overCells[idx]
        if ctl ~= nil then
          if hex == nil then
            pcall(function() ctl:SetVisible(false) end)
          else
            pcall(function() ctl.imageColor = V.col(hex, alpha); ctl:SetVisible(true) end)
          end
        end
      end
    end
    for cc = 0, 9 do
      upd(cc + 1, upHex[cc + 1])
      upd(10 + cc + 1, midHex[cc + 1])
    end
  end

  -- 对手攻击条：已生效 + 待抬 + 500ms 待生效（半透明）
  local waves, alphas, stagedFrom = {}, {}, nil
  if P ~= nil then
    for i = 1, #(P.atkQueue or {}) do waves[#waves + 1] = P.atkQueue[i]; alphas[#alphas + 1] = 217 end
    if (P.pending or 0) > 0 then waves[#waves + 1] = P.pending; alphas[#alphas + 1] = 217 end
    if P.staged ~= nil then
      stagedFrom = #waves + 1
      for i = 1, #P.staged do waves[#waves + 1] = P.staged[i].rows; alphas[#alphas + 1] = 110 end
    end
  end
  local asig = table.concat(waves, ",") .. "#" .. tostring(stagedFrom or 0)
  if mp.atkSig ~= asig then
    mp.atkSig = asig
    local bottom = mp.bodyY + c * K.MP_VIS_ROWS
    local cum = 0
    for i = 1, #mp.atkWave do
      local ctl = mp.atkWave[i]
      local rows = waves[i]
      if ctl ~= nil then
        if rows ~= nil and rows > 0 then
          local yTop = bottom - (cum + rows) * c
          V.place(ctl, mp.atkX, yTop + 1, K.MP_ATK_W, math.max(2, rows * c - 1))
          pcall(function()
            ctl.imageColor = V.col((i % 2 == 1) and "ff5c7a" or "ff965a", alphas[i] or 217)
            ctl:SetVisible(true)
          end)
          cum = cum + rows
        else
          pcall(function() ctl:SetVisible(false) end)
        end
      end
    end
  end

  V.drawMeleeMini(mp, P)

  -- 名字行（场地下方）：等待玩家 / 对手序号 + 本关胜场
  local name, ncol = "等待玩家…", "5a6488"
  if P ~= nil then
    local pname = (type(P.name) == "string" and P.name ~= "") and P.name or ("对手 " .. tostring(idx))
    name = V.winLabel(pname, P.wins)
    ncol = "8f9ac4"
  end
  if mp.lastName ~= name .. ncol then
    mp.lastName = name .. ncol
    V.setText(mp.name, name, ncol)
    pcall(function() mp.name:SetVisible(true) end)
  end

  -- 面板中央：大厅显示准备状态/上局名次；对局中出局显示名次
  local ctxt, ccol, cshow = nil, nil, false
  if P ~= nil then
    if N.lobby then
      if P.ready then
        ctxt, ccol, cshow = "已准备", "2ee6f6", true
      elseif N.last ~= nil and P.place ~= nil then
        ctxt, ccol, cshow = ((P.place == 1) and "胜利" or ("第" .. tostring(P.place) .. "名")),
          ((P.place == 1) and "ffd23f" or "e8ecff"), true
      else
        ctxt, ccol, cshow = "未准备", "8f9ac4", true
      end
    elseif netMelee and N.inMatch and dead then
      ctxt, ccol, cshow = "第" .. tostring(P.place or "") .. "名", "e8ecff", true
    end
  end
  local cs = tostring(cshow) .. "|" .. tostring(ctxt or "") .. "|" .. tostring(ccol or "")
  if mp.centerState ~= cs then
    mp.centerState = cs
    if cshow then V.setText(mp.center, ctxt, ccol) end
    pcall(function()
      mp.centerBg:SetVisible(cshow)
      mp.center:SetVisible(cshow)
    end)
  end

  local flash = (P ~= nil and P.hitAt ~= nil and (N.clock - P.hitAt) < 1.0) and P.alive ~= false
  if mp.flash ~= flash then
    mp.flash = flash
    -- 受击高亮只改外框，不把整个混战对手面板底色染黄。
    pcall(function() mp.bgOuter.imageColor = V.col(flash and "a89a2e" or "242c4d") end)
  end
end

function V.syncMeleePanels()
  if not view.meleeActive then return end
  local N = V.net
  local n = view.meleeCount or 0
  for i = 1, n do
    local mp = view.meleePanels[i]
    local tok = N.order and N.order[i] or nil
    local P = (tok ~= nil) and N.peers[tok] or nil
    V.syncMeleePanel(mp, P, i)
  end
  V.syncMeRank()
end

-- 按键提示 + 点击热区（点图标等同按该键）
function V.khBtn(list, x, y, w, h, act, codeName)
  local c = V.kh(list, x, y, w, h, codeName)
  if list ~= nil then
    list[#list + 1] = V.hot(x, y, w, h, function() V.doAction(act) end)
  end
  return c
end

-- 「按键提示 + 文字」合并成一块点击区域
function V.hintRow(list, x, y, codeName, label, act, chipW, h, labelW)
  chipW = chipW or 58
  h = h or 38
  labelW = labelW or 96
  local c = V.kh(list, x, y, chipW, h, codeName)
  if list ~= nil then
    list[#list + 1] = V.TEXT(x + chipW + 8, y, labelW, h, label, 16, "8f9ac4", "Left")
    list[#list + 1] = V.hot(x - 6, y - 4, chipW + 8 + labelW + 12, h + 8, function() V.doAction(act) end)
  end
  return c
end

-- 只读提示行：按键提示 + 文字，自动居中（不可点）
function V.hintLine(list, y, items, h)
  h = h or 40
  local gap = 28
  local total = gap * (#items - 1)
  for i = 1, #items do
    local it = items[i]
    total = total + (it.code and (it.w or 58) or (it.tw or 60))
  end
  local x = (K.DESIGN_W - total) / 2
  for i = 1, #items do
    local it = items[i]
    if it.code then
      V.kh(list, x, y, it.w or 58, h, it.code)
      x = x + (it.w or 58)
    else
      list[#list + 1] = V.TEXT(x, y, it.tw or 60, h, it.text, 18, "5a6488", "Left")
      x = x + (it.tw or 60)
    end
    x = x + gap
  end
end

-- 带按键提示的按钮：底板 + [按键提示] + 文字 + 整块热区（内容居中）
function V.btnKey(list, x, y, w, h, codeName, label, fn, hex)
  if list == nil then return end
  -- ★ 触屏设备上不显示任何键盘键位：直接画成普通按钮
  if V.ui ~= nil and V.ui.touchDevice then
    list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
    local tx = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
    list[#list + 1] = tx
    list[#list + 1] = V.hot(x, y, w, h, fn)
    return tx
  end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
  local chipW = 62
  local _, cnt = label:gsub("[^\128-\191]", "")   -- UTF-8 码点数（中文按 1 个算）
  local labelW = cnt * 26 + 8
  local contentW = chipW + 16 + labelW
  local sx = x + math.max(12, (w - contentW) / 2)
  V.kh(list, sx, y + (h - 46) / 2, chipW, 46, codeName)
  local tx = V.TEXT(sx + chipW + 16, y, labelW, h, label, 24, "e8ecff", "Left")
  list[#list + 1] = tx
  list[#list + 1] = V.hot(x, y, w, h, fn)
  return tx
end

-- 普通按钮：底板 + 文字 + 点击热区
function V.btn(list, x, y, w, h, label, fn, hex)
  if list == nil then return end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "1b2245", 255, true)
  list[#list + 1] = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
  list[#list + 1] = V.hot(x, y, w, h, fn)
end

-- 播放客户端 2D 音效（原速，不变调）；未填 ID 或接口不可用时静默跳过
function V.sfx(kind, _semis)
  local id = (K.SFX and K.SFX[kind]) or 0
  if type(id) ~= "number" or id <= 0 then return end
  if game == nil or game.PlayAudio2D == nil then return end
  pcall(game.PlayAudio2D, id)
end

-- 设置页的「返回」目标：从游戏里进设置要回游戏，从主菜单进要回主菜单。
-- 不能用 V.ui.prev —— 它会被「设置 → 键位 → 返回设置」这一跳覆盖成 "keys"，
-- 回设置后再按返回就掉回主菜单了（2026-12-13 真机反馈）。
function V.enterSettings()
  local cur = V.ui.screen
  if cur == "playing" or cur == "menu" then V.ui.back = cur end
  -- 联机时设置打开后比赛仍会继续（见 OnUpdate），先把按住的移动/软降状态清掉，防止卡键
  if cur == "playing" and (netMelee or (V.net ~= nil and V.net.lobby)) then V.clearHeld() end
  V.showScreen("settings")
end

function V.leaveSettings()
  V.showScreen(V.ui.back or "menu")
end

-- ============================================================ 15b. 房间人数自动识别
-- 千星的**客户端 Lua** 没有「在场玩家数」接口（节点图里有「获取在场所有玩家实体列表」）。
-- 所以做法是：让服务器节点图在开局时把人数写进一个全局自定义变量（`BF_Players`），
-- 客户端读它；读不到就按单人处理（1 人）。这样就不需要玩家先选「单人 / 多人」。
-- 节点图（3 个节点，服务器）：关卡开始时 → 获取在场玩家实体列表 → 列表长度
--                              → 设置全局自定义变量 BF_Players = 长度
V.playerCount = 1

function V.detectPlayers()
  V.playerCount = 1
  if game == nil or game.GetGlobalCustomVariableValue == nil then
    print("PLAYERS 无读取接口 → 按单人处理")
    netActive = false
    return 1
  end
  local CVE = Enum.CustomVariableEntityType
  local names = { "BF_Players", "BF_PlayerCount" }
  for i = 1, #names do
    local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, names[i])
    local n = ok and V.pickInt(v) or nil
    if n ~= nil and n >= 1 then
      V.playerCount = math.floor(n)
      -- 旧版「人数 > 1 就自动互打」已停用：多人在场也会各玩各的单人模式；
      -- 联机必须显式选菜单里的「联机对战（1v1）」。这里的人数只用于 1v1 的人数上限提示。
      netActive = false
      print(string.format("PLAYERS %d（来自 %s）→ 仅作人数识别（联机走显式入口）", V.playerCount, names[i]))
      return V.playerCount
    end
  end
  print("PLAYERS 未配置（单人 / 未建节点图）→ 按单人处理")
  netActive = false
  return 1
end

V.SETTINGS_SCREENS = { settings = true, keys = true, touchpage = true }

-- 顶栏「菜单」按钮：
--   · 联机准备大厅（未进行对局）→ 和场地中间「返回菜单」同一路径：取消准备并离开大厅；
--   · 联机对局进行中 → 仍禁止返回菜单（比赛中离开会和对手不同步）；
--   · 其他情况 → 正常打开主菜单。
function V.topMenuClick()
  local N = V.net
  if N.lobby then
    V.netLeaveLobby()
    return true
  end
  if netMelee or N.inMatch then
    print("NET 联机对局中不能打开 menu")
    return false
  end
  V.showScreen("menu")
  return true
end

-- 顶栏「暂停」按钮：多人对战（大厅/对局）整个隐藏，含文字与热区；离开多人后恢复。
function V.setTopPauseVisible(visible)
  local g = V.ui and V.ui.topBtns and V.ui.topBtns.pause
  if g == nil then return end
  for _, c in ipairs({ g.bg, g.tx, g.hot }) do
    if c ~= nil then pcall(function() c:SetVisible(visible and true or false) end) end
  end
end

function V.showScreen(name)
  local allowSettings = (V.SETTINGS_SCREENS[name] == true)
  -- 联机 1v1 对局中只禁止回主菜单；设置/键位/触摸布局属于「设置子树」，允许打开，
  -- 且联机时比赛会在设置页背后继续跑（OnUpdate 里对这几个屏也调用 update）。
  if netMelee and not V.net.ended and name == "menu" then
    print("NET 联机对局中不能打开 " .. tostring(name))
    return
  end
  -- 联机准备大厅（场地已显示、还没开局）：只能点「设置」子树或场地中间的「返回菜单」离开
  if V.net.lobby and name ~= "playing" and not allowSettings then
    print("NET 准备大厅中请用「返回菜单」")
    return
  end
  if V.ui.screen ~= name then V.ui.prev = V.ui.screen end
  V.ui.screen = name
  local function setVis(list, on)
    for i = 1, #list do
      local c = list[i]
      if c then pcall(function() c:SetVisible(on) end) end
    end
  end
  setVis(V.ui.menuCtl, name == "menu")
  setVis(V.ui.setCtl, name == "settings")
  if V.ui.keysCtl then setVis(V.ui.keysCtl, name == "keys") end
  if V.ui.touchPageCtl then setVis(V.ui.touchPageCtl, name == "touchpage") end
  if V.ui.mask then pcall(function() V.ui.mask:SetVisible(name ~= "playing") end) end
  if V.syncKeyHints ~= nil then V.syncKeyHints() end
  -- 触屏按钮只在「游戏」界面出现（菜单/设置里会盖住 UI）
  if V.ui.touchDevice ~= nil then V.showTouch(V.ui.touchDevice and name == "playing") end
  if name == "menu" then V.refreshMenu() end
  if name == "settings" then V.refreshSettings() end
  if name == "touchpage" then V.refreshTouchPage() end
  -- 只在「游戏 ↔ 菜单」真正切换时重建监听，避免每次切屏都重绑
  local want = (name == "playing") and "game" or "menu"
  if V.ui.bindMode ~= want then
    V.ui.bindMode = want
    if want == "game" then V.rebind() else V.menuBind() end
  end
end

function V.refreshMenu()
  for i, _ in ipairs(V.MODES) do
    local on = (V.ui.sel == i)
    local bg = V.ui.modeBg[i]
    local tx = V.ui.modeTx[i]
    if bg then pcall(function() bg.imageColor = V.col(on and "1b3a4a" or "12172e") end) end
    if tx then pcall(function() tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end) end
  end
  V.refreshVsOptions()
  -- 选中的不是联机卡片时，如果之前点过准备 → 自动取消（别让对手那边莫名其妙开局）
  local def = V.MODES[V.ui.sel or 1]
  if def ~= nil and not V.netIsOnlineDef(def) and V.net.readySent then V.netCancelReady(false) end
  V.refreshNetLine()
end

-- 人机对战调节行：只在选中 BOT 模式时显示；chip 高亮当前规则预设
function V.refreshVsOptions()
  local VS = V.ui and V.ui.vsCtl
  if VS == nil then return end
  local def = V.MODES[V.ui.sel or 1]
  local isBot = def ~= nil and (def.id == "bot_quad" or def.id == "bot_hydrogen")
  if V.netIsOnlineDef(def) then isBot = false end
  for i = 1, #VS do
    local c = VS[i]
    if c ~= nil then pcall(function() c:SetVisible(isBot) end) end
  end
  if not isBot then return end
  for _, ch in ipairs(V.ui.vsChips or {}) do
    local on = (tune.vsPreset == ch.id)
    if ch.bg ~= nil then pcall(function() ch.bg.imageColor = V.col(on and "1b3a4a" or "1b2245") end) end
    if ch.tx ~= nil then pcall(function() ch.tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end) end
  end
  if V.ui.vsPpsTx ~= nil then
    pcall(function() V.ui.vsPpsTx.text = string.format("%.1f", tune.vsPps or 1.2) end)
    pcall(function()
      V.ui.vsPpsTx.fontColor = V.col((tune.vsPreset == "pps") and "e8ecff" or "5a6488")
    end)
  end
end

function V.framesOf(ms) return math.floor((ms or 0) / V.FRAME_MS + 0.5) end

-- 锁定延迟的高阶收紧（20 级起取 min(滑块, M 档表)）现在由规则层 lockDelayMs() 直接算，
-- 视图不再改写 tune.lock —— 否则设置里的滑块值会被运行时的封顶值覆盖掉。

-- ============================================================ 触屏按键布局页
V.TOUCH_ACTS = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }

-- 该动作是否已经在别的格子里用了（同一动作不能占两个格子）
function V.touchActUsed(map, act, exceptBlock, exceptCell)
  if act == "" then return false end
  for _, blk in ipairs({ "L", "R" }) do
    for cell, a in pairs(map[blk] or {}) do
      if a == act and not (blk == exceptBlock and cell == exceptCell) then return true end
    end
  end
  return false
end

-- 把指定动作指派给某格子：动作已被别的格子占用时，两个格子互换
function V.touchAssign(block, col, row, act)
  local map = V.touchActive()
  if map == nil then return end
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local old = map[block][key]
  if act == "" then
    map[block][key] = nil
  else
    -- 该动作现在在哪一格？
    local fromBlock, fromKey = nil, nil
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do
        if a == act and not (blk == block and cell == key) then
          fromBlock, fromKey = blk, cell
        end
      end
    end
    if fromBlock ~= nil then
      -- 互换：对方拿到原来的动作（可能是空）
      if old == nil then map[fromBlock][fromKey] = nil else map[fromBlock][fromKey] = old end
    end
    map[block][key] = act
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

-- 把某个格子的动作往后/往前换一个（跳过已被占用的动作）
function V.touchCycle(block, col, row, dir)
  local map = V.touchActive()
  if map == nil then return end
  -- 复制成自定义映射（第一次编辑时从预设拷一份）
  if V.ui.touchCustom == nil then
    local copy = { L = {}, R = {}, cols = map.cols, rows = map.rows, cross = map.cross }
    for _, blk in ipairs({ "L", "R" }) do
      for cell, a in pairs(map[blk] or {}) do copy[blk][cell] = a end
    end
    V.ui.touchCustom = copy
    map = copy
  end
  local key = col .. "," .. row
  local cur = map[block][key] or ""
  local n = #V.TOUCH_ACTS
  local idx = 0
  for i, a in ipairs(V.TOUCH_ACTS) do if a == cur then idx = i end end
  for _ = 1, n do
    idx = ((idx - 1 + dir) % n) + 1
    local cand = V.TOUCH_ACTS[idx]
    if not V.touchActUsed(map, cand, block, key) then
      if cand == "" then map[block][key] = nil else map[block][key] = cand end
      break
    end
  end
  V.layoutTouch(V.ui.touchLayout)
  V.refreshTouchPage()
end

-- 预览区：**直接摆到运行时按钮的位置上**（见 V.touchGeo），不再单独居中/缩放。
-- 这样「设置里看到的格子」就是「手上按到的格子」：位置、大小、左右贴角完全一致。
function V.layoutTouchPreview()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local g = V.touchGeo(map)
  local cols, rows = g.cols, g.rows
  local blocks = { L = g.leftX, R = g.rightX }
  for key, slot in pairs(V.ui.touchPageSlots) do
    local used = (slot.col < cols and slot.row < rows)
    local bx = blocks[slot.block]
    if used then
      local x = bx + slot.col * (g.bw + g.gap)
      local y = g.topY + slot.row * (g.bh + g.gap)
      V.place(slot.bg, x, y, g.bw, g.bh)
      V.place(slot.tx, x, y, g.bw, g.bh)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then
        local l, t, r, b = V.snapRect(x, y, g.bw, g.bh)
        pcall(function()
          hot:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
          hot:SetSizeDelta(r - l, b - t)
          hot:SetVisible(true)
        end)
      end
    else
      pcall(function() slot.bg:SetVisible(false) end)
      pcall(function() slot.tx:SetVisible(false) end)
      local hot = V.ui.touchPageHot and V.ui.touchPageHot[key]
      if hot ~= nil then pcall(function() hot:SetVisible(false) end) end
    end
  end
  V.ui.touchPageGeo = g
  -- 两块的名字贴在各自上方（运行时那块的位置）
  if V.ui.touchPageLabelL ~= nil then
    V.place(V.ui.touchPageLabelL, g.leftX, g.topY - 34, g.blockW, 28)
  end
  if V.ui.touchPageLabelR ~= nil then
    V.place(V.ui.touchPageLabelR, g.rightX, g.topY - 34, g.blockW, 28)
  end
end

function V.refreshTouchPage()
  local map = V.touchActive()
  if map == nil or V.ui.touchPageSlots == nil then return end
  local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
  V.ui.touchSel = sel
  if V.ui.touchPresetTx ~= nil then
    local L = V.TOUCH_LAYOUTS[V.ui.touchLayout or 1]
    local extra = (V.ui.touchCustom ~= nil) and "（已自定义）" or ""
    pcall(function() V.ui.touchPresetTx.text = (L and L.name or "?") .. extra end)
  end
  V.layoutTouchPreview()
  for key, slot in pairs(V.ui.touchPageSlots) do
    local inGrid = (slot.col < map.cols and slot.row < map.rows)
    local act = inGrid and (map[slot.block] and map[slot.block][slot.col .. "," .. slot.row]) or nil
    local on = (sel.block == slot.block and sel.col == slot.col and sel.row == slot.row)
    pcall(function() slot.bg:SetVisible(inGrid) end)
    pcall(function() slot.tx:SetVisible(inGrid) end)
    if inGrid then
      pcall(function()
        slot.tx.text = act and (V.TOUCH_LABEL[act] or act) or ""
        slot.tx.fontColor = V.col(act and "e8ecff" or "3a4160")
        slot.bg.imageColor = V.col(on and "1b3a4a" or (act and "1b2245" or "101528"))
      end)
    end
  end
  -- 预设 chip 高亮
  for i, chip in ipairs(V.ui.touchPresetChips or {}) do
    local on = (V.ui.touchLayout == i)
    pcall(function() chip.bg.imageColor = V.col(on and "1b3a4a" or "1b2245") end)
    pcall(function() chip.tx.fontColor = V.col(on and "2ee6f6" or "8f9ac4") end)
  end
  -- 动作 chip 高亮（当前格子正在用的那个 + 已被占用的置灰）
  local curAct = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
  for _, chip in ipairs(V.ui.touchActChips or {}) do
    local isCur = (chip.act == (curAct or ""))
    local used = (chip.act ~= "") and V.touchActUsed(map, chip.act, nil, nil)
    pcall(function()
      chip.bg.imageColor = V.col(isCur and "1b3a4a" or "1b2245")
      chip.tx.fontColor = V.col(isCur and "2ee6f6" or (used and "5a6488" or "8f9ac4"))
    end)
  end
  if V.ui.touchApplyTx ~= nil then
    local act = map[sel.block] and map[sel.block][sel.col .. "," .. sel.row]
    pcall(function()
      V.ui.touchApplyTx.text = string.format("当前格子：%s → %s", (sel.block == "L") and "左手块" or "右手块",
        act and (V.TOUCH_LABEL[act] or act) or "（空）")
      V.ui.touchApplyTx.fontColor = V.col("ffd23f")
    end)
  end
end

function V.refreshSettings()
  for i, r in ipairs(V.ROWS) do
    local v = V.ui.rowVal[i]
    if v then
      local val
      if r.touchSel then
        local L = V.TOUCH_LAYOUTS[V.ui.touchLayout or 1]
        val = L and L.name or "?"
      elseif r.opts then
        -- r.values 给出「存进 tune 的值 → 下标」；没给就用 preMode 的老三档
        local vals = r.values or ({ "off", "click", "hold" })
        local idx = 1
        for k = 1, #vals do
          if tune[r.key] == vals[k] then idx = k end
        end
        val = r.opts[idx] or "?"
      elseif r.bool then
        val = tune[r.key] and "开" or "关"
      elseif r.count then
        val = tostring(tune[r.key] or 0) .. " " .. (r.unit or "次")
      else
        local src = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
        local f = V.framesOf(src)
        if (r.key == "dcd" or r.key == "hardGuardMs") and (tonumber(tune[r.key]) or 0) <= 0 then
          val = "关闭（0ms）"
        else
          val = string.format("%d 帧 · %dms", f, math.floor(f * V.FRAME_MS + 0.5))
        end
      end
      pcall(function() v.text = val end)
      local on = (V.ui.row == i)
      pcall(function() v.fontColor = V.col(on and "2ee6f6" or "e8ecff") end)
    end
  end
end

-- ============================================================ 13.5 奇域结算（关卡结算）
-- 官方规则（查官方文档，见 docs/交接/HANDOFF-20261214-奇域结算.md）：
--   · 关卡结算**只能由服务端节点图触发**：先给每个玩家「设置玩家结算成功状态」（未定/胜利/失败），
--     可选「设置玩家结算排名数值」「设置玩家结算计分板展示数据」，最后「结算关卡」——后者会**立刻
--     结束整局**，并把结果交给外围系统（排行榜 / 竞技段位）；
--   · 结算界面样式、是否启用游戏内排名、排名数值比较方向，都在【关卡设置 → 结算】里配；
--   · 客户端 Lua 没有结算接口，只能发信号 → 本脚本发 `BF_Settle`，节点图照文档 §2 连即可。
-- 结算分两步（用户 2026-12-14 要求「先只记录胜场，退出/手动才结算」）：
--   · 每局结束：只发「记录胜场」（参数1 = 0），**不结束关卡**；
--   · 玩家按「结算并结束」：发「立刻结算」（参数1 = 1）→ 服务端遍历玩家设胜利 + 结算关卡。
-- BF_Settle 现在 7 个整数：在 2026-12-16 追加第7个「玩家序号」，因为
-- game.ServerSignal 在服务端节点图里 信号来源实体=关卡/世界（不是发送者玩家），
-- 节点图必须靠玩家序号 → 根据玩家序号获取玩家GUID → 以GUID查询实体 才能拿到发送者本人。
K.SETTLE_KIND_RECORD = 0   -- 只记录胜场（每局结束自动发）
K.SETTLE_KIND_NOW = 1      -- 立刻结算（手动按钮）

-- 本机玩家序号（1~N；0 = 服务端尚未写 BF_Seat）。
-- 服务端在「关卡开始时」遍历玩家实体：以实体查询GUID → 根据玩家GUID获取玩家序号 → 把结果写入该玩家的 BF_Seat。
-- 客户端用 PlayerSelf 读自己的 BF_Seat；读不到时：只有1人则按1（玩家序号=1），多人返回0（不能乱认人）。
function V.playerSeat()
  local CVE = Enum ~= nil and Enum.CustomVariableEntityType or nil
  if game ~= nil and game.GetGlobalCustomVariableValue ~= nil and CVE ~= nil
     and CVE.PlayerSelf ~= nil then
    local names = { "BF_Seat", "BF_PlayerSeat" }
    for i = 1, #names do
      local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, names[i])
      local n = ok and V.pickInt(v) or nil
      if n ~= nil and n >= 1 then return math.floor(n) end
    end
  end
  -- 单人/人机回退 1；但已经在联机模式时（大厅/对局）即使 BF_Players 没配也不能所有人都当 1 号，
  -- 否则每一方的 BF_Settle 第7参数都是 1，服务端把胜场都写到玩家1。联机读不到就送 0 显式暴露配置问题。
  local multiUi = (V.net ~= nil and (V.net.lobby or V.net.inMatch)) or (netMelee == true)
  if not multiUi and (V.playerCount or 1) == 1 then return 1 end
  return 0
end

-- 玩家昵称只由服务端节点图提供：服务端写玩家字符串变量 BF_Name（兼容 BF_PlayerName），客户端这里读取。
-- 没写变量（或空串）返回 nil，UI 回退到「你 / 对手 N」占位。
function V.playerName()
  local CVE = Enum ~= nil and Enum.CustomVariableEntityType or nil
  local diag = {}
  local found = nil
  if game ~= nil and game.GetGlobalCustomVariableValue ~= nil and CVE ~= nil
     and CVE.PlayerSelf ~= nil then
    local names = { "BF_Name", "BF_PlayerName" }
    for i = 1, #names do
      local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, names[i])
      local typ = type(v)
      local shown
      if ok and typ == "string" then
        shown = string.format("%q", (v:gsub("[\r\n]", " ")))
      elseif ok and (typ == "number" or typ == "boolean") then
        shown = tostring(v)
      elseif ok and typ == "table" then
        local parts = {}
        for _, key in ipairs({ "v", "value", "Value", "str", "text", "name" }) do
          local z = v[key]
          if type(z) == "string" then parts[#parts + 1] = key .. "=" .. string.format("%q", z) end
        end
        if type(v[1]) == "string" then parts[#parts + 1] = "[1]=" .. string.format("%q", v[1]) end
        shown = "table{" .. table.concat(parts, ",") .. "}"
      elseif ok then
        shown = tostring(v)
      else
        shown = "error:" .. tostring(v)
      end
      diag[#diag + 1] = string.format("%s ok=%s type=%s value=%s", names[i], tostring(ok), typ, tostring(shown))
      if ok and typ == "string" and v ~= "" and v:match("%S") and found == nil then found = v end
    end
  elseif game == nil or game.GetGlobalCustomVariableValue == nil then
    diag[#diag + 1] = "GetGlobalCustomVariableValue unavailable"
  elseif CVE == nil or CVE.PlayerSelf == nil then
    diag[#diag + 1] = "CustomVariableEntityType.PlayerSelf unavailable"
  end
  -- 排查日志：只在读取结果变化时打一条（不刷屏）；随输出日志一起看 BF_Name 实际返回的类型/值。
  local sig = table.concat(diag, " | ") .. " => " .. (found and ("USE:" .. found) or "FALLBACK")
  if view ~= nil and view.nameDiagSig ~= sig then
    view.nameDiagSig = sig
    print("NAME DIAG " .. sig .. " | botKind=" .. tostring(V.botKind)
      .. " netLobby=" .. tostring(V.net ~= nil and V.net.lobby) .. " netMelee=" .. tostring(netMelee)
      .. " seat=" .. tostring(V.playerSeat()))
  end
  return found
end

-- 昵称在 S 快照里用十六进制编码，避免昵称中的 | / ~ / 空格 / 换行破坏分段与队列解析。
function V.nameToHex(s)
  if type(s) ~= "string" or s == "" then return nil end
  return (s:gsub(".", function(c) return string.format("%02x", string.byte(c)) end))
end

function V.nameFromHex(h)
  if type(h) ~= "string" or h == "" or #h % 2 ~= 0 or h:find("[^0-9a-fA-F]") then return nil end
  local ok, out = pcall(function()
    return (h:gsub("..", function(x) return string.char(tonumber(x, 16)) end))
  end)
  if ok and type(out) == "string" and out ~= "" then return out end
  return nil
end

-- 场地下方名字+胜场统一格式：`名称·胜场N`（无空格，用户给的示例口径）。
function V.winLabel(name, wins)
  return tostring(name or "对手") .. "·胜场" .. tostring(math.floor(tonumber(wins) or 0))
end

-- 载荷：{动作, 分数, 消行, 等级, 用时秒, 胜场, 玩家序号}（发送与测试共用，纯读）
function V.settlePayload(kind)
  return {
    kind or K.SETTLE_KIND_RECORD, math.floor(score or 0), math.floor(lines or 0),
    math.floor(level or 1), math.floor((playMs or 0) / 1000),
    math.floor(V.ui.wins or 0),
    V.playerSeat(),
  }
end

local function sendSettle(kind)
  local p = V.settlePayload(kind)
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_Settle")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  print(string.format("SETTLE send kind=%d seat=%d %s | %s", kind, p[7], tostring(ok), table.concat(p, ",")))
  return ok
end

-- 每局结束：只记录胜场（一局一次）
function V.settleRecord()
  if V.ui.recordedSeq == V.gameSeq then return false end
  V.ui.recordedSeq = V.gameSeq
  return sendSettle(K.SETTLE_KIND_RECORD)
end

-- 手动结算：暂停 / 本局结束面板上的「结算并结束」（一局一次）
function V.settleNow()
  if V.ui.settleReq == V.gameSeq then return false end
  V.ui.settleReq = V.gameSeq
  print("SETTLE manual request")
  return sendSettle(K.SETTLE_KIND_NOW)
end

-- ============================================================ 14. 局内存档（设置持久化）
-- 读取：客户端可直接读玩家实体上的自定义变量（局内存档变量），读档在实体创建前完成
-- 写入：客户端不能写，需要发信号给服务器节点图「设置自定义变量」
-- 需要奇匠 Lv.4 解锁局内存档；未配置时这里全部静默跳过，不影响游戏
V.SAVE_VARS = {
  "BF_das", "BF_arr", "BF_sdf", "BF_lock", "BF_resets",
  "BF_spawn", "BF_clear", "BF_ghost", "BF_guard", "BF_preset", "BF_pre", "BF_bfcap",
}

-- 预输入方式在存档里用 1/2/3 表示 关闭 / 点击 / 按住
V.PRE_ORDER = { "off", "click", "hold" }
function V.preIdx(which)
  local m = ((which == "hold") and tune.preHold or tune.preRotate) or "click"
  for i = 1, #V.PRE_ORDER do if V.PRE_ORDER[i] == m then return i end end
  return 2
end

function V.savePayload()
  return {
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and 1 or 0, ((tonumber(tune.hardGuardMs) or 0) > 0) and 1 or 0, V.ui.preset or 1,
    V.preIdx("rotate"), math.floor(tune.bfCap or 14),
  }
end

function V.saveSettings()
  -- 本版没有启用局内存档（要奇匠 Lv.4）：不要发空信号，也不要把状态写成「已写入」
  if not V.SAVE_ENABLED then
    V.showSaveOff()
    return false
  end
  local p = V.savePayload()
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_SetSave")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  -- 存档状态直接显示在设置页底部：真机上「存了没有」一眼可见
  V.setSaveStatus(ok and ("已写入 " .. #p .. " 项（本玩家）") or "写入失败：信号不可用", ok)
  print("SAVE send " .. tostring(ok) .. " | " .. table.concat(p, ","))
end

-- 存档状态行（设置页底部）：未配置 / 已读取 N 项 / 已写入
V.DIAG = false   -- 作者诊断信息（含「奇匠 Lv.4」这类玩家看不懂的字样）：上线前关掉
V.SAVE_ENABLED = false   -- 本版未接入局内存档（等奇匠 Lv.4）；启用时改 true
V.SAVE_OFF_TEXT = "设置仅本局有效，退出关卡后恢复默认"
V.saveStatus = V.SAVE_OFF_TEXT
function V.setSaveStatus(text, good)
  V.saveStatus = "存档：" .. text
  if V.ui ~= nil and V.ui.saveStatusTx ~= nil then
    V.setText(V.ui.saveStatusTx, V.saveStatus, good and "2ee6f6" or "ffd23f")
  end
end
function V.showSaveOff()
  V.saveStatus = V.SAVE_OFF_TEXT
  if V.ui ~= nil and V.ui.saveStatusTx ~= nil then
    V.setText(V.ui.saveStatusTx, V.saveStatus, "ffd23f")
  end
end

-- 取一个整数值：兼容「整数」/「单字段结构体」/「按名取字段」几种返回形态
function V.pickInt(v, field)
  if type(v) == "number" then return v end
  if type(v) == "table" then
    if field ~= nil and type(v[field]) == "number" then return v[field] end
    if type(v.v) == "number" then return v.v end
    if type(v[1]) == "number" then return v[1] end
  end
  return nil
end

V.SAVE_FIELDS = { "das", "arr", "sdf", "lock", "resets", "spawn", "clear", "ghost", "guard", "preset", "pre", "bfcap" }

-- 作者侧固化：把 K.SAVED_TUNE 里的值套到 tune 上（没有局内存档时的默认值）
function V.applySavedTune()
  local s = K.SAVED_TUNE
  if type(s) ~= "table" then return false end
  if s.das then tune.das = s.das end
  if s.arr then tune.arr = s.arr end
  if s.sdf then tune.sdf = s.sdf end
  if s.lock then tune.lock = s.lock; V.ui.lockSlider = s.lock end
  if s.resets then tune.resets = s.resets end
  if s.spawnWait then tune.spawnWait = s.spawnWait end
  if s.clearWait then tune.clearWait = s.clearWait end
  if s.ghost ~= nil then tune.ghost = s.ghost and true or false end
  if s.allMini ~= nil then tune.allMini = s.allMini and true or false end
  if s.physRes ~= nil then tune.physRes = tostring(s.physRes) end
  if s.hardGuard ~= nil then
    tune.hardGuard = s.hardGuard and true or false
    if not tune.hardGuard then tune.hardGuardMs = 0 end     -- 旧存档里「关」= 窗口 0ms
  end
  if s.hardGuardMs then tune.hardGuardMs = s.hardGuardMs end
  if s.preRotate then tune.preRotate = s.preRotate end
  if s.preHold then tune.preHold = s.preHold end
  if s.preMode then          -- 旧存档只有一个预输入开关：两项都继承
    tune.preRotate, tune.preHold = s.preMode, s.preMode
    tune.preMode = nil
  end
  if s.bfCap then tune.bfCap = s.bfCap end
  if s.preset and V.PRESETS[s.preset] ~= nil then V.ui.preset = s.preset end
  V.applyPreset(V.ui.preset or 1)
  V.refreshSettings()
  print("SAVE 使用作者固化默认值 K.SAVED_TUNE")
  return true
end

-- 导出当前手感为一行 Lua，贴回 K.SAVED_TUNE 即可固化（不依赖局内存档）
function V.exportTune()
  local t = string.format(
    "K.SAVED_TUNE = { das = %d, arr = %d, sdf = %d, lock = %d, resets = %d, spawnWait = %d, " ..
    "clearWait = %d, ghost = %s, allMini = %s, hardGuardMs = %d, preset = %d, preRotate = \"%s\", preHold = \"%s\", " ..
    "physRes = \"%s\", bfCap = %d }",
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and "true" or "false", tune.allMini and "true" or "false", math.floor(tonumber(tune.hardGuardMs) or 0),
    V.ui.preset or 1, tune.preRotate or "click", tune.preHold or "click",
    tostring(tune.physRes or "auto"),
    math.floor(tune.bfCap or 14))
  print("SAVE 导出：" .. t)
  if V.ui.exportTx ~= nil then
    V.setText(V.ui.exportTx, t, "2ee6f6")
    V.ui.tipExport = 8.0
  end
  return t
end

function V.loadSettings()
  V.applySavedTune()
  if not V.SAVE_ENABLED then
    V.showSaveOff()
    V.applyPreset(V.ui.preset or 1)
    return
  end
  if game.GetGlobalCustomVariableValue == nil then
    print("SAVE 无读取接口，跳过")
    V.applyPreset(V.ui.preset or 1)   -- 没存档也要应用默认预设
    return
  end
  local CVE = Enum.CustomVariableEntityType
  local got = {}

  -- 方案 A：一个结构体变量 BF_Settings，字段名 das/arr/...（推荐）
  local okA, whole = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, "BF_Settings")
  if okA and type(whole) == "table" then
    for i, f in ipairs(V.SAVE_FIELDS) do got[i] = V.pickInt(whole, f) end
    print("SAVE 读到 BF_Settings（结构体）字段数=" .. tostring(#got))
  else
    -- 方案 B：10 个独立变量 BF_das / BF_arr / ...
    for i, name in ipairs(V.SAVE_VARS) do
      local ok, v = pcall(game.GetGlobalCustomVariableValue, CVE.PlayerSelf, name)
      if ok then got[i] = V.pickInt(v) end
    end
  end

  local n = 0
  for i = 1, #V.SAVE_FIELDS do if got[i] ~= nil then n = n + 1 end end
  if n == 0 then
    print("SAVE 无存档（未配置局内存档 / 首次进入 / 未到 Lv.4），使用默认值")
    if V.DIAG then
      V.setSaveStatus("未配置（需要局内存档 · 奇匠 Lv.4）→ 用默认值", false)
    else
      V.setSaveStatus("未启用（本局设置不会保留到下次进入）", false)
    end
    V.applyPreset(V.ui.preset or 1)   -- 没存档也要应用默认预设
    return
  end
  V.setSaveStatus(string.format("已读取 %d 项（本玩家）", n), true)

  local function applyF(idx, key, target)
    local v = got[idx]
    if v ~= nil and v > 0 then
      if target == "lock" then V.ui.lockSlider = v * V.FRAME_MS
      else tune[key] = v * V.FRAME_MS end
    end
  end
  applyF(1, "das"); applyF(2, "arr"); applyF(3, "sdf")
  applyF(4, nil, "lock")
  if got[5] ~= nil then tune.resets = math.max(0, math.floor(got[5])) end
  applyF(6, "spawnWait"); applyF(7, "clearWait")
  if got[8] ~= nil then tune.ghost = (got[8] ~= 0) end
  if got[9] ~= nil then
    tune.hardGuard = (got[9] ~= 0)
    tune.hardGuardMs = tune.hardGuard and 50 or 0        -- 节点图只存开/关 → 映射成 50ms / 0ms
  end
  if got[10] ~= nil and got[10] >= 1 and got[10] <= #V.PRESETS then
    V.ui.preset = math.floor(got[10])
    V.applyPreset(V.ui.preset)
  end
  if got[11] ~= nil and got[11] >= 1 and got[11] <= #V.PRE_ORDER then
    local pm = V.PRE_ORDER[math.floor(got[11])]
    tune.preRotate, tune.preHold = pm, pm
  end
  if got[12] ~= nil and got[12] >= 8 and got[12] <= 20 then
    tune.bfCap = math.floor(got[12])
  end
  print(string.format("SAVE 已载入 das=%s arr=%s sdf=%s lock=%s resets=%s spawn=%s clear=%s ghost=%s guard=%s preset=%s pre=%s",
    tostring(got[1]), tostring(got[2]), tostring(got[3]), tostring(got[4]), tostring(got[5]),
    tostring(got[6]), tostring(got[7]), tostring(got[8]), tostring(got[9]), tostring(got[10]),
    tostring(tune.preMode)))
  if V.refreshSettings then V.refreshSettings() end
end

-- 切换「实机像素分辨率」后整屏重建：销毁 K.root 的全部子控件 → 按新的 K.PHYS_W 重新 buildView/buildUI。
-- 保留对局状态（board / cur / score 等）与当前界面（设置页 / 游戏中），只重建控件与布局。
function V.rebuildViewForPhys()
  local r = K.root
  if r == nil then return false end
  local screen = (V.ui and V.ui.screen) or "menu"
  local ok, err = pcall(function()
    local kids = nil
    pcall(function() kids = r:GetChildren() end)
    if kids ~= nil then
      -- 先拷贝一份：DestroyClientUIControl 可能会同步改动 GetChildren() 返回的同一张表
      local list = {}
      for i = 1, #kids do list[i] = kids[i] end
      for i = 1, #list do
        local c = list[i]
        if c ~= nil then pcall(function() game.DestroyClientUIControl(c) end) end
      end
    end
    -- view 表上还挂着 4 个加载期绑好的函数（refresh/tick/setOver/actionTip），清数据时保留它们
    local kept = {}
    for _, k in ipairs({ "refresh", "tick", "setOver", "actionTip" }) do kept[k] = view[k] end
    for k in pairs(view) do view[k] = nil end
    for k, v in pairs(kept) do view[k] = v end
    view.hudCache = {}
    V.ui.bindMode = nil              -- 监听都挂在 root 上已随旧 UI 清掉，重新绑一次
    -- 作者固化默认：physRes 必须在 buildView 之前应用（loadSettings 在 buildView 之后才跑）
    if K.SAVED_TUNE ~= nil and K.SAVED_TUNE.physRes ~= nil then tune.physRes = tostring(K.SAVED_TUNE.physRes) end
    V.buildView(r)
    V.buildUI()
    pcall(V.applyEquipHoldKey)
    if V.ui.screen ~= screen then V.showScreen(screen) end
    local okr, errr = pcall(view.refresh)
    if not okr then V.logErr("REBUILD refresh 失败: " .. tostring(errr)) end
  end)
  if not ok then
    V.logErr("REBUILD 失败: " .. tostring(err))
    return false
  end
  print(string.format("VIEW rebuild physRes=%s physK=%.4f designToPhys=%.4f",
    tostring(tune.physRes), K.PHYS_K or 1, K.SCALE * (K.PHYS_K or 1)))
  return true
end

function V.adjust(dir)
  local r = V.ROWS[V.ui.row]
  if r == nil then return end
  if r.bool then
    tune[r.key] = not tune[r.key]
  elseif r.touchSel then
    local n = #V.TOUCH_LAYOUTS
    local cur = V.ui.touchLayout or 1
    cur = cur + dir
    if cur < 1 then cur = n end
    if cur > n then cur = 1 end
    V.ui.touchLayout = cur
    V.layoutTouch(cur)
  elseif r.opts then
    -- r.values 给了「显示名 → 存进 tune 的值」映射；没给就沿用 preMode 的三档
    local vals = r.values or ({ "off", "click", "hold" })
    local cur = 1
    for k, name in ipairs(r.opts) do
      if tune[r.key] == vals[k] then cur = k end
    end
    cur = cur + dir
    if cur < 1 then cur = #r.opts end
    if cur > #r.opts then cur = 1 end
    tune[r.key] = vals[cur]
  elseif r.count then
    local v = (tune[r.key] or 0) + dir
    if v < r.min then v = r.min end
    if v > r.max then v = r.max end
    tune[r.key] = v
  else
    local cur = (r.key == "lock") and (V.ui.lockSlider or tune.lock) or tune[r.key]
    local f = V.framesOf(cur) + dir
    if f < r.minf then f = r.minf end
    if f > r.maxf then f = r.maxf end
    if r.key == "lock" then
      V.ui.lockSlider = f * V.FRAME_MS
      tune.lock = V.ui.lockSlider        -- 滑块值就是设置值；高阶收紧由 lockDelayMs() 运行时取 min
    else
      tune[r.key] = f * V.FRAME_MS
    end
  end
  print(string.format("TUNE %s = %s", r.key, tostring(tune[r.key])))
  V.saveSettings()
  if r.rebuild then
    -- 当前可能正处在某个按钮的点击回调里：推迟到下一帧 OnUpdate 开头再整屏重建。
    V.pendingPhysRebuild = true
  else
    V.refreshSettings()
  end
end

function V.keyAdjust(dir)
  local i = V.ui.krow or 1
  local k = V.KEYMAP[i]
  if k == nil then return end
  local cur = k.binds[1]
  local n = #k.cands
  local pos = 1
  for j = 1, n do
    if k.cands[j] == cur then pos = j break end
  end
  pos = ((pos - 1 + dir) % n) + 1
  k.binds[1] = k.cands[pos]
  local c = nil
  if V.ui.keyHint ~= nil and V.ui.keyHint[i] ~= nil then c = V.ui.keyHint[i][1] end
  if c then pcall(function() c.keyboardKeyCode = Enum.KeyboardKeyCode[k.binds[1]] end) end
  V.ui.bindMode = "menu"
  V.menuBind()
  V.syncTopHints()
  V.layoutTopHints()
  V.syncKeyHints()
  print("KEY " .. k.act .. " -> " .. k.binds[1])
end

function V.startGame()
  local def = V.MODES[V.ui.sel or 1]
  V.ui.mode = def.id                      -- 鼠标点卡片只改 sel，这里统一推导 mode
  -- 联机对战：不直接开局，先进场地（大厅、空场），由场中准备按钮触发握手。
  if def.id == "online" then
    V.netEnterLobby("duel")
    return
  end
  if def.id == "melee_online" then
    V.netEnterLobby("melee")
    return
  end
  -- 其它模式开局前清掉联机待准备 / 对局状态（正常路径下联机对局中不能点这些菜单）
  if V.net.readySent or netMelee or V.net.inMatch or V.net.lobby then V.netAbort() end
  -- 菜单 id → 规则层 mode：垃圾训练复用 backfire 的场地语义；两个 BOT 模式走对人战
  tune.garbageTrain = (def.id == "garbage")
  if def.id == "garbage" then
    tune.mode = "backfire"
  elseif def.id == "bot_quad" or def.id == "bot_hydrogen" then
    tune.mode = "versus"
  else
    tune.mode = def.id
  end
  V.botKind = (def.id == "bot_quad") and "quad" or ((def.id == "bot_hydrogen") and "hydrogen" or nil)
  V.gameSeq = (V.gameSeq or 0) + 1
  V.ui.restartAt, V.ui.restartHint = nil, 0
  V.reseed()
  reset(false)                            -- 先出空场地，第一块留到倒计时结束
  if tune.mode == "master" then level = 20 end   -- 大师：内部 20 级 = M10（engine.js:1786）
  if V.botKind ~= nil and (BFBOT == nil or BFBOT[V.botKind] == nil) then
    -- BOT 还没装配进来（移植中）：不要假装开了对局
    print("BOT 不可用：" .. tostring(V.botKind))
    V.ui.mode = "marathon"; tune.mode = "marathon"; tune.garbageTrain = false
    V.ui.sel = 1
    V.botKind = nil
    if V.ui.menuTip ~= nil then
      V.setText(V.ui.menuTip, "这个 BOT 还没装配进千星版本", "ff5c7a")
      V.ui.tip = 3.0
    end
    V.showScreen("menu")
    return
  end
  -- 对手场地：开局重置 / 非对战模式关掉
  if V.botKind ~= nil then
    botStart(V.botKind, bagSeedIn)
    if view.botLabel ~= nil then
      -- 对手 NEXT 下方信息卡的标题宽度=212；长名（DeepSeek-Quad / Hydrogen-TSpin）会截断，
      -- 用菜单里的难度名即可（原版这里也只有「BOT」+ 卡片）。
      V.setText(view.botLabel, (V.botKind == "quad") and "对手 · 困难" or "对手 · 地狱", "8f9ac4")
    end
    print("BOT start kind=" .. tostring(V.botKind))
  else
    botStop()
  end
  if V.botKind ~= nil then
    -- 电脑端 1v1 人机：原版六列完整布局（HOLD|棋盘|NEXT ×2）；触屏保持紧凑档（对手 H/N 全隐藏）
    V.showDuelLayout()
    V.showBotPanel(true)
  else
    -- 回到单人/训练模式：清掉上一种 1v1 布局；反噬/核弹只让左栏给单条攻击条让位
    if view.meleeActive then V.hideMeleeLayout() end
    V.hideDuelLayout()
    local atkShown = soloBackfireMode() or soloNukeMode()
    V.shiftLeft(atkShown and -26 or 0)
    V.showBotPanel(false)
  end
  view.botKey = {}                             -- 重开时强制整块对手棋盘重画
  if trainingMode() then
    -- 训练场（练习 / 反噬 / 核弹 / 垃圾训练）开局不显示 3-2-1 倒计时（engine.js:1807）
    countdownActive = false
    spawnFirstAfterCountdown()
  else
    startGameCountdown(def.name)
  end
  V.showScreen("playing")
  print("START mode=" .. tostring(V.ui.mode) .. " bot=" .. tostring(V.botKind))
end

function V.buildUI()
  V.ui.menuCtl, V.ui.setCtl = {}, {}
  V.ui.dynHint = {}
  V.ui.modeBg, V.ui.modeTx, V.ui.rowVal = {}, {}, {}
  local M = V.ui.menuCtl
  local S = V.ui.setCtl

  -- 顶栏按钮：游戏中用鼠标点开菜单/设置
  V.ui.hudCtl = {}
  local HC = V.ui.hudCtl
  local function topBtn(x, w, label, fn)
    local bg = V.RECT(x, 10, w, 38, "1b2245", 255, true)
    local tx = V.TEXT(x, 12, w, 34, label, 16, "e8ecff", "Middle")
    local hot = V.hot(x, 10, w, 38, fn)
    if bg ~= nil then HC[#HC + 1] = bg end
    if tx ~= nil then HC[#HC + 1] = tx end
    if hot ~= nil then HC[#HC + 1] = hot end
    return { bg = bg, tx = tx, hot = hot }
  end
  -- 顶栏左半：品牌之后放「菜单 / 设置 / 暂停」；右半整段留给 8 组按键提示
  -- （动态排布，见 V.layoutTopHints；最左只到 x≈654，不会压到按钮）
  V.ui.topBtns = {}
  V.ui.topBtns.menu = topBtn(300, 92, "菜单", function() return V.topMenuClick() end)
  V.ui.topBtns.settings = topBtn(400, 92, "设置", function() V.enterSettings() end)
  V.ui.topBtns.pause = topBtn(500, 92, "暂停", function() V.togglePause() end)

  V.buildOverlay()   -- 暂停 / 结算 / 倒计时遮罩（必须建在菜单遮罩之前，才不会盖在菜单上）
  V.ui.mask = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "070913", 228, true)

  M[#M + 1] = V.TEXT(0, 96, K.DESIGN_W, 76, "方块狂潮", 64, "2ee6f6", "Middle")
  M[#M + 1] = V.TEXT(0, 168, K.DESIGN_W, 30, "BLOCKFALL", 20, "8f9ac4", "Middle")
  M[#M + 1] = V.TEXT(0, 204, K.DESIGN_W, 28,
    "SRS 旋转 · 7-bag 随机 · 幽灵落点 · Lock Delay · T-Spin · B2B · Perfect Clear", 16, "8f9ac4", "Middle")
  V.ui.menuTip = V.TEXT(0, 232, K.DESIGN_W, 26, "", 16, "ff5c7a", "Middle")
  M[#M + 1] = V.ui.menuTip

  -- 10 种模式：2 列 × 5 行卡片（单人 6 种 + 两种 BOT 对手 + 联机 1v1 + 联机混战）。
  -- 最后一行两张并排：左边 1v1，右边 3~8 人混战（不再有横跨列，保持 5 行高度不变）。
  K.MENU_COLS = 2
  K.MENU_CARD_W, K.MENU_CARD_H = 400, 84
  K.MENU_GAP_X, K.MENU_GAP_Y = 20, 12
  local gridW = K.MENU_COLS * K.MENU_CARD_W + (K.MENU_COLS - 1) * K.MENU_GAP_X
  local gridX = (K.DESIGN_W - gridW) / 2
  for i, m in ipairs(V.MODES) do
    local col = (i - 1) % K.MENU_COLS
    local row = math.floor((i - 1) / K.MENU_COLS)
    local x = gridX + col * (K.MENU_CARD_W + K.MENU_GAP_X)
    local y = 258 + row * (K.MENU_CARD_H + K.MENU_GAP_Y)
    local cw = K.MENU_CARD_W
    V.ui.modeBg[i] = V.RECT(x, y, cw, K.MENU_CARD_H, "12172e", 255, true)
    M[#M + 1] = V.ui.modeBg[i]
    M[#M + 1] = V.TEXT(x + 18, y + 10, cw - 36, 38, m.name, 24, "8f9ac4", "Left")
    V.ui.modeTx[i] = M[#M]
    M[#M + 1] = V.TEXT(x + 18, y + 48, cw - 36, 26, m.desc, 16, "5a6488", "Left")
    local idx = i
    M[#M + 1] = V.hot(x, y, cw, K.MENU_CARD_H, function()
      V.ui.sel = idx
      V.refreshMenu()
    end)
  end

  local menuRows = math.ceil(#V.MODES / K.MENU_COLS)
  local gridBottom = 258 + (menuRows - 1) * (K.MENU_CARD_H + K.MENU_GAP_Y) + K.MENU_CARD_H

  -- 人机对战调节（只在选中 BOT 模式时显示）：规则预设 + 对手速度
  V.ui.vsCtl, V.ui.vsChips = {}, {}
  local VS = V.ui.vsCtl
  local vy = gridBottom + 12
  local LAY = K.LABELS or {}
  VS[#VS + 1] = V.TEXT(gridX, vy, 64, 46, "规则", 16, "8f9ac4", "Left")
  local vsPresets = { { id = "lead", name = "领先 2 块" }, { id = "pps", name = "PPS 控速" }, { id = "alt", name = "玩家先放" } }
  for i, p in ipairs(vsPresets) do
    local x = gridX + 66 + (i - 1) * 126
    local bg = V.RECT(x, vy, 120, 46, "1b2245", 255, true)
    local tx = V.TEXT(x, vy, 120, 46, p.name, 16, "8f9ac4", "Middle")
    local hot = V.hot(x, vy, 120, 46, function()
      tune.vsPreset = p.id
      V.refreshVsOptions()
    end)
    VS[#VS + 1] = bg; VS[#VS + 1] = tx; VS[#VS + 1] = hot
    V.ui.vsChips[i] = { bg = bg, tx = tx, id = p.id }
  end
  VS[#VS + 1] = V.TEXT(gridX + 470, vy, 96, 46, "对手速度", 16, "8f9ac4", "Left")
  local decBg = V.RECT(gridX + 570, vy, 44, 46, "2a3358", 255, true)
  local decTx = V.TEXT(gridX + 570, vy, 44, 46, "◀", 22, "2ee6f6", "Middle")
  local ppsTx = V.TEXT(gridX + 616, vy, 76, 46, "1.2", 16, "e8ecff", "Middle")
  local incBg = V.RECT(gridX + 692, vy, 44, 46, "2a3358", 255, true)
  local incTx = V.TEXT(gridX + 692, vy, 44, 46, "▶", 22, "2ee6f6", "Middle")
  local unitTx = V.TEXT(gridX + 744, vy, 76, 46, "块/秒", 16, "8f9ac4", "Left")
  local decHot = V.hot(gridX + 570, vy, 44, 46, function()
    tune.vsPps = math.max(0.2, math.floor(((tune.vsPps or 1.2) - 0.1) * 10 + 0.5) / 10)
    V.refreshVsOptions()
  end)
  local incHot = V.hot(gridX + 692, vy, 44, 46, function()
    tune.vsPps = math.min(8, math.floor(((tune.vsPps or 1.2) + 0.1) * 10 + 0.5) / 10)
    V.refreshVsOptions()
  end)
  VS[#VS + 1] = decBg; VS[#VS + 1] = decTx; VS[#VS + 1] = ppsTx
  VS[#VS + 1] = incBg; VS[#VS + 1] = incTx; VS[#VS + 1] = unitTx
  VS[#VS + 1] = decHot; VS[#VS + 1] = incHot
  V.ui.vsPpsTx = ppsTx
  -- ★ 这些控件也必须进菜单控件列表，否则切换屏幕时不会被隐藏（会一直浮在游戏画面上）
  for i = 1, #VS do M[#M + 1] = VS[i] end

  -- 联机 1v1 状态行（只在选中联机卡片时显示，与上面的 BOT 规则行同一位置）
  V.ui.netCtl = {}
  V.ui.netLine = V.TEXT(gridX, vy, gridW, 46, "", 18, "8f9ac4", "Middle")
  V.ui.netCtl[1] = V.ui.netLine
  M[#M + 1] = V.ui.netLine

  V.ui.startTx = V.btnKey(M, gridX, gridBottom + 72, gridW, 80, "JumpKey", "开始游戏",
    function() V.startGame() end, "1f6f86")
  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.kh(M, gridX + 16, gridBottom + 168, 58, 42, "CraftspersonKey36")
    V.kh(M, gridX + 82, gridBottom + 168, 58, 42, "CraftspersonKey37")
    M[#M + 1] = V.TEXT(gridX + 152, gridBottom + 168, 120, 42, "选择模式", 16, "5a6488", "Left")
  end
  V.btnKey(M, gridX + gridW - 220, gridBottom + 164, 220, 56, "CraftspersonKey18", "设置",
    function() V.enterSettings() end, "2a3358")
  V.refreshVsOptions()

  local OX = K.UI_OX or 0   -- 宽屏手机：固定 1920 居中的设置/触控页元素整体平移
  S[#S + 1] = V.RECT(420, 90, K.DESIGN_W - 840, K.DESIGN_H - 180, "12172e", 255, true)
  S[#S + 1] = V.TEXT(0, 110, K.DESIGN_W, 44, "设置 · 手感参数", 32, "e8ecff", "Middle")
  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.hintLine(S, 158, {
      { code = "CraftspersonKey36", w = 58 },
      { code = "CraftspersonKey37", w = 58 },
      { text = "选择", tw = 60 },
      { code = "CraftspersonKey38", w = 58 },
      { code = "CraftspersonKey39", w = 58 },
      { text = "调整", tw = 60 },
    }, 40)
  else
    -- 触屏设备：改成一句人话（不出现任何键名）
    S[#S + 1] = V.TEXT(420, 158, K.DESIGN_W - 840, 44, "点每行右侧的箭头调整", 16, "5a6488", "Middle")
  end
  -- 设备相关入口：同一个位置只放一个 —— 触屏设备给「触屏布局」，键鼠设备给「键位设置」。
  -- （触屏设备上不放键盘提示，所以这里用纯按钮；键鼠设备保留键位提示）
  if V.ui ~= nil and V.ui.touchDevice then
    S[#S + 1] = V.RECT(OX + 700, 884, 250, 56, "2a3358", 255, true)
    S[#S + 1] = V.TEXT(OX + 700, 884, 250, 56, "触屏布局", 20, "e8ecff", "Middle")
    S[#S + 1] = V.hot(OX + 700, 884, 250, 56, function()
      V.ui.touchPreset = V.ui.touchLayout or 1
      V.ui.touchSel = { block = "L", col = 0, row = 0 }
      V.showScreen("touchpage")
    end)
  else
    V.btnKey(S, OX + 700, 884, 250, 56, "InteractKey", "键位设置", function()
      V.ui.krow = 1
      V.showScreen("keys")
    end)
  end
  -- 「导出默认」暂时隐藏（用户 2026-12-14 要求）：功能还在，作者可用 BF.exportTune() 取那一行。
  -- 要恢复界面就把下面三行取消注释，并去掉上面按钮的 700 位置冲突。
  -- S[#S + 1] = V.RECT(440, 744, 250, 60, "2a3358", 255, true)
  -- S[#S + 1] = V.TEXT(440, 744, 250, 60, "导出默认", 20, "e8ecff", "Middle")
  -- S[#S + 1] = V.hot(440, 744, 250, 60, function() V.exportTune() end)
  -- 存档状态：让「每名玩家的设置有没有真的存下来」在真机上一眼可见
  V.ui.saveStatusTx = V.TEXT(420, 946, K.DESIGN_W - 840, 24, V.saveStatus or "", 16, "ffd23f", "Middle")
  S[#S + 1] = V.ui.saveStatusTx
  V.btnKey(S, OX + 980, 884, 240, 56, "JumpKey", "返回", function()
    V.leaveSettings()
  end)
  for i, r in ipairs(V.ROWS) do
    -- 17 行（含 All-Mini、实机像素分辨率）：行距 40（按钮 38 高、文字和按钮同一条中线），行块 200..880，底部按钮 884
    local y = 200 + (i - 1) * 40
    S[#S + 1] = V.TEXT(OX + 560, y, 430, 40, r.label, 24, "8f9ac4", "Left")
    V.ui.rowVal[i] = V.TEXT(OX + 1000, y, 200, 40, "", 24, "e8ecff", "Right")
    S[#S + 1] = V.ui.rowVal[i]
    -- 按钮 54×38：在行内垂直居中（y+1 .. y+39，中心 y+20 = 文字中心），行距 40 不会叠
    S[#S + 1] = V.RECT(OX + 1224, y + 1, 54, 38, "2a3358", 255, true)
    S[#S + 1] = V.RECT(OX + 1286, y + 1, 54, 38, "2a3358", 255, true)
    -- 文字框给到 64 宽、以 54 宽的按钮为中心（32 = 64/2，按钮中心 1251 / 1313）：
    -- 真机上过窄的文字框整行不渲染，所以框比底板宽一点，文字仍然居中
    S[#S + 1] = V.TEXT(OX + 1219, y + 1, 64, 38, "◀", 26, "2ee6f6", "Middle")
    S[#S + 1] = V.TEXT(OX + 1281, y + 1, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    S[#S + 1] = V.hot(OX + 1219, y, 64, 40, function() V.ui.row = idx; V.adjust(-1) end)
    S[#S + 1] = V.hot(OX + 1281, y, 64, 40, function() V.ui.row = idx; V.adjust(1) end)
  end
  S[#S + 1] = V.hot(OX + 660, 88, 600, 44, function() V.ui.krow = 1; V.showScreen("keys") end)

  -- ---- 键位页 ----
  local KS = {}
  V.ui.keysCtl = KS
  V.ui.keyHint = {}
  KS[#KS + 1] = V.RECT(420, 90, K.DESIGN_W - 840, K.DESIGN_H - 180, "12172e", 255, true)
  KS[#KS + 1] = V.TEXT(0, 110, K.DESIGN_W, 44, "设置 · 键位", 32, "e8ecff", "Middle")
  V.hintLine(KS, 158, {
    { code = "CraftspersonKey36", w = 58 },
    { code = "CraftspersonKey37", w = 58 },
    { text = "选择", tw = 60 },
    { code = "CraftspersonKey38", w = 58 },
    { code = "CraftspersonKey39", w = 58 },
    { text = "换键", tw = 60 },
  }, 40)
  V.btnKey(KS, OX + 700, 790, 250, 56, "InteractKey", "切换预设", function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  V.btnKey(KS, OX + 980, 790, 240, 56, "JumpKey", "返回", function() V.showScreen("settings") end, "2a3358")
  -- 鼠标右键（SprintKey）实际也能由左 Shift 触发；按键提示控件显示不出左 Shift，只能硬编码文字
  V.ui.shiftNote = V.TEXT(0, 856, K.DESIGN_W, 32,
    "千星奇域默认键位下，鼠标右键可由左Shift触发", 18, "5a6488", "Middle")
  KS[#KS + 1] = V.ui.shiftNote
  -- 预设切换行
  KS[#KS + 1] = V.RECT(OX + 740, 206, 440, 50, "2a3358", 255, true)
  V.ui.presetTx = V.TEXT(OX + 740, 206, 440, 50, "预设：" .. V.PRESETS[V.ui.preset or 1].name, 24, "2ee6f6", "Middle")
  KS[#KS + 1] = V.ui.presetTx
  KS[#KS + 1] = V.hot(OX + 740, 204, 440, 54, function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  for i, k in ipairs(V.KEYMAP) do
    local y = 262 + (i - 1) * 46   -- 11 行（含撤销/重做）压到 262..722，给底部按钮（790）和说明（856）让位
    KS[#KS + 1] = V.TEXT(OX + 600, y, 330, 46, k.label, 24, "8f9ac4", "Left")
    V.ui.keyHint[i] = {}
    for slot = 1, 2 do
      local x = OX + 960 + (slot - 1) * 78
      local ok, c = pcall(game.InstantiateClientUIControl, K.KEYHINT_PREFAB, K.root)
      if ok and c ~= nil then
        local l, t, r2, b2 = V.snapRect(x, y, 72, 44)
        local code = k.binds[slot]
        pcall(function()
          c:SetPivot(0.5, 0.5)
          c:SetAnchorMin(0.5, 0.5)
          c:SetAnchorMax(0.5, 0.5)
          c:SetAnchoredPosition(V.OFFX((l + r2) / 2), V.OFFY((t + b2) / 2))
          c:SetSizeDelta(r2 - l, b2 - t)
          if code ~= nil and Enum.KeyboardKeyCode[code] ~= nil then
            c.keyboardKeyCode = Enum.KeyboardKeyCode[code]
          end
          c:SetActive(true)
          c:SetVisible(false)
        end)
        V.ui.keyHint[i][slot] = c
        KS[#KS + 1] = c
      end
    end
    -- 行距 46：按钮 54×38（y+2 .. y+40，中心 y+21 与文字同心中）
    KS[#KS + 1] = V.RECT(OX + 1136, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.RECT(OX + 1198, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.TEXT(OX + 1131, y + 2, 64, 38, "◀", 26, "2ee6f6", "Middle")
    KS[#KS + 1] = V.TEXT(OX + 1193, y + 2, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    KS[#KS + 1] = V.hot(OX + 1131, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(-1) end)
    KS[#KS + 1] = V.hot(OX + 1193, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(1) end)
  end
  KS[#KS + 1] = V.hot(420, 90, K.DESIGN_W - 840, 60, function() V.showScreen("settings") end)


  -- ---------------------------------------------------------------- 触屏按键布局页
  -- 独立一页：切预设 / 选格子 / 改该格子的动作 / 可视化预览
  -- ★ 预览直接画在**运行时按钮的位置**上（左右下角、正方形、同样的格距），见 V.touchGeo
  -- ★ 背景**半透明**：编辑时要能看见背后的场地 / 对手面板，才能判断按钮位置对不对
  --   （用户 2026-12-14 要求）。所有编辑控件收进顶部一块面板，下半屏留空。
  local TP = {}
  V.ui.touchPageCtl = TP
  -- 这两个值决定「编辑时能看见多少场地」：dim 越小越透，panel 越矮遮挡越少
  V.TOUCH_PAGE = { dim = 80, panel = { OX + 240, 52, 1440, 336 }, panelAlpha = 205 }
  TP[#TP + 1] = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "06080f", V.TOUCH_PAGE.dim, true)
  TP[#TP + 1] = V.RECT(V.TOUCH_PAGE.panel[1], V.TOUCH_PAGE.panel[2],
    V.TOUCH_PAGE.panel[3], V.TOUCH_PAGE.panel[4], "0b1022", V.TOUCH_PAGE.panelAlpha, true)
  TP[#TP + 1] = V.TEXT(0, 66, K.DESIGN_W, 44, "设置 · 触屏按键布局", 28, "e8ecff", "Middle")
  TP[#TP + 1] = V.TEXT(0, 112, K.DESIGN_W, 30, "点格子选中，再点下面的动作；改动立即生效", 16, "8f9ac4", "Middle")

  -- 预设：4 个可点的块（触屏页不用键盘提示）
  TP[#TP + 1] = V.TEXT(OX + 280, 156, 80, 30, "预设", 16, "8f9ac4", "Left")
  V.ui.touchPresetChips = {}
  local prevW, prevGap = 168, 10
  for i = 1, #V.TOUCH_LAYOUTS do
    local x = OX + 370 + (i - 1) * (prevW + prevGap)
    local bg = V.RECT(x, 152, prevW, 52, "1b2245", 235, true)
    local tx = V.TEXT(x, 152, prevW, 52, V.TOUCH_LAYOUTS[i].name, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 152, prevW, 52, function()
      V.ui.touchPreset = i
      V.applyTouchPreset(i)
      V.refreshTouchPage()
    end)
    V.ui.touchPresetChips[i] = { bg = bg, tx = tx }
  end

  -- 预览格子池：位置/大小由 V.touchGeo（= 运行时几何）决定，这里只建池子
  V.ui.touchPageSlots = {}
  V.ui.touchPageHot = {}
  for _, blk in ipairs({ "L", "R" }) do
    for r = 0, 2 do
      for c = 0, 2 do
        local key = blk .. ":" .. c .. "," .. r
        local bg = V.RECT(0, 0, 10, 10, "1b2245", 235, false)
        local tx = V.TEXT(0, 0, 10, 10, "", 20, "e8ecff", "Middle")
        local hot = V.hot(0, 0, 10, 10, function()
          V.ui.touchSel = { block = blk, col = c, row = r }
          V.refreshTouchPage()
        end)
        V.ui.touchPageSlots[key] = { bg = bg, tx = tx, block = blk, col = c, row = r }
        V.ui.touchPageHot[key] = hot
        TP[#TP + 1] = bg
        TP[#TP + 1] = tx
        TP[#TP + 1] = hot
      end
    end
  end
  V.ui.touchPageLabelL = V.TEXT(56, 630, 300, 30, "左手块", 16, "8f9ac4", "Left")
  V.ui.touchPageLabelR = V.TEXT(K.DESIGN_W - 356, 630, 300, 30, "右手块", 16, "8f9ac4", "Right")
  TP[#TP + 1] = V.ui.touchPageLabelL
  TP[#TP + 1] = V.ui.touchPageLabelR

  -- 动作选择：9 个块（8 个动作 + 空），点一下赋给当前选中的格子
  V.ui.touchActChips = {}
  local actOrder = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }
  local chipW = 118
  local actW = #actOrder * chipW + (#actOrder - 1) * 8
  local actX = OX + 370
  TP[#TP + 1] = V.TEXT(OX + 280, 224, 96, 30, "动作", 16, "8f9ac4", "Left")
  for i, act in ipairs(actOrder) do
    local x = actX + (i - 1) * (chipW + 8)
    local bg = V.RECT(x, 220, chipW, 52, "1b2245", 235, true)
    local label = (act == "") and "空" or (V.TOUCH_LABEL[act] or act)
    local tx = V.TEXT(x, 220, chipW, 52, label, 16, "8f9ac4", "Middle")
    TP[#TP + 1] = bg
    TP[#TP + 1] = tx
    TP[#TP + 1] = V.hot(x, 220, chipW, 52, function()
      local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
      V.touchAssign(sel.block, sel.col, sel.row, act)
    end)
    V.ui.touchActChips[i] = { bg = bg, tx = tx, act = act }
  end

  V.ui.touchApplyTx = V.TEXT(OX + 280, 282, 1360, 30, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  TP[#TP + 1] = V.TEXT(OX + 280, 322, 1360, 28,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")
  -- 返回：纯按钮，放在顶部面板右上角（不占下半屏，避免挡住场地）
  TP[#TP + 1] = V.RECT(OX + 1540, 66, 110, 60, "2a3358", 255, true)
  TP[#TP + 1] = V.TEXT(OX + 1540, 66, 110, 60, "返回", 20, "e8ecff", "Middle")
  TP[#TP + 1] = V.hot(OX + 1540, 66, 110, 60, function() V.enterSettings() end)

  V.ui.menuCtl, V.ui.setCtl = M, S
  -- 触屏按钮（移动端才显示）：先建好，按设备类型决定是否显示
  V.buildTouch()
  V.showTouch(V.ui.touchDevice and V.ui.screen == "playing")
  print(string.format("TOUCH 触屏按钮=%s 布局=%s",
    V.ui.touchDevice and "on" or "off",
    (V.TOUCH_LAYOUTS[V.ui.touchLayout or 1] or {}).name or "?"))
  V.syncTopHints()
  V.showScreen("menu")
  print(string.format("UI ready menu=%d settings=%d", #M, #S))
end

function V.uiAction(act)
  if V.ui.screen == "settings" then
    if act == "cw" then V.ui.row = math.max(1, V.ui.row - 1); V.refreshSettings()
    elseif act == "soft" then V.ui.row = math.min(#V.ROWS, V.ui.row + 1); V.refreshSettings()
    elseif act == "left" then V.adjust(-1)
    elseif act == "right" then V.adjust(1)
    elseif act == "hold" then V.ui.krow = 1; V.showScreen("keys")
    elseif act == "hard" or act == "pause" then
      V.leaveSettings()
    end
    return true
  end
  if V.ui.screen == "touchpage" then
    local map = V.touchActive()
    local sel = V.ui.touchSel or { block = "L", col = 0, row = 0 }
    V.ui.touchSel = sel
    local cols = map and map.cols or 2
    local rows = map and map.rows or 2
    if act == "left" then
      sel.col = sel.col - 1
      if sel.col < 0 then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = cols - 1
      end
    elseif act == "right" then
      sel.col = sel.col + 1
      if sel.col >= cols then
        sel.block = (sel.block == "L") and "R" or "L"
        sel.col = 0
      end
    elseif act == "cw" then
      sel.row = sel.row - 1; if sel.row < 0 then sel.row = rows - 1 end
    elseif act == "soft" then
      sel.row = sel.row + 1; if sel.row >= rows then sel.row = 0 end
    elseif act == "hard" then
      V.touchCycle(sel.block, sel.col, sel.row, 1)
      return true
    elseif act == "flip" then
      V.touchCycle(sel.block, sel.col, sel.row, -1)
      return true
    elseif act == "hold" then
      V.ui.touchPreset = ((V.ui.touchPreset or 1) % #V.TOUCH_LAYOUTS) + 1
      V.applyTouchPreset(V.ui.touchPreset)
      V.refreshTouchPage()
      return true
    elseif act == "pause" then
      V.enterSettings()
      return true
    end
    V.refreshTouchPage()
    return true
  end
  if V.ui.screen == "keys" then
    if act == "cw" then V.ui.krow = math.max(1, (V.ui.krow or 1) - 1)
    elseif act == "soft" then V.ui.krow = math.min(#V.KEYMAP, (V.ui.krow or 1) + 1)
    elseif act == "left" then V.keyAdjust(-1)
    elseif act == "right" then V.keyAdjust(1)
    elseif act == "hold" then
      local cur = V.ui.preset or 1
      V.applyPreset((cur % #V.PRESETS) + 1)
    elseif act == "hard" or act == "pause" then V.enterSettings() end
    return true
  end
  if V.ui.screen == "menu" then
    if act == "cw" then V.ui.sel = math.max(1, V.ui.sel - 1); V.refreshMenu()
    elseif act == "soft" then V.ui.sel = math.min(#V.MODES, V.ui.sel + 1); V.refreshMenu()
    elseif act == "hard" then
      V.ui.mode = V.MODES[V.ui.sel].id
      V.startGame()
    elseif act == "hold" or act == "pause" then V.enterSettings() end
    return true
  end
  return false
end

-- 重开防误触（engine.js:7840-7885）：对局中需 2 秒内连按两次；未开局/已结束直接重开
function V.requestRestart()
  if netMelee or V.net.inMatch then
    if V.net.ended then V.netReturnToLobby() else print("NET 联机对局中不能重开") end
    return
  end
  local live = (cur ~= nil and running and not over)
  if not live then V.startGame(); print("RESTART (not live)"); return end
  local now = playMs
  if V.ui.restartAt ~= nil and (now - V.ui.restartAt) < 2000 then
    V.ui.restartAt = nil
    V.ui.restartHint = 0
    V.startGame()
    print("RESTART (confirmed)")
  else
    V.ui.restartAt = now
    V.ui.restartHint = 2.0
    print("RESTART armed: 2 秒内再按一次")
  end
end

function V.doAction(act)
  if V.uiAction(act) then return true end
  -- 联机大厅（空场地 + 场中准备按钮）：键盘/玩法输入一律忽略，只响应遮罩按钮点击
  if V.net.lobby then return true end
  -- 暂停 / 已结束时只保留「继续 / 重开」，其余操作全部忽略（engine.js:7433 同口径），
  -- 否则暂停中还能左右移动 / 消行，恢复后与暂停前不一致。
  if paused or over then
    if act == "pause" then V.togglePause()
    elseif act == "restart" then V.requestRestart() end
    return true
  end
  if act == "left" then pressShift("L")
  elseif act == "right" then pressShift("R")
  elseif act == "cw" then
    pressPre("cw"); tryRotate(1)
  elseif act == "ccw" then
    pressPre("ccw"); tryRotate(-1)
  elseif act == "flip" then tryRotate180()
  elseif act == "hard" then hardDrop(false)
  elseif act == "hold" then
    pressPre("hold"); doHold()
  elseif act == "soft" then held.soft = true
  elseif act == "pause" then V.togglePause()
  elseif act == "restart" then V.requestRestart()
  elseif act == "undo" then undoAction()
  elseif act == "redo" then redoAction()
  end
  refreshView()
  return true
end

function V.endAction(act)
  if act == "left" then releaseShift("L")
  elseif act == "right" then releaseShift("R")
  elseif act == "soft" then held.soft = false
  elseif act == "cw" or act == "ccw" or act == "hold" then releasePre(act) end
  return true
end

-- 菜单/设置/键位页：固定用方向键 + 空格 + F + P（不随预设变化）
V.MENU_KEYS = {
  { ev = "KeyboardCraftspersonKey36Down", act = "cw" },
  { ev = "KeyboardCraftspersonKey37Down", act = "soft" },
  { ev = "KeyboardCraftspersonKey38Down", act = "left" },
  { ev = "KeyboardCraftspersonKey39Down", act = "right" },
  { ev = "KeyboardJumpKeyDown", act = "hard" },
  { ev = "KeyboardInteractKeyDown", act = "hold" },
  { ev = "KeyboardCraftspersonKey18Down", act = "pause" },
}

function V.menuBind()
  local r = K.root
  if r == nil then return end
  pcall(function() r:RemoveAllKeyEventListeners() end)
  local n = 0
  for _, b in ipairs(V.MENU_KEYS) do
    local ev = Enum.KeyEventType[b.ev]
    if ev then
      pcall(function() r:AddKeyEventListener(ev, function() return V.doAction(b.act) end) end)
      n = n + 1
    end
  end
  print("INPUT menu-bind " .. n .. "/" .. #V.MENU_KEYS)
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MENU)
    print("INPUT menu-pad " .. pn .. "/" .. #V.PAD_MENU)
  end
end

-- ---------------------------------------------------------------- 手柄（通用布局）
-- 千星只给**一套**物理手柄键位（Enum.ControllerKeyCode 是固定映射），拿不到品牌/布局，
-- 所以按「物理方位」对位触屏的「十字键」预设（用户 2026-12-14 要求）：
--   左手块（十字键）：上=硬降 下=软降 左=左移 右=右移
--   右手块（ABXY）  ：Y(上)=180° X(左)=暂存 B(右)=顺旋 A(下)=逆旋
--   肩键            ：RB=暂停 LT=重开（重开仍要 2 秒内两次）
V.PAD_MAP = {
  { ev = "ControllerCharacterSkill3Key", act = "hard" },    -- 十字键上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 十字键下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 十字键左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 十字键右
  { ev = "ControllerCharacterSkill2Key", act = "flip" },    -- Y（上）
  { ev = "ControllerInteractKey",        act = "hold" },    -- X（左）
  { ev = "ControllerNormalAttackKey",    act = "cw" },      -- B（右）
  { ev = "ControllerJumpKey",            act = "ccw" },     -- A（下）
  { ev = "ControllerSprintKey",          act = "pause" },   -- RB
  { ev = "ControllerCraftspersonKey3",   act = "restart" }, -- LT
}
-- 菜单/设置页里的手柄映射（方向选择 + 确认/返回）
V.PAD_MENU = {
  { ev = "ControllerCharacterSkill3Key", act = "cw" },      -- 上
  { ev = "ControllerCraftspersonKey2",   act = "soft" },    -- 下
  { ev = "ControllerCraftspersonKey1",   act = "left" },    -- 左
  { ev = "ControllerCharacterSkill4Key", act = "right" },   -- 右
  { ev = "ControllerJumpKey",            act = "hard" },    -- A：确认 / 开始
  { ev = "ControllerNormalAttackKey",    act = "pause" },   -- B：返回 / 暂停
  { ev = "ControllerInteractKey",        act = "hold" },    -- X：设置
}
-- 顶栏提示用的手柄图标（同一个动作对应的 ControllerKeyCode）
V.PAD_HINT = {
  left = "CraftspersonKey1", right = "CharacterSkill4Key",
  hard = "CharacterSkill3Key", soft = "CraftspersonKey2",
  flip = "CharacterSkill2Key", hold = "InteractKey",
  cw = "NormalAttackKey", ccw = "JumpKey",
  pause = "SprintKey", restart = "CraftspersonKey3",
}
function V.padCodeForAct(act) return V.PAD_HINT[act] end

-- 绑一组手柄按键（Down → doAction / Up → endAction，与键鼠、触屏同一条路径）
function V.bindPad(r, list)
  if r == nil or Enum == nil or Enum.KeyEventType == nil then return 0 end
  local n = 0
  for _, b in ipairs(list or V.PAD_MAP) do
    local d = Enum.KeyEventType[b.ev .. "Down"]
    local u = Enum.KeyEventType[b.ev .. "Up"]
    if d ~= nil then
      pcall(function() r:AddKeyEventListener(d, function() return V.doAction(b.act) end) end)
      n = n + 1
    end
    if u ~= nil then
      pcall(function() r:AddKeyEventListener(u, function() return V.endAction(b.act) end) end)
    end
  end
  return n
end

function V.rebind()
  local r = K.root
  if r == nil then return end
  pcall(function() r:RemoveAllKeyEventListeners() end)
  local n = 0
  local used = {}
  for _, k in ipairs(V.KEYMAP) do
    for bi = 1, #k.binds do
      local nm = k.binds[bi]
      local evName = "Keyboard" .. nm
      local downEv = Enum.KeyEventType[evName .. "Down"]
      local upEv = Enum.KeyEventType[evName .. "Up"]
      if downEv == nil then
        print("WARN 无效键位: " .. tostring(nm))
      elseif used[evName] then
        print("WARN 键位冲突已跳过: " .. nm .. " (" .. k.act .. ")")
      else
        used[evName] = true
        pcall(function()
          r:AddKeyEventListener(downEv, function() return V.doAction(k.act) end)
        end)
        n = n + 1
        if upEv then
          pcall(function()
            r:AddKeyEventListener(upEv, function() return V.endAction(k.act) end)
          end)
        end
      end
    end
  end
  pcall(function()
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey18Down"], function() return V.doAction("pause") end)
  end)
  if K.TEST_NET_KEYS then
    -- 联机自测钩子（默认关闭；模拟器 E2E 才把 K.TEST_NET_KEYS 置 true）
    pcall(function()
      local e43 = Enum.KeyEventType["KeyboardCraftspersonKey43Down"]
      local e42 = Enum.KeyEventType["KeyboardCraftspersonKey42Down"]
      if e43 then r:AddKeyEventListener(e43, function() V.netTestPrep(); return true end) end
      if e42 then r:AddKeyEventListener(e42, function() V.netTestTopout(); return true end) end
    end)
  end
  print(string.format("INPUT rebind %d/%d", n, #V.KEYMAP))
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MAP)
    print(string.format("INPUT pad %d/%d（通用手柄，照触屏「十字键」）", pn, #V.PAD_MAP))
  end
end

-- ============================================================ 16. 联机 1v1（混战规则）
-- 千星没有服务端 Lua，只有「客户端信号 → 服务端节点图 → 客户端信号」这一条中继。
-- 服务端图：收到 BF_Atk(rows:int, meta:string, target:string) → 发 BF_Hit 同参（3 个参数原样透传）。
-- target 是「目标接收方 token」：空串 = 广播；A（攻击）与 S（快照）**必须指定一位目标**；
-- R/X/O 是广播（target=""）。接收端在 V.netOnHit 里先按 target 过滤：非空且不是我就直接丢掉。
-- 旧的 2 参中继（只透传 rows/meta）也兼容：此时 A 的目标从 meta 的 A|from|to 回退取得，仍强制必须是我。
-- 第二个字符串参数 = 带类型的协议文本：
--   R|token                     准备（每秒重发一次，直到开局/取消）
--   X|token                     取消准备
--   S|token|seq|board|cur|pieces|lines|score   状态快照（默认 5Hz）
--   O|token                     已顶出（出局）
--   A|fromToken|toToken        攻击（rows = 行数；500ms 待生效由接收方本地计时）
-- board：20 行 × 10 列的可见棋盘（I/J/L/O/S/T/Z/G/'.'，行间 "/"）；cur："type,rot,x,y" 或 "-"。
-- 双方用自己生成的 token 区分（token 在 OnStart randomseed 之后重新生成，带 os.clock 熵）。

function V.netSend(meta, rows, target)
  if game == nil or game.ServerSignal == nil then return end
  local sig = game.ServerSignal("BF_Atk")
  if sig == nil then return end
  sig:AddInt(rows or 0)
  sig:AddString(meta)
  sig:AddString(target or "")   -- 第 3 个字符串参数：目标接收方 token；"" = 广播
  sig:SendSignal()
end

-- 本模式还差多少名已准备对手才开局。
-- duel：固定 1；melee：BF_Players 明确给出 3~8 人时是 N-1，否则 nil（靠已发现的 peer 数兜底）。
function V.netWantPeers()
  local n = V.playerCount or 1
  if V.netIsMelee() then
    if n >= 3 and n <= 8 then return n - 1 end
    return nil
  end
  return 1
end

-- 混战里按「第一次见到这个 token」的次序占一块面板（最多 7 块，与网页 layoutBots 同上限）。
function V.netOrderAdd(from)
  local N = V.net
  if not V.netIsMelee() then return false end
  for i = 1, #N.order do if N.order[i] == from then return false end end
  if #N.order >= V.MELEE_MAX then return false end
  N.order[#N.order + 1] = from
  return true
end

function V.netEnsurePeer(from)
  local N = V.net
  local p = N.peers[from]
  local fresh = false
  if p == nil then
    p = { token = from, wins = 0, alive = true }
    N.peers[from] = p
    fresh = true
  end
  local added = false
  if V.netIsMelee() then added = V.netOrderAdd(from) end
  if fresh or added then
    N.lastNewPeerAt = N.clock
  end
  return p, (fresh or added)
end

function V.netAlivePeers()
  local N = V.net
  local out = {}
  if V.netIsMelee() then
    for i = 1, #N.order do
      local p = N.peers[N.order[i]]
      if p ~= nil and p.alive ~= false then out[#out + 1] = p end
    end
  else
    local p = N.opponent ~= nil and N.peers[N.opponent] or nil
    if p ~= nil and p.alive ~= false then out[1] = p end
  end
  return out
end

function V.netMeleeShownCount()
  local N = V.net
  if not V.netIsMelee() then return 0 end
  if not (N.lobby or netMelee) then return 0 end
  local live = #(N.order or {})
  local n = math.max(2, live)
  local want = V.netWantPeers()
  if want ~= nil then n = math.max(n, want) end
  return math.min(V.MELEE_MAX, n)
end

function V.netSendAttack(rows)
  local N = V.net
  if not (netMelee and N.inMatch) or N.ended then return end
  local n = math.floor(tonumber(rows) or 0)
  if n <= 0 then return end
  local target = N.opponent
  if V.netIsMelee() then
    -- 原版 melee.js routeAttack：存活对手里随机选一个；淘汰者不再成为目标
    local alive = V.netAlivePeers()
    if #alive == 0 then return end
    target = alive[math.random(1, #alive)].token
  end
  if target == nil then return end
  N.lastTarget = target
  -- 攻击同时写进 meta（A|from|to）与第 3 个参数 target（中继广播，接收端按 target 过滤）
  V.netSend("A|" .. myToken .. "|" .. target, n, target)
  print(string.format("NET ATK +%d → %s", n, tostring(target)))
end
meleeSendAttack = function(rows) V.netSendAttack(rows) end

function V.netSetPanelFlash(on)
  if view.botBgOuter == nil then return end
  -- 只亮对手场地的外框（2px 边缘）；内部底板/棋盘背景保持原色，不能整块场地变黄。
  pcall(function() view.botBgOuter.imageColor = V.col(on and "a89a2e" or "242c4d") end)
end

function V.netReadyPeers()
  local n, only = 0, nil
  for tok, p in pairs(V.net.peers) do
    if p.ready then n = n + 1; only = tok end
  end
  return n, only
end

function V.netCheckStart()
  local N = V.net
  if not N.readySent or N.inMatch or netMelee then return end
  local n, only = V.netReadyPeers()
  if V.netIsMelee() then
    local want = V.netWantPeers()
    local ready = false
    if want ~= nil then
      if n > want then
        N.tooMany = true
        if N.startAt ~= nil then
          N.startAt = nil
          print("NET 准备人数超过本局人数 → 暂不开局")
        end
      else
        N.tooMany = false
        -- 全员就绪：自己 ready + want 名对手 ready
        ready = (n == want and want >= 2)
      end
    else
      -- BF_Players 未配置：只能在「已发现的对手全部就绪且至少 2 人」时兜底。
      -- 想严格按房间人数 3~8 等齐，必须在服务端节点图写 BF_Players（见交接）。
      N.tooMany = false
      local totalKnown = 0
      for _ in pairs(N.peers) do totalKnown = totalKnown + 1 end
      ready = (n >= 2 and n == totalKnown)
    end
    if ready then
      if N.startAt == nil then
        N.startAt = N.clock + 0.8
        print(string.format("NET ALL READY peers=%d mode=melee → start in 0.8s", n))
        V.refreshNetLine()
      end
    elseif N.startAt ~= nil then
      N.startAt = nil
      print("NET PEER NOT READY → cancel start")
    end
  elseif n > 1 then
    N.tooMany = true
    if N.startAt ~= nil then N.startAt = nil; N.opponent = nil; print("NET 超过 2 名玩家准备 → 暂不开局") end
  elseif n == 1 then
    N.tooMany = false
    if N.startAt == nil then
      N.startAt = N.clock + 0.8
      N.opponent = only
      print("NET BOTH READY opponent=" .. tostring(only) .. " → start in 0.8s")
      V.refreshNetLine()
    end
  else
    N.tooMany = false
  end
end

function V.netStartReady()
  local N = V.net
  if N.readySent then V.netCancelReady(); return end
  if not N.lobby then return end   -- 准备只能在大厅（场地已显示）里点
  local pc = V.playerCount or 1
  local blocked = false
  if V.netIsMelee() then
    blocked = (pc == 2 or pc > 8)
  else
    blocked = (pc > 2)
  end
  if blocked then
    V.ui.tip = 3.0
    local msg
    if V.netIsMelee() then
      msg = (pc == 2) and "联机混战至少需要 3 名玩家；2 人请选 1v1"
        or ("联机混战最多支持 8 名玩家（当前 " .. tostring(pc) .. " 人）")
    else
      msg = "1v1 联机需要恰好 2 名在场玩家（当前 " .. tostring(pc) .. " 人）"
    end
    if V.ui.menuTip ~= nil then
      V.setText(V.ui.menuTip, msg, "ff5c7a")
    end
    print("NET ready blocked players=" .. tostring(pc) .. " mode=" .. tostring(N.mode))
    return
  end
  N.readySent = true
  N.lastReadyAt = N.clock
  N.tooMany = false
  V.netSend("R|" .. myToken)
  print("NET READY sent token=" .. tostring(myToken))
  V.netCheckStart()
  V.refreshNetLine()
  V.syncOverlay()   -- 如果此刻在 playing 屏（view.tick 外调用时）也立刻刷新遮罩文案
end

function V.netCancelReady()
  local N = V.net
  if not N.readySent then return end
  N.readySent = false
  N.startAt = nil
  N.opponent = nil
  N.tooMany = false
  V.netSend("X|" .. myToken)
  print("NET READY cancel")
  V.refreshNetLine()
  V.syncOverlay()
end

function V.netAbort()
  local N = V.net
  if N.readySent then V.netSend("X|" .. myToken) end
  N.readySent = false
  N.startAt = nil
  N.lastReadyAt = nil
  N.tooMany = false
  N.opponent = nil
  N.lobby = false
  N.viewPeer = nil
  N.peers = {}
  N.inMatch = false
  N.ended = false
  N.result = nil
  N.place = nil
  N.selfOut = false
  N.panel = nil
  N.srcFlash = 0
  N.order = {}
  N.place = nil
  netMelee = false
  V.netSetPanelFlash(false)
  if view.duelActive then V.hideDuelLayout() end
  V.showBotPanel(false)
  if view.meleeActive then V.hideMeleeLayout() end
  V.shiftLeft(0)
  V.refreshNetLine()
end

function V.netNewPanel()
  local pb = {}
  for r = 0, TOT - 1 do
    local row = {}
    for c = 0, COLS - 1 do row[c + 1] = 0 end
    pb[r + 1] = row
  end
  return { board = pb, cur = nil, clearing = nil, clearAcc = 0,
    atkQueue = {}, pending = 0, staged = nil, pieces = 0, lines = 0, score = 0, wins = 0 }
end

-- 进入联机大厅：先显示场地（playing 屏，空场、不出块），场地中间由遮罩给「准备」按钮。
-- 菜单上的「开始」改为进这里，不再在菜单里等对手。
function V.netEnterLobby(mode)
  local N = V.net
  if N.lobby then return end
  if N.inMatch or netMelee then return end
  local wantMode = (mode == "melee") and "melee" or "duel"
  local pc = V.playerCount or 1
  local blocked, msg = false, nil
  if wantMode == "melee" then
    if V.ui.touchDevice then
      blocked, msg = true, "联机混战当前仅适配电脑端（键鼠）；移动端请先玩联机 1v1"
    elseif pc == 2 then
      blocked, msg = true, "联机混战至少需要 3 名玩家；2 人请选「联机对战（1v1）」"
    elseif pc > 8 then
      blocked, msg = true, "联机混战最多支持 8 名玩家（当前 " .. tostring(pc) .. " 人）"
    end
  elseif pc > 2 then
    blocked, msg = true, "1v1 联机需要恰好 2 名在场玩家（当前 " .. tostring(pc) .. " 人）"
  end
  if blocked then
    V.ui.tip = 3.0
    if V.ui.menuTip ~= nil then
      V.setText(V.ui.menuTip, msg, "ff5c7a")
    end
    print("NET lobby blocked players=" .. tostring(pc) .. " mode=" .. wantMode)
    return
  end
  if N.readySent then V.netSend("X|" .. myToken) end
  N.mode = wantMode
  N.readySent = false
  N.startAt = nil
  N.lastReadyAt = nil
  N.tooMany = false
  N.opponent = nil
  N.viewPeer = nil
  N.peers = {}
  N.order = {}
  N.lastTarget = nil
  N.ended = false
  N.result = nil
  N.place = nil
  N.selfOut = false
  N.srcFlash = 0
  N.lastSnapAt = nil
  N.last = nil
  N.lobby = true
  netMelee = false
  tune.mode = "versus"
  tune.garbageTrain = false
  V.botKind = nil
  V.gameSeq = (V.gameSeq or 0) + 1
  V.ui.restartAt, V.ui.restartHint = nil, 0
  V.reseed()
  botStop()
  reset(false)
  running = false
  paused = false
  countdownActive = false
  view.botKey = {}
  view.botInfoText = nil
  view.botWinsText = nil
  if view.botLabel ~= nil then V.setText(view.botLabel, "对手 · 联机 1v1", "8f9ac4") end
  if wantMode == "melee" then
    N.panel = nil
    if view.duelActive then V.hideDuelLayout() end
    V.showBotPanel(false)
    V.shiftLeft(-26)
    V.syncMeleeLayout(V.netMeleeShownCount())
  else
    N.panel = V.netNewPanel()
    V.hideMeleeLayout()
    V.showDuelLayout()
    V.showBotPanel(true)
  end
  V.netSetPanelFlash(false)
  V.showScreen("playing")
  print("NET LOBBY enter" .. ((wantMode == "melee") and " mode=melee" or ""))
  V.netSendSnapshot()
  V.refreshNetLine()
  V.syncOverlay()
end

-- 从大厅离开回菜单（遮罩次按钮「返回菜单」）。取消准备并清掉对手缓存。
function V.netLeaveLobby()
  local N = V.net
  if not N.lobby then return end
  if N.readySent then V.netCancelReady() end
  N.lobby = false
  N.startAt = nil
  N.lastReadyAt = nil
  N.tooMany = false
  N.opponent = nil
  N.viewPeer = nil
  N.peers = {}
  N.order = {}
  N.panel = nil
  N.last = nil
  N.place = nil
  N.lastTarget = nil
  N.srcFlash = 0
  netMelee = false
  V.netSetPanelFlash(false)
  V.showBotPanel(false)
  if view.meleeActive then V.hideMeleeLayout() end
  if view.duelActive then V.hideDuelLayout() end
  V.shiftLeft(0)
  N.mode = "duel"
  V.showScreen("menu")
  V.refreshMenu()
  print("NET LOBBY leave")
end

function V.netBeginMatch()
  local N = V.net
  local melee = V.netIsMelee()
  local opp, peer = N.opponent, nil
  if melee then
    local want = V.netWantPeers()
    local n = 0
    for i = 1, #N.order do
      local p = N.peers[N.order[i]]
      if p ~= nil and p.ready then n = n + 1 end
    end
    if (want ~= nil and n < want) or (want == nil and n < 2) then
      N.startAt = nil
      return
    end
  else
    peer = opp ~= nil and N.peers[opp] or nil
    if peer == nil or not peer.ready then return end
  end
  N.startAt = nil
  N.inMatch = true
  N.ended = false
  N.result = nil
  N.place = nil
  N.selfOut = false
  N.lobby = false
  N.last = nil
  N.lastTarget = nil
  -- ⚠ 不要重置 N.snapSeq：大厅阶段已经发过 S（seq 递增，对方按 p.snapSeq 去重），
  -- 若开局归零，对方会把开局后的前 N 帧快照当旧序号丢掉 → 场地一直空到序号追上；
  -- 大厅等待越久，对局开始后对手场地黑屏越久（真机反馈 2026-12-15 晚）。
  N.lastSnapAt = nil
  N.srcFlash = 0
  if melee then
    N.panel = nil
    for i = 1, #N.order do
      local p = N.peers[N.order[i]]
      if p ~= nil then
        p.alive, p.place, p.hitAt = true, nil, nil
        p.board, p.cur = nil, nil
        p.pieces, p.lines, p.score = 0, 0, 0
        p.atkQueue, p.pending, p.staged, p.holdType, p.queue = {}, 0, nil, nil, {}
      end
    end
  else
    local np = V.netNewPanel()
    np.wins = math.floor(tonumber(peer.wins) or 0)
    N.panel = np
  end
  netMelee = true
  tune.mode = "versus"
  tune.garbageTrain = false
  V.botKind = nil
  V.gameSeq = (V.gameSeq or 0) + 1
  V.ui.restartAt, V.ui.restartHint = nil, 0
  V.reseed()
  botStop()
  reset(false)
  view.botKey = {}
  view.botInfoText = nil
  if view.botLabel ~= nil then V.setText(view.botLabel, "对手 · 联机 1v1", "8f9ac4") end
  if melee then
    V.showBotPanel(false)
    V.shiftLeft(-26)
    V.syncMeleeLayout(#N.order)
  else
    V.hideMeleeLayout()
    V.showDuelLayout()
    V.showBotPanel(true)
  end
  V.netSetPanelFlash(false)
  startGameCountdown(melee and "联机混战" or "联机 1v1")
  V.showScreen("playing")
  if melee then
    print(string.format("NET MATCH START melee players=%d peers=%d token=%s",
      #N.order + 1, #N.order, tostring(myToken)))
  else
    print(string.format("NET MATCH START opponent=%s token=%s", tostring(opp), tostring(myToken)))
  end
  V.netSendSnapshot()
end

function V.netSendSnapshot()
  local N = V.net
  -- 联机大厅（还没开局）也发：让对手的「胜场」和面板在准备阶段就能显示
  if not (N.lobby or (netMelee and N.inMatch)) then return end
  if myToken == nil then return end
  N.snapSeq = (N.snapSeq or 0) + 1
  local rows = {}
  for rr = BUF, TOT - 1 do
    local row = board[rr + 1]
    local s = {}
    for cc = 0, 9 do
      local cell = row and row[cc + 1]
      if cell ~= 0 and cell ~= nil and cell.t ~= nil then s[#s + 1] = cell.t
      else s[#s + 1] = "." end
    end
    rows[#rows + 1] = table.concat(s)
  end
  -- 超屏顶部两行（矩阵 BUF-2 / BUF-1）追加在20行可见盘面之后。旧客户端只取前20行，多余行忽略；
  -- 新客户端解析成 P.board 的顶部两行，用于在对手场地顶上方画 ❌/溢出块。
  for rr = BUF - 2, BUF - 1 do
    local row = board[rr + 1]
    local s = {}
    for cc = 0, 9 do
      local cell = row and row[cc + 1]
      if cell ~= 0 and cell ~= nil and cell.t ~= nil then s[#s + 1] = cell.t
      else s[#s + 1] = "." end
    end
    rows[#rows + 1] = table.concat(s)
  end
  local cs = "-"
  if cur ~= nil then cs = string.format("%s,%d,%d,%d", cur.type, cur.rot, cur.x, cur.y) end
  -- 第 10~12 段（2026-12-15 晚新增）：自己的攻击条状态，给对手面板的小攻击条画：
  --   atk = playerAtk（已进攻击条、还没被吃掉的攻击行数，逗号分隔）
  --   pending = playerGarbagePending（已吃下、下一块出块前要抬的垃圾行）
  --   staged = playerAtkStaged 的行数（500ms 待受攻击，半透明）
  local atkParts = {}
  for i = 1, #(playerAtk or {}) do atkParts[#atkParts + 1] = tostring(playerAtk[i]) end
  local stgParts = {}
  for i = 1, #(playerAtkStaged or {}) do
    local e = playerAtkStaged[i]
    stgParts[#stgParts + 1] = tostring(e and (e.rows or e[1]) or 0)
  end
  -- 第 13~14 段（2026-12-16）：对手 HOLD + NEXT 队列（电脑端单挑布局显示；旧客户端会忽略）
  local holdStr = (holdType ~= nil) and tostring(holdType) or "-"
  local nextParts = {}
  for i = 1, 5 do nextParts[i] = tostring((queue and queue[i]) or "") end
  local nextStr = table.concat(nextParts)
  -- 自己的昵称（服务端 BF_Name）附加在 NEXT 段后：小写十六进制，前面加 "~"。
  -- 不增加 S 的段数；旧客户端 gmatch("[IJLOSTZ]") 只取大写字母，不受小写 hex 影响。
  local ownName = V.playerName()
  if ownName ~= nil then
    local nameHex = V.nameToHex(ownName)
    if nameHex ~= nil then nextStr = nextStr .. "~" .. nameHex end
  end
  local meta = string.format("S|%s|%d|%s|%s|%d|%d|%d|%d|%s|%d|%s|%s|%s",
    myToken, N.snapSeq, table.concat(rows, "/"), cs,
    pieces or 0, lines or 0, score or 0, V.ui.wins or 0,
    table.concat(atkParts, ","), math.floor(playerGarbagePending or 0), table.concat(stgParts, ","),
    holdStr, nextStr)
  -- 1v1：只发给唯一对手；混战：广播（target=""），各客户端按 from token 存到各自的对手面板。
  -- 中继仍是广播 + 客户端按 target 过滤（官方节点图不做 unicast，见交接文档）。
  V.netSend(meta, 0, V.netIsMelee() and "" or (N.opponent or ""))
end

function V.netOnSnapshot(meta)
  local N = V.net
  local from, seq, bstr, cstr, pc, ln, sc, wn, atkS, pnd, stgS, holdS, nextS =
    string.match(meta, "^S|([^|]+)|(%d+)|([^|]*)|([^|]*)|(%-?%d+)|(%-?%d+)|(%-?%d+)|(%-?%d+)|([^|]*)|(%-?%d+)|([^|]*)|([^|]*)|([^|]*)$")
  if from == nil then
    -- 上一条 12 段快照（wins 之后有攻击条，没有 hold/next）也接受
    from, seq, bstr, cstr, pc, ln, sc, wn, atkS, pnd, stgS =
      string.match(meta, "^S|([^|]+)|(%d+)|([^|]*)|([^|]*)|(%-?%d+)|(%-?%d+)|(%-?%d+)|(%-?%d+)|([^|]*)|(%-?%d+)|([^|]*)$")
  end
  if from == nil then
    -- 9 段快照（wins 之后没有攻击条）也接受
    from, seq, bstr, cstr, pc, ln, sc, wn =
      string.match(meta, "^S|([^|]+)|(%d+)|([^|]*)|([^|]*)|(%-?%d+)|(%-?%d+)|(%-?%d+)|(%-?%d+)$")
  end
  if from == nil then
    -- 旧 7 段快照（没有 wins）也接受
    from, seq, bstr, cstr, pc, ln, sc =
      string.match(meta, "^S|([^|]+)|(%d+)|([^|]*)|([^|]*)|(%-?%d+)|(%-?%d+)|(%-?%d+)$")
  end
  if from == nil or from == myToken then return end
  local p, seenNew = V.netEnsurePeer(from)
  if N.lobby and N.viewPeer == nil then N.viewPeer = from end
  local sq = tonumber(seq) or 0
  if p.snapSeq ~= nil and sq <= p.snapSeq then return end
  -- 混战里已出局对手的后续快照不再更新面板（保留出局时的最终场地）
  if V.netIsMelee() and netMelee and N.inMatch and p.alive == false then return end
  p.snapSeq = sq
  local nb = {}
  for r = 0, TOT - 1 do
    local row = {}
    for c = 0, COLS - 1 do row[c + 1] = 0 end
    nb[r + 1] = row
  end
  local rr = 0
  for line in string.gmatch(bstr or "", "[^/]+") do
    local row = nil
    if rr < 20 then
      row = nb[BUF + rr + 1]
    elseif rr == 20 then
      row = nb[BUF - 2 + 1]        -- 追加的超屏顶行：矩阵 BUF-2
    elseif rr == 21 then
      row = nb[BUF - 1 + 1]        -- 追加的超屏半格缓冲行：矩阵 BUF-1
    end
    if row ~= nil then
      for c = 1, 10 do
        local ch = string.sub(line, c, c)
        if ch ~= "" and ch ~= "." then row[c] = { t = ch, id = rr * 10 + c } end
      end
    end
    rr = rr + 1
  end
  p.board = nb
  p.cur = nil
  if cstr ~= "-" and cstr ~= "" then
    local t, r0, x0, y0 = string.match(cstr, "^([IJLOSTZ]),%s*(%-?%d+),%s*(%-?%d+),%s*(%-?%d+)$")
    if t ~= nil then
      p.cur = { type = t, rot = tonumber(r0) or 0, x = tonumber(x0) or 0, y = tonumber(y0) or 0 }
    end
  end
  p.pieces = tonumber(pc) or 0
  p.lines = tonumber(ln) or 0
  p.score = tonumber(sc) or 0
  if wn ~= nil then p.wins = tonumber(wn) or 0 end
  -- 对手的攻击条状态（可选；旧快照没有这几段时保持原值）
  if atkS ~= nil then
    local t = {}
    for piece in string.gmatch(atkS, "%-?%d+") do
      local v = tonumber(piece)
      if v ~= nil and v > 0 then t[#t + 1] = v end
    end
    p.atkQueue = t
  end
  if pnd ~= nil then p.pending = tonumber(pnd) or 0 end
  if stgS ~= nil then
    local t = {}
    for piece in string.gmatch(stgS, "%-?%d+") do
      local v = tonumber(piece)
      if v ~= nil and v > 0 then t[#t + 1] = { rows = v } end
    end
    p.staged = t
  end
  -- 对手 HOLD / NEXT（第 13~14 段；旧快照没有这两段时保持原值/忽略）
  if holdS ~= nil then
    p.holdType = (holdS ~= "-" and holdS ~= "") and holdS or nil
  end
  if nextS ~= nil then
    -- 7.3 昵称：NEXT 段后面可跟 "~<小写hex昵称>"；不认识的旧接收端只取大写 I/J/L/O/S/T/Z，忽略 hex。
    local qpart, nameHex = nextS:match("^(.-)~([0-9a-fA-F]*)$")
    if qpart ~= nil then
      nextS = qpart
      p.name = V.nameFromHex(nameHex)
    else
      p.name = nil
    end
    local t = {}
    for ch in string.gmatch(nextS, "[IJLOSTZ]") do t[#t + 1] = ch end
    p.queue = t
  else
    -- 更旧的快照没有 HOLD/NEXT 段，也就不会带昵称：清掉旧昵称，回退占位名。
    p.name = nil
  end
  p.snapAt = N.clock
  local vp = N.opponent or (N.lobby and N.viewPeer) or nil
  if V.netIsMelee() then vp = from end
  if vp == from and N.panel ~= nil and not V.netIsMelee() then
    N.panel.board = nb
    N.panel.cur = p.cur
    N.panel.pieces = p.pieces
    N.panel.lines = p.lines
    N.panel.score = p.score
    N.panel.wins = p.wins or N.panel.wins or 0
    N.panel.atkQueue = p.atkQueue or {}
    N.panel.pending = p.pending or 0
    N.panel.staged = p.staged
    N.panel.holdType = p.holdType
    N.panel.queue = p.queue or {}
    N.panel.name = p.name
  end
  if vp == from and (p.loggedLines ~= p.lines or p.loggedWins ~= p.wins) then
    p.loggedLines = p.lines
    p.loggedWins = p.wins
    print(string.format("NET SNAP from=%s pieces=%d lines=%d score=%d wins=%s", tostring(from),
      p.pieces, p.lines, p.score, tostring(p.wins)))
  end
  -- 对手面板的小攻击条数据变化（E2E 用来确认“发给对手的待受攻击”同步到了）
  if vp == from and netMelee and N.inMatch then
    local qs = table.concat(p.atkQueue or {}, ",")
    local sp = {}
    for i = 1, #(p.staged or {}) do sp[i] = tostring(p.staged[i].rows or 0) end
    local asig = qs .. "|" .. tostring(p.pending or 0) .. "|" .. table.concat(sp, ",")
    if p.loggedAtkSig ~= asig then
      p.loggedAtkSig = asig
      print(string.format("NET SNAP ATK from=%s queue=%s pending=%s staged=%s",
        tostring(from), qs, tostring(p.pending or 0), table.concat(sp, ",")))
    end
  end
  if seenNew and V.netIsMelee() then
    -- 新发现一名对手：如果已经在 0.8s 开局缓冲里，重新核对人数/就绪状态（可能取消并继续等）
    if N.lobby then
      V.netCheckStart()
      V.refreshNetLine()
      V.syncMeleeLayout(V.netMeleeShownCount())
    end
  end
end

function V.netStageIncoming(from, rows)
  local N = V.net
  local n = math.max(0, math.floor(tonumber(rows) or 0))
  if n <= 0 then return end
  local p
  if V.netIsMelee() then
    p = N.peers[from]
    if p == nil or p.alive == false then return end
  else
    if N.opponent ~= nil and from ~= N.opponent then return end
    p = N.peers[from]
    if p == nil then p = { token = from }; N.peers[from] = p end
  end
  playerAtkStaged[#playerAtkStaged + 1] = { rows = n, at = playMs + VERSUS_PPS_ATK_DELAY_MS }
  p.hitAt = N.clock
  if not V.netIsMelee() then
    N.srcFlash = 1.0
    V.netSetPanelFlash(true)
  end
  print(string.format("HIT %d from=%s（500ms 待生效）", n, tostring(from)))
end

function V.netPeerReady(from)
  local N = V.net
  local p = V.netEnsurePeer(from)
  if N.viewPeer == nil then N.viewPeer = from end
  local first = not p.ready
  p.ready = true
  if first then print("NET PEER READY " .. tostring(from)) end
  V.netCheckStart()
  if V.netIsMelee() and N.lobby then V.syncMeleeLayout(V.netMeleeShownCount()) end
  V.refreshNetLine()
end

function V.netPeerCancel(from)
  local N = V.net
  local p = N.peers[from]
  if p == nil then return end
  p.ready = false
  if N.opponent == from and N.startAt ~= nil then N.opponent = nil; N.startAt = nil end
  print("NET PEER CANCEL " .. tostring(from))
  V.netCheckStart()
  V.refreshNetLine()
end

function V.netOnHit(rows, meta, target)
  if meta == nil then return end
  meta = tostring(meta)
  if meta == "" then return end
  local tgt = ""
  if target ~= nil then tgt = tostring(target) end
  -- 显式目标（信号第 3 个字符串参数）：非空时只允许发给我自己的消息
  if tgt ~= "" and tgt ~= myToken then return end
  local kind = string.sub(meta, 1, 1)
  if kind == "R" then
    local from = string.match(meta, "^R|([^|]+)")
    if from ~= nil and from ~= myToken then V.netPeerReady(from) end
  elseif kind == "X" then
    local from = string.match(meta, "^X|([^|]+)")
    if from ~= nil and from ~= myToken then V.netPeerCancel(from) end
  elseif kind == "S" then
    V.netOnSnapshot(meta)
  elseif kind == "O" then
    local from = string.match(meta, "^O|([^|]+)")
    local claimed = string.match(meta, "^O|[^|]+|(%-?%d+)")
    if from ~= nil and from ~= myToken then V.netPeerOut(from, claimed) end
  elseif kind == "A" then
    local n = math.floor(tonumber(rows) or 0)
    if n <= 0 then return end
    local from, toInMeta = string.match(meta, "^A|([^|]+)|([^|]+)")
    if from == nil then from = string.match(meta, "^A|([^|]+)") end
    if from == nil or from == myToken then return end
    -- 规则：攻击必须指定一位目标。优先用信号第 3 个参数；旧 2 参中继回退到 meta 的 to。
    if tgt == "" then
      if toInMeta == nil or toInMeta ~= myToken then return end
    end
    if netMelee and V.net.inMatch and not V.net.ended then V.netStageIncoming(from, n) end
  else
    -- 未知类型 / 12-12 旧纯 token 协议：忽略（不再自动互打，攻击必须带类型与目标）
  end
end

function V.netOnSelfOut()
  local N = V.net
  if N.selfOut then return end
  if V.netIsMelee() then
    if not (netMelee and N.inMatch) or N.ended then return end
    N.selfOut = true
    local alive = V.netAlivePeers()
    N.place = #alive + 1
    V.netSend("O|" .. myToken .. "|" .. tostring(N.place))
    print("NET SELF OUT → place=" .. tostring(N.place))
    running = false
    paused = false
    cur = nil
    countdownActive = false
    playerAtkStaged = {}
    over = false
    if view.setOver ~= nil then view.setOver(false) end
    V.clearHeld()
    V.syncMeRank()
    -- 自己出局后继续留在本局：等其余对手互相淘汰，只剩最后一人时整场结束
    local rest = V.netAlivePeers()
    if #rest <= 1 then
      if rest[1] ~= nil and rest[1].place == nil then rest[1].place = 1 end
      V.netEndMatch(false)
    end
    return
  end
  N.selfOut = true
  V.netSend("O|" .. myToken)
  print("NET SELF OUT → lose")
  V.netEndMatch(false)
end

function V.netPeerOut(from, claimedPlace)
  local N = V.net
  if not (netMelee and N.inMatch) then return end
  if V.netIsMelee() then
    local p = N.peers[from]
    if p == nil then return end
    if p.alive == false then return end
    local aliveBefore = 0
    for i = 1, #N.order do
      local q = N.peers[N.order[i]]
      if q ~= nil and q.alive ~= false then aliveBefore = aliveBefore + 1 end
    end
    local place = tonumber(claimedPlace) or (aliveBefore + (N.selfOut and 0 or 1))
    p.alive = false
    p.place = place
    print(string.format("NET OPP OUT from=%s place=%d", tostring(from), place))
    if N.ended then return end
    local aliveAfter = #V.netAlivePeers()
    if not N.selfOut then
      if aliveAfter == 0 then
        print("NET MELEE LAST SURVIVOR → WIN")
        V.netEndMatch(true)
      end
    elseif aliveAfter <= 1 then
      -- 自己已出局；最后一个存活者产生 → 整场结束（自己的名次保持不变）
      local rest = V.netAlivePeers()
      if rest[1] ~= nil and rest[1].place == nil then rest[1].place = 1 end
      print("NET MELEE FINISHED → lose")
      V.netEndMatch(false)
    end
    return
  end
  if N.opponent ~= nil and from ~= N.opponent then return end
  local p = N.peers[from]
  if p ~= nil then p.alive = false end
  if N.ended then return end
  print("NET OPP OUT → WIN")
  V.netEndMatch(true)
end

function V.netEndMatch(win)
  local N = V.net
  if N.ended then return end
  local melee = V.netIsMelee()
  N.ended = true
  if melee then
    N.result = win and "win" or "lose"
    if win then
      N.place = 1
    elseif N.place == nil then
      N.place = #(N.order or {}) + 1
    end
  else
    N.result = win and "win" or "lose"
    N.place = win and 1 or 2
  end
  over = true
  running = false
  paused = false
  cur = nil
  playerAtkStaged = {}
  -- 联机的「胜场」= 这关里赢下的对局数：只给赢家 +1（输家不再「玩过就算」加一）
  if win then V.ui.wins = (V.ui.wins or 0) + 1 end
  V.settleRecord()
  print(string.format("NET MATCH END result=%s place=%d wins=%d",
    tostring(N.result), tonumber(N.place) or 0, math.floor(V.ui.wins or 0)))
  -- 结束时补发一帧快照，把赢家刚 +1 的胜场带给对手（对方的面板下方就能立刻更新）
  V.netSendSnapshot()
  refreshView()
  V.refreshNetLine()
  -- 对局结束不再停在结算遮罩等第二次点击：直接回联机大厅（场地 + 场中「准备」按钮），
  -- 把本局结果摘要留给大厅遮罩第一行显示（点「返回菜单」才真正离开）。
  local summary = { result = N.result, place = N.place, win = win and true or false,
    wins = V.ui.wins or 0, oppWins = (N.panel and N.panel.wins) or 0 }
  if melee then
    summary.standings = {}
    for i = 1, #N.order do
      local p = N.peers[N.order[i]]
      summary.standings[#summary.standings + 1] = {
        token = N.order[i], place = p.place, wins = p.wins or 0, alive = p.alive ~= false }
    end
  end
  print("NET auto-return to lobby")
  -- 保留最终场地与对手面板，只有下一局真正开始（netBeginMatch 的 reset(false)）才清空
  V.netPostMatchLobby(summary)
end

function V.netResetToMenu()
  local N = V.net
  netMelee = false
  over = false
  paused = false
  running = false
  cur = nil
  N.inMatch = false
  N.lobby = false
  N.viewPeer = nil
  N.ended = false
  N.result = nil
  N.place = nil
  N.selfOut = false
  N.panel = nil
  N.readySent = false
  N.startAt = nil
  N.lastReadyAt = nil
  N.tooMany = false
  N.peers = {}
  N.order = {}
  N.opponent = nil
  N.last = nil
  N.lastTarget = nil
  N.srcFlash = 0
  N.lastSnapAt = nil
  V.netSetPanelFlash(false)
  V.showBotPanel(false)
  if view.meleeActive then V.hideMeleeLayout() end
  if view.duelActive then V.hideDuelLayout() end
  V.shiftLeft(0)
  V.botKind = nil
  N.mode = "duel"
  for i, m in ipairs(V.MODES) do
    if m.id == "online" then V.ui.sel = i end
  end
  V.showScreen("menu")
  V.refreshMenu()
  print("NET back to menu")
end

-- 一局结束后「返回联机大厅」：回菜单清状态，再直接进大厅（显示场地 + 场中「准备」按钮）
function V.netReturnToLobby()
  local mode = V.net.mode
  V.netResetToMenu()
  V.netEnterLobby(mode)
end

-- 对局结束后回大厅：不 reset 场地/面板/分数，保留最终画面；点准备，两人都准备好后
-- netBeginMatch 才 reset(false) 清空。清掉上一局的对局状态，让准备握手可以重新开始。
function V.netPostMatchLobby(summary)
  local N = V.net
  local melee = V.netIsMelee()
  N.last = summary
  N.ended = false
  N.result = nil
  N.place = nil
  N.selfOut = false
  N.inMatch = false
  N.lobby = true
  N.readySent = false
  N.startAt = nil
  N.lastReadyAt = nil
  N.tooMany = false
  N.opponent = nil
  N.viewPeer = nil
  N.srcFlash = 0
  N.lastSnapAt = nil
  netMelee = false
  over = false
  paused = false
  running = false
  countdownActive = false
  cur = nil
  if view.setOver ~= nil then view.setOver(false) end
  V.clearHeld()
  V.netSetPanelFlash(false)
  if melee then
    -- 混战保留 N-1 面板和名次（不把 peers/order 清空）；重开下一局时 netBeginMatch 再复位
    for i = 1, #N.order do
      local p = N.peers[N.order[i]]
      if p ~= nil then p.ready = false end
    end
    V.showBotPanel(false)
  else
    N.peers = {}
    N.order = {}
  end
  if view.botLabel ~= nil then V.setText(view.botLabel, "对手 · 联机 1v1", "8f9ac4") end
  if melee then
    V.shiftLeft(-26)
    V.syncMeleeLayout(V.netMeleeShownCount())
  else
    V.hideMeleeLayout()
    V.showDuelLayout()
    V.showBotPanel(true)
  end
  V.ui.restartAt, V.ui.restartHint = nil, 0
  V.showScreen("playing")
  V.netSendSnapshot()
  V.refreshNetLine()
  V.syncNetWins()
  V.syncNetCenter()
  if melee then V.syncMeleePanels() end
  V.syncOverlay()
  print("NET LOBBY enter" .. (melee and " mode=melee" or ""))
  print("NET post-match keep field")
end

function V.netTick(dt)
  local N = V.net
  dt = dt or 0
  N.clock = N.clock + dt
  if N.srcFlash > 0 then
    N.srcFlash = math.max(0, N.srcFlash - dt)
    if N.srcFlash == 0 then V.netSetPanelFlash(false) end
  end
  if N.readySent and not N.inMatch and not netMelee then
    if N.lastReadyAt == nil or (N.clock - N.lastReadyAt) >= 1.0 then
      N.lastReadyAt = N.clock
      V.netSend("R|" .. myToken)
    end
    V.netCheckStart()
    if N.startAt ~= nil and N.clock >= N.startAt then
      N.startAt = nil
      V.netBeginMatch()
      return
    end
  end
  if N.lobby or (netMelee and N.inMatch and not N.ended) then
    if N.lastSnapAt == nil or (N.clock - N.lastSnapAt) >= 0.2 then
      N.lastSnapAt = N.clock
      V.netSendSnapshot()
    end
  end
end

function V.syncNetPanel()
  if V.netIsMelee() then
    local want = V.netMeleeShownCount()
    if want > 0 then
      V.syncMeleeLayout(want)
      V.syncMeleePanels()
    end
    return
  end
  local P = V.net.panel
  if P == nil then return end
  V.syncPanelFrom(P)
end

-- 联机时「所有人场地下方」的胜场文字：自己的在场地下方（view.myWins），
-- 对手的在对手面板下方（view.botWins）。大厅与对局中都显示；其他模式隐藏。
function V.syncNetWins()
  -- 玩家名 + 胜场数：留在各自场地下方（只显示这两项；准备/排名在场地中间）
  local N = V.net
  local netOn = (N.lobby or netMelee) and true or false
  -- 人机对战也显示：自己/对手场地下方都放玩家名+胜场。
  local botOn = (V.botKind ~= nil and not netOn)
  local on = netOn or botOn
  local myName = V.playerName()
  local selfDisp = (myName ~= nil) and (myName .. "（你）") or "你"
  if view.myWins ~= nil then
    if view.myWinsOn ~= on then
      view.myWinsOn = on
      pcall(function() view.myWins:SetVisible(on) end)
    end
    if on then
      local selfWins = math.floor(V.ui.wins or 0)
      if botOn then selfWins = math.max(0, selfWins - math.floor(view.botLosses or 0)) end
      local s = V.winLabel(selfDisp, selfWins)
      if view.myWinsText ~= s then
        view.myWinsText = s
        V.setText(view.myWins, s, "ffd23f")
        print("NAME LABEL self=" .. s .. " botKind=" .. tostring(V.botKind)
          .. " netOn=" .. tostring(netOn) .. " botOn=" .. tostring(botOn))
      end
    end
  end
  local oppText = nil
  if botOn then
    local botName = (V.botKind == "quad") and "DeepSeek-Quad" or "Hydrogen-TSpin"
    oppText = V.winLabel(botName, view.botLosses or 0)
  elseif netOn and N.panel ~= nil and not V.netIsMelee() then
    local peerName = (type(N.panel.name) == "string" and N.panel.name ~= "") and N.panel.name or nil
    oppText = V.winLabel(peerName or "对手", N.panel.wins or 0)
  end
  if view.botWins ~= nil and oppText ~= nil then
    local s = oppText
    if view.botWinsText ~= s then
      view.botWinsText = s
      V.setText(view.botWins, s, "ffd23f")
    end
  end
end

-- 对手场地中央的字幕：`对手 · 胜场 N` / `（上局第2名 · ）已准备|未准备`；只在联机大厅显示。
function V.syncNetCenter()
  if view.botCenter == nil or view.botReady == nil then return end
  local N = V.net
  local base = ((not V.netIsMelee()) and N.lobby and V.ui.botShown) and true or false
  local hasRank = base and N.last ~= nil
  local peerReady = base and (V.netReadyPeers() or 0) > 0
  local showReady = base           -- 大厅里始终显示「已准备 / 未准备」
  local showBg = hasRank or showReady
  if view.botCenterOn ~= hasRank then
    view.botCenterOn = hasRank
    pcall(function() view.botCenter:SetVisible(hasRank) end)
  end
  if view.botReadyOn ~= showReady then
    view.botReadyOn = showReady
    pcall(function() view.botReady:SetVisible(showReady) end)
  end
  if view.botCenterBgOn ~= showBg then
    view.botCenterBgOn = showBg
    if view.botCenterBg ~= nil then pcall(function() view.botCenterBg:SetVisible(showBg) end) end
  end
  if not base then
    view.botCenterText, view.botReadyText, view.botReadyCol = nil, nil, nil
    return
  end
  local bc = K.BOT_CELL_CUR or K.BOT_CELL
  local bw = bc * 10
  local bx = K.BOT_BOARD_X_CUR or (K.BOT_X + K.BOT_W - bw)
  local cy = K.BOT_Y + bc * (V.botVisRows() / 2)
  if view.botCenterBg ~= nil then
    V.place(view.botCenterBg, bx + bc * 0.8, cy - 80, bw - bc * 1.6, 160)
  end
  if hasRank then
    -- 胜方只写「胜利」，其他玩家只写「第X名」（不再写「上局」/「胜方」前缀；字号 48）
    local txt, col
    if N.last.win then txt, col = "第2名", "e8ecff"
    else txt, col = "胜利", "ffd23f" end
    local y = peerReady and (cy - 68) or (cy - 38)
    V.place(view.botCenter, bx, y, bw, 80)
    if view.botCenterText ~= txt then
      view.botCenterText = txt
      V.setText(view.botCenter, txt, col)
    end
  else
    view.botCenterText = nil
  end
  -- 对手准备状态：始终显示；青色「已准备」/ 灰色「未准备」（旧版未准备时不显示，2026-12-16 改）
  local y = hasRank and (cy + 12) or (cy - 30)
  V.place(view.botReady, bx, y, bw, 60)
  local txt = peerReady and "已准备" or "未准备"
  local col = peerReady and "2ee6f6" or "8f9ac4"
  if view.botReadyText ~= txt or view.botReadyCol ~= col then
    view.botReadyText, view.botReadyCol = txt, col
    V.setText(view.botReady, txt, col)
  end
end

function V.refreshNetLine()
  local N = V.net
  local def = V.MODES[V.ui.sel or 1]
  local online = V.netIsOnlineDef(def)
  local meleeSel = (def ~= nil and def.id == "melee_online")
  if V.ui.netCtl ~= nil then
    -- 菜单状态行只在菜单屏可见（对局结束刷新文字时不能把它带回对局遮罩上）
    local show = online and V.ui.screen == "menu"
    for i = 1, #V.ui.netCtl do
      local c = V.ui.netCtl[i]
      if c ~= nil then pcall(function() c:SetVisible(show) end) end
    end
  end
  if V.ui.startTx ~= nil then
    local label = "开始游戏"
    if online then label = "进入联机" end   -- 进场地后在场中遮罩点「准备」
    V.setText(V.ui.startTx, label, "e8ecff")
  end
  if not online or V.ui.netLine == nil then return end
  local txt, col = "", "8f9ac4"
  local pc = V.playerCount or 1
  if N.inMatch then
    txt = N.ended and "本局已结束" or (V.netIsMelee() and "联机混战进行中…" or "联机对局进行中…")
    col = "2ee6f6"
  elseif meleeSel then
    if pc == 2 then
      txt = "联机混战至少需要 3 名玩家；2 人请选「联机对战（1v1）」"; col = "ff5c7a"
    elseif pc > 8 then
      txt = string.format("联机混战最多支持 8 名玩家（当前 %d 人）", pc); col = "ff5c7a"
    elseif N.tooMany then
      txt = "准备人数超过本局人数 · 等待多余玩家取消"; col = "ff5c7a"
    elseif N.startAt ~= nil then
      txt = "全员已准备 · 即将开始…"; col = "2ee6f6"
    elseif N.readySent then
      local n = V.netReadyPeers() or 0
      local want = (pc >= 3 and pc <= 8) and (pc - 1) or nil
      txt = want and string.format("已准备 · 等待其他玩家（%d/%d）…", n + 1, want + 1)
        or string.format("已准备 · 等待其他玩家（已有 %d 名对手就绪）…", n)
      col = "ffd23f"
    else
      txt = "3~8 人同场乱斗 · 进入后在场中准备，全员准备好后倒计时开局"
    end
  else
    if N.tooMany then
      txt = "超过 2 名玩家已准备 · 1v1 仅支持两人"; col = "ff5c7a"
    elseif N.startAt ~= nil then
      txt = "对手已准备 · 即将开始…"; col = "2ee6f6"
    elseif N.readySent then
      txt = "已准备 · 等待另一名玩家…"; col = "ffd23f"
    elseif pc > 2 then
      txt = string.format("1v1 联机需要恰好 2 名在场玩家（当前 %d 人）", pc); col = "ff5c7a"
    else
      txt = "点「进入联机」显示场地：在场地中间点「准备」，双方准备后倒计时开局"
    end
  end
  V.setText(V.ui.netLine, txt, col)
end

-- 仅 K.TEST_NET_KEYS = true 的测试脚本会绑定（CraftspersonKey43 / 42），正式版不生效。
function V.netTestPrep()
  if not K.TEST_NET_KEYS then return end
  for r = 0, 19 do
    for c = 0, 9 do board[BUF + r + 1][c + 1] = 0 end
  end
  for r = 18, 19 do
    for c = 0, 8 do board[BUF + r + 1][c + 1] = { t = "J", id = 999 } end
  end
  if cur ~= nil then
    cur.type, cur.rot, cur.x, cur.y = "I", 1, 7, BUF + 16
    curState = SHAPES.I[1]
    lockAcc = -30000
    grounded = false
  end
  print("TESTNET prep 2 lines")
  refreshView()
end

function V.netTestTopout()
  if not K.TEST_NET_KEYS then return end
  -- 测试辅助：人工填顶两行会触发红框预警，截图前先关掉这些提示（只影响测试脚本副本）
  tune.blockWarn = false
  tune.garbagePreview = false
  tune.ghost = false
  for r = -2, 2 do
    for c = 0, 8 do board[BUF + r + 1][c + 1] = { t = "J", id = 999 } end
  end
  print("TESTNET topout fill")
  refreshView()
end

-- ============================================================ 11. lifecycle
local DBG = { n = 0, acc = 0, next = 0 }
local updOn = false
local function tryEnableUpdate()
  if updOn or script == nil then return end
  local ok = pcall(function() script:EnableUpdate(true) end)
  if ok then updOn = true; print("ENABLE UPDATE ok") else print("ENABLE UPDATE 失败") end
end

function OnStart()
  print("BlockFall-real OnStart")
  -- 构建标记：真机日志里一眼看出跑的是哪一版（改了脚本先看这一行）
  print("BF BUILD 20261223-physres-b")
  tryEnableUpdate()
  local r = script and script.object or nil
  if r == nil then
    local roots = game.GetClientUIRoots()
    r = roots and roots[1] or nil
  end
  if r == nil then
    V.logErr("no client ui K.root")
    return
  end
  local cw, ch = game.GetUICanvasSize()
  pcall(function()
    r:SetPivot(0.5, 0.5)
    r:SetAnchorMin(0.5, 0.5)
    r:SetAnchorMax(0.5, 0.5)
    r:SetAnchoredPosition(0, 0)
    r:SetSizeDelta(cw, ch)
    r:SetActive(true)
    r:SetVisible(true)
  end)
  print(string.format("ROOT name=%s id=%s prefab=%s",
    tostring(r.name), tostring(r.id), tostring(r.prefabIndex)))

  local ok, err = pcall(function()
    if math.randomseed ~= nil and os ~= nil and os.time ~= nil then
      pcall(function() math.randomseed(os.time()) end)
    end
    V.reseed()
    board = makeBoard()
    ensureQueue()
    view.hudCache = {}
    -- ★ 设备类型必须在建控件之前确定：触屏设备上不建任何键盘键位提示
    V.ui = V.ui or {}
    do
      local dev = nil
      pcall(function() dev = game.GetDevice() end)
      -- 触屏：只有纯触屏（Mobile）。移动端手柄（MobileController）按**手柄**那套适配走
      -- （用户 2026-12-14 要求：与手柄相同适配）→ 不显示触屏按钮、顶栏用手柄图标。
      local isTouch = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and dev == Enum.Device.Mobile)
      -- 手柄：主机手柄 / 移动端手柄。官方只有一套通用物理布局。
      local isPad = (dev ~= nil and Enum ~= nil and Enum.Device ~= nil
        and (dev == Enum.Device.Controller or dev == Enum.Device.MobileController))
      if K.TOUCH_FORCE ~= nil then isTouch = K.TOUCH_FORCE end
      if rawget(_G, "BF_TOUCH_FORCE") ~= nil then isTouch = rawget(_G, "BF_TOUCH_FORCE") end   -- 测试钩子
      if rawget(_G, "BF_PAD_FORCE") ~= nil then isPad = rawget(_G, "BF_PAD_FORCE") == true end  -- 测试钩子
      V.ui.touchDevice = isTouch
      V.ui.padDevice = isPad
      print(string.format("DEVICE %s → 触屏=%s 手柄=%s", tostring(dev),
        isTouch and "yes" or "no", isPad and "yes" or "no"))
    end
    V.buildView(r)
    pcall(function() r.showCursor = true end)
    V.buildUI()
    V.applyEquipHoldKey()   -- 新版千星：只把暂存候选列表里的 V 换成 C（装备），其余键位不动
    V.loadSettings()
    if script and script.RegisterServerSignalHandler then
      script:RegisterServerSignalHandler("BF_Hit", function(name, params)
        -- 联机 1v1 复用 BF_Atk → BF_Hit 中继：params = { rows:int, meta:string }
        -- meta 首字符区分 R/X/S/O/A（见文件末尾「16. 联机 1v1」）
        V.netOnHit(params and params[1], params and params[2], params and params[3])
      end)
    end
    -- 联机 token：必须在 randomseed 之后重新生成（否则同一秒启动的多个客户端可能拿到同一个）
    do
      local tt = (os ~= nil and os.time ~= nil) and os.time() or 0
      local cc = (os ~= nil and os.clock ~= nil) and os.clock() or 0
      myToken = string.format("t%d_%d_%d", tt,
        math.floor((cc % 1) * 1000000) + math.floor(cc) * 1000000,
        math.random(100000, 999999))
    end
    print("NET token=" .. tostring(myToken))
    reset(true)
    V.detectPlayers()   -- 识别房间人数（只作人数上限提示；联机改为显式入口）
  end)
  if not ok then V.logErr("INIT 失败: " .. tostring(err)) end
  print(string.format("READY over=%s cells=%d", tostring(over), #(view.cells or {})))
end

function OnUpdate(dt)
  tryEnableUpdate()
  -- 「实机像素分辨率」切换后：下一帧开头整屏重建（避免在点击回调里销毁正在派发事件的控件）
  if V.pendingPhysRebuild then
    V.pendingPhysRebuild = false
    if not V.rebuildViewForPhys() then V.refreshSettings() end
  end
  local ok, err
  local scr = V.ui and V.ui.screen
  -- 联机时设置子树（settings/keys/touchpage）可以在比赛进行中打开，且比赛在背后继续跑
  -- （否则打开设置=本地暂停，对手还在打，不公平；单机保持原来的“打开设置即暂停”）
  local settingsLive = scr ~= nil and V.SETTINGS_SCREENS[scr] == true
    and (netMelee or (V.net ~= nil and V.net.lobby))
  if scr ~= "playing" and not settingsLive then ok = true
  else ok, err = pcall(update, dt) end
  if not ok then print("UPDATE 错误: " .. tostring(err)) end
  -- 诊断：前 6 帧逐帧，之后每 0.5 秒一条，最多 34 条
  local d = dt or 0
  DBG.acc = DBG.acc + d
  local fire = false
  if DBG.n < 6 then fire = true
  elseif DBG.acc >= DBG.next + 0.5 then fire = true; DBG.next = DBG.acc end
  if fire and DBG.n < 34 then
    DBG.n = DBG.n + 1
    print(string.format("DIAG #%d dt=%.3f L=%s t=%.0f next=%.0f act=%s soft=%s wait=%s cur=%s over=%s",
      DBG.n, d, tostring(held.L.down), held.L.t, held.L.next, tostring(held.active),
      tostring(held.soft), tostring(spawnWait),
      cur and (cur.type .. "@" .. cur.x .. "," .. cur.y) or "-", tostring(over)))
  end
  if view.tick then
    local ok2, err2 = pcall(view.tick, dt)
    if not ok2 then print("VIEWTICK 错误: " .. tostring(err2)) end
  end
end

-- 逐帧更新必须在 OnStart（OnInit 之后）里开启，见下

-- ============================================================ 12. 测试接口
BFX = {
  tune = tune,
  reset = reset,
  update = update,
  press = pressShift,
  release = releaseShift,
  rotate = tryRotate,
  hardDrop = hardDrop,
  hold = doHold,
  refresh = refreshView,
  startGame = function() V.startGame() end,
  preset = function(i) V.applyPreset(i) end,
  keymap = function()
    local t = {}
    for i, k in ipairs(V.KEYMAP) do t[i] = k.act .. "=" .. table.concat(k.binds, "/") end
    return table.concat(t, " ")
  end,
  ui = function() return V.ui.screen end,
  tickFrame = function(dt) OnUpdate(dt) end,   -- 走真正的 OnUpdate 门控（测试设置页里游戏是否继续）
  -- 测试钩子：直接进入结算态（验证对局结束后顶栏按钮恢复置顶的层级）。
  forceOver = function(result)
    if result ~= nil then vsResult = result end
    over, running = true, false
    if view.setOver then view.setOver(true) end
    refreshView()
    return over
  end,
  playMs = function() return playMs or 0 end,
  selectMode = function(i) V.ui.sel = i; V.refreshMenu() end,
  nav = function(name) V.showScreen(name) end,
  queueAttack = queueAttack,
  atkQueue = function() return { table.unpack(playerAtk) } end,
  stagedRows = function(which)
    local q = (which == "bot") and (Bot.staged or {}) or playerAtkStaged
    local t = 0
    for i = 1, #q do t = t + q[i].rows end
    return t
  end,
  atkClear = function()
    for i = #playerAtk, 1, -1 do playerAtk[i] = nil end
    for i = #playerAtkStaged, 1, -1 do playerAtkStaged[i] = nil end
    Bot.atkQueue, Bot.staged, Bot.pending = {}, {}, 0
  end,
  pendingRows = function() return playerGarbagePending end,
  backfirePending = function() return backfirePending end,
  gtWaves = function() return gtWaves end,
  undo = function() return undoAction() end,
  redo = function() return redoAction() end,
  -- 视图层预警：直接跑一次两个同步（测试用，不走 OnUpdate 以免牵动 BOT 规划）
  syncWarn = function()
    V.syncGarbagePreview()
    V.syncBlockWarn()
  end,
  syncBotPanel = function() V.syncBotPanel() end,
  botOverflowInfo = function()
    local n = 0
    for i = 1, #(view.botOverCells or {}) do
      local c = view.botOverCells[i]
      if c ~= nil and c.visible == true then n = n + 1 end
    end
    return { n = n }
  end,
  -- 对手棋盘可见格数（回归：结束回大厅 showBotPanel(true) 不能把以前隐藏的块重新露出）。
  botCellsVisible = function()
    local n = 0
    for i = 1, #(view.botCells or {}) do
      local c = view.botCells[i]
      if c ~= nil and c.visible == true then n = n + 1 end
    end
    return n
  end,
  syncNetPanel = function() V.syncNetPanel() end,
  -- 受击高亮色（只应外框变色，内部底板/棋盘保持深色）。
  panelFlashInfo = function()
    local function hx(c)
      local col = c and c.imageColor
      if type(col) ~= "table" then return nil end
      return string.format("%02x%02x%02x", col.r or 0, col.g or 0, col.b or 0)
    end
    return { outer = hx(view.botBgOuter), inner = hx(view.botBgInner), board = hx(view.botBoardBg) }
  end,
  undoDepth = function() return #undoStack, #redoStack end,
  atkBar = function() return view.atkBg, view.atkWave, view.botAtkBg, view.botAtkWave end,
  -- 触屏相关（移动端）：布局表 / 当前按钮矩形
  touchLayouts = function() return V.TOUCH_LAYOUTS end,
  touchInfo = function()
    local out = { idx = V.ui.touchLayout or 1, device = V.ui.touchDevice, on = V.ui.touchOn }
    return out
  end,
  -- 画布/逻辑宽/缩放（宽屏手机适配测试用）
  layoutInfo = function()
    return { designW = K.DESIGN_W, designH = K.DESIGN_H, scale = K.SCALE, cell = K.CELL,
      boardX = K.BOARD_X, boardY = K.BOARD_Y, boardW = K.BOARD_W, boardH = K.BOARD_H,
      botX = K.BOT_X, botW = K.BOT_W, uiOx = K.UI_OX or 0,
      touchBotCell = K.TOUCH_BOT_CELL,
      touchW = V.TOUCH_BTN and V.TOUCH_BTN.w, touchCrossW = V.TOUCH_BTN and V.TOUCH_BTN.crossW,
      canvasW = K.DESIGN_W * K.SCALE, canvasH = K.DESIGN_H * K.SCALE,
      physW = K.PHYS_W, physK = K.PHYS_K or 1 }
  end,
  -- 顶栏 3 个按钮的可见性/热区（测试：多人隐藏暂停；菜单/设置仍在）。
  topButtons = function()
    local out = {}
    local tb = V.ui and V.ui.topBtns or {}
    for _, name in ipairs({ "menu", "settings", "pause" }) do
      local g = tb[name]
      out[name] = {
        visible = (g ~= nil and g.tx ~= nil and g.tx.visible == true) and true or false,
        hot = (g ~= nil and g.hot ~= nil and g.hot.visible == true) and true or false,
        text = g and g.tx and g.tx.text or nil,
      }
    end
    return out
  end,
  -- 走顶栏按钮真实的 CursorClick 监听（测试菜单按钮在未开局大厅可点）。
  clickTopButton = function(name)
    local g = V.ui and V.ui.topBtns and V.ui.topBtns[name] or nil
    local fn = g and g.hot and g.hot.cursorFns
      and g.hot.cursorFns[Enum.CursorEventType.CursorClick] or nil
    if fn == nil then return false end
    local ok, ret = pcall(fn)
    return ok and (ret == true)
  end,
  -- 重开提示的几何 / 可见性（布局验证：三件套必须横排紧凑且以当前棋盘为中心）
  hintInfo = function()
    local D = K.SCALE or 1
    local cw, ch = K.DESIGN_W * D, K.DESIGN_H * D
    local out = { on = view.hintOn == true, rects = {} }
    for i = 1, #(view.hintCtl or {}) do
      local c = view.hintCtl[i]
      if c ~= nil then
        out.rects[i] = { x = ((c.px or 0) + cw / 2 - (c.w or 0) / 2) / D,
          y = (ch / 2 - (c.py or 0) - (c.h or 0) / 2) / D,
          w = (c.w or 0) / D, h = (c.h or 0) / D,
          visible = c.visible == true, text = c.text, prefab = c.prefabIndex }
      end
    end
    return out
  end,
  -- 场地下方玩家名+胜场标签的矩形（设计坐标；view.myWins 自己 / view.botWins 对手）
  winsLabels = function()
    local D = K.SCALE or 1
    local cw, ch = K.DESIGN_W * D, K.DESIGN_H * D
    local function one(c)
      if c == nil then return nil end
      return { x = ((c.px or 0) + cw / 2 - (c.w or 0) / 2) / D,
        y = (ch / 2 - (c.py or 0) - (c.h or 0) / 2) / D,
        w = (c.w or 0) / D, h = (c.h or 0) / D,
        visible = c.visible == true, text = c.text }
    end
    return { my = one(view.myWins), opp = one(view.botWins) }
  end,
  -- HOLD/NEXT 字样矩形（设计坐标）：1v1 右侧的 HOLD/NEXT 标题必须与左侧同样高度/对齐。
  holdNextLabels = function()
    local D = K.SCALE or 1
    local cw, ch = K.DESIGN_W * D, K.DESIGN_H * D
    local function one(c)
      if c == nil then return nil end
      return { x = ((c.px or 0) + cw / 2 - (c.w or 0) / 2) / D,
        y = (ch / 2 - (c.py or 0) - (c.h or 0) / 2) / D,
        w = (c.w or 0) / D, h = (c.h or 0) / D,
        visible = c.visible == true, text = c.text }
    end
    return { ownHold = one(view.holdLabel), ownNext = one(view.nextLabel),
      oppHold = one(view.botHoldLabel), oppNext = one(view.botNextLabel) }
  end,
  -- 同级顺序（测试用）：顶栏提示/三个按钮 vs 第一个主棋盘格子图层的索引。索引小 = 在下面。
  layerInfo = function()
    local function idx(c)
      if c == nil then return nil end
      local ok, v = pcall(function() return c:GetSiblingIndex() end)
      return (ok and v ~= nil) and v or nil
    end
    local out = { cellBase = idx(view.cells and view.cells[1]), hints = {}, hud = {}, restart = {} }
    local th = V.ui and V.ui.topHint or {}
    for i = 1, #th do
      local g = th[i]
      if g ~= nil then
        out.hints[#out.hints + 1] = idx(g.cap)
        out.hints[#out.hints + 1] = idx(g.label)
      end
    end
    local hc = V.ui and V.ui.hudCtl or {}
    for i = 1, #hc do out.hud[i] = idx(hc[i]) end
    local rc = view.hintCtl or {}
    for i = 1, #rc do out.restart[i] = idx(rc[i]) end
    return out
  end,
  -- 电脑端 1v1 单挑布局探针（测试 / 诊断：六列完整档 vs 同时隐藏 HOLD/NEXT 的紧凑档）
  duelSpec = function(w) return V.duelGridSpec(w ~= nil and w or K.DESIGN_W) end,
  applyDuelLayout = function(forceCompact) V.showDuelLayout(forceCompact == true) end,
  duelLayout = function()
    local function vis(c) return (c ~= nil and c.visible == true) end
    local nMiniVis = 0
    local mini = view.botMiniCtl or {}
    for i = 1, #mini do if vis(mini[i]) then nMiniVis = nMiniVis + 1 end end
    local nOverVis = 0
    for i = 1, #(view.botOverCells or {}) do if vis(view.botOverCells[i]) then nOverVis = nOverVis + 1 end end
    local g = view.duelGeom or {}
    return { active = view.duelActive == true, tier = g.tier, geom = g,
      spec = V.duelGridSpec(K.DESIGN_W), fullUI = K.BOT_FULL_UI == true,
      botMiniOn = K.BOT_MINI_ON == true, botMiniVisible = nMiniVis,
      holdCardOn = vis(view.botHoldCardInner), nextCardOn = vis(view.botNextCardInner),
      metaBgOn = vis(view.botMetaBg), panelShown = V.ui.botShown == true,
      holdLabelOn = vis(view.botHoldLabel), nextLabelOn = vis(view.botNextLabel),
      boardX = K.BOARD_X, boardY = K.BOARD_Y, holdX = K.HOLD_X + (K.LEFT_DX or 0),
      nextX = K.NEXT_X, nextW = K.NEXT_W, botBoardX = K.BOT_BOARD_X_CUR,
      botCell = K.BOT_CELL_CUR, botY = K.BOT_Y, botAtkX = K.BOT_ATK_X_CUR,
      botAtkW = K.BOT_ATK_W_CUR, ownAtkX = K.ATK_X, ownAtkW = K.ATK_W,
      ownAtkOn = vis(view.atkBg), botAtkOn = vis(view.botAtkBg),
      botRows = (view.duelActive == true) and V.botVisRows() or 0,
      botRow0Y = V.botRow0Y(),
      botOverVisible = nOverVis,
      atkInset = K.DUEL_ATK_INSET or 0,
      stageShift = K.STAGE_SHIFT or 0, leftDx = K.LEFT_DX or 0 }
  end,
  -- 运行时触屏按钮的标签（文字/字号/透明度），手机端必须真的看得见
  touchLabels = function()
    local out = {}
    for act, it in pairs(V.ui.touch or {}) do
      local c = it.tx
      out[act] = { text = c and c.text, fontSize = c and c.fontSize,
        alpha = c and c.fontColor and c.fontColor.a, visible = c and c.visible }
    end
    return out
  end,
  -- 强制触屏 + 指定布局，并把运行时按钮**显示出来**（测试要核对它们的真实位置）
  touchSet = function(idx)
    V.ui.touchDevice = true
    V.ui.touchLayout = idx
    V.showTouch(true)
  end,
  touchPage = function()
    V.ui.touchSel = { block = "L", col = 0, row = 0 }
    V.ui.touchPreset = V.ui.touchLayout or 1
    V.showScreen("touchpage")
  end,
  touchCycle = function(block, col, row, dir) V.touchCycle(block, col, row, dir) end,
  touchAssign = function(block, col, row, act) V.touchAssign(block, col, row, act) end,
  -- 触屏页里绝不该出现「键盘按键提示」控件（用户明确要求过）
  -- 触屏模式断言用：各类键位提示控件的数量 / 某屏上的文字
  -- 键位表原始数据（测试用）：候选列表 + 三个预设
  keymapData = function() return V.KEYMAP, V.PRESETS end,
  -- 触屏布局页：返回（页面预览几何, 运行时按钮几何）—— 两者必须完全一致
  touchPageGeo = function() return V.ui.touchPageGeo, V.touchGeo(V.touchActive()) end,
  touchGeo = function() return V.touchGeo(V.touchActive()) end,
  -- 奇域结算（测试/作者手动触发）
  settle = function() return V.settleNow() end,
  settleRecord = function() return V.settleRecord() end,
  settlePayload = function(kind) return V.settlePayload(kind) end,
  wins = function() return V.ui.wins or 0 end,
  -- 联机 1v1（测试 / 诊断）
  netInfo = function()
    local N = V.net
    local pr = {}
    for tok, p in pairs(N.peers) do
      pr[#pr + 1] = { token = tok, ready = p.ready and true or false,
        pieces = p.pieces, lines = p.lines, score = p.score, wins = p.wins, snapSeq = p.snapSeq,
        alive = (p.alive ~= false), place = p.place, holdType = p.holdType,
        queue = table.concat(p.queue or {}, ""), hitAt = p.hitAt, name = p.name }
    end
    return { token = myToken, ready = N.readySent and true or false, startAt = N.startAt,
      mode = N.mode, order = { table.unpack(N.order or {}) }, lastTarget = N.lastTarget,
      shownCount = view.meleeCount or 0, meleeActive = view.meleeActive and true or false,
      inMatch = N.inMatch, ended = N.ended, result = N.result, place = N.place,
      opponent = N.opponent, selfOut = N.selfOut, netMelee = netMelee,
      lobby = N.lobby and true or false, viewPeer = N.viewPeer,
      lastResult = N.last and N.last.result, lastPlace = N.last and N.last.place,
      playerCount = V.playerCount, clock = N.clock, snapSeq = N.snapSeq, peers = pr,
      wins = V.ui.wins or 0, panelWins = N.panel and N.panel.wins or nil,
      myWinsText = view.myWinsText, botWinsText = view.botWinsText,
      myWinsOn = view.myWinsOn and true or false,
      botCenterText = view.botCenterText, botCenterOn = view.botCenterOn and true or false,
      botReadyText = view.botReadyText, botReadyOn = view.botReadyOn and true or false,
      botReadyCol = view.botReadyCol,
      botCenterBgOn = view.botCenterBgOn and true or false,
      panelPieces = N.panel and N.panel.pieces or nil, panelLines = N.panel and N.panel.lines or nil,
      panelAtkCount = N.panel and #(N.panel.atkQueue or {}) or 0,
      panelAtkFirst = N.panel and N.panel.atkQueue and N.panel.atkQueue[1] or nil,
    panelPending = N.panel and (N.panel.pending or 0) or 0,
    panelStagedCount = N.panel and N.panel.staged and #N.panel.staged or 0,
      panelHold = N.panel and N.panel.holdType or nil,
      panelName = N.panel and N.panel.name or nil,
      panelQueue = N.panel and table.concat(N.panel.queue or {}, "") or "" }
end,
  netTick = function(dt) V.netTick(dt) end,
  netStart = function() V.netStartReady() end,
  netEnterLobby = function() V.netEnterLobby() end,
  netLeaveLobby = function() V.netLeaveLobby() end,
  netReset = function() V.netResetToMenu() end,
  netSetPlayers = function(n) V.playerCount = n end,
  netSync = function()
    V.syncNetWins(); V.syncNetCenter(); V.syncOverlay()
    if V.netIsMelee() then
      local n = V.netMeleeShownCount()
      if n > 0 then V.syncMeleeLayout(n); V.syncMeleePanels() end
    end
  end,
  -- 联机混战布局探针（测试 / 诊断）
  meleeSpec = function(w, h, n) return V.meleeGridSpec(w, h, n) end,
  meleeLayout = function()
    local N = V.net
    local ps, spec = {}, view.meleeSpec
    for i = 1, (view.meleeCount or 0) do
      local mp = view.meleePanels and view.meleePanels[i] or nil
      if mp ~= nil then
        local tok = N.order and N.order[i] or nil
        local p = tok and N.peers[tok] or nil
        local overVis = 0
        for k = 1, #(mp.overCells or {}) do
          local ctl = mp.overCells[k]
          if ctl ~= nil and ctl.visible == true then overVis = overVis + 1 end
        end
        ps[i] = { idx = i, x = mp.slotX, y = mp.slotY, w = mp.slotW, h = mp.slotH,
          cell = mp.cell, full = mp.full and true or false,
          boardX = mp.boardX, boardY = mp.boardY, boardW = (mp.cell or 0) * 10,
          boardH = (mp.cell or 0) * K.MP_VIS_ROWS,
          holdX = mp.holdX, holdW = mp.holdW, nextX = mp.nextX, nextW = mp.nextW,
          atkX = mp.atkX, name = mp.name and mp.name.text or nil,
          nameY = mp.nameY, nameH = K.MP_NAME_H,
          center = mp.center and mp.center.text or nil, token = tok,
          alive = p == nil or p.alive ~= false, place = p and p.place or nil,
          wins = p and p.wins or nil, overVisible = overVis }
        ps[i].miniKey = mp.miniKey
        ps[i].atkSig = mp.atkSig
      end
    end
    return { active = view.meleeActive and true or false, n = view.meleeCount or 0,
      shownCount = view.meleeCount or 0,
      grid = view.meleeGrid, spec = spec, panels = ps, stageShift = K.STAGE_SHIFT,
      boardX = K.BOARD_X, nextRight = K.NEXT_X + K.NEXT_W, designW = K.DESIGN_W }
  end,
  overlayInfo = function()
    local O = V.ui.ovCtl or {}
    local function tx(c) return c and c.text or nil end
    local function vis(c) return (c and c.visible) and true or false end
    return { title = tx(O.title), body = tx(O.text), btn = tx(O.btnTx), sbtn = tx(O.sBtnTx),
      btnVisible = vis(O.btnTx), sbtnVisible = vis(O.sBtnTx), titleVisible = vis(O.title),
      btnW = O.btnA and O.btnA.w, btnH = O.btnA and O.btnA.h,
      btnHotW = O.btnHot and O.btnHot.w, btnHotH = O.btnHot and O.btnHot.h,
      btnFont = O.btnTx and O.btnTx.fontSize, subFont = O.sBtnTx and O.sBtnTx.fontSize,
      bodyFont = O.text and O.text.fontSize, titleFont = O.title and O.title.fontSize }
  end,
  -- 手柄：设备类型 / 映射表（测试用）
  deviceInfo = function()
    return { touch = V.ui.touchDevice == true, pad = V.ui.padDevice == true, screen = V.ui.screen }
  end,
  padMap = function() return V.PAD_MAP, V.PAD_MENU, V.PAD_HINT end,
  touchPageStyle = function() return V.TOUCH_PAGE end,
  -- 「导出默认」按钮已隐藏，作者/测试仍可调这个把当前手感打成一行 Lua
  exportTune = function() return V.exportTune() end,
  settingText = function(i)
    local v = V.ui.rowVal and V.ui.rowVal[i]
    return v ~= nil and v.text or nil
  end,
  settingsRow = function(key)
    for i, r in ipairs(V.ROWS) do if r.key == key then return i end end
    return nil
  end,
  -- 测试用：像设置页点箭头一样调某一行（key 同 V.ROWS[i].key；dir = ±1）
  adjustSetting = function(key, dir)
    for i, r in ipairs(V.ROWS) do
      if r.key == key then V.ui.row = i; V.adjust(dir or 1); return true end
    end
    return false
  end,
  topHintCount = function() return (V.ui.topHint ~= nil) and #V.ui.topHint or 0 end,
  keyHintCount = function(which)
    local lists = { menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl }
    local function countIn(list)
      local n = 0
      if list == nil then return 0 end
      for i = 1, #list do
        local c = list[i]
        if c ~= nil and c.prefab == K.KEYHINT_PREFAB then n = n + 1 end
      end
      return n
    end
    if which == nil then
      local n = 0
      for _, l in pairs(lists) do n = n + countIn(l) end
      return n
    end
    return countIn(lists[which])
  end,
  textsOn = function(which)
    local list = ({ menu = V.ui.menuCtl, settings = V.ui.setCtl, keys = V.ui.keysCtl,
                    touchpage = V.ui.touchPageCtl })[which]
    local out = {}
    if list == nil then return out end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and type(c.text) == "string" then out[#out + 1] = c.text end
    end
    return out
  end,
  touchButtonCount = function()
    local n = 0
    for _ in pairs(V.ui.touch or {}) do n = n + 1 end
    return n
  end,
  touchPageHasKeyHint = function()
    local list = V.ui.touchPageCtl
    if list == nil then return false end
    for i = 1, #list do
      local c = list[i]
      if c ~= nil and c.prefab == K.KEYHINT_PREFAB then return true end
    end
    return false
  end,
  touchMapAt = function(block, col, row)
    local m = V.touchActive()
    if m == nil or m[block] == nil then return nil end
    return m[block][col .. "," .. row]
  end,
  touchPreset = function(idx)
    V.ui.touchPreset = idx
    V.applyTouchPreset(idx)
    V.refreshTouchPage()
  end,
  touchScreen = function() return V.ui.screen end,
  enterSettings = function() V.enterSettings() end,
  leaveSettings = function() V.leaveSettings() end,
  pause = function() V.togglePause() end,
  overlayKey = function() return V.ovKey end,
  act = function(a) return V.doAction(a) end,
  endAct = function(a) return V.endAction(a) end,
  spawn = spawn,
  boardAt = function(r, c) return board[r + BUF + 1][c + 1] end,
  setCell = function(r, c, t) board[r + BUF + 1][c + 1] = { t = t or "I", id = 999 } end,
  setCur = function(type, rot, x, y)
    if cur then cur.type, cur.rot, cur.x, cur.y = type, rot, x, y; curState = SHAPES[type][rot] end
  end,
  fillAll = function(t)
    for r = 0, TOT - 1 do
      for c = 0, COLS - 1 do board[r + 1][c + 1] = { t = t or "J", id = 999 } end
    end
  end,
  state = function()
    return {
      score = score, lines = lines, level = level, combo = combo, b2b = b2b,
      over = over, paused = paused, hold = holdType,
      canHold = canHold,
      cur = cur and { type = cur.type, rot = cur.rot, x = cur.x, y = cur.y } or nil,
      queue = { table.unpack(queue) },
      board = board,
      held = {
        L = { down = held.L.down, t = held.L.t, next = held.L.next, blocked = held.L.blocked,
              charged = held.L.charged, pending = held.L.pending },
        R = { down = held.R.down, t = held.R.t, next = held.R.next, blocked = held.R.blocked,
              charged = held.R.charged, pending = held.R.pending },
        active = held.active, soft = held.soft,
      },
    }
  end,
  -- ---- 触屏 / 键盘「同一条路径」差分测试钩子 ----
  -- 触屏侧：直接触发按钮控件上注册的 CursorDown/CursorUp 监听（= 玩家手指按下/抬起那条真实路径）
  touchFire = function(act, which)
    local it = V.ui.touch and V.ui.touch[act]
    if it == nil or it.hit == nil then return false end
    local ev = (which == "up") and Enum.CursorEventType.CursorUp or Enum.CursorEventType.CursorDown
    local fns = it.hit.cursorFns
    local fn = fns and fns[ev]
    if fn == nil then return false end
    local ok = pcall(fn)
    return ok
  end,
  -- 键盘侧：触发根控件上注册的按键监听（= 玩家按键那条真实路径）
  keyFire = function(name)
    local ev = Enum and Enum.KeyEventType and Enum.KeyEventType[name]
    if ev == nil then return false end
    local fns = K.root and K.root.keyFns
    local fn = fns and fns[ev]
    if fn == nil then return false end
    local ok = pcall(fn)
    return ok
  end,
  keyBound = function(name)
    local ev = Enum and Enum.KeyEventType and Enum.KeyEventType[name]
    if ev == nil then return false end
    local fns = K.root and K.root.keyFns
    return fns ~= nil and fns[ev] ~= nil
  end,
}

-- 规则层（game.lua 第 12 节）已经挂了一批 BF 钩子；这里**合并**而不是覆盖，
-- 否则装配成 blockfall-real.lua 后，规则层那些钩子（fieldRisk / pred / setCell …）会凭空消失。
BFM = _G.BF or {}
for k, v in pairs(BFX) do BFM[k] = v end
_G.BF = BFM
BFX = nil
BFM = nil
bfWarnHooks(_G.BF)   -- 垃圾预览 / 阻挡预警的只读模型（7.9 节，定义一次两处共用）
