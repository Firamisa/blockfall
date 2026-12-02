/* 离线复现：把某个具体局面喂给规划器，看它返回什么计划 + 相关全局状态。
   复用 planner-sim.mjs 的「从 engine.js 切函数 + bot-planner.js 原文」加载方式。

   用法：node _debug/probe/replay-state.mjs [state.json]
   不给文件就用内置的「LJSITOZ 开局第 3 块 S」局面。 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { loadBotBundle } from "../../tools/lib/bot-bundle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
/* PLANNER=before / before2 → 用 _debug/probe/ 下的修复前快照跑同一个局面，做前后对比
   （before = 换牌错位修复之前；before2 = 井带 canFillGap 修复之前） */
const _sel = process.env.PLANNER || "";
const PLAN_FILE = _sel === "before" ? path.join(ROOT, "_debug/probe/planner-before.js")
  : _sel === "before2" ? path.join(ROOT, "_debug/probe/planner-before2.js")
  : "";
const PLAN = PLAN_FILE ? fs.readFileSync(PLAN_FILE, "utf8") : loadBotBundle().source;
console.log("planner =", PLAN_FILE ? path.relative(ROOT, PLAN_FILE) : "src/shared/bot/ (模块拼接)");

function matchBlock(src, start) {
  let i = start, depth = 0, inStr = null, inLineC = false, inBlockC = false, inTpl = false;
  for (; i < src.length; i++) {
    const ch = src[i], prev = src[i - 1];
    if (inLineC) { if (ch === "\n") inLineC = false; continue; }
    if (inBlockC) { if (ch === "*" && src[i + 1] === "/") { inBlockC = false; i++; } continue; }
    if (inStr) { if (ch === "\\") { i++; continue; } if (ch === inStr) inStr = null; continue; }
    if (inTpl) { if (ch === "\\") { i++; continue; } if (ch === "`") inTpl = false; continue; }
    if (ch === "/" && src[i + 1] === "/") { inLineC = true; i++; continue; }
    if (ch === "/" && src[i + 1] === "*") { inBlockC = true; i++; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === "`") { inTpl = true; continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error("unbalanced block at " + start);
}
function grabFn(src, name) {
  const k = src.indexOf("function " + name + "(");
  if (k < 0) throw new Error("function not found: " + name);
  const b = src.indexOf("{", k);
  return src.slice(k, b) + matchBlock(src, b);
}
function grabDecl(src, decl) {
  const re = new RegExp("^(?:const|var|let) " + decl + "\\s*=", "m");
  const m = re.exec(src);
  if (!m) throw new Error("decl not found: " + decl);
  const start = m.index;
  const eq = src.indexOf("=", start);
  let i = eq + 1, depth = 0, inStr = null, inTpl = false, inLineC = false, inBlockC = false;
  for (; i < src.length; i++) {
    const ch = src[i];
    if (inLineC) { if (ch === "\n") inLineC = false; continue; }
    if (inBlockC) { if (ch === "*" && src[i + 1] === "/") { inBlockC = false; i++; } continue; }
    if (inStr) { if (ch === "\\") { i++; continue; } if (ch === inStr) inStr = null; continue; }
    if (inTpl) { if (ch === "\\") { i++; continue; } if (ch === "`") inTpl = false; continue; }
    if (ch === "/" && src[i + 1] === "/") { inLineC = true; i++; continue; }
    if (ch === "/" && src[i + 1] === "*") { inBlockC = true; i++; continue; }
    if (ch === '"' || ch === "'") { inStr = ch; continue; }
    if (ch === "`") { inTpl = true; continue; }
    if (ch === "{" || ch === "(" || ch === "[") depth++;
    else if (ch === "}" || ch === ")" || ch === "]") depth--;
    else if (ch === ";" && depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unterminated decl: " + decl);
}

const parts = [];
for (const d of ["COLS", "FIELD_ROWS", "BUF", "TOT", "SPAWN_UP", "TYPES", "COLOR", "BASE_MATRIX",
  "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "BOT_GENE_DEFAULT"]) parts.push(grabDecl(ENG, d));
parts.push("const tune={ srsPlus:true };");
for (const f of ["rotateMatrix", "kickTable", "occupied", "sfxComboAttack", "attackLines", "atkTotal", "stackHeight"])
  parts.push(grabFn(ENG, f));
{
  const k = ENG.indexOf("const SHAPES = {};");
  const end = ENG.indexOf("function occupied(", k);
  parts.push(ENG.slice(k, end));
}

const driver = `
var window = {};
var versusMode = function(){ return true; };
var vsStats = { P:{ clear:[0,0,0,0,0] }, B:{ clear:[0,0,0,0,0] } };
var pieces = 0, lines = 0, b2b = false, combo = 0;
var botAtk = [];
var botGene = BOT_GENE_DEFAULT;
globalThis.__api = {
  plan: function(state){ return botPlanActions(state); },
  cells: SHAPES,
  dropY: function(board, type, rot, x){ try{ return botDropY(board, type, rot, x); }catch(e){ return "ERR:"+e.message; } },
  iPot: function(board){ return botIQuadPotential(board); },
  bandDead: function(board, col, canFill){ return botWellBandDead(board, col, !!canFill); },
  fillPlan: function(state){ return botWellFillPlan(state); },
  secondI: function(){ return botSecondIAvail; },
  well: function(){ return botWellCol; },
  score: function(board){ try{ return botBoardScore(board, 0, false, null, 0).score; }catch(e){ return "ERR:" + e.message; } },
  setWell: function(col){ botWellCol = col; botWellW = 1; botProtectWell = true; botAOnly = true; },
  /* 候选落点（含 coverSum：洞上方压着的方块总数，dig 进度的核心量） */
  cands: function(state, n){
    try{
      const cs = botCandidates(state.board, state.cur.type, (state.next && state.next[0]) || null, false, null);
      const pre = botHoleState(state.board);
      cs.sort(function(a, b){ return b.sim.score - a.sim.score; });
      return { preCoverSum: pre.coverSum, preHoles: pre.holes, top: cs.slice(0, n || 8).map(function(c){
        return { rot: c.rot, x: c.x, sc: Math.round(c.sim.score), lines: c.sim.lines, holes: c.sim.holes,
                 cs: (c.sim.hs && c.sim.hs.coverSum), d: (c.sim.hs && c.sim.hs.coverSum) - pre.coverSum };
      }) };
    }catch(e){ return "ERR:" + e.message; }
  },
  cached: function(){ try{ return botCachedPlace; }catch(e){ return "ERR:" + e.message; } },
  needI: function(board){ try{ return botIOnlySlots(board); }catch(e){ return "ERR:" + e.message; } },
  /* 单元测试用：在指定位置模拟一块（验证 botSimulateAt 现在按真实块型算） */
  simAt: function(board, rot, x, y, type){
    try{
      const s = botSimulateAt(board, rot, x, y, type);
      return s ? { lines: s.lines, score: Math.round(s.score), holes: s.holes, bottomRow: s.grid[TOT - 1].join("") } : null;
    }catch(e){ return "ERR:" + e.message; }
  },
  cleanCount: function(board, t){ try{ return botTypeCleanCount(board, botSurfaceRows(board), t, 5); }catch(e){ return "ERR:" + e.message; } },
  pot: function(board){ try{ return botIQuadPotential(board); }catch(e){ return "ERR:" + e.message; } },
  /* 规划结束后 planner 内部「这一侧」的状态（验证 state.b2b/combo/lines 有没有被用上） */
  live: function(){ return { b2b: botLiveB2B, combo: botLiveCombo, linesP: botLastLines.P, linesB: botLastLines.B, goal: botGoal, quads: botGoalQuads, stackUntil: botGoalStackUntil }; },
  flags: function(){ return {
    botAOnly: botAOnly, botWellCol: botWellCol, botGoal: botGoal,
    BOT_HOLD_PLAN: BOT_HOLD_PLAN, BOT_HOLD_DEEP: BOT_HOLD_DEEP,
    BOT_I_HOLD: BOT_I_HOLD, BOT_I_SWAP_BLOCK: BOT_I_SWAP_BLOCK,
    BOT_MAX_DEPTH: BOT_MAX_DEPTH, BOT_THINK_MS: BOT_THINK_MS, BOT_WELL: BOT_WELL
  }; }
};
`;
const src = parts.join("\n") + "\n" + PLAN + "\n" + driver;
const ctx = vm.createContext({ console, performance, Date, Math, JSON, Array, Object, String, Number, Boolean, Error, isFinite, parseInt, parseFloat, globalThis: null });
ctx.globalThis = ctx;
vm.runInContext(src, ctx, { filename: "bot-sandbox.js" });
/* 诊断开关：把 B 分支换 I 的判定打出来 */
vm.runInContext("BOT_TS_LOG = 1;", ctx);
if (process.env.PLAN_SET) {
  for (const kv of process.env.PLAN_SET.split(";")) {
    if (!kv.trim()) continue;
    try { vm.runInContext(kv.trim() + ";", ctx); } catch (e) { console.error("[PLAN_SET] " + kv + " -> " + e.message); }
  }
  console.error("[PLAN_SET] " + process.env.PLAN_SET);
}

const TOT = 40, COLS = 10, BUF = 20;
function emptyBoard() { return Array.from({ length: TOT }, () => new Array(COLS).fill(false)); }
function units(type, rot) { return ctx.__api.cells[type][rot].cells; }
/* SHAPES 里的 cells 是 [行, 列]（engine 的 occupied 用 p[0]=行、p[1]=列） */
function dropY(board, type, rot, x) {
  let y = BUF;
  for (;;) {
    let ok = true;
    for (const c of units(type, rot)) {
      const r = y + 1 + c[0], cc = x + c[1];
      if (r >= TOT || cc < 0 || cc >= COLS || board[r][cc]) { ok = false; break; }
    }
    if (!ok) return y;
    y++;
  }
}
function place(board, type, rot, x, y) {
  for (const c of units(type, rot)) board[y + c[0]][x + c[1]] = type;
}

const arg = process.argv[2];
let spec;
if (arg) {
  spec = JSON.parse(fs.readFileSync(arg, "utf8"));
} else {
  /* 浏览器实测的同一局面：L 从 x=3 右移 4 格硬降；J 从 x=3 左移 3 格硬降；
     第 3 块是 S（暂存空），Next = I T O Z T */
  spec = { placed: [{ type: "L", rot: 0, x: 7 }, { type: "J", rot: 0, x: 0 }],
    cur: { type: "S", rot: 0, x: 3, y: BUF }, next: ["I", "T", "O", "Z", "T"], hold: null, pieces: 2,
    /* 实验室 AI-A 送进 Worker 的基因 = 页面默认基因 + atk 0.6、tspin 3 */
    gene: { agg: 0.4, lines: 0.76, holes: 3, cover: 1, dee: 0, high: 10, dig: 4, bump: 0.03, atk: 1.2, tspin: 3 } };
}
const board = emptyBoard();
if (spec.board) {
  /* spec.board：40 行字符串（'#' 或块型字母 = 有块，其它 = 空），直接还原盘面 */
  for (let r = 0; r < TOT && r < spec.board.length; r++) {
    const row = spec.board[r];
    for (let c = 0; c < COLS && c < row.length; c++) {
      const ch = row[c];
      if (ch !== "." && ch !== " " && ch !== "·") board[r][c] = ch;
    }
  }
} else {
  for (const p of spec.placed || []) place(board, p.type, p.rot, p.x, dropY(board, p.type, p.rot, p.x));
}

const state = {
  board, cur: spec.cur, next: spec.next, hold: spec.hold || null,
  canHold: (spec.canHold === undefined ? true : !!spec.canHold),
  __side: "A", pieces: spec.pieces || 0, b2b: false, combo: 0,
  garbageWaves: [], quads: 0, quadsOpp: 0
};
/* spec 里给了就用（验证 state.b2b / state.combo / state.lines 这条传递链） */
if (spec.b2b !== undefined) state.b2b = !!spec.b2b;
if (spec.combo !== undefined) state.combo = spec.combo | 0;
if (spec.lines !== undefined) state.lines = spec.lines | 0;
vm.runInContext("pieces = " + (spec.pieces || 0) + ";", ctx);
/* spec.quads：模拟「这一侧已经打了 N 发四消」—— Worker 里是 state.quads 写进 vsStats[side].clear[4]，
   用来验证 goal 状态机（四消后进入 stack 整理 6 块）。 */
if (spec.quads !== undefined) {
  vm.runInContext("vsStats.P.clear[4] = " + (spec.quads | 0) + "; botGoalQuads = 0; botGoal = 'well';", ctx);
}
const gene = spec.gene || null;
if (gene) vm.runInContext("botGene = " + JSON.stringify(gene) + ";", ctx);
console.log("状态:", JSON.stringify(spec));
console.log("iPot =", ctx.__api.iPot(board));
const t0 = performance.now();
const plan = ctx.__api.plan(state);
const ms = performance.now() - t0;
console.log("计划 =", JSON.stringify(plan), " (" + ms.toFixed(1) + "ms)");
console.log("flags =", JSON.stringify(ctx.__api.flags()));
console.log("live  =", JSON.stringify(ctx.__api.live()));
if (process.env.PROBE_CAND) {
  console.log("PROBE_CAND:", JSON.stringify(ctx.__api.cands(state, 10), null, 1));
}
if (process.env.PROBE_CACHE) {
  const c = ctx.__api.cached();
  console.log("PROBE_CACHE:", JSON.stringify(c && { type: c.type, rot: c.rot, x: c.x, hold: c.hold, n0: c.n0, sigLen: (c.sig || "").length }));
}
if (process.env.PROBE_SIM) {
  /* 单元测试：底行只差右侧 4 格 → 横 I 落 col6-9 应该正好消 1 行。
     修复前 botSimulateAt 写死 T，这里会返回 null（T 的 rot0 在 (6,39) 放不下）。 */
  for (let rot = 0; rot < 4; rot++) {
    const cells = ctx.__api.cells["I"][rot].cells;
    console.log("I rot" + rot + " cells(行,列)=" + JSON.stringify(cells));
  }
  console.log("PROBE_SIM I@x6,y38:", JSON.stringify(ctx.__api.simAt(board, 0, 6, 38, "I")));
  console.log("PROBE_SIM 默认(T)@x6,y38（对照）:", JSON.stringify(ctx.__api.simAt(board, 0, 6, 38)));
}
if (process.env.PROBE_IKEEP) {
  try {
    ctx.__api.setWell(6);
    console.log("PROBE_IKEEP: needI=" + JSON.stringify(ctx.__api.needI(board)) +
                " cleanZ=" + ctx.__api.cleanCount(board, "Z") +
                " pot=" + ctx.__api.pot(board));
  } catch (e) { console.log("PROBE_IKEEP 出错:", e && e.message); }
}
try{
  var _w = ctx.__api.well(), _sI = ctx.__api.secondI();
  console.log("well=" + _w + " secondIAvail=" + _sI +
              " bandDead(canFill=" + _sI + ")=" + ctx.__api.bandDead(board, _w, _sI) +
              " fillPlan=" + JSON.stringify(ctx.__api.fillPlan(state)));
}catch(e){ console.log("bandDead 诊断出错:", e && e.message); }
console.log("--- 盘面（可见区有块的行） ---");
for (let r = BUF; r < TOT; r++) {
  let s = "";
  for (let c = 0; c < COLS; c++) s += board[r][c] ? (board[r][c] === true ? "#" : board[r][c]) : ".";
  if (s.replace(/\./g, "").length) console.log(String(r).padStart(2) + " " + s);
}
/* 回归守卫：这个局面（LJSITOZ 开局第 3 块 S，暂存空，下一块是 I）在修复前会返回
   ["hold","hard"] —— 暂存换出来的其实是 I，计划却按 T 的路径生成，I 会在出生列横着硬降。
   修复后必须是正常的 S 落点；只要还出现「hold 紧跟 hard」，就说明换牌块又取错了。 */
const bad = !!(plan && plan[0] === "hold" && (plan.length < 2 || plan[1] === "hard"));
console.log(bad ? "REGRESSION GUARD: FAIL（又出现 hold+hard：换牌块取错了）"
                : "REGRESSION GUARD: PASS（没有 hold+hard 的换牌错位）");
process.exitCode = bad ? 1 : 0;

/* SCORE_TEST=1：造一个「墙上有两处 3 行台阶」的盘面，打印 botBoardScore 的分数，
   用来确认 BOT_WELL_BAND / BOT_WELL_BAND_W 真的生效、并区分口径：
   盘面：井列 6 空；墙高 [8,8,8,8,8,8,·,5,8,5] → (7,8) 与 (8,9) 各 3 行台阶。
   逐对累加 → 两处都罚 = −16（当前口径）；若谁改成「取最大相邻落差」，会变成 −8。 */
if (process.env.SCORE_TEST) {
  const b2 = emptyBoard();
  const hh = [8, 8, 8, 8, 8, 8, 0, 5, 8, 5];
  for (let c = 0; c < COLS; c++) for (let k = 0; k < hh[c]; k++) b2[TOT - 1 - k][c] = "#";
  ctx.__api.setWell(6);
  console.log("SCORE_TEST 墙高=" + JSON.stringify(hh) + " → score=" + ctx.__api.score(b2));
}
