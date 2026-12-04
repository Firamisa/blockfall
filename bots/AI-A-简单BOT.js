/* ============================================================
   AI-A 简单攻击型 BOT（一井四消）· 完整导出
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/ai-a-simple.js 后重新生成）。
   内容：简单规划器原文 + 引擎依赖检查 + MatchBot 包装。
   策略：留一口 1 列宽、4 行深的井，I 竖放四消；其余列铺平。三个模式自动切换：
         ATTACK / DIG（有被埋的洞或堆太高）/ PANIC（maxH>=17 只考虑消行）。
   依赖：TOT / COLS / BUF / SPAWN_UP / SHAPES / occupied / kickTable / attackLines / sfxComboAttack
   ============================================================ */
(function(){
  "use strict";
  var NEED = ["TOT","COLS","BUF","SPAWN_UP","SHAPES","occupied","kickTable","attackLines","sfxComboAttack"];
  (function(){
    var miss = [];
    for(var i=0;i<NEED.length;i++){
      try{ if(typeof eval(NEED[i]) === "undefined") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }
    }
    if(miss.length) throw new Error("导出的 AI-A 简单 BOT 缺少引擎依赖: " + miss.join(", "));
  })();

/* ======================== 简单规划器源码 ======================== */
/* ============================================================================
   简单攻击型 AI-A（「一井四消」策略）
   ----------------------------------------------------------------------------
   这是给实验室页 AI-A 用的一套**独立、干净**的规划器，替代原来 300+ 全局开关、
   多预设叠加的调参式规划路径。全部逻辑 ≈400 行，没有任何可调全局开关。

   一句话策略：
     留一口井（宽度 1 列、深度 4 行），把其它列铺平；等 I 块来了竖着放进井里
     → 四消 = 4 行攻击 + B2B 1 行 = 5 行攻击；对手送来的垃圾波缺口列天然就是井，
     优先拿它做四消（免费深度）。I 没到位时把 I 存进 HOLD 等井深够了再用。

   两个模式（每块按盘面自动切换）：
     ATTACK：没有「被埋的洞」→ 维护井、把底部 4 行（除井列）铺满，攒四消；
     DIG   ：有被埋的洞 / 堆太高（maxH≥16 或 洞≥3 或 12 行以上且有洞）→ 优先填洞、消行降压。
   注意：不再有 PANIC「只许消行」模式——纯消行可能反而挖不开洞，高堆统一交给 DIG 评估。
   单人（六三堆叠）不用本文件：实验室「单人」走经典规划器的 6-3 井位打法。

   搜索：
     1) 从生成位 BFS 枚举所有可达的「静止姿态」（left/right/cw/ccw/soft 全部动作，
        含踢墙；T 块额外区分最后一步是不是旋转，保住 T-Spin 判定链路）；
     2) 当前块 + HOLD 分支（把当前块存进 HOLD、改打换出来的那块）为根候选；
     3) 再往下看 1 块（beam 宽度 8），用「本块攻击 + 两块后的局面」选根动作。

   评估（1 行攻击 = 100 分）：
     + 攻击（用引擎 attackLines 原口径：四消/T-Spin/B2B/combo/全消）
     + 井深/四消进度：底部连续「只缺井列这一格」的行数、底部 4 行已填格数
     - 洞、洞被埋深度、高度、表面崎岖、超过危险高度
     - 非四消地占用井列、消 1~3 行（会断 B2B）
     + 井深不够时把 I 存进 HOLD

   依赖（引擎全局，页面和 Worker 沙箱里都有）：
     TOT, COLS, BUF, SPAWN_UP, SHAPES, occupied, kickTable, attackLines, sfxComboAttack
   对外：window.aiASimplePlan(state) → 动作数组（末尾一定是 "hard"）
   搜索：BFS 会枚举「软降 + 横移/旋转进入屋檐/凹槽」的可达软降落点（不只出生列硬降 ghost），
   每个可达静止落位都会作为候选；能硬降到底的落点仍优先给最短计划。
   ============================================================================ */
(function () {
  "use strict";

  /* ---------------------------------------------------------------- 常量 */
  var DEPTH = 3;          /* 含当前块共看几块（2026-12-04 深搜升级：depth3 自对弈攻击 +65%，规划中位 ~147ms） */
  var BEAM = 8;           /* 每层保留几条路线 */
  var EXPAND2 = 24;       /* 第 2 层最多展开根层前 N 个候选（控耗时） */
  var W_ATK = 100;        /* 每 1 行攻击 */
  var W_HOLE = 48;        /* 对局模式每个洞格的罚分（2026-12-03 离线调参：72→48，见 docs/bot-opt-20261203.md） */
  var W_COVER = 2;        /* 每层覆盖（洞被埋深度合计） */
  var W_RUN = 16;         /* 「只缺井列」的连续行数（上限 4）每行 */
  var W_FILL = 12;        /* 底部 4 行（除井列）每填 1 格 */
  var W_OCC_WELL = 2600;  /* 非四消地占用井列 */
  var W_BREAK_B2B = 0;    /* 普通消行（断 B2B）的额外罚分：0 = 放开，允许打 Combo 增加攻击；四消仍靠攻击值优先 */
  var W_TS_SINGLE_BAD = 400;   /* 会堵洞/占井/增加覆盖的 TSS/Mini 额外罚分 */
  var W_TS_SINGLE_CLEAN = 0;   /* 干净的 TSS/Mini（不新造洞、不占井、不增加覆盖）不额外罚：TSS 也有不堵洞的解法 */
  var W_DIG_LINE = 60;    /* DIG 模式每消 1 行 */
  var W_GARBAGE_LINE = 160; /* 有垃圾待受时每消 1 行的额外奖励（挖/抵消，按待受量最多 ×3） */
  var W_HOLD_I = 600;     /* 井深不够时把 I 存进 HOLD */
  var W_HOLD_I_QUAD = 10;  /* 存 I 后，换出来的块落点若能让「换回 I」立即四消**且清掉垃圾行**，给该落点的额外奖励（只影响同一 hold 分支内的选择） */
  var W_BUMP = 1;         /* 表面崎岖度 */
  var W_DEAD_H = 55;      /* maxH > 15 后每行罚分 */
  var W_HEIGHT_CLEAR = 0; /* 高堆时「消行降压」的额外奖励/行（软 PANIC：只加奖励，不强制）；0=关 */
  var W_HIGH_RISK = 420;  /* maxH ≥ 16 后每行罚分 */
  var DANGER_H = 15;
  var HIGH_DANGER_H = 16;
  var MAX_H = 19;         /* 落完这么高直接排除 */
  var DIG_HOLES = 3;      /* 洞 ≥ 这个数切 DIG */
  var DIG_HIGH_H = 12;
  var DIG_HIGH_HOLES = 2;
  var HOLD_PENALTY = 6;
  /* 对战 BOT 的「挖掘搜索」思考预算：页面可传 state.thinkMs（或设 window.__battleBotThinkMs）。
     ⚠ 预算按确定性单位（展开数/层数）折算，不用墙钟 —— 同预算结果可复现。
     thinkMs 越大 → 允许搜的挖掘层数越深、beam 越宽。 */
  var DIG_THINK_DEFAULT = 20;
  /* 挖掘救援只用于「有垃圾」的局面：无垃圾/无垃圾残留时，自造洞交给普通 DIG 评估，
     否则会为了挖自造洞把堆越挖越高（无压力堆死的主因）。0=旧行为（任何 DIG 局面都启用）。 */
  var DIG_RESCUE_GARBAGE_ONLY = 1;
  var digLast = { used: 0, depth: 0, solved: false, expands: 0, firstHoles: -1 };

  /* ---------------------------------------------------------------- 几何 */
  function fits(grid, type, rot, x, y) {
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (c < 0 || c >= COLS || r >= TOT) return false;
      if (r >= 0 && grid[r][c]) return false;
    }
    return true;
  }
  function cloneGrid(g) {
    var o = [];
    for (var r = 0; r < TOT; r++) o.push(g[r].slice());
    return o;
  }
  function fitsSpawn(grid, type, rot, x, y) {
    if (!fits(grid, type, rot, x, y)) return false;
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) if (cells[i][1] < 0) return false;
    return true;
  }
  /* 换牌后那块的实际生成姿态（engine.findSpawn 同口径：标准位被占时向上抬） */
  function spawnPose(grid, type) {
    var x0 = type === "O" ? 4 : 3;
    for (var up = 0; up <= SPAWN_UP; up++) {
      var y0 = BUF - up;
      if (fitsSpawn(grid, type, 0, x0, y0)) return { rot: 0, x: x0, y: y0 };
    }
    return { rot: 0, x: x0, y: BUF };
  }

  /* 放一块 + 消行（不修改原盘面）。返回 {grid, lines, spin, perfect, cells} */
  function simPlace(grid, type, rot, x, y, lastRot, lastKick) {
    var g = cloneGrid(grid);
    var cells = occupied(type, rot, x, y);
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = type;
    }
    /* T-Spin 判定：与 engine.detectSpin 完全同口径（中心 4 斜角 ≥3 + mini 规则） */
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
        if (rot === 0) fidx = [0, 1];
        else if (rot === 1) fidx = [1, 3];
        else if (rot === 2) fidx = [2, 3];
        else fidx = [0, 2];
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
    var lines = full.length, perfect = false;
    if (lines > 0) {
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
    return { grid: g, lines: lines, spin: spin, perfect: perfect, cells: cells };
  }

  function gridHasGarbage(g) {
    for (var r = 0; r < TOT; r++) {
      var row = g[r];
      for (var c = 0; c < COLS; c++) if (row[c] === "G") return true;
    }
    return false;
  }

  /* ---------------------------------------------------------------- 盘面特征 */
  function boardStats(g) {
    var h = [], holes = 0, cover = 0;
    for (var c = 0; c < COLS; c++) {
      var seen = false, colH = 0;
      for (var r = 0; r < TOT; r++) {
        if (g[r][c]) { if (!seen) { seen = true; colH = TOT - r; } }
        else if (seen) holes++;
      }
      h.push(colH);
    }
    for (var c2 = 0; c2 < COLS; c2++) {
      var cnt = 0;
      for (var r2 = 0; r2 < TOT; r2++) {
        if (g[r2][c2]) cnt++;
        else if (cnt > 0) cover += cnt;
      }
    }
    var maxH = 0, bump = 0;
    for (var c4 = 0; c4 < COLS; c4++) {
      if (h[c4] > maxH) maxH = h[c4];
      if (c4 > 0) bump += Math.abs(h[c4] - h[c4 - 1]);
    }
    return { h: h, holes: holes, cover: cover, maxH: maxH, bump: bump };
  }

  /* 四消进度 1：从底部往上连续「只缺 W 这一格」的行数（=4 就是现成四消） */
  function missRun(grid, W) {
    var run = 0;
    for (var r = TOT - 1; r >= 0; r--) {
      var ec = -1, n = 0;
      for (var c = 0; c < COLS; c++) if (!grid[r][c]) { n++; ec = c; }
      if (n === 1 && ec === W) run++; else break;
    }
    return run;
  }
  /* 四消进度 2：底部 4 行除井列外已填格数（最多 36） */
  function fillTarget(grid, W) {
    var filled = 0, last = TOT - 4;
    for (var r = TOT - 1; r >= last; r--) {
      for (var c = 0; c < COLS; c++) {
        if (c === W) continue;
        if (grid[r][c]) filled++;
      }
    }
    return filled;
  }

  /* ---------------------------------------------------------------- 井列 / 模式 */
  function ctxOf(grid) {
    var stats = boardStats(grid);
    var runs = new Array(COLS);
    for (var c0 = 0; c0 < COLS; c0++) runs[c0] = missRun(grid, c0);
    /* 井列 = 当前「只缺这一格」的连续行数最多的**完全空的列**。
       ⚠ 必须是完全空的列（h=0）：如果一列已经有块（哪怕只有 1 格、或者上方架了桥/有洞），
       它就不能当井 —— I 会被上面的块挡住、落不到底、清不了下面那些「只缺这一格」的行；
       如果还把它当井去避让（occWell），这些行永远清不掉，只能越堆越高（实测 seed4 死亡局
       有 314 个块把一根 11 格高的列当井在避让）。没有空列时进 DIG 修复，而不是继续当井。 */
    var W = -1, bestScore = -1e9;
    for (var c = 0; c < COLS; c++) {
      if (stats.h[c] !== 0) continue;              /* 非空列不能当井 */
      var edge = (c === 9 || c === 0) ? 0.5 : 0;   /* 并列时优先边缘井（只需一侧保持高度） */
      var sc = runs[c] + edge;
      if (sc > bestScore) { bestScore = sc; W = c; }
    }

    var mode = "attack";
    if (W < 0 || stats.maxH >= HIGH_DANGER_H || stats.holes >= DIG_HOLES) mode = "dig";
    else if (stats.maxH >= DIG_HIGH_H && stats.holes >= DIG_HIGH_HOLES) mode = "dig";
    return { stats: stats, well: W, depth: W >= 0 ? (runs[W] | 0) : 0, mode: mode };
  }

  /* ---------------------------------------------------------------- 攻击记账（engine 同口径） */
  function attackOf(preB2B, preCombo, lines, spin, perfect) {
    if (lines <= 0) return 0;
    var hard = lines >= 4 || (spin && spin.spin) || perfect;
    var isB2B = !!preB2B && hard;
    var extra = sfxComboAttack((preCombo | 0) + 1);
    return attackLines(lines, spin, isB2B, perfect, extra);
  }
  function nextB2B(preB2B, lines, spin, perfect) {
    if (lines <= 0) return !!preB2B;
    return lines >= 4 || (spin && spin.spin) || perfect;
  }
  function nextCombo(preCombo, lines) { return lines > 0 ? (preCombo | 0) + 1 : -1; }

  /* ---------------------------------------------------------------- 落点 BFS（带最短可执行计划）
     对 BFS 到的每个状态记录两类候选：
       1) 直落候选：plan = 去掉尾部软降的最短路径 + hard。
          hard 会从当前高度直接落到底 —— 这就是「有硬降可达的落点就不软降」：
          以前 BFS 会先软降十几拍再旋转/横移，现在同一落点直接给最短计划。
       2) T-Spin 候选：只有「静止状态 + 最后一步是旋转」才保留原路径 + 原地 hard
          （hard 下落距离 d=0，最后动作仍是 rotate，引擎才判 T-Spin）。
     同一落位 (rot,x,y) 只保留最短计划。 */
  function reachSet(grid, type, startRot, startX, startY) {
    var out = [], outKey = {}, seen = {}, queue = [];
    var s0 = { rot: startRot, x: startX, y: startY, path: [], lastRot: false, lastKick: 0 };
    seen[startRot + "," + startX + "," + startY + ",0,0"] = 1;
    queue.push(s0);
    var guard = 0;
    while (queue.length && guard++ < 5000) {
      var s = queue.shift();
      /* 1) 直落：从当前状态硬降到底（覆盖「高位横移/旋转后直接 hard」的短计划） */
      var gy = s.y;
      while (fits(grid, type, s.rot, s.x, gy + 1)) gy++;
      var dropPath = s.path;
      var di = dropPath.length - 1;
      while (di >= 0 && dropPath[di] === "soft") di--;
      dropPath = dropPath.slice(0, di + 1).concat(["hard"]);
      var dkey = "d" + s.rot + "|" + s.x + "|" + gy;
      if (!outKey[dkey] || outKey[dkey].plan.length > dropPath.length) {
        outKey[dkey] = { rot: s.rot, x: s.x, y: gy, plan: dropPath, lastRot: false, lastKick: 0 };
      }
      /* 2) 静止 + 最后一步旋转 → T-Spin 候选 */
      if (gy === s.y && s.lastRot) {
        var skey = "s" + s.rot + "|" + s.x + "|" + s.y + "|" + s.lastKick;
        if (!outKey[skey] || outKey[skey].plan.length > s.path.length + 1) {
          outKey[skey] = { rot: s.rot, x: s.x, y: s.y, plan: s.path.concat(["hard"]), lastRot: true, lastKick: s.lastKick };
        }
      }
      function push(rot, x, y, act, lastRot, lastKick) {
        var k = rot + "," + x + "," + y + "," + (lastRot ? 1 : 0) + "," + lastKick;
        if (seen[k]) return;
        seen[k] = 1;
        queue.push({ rot: rot, x: x, y: y, path: s.path.concat([act]), lastRot: lastRot, lastKick: lastKick });
      }
      if (fits(grid, type, s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left", false, 0);
      if (fits(grid, type, s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right", false, 0);
      var tabAll = kickTable(type);
      var toCW = (s.rot + 1) % 4, tabCW = tabAll[String(s.rot) + String(toCW)] || [];
      for (var i = 0; i < tabCW.length; i++) {
        var k1 = tabCW[i];
        if (fits(grid, type, toCW, s.x + k1[0], s.y + k1[1])) { push(toCW, s.x + k1[0], s.y + k1[1], "cw", true, i); break; }
      }
      var toCCW = (s.rot + 3) % 4, tabCCW = tabAll[String(s.rot) + String(toCCW)] || [];
      for (var j = 0; j < tabCCW.length; j++) {
        var k2 = tabCCW[j];
        if (fits(grid, type, toCCW, s.x + k2[0], s.y + k2[1])) { push(toCCW, s.x + k2[0], s.y + k2[1], "ccw", true, j); break; }
      }
      if (fits(grid, type, s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft", false, 0);
    }
    for (var kk in outKey) out.push(outKey[kk]);
    return out;
  }

  /* ---------------------------------------------------------------- 单块候选
     start = 该块实际开始时的姿态 {rot,x,y}（正常 = 生成位；页面中途重规划 = 当前姿态） */
  function candidates(grid, piece, b2b, combo, garbage, ctx, start) {
    var reach = reachSet(grid, piece, start.rot, start.x, start.y);
    var out = [];
    for (var i = 0; i < reach.length; i++) {
      var c = reach[i];
      var sim = simPlace(grid, piece, c.rot, c.x, c.y, c.lastRot, c.lastKick);
      var st = boardStats(sim.grid);
      if (st.maxH >= MAX_H) continue;
      var atk = attackOf(b2b, combo, sim.lines, sim.spin, sim.perfect);
      var info = { lines: sim.lines, spin: sim.spin, perfect: sim.perfect, cells: sim.cells };
      var board = scoreBoard(ctx, sim.grid, st, info);
      /* 有垃圾待受时：多消行（挖/抵消）额外加分 */
      var digS = 0;
      if (garbage > 0 && sim.lines > 0) digS = sim.lines * W_GARBAGE_LINE * Math.min(3, 1 + garbage / 6);
      out.push({
        plan: c.plan, atk: atk, lines: sim.lines, spin: sim.spin, perfect: sim.perfect,
        grid: sim.grid, stats: st, cell: { rot: c.rot, x: c.x, y: c.y },
        score: atk * W_ATK + board + digS, boardScore: board + digS
      });
    }
    out.sort(function (a, b) { return b.score - a.score; });
    return out;
  }

  /* 单人：抑制「第二口 I-only 凹槽」（排除井列、左右分计；深度 >= 2 才算债）。
     实测（n=600 seeds1-6）：I-only 平均区域数 1.21 → 0.17，四消/攻击不降；
     对局模式不吃这个罚分（垃圾波天然带凹槽，罚了反而掉攻击 0.345→0.293，见 report §4.6）。 */

  /* ---------------------------------------------------------------- 局面评分（不含攻击） */
  function scoreBoard(ctx, gridAfter, stAfter, info) {
    var s = 0;
    s -= stAfter.holes * W_HOLE;
    s -= stAfter.cover * W_COVER;
    s -= stAfter.bump * W_BUMP;
    if (stAfter.maxH > DANGER_H) s -= (stAfter.maxH - DANGER_H) * W_DEAD_H;
    if (stAfter.maxH >= HIGH_DANGER_H) s -= (stAfter.maxH - HIGH_DANGER_H + 1) * W_HIGH_RISK;
    if (stAfter.maxH >= MAX_H) s -= 200000;
    if (W_HEIGHT_CLEAR > 0 && stAfter.maxH >= DANGER_H) s += info.lines * W_HEIGHT_CLEAR;
    if (ctx.mode === "dig") return s + info.lines * W_DIG_LINE;
    var W = ctx.well;
    var occWell = false;
    for (var i = 0; i < info.cells.length; i++) if (info.cells[i][0] === W) { occWell = true; break; }
    /* 井列保护：只有四消 / T-Spin Double 及以上（≥2 行）才允许占用井列。
       T-Spin Single/Mini 只为 1~2 攻击，却会在井列上造洞（洞上方还留 2 行），不再豁免。 */
    var spinWellOK = info.spin && info.spin.spin && info.lines >= 2;
    var quadOK = info.lines >= 4 || spinWellOK;
    if (occWell && !quadOK) s -= W_OCC_WELL;
    if (info.lines > 0 && info.lines < 4 && !(info.spin && info.spin.spin)) s -= W_BREAK_B2B;
    s += Math.min(missRun(gridAfter, W), 4) * W_RUN;
    s += fillTarget(gridAfter, W) * W_FILL;
    return s;
  }

  /* ---------------------------------------------------------------- 根层候选（当前块 + HOLD 分支） */
  function rootsOf(state) {
    var grid = state.board;
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    var ctx = ctxOf(grid);
    var roots = [];
    var curStart = { rot: state.cur.rot | 0, x: state.cur.x | 0, y: state.cur.y };
    var cands = candidates(grid, state.cur.type, b2b, combo, garbage, ctx, curStart);
    for (var r0 = 0; r0 < cands.length && r0 < 64; r0++) {
      var c = cands[r0];
      roots.push({
        plan: c.plan, first: c, qi: 0, ctx: ctx,
        node: { grid: c.grid, b2b: nextB2B(b2b, c.lines, c.spin, c.perfect), combo: nextCombo(combo, c.lines) }
      });
    }
    /* HOLD 分支：把当前块存进 HOLD，改打换出来的那块。
       若当前是 I 而井深还不够 4 → 鼓励把 I 存起来等井（这是四消频率的关键）。
       ⚠ 只存 I 不看后续会踩坑：截图局面（seed 1568026501 第 19 块）里，
       把 I 存起来后，换出来的 T 放最右边（rot3 x8）再「换回 I 竖放最左列」就能四消；
       旧评估只看 T 这一手的 immediate 分，永远选中间那手。这里给 hold-I 分支加
       2 步前瞻：对每个「换出来的块」落点，模拟下一块把 I 换回来、I 四消的收益。 */
    if (state.canHold && state.cur) {
      var held = state.hold || (state.next && state.next[0]) || null;
      if (held && held !== state.cur.type) {
        var qShift = state.hold ? 0 : 1;
        var hc = candidates(grid, held, b2b, combo, garbage, ctx, spawnPose(grid, held));
        var wantHoldI = (state.cur.type === "I" && state.hold !== "I" && ctx.depth < 4);
        /* 当前块是 I、这次 hold 会把它存起来，且后面还有一块可以用来「换回 I」 */
        var stashILook = (state.cur.type === "I" && held !== "I" &&
                         state.next && state.next[qShift] && ctx.well < 0);
        for (var h0 = 0; h0 < hc.length && h0 < 32; h0++) {
          var h = hc[h0];
          var holdScore = h.score - HOLD_PENALTY + (wantHoldI ? W_HOLD_I : 0);
          var iQuadInfo = null;
          if (stashILook) {
            try{
              var nb2 = nextB2B(b2b, h.lines, h.spin, h.perfect);
              var nc2 = nextCombo(combo, h.lines);
              var ctx2 = ctxOf(h.grid);
              var iCands = candidates(h.grid, "I", nb2, nc2, garbage, ctx2, spawnPose(h.grid, "I"));
              for (var ii = 0; ii < iCands.length; ii++) {
                if (iCands[ii].lines === 4) { iQuadInfo = { cell: iCands[ii].cell }; break; }
              }
            }catch(e){ iQuadInfo = null; }
          }
          /* 只在同一 hold 分支内给「能接 I 四消」的落点加固定奖励，避免把未来一整个
             I 四消的分数直接叠进来导致 hold 分支被过度高估（会掉攻击/堆高）。 */
          if (iQuadInfo) { h.score += W_HOLD_I_QUAD; h.boardScore += W_HOLD_I_QUAD; }
          roots.push({
            plan: ["hold"].concat(h.plan), first: h, qi: qShift, ctx: ctx,
            node: { grid: h.grid, b2b: nextB2B(b2b, h.lines, h.spin, h.perfect), combo: nextCombo(combo, h.lines) },
            score: holdScore + (iQuadInfo ? W_HOLD_I_QUAD : 0),
            iQuad: iQuadInfo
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

  /* ---------------------------------------------------------------- beam 搜索（当前块 + 下 1 块） */
  function beamSearch(state, roots) {
    var depth = DEPTH;
    var beam = BEAM;
    var expand2 = EXPAND2;
    if (depth <= 1) return roots[0];
    var garbage = state.garbage | 0;
    var layer = [];
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      layer.push({ root: r, node: r.node, qi: r.qi, cum: r.first.atk * W_ATK, curBoard: r.first.boardScore });
    }
    for (var d = 1; d < depth; d++) {
      var next = [];
      var limit = layer.length > expand2 ? expand2 : layer.length;
      for (var li = 0; li < limit; li++) {
        var L = layer[li];
        var piece = state.next && state.next[L.qi];
        if (!piece) { next.push(L); continue; }
        var ctx = { stats: boardStats(L.node.grid), well: L.root.ctx.well, depth: 0, mode: L.root.ctx.mode };
        var cands = candidates(L.node.grid, piece, L.node.b2b, L.node.combo, garbage, ctx, spawnPose(L.node.grid, piece));
        next.push(L);
        for (var ci = 0; ci < cands.length && ci < beam; ci++) {
          var c = cands[ci];
          next.push({
            root: L.root, qi: L.qi + 1,
            node: { grid: c.grid, b2b: nextB2B(L.node.b2b, c.lines, c.spin, c.perfect), combo: nextCombo(L.node.combo, c.lines) },
            cum: L.cum + c.atk * W_ATK, curBoard: c.boardScore
          });
        }
      }
      next.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
      layer = next.slice(0, beam);
      if (!layer.length) return roots[0];
    }
    layer.sort(function (a, b) { return (b.cum + b.curBoard) - (a.cum + a.curBoard); });
    return layer[0].root;
  }

  /* ---------------------------------------------------------------- 对战用的「挖掘 beam 搜索」
     移植自挖掘挑战页的 digBotSolveSync（按块数做 beam，目标把洞清到 0）：
       · 状态 = 盘面 + 队列下标 + hold；每层枚举所有 rot/x 硬降落点；
       · 先到 holes===0 即返回（最少块数）；搜不到就返回「最深一层里洞/覆盖最少」的根动作；
       · 预算是确定性的：thinkMs 越大 → depthCap/beam/maxExpands 越大（时间越充足挖得越深）。
     只在对战 BOT 进入 DIG 模式时调用；返回的是「当前块」的可执行动作数组（含 hard）。 */

  /* 从上方硬降：返回落点 y；放不下（顶部被堵）返回 -1。 */
  function dropYAt(grid, type, rot, x) {
    if (x < -3 || x > COLS) return -1;
    if (!fits(grid, type, rot, x, 0)) return -1;
    var y = 0;
    while (fits(grid, type, rot, x, y + 1)) y++;
    return y;
  }

  function digStateScore(st) {
    return st.holes * 1000 + st.cover * 2 + st.maxH * 8 + st.bump * 2;
  }

  function digSearchPlan(state, ctx, thinkMs) {
    var grid0 = state.board;
    var next = (state.next || []).slice(0, 10);
    var b2b0 = !!state.b2b, combo0 = state.combo | 0;
    var maxDepth = Math.max(1, Math.min(8, 1 + Math.floor((thinkMs || DIG_THINK_DEFAULT) / 40)));
    var beamW = Math.max(4, Math.min(24, 4 + Math.floor((thinkMs || DIG_THINK_DEFAULT) / 25)));
    var maxExpands = Math.max(200, Math.min(20000, Math.round((thinkMs || DIG_THINK_DEFAULT) * 20)));
    var expands = 0, solvedPlan = null, bestPlan = null, bestKey = null;

    var bestFirstHoles = -1;
    function consider(g, depth, rootPlan, firstHoles) {
      var st = boardStats(g);
      if (st.holes === 0) { solvedPlan = rootPlan; digLast.firstHoles = firstHoles; return true; }
      var key = st.holes * 1000000 + st.cover * 1000 + st.maxH * 10 + st.bump;
      if (bestKey === null || key < bestKey) { bestKey = key; bestPlan = rootPlan; bestFirstHoles = firstHoles; }
      return false;
    }

    /* ---- 根层：当前块（含 HOLD 分支），必须用 reachSet 保证动作可执行 ---- */
    var roots = [];
    var cur = state.cur;
    var reach = reachSet(grid0, cur.type, cur.rot | 0, cur.x | 0, cur.y);
    for (var i = 0; i < reach.length; i++) {
      var r = reach[i];
      var sim = simPlace(grid0, cur.type, r.rot, r.x, r.y, r.lastRot, r.lastKick);
      var st = boardStats(sim.grid);
      if (st.maxH >= MAX_H) continue;
      roots.push({ grid: sim.grid, q: 0, hold: state.hold || null, plan: r.plan, stats: st, score: digStateScore(st), firstHoles: st.holes });
    }
    if (state.canHold && cur) {
      var held = state.hold || next[0] || null;
      if (held && held !== cur.type) {
        var qHold = state.hold ? 0 : 1;
        for (var rot = 0; rot < 4; rot++) {
          for (var x = 0; x < COLS; x++) {
            var y = dropYAt(grid0, held, rot, x);
            if (y < 0) continue;
            var simH = simPlace(grid0, held, rot, x, y, false, 0);
            var stH = boardStats(simH.grid);
            if (stH.maxH >= MAX_H) continue;
            /* held 的生成姿态做一遍 fitsSpawn 检查（换牌后从标准生成位出来） */
            var sp = spawnPose(grid0, held);
            if (!fits(grid0, held, 0, sp.x, sp.y)) continue;
            var pathH = (function () {
              var rs = reachSet(grid0, held, sp.rot, sp.x, sp.y);
              for (var k = 0; k < rs.length; k++) if (rs[k].rot === rot && rs[k].x === x && rs[k].y === y) return rs[k].plan;
              return null;
            })();
            if (!pathH) continue;
            roots.push({ grid: simH.grid, q: qHold, hold: cur.type, plan: ["hold"].concat(pathH), stats: stH, score: digStateScore(stH), firstHoles: stH.holes });
          }
        }
      }
    }
    if (!roots.length) return null;
    expands += roots.length;
    roots.sort(function (a, b) { return a.score - b.score; });
    var frontier = roots.slice(0, beamW);
    for (var fi = 0; fi < roots.length; fi++) if (consider(roots[fi].grid, 0, roots[fi].plan, roots[fi].firstHoles)) break;

    /* ---- 深层：从队列里依次取块继续挖；按层数/预算 anytime 加深 ---- */
    for (var d = 0; d < maxDepth && !solvedPlan && expands < maxExpands; d++) {
      var layer = [];
      for (var ld = 0; ld < frontier.length && expands < maxExpands; ld++) {
        var F = frontier[ld];
        var piece = next[F.q];
        if (!piece) continue;
        var ysp = spawnPose(F.grid, piece);
        if (!fits(F.grid, piece, ysp.rot, ysp.x, ysp.y)) continue;   /* 顶死 */
        for (var rot2 = 0; rot2 < 4; rot2++) {
          for (var x2 = 0; x2 < COLS; x2++) {
            var y2 = dropYAt(F.grid, piece, rot2, x2);
            if (y2 < 0) continue;
            expands++;
            var sim2 = simPlace(F.grid, piece, rot2, x2, y2, false, 0);
            var st2 = boardStats(sim2.grid);
            if (st2.maxH >= MAX_H) continue;
            var node = { grid: sim2.grid, q: F.q + 1, hold: F.hold, plan: F.plan, stats: st2, score: digStateScore(st2), firstHoles: F.firstHoles };
            if (st2.holes === 0) { solvedPlan = F.plan; break; }
            layer.push(node);
          }
          if (solvedPlan) break;
        }
        if (solvedPlan) break;
      }
      if (solvedPlan) break;
      layer.sort(function (a, b) { return a.score - b.score; });
      /* 逐层记录「最深一层里最好的根计划」：没挖通时也返回当前预算下最好的那一手 */
      for (var bj = 0; bj < layer.length && bj < beamW; bj++) consider(layer[bj].grid, d + 1, layer[bj].plan, layer[bj].firstHoles);
      if (!layer.length) break;
      frontier = layer.slice(0, beamW);
    }
    digLast.used = thinkMs || DIG_THINK_DEFAULT;
    digLast.depth = maxDepth;
    digLast.expands = expands;
    digLast.solved = !!solvedPlan;
    digLast.firstHoles = solvedPlan ? digLast.firstHoles : bestFirstHoles;
    return solvedPlan || bestPlan;
  }

  /* ---------------------------------------------------------------- 兜底：直接落生成列 */
  function fallbackPlan() { return ["hard"]; }

  /* ---------------------------------------------------------------- 对外：I-only 统计
     排除井列，左右两侧分别统计「只有 I 能填」的 1 格宽凹槽（深度 >= 2 才算真债）。
     页面用它把井列和 I-only 债画/显示出来（以前可视化看不到简单 BOT 的井列）。 */
  function iOnlyFromHeights(h, W, minDep) {
    minDep = minDep || 2;
    var left = 0, right = 0, regL = 0, regR = 0, totalReg = 0;
    for (var c = 0; c < COLS; c++) {
      var l = c > 0 ? h[c - 1] : h[c + 1];
      var r = c < COLS - 1 ? h[c + 1] : h[c - 1];
      var d = Math.min(l, r) - h[c];
      if (d < minDep) continue;
      totalReg++;
      if (c === W) continue;
      if (c < W) { left += d; regL++; } else { right += d; regR++; }
    }
    return {
      well: W, left: left, right: right, regL: regL, regR: regR,
      regions: regL + regR, totalRegions: totalReg
    };
  }
  function aiASimpleMeta(state) {
    if (!state || !state.board) return null;
    var ctx = ctxOf(state.board);
    return iOnlyFromHeights(ctx.stats.h, ctx.well, 2);
  }

  /* ---------------------------------------------------------------- 落点预览（实验室可视化用）
     返回当前块 + 后续 count-1 块「按本 BOT 自己的评估」会放的位置：
       · 第 1 块严格按传入的真实计划推演（与 aiASimplePlan 的结果一致）；
       · 后续块用 candidates() 的单步最优（与本 BOT 的候选评估同口径），
         不跑完整 beam，避免预览拖慢规划；
       · 只读 state，不改任何全局/盘面。 */
  function aiASimplePreview(state, count, plan) {
    if (!state || !state.cur || !state.board) return [];
    count = count | 0;
    if (count < 1) count = 1;
    if (count > 4) count = 4;
    var acts = (plan || []).slice();
    if (!acts.length) return [];
    var bd = cloneGrid(state.board);
    var out = [];
    var type = state.cur.type, rot = state.cur.rot | 0, x = state.cur.x | 0, y = state.cur.y;
    var hold = state.hold || null, next = (state.next || []).slice();
    var b2b = !!state.b2b, combo = state.combo | 0, garbage = state.garbage | 0;
    /* 第一块：hold 动作先换牌，再从标准生成位推演计划 */
    if (acts[0] === "hold") {
      var h = hold || next[0];
      if (!h) return [];
      if (!hold) next = next.slice(1);
      type = h;
      rot = 0;
      var sp = spawnPose(bd, h);
      x = sp.x; y = sp.y;
      hold = state.cur.type;
      acts = acts.slice(1);
    }
    if (!acts.length) return [];
    var lastRot = false;
    for (var i = 0; i < acts.length; i++) {
      var a = acts[i];
      if (a === "left" || a === "right") {
        var dx = a === "left" ? -1 : 1;
        if (fits(bd, type, rot, x + dx, y)) x += dx;
      } else if (a === "cw" || a === "ccw") {
        var to = (rot + (a === "cw" ? 1 : 3)) % 4;
        var table = null;
        try { table = kickTable(type)[String(rot) + String(to)]; } catch (e) { table = null; }
        if (!table) table = [[0, 0]];
        for (var k = 0; k < table.length; k++) {
          var off = table[k];
          if (fits(bd, type, to, x + off[0], y + off[1])) {
            x += off[0]; y += off[1]; rot = to; lastRot = true;
            break;
          }
        }
      } else if (a === "soft") {
        if (fits(bd, type, rot, x, y + 1)) y++;
      } else if (a === "hard") {
        while (fits(bd, type, rot, x, y + 1)) y++;
        break;
      }
    }
    out.push({ type: type, rot: rot, x: x, y: y });
    var sim = simPlace(bd, type, rot, x, y, lastRot, 0);
    bd = sim.grid;
    b2b = nextB2B(b2b, sim.lines, sim.spin, sim.perfect);
    combo = nextCombo(combo, sim.lines);

    /* 后续块：本 BOT 单步候选第一名（不跑 beam，预览要轻） */
    for (var n = 1; n < count; n++) {
      var piece = next[0];
      if (!piece) break;
      var ctx = ctxOf(bd);
      var sp2 = spawnPose(bd, piece);
      var cands = candidates(bd, piece, b2b, combo, garbage, ctx, sp2);
      if (!cands.length) break;
      var c = cands[0];
      out.push({ type: piece, rot: c.cell.rot, x: c.cell.x, y: c.cell.y });
      var sim2 = simPlace(bd, piece, c.cell.rot, c.cell.x, c.cell.y, c.lastRot || false, c.lastKick || 0);
      bd = sim2.grid;
      b2b = nextB2B(b2b, sim2.lines, sim2.spin, sim2.perfect);
      combo = nextCombo(combo, sim2.lines);
      next = next.slice(1);
    }
    return out;
  }

  /* ---------------------------------------------------------------- 对外入口 */
  function aiASimplePlan(state) {
    if (!state || !state.cur || !state.board) return fallbackPlan();
    try {
      var roots = rootsOf(state);
      if (!roots.length) return fallbackPlan();
      var best = DEPTH <= 1 ? roots[0] : beamSearch(state, roots);
      if (!best || !best.plan || !best.plan.length) best = roots[0];
      /* 挖掘救援：普通 2 层评估「没能减少洞」时（DIG 模式），再用挖掘 beam 搜索
         找一个能真正挖掉洞的当前块动作；预算越大/层数越深（thinkMs → 确定性展开数/层数）。
         普通评估已经能挖洞时不跑，避免拖慢/拖差正常对局。 */
      try{
        var ctxPlan = ctxOf(state.board);
        if (ctxPlan.mode === "dig" && best && best.first) {
          var curHoles = ctxPlan.stats.holes;
          var bestHoles = (best.first.stats && best.first.stats.holes != null) ? best.first.stats.holes : curHoles;
          var thinkMs = 0;
          try{
            thinkMs = (state.thinkMs != null) ? (state.thinkMs | 0)
              : ((typeof window !== "undefined" && window.__battleBotThinkMs != null) ? (window.__battleBotThinkMs | 0) : DIG_THINK_DEFAULT);
          }catch(e){ thinkMs = DIG_THINK_DEFAULT; }
          /* 只在普通 2 层评估连「减少一个洞」都做不到时，才调用挖掘搜索；
             这样正常对局的选择不变（避免为了挖洞牺牲攻击/堆高），只在卡死局面启用。 */
          /* 「卡死才挖」：正常评估能消行 / 能减洞时一律走正常路径（攻击优先）；
             只有「高堆（maxH≥16 或 cover≥10）+ 这一手消不到行 + 也减不了洞」才用挖掘救援。
             实测放开条件会牺牲攻击/存活（vs CC 0.4008→0.3577），所以默认只救急。 */
          var stuck = (ctxPlan.stats.maxH >= 16 || ctxPlan.stats.cover >= 10) &&
                      (!best.first.lines || best.first.lines <= 0);
          var hasGarbage = (state.garbage | 0) > 0 || gridHasGarbage(state.board);
          if (DIG_RESCUE_GARBAGE_ONLY && !hasGarbage) {
            /* 无垃圾压力：不做挖掘救援（自造洞交给普通 DIG 评估，避免越挖越高） */
          } else if (thinkMs > 0 && stuck && bestHoles >= curHoles) {
            var digP = digSearchPlan(state, ctxPlan, thinkMs);
            if (digP && digP.length) {
              try{ window.__lastDigInfo = { depth: digLast.depth, expands: digLast.expands, solved: digLast.solved, thinkMs: digLast.used, firstHoles: digLast.firstHoles, curHoles: curHoles, bestHoles: bestHoles }; }catch(e){}
              /* 只有确实比普通评估少洞（或直接挖到 0）才改用它 */
              if (digLast.solved || (digLast.firstHoles >= 0 && digLast.firstHoles < bestHoles)) return digP;
            }
          }
        }
      }catch(e){}
      /* 调试（window.__aiSimpleDebug=1 时记录最近 200 次规划，供浏览器探针核对执行） */
      try {
        if (typeof window !== "undefined" && window.__aiSimpleDebug) {
          var h = window.__aiPlanHist || (window.__aiPlanHist = []);
          var fc = best.first && best.first.cell ? best.first.cell : null;
          h.push({
            type: state.cur.type, pose: [state.cur.rot, state.cur.x, state.cur.y],
            hold: state.hold, canHold: state.canHold, pieces: state.pieces | 0,
            vs: state.vs, hs: boardStats(state.board).h, holes: boardStats(state.board).holes,
            plan: best.plan.slice(0, 16), planLen: best.plan.length,
            cell: fc ? { rot: fc.rot, x: fc.x, y: fc.y } : null,
            lines: best.first ? best.first.lines : 0, atk: best.first ? best.first.atk : 0,
            spin: (best.first && best.first.spin && best.first.spin.spin) ? (best.first.spin.mini ? "mini" : "ts") : "",
            well: ctxOf(state.board).well
          });
          if (h.length > 200) h.shift();
        }
      } catch (e) {}
      return best.plan;
    } catch (e) {
      try { console.log("[aiASimplePlan] " + ((e && e.stack) || e)); } catch (e2) {}
      return fallbackPlan();
    }
  }

  try { window.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { globalThis.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { window.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { globalThis.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { window.aiASimplePreview = aiASimplePreview; } catch (e) {}
  try { globalThis.aiASimplePreview = aiASimplePreview; } catch (e) {}
})();

/* ====================== 简单规划器源码结束 ====================== */

  var fn = (typeof aiASimplePlan === "function") ? aiASimplePlan
         : ((typeof window !== "undefined" && window.aiASimplePlan) || (typeof globalThis !== "undefined" && globalThis.aiASimplePlan) || null);
  if(typeof fn !== "function") throw new Error("简单规划器源码没有导出 aiASimplePlan");
  var plan = [];
  MatchBot.install({
    name: "AI-A（简单一井四消）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length){
        try{ plan = fn(state) || ["hard"]; }
        catch(e){ try{ console.warn("[AI-A 简单] 规划异常，硬降兜底", e); }catch(_){} plan = ["hard"]; }
      }
      return plan.shift() || null;
    }
  });
})();
