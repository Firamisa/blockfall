/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 20-tspin-predict.js
   I 四消潜力、T 槽目标与 TSD 预规划辅助
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：451-799（共 349 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 「反T-Spin 槽位」：T 还有几块到的时候，先算出「把槽搭在哪里、还缺哪几格」
   TSD 槽的几何是固定的两行
     上排：只x 这一格是空的（T 的竖杆落这里），其余 9 列要填满
     下排：x-1 / x / x+1 三格是空的（T 的横杠落这里），其余 7 列要填满
     并且 x 列上方要留空，T 才能竖着落进去再转
   于是「反推」就是：在这两行里，除了 T 要占4 格之外，还缺哪些格子 —
   接下来的几块就往那些格子上补，同时别去占 T 要占的那 4 格*/
function botTSlotTargetPick(board){
  /* 几何按用户给的最TSD 图（这是唯一能真的转进去的形状）
       R-1 行：x 列必须空（T 竖着落下来的通道），x-1 / x+1 至少一侧有块（单侧屋檐
       R   行：x-1 / x / x+1 三格全空（横杆落这里
       R+1 行：只有 x 空（stem 孔），x-1 / x+1 必须有块
     井列**不排*：从用户的对局数据看（28 TSD 23 个落在同一列）
     他的 TSD 槽就是那口井 —同一1 格宽通道，I 来了打四消、T 来了TSD
     旧版把井列和两侧排除掉，所以永远搭不出他要的形状（实测 spin 一直是 0）*/
  const hs = botSurfaceRows(board);
  let best = null;
  for(let x = 1; x < COLS - 1; x++){
    /* 行号不能hs[x] —井列是全空的，hs[x] 会是 TOT（表面在场地底下）
       TSD 的两行位置由**两侧墙顶**决定：横杆行在墙顶下一行附近*/
    const wl = (hs[x-1] >= TOT) ? BUF : hs[x-1];
    const wr = (hs[x+1] >= TOT) ? BUF : hs[x+1];
    const wallTop = Math.max(wl, wr);
    for(let R = wallTop; R <= wallTop + 2; R++){
      if(R < BUF + 2 || R + 1 >= TOT) continue;
      if(board[R][x-1] || board[R][x] || board[R][x+1]) continue;
      if(board[R+1][x]) continue;
      if(!board[R+1][x-1] || !board[R+1][x+1]) continue;
      if(R - 1 <= 0) continue;
      if(board[R-1][x]) continue;
      if(!board[R-1][x-1] && !board[R-1][x+1]) continue;
      let need = 0;
      for(let c=0;c<COLS;c++){
        if(c === botWellCol) continue;
        if(c === x - 1 || c === x || c === x + 1) continue;
        if(!board[R][c]) need++;
        if(!board[R+1][c]) need++;
      }
      if(need > 10) continue;
      const sc = need * 2 + Math.abs(hs[x] - R);
      if(!best || sc < best.sc) best = { col: x, R: R, need: need, sc: sc };
    }
  }
  if(!best) return null;
  const needSet = {}, keepSet = {};
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    if(c !== best.col - 1 && c !== best.col && c !== best.col + 1 && !board[best.R][c]) needSet[best.R + "," + c] = 1;
    if(c !== best.col - 1 && c !== best.col && c !== best.col + 1 && !board[best.R + 1][c]) needSet[(best.R + 1) + "," + c] = 1;
  }
  /* 不能占：T 4 + 通道正上方那*/
  keepSet[best.R + "," + (best.col - 1)] = 1;
  keepSet[best.R + "," + best.col] = 1;
  keepSet[best.R + "," + (best.col + 1)] = 1;
  keepSet[(best.R + 1) + "," + best.col] = 1;
  keepSet[(best.R - 1) + "," + best.col] = 1;
  return { col: best.col, gapRow: best.R, barRow: best.R + 1, need: best.need,
           needSet: needSet, keepSet: keepSet };
}
/* piece-level TSD 规划器（BOT_TSD_PLAN2）：只在高分候选里搜「接下来 1~2 块」的具体落点，
   终点用 botTSpinOptions 验证 T 真能转进去（atk>=4）；验证不过整条作废。
   和打分 bias 的区别：这里存的是具体计划，只有验证通过才执行，最坏只是多算一点。 */
let BOT_TSD_PLAN2 = 0;
let BOT_TSD_P2_K = 6;
let BOT_TSD_P2_DIST = 2;    // 最多提前几块规划（1 = 只规划当前这一手，T 必须下一块到）
function botTSDPlan2(state){
  if(!BOT_TSD_PLAN2 || !botAOnly || !state.cur) return null;
  if(state.cur.type === "T") return null;
  const dist = botTDist;
  if(dist < 1 || dist > Math.max(1, BOT_TSD_P2_DIST | 0)) return null;
  /* 只在干净、不高的局面里规划 TSD：避免拿洞/塔去换一次 TSD */
  try{
    if(botHoleState(state.board).holes > 0) return null;
    if(stackHeight(state.board) > BOT_TSD_PLAN_MAXH) return null;
  }catch(e){ return null; }
  const tg = botTSDRimPick(state.board, BOT_TSD_PLAN_NEED);
  if(!tg) return null;
  const pre = [state.cur.type];
  for(let i = 0; i < dist - 1; i++){
    const t = (state.next || [])[i];
    if(!t) return null;
    pre.push(t);
  }
  const keepSet = tg.keepSet, needSet = tg.needSet;
  const reach0 = botReachSet(state.board, state.cur);
  const sp0 = botProtectWell;
  botProtectWell = false;
  let found = null;
  /* TSD 空腔本身会被算成「洞」（屋顶压着空格），所以只允许目标三列里有洞，其它列必须干净 */
  const holesOutside = function(board){
    const skipA = tg.col - 1, skipB = tg.col, skipC = tg.col + 1;
    let n = 0;
    for(let c = 0; c < COLS; c++){
      if(c === skipA || c === skipB || c === skipC) continue;
      let seen = false;
      for(let r = 0; r < TOT; r++){
        if(board[r][c]) seen = true;
        else if(seen){ n++; break; }
      }
    }
    return n;
  };
  const tsdAtk = function(board){
    let bestAtk = 0;
    try{
      for(const o of botTSpinOptions(board, { type: "T", rot: 0, x: 3, y: BUF })){
        if(o.plan && o.atk > bestAtk) bestAtk = o.atk;
      }
    }catch(e){ bestAtk = 0; }
    return bestAtk;
  };
  const scorePl = function(board, type, pl){
    let sc = 0;
    const cells = BOT_CELLS[type][pl.rot];
    for(const p of cells){
      const r = pl.y + p[1], c = pl.x + p[0];
      const key = r + "," + c;
      if(needSet[key]) sc += 40;
      if(keepSet[key]) sc -= 30;
    }
    if(pl.lines > 0 && pl.lines < 4) sc -= 400;
    if(pl.lines >= 4) sc += 60;
    try{
      const hb = botHoleState(board).holes, ha = botHoleState(pl.grid).holes;
      sc -= Math.max(0, ha - hb) * 300;
    }catch(e){}
    return sc;
  };
  try{
    const rec = function(board, idx, first){
      if(idx >= pre.length){
        /* 终局：目标三列以外必须没有洞（三列内的空腔就是 TSD 本身） */
        try{
          if(holesOutside(board) > 0) return false;
          if(stackHeight(board) > BOT_TSD_PLAN_MAXH) return false;
        }catch(e){ return false; }
        if(tsdAtk(board) >= 4){ found = { plan: first }; return true; }
        return false;
      }
      const type = pre[idx];
      const pls = ccPlacements(board, type);
      if(!pls.length) return false;
      const scored = [];
      for(const pl of pls) scored.push({ pl: pl, sc: scorePl(board, type, pl) });
      scored.sort(function(a, b){ return b.sc - a.sc; });
      const K = Math.max(2, BOT_TSD_P2_K | 0);
      for(let i = 0; i < scored.length && i < K; i++){
        const pl = scored[i].pl;
        let firstNext = first;
        if(idx === 0){
          const r = reach0[pl.rot + "," + pl.x];
          if(!r) continue;
          firstNext = r.path.concat(["hard"]);
        }
        if(rec(pl.grid, idx + 1, firstNext)) return true;
      }
      return false;
    };
    rec(state.board, 0, null);
  }catch(e){ found = null; }
  botProtectWell = sp0;
  return found ? found.plan : null;
}
/* 「rim 型」TSD 目标：只认井列，且井两壁同高（差 <=2 时补平）。
   几何（已用 tmp-tsd-geom 验证，botTSpinOptions 返回 atk6/lines7）：
     高度 h+2：一侧井壁上方有屋顶（悬挑块）
     高度 h+1：三格全空（T 的横杆行）——x-1/x/x+1
     高度 h  ：两侧井壁已填到 h（stem 行，只有井列 x 空）
     其余列高度必须 >= h+1（横杆行/清行才满）
   need 只算「补平低侧井壁 + 抬高不足的列 + 补屋顶」，通常 <=4，不再要求补两整行。 */
function botTSDRimPick(board, maxNeed){
  const w = botWellCol;
  if(!(w > 0 && w < COLS - 1)) return null;
  const hs = botSurfaceRows(board);
  const H = function(c){ return hs[c] >= TOT ? 0 : (TOT - hs[c]); };
  const hL = H(w-1), hR = H(w+1);
  const h = Math.max(hL, hR);
  if(h < 3 || Math.abs(hL - hR) > 2) return null;
  const barRow = TOT - (h + 1);
  if(barRow < BUF || barRow + 1 >= TOT) return null;
  for(const c of [w-1, w, w+1]) if(board[barRow][c]) return null;   // 横杆行必须空
  if(board[barRow + 1][w]) return null;                              // stem 必须空（井）
  let need = 0; const needSet = {};
  /* 补平低的那侧井壁到 h */
  for(const c of [w-1, w+1]){
    const hc = H(c);
    for(let hh = hc; hh < h; hh++){ need++; needSet[(TOT - 1 - hh) + "," + c] = 1; }
  }
  /* 其它列必须到 h+1，否则横杆行/清行不满 */
  for(let c = 0; c < COLS; c++){
    if(c === w || c === w - 1 || c === w + 1) continue;
    if(H(c) < h + 1){ need++; needSet[barRow + "," + c] = 1; }
  }
  /* 屋顶：h+2 高度上，x-1 或 x+1 至少一侧有块；没有就补一侧 */
  const roofRow = TOT - (h + 2);
  let roof = 0;
  if(roofRow >= 0){
    if(board[roofRow][w-1]) roof++;
    if(board[roofRow][w+1]) roof++;
    if(!roof){ need++; needSet[roofRow + "," + (w - 1)] = 1; }
  }
  if(need > maxNeed) return null;
  const keepSet = {};
  for(const c of [w - 1, w, w + 1]) keepSet[barRow + "," + c] = 1;
  return { col: w, gapRow: barRow, barRow: barRow, need: need, needSet: needSet, keepSet: keepSet };
}
/* 「T 槽列」：T 还有几块到的时候，选一列留1 格宽的凹口（不往里放块）
   让两侧堆起来 T 到时就能转进去。这是「预T-Spin」真正缺的一环：
   实测平场地上 45 次找路线 0 次命中，因为根本没有凹口*/
let BOT_TS_SLOT = false;    // 预留一列当 T 槽：能让 T 真的转进去（实测 19 T 3 次旋转入位 次算 T-Spin），
                            // 但代价是那一列连1~3 块不能放，攻/块从 0.35 掉到 0.28、四7.4
                            // 而且这些 T-Spin 基本不消行（atk 0）。等“把槽两侧两行填到只1 格”做完再开
let botTSlotCol = -1;       // 正在留的 T 槽列1 = 没在留）
function botTSlotColPick(board, wellCol){
  const hs = [];
  for(let c=0;c<COLS;c++){
    let h = 0;
    for(let r=0;r<TOT;r++){ if(board[r][c]){ h = TOT - r; break; } }
    hs.push(h);
  }
  let best = -1, bestSc = -1e9;
  for(let c=1;c<COLS-1;c++){
    if(c === wellCol || c === wellCol - 1 || c === wellCol + 1) continue;   // 别贴着井，井壁要稳
    const l = hs[c-1], r = hs[c+1];
    let sc = -hs[c] * 2;                       // 越低越好（留出凹口不占高度）
    if(l >= hs[c] + 1 && r >= hs[c] + 1) sc += 6;   // 两侧本来就比它高：天然凹
    sc -= Math.abs(l - r) * 2;                 // 两侧高度越接近越
    if(sc > bestSc){ bestSc = sc; best = c; }
  }
  return best;
}
/* 【性能】只算「T 落在 (rot,x,y) 之后会消几行」——botTSpinPotential 用它代替 botSimulateAt。
   以前每个候选都走 botSimulateAt（复制 40×10 棋盘 + 全盘 botBoardScore），实测
   botTSpinPotential 单次 556µs，是整个规划（24ms/块）里最大的一块；
   而这里只需要消行数（进 attackLines），几十微秒就能算完。 */
function botTLinesAt(board, rot, x, y){
  const cells = BOT_CELLS["T"][rot];
  let lines = 0;
  for(let i=0;i<cells.length;i++){
    const r = y + cells[i][1];
    if(r < 0) continue;
    /* 同一行只算一次（T 每行最多 3 格，去重很便宜） */
    let dup = false;
    for(let j=0;j<i;j++){ if(y + cells[j][1] === r){ dup = true; break; } }
    if(dup) continue;
    let pc = 0;
    for(let j=0;j<cells.length;j++){ if(y + cells[j][1] === r) pc++; }
    const row = board[r];
    let filled = 0;
    for(let c=0;c<COLS;c++){ if(row && row[c]) filled++; }
    if(filled + pc === COLS) lines++;
  }
  return lines;
}
function botTSpinPotential(board){
  let best = 0;
  /* 用 surface 表 O(1) 求硬降落点（等价于逐行 fits 的 while 循环，但省掉 ~80 次格检查/位置）。
     这个函数是规划里最热的几项之一（根层每个候选一次），不能用 botSimulateAt。 */
  const surf = botSurfaceRows(board);
  for(let rot=0; rot<4; rot++){
    for(let x=-2; x<COLS; x++){
      const y = botDropYFrom(board, "T", rot, x, surf);
      if(y < 0) continue;
      const cs = botTCorners(board, rot, x, y);
      if(cs.filled < 3) continue;
      const atk = attackLines(botTLinesAt(board, rot, x, y), { spin:true, mini:!cs.frontBoth }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
      if(atk > best){ best = atk; if(best >= 6) return 6; }   /* 6 = TST 上限，提前收工 */
    }
  }
  for(let preRot=0; preRot<4; preRot++){
    for(let px=-2; px<COLS; px++){
      const py = botDropYFrom(board, "T", preRot, px, surf);
      if(py <= 0) continue;
      /* dir = +1 / -1 两次；原来 for(const dir of [1,-1]) 每轮新建一个数组 */
      for(let di=0; di<2; di++){
        const dir = (di === 0) ? 1 : -1;
        const rot = (preRot + dir + 4) % 4;
        const table = BOT_T_KICK[preRot][rot];
        if(!table) continue;
        let fx = null, fy = null, ki = -1;
        for(let i=0;i<table.length;i++){
          const k = table[i];
          if(botFitsBoard(board, "T", rot, px + k[0], py + k[1])){ fx = px + k[0]; fy = py + k[1]; ki = i; break; }
        }
        if(fx === null) continue;
        const cs = botTCorners(board, rot, fx, fy);
        if(cs.filled < 3) continue;
        const atk = attackLines(botTLinesAt(board, rot, fx, fy), { spin:true, mini:!cs.frontBoth && ki !== 4 }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
        if(atk > best){ best = atk; if(best >= 6) return 6; }
      }
    }
  }
  return best;
}
/* 生成区还剩多少余地：0 = 下一块根本出不来（BOT 直接被判负）
   BotField.spawn 用的是同一套规则：BUF 往上最多试 SPAWN_UP 格，先试标准生成点
   返回3/2/1 分别表示还能在最下面 / 抬一/ 抬两格的位置生成，越大越安全*/
function botSpawnRoom(board, type){
  const t = type || "T";
  for(let up=0; up<=SPAWN_UP; up++){
    const x = t === "O" ? 4 : 3, y = BUF - up;
    if(botFitsBoard(board, t, 0, x, y)) return SPAWN_UP + 1 - up;
  }
  return 0;
}

