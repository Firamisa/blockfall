import io
import re

# ---------------- game.lua 侧
p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# A) bwSpawnGarbage 收进 fieldRiskTopout（-1）
old = '''local function bwSpawnGarbage()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return 0 end
  local g = math.max(0, backfirePending | 0) + math.max(0, playerGarbagePending | 0)
  if #playerAtk > 0 then g = g + math.max(0, playerAtk[1] | 0) end
  return g
end

'''
if old in s:
    s = s.replace(old, '')
    s = s.replace('''function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end
  local g = bwSpawnGarbage()''',
'''function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end
  -- 下一块出场前真正会吃到的行数（engine.js bwSpawnGarbageLeft）
  local g = math.max(0, backfirePending | 0) + math.max(0, playerGarbagePending | 0)
  if #playerAtk > 0 then g = g + math.max(0, playerAtk[1] | 0) end''')

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)

# ---------------- view 侧
p2 = 'qxqy/blockfall/_real_view.lua'
v = io.open(p2, encoding='utf-8', newline='').read()

# B) 三个模板常量合并成一个表（-2）
v = v.replace('local IMG_PREFAB = 1073741852\n', 'local PF = { img = 1073741852 }\n')
v = v.replace('local TXT_PREFAB = 1073741850\n', 'PF.txt = 1073741850\n')
v = v.replace('local IMG_WHITE = 100001   -- 纯白矩形（基础形状）；107016 是「底板-彩色」自带明暗\n',
              'PF.white = 100001   -- 纯白矩形（基础形状）；107016 是「底板-彩色」自带明暗\n')
v = re.sub(r'\bIMG_PREFAB\b', 'PF.img', v)
v = re.sub(r'\bTXT_PREFAB\b', 'PF.txt', v)
v = re.sub(r'\bIMG_WHITE\b', 'PF.white', v)

# C) SAVE_FIELDS 挂到 V 上（-1）
v = v.replace('local SAVE_FIELDS = {', 'V.SAVE_FIELDS = {')
v = re.sub(r'\bSAVE_FIELDS\b', 'V.SAVE_FIELDS', v)
v = v.replace('V.V.SAVE_FIELDS', 'V.SAVE_FIELDS')

# D) diagN/diagAcc/diagNext 收进 DBG（-2）
v = v.replace('local diagN, diagAcc, diagNext = 0, 0, 0\n', '')
v = re.sub(r'\bdiagN\b', 'DBG.n', v)
v = re.sub(r'\bdiagAcc\b', 'DBG.acc', v)
v = re.sub(r'\bdiagNext\b', 'DBG.next', v)
if 'local DBG = ' not in v:
    v = v.replace('local updOn = false', 'local DBG = { n = 0, acc = 0, next = 0 }\nlocal updOn = false')

io.open(p2, 'w', encoding='utf-8', newline='\n').write(v)
print('ok')
