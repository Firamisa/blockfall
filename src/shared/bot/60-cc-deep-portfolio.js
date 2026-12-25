/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 60-cc-deep-portfolio.js
   Cold Clear 搜索 / 深搜 / 预览 / 综合预设
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3807-4432（共 626 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let BOT_CC_NODES = 300;      // 展开节点预算
let BOT_CC_DEPTH = 5;        // 最多看几块
let BOT_CC_HOLD = 1;         // 根层枚举暂存
let BOT_CC_B2B = 104;        // CC b2b_clear 权重
let BOT_CC_USE_HAND = 0;     // 1 = 特征分改用现有手写 botBoardScore；2 = 连消行奖励也用手写口径 + 禁普通消行
let BOT_CC_QUAD_ONLY = 1;    // 2 模式：堆高 <= BOT_NO_ORD_MAXH 时只保留「不消行 / 消4行」的落点
let BOT_CC_SPIN = 1;         // 是否把 T 的旋转进槽（botTSpinOptions）也作为 DAG 的落点
let BOT_CC_PROB = 0;         // 1 = CC 概率选择子节点（P∝((E-min)²+10)/((i-1)²+1)）；0 = 纯 max
                             // 实测：概率采样在 1-4 种子上更差（普通 3~8 次、p50 30~98ms），默认关
/* 确定性 RNG：种子来自盘面签名+当前块+块数，保证同一局面 A/B 可复现 */
function ccRngFromState(state){
  let h = 2166136261;
  const s = botBeamSig(state.board, (state.hold || "-")) + "|" + (state.cur ? state.cur.type : "?") +
    "|" + (typeof pieces !== "undefined" ? pieces : 0);
  for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  let x = (h >>> 0) || 1;
  return function(){ x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
function ccFeatureEval(board){
  try{
    if(BOT_CC_USE_HAND) return botBoardScore(board, 0, false, null, 0).score;
    return botCCScore(board, 0).score;
  }catch(e){ return 0; }
}
function ccHandReward(lines, perfect, b2bBefore, comboAfter){
  if(lines <= 0) return 0;
  let atk = 0;
  try{ atk = attackLines(lines, null, b2bBefore, perfect, sfxComboAttack(comboAfter)); }catch(e){ atk = 0; }
  return atk * BOT_CLEAR_W + (lines === 1 ? -BOT_SINGLE_PEN : 0);
}
/* CC 的 T-Spin 奖励：tspin1/2/3 = 121/410/602，mini1/2 = -158/-93；clear 的 b2b 另加 */
function ccSpinReward(lines, mini, perfect, b2bBefore){
  let r = 0;
  if(lines > 0){
    if(mini) r = [0, -158, -93, 0, 0][lines] || 0;
    else r = [0, 121, 410, 602, 0][lines] || 0;
  }
  if(perfect) r += 999;
  if(b2bBefore) r += BOT_CC_B2B;
  return r;
}
function ccClearReward(lines, perfect, b2bBefore){
  if(lines <= 0) return 0;
  let r = [0, BOT_CC_CLEAR1, BOT_CC_CLEAR2, BOT_CC_CLEAR3, BOT_CC_CLEAR4][lines] || 0;
  if(perfect) r += 999;
  if((lines >= 4 || perfect) && b2bBefore) r += BOT_CC_B2B;
  return r;
}
function ccPlacements(board, type){
  const surf = botSurfaceRows(board);
  const rots = type === "O" ? [0] : (type === "I" || type === "S" || type === "Z") ? [0, 1] : [0, 1, 2, 3];
  const out = [];
  for(const rot of rots){
    const cells = BOT_CELLS[type][rot];
    for(let x = -3; x < COLS + 1; x++){
      const y = botDropYFrom(board, type, rot, x, surf);
      if(y < 0) continue;
      const g = [];
      for(let r = 0; r < TOT; r++) g.push(board[r].slice());
      let ok = true;
      for(const p of cells){
        const c = x + p[0], r = y + p[1];
        if(c < 0 || c >= COLS || r >= TOT){ ok = false; break; }
        if(r >= 0){ if(g[r][c]){ ok = false; break; } g[r][c] = type; }
      }
      if(!ok) continue;
      let lines = 0;
      const keep = [];
      for(let r = 0; r < TOT; r++){
        let full = true;
        for(let c = 0; c < COLS; c++) if(!g[r][c]){ full = false; break; }
        if(full){ lines++; continue; }
        keep.push(g[r]);
      }
      const perfect = lines > 0 && keep.length === 0;
      while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
      out.push({ rot: rot, x: x, y: y, grid: keep, lines: lines, perfect: perfect });
    }
  }
  return out;
}
function ccNode(board, hold, qi, b2b, combo, depth, piece, parent, edgeR){
  return { board: board, hold: hold, qi: qi, b2b: b2b, combo: combo, depth: depth,
    piece: piece, parent: parent || null, edgeR: edgeR || 0,
    value: ccFeatureEval(board), children: null };
}
function ccExpand(node, queue){
  if(node.children) return;
  if(node.depth >= BOT_CC_DEPTH || !node.piece){ node.children = []; return; }
  const kids = [];
  /* 直接落这块 */
  const qonly = (BOT_CC_USE_HAND === 2 && BOT_CC_QUAD_ONLY && stackHeight(node.board) <= BOT_NO_ORD_MAXH);
  let pls = ccPlacements(node.board, node.piece);
  if(qonly){
    const keep = [];
    for(const p of pls) if(p.lines === 0 || p.lines >= 4) keep.push(p);
    if(keep.length) pls = keep;
  }
  for(const pl of pls){
    const hard = pl.lines >= 4 || pl.perfect;
    const b2b = pl.lines > 0 ? hard : node.b2b;
    const combo = pl.lines > 0 ? Math.min(20, node.combo + 1) : -1;
    const R = (BOT_CC_USE_HAND === 2)
      ? ccHandReward(pl.lines, pl.perfect, node.b2b, Math.min(20, node.combo + 1))
      : ccClearReward(pl.lines, pl.perfect, node.b2b);
    const nextPiece = queue[node.qi] || null;
    const kid = ccNode(pl.grid, node.hold, node.qi + 1, b2b, combo, node.depth + 1, nextPiece, node, R);
    kid.move = pl;
    kids.push(kid);
  }
  /* T 块：把「旋转进槽」也作为一类落点（CC 的主武器） */
  if(BOT_CC_SPIN && node.piece === "T"){
    const sb = botLiveB2B, sc = botLiveCombo;
    botLiveB2B = node.b2b; botLiveCombo = node.combo;
    let opts = [];
    try{ opts = botTSpinOptions(node.board, { type: "T", rot: 0, x: 3, y: BUF }); }catch(e){ opts = []; }
    botLiveB2B = sb; botLiveCombo = sc;
    if(BOT_TS_LOG && node.depth === 0){
      try{ console.log("[CCSPIN] opts=" + opts.length + " withPlan=" + opts.filter(function(o){ return !!o.plan; }).length); }catch(e){}
    }
    for(const op of opts){
      if(!op.plan) continue;
      const lines = (op.sim && op.sim.lines) | 0;
      if(lines <= 0) continue;               // 不消行的 T-Spin 不接（只增加分支）
      const R = (BOT_CC_USE_HAND === 2)
        ? (op.atk * BOT_CLEAR_W)
        : ccSpinReward(lines, op.mini, false, node.b2b);
      const kid = ccNode(op.sim.grid, node.hold, node.qi + 1, true, Math.min(20, node.combo + 1),
        node.depth + 1, queue[node.qi] || null, node, R);
      kid.move = { rot: op.rot, x: op.x, y: op.y, grid: op.sim.grid, lines: lines,
        perfect: false, spin: true, mini: op.mini };
      kid.spinPlan = (node.depth === 0) ? op.plan : null;
      kids.push(kid);
    }
  }
  /* 根层：先暂存、再落换出来的那块（更深层不做，控制成本；DFS 里也是根层为主） */
  if(BOT_CC_HOLD && node.depth === 0 && node.hold !== node.piece){
    const t = node.hold || queue[node.qi];
    if(t && t !== node.piece){
      const newHold = node.piece;
      const nqi = node.hold ? node.qi + 1 : node.qi + 2;
      const np = queue[nqi] || null;
      let tpls = ccPlacements(node.board, t);
      if(qonly){
        const keep = [];
        for(const p of tpls) if(p.lines === 0 || p.lines >= 4) keep.push(p);
        if(keep.length) tpls = keep;
      }
      for(const pl of tpls){
        const hard = pl.lines >= 4 || pl.perfect;
        const b2b = pl.lines > 0 ? hard : node.b2b;
        const combo = pl.lines > 0 ? Math.min(20, node.combo + 1) : -1;
        const R = (BOT_CC_USE_HAND === 2)
          ? ccHandReward(pl.lines, pl.perfect, node.b2b, Math.min(20, node.combo + 1))
          : ccClearReward(pl.lines, pl.perfect, node.b2b);
        const kid = ccNode(pl.grid, newHold, nqi, b2b, combo, node.depth + 1, np, node, R);
        kid.move = pl; kid.holdMove = true;
        kids.push(kid);
      }
    }
  }
  node.children = kids;
}
function ccBackprop(node){
  while(node.parent){
    const p = node.parent;
    let best = -Infinity;
    for(const c of p.children){
      const v = c.edgeR + c.value;
      if(v > best) best = v;
    }
    p.value = best;
    node = p;
  }
}
function ccDescend(root, rng){
  let n = root;
  for(let guard = 0; guard < 64; guard++){
    if(!n.children) return n;          // 未展开的叶子
    if(!n.children.length) return null; // 死路
    let pick;
    if(BOT_CC_PROB && rng){
      /* CC 口径：按 (E_i+ - min)²+10 除以排名平方采样——比纯 max 会去看更多路线 */
      const cs = n.children;
      const vals = new Array(cs.length);
      let minV = Infinity;
      for(let i = 0; i < cs.length; i++){
        const v = cs[i].edgeR + cs[i].value;
        vals[i] = v;
        if(v < minV) minV = v;
      }
      const idx = new Array(cs.length);
      for(let i = 0; i < cs.length; i++) idx[i] = i;
      idx.sort(function(a, b){ return vals[b] - vals[a]; });
      const w = new Array(cs.length);
      let total = 0;
      for(let rank = 0; rank < idx.length; rank++){
        const i = idx[rank];
        const d = vals[i] - minV;
        const wi = (d * d + 10) / (rank * rank + 1);
        w[i] = wi; total += wi;
      }
      let r = rng() * total;
      let chosen = idx[0];
      for(const i of idx){
        r -= w[i];
        if(r <= 0){ chosen = i; break; }
      }
      pick = cs[chosen];
    }else{
      pick = n.children[0];
      let bv = pick.edgeR + pick.value;
      for(const c of n.children){
        const v = c.edgeR + c.value;
        if(v > bv){ bv = v; pick = c; }
      }
    }
    n = pick;
  }
  return n;
}
function botCCSearch(state){
  if(!state || !state.cur) return null;
  const queue = (state.next || []).slice(0, 5);
  const root = ccNode(state.board, state.hold || null, 0, botLiveB2B, botLiveCombo, 0, state.cur.type, null, 0);
  const rng = (BOT_CC_PROB ? ccRngFromState(state) : null);
  let budget = Math.max(20, BOT_CC_NODES | 0);
  while(budget-- > 0){
    const leaf = ccDescend(root, rng);
    if(!leaf) break;
    ccExpand(leaf, queue);
    ccBackprop(leaf);
  }
  let best = null, bv = -Infinity;
  for(const c of root.children || []){
    const v = c.edgeR + c.value;
    if(v > bv){ bv = v; best = c; }
  }
  if(!best || !best.move) return null;
  const m = best.move;
  if(m.spin){
    if(best.spinPlan) return best.spinPlan;
    return null;
  }
  if(best.holdMove){
    const t = state.hold || queue[0];
    if(!t) return null;
    const tr = botReachSet(state.board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
    const r = tr[m.rot + "," + m.x];
    if(!r) return null;
    return ["hold"].concat(r.path).concat(["hard"]);
  }
  const r0 = botReachSet(state.board, state.cur)[m.rot + "," + m.x];
  if(!r0) return null;
  return r0.path.concat(["hard"]);
}
/* ---------- 多步前瞻（束搜索）：当前+ 暂存 + 接下来几----------
   只做「当+ 下一块」两步的话很容易陷进局部最优：这一手把地形堆得很漂亮，
   但下一下下块没地方放。这里对「当前块 + 往5 块」做束搜索：
     每一层展开落点，按「加权累计分」保留最好的 BEAM 条路线，走完把第一步拿出来执行
   关键一条：最后再加一个「终局场地分」
   只看各层加权和的话，衰减0.2 的深层几乎不起作用，评分实际上还是只顾眼前—
   而「先平整堆几行、再一次性挖开」这种打法的收益要到4~5 块才兑现
   加上终局分之后，比的是「这几块走完以后场地到底怎么样」，也就是真正在预判
   分数按层衰减 / 0.72 / 0.52 / 0.38 / 0.28 / 0.2），所以仍然以当前这一手为主
   深层不再T 槽潜力、也不重复叠垃圾行（那些只影响当前这一步）
   所以整次搜索大约只多花十几毫秒*/
let USE_DEEP_PLAN = true;  // 关掉就退回原来的「当+ 下一块」两步评
let BOT_DEPTH = 6;          // 当前+ 5 块后
let BOT_BEAM = 8;           // 每层保留的路线数
let BOT_TERM_W = 0.85;      // 终局场地分的权重 = 只看各层加权和）
let BOT_HOLD_EDGE = 1;      // 换牌要比不换多赢几分才换：调小（可以负数 更爱Hold
let BOT_HOLD_DEEP = false;  // 深搜里也开一条暂存支线（实测被上面的两步比较完全覆盖，留着可开
let BOT_HOLD_MARGIN = 1.5;  // 换牌要多赢这么多分才换，避免来回抖动
const BOT_LAYER_W = [1, 0.72, 0.52, 0.38, 0.28, 0.2, 0.14];
function botDeepPlan(state){
  const pcs = botBuildSearchQueue(state, 7);
  // 队列比搜索深度短时补最后一块兜底：暂存支线比普通支线多看一块，不能因为取不到牌就整条消
  while(pcs.length < BOT_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const reach0 = botReachSet(state.board, state.cur);
  const hs0 = botHoleState(state.board);
  let beam = [{
    board: state.board, hold: state.hold, canHold: state.canHold,
    piece: pcs[0], qi: 1, sum: 0, plan: null, hs: hs0
  }];
  for(let lv=0; lv<BOT_DEPTH; lv++){
    const g0 = botGarbage;
    if(lv > 0) botGarbage = 0;                 // 垃圾只影响当前这一
    const next = [];
    const cap = lv === 0 ? 48 : 10;            // 第一层全看，深层每节点只留最优几
    for(const node of beam){
      if(!node.piece) continue;
      /* 暂存支线（只在根层）：把手里这块存进去、立刻打换出来的那块
         以前「要不要暂存」是拿「当+ 下一块」的两步比较硬判的，跟深搜的六步不在一个尺度上
         所以经常出现「换一下明显更好但 BOT 就是不换」。现在暂存就是根层的一条普通支线，
         和别的落点一起走完六块再比总分；能不能换、换出来打哪块，都由同一套评估自己选
         注意只在根层开，且换完canHold 关掉，避免往下层层层暂存（以前就这么死循环过）*/
      const variants = [{ v: node, swap: false }];
      if(BOT_HOLD_DEEP && lv === 0 && node.plan === null && node.canHold && node.hold !== node.piece){
        /* botSequencePlan B 分支同一个坑：暂存位空着时引擎换出来的是真实队列头，
           预判四消把队列头I 摘掉以后 pcs[node.qi] 已经不是它了（见那里的详细注释）*/
        const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !node.hold);
        const t = pqSkip ? ((state.next && state.next[0]) || null) : (node.hold || pcs[node.qi] || null);
        /* 不许「换I 然后直接打掉」：I 是留给井的
           这条以前只拦「当前块I」，所以会出现 S→I + ["hold","hard"] 这种
           「把 I 换进来立着硬降」—G I 停在出生列横着落，顺手1 
           （实测种5 3 手就是这个）。井已经就绪（能直接消四）时才允许换I*/
        const IswapBlocked = !!(botAOnly && t === "I" && botIQuadPotential(node.board) < 0.999);
        if(t && t !== node.piece && !IswapBlocked){
          variants.push({ swap: true, v: {
            board: node.board, hs: node.hs, piece: t,
            qi: pqSkip ? node.qi : (node.hold ? node.qi : node.qi + 1),
            hold: node.piece, canHold: false, plan: null, sum: node.sum
          } });
        }
      }
      for(const vv of variants){
        const v = vv.v;
        const after = pcs[v.qi] || null;
        const cands = botCandidates(v.board, v.piece, after, lv > 0, v.hs);
        if(!cands.length) continue;
        let reachV = null;
        if(lv === 0){
          // 换出来的那块是从标准生成点出来的，不能沿用当前这块的「可达集合
          reachV = (!vv.swap && v.piece === state.cur.type && v.plan === null) ? reach0
            : botReachSet(v.board, { type: v.piece, rot: 0, x: v.piece === "O" ? 4 : 3, y: BUF });
        }
        cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
        for(let i=0; i<cands.length && i<cap; i++){
          const c = cands[i];
          let plan = v.plan || null;
          if(lv === 0){
            // 第一层必须真的走得到（高堆时尤其重要
            const r = reachV[c.rot + "," + c.x];
            if(!r) continue;
            plan = r.path.concat(["hard"]);
            if(vv.swap) plan = ["hold"].concat(plan);
          }
          next.push({
            board: c.sim.grid, hold: v.hold, canHold: true,
            piece: pcs[v.qi] || null, qi: v.qi + 1,
            sum: v.sum + (BOT_LAYER_W[lv] || 0.2) * c.sim.score,
            plan: plan, swapRoot: vv.swap || !!node.swapRoot,
            hs: { cover: c.sim.hs.cover, holes: c.sim.hs.holes, holeW: c.sim.hs.holeW, coverSum: c.sim.hs.coverSum, minCover: c.sim.hs.minCover, dee: c.sim.hs.dee, digOK: false }
          });
        }
      }
    }
    botGarbage = g0;
    if(!next.length) break;
    next.sort(function(a,b){ return b.sum - a.sum; });
    /* 暂存支线每一层都要保底留一条：
       一是根层普通落点有几十个、暂存只有十来个，直接比总分暂存根本进不了前八；
       二是进了前八也会因为第一块不一样、累计分略低，在下一层又被挤出去（实测就是这样，
       hold 使用率直接掉0）。所以给暂存这条线单独留一个名额，让它走完六块再公平比较*/
    const swaps = next.filter(function(n){ return n.swapRoot; });
    const plains = next.filter(function(n){ return !n.swapRoot; });
    beam = plains.slice(0, BOT_BEAM);
    if(swaps.length) beam.push(swaps[0]);
  }
  // 终局：不再看这一手多漂亮，直接对「走完这几块之后的场地」整体评
  const ranked = [];
  for(const node of beam){
    if(!node.plan) continue;
    const term = BOT_TERM_W > 0 ? botBoardScore(node.board, 0, false, node.hs, 0).score : 0;
    ranked.push({ node: node, val: node.sum + BOT_TERM_W * term });
  }
  if(!ranked.length) return null;
  ranked.sort(function(a,b){ return b.val - a.val; });

  const top = ranked[0];
  if(top.node.plan[0] === "hold"){
    // 换牌要赢过「不换里最好的一条」一个明显的余量才换，否则会来回抖动
    const plain = ranked.find(function(r){ return r.node.plan[0] !== "hold"; });
    if(plain && top.val <= plain.val + BOT_HOLD_MARGIN) return plain.node.plan;
    /* 换牌前确认「换进来的那块」有干净落点（用户口径）：没有的话宁可走不换那条。
       实测种子 4：这条分支也会 hold I、把 Z 换出来造洞。 */
    const inc = (state.hold && state.hold !== "I") ? state.hold : ((state.next && state.next[0]) || null);
    let okIn = true;
    if(inc){
      try{ okIn = botTypeCleanCount(state.board, botSurfaceRows(state.board), inc, 1) > 0; }catch(e){ okIn = true; }
    }
    if(!okIn && plain) return plain.node.plan;
    /* 井外还有「只有 I 能填」的缝：不要 hold，用 I 去填 */
    if(botNeedIColumnNow(state.board) && plain) return plain.node.plan;
    botHoldWhy="I2"; return ["hold"];   // 换出来的那块下一拍会重新完整规划
  }
  return top.node.plan;
}
/* ---------- 预览：接下来几块大概落在----------
   第一块按「真正的计划动作」逐条推演（含踢墙、暂存），后面的块用单步最
   （botCandidates 第一名，BOT 自己的评估口径一致）
   结果只用来画外侧框线，不参与任何评分*/
function botPreviewPlace(board, type, rot, x, y){
  const g = board.map(function(row){ return row.slice(); });
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = type;
  }
  const keep = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!g[r][c]){ full = false; break; }
    if(!full) keep.push(g[r]);
  }
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  return keep;
}
function botPreviewByActions(board, type, startRot, startX, plan, startY){
  let rot = startRot | 0, x = startX;
  /* 起点 y 以前写死 BUF：高地形（SPAWN_UP / Clutch 把块抬高）时预览会从生成区里开始，
     落点算错。调用方给 y 就用给的（练习模式 AI 提示传真实生成位；实验室传当前块 y），
     不给则维持原来的标准生成位。 */
  let y = (typeof startY === "number" && isFinite(startY)) ? startY : BUF;
  for(const a of plan || []){
    if(a === "left" || a === "right"){
      const dx = (a === "left") ? -1 : 1;
      if(botFitsBoard(board, type, rot, x + dx, y)) x += dx;
    } else if(a === "cw" || a === "ccw"){
      const nr = (rot + (a === "cw" ? 1 : 3)) % 4;
      let table = null;
      try{ table = kickTable(type)[String(rot) + String(nr)]; }catch(e){ table = null; }
      if(!table) table = [[0,0]];
      for(const k of table){
        if(botFitsBoard(board, type, nr, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = nr; break; }
      }
    } else if(a === "180" || a === "flip"){
      /* 与 fieldTryRotate(f, 2) 同一口径：O 块原地成功但姿态不变；其余块按 KICK_180
         六段踢墙把 (rot+2)%4 落下，成功时 lastKick 固定 0（不影响落点推演）。
         Hydrogen 根层会产出 "180"，以前这里不认它 → 提示仍按未旋转姿态画，落点错误。 */
      if(type !== "O"){
        const nr180 = (rot + 2) & 3;
        let table180 = null;
        try{ table180 = (typeof KICK_180 !== "undefined" && KICK_180) ? KICK_180[String(rot) + String(nr180)] : null; }catch(e){ table180 = null; }
        if(!table180) table180 = [[0, 0]];
        for(const k of table180){
          if(botFitsBoard(board, type, nr180, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = nr180; break; }
        }
      }
    } else if(a === "soft"){
      if(botFitsBoard(board, type, rot, x, y + 1)) y++;
    } else if(a === "hard"){
      while(botFitsBoard(board, type, rot, x, y + 1)) y++;
      break;
    }
  }
  return { type: type, rot: rot, x: x, y: y };
}
/* 用「真实规划器」算下一块会放哪：临时借用 botPlanActions，算完把被它改动的全局量全部还原
   只在单步模式（截图用）时调用 —每块一次完整规划，正常对局不会走这里*/
function botPreviewNextPlace(board, type, q, holdT, opts){
  opts = opts || {};
  const save = {
    well: botWellCol, wellW: botWellW, goal: botGoal, quads: botGoalQuads, stackUntil: botGoalStackUntil,
    digAt: botGoalDigAt, digHoles: botGoalDigHoles, noDig: botGoalNoDigUntil, side: botGoalSide,
    protect: botProtectWell, tslots: botTSlotsOK, tspot: botTSpotOn, tsnext: botTSlotNext,
    tsbudget: botTSpinBudget, garbage: botGarbage, b2b: botLiveB2B, combo: botLiveCombo,
    flex: botFlexW, probe: botSpawnProbe, prevHS: { h: botPrevHoles, c: botPrevCover, cs: botPrevCoverSum,
      mc: botPrevMinCover, d: botPrevDee, hw: botPrevHoleW },
    linesP: botLastLines.P, linesB: botLastLines.B, lastTS: botLastPlanTSpin, seqTS: botSeqUsedTS
  };
  let plan = null, held = false, plc = null;
  try{
    plan = botPlanActions({
      board: board, hold: holdT || null, next: (q || []).slice(0, 5),
      cur: { type: type, rot: 0, x: (type === "O" ? 4 : 3), y: BUF },
      pieces: 99999, canHold: true,
      /* 挖掘挑战可显式使用 Backfire 专用规划（低堆 + 垃圾波挖掘 + hold）；
         默认 false = 原通用规划器，旧页面行为不变。 */
      backfire: !!opts.backfire
    });
    held = !!(plan && plan[0] === "hold");
    let t = type, x0 = (type === "O") ? 4 : 3, acts = (plan || []).slice();
    if(acts[0] === "hold"){
      const h = holdT || (q || [])[0];
      if(h){ t = h; x0 = (h === "O") ? 4 : 3; acts = acts.slice(1); }
      else acts = [];
    }
    if(acts.length){
      plc = botPreviewByActions(board, t, 0, x0, acts);
    } else {
      /* 计划只有「hold」（换完下一拍才重新规划）：退回单步最优，别画*/
      const cands = botCandidates(board, t, (q || [])[0]);
      if(cands.length){
        cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
        const c = cands[0];
        plc = { type: t, rot: c.rot, x: c.x, y: botDropY(board, t, c.rot, c.x) };
      }
    }
  }catch(e){ plc = null; }
  botWellCol = save.well; botWellW = save.wellW; botGoal = save.goal; botGoalQuads = save.quads;
  botGoalStackUntil = save.stackUntil; botGoalDigAt = save.digAt; botGoalDigHoles = save.digHoles;
  botGoalNoDigUntil = save.noDig; botGoalSide = save.side; botProtectWell = save.protect;
  botTSlotsOK = save.tslots; botTSpotOn = save.tspot; botTSlotNext = save.tsnext;
  botTSpinBudget = save.tsbudget; botGarbage = save.garbage; botLiveB2B = save.b2b; botLiveCombo = save.combo;
  botFlexW = save.flex; botSpawnProbe = save.probe;
  botPrevHoles = save.prevHS.h; botPrevCover = save.prevHS.c; botPrevCoverSum = save.prevHS.cs;
  botPrevMinCover = save.prevHS.mc; botPrevDee = save.prevHS.d; botPrevHoleW = save.prevHS.hw;
  botLastLines.P = save.linesP; botLastLines.B = save.linesB;
  botLastPlanTSpin = save.lastTS; botSeqUsedTS = save.seqTS;
  return plc ? { plc: plc, held: held } : null;
}
function botPreview(board, cur, plan, nextList, holdType, n, usePlanner, opts){
  const out = [];
  if(!cur) return out;
  opts = opts || {};
  let bd = board.map(function(row){ return row.slice(); });
  let q = (nextList || []).slice();
  let holdNow = holdType || null;
  /* ---- 1 块：严格按这一手的真实计划推演（type/rot/x/y 与实际落点一致） ----
     起点 y 优先用 cur.y（高地形下真正生成位可能在 BUF 上方；练习模式 AI 提示、实验室都靠它）；
     以前写死 BUF，高地形落点会算到场地上方 / 与已有方块重叠。 */
  let type = cur.type, startX = cur.x, startRot = cur.rot | 0, acts = (plan || []).slice();
  let startY = (typeof cur.y === "number" && isFinite(cur.y)) ? cur.y : BUF;
  if(!acts.length) return out;
  if(acts[0] === "hold"){
    const h = holdNow || q[0];
    if(!h) return out;
    if(!holdNow) q = q.slice(1);
    type = h;
    /* Hold 换出来的块在**它自己的**生成位出生：调用方可传 opts.holdSpawn（画提示时算好的
       SPAWN_UP / Clutch 位）；没传就保持原来的标准生成位。 */
    const hs = opts.holdSpawn;
    startX = hs ? (hs.x | 0) : ((h === "O") ? 4 : 3);
    startRot = hs ? (hs.rot | 0) : 0;
    startY = hs ? (hs.y | 0) : BUF;
    holdNow = cur.type;                    // 原来的当前块进了暂存
    acts = acts.slice(1);
  }
  /* 计划只有「hold」：这一手不落子，下一拍才会重新规—这时不画预览
     否则会把换出来的块画在出生位上，和实际落点对不上*/
  if(!acts.length) return out;
  const first = botPreviewByActions(bd, type, startRot, startX, acts, startY);
  if(!first || first.y < 0) return out;
  out.push(first);
  bd = botPreviewPlace(bd, first.type, first.rot, first.x, first.y);
  if(n <= 1) return out;

  /* ---- 2 块：预测（单步模式下用真实规划器重算，平时用单步最优） ---- */
  for(let k = 1; k < n; k++){
    const t = q[0];
    if(!t) break;
    let plc = null;
    if(usePlanner){
      const r = botPreviewNextPlace(bd, t, q.slice(1), holdNow);
      if(r && r.plc) plc = r.plc;
    }
    if(!plc){
      const cands = botCandidates(bd, t, q[1]);
      if(!cands.length) break;
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const c = cands[0];
      plc = { type: t, rot: c.rot, x: c.x, y: botDropY(bd, t, c.rot, c.x) };
    }
    if(!plc || plc.y < 0) break;
    out.push(plc);
    bd = botPreviewPlace(bd, plc.type, plc.rot, plc.x, plc.y);
    if(plc.type === t) q = q.slice(1);   // 正常从队列取
    else holdNow = t;                    // 这一块是靠暂存换出来的：t 进了暂存
  }
  return out;
}
/* 计划：对当前块的所有落点做「当+ 下一块」两步评估，必要时先用一次暂*/
/* 诊断包装：只#tslog=1 且手上是 I 时打一行（入口状+ 最终计划）
   包在规划器内部，页面 / Worker 两条路径都能看到*/
/* 预设法（portfolio）：同一局面分别问「通用 / Backfire / VS」三套预设，取模拟落点后
   统一评估最好的一手。只在 state.portfolio 为真时生效；失败返回 null 回退普通路径。 */
function botPortfolioMaxH(grid){
  for(let r=0;r<TOT;r++){ for(let c=0;c<COLS;c++) if(grid[r][c]) return TOT - r; }
  return 0;
}
function botPortfolioGarbageRows(grid){
  let n = 0;
  for(let c=0;c<COLS;c++){
    let seen = false, g = 0;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ seen = true; if(grid[r][c] === "G" || grid[r][c].t === "G") g++; } }
    if(g > 0) n++;
  }
  return n;
}
function botPortfolioPlan(state){
  if(!BOT_PORTFOLIO || !state || !state.cur || !state.board) return null;
  const variants = [
    { tag:"base", backfire:false, vs:false },
    { tag:"bf", backfire:true, vs:false },
    { tag:"vs", backfire:false, vs:true }
  ];
  let best = null;
  for(const v of variants){
    let plan = null;
    try{
      plan = botPlanActions(Object.assign({}, state, {
        portfolio:false, _portfolioInner:true, backfire:!!v.backfire, vs:!!v.vs
      }));
    }catch(e){ plan = null; }
    if(!plan || !plan.length) continue;
    /* hold 开头的计划不能直接用 botPlanEnd 评（换牌后的块型不同）；先保留为兜底 */
    if(plan[0] === "hold"){
      if(!best) best = { plan: plan, score: -1e9, variant: v };
      continue;
    }
    let end = null, sim = null;
    try{
      end = botPlanEnd(state.board, state.cur, plan, state.cur.type);
      if(end) sim = botSimulateAt(state.board, end.rot, end.x, end.y, state.cur.type);
    }catch(e){ sim = null; }
    if(!sim) continue;
    const maxH = botPortfolioMaxH(sim.grid);
    const garb = botPortfolioGarbageRows(sim.grid);
    /* 统一评分：优先不增加洞/低堆；对战额外奖励实际攻击，避免退化成保守生存 */
    let atk = 0;
    try{ atk = attackLines(sim.lines || 0, null, !!botLiveB2B, false, 0); }catch(e){ atk = 0; }
    const score = (sim.score || 0) - (sim.holes || 0) * 260 - maxH * 8 - garb * 25
      + (sim.lines || 0) * 120 + atk * 420;
    if(!best || score > best.score) best = { plan: plan, score: score, variant: v };
  }
  /* P5：把 hold 也作为一个显式候选（之前 hold 计划只做兜底，不参与评分） */
  if(state.canHold){
    const held = state.hold || (state.next && state.next[0]) || null;
    if(held && held !== state.cur.type){
      try{
        const rset = botReachSet(state.board, { type: held, rot: 0, x: held === "O" ? 4 : 3, y: BUF });
        for(const kk in rset){
          const st = rset[kk];
          if(!st || !st.path) continue;
          const y = botDropY(state.board, held, st.rot, st.x);
          if(y < 0) continue;
          const sim = botSimulateAt(state.board, st.rot, st.x, y, held);
          if(!sim) continue;
          let atk = 0;
          try{ atk = attackLines(sim.lines || 0, null, !!botLiveB2B, false, 0); }catch(e){ atk = 0; }
          const maxH = botPortfolioMaxH(sim.grid);
          const garb = botPortfolioGarbageRows(sim.grid);
          const score = (sim.score || 0) - (sim.holes || 0) * 260 - maxH * 8 - garb * 25
            + (sim.lines || 0) * 120 + atk * 420;
          if(!best || score > best.score){
            best = { plan: ["hold"].concat(st.path, ["hard"]), score: score,
              variant: { tag:"hold", backfire:false, vs:true } };
          }
        }
      }catch(e){}
    }
  }
  if(!best) return null;
  /* 用选中的预设再规划一次，恢复规划器全局模式（后续 prefetch / 日志才一致） */
  try{
    botPlanActions(Object.assign({}, state, {
      portfolio:false, _portfolioInner:true, backfire:!!best.variant.backfire, vs:!!best.variant.vs
    }));
  }catch(e){}
  return best.plan;
}

