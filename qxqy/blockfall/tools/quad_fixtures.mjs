/* ============================================================================
   quad_fixtures.mjs · 为 DeepSeek-Quad 的 Lua 移植生成差分测试夹具
   ----------------------------------------------------------------------------
   用法（仓库根目录）：
     <node.exe> qxqy/blockfall/tools/quad_fixtures.mjs

   做的事：
     1) 复刻 src/shared/engine.js 里的 BASE_MATRIX / rotateMatrix / SHAPES /
        kickTable（KICK_JLSTZ、KICK_I_PLUS；tune.srsPlus 默认 true，故 I 走 SRS+）。
     2) 把 src/shared/deepseek-quad.js 放进 node:vm 沙箱跑起来，拿到
        aiASimplePlan（脚本自己会挂到 globalThis / window 上）。
     3) 用自带的 LCG（确定性，不用 Math.random）造 200 个局面，逐条调用
        aiASimplePlan，把 { state, plan } 序列化成 Lua 源码表写出去。

   输出：qxqy/blockfall/tests/fixtures/quad_fixtures.lua
   ============================================================================ */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");          // 仓库根
const QUAD_JS = path.join(ROOT, "src", "shared", "deepseek-quad.js");
const OUT_LUA = path.join(ROOT, "qxqy", "blockfall", "tests", "fixtures", "quad_fixtures.lua");

/* ---------------------------------------------------------------- 引擎几何 */
const TOT = 40, COLS = 10, BUF = 20, SPAWN_UP = 2;
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

/* src/shared/engine.js:14-22 */
const BASE_MATRIX = {
  I: [[0, 0, 0, 0], [1, 1, 1, 1], [0, 0, 0, 0], [0, 0, 0, 0]],
  J: [[1, 0, 0], [1, 1, 1], [0, 0, 0]],
  L: [[0, 0, 1], [1, 1, 1], [0, 0, 0]],
  O: [[1, 1], [1, 1]],
  S: [[0, 1, 1], [1, 1, 0], [0, 0, 0]],
  T: [[0, 1, 0], [1, 1, 1], [0, 0, 0]],
  Z: [[1, 1, 0], [0, 1, 1], [0, 0, 0]],
};
/* src/shared/engine.js:24-33 */
const KICK_JLSTZ = {
  "01": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "10": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "12": [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  "21": [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  "23": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  "32": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "30": [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  "03": [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
};
/* src/shared/engine.js:36-45（tune.srsPlus === false 时用；这里只做完整性） */
const KICK_I = {
  "01": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "10": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "12": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "21": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "23": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "32": [[0, 0], [-2, 0], [1, 0], [-2, 1], [1, -2]],
  "30": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "03": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
};
/* src/shared/engine.js:61-70（DEFAULT_TUNE.srsPlus === true → I 的默认踢墙表） */
const KICK_I_PLUS = {
  "01": [[0, 0], [1, 0], [-2, 0], [-2, 1], [1, -2]],
  "12": [[0, 0], [-1, 0], [2, 0], [-1, -2], [2, 1]],
  "23": [[0, 0], [2, 0], [-1, 0], [2, -1], [-1, 2]],
  "30": [[0, 0], [1, 0], [-2, 0], [1, 2], [-2, -1]],
  "10": [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  "21": [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  "32": [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  "03": [[0, 0], [-1, 0], [2, 0], [2, 1], [-1, -2]],
};
const TUNE_SRS_PLUS = true;   /* engine.js DEFAULT_TUNE.srsPlus === true */

/* src/shared/engine.js:664-679 */
function rotateMatrix(m) {
  const n = m.length, out = [];
  for (let r = 0; r < n; r++) { out.push([]); for (let c = 0; c < n; c++) out[r].push(m[n - 1 - c][r]); }
  return out;
}
const SHAPES = {};
for (const t of TYPES) {
  const states = []; let m = BASE_MATRIX[t];
  for (let s = 0; s < 4; s++) {
    const cells = [];
    for (let r = 0; r < m.length; r++) for (let c = 0; c < m.length; c++) if (m[r][c]) cells.push([r, c]);
    states.push({ cells, size: m.length });
    m = rotateMatrix(m);
  }
  SHAPES[t] = states;
}
/* src/shared/engine.js:72-75 */
function kickTable(type) {
  if (type === "I") return TUNE_SRS_PLUS === false ? KICK_I : KICK_I_PLUS;
  return KICK_JLSTZ;
}

/* ---------------------------------------------------------------- 载入 quad.js */
const sandbox = {
  TOT, COLS, BUF, SPAWN_UP,
  SHAPES, kickTable, KICK_JLSTZ, KICK_I, KICK_I_PLUS,
  console: { log() {} },
};
sandbox.window = sandbox;          /* 脚本里 try { window.X = f } 会走这条（挂在 window 上） */
sandbox.globalThis = sandbox;      /* 沙箱里 globalThis 指向同一个对象，两条挂载路径都通 */
const ctx = vm.createContext(sandbox);
const quadSrc = fs.readFileSync(QUAD_JS, "utf8");
vm.runInContext(quadSrc, ctx, { filename: "src/shared/deepseek-quad.js" });

const aiASimplePlan = (ctx.window && ctx.window.aiASimplePlan) || ctx.aiASimplePlan;
if (typeof aiASimplePlan !== "function") {
  throw new Error("failed to load aiASimplePlan from deepseek-quad.js");
}

/* ---------------------------------------------------------------- 确定性伪随机 */
/* 32 位 LCG（Numerical Recipes 常数），完全确定，不用 Math.random */
let lcgState = 0x1a2b3c4d;
function rnd() {
  lcgState = (Math.imul(lcgState, 1664525) + 1013904223) >>> 0;
  return lcgState / 4294967296;
}
function ri(n) { return Math.floor(rnd() * n); }            /* 0..n-1 */
function rbool(pTrue) { return rnd() < pTrue; }
function pickOne(arr) { return arr[ri(arr.length)]; }

/* ---------------------------------------------------------------- 局面生成 */
const N_CASES = 200;

function emptyBoard() {
  const b = [];
  for (let r = 0; r < TOT; r++) b.push(new Array(COLS).fill(false));
  return b;
}

/* 随机堆 0..14 层（偶尔更极端），带随机洞；一部分局面摆出「井」结构，
   好让四消 / 井就绪 / I 浪费那几条评估分支被真正走到。 */
function makeBoard() {
  const b = emptyBoard();
  const kind = rnd();
  if (kind < 0.22) {
    /* 空盘 / 极低盘：直接空着，考验 T 槽之类 */
    if (rbool(0.5)) return b;
  }
  const layers = (kind > 0.82) ? 15 + ri(6) : ri(15);   /* 0..14 常规，偶尔 15..20 极端 */
  if (kind > 0.35 && kind < 0.75) {
    /* 「井」结构：底部若干行几乎满，只留一列（或两列）缺口 —— 四消场景 */
    const well = ri(COLS);
    const wellRows = 1 + ri(5);                         /* 1..5 */
    for (let k = 0; k < wellRows; k++) {
      const r = TOT - 1 - k;
      for (let c = 0; c < COLS; c++) b[r][c] = (c !== well);
    }
    const extra = ri(6);
    for (let k = 0; k < extra; k++) {
      const r = TOT - 1 - wellRows - k;
      if (r < 0) break;
      const lo = ri(COLS), hi = lo + ri(COLS - lo);
      for (let c = lo; c <= hi; c++) if (rbool(0.88)) b[r][c] = true;
    }
  } else {
    for (let k = 0; k < layers; k++) {
      const r = TOT - 1 - k;
      if (r < 0) break;
      const lo = (rbool(0.6) ? 0 : ri(4));
      const hi = (rbool(0.6) ? COLS - 1 : COLS - 1 - ri(4));
      for (let c = lo; c <= hi; c++) if (rbool(0.55 + 0.35 * rnd())) b[r][c] = true;
    }
  }
  /* 一部分棋子标成垃圾格 "G" 或 {t:"G"}（考验 garbageFromBoard / 挖掘奖励 / 吃垃圾罚分） */
  const gMode = ri(10);
  if (gMode < 4) {
    for (let r = 0; r < TOT; r++) {
      for (let c = 0; c < COLS; c++) {
        if (!b[r][c]) continue;
        if (rnd() < 0.16) b[r][c] = (gMode === 0) ? "G" : { t: "G" };
      }
    }
  }
  /* 偶尔把一整行做成满行（含垃圾），保证消行分支被覆盖 */
  if (rbool(0.18)) {
    const r = TOT - 1 - ri(6);
    for (let c = 0; c < COLS; c++) b[r][c] = rbool(0.85) ? (rbool(0.3) ? "G" : true) : false;
  }
  return b;
}

function makeCur() {
  const type = pickOne(TYPES);
  const rot = ri(4);
  const st = SHAPES[type][rot];
  let minC = 99, w = 0;
  for (const p of st.cells) if (p[1] < minC) minC = p[1];
  for (const p of st.cells) if (p[1] - minC + 1 > w) w = p[1] - minC + 1;
  /* 水平位置：合法范围内随机（x = left - minC 使 left ∈ [0, COLS-w]） */
  const left = ri(COLS - w + 1);
  const x = left - minC;
  /* 竖直位置：多数在生成区附近（20/21），少数极端（18..28） */
  const y = BUF + (rbool(0.8) ? ri(2) : ri(9));
  return { type, rot, x, y };
}

function makeCase() {
  const board = makeBoard();
  const cur = makeCur();
  const nNext = 2 + ri(4);                       /* 2..5 */
  const next = [];
  for (let i = 0; i < nNext; i++) next.push(pickOne(TYPES));
  const hasHold = rbool(0.4);
  const hold = hasHold ? pickOne(TYPES) : null;
  const canHold = rbool(0.8);
  const state = { board, cur, next, hold, canHold };
  if (rbool(0.3)) state.b2b = rbool(0.5);
  if (rbool(0.5)) state.combo = -1 + ri(10);
  if (rbool(0.22)) {                             /* 待受垃圾波（考验吃垃圾 / 抬升 / 生成位） */
    const n = 1 + ri(3);
    const waves = [];
    for (let i = 0; i < n; i++) waves.push(ri(9));
    state.garbageWaves = waves;
  }
  return state;
}

/* ---------------------------------------------------------------- Lua 序列化 */
function luaCell(v) {
  if (v === "G") return '"G"';
  if (v && typeof v === "object") return '{t="G"}';
  return v ? "true" : "false";
}
function luaBoard(board) {
  const rows = [];
  for (let r = 0; r < TOT; r++) {
    const cells = [];
    for (let c = 0; c < COLS; c++) cells.push(`[${c}]=${luaCell(board[r][c])}`);
    rows.push(`[${r}]={${cells.join(",")}}`);
  }
  return `{${rows.join(",")}}`;
}
function luaStr(s) { return JSON.stringify(s); }
function luaList(arr) { return `{${arr.map(luaStr).join(",")}}`; }

function luaState(s) {
  const parts = [];
  parts.push(`board=${luaBoard(s.board)}`);
  parts.push(`cur={type=${luaStr(s.cur.type)},rot=${s.cur.rot},x=${s.cur.x},y=${s.cur.y}}`);
  parts.push(`next=${luaList(s.next)}`);
  parts.push(`hold=${s.hold === null ? "nil" : luaStr(s.hold)}`);
  parts.push(`canHold=${s.canHold ? "true" : "false"}`);
  if (s.b2b !== undefined) parts.push(`b2b=${s.b2b ? "true" : "false"}`);
  if (s.combo !== undefined) parts.push(`combo=${s.combo}`);
  if (s.garbageWaves !== undefined) parts.push(`garbageWaves={${s.garbageWaves.join(",")}}`);
  return `{${parts.join(",")}}`;
}

/* ---------------------------------------------------------------- 主流程 */
const cases = [];
const lenHist = {};
for (let i = 0; i < N_CASES; i++) {
  const state = makeCase();
  const plan = aiASimplePlan(state);
  if (!Array.isArray(plan) || plan.length === 0 || plan[plan.length - 1] !== "hard") {
    throw new Error(`case ${i}: aiASimplePlan returned a non-conforming plan: ${JSON.stringify(plan)}`);
  }
  lenHist[plan.length] = (lenHist[plan.length] || 0) + 1;
  cases.push({ state, plan });
}

const lines = [];
lines.push("-- AUTO-GENERATED by qxqy/blockfall/tools/quad_fixtures.mjs — 不要手改。");
lines.push("-- 每条形如 { state = {...}, plan = {...} }；state 与原 JS 的 aiASimplePlan 输入完全一致（0 基）。");
lines.push(`-- 生成器：确定性 LCG（seed=0x1a2b3c4d），共 ${cases.length} 条。`);
lines.push("return {");
for (let i = 0; i < cases.length; i++) {
  const { state, plan } = cases[i];
  lines.push(`  { state = ${luaState(state)},`);
  lines.push(`    plan = ${luaList(plan)} },`);
}
lines.push("};");
lines.push("");

fs.mkdirSync(path.dirname(OUT_LUA), { recursive: true });
fs.writeFileSync(OUT_LUA, lines.join("\n"), "utf8");

const stat = fs.statSync(OUT_LUA);
console.log(`wrote ${path.relative(ROOT, OUT_LUA)}`);
console.log(`cases: ${cases.length}  (${(stat.size / 1024).toFixed(1)} KiB)`);
console.log("plan length histogram: " +
  Object.keys(lenHist).sort((a, b) => a - b).map((k) => `${k}:${lenHist[k]}`).join(" "));
console.log("hold-using plans: " + cases.filter((c) => c.plan[0] === "hold").length);
console.log("fallback {\"hard\"} plans: " + cases.filter((c) => c.plan.length === 1).length);
