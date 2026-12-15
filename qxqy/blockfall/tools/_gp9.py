import io

p = 'qxqy/blockfall/game.lua'
s = io.open(p, encoding='utf-8', newline='').read()

# 1) 没有当前块时，原版 bwFieldRisk 直接返回 null（= 不预警）→ 这里也直接 false
old = '''function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end'''
new = '''function fieldRiskTopout()
  if not (versusMode() or soloBackfireMode() or soloNukeMode()) then return false end
  -- 原版 bwFieldRisk：piece 或 nextType 缺失时返回 null → 不预警
  if cur == nil or queue[1] == nil then return false end'''
assert s.count(old) == 1
s = s.replace(old, new)

# 2) 预警状态变化时打一行诊断（真机排查「不该红」用）
old2 = '''  return findSpawnSpotOn(bd, nt, 0) == nil
end'''
new2 = '''  local topout = (findSpawnSpotOn(bd, nt, 0) == nil)
  -- 状态变化时打一行，方便真机核对（h=最高列高, G=这一波, cleared=本次锁定消行）
  if BF_RISK_LAST ~= topout then
    BF_RISK_LAST = topout
    print(string.format("BW risk=%s h=%d G=%d cleared=%d next=%s",
      tostring(topout), stackHeightIn(bd) or -1, g, cleared, tostring(nt)))
  end
  return topout
end'''
assert s.count(old2) == 1
s = s.replace(old2, new2)

io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
