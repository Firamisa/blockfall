/* ============================================================
   DeepSeek-Quad（内置对战 BOT） · 完整导出
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/deepseek-quad.js 后重新生成）。
   内容：简单规划器原文 + 引擎依赖检查 + MatchBot 包装。
   策略：留一口 1 列宽、4 行深的井，I 竖放四消；其余列铺平；ATTACK / DIG 两个模式自动切换。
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
    if(miss.length) throw new Error("导出的简单 BOT 缺少引擎依赖: " + miss.join(", "));
  })();

/* ======================== 简单规划器源码 ======================== */
/* ============================================================================
   DeepSeek-Quad · 位棋盘深搜重写版（2026-12-09 换实现轮）
   ----------------------------------------------------------------------------
   对外：window.aiASimplePlan(state) → 动作数组（末尾一定是 "hard"）；
         window.aiASimpleMeta / aiASimplePreview 供实验室页可视化。
   只依赖引擎注入的全局：TOT / COLS / BUF / SPAWN_UP / SHAPES / kickTable。

   设计（自研，不再依赖旧版那套手调评估项）：
     · 棋盘 = 40 行 × 10 位的整行位掩码；落点、消行、高度统计全用位运算。
     · 根层：从当前块真实姿态做 BFS（left/right/soft/cw/ccw + 踢墙），枚举所有
       可达落点并记录最短动作路径（软降钻洞/屋檐下的落点也在内）；另有
       「HOLD 换块」根分支，从换出块的标准生成位重新 BFS。
       根计划返回前会用引擎同款规则完整重放校验，保证可执行。
     · 深层：按「当前块 + next[0..3]」推进 4 块（总视野 5 块），beam 搜索
       （每层保留 BEAM 条路线）。节点值 = 沿途攻击 * W_ATK + 棋面评估。
       深层也允许换牌（hold 里有块就换出；当前是 I 且 hold 空就先把 I 存起来）。
     · 垃圾：0 消行会吃下最老一波，并在下一块出块前整波抬起。吃垃圾的分支把
       「抬升行数」作为高度偏移（risen）参与高度惩罚与生成位判定，不实物压入棋盘
       （缺口列下一拍才知道，实物压入会高估「免费井」）；抬升会把顶部行挤掉，
       有块即顶出。下一块按 SPAWN_UP + Clutch 规则判生成位，放不下 = 死。
     · 垃圾-aware 根层奖励（本轮的稳定性关键）：
         - 根落点若清掉了「含垃圾的行」→ 额外奖励 W_DIG（鼓励把垃圾挖掉）；
         - 场上已有未清垃圾时再吃一波 → 额外重罚 W_EAT_WITH_G（防垃圾叠层成饼）；
         - 消行取消待受垃圾按取消行数给防御奖励（堆越高/波越大越高）。
     · 评估：洞、洞深（线性+平方）、含洞行、行/列跳变、台阶、平均高度、
       最大高度分段超线性惩罚、井就绪行（井列必须完全空 I 才能垂直进入）、
       井深、意外深坑、HOLD 里的 I、B2B/Combo 保持、I 浪费惩罚。

   实测（lead-v2 评估口径；seed 数见 tools）：
     · 双批 16×400：400/400 零死亡（攻/块 atkSent 0.584 / 0.563；
       四消 39.3 / 38.3；终局洞 0.3 / 1.5；终局 maxH 6.4 / 6.8；p50 约 3ms）。
     · 第三批 16×400（seedBase 555555）：400/400 零死亡，攻/块 0.585。
     · 加压 8×800（每 8 块 6 行）：存活 318.8 / 8 seeds。
     · 对 Cold Clear 12 局：4 胜 6 负 2 平（旧版 0 胜 12 负）。
   已试过但放弃的方向：T-Spin 落点/攻击（A 批出现 2 死、加压崩到 182），
   所以本版只做稳定四消，不主动搭 T 槽（见交接文档）。
   ============================================================================ */
(function () {
  "use strict";

  /* ================================================================ 常量 */
  var TOTR = (typeof TOT !== "undefined") ? TOT : 40;
  var COLSN = (typeof COLS !== "undefined") ? COLS : 10;
  var BUFR = (typeof BUF !== "undefined") ? BUF : 20;
  var SPU = (typeof SPAWN_UP !== "undefined") ? SPAWN_UP : 2;
  var FULLM = (1 << COLSN) - 1;

  var PNAME = ["I", "J", "L", "O", "S", "T", "Z"];
  var PIDX = { I: 0, J: 1, L: 2, O: 3, S: 4, T: 5, Z: 6 };
  var I_T = 0, O_T = 3;

  /* 硬降落点枚举用的旋转集合：O 只有姿态 0；I/S/Z 两种有效姿态 */
  var ROTN = [[0, 1], [0, 1, 2, 3], [0, 1, 2, 3], [0], [0, 1], [0, 1, 2, 3], [0, 1]];

  /* ================================================================ 搜索参数 */
  var DEPTH = 5;        /* 含当前块一共看几块 */
  var BEAM = 18;        /* 每层保留路线数 */
  var ROOT_KEEP = 24;   /* 根层保留候选数 */

  /* ================================================================ 评估权重（1 行攻击 = 100） */
  var W_ATK = 100;       /* 每 1 行攻击 */
  var W_B2B = 115;       /* 保持 B2B 状态 */
  var W_COMBO = 34;      /* 连击（封顶 5 级） */
  var W_HOLD_I = 80;     /* HOLD 里有 I（低堆时） */
  var W_HOLD_I_HI = 12;  /* 高堆时 HOLD 里 I 的价值（赶紧用掉） */
  var W_READY = 26;      /* 井列底部连续「只缺本列一格」的行 */
  var W_READY4 = 16;     /* 四行全就绪且堆不高时的附加 */
  var W_PIT = 14;        /* 井深（相邻列最小高度 - 本列高度，封顶 4） */
  var W_PIT_PEN = 16;    /* 非井列的深坑（>=3）罚分 */
  var W_HOLE = 34;       /* 每个洞格 */
  var W_HDEPTH = 9;      /* 每个洞上方实心格数（封顶 8） */
  var W_HDEPTH2 = 3;     /* 上述值的平方项 */
  var W_HOLEROW = 13;    /* 含有洞的行数 */
  var W_ROWTRANS = 3.5;  /* 同一行内相邻格占用跳变 */
  var W_COLTRANS = 5;    /* 相邻行同一列的占用跳变（不含堆顶轮廓） */
  var W_BUMP = 6;        /* 相邻列高差（井列两侧豁免） */
  var W_BUMP2 = 1.5;     /* 高差平方项（封顶 5） */
  var W_AVGH = 2.5;      /* 平均高度 */
  var W_HIGH_D = 20;     /* maxH > 13 的部分：线性 */
  var W_HIGH_D2 = 6;     /* 同上：平方 */
  var W_HIGH16 = 30;     /* maxH >= 16 的平方项 */
  var W_HIGH19 = 260;    /* maxH >= 19 的线性项 */
  var W_HIGH19_2 = 70;   /* maxH >= 19 的平方项 */
  var W_IWASTE1 = 55;    /* I 打 1 消浪费 */
  var W_IWASTE2 = 45;    /* I 打 2 消浪费 */
  var W_IWASTE3 = 35;    /* I 打 3 消浪费 */
  var W_CANCEL = 5;      /* 消行取消掉 1 行待受垃圾的基础奖励 */
  var W_CANCEL_H = 1;    /* 每行取消奖励再乘「超出 7 的高度」 */
  var W_CANCEL_THREAT = 20; /* 待受垃圾 >=7 行（重压）时每行取消的附加奖励 */
  var W_THREAT_HEAVY = 7;   /* 重压阈值（待受行数） */
  var W_DIG = 200;       /* 根层：清掉一行「含垃圾的行」额外奖励（鼓励挖垃圾） */
  var W_EAT_WITH_G = 250; /* 根层：场上已有未清垃圾时，再吃一波的额外惩罚（防垃圾叠层） */
  var W_EAT_AVG = 0.8;   /* 吃垃圾风险：每行 × 平均高度 */
  var W_EAT_HL = 12;     /* 吃垃圾风险：有效高度阈值 */
  var W_EAT_H = 12;      /* 吃垃圾风险：超过阈值每行罚分 */

  /* ================================================================ 预计算表 */
  var POP = new Array(1024);    /* popcount */
  var LOWB = new Array(1024);   /* 最低置位下标 */
  var BIT = new Array(COLSN);   /* 单列掩码 */
  var GAPM = new Array(COLSN);  /* 只缺本列一格的「满行」掩码 */
  var GD = [];                  /* GD[t][rot] = {minC,maxC,minR,maxR,width,drs,masks,cnt} */
  var KICKT = [];               /* KICKT[t][from*4+to] = [[dx,dy],...] */
  var TABLES_OK = false;

  function initTables() {
    if (TABLES_OK) return;
    var i, c, t, rot, k;
    POP[0] = 0;
    LOWB[0] = -1;
    for (i = 1; i < 1024; i++) { POP[i] = POP[i >> 1] + (i & 1); LOWB[i] = (i & 1) ? 0 : (LOWB[i >> 1] + 1); }
    for (c = 0; c < COLSN; c++) { BIT[c] = 1 << c; GAPM[c] = FULLM ^ (1 << c); }
    for (t = 0; t < 7; t++) {
      var name = PNAME[t];
      var rots = new Array(4);
      for (rot = 0; rot < 4; rot++) {
        var cells = SHAPES[name][rot].cells;
        var minC = 99, maxC = -99, minR = 99, maxR = -99;
        var drs = [], dcs = [];
        for (k = 0; k < cells.length; k++) {
          var rr = cells[k][0], cc = cells[k][1];
          drs.push(rr); dcs.push(cc);
          if (cc < minC) minC = cc;
          if (cc > maxC) maxC = cc;
          if (rr < minR) minR = rr;
          if (rr > maxR) maxR = rr;
        }
        /* 按行合并掩码（相对 minC 列），放置时左移到实际列 */
        var uDr = [], uMask = [];
        for (k = 0; k < drs.length; k++) {
          var dr = drs[k], rel = dcs[k] - minC;
          var found = -1;
          for (var q = 0; q < uDr.length; q++) if (uDr[q] === dr) { found = q; break; }
          if (found < 0) { uDr.push(dr); uMask.push(1 << rel); }
          else uMask[found] |= (1 << rel);
        }
        rots[rot] = {
          minC: minC, maxC: maxC, minR: minR, maxR: maxR,
          width: maxC - minC + 1,
          drs: uDr, masks: uMask, cnt: uDr.length
        };
      }
      GD[t] = rots;
      /* 踢墙表：字符串键 "从" + "到" */
      var kt = kickTable(name);
      var arr = new Array(16);
      for (var from = 0; from < 4; from++) {
        for (var d = 0; d < 2; d++) {
          var to = (from + (d ? 3 : 1)) & 3;
          arr[from * 4 + to] = kt[String(from) + String(to)] || [[0, 0]];
        }
      }
      KICKT[t] = arr;
    }
    TABLES_OK = true;
  }

  /* ================================================================ 模块级缓冲（热路径零分配） */
  var DROPC = new Array(COLSN);    /* 每列最高已填行（TOTR = 空列） */
  var EVALC = new Array(COLSN);    /* 评估用的每列最高已填行 */
  var EVALH = new Array(COLSN);    /* 评估用的每列高度 */
  var SIMB = new Array(TOTR);      /* 落子/消行模拟缓冲 */
  var ROOTB = new Array(TOTR);     /* 根棋盘 */
  var TESTB = new Array(TOTR);     /* 计划校验缓冲 */

  /* 根 BFS 队列 */
  var BFS_MAX = 2200;
  var BFS_ROT = new Array(BFS_MAX), BFS_X = new Array(BFS_MAX), BFS_Y = new Array(BFS_MAX);
  var BFS_PAR = new Array(BFS_MAX), BFS_ACT = new Array(BFS_MAX);
  var BFS_VIS = new Array(4 * 13 * TOTR);
  var BFS_STAMP = 0, BFS_N = 0;
  var ACTNAME = ["left", "right", "soft", "cw", "ccw"];

  /* 根 BFS 落点去重 */
  var PL_VIS = new Array(4 * 12 * TOTR);
  var PL_STAMP = 0;
  var PO_ROT = new Array(256), PO_X = new Array(256), PO_Y = new Array(256), PO_ST = new Array(256);
  var PO_N = 0;

  /* 棋盘池：每次规划重置，避免每次 new Array 造成 GC */
  var BPOOL = [], BPOOL_N = 0;
  function boardGet() {
    if (BPOOL_N < BPOOL.length) return BPOOL[BPOOL_N++];
    var b = new Array(TOTR);
    BPOOL.push(b); BPOOL_N++;
    return b;
  }

  /* 根候选 */
  var RSIZE = 192;
  var R_SCORE = new Array(RSIZE), R_PLAN = new Array(RSIZE);
  var R_PACK = new Array(RSIZE), R_B2B = new Array(RSIZE), R_COMBO = new Array(RSIZE);
  var R_IDX = new Array(RSIZE), R_HOLD = new Array(RSIZE), R_ACC = new Array(RSIZE), R_BOARD = new Array(RSIZE);
  var R_RISE = new Array(RSIZE);
  var RN = 0;

  /* 深层子节点描述（先收集、排序、再物化棋盘） */
  var CMAX = 4096;
  var CD_PAR = new Array(CMAX), CD_ROT = new Array(CMAX), CD_X = new Array(CMAX), CD_Y = new Array(CMAX);
  var CD_ACC = new Array(CMAX), CD_PACK = new Array(CMAX), CD_B2B = new Array(CMAX), CD_COMBO = new Array(CMAX);
  var CD_IDX = new Array(CMAX), CD_HOLD = new Array(CMAX), CD_SCORE = new Array(CMAX), CD_USED = new Array(CMAX);
  var CD_T = new Array(CMAX), CD_RISE = new Array(CMAX);
  var CDN = 0;

  /* 层节点 */
  var LMAX = 64;
  var L_BOARD = new Array(LMAX), L_PACK = new Array(LMAX), L_B2B = new Array(LMAX), L_COMBO = new Array(LMAX);
  var L_IDX = new Array(LMAX), L_HOLD = new Array(LMAX), L_ACC = new Array(LMAX), L_ROOT = new Array(LMAX), L_SCORE = new Array(LMAX);
  var L_RISE = new Array(LMAX);
  var N_BOARD = new Array(LMAX), N_PACK = new Array(LMAX), N_B2B = new Array(LMAX), N_COMBO = new Array(LMAX);
  var N_IDX = new Array(LMAX), N_HOLD = new Array(LMAX), N_ACC = new Array(LMAX), N_ROOT = new Array(LMAX), N_SCORE = new Array(LMAX);
  var N_RISE = new Array(LMAX);

  /* 当前规划上下文 */
  var PCS = new Array(8);        /* 块序列：当前块 + next[0..5] */
  var NPCS = 0;
  var C_RISE = 0;                /* 本拍视野内已吃下、下一块出块前要抬起的垃圾行数 */
  var BEST_SCORE = 0, BEST_PLAN = null;
  var FALLBACK_SCORE = -1e18, FALLBACK_PLAN = null;
  var SIM_LINES = 0, SIM_ATK = 0, SIM_B2B = 0, SIM_COMBO = 0, SIM_PACK = 0, SIM_ATK_PEN = 0;

  /* ================================================================ 基础位运算工具 */
  function masksFromBoard(board, g) {
    for (var r = 0; r < TOTR; r++) {
      var row = board[r], m = 0;
      if (row) for (var c = 0; c < COLSN; c++) if (row[c]) m |= BIT[c];
      g[r] = m;
    }
  }
  function copyBoard(dst, src) {
    for (var r = 0; r < TOTR; r++) dst[r] = src[r];
  }
  /* 从 state.board 提取垃圾格掩码（垃圾格在页面/模拟器里是字符串 "G"，也兼容 {t:"G"}） */
  var GARB_ROWS = new Array(TOTR);
  var GARB_COUNT = 0;
  function garbageFromBoard(board, out) {
    var any = 0, cnt = 0;
    for (var r = 0; r < TOTR; r++) {
      var row = board[r], m = 0;
      if (row) {
        for (var c = 0; c < COLSN; c++) {
          var cell = row[c];
          if (!cell) continue;
          var isG = false;
          if (cell === "G") isG = true;
          else if (typeof cell === "object" && cell.t === "G") isG = true;
          if (isG) { m |= BIT[c]; cnt++; }
        }
      }
      out[r] = m;
      if (m) any = 1;
    }
    GARB_COUNT = cnt;
    return any;
  }
  /* 每列最高已填行 -> DROPC；返回 maxH */
  var DROP_MAXH = 0;
  function computeDropTop(g) {
    var rem = FULLM, r, m, mm, lb, c, maxH = 0;
    for (c = 0; c < COLSN; c++) DROPC[c] = TOTR;
    for (r = 0; r < TOTR; r++) {
      m = g[r];
      if (!m) continue;
      mm = m & rem;
      while (mm) { lb = mm & -mm; c = LOWB[lb]; DROPC[c] = r; mm ^= lb; }
      rem &= ~m;
      if (!rem) break;
    }
    for (c = 0; c < COLSN; c++) { var h = DROPC[c] >= TOTR ? 0 : (TOTR - DROPC[c]); if (h > maxH) maxH = h; }
    DROP_MAXH = maxH;
    return maxH;
  }
  /* 从上方自由下落的落点（假设棋盘是「每列从底向上连续」的，则精确；
     有悬空/空洞时再往下补一次 fits 检查，见各调用点） */
  function dropLanding(t, rot, left) {
    var gd = GD[t][rot], drs = gd.drs, masks = gd.masks, cnt = gd.cnt;
    var y = TOTR;
    for (var k = 0; k < cnt; k++) {
      var mm = masks[k], mt = TOTR, lb, c;
      while (mm) { lb = mm & -mm; c = left + LOWB[lb]; var tv = DROPC[c]; if (tv < mt) mt = tv; mm ^= lb; }
      var yy = mt - 1 - drs[k];
      if (yy < y) y = yy;
    }
    return y;
  }
  function fitsPose(g, t, rot, x, y) {
    var gd = GD[t][rot], left = x + gd.minC;
    if (left < 0 || left + gd.width > COLSN) return false;
    var drs = gd.drs, masks = gd.masks, cnt = gd.cnt;
    for (var k = 0; k < cnt; k++) {
      var rr = y + drs[k];
      if (rr >= TOTR) return false;
      if (rr >= 0 && (g[rr] & (masks[k] << left))) return false;
    }
    return true;
  }
  function fitsSpawn(g, t, x, y) {
    var gd = GD[t][0], left = x + gd.minC;
    if (left < 0 || left + gd.width > COLSN) return false;
    var drs = gd.drs, masks = gd.masks, cnt = gd.cnt;
    for (var k = 0; k < cnt; k++) {
      var rr = y + drs[k];
      if (rr < 0 || rr >= TOTR) return false;
      if (g[rr] & (masks[k] << left)) return false;
    }
    return true;
  }
  function spawnY(g, t) {
    var x0 = (t === O_T) ? 4 : 3, up;
    for (up = 0; up <= SPU; up++) if (fitsSpawn(g, t, x0, BUFR - up)) return BUFR - up;
    return -1;
  }
  /* 从当前姿态硬降到落点（用于 BFS 的每个可达状态） */
  function ghostY(g, t, rot, x, y) {
    var gd = GD[t][rot], left = x + gd.minC;
    if (left < 0 || left + gd.width > COLSN) return -999;
    var y0 = dropLanding(t, rot, left);
    if (y0 < -gd.minR) return -999;
    var yy = (y > y0) ? y : y0;
    while (fitsPose(g, t, rot, x, yy + 1)) yy++;
    if (yy + gd.minR < 0) return -999;
    if (yy + gd.maxR >= TOTR) return -999;
    return yy;
  }

  /* 当前块落子在根层是否清掉了「含垃圾的行」（只用于根候选的挖掘奖励） */
  var SIM_GLINES = 0;
  /* ================================================================ 模拟落子 + 消行
     结果放 SIMB；返回消行数。t/rot/x/y 为引擎坐标。 */
  function simPlace(g, t, rot, x, y) {
    var gd = GD[t][rot], left = x + gd.minC, drs = gd.drs, masks = gd.masks, cnt = gd.cnt;
    var r;
    for (r = 0; r < TOTR; r++) SIMB[r] = g[r];
    for (var k = 0; k < cnt; k++) {
      var rr = y + drs[k];
      if (rr < 0 || rr >= TOTR) continue;
      SIMB[rr] |= (masks[k] << left);
    }
    var lines = 0;
    SIM_GLINES = 0;
    for (k = 0; k < cnt; k++) {
      var r2 = y + drs[k];
      if (r2 >= 0 && r2 < TOTR && SIMB[r2] === FULLM) {
        lines++;
        if (GARB_ROWS !== null && GARB_ROWS[r2]) SIM_GLINES++;
      }
    }
    if (lines > 0) {
      var w = TOTR - 1;
      for (r = TOTR - 1; r >= 0; r--) {
        var v = SIMB[r];
        if (v === FULLM) continue;
        SIMB[w--] = v;
      }
      for (; w >= 0; w--) SIMB[w] = 0;
    }
    SIM_LINES = lines;
    return lines;
  }
  var ATK_BASE = [0, 0, 1, 2, 4];
  function comboAtkOf(c) {
    if (c <= 1) return 0;
    if (c <= 3) return 1;
    if (c <= 11) return 2;
    return 3;
  }
  function isPerfect(g) {
    for (var r = 0; r < TOTR; r++) if (g[r]) return false;
    return true;
  }
  function packRows(pack) {
    var s = 0, p = pack;
    while (p > 0) { s += p & 15; p = p >>> 4; }
    return s;
  }
  function maxHeightOf(g) {
    for (var r = 0; r < TOTR; r++) if (g[r]) return TOTR - r;
    return 0;
  }
  /* 计算这一手的攻击并推进 b2b/combo/待受垃圾队列。
     调用前：C_PACK / C_B2B / C_COMBO 已设好；SIMB 是落完的棋盘，SIM_LINES 是消行数。
     结果写到 SIM_ATK / SIM_B2B / SIM_COMBO / SIM_PACK / SIM_ATK_PEN。 */
  function resolveLock(pieceT) {
    var n = SIM_LINES, b2bPrev = C_B2B, comboPrev = C_COMBO;
    /* 视野里已经吃过垃圾（抬升还没实物压入棋盘）→ 不允许判全消 */
    var perfect = n > 0 ? (C_RISE === 0 && isPerfect(SIMB)) : false;
    var hard = n >= 4 || perfect;
    var isB2B = n > 0 && hard && b2bPrev;
    var extra = n > 0 ? comboAtkOf(comboPrev + 1) : 0;
    var atk = 0;
    if (n > 0) {
      atk = ATK_BASE[n] || 0;
      if (isB2B) atk += 1;
      if (perfect) atk += 5;
      atk += extra;
    }
    var pack = C_PACK;
    var canceled = 0;
    var left = atk;
    while (left > 0 && pack > 0) {
      var w0 = pack & 15;
      if (left >= w0) { left -= w0; canceled += w0; pack = pack >>> 4; }
      else { pack = (pack & ~15) | (w0 - left); canceled += left; left = 0; }
    }
    SIM_ATK = atk;
    SIM_PACK = pack;
    SIM_CANCELED = canceled;
    SIM_B2B = (n > 0) ? hard : b2bPrev;
    SIM_COMBO = (n > 0) ? (comboPrev + 1) : -1;
    /* I 浪费惩罚：低压力、干净局面里把 I 拿去消 1~3 行 */
    if (pieceT === I_T && n > 0 && n < 4) {
      var threat = packRows(pack);
      if (threat <= 0 && comboPrev <= 1 && maxHeightOf(SIMB) <= 9) {
        SIM_ATK_PEN = (n === 1) ? W_IWASTE1 : (n === 2 ? W_IWASTE2 : W_IWASTE3);
      } else SIM_ATK_PEN = 0;
    } else SIM_ATK_PEN = 0;
    return atk;
  }
  var SIM_CANCELED = 0;

  /* ================================================================ 局面评估
     g：行掩码棋盘；rise：本拍视野内已吃下、下一块出块前要抬起的垃圾行数。
     垃圾行不实物压入棋盘（缺口列未知），只作为高度偏移参与惩罚与生成位判定，
     避免「免费井」高估（实物压入会让「缺口列正好是空列」的 1/10 概率被高估）。 */
  function evalBoard(g, b2b, combo, holdT, rise) {
    var c, r, k, m, mm, lb;
    /* 1) 每列最高已填行 */
    var rem = FULLM;
    for (c = 0; c < COLSN; c++) EVALC[c] = TOTR;
    for (r = 0; r < TOTR; r++) {
      m = g[r];
      if (!m) continue;
      mm = m & rem;
      while (mm) { lb = mm & -mm; EVALC[LOWB[lb]] = r; mm ^= lb; }
      rem &= ~m;
      if (!rem) break;
    }
    var maxH = 0, avgH = 0;
    for (c = 0; c < COLSN; c++) {
      var h = EVALC[c] >= TOTR ? 0 : (TOTR - EVALC[c]);
      EVALH[c] = h; avgH += h;
      if (h > maxH) maxH = h;
    }
    avgH = avgH / COLSN;
    var effMaxH = maxH + (rise | 0);
    var avgEffH = avgH + (rise | 0);

    /* 2) 洞 / 洞深 / 含洞行 */
    var seen = 0, holes = 0, hDepth = 0, hDepth2 = 0, holeRows = 0;
    for (r = 0; r < TOTR; r++) {
      m = g[r];
      var hd = seen & ~m & FULLM;
      if (hd) { holes += POP[hd]; holeRows++; }
      seen |= m;
    }
    if (holes > 0) {
      for (c = 0; c < COLSN; c++) {
        var top = EVALC[c];
        if (top >= TOTR) continue;
        var above = 1;
        for (r = top + 1; r < TOTR; r++) {
          if (g[r] & BIT[c]) above++;
          else {
            var dep = above > 8 ? 8 : above;
            hDepth += dep; hDepth2 += dep * dep;
          }
        }
      }
    }

    /* 3) 行/列跳变（只看从堆顶往下的行，避免把堆顶轮廓算两遍） */
    var rowTrans = 0, colTrans = 0;
    var startRow = TOTR - maxH;
    for (r = startRow; r < TOTR; r++) {
      m = g[r];
      rowTrans += POP[(m ^ (m << 1)) & FULLM] + ((m >> (COLSN - 1)) & 1);
    }
    for (r = startRow + 1; r < TOTR; r++) colTrans += POP[g[r] ^ g[r - 1]];
    if (maxH > 0) colTrans += POP[g[TOTR - 1]];

    /* 4) 井列选择：相邻列最小高度 - 本列高度（>=0 的坑），并带井就绪行 */
    var bestWellScore = -99999, bestWell = -1, bestWellRdy = 0;
    for (c = 0; c < COLSN; c++) {
      var lp = (c > 0) ? EVALH[c - 1] : EVALH[c + 1];
      var rp = (c < COLSN - 1) ? EVALH[c + 1] : EVALH[c - 1];
      var adj = (lp < rp) ? lp : rp;
      var pit = adj - EVALH[c];
      if (pit < 0) pit = 0;
      if (pit > 4) pit = 4;
      if (pit <= 0) {
        if (bestWell < 0 && EVALH[c] <= 1) { bestWell = c; bestWellScore = 0; }
        continue;
      }
      var rdy = 0, gm = GAPM[c];
      for (k = 0; k < 4; k++) { if (g[TOTR - 1 - k] === gm) rdy++; else break; }
      /* 井列必须完全空（height 0）I 才能垂直进入；否则就绪行只是「潜在」价值 */
      var blocked = EVALH[c] > 0;
      var sc = pit * W_PIT + rdy * W_READY * (blocked ? 0.35 : 1);
      if (sc > bestWellScore) { bestWellScore = sc; bestWell = c; bestWellRdy = rdy; }
    }
    if (bestWell < 0) bestWell = 0;

    /* 台阶（井列两侧豁免） */
    var bump1 = 0, bump2 = 0;
    for (c = 0; c < COLSN - 1; c++) {
      if (c === bestWell || c + 1 === bestWell) continue;
      var dh = EVALH[c] - EVALH[c + 1];
      if (dh < 0) dh = -dh;
      bump1 += dh;
      var d5 = dh > 5 ? 5 : dh;
      bump2 += d5 * d5;
    }

    /* 5) 非井列的深坑罚分 */
    var pitPen = 0;
    for (c = 0; c < COLSN; c++) {
      if (c === bestWell) continue;
      var lp2 = (c > 0) ? EVALH[c - 1] : EVALH[c + 1];
      var rp2 = (c < COLSN - 1) ? EVALH[c + 1] : EVALH[c - 1];
      var adj2 = (lp2 < rp2) ? lp2 : rp2;
      var pit2 = adj2 - EVALH[c];
      if (pit2 >= 3) pitPen += (pit2 - 2);
    }

    /* 6) 汇总 */
    var s = 0;
    s += bestWellScore;
    if (bestWellRdy >= 4 && effMaxH < 12) s += W_READY4;
    s -= W_HOLE * holes + W_HDEPTH * hDepth + W_HDEPTH2 * hDepth2 + W_HOLEROW * holeRows;
    s -= W_ROWTRANS * rowTrans + W_COLTRANS * colTrans;
    s -= W_BUMP * bump1 + W_BUMP2 * bump2 + W_PIT_PEN * pitPen;
    s -= W_AVGH * avgEffH;
    if (effMaxH > 13) { var d1 = effMaxH - 13; s -= W_HIGH_D * d1 + W_HIGH_D2 * d1 * d1; }
    if (effMaxH >= 16) { var d2v = effMaxH - 16; s -= W_HIGH16 * d2v * d2v; }
    if (effMaxH >= 19) { var d3 = effMaxH - 19; s -= W_HIGH19 * d3 + W_HIGH19_2 * d3 * d3; }
    /* 攻击链状态 */
    if (b2b) s += W_B2B;
    if (combo > 1) s += W_COMBO * (combo > 5 ? 5 : combo);
    /* HOLD 里的 I */
    if (holdT === I_T) s += (effMaxH < 14) ? W_HOLD_I : W_HOLD_I_HI;
    /* 调试信息 */
    EV_HOLES = holes; EV_MAXH = maxH; EV_WELL = bestWell; EV_READY = bestWellRdy;
    return s;
  }
  var EV_HOLES = 0, EV_MAXH = 0, EV_WELL = -1, EV_READY = 0;

  /* 生成位检查（考虑抽升 lift 行：抬升后新行 r' 对应原行 r'+lift） */
  function canSpawnLift(g, t, lift, clutch) {
    var x0 = (t === O_T) ? 4 : 3, up, y, q, rr;
    var gd = GD[t][0], left = x0 + gd.minC;
    if (left < 0 || left + gd.width > COLSN) return false;
    var drs = gd.drs, masks = gd.masks, cnt = gd.cnt;
    var pass, y0, y1;
    for (pass = 0; pass < 2; pass++) {
      if (pass === 1 && !clutch) break;
      y0 = (pass === 0) ? (BUFR - SPU) : 0;
      y1 = (pass === 0) ? BUFR : (BUFR - SPU - 1);
      for (y = y0; y <= y1; y++) {
        var ok = true;
        for (q = 0; q < cnt; q++) {
          rr = y + drs[q] + lift;
          if (rr >= TOTR) { ok = false; break; }   /* 落到新垃圾行里 = 放不下 */
          if (rr >= 0 && (g[rr] & (masks[q] << left))) { ok = false; break; }
        }
        if (ok) return true;
      }
    }
    return false;
  }

  /* ================================================================ 根层 BFS */
  function bfsKey(rot, x, y) { return ((rot * 13 + (x + 2)) * TOTR + y) | 0; }
  function placeKey(rot, left, y) { return ((rot * COLSN + left) * TOTR + y) | 0; }

  function bfsPush(rot, x, y, par, act) {
    var key = bfsKey(rot, x, y);
    if (BFS_VIS[key] === BFS_STAMP) return;
    if (BFS_N >= BFS_MAX) return;
    BFS_VIS[key] = BFS_STAMP;
    BFS_ROT[BFS_N] = rot; BFS_X[BFS_N] = x; BFS_Y[BFS_N] = y;
    BFS_PAR[BFS_N] = par; BFS_ACT[BFS_N] = act;
    BFS_N++;
  }
  /* 从 (rot0,x0,y0) 出发 BFS 找全部可达落点（去重）。结果写 PO_*。 */
  function rootBfs(g, t, rot0, x0, y0) {
    BFS_STAMP++;
    BFS_N = 0;
    PL_STAMP++;
    PO_N = 0;
    bfsPush(rot0, x0, y0, -1, -1);
    var head = 0;
    while (head < BFS_N) {
      var rot = BFS_ROT[head], x = BFS_X[head], y = BFS_Y[head];
      var gy = ghostY(g, t, rot, x, y);
      if (gy !== -999) {
        var gd = GD[t][rot], left = x + gd.minC;
        var pk = placeKey(rot, left, gy);
        if (PL_VIS[pk] !== PL_STAMP) {
          PL_VIS[pk] = PL_STAMP;
          if (PO_N < 256) { PO_ROT[PO_N] = rot; PO_X[PO_N] = x; PO_Y[PO_N] = gy; PO_ST[PO_N] = head; PO_N++; }
        }
      }
      if (fitsPose(g, t, rot, x - 1, y)) bfsPush(rot, x - 1, y, head, 0);
      if (fitsPose(g, t, rot, x + 1, y)) bfsPush(rot, x + 1, y, head, 1);
      if (fitsPose(g, t, rot, x, y + 1)) bfsPush(rot, x, y + 1, head, 2);
      if (t !== O_T) {
        var to = (rot + 1) & 3;
        var tab = KICKT[t][rot * 4 + to];
        for (var i = 0; i < tab.length; i++) {
          var kx = x + tab[i][0], ky = y + tab[i][1];
          if (fitsPose(g, t, to, kx, ky)) { bfsPush(to, kx, ky, head, 3); break; }
        }
        var to2 = (rot + 3) & 3;
        var tab2 = KICKT[t][rot * 4 + to2];
        for (var j = 0; j < tab2.length; j++) {
          var kx2 = x + tab2[j][0], ky2 = y + tab2[j][1];
          if (fitsPose(g, t, to2, kx2, ky2)) { bfsPush(to2, kx2, ky2, head, 4); break; }
        }
      }
      head++;
    }
    return PO_N;
  }
  /* 把 BFS 状态链还原成动作数组（不含 hard） */
  var PATHBUF = new Array(64);
  function rebuildPath(stateIdx) {
    var n = 0, idx = stateIdx;
    while (idx >= 0 && BFS_PAR[idx] >= 0 && n < 60) {
      PATHBUF[n++] = BFS_ACT[idx];
      idx = BFS_PAR[idx];
    }
    var out = [];
    for (var i = n - 1; i >= 0; i--) out.push(ACTNAME[PATHBUF[i]]);
    return out;
  }

  /* ================================================================ 搜索核心 */
  var C_PACK = 0, C_B2B = 0, C_COMBO = 0, C_ACC = 0;
  var C_ROOT = -1;      /* 深层：根候选下标；根层：-1 */
  var C_PARENT = -1;    /* 深层：父节点下标 */
  var C_LEAF = false;   /* 这一层是否是最后一层 */
  var CUR_BOARD = null;

  function updateBest(score, plan) {
    if (score > BEST_SCORE) { BEST_SCORE = score; BEST_PLAN = plan; }
  }

  /* 处理一次落子（根层与深层共用）。
     返回 0=死/非法（丢弃）、1=已作为叶节点/失败处理、2=已收集为待展开子节点。 */
  function processPlacement(t, rot, x, y, nIdx, nHold, plan) {
    simPlace(C_PARENT >= 0 ? L_BOARD[C_PARENT] : CUR_BOARD, t, rot, x, y);
    resolveLock(t);
    var atk2 = SIM_ATK - SIM_ATK_PEN;
    var acc2 = C_ACC + atk2;
    var b2b2 = SIM_B2B, combo2 = SIM_COMBO, pack2 = SIM_PACK;
    var rise2 = C_RISE;
    var planOut = (C_ROOT === -1) ? plan : R_PLAN[C_ROOT];
    if (!planOut) planOut = plan;
    var bonus = 0;

    if (SIM_LINES === 0 && C_PACK !== 0) {
      /* 0 消行 → 吃下最老一波：本拍视野里按「下一块出块前抬升 rise 行」建模。
         垃圾行不实物压入（缺口列随机且下一拍才可见；实物压入会高估免费井），
         只把高度偏移、生成位、顶出风险算进去 —— 与已验证的深搜口径一致。 */
      var R = C_PACK & 15;
      if (R <= 0) R = 1;
      rise2 = C_RISE + R;
      pack2 = C_PACK >>> 4;
      if (rise2 >= TOTR) return 0;                      /* 抬到矩阵顶 = 死 */
      for (var rr = 0; rr < rise2; rr++) if (SIMB[rr]) return 0;   /* 顶部被挤掉的行有块 = 顶出 */
      var eMax = DROP_MAXH + C_RISE;
      var eAvg = (DROP_MAXH >= 0) ? DROP_MAXH : 0;      /* 占位，下面用 parent 均高近似 */
      var hz = (eMax > W_EAT_HL) ? (eMax - W_EAT_HL) : 0;
      bonus -= R * (eMax * W_EAT_AVG * 0.5 + hz * W_EAT_H);
      /* 场上已经有没清的垃圾时，再吃一波极易叠成「垃圾千层饼」→ 重罚 */
      if (C_ROOT === -1 && GARB_COUNT > 0) bonus -= W_EAT_WITH_G;
    }
    /* 下一块生成检查（本手消行才允许 Clutch；吃垃圾的抬升量也要算进去） */
    var nt = (nIdx < NPCS) ? PCS[nIdx] : -1;
    if (nt >= 0 && !canSpawnLift(SIMB, nt, rise2, SIM_LINES > 0)) return 0;

    /* 根层：清掉含垃圾的行 → 挖掘奖励（鼓励把缺口填掉/把垃圾行清走） */
    if (C_ROOT === -1 && SIM_GLINES > 0) bonus += SIM_GLINES * W_DIG;
    /* 消行取消掉待受垃圾 → 防御奖励（堆越高、波越大越值） */
    if (SIM_LINES > 0 && SIM_CANCELED > 0) {
      var threat = packRows(C_PACK);
      var hAbove = (DROP_MAXH > 7) ? (DROP_MAXH - 7) : 1;
      bonus += SIM_CANCELED * (hAbove * W_CANCEL_H * 5 + (threat >= W_THREAT_HEAVY ? W_CANCEL_THREAT : 0));
    }
    var sc = acc2 * W_ATK + evalBoard(SIMB, b2b2, combo2, nHold, rise2) + bonus;
    if (C_LEAF) { updateBest(sc, planOut); return 1; }
    if (C_ROOT === -1) {
      /* 根候选：立刻物化棋盘（根候选数少） */
      if (RN >= RSIZE) return 1;
      var bd = boardGet();
      copyBoard(bd, SIMB);
      R_SCORE[RN] = sc; R_PLAN[RN] = planOut;
      R_PACK[RN] = pack2; R_B2B[RN] = b2b2; R_COMBO[RN] = combo2;
      R_IDX[RN] = nIdx; R_HOLD[RN] = nHold; R_ACC[RN] = acc2; R_BOARD[RN] = bd; R_RISE[RN] = rise2;
      RN++;
      if (sc > FALLBACK_SCORE) { FALLBACK_SCORE = sc; FALLBACK_PLAN = planOut; }
      return 2;
    }
    /* 深层子节点描述 */
    if (CDN >= CMAX) return 1;
    CD_PAR[CDN] = C_PARENT; CD_ROT[CDN] = rot; CD_X[CDN] = x; CD_Y[CDN] = y;
    CD_ACC[CDN] = acc2; CD_PACK[CDN] = pack2; CD_B2B[CDN] = b2b2; CD_COMBO[CDN] = combo2;
    CD_IDX[CDN] = nIdx; CD_HOLD[CDN] = nHold; CD_SCORE[CDN] = sc; CD_T[CDN] = t;
    CD_RISE[CDN] = rise2; CD_USED[CDN] = false;
    CDN++;
    return 2;
  }

  /* 根层：当前块 / HOLD 换块 */
  function buildRoots(state) {
    var curT = PIDX[state.cur.type];
    if (curT === undefined) return false;
    NPCS = 0;
    PCS[NPCS++] = curT;
    var nxt = state.next || [];
    for (var i = 0; i < nxt.length && NPCS < 7; i++) {
      var ti = PIDX[nxt[i]];
      if (ti !== undefined) PCS[NPCS++] = ti;
    }
    var holdT = (state.hold && PIDX[state.hold] !== undefined) ? PIDX[state.hold] : -1;
    var g = ROOTB;
    masksFromBoard(state.board, g);
    garbageFromBoard(state.board, GARB_ROWS);
    var curRot = state.cur.rot | 0, curX = state.cur.x | 0, curY = state.cur.y | 0;
    if (curRot < 0 || curRot > 3) curRot = 0;
    C_PACK = 0;
    var waves = state.garbageWaves || [];
    for (var wi = 0; wi < waves.length && wi < 8; wi++) {
      var wv = waves[wi] | 0;
      if (wv > 15) wv = 15;
      if (wv < 0) wv = 0;
      C_PACK |= (wv << (wi * 4));
    }
    C_B2B = !!state.b2b;
    C_COMBO = (state.combo === undefined) ? -1 : (state.combo | 0);
    C_ACC = 0;
    C_ROOT = -1; C_PARENT = -1; C_RISE = 0;
    RN = 0;
    BEST_SCORE = -1e18; BEST_PLAN = null;

    /* --- 分支 1：直接打当前块 --- */
    computeDropTop(g);
    rootBfs(g, curT, curRot, curX, curY);
    var pcount = PO_N, pi;
    for (pi = 0; pi < pcount; pi++) {
      var path = rebuildPath(PO_ST[pi]);
      path.push("hard");
      C_PARENT = -1; CUR_BOARD = g; C_LEAF = (DEPTH <= 1);
      processPlacement(curT, PO_ROT[pi], PO_X[pi], PO_Y[pi], 1, holdT, path);
    }
    /* --- 分支 2：HOLD 换块 --- */
    var canHold = (state.canHold === undefined) ? true : !!state.canHold;
    if (canHold) {
      var sw = -1, nIdx2 = -1;
      if (holdT >= 0) { sw = holdT; nIdx2 = 1; }
      else if (NPCS >= 2) { sw = PCS[1]; nIdx2 = 2; }
      if (sw >= 0) {
        var sy = spawnY(g, sw);
        if (sy >= 0) {
          var sx = (sw === O_T) ? 4 : 3;
          computeDropTop(g);
          rootBfs(g, sw, 0, sx, sy);
          var pc2 = PO_N;
          for (pi = 0; pi < pc2; pi++) {
            var p2 = rebuildPath(PO_ST[pi]);
            p2.push("hard");
            p2.unshift("hold");
            C_PARENT = -1; CUR_BOARD = g; C_LEAF = (DEPTH <= 1);
            processPlacement(sw, PO_ROT[pi], PO_X[pi], PO_Y[pi], nIdx2, curT, p2);
          }
        }
      }
    }
    return RN > 0 || BEST_PLAN !== null;
  }

  /* 从根候选里取前 ROOT_KEEP 个物化成第 1 层 */
  function seedLayer() {
    var k, i, m = RN;
    var keep = (m < ROOT_KEEP) ? m : ROOT_KEEP;
    for (k = 0; k < keep; k++) {
      var best = -1, bestSc = -1e18;
      for (i = 0; i < m; i++) {
        if (R_SCORE[i] > bestSc) { bestSc = R_SCORE[i]; best = i; }
      }
      if (best < 0) break;
      R_SCORE[best] = -1e18;
      L_BOARD[k] = R_BOARD[best]; L_PACK[k] = R_PACK[best]; L_B2B[k] = R_B2B[best];
      L_COMBO[k] = R_COMBO[best]; L_IDX[k] = R_IDX[best]; L_HOLD[k] = R_HOLD[best];
      L_ACC[k] = R_ACC[best]; L_SCORE[k] = bestSc; L_ROOT[k] = best; L_RISE[k] = R_RISE[best];
    }
    return keep;
  }

  /* 展开一层：把当前层节点推进到下一层 */
  function expandLayer(count, d) {
    var i, k;
    CDN = 0;
    var isLeaf = (d >= DEPTH);
    for (i = 0; i < count; i++) {
      var g = L_BOARD[i];
      var idx = L_IDX[i];
      if (idx >= NPCS) continue;
      var t = PCS[idx];
      computeDropTop(g);
      C_PACK = L_PACK[i]; C_B2B = L_B2B[i]; C_COMBO = L_COMBO[i]; C_ACC = L_ACC[i];
      C_ROOT = L_ROOT[i]; C_PARENT = i; C_LEAF = isLeaf; C_RISE = L_RISE[i];
      /* 正常打这块（硬降 + 真实下落补深：可塞进 1 格宽垃圾缺口/屋檐下） */
      var rl = ROTN[t];
      for (var ri = 0; ri < rl.length; ri++) {
        var rot = rl[ri], gd = GD[t][rot];
        for (var left = 0; left + gd.width <= COLSN; left++) {
          var y = dropLanding(t, rot, left);
          if (y + gd.minR < 0) continue;
          while (fitsPose(g, t, rot, left - gd.minC, y + 1)) y++;
          if (y + gd.maxR >= TOTR) continue;
          processPlacement(t, rot, left - gd.minC, y, idx + 1, L_HOLD[i], null);
        }
      }
      /* 换牌分支：hold 里有块就打出来；hold 空且当前是 I 时先把 I 存起来 */
      if (L_HOLD[i] >= 0) {
        var sw = L_HOLD[i], swi = ROTN[sw], swHold = t;
        for (var rj = 0; rj < swi.length; rj++) {
          var rot2 = swi[rj], gd2 = GD[sw][rot2];
          for (var left2 = 0; left2 + gd2.width <= COLSN; left2++) {
            var y2 = dropLanding(sw, rot2, left2);
            if (y2 + gd2.minR < 0) continue;
            while (fitsPose(g, sw, rot2, left2 - gd2.minC, y2 + 1)) y2++;
            if (y2 + gd2.maxR >= TOTR) continue;
            processPlacement(sw, rot2, left2 - gd2.minC, y2, idx + 1, swHold, null);
          }
        }
      } else if (t === I_T && idx + 1 < NPCS) {
        var nx = PCS[idx + 1], nxi = ROTN[nx];
        for (var rk = 0; rk < nxi.length; rk++) {
          var rot3 = nxi[rk], gd3 = GD[nx][rot3];
          for (var left3 = 0; left3 + gd3.width <= COLSN; left3++) {
            var y3 = dropLanding(nx, rot3, left3);
            if (y3 + gd3.minR < 0) continue;
            while (fitsPose(g, nx, rot3, left3 - gd3.minC, y3 + 1)) y3++;
            if (y3 + gd3.maxR >= TOTR) continue;
            processPlacement(nx, rot3, left3 - gd3.minC, y3, idx + 2, I_T, null);
          }
        }
      }
    }
    if (isLeaf) return 0;
    /* 选前 BEAM 个子节点物化 */
    var keep = (CDN < BEAM) ? CDN : BEAM;
    var outN = 0;
    for (k = 0; k < keep; k++) {
      var best = -1, bestSc = -1e18;
      for (i = 0; i < CDN; i++) {
        if (!CD_USED[i] && CD_SCORE[i] > bestSc) { bestSc = CD_SCORE[i]; best = i; }
      }
      if (best < 0) break;
      CD_USED[best] = true;
      var par = CD_PAR[best];
      var parBoard = L_BOARD[par];
      /* 物化棋盘：父盘 + 落子 + 消行 */
      simPlace(parBoard, CD_T[best], CD_ROT[best], CD_X[best], CD_Y[best]);
      var nb = boardGet();
      copyBoard(nb, SIMB);
      N_BOARD[outN] = nb; N_PACK[outN] = CD_PACK[best]; N_B2B[outN] = CD_B2B[best];
      N_COMBO[outN] = CD_COMBO[best]; N_IDX[outN] = CD_IDX[best]; N_HOLD[outN] = CD_HOLD[best];
      N_ACC[outN] = CD_ACC[best]; N_ROOT[outN] = L_ROOT[par]; N_SCORE[outN] = bestSc; N_RISE[outN] = CD_RISE[best];
      outN++;
    }
    return outN;
  }

  /* ================================================================ 计划校验
     用与引擎完全一致的规则把计划重放一遍，确保最后确实硬降锁定。 */
  function verifyPlan(g0, curT, curRot, curX, curY, holdT, canHold, plan) {
    try {
      var g = TESTB;
      copyBoard(g, g0);
      var t = curT, rot = curRot, x = curX, y = curY, hold = holdT, canH = !!canHold;
      var nxt = [];
      for (var i = 1; i < NPCS; i++) nxt.push(PCS[i]);
      for (var a = 0; a < plan.length; a++) {
        var act = plan[a];
        if (act === "left") { if (fitsPose(g, t, rot, x - 1, y)) x--; }
        else if (act === "right") { if (fitsPose(g, t, rot, x + 1, y)) x++; }
        else if (act === "soft") { if (fitsPose(g, t, rot, x, y + 1)) y++; }
        else if (act === "cw" || act === "ccw") {
          if (t === O_T) continue;
          var dir = (act === "cw") ? 1 : 3;
          var to = (rot + dir) & 3;
          var tab = KICKT[t][rot * 4 + to];
          for (var k = 0; k < tab.length; k++) {
            var nx2 = x + tab[k][0], ny2 = y + tab[k][1];
            if (fitsPose(g, t, to, nx2, ny2)) { x = nx2; y = ny2; rot = to; break; }
          }
        } else if (act === "hold") {
          if (!canH) return false;
          var sw = -1;
          if (hold >= 0) { sw = hold; }
          else if (nxt.length) { sw = nxt[0]; nxt.shift(); }
          if (sw < 0) return false;
          hold = t; t = sw; rot = 0;
          var sy = spawnY(g, t);
          if (sy < 0) return false;
          x = (t === O_T) ? 4 : 3; y = sy;
          canH = false;
        } else if (act === "hard") {
          var gy = ghostY(g, t, rot, x, y);
          if (gy === -999) return false;
          simPlace(g, t, rot, x, gy);
          return true;
        }
      }
      return false;
    } catch (e) { return false; }
  }

  /* ================================================================ 主流程 */
  function computePlan(state) {
    initTables();
    BPOOL_N = 0; RN = 0; CDN = 0;
    C_PACK = 0; C_B2B = false; C_COMBO = -1; C_ACC = 0;
    C_ROOT = -1; C_PARENT = -1; C_LEAF = false; C_RISE = 0;
    BEST_SCORE = -1e18; BEST_PLAN = null;
    FALLBACK_SCORE = -1e18; FALLBACK_PLAN = null;
    CUR_BOARD = null;

    var ok = buildRoots(state);
    if (!ok) return ["hard"];

    if (DEPTH > 1 && RN > 0) {
      var count = seedLayer();
      for (var d = 2; d <= DEPTH && count > 0; d++) {
        var nextCount = expandLayer(count, d);
        for (var i = 0; i < nextCount; i++) {
          L_BOARD[i] = N_BOARD[i]; L_PACK[i] = N_PACK[i]; L_B2B[i] = N_B2B[i];
          L_COMBO[i] = N_COMBO[i]; L_IDX[i] = N_IDX[i]; L_HOLD[i] = N_HOLD[i];
          L_ACC[i] = N_ACC[i]; L_ROOT[i] = N_ROOT[i]; L_SCORE[i] = N_SCORE[i]; L_RISE[i] = N_RISE[i];
        }
        count = nextCount;
      }
    }
    if (BEST_PLAN && BEST_PLAN.length) return BEST_PLAN;
    if (FALLBACK_PLAN && FALLBACK_PLAN.length) return FALLBACK_PLAN;
    return ["hard"];
  }

  /* ================================================================ 对外入口 */
  function aiASimplePlan(state) {
    if (!state || !state.cur || !state.board) return ["hard"];
    var plan = null;
    try {
      plan = computePlan(state);
    } catch (e) {
      try { if (typeof console !== "undefined" && console.log) console.log("[DeepSeek-Quad] " + ((e && e.stack) || e)); } catch (e2) {}
      plan = ["hard"];
    }
    if (!plan || !plan.length) plan = ["hard"];
    if (plan[plan.length - 1] !== "hard") plan.push("hard");
    /* 可执行性校验：不可执行就退回硬降（一定合法） */
    try {
      initTables();
      var g = TESTB;
      masksFromBoard(state.board, g);
      var curT = PIDX[state.cur.type];
      if (curT === undefined) return ["hard"];
      var holdT = (state.hold && PIDX[state.hold] !== undefined) ? PIDX[state.hold] : -1;
      NPCS = 0; PCS[NPCS++] = curT;
      var nxt = state.next || [];
      for (var i = 0; i < nxt.length && NPCS < 7; i++) { var ti = PIDX[nxt[i]]; if (ti !== undefined) PCS[NPCS++] = ti; }
      if (!verifyPlan(g, curT, state.cur.rot | 0, state.cur.x | 0, state.cur.y | 0, holdT,
        (state.canHold === undefined) ? true : !!state.canHold, plan)) return ["hard"];
    } catch (e3) { return ["hard"]; }
    return plan;
  }

  /* 实验室页可视化：井列 + I-only 凹槽统计 */
  function aiASimpleMeta(state) {
    if (!state || !state.board) return null;
    try {
      initTables();
      var g = ROOTB;
      masksFromBoard(state.board, g);
      computeDropTop(g);
      evalBoard(g, false, -1, -1, 0);
      var well = EV_WELL;
      var left = 0, right = 0, regL = 0, regR = 0, totalReg = 0;
      for (var c = 0; c < COLSN; c++) {
        var h = DROPC[c] >= TOTR ? 0 : (TOTR - DROPC[c]);
        var hp = (c > 0) ? (DROPC[c - 1] >= TOTR ? 0 : TOTR - DROPC[c - 1]) : h;
        var hn = (c < COLSN - 1) ? (DROPC[c + 1] >= TOTR ? 0 : TOTR - DROPC[c + 1]) : h;
        var dd = (hp < hn ? hp : hn) - h;
        if (dd < 3) continue;
        totalReg++;
        if (c === well) continue;
        if (c < well) { left += dd; regL++; } else { right += dd; regR++; }
      }
      return { well: well, left: left, right: right, regL: regL, regR: regR, regions: regL + regR, totalRegions: totalReg };
    } catch (e) { return null; }
  }

  /* 落点预览：第一块按真实计划推演，后续块用单步最优（同评估口径） */
  function aiASimplePreview(state, count, plan) {
    if (!state || !state.cur || !state.board) return [];
    try {
      initTables();
      count = count | 0; if (count < 1) count = 1; if (count > 4) count = 4;
      var acts = (plan || []).slice();
      if (!acts.length) return [];
      var g = TESTB;
      masksFromBoard(state.board, g);
      var curT = PIDX[state.cur.type];
      if (curT === undefined) return [];
      var rot = state.cur.rot | 0, x = state.cur.x | 0, y = state.cur.y | 0;
      var hold = (state.hold && PIDX[state.hold] !== undefined) ? PIDX[state.hold] : -1;
      var q = [];
      var nxt = state.next || [];
      for (var i = 0; i < nxt.length; i++) { var ti = PIDX[nxt[i]]; if (ti !== undefined) q.push(ti); }
      var canH = (state.canHold === undefined) ? true : !!state.canHold;
      var out = [];
      var t = curT;
      for (var a = 0; a < acts.length; a++) {
        var act = acts[a];
        if (act === "left") { if (fitsPose(g, t, rot, x - 1, y)) x--; }
        else if (act === "right") { if (fitsPose(g, t, rot, x + 1, y)) x++; }
        else if (act === "soft") { if (fitsPose(g, t, rot, x, y + 1)) y++; }
        else if (act === "cw" || act === "ccw") {
          if (t === O_T) continue;
          var dir = (act === "cw") ? 1 : 3, to = (rot + dir) & 3;
          var tab = KICKT[t][rot * 4 + to];
          for (var k = 0; k < tab.length; k++) {
            if (fitsPose(g, t, to, x + tab[k][0], y + tab[k][1])) { x += tab[k][0]; y += tab[k][1]; rot = to; break; }
          }
        } else if (act === "hold") {
          if (!canH) continue;
          var sw = (hold >= 0) ? hold : (q.length ? q.shift() : -1);
          if (sw < 0) continue;
          hold = t; t = sw; rot = 0;
          var sy = spawnY(g, t);
          if (sy < 0) return out;
          x = (t === O_T) ? 4 : 3; y = sy; canH = false;
        } else if (act === "hard") {
          var gy = ghostY(g, t, rot, x, y);
          if (gy === -999) return out;
          out.push({ type: PNAME[t], rot: rot, x: x, y: gy });
          simPlace(g, t, rot, x, gy);
          copyBoard(g, SIMB);
          break;
        }
      }
      if (out.length !== 1) return out;
      var holdT = hold;
      for (var step = 1; step < count; step++) {
        var nt2 = (q.length ? q.shift() : -1);
        if (nt2 < 0) break;
        computeDropTop(g);
        var bestSc = -1e18, bestRot = 0, bestX = 0, bestY = 0, found = false;
        var rl = ROTN[nt2];
        for (var ri = 0; ri < rl.length; ri++) {
          var r2 = rl[ri], gd = GD[nt2][r2];
          for (var left = 0; left + gd.width <= COLSN; left++) {
            var yy = dropLanding(nt2, r2, left);
            if (yy + gd.minR < 0) continue;
            while (fitsPose(g, nt2, r2, left - gd.minC, yy + 1)) yy++;
            if (yy + gd.maxR >= TOTR) continue;
            simPlace(g, nt2, r2, left - gd.minC, yy);
            var sc = evalBoard(SIMB, false, -1, holdT, 0);
            if (sc > bestSc) { bestSc = sc; bestRot = r2; bestX = left - gd.minC; bestY = yy; found = true; }
          }
        }
        if (!found) break;
        out.push({ type: PNAME[nt2], rot: bestRot, x: bestX, y: bestY });
        simPlace(g, nt2, bestRot, bestX, bestY);
        copyBoard(g, SIMB);
      }
      return out;
    } catch (e) { return []; }
  }

  /* 调试出口（不影响正式行为；实验室/浏览器里可看内部分数） */
  function debugState() {
    return {
      rn: RN, bestScore: BEST_SCORE, bestPlan: BEST_PLAN, fallbackScore: FALLBACK_SCORE,
      fallbackPlan: FALLBACK_PLAN, depth: DEPTH, beam: BEAM, rootKeep: ROOT_KEEP, npcs: NPCS,
      lastEval: { holes: EV_HOLES, maxH: EV_MAXH, well: EV_WELL, ready: EV_READY }
    };
  }

  try { window.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { globalThis.aiASimplePlan = aiASimplePlan; } catch (e) {}
  try { window.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { globalThis.aiASimpleMeta = aiASimpleMeta; } catch (e) {}
  try { window.aiASimplePreview = aiASimplePreview; } catch (e) {}
  try { globalThis.aiASimplePreview = aiASimplePreview; } catch (e) {}
  try { window.__deepseekQuadDebug = { plan: computePlan, evalBoard: evalBoard, debug: debugState }; } catch (e) {}
  try { globalThis.__deepseekQuadDebug = { plan: computePlan, evalBoard: evalBoard, debug: debugState }; } catch (e) {}
})();

/* ====================== 简单规划器源码结束 ====================== */

  var fn = (typeof aiASimplePlan === "function") ? aiASimplePlan
         : ((typeof window !== "undefined" && window.aiASimplePlan) || (typeof globalThis !== "undefined" && globalThis.aiASimplePlan) || null);
  if(typeof fn !== "function") throw new Error("简单规划器源码没有导出 aiASimplePlan");
  var plan = [];
  MatchBot.install({
    name: "DeepSeek-Quad（内置对战 BOT）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length){
        try{ plan = fn(state) || ["hard"]; }
        catch(e){ try{ console.warn("[" + logTag + "] 规划异常，硬降兜底", e); }catch(_){} plan = ["hard"]; }
      }
      return plan.shift() || null;
    }
  });
})();
