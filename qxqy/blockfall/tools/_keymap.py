import io

p = 'qxqy/blockfall/_real_view.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('V.KEYMAP = {')
end = s.index('}', s.index('{ act = "redo"')) + 1

new = '''V.KEYMAP = {
  -- 候选列表规则：
  --   ① 第 1 个是默认值；
  --   ② **必须**包含三个预设里该动作可能用到的所有键（否则玩家切了预设后
  --      在键位页轮换就找不回来）—— 由 layout_test 的「候选覆盖预设」用例守着；
  --   ③ 后面再补几个约定俗成的键（Z/X 旋转、↑ 硬降、V/P 暂存…）。
  { act = "left",  label = "左移",        binds = { "MoveLeftKey" },
    cands = { "MoveLeftKey", "CraftspersonKey38", "CraftspersonKey19" } },
  { act = "right", label = "右移",        binds = { "MoveRightKey" },
    cands = { "MoveRightKey", "CraftspersonKey39", "CraftspersonKey21" } },
  { act = "ccw",   label = "逆时针旋转",  binds = { "CraftspersonKey19" },
    cands = { "CraftspersonKey19", "CraftspersonKey12", "CraftspersonKey38", "MoveLeftKey",
              "CraftspersonKey33", "CraftspersonKey34" } },
  { act = "cw",    label = "顺时针旋转",  binds = { "CraftspersonKey20" },
    cands = { "CraftspersonKey20", "DropKey", "CraftspersonKey36", "CraftspersonKey39",
              "MoveBackwardKey", "CraftspersonKey34" } },
  { act = "flip",  label = "180°旋转",    binds = { "CraftspersonKey16" },
    cands = { "CraftspersonKey16", "CraftspersonKey36", "CharacterSkill2Key", "CraftspersonKey15",
              "InteractKey", "CraftspersonKey17", "CraftspersonKey14" } },
  { act = "soft",  label = "软降",        binds = { "MoveBackwardKey" },
    cands = { "MoveBackwardKey", "CraftspersonKey37", "CraftspersonKey20", "CraftspersonKey35" } },
  { act = "hard",  label = "硬降",        binds = { "JumpKey" },
    cands = { "JumpKey", "MoveForwardKey", "CraftspersonKey36", "CraftspersonKey11" } },
  { act = "hold",  label = "暂存",        binds = { "CraftspersonKey21" },
    cands = { "CraftspersonKey21", "CraftspersonKey22", "SprintKey", "MoveRightKey",
              "CraftspersonKey41", "CraftspersonKey18" } },
  { act = "restart", label = "重开",      binds = { "CharacterSkill3Key" },
    -- 注：千星键位枚举里**没有 F1~F4**（只有 F5~F10），所以用 F5/F6/F7 顶替
    cands = { "CharacterSkill3Key", "CharacterSkill1Key", "CraftspersonKey23",
              "CraftspersonKey24", "CraftspersonKey25" } },
  -- 撤销 / 重做只在练习模式生效（原版是 Ctrl+Z / Ctrl+Y，千星没有组合键 → 用单键）
  { act = "undo",  label = "撤销",        binds = { "CraftspersonKey12" },
    cands = { "CraftspersonKey12" } },
  { act = "redo",  label = "重做",        binds = { "CraftspersonKey13" },
    cands = { "CraftspersonKey13" } },
}'''

s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
