/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 75-backfire-plan.js
   反噬专用评分与规划（botBackfirePlan2）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4512-4981（共 470 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 预规划命中：把上一块搜索留下的「下一块落点」直接翻成动作，不再跑一次搜索。
   调用方（实验室页）必须先确认是同一局面：盘面签名 / 块型 / hold / next[0] 全一致。
   返回 null = 这个缓存不能用（够不着 / 块型不符），调用方走正常规划。 */
function botPlanCached(state, place){
  if(!place || !state || !state.cur) return null;
  if(state.cur.type !== place.type) return null;
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ return null; }
  const r = reach && reach[place.rot + "," + place.x];
  if(!r) return null;
  return r.path.concat(["hard"]);
}
/* ===== [BF2] Backfire 专用规划 ===== */
/* 垃圾波：底部连续「整行只缺 1 格」的行（缺口同列）。cover=缺口列上方连续实心行数 */
function botBFWave2(board){
  let gapCol = -1, count = 0, topRow = -1;
  for(let r=TOT-1;r>=0;r--){
    let empty = -1, nEmpty = 0;
    for(let c=0;c<COLS;c++){ if(!board[r][c]){ nEmpty++; if(empty < 0) empty = c; } }
    if(nEmpty !== 1) break;
    if(gapCol < 0) gapCol = empty;
    else if(empty !== gapCol) break;
    topRow = r; count++;
  }
  if(count === 0 || gapCol < 0) return null;
  let cover = 0;
  for(let r=topRow-1;r>=0;r--){ if(board[r][gapCol]) cover++; else break; }
  return { col: gapCol, count: count, topRow: topRow, cover: cover, open: cover === 0 };
}
function botBFLayout2(grid){
  const heights = new Array(COLS);
  let maxH = 0;
  for(let c=0;c<COLS;c++){
    let first = -1;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ first = r; break; } }
    heights[c] = (first < 0) ? 0 : (TOT - first);
    if(heights[c] > maxH) maxH = heights[c];
  }
  let bump = 0;
  for(let c=1;c<COLS;c++) bump += Math.abs(heights[c] - heights[c-1]);
  return { heights: heights, maxH: maxH, bump: bump };
}
/* [VS] 布局缓存：botBFScore2 的 vs 分支要反复算同一盘面的 preH（2 层前瞻里 board 是同一个
   p1.grid 对象），按对象引用缓存，纯函数结果不变，只省时间。 */
function botBFLayCached(grid){
  let l = grid.__bfLay;
  if(!l){ l = botBFLayout2(grid); try{ grid.__bfLay = l; }catch(e){} }
  return l;
}
/* 全盘洞格数（轻量：逐列找第一个实心后数空格） */
function botBFHoleCells(grid){
  let n = 0;
  for(let c=0;c<COLS;c++){
    let first = -1;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ first = r; break; } }
    if(first < 0) continue;
    for(let r=first+1;r<TOT;r++) if(!grid[r][c]) n++;
  }
  return n;
}
/* 轻量硬降+落块+消行（不跑 botBoardScore，用于 2 层前瞻） */
function botBFLightPlace(board, type, rot, x){
  const y = botDropY(board, type, rot, x);
  if(y < 0) return null;
  const grid = board.map(function(row){ return row.slice(); });
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = type;
  }
  let cleared = 0;
  const keep = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
    if(full) cleared++; else keep.push(grid[r]);
  }
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  return { grid: keep, cleared: cleared, y: y };
}
function botBFGapCells(board, wave){
  if(!wave) return 0;
  let n = 0;
  for(let r=wave.topRow;r<TOT;r++) if(board[r][wave.col]) n++;
  return n;
}
/* 这一手每格落下后，所在行离「满」多近：越接近满行给分越高（促进行完成 → 消行降压） */
function botBFFillGain(board, type, rot, x, y){
  let g = 0;
  try{
    for(const p of occupied(type, rot, x, y)){
      const r = p[1], c = p[0];
      if(r < 0 || r >= TOT || c < 0 || c >= COLS) continue;
      let filled = 0;
      for(let cc=0;cc<COLS;cc++) if(board[r][cc]) filled++;
      const after = filled + 1;
      if(after === COLS) g += BOT_BF_SINGLE_W * 0.5;
      else if(after === COLS - 1) g += botBF3Fill9W;   /* [BF3] creep 相位临时用 bf-b 的 900 */
      else if(after === COLS - 2) g += BOT_BF_FILL8_W;
    }
  }catch(e){}
  return g;
}
/* [BF3] 盘面上「含垃圾格 G」的行数（未清掉的垃圾行；lab-sim 里是 "G"，engine.toState 里是 "G"） */
function botBF3GarbRows(board){
  let n = 0;
  for(let r=0;r<TOT;r++){
    const row = board[r];
    for(let c=0;c<COLS;c++){
      const v = row[c];
      if(v === "G" || (v && v.t === "G")){ n++; break; }
    }
  }
  return n;
}
/* [BF3] 每手规划时判定相位；同时把本手生效的权重写进 botBF3* 全局。
   注意：非 trap/creep/safe 时写回的就是 BF2 基线常量 -> 评分与基线逐块一致。 */
/* [BF4] 按「块」推进一次相位判定：窄门控原判 + 滞回 + cover 分带。
   只有 pieces 变化（新块）时才调用；同一块的兜底/紧急重复规划复用上一次结果。 */
function botBF4EvalPhase(board, wave, pieces){
  const lay = botBFLayout2(board);
  const holes = botBFHoleCells(board);
  const garb = botBF3GarbRows(board);
  /* [BFI] 累计垃圾行（近似 taken）：只统计新块之间的正增量 */
  if(garb > botBFILastGarb) botBFITaken += (garb - botBFILastGarb);
  botBFILastGarb = garb;
  /* 基座窄门控（e-planner 原判） */
  const byH = lay.maxH >= BOT_BF3_TRAP_MAXH;
  const byHoles = holes >= BOT_BF3_TRAP_HOLES;
  const byWave = !!BOT_BF3_TRAP_WAVE && !!(wave && wave.cover > 0) &&
    (wave.cover >= BOT_BF3_TRAP_COVER) && (lay.maxH <= BOT_BF3_TRAP_WAVE_MAXH);
  if(byH) botBF3ByH++;
  if(byHoles) botBF3ByHoles++;
  if(byWave) botBF3ByWave++;
  const rawTrap = byH || byHoles || byWave;
  const rawCreep = (lay.maxH >= BOT_BF3_CREEP_MAXH) && (garb >= BOT_BF3_CREEP_GARB);
  if(BOT_BF4_HYST){
    /* trap：危险即进；恢复条件（maxH/洞都降到很低）需连续 N 块才退 */
    if(rawTrap){ botBF4TrapHold = true; botBF4TrapExitStreak = 0; botBF4EnterTrap++; }
    else if(botBF4TrapHold){
      const okExit = (lay.maxH <= BOT_BF4_TRAP_EXIT_MAXH) && (holes <= BOT_BF4_TRAP_EXIT_HOLES);
      botBF4TrapExitStreak = okExit ? (botBF4TrapExitStreak + 1) : 0;
      if(botBF4TrapExitStreak >= BOT_BF4_TRAP_EXIT_N){ botBF4TrapHold = false; botBF4TrapExitStreak = 0; }
    }
    /* creep：trap 保持时被遮蔽；恢复条件需连续 N 块才退 */
    if(!botBF4TrapHold){
      if(rawCreep){ botBF4CreepHold = true; botBF4CreepExitStreak = 0; botBF4EnterCreep++; }
      else if(botBF4CreepHold){
        const okExit = (lay.maxH <= BOT_BF4_CREEP_EXIT_MAXH) && (garb <= BOT_BF4_CREEP_EXIT_GARB);
        botBF4CreepExitStreak = okExit ? (botBF4CreepExitStreak + 1) : 0;
        if(botBF4CreepExitStreak >= BOT_BF4_CREEP_EXIT_N){ botBF4CreepHold = false; botBF4CreepExitStreak = 0; }
      }
    }
    botBF3Trap = !!BOT_BF3_AFIX && botBF4TrapHold;
    botBF3Creep = !botBF3Trap && !!BOT_BF3_CREEP && botBF4CreepHold;
  } else {
    botBF3Trap = !!BOT_BF3_AFIX && !!rawTrap;
    botBF3Creep = !botBF3Trap && !!BOT_BF3_CREEP && !!rawCreep;
  }
  botBF3Safe = false;
  if(botBF3Trap) botBF3TrapPlans++;
  else if(botBF3Creep) botBF3CreepPlans++;
  /* [BFI] cover 分带：f 的单档 = BFI_BANDS=0 时的特例；BFI_BANDS=1 时走三档 ladder + 触发加码 + 相位。 */
  let bfiTier = 0;                     /* 0=基座 1=中 2=高 3=超 */
  let bfiDanger = true;
  if(botBF3Trap && BOT_BF4_BANDS && wave && wave.cover > 0){
    const hiCov = BOT_BF4_HI_COVER;
    if(wave.cover >= hiCov) bfiTier = 2;
    if(BOT_BFI_BANDS){
      if(wave.cover >= BOT_BFI_MID_COVER && wave.cover < hiCov) bfiTier = 1;
      if(BOT_BFI_ULTRA_COVER > 0 && wave.cover >= BOT_BFI_ULTRA_COVER) bfiTier = 3;
      /* 局面「真的危险」判定：任一条件成立 */
      bfiDanger = (holes >= BOT_BFI_REQ_HOLES) || (lay.maxH >= BOT_BFI_REQ_MAXH) ||
        (BOT_BFI_REQ_TAKEN > 0 && botBFITaken >= BOT_BFI_REQ_TAKEN) ||
        (BOT_BFI_REQ_PIECES > 0 && pieces >= BOT_BFI_REQ_PIECES);
      if(BOT_BFI_REQ && bfiTier >= 2 && !bfiDanger) bfiTier = BOT_BFI_REQ_DEMOTE;
      /* 相位组合 */
      if(BOT_BFI_PHASE === 1 && pieces < BOT_BFI_EARLY_PIECES && bfiTier > BOT_BFI_EARLY_CAP) bfiTier = BOT_BFI_EARLY_CAP;
      if(BOT_BFI_PHASE === 2 && botBFITaken < BOT_BFI_TAKEN_MIN && bfiTier > BOT_BFI_TAKEN_CAP) bfiTier = BOT_BFI_TAKEN_CAP;
      if(BOT_BFI_TAKEN_FLOOR > 0 && botBFITaken >= BOT_BFI_TAKEN_FLOOR && bfiTier < BOT_BFI_TAKEN_FLOOR_TIER) bfiTier = BOT_BFI_TAKEN_FLOOR_TIER;
    }
    if(bfiTier === 3){
      botBF4BuriedCoverW = BOT_BFI_ULTRA_BURIED_W;
      botBF4BuryPen = BOT_BFI_ULTRA_BURY_PEN;
      botBF4RescueW = BOT_BFI_ULTRA_RESCUE_W;
      botBF4HiHeightW = BOT_BFI_ULTRA_HIHEIGHT_W;
    } else if(bfiTier === 2){
      botBF4BuriedCoverW = BOT_BF4_HI_BURIED_W;
      botBF4BuryPen = BOT_BF4_HI_BURY_PEN;
      botBF4RescueW = BOT_BF4_HI_RESCUE_W;
      botBF4HiHeightW = BOT_BF4_HI_HIHEIGHT_W;
    } else if(bfiTier === 1){
      botBF4BuriedCoverW = BOT_BFI_MID_BURIED_W;
      botBF4BuryPen = BOT_BFI_MID_BURY_PEN;
      botBF4RescueW = BOT_BFI_MID_RESCUE_W;
      botBF4HiHeightW = BOT_BFI_MID_HIHEIGHT_W;
    }
    if(bfiTier > 0){
      /* A3/A4 独立加码：不满足危险条件时该组单独回落基座 */
      if(bfiTier >= 2 && BOT_BFI_A3_REQ && !bfiDanger){
        botBF4RescueW = BOT_BF_RESCUE_W;
        botBF4HiHeightW = BOT_BF_HIHEIGHT_W;
      }
      if(bfiTier >= 2 && BOT_BFI_A4_REQ && !bfiDanger){
        botBF4BuriedCoverW = BOT_BF_BURIED_COVER_W;
        botBF4BuryPen = BOT_BF_BURY_PEN;
      }
      botBF4HiCoverPlans++;
      botBFITierPlans[bfiTier]++;
      if(BOT_BFI_LOG) botBFILastTier = bfiTier;
    }
  }
}
function botBF3SetPhase(board, wave, pieces){
  botBF3Trap = false; botBF3Creep = false; botBF3Safe = false;
  /* [BF4] A3/A4 权重先回落基座值；cover 分带按本手 cover 覆盖 */
  botBF4BuriedCoverW = BOT_BF_BURIED_COVER_W;
  botBF4BuryPen = BOT_BF_BURY_PEN;
  botBF4RescueW = BOT_BF_RESCUE_W;
  botBF4HiHeightW = BOT_BF_HIHEIGHT_W;
  if(BOT_BF3_ADAPT){
    const pc = pieces | 0;
    if(pc < botBF4LastPieces){          /* pieces 变小 = 新对局：清空滞回记忆与诊断计数 */
      botBF4TrapHold = false; botBF4CreepHold = false;
      botBF4TrapExitStreak = 0; botBF4CreepExitStreak = 0;
      botBF4TrapPlans = 0; botBF4CreepPlans = 0; botBF4HiCoverPlans = 0;
      botBF4EnterTrap = 0; botBF4EnterCreep = 0;
      botBF3ByH = 0; botBF3ByHoles = 0; botBF3ByWave = 0;
      botBF4LastPieces = -1;
      botBFITaken = 0; botBFILastGarb = 0; botBFITierPlans = [0, 0, 0, 0];
      botBFKPlans = 0; botBFKHoldEligible = 0; botBFKHoldPlans = 0;
    }
    if(pc !== botBF4LastPieces){        /* 新块才推进一次（同一块重复规划不重复计数） */
      botBF4LastPieces = pc;
      botBF4EvalPhase(board, wave, pc);
    }
    if(!botBF3Trap && !botBF3Creep){
      botBF3Safe = !!BOT_BF3_SAFEFIRE && botBFLayout2(board).maxH <= BOT_BF3_SAFE_MAXH && !wave;
      if(botBF3Safe) botBF3SafePlans++;
    }
  }
  botBF3TopSoft = botBF3Creep ? BOT_BF3_CREEP_TOPSOFT : BOT_BF_TOP_SOFT;
  botBF3HeightW = botBF3Creep ? BOT_BF3_CREEP_HEIGHT_W : BOT_BF_HEIGHT_W;
  botBF3Fill9W  = botBF3Creep ? BOT_BF3_CREEP_FILL9_W  : BOT_BF_FILL9_W;
  botBF3Plans++;
  if(BOT_BF4_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      console.log("[BF4] plans=" + botBF3Plans + " trapPlans=" + botBF3TrapPlans +
        " creepPlans=" + botBF3CreepPlans + " safePlans=" + botBF3SafePlans +
        " hiCover=" + botBF4HiCoverPlans + " enterTrap=" + botBF4EnterTrap +
        " enterCreep=" + botBF4EnterCreep + " trapHold=" + (botBF4TrapHold?1:0) +
        " creepHold=" + (botBF4CreepHold?1:0));
    }catch(e){}
  }
  if(BOT_BFI_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      console.log("[BFI] plans=" + botBF3Plans + " tier0=" + botBFITierPlans[0] +
        " tier1=" + botBFITierPlans[1] + " tier2=" + botBFITierPlans[2] + " tier3=" + botBFITierPlans[3] +
        " taken~=" + botBFITaken);
    }catch(e){}
  }
  if(BOT_BF3_LOG === 2){
    try{
      const lay = botBFLayout2(board);
      console.log("[BF3P] p=" + (pieces|0) + " trap=" + (botBF3Trap?1:0) +
        " creep=" + (botBF3Creep?1:0) + " safe=" + (botBF3Safe?1:0) +
        " maxH=" + lay.maxH + " holes=" + botBFHoleCells(board) + " garb=" + botBF3GarbRows(board) +
        (wave ? " wave=" + wave.cover + "/" + wave.count : " wave=-"));
    }catch(e){}
  }
  if(BOT_BF3_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      const lay = botBFLayout2(board);
      console.log("[BF3] plans=" + botBF3Plans + " trap=" + botBF3TrapPlans +
        "(byH=" + botBF3ByH + ",byHoles=" + botBF3ByHoles + ",byWave=" + botBF3ByWave + ")" +
        " creep=" + botBF3CreepPlans + " safe=" + botBF3SafePlans +
        " maxH=" + lay.maxH + " holes=" + botBFHoleCells(board) +
        (wave ? " waveCov=" + wave.cover + "/cnt" + wave.count : " wave=-"));
    }catch(e){}
  }
}
function botBFScore2(board, grid, cleared, wave, vs){
  const lay = botBFLayout2(grid);
  /* [BF3] trap 相位才需要「落子/消行前」布局（A1/A2/A3 用）；非 trap 不算，保持基线路径。
     [VS] 对战路径（vs=true）的 preH 只服务「高压自救」，cleared>0 才算（性能）。 */
  const preH = (botBF3Trap || (vs && cleared > 0)) ? botBFLayCached(board).maxH : -1;
  const afix = botBF3Trap;                 // trap 相位：A1/A2/A3/A4
  let sc = 0;
  const bfHolesAfter = botBFHoleCells(grid);
  sc -= bfHolesAfter * BOT_BF_HOLE_W;
  /* [BFK] 高堆相位新造洞加罚：只罚「相对落子前新增」的洞格（旧洞不算新增），默认关。 */
  if(BOT_BFK_HH_PEN > 0 && lay.maxH >= BOT_BFK_HH_MIN){
    const bfNewHoles = bfHolesAfter - botBFHoleCells(board);
    if(bfNewHoles > 0) sc -= bfNewHoles * BOT_BFK_HH_PEN;
  }
  sc -= Math.max(0, lay.maxH - botBF3TopSoft) * botBF3HeightW;   // [BF3] creep 相位临时用 b 权重
  if(vs && lay.maxH > BOT_VS_HI_H) sc -= (lay.maxH - BOT_VS_HI_H) * BOT_VS_HI_W;   // [VS] 外部垃圾下压低堆高
  if(afix && BOT_BF3_A3 && preH > 9) sc -= (preH - 9) * botBF4HiHeightW;   /* [BF4] 分带可换激进值 */   // [A3] 高压段额外高度罚
  sc -= lay.bump * 6;
  sc += cleared * BOT_BF_CLEAR_W;
  if(cleared === 1) sc += BOT_BF_SINGLE_W;
  /* [A1] Backfire 自伤模型（仅 trap）：本手打出的攻击下一块变垃圾行抬回自己，
     落点越高，随机缺口越可能埋进自家堆（cover>0）-> 挖不动。 */
  if(afix && BOT_BF3_A1 && !(vs && BOT_VS_NOA1)){   /* [VS] 对战攻击不回收成自家垃圾：关 A1 */
    let selfAtk = 0;
    if(cleared === 2) selfAtk = 1;
    else if(cleared === 3) selfAtk = 2;
    else if(cleared >= 4) selfAtk = 4;
    if(selfAtk > 0){
      const riskH = Math.max(preH, lay.maxH);
      if(riskH > BOT_BF_QUAD_SAFE_H){
        sc -= selfAtk * (riskH - BOT_BF_QUAD_SAFE_H) * BOT_BF_ATK_RISK_W;
      }
    }
  }
  if(cleared >= 4){
    if(vs && BOT_VS_NOA1){
      /* [VS] 对战攻击不回收成自家垃圾：高堆四消不再按自伤罚（BOT_VS_QUAD_PEN 默认 0） */
      if(lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;
      else sc -= BOT_VS_QUAD_PEN;
    } else if(afix && BOT_BF3_A2){
      /* [A2] 四消安全判定看「消行前」高度（backfire 的 cover 由旧堆高度决定；原版看消后高度会漏判） */
      if(preH <= BOT_BF_QUAD_SAFE_H && lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;
      else sc -= BOT_BF_QUAD_PEN;
    } else {
      if(lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;       /* 低堆四消＝安全火力 */
      else sc -= BOT_BF_QUAD_PEN;                          /* 高堆四消＝再吃一波垃圾 */
    }
  }
  /* [BF3] safe 相位：低堆无波时给四消一点点安全火力奖励（默认关） */
  if(botBF3Safe && cleared >= 4) sc += BOT_BF3_SAFEFIRE_W;
  /* [A3] 高压自救（仅 trap）：>=10 行时消行是唯一降压手段，额外强奖励 */
  if(afix && BOT_BF3_A3 && preH >= 10 && cleared > 0) sc += cleared * (preH - 7) * botBF4RescueW;   /* [BF4] 分带 */
  /* [VS] 外部垃圾下「高压自救」始终生效（不只在 trap）：>=10 行时消行是唯一降压手段 */
  if(vs && !afix && BOT_VS_A3 && preH >= BOT_VS_RESCUE_H && cleared > 0)
    sc += cleared * (preH - (BOT_VS_RESCUE_H - 3)) * BOT_VS_RESCUE_W;
  /* 垃圾波处理优先级最高 */
  if(wave){
    const nw = botBFWave2(grid);
    const postN = nw ? nw.count : 0;
    const postCover = nw ? nw.cover : 0;
    const rowCut = wave.count - postN;
    const coverCut = wave.cover - postCover;
    sc += rowCut * (vs ? BOT_VS_DIG_W : BOT_BF_DIG_W);                       /* [VS] 强化挖垃圾波 */
    if(coverCut > 0) sc += coverCut * (vs ? BOT_VS_COVER_W : BOT_BF_COVER_W);
    if((afix && BOT_BF3_A4) || (vs && BOT_VS_A4)){
      /* [A4] 被埋波（trap 或 [VS] 对战）：唯一出路是单消剥 cover，重奖；
         同时严禁继续加高缺口列（否则 cover 只增不减）。 */
      const buriedW = (vs && !afix) ? BOT_VS_BURIED_COVER_W : botBF4BuriedCoverW;   /* [BF4] 分带 */
      const buryPen = (vs && !afix) ? BOT_VS_BURY_PEN : botBF4BuryPen;              /* [BF4] 分带 */
      if(coverCut > 0) sc += coverCut * buriedW;
      if(nw && nw.col === wave.col && nw.cover > wave.cover) sc -= buryPen;
    }
    if(wave.open){
      const before = botBFGapCells(board, wave), after = botBFGapCells(grid, wave);
      sc += (after - before) * (vs ? BOT_VS_GAPFILL_W : BOT_BF_GAPFILL_W);   /* [VS] */
      if(after <= before && rowCut <= 0) sc -= 400;       /* 开口的波却不填缺口：浪费 */
    } else if(coverCut <= 0 && cleared <= 0){
      const before = botBFGapCells(board, wave), after = botBFGapCells(grid, wave);
      if(after > before) sc -= 900;
    }
    const covBefore = wave.cover, covAfter = (nw && nw.col === wave.col) ? nw.cover : 0;
    if(covAfter > covBefore) sc -= 1500;
  }
  if(lay.maxH > BOT_BF_MAXH_HARD) sc -= 1e6;
  return sc;
}
function botBackfirePlan2(state){
  if(!BOT_BF_MODE || !state || !state.cur || !state.board || !state.backfire) return null;
  botBFOn = true;
  botBFKPlans++;
  botBFKLogTick();
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ reach = null; }
  if(!reach) return null;
  const wave = botBFWave2(state.board);
  botBF3SetPhase(state.board, wave, state.pieces);   /* [BF3] 每手规划时判定相位（trap/creep/safe） */
  const nxt = (state.next && state.next[0]) || null;
  let best = null, bestSc = -1e18;
  for(const k in reach){
    const st = reach[k];
    const p1 = botBFLightPlace(state.board, state.cur.type, st.rot, st.x);
    if(!p1) continue;
    let sc = botBFScore2(state.board, p1.grid, p1.cleared, wave)
      + botBFFillGain(state.board, state.cur.type, st.rot, st.x, p1.y);
    /* 2 层前瞻：用下一块的最佳落点评估这一手的后续 */
    if(BOT_BF_2PLY && nxt){
      let best2 = -1e18;
      const wave2 = botBFWave2(p1.grid);
      const spawnX = nxt === "O" ? 4 : 3;
      let reach2 = null;
      try{ reach2 = botReachSet(p1.grid, { type: nxt, rot: 0, x: spawnX, y: BUF }); }catch(e){ reach2 = null; }
      if(reach2){
        let cnt = 0;
        for(const k2 in reach2){
          if(cnt++ > 60) break;
          const st2 = reach2[k2];
          const p2 = botBFLightPlace(p1.grid, nxt, st2.rot, st2.x);
          if(!p2) continue;
          const sc2 = botBFScore2(p1.grid, p2.grid, p2.cleared, wave2)
            + botBFFillGain(p1.grid, nxt, st2.rot, st2.x, p2.y);
          if(sc2 > best2) best2 = sc2;
        }
      }
      if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
    }
    if(sc > bestSc){ bestSc = sc; best = st; }
  }
  /* ===== [BFK] 换牌支线 =====
     held = 暂存块（空则抽队列第一块）；held === cur.type 时换牌无意义，跳过。
     换牌后执行层会先 doHold→spawn(held)，held 从标准生成位 (rot0, x, BUF) 出生；
     所以 reachH 也从该出生位枚举，返回 ["hold"].concat(path,["hard"])。
     换牌后的下一块：有暂存 → next[0]（队列不变）；无暂存 → next[1]（next[0] 被抽到手上）。 */
  if(BOT_BFK_HOLD && state.canHold){
    const held = state.hold || ((state.next && state.next[0]) || null);
    if(held && held !== state.cur.type){
      botBFKHoldEligible++;
      const nxtH = state.hold ? ((state.next && state.next[0]) || null)
                              : ((state.next && state.next[1]) || null);
      const spawnXH = held === "O" ? 4 : 3;
      let reachH = null;
      try{ reachH = botReachSet(state.board, { type: held, rot: 0, x: spawnXH, y: BUF }); }catch(e){ reachH = null; }
      let bestH = null, bestHSc = -1e18;
      if(reachH){
        for(const kh in reachH){
          const sth = reachH[kh];
          const ph = botBFLightPlace(state.board, held, sth.rot, sth.x);
          if(!ph) continue;
          let sc = botBFScore2(state.board, ph.grid, ph.cleared, wave)
            + botBFFillGain(state.board, held, sth.rot, sth.x, ph.y);
          if(BOT_BF_2PLY && nxtH){
            let best2 = -1e18;
            const wave2 = botBFWave2(ph.grid);
            const spawnX2 = nxtH === "O" ? 4 : 3;
            let reach2 = null;
            try{ reach2 = botReachSet(ph.grid, { type: nxtH, rot: 0, x: spawnX2, y: BUF }); }catch(e){ reach2 = null; }
            if(reach2){
              let cnt = 0;
              for(const k2 in reach2){
                if(cnt++ > 60) break;
                const st2 = reach2[k2];
                const p2 = botBFLightPlace(ph.grid, nxtH, st2.rot, st2.x);
                if(!p2) continue;
                const sc2 = botBFScore2(ph.grid, p2.grid, p2.cleared, wave2)
                  + botBFFillGain(ph.grid, nxtH, st2.rot, st2.x, p2.y);
                if(sc2 > best2) best2 = sc2;
              }
            }
            if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
          }
          if(sc > bestHSc){ bestHSc = sc; bestH = sth; }
        }
      }
      if(bestH && bestHSc > bestSc + BOT_BFJ_HOLD_MARGIN){
        const pathH = (bestH.path && bestH.path.length) ? bestH.path.slice() : [];
        pathH.push("hard");
        botWellCol = -1;
        botGoal = "bf";
        botBFKHoldPlans++;
        botBFKLogTick();
        return ["hold"].concat(pathH);
      }
    }
  }
  if(!best) return null;
  const path = (best.path && best.path.length) ? best.path.slice() : [];
  path.push("hard");
  botWellCol = -1;
  botGoal = "bf";
  return path;
}
