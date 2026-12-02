/* ============================================================================
   简单攻击型 AI-A · 可调参实验核心（_debug 用；生产值冻结后写进 src/shared/ai-a-simple.js）
   ----------------------------------------------------------------------------
   与生产版的区别：常量集中在 AI_CFG，可用前置 `var AI_OVERRIDE = {...}` 覆盖。
   策略：一井四消（留一口 1 列宽、4 行深的井，I 竖放进井四消；垃圾波缺口列天然是井）。
   本版重点：**每块候选直接带「最短可执行计划」** ——
     对每个可达 (rot,x)，从各个高度状态算直落 ghost：
       · 能直落的落位：计划 = 最短移动序列（去掉尾部软降）+ hard（1 拍落地）
       · T-Spin：末步旋转 + 原地 hard（d=0）保留 rotate 判定
   这样「有硬降可达的落点」不会白软降十几拍。
   依赖（页面 / Worker / 离线沙箱里都有）：
     TOT, COLS, BUF, SPAWN_UP, SHAPES, occupied, kickTable, attackLines, sfxComboAttack
   对外：aiASimplePlan(state) -> 动作数组（末尾一定是 "hard"）
   ============================================================================ */

var AI_DEFAULTS = {
  /* --- 搜索 --- */
  depth: 2,            /* 含当前块看几块 */
  beam: 8,             /* 每层保留节点数 */
  expand2: 24,         /* 第 2 层最多展开根层前 N 个候选 */
  /* --- 通用 --- */
  wAtk: 100,           /* 1 行攻击 */
  wHole: 72,           /* 每个洞格 */
  wCover: 2,           /* 每层覆盖 */
  wMaxH: 7,            /* 最大高度每行（通用评估用） */
  wBump: 1,            /* 崎岖度 */
  wDeadH: 55,          /* maxH>15 后每行 */
  wHighRisk: 420,      /* maxH>=16 后每行 */
  /* --- well 策略 --- */
  wRun: 16,            /* 「只缺井列」连续行数（上限 4） */
  wFill: 12,           /* 底部 4 行除井列外每填 1 格 */
  fillMode: 0,         /* 0 = 固定数底部 4 行；1 = 数「井深之上」的 4 行（连续四消节奏） */
  wOccWell: 2600,      /* 非四消地占用井列 */
  wBreakB2B: 320,      /* 消 1~3 行（断 B2B） */
  wDigLine: 60,        /* DIG 模式每消 1 行 */
  wHoldI: 600,         /* 井深不够时把 I 存进 HOLD */
  wGarbageLine: 0,     /* 有垃圾待受时，每消 1 行的额外分（挖/抵消） */
  /* --- I-only 地形控制（排除井列，左右两侧分别计） --- */
  wIOnly: 0,           /* 已有 I-only 格子的每格罚分（绝对值） */
  wIOnlyNew: 0,        /* 本次落子新增 I-only 格子的每格罚分 */
  wIOnlyReg: 0,        /* 已有 I-only 凹槽（列）的每个罚分 */
  wIOnlyRegNew: 0,     /* 本次落子新增 I-only 凹槽（列）的每个罚分 */
  iOnlyMinDep: 2,      /* 多深的凹槽才算「I-only 债」（1 = 深度1也算；建议 2 忽略噪音） */
  wNewHole: 0,         /* 相对落子前新增 1 个洞的额外罚分 */
  wPlanLen: 0,         /* 每多 1 个动作的罚分（偏好动作更少的落点） */
  wGapFill: 0,         /* 填掉一个「敞口垃圾缺口」（顶上没盖住、填了就消行）的奖励 */
  wGapCover: 0,        /* 把一个敞口缺口盖住（变成永久洞）的额外罚分 */
  wGClear: 0,          /* 消掉的行里每有一行是垃圾行（含 G）的奖励 */
  wGapFillDig: 0,      /* DIG 模式专用：填敞口缺口奖励 */
  wGapCoverDig: 0,     /* DIG 模式专用：盖住敞口缺口额外罚分 */
  digGaps: 0,          /* 敞口缺口 >= 这个数就切 DIG 模式（0 = 关） */
  /* --- 井/I-only 缝控制（solo* 只在单人模式生效：state.vs === false） --- */
  stickyWell: 0,       /* 1 = 井列跨块粘性（不随 missRun 小幅抖动换井） */
  wDip: 0,             /* 非井列「1 格宽深槽」的罚分（每深 1 行的惩罚，深 >= 2 才计） */
  wDipNew: 0,          /* 本次落子新增/加深非井列深槽的额外罚分（防止造出第二口井） */
  soloStickyWell: 0,   /* 单人模式：井列粘性 */
  soloDip: 0,          /* 单人模式：非井列深槽罚分 */
  soloDipNew: 0,       /* 单人模式：新增非井列深槽罚分 */
  soloWellFirst: 0,    /* 单人模式：优先固定 6-3/3-6 井列（0=关，1=6-3，2=3-6） */
  /* --- 单人专用评估（solo 且 soloEval=1 时生效） --- */
  soloEval: 0,
  soloHole: 120,       /* 单人：每个洞 */
  soloCover: 3,        /* 单人：覆盖层 */
  soloMaxH: 12,        /* 单人：最大高度每行（压低堆叠） */
  soloFlat: 25,        /* 单人：非井列相对平均高度的偏差（每行） */
  soloRun: 20,         /* 单人：四消进度（底部只缺井列的行数，上限 4） */
  soloFill: 0,         /* 单人：井深之上 4 行的填充奖励（四消节奏） */
  soloSmallClear: 300, /* 单人：消 1~3 行（非四消）的罚分 */
  soloSpin: 500,       /* 单人：T-Spin 消行额外奖励 */
  soloFlatSq: 0,       /* 单人：非井列高度「方差」罚分 —— 线性 bump 对高山不敏感，平方项才压得住 */
  soloMaxH2: 0,        /* 单人：最大高度每行线性罚分 */
  soloHoleAdd: 0,      /* 单人：洞的额外罚分（在 wHole 之上再加） */
  /* --- 阈值 --- */
  dangerH: 15,
  highDangerH: 16,
  maxH: 19,
  digHoles: 3,
  digHighH: 12,
  digHighHoles: 2,
  panicH: 17,
  holdPenalty: 6,
  useHold: true,
  /* --- 调试 --- */
  debug: 0
};
var AI_CFG = (function () {
  var g = {}, k;
  for (k in AI_DEFAULTS) g[k] = AI_DEFAULTS[k];
  try {
    if (typeof AI_OVERRIDE !== "undefined" && AI_OVERRIDE) for (k in AI_OVERRIDE) g[k] = AI_OVERRIDE[k];
  } catch (e) {}
  return g;
})();

/* ------------------------------------------------------------------ 几何 */
function aiFits(grid, type, rot, x, y) {
  var cells = occupied(type, rot, x, y);
  for (var i = 0; i < cells.length; i++) {
    var c = cells[i][0], r = cells[i][1];
    if (c < 0 || c >= COLS || r >= TOT) return false;
    if (r >= 0 && grid[r][c]) return false;
  }
  return true;
}
function aiFitsSpawn(grid, type, rot, x, y) {
  if (!aiFits(grid, type, rot, x, y)) return false;
  var cells = occupied(type, rot, x, y);
  for (var i = 0; i < cells.length; i++) if (cells[i][1] < 0) return false;
  return true;
}
function aiSpawnPose(grid, type) {
  var x0 = type === "O" ? 4 : 3;
  for (var up = 0; up <= SPAWN_UP; up++) {
    var y0 = BUF - up;
    if (aiFitsSpawn(grid, type, 0, x0, y0)) return { rot: 0, x: x0, y: y0 };
  }
  return { rot: 0, x: x0, y: BUF };
}
function aiCloneGrid(g) { var o = []; for (var r = 0; r < TOT; r++) o.push(g[r].slice()); return o; }

/* 放一块 + 消行；返回 {grid, lines, spin, perfect, cells} */
function aiSimPlace(grid, type, rot, x, y, lastRot, lastKick) {
  var g = aiCloneGrid(grid);
  var cells = occupied(type, rot, x, y);
  for (var i = 0; i < cells.length; i++) {
    var c = cells[i][0], r = cells[i][1];
    if (r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = type;
  }
  var spin = { spin: false, mini: false };
  if (type === "T" && lastRot) {
    var cr = y + 1, cc = x + 1;
    var corners = [[cr - 1, cc - 1], [cr - 1, cc + 1], [cr + 1, cc - 1], [cr + 1, cc + 1]];
    function cst(rr, col) {
      if (col < 0 || col >= COLS || rr >= TOT) return 1;
      if (rr < 0) return 0;
      return grid[rr][col] ? 1 : 0;
    }
    var filled = 0;
    for (var q = 0; q < 4; q++) filled += cst(corners[q][0], corners[q][1]);
    if (filled >= 3) {
      var fidx;
      if (rot === 0) fidx = [0, 1]; else if (rot === 1) fidx = [1, 3];
      else if (rot === 2) fidx = [2, 3]; else fidx = [0, 2];
      var fb = cst(corners[fidx[0]][0], corners[fidx[0]][1]) && cst(corners[fidx[1]][0], corners[fidx[1]][1]);
      spin = { spin: true, mini: lastKick === 4 ? false : !fb };
    }
  }
  var full = [], skip = {};
  for (var r2 = 0; r2 < TOT; r2++) {
    var s = true;
    for (var c2 = 0; c2 < COLS; c2++) if (!g[r2][c2]) { s = false; break; }
    if (s) { full.push(r2); skip[r2] = 1; }
  }
  var lines = full.length, perfect = false, gLines = 0;
  if (lines > 0) {
    for (var gi = 0; gi < full.length; gi++) {
      for (var gc = 0; gc < COLS; gc++) if (g[full[gi]][gc] === "G") { gLines++; break; }
    }
    perfect = true;
    for (var r3 = 0; r3 < TOT && perfect; r3++) {
      if (skip[r3]) continue;
      for (var c3 = 0; c3 < COLS; c3++) if (g[r3][c3]) { perfect = false; break; }
    }
    var keep = [];
    for (var r4 = 0; r4 < TOT; r4++) if (!skip[r4]) keep.push(g[r4]);
    while (keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
    g = keep;
  }
  return { grid: g, lines: lines, spin: spin, perfect: perfect, cells: cells, gLines: gLines };
}

/* ------------------------------------------------------------------ 盘面特征 */
function aiStats(g) {
  var h = [], holes = 0, cover = 0;
  var rowFilled = new Array(TOT);
  var topFilled = new Array(COLS);   /* 每列从顶部往下第一个实心格的行号（-1 = 空列） */
  for (var c = 0; c < COLS; c++) topFilled[c] = -1;
  for (var r = 0; r < TOT; r++) {
    var f = 0;
    for (var cc = 0; cc < COLS; cc++) {
      if (g[r][cc]) { f++; if (cc < COLS && topFilled[cc] < 0) topFilled[cc] = r; }
    }
    rowFilled[r] = f;
  }
  for (var c2 = 0; c2 < COLS; c2++) {
    var seen = false, colH = 0;
    for (var r2b = 0; r2b < TOT; r2b++) {
      if (g[r2b][c2]) { if (!seen) { seen = true; colH = TOT - r2b; } }
      else if (seen) holes++;
    }
    h.push(colH);
  }
  for (var c3 = 0; c3 < COLS; c3++) {
    var cnt = 0;
    for (var r3 = 0; r3 < TOT; r3++) {
      if (g[r3][c3]) cnt++;
      else if (cnt > 0) cover += cnt;
    }
  }
  /* 敞口缺口：某行只差 1 格、且那一格从顶上没被盖住（= 填进去就能消行）。
     这是「垃圾行挖洞」的直接信号：填掉它是收益，盖住它就会变成永久洞。 */
  var gaps = 0;
  for (var r4 = 0; r4 < TOT; r4++) {
    if (rowFilled[r4] !== COLS - 1) continue;
    for (var c4 = 0; c4 < COLS; c4++) {
      if (g[r4][c4]) continue;
      if (topFilled[c4] < 0 || topFilled[c4] > r4) { gaps++; break; }
      break;
    }
  }
  var maxH = 0, bump = 0;
  for (var c5 = 0; c5 < COLS; c5++) {
    if (h[c5] > maxH) maxH = h[c5];
    if (c5 > 0) bump += Math.abs(h[c5] - h[c5 - 1]);
  }
  return { h: h, holes: holes, cover: cover, maxH: maxH, bump: bump, gaps: gaps };
}
function aiMissRun(grid, W) {
  var run = 0;
  for (var r = TOT - 1; r >= 0; r--) {
    var ec = -1, n = 0;
    for (var c = 0; c < COLS; c++) if (!grid[r][c]) { n++; ec = c; }
    if (n === 1 && ec === W) run++; else break;
  }
  return run;
}
function aiFillTarget(grid, W) {
  var filled = 0, last = TOT - 4;
  for (var r = TOT - 1; r >= last; r--) {
    for (var c = 0; c < COLS; c++) { if (c === W) continue; if (grid[r][c]) filled++; }
  }
  return filled;
}
/* 动态填充目标：数「当前井深之上」的 4 行（除井列外）已填格数。
   四消节奏是「底部 4 行填满（只缺井）→ 等 I 时把上面 4 行也填满（只缺井）→ I 四消后
   上面 4 行落到井底，下一轮立刻又是『只缺井』状态」；只数固定底部 4 行时，
   等待 I 期间会随手乱堆，四消完地形变乱、节奏断掉。 */
function aiFillTargetDyn(grid, W, run) {
  var lv0 = run >= 4 ? 4 : 0;
  var filled = 0;
  for (var lv = lv0 + 1; lv <= lv0 + 4; lv++) {
    var r = TOT - lv;
    if (r < 0) continue;
    for (var c = 0; c < COLS; c++) { if (c === W) continue; if (grid[r][c]) filled++; }
  }
  return filled;
}
/* 每列的「I-only 深度」：比左右两侧都矮出来的行数（边上只看一侧）。
   深 >= 1 的 1 格宽凹槽（两侧都填、上方开口）基本只有竖向 I 能填进去，
   排除井列 W 之后左右两侧分别统计 —— 这些凹槽就是「I 债」，7-bag 每袋只有 1 个 I。 */
function aiIOnlyFromHeights(h, W, minDep) {
  minDep = minDep || 1;
  var left = 0, right = 0, colsL = 0, colsR = 0;
  for (var c = 0; c < COLS; c++) {
    if (c === W) continue;
    var l = c > 0 ? h[c - 1] : h[c + 1];
    var r = c < COLS - 1 ? h[c + 1] : h[c - 1];
    var d = Math.min(l, r) - h[c];
    if (d < minDep) continue;
    if (c < W) { left += d; colsL++; } else { right += d; colsR++; }
  }
  return { left: left, right: right, total: left + right, colsL: colsL, colsR: colsR, regions: colsL + colsR };
}
function aiIOnly(stats, W, minDep) { return aiIOnlyFromHeights(stats.h, W, minDep); }
/* 每列的「凹槽深度」（两侧最小值 - 自身高度），旧 dip 调参用 */
function aiDips(stats) {
  var out = new Array(COLS);
  for (var c = 0; c < COLS; c++) {
    var l = c > 0 ? stats.h[c - 1] : 99, r = c < COLS - 1 ? stats.h[c + 1] : 99;
    var d = Math.min(l, r) - stats.h[c];
    out[c] = d > 0 ? d : 0;
  }
  return out;
}
function aiColBlocked(grid, c) {
  var seen = false;
  for (var r = 0; r < TOT; r++) {
    if (grid[r][c]) seen = true;
    else if (seen) return true;
  }
  return false;
}
/* 井列选择：默认沿用旧逻辑（missRun 最大 → 边缘优先），stickyWell=1 时跨块粘性。 */
var AI_WELL_MEM = { W: -1, pieces: -1 };
var AI_CUR = { solo: false };   /* 本次规划是否为单人模式（state.vs === false） */
function aiPickWell(grid, stats, runs, dips, pieces, sticky) {
  var bestW = -1, bestScore = -1e9;
  for (var c = 0; c < COLS; c++) {
    var edge = (c === 9 || c === 0) ? 0.5 : 0;
    var sc = runs[c] + edge - stats.h[c] * 1e-4;   /* 与生产版一致：run 优先、边缘次之 */
    if (sc > bestScore) { bestScore = sc; bestW = c; }
  }
  if (!sticky) return bestW;
  if (pieces === 0 || pieces < AI_WELL_MEM.pieces) AI_WELL_MEM.W = -1;
  AI_WELL_MEM.pieces = pieces;
  var prev = AI_WELL_MEM.W;
  if (prev >= 0) {
    /* 旧井还能用：列里没有被埋住的空，且没被别的列反超太多（run 差 <= 2 就继续用） */
    var ok = !aiColBlocked(grid, prev) && runs[prev] + 2 >= runs[bestW];
    if (ok) return prev;
  }
  AI_WELL_MEM.W = bestW;
  return bestW;
}
function aiCtx(grid, pieces) {
  var stats = aiStats(grid);
  var runs = new Array(COLS);
  for (var c = 0; c < COLS; c++) runs[c] = aiMissRun(grid, c);
  var dips = aiDips(stats);
  var sticky = AI_CFG.stickyWell || (AI_CUR.solo && AI_CFG.soloStickyWell);
  var W = aiPickWell(grid, stats, runs, dips, pieces === undefined ? -1 : pieces, sticky);
  /* 单人模式可以固定一口 6-3（或 3-6）井，避免井列乱跳（对局模式不要，垃圾波会换井） */
  if (AI_CUR.solo && AI_CFG.soloWellFirst) {
    var fixed = AI_CFG.soloWellFirst === 2 ? 3 : 6;
    if (!aiColBlocked(grid, fixed)) W = fixed;
  }
  var mode = "attack";
  if (stats.maxH >= AI_CFG.highDangerH || stats.holes >= AI_CFG.digHoles) mode = "dig";
  else if (stats.maxH >= AI_CFG.digHighH && stats.holes >= AI_CFG.digHighHoles) mode = "dig";
  else if (AI_CFG.digGaps > 0 && stats.gaps >= AI_CFG.digGaps) mode = "dig";
  return { stats: stats, well: W, depth: runs[W], mode: mode, dips: dips };
}

/* ------------------------------------------------------------------ 攻击记账（engine 同口径） */
function aiAttackOf(preB2B, preCombo, lines, spin, perfect) {
  if (lines <= 0) return 0;
  var hard = lines >= 4 || (spin && spin.spin) || perfect;
  var isB2B = !!preB2B && hard;
  var extra = sfxComboAttack((preCombo | 0) + 1);
  return attackLines(lines, spin, isB2B, perfect, extra);
}
function aiNextB2B(preB2B, lines, spin, perfect) {
  if (lines <= 0) return !!preB2B;
  return lines >= 4 || (spin && spin.spin) || perfect;
}
function aiNextCombo(preCombo, lines) { return lines > 0 ? (preCombo | 0) + 1 : -1; }

/* ------------------------------------------------------------------ 落点枚举（带最短可执行计划）
   对 BFS 到的每个状态：
     1) 直落候选：plan = 去掉尾部软降的最短路径 + hard（hard 会直落到底，不软降）
        —— 这就是「有硬降可达的落点就不软降」的实现。
     2) spin 候选：只在「静止状态 + 最后一步是旋转」时保留原路径 + 原地 hard。
   同一落位 (rot,x,y) 只保留最短计划。 */
function aiReach(grid, type, startRot, startX, startY) {
  var out = [], outKey = {};
  var seen = {}, queue = [];
  var s0 = { rot: startRot, x: startX, y: startY, path: [], lastRot: false, lastKick: 0 };
  seen[startRot + "," + startX + "," + startY + ",0,0"] = 1;
  queue.push(s0);
  var guard = 0;
  while (queue.length && guard++ < 5000) {
    var s = queue.shift();
    /* 1) 直落（从当前状态硬降到底）*/
    var gy = s.y;
    while (aiFits(grid, type, s.rot, s.x, gy + 1)) gy++;
    var dropPath = s.path;
    var i = dropPath.length - 1;
    while (i >= 0 && dropPath[i] === "soft") i--;
    dropPath = dropPath.slice(0, i + 1).concat(["hard"]);
    var key = "d" + s.rot + "|" + s.x + "|" + gy;
    if (!outKey[key] || outKey[key].plan.length > dropPath.length) {
      outKey[key] = { rot: s.rot, x: s.x, y: gy, plan: dropPath, lastRot: false, lastKick: 0 };
    }
    /* 2) 静止 + 最后一步旋转 → spin 候选（保留完整路径，hard 原地 d=0） */
    if (gy === s.y && s.lastRot) {
      var spinKey = "s" + s.rot + "|" + s.x + "|" + s.y + "|" + s.lastKick;
      if (!outKey[spinKey] || outKey[spinKey].plan.length > s.path.length + 1) {
        outKey[spinKey] = { rot: s.rot, x: s.x, y: s.y, plan: s.path.concat(["hard"]), lastRot: true, lastKick: s.lastKick };
      }
    }
    /* 展开：left/right/cw/ccw/soft（soft 用于 T-Spin 就位和钻屋檐） */
    function push(rot, x, y, act, lastRot, lastKick) {
      var k = rot + "," + x + "," + y + "," + (lastRot ? 1 : 0) + "," + lastKick;
      if (seen[k]) return;
      seen[k] = 1;
      queue.push({ rot: rot, x: x, y: y, path: s.path.concat([act]), lastRot: lastRot, lastKick: lastKick });
    }
    if (aiFits(grid, type, s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left", false, 0);
    if (aiFits(grid, type, s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right", false, 0);
    var tabAll = kickTable(type);
    var toCW = (s.rot + 1) % 4, tabCW = tabAll[String(s.rot) + String(toCW)] || [];
    for (var q1 = 0; q1 < tabCW.length; q1++) {
      var k1 = tabCW[q1];
      if (aiFits(grid, type, toCW, s.x + k1[0], s.y + k1[1])) { push(toCW, s.x + k1[0], s.y + k1[1], "cw", true, q1); break; }
    }
    var toCCW = (s.rot + 3) % 4, tabCCW = tabAll[String(s.rot) + String(toCCW)] || [];
    for (var q2 = 0; q2 < tabCCW.length; q2++) {
      var k2 = tabCCW[q2];
      if (aiFits(grid, type, toCCW, s.x + k2[0], s.y + k2[1])) { push(toCCW, s.x + k2[0], s.y + k2[1], "ccw", true, q2); break; }
    }
    if (aiFits(grid, type, s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft", false, 0);
  }
  for (var kk in outKey) out.push(outKey[kk]);
  return out;
}

/* ------------------------------------------------------------------ 评估 */
function aiScoreBoard(ctx, gridAfter, stAfter, info) {
  var cfg = AI_CFG, s = 0;
  s -= stAfter.holes * cfg.wHole;
  if (cfg.wNewHole > 0) {
    var net = stAfter.holes - ctx.stats.holes;
    if (net > 0) s -= net * cfg.wNewHole;
  }
  s -= stAfter.cover * cfg.wCover;
  s -= stAfter.bump * cfg.wBump;
  if (stAfter.maxH > cfg.dangerH) s -= (stAfter.maxH - cfg.dangerH) * cfg.wDeadH;
  if (stAfter.maxH >= cfg.highDangerH) s -= (stAfter.maxH - cfg.highDangerH + 1) * cfg.wHighRisk;
  if (stAfter.maxH >= cfg.maxH) s -= 200000;
  /* 非井列的 1 格宽深槽（I-only 缝）：7-bag 只有一个 I，多出来的深槽都是债 */
  var dipW = cfg.wDip, dipNewW = cfg.wDipNew;
  if (AI_CUR.solo) { dipW = Math.max(dipW, cfg.soloDip); dipNewW = Math.max(dipNewW, cfg.soloDipNew); }
  if (dipW > 0 || dipNewW > 0) {
    var dipsAfter = aiDips(stAfter);
    var dipsBefore = ctx.dips || aiDips(ctx.stats);
    var Wd = ctx.well;
    for (var dc = 0; dc < COLS; dc++) {
      if (dc === Wd) continue;
      var dA = dipsAfter[dc], dB = dipsBefore[dc] || 0;
      if (dA >= 2 && dipW > 0) s -= (dA - 1) * dipW;
      if (dipNewW > 0 && dA >= 2 && dA > dB) s -= (dA - dB) * dipNewW;
    }
  }
  /* 垃圾行挖洞：填掉敞口缺口 = 好；把敞口缺口盖住 = 变永久洞，重罚 */
  if (cfg.wGapFill > 0 || cfg.wGapCover > 0) {
    var dGap = ctx.stats.gaps - stAfter.gaps;
    if (dGap > 0) s += dGap * cfg.wGapFill;
    else if (dGap < 0) s += dGap * cfg.wGapCover;
  }
  if (cfg.wGClear > 0 && info.gLines > 0) s += info.gLines * cfg.wGClear;
  if (AI_CUR.solo && (cfg.soloFlatSq > 0 || cfg.soloMaxH2 > 0 || cfg.soloHoleAdd > 0)) {
    if (cfg.soloHoleAdd > 0) s -= stAfter.holes * cfg.soloHoleAdd;
    if (cfg.soloMaxH2 > 0) s -= stAfter.maxH * cfg.soloMaxH2;
    if (cfg.soloFlatSq > 0) {
      var ssum = 0, sn = 0, sc;
      for (sc = 0; sc < COLS; sc++) { if (sc === ctx.well) continue; ssum += stAfter.h[sc]; sn++; }
      var smean = sn ? ssum / sn : 0, sq = 0;
      for (sc = 0; sc < COLS; sc++) { if (sc === ctx.well) continue; var dd = stAfter.h[sc] - smean; sq += dd * dd; }
      s -= sq * cfg.soloFlatSq;
    }
  }
  /* I-only 地形（排除井列、左右分计）：新增一格重罚，已有的一格轻罚，
     让落点永远优先把「只有 I 能填」的凹槽填掉/不制造。 */
  if ((cfg.wIOnly > 0 || cfg.wIOnlyNew > 0 || cfg.wIOnlyReg > 0 || cfg.wIOnlyRegNew > 0) && ctx.mode !== "dig") {
    var ioAfter = aiIOnlyFromHeights(stAfter.h, ctx.well, cfg.iOnlyMinDep);
    var ioBefore = aiIOnlyFromHeights(ctx.stats.h, ctx.well, cfg.iOnlyMinDep);
    if (cfg.wIOnly > 0) s -= ioAfter.total * cfg.wIOnly;
    if (cfg.wIOnlyNew > 0 && ioAfter.total > ioBefore.total) {
      s -= (ioAfter.total - ioBefore.total) * cfg.wIOnlyNew;
    }
    if (cfg.wIOnlyReg > 0) s -= ioAfter.regions * cfg.wIOnlyReg;
    if (cfg.wIOnlyRegNew > 0 && ioAfter.regions > ioBefore.regions) {
      s -= (ioAfter.regions - ioBefore.regions) * cfg.wIOnlyRegNew;
    }
  }
  if (ctx.mode === "dig") {
    s += info.lines * cfg.wDigLine;
    if (cfg.wGapFillDig > 0 || cfg.wGapCoverDig > 0) {
      var dGapD = ctx.stats.gaps - stAfter.gaps;
      if (dGapD > 0) s += dGapD * cfg.wGapFillDig;
      else if (dGapD < 0) s += dGapD * cfg.wGapCoverDig;
    }
    if (cfg.wGClear > 0 && info.gLines > 0) s += info.gLines * cfg.wGClear;
    return s;
  }
  var W = ctx.well;
  var occWell = false;
  for (var i = 0; i < info.cells.length; i++) if (info.cells[i][0] === W) { occWell = true; break; }
  var quadOK = info.lines >= 4 || (info.spin && info.spin.spin && info.lines > 0);
  if (occWell && !quadOK) s -= cfg.wOccWell;
  if (info.lines > 0 && info.lines < 4 && !(info.spin && info.spin.spin)) s -= cfg.wBreakB2B;
  s += Math.min(aiMissRun(gridAfter, W), 4) * cfg.wRun;
  s += (cfg.fillMode ? aiFillTargetDyn(gridAfter, W, ctx.depth | 0) : aiFillTarget(gridAfter, W)) * cfg.wFill;
  return s;
}

/* ------------------------------------------------------------------ 单人专用评估
   单人（无对手垃圾）的目标很简单：一口井刷四消、地形平、不造洞。
   所以单独一套更硬的评估：非四消时绝不碰井列、洞/覆盖重罚、高度线性压、平面度硬约束、
   只奖励四消进度；消 1~3 行（会断 B2B 且通常意味着在补洞）给罚分。 */
function aiSoloScore(ctx, gridAfter, stAfter, sim) {
  var cfg = AI_CFG, W = ctx.well, s = 0;
  var occW = false;
  for (var i = 0; i < sim.cells.length; i++) if (sim.cells[i][0] === W) { occW = true; break; }
  var quad = sim.lines >= 4;
  if (occW && !quad) return -1e9;
  s -= stAfter.holes * cfg.soloHole;
  s -= stAfter.cover * cfg.soloCover;
  s -= stAfter.maxH * cfg.soloMaxH;
  var sum = 0, n = 0, c;
  for (c = 0; c < COLS; c++) { if (c === W) continue; sum += stAfter.h[c]; n++; }
  var mean = n ? sum / n : 0;
  var flat = 0;
  for (c = 0; c < COLS; c++) { if (c === W) continue; flat += Math.abs(stAfter.h[c] - mean); }
  s -= flat * cfg.soloFlat;
  s += Math.min(aiMissRun(gridAfter, W), 4) * cfg.soloRun;
  if (cfg.soloFill > 0) s += aiFillTargetDyn(gridAfter, W, ctx.depth | 0) * cfg.soloFill;
  if (sim.lines > 0 && !quad) s -= cfg.soloSmallClear;
  if (sim.spin && sim.spin.spin && sim.lines > 0) s += cfg.soloSpin;
  return s;
}

/* ------------------------------------------------------------------ 单块候选 */
function aiCandidates(grid, piece, b2b, combo, garbage, ctx, start) {
  var cfg = AI_CFG;
  var reach = aiReach(grid, piece, start.rot, start.x, start.y);
  var out = [];
  for (var i = 0; i < reach.length; i++) {
    var c = reach[i];
    var sim = aiSimPlace(grid, piece, c.rot, c.x, c.y, c.lastRot, c.lastKick);
    var st = aiStats(sim.grid);
    if (st.maxH >= cfg.maxH) continue;
    var atk = aiAttackOf(b2b, combo, sim.lines, sim.spin, sim.perfect);
    var info = { lines: sim.lines, spin: sim.spin, perfect: sim.perfect, cells: sim.cells, garbage: garbage, gLines: sim.gLines };
    var board;
    if (AI_CUR.solo && cfg.soloEval) board = aiSoloScore(ctx, sim.grid, st, sim);
    else board = aiScoreBoard(ctx, sim.grid, st, info);
    var digS = 0;
    if (garbage > 0 && sim.lines > 0 && cfg.wGarbageLine > 0) {
      digS = sim.lines * cfg.wGarbageLine * Math.min(3, 1 + garbage / 6);
    }
    var planS = cfg.wPlanLen > 0 ? -c.plan.length * cfg.wPlanLen : 0;
    out.push({
      plan: c.plan, atk: atk, lines: sim.lines, spin: sim.spin, perfect: sim.perfect,
      grid: sim.grid, stats: st, cell: { rot: c.rot, x: c.x, y: c.y },
      score: atk * cfg.wAtk + board + digS + planS,
      boardScore: board + digS + planS
    });
  }
  out.sort(function (a, b) { return b.score - a.score; });
  return out;
}

/* ------------------------------------------------------------------ 根层 + beam */
function aiRoots(state) {
  var cfg = AI_CFG;
  var grid = state.board;
  var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
  var ctx = aiCtx(grid, state.pieces | 0);
  var roots = [];
  var curStart = { rot: state.cur.rot | 0, x: state.cur.x | 0, y: state.cur.y };
  var cands = aiCandidates(grid, state.cur.type, b2b, combo, garbage, ctx, curStart);
  if (cfg.panicH > 0 && ctx.stats.maxH >= cfg.panicH) {
    var clr = [];
    for (var i = 0; i < cands.length; i++) if (cands[i].lines > 0) clr.push(cands[i]);
    if (clr.length) cands = clr;
    else cands = cands.slice(0, 8).sort(function (a, b) { return a.stats.maxH - b.stats.maxH; });
  }
  for (var r0 = 0; r0 < cands.length && r0 < 64; r0++) {
    var c = cands[r0];
    roots.push({
      plan: c.plan, first: c, qi: 0, ctx: ctx,
      node: { grid: c.grid, b2b: aiNextB2B(b2b, c.lines, c.spin, c.perfect), combo: aiNextCombo(combo, c.lines) }
    });
  }
  if (cfg.useHold && state.canHold && state.cur) {
    var held = state.hold || (state.next && state.next[0]) || null;
    if (held && held !== state.cur.type) {
      var qShift = state.hold ? 0 : 1;
      var hc = aiCandidates(grid, held, b2b, combo, garbage, ctx, aiSpawnPose(grid, held));
      var wantHoldI = (state.cur.type === "I" && state.hold !== "I" && ctx.depth < 4);
      for (var h0 = 0; h0 < hc.length && h0 < 32; h0++) {
        var h = hc[h0];
        roots.push({
          plan: ["hold"].concat(h.plan), first: h, qi: qShift, ctx: ctx,
          node: { grid: h.grid, b2b: aiNextB2B(b2b, h.lines, h.spin, h.perfect), combo: aiNextCombo(combo, h.lines) },
          score: h.score - cfg.holdPenalty + (wantHoldI ? cfg.wHoldI : 0)
        });
      }
    }
  }
  roots.sort(function (a, b) {
    var sa = a.score != null ? a.score : a.first.score;
    var sb = b.score != null ? b.score : b.first.score;
    return sb - sa;
  });
  return roots;
}
function aiBeam(state, roots) {
  var cfg = AI_CFG;
  var depth = Math.max(1, cfg.depth | 0);
  if (depth <= 1) return roots[0];
  var garbage = state.garbage | 0;
  var layer = [];
  for (var i = 0; i < roots.length; i++) {
    var r = roots[i];
    layer.push({ root: r, node: r.node, qi: r.qi, cum: r.first.atk * cfg.wAtk, curBoard: r.first.boardScore });
  }
  for (var d = 1; d < depth; d++) {
    var next = [];
    var limit = layer.length > cfg.expand2 ? cfg.expand2 : layer.length;
    for (var li = 0; li < limit; li++) {
      var L = layer[li];
      var piece = state.next && state.next[L.qi];
      if (!piece) { next.push(L); continue; }
      var stC = aiStats(L.node.grid);
      var ctx = { stats: stC, well: L.root.ctx.well, depth: aiMissRun(L.node.grid, L.root.ctx.well), mode: L.root.ctx.mode, dips: aiDips(stC) };
      var cands = aiCandidates(L.node.grid, piece, L.node.b2b, L.node.combo, garbage, ctx, aiSpawnPose(L.node.grid, piece));
      next.push(L);
      for (var ci = 0; ci < cands.length && ci < cfg.beam; ci++) {
        var c = cands[ci];
        next.push({
          root: L.root, qi: L.qi + 1,
          node: { grid: c.grid, b2b: aiNextB2B(L.node.b2b, c.lines, c.spin, c.perfect), combo: aiNextCombo(L.node.combo, c.lines) },
          cum: L.cum + c.atk * cfg.wAtk, curBoard: c.boardScore
        });
      }
    }
    next.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
    layer = next.slice(0, Math.max(cfg.beam, 1));
    if (!layer.length) return roots[0];
  }
  layer.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
  return layer[0].root;
}
function aiFallback() { return ["hard"]; }

/* ------------------------------------------------------------------ 对外入口 */
var AI_STATS = { plans: 0, acts: 0, soft: 0, tPieces: 0, spinChosen: 0, modeAttack: 0, modeDig: 0 };
function aiASimplePlan(state) {
  if (!state || !state.cur || !state.board) return aiFallback();
  AI_CUR.solo = (state.vs === false);
  try {
    var roots = aiRoots(state);
    if (!roots.length) return aiFallback();
    var best = (AI_CFG.depth | 0) <= 1 ? roots[0] : aiBeam(state, roots);
    if (!best || !best.plan || !best.plan.length) best = roots[0];
    AI_STATS.plans++;
    AI_STATS.acts += best.plan.length;
    for (var i = 0; i < best.plan.length; i++) if (best.plan[i] === "soft") AI_STATS.soft++;
    var ctx0 = roots[0].ctx;
    if (ctx0.mode === "attack") AI_STATS.modeAttack++; else AI_STATS.modeDig++;
    if (state.cur.type === "T") { AI_STATS.tPieces++; if (best.first && best.first.spin && best.first.spin.spin) AI_STATS.spinChosen++; }
    try {
      if (typeof window !== "undefined" && window.__aiSimpleDebug) {
        var h = window.__aiPlanHist || (window.__aiPlanHist = []);
        h.push({
          type: state.cur.type, pose: [state.cur.rot, state.cur.x, state.cur.y],
          hold: state.hold, canHold: state.canHold, pieces: state.pieces | 0,
          plan: best.plan.slice(0, 16), planLen: best.plan.length,
          cell: best.first && best.first.cell ? best.first.cell : null,
          lines: best.first ? best.first.lines : 0, atk: best.first ? best.first.atk : 0
        });
        if (h.length > 200) h.shift();
      }
    } catch (e) {}
    return best.plan;
  } catch (e) {
    try { console.log("[aiASimplePlan] " + ((e && e.stack) || e)); } catch (e2) {}
    return aiFallback();
  }
}
