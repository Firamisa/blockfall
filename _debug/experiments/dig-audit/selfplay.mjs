/* 离线自对弈：用同一个规划器逐块打完整局（无垃圾行 / 无对手），每块记录
   board / goal / well / plan / 分支 / 洞状态 / 这一手之后 cover 变化。
   用来批量找「dig 期反而把洞埋深」「烂地形卡在 well」的片段。

   用法：node _debug/dig-audit/selfplay.mjs [种子] [块数] [--gene=dig4.0,agg0.4]
   输出：stdout 摘要 + _debug/dig-audit/sim-<seed>.json（逐块日志） */
import fs from "node:fs";
import path from "node:path";
import { loadPlanner, makeState, GENE_LAB_DEFAULT } from "./sandbox.mjs";

const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return function () {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}
export function makeBag(rnd) {
  const t = TYPES.slice();
  for (let i = t.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    const tmp = t[i]; t[i] = t[j]; t[j] = tmp;
  }
  return t;
}

/* 跑一局。返回 { log, died, diedAt, stats } */
export function playGame(api, opts = {}) {
  const seed = opts.seed | 0 || 1;
  const maxPieces = opts.pieces | 0 || 300;
  const gene = opts.gene || GENE_LAB_DEFAULT;
  api.set("botGene", gene);
  api.resetStatics();

  const rnd = rng(seed);
  let queue = [];
  const nextType = () => { if (!queue.length) queue = makeBag(rnd); return queue.shift(); };
  let board = api.emptyBoard();
  let type = nextType();
  let next = [nextType(), nextType(), nextType(), nextType(), nextType()];
  let hold = null, canHold = true;
  let pieces = 0, lines = 0, b2b = false, combo = 0, quads = 0;
  const log = [];
  let died = false;

  for (; pieces < maxPieces; pieces++) {
    let plan = null, branch = null, entry = null, guard = 0;
    /* 同一块可能因为「只 hold」重规划：按真实游戏节拍，hold 不算落子，下一拍重新规划 */
    for (;;) {
      if (guard++ > 4) { died = true; break; }
      const state = makeState(api, {
        board, cur: { type, rot: 0, x: type === "O" ? 4 : 3, y: api.BUF },
        next: next.slice(), hold, canHold, pieces,
        b2b, combo, lines, quads, quadsOpp: 0
      });
      const full = api.planFull(state);
      plan = full.plan; branch = full.branch;
      entry = { ...full, state };
      if (!plan || !plan.length) { died = true; break; }
      if (!(plan.length === 1 && plan[0] === "hold")) break;
      /* 只 hold：换牌后同一块重新规划（消耗一次 canHold） */
      if (!canHold) { died = true; break; }
      const h = hold;
      hold = type;
      if (h === null) { type = next.shift(); next.push(nextType()); }
      else type = h;
      canHold = false;
      branch = "ONLY_HOLD";
    }
    if (died) break;
    const plc = api.planPlacement(entry.state, plan);
    if (!plc) { died = true; break; }
    const h0 = entry.hole0;
    const ap = api.applyPlacement(board, plc.type, plc.rot, plc.x, plc.y);
    const h1 = api.holeState(ap.board);
    const cleared = ap.cleared;
    /* 统计更新 */
    if (cleared === 4) { quads++; b2b = !b2b ? true : b2b; }
    else if (cleared > 0) { b2b = false; }
    combo = cleared > 0 ? combo + 1 : 0;
    lines += cleared;
    const usedHold = plan[0] === "hold";
    if (usedHold) canHold = false;
    else canHold = true;
    log.push({
      p: pieces, type, curX: type === "O" ? 4 : 3, next: next.slice(), hold,
      board: api.boardToRows(board).slice(-24),
      plan: plan.slice(0, 10), branch,
      goalIn: entry.before.goal, goalOut: entry.after.goal,
      wellIn: entry.wellIn, wellOut: entry.after.well,
      noDigIn: entry.before.noDig, noDigOut: entry.after.noDig,
      digOff: entry.after.digOff, protect: entry.after.protect,
      quadsIn: entry.before.quads, holdWhy: entry.after.holdWhy,
      lastChoice: entry.after.lastChoice,
      h0: { holes: h0.holes, cover: h0.cover, coverSum: h0.coverSum, minCover: h0.minCover, dee: h0.dee, topRow: h0.topRow, topCol: h0.topCol },
      h1: { holes: h1.holes, cover: h1.cover, coverSum: h1.coverSum, minCover: h1.minCover, dee: h1.dee, topRow: h1.topRow, topCol: h1.topCol },
      maxH0: entry.maxH0, maxH1: api.maxHeight(ap.board),
      plc, cleared,
      branchLog: entry.branchLog.map((b) => b.tag)
    });
    /* 更新盘面 / 队列 */
    board = ap.board;
    if (usedHold) {
      const h = hold;
      hold = type;
      if (h === null) { type = next.shift(); next.push(nextType()); }
      else type = h;
    } else {
      type = next.shift(); next.push(nextType());
      canHold = true;
    }
    /* 顶死判定：出块位置放不下 */
    const spawnType = type;
    if (api.ctx.botSpawnRoom(board, spawnType) <= 0) { died = true; break; }
  }
  const stat = {
    seed, pieces: log.length, died, diedAt: died ? log.length : -1,
    quads, lines,
    firstHole: (() => { const e = log.find((r) => r.h1.holes > 0); return e ? e.p : -1; })(),
    maxH: log.reduce((m, r) => Math.max(m, r.maxH1), 0),
    finalHoles: log.length ? log[log.length - 1].h1.holes : 0
  };
  return { log, stat, gene };
}

export function writeSim(dir, seed, res) {
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, "sim-" + seed + ".json");
  fs.writeFileSync(f, JSON.stringify({ stat: res.stat, gene: res.gene, log: res.log }));
  return f;
}

/* CLI */
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const seed = parseInt(process.argv[2] || "7", 10);
  const pieces = parseInt(process.argv[3] || "300", 10);
  const api = loadPlanner();
  const t0 = performance.now();
  const res = playGame(api, { seed, pieces });
  const ms = performance.now() - t0;
  const f = writeSim(path.join(import.meta.dirname), seed, res);
  console.log(JSON.stringify(res.stat), "耗时 " + (ms / 1000).toFixed(1) + "s", "→", f);
}
