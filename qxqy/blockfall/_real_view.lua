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
K.BOARD_Y = K.CONTENT_TOP + (K.AVAIL_H - K.BOARD_H) / 2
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
K.SKIN = "outline"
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
  left = "◀", right = "▶", soft = "▼ 软降", hard = "⤓ 硬降",
  cw = "↻ 顺旋", ccw = "↺ 逆旋", flip = "180°", hold = "暂存",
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
  local l = math.floor(x * K.SCALE + 0.5)
  local t = math.floor(y * K.SCALE + 0.5)
  local r = math.floor((x + w) * K.SCALE + 0.5)
  local b = math.floor((y + h) * K.SCALE + 0.5)
  if r - l < 1 then r = l + 1 end
  if b - t < 1 then b = t + 1 end
  return l, t, r, b
end

function V.OFFX(px) return px - K.HALF_W * K.SCALE end
function V.OFFY(py) return K.HALF_H * K.SCALE - py end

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
  return c
end

function V.GLOW(cx, cy, d, hex, a)
  local ok, c = pcall(game.InstantiateClientUIControl, PF.img, K.root)
  if not ok or c == nil then return nil end
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX(cx * K.SCALE), V.OFFY(cy * K.SCALE))
    c:SetSizeDelta(d * K.SCALE, d * K.SCALE)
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
  pcall(function()
    c:SetPivot(0.5, 0.5)
    c:SetAnchorMin(0.5, 0.5)
    c:SetAnchorMax(0.5, 0.5)
    c:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    -- 文本框高度必须 ≥ fontSize*1.45+4，否则 visibleLineCount=0（整行不渲染）
    c:SetSizeDelta(r - l, math.max(b - t, math.ceil(fs * 1.45 + 4)))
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
  local l, t, r, b = V.snapRect(x, y, w, h)
  local hh = b - t
  -- 文本框高度必须 ≥ fontSize*1.45+4（否则整行不渲染）；改过字号的控件要按当前字号重算
  local okfs, fs = pcall(function() return ctl.fontSize end)
  if okfs and type(fs) == "number" then
    local need = math.ceil(fs * 1.45 + 4)
    if hh < need then hh = need end
  end
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
    ctl:SetSizeDelta(r - l, hh)
  end)
end

-- 「设计像素直出」：不吸附画布像素，按设计坐标 × SCALE 直接给位置/尺寸。
-- 用于描边 / 预览虚线：画布 1600×900 时吸附会把线落到 1.2px 网格上 → 屏幕上 2~3px 抖动。
function V.placeRaw(ctl, x, y, w, h)
  if ctl == nil then return end
  local D = K.SCALE
  local cx, cy = (x + w / 2) * D, (y + h / 2) * D
  pcall(function()
    ctl:SetAnchoredPosition(V.OFFX(cx), V.OFFY(cy))
    ctl:SetSizeDelta(math.max(1, w * D), math.max(1, h * D))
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
  K.SCALE = math.min(cw / K.DESIGN_W, ch / K.DESIGN_H)
  if K.SCALE <= 0 then K.SCALE = 1 end
  print(string.format("VIEW build canvas=%.0fx%.0f scale=%.3f cell=%.1f board=%.0fx%.0f@(%.0f,%.0f)",
    cw, ch, K.SCALE, K.CELL * K.SCALE, K.BOARD_W * K.SCALE, K.BOARD_H * K.SCALE, K.BOARD_X * K.SCALE, K.BOARD_Y * K.SCALE))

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

  -- 棋盘格
  for rr = 0, 19 do
    for cc = 0, 9 do
      local ctl = V.RECT(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, K.CELL, "0c1024", nil, false)
      view.cells[rr * 10 + cc + 1] = ctl
      view.cellShown[rr * 10 + cc + 1] = false
    end
  end
  -- ---------------------------------------------------------------- 描边皮肤控件池
  -- engine.js drawOutlinePiece：外轮廓 2px 内侧描边 + 上沿亮线；池子按需显示，
  -- 线段经过「连续段合并」所以实际用量远小于格子数（一块平铺四连方 = 4 段）。
  K.OUTLINE = true
  K.OL_LINE = 2          -- round(dpr*1.5)，dpr=1 → 2
  -- 用户 2026-12-14 反馈「看着不像」：块内先不做渐变，只留外圈描边（都是开关，改一行就能恢复）
  K.OL_GRADIENT = false  -- 整块 3 段纵向渐变（1.10 → 1.00 → 0.86）
  K.OL_TOPHL = false     -- 上沿内侧的白色亮线
  -- 棋盘描边段（含当前块）。垃圾行「每格」= 每格 4 段，堆高时最多 200 格 → 800 段，
  -- 所以这里预分配 520（全建在给菜单/结算遮罩**之前**，z 序永远在它们下面）。
  K.OL_EDGE_POOL = 520
  K.OL_TOP_POOL = 110    -- 棋盘上沿亮线段
  K.OL_MINI_EDGE = 84    -- NEXT/HOLD 描边段
  K.OL_MINI_TOP = 24
  view.olEdge, view.olTop = {}, {}
  for i = 1, K.OL_EDGE_POOL do
    view.olEdge[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "000000", 255, false)
  end
  for i = 1, K.OL_TOP_POOL do
    view.olTop[i] = V.RECT(K.BOARD_X, K.BOARD_Y, 4, 2, "FFFFFF", 56, false)
  end
  view.olEdgeN, view.olTopN, view.olKey = 0, 0, ""
  -- ⚠ 预览的描边池必须建在 HOLD / NEXT 卡片**之后**（见下面「bagLine」那段），
  -- 否则会被卡片背景盖住 —— 用户真机反馈「NEXT / HOLD 看不到描边」就是这个原因。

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

  view.edge = {}
  if K.SKIN == "outline" then
    for i = 1, 200 do
      view.edge[i] = V.RECT(0, 0, K.CELL, 2, "ffffff", 56, false)
    end
  end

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
  Lt(K.HOLD_X + 10, K.HOLD_Y + 10, K.HOLD_W - 20, 15, "HOLD", 11, "8f9ac4", "Left")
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
  V.TEXT(K.NEXT_X + 10, K.NEXT_Y + 10, K.NEXT_W - 20, 15, "NEXT", 11, "8f9ac4", "Left")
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

  -- 预览（HOLD / NEXT）的描边池：**建在卡片之后**，才不会被卡片背景压住
  view.olMe, view.olMt = {}, {}
  for i = 1, K.OL_MINI_EDGE do view.olMe[i] = V.RECT(0, 0, 4, 2, "000000", 255, false) end
  for i = 1, K.OL_MINI_TOP do view.olMt[i] = V.RECT(0, 0, 4, 2, "FFFFFF", 56, false) end
  view.olMeN, view.olMtN = 0, 0

  -- 对手场地（人机对战）：放在右栏之外的空区，10×20 小棋盘 + 标题 / 数据行。
  -- 不参与玩家侧布局，所以不会影响单人模式的任何坐标。
  K.BOT_CELL = 40
  K.BOT_W, K.BOT_H = K.BOT_CELL * 10, K.BOT_CELL * 20
  K.BOT_X = 1480
  K.BOT_Y = 96
  V.ui.botCtl = {}
  local BC = V.ui.botCtl
  BC[#BC + 1] = V.RECT(K.BOT_X - 6, K.BOT_Y - 38, K.BOT_W + 12, K.BOT_H + 38 + 44, "242c4d")
  BC[#BC + 1] = V.RECT(K.BOT_X - 5, K.BOT_Y - 37, K.BOT_W + 10, K.BOT_H + 38 + 42, "12172e")
  BC[#BC + 1] = V.RECT(K.BOT_X, K.BOT_Y, K.BOT_W, K.BOT_H, "080b18")
  view.botLabel = V.TEXT(K.BOT_X, K.BOT_Y - 32, K.BOT_W, 26, "对手", 16, "8f9ac4", "Left")
  view.botInfo = V.TEXT(K.BOT_X, K.BOT_Y + K.BOT_H + 10, K.BOT_W, 24, "", 16, "2ee6f6", "Left")
  BC[#BC + 1] = view.botLabel
  BC[#BC + 1] = view.botInfo
  view.botCells, view.botKey = {}, {}
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = V.RECT(K.BOT_X + c * K.BOT_CELL, K.BOT_Y + r * K.BOT_CELL,
        K.BOT_CELL, K.BOT_CELL, "080b18", nil, false)
      view.botCells[r * 10 + c + 1] = ctl
      BC[#BC + 1] = ctl
    end
  end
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
  K.ATK_X = K.BOARD_X - 26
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
  K.BOT_GP_HSEG = math.max(1, math.floor(K.BOT_CELL / 8 + 0.001))   -- 40px → 5 段
  K.BOT_GP_VBUDGET = 96                                             -- 面板小，≈12 行 4/4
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

  V.buildKeyHints(r)
  -- 预警 / 预览控件提到最上层：原版这些东西画在「盖住顶栏」的场地画布上，
  -- 千星里靠 z 序等价 —— 顶栏按键提示是后建的，不抬的话会把场地上方的 ❌ 盖住。
  V.raiseWarn()

  view.ready = true
  print(string.format("VIEW ready cells=%d edge=%d hold=%d next=%d",
    #view.cells, #(view.edge or {}), #view.miniHold, #view.miniNext))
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
  -- 先清掉这个 slot 上一帧的描边（重开局时 ptype 会变成 nil，早退就漏清 → 残留上一局的框）
  if slot ~= nil and view.olMe ~= nil then
    local eb, tb = (slot - 1) * 14, (slot - 1) * 4
    for i = eb + 1, eb + 14 do
      local c = view.olMe[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
    for i = tb + 1, tb + 4 do
      local c = view.olMt[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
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
  for _, p in ipairs(st.cells) do
    local rr, cc = p[1] - minr, p[2] - minc
    local ctl = list[rr * 4 + cc + 1]
    if ctl then
      local l, t, r, b = V.snapRect(ox + cc * K.CELL, oy + rr * K.CELL, K.CELL, K.CELL)
      pcall(function()
        ctl:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
        ctl:SetSizeDelta(r - l, b - t)
        ctl.imageColor = V.col(hex, alpha)
        ctl:SetVisible(true)
      end)
      view.miniOn[ctl] = true
    end
  end
  -- 描边皮肤：预览块也画外轮廓 + 上沿亮线（每个 slot 用固定的一段池子）
    if K.OUTLINE ~= false and tune.outline ~= false and slot ~= nil then
    local cells2, set2 = {}, {}
    for _, p in ipairs(st.cells) do
      local rr, cc = p[1] - minr, p[2] - minc
      cells2[#cells2 + 1] = { rr, cc }
      set2[rr * 4 + cc] = true
    end
    local eb, tb = (slot - 1) * 14, (slot - 1) * 4
    -- 预览描边跟着格子一起变暗（HOLD 不可用时 alpha=89；以前描边恒 255，用户反馈「没变暗」）
    local stE = { pool = view.olMe, n = eb, cap = eb + 14, alpha = alpha }
    local stT = { pool = view.olMt, n = tb, cap = tb + 4, alpha = 56 }
    V.olEmit(set2, cells2, 4, ox, oy, K.CELL, hex, K.OL_LINE, stE, stT, true)
    for i = stE.n + 1, eb + 14 do
      local c = view.olMe[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
    end
    for i = stT.n + 1, tb + 4 do
      local c = view.olMt[i]
      if c ~= nil then pcall(function() c:SetVisible(false) end) end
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

-- 把一个「连续段」画成一条描边（h=true 横段 / false 竖段）
local function olPut(pool, st, x, y, w, h, hex)
  st.n = st.n + 1
  if st.n > st.cap then return end
  local ctl = pool[st.n]
  if ctl == nil then return end
  V.place(ctl, x, y, math.max(1, w), math.max(1, h))
  pcall(function()
    ctl.imageColor = V.col(hex, st.alpha or 255)
    ctl:SetVisible(true)
  end)
end

-- 把一组格子（set[k]=true, k=rr*stride+cc；list={{rr,cc},...}）的**外轮廓**拆成
-- 合并后的横段/竖段，写进 stE（描边）与 stT（上沿亮线）。
-- ox/oy = 第 0 行/第 0 列的左上角设计坐标；cell = 格宽；t = 线宽
function V.olEmit(set, list, stride, ox, oy, cell, hex, t, stE, stT, inside)
  local n = #list
  if n == 0 then return end
  -- ★ 全部用**设计坐标**（1920×1080 的 1:1 屏幕像素）算，再用 V.placeRaw 直接交出去，
  --   不吸附画布像素（画布 1600×900 时吸附会让 2px 线在屏幕上变成 2~3px 抖动）。
  local td = t or K.OL_LINE
  local EL, ET, ER, EB = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    local k = rr * stride + cc
    EL[k] = ox + cc * cell
    ET[k] = oy + rr * cell
    ER[k] = ox + (cc + 1) * cell
    EB[k] = oy + (rr + 1) * cell
  end
  local function put(x, y, w, h, hex2, alpha)
    local st = (hex2 ~= nil) and stT or stE
    local pool = (hex2 ~= nil) and stT.pool or stE.pool
    st.n = st.n + 1
    if st.n > st.cap then
      if st.grow then
        local c = V.RECT(0, 0, 4, 2, "000000", 255, false)
        if c ~= nil then
          pool[#pool + 1] = c
          st.cap = #pool
        end
      end
      if st.n > st.cap then return end
    end
    local ctl = pool[st.n]
    if ctl == nil then return end
    V.placeRaw(ctl, x, y, math.max(1, w), math.max(1, h))
    pcall(function()
      ctl.imageColor = V.col(hex2 or st.hex, alpha or st.alpha or 255)
      ctl:SetVisible(true)
    end)
  end
  stE.hex = V.shadeHex(hex, 0.52)
  local topR, botR, leftC, rightC = {}, {}, {}, {}
  for i = 1, n do
    local rr, cc = list[i][1], list[i][2]
    if not set[(rr - 1) * stride + cc] then
      topR[rr] = topR[rr] or {}; local a = topR[rr]; a[#a + 1] = cc
    end
    if not set[(rr + 1) * stride + cc] then
      botR[rr] = botR[rr] or {}; local a = botR[rr]; a[#a + 1] = cc
    end
    if not set[rr * stride + (cc - 1)] then
      leftC[cc] = leftC[cc] or {}; local a = leftC[cc]; a[#a + 1] = rr
    end
    if not set[rr * stride + (cc + 1)] then
      rightC[cc] = rightC[cc] or {}; local a = rightC[cc]; a[#a + 1] = rr
    end
  end
  local function mergeList(a)
    table.sort(a)
    local out = {}
    local i = 1
    while i <= #a do
      local st0, v = a[i], a[i]
      while i + 1 <= #a and a[i + 1] == v + 1 do i = i + 1; v = a[i] end
      out[#out + 1] = { st0, v }
      i = i + 1
    end
    return out
  end
  local straddle = (inside and 0 or 1)
  local function hRun(mapR, isTop)
    for rr, cols in pairs(mapR) do
      local runs = mergeList(cols)
      for _, seg in ipairs(runs) do
        local c0, c1 = seg[1], seg[2]
        local k0, k1 = rr * stride + c0, rr * stride + c1
        local x, x2 = EL[k0], ER[k1]
        local y, y2 = ET[k0], EB[k0]
        local w = x2 - x
        if isTop then
          put(x, y, w, td, nil, nil)
          if K.OL_TOPHL ~= false and w > td * 2 then
            put(x + td, y + td, w - td * 2, td, "ffffff", 56)
          end
        else
          put(x, y2 - td + straddle, w, td, nil, nil)
        end
      end
    end
  end
  local function vRun(mapC, isLeft)
    for cc, rows in pairs(mapC) do
      local runs = mergeList(rows)
      for _, seg in ipairs(runs) do
        local r0, r1 = seg[1], seg[2]
        local k0, k1 = r0 * stride + cc, r1 * stride + cc
        local y, y2 = ET[k0], EB[k1]
        local h = y2 - y
        if isLeft then
          put(EL[k0], y, td, h, nil, nil)
        else
          put(ER[k0] - td + straddle, y, td, h, nil, nil)
        end
      end
    end
  end
  hRun(topR, true)
  hRun(botR, false)
  vRun(leftC, true)
  vRun(rightC, false)
end

-- 棋盘描边：按 cd.id 分组（固定块一块四连方一组；当前块 -2 单独一组），
-- 顺便把每格按「在组包围盒里的行位置」染成 3 段渐变的某一档。
function V.syncOutline(wantHex, wantAlpha, wantPiece)
  -- 不再按需增长（运行时 InstantiateClientUIControl 很慢，而且新控件会排到菜单/结算遮罩之后）
  local stE = { pool = view.olEdge, n = 0, cap = K.OL_EDGE_POOL }
  local stT = { pool = view.olTop, n = 0, cap = K.OL_TOP_POOL, alpha = 56 }
  if K.OUTLINE ~= false and tune.outline ~= false then
    local groups, order = {}, {}
    for i = 1, 200 do
      local pc = wantPiece[i]
      if pc ~= nil and pc ~= -3 and pc ~= -1 and pc ~= -99 and wantAlpha[i] == 255 then
        local g = groups[pc]
        if g == nil then
          g = { cells = {}, n = 0, minR = 99, maxR = -1, hex = wantHex[i] }
          groups[pc] = g
          order[#order + 1] = g
        end
        local rr = (i - 1) // 10
        local cc = (i - 1) % 10
        g.n = g.n + 1
        g.cells[g.n] = { rr, cc }
        if rr < g.minR then g.minR = rr end
        if rr > g.maxR then g.maxR = rr end
      end
    end
    -- ★ 场地上方（超屏视野，矩阵 BUF-2 / BUF-1）：这些格子不在 wantHex 里，但当前块经过时
    -- 会被画在「20 行之外」的溢出控件上 —— 也要进描边组，否则上面那截没有描边（用户反馈）
    -- ① 固定块（放置到 20 行以外）：按 cell.id 分组，和可见区同口径
    for rr = -2, -1 do
      local row = board[BUF + rr + 1]
      if row ~= nil then
        for cc = 0, 9 do
          local cell = row[cc + 1]
          if cell ~= 0 and cell ~= nil then
            local id = cell.id or 0
            if id ~= -99 then
              local g = groups[id]
              if g == nil then
                g = { cells = {}, n = 0, minR = 99, maxR = -1,
                      hex = COLOR_HEX[cell.t] or COLOR_HEX.G }
                groups[id] = g
                order[#order + 1] = g
              end
              g.n = g.n + 1
              g.cells[g.n] = { rr, cc }
              if rr < g.minR then g.minR = rr end
              if rr > g.maxR then g.maxR = rr end
            end
          end
        end
      end
    end
    -- ② 当前块（掉落中）在 20 行以外的部分
    if cur ~= nil then
      local g2 = groups[-2]
      if g2 == nil then
        g2 = { cells = {}, n = 0, minR = 99, maxR = -1, hex = COLOR_HEX[cur.type] or COLOR_HEX.G }
        groups[-2] = g2
        order[#order + 1] = g2
      end
      for _, p in ipairs(occupied(cur.type, cur.rot, cur.x, cur.y)) do
        local cc, r = p[1], p[2]
        if r < BUF and r >= BUF - 2 and cc >= 0 and cc < 10 then
          g2.n = g2.n + 1
          g2.cells[g2.n] = { r - BUF, cc }
        end
      end
    end
    for _, g in ipairs(order) do
      local span = math.max(1, g.maxR - g.minR)
      local hex0 = g.hex
      local set = {}
      for i = 1, g.n do set[g.cells[i][1] * 10 + g.cells[i][2]] = true end
      -- ① 纵向 3 段渐变：按格中心在包围盒里的位置取档（K.OL_GRADIENT 关掉就保持纯色）
      if K.OL_GRADIENT then
        for i = 1, g.n do
          local rr, cc = g.cells[i][1], g.cells[i][2]
          if rr >= 0 then                       -- 溢出格没有 wantHex，不染色（描边照画）
            local k = (rr - g.minR) / span
            local f
            if k <= 0.45 then
              f = 1.10 + (1.00 - 1.10) * (k / 0.45)
            else
              f = 1.00 + (0.86 - 1.00) * ((k - 0.45) / 0.55)
            end
            wantHex[rr * 10 + cc + 1] = V.shadeHex(hex0, f)
          end
        end
      end
      -- ②③ 外轮廓描边 + 上沿亮线
      V.olEmit(set, g.cells, 10, K.BOARD_X, K.ROW0_Y, K.CELL, hex0, K.OL_LINE, stE, stT)
    end
  end
  -- 数量变少时把多出来的隐藏掉（增量：只扫「上一帧用到、这一帧没用」的一段）
  for i = stE.n + 1, view.olEdgeN do
    local c = view.olEdge[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  for i = stT.n + 1, view.olTopN do
    local c = view.olTop[i]
    if c ~= nil then pcall(function() c:SetVisible(false) end) end
  end
  view.olEdgeN, view.olTopN = math.min(stE.n, stE.cap), math.min(stT.n, stT.cap)
end

-- 幽灵块描边（engine.js ghostBlock）：每格四边各一条 1px（设备像素）50% 线，
-- 线心内缩半像素、贴着格子内侧 —— 与 canvas strokeRect(g+dpr, h+dpr, w-2dpr, h-2dpr) 同几何。
-- cells = { { rr, cc }, ... }，rr 可以是 -2 / -1（超屏视野的两行）。固定池，不运行时新建。
function V.syncGhostEdges(cells)
  local used = 0
  local D = K.SCALE or 1
  local lw = 1 / D
  local half = 0.5 / D
  local hex = (cur ~= nil and COLOR_HEX[cur.type]) or COLOR_HEX.I
  local function put(x, y, w, h)
    used = used + 1
    local ctl = view.ghostEdge ~= nil and view.ghostEdge[used] or nil
    if ctl == nil then return end
    V.placeRaw(ctl, x, y, math.max(lw, w), math.max(lw, h))
    pcall(function()
      ctl.imageColor = V.col(hex, K.GHOST_LINE_ALPHA)
      ctl:SetVisible(true)
    end)
  end
  if cells ~= nil then
    for i = 1, #cells do
      local rr, cc = cells[i][1], cells[i][2]
      local x = K.BOARD_X + cc * K.CELL + half
      local y = K.ROW0_Y + rr * K.CELL + half
      local len = K.CELL - 2 * half
      put(x, y, len, lw)                      -- 上
      put(x, y + len - lw, len, lw)           -- 下
      put(x, y, lw, len)                      -- 左
      put(x + len - lw, y, lw, len)           -- 右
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
    V.place(it.c, it.x + K.LEFT_DX, it.y, it.w, it.h)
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
  V.ui.botShown = on and true or false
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
                    view.warnEdge, view.holdWarn, view.botWarn,
                    -- 描边池要在所有卡片/HOLD/NEXT 面板之后创建才压得住，否则预览的描边会被卡片盖掉
                    view.olEdge, view.olTop, view.olMe, view.olMt }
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
  local bxx = K.BOT_X + K.BOT_W - bc * 10
  local bn = V.gpSteps(view.botGpSeg, bxx, K.BOT_Y, bc, 20, bm,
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
  local bx = K.BOT_X + K.BOT_W - bc * 10
  V.placeGlow(view.botWarn, bx, K.BOT_Y, bc * 10, bc * 20)
  V.showGlow(view.botWarn, showBot and botRisk)
  local bused = 0
  for i = 1, 4 do
    local q = bpred and bpred.cells[i] or nil
    if q ~= nil then
      local x = bx + q.c * bc
      -- 同样允许画到对手面板上方（原版右场地的 ❌ 也画在画布溢出区）
      local y = math.max(0, K.BOT_Y + (q.r - BUF) * bc)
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
  local show = Bot.on or soloBackfireMode() or soloNukeMode()
  local waves, alphas = {}, {}
  if show then
    for i = 1, #playerAtk do waves[#waves + 1] = playerAtk[i]; alphas[#alphas + 1] = 217 end
    local tail = (playerGarbagePending or 0) + (backfirePending or 0)
    if tail > 0 then waves[#waves + 1] = tail; alphas[#alphas + 1] = 217 end
    -- 混战规则（PPS 控速）：500ms 待生效的攻击画在最后、半透明（engine.js drawAtkBar alphas）
    if ppsAtkStagedMode() then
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

-- 每帧把对手棋盘画到小面板上（只改变化的格子）
function V.syncBotPanel()
  if not Bot.on or view.botCells == nil or V.ui.botShown ~= true then return end
  local curSet = {}
  if Bot.cur then
    for _, p in ipairs(occupied(Bot.cur.type, Bot.cur.rot, Bot.cur.x, Bot.cur.y)) do
      if p[2] >= BUF and p[2] < TOT and p[1] >= 0 and p[1] < 10 then
        curSet[(p[2] - BUF) * 10 + p[1] + 1] = true
      end
    end
  end
  local clearSet = {}
  if Bot.clearing then
    local ph = math.floor((Bot.clearAcc or 0) / 55) % 3
    local fh = (ph == 0) and "FFFFFF" or ((ph == 1) and "D6F2FF" or "7FA6C8")
    for _, r in ipairs(Bot.clearing) do
      local rr = r - BUF
      if rr >= 0 and rr < 20 then clearSet[rr] = fh end
    end
  end
  for r = 0, 19 do
    local row = Bot.board[r + BUF + 1]
    local flash = clearSet[r]
    for c = 0, 9 do
      local i = r * 10 + c + 1
      local hex = nil
      if flash then
        hex = flash
      else
        local cell = row and row[c + 1]
        if cell ~= 0 and cell ~= nil then hex = COLOR_HEX[cell.t] or COLOR_HEX.G end
        if curSet[i] then hex = COLOR_HEX[Bot.cur.type] end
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
  -- 对手的攻击条：Bot.atkQueue（玩家打过去的，还没吃）+ Bot.pending（已吃下待抬）
  if view.botAtkWave ~= nil then
    local waves = {}
    for i = 1, #Bot.atkQueue do waves[#waves + 1] = Bot.atkQueue[i] end
    if (Bot.pending or 0) > 0 then waves[#waves + 1] = Bot.pending end
    local stagedFrom
    if ppsAtkStagedMode() and Bot.staged ~= nil then
      stagedFrom = #waves + 1
      for i = 1, #Bot.staged do waves[#waves + 1] = Bot.staged[i].rows end
    end
    local sig = table.concat(waves, ",")
    if view.botAtkKey.sig ~= sig then
      view.botAtkKey.sig = sig
      local bottom = K.BOT_Y + (K.BOT_CELL_CUR or K.BOT_CELL) * 20
      local cum = 0
      for i = 1, #view.botAtkWave do
        local ctl = view.botAtkWave[i]
        local rows = waves[i]
        if ctl ~= nil then
          if rows ~= nil and rows > 0 then
            local bc = K.BOT_CELL_CUR or K.BOT_CELL
            local yTop = bottom - (cum + rows) * bc
            local yBot = bottom - cum * bc
            V.place(ctl, K.BOT_ATK_X, yTop + 1, K.BOT_ATK_W, math.max(2, yBot - yTop - 1))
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
  -- 对手不计分（原版 BOT 统计里就没有 score：要算对得连软降/硬降的分数一起算）
  local info = string.format("落块 %d · 消行 %d", Bot.pieces, Bot.lines)
  if view.botInfoText ~= info then
    view.botInfoText = info
    V.setText(view.botInfo, info, "2ee6f6")
  end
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

  -- 描边皮肤：着色 + 外轮廓/上沿亮线（在下面写 cell 颜色之前调用，颜色才会生效）
  V.syncOutline(wantHex, wantAlpha, wantPiece)

  if view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e and view.edgeOn[i] ~= false then
        view.edgeOn[i] = false
        pcall(function() e:SetVisible(false) end)
      end
    end
  end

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

  -- 上沿亮线：暂时关闭（排查"每格明暗变化导致整体偏暗"）
  if false and view.edge then
    for i = 1, 200 do
      local e = view.edge[i]
      if e then
        local hex = wantHex[i]
        local show = false
        if hex ~= nil and wantAlpha[i] >= 200 then
          local up = i - 10
          if i <= 10 then
            show = true
          elseif wantHex[up] ~= hex or wantPiece[up] ~= wantPiece[i] then
            show = true
          end
        end
        if view.edgeOn[i] ~= show then
          view.edgeOn[i] = show
          pcall(function() e:SetVisible(show) end)
          if show then
            local rr = math.floor((i - 1) / 10)
            local cc = (i - 1) % 10
            local l, t, r, b = V.snapRect(K.BOARD_X + cc * K.CELL, K.ROW0_Y + rr * K.CELL, K.CELL, 2)
            pcall(function()
              e:SetAnchoredPosition(V.OFFX((l + r) / 2), V.OFFY((t + b) / 2))
              e:SetSizeDelta(r - l, math.max(1, b - t))
            end)
          end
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
      tostring(ci.mini), tostring(ci.combo), tostring(ci.b2bChain),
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
    if endlessRules() then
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
  elseif tune.mode == "versus" then modeText = "人机对战"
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
    V.ui.wins = (V.ui.wins or 0) + 1
    V.settleRecord()           -- 只记录胜场，不结束关卡（结算要玩家手动点按钮）
  else
    -- 新一局（reset 会调 setOver(false)）→ 允许再记录 / 再结算一次
    V.ui.recordedSeq, V.ui.settleReq = nil, nil
  end
end

view.tick = function(dt)
  if not view.ready then return end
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
    if ci.n > 0 then                       -- T-Spin 空转（0 行）不播音效
      if ci.hard then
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
  local spinTx = ""
  if a > 0 and ci.spin then spinTx = ci.mini and "MINI T-SPIN" or "T-SPIN" end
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
  local contentKey = spinTx .. "|" .. wordTx .. "|" .. comboNum .. "|" .. b2bTx
  if view.clearA ~= a or view.clearKey ~= contentKey then
    view.clearA = a
    view.clearKey = contentKey
    V.setText(view.tSpin, spinTx, "ff6fb5", a)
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
  if Bot.on then V.syncBotPanel() end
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
  O.sBtnHot = V.hot(sx, by, bw, bh, function() V.settleNow() end)
  O.all = { O.bg, O.title, O.text, O.pressPre, O.pressKey, O.pressPost,
            O.btnA, O.btnTx, O.btnHot,
            O.sBtnA, O.sBtnTx, O.sBtnHot }
  for i = 1, #O.all do
    if O.all[i] ~= nil then pcall(function() O.all[i]:SetVisible(false) end) end
  end
end

function V.overlayAction()
  if over then
    V.startGame()
  elseif paused then
    paused = false
    V.clearHeld()
  end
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
  paused = not paused
  if paused then V.clearHeld() end
  print("PAUSE " .. tostring(paused))
end

-- 每帧同步遮罩状态；内容只在 key 变化时重写（避免每帧写文本）
function V.syncOverlay()
  local O = V.ui.ovCtl
  if O == nil then return end
  local mode = nil
  if over then mode = "over"
  elseif paused then mode = "pause"
  elseif countdownActive then mode = "countdown" end
  local key = tostring(mode)
  if mode == "countdown" then
    key = key .. ":" .. tostring(countdownN) .. ":" .. tostring(countdownLabel)
  elseif mode == "over" then
    key = table.concat({ key, tostring(V.gameSeq), tostring(score), tostring(lines),
      tostring(level), tostring(pieces), tostring(tspins) }, ":")
  end
  if key == V.ovKey then return end
  V.ovKey = key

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
  { down = "KeyboardCraftspersonKey22Down", act = "restart" },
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
}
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
  { key = "garbageOutline", label = "垃圾行描边", opts = { "无", "每波", "每行" },
    values = { "none", "wave", "row" } },
  { key = "bfCap", label = "反噬上限", count = true, min = 8, max = 20, unit = "行" },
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
-- 网格 2×2 用 150、十字键 3×3 用 120（3×3 块更大，再大就会顶到右下角的对手面板）。
V.TOUCH_BTN = { w = 150, h = 150, gap = 12, crossW = 120, crossH = 120, crossGap = 8 }
V.ui = V.ui or {}

function V.buildTouch()
  local B = V.TOUCH_BTN
  V.ui.touch = {}
  local list = V.ui.touch
  local acts = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold" }
  for _, act in ipairs(acts) do
    local bg = V.RECT(0, 0, B.w, B.h, "1b2245", 200, false)
    local tx = V.TEXT(0, 0, B.w, B.h, V.TOUCH_LABEL[act] or act, 18, "e8ecff", "Middle", 0)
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
  local marginX, marginBottom = 56, 64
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
  -- 触屏时右下角要放按钮：对手面板缩到 cell 26（原 40），整体右对齐
  if V.layoutBotPanel ~= nil then V.layoutBotPanel(on and 26 or K.BOT_CELL) end
end

-- 对手面板按格子尺寸重摆（触屏模式缩小，给右下角的按钮让位）
function V.layoutBotPanel(cell)
  if view.botCells == nil then return end
  cell = cell or K.BOT_CELL
  K.BOT_CELL_CUR = cell
  local right = K.BOT_X + K.BOT_W
  local x = right - cell * 10
  for r = 0, 19 do
    for c = 0, 9 do
      local ctl = view.botCells[r * 10 + c + 1]
      if ctl ~= nil then V.place(ctl, x + c * cell, K.BOT_Y + r * cell, cell, cell) end
    end
  end
  if view.botAtkBg ~= nil then V.place(view.botAtkBg, x - 20, K.BOT_Y, 14, cell * 20) end
  if view.botLabel ~= nil then V.place(view.botLabel, x, K.BOT_Y - 32, cell * 10, 26) end
  if view.botInfo ~= nil then V.place(view.botInfo, x, K.BOT_Y + cell * 20 + 10, cell * 10, 24) end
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
    list[#list + 1] = V.TEXT(x, y, w, h, label, 22, "e8ecff", "Middle")
    list[#list + 1] = V.hot(x, y, w, h, fn)
    return
  end
  list[#list + 1] = V.RECT(x, y, w, h, hex or "2a3358", 255, true)
  local chipW = 62
  local _, cnt = label:gsub("[^\128-\191]", "")   -- UTF-8 码点数（中文按 1 个算）
  local labelW = cnt * 26 + 8
  local contentW = chipW + 16 + labelW
  local sx = x + math.max(12, (w - contentW) / 2)
  V.kh(list, sx, y + (h - 46) / 2, chipW, 46, codeName)
  list[#list + 1] = V.TEXT(sx + chipW + 16, y, labelW, h, label, 24, "e8ecff", "Left")
  list[#list + 1] = V.hot(x, y, w, h, fn)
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
      netActive = (V.playerCount > 1)
      print(string.format("PLAYERS %d（来自 %s）联机=%s", V.playerCount, names[i], tostring(netActive)))
      return V.playerCount
    end
  end
  print("PLAYERS 未配置（单人 / 未建节点图）→ 按单人处理")
  netActive = false
  return 1
end

function V.showScreen(name)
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
end

-- 人机对战调节行：只在选中 BOT 模式时显示；chip 高亮当前规则预设
function V.refreshVsOptions()
  local VS = V.ui and V.ui.vsCtl
  if VS == nil then return end
  local def = V.MODES[V.ui.sel or 1]
  local isBot = def ~= nil and (def.id == "bot_quad" or def.id == "bot_hydrogen")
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
-- 信号定义不用改，还是 BF_Settle 的 6 个整数，只是参数1 从「结果」变成「动作」。
K.SETTLE_KIND_RECORD = 0   -- 只记录胜场（每局结束自动发）
K.SETTLE_KIND_NOW = 1      -- 立刻结算（手动按钮）

-- 载荷：{动作, 分数, 消行, 等级, 用时秒, 胜场}（发送与测试共用，纯读）
function V.settlePayload(kind)
  return {
    kind or K.SETTLE_KIND_RECORD, math.floor(score or 0), math.floor(lines or 0),
    math.floor(level or 1), math.floor((playMs or 0) / 1000),
    math.floor(V.ui.wins or 0),
  }
end

local function sendSettle(kind)
  local p = V.settlePayload(kind)
  local ok = pcall(function()
    local sig = game.ServerSignal("BF_Settle")
    for i = 1, #p do sig:AddInt(p[i]) end
    sig:SendSignal()
  end)
  print(string.format("SETTLE send kind=%d %s | %s", kind, tostring(ok), table.concat(p, ",")))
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
    "clearWait = %d, ghost = %s, hardGuardMs = %d, preset = %d, preRotate = \"%s\", preHold = \"%s\", bfCap = %d }",
    V.framesOf(tune.das), V.framesOf(tune.arr), V.framesOf(tune.sdf),
    V.framesOf(V.ui.lockSlider or tune.lock), math.floor(tune.resets or 0),
    V.framesOf(tune.spawnWait), V.framesOf(tune.clearWait),
    tune.ghost and "true" or "false", math.floor(tonumber(tune.hardGuardMs) or 0),
    V.ui.preset or 1, tune.preRotate or "click", tune.preHold or "click",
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
  V.refreshSettings()
  print(string.format("TUNE %s = %s", r.key, tostring(tune[r.key])))
  V.saveSettings()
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
      V.setText(view.botLabel, (V.botKind == "quad") and "对手 · 困难（DeepSeek-Quad）"
        or "对手 · 地狱（Hydrogen-TSpin）", "8f9ac4")
    end
    print("BOT start kind=" .. tostring(V.botKind))
  else
    botStop()
  end
  V.showBotPanel(V.botKind ~= nil)
  -- 有攻击条的模式（人机对战 / 反噬练习 / 核弹练习）左栏都要让位，不只是对战
  local atkShown = (V.botKind ~= nil) or soloBackfireMode() or soloNukeMode()
  V.shiftLeft(atkShown and -26 or 0)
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
    HC[#HC + 1] = V.RECT(x, 10, w, 38, "1b2245", 255, true)
    HC[#HC + 1] = V.TEXT(x, 12, w, 34, label, 16, "e8ecff", "Middle")
    HC[#HC + 1] = V.hot(x, 10, w, 38, fn)
  end
  -- 顶栏左半：品牌之后放「菜单 / 设置 / 暂停」；右半整段留给 8 组按键提示
  -- （动态排布，见 V.layoutTopHints；最左只到 x≈654，不会压到按钮）
  topBtn(300, 92, "菜单", function() V.showScreen("menu") end)
  topBtn(400, 92, "设置", function() V.enterSettings() end)
  topBtn(500, 92, "暂停", function() V.togglePause() end)

  V.buildOverlay()   -- 暂停 / 结算 / 倒计时遮罩（必须建在菜单遮罩之前，才不会盖在菜单上）
  V.ui.mask = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "070913", 228, true)

  M[#M + 1] = V.TEXT(0, 96, K.DESIGN_W, 76, "方块狂潮", 64, "2ee6f6", "Middle")
  M[#M + 1] = V.TEXT(0, 168, K.DESIGN_W, 30, "BLOCKFALL", 20, "8f9ac4", "Middle")
  M[#M + 1] = V.TEXT(0, 204, K.DESIGN_W, 28,
    "SRS 旋转 · 7-bag 随机 · 幽灵落点 · Lock Delay · T-Spin · B2B · Perfect Clear", 16, "8f9ac4", "Middle")
  V.ui.menuTip = V.TEXT(0, 232, K.DESIGN_W, 26, "", 16, "ff5c7a", "Middle")
  M[#M + 1] = V.ui.menuTip

  -- 8 种模式：2 列 × 4 行卡片（单人 6 种 + 两种 BOT 对手）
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
    V.ui.modeBg[i] = V.RECT(x, y, K.MENU_CARD_W, K.MENU_CARD_H, "12172e", 255, true)
    M[#M + 1] = V.ui.modeBg[i]
    M[#M + 1] = V.TEXT(x + 18, y + 10, K.MENU_CARD_W - 36, 38, m.name, 24, "8f9ac4", "Left")
    V.ui.modeTx[i] = M[#M]
    M[#M + 1] = V.TEXT(x + 18, y + 48, K.MENU_CARD_W - 36, 26, m.desc, 16, "5a6488", "Left")
    local idx = i
    M[#M + 1] = V.hot(x, y, K.MENU_CARD_W, K.MENU_CARD_H, function()
      V.ui.sel = idx
      V.refreshMenu()
    end)
  end

  local gridBottom = 258 + 3 * (K.MENU_CARD_H + K.MENU_GAP_Y) + K.MENU_CARD_H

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

  V.btnKey(M, gridX, gridBottom + 72, gridW, 80, "JumpKey", "开始游戏",
    function() V.startGame() end, "1f6f86")
  if not (V.ui ~= nil and V.ui.touchDevice) then
    V.kh(M, gridX + 16, gridBottom + 168, 58, 42, "CraftspersonKey36")
    V.kh(M, gridX + 82, gridBottom + 168, 58, 42, "CraftspersonKey37")
    M[#M + 1] = V.TEXT(gridX + 152, gridBottom + 168, 120, 42, "选择模式", 16, "5a6488", "Left")
  end
  V.btnKey(M, gridX + gridW - 220, gridBottom + 164, 220, 56, "CraftspersonKey18", "设置",
    function() V.enterSettings() end, "2a3358")
  V.refreshVsOptions()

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
    S[#S + 1] = V.RECT(700, 884, 250, 56, "2a3358", 255, true)
    S[#S + 1] = V.TEXT(700, 884, 250, 56, "触屏布局", 20, "e8ecff", "Middle")
    S[#S + 1] = V.hot(700, 884, 250, 56, function()
      V.ui.touchPreset = V.ui.touchLayout or 1
      V.ui.touchSel = { block = "L", col = 0, row = 0 }
      V.showScreen("touchpage")
    end)
  else
    V.btnKey(S, 700, 884, 250, 56, "InteractKey", "键位设置", function()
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
  V.btnKey(S, 980, 884, 240, 56, "JumpKey", "返回", function()
    V.leaveSettings()
  end)
  for i, r in ipairs(V.ROWS) do
    -- 15 行：行距 44（按钮 38 高、文字和按钮同一条中线），行块 200..858，底部按钮 884
    local y = 200 + (i - 1) * 44
    S[#S + 1] = V.TEXT(560, y, 430, 42, r.label, 24, "8f9ac4", "Left")
    V.ui.rowVal[i] = V.TEXT(1000, y, 200, 42, "", 24, "e8ecff", "Right")
    S[#S + 1] = V.ui.rowVal[i]
    -- 按钮 54×38：在行内垂直居中（y+2 .. y+40，中心 y+21 = 文字中心），行距 46 不会叠
    S[#S + 1] = V.RECT(1224, y + 2, 54, 38, "2a3358", 255, true)
    S[#S + 1] = V.RECT(1286, y + 2, 54, 38, "2a3358", 255, true)
    -- 文字框给到 64 宽、以 54 宽的按钮为中心（32 = 64/2，按钮中心 1251 / 1313）：
    -- 真机上过窄的文字框整行不渲染，所以框比底板宽一点，文字仍然居中
    S[#S + 1] = V.TEXT(1219, y + 2, 64, 38, "◀", 26, "2ee6f6", "Middle")
    S[#S + 1] = V.TEXT(1281, y + 2, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    S[#S + 1] = V.hot(1219, y, 64, 44, function() V.ui.row = idx; V.adjust(-1) end)
    S[#S + 1] = V.hot(1281, y, 64, 44, function() V.ui.row = idx; V.adjust(1) end)
  end
  S[#S + 1] = V.hot(660, 88, 600, 44, function() V.ui.krow = 1; V.showScreen("keys") end)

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
  V.btnKey(KS, 700, 790, 250, 56, "InteractKey", "切换预设", function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  V.btnKey(KS, 980, 790, 240, 56, "JumpKey", "返回", function() V.showScreen("settings") end, "2a3358")
  -- 鼠标右键（SprintKey）实际也能由左 Shift 触发；按键提示控件显示不出左 Shift，只能硬编码文字
  V.ui.shiftNote = V.TEXT(0, 856, K.DESIGN_W, 32,
    "千星奇域默认键位下，鼠标右键可由左Shift触发", 18, "5a6488", "Middle")
  KS[#KS + 1] = V.ui.shiftNote
  -- 预设切换行
  KS[#KS + 1] = V.RECT(740, 206, 440, 50, "2a3358", 255, true)
  V.ui.presetTx = V.TEXT(740, 206, 440, 50, "预设：" .. V.PRESETS[V.ui.preset or 1].name, 24, "2ee6f6", "Middle")
  KS[#KS + 1] = V.ui.presetTx
  KS[#KS + 1] = V.hot(740, 204, 440, 54, function()
    local cur = V.ui.preset or 1
    V.applyPreset((cur % #V.PRESETS) + 1)
  end)
  for i, k in ipairs(V.KEYMAP) do
    local y = 262 + (i - 1) * 46   -- 11 行（含撤销/重做）压到 262..722，给底部按钮（790）和说明（856）让位
    KS[#KS + 1] = V.TEXT(600, y, 330, 46, k.label, 24, "8f9ac4", "Left")
    V.ui.keyHint[i] = {}
    for slot = 1, 2 do
      local x = 960 + (slot - 1) * 78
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
    KS[#KS + 1] = V.RECT(1136, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.RECT(1198, y + 2, 54, 38, "2a3358", 255, true)
    KS[#KS + 1] = V.TEXT(1131, y + 2, 64, 38, "◀", 26, "2ee6f6", "Middle")
    KS[#KS + 1] = V.TEXT(1193, y + 2, 64, 38, "▶", 26, "2ee6f6", "Middle")
    local idx = i
    KS[#KS + 1] = V.hot(1131, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(-1) end)
    KS[#KS + 1] = V.hot(1193, y, 64, 44, function() V.ui.krow = idx; V.keyAdjust(1) end)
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
  V.TOUCH_PAGE = { dim = 80, panel = { 240, 52, 1440, 336 }, panelAlpha = 205 }
  TP[#TP + 1] = V.RECT(0, 0, K.DESIGN_W, K.DESIGN_H, "06080f", V.TOUCH_PAGE.dim, true)
  TP[#TP + 1] = V.RECT(V.TOUCH_PAGE.panel[1], V.TOUCH_PAGE.panel[2],
    V.TOUCH_PAGE.panel[3], V.TOUCH_PAGE.panel[4], "0b1022", V.TOUCH_PAGE.panelAlpha, true)
  TP[#TP + 1] = V.TEXT(0, 66, K.DESIGN_W, 44, "设置 · 触屏按键布局", 28, "e8ecff", "Middle")
  TP[#TP + 1] = V.TEXT(0, 112, K.DESIGN_W, 30, "点格子选中，再点下面的动作；改动立即生效", 16, "8f9ac4", "Middle")

  -- 预设：4 个可点的块（触屏页不用键盘提示）
  TP[#TP + 1] = V.TEXT(280, 156, 80, 30, "预设", 16, "8f9ac4", "Left")
  V.ui.touchPresetChips = {}
  local prevW, prevGap = 168, 10
  for i = 1, #V.TOUCH_LAYOUTS do
    local x = 370 + (i - 1) * (prevW + prevGap)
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
        local tx = V.TEXT(0, 0, 10, 10, "", 18, "e8ecff", "Middle", 0)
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
  V.ui.touchPageLabelR = V.TEXT(1564, 630, 300, 30, "右手块", 16, "8f9ac4", "Right")
  TP[#TP + 1] = V.ui.touchPageLabelL
  TP[#TP + 1] = V.ui.touchPageLabelR

  -- 动作选择：9 个块（8 个动作 + 空），点一下赋给当前选中的格子
  V.ui.touchActChips = {}
  local actOrder = { "left", "right", "soft", "hard", "cw", "ccw", "flip", "hold", "" }
  local chipW = 118
  local actW = #actOrder * chipW + (#actOrder - 1) * 8
  local actX = 370
  TP[#TP + 1] = V.TEXT(280, 224, 96, 30, "动作", 16, "8f9ac4", "Left")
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

  V.ui.touchApplyTx = V.TEXT(280, 282, 1360, 30, "", 16, "ffd23f", "Middle")
  TP[#TP + 1] = V.ui.touchApplyTx
  TP[#TP + 1] = V.TEXT(280, 322, 1360, 28,
    "改动会立即作用到运行时的触屏按钮（本局生效）", 14, "5a6488", "Middle")
  -- 返回：纯按钮，放在顶部面板右上角（不占下半屏，避免挡住场地）
  TP[#TP + 1] = V.RECT(1540, 66, 110, 60, "2a3358", 255, true)
  TP[#TP + 1] = V.TEXT(1540, 66, 110, 60, "返回", 20, "e8ecff", "Middle")
  TP[#TP + 1] = V.hot(1540, 66, 110, 60, function() V.enterSettings() end)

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
    r:AddKeyEventListener(Enum.KeyEventType["KeyboardCraftspersonKey22Down"], function() return V.doAction("restart") end)
  end)
  print(string.format("INPUT rebind %d/%d", n, #V.KEYMAP))
  if V.ui ~= nil and V.ui.padDevice then
    local pn = V.bindPad(r, V.PAD_MAP)
    print(string.format("INPUT pad %d/%d（通用手柄，照触屏「十字键」）", pn, #V.PAD_MAP))
  end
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
  print("BF BUILD 20261215-quad-a")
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
    view.edgeOn = {}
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
    V.loadSettings()
    if script and script.RegisterServerSignalHandler then
      script:RegisterServerSignalHandler("BF_Hit", function(name, params)
        local rows = params and params[1]
        local token = params and params[2]
        if token ~= myToken then
          local n = math.max(0, math.floor(tonumber(rows) or 0))
          queueAttack(n)   -- 进攻击条：0 消行时吃下最老一波（engine.js 同口径）
          print(string.format("HIT %d", n))
        end
      end)
    end
    reset(true)
    V.detectPlayers()   -- 自动识别房间人数（需要服务器把人数写进全局自定义变量）
  end)
  if not ok then V.logErr("INIT 失败: " .. tostring(err)) end
  print(string.format("READY over=%s cells=%d", tostring(over), #(view.cells or {})))
end

function OnUpdate(dt)
  tryEnableUpdate()
  local ok, err
  if V.ui ~= nil and V.ui.screen ~= "playing" then ok = true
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
  selectMode = function(i) V.ui.sel = i; V.refreshMenu() end,
  nav = function(name) V.showScreen(name) end,
  queueAttack = queueAttack,
  atkQueue = function() return { table.unpack(playerAtk) } end,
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
  undoDepth = function() return #undoStack, #redoStack end,
  atkBar = function() return view.atkBg, view.atkWave, view.botAtkBg, view.botAtkWave end,
  -- 触屏相关（移动端）：布局表 / 当前按钮矩形
  touchLayouts = function() return V.TOUCH_LAYOUTS end,
  touchInfo = function()
    local out = { idx = V.ui.touchLayout or 1, device = V.ui.touchDevice, on = V.ui.touchOn }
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
