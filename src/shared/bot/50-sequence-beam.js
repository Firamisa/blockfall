/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 50-sequence-beam.js
   序列深搜（botSequencePlan）+ beam 搜索
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3462-3806（共 345 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botRootSafePen(sim, prevHS){
  if(!BOT_ROOT_SAFE || !sim) return 0;
  const nh = sim.holes | 0, ph = prevHS ? (prevHS.holes | 0) : 0;
  const l = sim.lines | 0;
  if(nh > ph || (l > 0 && l < 4)) return -BOT_ROOT_SAFE_PEN;
  return 0;
}
function botSequencePlan(state){
  /* anytime：先用深2 算出一个能用的方案，再一层层加深，直到用BOT_THINK_MS
     时间不够就把上一层算完的结果交回—再也不会因为一次规划卡住半天*/
  const nowMs = function(){ try{ return performance.now(); }catch(e){ return Date.now(); } };
  const t0 = nowMs(), deadline = t0 + BOT_THINK_MS;
  /* 保底深度 = BOT_FIXED_DEPTH（0 当作 3，即旧的 anytime）；再往上到 BOT_MAX_DEPTH 用 BOT_THINK_MS 预算 */
  const curPiecesNow = (typeof pieces !== "undefined" ? pieces : 0);
  const earlyOnly = (BOT_EARLY_PIECES > 0 && curPiecesNow < BOT_EARLY_PIECES);
  /* 危险局面加深（默认关）：井在中间（6-3/5-4）且左右两片最高点差 >= BOT_RISK_GAP 时，
     把保底深度提到 BOT_RISK_DEPTH。这类局面占比低，是用时间换正确取舍的地方。 */
  let riskD = 0;
  if(BOT_RISK_DEPTH > 0 && botWellCol > 0 && botWellCol < COLS - 1){
    let lMaxR = 0, rMaxR = 0, dipR = 0;
    try{
      const surfR = botSurfaceRows(state.board);
      const hR = [];
      for(let c=0;c<COLS;c++) hR.push(TOT - surfR[c]);
      for(let c=0;c<COLS;c++){
        const hh = hR[c];
        if(c < botWellCol){ if(hh > lMaxR) lMaxR = hh; }
        else if(c > botWellCol){ if(hh > rMaxR) rMaxR = hh; }
      }
      if(botWellCol > 1) dipR += Math.max(0, hR[botWellCol - 2] - hR[botWellCol - 1] - BOT_WALL_DIP_GAP);
      if(botWellCol < COLS - 2) dipR += Math.max(0, hR[botWellCol + 2] - hR[botWellCol + 1] - BOT_WALL_DIP_GAP);
    }catch(e){ lMaxR = rMaxR = dipR = 0; }
    if(Math.abs(lMaxR - rMaxR) >= BOT_RISK_GAP) riskD = BOT_RISK_DEPTH | 0;
    if(BOT_RISK_DIP > 0 && dipR >= BOT_RISK_DIP) riskD = BOT_RISK_DEPTH | 0;
  }
  const fixD = earlyOnly ? 3 : Math.max(3, Math.min(Math.max((BOT_FIXED_DEPTH | 0) || 3, riskD), Math.max(BOT_MAX_DEPTH, 3)));
  /* BOT_FIXED_DEPTH>0：只搜到这一层（确定 + 快）；=0：旧 anytime，一直加深到 BOT_MAX_DEPTH，超预算就停 */
  const maxD = earlyOnly ? 3 : ((BOT_FIXED_DEPTH | 0) > 0 ? fixD : BOT_MAX_DEPTH);
  let seqDepth = 2, seqAbort = false, seqNodes = 0, seqDeadline = deadline;
  const pcs = botBuildSearchQueue(state, 5);
  while(pcs.length < HOLD_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const hs0 = botHoleState(state.board);
  const reach0 = botReachSet(state.board, state.cur);
  let best = null;
  /* T 上方补一块、把槽盖住，本来要按「新造洞」重罚（每格 dig×1.5）
     但如果这一手造出来的洞下一步就能被 T-Spin 消掉、地形也不差，那这就是划算的
     把「新造洞」那部分惩罚退回来。只退窟窿惩罚，地形分（堆/ 起伏 / 覆盖）照旧*/
  const digW = botGene.dig === undefined ? 2.0 : botGene.dig;
  const waiveTS = function(sim, prevHS, grid){
    let sc = sim.score;
    if(!BOT_TS_WAIVE || !(!botAOnly || (BOT_TS_A && BOT_TS_WAIVE_A)) || digW <= 0 || !botTSlotsOK) return sc;
    const nh = sim.holes - prevHS.holes;
    if(nh <= 0) return sc;
    const opts = botTSpinOptions(grid, { type: "T", rot: 0, x: 3, y: BUF });
    let best = 0;
    for(const o of opts) if(o.plan && o.atk > best) best = o.atk;
    if(best >= BOT_TS_WAIVE_MIN) sc += digW * BOT_TS_WAIVE_W * nh;
    return sc;
  };
  const spawnReach = function(board, t){
    return botReachSet(board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
  };
  const visit = function(board, hold, qi, canHold, depth, first, sum, hs, b2bS, comboS, ts){
    const piece = pcs[qi];
    if(seqAbort) return;
    if((++seqNodes & 63) === 0 && nowMs() > seqDeadline) seqAbort = true;
    if(depth >= seqDepth || !piece){
      /* 终局场地分：除了地形分，再加「还有几种（要来的）方块能干净落下」—
         这一步之后场地越「宽容」，后面越不会被逼着造洞*/
      let term = botBoardScore(board, 0, false, hs, 0).score;
      if(BOT_FLEX_W > 0) term += BOT_FLEX_W * botFlexScore(board);
      const val = sum + BOT_TERM_W * term;
      if(!best || val > best.val) best = { val: val, plan: first || ["hard"], ts: !!ts };
      return;
    }
    /* B2B / Combo 要沿搜索路径往下传：现在消行估值是按真实攻击值算的，
       这两项不跟着变就会把「连消」和「B2B 加成」低估*/
    const sb0 = botLiveB2B, sc0 = botLiveCombo;
    if(b2bS !== undefined) botLiveB2B = b2bS;
    if(comboS !== undefined) botLiveCombo = comboS;
    const after = pcs[qi + 1] || null;
    const w = BOT_LAYER_W[depth] || 0.2;
    const nb = HOLD_BRANCHES[depth] || 3;
    // A) 直接落这一
    /* 根层复用根候选缓存（和主路径/ATK/PC 同一 key），深处才是新盘面、照常算 */
    const cands = (depth === 0 && board === state.board)
      ? botRootCandidates(state, piece, after, hs)
      : botCandidates(board, piece, after, depth > 0, hs);
    if(cands.length){
      /* 根层才做下一块前瞻：深处的每次展开都算一遍会直接吃掉 think 预算 */
      if(depth === 0) botLookaheadAdjust(cands, after, pcs[qi + 2] || null);
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const reach = depth === 0
        ? (piece === state.cur.type ? reach0 : spawnReach(board, piece)) : null;
      /* 6-3 根层区域约束（默认关）：左右两片最高点差 >= gap 时，当前块只走低的那片
         （低片没有任何可达落点则放弃约束）。3 格宽那侧一旦落后很难补：
         竖 L/J 的脚会踩进井列（被井保护挡住），I 又要留给四消，所以宁可在根层强制去补它。 */
      let lowSide = 0;
      if(depth === 0 && BOT_ROOT_REGION > 0 && botWellCol > 0 && botWellCol < COLS - 1){
        let lM0 = 0, rM0 = 0;
        try{
          const srf0 = botSurfaceRows(board);
          for(let c0=0;c0<COLS;c0++){
            const h0 = TOT - srf0[c0];
            if(c0 < botWellCol){ if(h0 > lM0) lM0 = h0; }
            else if(c0 > botWellCol){ if(h0 > rM0) rM0 = h0; }
          }
        }catch(e){ lM0 = rM0 = 0; }
        if(Math.abs(lM0 - rM0) >= BOT_ROOT_REGION_GAP){
          const side = (lM0 < rM0) ? 1 : 2;
          let has = false;
          for(let i0=0;i0<cands.length && !has;i0++){
            const c0 = cands[i0];
            if(!reach[c0.rot + "," + c0.x]) continue;
            const cc0 = BOT_CELLS[piece][c0.rot];
            let mn0 = 99, mx0 = -1;
            for(let k0=0;k0<cc0.length;k0++){ const col0 = c0.x + cc0[k0][0]; if(col0 < mn0) mn0 = col0; if(col0 > mx0) mx0 = col0; }
            if(side === 1 ? (mx0 < botWellCol) : (mn0 > botWellCol)) has = true;
          }
          if(has) lowSide = side;
        }
      }
      let used = 0;
      for(const c of cands){
        if(depth === 0 && !reach[c.rot + "," + c.x]) continue;
        if(depth === 0 && lowSide){
          const cc1 = BOT_CELLS[piece][c.rot];
          let mn1 = 99, mx1 = -1;
          for(let k1=0;k1<cc1.length;k1++){ const col1 = c.x + cc1[k1][0]; if(col1 < mn1) mn1 = col1; if(col1 > mx1) mx1 = col1; }
          if(lowSide === 1 ? !(mx1 < botWellCol) : !(mn1 > botWellCol)) continue;
        }
        if(used++ >= nb) break;
        const acts = first || (depth === 0 ? reach[c.rot + "," + c.x].path.concat(["hard"]) : null);
        visit(c.sim.grid, hold, qi + 1, true, depth + 1, acts,
          sum + w * waiveTS(c.sim, hs, c.sim.grid) + (depth === 0 ? botRootSafePen(c.sim, hs) : 0),
          c.sim.hs, c.sim.b2b, c.sim.combo, ts);
      }
    }
    /* T-Spin 的路线枚举：**默认不进搜索**（路线枚举太脆，MisaMino/CC 都不这么做）
       现在"搭槽"由评估里的形状分（T1/T2/单侧屋檐）驱动，落点交给通用枚举
       只有在根层且手上就是 T 时，才用路线枚举做最终确认（botPlanActions 里的 TS 分支）*/
    if(BOT_TS_SEARCH_ROUTE && piece === "T" && depth <= 3){
      const start = depth === 0 ? state.cur : { type: "T", rot: 0, x: 3, y: BUF };
      let ti = 0;
      for(const op of botTSpinOptions(board, start)){
        if(ti++ >= 4) break;
        if(depth === 0 && !op.plan) continue;
        const acts = first || (depth === 0 ? op.plan : null);
        visit(op.sim.grid, hold, qi + 1, true, depth + 1, acts,
          sum + w * (op.sim.score + op.atk * (botGene.atk === undefined ? 0.6 : botGene.atk) * 12),
          { cover: op.sim.holeDepth, holes: op.sim.holes, holeW: op.sim.holeW, digOK: false }, op.sim.b2b, op.sim.combo, true);
      }
    }
    // B) 先暂存，再落换出来的那一
    if(canHold){
      /* 暂存换出来的到底是哪一块：暂存位空着时，引擎换出来的*真实队列*（state.next[0]），
         不是搜索队列pcs[qi+1]。平时两者相同，但「预判四消」会把即将来的那I 从搜索队列里
         摘掉（见 botBuildSearchQueue），此时若被摘掉的正好是队列头（skipAt===1），
         pcs[qi+1] 就变成了 I 后面的那一—于是计划T 的路径生成，引擎却换I 来执行，
         表现就是「S 换成I，然I 在出生列横着硬降」（用户报的 bug，LJSITOZ 开局的第 3 手；
         当前构建#seed=5793 正好给出这个开局，可离线复现_debug/probe/replay-state.mjs）
         这种情况必须按真实队列头取换牌块，并且换完以后从 pcs[qi+1] 接回后续队列*/
      const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !hold);
      const t = pqSkip ? ((state.next && state.next[0]) || null) : (hold || pcs[qi + 1]);
      /* 同上：井没就绪时不许换进 I 去打掉（否则 I 会在出生列横着落下、顺手消 1 行）*/
      /* [fix3/diag A] 直接落这一块还有「不新增洞」的落点时，才按「I 要留给四消」禁止换出 I。
         direct 分支全军造洞时，放行换 I 去救急（否则只能选一个永久洞）。 */
      const anyCleanDirectB = !!(BOT_ISWAP_GUARD && cands && cands.length && hs &&
        cands.some(function(c){ return c.sim && c.sim.holes <= hs.holes; }));
      const IswapBlockedB = !!(botAOnly && t === "I" && botIQuadPotential(board) < 0.999 &&
        (!BOT_ISWAP_GUARD || anyCleanDirectB));
      if(BOT_TS_LOG && t === "I"){
        try{ console.log("[ISWAP] B 分支 t=I blocked=" + IswapBlockedB + " pot=" + botIQuadPotential(board) +
                         " aOnly=" + botAOnly + " pqSkip=" + pqSkip); }catch(e){}
      }
      if(t && t !== piece && !IswapBlockedB){
        /* 换完以后队列走到哪一块：pqSkip 时被摘掉I 就是刚打掉的那块，下一块是 pcs[qi+1] */
        const hq = pqSkip ? qi + 1 : (hold ? qi + 1 : qi + 2);
        let tc = botCandidates(board, t, pcs[hq] || null, depth > 0, hs);
        /* [fix3/diag C] 根层：直接落分支有干净候选时，换牌支线的第一手也不许造洞
           （否则深搜会为了 2~3 块后的假想收益，用 hold 打出一手永久洞）。 */
        if(BOT_HOLD_CLEAN_ROOT && depth === 0 && anyCleanDirectB && tc.length > 1){
          const cleanT = tc.filter(function(c){ return c.sim && c.sim.holes <= hs.holes; });
          if(cleanT.length) tc = cleanT;
        }
        if(tc.length){
          tc.sort(function(a,b){ return b.sim.score - a.sim.score; });
          const tReach = depth === 0 ? spawnReach(board, t) : null;
          let tu = 0;
          for(const c of tc){
            if(depth === 0 && !tReach[c.rot + "," + c.x]) continue;
            if(tu++ >= nb) break;
            const acts = first || (depth === 0
              ? ["hold"].concat(tReach[c.rot + "," + c.x].path.concat(["hard"])) : null);
            visit(c.sim.grid, piece, hq, true, depth + 1, acts,
              sum + w * waiveTS(c.sim, hs, c.sim.grid) + (depth === 0 ? botRootSafePen(c.sim, hs) : 0),
              c.sim.hs, c.sim.b2b, c.sim.combo, ts);
          }
        }
        // 换出来的T：检查能不能立刻转进现成的槽（这就是「用 Hold 调换顺序立刻发动 T-Spin」）
        /* 2026-11-27：默认关（BOT_TS_HOLD_SEARCH=0）。打开踢墙型以后，这里的枚举会返回大量
           T-Spin 候选（含 T-Spin Single/Mini），序列搜索会为了它们提前 hold T ——
           即使当前块不是 T，根层计划也会被这条支线改掉，而且实际执行时下一块重新规划
           可能选别的落点（「hold 了却没打成」）。根层「手上是 T 且真有 TSD/TST」的入口不受影响。 */
        if(BOT_TS_HOLD_SEARCH && t === "T" && depth <= 3){
          const start = { type: "T", rot: 0, x: 3, y: BUF };
          let ti2 = 0;
          for(const op of botTSpinOptions(board, start)){
            if(ti2++ >= 4) break;
            if(depth === 0 && !op.plan) continue;
            visit(op.sim.grid, piece, hq, true, depth + 1,
              first || (depth === 0 ? ["hold"].concat(op.plan) : null),
              sum + w * (op.sim.score + op.atk * (botGene.atk === undefined ? 0.6 : botGene.atk) * 12),
              { cover: op.sim.holeDepth, holes: op.sim.holes, holeW: op.sim.holeW, digOK: false }, op.sim.b2b, op.sim.combo, true);
          }
        }
      }
    }
    botLiveB2B = sb0; botLiveCombo = sc0;   // 还原，别让兄弟分支拿到子树的状
  };
  let outPlan = null;
  // 第一遍就从深3 起步：深2 太近视，地形会越堆越高（时间不够时它就是保底方案
  for(seqDepth = 3; seqDepth <= maxD; seqDepth++){
    best = null; seqAbort = false;
    /* 保底深度（3..fixD）必须算完：它是保底方案，被时限打断就等于「这次没有方案」，
       结果整段退回六步束搜索 —那条路没Hold 支线，表现就是「完全不换牌」*/
    seqDeadline = (seqDepth <= fixD) ? Infinity : deadline;
    visit(state.board, state.hold, 0, state.canHold, 0, null, 0, hs0, botLiveB2B, botLiveCombo);
    if(seqAbort) break;                 // 这次没算完，丢掉，用上一次的
    if(best) outPlan = best.plan;
  }
  botSeqUsedTS = best ? !!best.ts : false;
  return outPlan;
}
/* ---------- beam 搜索（实验，BOT_SEARCH_MODE=1）----------
   和 botSequencePlan 的 DFS 对比：
     · DFS：每层只按「即时分」留 4 条边，剪枝在节点上；
     · beam：每层按「累计加权分」留 W 条路线，每节点展开 K 个落点，最后按终局场面分排序。
   每层用可见行签名去重（同一盘面走不同顺序 = 同一状态，只留分高的一条）。
   根层额外保留暂存支线（和 DFS 的 B 分支同口径），保证最终 plan 的第一段动作可执行。 */
function botBeamSig(board, hold){
  let s = hold || "-";
  for(let r=BUF;r<TOT;r++){
    const row = board[r];
    let bits = 0;
    for(let c=0;c<COLS;c++) if(row[c]) bits |= (1 << c);
    s += String.fromCharCode(bits + 1);
  }
  return s;
}
function botBeamPlan(state){
  if(!state || !state.cur) return null;
  const pcs = botBuildSearchQueue(state, 7);
  while(pcs.length < BOT_BEAM_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const hs0 = botHoleState(state.board);
  const reach0 = botReachSet(state.board, state.cur);
  const W = Math.max(4, BOT_BEAM_W | 0), K = Math.max(2, BOT_BEAM_K | 0);
  const D = Math.max(2, Math.min(6, BOT_BEAM_DEPTH | 0));
  const pushNode = function(arr, node){ arr.push(node); };
  let beam = [];
  /* 根层：当前块的全部可达落点，按即时分取前 W */
  const rootC = botCandidates(state.board, state.cur.type, pcs[1] || null, false, hs0);
  rootC.sort(function(a,b){ return b.sim.score - a.sim.score; });
  let rn = 0;
  for(const c of rootC){
    const r = reach0[c.rot + "," + c.x];
    if(!r) continue;
    if(rn++ >= W) break;
    pushNode(beam, { board: c.sim.grid, hold: state.hold, qi: 1, sum: c.sim.score,
      plan: r.path.concat(["hard"]), hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
  }
  /* 根层暂存支线：换出来的块从生成位出发，plan 前缀加 hold */
  if(BOT_BEAM_HOLD && state.canHold){
    const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !state.hold);
    const t = pqSkip ? ((state.next && state.next[0]) || null) : (state.hold || pcs[1]);
    const tBlocked = !!(t && t === "I" && botIQuadPotential(state.board) < 0.999);
    if(t && t !== state.cur.type && !tBlocked){
      const tq = pqSkip ? 1 : (state.hold ? 1 : 2);
      const afterT = pcs[tq] || null;
      const tc = botCandidates(state.board, t, afterT, false, hs0);
      tc.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const tr = botReachSet(state.board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
      let tn = 0;
      const tCap = Math.max(4, W >> 1);
      for(const c of tc){
        const r = tr[c.rot + "," + c.x];
        if(!r) continue;
        if(tn++ >= tCap) break;
        pushNode(beam, { board: c.sim.grid, hold: state.cur.type, qi: tq, sum: c.sim.score,
          plan: ["hold"].concat(r.path).concat(["hard"]), hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
      }
    }
  }
  if(!beam.length) return null;
  const sb0 = botLiveB2B, sc0 = botLiveCombo;
  for(let lv=1; lv<D; lv++){
    const layerW = BOT_LAYER_W[lv] || 0.2;
    const next = [];
    for(const node of beam){
      const piece = pcs[node.qi];
      if(!piece) continue;
      botLiveB2B = node.b2b; botLiveCombo = node.combo;
      let cands = [];
      try{ cands = botCandidates(node.board, piece, pcs[node.qi + 1] || null, true, node.hs); }catch(e){ cands = []; }
      if(!cands.length) continue;
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      let used = 0;
      for(const c of cands){
        if(used++ >= K) break;
        next.push({ board: c.sim.grid, hold: node.hold, qi: node.qi + 1,
          sum: node.sum + layerW * c.sim.score, plan: node.plan,
          hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
      }
    }
    botLiveB2B = sb0; botLiveCombo = sc0;
    if(!next.length) break;
    let list = next;
    if(BOT_BEAM_SIG){
      const top = new Map();
      for(const nd of list){
        const sig = botBeamSig(nd.board, nd.hold);
        const prev = top.get(sig);
        if(!prev || nd.sum > prev.sum) top.set(sig, nd);
      }
      list = Array.from(top.values());
    }
    list.sort(function(a,b){ return b.sum - a.sum; });
    beam = list.slice(0, W);
  }
  let best = null;
  for(const node of beam){
    let term = 0;
    try{ term = botBoardScore(node.board, 0, false, node.hs, 0).score; }catch(e){ term = 0; }
    const val = node.sum + BOT_TERM_W * term;
    if(!best || val > best.val) best = { val: val, node: node };
  }
  botSeqUsedTS = false;
  return best ? best.node.plan : null;
}
/* ---------- Cold Clear 式 DAG 搜索（实验，BOT_SEARCH_MODE=2） ----------
   参考 CC 的 search 结构（见 docs/cc-port.md）：从根往下挑一个"最值得展开"的叶子 →
   展开它的全部落点挂到树上 → 把 max(R + E_child) 反向传回根；预算是展开节点数。
   和现有 DFS 的区别：不是"每层按即时分留 4 条"，而是全局挑最有希望的路径继续加深，
   并且 reward（消行/火力，局部）和 value（场地特征，可继承）分开算。
   本版是确定性版本（取 max，不做概率抽样），且**不执行 T-Spin**，先用 CC 的特征分验证结构。 */
