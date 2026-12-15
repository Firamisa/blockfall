/* ============================================================================
   warn_fixtures.mjs · 为「垃圾行抬升预览 / 方块阻挡预警」生成差分测试夹具
   ----------------------------------------------------------------------------
   用法（仓库根目录）：
     <node.exe> qxqy/blockfall/tools/warn_fixtures.mjs

   做法（**不重写原版逻辑**）：
     1) 从 src/shared/engine.js 里**逐字截取**两段源码：
          · 垃圾行预览：`const GP_COLOR`  …  到 `/* SECTION: 方块阻挡预警` 之前
          · 阻挡预警  ：`const BW_RED`    …  到 `/* 攻击条渲染` 之前
     2) 在一个 vm 沙箱里补上它们依赖的常量/状态（COLS/TOT/BUF/SPAWN_UP/SHAPES/tune/
        board/cur/queue/holdType/canHold/clutchPending/backfirePending/
        playerGarbagePending/playerAtk/BotField/模式判定…），把它们跑起来。
     3) 用确定性 LCG 造局面（手写边界样例 + 随机样例），逐条调用原版函数，
        把 {局面, 期望输出} 序列化成 Lua 源码。
     4) 输出 qxqy/blockfall/tests/fixtures/warn_fixtures.lua
        → 由 tests/warn_diff_test.lua 与 Lua 移植层逐字段比对。

   为什么要这样：这两个功能是**纯只读预测**（盘面 → 画什么），
   最容易在移植时「看起来差不多但位置/阈值差一格」。逐字提取原版函数做差分，
   比人眼比对源码可靠得多（和 BOT 的 quad/hydrogen 夹具同一套路）。
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");            // 仓库根
const ENGINE = path.join(ROOT, "src", "shared", "engine.js");
const OUT = path.join(ROOT, "qxqy", "blockfall", "tests", "fixtures", "warn_fixtures.lua");

const engine = fs.readFileSync(ENGINE, "utf8");

/* ---------------------------------------------------------------- 源码截取 */
function slice(from, to, label) {
  const a = engine.indexOf(from);
  if (a < 0) throw new Error(`找不到起点（${label}）：${from}`);
  const b = engine.indexOf(to, a);
  if (b < 0) throw new Error(`找不到终点（${label}）：${to}`);
  return engine.slice(a, b);
}
const GP_SRC = slice('const GP_COLOR = "rgb(128,132,140)";', "/* SECTION: 方块阻挡预警", "垃圾行预览");
const BW_SRC = slice('const BW_RED = "rgba(255,64,86,.95)";', "/* 攻击条渲染", "阻挡预警");

/* 原版几何（engine.js:14-70 一带的常量；这里只抄数值，不抄逻辑） */
const BASE_MATRIX = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  O: [[1, 1], [1, 1]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
};
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];
const COLS = 10, TOT = 40, BUF = 20, SPAWN_UP = 2;

/* ------------------------------------------------------------ 沙箱 preamble */
const PREAMBLE = `
  const COLS = ${COLS}, TOT = ${TOT}, BUF = ${BUF}, SPAWN_UP = ${SPAWN_UP};
  const VIS_ROWS = 20.5, OVER_ROWS = 1.5;
  const ROWS = 20;
  const FIELD_ROWS = 40;
  let cell = 48, dpr = 1, cellDev = 48;
  let FIELD_TOP_ROW = TOT - VIS_ROWS;
  const FIELD_UP_DEV = { player: 0, bot: 0 };
  const tune = { garbagePreview: true, blockWarn: true };
  const __mode = { versus: false, backfire: false, nuke: false, reserve: false };
  function versusMode(){ return __mode.versus; }
  function soloBackfireMode(){ return __mode.backfire; }
  function soloNukeMode(){ return __mode.nuke; }
  function overflowReserveOn(){ return __mode.reserve; }
  function fieldRowsNow(){ return overflowReserveOn() ? (VIS_ROWS + OVER_ROWS) : VIS_ROWS; }
  function fieldTopRowNow(){ return TOT - fieldRowsNow(); }

  let board = null, cur = null, queue = [], holdType = null, canHold = true, clutchPending = false;
  let backfirePending = 0, playerGarbagePending = 0, playerAtk = [];
  const BotField = { board: null, cur: null, queue: [], hold: null, canHold: true, clutchPending: false };

  /* 原版 stackHeight（engine.js 后段）——逐字逻辑只有 4 行，直接放这里 */
  function stackHeight(bd){
    for(let r=0;r<TOT;r++){ for(let c=0;c<COLS;c++) if(bd[r][c]) return TOT - r; }
    return 0;
  }
  /* DOM / 画布相关：这两个功能里只影响绘制，不影响模型；给空壳即可 */
  function px(v){ return Math.round(v * dpr); }
  function el(){ return null; }
  const document = { createElement(){ return {}; } };
  const window = {};
  function getComputedStyle(){ return { boxShadow: "none" }; }
`;

const POSTAMBLE = `
  globalThis.__api = {
    setState, gpPendingLinesLeft, gpPendingLinesBot, gpPreviewModel, gpEnabled,
    gpFieldRed, bwEnabled, bwDangerLevel, bwPredictSpawnSpot, bwFieldRisk, bwHoldTopout,
    bwSpawnGarbageLeft, bwSpawnGarbageBot, bwSpawnSpotFrom, bwSpawnSpotFromLifted,
    bwSpawnFits, bwSpawnFitsLifted, bwLiftTopout
  };
`;

/* 原版 SHAPES（engine.js 的构造方式：BASE_MATRIX 逐个转 4 个方向） */
function rotateMatrix(m) {
  const n = m.length, out = [];
  for (let r = 0; r < n; r++) { out.push([]); for (let c = 0; c < n; c++) out[r].push(m[n - 1 - c][r]); }
  return out;
}
function buildShapes() {
  const out = {};
  for (const t of TYPES) {
    const states = [];
    let m = BASE_MATRIX[t];
    for (let s = 0; s < 4; s++) {
      const cells = [];
      for (let r = 0; r < m.length; r++) for (let c = 0; c < m.length; c++) if (m[r][c]) cells.push([r, c]);
      states.push({ cells, size: m.length });
      m = rotateMatrix(m);
    }
    out[t] = states;
  }
  return out;
}
const SHAPES = buildShapes();

/* 把夹具里的稀疏行（字符串）变成 40×10 的 0/1 盘面 */
function toBoard(rows) {
  const b = [];
  for (let r = 0; r < TOT; r++) {
    const line = rows && rows[r] ? rows[r] : "..........";
    const row = [];
    for (let c = 0; c < COLS; c++) row.push(line[c] === "#" ? 1 : 0);
    b.push(row);
  }
  return b;
}

/* 沙箱状态注入（原版函数读的就是这些模块级变量） */
const setupSrc = `
  function setState(st){
    __mode.versus = st.mode === "versus";
    __mode.backfire = st.mode === "backfire";
    __mode.nuke = st.mode === "nuke";
    __mode.reserve = !!st.reserve;
    board = toBoard(st.board);
    cur = st.cur ? { type: st.cur.type, rot: st.cur.rot|0, x: st.cur.x, y: st.cur.y } : null;
    queue = (st.queue || []).slice();
    holdType = st.hold || null;
    canHold = st.canHold !== false;
    clutchPending = !!st.clutch;
    backfirePending = st.backfire | 0;
    playerGarbagePending = st.pending | 0;
    playerAtk = (st.atk || []).slice();
    const bt = st.bot || null;
    BotField.board = bt ? toBoard(bt.board) : null;
    BotField.cur = bt && bt.cur ? { type: bt.cur.type, rot: bt.cur.rot|0, x: bt.cur.x, y: bt.cur.y } : null;
    BotField.queue = bt ? (bt.queue || []).slice() : [];
    BotField.hold = bt ? (bt.hold || null) : null;
    BotField.canHold = !bt || bt.canHold !== false;
    BotField.clutchPending = !!(bt && bt.clutch);
    __bot.pending = bt ? (bt.pending | 0) : 0;
    __bot.atk = bt ? (bt.atk || []).slice() : [];
    /* 暴露给生成器（这些在引擎里是模块级私有变量） */
    globalThis.__board = board;
    globalThis.__cur = cur;
    globalThis.__botBoard = BotField.board;
    globalThis.__botCur = BotField.cur;
  }
  /* botGarbagePending / botAtk 在原版是独立变量；这里用 __bot 承载 */
  const __bot = { pending: 0, atk: [] };
`;

/* 把原版 gpPendingLinesBot / bwSpawnGarbageBot 里对 botGarbagePending / botAtk 的
   引用替换成沙箱里的 __bot（只改**变量名**，不改逻辑） */
function patchBotVars(src) {
  return src
    .replace(/\bbotGarbagePending\b/g, "__bot.pending")
    .replace(/\bbotAtk\b/g, "__bot.atk");
}

const SRC = [
  PREAMBLE,
  "const TYPES = " + JSON.stringify(TYPES) + ";",
  "const BASE_MATRIX = " + JSON.stringify(BASE_MATRIX) + ";",
  "function rotateMatrix(m){ const n=m.length,out=[]; for(let r=0;r<n;r++){ out.push([]); for(let c=0;c<n;c++) out[r].push(m[n-1-c][r]); } return out; }",
  "const SHAPES = {}; (function(){ for(const t of TYPES){ const states=[]; let m=BASE_MATRIX[t];" +
    " for(let s=0;s<4;s++){ const cells=[]; for(let r=0;r<m.length;r++) for(let c=0;c<m.length;c++) if(m[r][c]) cells.push([r,c]);" +
    " states.push({cells,size:m.length}); m=rotateMatrix(m); } SHAPES[t]=states; } })();",
  "function toBoard(rows){ return " + toBoard.toString() + "(rows); }",
  setupSrc,
  patchBotVars(GP_SRC),
  patchBotVars(BW_SRC),
  POSTAMBLE,
].join("\n");

const sandbox = { console, Math, JSON, Array, Object, Number, String, Boolean, Error };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(SRC, sandbox, { filename: "engine-warn-extract.js" });
const api = sandbox.__api;

/* ------------------------------------------------------------------ 局面 */
/* 确定性 LCG（不用 Math.random，保证每次生成同一批夹具） */
let seed = 20261214;
function rnd() { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 4294967296; }
function ri(n) { return Math.floor(rnd() * n); }
function pick(arr) { return arr[ri(arr.length)]; }

const EMPTY = Array.from({ length: TOT }, () => "..........");

/* 造一块盘面：底部堆叠 + 随机洞 + 偶尔整行 */
function makeBoard(opt) {
  const o = Object.assign({ minTop: 20, maxTop: 39, solid: false }, opt || {});
  const rows = EMPTY.slice();
  const heights = [];
  for (let c = 0; c < COLS; c++) heights.push(o.solid ? o.maxTop + 1 : o.minTop + ri(o.maxTop - o.minTop + 1));
  for (let c = 0; c < COLS; c++) {
    for (let k = 0; k < heights[c]; k++) {
      const r = TOT - 1 - k;
      const line = rows[r];
      rows[r] = line.slice(0, c) + "#" + line.slice(c + 1);
    }
    /* 随机留 1 个洞（不要满行）：高度 > 3 时有 35% 概率挖掉中间一格 */
    if (heights[c] > 3 && rnd() < 0.35) {
      const rr = TOT - 1 - ri(heights[c] - 1);
      const line = rows[rr];
      rows[rr] = line.slice(0, c) + "." + line.slice(c + 1);
    }
  }
  /* 真实盘面不会留着整行满（满行会被消掉）：随机打一个洞，
     否则「预测盘面」会把这一行算进 cleared，测的就不是抬升/生成位了 */
  for (let r = 0; r < TOT; r++) {
    if (rows[r].indexOf(".") < 0) {
      const c = ri(COLS);
      rows[r] = rows[r].slice(0, c) + "." + rows[r].slice(c + 1);
    }
  }
  return rows;
}

function curAt(type, rot, x, y) { return { type, rot, x, y }; }

/* 夹具：手写边界 + 随机 */
const cases = [];
function add(name, st) { cases.push(Object.assign({ name }, st)); }

const base = () => ({
  mode: "versus", reserve: false,
  board: EMPTY.slice(),
  cur: null, queue: ["I", "O", "T", "S"],
  hold: null, canHold: true, clutch: false,
  backfire: 0, pending: 0, atk: [],
  bot: { board: EMPTY.slice(), cur: null, queue: ["J", "L", "Z"], hold: null, canHold: true, clutch: false, pending: 0, atk: [] },
});

/* --- ① 预览：G 的取法（模式 / pending / atk） --- */
add("gp_empty_no_garbage", base());
add("gp_backfire_5", Object.assign(base(), { mode: "backfire", backfire: 5 }));
add("gp_pending_only", Object.assign(base(), { pending: 4 }));
add("gp_pending_plus_backfire", Object.assign(base(), { pending: 4, backfire: 3 }));
add("gp_atk_fallback", Object.assign(base(), { atk: [3, 2] }));
add("gp_pending_wins_over_atk", Object.assign(base(), { atk: [9], pending: 1, backfire: 1 }));
add("gp_marathon_no_preview", Object.assign(base(), { mode: "marathon", atk: [6], pending: 3 }));
add("gp_nuke_20", Object.assign(base(), { mode: "nuke", backfire: 20 }));
add("gp_zero_after_floor", Object.assign(base(), { pending: -5, backfire: -3 }));
/* 不同堆高 + 不同 G */
for (const h of [0, 1, 6, 12, 16, 18, 19, 20]) {
  for (const g of [1, 4, 20]) {
    const rows = EMPTY.slice();
    for (let c = 0; c < COLS; c++) for (let k = 0; k < h; k++) {
      const r = TOT - 1 - k;
      rows[r] = rows[r].slice(0, c) + "#" + rows[r].slice(c + 1);
    }
    add(`gp_stack_${h}_g${g}`, Object.assign(base(), { board: rows, backfire: g }));
  }
}

/* --- ② 危险阈值：maxH + G ≥ 17 --- */
for (const h of [15, 16, 17]) {
  for (const g of [0, 1, 2]) {
    const st = base();
    /* 平坦盘面高度 h（留最后一列空，避免满行） */
    const rows = EMPTY.slice();
    for (let c = 0; c < COLS - 1; c++) for (let k = 0; k < h; k++) {
      const r = TOT - 1 - k;
      rows[r] = rows[r].slice(0, c) + "#" + rows[r].slice(c + 1);
    }
    st.board = rows;
    st.backfire = g;
    add(`danger_h${h}_g${g}`, st);
  }
}

/* --- ③ 生成位预测：当前块硬降 / 消行 / 吃垃圾抬升 ---
   注意：flat() 造的是「每行都满」的墙，会触发真实消行；绝大多数用例要留一个洞
   （hole 列），否则测的就不是「抬升压死」而是「一次消掉十几行」。 */
const flat = (h, hole) => {
  const hc = (hole === undefined) ? 9 : hole;
  const rows = EMPTY.slice();
  for (let c = 0; c < COLS; c++) { if (c === hc) continue; for (let k = 0; k < h; k++) {
    const r = TOT - 1 - k;
    rows[r] = rows[r].slice(0, c) + "#" + rows[r].slice(c + 1);
  } }
  return rows;
};
add("pred_spawn_window_flat17", Object.assign(base(), { board: flat(17) }));
add("pred_spawn_window_flat17_g2", Object.assign(base(), { board: flat(17), atk: [2] }));
add("pred_cur_bottom", Object.assign(base(), { cur: curAt("J", 0, 3, 20), board: flat(10) }));
add("pred_cur_clear_line", Object.assign(base(), {
  cur: curAt("I", 0, 3, 24),
  board: (() => {
    /* 最底行只缺 3..6 四格，I 横放（x=3）正好补满 → 消 1 行 */
    const rows = flat(4, 9);
    let line = "..........";
    for (let c = 0; c < COLS; c++) if (c < 3 || c > 6) line = line.slice(0, c) + "#" + line.slice(c + 1);
    rows[39] = line;
    return rows;
  })(),
}));
add("pred_cur_no_clear_lift_topout", Object.assign(base(), {
  cur: curAt("O", 0, 4, 20), board: flat(19), atk: [3],
}));
add("pred_cur_no_clear_lift_ok", Object.assign(base(), {
  cur: curAt("O", 0, 4, 20), board: flat(8), atk: [4],
}));
add("pred_queue_empty", Object.assign(base(), { queue: [], board: flat(17) }));
add("pred_cur_empty_queue", Object.assign(base(), { queue: [], cur: curAt("T", 0, 3, 20), board: flat(10) }));
add("pred_topout_cur", Object.assign(base(), { cur: curAt("J", 0, 3, 20), board: flat(21) }));
add("pred_cur_in_buffer", Object.assign(base(), { cur: curAt("J", 0, 3, 18), board: flat(18) }));
/* 变红 = ③ 场地风险：硬降锁定 0 消行 + 吃这波垃圾后下一块放不下 */
add("red_true_lift_topout", Object.assign(base(), {
  cur: curAt("O", 0, 4, 20), board: flat(19), pending: 3,
}));
add("red_true_spawn_blocked", Object.assign(base(), {
  cur: curAt("O", 0, 0, 20), board: flat(16), pending: 6,
}));
add("red_false_clear_saves", Object.assign(base(), {
  cur: curAt("I", 0, 3, 24), board: (() => {
    const rows = flat(4, 9);
    let line = "..........";
    for (let c = 0; c < COLS; c++) if (c < 3 || c > 6) line = line.slice(0, c) + "#" + line.slice(c + 1);
    rows[39] = line;
    return rows;
  })(), pending: 20,
}));

/* --- ④ HOLD / 场地风险 --- */
add("hold_empty_queue_ok", Object.assign(base(), { hold: null, board: EMPTY.slice() }));
add("hold_topout_at_top", Object.assign(base(), { board: flat(20, -1), hold: "T" }));
add("hold_clutch", Object.assign(base(), { board: flat(20, -1), hold: "T", clutch: true }));
add("hold_cannot", Object.assign(base(), { board: flat(20, -1), hold: "T", canHold: false }));
add("hold_from_queue", Object.assign(base(), { board: flat(19), queue: ["I"], hold: null }));
add("risk_clear_line", Object.assign(base(), {
  cur: curAt("I", 0, 3, 24), board: flat(4), atk: [10],
}));

/* --- ⑤ 随机：低堆（不危险）与高堆（危险 / 抬升压死 / 顶出）各一批 --- */
const T = ["I", "J", "L", "O", "S", "T", "Z"];
for (let i = 0; i < 120; i++) {
  const high = i % 2 === 1;                 // 一半是「贴顶」局面
  const h = high ? 13 + ri(8) : 2 + ri(12);
  const st = base();
  const bOpt = { minTop: Math.max(0, 40 - h - 2), maxTop: Math.min(39, 40 - h + 2) };
  st.board = makeBoard(bOpt);
  const mode = high
    ? pick(["versus", "versus", "versus", "backfire", "nuke"])
    : pick(["versus", "versus", "backfire", "nuke", "marathon"]);
  st.mode = mode;
  st.pending = high ? (ri(2) === 0 ? 1 + ri(7) : 0) : (ri(4) === 0 ? ri(4) : 0);
  st.backfire = high ? (ri(2) === 0 ? ri(6) : 0) : (ri(5) === 0 ? ri(4) : 0);
  st.atk = high ? [1 + ri(7)] : (ri(3) === 0 ? [ri(3) + 1] : []);
  st.hold = ri(2) === 0 ? pick(T) : null;
  st.canHold = ri(4) !== 0;
  st.clutch = ri(5) === 0;
  const q = [];
  for (let k = 0; k < 3 + ri(3); k++) q.push(pick(T));
  st.queue = q;
  if (high || ri(2) === 0) {
    const ty = pick(T);
    st.cur = curAt(ty, ri(4), 2 + ri(6), 18 + ri(6));
  }
  st.bot = {
    board: makeBoard(high ? bOpt : { minTop: 20, maxTop: 34 }),
    cur: (high || ri(2) === 0) ? curAt(pick(T), ri(4), 2 + ri(6), 18 + ri(6)) : null,
    queue: [pick(T), pick(T), pick(T)],
    hold: ri(2) === 0 ? pick(T) : null,
    canHold: ri(4) !== 0,
    clutch: ri(5) === 0,
    pending: high ? (ri(2) === 0 ? 1 + ri(7) : 0) : (ri(4) === 0 ? ri(4) : 0),
    atk: high ? [1 + ri(7)] : (ri(3) === 0 ? [ri(3) + 1] : []),
  };
  st.name = "rnd_" + i;
  add(st.name, st);
}

/* --------------------------------------------------- 逐条跑原版函数取期望 */
function cellsOf(pred) {
  if (!pred) return null;
  return pred.cells.map((q) => [q.c, q.r]);
}

const fixtures = [];
for (const st of cases) {
  api.setState(st);
  const board = sandbox.__board;
  const gLeft = api.gpPendingLinesLeft();
  const gBot = api.gpPendingLinesBot();
  const gp = api.gpPreviewModel(board, gLeft);
  const d = api.bwDangerLevel(board, gLeft);
  const pred = api.bwPredictSpawnSpot("player");
  const gRisk = api.bwSpawnGarbageLeft();
  const nextType = (st.queue && st.queue[0]) || null;
  const fieldRisk = api.bwFieldRisk(board, sandbox.__cur, nextType, gRisk);
  const holdTop = api.bwHoldTopout(board, st.hold || null, st.queue, st.canHold !== false, !!st.clutch);
  const bd = sandbox.__botBoard;
  const bDanger = bd ? api.bwDangerLevel(bd, gBot) : null;
  const bPred = bd ? api.bwPredictSpawnSpot("bot") : null;
  const bRisk = bd ? api.bwFieldRisk(bd, sandbox.__botCur, (st.bot.queue && st.bot.queue[0]) || null,
    api.bwSpawnGarbageBot()) : null;

  fixtures.push({
    st,
    expect: {
      gpG: gLeft,
      /* 原版模型返回的是**像素**（(fieldRowsNow()-h-G)*cell）；这里折回「行」，
         这样夹具与画布 cell 尺寸无关 */
      gpYs: gp ? gp.ys.map((v) => Math.round((v / 48) * 1000) / 1000) : null,
      gpClamped: gp ? !!gp.clamped : false,
      gpRed: !!api.gpFieldRed("player"),
      danger: d.danger, maxH: d.maxH, dangerG: d.G,
      pred: pred ? {
        x0: pred.x0, y: pred.y, topout: pred.topout,
        cells: cellsOf(pred),
        cleared: pred.cleared, liftedG: pred.liftedG, liftTopout: pred.liftTopout,
        spawnWindow: pred.spawnWindow,
      } : null,
      fieldTopout: !!(fieldRisk && fieldRisk.topout),
      holdTopout: !!holdTop,
      botG: gBot,
      botDanger: bDanger ? bDanger.danger : null,
      botMaxH: bDanger ? bDanger.maxH : null,
      botPred: bPred ? {
        x0: bPred.x0, y: bPred.y, topout: bPred.topout,
        cells: cellsOf(bPred), cleared: bPred.cleared, liftedG: bPred.liftedG,
        liftTopout: bPred.liftTopout, spawnWindow: bPred.spawnWindow,
      } : null,
      botFieldTopout: !!(bRisk && bRisk.topout),
    },
  });
}

/* --------------------------------------------------------------- 输出 Lua */
function luaStr(s) { return JSON.stringify(String(s)); }
function luaBool(v) { return v ? "true" : "false"; }
function luaNum(v) {
  if (v === null || v === undefined) return "nil";
  if (!Number.isFinite(v)) return "0";
  return String(Math.round(v * 1000) / 1000);
}
function luaArr(a, fn) {
  if (!a) return "nil";
  return "{ " + a.map(fn).join(", ") + " }";
}
function luaCur(c) {
  if (!c) return "nil";
  return `{ type = ${luaStr(c.type)}, rot = ${luaNum(c.rot)}, x = ${luaNum(c.x)}, y = ${luaNum(c.y)} }`;
}
function luaPred(p) {
  if (!p) return "nil";
  return `{ x0 = ${luaNum(p.x0)}, y = ${luaNum(p.y)}, topout = ${luaBool(p.topout)},
      cells = ${luaArr(p.cells, (q) => `{ ${luaNum(q[0])}, ${luaNum(q[1])} }`)},
      cleared = ${luaNum(p.cleared)}, liftedG = ${luaNum(p.liftedG)},
      liftTopout = ${luaBool(p.liftTopout)}, spawnWindow = ${luaBool(p.spawnWindow)} }`;
}
function luaRows(rows) {
  return "{ " + rows.map((r) => luaStr(r)).join(",\n      ") + " }";
}

const lines = [];
lines.push("-- 自动生成，请勿手改：`<node> qxqy/blockfall/tools/warn_fixtures.mjs`");
lines.push("-- 期望值全部由 src/shared/engine.js 的原版函数（逐字提取）现场算出。");
lines.push("return {");
for (const f of fixtures) {
  const st = f.st, e = f.expect;
  lines.push("  {");
  lines.push(`    name = ${luaStr(st.name)}, mode = ${luaStr(st.mode)},`);
  lines.push(`    board = ${luaRows(st.board)},`);
  lines.push(`    cur = ${luaCur(st.cur)},`);
  lines.push(`    queue = ${luaArr(st.queue, luaStr)},`);
  lines.push(`    hold = ${st.hold ? luaStr(st.hold) : "nil"}, canHold = ${luaBool(st.canHold !== false)}, clutch = ${luaBool(!!st.clutch)},`);
  lines.push(`    backfire = ${luaNum(st.backfire | 0)}, pending = ${luaNum(st.pending | 0)}, atk = ${luaArr(st.atk, luaNum)},`);
  const b = st.bot;
  if (b) {
    lines.push(`    bot = {`);
    lines.push(`      board = ${luaRows(b.board)},`);
    lines.push(`      cur = ${luaCur(b.cur)},`);
    lines.push(`      queue = ${luaArr(b.queue, luaStr)},`);
    lines.push(`      hold = ${b.hold ? luaStr(b.hold) : "nil"}, canHold = ${luaBool(b.canHold !== false)}, clutch = ${luaBool(!!b.clutch)},`);
    lines.push(`      pending = ${luaNum(b.pending | 0)}, atk = ${luaArr(b.atk, luaNum)},`);
    lines.push(`    },`);
  } else {
    lines.push("    bot = nil,");
  }
  lines.push(`    expect = {`);
  lines.push(`      gpG = ${luaNum(e.gpG)}, gpYs = ${luaArr(e.gpYs, luaNum)}, gpClamped = ${luaBool(e.gpClamped)}, gpRed = ${luaBool(e.gpRed)},`);
  lines.push(`      danger = ${luaBool(e.danger)}, maxH = ${luaNum(e.maxH)}, dangerG = ${luaNum(e.dangerG)},`);
  lines.push(`      pred = ${luaPred(e.pred)},`);
  lines.push(`      fieldTopout = ${luaBool(e.fieldTopout)}, holdTopout = ${luaBool(e.holdTopout)},`);
  lines.push(`      botG = ${luaNum(e.botG)}, botDanger = ${e.botDanger === null ? "nil" : luaBool(e.botDanger)}, botMaxH = ${luaNum(e.botMaxH)},`);
  lines.push(`      botPred = ${luaPred(e.botPred)},`);
  lines.push(`      botFieldTopout = ${luaBool(e.botFieldTopout)},`);
  lines.push(`    },`);
  lines.push("  },");
}
lines.push("}");
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, lines.join("\n") + "\n", "utf8");

const gps = fixtures.filter((f) => f.expect.gpYs).length;
const preds = fixtures.filter((f) => f.expect.pred).length;
console.log(`[ok] ${fixtures.length} 条夹具 → ${path.relative(ROOT, OUT)}`);
console.log(`     其中 预览模型 ${gps} 条 / 生成位预测 ${preds} 条 / 危险阈值 ${fixtures.filter((f) => f.expect.danger).length} 条危险`);
