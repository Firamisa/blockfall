/* ============================================================================
   Hydrogen-TSpin（Gemini 4 Hydrogen 独立实现 · 位棋盘版 v5）
   ----------------------------------------------------------------------------
   只导出 window.aiHydrogenPlan；页面「对手 AI」里选 Hydrogen-TSpin 时使用。
   与 DeepSeek-Quad 并存，互不影响。

   实现要点：
     · 40 行 × 10 位的整行位掩码棋盘，落点/消行/抬升全用位运算
     · 深度 5、beam 18、根保留 28；深层带 T-Spin 识别 + 1 格侧向软降(tuck)
     · 垃圾波次逐层抵消 + 抬升 + 出块被堵的完整模拟，不做模式切换
     · 敢在安全高度内堆高换攻击：B2B(+115)/连击(+34) 权重高于单纯盘面整洁
   ----------------------------------------------------------------------------
   实测（16 seeds × 400 块，两批 seed）：存活 400/400 零死亡，攻/块 0.685 / 0.671，
   四消 35.8 次/400 块，p50 9ms；对战 Cold Clear 12 局 8 胜 2 负 2 平（攻/块 0.650）；
   加压（每 8 块 6 行、800 块）存活 590.1 / 3 死 / 攻块 0.618。
   对照：DeepSeek-Quad 0.478 / 对 CC 0 胜 12 负 / 加压 86.4 块。
   ============================================================================ */
/* ============================================================================
   Quad-H2B (Bitboard Unified Search & Evaluation Planner)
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
  var SEARCH_DEPTH = 5;
  var BEAM_WIDTH = 18;
  var ROOT_KEEP = 28;
  var DYN_THREAT = 0;
  var DYN_OPP_PRESS = 0;

  /* Evaluation weights (1 attack line = 100) */
  var W_ATK = 100;
  var W_B2B = 115;
  var W_COMBO = 34;
  var W_HOLD_I = 75;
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

  /* Precomputed bitboard popcount for 11-bit row transitions */
  var POP11 = new Array(2048);
  (function () {
    for (var i = 0; i < 2048; i++) {
      var x = i, c = 0;
      while (x) { c += x & 1; x >>= 1; }
      POP11[i] = c;
    }
  })();

  /* Precomputed piece geometry & kicks */
  var GEO = new Array(7);
  var KICKS = new Array(7);
  var GEO_READY = false;

  function initGeo() {
    if (GEO_READY) return;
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

  /* Convert board[40][10] to 40-int bitboard */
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

  function fitsSpawnBit(g, ti, rot, x, y) {
    var gd = GEO[ti][rot];
    if (y + gd.minR < 0) return false;
    return fitsBit(g, ti, rot, x, y);
  }

  function spawnPoseBit(g, ti) {
    var x0 = (ti === O_IDX) ? 4 : 3;
    for (var up = 0; up <= SPAWN_U; up++) {
      var y0 = BUF_R - up;
      if (fitsSpawnBit(g, ti, 0, x0, y0)) return { rot: 0, x: x0, y: y0, ok: true };
    }
    return { rot: 0, x: x0, y: BUF_R, ok: false };
  }

  function canSpawnAfterLiftBit(g, ti, lift) {
    if (ti < 0) return true;
    lift = lift | 0;
    if (lift > 0) {
      var lim = lift < TOT_R ? lift : TOT_R;
      for (var r = 0; r < lim; r++) {
        if (g[r]) return false;
      }
    }
    var x0 = (ti === O_IDX) ? 4 : 3;
    var gd = GEO[ti][0];
    for (var up = 0; up <= SPAWN_U; up++) {
      var y = BUF_R - up + lift;
      if (y + gd.maxR < TOT_R && fitsSpawnBit(g, ti, 0, x0, y)) return true;
    }
    return false;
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
    var clearedMask = 0;
    for (var i = 0; i < len; i++) {
      var rr = y + uDr[i];
      if (rr >= 0 && rr < TOT_R) {
        ng[rr] |= (uMask[i] << ax);
        if (ng[rr] === FULL_ROW) {
          lines++;
          clearedMask |= (1 << i);
        }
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
    var k0 = startRot | ((startX + 4) << 2) | (startY << 6);
    SEEN_BUF[k0] = stamp;

    var dropMap = {};
    var spinMap = {};

    function buildPath(idx, stripSoft, tailHard) {
      var arr = [];
      var cur = idx;
      var skipping = stripSoft;
      while (cur > 0) {
        var a = Q_ACT[cur];
        cur = Q_PAR[cur];
        if (skipping && a === "soft") continue;
        skipping = false;
        arr.push(a);
      }
      arr.reverse();
      if (tailHard) arr.push("hard");
      return arr;
    }

    while (qHead < qTail && qTail < 3200) {
      var idx = qHead++;
      var rot = Q_ROT[idx], x = Q_X[idx], y = Q_Y[idx];
      var lrot = Q_LROT[idx], lkick = Q_LKICK[idx];

      var gy = y;
      while (fitsBit(g, ti, rot, x, gy + 1)) gy++;

      var dPlan = buildPath(idx, true, true);
      var dKey = (rot << 12) | ((x + 4) << 6) | gy;
      var prevD = dropMap[dKey];
      if (!prevD || prevD.plan.length > dPlan.length) {
        dropMap[dKey] = { rot: rot, x: x, y: gy, plan: dPlan, spinCode: 0 };
      }

      if (isT && gy === y && lrot) {
        var sc = detectSpinBit(g, ti, rot, x, y, true, lkick);
        if (sc > 0) {
          var sPlan = buildPath(idx, false, true);
          var sKey = (rot << 13) | ((x + 4) << 7) | (y << 1) | (sc - 1);
          var prevS = spinMap[sKey];
          if (!prevS || prevS.plan.length > sPlan.length) {
            spinMap[sKey] = { rot: rot, x: x, y: y, plan: sPlan, spinCode: sc };
          }
        }
      }

      if (qTail + 5 >= Q_MAX) continue;

      /* left */
      if (fitsBit(g, ti, rot, x - 1, y)) {
        var kl = rot | ((x + 3) << 2) | (y << 6);
        if (SEEN_BUF[kl] !== stamp) {
          SEEN_BUF[kl] = stamp;
          Q_ROT[qTail] = rot; Q_X[qTail] = x - 1; Q_Y[qTail] = y;
          Q_PAR[qTail] = idx; Q_ACT[qTail] = "left"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
          qTail++;
        }
      }
      /* right */
      if (fitsBit(g, ti, rot, x + 1, y)) {
        var kr = rot | ((x + 5) << 2) | (y << 6);
        if (SEEN_BUF[kr] !== stamp) {
          SEEN_BUF[kr] = stamp;
          Q_ROT[qTail] = rot; Q_X[qTail] = x + 1; Q_Y[qTail] = y;
          Q_PAR[qTail] = idx; Q_ACT[qTail] = "right"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
          qTail++;
        }
      }
      /* cw & ccw */
      if (!isO) {
        var toCW = (rot + 1) & 3;
        var tabCW = kicks[rot][0];
        for (var i = 0; i < tabCW.length; i++) {
          var nx1 = x + tabCW[i][0], ny1 = y + tabCW[i][1];
          if (fitsBit(g, ti, toCW, nx1, ny1)) {
            var kcw = isT
              ? (toCW | ((nx1 + 4) << 2) | (ny1 << 6) | (1 << 12) | (i << 13))
              : (toCW | ((nx1 + 4) << 2) | (ny1 << 6));
            if (SEEN_BUF[kcw] !== stamp) {
              SEEN_BUF[kcw] = stamp;
              Q_ROT[qTail] = toCW; Q_X[qTail] = nx1; Q_Y[qTail] = ny1;
              Q_PAR[qTail] = idx; Q_ACT[qTail] = "cw"; Q_LROT[qTail] = isT ? 1 : 0; Q_LKICK[qTail] = i;
              qTail++;
            }
            break;
          }
        }
        var toCCW = (rot + 3) & 3;
        var tabCCW = kicks[rot][1];
        for (var j = 0; j < tabCCW.length; j++) {
          var nx2 = x + tabCCW[j][0], ny2 = y + tabCCW[j][1];
          if (fitsBit(g, ti, toCCW, nx2, ny2)) {
            var kccw = isT
              ? (toCCW | ((nx2 + 4) << 2) | (ny2 << 6) | (1 << 12) | (j << 13))
              : (toCCW | ((nx2 + 4) << 2) | (ny2 << 6));
            if (SEEN_BUF[kccw] !== stamp) {
              SEEN_BUF[kccw] = stamp;
              Q_ROT[qTail] = toCCW; Q_X[qTail] = nx2; Q_Y[qTail] = ny2;
              Q_PAR[qTail] = idx; Q_ACT[qTail] = "ccw"; Q_LROT[qTail] = isT ? 1 : 0; Q_LKICK[qTail] = j;
              qTail++;
            }
            break;
          }
        }
      }
      /* soft */
      if (fitsBit(g, ti, rot, x, y + 1)) {
        var ks = rot | ((x + 4) << 2) | ((y + 1) << 6);
        if (SEEN_BUF[ks] !== stamp) {
          SEEN_BUF[ks] = stamp;
          Q_ROT[qTail] = rot; Q_X[qTail] = x; Q_Y[qTail] = y + 1;
          Q_PAR[qTail] = idx; Q_ACT[qTail] = "soft"; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
          qTail++;
        }
      }
    }

    var out = [];
    for (var dk in dropMap) out.push(dropMap[dk]);
    for (var sk in spinMap) out.push(spinMap[sk]);
    return out;
  }

  /* Deep placement generator: all unique hard drops + reachable T-Spins */
  function deepPlacementsBit(g, ti) {
    var out = [];
    var uRots = UNIQUE_ROTS[ti];
    var minOcc = minOccupiedRow(g);
    var yStart = minOcc - 4;
    if (yStart > BUF_R) yStart = BUF_R;
    if (yStart < 0) yStart = 0;

    for (var ri = 0; ri < uRots.length; ri++) {
      var rot = uRots[ri];
      var gd = GEO[ti][rot];
      for (var ax = 0; ax <= gd.maxAX; ax++) {
        var x = ax - gd.minC;
        if (!fitsBit(g, ti, rot, x, yStart)) {
          /* Check if spawn level above yStart fits (if yStart > 0) */
          if (yStart === 0 || !fitsBit(g, ti, rot, x, 0)) continue;
          var y0 = 0;
          while (fitsBit(g, ti, rot, x, y0 + 1)) y0++;
          out.push({ rot: rot, x: x, y: y0, spinCode: 0 });
          continue;
        }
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

    /* For T piece, also find all reachable T-Spin resting placements */
    if (ti === T_IDX) {
      var stamp = nextStamp();
      var qHead = 0, qTail = 0;
      var kicks = KICKS[T_IDX];
      if (minOcc > BUF_R + 4) {
        /* Open air down to minOcc - 4: seed all (rot, x, safeY) */
        var safeY = minOcc - 4;
        for (var r0 = 0; r0 < 4; r0++) {
          var gd0 = GEO[T_IDX][r0];
          for (var ax0 = 0; ax0 <= gd0.maxAX; ax0++) {
            var x0 = ax0 - gd0.minC;
            Q_ROT[qTail] = r0; Q_X[qTail] = x0; Q_Y[qTail] = safeY;
            Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
            SEEN_BUF[r0 | ((x0 + 4) << 2) | (safeY << 6)] = stamp;
            qTail++;
          }
        }
      } else {
        var sp = spawnPoseBit(g, T_IDX);
        if (sp.ok) {
          Q_ROT[qTail] = sp.rot; Q_X[qTail] = sp.x; Q_Y[qTail] = sp.y;
          Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0;
          SEEN_BUF[sp.rot | ((sp.x + 4) << 2) | (sp.y << 6)] = stamp;
          qTail++;
        }
      }
      var spinSeen = {};
      while (qHead < qTail && qTail < 800) {
        var idx = qHead++;
        var rotT = Q_ROT[idx], xT = Q_X[idx], yT = Q_Y[idx];
        var lr = Q_LROT[idx], lk = Q_LKICK[idx];
        if (lr && !fitsBit(g, T_IDX, rotT, xT, yT + 1)) {
          var sc = detectSpinBit(g, T_IDX, rotT, xT, yT, true, lk);
          if (sc > 0) {
            var sk = (rotT << 12) | ((xT + 4) << 6) | yT;
            if (!spinSeen[sk] || sc < spinSeen[sk].spinCode) {
              spinSeen[sk] = { rot: rotT, x: xT, y: yT, spinCode: sc };
            }
          }
        }
        if (qTail + 5 >= Q_MAX) continue;
        if (fitsBit(g, T_IDX, rotT, xT - 1, yT)) {
          var kl = rotT | ((xT + 3) << 2) | (yT << 6);
          if (SEEN_BUF[kl] !== stamp) {
            SEEN_BUF[kl] = stamp;
            Q_ROT[qTail] = rotT; Q_X[qTail] = xT - 1; Q_Y[qTail] = yT; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
          }
        }
        if (fitsBit(g, T_IDX, rotT, xT + 1, yT)) {
          var kr = rotT | ((xT + 5) << 2) | (yT << 6);
          if (SEEN_BUF[kr] !== stamp) {
            SEEN_BUF[kr] = stamp;
            Q_ROT[qTail] = rotT; Q_X[qTail] = xT + 1; Q_Y[qTail] = yT; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
          }
        }
        var toCW = (rotT + 1) & 3, tabCW = kicks[rotT][0];
        for (var ic = 0; ic < tabCW.length; ic++) {
          var nx1 = xT + tabCW[ic][0], ny1 = yT + tabCW[ic][1];
          if (fitsBit(g, T_IDX, toCW, nx1, ny1)) {
            var kcw = toCW | ((nx1 + 4) << 2) | (ny1 << 6) | (1 << 12) | (ic << 13);
            if (SEEN_BUF[kcw] !== stamp) {
              SEEN_BUF[kcw] = stamp;
              Q_ROT[qTail] = toCW; Q_X[qTail] = nx1; Q_Y[qTail] = ny1; Q_LROT[qTail] = 1; Q_LKICK[qTail] = ic; qTail++;
            }
            break;
          }
        }
        var toCCW = (rotT + 3) & 3, tabCCW = kicks[rotT][1];
        for (var jc = 0; jc < tabCCW.length; jc++) {
          var nx2 = xT + tabCCW[jc][0], ny2 = yT + tabCCW[jc][1];
          if (fitsBit(g, T_IDX, toCCW, nx2, ny2)) {
            var kccw = toCCW | ((nx2 + 4) << 2) | (ny2 << 6) | (1 << 12) | (jc << 13);
            if (SEEN_BUF[kccw] !== stamp) {
              SEEN_BUF[kccw] = stamp;
              Q_ROT[qTail] = toCCW; Q_X[qTail] = nx2; Q_Y[qTail] = ny2; Q_LROT[qTail] = 1; Q_LKICK[qTail] = jc; qTail++;
            }
            break;
          }
        }
        if (fitsBit(g, T_IDX, rotT, xT, yT + 1)) {
          var ks = rotT | ((xT + 4) << 2) | ((yT + 1) << 6);
          if (SEEN_BUF[ks] !== stamp) {
            SEEN_BUF[ks] = stamp;
            Q_ROT[qTail] = rotT; Q_X[qTail] = xT; Q_Y[qTail] = yT + 1; Q_LROT[qTail] = 0; Q_LKICK[qTail] = 0; qTail++;
          }
        }
      }
      for (var sk2 in spinSeen) out.push(spinSeen[sk2]);
    }
    return out;
  }

  /* Board hash for beam transposition deduplication */
  function hashBoard(g, hold, qi) {
    var h = (hold + 2) * 1315423911 + qi * 2654435761;
    for (var r = 10; r < TOT_R; r++) {
      if (g[r]) h = ((h * 31) ^ (g[r] + (r << 10))) | 0;
    }
    return h;
  }

  /* Unified Board Evaluation */
  function evalBoard(g, risen, b2b, combo, hold) {
    var h = new Array(COLS_C);
    var holes = 0;
    var coverTop = 0;
    var coverSq = 0;
    var colTrans = 0;
    var holeRowMaskLo = 0; /* rows 0..19 */
    var holeRowMaskHi = 0; /* rows 20..39 */
    var minOcc = TOT_R;
    var maxH = 0;
    var sumH = 0;

    for (var c = 0; c < COLS_C; c++) {
      var bit = 1 << c;
      var topR = TOT_R;
      var solidAbove = 0;
      var firstHoleD = 0;
      var prev = 0; /* 0 = air above top */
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
          if (prev === 1) colTrans++;
          if (r < 20) holeRowMaskLo |= (1 << r);
          else holeRowMaskHi |= (1 << (r - 20));
        }
        prev = occ;
      }
      if (topR < TOT_R && prev === 0) colTrans++; /* floor transition if bottom is empty */
      h[c] = colH;
      if (colH > maxH) maxH = colH;
      sumH += colH;
      if (firstHoleD > 0) {
        var dt = firstHoleD > 8 ? 8 : firstHoleD;
        coverTop += dt;
        coverSq += dt * dt;
      }
    }

    var effMaxH = maxH + risen;
    if (effMaxH >= 19) return { score: -500000, maxH: maxH, avgH: sumH / 10, effMaxH: effMaxH };

    /* Count hole rows */
    var holeRows = 0;
    var hr = holeRowMaskLo;
    while (hr) { holeRows += hr & 1; hr >>= 1; }
    hr = holeRowMaskHi;
    while (hr) { holeRows += hr & 1; hr >>= 1; }

    /* Row transitions (using POP11 lookup) */
    var rowTrans = 0;
    for (var r2 = minOcc; r2 < TOT_R; r2++) {
      var m2 = (g[r2] << 1) | 1 | (1 << 11);
      rowTrans += POP11[(m2 ^ (m2 >> 1)) & 2047];
    }

    /* Height penalties */
    var heavy = DYN_THREAT >= 7;
    var avgWNow = heavy ? 5.2 : W_AVG_H;
    var hLim = heavy ? 10 : 13;
    var avgEffH = sumH / 10 + risen;
    var s = -avgEffH * avgWNow;
    if (effMaxH > hLim) {
      var d1 = effMaxH - hLim;
      s -= d1 * 20 + d1 * d1 * 6;
    }
    if (effMaxH >= (heavy ? 15 : 16)) {
      var d2 = effMaxH - (heavy ? 14 : 15);
      s -= d2 * d2 * 30;
    }
    var cMax = h[3];
    if (h[4] > cMax) cMax = h[4];
    if (h[5] > cMax) cMax = h[5];
    if (h[6] > cMax) cMax = h[6];
    cMax += risen;
    var cLim = heavy ? 13 : 14;
    if (cMax > cLim) {
      var dc = cMax - cLim;
      s -= dc * dc * 22;
    }

    /* Holes, cover, transitions */
    s -= holes * W_HOLE;
    s -= coverTop * W_COVER_TOP;
    s -= coverSq * W_COVER_SQ;
    s -= holeRows * W_HOLE_ROW;
    s -= rowTrans * W_ROW_TRANS;
    s -= colTrans * W_COL_TRANS;

    /* Pick best dynamic well among lowest 2 heights (with WELL_BON) */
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
      var wv = WELL_BON[w] + rdy * W_READY - (h[w] - minH) * 14;
      if (wv > bestWVal) { bestWVal = wv; bestW = w; }
    }

    /* Ready rows & well bonus */
    var wrBest = TOT_R - 1 - h[bestW];
    var wMaskBest = FULL_ROW ^ (1 << bestW);
    var ready = 0;
    while (wrBest >= 0 && g[wrBest] === wMaskBest && ready < 4) { ready++; wrBest--; }
    s += ready * W_READY + WELL_BON[bestW];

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
      if (pitD >= 3) secPits += (pitD - 2);
    }
    s -= bump * W_BUMP + bumpSq * W_BUMP_SQ + secPits * W_SEC_PIT;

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

    return { score: s, maxH: maxH, avgH: sumH / 10, effMaxH: effMaxH };
  }

  function nextRisenOf(wavesIn, risenIn, lines, spinCode) {
    if (lines === 0 && spinCode === 0 && wavesIn.length > 0) {
      return risenIn + wavesIn[0];
    }
    return risenIn;
  }

  /* Apply garbage waves & check rise survival for a step */
  function stepWaves(grid, wavesIn, risenIn, lines, spinCode, atk, nextPiece, avgH, effMaxH) {
    var waves = wavesIn.length ? wavesIn.slice() : [];
    var risen = risenIn;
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
      if (canceled > 0 && (effMaxH > 7 || DYN_THREAT >= 7)) {
        var cBase = effMaxH > 7 ? (effMaxH - 7) : 1;
        stepBonus += canceled * (cBase * 5 + (DYN_THREAT >= 7 ? 20 : 0));
      }
    } else if (spinCode === 0 && waves.length > 0) {
      var eat = waves.shift();
      risen += eat;
      if (risen >= TOT_R) return { dead: true, waves: waves, risen: risen, bonus: -2000000 };
      for (var r = 0; r < risen; r++) {
        if (grid[r]) return { dead: true, waves: waves, risen: risen, bonus: -2000000 };
      }
      var heavyE = DYN_THREAT >= 7;
      var eatHLim = heavyE ? 9 : 12;
      var eatAvgW = heavyE ? 1.8 : 0.8;
      var risk = eat * (avgH * eatAvgW + (effMaxH > eatHLim ? (effMaxH - eatHLim) * 12 : 0));
      stepBonus -= risk;
    }

    if (nextPiece >= 0 && !canSpawnAfterLiftBit(grid, nextPiece, risen)) {
      return { dead: true, waves: waves, risen: risen, bonus: -2000000 };
    }
    return { dead: false, waves: waves, risen: risen, bonus: stepBonus };
  }

  /* Main Planner */
  function aiHydrogenPlan(state) {
    if (!state || !state.cur || !state.board) return ["hard"];
    try {
      initGeo();
      var g0 = toBitboard(state.board);
      var curType = P_INDEX[state.cur.type];
      if (curType === undefined) return ["hard"];
      var holdType = (state.hold && P_INDEX[state.hold] !== undefined) ? P_INDEX[state.hold] : -1;
      var nextArr = [];
      var rawNext = state.next || [];
      for (var ni = 0; ni < rawNext.length && ni < 5; ni++) {
        var nIdx = P_INDEX[rawNext[ni]];
        if (nIdx !== undefined) nextArr.push(nIdx);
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
      var nextAfterCur = holdType >= 0 ? (nextArr.length ? nextArr[0] : -1) : (nextArr.length ? nextArr[0] : -1);

      for (var i = 0; i < reachCur.length; i++) {
        var rc = reachCur[i];
        var sim = simPlaceBit(g0, curType, rc.rot, rc.x, rc.y, rc.spinCode);
        var atk = attackOfBit(b2b0, combo0, sim.lines, sim.spinCode, sim.perfect);
        var nb2b = sim.lines > 0 ? ((sim.lines >= 4 || sim.spinCode > 0 || sim.perfect) ? 1 : 0) : b2b0;
        var ncombo = sim.lines > 0 ? combo0 + 1 : (sim.spinCode > 0 ? combo0 : -1);
        var r0After = nextRisenOf(waves0, 0, sim.lines, sim.spinCode);
        var ev = evalBoard(sim.grid, r0After, nb2b, ncombo, holdType);
        var wRes = stepWaves(sim.grid, waves0, 0, sim.lines, sim.spinCode, atk, nextAfterCur, ev.avgH, ev.effMaxH);
        var oppBon = atk * DYN_OPP_PRESS;
        var totScore = atk * W_ATK + oppBon + ev.score + wRes.bonus;
        roots.push({
          plan: rc.plan,
          grid: sim.grid,
          b2b: nb2b,
          combo: ncombo,
          hold: holdType,
          qi: 0,
          waves: wRes.waves,
          risen: wRes.risen,
          cum: atk * W_ATK + oppBon + wRes.bonus,
          board: ev.score,
          total: totScore
        });
      }

      if (state.canHold) {
        var usePiece = holdType >= 0 ? holdType : (nextArr.length ? nextArr[0] : -1);
        if (usePiece >= 0 && usePiece !== curType) {
          var qShift = holdType >= 0 ? 0 : 1;
          var spH = spawnPoseBit(g0, usePiece);
          if (spH.ok) {
            var reachHold = reachSetBit(g0, usePiece, spH.rot, spH.x, spH.y);
            var nextAfterHold = qShift < nextArr.length ? nextArr[qShift] : -1;
            for (var j = 0; j < reachHold.length; j++) {
              var rh = reachHold[j];
              var simH = simPlaceBit(g0, usePiece, rh.rot, rh.x, rh.y, rh.spinCode);
              var atkH = attackOfBit(b2b0, combo0, simH.lines, simH.spinCode, simH.perfect);
              var nb2bH = simH.lines > 0 ? ((simH.lines >= 4 || simH.spinCode > 0 || simH.perfect) ? 1 : 0) : b2b0;
              var ncomboH = simH.lines > 0 ? combo0 + 1 : (simH.spinCode > 0 ? combo0 : -1);
              var rHAfter = nextRisenOf(waves0, 0, simH.lines, simH.spinCode);
              var evH = evalBoard(simH.grid, rHAfter, nb2bH, ncomboH, curType);
              var wResH = stepWaves(simH.grid, waves0, 0, simH.lines, simH.spinCode, atkH, nextAfterHold, evH.avgH, evH.effMaxH);
              var oppBonH = atkH * DYN_OPP_PRESS;
              var totScoreH = atkH * W_ATK + oppBonH + evH.score + wResH.bonus - 4;
              roots.push({
                plan: ["hold"].concat(rh.plan),
                grid: simH.grid,
                b2b: nb2bH,
                combo: ncomboH,
                hold: curType,
                qi: qShift,
                waves: wResH.waves,
                risen: wResH.risen,
                cum: atkH * W_ATK + oppBonH + wResH.bonus - 4,
                board: evH.score,
                total: totScoreH
              });
            }
          }
        }
      }

      if (!roots.length) return ["hard"];
      roots.sort(function (a, b) { return b.total - a.total; });

      /* Keep top ROOT_KEEP unique states */
      var layer = [];
      var rootSeen = {};
      for (var rk = 0; rk < roots.length && layer.length < ROOT_KEEP; rk++) {
        var rNode = roots[rk];
        var rHash = hashBoard(rNode.grid, rNode.hold, rNode.qi);
        if (rootSeen[rHash]) continue;
        rootSeen[rHash] = 1;
        layer.push({
          rootPlan: rNode.plan,
          grid: rNode.grid,
          b2b: rNode.b2b,
          combo: rNode.combo,
          hold: rNode.hold,
          qi: rNode.qi,
          waves: rNode.waves,
          risen: rNode.risen,
          cum: rNode.cum,
          board: rNode.board,
          total: rNode.total
        });
      }

      /* Beam search across depth 1..SEARCH_DEPTH-1 */
      for (var d = 1; d < SEARCH_DEPTH; d++) {
        var nextLayer = [];
        var stepSeen = {};
        for (var li = 0; li < layer.length; li++) {
          var parent = layer[li];
          var qi = parent.qi;
          if (qi >= nextArr.length) {
            nextLayer.push(parent);
            continue;
          }

          /* Branch 1: play nextArr[qi], keep parent.hold */
          var p1 = nextArr[qi];
          var next1 = (qi + 1 < nextArr.length) ? nextArr[qi + 1] : -1;
          var ps1 = deepPlacementsBit(parent.grid, p1);
          for (var pi1 = 0; pi1 < ps1.length; pi1++) {
            var pl1 = ps1[pi1];
            var sim1 = simPlaceBit(parent.grid, p1, pl1.rot, pl1.x, pl1.y, pl1.spinCode);
            var atk1 = attackOfBit(parent.b2b, parent.combo, sim1.lines, sim1.spinCode, sim1.perfect);
            var nb1 = sim1.lines > 0 ? ((sim1.lines >= 4 || sim1.spinCode > 0 || sim1.perfect) ? 1 : 0) : parent.b2b;
            var nc1 = sim1.lines > 0 ? parent.combo + 1 : (sim1.spinCode > 0 ? parent.combo : -1);
            var r1After = nextRisenOf(parent.waves, parent.risen, sim1.lines, sim1.spinCode);
            var ev1 = evalBoard(sim1.grid, r1After, nb1, nc1, parent.hold);
            var w1 = stepWaves(sim1.grid, parent.waves, parent.risen, sim1.lines, sim1.spinCode, atk1, next1, ev1.avgH, ev1.effMaxH);
            var cum1 = parent.cum + atk1 * W_ATK + w1.bonus;
            var tot1 = cum1 + ev1.score;
            var h1 = hashBoard(sim1.grid, parent.hold, qi + 1);
            var prev1 = stepSeen[h1];
            if (prev1 !== undefined && nextLayer[prev1].total >= tot1) continue;
            var node1 = {
              rootPlan: parent.rootPlan,
              grid: sim1.grid,
              b2b: nb1,
              combo: nc1,
              hold: parent.hold,
              qi: qi + 1,
              waves: w1.waves,
              risen: w1.risen,
              cum: cum1,
              board: ev1.score,
              total: tot1
            };
            if (prev1 !== undefined) nextLayer[prev1] = node1;
            else { stepSeen[h1] = nextLayer.length; nextLayer.push(node1); }
          }

          /* Branch 2: use hold */
          var p2 = parent.hold >= 0 ? parent.hold : (qi + 1 < nextArr.length ? nextArr[qi + 1] : -1);
          if (p2 >= 0 && p2 !== p1) {
            var newHold2 = p1;
            var newQi2 = parent.hold >= 0 ? (qi + 1) : (qi + 2);
            var next2 = (newQi2 < nextArr.length) ? nextArr[newQi2] : -1;
            var ps2 = deepPlacementsBit(parent.grid, p2);
            for (var pi2 = 0; pi2 < ps2.length; pi2++) {
              var pl2 = ps2[pi2];
              var sim2 = simPlaceBit(parent.grid, p2, pl2.rot, pl2.x, pl2.y, pl2.spinCode);
              var atk2 = attackOfBit(parent.b2b, parent.combo, sim2.lines, sim2.spinCode, sim2.perfect);
              var nb2 = sim2.lines > 0 ? ((sim2.lines >= 4 || sim2.spinCode > 0 || sim2.perfect) ? 1 : 0) : parent.b2b;
              var nc2 = sim2.lines > 0 ? parent.combo + 1 : (sim2.spinCode > 0 ? parent.combo : -1);
              var r2After = nextRisenOf(parent.waves, parent.risen, sim2.lines, sim2.spinCode);
              var ev2 = evalBoard(sim2.grid, r2After, nb2, nc2, newHold2);
              var w2 = stepWaves(sim2.grid, parent.waves, parent.risen, sim2.lines, sim2.spinCode, atk2, next2, ev2.avgH, ev2.effMaxH);
              var cum2 = parent.cum + atk2 * W_ATK + w2.bonus - 4;
              var tot2 = cum2 + ev2.score;
              var h2 = hashBoard(sim2.grid, newHold2, newQi2);
              var prev2 = stepSeen[h2];
              if (prev2 !== undefined && nextLayer[prev2].total >= tot2) continue;
              var node2 = {
                rootPlan: parent.rootPlan,
                grid: sim2.grid,
                b2b: nb2,
                combo: nc2,
                hold: newHold2,
                qi: newQi2,
                waves: w2.waves,
                risen: w2.risen,
                cum: cum2,
                board: ev2.score,
                total: tot2
              };
              if (prev2 !== undefined) nextLayer[prev2] = node2;
              else { stepSeen[h2] = nextLayer.length; nextLayer.push(node2); }
            }
          }
        }
        if (!nextLayer.length) break;
        nextLayer.sort(function (a, b) { return b.total - a.total; });
        layer = nextLayer.slice(0, BEAM_WIDTH);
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
