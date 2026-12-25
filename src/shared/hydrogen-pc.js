/* ============================================================================
   Hydrogen-TSpin（Gemini 4 Hydrogen 独立实现 · 位棋盘版 v9）
   ----------------------------------------------------------------------------
   只导出 window.aiHydrogenPlan；页面「对手 AI」里选 Hydrogen-TSpin 时使用。
   与 DeepSeek-Quad 并存，互不影响。

   实现要点（v8 -> v9）：
     · 40 行 × 10 位的整行位掩码棋盘，落点/消行/抬升全用位运算
     · 深度 6（覆盖完整 cur + next[0..4] + hold）、渐缩 beam [24,20,18,16,14,12]、根保留 32
     · 物理垃圾行压入（liftGridPhys）+ 2D 4 行就绪区评估 + 低堆 TSD 空腔识别
     · [v9] 修复深洞被浅洞遮蔽（firstHoleD shadowing）导致高垃圾盘面误造洞的失真：
       改以最深洞覆盖 depth 为准并在饱和(>8)时兼顾浅洞，消除造新洞减罚的假正分
     · [v9] 多垃圾/高堆优先处理最上方垃圾行与洞：高垃圾高压（garbRows>=6&effMaxH>=14
       或 garbRows>=3&effMaxH>=15）时移除 topGBand>=2 限制、提高盖洞惩罚与消垃圾权重
       并抑制未开洞时盲目攒边井，同时豁免已开放最上方垃圾井的次级深坑误罚
   ----------------------------------------------------------------------------
   实测（v9）：
     · 多层/单层混合垃圾强挖 5 场景：全部 20/20 清空（v8 为 0~4/20）
     · 16 seeds × 400 块（三批 20261205 / 987654321 / 555555）：全 400/400 零死亡，攻/块 0.738 / 0.711 / 0.733
     · 对战 Cold Clear（minNodes=2000，同序列+独立序列共 48 局）：45 胜 0 负 3 平（零败场）
     · 加压（每 8 块 6 行、800 块）：800.0 / 0 死 / 攻块 0.673；极限加压（每 6 块 6 行、400 块）：335.9 / 3 死
   ============================================================================ */
/* ============================================================================
   Quad-H2B v9 (Bitboard Unified Search & Evaluation Planner)
   ES5 IIFE, no external dependencies, zero allocation inner loop.
   ============================================================================ */
(function () {
  "use strict";

  var TOT_R = typeof TOT !== "undefined" ? TOT : 40;
  var COLS_C = typeof COLS !== "undefined" ? COLS : 10;
  var BUF_R = typeof BUF !== "undefined" ? BUF : 20;
  var SPAWN_U = typeof SPAWN_UP !== "undefined" ? SPAWN_UP : 2;
  var FULL_ROW = (1 << COLS_C) - 1;

  var P_NAMES = ["I", "J", "L", "O", "S", "T", "Z"];
  var P_INDEX = { I: 0, J: 1, L: 2, O: 3, S: 4, T: 5, Z: 6 };
  var T_IDX = 5;
  var O_IDX = 3;
  var UNIQUE_ROTS = [
    [0, 1],       /* I */
    [0, 1, 2, 3], /* J */
    [0, 1, 2, 3], /* L */
    [0],          /* O */
    [0, 1],       /* S */
    [0, 1, 2, 3], /* T */
    [0, 1]        /* Z */
  ];
  var WELL_BON = [12, -10, 4, 16, 10, 12, 18, 6, -10, 14];

  /* Search parameters */
  var SEARCH_DEPTH = 6;
  var BEAM_BY_D = [24, 20, 18, 16, 14, 12];
  var BEAM_WIDTH = 18;
  var ROOT_KEEP = 32;
  var CLUTCH_PEN = 180;
  var DYN_THREAT = 0;
  var DYN_OPP_PRESS = 0;

  /* PC Solver & Parity config (0 = parity only, 1 = PC-first, 2 = PC-balanced) */
  var PC_MODE = 1;
  var PC_MAX_NODES = 380;
  var PC_MAX_MS = 12;
  var PC_MAX_K = 5;
  var PC_MAX_H = 4;
  var PC_PARITY_DIAG_W = 4.0;
  var PC_PARITY_COL_W = 2.0;
  var MASK_EVEN = 0x155; /* cols 0,2,4,6,8 */
  var MASK_ODD = 0x2AA;  /* cols 1,3,5,7,9 */
  var COL_PAR_CAP = [4, 2, 2, 0, 0, 2, 0]; /* max |evenCol-oddCol| per piece: I,J,L,O,S,T,Z */
  var PC_VIS = new Array(60);
  var PC_Q = new Array(60);
  var PC_STAMP = 1;
  for (var pvi = 0; pvi < 60; pvi++) PC_VIS[pvi] = 0;

  /* Evaluation weights (1 attack line = 100) */
  var W_ATK = 100;
  var W_B2B = 115;
  var W_COMBO = 34;
  var W_HOLD_I = 80;
  var W_HOLD_T = 32;
  var W_HOLE = 32;
  var W_COVER_TOP = 10;
  var W_COVER_SQ = 3.5;
  var W_HOLE_ROW = 14;
  var W_ROW_TRANS = 3.5;
  var W_COL_TRANS = 6;
  var W_BUMP = 6;
  var W_BUMP_SQ = 1.5;
  var W_SEC_PIT = 16;
  var W_READY = 24;
  var W_AVG_H = 2.5;
  var W_GARB_ROW = 6;
  var HOLE_WELL_BON = 14;

  /* Precomputed bitboard popcount for 11-bit row transitions & lowest-bit lookup */
  var POP11 = new Array(2048);
  var LOWB10 = new Array(1024);
  (function () {
    for (var i = 0; i < 2048; i++) {
      var x = i, c = 0;
      while (x) { c += x & 1; x >>= 1; }
      POP11[i] = c;
    }
    LOWB10[0] = -1;
    for (var j = 1; j < 1024; j++) {
      LOWB10[j] = (j & 1) ? 0 : (LOWB10[j >> 1] + 1);
    }
  })();

  /* Precomputed piece geometry & kicks */
  var GEO = new Array(7);
  var KICKS = new Array(7);
  var KICKS_180 = new Array(4);
  var GEO_READY = false;

  function initGeo() {
    if (GEO_READY) return;
    var k180Src = typeof KICK_180 !== "undefined" ? KICK_180 : null;
    for (var r180 = 0; r180 < 4; r180++) {
      var kKey = String(r180) + String((r180 + 2) & 3);
      KICKS_180[r180] = (k180Src && k180Src[kKey]) ? k180Src[kKey] : [[0, 0]];
    }
    for (var ti = 0; ti < 7; ti++) {
      var name = P_NAMES[ti];
      var rots = new Array(4);
      for (var r = 0; r < 4; r++) {
        var st = SHAPES[name][r];
        var cells = st.cells;
        var minC = 99, maxC = -99, minR = 99, maxR = -99;
        var drs = [], dcs = [];
        for (var i = 0; i < cells.length; i++) {
          var cr = cells[i][0], cc = cells[i][1];
          drs.push(cr); dcs.push(cc);
          if (cc < minC) minC = cc;
          if (cc > maxC) maxC = cc;
          if (cr < minR) minR = cr;
          if (cr > maxR) maxR = cr;
        }
        var rowMap = {};
        var uDr = [], uMask = [];
        for (var j = 0; j < drs.length; j++) {
          var dr = drs[j], relC = dcs[j] - minC;
          if (rowMap[dr] === undefined) {
            rowMap[dr] = uDr.length;
            uDr.push(dr);
            uMask.push(1 << relC);
          } else {
            uMask[rowMap[dr]] |= (1 << relC);
          }
        }
        rots[r] = {
          drs: drs, dcs: dcs,
          minC: minC, maxC: maxC, minR: minR, maxR: maxR,
          maxAX: COLS_C - 1 - (maxC - minC),
          uDr: uDr, uMask: uMask, uLen: uDr.length
        };
      }
      GEO[ti] = rots;

      var kt = kickTable(name);
      var kArr = new Array(4);
      for (var from = 0; from < 4; from++) {
        var cwTo = (from + 1) & 3;
        var ccwTo = (from + 3) & 3;
        kArr[from] = [
          kt[String(from) + String(cwTo)] || [[0, 0]],
          kt[String(from) + String(ccwTo)] || [[0, 0]]
        ];
      }
      KICKS[ti] = kArr;
    }
    GEO_READY = true;
  }

  /* Reusable BFS buffers (zero allocation in BFS) */
  var SEEN_SIZE = 65536;
  var SEEN_BUF = new Array(SEEN_SIZE);
  for (var si = 0; si < SEEN_SIZE; si++) SEEN_BUF[si] = 0;
  var BFS_STAMP = 1;
  var Q_MAX = 4096;
  var Q_ROT = new Array(Q_MAX);
  var Q_X = new Array(Q_MAX);
  var Q_Y = new Array(Q_MAX);
  var Q_PAR = new Array(Q_MAX);
  var Q_ACT = new Array(Q_MAX);
  var Q_LROT = new Array(Q_MAX);
  var Q_LKICK = new Array(Q_MAX);

  function nextStamp() {
    BFS_STAMP++;
    if (BFS_STAMP >= 1000000000) {
      for (var i = 0; i < SEEN_SIZE; i++) SEEN_BUF[i] = 0;
      BFS_STAMP = 1;
    }
    return BFS_STAMP;
  }

  /* Convert board[40][10] to 40-int bitboard + garbage-cell bitboard */
  function toBitboard(board) {
    var g = new Array(TOT_R);
    for (var r = 0; r < TOT_R; r++) {
      var row = board[r];
      var m = 0;
      for (var c = 0; c < COLS_C; c++) {
        if (row[c]) m |= (1 << c);
      }
      g[r] = m;
    }
    return g;
  }

  function toGarbboard(board) {
    var gb = new Array(TOT_R);
    for (var r = 0; r < TOT_R; r++) {
      var row = board[r];
      var m = 0;
      for (var c = 0; c < COLS_C; c++) {
        var cell = row[c];
        if (cell === "G" || (cell && cell.t === "G")) m |= (1 << c);
      }
      gb[r] = m;
    }
    return gb;
  }

  /* Physically lift board & garbage mask by eat rows when eating a garbage wave */
  function liftGridPhys(g, gb, eat) {
    if (eat <= 0) return { dead: false, grid: g, garb: gb };
    if (eat >= TOT_R) return { dead: true, grid: g, garb: gb };
    for (var r = 0; r < eat; r++) {
      if (g[r]) return { dead: true, grid: g, garb: gb };
    }
    var lg = new Array(TOT_R);
    var lgb = new Array(TOT_R);
    for (var r2 = 0; r2 < TOT_R - eat; r2++) {
      lg[r2] = g[r2 + eat];
      lgb[r2] = gb[r2 + eat];
    }
    for (var r3 = TOT_R - eat; r3 < TOT_R; r3++) {
      lg[r3] = FULL_ROW;
      lgb[r3] = FULL_ROW;
    }
    return { dead: false, grid: lg, garb: lgb };
  }

  function minOccupiedRow(g) {
    for (var r = 0; r < TOT_R; r++) {
      if (g[r]) return r;
    }
    return TOT_R;
  }

  function fitsBit(g, ti, rot, x, y) {
    var gd = GEO[ti][rot];
    var ax = x + gd.minC;
    if (ax < 0 || ax > gd.maxAX) return false;
    if (y + gd.maxR >= TOT_R) return false;
    var uDr = gd.uDr, uMask = gd.uMask, len = gd.uLen;
    for (var i = 0; i < len; i++) {
      var rr = y + uDr[i];
      if (rr >= 0 && (g[rr] & (uMask[i] << ax))) return false;
    }
    return true;
  }

  function spawnPoseBit(g, ti, allowClutch) {
    var x0 = (ti === O_IDX) ? 4 : 3;
    var gd = GEO[ti][0];
    for (var up = 0; up <= SPAWN_U; up++) {
      var y0 = BUF_R - up;
      if (y0 + gd.maxR < TOT_R && y0 + gd.minR >= 0 && fitsBit(g, ti, 0, x0, y0)) {
        return { rot: 0, x: x0, y: y0, ok: true, clutch: false };
      }
    }
    if (allowClutch) {
      for (var yc = BUF_R - SPAWN_U - 1; yc >= 0; yc--) {
        if (yc + gd.maxR < TOT_R && yc + gd.minR >= 0 && fitsBit(g, ti, 0, x0, yc)) {
          return { rot: 0, x: x0, y: yc, ok: true, clutch: true };
        }
      }
    }
    return { rot: 0, x: x0, y: BUF_R, ok: false, clutch: false };
  }

  function canSpawnBit(g, ti, allowClutch) {
    if (ti < 0) return 1;
    var x0 = (ti === O_IDX) ? 4 : 3;
    var gd = GEO[ti][0];
    for (var up = 0; up <= SPAWN_U; up++) {
      var y = BUF_R - up;
      if (y + gd.maxR < TOT_R && y + gd.minR >= 0 && fitsBit(g, ti, 0, x0, y)) return 1;
    }
    if (allowClutch) {
      for (var yc = BUF_R - SPAWN_U - 1; yc >= 0; yc--) {
        if (yc + gd.maxR < TOT_R && yc + gd.minR >= 0 && fitsBit(g, ti, 0, x0, yc)) return 2;
      }
    }
    return 0;
  }

  function detectSpinBit(g, ti, rot, x, y, lastRot, lastKick) {
    if (ti !== T_IDX || !lastRot) return 0; /* 0 = none, 1 = full, 2 = mini */
    var cr = y + 1, cc = x + 1;
    var c0 = (cc - 1 < 0 || cr - 1 >= TOT_R) ? 1 : (cr - 1 < 0 ? 0 : ((g[cr - 1] >> (cc - 1)) & 1));
    var c1 = (cc + 1 >= COLS_C || cr - 1 >= TOT_R) ? 1 : (cr - 1 < 0 ? 0 : ((g[cr - 1] >> (cc + 1)) & 1));
    var c2 = (cc - 1 < 0 || cr + 1 >= TOT_R) ? 1 : (cr + 1 < 0 ? 0 : ((g[cr + 1] >> (cc - 1)) & 1));
    var c3 = (cc + 1 >= COLS_C || cr + 1 >= TOT_R) ? 1 : (cr + 1 < 0 ? 0 : ((g[cr + 1] >> (cc + 1)) & 1));
    if (c0 + c1 + c2 + c3 < 3) return 0;
    var frontBoth;
    if (rot === 0) frontBoth = c0 && c1;
    else if (rot === 1) frontBoth = c1 && c3;
    else if (rot === 2) frontBoth = c2 && c3;
    else frontBoth = c0 && c2;
    return (lastKick === 4 || frontBoth) ? 1 : 2;
  }

  function simPlaceBit(g, ti, rot, x, y, spinCode) {
    var ng = g.slice();
    var gd = GEO[ti][rot];
    var ax = x + gd.minC;
    var uDr = gd.uDr, uMask = gd.uMask, len = gd.uLen;
    var lines = 0;
    for (var i = 0; i < len; i++) {
      var rr = y + uDr[i];
      if (rr >= 0 && rr < TOT_R) {
        ng[rr] |= (uMask[i] << ax);
        if (ng[rr] === FULL_ROW) lines++;
      }
    }
    var perfect = false;
    if (lines > 0) {
      var w = TOT_R - 1;
      var anyLeft = 0;
      for (var r = TOT_R - 1; r >= 0; r--) {
        if (ng[r] === FULL_ROW) continue;
        var val = ng[r];
        ng[w--] = val;
        anyLeft |= val;
      }
      while (w >= 0) ng[w--] = 0;
      perfect = (anyLeft === 0);
    }
    return { grid: ng, lines: lines, spinCode: spinCode, perfect: perfect };
  }

  function simGarbAfter(gOrig, gbOrig, ti, rot, x, y, lines) {
    if (lines <= 0) return gbOrig;
    var gd = GEO[ti][rot];
    var ax = x + gd.minC;
    var uDr = gd.uDr, uMask = gd.uMask, len = gd.uLen;
    var fullMap = {};
    for (var i = 0; i < len; i++) {
      var rr = y + uDr[i];
      if (rr >= 0 && rr < TOT_R && ((gOrig[rr] | (uMask[i] << ax)) === FULL_ROW)) {
        fullMap[rr] = 1;
      }
    }
    var ngb = new Array(TOT_R);
    var w = TOT_R - 1;
    for (var r = TOT_R - 1; r >= 0; r--) {
      if (fullMap[r]) continue;
      ngb[w--] = gbOrig[r];
    }
    while (w >= 0) ngb[w--] = 0;
    return ngb;
  }

  var SPIN_NONE = { spin: false, mini: false };
  var SPIN_FULL = { spin: true, mini: false };
  var SPIN_MINI = { spin: true, mini: true };

  function attackOfBit(b2b, combo, lines, spinCode, perfect) {
    if (lines <= 0) return 0;
    var sp = spinCode === 1 ? SPIN_FULL : (spinCode === 2 ? SPIN_MINI : SPIN_NONE);
    var hard = lines >= 4 || spinCode > 0 || perfect;
    var isB2B = !!b2b && hard;
    var extra = sfxComboAttack((combo | 0) + 1);
    return attackLines(lines, sp, isB2B, perfect, extra);
  }

  /* Root BFS: finds all reachable resting poses + shortest action plans */
  function reachSetBit(g, ti, startRot, startX, startY) {
    if (!fitsBit(g, ti, startRot, startX, startY)) return [];
    var stamp = nextStamp();
    var isT = (ti === T_IDX);
    var isO = (ti === O_IDX);
    var kicks = KICKS[ti];

    var qHead = 0, qTail = 0;
    Q_ROT[qTail] = startRot; Q_X[qTail] = startX; Q_Y[qTail] = startY;
    Q_PAR[qTail] = -1; Q_ACT[qTail] = null; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
    qTail++;
    var sy0 = startY + 4;
    if (sy0 >= 0 && sy0 < 64) {
      var k0 = startRot | ((startX + 4) << 2) | (sy0 << 6);
      SEEN_BUF[k0] = stamp;
    }

    var dropMap = {};
    var spinMap = {};

    function buildPath(idx, stripSoft, tailHard) {
      var arr = [];
      var cur = idx;
      var skipping = stripSoft;
      var softs = 0;
      while (cur > 0) {
        var a = Q_ACT[cur];
        cur = Q_PAR[cur];
        if (skipping && a === "soft") continue;
        skipping = false;
        if (a === "soft") softs++;
        arr.push(a);
      }
      arr.reverse();
      if (tailHard) arr.push("hard");
      return { plan: arr, softs: softs };
    }

    while (qHead < qTail && qTail < 3200) {
      var idx = qHead++;
      var rot = Q_ROT[idx], x = Q_X[idx], y = Q_Y[idx];
      var lrot = Q_LROT[idx], lkick = Q_LKICK[idx];

      var gy = y;
      while (fitsBit(g, ti, rot, x, gy + 1)) gy++;

      var dBuilt = buildPath(idx, true, true);
      var dPlan = dBuilt.plan;
      var dKey = (rot << 12) | ((x + 4) << 6) | ((gy + 4) & 63);
      var prevD = dropMap[dKey];
      if (!prevD || prevD.plan.length > dPlan.length) {
        dropMap[dKey] = { rot: rot, x: x, y: gy, plan: dPlan, softs: dBuilt.softs, spinCode: 0, dropKey: dKey };
      }

      if (isT && gy === y && lrot) {
        var sc = detectSpinBit(g, ti, rot, x, y, true, lkick);
        if (sc > 0) {
          var sBuilt = buildPath(idx, false, true);
          var sPlan = sBuilt.plan;
          var sKey = (rot << 13) | ((x + 4) << 7) | (((y + 4) & 63) << 1) | (sc - 1);
          var prevS = spinMap[sKey];
          if (!prevS || prevS.plan.length > sPlan.length) {
            spinMap[sKey] = {
              rot: rot, x: x, y: y, plan: sPlan, softs: sBuilt.softs, spinCode: sc,
              dropKey: (rot << 12) | ((x + 4) << 6) | ((y + 4) & 63)
            };
          }
        }
      }

      if (qTail + 6 >= Q_MAX) continue;

      if (fitsBit(g, ti, rot, x - 1, y)) {
        var yl = y + 4;
        if (yl >= 0 && yl < 64) {
          var kl = rot | ((x + 3) << 2) | (yl << 6);
          if (SEEN_BUF[kl] !== stamp) {
            SEEN_BUF[kl] = stamp;
            Q_ROT[qTail] = rot; Q_X[qTail] = x - 1; Q_Y[qTail] = y;
            Q_PAR[qTail] = idx; Q_ACT[qTail] = "left"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
            qTail++;
          }
        }
      }
      if (fitsBit(g, ti, rot, x + 1, y)) {
        var yr = y + 4;
        if (yr >= 0 && yr < 64) {
          var kr = rot | ((x + 5) << 2) | (yr << 6);
          if (SEEN_BUF[kr] !== stamp) {
            SEEN_BUF[kr] = stamp;
            Q_ROT[qTail] = rot; Q_X[qTail] = x + 1; Q_Y[qTail] = y;
            Q_PAR[qTail] = idx; Q_ACT[qTail] = "right"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
            qTail++;
          }
        }
      }
      if (!isO) {
        var toCW = (rot + 1) & 3;
        var tabCW = kicks[rot][0];
        for (var i = 0; i < tabCW.length; i++) {
          var nx1 = x + tabCW[i][0], ny1 = y + tabCW[i][1];
          if (fitsBit(g, ti, toCW, nx1, ny1)) {
            var ycw = ny1 + 4;
            if (ycw >= 0 && ycw < 64) {
              var kcw = isT
                ? (toCW | ((nx1 + 4) << 2) | (ycw << 6) | (1 << 12) | (i << 13))
                : (toCW | ((nx1 + 4) << 2) | (ycw << 6));
              if (SEEN_BUF[kcw] !== stamp) {
                SEEN_BUF[kcw] = stamp;
                Q_ROT[qTail] = toCW; Q_X[qTail] = nx1; Q_Y[qTail] = ny1;
                Q_PAR[qTail] = idx; Q_ACT[qTail] = "cw"; Q_LROT[qTail] = isT ? 1 : 0; Q_LKICK[qTail] = i;
                qTail++;
              }
            }
            break;
          }
        }
        var toCCW = (rot + 3) & 3;
        var tabCCW = kicks[rot][1];
        for (var j = 0; j < tabCCW.length; j++) {
          var nx2 = x + tabCCW[j][0], ny2 = y + tabCCW[j][1];
          if (fitsBit(g, ti, toCCW, nx2, ny2)) {
            var yccw = ny2 + 4;
            if (yccw >= 0 && yccw < 64) {
              var kccw = isT
                ? (toCCW | ((nx2 + 4) << 2) | (yccw << 6) | (1 << 12) | (j << 13))
                : (toCCW | ((nx2 + 4) << 2) | (yccw << 6));
              if (SEEN_BUF[kccw] !== stamp) {
                SEEN_BUF[kccw] = stamp;
                Q_ROT[qTail] = toCCW; Q_X[qTail] = nx2; Q_Y[qTail] = ny2;
                Q_PAR[qTail] = idx; Q_ACT[qTail] = "ccw"; Q_LROT[qTail] = isT ? 1 : 0; Q_LKICK[qTail] = j;
                qTail++;
              }
            }
            break;
          }
        }
        var to180 = (rot + 2) & 3;
        var tab180 = KICKS_180[rot];
        for (var k = 0; k < tab180.length; k++) {
          var nx3 = x + tab180[k][0], ny3 = y + tab180[k][1];
          if (fitsBit(g, ti, to180, nx3, ny3)) {
            var y180 = ny3 + 4;
            if (y180 >= 0 && y180 < 64) {
              var k180 = isT
                ? (to180 | ((nx3 + 4) << 2) | (y180 << 6) | (1 << 12))
                : (to180 | ((nx3 + 4) << 2) | (y180 << 6));
              if (SEEN_BUF[k180] !== stamp) {
                SEEN_BUF[k180] = stamp;
                Q_ROT[qTail] = to180; Q_X[qTail] = nx3; Q_Y[qTail] = ny3;
                Q_PAR[qTail] = idx; Q_ACT[qTail] = "180"; Q_LROT[qTail] = isT ? 1 : 0; Q_LKICK[qTail] = 0;
                qTail++;
              }
            }
            break;
          }
        }
      }
      if (fitsBit(g, ti, rot, x, y + 1)) {
        var ys = y + 5;
        if (ys >= 0 && ys < 64) {
          var ks = rot | ((x + 4) << 2) | (ys << 6);
          if (SEEN_BUF[ks] !== stamp) {
            SEEN_BUF[ks] = stamp;
            Q_ROT[qTail] = rot; Q_X[qTail] = x; Q_Y[qTail] = y + 1;
            Q_PAR[qTail] = idx; Q_ACT[qTail] = "soft"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
            qTail++;
          }
        }
      }
    }

    var out = [];
    for (var dk in dropMap) out.push(dropMap[dk]);
    for (var sk in spinMap) {
      var sm = spinMap[sk];
      sm.hasDrop = !!dropMap[sm.dropKey];
      out.push(sm);
    }
    return out;
  }

  /* Deep placement generator (runs on already-lifted physical grid) */
  function deepPlacementsBit(g, ti, allowClutch) {
    var out = [];
    var minOcc = minOccupiedRow(g);

    /* High terrain (effective stack height >= 18): true reachable BFS from spawnPoseBit */
    if (minOcc <= BUF_R + 2) {
      var spH = spawnPoseBit(g, ti, allowClutch);
      if (!spH.ok) return out;
      var stampH = nextStamp();
      var qHeadH = 0, qTailH = 0;
      var isTH = (ti === T_IDX);
      var isOH = (ti === O_IDX);
      var kicksH = KICKS[ti];
      Q_ROT[qTailH] = spH.rot; Q_X[qTailH] = spH.x; Q_Y[qTailH] = spH.y;
      Q_LROT[qTailH] = 0; Q_LKICK[qTailH] = 0;
      qTailH++;
      var yh0 = spH.y + 4;
      if (yh0 >= 0 && yh0 < 64) SEEN_BUF[spH.rot | ((spH.x + 4) << 2) | (yh0 << 6)] = stampH;

      var dropSeenH = {};
      var spinSeenH = {};
      var qLimH = isTH ? 1500 : 1200;
      while (qHeadH < qTailH && qTailH < qLimH) {
        var idxH = qHeadH++;
        var rH = Q_ROT[idxH], xH = Q_X[idxH], yH = Q_Y[idxH];
        var lrH = Q_LROT[idxH], lkH = Q_LKICK[idxH];
        var gyH = yH;
        while (fitsBit(g, ti, rH, xH, gyH + 1)) gyH++;
        var uRotH = isOH ? 0 : ((ti === 0 || ti === 4 || ti === 6) ? (rH & 1) : rH);
        var dkH = (uRotH << 12) | ((xH + 4) << 6) | ((gyH + 4) & 63);
        if (!dropSeenH[dkH]) {
          dropSeenH[dkH] = 1;
          out.push({ rot: rH, x: xH, y: gyH, spinCode: 0 });
        }
        if (isTH && gyH === yH && lrH) {
          var scH = detectSpinBit(g, T_IDX, rH, xH, yH, true, lkH);
          if (scH > 0) {
            var skH = (rH << 12) | ((xH + 4) << 6) | ((yH + 4) & 63);
            if (!spinSeenH[skH] || scH < spinSeenH[skH].spinCode) {
              spinSeenH[skH] = { rot: rH, x: xH, y: yH, spinCode: scH };
            }
          }
        }
        if (qTailH + 6 >= Q_MAX) continue;
        if (fitsBit(g, ti, rH, xH - 1, yH)) {
          var yhl = yH + 4;
          if (yhl >= 0 && yhl < 64) {
            var klH = rH | ((xH + 3) << 2) | (yhl << 6);
            if (SEEN_BUF[klH] !== stampH) {
              SEEN_BUF[klH] = stampH;
              Q_ROT[qTailH] = rH; Q_X[qTailH] = xH - 1; Q_Y[qTailH] = yH; Q_LROT[qTailH] = 0; Q_LKICK[qTailH] = 0; qTailH++;
            }
          }
        }
        if (fitsBit(g, ti, rH, xH + 1, yH)) {
          var yhr = yH + 4;
          if (yhr >= 0 && yhr < 64) {
            var krH = rH | ((xH + 5) << 2) | (yhr << 6);
            if (SEEN_BUF[krH] !== stampH) {
              SEEN_BUF[krH] = stampH;
              Q_ROT[qTailH] = rH; Q_X[qTailH] = xH + 1; Q_Y[qTailH] = yH; Q_LROT[qTailH] = 0; Q_LKICK[qTailH] = 0; qTailH++;
            }
          }
        }
        if (!isOH) {
          var toCWH = (rH + 1) & 3, tabCWH = kicksH[rH][0];
          for (var icH = 0; icH < tabCWH.length; icH++) {
            var nx1H = xH + tabCWH[icH][0], ny1H = yH + tabCWH[icH][1];
            if (fitsBit(g, ti, toCWH, nx1H, ny1H)) {
              var yhcw = ny1H + 4;
              if (yhcw >= 0 && yhcw < 64) {
                var kcwH = isTH
                  ? (toCWH | ((nx1H + 4) << 2) | (yhcw << 6) | (1 << 12) | (icH << 13))
                  : (toCWH | ((nx1H + 4) << 2) | (yhcw << 6));
                if (SEEN_BUF[kcwH] !== stampH) {
                  SEEN_BUF[kcwH] = stampH;
                  Q_ROT[qTailH] = toCWH; Q_X[qTailH] = nx1H; Q_Y[qTailH] = ny1H; Q_LROT[qTailH] = isTH ? 1 : 0; Q_LKICK[qTailH] = icH; qTailH++;
                }
              }
              break;
            }
          }
          var toCCWH = (rH + 3) & 3, tabCCWH = kicksH[rH][1];
          for (var jcH = 0; jcH < tabCCWH.length; jcH++) {
            var nx2H = xH + tabCCWH[jcH][0], ny2H = yH + tabCCWH[jcH][1];
            if (fitsBit(g, ti, toCCWH, nx2H, ny2H)) {
              var yhccw = ny2H + 4;
              if (yhccw >= 0 && yhccw < 64) {
                var kccwH = isTH
                  ? (toCCWH | ((nx2H + 4) << 2) | (yhccw << 6) | (1 << 12) | (jcH << 13))
                  : (toCCWH | ((nx2H + 4) << 2) | (yhccw << 6));
                if (SEEN_BUF[kccwH] !== stampH) {
                  SEEN_BUF[kccwH] = stampH;
                  Q_ROT[qTailH] = toCCWH; Q_X[qTailH] = nx2H; Q_Y[qTailH] = ny2H; Q_LROT[qTailH] = isTH ? 1 : 0; Q_LKICK[qTailH] = jcH; qTailH++;
                }
              }
              break;
            }
          }
        }
        if (fitsBit(g, ti, rH, xH, yH + 1)) {
          var yhs = yH + 5;
          if (yhs >= 0 && yhs < 64) {
            var ksH = rH | ((xH + 4) << 2) | (yhs << 6);
            if (SEEN_BUF[ksH] !== stampH) {
              SEEN_BUF[ksH] = stampH;
              Q_ROT[qTailH] = rH; Q_X[qTailH] = xH; Q_Y[qTailH] = yH + 1; Q_LROT[qTailH] = 0; Q_LKICK[qTailH] = 0; qTailH++;
            }
          }
        }
      }
      for (var skH2 in spinSeenH) out.push(spinSeenH[skH2]);
      return out;
    }

    var uRots = UNIQUE_ROTS[ti];
    var yStart = minOcc - 4;
    if (yStart > BUF_R) yStart = BUF_R;
    if (yStart < 0) yStart = 0;

    for (var ri = 0; ri < uRots.length; ri++) {
      var rot = uRots[ri];
      var gd = GEO[ti][rot];
      for (var ax = 0; ax <= gd.maxAX; ax++) {
        var x = ax - gd.minC;
        if (!fitsBit(g, ti, rot, x, yStart)) continue;
        var gy = yStart;
        while (fitsBit(g, ti, rot, x, gy + 1)) gy++;
        out.push({ rot: rot, x: x, y: gy, spinCode: 0 });
        if (ti !== O_IDX && ti !== T_IDX) {
          for (var tx = -1; tx <= 1; tx += 2) {
            if (fitsBit(g, ti, rot, x + tx, gy) && !fitsBit(g, ti, rot, x + tx, gy - 1)) {
              var ty = gy;
              while (fitsBit(g, ti, rot, x + tx, ty + 1)) ty++;
              out.push({ rot: rot, x: x + tx, y: ty, spinCode: 0 });
            }
          }
        }
      }
    }

    if (ti === T_IDX) {
      var stamp = nextStamp();
      var qHead = 0, qTail = 0;
      var kicks = KICKS[T_IDX];
      if (minOcc > BUF_R + 4) {
        var safeY = minOcc - 4;
        for (var r0 = 0; r0 < 4; r0++) {
          var gd0 = GEO[T_IDX][r0];
          for (var ax0 = 0; ax0 <= gd0.maxAX; ax0++) {
            var x0 = ax0 - gd0.minC;
            Q_ROT[qTail] = r0; Q_X[qTail] = x0; Q_Y[qTail] = safeY;
            Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
            SEEN_BUF[r0 | ((x0 + 4) << 2) | ((safeY + 4) << 6)] = stamp;
            qTail++;
          }
        }
      } else {
        var sp = spawnPoseBit(g, T_IDX, allowClutch);
        if (sp.ok) {
          Q_ROT[qTail] = sp.rot; Q_X[qTail] = sp.x; Q_Y[qTail] = sp.y;
          Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
          SEEN_BUF[sp.rot | ((sp.x + 4) << 2) | ((sp.y + 4) << 6)] = stamp;
          qTail++;
        }
      }
      var spinSeen = {};
      while (qHead < qTail && qTail < 1400) {
        var idx = qHead++;
        var rotT = Q_ROT[idx], xT = Q_X[idx], yT = Q_Y[idx];
        var lr = Q_LROT[idx], lk = Q_LKICK[idx];
        if (lr && !fitsBit(g, T_IDX, rotT, xT, yT + 1)) {
          var sc = detectSpinBit(g, T_IDX, rotT, xT, yT, true, lk);
          if (sc > 0) {
            var sk = (rotT << 12) | ((xT + 4) << 6) | ((yT + 4) & 63);
            if (!spinSeen[sk] || sc < spinSeen[sk].spinCode) {
              spinSeen[sk] = { rot: rotT, x: xT, y: yT, spinCode: sc };
            }
          }
        }
        if (qTail + 6 >= Q_MAX) continue;
        if (fitsBit(g, T_IDX, rotT, xT - 1, yT)) {
          var ytL = yT + 4;
          if (ytL >= 0 && ytL < 64) {
            var kl = rotT | ((xT + 3) << 2) | (ytL << 6);
            if (SEEN_BUF[kl] !== stamp) {
              SEEN_BUF[kl] = stamp;
              Q_ROT[qTail] = rotT; Q_X[qTail] = xT - 1; Q_Y[qTail] = yT; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
            }
          }
        }
        if (fitsBit(g, T_IDX, rotT, xT + 1, yT)) {
          var ytR = yT + 4;
          if (ytR >= 0 && ytR < 64) {
            var kr = rotT | ((xT + 5) << 2) | (ytR << 6);
            if (SEEN_BUF[kr] !== stamp) {
              SEEN_BUF[kr] = stamp;
              Q_ROT[qTail] = rotT; Q_X[qTail] = xT + 1; Q_Y[qTail] = yT; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
            }
          }
        }
        var toCW = (rotT + 1) & 3, tabCW = kicks[rotT][0];
        for (var ic = 0; ic < tabCW.length; ic++) {
          var nx1 = xT + tabCW[ic][0], ny1 = yT + tabCW[ic][1];
          if (fitsBit(g, T_IDX, toCW, nx1, ny1)) {
            var ytcw = ny1 + 4;
            if (ytcw >= 0 && ytcw < 64) {
              var kcw = toCW | ((nx1 + 4) << 2) | (ytcw << 6) | (1 << 12) | (ic << 13);
              if (SEEN_BUF[kcw] !== stamp) {
                SEEN_BUF[kcw] = stamp;
                Q_ROT[qTail] = toCW; Q_X[qTail] = nx1; Q_Y[qTail] = ny1; Q_LROT[qTail] = 1; Q_LKICK[qTail] = ic; qTail++;
              }
            }
            break;
          }
        }
        var toCCW = (rotT + 3) & 3, tabCCW = kicks[rotT][1];
        for (var jc = 0; jc < tabCCW.length; jc++) {
          var nx2 = xT + tabCCW[jc][0], ny2 = yT + tabCCW[jc][1];
          if (fitsBit(g, T_IDX, toCCW, nx2, ny2)) {
            var ytccw = ny2 + 4;
            if (ytccw >= 0 && ytccw < 64) {
              var kccw = toCCW | ((nx2 + 4) << 2) | (ytccw << 6) | (1 << 12) | (jc << 13);
              if (SEEN_BUF[kccw] !== stamp) {
                SEEN_BUF[kccw] = stamp;
                Q_ROT[qTail] = toCCW; Q_X[qTail] = nx2; Q_Y[qTail] = ny2; Q_LROT[qTail] = 1; Q_LKICK[qTail] = jc; qTail++;
              }
            }
            break;
          }
        }
        if (fitsBit(g, T_IDX, rotT, xT, yT + 1)) {
          var yts = yT + 5;
          if (yts >= 0 && yts < 64) {
            var ks = rotT | ((xT + 4) << 2) | (yts << 6);
            if (SEEN_BUF[ks] !== stamp) {
              SEEN_BUF[ks] = stamp;
              Q_ROT[qTail] = rotT; Q_X[qTail] = xT; Q_Y[qTail] = yT + 1; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
            }
          }
        }
      }
      for (var sk2 in spinSeen) out.push(spinSeen[sk2]);
    }
    return out;
  }

  /* Board hash for beam transposition deduplication */
  function hashBoard(g, hold, qi, hasRisen) {
    var h = ((hold + 2) * 1315423911 + qi * 2654435761 + ((hasRisen ? 1 : 0) * 1000003)) | 0;
    for (var r = 0; r < TOT_R; r++) {
      if (g[r]) h = ((h * 31) ^ (g[r] + (r << 10))) | 0;
    }
    return h;
  }

  /* Unified Board Evaluation */
  function evalBoard(g, risenOffset, b2b, combo, hold, tSoon, garb, iSoon) {
    var h = new Array(COLS_C);
    var holes = 0;
    var coverTop = 0;
    var coverSq = 0;
    var colTrans = 0;
    var holeRowMaskLo = 0;
    var holeRowMaskHi = 0;
    var minOcc = TOT_R;
    var maxH = 0;
    var sumH = 0;

    for (var c = 0; c < COLS_C; c++) {
      var bit = 1 << c;
      var topR = TOT_R;
      var solidAbove = 0;
      var firstHoleD = 0;
      var lastHoleD = 0;
      var prev = 0;
      var colH = 0;
      for (var r = 0; r < TOT_R; r++) {
        var occ = (g[r] & bit) ? 1 : 0;
        if (occ) {
          if (topR === TOT_R) {
            topR = r;
            colH = TOT_R - r;
            if (r < minOcc) minOcc = r;
          }
          solidAbove++;
          if (prev === 0 && r > topR) colTrans++;
        } else if (topR < TOT_R) {
          holes++;
          if (firstHoleD === 0) firstHoleD = solidAbove;
          if (prev === 1) lastHoleD = solidAbove;
          if (prev === 1) colTrans++;
          if (r < 20) holeRowMaskLo |= (1 << r);
          else holeRowMaskHi |= (1 << (r - 20));
        }
        prev = occ;
      }
      if (topR < TOT_R && prev === 0) colTrans++;
      h[c] = colH;
      if (colH > maxH) maxH = colH;
      sumH += colH;
      if (lastHoleD > 0) {
        var dt = lastHoleD > 8 ? 8 : lastHoleD;
        coverTop += dt;
        coverSq += dt * dt;
        if (lastHoleD > 8 && firstHoleD < lastHoleD) {
          var df = firstHoleD > 8 ? 8 : firstHoleD;
          coverTop += df;
          coverSq += df * df;
        }
      }
    }

    var effMaxH = maxH + risenOffset;

    /* Garbage cell awareness: count real "G" rows + topmost open garbage hole */
    var garbRows = 0;
    var topGHole = -1;
    var topGRow = -1;
    var topGBand = 0;
    for (var rg = minOcc; rg < TOT_R; rg++) {
      var gm = garb ? garb[rg] : 0;
      if (gm) {
        if (gm !== FULL_ROW) garbRows++;
        if (topGHole < 0 && gm !== FULL_ROW && POP11[gm] === 9) {
          topGHole = LOWB10[FULL_ROW ^ gm];
          topGRow = rg;
          var rbg = rg;
          while (rbg < TOT_R && garb[rbg] === gm && topGBand < 6) { topGBand++; rbg++; }
        }
      }
    }
    var ghOpen = (topGHole >= 0 && (TOT_R - h[topGHole]) > topGRow);

    /* Count hole rows */
    var holeRows = 0;
    var hr = holeRowMaskLo;
    while (hr) { holeRows += hr & 1; hr >>= 1; }
    hr = holeRowMaskHi;
    while (hr) { holeRows += hr & 1; hr >>= 1; }

    /* Row transitions */
    var rowTrans = 0;
    for (var r2 = minOcc; r2 < TOT_R; r2++) {
      var m2 = (g[r2] << 1) | 1 | (1 << 11);
      rowTrans += POP11[(m2 ^ (m2 >> 1)) & 2047];
    }

    /* Height penalties (continuous even above 19) */
    var heavy = DYN_THREAT >= 7;
    var avgWNow = heavy ? 5.2 : W_AVG_H;
    var hLim = heavy ? 10 : 13;
    var avgEffH = sumH / 10 + risenOffset;
    var s = -avgEffH * avgWNow;
    if (effMaxH > hLim) {
      var d1 = effMaxH - hLim;
      s -= d1 * 20 + d1 * d1 * 6;
    }
    if (effMaxH >= (heavy ? 15 : 16)) {
      var d2 = effMaxH - (heavy ? 14 : 15);
      s -= d2 * d2 * 30;
    }
    if (effMaxH >= 19) {
      var d19 = effMaxH - 18;
      s -= d19 * 260 + d19 * d19 * 70;
    }
    var cMax = h[3];
    if (h[4] > cMax) cMax = h[4];
    if (h[5] > cMax) cMax = h[5];
    if (h[6] > cMax) cMax = h[6];
    cMax += risenOffset;
    var cLim = heavy ? 13 : 14;
    if (cMax > cLim) {
      var dc = cMax - cLim;
      s -= dc * dc * 22;
    }
    if (cMax >= 19) {
      var dc19 = cMax - 18;
      s -= dc19 * 360 + dc19 * dc19 * 120;
    }

    /* Holes, cover, transitions */
    s -= holes * W_HOLE;
    s -= coverTop * W_COVER_TOP;
    s -= coverSq * W_COVER_SQ;
    s -= holeRows * W_HOLE_ROW;
    s -= rowTrans * W_ROW_TRANS;
    s -= colTrans * W_COL_TRANS;

    /* Pick best dynamic well among lowest 2 heights (+ open garbage hole bonus) */
    var minH = 99;
    for (var c0 = 0; c0 < COLS_C; c0++) if (h[c0] < minH) minH = h[c0];

    var bestW = 6;
    var bestWVal = -1e9;
    for (var w = 0; w < COLS_C; w++) {
      if (h[w] > minH + 2) continue;
      var wr = TOT_R - 1 - h[w];
      var wBit = FULL_ROW ^ (1 << w);
      var rdy = 0;
      while (wr >= 0 && g[wr] === wBit && rdy < 4) { rdy++; wr--; }
      var wBon = WELL_BON[w];
      if (ghOpen && w === topGHole) wBon = (wBon < 6 ? 6 : wBon) + HOLE_WELL_BON + (topGBand >= 3 ? 6 : 0);
      var wv = wBon + rdy * W_READY - (h[w] - minH) * 14;
      if (wv > bestWVal) { bestWVal = wv; bestW = w; }
    }

    /* 2D Ready-zone evaluation + I availability + reachability + deep unready well guard */
    var wrBest = TOT_R - 1 - h[bestW];
    var wMaskBest = FULL_ROW ^ (1 << bestW);
    var ready = 0;
    while (wrBest >= 0 && g[wrBest] === wMaskBest && ready < 4) { ready++; wrBest--; }
    var bestBon = (ghOpen && bestW === topGHole && WELL_BON[bestW] < 6) ? 6 : WELL_BON[bestW];
    var iMult = (iSoon >= 2) ? 26 : (iSoon === 1 ? 24 : 22);
    var rdyPts = ready * iMult + (ready === 4 && effMaxH < 12 && DYN_THREAT < 6 ? (iSoon >= 1 ? 20 : 12) : 0);
    var nearRdy = 0;
    if (ready < 4 && effMaxH < 12) {
      var wrLim = TOT_R - 1 - h[bestW] - 4;
      if (wrLim < 0) wrLim = 0;
      var wBitPos = 1 << bestW;
      for (var rnr = wrBest; rnr > wrLim; rnr--) {
        if ((g[rnr] & wBitPos) === 0 && POP11[g[rnr]] === 8) nearRdy++;
      }
    }
    rdyPts += nearRdy * 6;
    if (effMaxH >= 14 && ready > 0) {
      var blkPeak = 0;
      if (bestW < 3) {
        for (var cx = bestW + 1; cx <= 3; cx++) if (h[cx] > blkPeak) blkPeak = h[cx];
      } else if (bestW > 6) {
        for (var cx2 = 6; cx2 < bestW; cx2++) if (h[cx2] > blkPeak) blkPeak = h[cx2];
      }
      if (blkPeak >= 18) rdyPts = (rdyPts >> 1);
    }
    var wL = bestW > 0 ? h[bestW - 1] : h[bestW + 1];
    var wR = bestW < COLS_C - 1 ? h[bestW + 1] : h[bestW - 1];
    var wSide = wL < wR ? wL : wR;
    var wDepth = wSide - h[bestW];
    var wMaxOk = 4 > (ready + 2) ? 4 : (ready + 2);
    if (wDepth > wMaxOk) s -= (wDepth - wMaxOk) * 12;
    var hiGarb = (garbRows >= 6 && effMaxH >= 14) || (garbRows >= 3 && effMaxH >= 15);
    if (!ghOpen && hiGarb && rdyPts > 0) rdyPts = (rdyPts >> 1);
    s += rdyPts + bestBon;

    /* Garbage downstack gradient (topmost hole & row first when high/heavy garbage) */
    var gRowW = hiGarb ? 14 : W_GARB_ROW;
    s -= garbRows * gRowW;
    if (topGHole >= 0 && !ghOpen) {
      var ghCov = 0;
      var ghBit = 1 << topGHole;
      for (var rc = minOcc; rc < topGRow; rc++) if (g[rc] & ghBit) ghCov++;
      var covW = hiGarb ? 20 : ((topGBand >= 2 && garbRows >= 4) ? 10 : 0);
      if (covW > 0) s -= ghCov * covW;
    }

    /* Bumpiness excluding bestW, plus secondary 1-wide pits */
    var bump = 0, bumpSq = 0, secPits = 0;
    var prevCol = -1;
    for (var cb = 0; cb < COLS_C; cb++) {
      if (cb === bestW) continue;
      if (prevCol >= 0) {
        var diff = h[cb] - h[prevCol];
        if (diff < 0) diff = -diff;
        if (prevCol === bestW - 1 && cb === bestW + 1) {
          bump += diff * 0.5;
        } else {
          bump += diff;
          var dc2 = diff > 5 ? 5 : diff;
          bumpSq += dc2 * dc2;
        }
      }
      prevCol = cb;
      var lh = cb > 0 ? h[cb - 1] : h[cb + 1];
      var rh = cb < COLS_C - 1 ? h[cb + 1] : h[cb - 1];
      var minSide = lh < rh ? lh : rh;
      var pitD = minSide - h[cb];
      if (pitD >= 3 && !(ghOpen && cb === topGHole)) secPits += (pitD - 2);
    }
    s -= bump * W_BUMP + bumpSq * W_BUMP_SQ + secPits * W_SEC_PIT;

    /* TSD cavity recognition when T is near under safe height & low threat */
    if (tSoon > 0 && DYN_THREAT === 0 && effMaxH < 12) {
      var bestTsd = 0;
      var rStart = minOcc > 2 ? minOcc : 2;
      for (var rt = rStart; rt < TOT_R - 1; rt++) {
        var rowM = g[rt], rowB = g[rt + 1], rowT = g[rt - 1];
        var cntM = POP11[rowM], cntB = POP11[rowB];
        if (cntB < 7 || cntM < 5) continue;
        var readyAll = (cntB === 9 && cntM === 7);
        if (!readyAll && (effMaxH >= 10 || holes > 1)) continue;
        var hLimR = TOT_R - (rt - 1);
        for (var ct = 1; ct < COLS_C - 1; ct++) {
          if (((rowB >> ct) & 1) !== 0) continue;
          if (((rowB >> (ct - 1)) & 1) === 0 || ((rowB >> (ct + 1)) & 1) === 0) continue;
          if (((rowM >> (ct - 1)) & 7) !== 0) continue;
          var roof3 = (rowT >> (ct - 1)) & 7;
          var tsdScore = 0;
          if ((roof3 === 1 && h[ct] < hLimR && h[ct + 1] < hLimR) ||
              (roof3 === 4 && h[ct] < hLimR && h[ct - 1] < hLimR)) {
            tsdScore = readyAll ? (tSoon >= 2 ? 90 : 65) : (tSoon >= 2 ? 32 : 20);
          }
          if (tsdScore > bestTsd) bestTsd = tsdScore;
        }
      }
      s += bestTsd;
    }

    /* Board parity penalty (diagonal/checkerboard + column parity) */
    if (PC_PARITY_DIAG_W > 0 || PC_PARITY_COL_W > 0) {
      s -= boardParityPen(g, minOcc, maxH, tSoon, iSoon, garbRows);
    }

    /* B2B, Combo, Hold symmetric leaf valuation */
    if (b2b) s += W_B2B;
    if (combo >= 1) {
      var cm = combo;
      if (cm > 5) cm = 5;
      s += cm * W_COMBO;
    }
    var holdIVal = DYN_THREAT >= 7 ? 36 : W_HOLD_I;
    if (hold === 0) s += (effMaxH < 14 ? holdIVal : 12);
    else if (hold === T_IDX) s += (effMaxH < 14 ? W_HOLD_T : 8);

    return { score: s, maxH: maxH, avgH: sumH / 10, effMaxH: effMaxH, holes: holes };
  }

  /* Penalize wasting I piece on 1..3-line clears on a clean, low, threat-free board */
  function iWastePen(ti, sim, ev) {
    if (ti !== 0 || sim.lines <= 0 || sim.lines >= 4 || sim.perfect) return 0;
    if (DYN_THREAT > 0 || ev.effMaxH > 9 || ev.holes > 1) return 0;
    return sim.lines === 1 ? -55 : (sim.lines === 2 ? -45 : -35);
  }

  /* Apply garbage waves physically, evaluate lifted board, and check next spawn */
  function stepWavesPhys(gridIn, garbIn, wavesIn, risenIn, lines, atk, nextPiece, b2b, combo, hold, tSoon, iSoon) {
    var waves = wavesIn.length ? wavesIn.slice() : [];
    var risen = risenIn;
    var grid = gridIn;
    var garb = garbIn;
    var stepBonus = 0;

    if (lines > 0) {
      var rem = atk;
      var canceled = 0;
      while (rem > 0 && waves.length) {
        if (rem >= waves[0]) {
          canceled += waves[0];
          rem -= waves[0];
          waves.shift();
        } else {
          canceled += rem;
          waves[0] -= rem;
          rem = 0;
        }
      }
      var ev0 = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon);
      if (canceled > 0 && (ev0.effMaxH > 7 || DYN_THREAT >= 7)) {
        var cBase = ev0.effMaxH > 7 ? (ev0.effMaxH - 7) : 1;
        stepBonus += canceled * (cBase * 5 + (DYN_THREAT >= 7 ? 20 : 0));
      }
      if (nextPiece >= 0) {
        var spStatus0 = canSpawnBit(grid, nextPiece, true);
        if (spStatus0 === 0) return { dead: true, grid: grid, garb: garb, waves: waves, risen: risen, bonus: -2000000, ev: ev0 };
        if (spStatus0 === 2) stepBonus -= CLUTCH_PEN;
      }
      return { dead: false, grid: grid, garb: garb, waves: waves, risen: risen, bonus: stepBonus, ev: ev0 };
    } else if (waves.length > 0) {
      var eat = waves.shift();
      risen += eat;
      var lifted = liftGridPhys(grid, garb, eat);
      if (lifted.dead) {
        var evDead = evalBoard(grid, eat, b2b, combo, hold, tSoon, garb, iSoon);
        return { dead: true, grid: grid, garb: garb, waves: waves, risen: risen, bonus: -2000000, ev: evDead };
      }
      grid = lifted.grid;
      garb = lifted.garb;
      var evLift = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon);
      var heavyE = DYN_THREAT >= 7;
      var eatHLim = heavyE ? 9 : 12;
      var eatAvgW = heavyE ? 1.8 : 0.8;
      var preAvgH = evLift.avgH - eat;
      if (preAvgH < 0) preAvgH = 0;
      var risk = eat * (preAvgH * eatAvgW + (evLift.effMaxH > eatHLim ? (evLift.effMaxH - eatHLim) * 12 : 0));
      stepBonus -= risk;
      if (nextPiece >= 0) {
        var spStatus1 = canSpawnBit(grid, nextPiece, false);
        if (spStatus1 === 0) return { dead: true, grid: grid, garb: garb, waves: waves, risen: risen, bonus: -2000000, ev: evLift };
      }
      return { dead: false, grid: grid, garb: garb, waves: waves, risen: risen, bonus: stepBonus, ev: evLift };
    } else {
      var evSame = evalBoard(grid, 0, b2b, combo, hold, tSoon, garb, iSoon);
      if (nextPiece >= 0) {
        var spStatus2 = canSpawnBit(grid, nextPiece, false);
        if (spStatus2 === 0) return { dead: true, grid: grid, garb: garb, waves: waves, risen: risen, bonus: -2000000, ev: evSame };
      }
      return { dead: false, grid: grid, garb: garb, waves: waves, risen: risen, bonus: 0, ev: evSame };
    }
  }

  /* ========================================================================
     Perfect Clear (PC) Solver with Diagonal/Column Parity & 4-Divisibility
     Uses no-split box representation so checkerboard & column parity stay exact.
     ======================================================================== */
  function nextPcStamp() {
    PC_STAMP++;
    if (PC_STAMP >= 1000000000) {
      for (var i = 0; i < 60; i++) PC_VIS[i] = 0;
      PC_STAMP = 1;
    }
    return PC_STAMP;
  }

  function countBoardCells(g, minOcc) {
    var occ = 0;
    for (var r = minOcc; r < TOT_R; r++) {
      if (g[r]) occ += POP11[g[r]];
    }
    return occ;
  }

  /* Check 4-divisibility of every empty region + diagonal & column parity */
  function pcBoxValid(box, R, tAvail, tExact, maxColCap) {
    var stamp = nextPcStamp();
    var emptyB = 0, emptyW = 0, emptyCE = 0, emptyCO = 0;
    var totalEmpty = 0;

    for (var r = 0; r < R; r++) {
      var row = box[r];
      if (row === FULL_ROW) continue;
      var base = r * 10;
      for (var c = 0; c < COLS_C; c++) {
        if ((row >> c) & 1) continue;
        var idx = base + c;
        if (PC_VIS[idx] === stamp) continue;

        var head = 0, tail = 0;
        PC_VIS[idx] = stamp;
        PC_Q[tail++] = idx;
        var cb = 0, cw = 0;
        while (head < tail) {
          var cur = PC_Q[head++];
          var cr = (cur / 10) | 0;
          var cc = cur - cr * 10;
          if ((cr + cc) & 1) cw++; else cb++;
          if (cc & 1) emptyCO++; else emptyCE++;

          if (cc > 0) {
            var nl = cur - 1;
            if (PC_VIS[nl] !== stamp && ((box[cr] >> (cc - 1)) & 1) === 0) {
              PC_VIS[nl] = stamp; PC_Q[tail++] = nl;
            }
          }
          if (cc < 9) {
            var nr = cur + 1;
            if (PC_VIS[nr] !== stamp && ((box[cr] >> (cc + 1)) & 1) === 0) {
              PC_VIS[nr] = stamp; PC_Q[tail++] = nr;
            }
          }
          if (cr > 0) {
            var nu = cur - 10;
            if (PC_VIS[nu] !== stamp && ((box[cr - 1] >> cc) & 1) === 0) {
              PC_VIS[nu] = stamp; PC_Q[tail++] = nu;
            }
          }
          if (cr < R - 1) {
            var nd = cur + 10;
            if (PC_VIS[nd] !== stamp && ((box[cr + 1] >> cc) & 1) === 0) {
              PC_VIS[nd] = stamp; PC_Q[tail++] = nd;
            }
          }
        }
        /* Every connected empty region must have size divisible by 4 */
        if (tail & 3) return false;
        /* Without any T piece remaining, each region must be checkerboard balanced */
        if (tAvail === 0 && cb !== cw) return false;
        emptyB += cb;
        emptyW += cw;
        totalEmpty += tail;
      }
    }

    if (totalEmpty === 0) return true;
    var ddiff = emptyB - emptyW;
    if (ddiff < 0) ddiff = -ddiff;
    if (ddiff > tAvail * 2) return false;
    if (tExact >= 0 && (((ddiff >> 1) & 1) !== (tExact & 1))) return false;

    var cdiff = emptyCE - emptyCO;
    if (cdiff < 0) cdiff = -cdiff;
    if (cdiff > maxColCap) return false;

    return true;
  }

  function pcParityStats(hold, nextArr, qi, rem) {
    var tAvail = 0;
    var colCaps = [];
    var used = 0;
    if (hold >= 0) {
      if (hold === T_IDX) tAvail++;
      colCaps.push(COL_PAR_CAP[hold]);
      used++;
    }
    for (var i = qi; i < nextArr.length && i < qi + rem; i++) {
      var p = nextArr[i];
      if (p === T_IDX) tAvail++;
      colCaps.push(COL_PAR_CAP[p]);
      used++;
    }
    /* If hold is set and we take an extra piece from next[qi+rem-1]? Actually hold + next[qi..qi+rem-1] covers all reachable pieces in rem moves */
    var tExact = -1;
    if (used === rem) tExact = tAvail;
    if (tAvail > rem) tAvail = rem;

    var maxColCap = 0;
    if (colCaps.length <= rem) {
      for (var j = 0; j < colCaps.length; j++) maxColCap += colCaps[j];
    } else {
      colCaps.sort(function (a, b) { return b - a; });
      for (var k = 0; k < rem; k++) maxColCap += colCaps[k];
    }
    return { tAvail: tAvail, tExact: tExact, maxColCap: maxColCap };
  }

  /* Simple box placement helper: checks piece lies in 0..R-1, doesn't overlap, is grounded */
  function pcCanPlaceInBox(box, R, ti, rot, ax, by) {
    var gd = GEO[ti][rot];
    var uDr = gd.uDr, uMask = gd.uMask, len = gd.uLen;
    var grounded = false;
    var x = ax - gd.minC;
    for (var i = 0; i < len; i++) {
      var br = by + uDr[i];
      if (br < 0 || br >= R) return false;
      var m = uMask[i] << ax;
      if (box[br] & m) return false;
      if (br === R - 1 || (box[br + 1] & m)) grounded = true;
    }
    if (!grounded) return false;
    /* Require vertical unobstructed drop OR 1-cell side tuck so placements are realistic */
    var dropOk = true;
    for (var j = 0; j < len; j++) {
      var br2 = by + uDr[j];
      var m2 = uMask[j] << ax;
      for (var up = br2 - 1; up >= 0; up--) {
        if (box[up] & m2) { dropOk = false; break; }
      }
      if (!dropOk) break;
    }
    if (dropOk) return true;
    /* Check if sliding from left/right 1..2 cols gives vertical unobstructed drop */
    for (var dx = -2; dx <= 2; dx++) {
      if (dx === 0) continue;
      var nax = ax + dx;
      if (nax < 0 || nax > gd.maxAX) continue;
      var slideOk = true;
      var step = dx > 0 ? 1 : -1;
      for (var sx = ax + step; sx !== nax + step; sx += step) {
        for (var k = 0; k < len; k++) {
          var br3 = by + uDr[k];
          if (box[br3] & (uMask[k] << sx)) { slideOk = false; break; }
        }
        if (!slideOk) break;
      }
      if (!slideOk) continue;
      var drop2 = true;
      for (var k2 = 0; k2 < len; k2++) {
        var br4 = by + uDr[k2];
        var m4 = uMask[k2] << nax;
        for (var up2 = br4 - 1; up2 >= 0; up2--) {
          if (box[up2] & m4) { drop2 = false; break; }
        }
        if (!drop2) break;
      }
      if (drop2) return true;
    }
    return false;
  }

  function pcDfs(box, R, hold, qi, rem, nextArr, failMap, budget) {
    if (rem === 0) {
      for (var rc = 0; rc < R; rc++) {
        if (box[rc] !== FULL_ROW) return false;
      }
      return true;
    }
    if (budget.nodes >= budget.maxNodes) return false;
    if ((budget.nodes & 31) === 0 && budget.deadline && (Date.now() > budget.deadline)) {
      budget.nodes = budget.maxNodes;
      return false;
    }
    budget.nodes++;

    var key = String(hold) + "|" + qi + "|";
    for (var kh = 0; kh < R; kh++) key += box[kh] + ",";
    if (failMap[key]) return false;

    var pstat = pcParityStats(hold, nextArr, qi, rem);
    if (!pcBoxValid(box, R, pstat.tAvail, pstat.tExact, pstat.maxColCap)) {
      failMap[key] = 1;
      return false;
    }

    var opts = [];
    if (qi < nextArr.length) {
      var p1 = nextArr[qi];
      opts.push({ ti: p1, nHold: hold, nQi: qi + 1 });
      var p2 = hold >= 0 ? hold : (qi + 1 < nextArr.length ? nextArr[qi + 1] : -1);
      if (p2 >= 0 && p2 !== p1) {
        opts.push({ ti: p2, nHold: p1, nQi: hold >= 0 ? qi + 1 : qi + 2 });
      }
    } else if (hold >= 0) {
      opts.push({ ti: hold, nHold: -1, nQi: qi });
    }

    for (var oi = 0; oi < opts.length; oi++) {
      var opt = opts[oi];
      var ti = opt.ti;
      var uRots = UNIQUE_ROTS[ti];
      /* Place low rows first (bottom-up tends to find solutions much faster) */
      for (var ri = 0; ri < uRots.length; ri++) {
        var rot = uRots[ri];
        var gd = GEO[ti][rot];
        var byMax = R - 1 - gd.maxR;
        var byMin = -gd.minR;
        for (var by = byMax; by >= byMin; by--) {
          for (var ax = 0; ax <= gd.maxAX; ax++) {
            if (!pcCanPlaceInBox(box, R, ti, rot, ax, by)) continue;
            var nbox = box.slice();
            var uDr = gd.uDr, uMask = gd.uMask, len = gd.uLen;
            for (var li = 0; li < len; li++) {
              nbox[by + uDr[li]] |= (uMask[li] << ax);
            }
            if (pcDfs(nbox, R, opt.nHold, opt.nQi, rem - 1, nextArr, failMap, budget)) {
              return true;
            }
            if (budget.nodes >= budget.maxNodes) return false;
          }
        }
      }
    }

    failMap[key] = 1;
    return false;
  }

  /* Verify root candidates for an exact PC within known pieces.
     Returns matching root candidate object (with plan/lines/perfect) or null. */
  function findRootPC(g0, minOcc, maxH, roots, nextArr, maxNodes) {
    if (maxH > PC_MAX_H) return null;
    var occ = countBoardCells(g0, minOcc);
    if (occ & 1) return null; /* odd cells -> impossible clean PC */

    var targets = [];
    if (maxH <= 2 && 20 >= occ && ((20 - occ) & 3) === 0) targets.push(2);
    if (maxH <= 4 && 40 >= occ && ((40 - occ) & 3) === 0) targets.push(4);
    if (!targets.length) return null;

    var budget = { nodes: 0, maxNodes: maxNodes, deadline: Date.now() + PC_MAX_MS };
    var failMap = {};

    for (var ti = 0; ti < targets.length; ti++) {
      var R = targets[ti];
      var k = (10 * R - occ) >> 2;
      if (k < 2 || k > PC_MAX_K) continue; /* k===1 is caught at root; k>5 capped for latency */
      var rTop = TOT_R - R;

      /* First check if the initial board is even parity-feasible for k pieces */
      var initAvail = 0;
      for (var ri = 0; ri < roots.length; ri++) {
        var rn = roots[ri];
        if (rn.dead || rn.risen > 0) continue;
        /* If root cleared all lines, it's already a 1-piece PC */
        if (rn.perfect) return rn;
        /* Check root state stays within target box height */
        var fitsBox = true;
        for (var rchk = 0; rchk < rTop; rchk++) {
          if (rn.grid[rchk]) { fitsBox = false; break; }
        }
        if (!fitsBox) continue;

        /* Account for lines already cleared by the root move */
        var remH = R - rn.lines;
        if (remH <= 0) continue;
        var box = new Array(remH);
        var remTop = TOT_R - remH;
        for (var br = 0; br < remH; br++) box[br] = rn.grid[remTop + br];
        var remEmpty = 0;
        for (var be = 0; be < remH; be++) remEmpty += (COLS_C - POP11[box[be]]);
        if (remEmpty === 0 || (remEmpty & 3) !== 0) continue;
        var remK = remEmpty >> 2;
        var restPieces = (rn.hold >= 0 ? 1 : 0) + (nextArr.length - rn.qi);
        if (remK > restPieces) continue;

        if (pcDfs(box, remH, rn.hold, rn.qi, remK, nextArr, failMap, budget)) {
          return rn;
        }
        if (budget.nodes >= budget.maxNodes) return null;
      }
    }
    return null;
  }

  /* Board parity evaluation helper (diagonal/checkerboard + column parity) */
  function boardParityPen(g, minOcc, maxH, tSoon, iSoon, garbRows) {
    if (garbRows > 0 || maxH > 5) return 0;
    var diagB = 0, diagW = 0, colE = 0, colO = 0;
    for (var r = minOcc; r < TOT_R; r++) {
      var row = g[r];
      if (!row) continue;
      var ePart = POP11[row & MASK_EVEN];
      var oPart = POP11[row & MASK_ODD];
      colE += ePart;
      colO += oPart;
      if (r & 1) { diagB += oPart; diagW += ePart; }
      else { diagB += ePart; diagW += oPart; }
    }
    var ddiff = diagB - diagW;
    if (ddiff < 0) ddiff = -ddiff;
    var cdiff = colE - colO;
    if (cdiff < 0) cdiff = -cdiff;

    var pen = 0;
    if (PC_PARITY_DIAG_W > 0 && ddiff >= 2) {
      /* Larger penalty when no T piece is available soon to fix diagonal parity */
      var tFac = (tSoon >= 2) ? 0.4 : (tSoon === 1 ? 0.7 : 1.4);
      pen += ddiff * PC_PARITY_DIAG_W * tFac;
    }
    if (PC_PARITY_COL_W > 0 && cdiff >= 4) {
      var iFac = (iSoon >= 1) ? 0.5 : 1.0;
      pen += (cdiff - 2) * PC_PARITY_COL_W * iFac;
    }
    return pen;
  }

  /* Main Planner */
  function aiHydrogenPlan(state) {
    if (!state || !state.cur || !state.board) return ["hard"];
    try {
      initGeo();
      var g0 = toBitboard(state.board);
      var garb0 = toGarbboard(state.board);
      var curType = P_INDEX[state.cur.type];
      if (curType === undefined) return ["hard"];
      var holdType = (state.hold && P_INDEX[state.hold] !== undefined) ? P_INDEX[state.hold] : -1;
      var nextArr = [];
      var rawNext = state.next || [];
      for (var ni = 0; ni < rawNext.length && ni < 5; ni++) {
        var nIdx = P_INDEX[rawNext[ni]];
        if (nIdx !== undefined) nextArr.push(nIdx);
      }

      function soonScore(hP, qFrom, target) {
        if (hP === target || (qFrom < nextArr.length && nextArr[qFrom] === target)) return 2;
        if ((qFrom + 1 < nextArr.length && nextArr[qFrom + 1] === target) ||
            (qFrom + 2 < nextArr.length && nextArr[qFrom + 2] === target)) return 1;
        return 0;
      }

      var b2b0 = state.b2b ? 1 : 0;
      var combo0 = state.combo !== undefined ? (state.combo | 0) : -1;
      DYN_THREAT = 0;
      DYN_OPP_PRESS = 0;
      var waves0 = [];
      if (state.garbageWaves && state.garbageWaves.length) {
        for (var wi = 0; wi < state.garbageWaves.length; wi++) {
          var wv = state.garbageWaves[wi] | 0;
          if (wv > 0) waves0.push(wv);
        }
      } else if ((state.garbage | 0) > 0) {
        waves0.push(state.garbage | 0);
      }
      for (var dwi = 0; dwi < waves0.length; dwi++) DYN_THREAT += waves0[dwi];
      if (state.opp && state.opp.board) {
        var oppH = 0;
        for (var or0 = 0; or0 < TOT_R; or0++) {
          var hasC = false;
          for (var oc0 = 0; oc0 < COLS_C; oc0++) if (state.opp.board[or0][oc0]) { hasC = true; break; }
          if (hasC) { oppH = TOT_R - or0; break; }
        }
        oppH += (state.opp.garbage | 0);
        if (oppH >= 15) DYN_OPP_PRESS = 28;
        else if (oppH >= 12) DYN_OPP_PRESS = 14;
      }

      /* Root candidates: cur + hold */
      var roots = [];
      var reachCur = reachSetBit(g0, curType, state.cur.rot | 0, state.cur.x | 0, state.cur.y | 0);
      var nextAfterCur = nextArr.length ? nextArr[0] : -1;

      for (var i = 0; i < reachCur.length; i++) {
        var rc = reachCur[i];
        var sc0 = rc.spinCode;
        var sim = simPlaceBit(g0, curType, rc.rot, rc.x, rc.y, sc0);
        if (sc0 > 0 && sim.lines === 0 && rc.hasDrop) continue;
        if (sc0 === 2 && sim.lines === 1 && !b2b0 && rc.hasDrop && rc.softs >= 6 &&
            holdType !== 0 && holdType !== T_IDX &&
            !(nextArr.length > 0 && (nextArr[0] === 0 || nextArr[0] === T_IDX)) &&
            !(nextArr.length > 1 && (nextArr[1] === 0 || nextArr[1] === T_IDX))) continue;
        var atk = attackOfBit(b2b0, combo0, sim.lines, sim.spinCode, sim.perfect);
        var nb2b = sim.lines > 0 ? ((sim.lines >= 4 || sim.spinCode > 0 || sim.perfect) ? 1 : 0) : b2b0;
        var ncombo = sim.lines > 0 ? combo0 + 1 : -1;
        var ngb0 = simGarbAfter(g0, garb0, curType, rc.rot, rc.x, rc.y, sim.lines);
        var tS0 = soonScore(holdType, 0, T_IDX);
        var iS0 = soonScore(holdType, 0, 0);
        var wRes = stepWavesPhys(sim.grid, ngb0, waves0, 0, sim.lines, atk, nextAfterCur, nb2b, ncombo, holdType, tS0, iS0);
        var ev = wRes.ev;
        var oppBon = atk * DYN_OPP_PRESS;
        var iw0 = iWastePen(curType, sim, ev);
        var totScore = atk * W_ATK + oppBon + ev.score + wRes.bonus + iw0;
        roots.push({
          plan: rc.plan,
          grid: wRes.grid,
          garb: wRes.garb,
          b2b: nb2b,
          combo: ncombo,
          hold: holdType,
          qi: 0,
          waves: wRes.waves,
          risen: wRes.risen,
          lines: sim.lines,
          perfect: sim.perfect,
          clutch: sim.lines > 0 ? 1 : 0,
          dead: wRes.dead,
          cum: atk * W_ATK + oppBon + wRes.bonus + iw0,
          board: ev.score,
          total: totScore
        });
      }

      if (state.canHold) {
        var usePiece = holdType >= 0 ? holdType : (nextArr.length ? nextArr[0] : -1);
        if (usePiece >= 0 && usePiece !== curType) {
          var qShift = holdType >= 0 ? 0 : 1;
          var rootClutch = !!state.clutchPending || ((state.cur.y | 0) < (BUF_R - SPAWN_U));
          var spH = spawnPoseBit(g0, usePiece, rootClutch);
          if (spH.ok) {
            var reachHold = reachSetBit(g0, usePiece, spH.rot, spH.x, spH.y);
            var nextAfterHold = qShift < nextArr.length ? nextArr[qShift] : -1;
            for (var j = 0; j < reachHold.length; j++) {
              var rh = reachHold[j];
              var scH0 = rh.spinCode;
              var simH = simPlaceBit(g0, usePiece, rh.rot, rh.x, rh.y, scH0);
              if (scH0 > 0 && simH.lines === 0 && rh.hasDrop) continue;
              if (scH0 === 2 && simH.lines === 1 && !b2b0 && rh.hasDrop && rh.softs >= 6 &&
                  curType !== 0 && curType !== T_IDX &&
                  !(qShift < nextArr.length && (nextArr[qShift] === 0 || nextArr[qShift] === T_IDX))) continue;
              var atkH = attackOfBit(b2b0, combo0, simH.lines, simH.spinCode, simH.perfect);
              var nb2bH = simH.lines > 0 ? ((simH.lines >= 4 || simH.spinCode > 0 || simH.perfect) ? 1 : 0) : b2b0;
              var ncomboH = simH.lines > 0 ? combo0 + 1 : -1;
              var ngbH0 = simGarbAfter(g0, garb0, usePiece, rh.rot, rh.x, rh.y, simH.lines);
              var tSH0 = soonScore(curType, qShift, T_IDX);
              var iSH0 = soonScore(curType, qShift, 0);
              var wResH = stepWavesPhys(simH.grid, ngbH0, waves0, 0, simH.lines, atkH, nextAfterHold, nb2bH, ncomboH, curType, tSH0, iSH0);
              var evH = wResH.ev;
              var oppBonH = atkH * DYN_OPP_PRESS;
              var iwH0 = iWastePen(usePiece, simH, evH);
              var totScoreH = atkH * W_ATK + oppBonH + evH.score + wResH.bonus - 4 + iwH0;
              roots.push({
                plan: ["hold"].concat(rh.plan),
                grid: wResH.grid,
                garb: wResH.garb,
                b2b: nb2bH,
                combo: ncomboH,
                hold: curType,
                qi: qShift,
                waves: wResH.waves,
                risen: wResH.risen,
                lines: simH.lines,
                perfect: simH.perfect,
                clutch: simH.lines > 0 ? 1 : 0,
                dead: wResH.dead,
                cum: atkH * W_ATK + oppBonH + wResH.bonus - 4 + iwH0,
                board: evH.score,
                total: totScoreH
              });
            }
          }
        }
      }

      if (!roots.length) return ["hard"];
      roots.sort(function (a, b) { return b.total - a.total; });

      /* Exact Perfect Clear search on clean low boards (no pending garbage) */
      if (PC_MODE > 0 && waves0.length === 0) {
        var minOcc0 = minOccupiedRow(g0);
        var maxH0 = TOT_R - minOcc0;
        if (maxH0 <= PC_MAX_H) {
          var pcRoot = findRootPC(g0, minOcc0, maxH0, roots, nextArr, PC_MAX_NODES);
          if (pcRoot && pcRoot.plan && pcRoot.plan.length) {
            if (PC_MODE === 1) {
              var pcp = pcRoot.plan;
              if (pcp[pcp.length - 1] !== "hard") pcp = pcp.concat(["hard"]);
              return pcp;
            }
            /* PC_MODE === 2: give calibrated bonus so balanced mode weighs PC vs B2B attack */
            pcRoot.cum += 250;
            pcRoot.total += 250;
            roots.sort(function (a, b) { return b.total - a.total; });
          }
        }
      }

      /* Keep top ROOT_KEEP unique states */
      var layer = [];
      var rootSeen = {};
      for (var rk = 0; rk < roots.length && layer.length < ROOT_KEEP; rk++) {
        var rNode = roots[rk];
        var rHash = hashBoard(rNode.grid, rNode.hold, rNode.qi, rNode.risen > 0);
        if (rootSeen[rHash]) continue;
        rootSeen[rHash] = 1;
        layer.push({
          rootPlan: rNode.plan,
          grid: rNode.grid,
          garb: rNode.garb,
          b2b: rNode.b2b,
          combo: rNode.combo,
          hold: rNode.hold,
          qi: rNode.qi,
          waves: rNode.waves,
          risen: rNode.risen,
          clutch: rNode.clutch,
          dead: rNode.dead,
          cum: rNode.cum,
          board: rNode.board,
          total: rNode.total
        });
      }

      /* Beam search across depth 1..SEARCH_DEPTH-1 (uses full cur + next[0..4] + hold) */
      for (var d = 1; d < SEARCH_DEPTH; d++) {
        var nextLayer = [];
        var stepSeen = {};
        for (var li = 0; li < layer.length; li++) {
          var parent = layer[li];
          var qi = parent.qi;
          if (parent.dead || qi >= nextArr.length) {
            nextLayer.push(parent);
            continue;
          }

          /* Branch 1: play nextArr[qi], keep parent.hold */
          var p1 = nextArr[qi];
          var next1 = (qi + 1 < nextArr.length) ? nextArr[qi + 1] : -1;
          var ps1 = deepPlacementsBit(parent.grid, p1, !!parent.clutch);
          for (var pi1 = 0; pi1 < ps1.length; pi1++) {
            var pl1 = ps1[pi1];
            var sim1 = simPlaceBit(parent.grid, p1, pl1.rot, pl1.x, pl1.y, pl1.spinCode);
            if (parent.risen > 0) sim1.perfect = false;
            var atk1 = attackOfBit(parent.b2b, parent.combo, sim1.lines, sim1.spinCode, sim1.perfect);
            var nb1 = sim1.lines > 0 ? ((sim1.lines >= 4 || sim1.spinCode > 0 || sim1.perfect) ? 1 : 0) : parent.b2b;
            var nc1 = sim1.lines > 0 ? parent.combo + 1 : -1;
            var ngb1 = simGarbAfter(parent.grid, parent.garb, p1, pl1.rot, pl1.x, pl1.y, sim1.lines);
            var tS1 = soonScore(parent.hold, qi + 1, T_IDX);
            var iS1 = soonScore(parent.hold, qi + 1, 0);
            var w1 = stepWavesPhys(sim1.grid, ngb1, parent.waves, parent.risen, sim1.lines, atk1, next1, nb1, nc1, parent.hold, tS1, iS1);
            var ev1 = w1.ev;
            var iw1 = iWastePen(p1, sim1, ev1);
            var cum1 = parent.cum + atk1 * W_ATK + w1.bonus + iw1;
            var tot1 = cum1 + ev1.score;
            var h1 = hashBoard(w1.grid, parent.hold, qi + 1, w1.risen > 0);
            var prev1 = stepSeen[h1];
            if (prev1 !== undefined && nextLayer[prev1].total >= tot1) continue;
            var node1 = {
              rootPlan: parent.rootPlan,
              grid: w1.grid,
              garb: w1.garb,
              b2b: nb1,
              combo: nc1,
              hold: parent.hold,
              qi: qi + 1,
              waves: w1.waves,
              risen: w1.risen,
              clutch: sim1.lines > 0 ? 1 : 0,
              dead: w1.dead,
              cum: cum1,
              board: ev1.score,
              total: tot1
            };
            if (prev1 !== undefined) nextLayer[prev1] = node1;
            else { stepSeen[h1] = nextLayer.length; nextLayer.push(node1); }
          }

          /* Branch 2: use hold (only if p1 could spawn) */
          if (ps1.length > 0) {
            var p2 = parent.hold >= 0 ? parent.hold : (qi + 1 < nextArr.length ? nextArr[qi + 1] : -1);
            if (p2 >= 0 && p2 !== p1) {
              var newHold2 = p1;
              var newQi2 = parent.hold >= 0 ? (qi + 1) : (qi + 2);
              var next2 = (newQi2 < nextArr.length) ? nextArr[newQi2] : -1;
              var ps2 = deepPlacementsBit(parent.grid, p2, false);
              for (var pi2 = 0; pi2 < ps2.length; pi2++) {
                var pl2 = ps2[pi2];
                var sim2 = simPlaceBit(parent.grid, p2, pl2.rot, pl2.x, pl2.y, pl2.spinCode);
                if (parent.risen > 0) sim2.perfect = false;
                var atk2 = attackOfBit(parent.b2b, parent.combo, sim2.lines, sim2.spinCode, sim2.perfect);
                var nb2 = sim2.lines > 0 ? ((sim2.lines >= 4 || sim2.spinCode > 0 || sim2.perfect) ? 1 : 0) : parent.b2b;
                var nc2 = sim2.lines > 0 ? parent.combo + 1 : -1;
                var ngb2 = simGarbAfter(parent.grid, parent.garb, p2, pl2.rot, pl2.x, pl2.y, sim2.lines);
                var tS2 = soonScore(newHold2, newQi2, T_IDX);
                var iS2 = soonScore(newHold2, newQi2, 0);
                var w2 = stepWavesPhys(sim2.grid, ngb2, parent.waves, parent.risen, sim2.lines, atk2, next2, nb2, nc2, newHold2, tS2, iS2);
                var ev2 = w2.ev;
                var iw2 = iWastePen(p2, sim2, ev2);
                var cum2 = parent.cum + atk2 * W_ATK + w2.bonus - 4 + iw2;
                var tot2 = cum2 + ev2.score;
                var h2 = hashBoard(w2.grid, newHold2, newQi2, w2.risen > 0);
                var prev2 = stepSeen[h2];
                if (prev2 !== undefined && nextLayer[prev2].total >= tot2) continue;
                var node2 = {
                  rootPlan: parent.rootPlan,
                  grid: w2.grid,
                  garb: w2.garb,
                  b2b: nb2,
                  combo: nc2,
                  hold: newHold2,
                  qi: newQi2,
                  waves: w2.waves,
                  risen: w2.risen,
                  clutch: sim2.lines > 0 ? 1 : 0,
                  dead: w2.dead,
                  cum: cum2,
                  board: ev2.score,
                  total: tot2
                };
                if (prev2 !== undefined) nextLayer[prev2] = node2;
                else { stepSeen[h2] = nextLayer.length; nextLayer.push(node2); }
              }
            }
          }
        }
        if (!nextLayer.length) break;
        nextLayer.sort(function (a, b) { return b.total - a.total; });
        var bw = (d < BEAM_BY_D.length) ? BEAM_BY_D[d] : BEAM_WIDTH;
        layer = nextLayer.slice(0, bw);
      }

      if (!layer.length) return roots[0].plan;
      layer.sort(function (a, b) { return b.total - a.total; });
      var bestPlan = layer[0].rootPlan;
      if (!bestPlan || !bestPlan.length) return ["hard"];
      if (bestPlan[bestPlan.length - 1] !== "hard") bestPlan = bestPlan.concat(["hard"]);
      return bestPlan;
    } catch (e) {
      return ["hard"];
    }
  }

  try { window.aiHydrogenPlan = aiHydrogenPlan; } catch (e) {}
  try { globalThis.aiHydrogenPlan = aiHydrogenPlan; } catch (e) {}
})();
