/* 对战离线模拟器 · 核心库
   ============================================================================
   目的：把「实验室页 AI-A（左） vs 对手（右）」的整局对战压到秒级 Node 运行，
   用于简单攻击型 AI-A 的快速 A/B。规则逐条对齐 src/shared/engine.js：

   - 0G 对战（人机对战固定零重力）；每块靠计划动作/硬降落地；实验室页 15ms/动作。
   - 攻击表 attackLines（四消4 / TSD4 / TST6 / B2B+1 / 全消+5 / combo 附加）。
   - 攻击先抵消自己待受攻击队列最老一波，剩余压给对手；0 消行吃下自己最老一波，
     下一块出块前整波抬起（一波内同缺口列）。
   - 同序列：两侧从同一条 7-bag 序列按各自游标取块（= 实验室「同序列」选项）。
   - 领先节流：任一侧多放 2 块就等对手（这里用每轮各走一块近似，见 runGame 注释）。
   - 垃圾随机流：engine garbRand 同款 xorshift32(seed ^ 0x9E3779B9)。

   规划器适配：
     - current：sandbox 里的 src/shared/bot/ 模块拼接（= AI-A 内置规划器，可开 portfolio）
     - simple：src/shared/deepseek-quad.js（新写简单攻击型 AI-A，暴露 aiASimplePlan(state)）
     - cc：Cold Clear wasm（页面「对手 AI: Cold Clear」同款转换层）
     - oldbot：bots/AI-A-BOT.js（旧版 AI-A，逐动作 next(state) 接口）
     - script:路径：其它 planner 快照文件（botPlanActions 风格，plan(state) 返回动作数组）
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { makeBotSandbox, ROOT, PLAN_PATH, grabFn, grabDecl } from "./sandbox.mjs";

export { ROOT, PLAN_PATH, makeBotSandbox };

export const TOT = 40, COLS = 10, ROWS = 20, BUF = 20, SPAWN_UP = 2;
export const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

/* ------------------------------------------------------------------ 引擎纯函数沙箱
   直接用 lab-sim/sandbox.mjs 的切法：只取 engine.js 里规划器/几何需要的顶层声明和函数，
   不加载 bot-planner（plannerText 传空）。tune.srsPlus=true 与页面一致。 */
export function makeEngineBox() {
  const box = makeBotSandbox({ plannerText: "/* engine-only */" });
  const ev = (name) => box.api.eval(name);
  return {
    box,
    SHAPES: box.cells,
    occupied: ev("occupied"),
    kickTable: ev("kickTable"),
    attackLines: ev("attackLines"),
    sfxComboAttack: ev("sfxComboAttack"),
    atkTotal: ev("atkTotal"),
    stackHeight: ev("stackHeight"),
  };
}

/* ------------------------------------------------------------------ xorshift32（engine 同款）
   bagRand / garbRand 都是：x ^= x<<13; x>>>=0; x ^= x>>>17; x ^= x<<5; x>>>=0; x/2^32
   初始状态 0 时 engine 用 1（garbRand）或退化成 Math.random（bagRand，种子 0 不用）。 */
export function xorshift32(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    let x = s;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    s = x;
    return x / 4294967296;
  };
}

/* ------------------------------------------------------------------ 共享 7-bag 序列
   engine.js：seqReset() 时先洗第一袋；seqNext(side) 按 side 自己的游标取第 pos 块，
   pos 到 7 就换下一袋。两侧游标独立 → 第 N 块完全一样（暂存不影响取块顺序）。 */
export class SharedSeq {
  constructor(seed) {
    this.rng = xorshift32(seed);
    this.bags = [this.shuffle()];
    this.cursor = { A: { bag: 0, pos: 0 }, B: { bag: 0, pos: 0 } };
  }
  shuffle() {
    const b = TYPES.slice();
    for (let i = b.length - 1; i > 0; i--) {
      const j = Math.floor(this.rng() * (i + 1));
      const t = b[i]; b[i] = b[j]; b[j] = t;
    }
    return b;
  }
  next(side) {
    const c = this.cursor[side] || (this.cursor[side] = { bag: 0, pos: 0 });
    if (c.pos >= 7) { c.bag++; c.pos = 0; }
    while (this.bags.length <= c.bag) this.bags.push(this.shuffle());
    const t = this.bags[c.bag][c.pos];
    c.pos++;
    return t;
  }
}

/* ------------------------------------------------------------------ 一方场地
   规则复刻 engine.js 的玩家侧（playerTakeGarbage / spawn / tryMove / tryRotate /
   doHold / hardDrop / detectSpin / lockPiece / applyScore 对战分支）。 */
export class Field {
  /**
   * @param {"A"|"B"} side
   * @param {SharedSeq} seq 共享序列
   * @param {()=>number} garbRng 垃圾缺口列随机流（两侧共用一条，页面也是全局一条）
   * @param {{name:string, actionLevel?:boolean, plan:(state)=>any}} planner
   */
  constructor(side, seq, garbRng, planner, eng, opts) {
    this.side = side;
    this.seq = seq;
    /* 关闭「同序列」时（runGame.separateBags）用自己一条种子化 7-bag，对应引擎的 botBagRand */
    this.bagRng = (opts && typeof opts.bagRng === "function") ? opts.bagRng : null;
    this.bag = [];
    this.garbRng = garbRng;
    this.planner = planner;
    this.eng = eng;
    this.board = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
    this.queue = [];
    this.hold = null;
    this.canHold = true;
    this.cur = null;
    this.pieces = 0;
    this.lines = 0;
    this.clear = [0, 0, 0, 0, 0];
    this.spinClears = 0;
    this.spinDetail = { s1: 0, s2: 0, s3: 0, mini: 0 };
    this.b2b = false;
    this.combo = -1;
    this.b2bChain = 0;
    this.b2bChainMax = 0;
    this.comboMax = 0;
    this.lastAction = "spawn";
    this.lastKick = 0;
    /* hard 之后的动作：下一块出块前当预输入（开头 cw/ccw 参与生成位，其余动作在 spawn 后执行） */
    this.prePlan = [];
    this.dead = false;
    this.maxH = 0;
    /* 攻击/垃圾统计 */
    this.atkQueue = [];        // 待受攻击波（数字，最早一波在前）
    this.garbagePending = 0;   // 已吃下、下一块出块前抬起
    this.atkOut = 0;           // 自己消行产生的攻击（抵消前）
    this.atkSent = 0;          // 净送给对手的攻击
    this.canceled = 0;         // 抵消掉自己待受的攻击
    this.taken = 0;            // 实际抬起的垃圾行
    this.garbageRises = 0;
    /* 诊断 */
    this.acts = 0;
    this.plans = 0;
    this.planErrors = [];
    this.planMs = [];
    this.trace = [];
    this._kickCache = new Map();
    this.ensureQueue();
    this.spawn();
  }

  /* ---- 队列 ---- */
  ensureQueue() {
    while (this.queue.length < 6) {
      if (this.bagRng) {
        if (!this.bag.length) {
          this.bag = TYPES.slice();
          for (let i = this.bag.length - 1; i > 0; i--) {
            const j = Math.floor(this.bagRng() * (i + 1));
            const tmp = this.bag[i]; this.bag[i] = this.bag[j]; this.bag[j] = tmp;
          }
        }
        this.queue.push(this.bag.pop());
      } else {
        this.queue.push(this.seq.next(this.side));
      }
    }
  }

  /* ---- 几何（engine occupied / fits / fitsSpawn） ---- */
  occupied(type, rot, x, y) {
    const st = this.eng.SHAPES[type][rot];
    const out = [];
    for (const p of st.cells) out.push([p[1] + x, p[0] + y]); // [col,row]
    return out;
  }
  fits(type, rot, x, y) {
    for (const p of this.occupied(type, rot, x, y)) {
      const c = p[0], r = p[1];
      if (c < 0 || c >= COLS || r >= TOT) return false;
      if (r >= 0 && this.board[r][c]) return false;
    }
    return true;
  }
  fitsSpawn(type, rot, x, y) {
    if (!this.fits(type, rot, x, y)) return false;
    for (const p of this.occupied(type, rot, x, y)) if (p[1] < 0) return false;
    return true;
  }
  kickTableOf(type) {
    if (!this._kickCache.has(type)) this._kickCache.set(type, this.eng.kickTable(type));
    return this._kickCache.get(type);
  }
  findSpawn(type, preRot) {
    const x0 = type === "O" ? 4 : 3;
    for (let up = 0; up <= SPAWN_UP; up++) {
      const y0 = BUF - up;
      if (preRot && type !== "O") {
        const to = (preRot + 4) % 4;
        const table = this.kickTableOf(type)[String(0) + String(to)] || [[0, 0]];
        for (let i = 0; i < table.length; i++) {
          const k = table[i];
          if (this.fitsSpawn(type, to, x0 + k[0], y0 + k[1])) return { rot: to, x: x0 + k[0], y: y0 + k[1], kick: i };
        }
      }
      if (this.fitsSpawn(type, 0, x0, y0)) return { rot: 0, x: x0, y: y0, kick: 0 };
    }
    return null;
  }
  findSpawnClutch(type, preRot) {
    const x0 = type === "O" ? 4 : 3;
    for (let y0 = BUF - SPAWN_UP - 1; y0 >= 0; y0--) {
      if (preRot && type !== "O") {
        const to = (preRot + 4) % 4;
        const table = this.kickTableOf(type)[String(0) + String(to)] || [[0, 0]];
        for (let i = 0; i < table.length; i++) {
          const k = table[i];
          if (this.fitsSpawn(type, to, x0 + k[0], y0 + k[1])) return { rot: to, x: x0 + k[0], y: y0 + k[1], kick: i, clutch: true };
        }
      }
      if (this.fitsSpawn(type, 0, x0, y0)) return { rot: 0, x: x0, y: y0, kick: 0, clutch: true };
    }
    return null;
  }
  /* 预输入：消耗 prePlan 头部 cw/ccw 得到预旋转方向（0/1/3）；剩下的动作放回计划头 */
  preTakeRot() {
    let dir = 0;
    while (this.prePlan.length) {
      const a = this.prePlan[0];
      if (a === "cw" || a === "ccw") { dir = (a === "cw") ? 1 : 3; this.prePlan.shift(); continue; }
      break;
    }
    return dir;
  }

  /* ---- 出块（engine spawn 顺序：先抬垃圾，再取块，再找生成位） ---- */
  spawn(type, fromHold) {
    if (this.dead) return;
    /* Hold 换牌只重新生成块，不触发抬垃圾（与引擎统一规则） */
    if (!fromHold && this.garbagePending > 0) {
      const g = this.garbagePending;
      this.garbagePending = 0;
      this.rise(g);
      if (this.dead) return;
    }
    let t = type;
    if (!t) { this.ensureQueue(); t = this.queue.shift(); this.ensureQueue(); }
    const preRot = this.preTakeRot();
    let spot = this.findSpawn(t, preRot);
    if (!spot && this.clutchPending) spot = this.findSpawnClutch(t, preRot);
    this.clutchPending = false;
    if (!spot) { this.dead = true; this.cur = null; return; }
    this.cur = { type: t, rot: spot.rot, x: spot.x, y: spot.y };
    this.canHold = true;
    this.lastAction = "spawn";
    this.lastKick = spot.kick || 0;
    /* 预输入里剩下的非旋转动作：spawn 后按普通动作执行 */
    if (this.prePlan.length) { this.pendingActs = (this.pendingActs || []).concat(this.prePlan); this.prePlan = []; }
  }

  /* ---- 移动 / 旋转 / 硬降 / 暂存（engine 复刻） ---- */
  tryMove(dx, dy) {
    if (!this.cur) return false;
    if (this.fits(this.cur.type, this.cur.rot, this.cur.x + dx, this.cur.y + dy)) {
      this.cur.x += dx; this.cur.y += dy;
      if (dx !== 0) this.lastAction = "move";
      else if (dy > 0) this.lastAction = "fall";
      return true;
    }
    return false;
  }
  tryRotate(dir) {
    if (!this.cur) return false;
    if (this.cur.type === "O") { this.lastAction = "rotate"; this.lastKick = 0; return true; }
    const from = this.cur.rot, to = (from + dir + 4) % 4;
    const table = this.kickTableOf(this.cur.type)[String(from) + String(to)];
    for (let i = 0; i < table.length; i++) {
      const k = table[i];
      if (this.fits(this.cur.type, to, this.cur.x + k[0], this.cur.y + k[1])) {
        this.cur.x += k[0]; this.cur.y += k[1]; this.cur.rot = to;
        this.lastAction = "rotate"; this.lastKick = i;
        return true;
      }
    }
    return false;
  }
  ghostY() {
    let y = this.cur.y;
    while (this.fits(this.cur.type, this.cur.rot, this.cur.x, y + 1)) y++;
    return y;
  }
  hardDrop() {
    if (!this.cur) return;
    const gy = this.ghostY(), d = gy - this.cur.y;
    if (d > 0) { this.cur.y = gy; this.lastAction = "drop"; }
    this.lockPiece();
  }
  doHold() {
    if (!this.cur || !this.canHold) return;
    const prev = this.hold;
    this.hold = this.cur.type;
    this.spawn(prev == null ? null : prev, true);   // Hold：只重生成块，不抬垃圾
    this.canHold = false;
  }
  applyAct(act) {
    switch (act) {
      case "left": this.tryMove(-1, 0); break;
      case "right": this.tryMove(1, 0); break;
      case "cw": this.tryRotate(1); break;
      case "ccw": this.tryRotate(-1); break;
      case "soft": this.tryMove(0, 1); break;
      case "hard": this.hardDrop(); break;
      case "hold": this.doHold(); break;
      default: break;
    }
  }

  /* ---- 锁定 / 消行 / 攻击（engine detectSpin + lockPiece + applyScore 对战分支） ---- */
  cellState(r, c) {
    if (c < 0 || c >= COLS || r >= TOT) return 1;
    if (r < 0) return 0;
    return this.board[r][c] ? 1 : 0;
  }
  detectSpin() {
    const cur = this.cur;
    if (!cur || cur.type !== "T" || this.lastAction !== "rotate") return { spin: false, mini: false };
    const cr = cur.y + 1, cc = cur.x + 1;
    const corners = [[cr - 1, cc - 1], [cr - 1, cc + 1], [cr + 1, cc - 1], [cr + 1, cc + 1]];
    let filled = 0;
    for (const p of corners) if (this.cellState(p[0], p[1])) filled++;
    if (filled < 3) return { spin: false, mini: false };
    let frontIdx;
    if (cur.rot === 0) frontIdx = [0, 1];
    else if (cur.rot === 1) frontIdx = [1, 3];
    else if (cur.rot === 2) frontIdx = [2, 3];
    else frontIdx = [0, 2];
    const frontBoth = this.cellState(corners[frontIdx[0]][0], corners[frontIdx[0]][1]) &&
      this.cellState(corners[frontIdx[1]][0], corners[frontIdx[1]][1]);
    const mini = this.lastKick === 4 ? false : !frontBoth;
    return { spin: true, mini };
  }
  isBoardEmpty(exclude) {
    const set = new Set(exclude || []);
    for (let r = 0; r < TOT; r++) {
      if (set.has(r)) continue;
      for (let c = 0; c < COLS; c++) if (this.board[r][c]) return false;
    }
    return true;
  }
  lockPiece() {
    const cur = this.cur;
    if (!cur) return;
    const spin = this.detectSpin();
    for (const p of this.occupied(cur.type, cur.rot, cur.x, cur.y)) {
      const c = p[0], r = p[1];
      if (r >= 0 && r < TOT && c >= 0 && c < COLS) this.board[r][c] = cur.type;
    }
    const full = [];
    for (let r = 0; r < TOT; r++) {
      let s = true;
      for (let c = 0; c < COLS; c++) if (!this.board[r][c]) { s = false; break; }
      if (s) full.push(r);
    }
    const n = full.length;
    this.clutchPending = n > 0;
    const perfect = n > 0 && this.isBoardEmpty(full);
    const hard = n >= 4 || (spin.spin && n > 0) || perfect;
    const isB2B = n > 0 && hard && this.b2b;
    const extraAtk = n > 0 ? this.eng.sfxComboAttack(this.combo + 1) : 0;
    if (n > 0) {
      const atk = this.eng.attackLines(n, spin, isB2B, perfect, extraAtk);
      this.atkOut += atk;
      if (spin.spin) {
        this.spinClears++;
        if (n === 1) this.spinDetail.s1++;
        else if (n === 2) this.spinDetail.s2++;
        else if (n === 3) this.spinDetail.s3++;
        if (spin.mini) this.spinDetail.mini++;
      }
      this.pushAttack(atk);
      this.lines += n;
      this.clear[n] = (this.clear[n] || 0) + 1;
    } else {
      /* 0 消行（含 0 消行 T-Spin）：与引擎同口径 —— combo 归 -1，并吃下待受攻击最老一波
         （下一块出块前抬起）。以前这里对 spin 写了「不影响 B2B / Combo、不吃饭垃圾」的特例，
         与 engine.js 不一致（引擎玩家/BOT 两侧都是「吃垃圾 + combo=-1」），会系统性高估
         0 消 T-Spin 的收益，已按引擎对齐。 */
      this.combo = -1;
      if (this.atkQueue.length) {
        const g = this.atkQueue.shift();
        this.garbagePending += g;
        this.taken += g;
      }
    }
    if (n > 0) {
      if (hard) this.b2bChain = isB2B ? this.b2bChain + 1 : 0;
      else this.b2bChain = 0;
      if (this.b2bChain > this.b2bChainMax) this.b2bChainMax = this.b2bChain;
      this.b2b = hard;
      this.combo++;
      if (this.combo > this.comboMax) this.comboMax = this.combo;
    }
    this.lastLock = {
      type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: n,
      spin: spin.spin ? (spin.mini ? "mini" : "ts") : "", b2b: isB2B,
      atk: n > 0 ? this.eng.attackLines(n, spin, isB2B, perfect, extraAtk) : 0,
      pc: perfect, combo: this.combo,
    };
    this.cur = null;
    if (n > 0) this.collapse(full);
    const hNow = this.eng.stackHeight(this.board);
    if (hNow > this.maxH) this.maxH = hNow;
    this.pieces++;
    /* 刚消过行 → 下一块生成被堵时可以 Clutch 抬升（engine clutchPending 简化） */
    if (this.trace) this.trace.push(this.lastLock);
  }
  /* 攻击入队：先抵消自己待受最老一波，剩余送给对手（对手由 runGame 在 pushAttack 后搬运） */
  pushAttack(atk) {
    let left = Math.max(0, atk | 0);
    while (left > 0 && this.atkQueue.length) {
      const w = this.atkQueue[0];
      if (left >= w) { left -= w; this.atkQueue.shift(); this.canceled += w; }
      else { this.atkQueue[0] = w - left; this.canceled += left; left = 0; }
    }
    this.atkSent += left;
  }
  /* 对手送来一波攻击：压到自己攻击条最上方（最晚吃到） */
  receiveAttack(n) { if (n > 0) this.atkQueue.push(n); }
  /* 垃圾行抬升（engine playerTakeGarbage：整波同一缺口列，顶行有块=顶出） */
  rise(lines) {
    if (lines <= 0) return;
    const hole = Math.floor(this.garbRng() * COLS);
    let topout = false;
    for (let i = 0; i < lines; i++) {
      const top = this.board.shift();
      for (const cd of top) if (cd) { topout = true; break; }
      const row = new Array(COLS).fill(null);
      for (let c = 0; c < COLS; c++) if (c !== hole) row[c] = "G";
      this.board.push(row);
    }
    this.taken += 0; // taken 在吃下波次时已计，这里不重复
    this.garbageRises++;
    this.lastRiseHole = hole;
    /* 抬垃圾时当前块还在场上（给未来模式准备）：上顶到不重叠，顶不动判死并清 cur（与引擎一致） */
    if (this.cur && !topout) {
      let guard = 0;
      while (!this.fits(this.cur.type, this.cur.rot, this.cur.x, this.cur.y) && guard++ < 24) this.cur.y -= 1;
      if (!this.fits(this.cur.type, this.cur.rot, this.cur.x, this.cur.y)) { topout = true; this.cur = null; }
    }
    if (topout) { this.dead = true; this.cur = null; }
  }
  collapse(rows) {
    const set = new Set(rows);
    const keep = [];
    for (let r = 0; r < TOT; r++) if (!set.has(r)) keep.push(this.board[r]);
    while (keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
    this.board = keep;
  }

  /* ---- 给规划器的 state（对齐实验室页 playerState / BotField.toState） ---- */
  makeState(opp, opt) {
    const cur = this.cur;
    const o = opt || {};
    const garbage = this.atkQueue.reduce((a, b) => a + b, 0);
    return {
      board: this.board.map((row) => row.slice()),
      hold: this.hold,
      next: this.queue.slice(0, 5),
      cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
      pieces: this.pieces,
      canHold: this.canHold,
      __side: o.sideFlag || (this.side === "A" ? "A" : "B"),
      lines: this.lines,
      b2b: !!this.b2b,
      combo: this.combo | 0,
      quads: this.clear[4] | 0,
      quadsOpp: opp ? (opp.clear[4] | 0) : 0,
      garbage,
      garbageOpp: opp ? opp.atkQueue.reduce((a, b) => a + b, 0) : 0,
      garbageWaves: this.atkQueue.slice(),
      garbageOppWaves: opp ? opp.atkQueue.slice() : [],
      backfire: false,
      /* o.vs === false 时按单人模式给状态（simple BOT 的 AI_SOLO 分支 / 无对手） */
      vs: (typeof o.vs === "boolean" ? o.vs : true),
      portfolio: !!o.portfolio,
      opp: opp ? {
        board: opp.board.map((row) => row.slice()),
        cur: opp.cur ? { type: opp.cur.type, rot: opp.cur.rot, x: opp.cur.x, y: opp.cur.y } : null,
        hold: opp.hold || null,
        next: opp.queue.slice(0, 5),
        pieces: opp.pieces,
        garbage: opp.atkQueue.reduce((a, b) => a + b, 0),
        garbageWaves: opp.atkQueue.slice(),
      } : undefined,
    };
  }

  /* ---- 走一块：规划 → 执行动作 → 必要时兜底硬降 ---- */
  stepPiece(opp, opt) {
    if (this.dead) return;
    /* 开局时构造函数已经 spawn 过第一块；之前这里无条件 spawn() 会把开局第一块静默丢掉，
       导致模拟器的方块序列比真实页面整体错开一块（联机双方都错开所以 A/B 相对公平，
       但对单人/逐块对照是错的）。 */
    if (!this.cur) this.spawn();
    if (this.dead || !this.cur) return;
    /* 上一块 hard 之后排的动作（预输入）里剩下的部分：spawn 后立刻执行，再让规划器接手续算 */
    if (this.pendingActs && this.pendingActs.length) {
      const acts = this.pendingActs; this.pendingActs = [];
      for (const a of acts) { if (!this.cur) break; this.applyAct(a); this.acts++; }
    }
    let guard = 0;
    const maxGuard = this.planner.actionLevel ? 600 : 8;
    while (this.cur && guard++ < maxGuard) {
      const state = this.makeState(opp, opt);
      const t0 = performance.now();
      let plan = null;
      try { plan = this.planner.plan(state); } catch (e) {
        if (this.planErrors.length < 20) this.planErrors.push(String((e && e.stack) || e).split("\n").slice(0, 3).join("\n"));
        plan = null;
      }
      this.planMs.push(performance.now() - t0);
      this.plans++;
      if (this.planner.actionLevel) {
        /* 逐动作 BOT：每次 next(state) 只做一个动作 */
        const act = plan;
        if (act === null || act === undefined) break; // 这一拍不动 → 跳过（真实页面下一拍还会问，这里直接放弃本块）
        this.applyAct(String(act));
        this.acts++;
        continue;
      }
      if (!plan || !plan.length) plan = ["hard"];
      let progressed = false;
      for (let ai = 0; ai < plan.length; ai++) {
        if (!this.cur) {
          /* 这一手已经把块锁定了：剩下的动作 = 下一块的预输入 */
          this.prePlan = plan.slice(ai);
          break;
        }
        this.applyAct(plan[ai]);
        this.acts++;
        progressed = true;
      }
      if (!progressed) break;
      if (this.dead) break;
    }
    /* 计划用完/异常但块没落：页面会紧急重规划一次再兜底硬降；这里直接兜底硬降 */
    if (this.cur && !this.dead) { this.applyAct("hard"); this.acts++; }
  }
}

/* ------------------------------------------------------------------ 规划器适配器 */

/** 内置规划器（src/shared/bot/ 模块拼接，或指定快照文件）。
 *  mode "A" = 实验室 AI-A 的同步路径（genes.A + atk+0.6/tspin3，__side A）
 *  mode "plain" = 右侧基准 BOT 的路径（BOT_GENE_DEFAULT，无 LAB_A 调整） */
export function makeCurrentPlanner(opt = {}) {
  /* plannerPath 显式给了才读文件快照；默认走 sandbox 的 loadPlannerSource()（src/shared/bot/ 模块拼接） */
  const box = makeBotSandbox(opt.plannerPath ? { plannerPath: opt.plannerPath } : {});
  box.api.setGene(box.api.geneDefault);
  if (opt.flags) for (const [k, v] of Object.entries(opt.flags)) box.api.set(k, v);
  const mode = opt.mode || "A";
  return {
    name: opt.name || ("current:" + mode + (opt.portfolio ? "+portfolio" : "")),
    portfolio: !!opt.portfolio,
    box,
    plan(state) {
      const st = Object.assign({}, state, { portfolio: !!opt.portfolio }, opt.stateOverride || {});
      const r = box.plan(st, mode);
      return (r && r.plan && r.plan.length) ? r.plan : ["hard"];
    },
  };
}

/** Cold Clear wasm（用 cc-planner-node 的 attach：CC 优先，失败回退沙箱内置规划器） */
export async function makeCcPlannerAdapter(opt = {}) {
  const { makeCcPlanner } = await import("./cc/cc-planner-node.mjs");
  const cc = await makeCcPlanner({ minNodes: opt.minNodes == null ? 2000 : opt.minNodes });
  const box = makeBotSandbox(opt.fallbackPlannerPath ? { plannerPath: opt.fallbackPlannerPath } : {});
  cc.attach(box, "vs-sim");
  return {
    name: "cc(minNodes=" + cc.minNodes + ")",
    plan(state) {
      const st = Object.assign({}, state, { portfolio: !!opt.portfolio });
      const r = box.api.plan(st);
      return (r && r.plan && r.plan.length) ? r.plan : ["hard"];
    },
    stats() { return cc.stats(); },
    endSeed(seed) { return cc.endSeed(seed); },
  };
}

/** 新写的简单 AI-A：默认用生产版 src/shared/deepseek-quad.js；也可显式指定调参实验核心
 *  （_debug/ai-a/bot-core.js：常量集中在 AI_CFG，可用 opt.override 覆盖）。
 *  opt.override：AI_CFG 覆盖（仅对 bot-core.js 这类可覆盖版本生效） */
export function makeSimplePlanner(opt = {}) {
  const file = opt.file || path.join(ROOT, "src/shared/deepseek-quad.js");
  const text = fs.readFileSync(file, "utf8");
  const prefix = opt.override ? "var AI_OVERRIDE = " + JSON.stringify(opt.override) + ";\n" : "";
  const box = makeBotSandbox({ plannerText: prefix + text });
  const fn = box.api.eval("aiASimplePlan");
  if (typeof fn !== "function") throw new Error("简单规划器文件没有定义 aiASimplePlan: " + file);
  return {
    name: opt.name || "simple",
    box,   /* 调试用：可 eval 规划器内部函数/统计 */
    plan(state) {
      const r = fn(state);
      return (r && r.length) ? r : ["hard"];
    },
  };
}

/** 旧版 AI-A（bots/AI-A-BOT.js）：MatchBot.install 的单动作接口 */
export function makeOldBotPlanner(opt = {}) {
  const file = opt.file || path.join(ROOT, "_debug/archive/bots/AI-A-BOT.js");
  const text = fs.readFileSync(file, "utf8");
  const shim = "var __OLD_BOT = null;\nvar MatchBot = { install: function(b){ __OLD_BOT = b; }, useDefault: function(){} };\n";
  const box = makeBotSandbox({ plannerText: shim + text });
  const bot = box.api.eval("__OLD_BOT");
  if (!bot || typeof bot.next !== "function") throw new Error("旧版 AI-A 没有安装成功");
  return { name: opt.name || "oldbot", actionLevel: true, plan(state) { return bot.next(state); } };
}

/** 自定义 planner 快照（botPlanActions 风格：plan(state) → 动作数组） */
export function makeScriptPlanner(file, opt = {}) {
  const box = makeBotSandbox({ plannerPath: path.resolve(ROOT, file) });
  box.api.setGene(box.api.geneDefault);
  return { name: opt.name || path.basename(file), plan(state) { const r = box.plan(state, "A"); return (r && r.plan) ? r.plan : ["hard"]; } };
}

/* ------------------------------------------------------------------ 单人一局（无对手/无垃圾）
   给「简单 BOT 单人模式」做回归/参数实验用：state.vs=false（触发 AI_SOLO 分支），
   连续走块直到顶死或达到 maxPieces。 */
export function runSolo(opts) {
  const { seed, planner, eng, maxPieces = 600 } = opts;
  const seq = new SharedSeq(seed);
  const garbRng = xorshift32(((seed ^ 0x9E3779B9) >>> 0) || 1);
  const F = new Field("A", seq, garbRng, planner, eng);
  let guard = 0;
  const guardMax = maxPieces * 3 + 50;
  while (!F.dead && F.pieces < maxPieces && guard++ < guardMax) {
    F.stepPiece(null, { sideFlag: "A", vs: false });
  }
  const planMs = F.planMs.slice().sort((a, b) => a - b);
  return {
    seed,
    pieces: F.pieces,
    quads: F.clear[4] | 0,
    clear: F.clear.slice(),
    lines: F.lines,
    spinClears: F.spinClears,
    comboMax: F.comboMax | 0,
    b2bChainMax: F.b2bChainMax | 0,
    maxH: F.maxH,
    dead: !!F.dead,
    planMs: { p50: planMs.length ? +planMs[Math.floor(planMs.length * 0.5)].toFixed(1) : 0, max: planMs.length ? +planMs[planMs.length - 1].toFixed(1) : 0 },
  };
}

/* ------------------------------------------------------------------ 单人垃圾训练（确定性对战压力）
   给「对战 BOT 优化」用的可复现环境：单人一块场地，按**块数**触发固定波次垃圾，
   完全不依赖对手/CC（CC 的搜索步数不固定，会污染 A/B）。
   - 波次：第 waveStart 块之后，每 waveEvery 块 enqueue 一波 attack（默认 4 行；
     每 waveGrowthEvery 波 +1 行，封顶 waveRowsCap）；
   - 伤害结算完全走 Field 的真实对战语义：消行抵消 atkQueue、0 消行吃最老一波、
     下一块出块前抬起；垃圾缺口列由 seed 派生的 garbRng 决定（同 seed 同结果）；
   - 不模拟对手的消行/攻击，只给「固定 incoming」——适合比较 BOT 的
     攻击/存活/挖垃圾能力。
   返回字段与 runSolo 对齐（tuner 可直接用）。 */
export function runTraining(opts) {
  const {
    seed, planner, eng, maxPieces = 600,
    waveEvery = 12, waveStart = 10, waveRows = 4, waveGrowthEvery = 6, waveRowsCap = 6,
    garbSeed = seed,   /* 垃圾缺口列可单独固定（默认跟 piece seed 一致，保持旧行为） */
  } = opts;
  const seq = new SharedSeq(seed);
  const garbRng = xorshift32(((garbSeed ^ 0x9E3779B9) >>> 0) || 1);
  const F = new Field("A", seq, garbRng, planner, eng);
  let guard = 0, waves = 0, nextWave = waveStart;
  const trace = [];
  function holesOf(bd) {
    let n = 0;
    for (let c = 0; c < COLS; c++) { let seen = false; for (let r = 0; r < TOT; r++) { if (bd[r][c]) seen = true; else if (seen) n++; } }
    return n;
  }
  const guardMax = maxPieces * 3 + 50;
  while (!F.dead && F.pieces < maxPieces && guard++ < guardMax) {
    F.stepPiece(null, { sideFlag: "A", vs: true });
    trace.push({ p: F.pieces, maxH: eng.stackHeight(F.board), holes: holesOf(F.board), lines: F.lines, atk: F.atkOut });
    while (!F.dead && F.pieces >= nextWave) {
      const rows = Math.min(waveRowsCap, waveRows + Math.floor(waves / Math.max(1, waveGrowthEvery)));
      F.receiveAttack(rows);
      waves++;
      nextWave += waveEvery;
    }
  }
  const planMs = F.planMs.slice().sort((a, b) => a - b);
  return {
    seed,
    pieces: F.pieces,
    quads: F.clear[4] | 0,
    clear: F.clear.slice(),
    lines: F.lines,
    spinClears: F.spinClears,
    comboMax: F.comboMax | 0,
    b2bChainMax: F.b2bChainMax | 0,
    atkOut: F.atkOut,
    atkSent: F.atkSent,
    canceled: F.canceled,
    taken: F.taken,
    garbageRises: F.garbageRises,
    atkPerPiece: F.pieces ? +(F.atkOut / F.pieces).toFixed(4) : 0,
    sentPerPiece: F.pieces ? +(F.atkSent / F.pieces).toFixed(4) : 0,
    maxH: F.maxH,
    dead: !!F.dead,
    trace,
    finalBoard: F.board.map(function(row){ return row.map(function(cd){ return cd ? (cd.t || "?"): "."; }).join(""); }).join("\n"),
    finalHoles: holesOf(F.board),
    finalMaxH: eng.stackHeight(F.board),
    waves,
    waveEvery,
    planMs: { p50: planMs.length ? +planMs[Math.floor(planMs.length * 0.5)].toFixed(1) : 0, max: planMs.length ? +planMs[planMs.length - 1].toFixed(1) : 0 },
  };
}

/* ------------------------------------------------------------------ 一局对战
   两侧同一条序列；每轮各走一块（页面领先节流会把两侧块数压差 ≤2，所以逐块对齐近似足够）。
   攻击搬运：A 消行 pushAttack 后剩余（atkSent 增量）→ B.receiveAttack；反之亦然。
   用「先 A 后 B」= 页面 loop 里玩家侧先 update、BOT 后 tick 的真实顺序。 */
export function runGame(opts) {
  const { seed, plannerA, plannerB, eng, maxPieces = 600, trace = false, separateBags = false } = opts;
  /* 默认「同序列」：两侧共用一条 SharedSeq（对应引擎 labSameSeq 默认开）。
     separateBags=true 对应「关闭同序列」：两侧各用一条由 seed 派生的独立 7-bag（可复现），
     其中 B 侧种子 = seed ^ 0x517CC1B7，与引擎 botBagRand 的派生方式一致。 */
  const seq = separateBags ? null : new SharedSeq(seed);
  const garbRng = xorshift32(((seed ^ 0x9E3779B9) >>> 0) || 1);
  const optsA = separateBags ? { bagRng: xorshift32((seed >>> 0) || 1) } : undefined;
  const optsB = separateBags ? { bagRng: xorshift32((((seed ^ 0x517CC1B7) >>> 0)) || 1) } : undefined;
  const A = new Field("A", seq, garbRng, plannerA, eng, optsA);
  const B = new Field("B", seq, garbRng, plannerB, eng, optsB);
  const sentA = () => A.atkSent;
  const sentB = () => B.atkSent;
  let round = 0;
  const guardMax = maxPieces * 2 + 20;
  while (!A.dead && !B.dead && A.pieces < maxPieces && B.pieces < maxPieces && round < guardMax) {
    round++;
    /* A */
    let before = sentA();
    if (!A.dead && A.pieces - B.pieces < 2) {
      A.stepPiece(B, { sideFlag: "A", portfolio: !!plannerA.portfolio });
      const d = sentA() - before;
      if (d > 0) B.receiveAttack(d);
    }
    if (A.dead || B.dead) break;
    /* B */
    before = sentB();
    if (!B.dead && B.pieces - A.pieces < 2) {
      B.stepPiece(A, { sideFlag: "B", portfolio: !!plannerB.portfolio });
      const d = sentB() - before;
      if (d > 0) A.receiveAttack(d);
    }
  }
  const winner = A.dead && B.dead ? "both" : A.dead ? "B" : B.dead ? "A" : "cap";
  const msOf = (f) => {
    const s = f.planMs.slice().sort((a, b) => a - b);
    return { p50: s.length ? +s[Math.floor(s.length * 0.5)].toFixed(2) : 0, max: s.length ? +s[s.length - 1].toFixed(2) : 0 };
  };
  const side = (f) => ({
    pieces: f.pieces, lines: f.lines, clear: f.clear.slice(),
    spinClears: f.spinClears, spinDetail: Object.assign({}, f.spinDetail),
    atkOut: f.atkOut, atkSent: f.atkSent, canceled: f.canceled, taken: f.taken,
    garbageRises: f.garbageRises, atkPerPiece: f.pieces ? +(f.atkOut / f.pieces).toFixed(4) : 0,
    sentPerPiece: f.pieces ? +(f.atkSent / f.pieces).toFixed(4) : 0,
    b2bChainMax: f.b2bChainMax || 0, comboMax: f.comboMax || 0, maxH: f.maxH,
    acts: f.acts, actsPerPiece: f.pieces ? +(f.acts / f.pieces).toFixed(2) : 0,
    planMs: msOf(f), planErrors: f.planErrors.length,
    dead: f.dead, topout: f.dead,
  });
  return {
    seed,
    winner,
    rounds: round,
    A: side(A), B: side(B),
    trace: trace ? { A: A.trace, B: B.trace } : undefined,
  };
}
