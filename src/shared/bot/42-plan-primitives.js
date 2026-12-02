/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 42-plan-primitives.js
   搜索队列/井带失效/四消/全消/最高攻击等基础计划
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3300-3461（共 162 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 预判四消的「硬优先」：井口 、手上是 I、这一块竖着放进井里真的能消 4 直接打四消
   搜索偶尔会因为「后面几块的总分」把这手换成横着堆叠，但四消能清空井 + 4 行攻击，
   价值远高于那点地形分（实测会把井搭坏）。只AI-A 生效*/
/* 井的「四消带」是不是已经废了：井底往上那 4 行里，只要有一格在井列之外
   而且*从上方再也填不到**的（同列上方已经有块压着 = 被盖住），这 4 行就永远凑不满，
   四消不可能成立。这时别再守—直接I 把井填掉（见 botWellFillPlan）
   canFillGap = 手头还有第二I 可用：这时「带内有一列竖缺口」不算废 —
   拿这I 去补缺口、留另一块打四消就行（不然会把这I 直接填进井里，用户报的正是这个）*/
function botWellBandDead(board, col, canFillGap){
  if(col < 0) return false;
  let floor = TOT;
  for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  if(floor - 4 < 0) return false;
  /* 【可达性】以前用「同列上方有块压着 = 填不到」判断，但那太粗：
     被压住的格子只要能从侧面滑进去（比如横放的 I）其实填得到。
     这里改成真正的可达性：从顶部空格出发做 flood fill（4 邻接、**不穿过井列**，
     井列是留给 I 的通道），带内任何一格可达就说明还能填。
     只有「带内存在不可达的空格」才算废（这一带永远凑不满 → 四消不可能）。 */
  const seen = [];
  for(let r=0;r<TOT;r++){ seen.push(new Array(COLS).fill(0)); }
  const stack = [];
  for(let c=0;c<COLS;c++){
    if(c === col) continue;
    if(!board[0][c]){ seen[0][c] = 1; stack.push([0, c]); }
  }
  while(stack.length){
    const cur = stack.pop();
    const r0 = cur[0], c0 = cur[1];
    const nb = [[r0-1,c0],[r0+1,c0],[r0,c0-1],[r0,c0+1]];
    for(const n of nb){
      const nr = n[0], nc = n[1];
      if(nr < 0 || nr >= TOT || nc < 0 || nc >= COLS) continue;
      if(nc === col) continue;                 // 不穿过井列
      if(seen[nr][nc] || board[nr][nc]) continue;
      seen[nr][nc] = 1;
      stack.push([nr, nc]);
    }
  }
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(board[r][c]) continue;               // 已填
      if(!seen[r][c]) return true;            // 带内有填不到的空格 → 这带废了
    }
  }
  /* 带内剩下的空格如果全在同一列、且上下相连  只有I 能填，别的块填进去必然先造洞
     这种也算「带废了」：与其等一个不知道什么时候来I，不如直接用 I 把井填掉
     但「还有第二个 I 可用」时不算废：缺口直接用这I 补上，另一块留给四消*/
  const emptyCells = [];
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(!board[r][c]) emptyCells.push(c);
    }
  }
  if(emptyCells.length >= 3){
    let sameCol = true;
    for(let i=1;i<emptyCells.length;i++){ if(emptyCells[i] !== emptyCells[0]){ sameCol = false; break; } }
    if(sameCol && !canFillGap) return true;
  }
  return false;
}
/* 井废了：I 竖着插进井里（不要求4 行，纯粹把井填掉、别让它继续吊着*/
function botWellFillPlan(state){
  const col = botWellCol;
  if(col < 0 || !state.cur || state.cur.type !== "I") return null;
  if(!botWellBandDead(state.board, col, botSecondIAvail)) return null;
  const reach = botReachSet(state.board, state.cur);
  let openRows = 0;
  for(let r=BUF;r<TOT;r++){ if(state.board[r][col]) break; openRows++; }
  if(openRows < 3) return null;                  // 井太浅，I 也不划算
  /* I 的竖姿：rot1 x+2、rot3 x+1 */
  const cand = [[1, col - 2], [3, col - 1]];
  for(let i=0;i<cand.length;i++){
    const rot = cand[i][0], x = cand[i][1];
    if(x < 0 || x >= COLS) continue;
    if(!reach[rot + "," + x]) continue;
    const cells = occupied("I", rot, x, BUF);
    let inWell = true;
    for(let k=0;k<cells.length;k++){ if(cells[k][0] !== col){ inWell = false; break; } }
    if(!inWell) continue;
    return reach[rot + "," + x].path.concat(["hard"]);
  }
  return null;
}
function botQuadPlan(state){
  const col = botWellCol;
  if(col < 0 || botGarbage > BOT_WELL_MAXG) return null;
  let openRows = 0;
  for(let r=BUF;r<TOT;r++){ if(state.board[r][col]) break; openRows++; }
  if(openRows < 4) return null;
  const hs = botHoleState(state.board);
  const cands = botRootCandidates(state, "I", (state.next && state.next[0]) || null, hs);
  const reach = botReachSet(state.board, state.cur);
  let best = null;
  for(let i=0;i<cands.length;i++){
    const c = cands[i];
    if((c.sim.lines | 0) < 4) continue;
    /* 【场上有洞就不硬消四】用户的要求：为了凑四消而让场地带洞/造洞不划算，宁可先补地形
       所以预判四消只在「当前场地一个洞都没有」时走这条捷径；有洞时交给正常搜
       （那里有「不许造洞」的硬约束和挖掘逻辑）*/
    if(BOT_QUAD_NO_HOLE && hs.holes > 0) continue;
    /* I 的竖姿占格不x 列：rot1 x+2、rot3 x+1 —必须按实际格子判断「整块落在井列*/
    const cells = occupied("I", c.rot, c.x, c.y);
    let allWell = true;
    for(let k=0;k<cells.length;k++){ if(cells[k][0] !== col){ allWell = false; break; } }
    if(!allWell) continue;
    if(!reach[c.rot + "," + c.x]) continue;
    if(!best || c.sim.score > best.sim.score) best = c;
  }
  if(!best) return null;
  botPreQuadInfo = { on: true, quad: true, col: col, rot: best.rot, x: best.x };
  botIDecision = { well: col, quad: true, rot: best.rot, x: best.x };
  return reach[best.rot + "," + best.x].path.concat(["hard"]);
}
/* 攻击行数优先：这一手攻击最高的落点（全消攻击最高，会被自然选中，不用单开特例）
   只在最高攻击达到四消级别（）时才硬优先，避免为1~2 行攻击破坏地形*/
function botHighestAttackPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botRootCandidates(state, state.cur.type, (state.next && state.next[0]) || null, hs);
    /* 真正的下一块前瞻（两层）：同样是四消，也要挑那个不给后面两块挖坑的位置*/
    botLookaheadAdjust(cs, (state.next && state.next[0]) || null, (state.next && state.next[1]) || null);
    let best = null, bestAtk = 0;
    for(let i=0;i<cs.length;i++){
      const c = cs[i];
      if(!c.sim || (c.sim.lines | 0) < 1) continue;
      if(!reach[c.rot + "," + c.x]) continue;
      let pc = true;
      for(let r=0;r<TOT && pc;r++){ for(let cc=0;cc<COLS;cc++){ if(c.sim.grid[r][cc]){ pc = false; break; } } }
      const atk = attackLines(c.sim.lines | 0, null, botLiveB2B, pc, sfxComboAttack(botLiveCombo + 1));
      if(atk > bestAtk || (atk === bestAtk && best && c.sim.score > best.sim.score)){ bestAtk = atk; best = c; }
    }
    if(!best || bestAtk < 4) return null;
    botLastChoice = { atkFirst: true, atk: bestAtk };
    return reach[best.rot + "," + best.x].path.concat(["hard"]);
  }catch(e){ return null; }
}
/* 全消（Perfect Clear）：这一手落+ 消行后全场清空
   这是最高价值的一手（攻击高、场地归零），AI-A 有就直接打，不再为井 / 四消让路*/
function botPerfectClearPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botRootCandidates(state, state.cur.type, (state.next && state.next[0]) || null, hs);
    let best = null;
    for(let i=0;i<cs.length;i++){
      const c = cs[i];
      if(!c.sim || (c.sim.lines | 0) < 1) continue;
      if(!reach[c.rot + "," + c.x]) continue;
      let empty = true;
      for(let r=0;r<TOT && empty;r++){ for(let cc=0;cc<COLS;cc++){ if(c.sim.grid[r][cc]){ empty = false; break; } } }
      if(empty && (!best || c.sim.score > best.sim.score)) best = c;
    }
    if(!best) return null;
    return reach[best.rot + "," + best.x].path.concat(["hard"]);
  }catch(e){ return null; }
}
/* [fix6/D] 根层首手是否「安全」：不造新洞、也不打 1~3 行普通消行 */
