import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 用原版口径重写 syncGarbagePreview
start = s.index('-- 垃圾行抬升预览 + 阻挡预警：')
end = s.index('-- 攻击条：每波 = 行数 × 格高')

new = '''-- 垃圾行抬升预览 + 方块阻挡预警（严格对齐 engine.js，不加任何提示文字）
--   · G = backfirePending + playerGarbagePending；都为 0 时才退回 playerAtk 最老一波
--   · 阶梯虚线：每列按「抬升后顶部」= BOARD_Y + (VIS_ROWS - 列高 - G) * CELL
--   · 会顶出（某列顶部高过可见顶）→ 线变红（engine.js gpFieldRed 同一阈值）
--   · 生成位 ❌：maxH + G ≥ 17 时在「下一块预测生成位」画红块（千星用红块代替 ❌）
--   · 场地红框：当前块直接硬降锁定后下一块会顶出 → 红框（近似 box-shadow 外发光）
K.VIS_ROWS = 20
function V.gpModelNow()
  local G = math.max(0, math.floor(backfirePending or 0)) + math.max(0, math.floor(playerGarbagePending or 0))
  if G == 0 and playerAtk ~= nil and #playerAtk > 0 then G = math.max(0, math.floor(playerAtk[1] or 0)) end
  if G <= 0 then return nil end
  local ys = {}
  local maxH = 0
  local clamped = false
  for c = 0, COLS - 1 do
    local top = TOT
    for r = 0, TOT - 1 do
      if board[r + 1][c + 1] ~= 0 then top = r; break end
    end
    local h = TOT - top
    if h > maxH then maxH = h end
    local y = K.BOARD_Y + (K.VIS_ROWS - h - G) * K.CELL
    ys[c] = y
    if y < K.BOARD_Y then clamped = true end
  end
  return { G = G, ys = ys, maxH = maxH, clamped = clamped }
end

function V.syncGarbagePreview()
  if view.gpSeg == nil then return end
  local on = (not over) and (versusMode() or soloBackfireMode() or soloNukeMode())
  local m = nil
  if on then m = V.gpModelNow() end
  local dangerSpawn = false
  if m ~= nil and (m.maxH + m.G) >= K.BW_DANGER_ROWS then dangerSpawn = true end
  local red = (m ~= nil) and (m.clamped or dangerSpawn) or false
  local key = m and (tostring(m.G) .. "|" .. tostring(m.clamped) .. "|" .. tostring(dangerSpawn)) or "off"
  if view.gpLast == key then return end
  view.gpLast = key

  -- 阶梯虚线：每列 2 段短划 + 列间竖直连接
  local idx = 0
  local lineW = 4
  local hex = red and "eb465a" or "80848c"
  local function put(x, y, w, h)
    idx = idx + 1
    local ctl = view.gpSeg[idx]
    if ctl ~= nil then
      if m ~= nil then
        V.place(ctl, x, y, w, h)
        pcall(function() ctl.imageColor = V.col(hex, 235); ctl:SetVisible(true) end)
      else
        pcall(function() ctl:SetVisible(false) end)
      end
    end
  end
  for c = 0, COLS - 1 do
    local y = m and m.ys[c] or K.BOARD_Y
    local x = K.BOARD_X + c * K.CELL
    local dash = math.max(4, math.floor(K.CELL * 0.42))
    put(x + 2, y - 1, dash, 2)                       -- 左短划
    put(x + K.CELL - dash - 2, y - 1, dash, 2)       -- 右短划
  end
  for c = 0, COLS - 2 do
    local y0 = m and m.ys[c] or K.BOARD_Y
    local y1 = m and m.ys[c + 1] or K.BOARD_Y
    local top, bot = math.min(y0, y1), math.max(y0, y1)
    put(K.BOARD_X + (c + 1) * K.CELL - 1, top, 2, math.max(2, bot - top))
  end
  for i = idx + 1, #view.gpSeg do
    local ctl = view.gpSeg[i]
    if ctl ~= nil then pcall(function() ctl:SetVisible(false) end) end
  end

  -- 生成位危险块（预测生成位 = 引擎的标准生成检查；千星用 findSpawnSpotOn）
  local showBw = dangerSpawn and (m ~= nil)
  local spot = nil
  if showBw then
    local t = queue[1]
    if t ~= nil then spot = findSpawnSpotOn(board, t, 0) end
  end
  for i = 1, #view.bwCell do
    local ctl = view.bwCell[i]
    if ctl ~= nil then
      local shown = false
      if showBw and spot ~= nil then
        local cells = SHAPES[t] and SHAPES[t][spot.rot] and SHAPES[t][spot.rot].cells
        local cell = cells and cells[i]
        if cell ~= nil then
          local rr = spot.y + cell[1] - BUF
          local cc = spot.x + cell[2]
          if rr >= 0 and rr < K.VIS_ROWS and cc >= 0 and cc < COLS then
            V.place(ctl, K.BOARD_X + cc * K.CELL, K.BOARD_Y + rr * K.CELL, K.CELL, K.CELL)
            pcall(function() ctl.imageColor = V.col("ff4056", 90); ctl:SetVisible(true) end)
            shown = true
          end
        end
      end
      if not shown then pcall(function() ctl:SetVisible(false) end) end
    end
  end
  for i = 1, #view.warnEdge do
    pcall(function() view.warnEdge[i]:SetVisible(showBw) end)
  end
end

'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
