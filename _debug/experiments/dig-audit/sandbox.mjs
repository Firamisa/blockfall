/* 离线规划器沙箱：把 engine.js 里规划器依赖的纯计算函数切出来 + bot-planner.js 原文
   拼进 vm 里加载，暴露一个可精细诊断的 api（供 _debug/dig-audit.mjs / 回归脚本复用）。

   和 _debug/probe/replay-state.mjs 的加载方式保持一致（同一套 grabFn/grabDecl），
   额外提供：
     · snap()        当前规划器全局状态（goal / well / noDig / digOff / protect / quads ...）
     · setGlobals()  按名字改全局（BOT_DIG_* 开关、botGoal、botWellCol、botGene ...）
     · hole()/surface()/maxH()  洞状态 / 每列顶面 / 最高堆高
     · cands()       根层候选（带 cover / coverSum / holes / 分数），用于分析「选中的落点 cover 有没有涨」
     · planFull()    一次规划 + 分支归因（哪个 return 分支产出了这份计划）
     · branchLog     分支命中记录（ATK_FIRST / PC / QUAD / TS / WELLFILL / SEQ / DEEP）
     · wellPickLog   botWellColPick / botWellConflictRepick 的调用记录（状态机入口的井列）
   ⚠ 只读加载 src/shared/bot-planner.js，绝不写回。 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { loadBotBundle } from "../../tools/lib/bot-bundle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..", "..");

/* ---------- 从 engine.js 里按名字切出顶层声明（同 replay-state.mjs） ---------- */
function matchBlock(src, start) {
  let i = start, depth = 0, inStr = null, inLineC = false, inBlockC = false, inTpl = false;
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

const DRIVER = `
var window = {};
var versusMode = function(){ return true; };
var vsStats = { P:{ clear:[0,0,0,0,0] }, B:{ clear:[0,0,0,0,0] } };
var pieces = 0, lines = 0, b2b = false, combo = 0;
var botAtk = [];
var botGene = BOT_GENE_DEFAULT;
var __branchLog = [], __wellPickLog = [];
globalThis.__branchLog = __branchLog;
globalThis.__wellPickLog = __wellPickLog;
globalThis.__api = {
  plan: function(state){ return botPlanActions(state); },
  cells: BOT_CELLS,
  snap: function(){ return {
    goal: botGoal, well: botWellCol, wellW: botWellW, noDig: botGoalNoDigUntil,
    digAt: botGoalDigAt, digHoles: botGoalDigHoles, digOff: botGoalDigOffWell,
    protect: botProtectWell, quads: botGoalQuads, stackUntil: botGoalStackUntil,
    aOnly: botAOnly, clean: BOT_CLEAN, holdWhy: botHoldWhy, lastChoice: botLastChoice,
    lastLines: { P: botLastLines.P, B: botLastLines.B },
    b2b: botLiveB2B, combo: botLiveCombo, garbage: botGarbage,
    gene: { agg: botGene.agg, lines: botGene.lines, holes: botGene.holes, cover: botGene.cover,
            dee: botGene.dee, high: botGene.high, dig: botGene.dig, bump: botGene.bump,
            atk: botGene.atk, tspin: botGene.tspin }
  }; },
  hole: function(board){ return botHoleState(board); },
  surface: function(board){ return botSurfaceRows(board); },
  maxH: function(board){ return stackHeight(board); },
  dropY: function(board, type, rot, x){ return botDropY(board, type, rot, x); },
  planEnd: function(board, cur, plan, type){ try{ return botPlanEnd(board, cur, plan, type); }catch(e){ return null; } },
  iQuad: function(board){ try{ return botIQuadPotential(board); }catch(e){ return 0; } },
  iOnlySlots: function(board){ try{ return botIOnlySlots(board); }catch(e){ return []; } },
  /* 根层候选：prevHS 用调用前盘面算，和规划器根层候选同口径 */
  cands: function(state, n, withLookahead){
    try{
      const hs = botHoleState(state.board);
      const cs = botCandidates(state.board, state.cur.type, (state.next && state.next[0]) || null, false, hs);
      if(withLookahead) botLookaheadAdjust(cs, (state.next && state.next[0]) || null, (state.next && state.next[1]) || null);
      cs.sort(function(a, b){ return b.sim.score - a.sim.score; });
      return cs.slice(0, n || 10).map(function(c){
        return { rot: c.rot, x: c.x, y: c.y, score: Math.round(c.sim.score), lines: c.sim.lines,
                 holes: c.sim.holes, cover: c.sim.hs.cover, coverSum: c.sim.hs.coverSum,
                 minCover: c.sim.hs.minCover, dee: c.sim.hs.dee, spawnRoom: c.sim.spawnRoom };
      });
    }catch(e){ return "ERR:" + e.message; }
  },
  set: function(k, v){ (0, eval)(k + " = " + JSON.stringify(v)); },
  get: function(k){ try{ return (0, eval)(k); }catch(e){ return "ERR:" + e.message; } },
  /* 模拟 Worker 的 W_planOnce：每块规划前把页面/Worker 的进度全局同步进来
     （pieces / lines / b2b / combo / vsStats.clear[4] / botAtkQueue / botGoalSide）。
     这一步不能省：状态机里的 noDig 冷却读的是**全局 pieces**，stack 目标读的是 vsStats。 */
  syncProgress: function(state){
    var sk = (state.__side === "B") ? "B" : "P";
    pieces = state.pieces | 0;
    lines = state.lines | 0;
    b2b = !!state.b2b;
    combo = state.combo | 0;
    vsStats[sk].clear[4] = state.quads | 0;
    vsStats[sk === "P" ? "B" : "P"].clear[4] = state.quadsOpp | 0;
    vsStats[sk].lines = state.lines | 0;
    botAtkQueue = (state.garbageWaves || []).slice();
    botGoalSide = sk;
  },
  resetStatics: function(){ botGoal = "well"; botGoalQuads = 0; botGoalStackUntil = 0;
    botGoalDigAt = 0; botGoalDigHoles = 0; botGoalNoDigUntil = 0; botGoalDigOffWell = false;
    /* 2026-11-27：lead 新增的 dig 生命周期状态（目标井列锁定 / 进入时 coverSum），
       不重置会在「片段 → 用例」跨段运行时污染回归结果。 */
    botGoalDigWell = -1; botGoalDigCoverSum = 0;
    botWellCol = -1; botWellW = 1; botProtectWell = false;
    botLastLines.P = 0; botLastLines.B = 0; botLiveB2B = false; botLiveCombo = 0; },
  clearBranchLog: function(){ __branchLog.length = 0; __wellPickLog.length = 0; }
};
`;

export function loadPlanner(opts = {}) {
  const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
  const PLAN = opts.planFile ? fs.readFileSync(opts.planFile, "utf8") : loadBotBundle().source;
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
  const src = parts.join("\n") + "\n" + PLAN + "\n" + DRIVER;
  const ctx = vm.createContext({ console, performance, Date, Math, JSON, Array, Object, String, Number, Boolean, Error, isFinite, parseInt, parseFloat, globalThis: null });
  ctx.globalThis = ctx;
  vm.runInContext(src, ctx, { filename: "bot-sandbox.js" });

  /* ---------- 分支归因：包装会「直接 return 计划」的分支函数 ---------- */
  vm.runInContext(`
(function(){
  var defs = [["botHighestAttackPlan","ATK_FIRST"],["botPerfectClearPlan","PERFECT_CLEAR"],
              ["botQuadPlan","QUAD"],["botFindTSpinPlanAtLeast","TSPIN"],
              ["botWellFillPlan","WELL_FILL"],["botSequencePlan","SEQ"],["botDeepPlan","DEEP"]];
  defs.forEach(function(d){
    var orig = globalThis[d[0]];
    if(typeof orig !== "function") return;
    globalThis[d[0]] = function(){
      var r = orig.apply(null, arguments);
      if(r && r.length) globalThis.__branchLog.push({ tag: d[1], plan: Array.prototype.slice.call(r, 0, 8) });
      return r;
    };
  });
  var origPick = globalThis.botWellColPick;
  if(typeof origPick === "function"){
    globalThis.botWellColPick = function(board, prev){
      var r = origPick.apply(null, arguments);
      globalThis.__wellPickLog.push({ fn: "botWellColPick", prev: prev, pick: r });
      return r;
    };
  }
  var origRepick = globalThis.botWellConflictRepick;
  if(typeof origRepick === "function"){
    globalThis.botWellConflictRepick = function(board, state){
      var r = origRepick.apply(null, arguments);
      globalThis.__wellPickLog.push({ fn: "botWellConflictRepick", pick: r });
      return r;
    };
  }
})();
`, ctx);

  const api = ctx.__api;
  api.ctx = ctx;
  api.planFile = opts.planFile || "src/shared/bot/ (模块拼接)";
  api.TOT = 40; api.COLS = 10; api.BUF = 20;
  api.cloneBoard = (b) => b.map((r) => r.slice());
  api.emptyBoard = () => Array.from({ length: api.TOT }, () => new Array(api.COLS).fill(0));
  /* JSON 盘面行（'#'/'.'/字母/G）→ 沙箱棋盘；也接受 [null/字母] 二维数组 */
  api.boardFromRows = (rows) => {
    const b = api.emptyBoard();
    const rowIsString = typeof rows[0] === "string";
    for (let r = 0; r < api.TOT && r < rows.length; r++) {
      const row = rows[r];
      for (let c = 0; c < api.COLS && c < row.length; c++) {
        const ch = row[c];
        if (rowIsString) { if (ch !== "." && ch !== " " && ch !== "·") b[r][c] = ch; }
        else if (ch !== null && ch !== 0 && ch !== false) b[r][c] = ch;
      }
    }
    return b;
  };
  api.boardToRows = (b) => b.map((row) => row.map((v) => (v ? (v === true ? "#" : v) : ".")).join(""));
  api.holeState = (b) => ctx.botHoleState(b);
  api.maxHeight = (b) => ctx.stackHeight(b);
  api.surfaceRows = (b) => ctx.botSurfaceRows(b);
  api.wellPick = (b, prev) => ctx.botWellColPick(b, prev);
  /* 一次完整规划 + 快照 + 分支命中 + 井列选择记录 */
  api.planFull = (state) => {
    const before = api.snap();
    api.syncProgress(state);
    vm.runInContext("__api.clearBranchLog()", ctx);
    let plan = null, err = null;
    try { plan = ctx.botPlanActions(state); } catch (e) { err = String(e && e.stack || e); }
    const after = api.snap();
    const branchLog = ctx.__branchLog.slice();
    const wellPickLog = ctx.__wellPickLog.slice();
    const branch = branchLog.length ? branchLog[branchLog.length - 1].tag : (err ? "ERROR" : "PLAIN");
    const hole0 = ctx.botHoleState(state.board);
    return {
      plan, err, branch, branchLog, wellPickLog,
      wellIn: wellPickLog.length ? wellPickLog[0].pick : before.well,
      before, after, hole0, maxH0: ctx.stackHeight(state.board)
    };
  };
  /* 把一份计划落到盘面上：处理 hold / 动作，返回 {type, rot, x, y} 或 null */
  api.planPlacement = (state, plan) => {
    const p = (plan || []).slice();
    let type = state.cur.type, rot = state.cur.rot | 0, x = state.cur.x, y = state.cur.y;
    if (p[0] === "hold") {
      const h = state.hold || ((state.next && state.next[0]) || null);
      if (!h) return null;
      type = h; rot = 0; x = h === "O" ? 4 : 3; y = api.BUF;
      p.shift();
    }
    const end = ctx.botPlanEnd(state.board, { rot, x, y }, p, type);
    return end ? { type, rot: end.rot, x: end.x, y: end.y } : null;
  };
  /* 落子 + 消行后的盘面（用于算这一手之后洞/cover 的变化） */
  api.applyPlacement = (board, type, rot, x, y) => {
    const g = api.cloneBoard(board);
    for (const cell of api.cells[type][rot]) {
      const c = x + cell[0], r = y + cell[1];
      if (r >= 0 && r < api.TOT && c >= 0 && c < api.COLS) g[r][c] = type;
    }
    let cleared = 0;
    for (let r = api.TOT - 1; r >= 0; r--) {
      let full = true;
      for (let c = 0; c < api.COLS; c++) if (!g[r][c]) { full = false; break; }
      if (full) { g.splice(r, 1); g.unshift(new Array(api.COLS).fill(0)); cleared++; r++; }
    }
    return { board: g, cleared };
  };
  /* 「这一手落下去之后」的洞状态快照（含消行）；plan=null 时返回 null */
  api.planHoleDelta = (state, plan) => {
    const plc = api.planPlacement(state, plan);
    if (!plc) return null;
    const h0 = ctx.botHoleState(state.board);
    const ap = api.applyPlacement(state.board, plc.type, plc.rot, plc.x, plc.y);
    const h1 = ctx.botHoleState(ap.board);
    return {
      plc, cleared: ap.cleared, before: h0, after: h1,
      dHoles: h1.holes - h0.holes, dCover: h1.cover - h0.cover, dCoverSum: h1.coverSum - h0.coverSum,
      afterMaxH: ctx.stackHeight(ap.board)
    };
  };
  return api;
}

/* ---------- 常用基因（页面 AI-A 默认基因；lab 每局会 ±30% 扰动） ---------- */
export const GENE_LAB_DEFAULT = { agg: 0.4, lines: 0.76, holes: 3, cover: 1, dee: 0, high: 10, dig: 4, bump: 0.03, atk: 0.6, tspin: 0 };

export function makeState(api, o = {}) {
  const board = o.board || api.emptyBoard();
  return {
    board, cur: o.cur || { type: "T", rot: 0, x: 3, y: api.BUF },
    next: o.next || ["I", "J", "L", "O", "S"], hold: o.hold === undefined ? null : o.hold,
    canHold: o.canHold === undefined ? true : !!o.canHold,
    __side: "A", pieces: o.pieces | 0, b2b: !!o.b2b, combo: o.combo | 0,
    garbageWaves: o.garbageWaves || [], quads: o.quads | 0, quadsOpp: o.quadsOpp | 0,
    lines: o.lines | 0, backfire: !!o.backfire
  };
}
