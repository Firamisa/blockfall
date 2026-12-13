-- 千星奇域 API 探针：枚举键名 / 控件方法 / 信号与变量接口
-- 仅在开发期使用，正式脚本为 game.lua

local function dump(name, t)
  local n = 0
  for k, v in pairs(t or {}) do
    n = n + 1
    if n <= 400 then print(name .. "." .. tostring(k), tostring(v)) end
  end
  print(name .. " count", n)
end

function OnStart()
  print("PROBE2 start")
  dump("KeyboardKeyCode", Enum.KeyboardKeyCode)
  dump("KeyEventType", Enum.KeyEventType)
  dump("CursorEventType", Enum.CursorEventType)
  dump("CustomVariableEntityType", Enum.CustomVariableEntityType)
  dump("ImageSource", Enum.ImageSource)
  dump("ImageType", Enum.ImageType)

  local roots = game.GetClientUIRoots()
  local root = roots[1]
  print("root", root and root.name, root and root.Id)

  -- 控件方法探测：用 pcall 逐个调用，确认签名与可用性
  local function try(label, fn)
    local ok, a, b = pcall(fn)
    print("TRY " .. label, tostring(ok), tostring(a), tostring(b))
  end

  local child = game.InstantiateClientUIControl(1073742102, root)
  print("inst", child and child.Id, child and child.kind, child and child.name)
  try("SetImage", function() child:SetImage("StaticReference", 100001) end)
  child.imageColor = Color.FromRGB(255, 60, 60)
  child.anchoredPositionX = 0
  child.anchoredPositionY = 0
  child.sizeDeltaX = 40
  child.sizeDeltaY = 40
  print("img", child.imageId, child.imageSource, child.imageColor, child.sizeDeltaX)

  local label = game.InstantiateClientUIControl(1073742101, root)
  label.text = "探针"
  label.fontSize = 24
  print("text", label.text, label.fontSize)

  local btn = game.InstantiateClientUIControl(1073742103, root)
  print("btn", btn and btn.kind, btn and btn.Id)
  try("AddKey", function() return root:AddKeyEventListener("W", function() print("KEY W") end) end)
  try("AddCursor", function() return btn:AddCursorEventListener("CursorClick", function(d) print("CLICK", d and d.x, d and d.y) end) end)
  try("Signal", function() local s = game.ServerSignal("ProbeSignal"); s:AddInt(7); s:SendSignal(); return "sent" end)
  try("GetVar", function() return game.GetGlobalCustomVariableValue(Enum.CustomVariableEntityType.PlayerSelf, "Probe") end)
  print("canvas", game.GetUICanvasSize())
end
