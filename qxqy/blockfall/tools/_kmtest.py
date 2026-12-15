import io

block = '''-- ---------- 7f. 键位候选必须覆盖所有预设能用到的键 ----------
do
  local km, presets = BF.keymap()
  check("键位表：11 个动作", km ~= nil and #km == 11, km and #km)
  check("键位表：撤销=Z、重做=Y",
    km[10].binds[1] == "CraftspersonKey12" and km[11].binds[1] == "CraftspersonKey13",
    tostring(km[10].binds[1]) .. "/" .. tostring(km[11].binds[1]))
  -- 每个动作的候选里必须包含「三个预设在该动作上可能给的每一个键」
  local missing = {}
  for i = 1, 9 do
    local seen = {}
    for _, c in ipairs(km[i].cands) do seen[c] = true end
    for pi, p in ipairs(presets) do
      for _, key in ipairs(p.map[i]) do
        if not seen[key] then
          missing[#missing + 1] = string.format("%s/%s 缺 %s", km[i].act, p.name, key)
        end
      end
    end
  end
  check("键位候选：覆盖三个预设的所有键", #missing == 0, table.concat(missing, "; "))
  -- 候选不能有重复
  local dup = {}
  for i = 1, #km do
    local seen = {}
    for _, c in ipairs(km[i].cands) do
      if seen[c] then dup[#dup + 1] = km[i].act .. ":" .. c end
      seen[c] = true
    end
  end
  check("键位候选：同一动作内无重复键", #dup == 0, table.concat(dup, ","))
  -- 每个候选都必须是真实存在的键位枚举（F1~F4 这类不存在的会被抓到）
  local bad = {}
  for i = 1, #km do
    for _, c in ipairs(km[i].cands) do
      if Enum.KeyboardKeyCode[c] == nil then bad[#bad + 1] = km[i].act .. ":" .. c end
    end
  end
  check("键位候选：全部是真实存在的键位枚举", #bad == 0, table.concat(bad, ","))
end

'''

p = 'qxqy/blockfall/tests/layout_test.lua'
s = io.open(p, encoding='utf-8', newline='').read()
anchor = '-- ---------- 8. 设置 → 键位 → 返回 → 返回：必须回到「进来时的界面」 ----------'
assert s.count(anchor) == 1
s = s.replace(anchor, block + anchor)
io.open(p, 'w', encoding='utf-8', newline='\n').write(s)
print('ok')
