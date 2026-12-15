import io

p = 'qxqy/blockfall/tests/layout_test.lua'
s = io.open(p, encoding='utf-8', newline='').read()

start = s.index('local KB = {}')
end = s.index('end)', start) + len('end)')
old = s[start:end]

new = '''local KB = {}
do
  -- 文档 mhtakr07vej4 的完整键位枚举：CraftspersonKey1..43 + 具名键
  local names = {
    "MoveForwardKey", "MoveBackwardKey", "MoveLeftKey", "MoveRightKey",
    "SwitchToWalkOrRunKey", "SprintKey", "JumpKey", "DropKey",
    "OpenShortcutWheelKey", "InteractKey", "NormalAttackKey",
    "CharacterSkill1Key", "CharacterSkill2Key", "CharacterSkill3Key", "CharacterSkill4Key",
    "None",
  }
  for i = 1, 43 do names[#names + 1] = "CraftspersonKey" .. i end
  for i, n in ipairs(names) do KB[n] = i end
end'''
s = s[:start] + new + s[end:]
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
