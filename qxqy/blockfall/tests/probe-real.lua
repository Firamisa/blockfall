-- 千星奇域 · 真机自检脚本 v10（probe.lua）—— 奇匠 Lv.2 下再测文字
-- 4 个文本框 + 1 个参照方块，屏幕中上方竖排。全部由脚本实例化并写入文字。
--
-- 判定：
--   · 任意一个框里出现字 → 文字已解锁，正式版切回文本框方案
--   · 全都不出字       → 仍需 Lv.3（官方文档写明 Lv.3 解锁「自定义文本外显」），继续用七段数码管

local TXT = 1073741850
local IMG = 1073741852

local started = false
local frames = 0

local function s(v)
    local ok, r = pcall(tostring, v)
    if ok then return r end
    return "<?>"
end

local function place(c, x, y, w, h)
    if c == nil then return end
    pcall(function()
        c:SetPivot(0.5, 0.5)
        c:SetAnchorMin(0.5, 0.5)
        c:SetAnchorMax(0.5, 0.5)
        c:SetAnchoredPosition(x, y)
        c:SetSizeDelta(w, h)
        c:SetActive(true)
        c:SetVisible(true)
        c:SetAsLastSibling()
    end)
end

local function mkTxt(x, y, w, h, text, fs, fg, bg, align)
    local ok, c = pcall(game.InstantiateClientUIControl, TXT, script.object)
    if not ok or c == nil then return nil end
    place(c, x, y, w, h)
    pcall(function()
        c.enableOutline = false
        c.adaptiveFontSize = false
        c.minimumFontSize = 12
        c.fontSize = fs
        c.fontColor = fg
        c.bgColor = bg
        if align then
            c.horizontalAlignment = Enum.TextHorizontalAlignment.Center
            c.verticalAlignment = Enum.TextVerticalAlignment.Middle
        end
        c.text = text
        c:SetVisible(true)
    end)
    return c
end

local function probe()
    print("========== PROBE10 BEGIN（Lv.2 文字测试） ==========")
    local root = script.object
    local w, h = game.GetUICanvasSize()
    pcall(function()
        root:SetPivot(0.5, 0.5)
        root:SetAnchorMin(0.5, 0.5)
        root:SetAnchorMax(0.5, 0.5)
        root:SetAnchoredPosition(0, 0)
        root:SetSizeDelta(w, h)
        root:SetActive(true)
        root:SetVisible(true)
    end)
    print("CANVAS " .. s(w) .. "x" .. s(h))

    -- 1) 白底黑字，最大对比度
    local t1 = mkTxt(0, 320, 700, 90, "T1 方块狂潮 BLOCKFALL 0123456789",
        34, Color(0, 0, 0), Color(255, 255, 255), true)

    -- 2) 黑底黄字，纯数字
    local t2 = mkTxt(0, 210, 700, 90, "0123456789",
        40, Color(255, 230, 60), Color(0, 0, 0), true)

    -- 3) 不加任何对齐/颜色，只设文字（最小用例）
    local t3 = mkTxt(0, 100, 700, 90, "T3 ONLY TEXT", 32, nil, nil, nil)

    -- 4) 编进编辑器里的 txtTest（若存在）
    local okF, ed = pcall(function() return root:GetChild("txtTest") end)
    local t4 = (okF and ed) or nil
    if t4 ~= nil then
        pcall(function()
            t4.enableOutline = false
            t4.adaptiveFontSize = false
            t4.fontSize = 36
            t4.fontColor = Color(255, 255, 255)
            t4.bgColor = Color(70, 0, 70)
            t4.text = "T4 TXTTEST 中文"
            t4:SetPivot(0.5, 0.5)
            t4:SetAnchorMin(0.5, 0.5)
            t4:SetAnchorMax(0.5, 0.5)
            t4:SetAnchoredPosition(0, -10)
            t4:SetSizeDelta(700, 90)
            t4:SetActive(true)
            t4:SetVisible(true)
            t4:SetAsLastSibling()
        end)
    end

    -- 参照方块：确认画面正常
    local okI, ref = pcall(game.InstantiateClientUIControl, IMG, root)
    if okI and ref ~= nil then
        place(ref, -650, 0, 140, 140)
        pcall(function()
            ref:SetImage(Enum.ImageSource.StaticReference, 107016)
            ref.imageType = Enum.ImageType.Stretch
            ref.imageColor = Color(60, 220, 60)
        end)
    end

    local function dump(tag, c)
        if c == nil then print(tag .. ": nil") return end
        local ok, line = pcall(function()
            return string.format("%s text=[%s] fs=%s outline=%s font=%s bg=%s size=(%s,%s)",
                tag, s(c.text), s(c.fontSize), s(c.enableOutline), s(c.fontColor), s(c.bgColor),
                s(c.sizeDeltaX), s(c.sizeDeltaY))
        end)
        print(ok and line or (tag .. " 读失败 " .. s(line)))
    end
    dump("T1", t1)
    dump("T2", t2)
    dump("T3", t3)
    dump("T4", t4)

    print("========== PROBE10 END ==========")
end

function OnStart()
    print("PROBE10 OnStart")
    script:EnableUpdate(true)
end

function OnUpdate(dt)
    frames = frames + 1
    if started or frames < 3 then return end
    started = true
    local ok, err = pcall(probe)
    if not ok then print("PROBE10 异常: " .. s(err)) end
    script:EnableUpdate(false)
end

function OnDestroy()
    print("PROBE10 OnDestroy")
end
