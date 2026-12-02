/* 单局面离线重放（带 botCandidates 明细）：给定一个 case JSON（board/cur/next/hold/canHold/pieces/well/goal/gene/b2b/combo/lines/quads），
   用当前 src/shared/bot-planner.js 跑一次 botPlanActions，并打印候选落点（含洞数/净增洞/分数/是否用井）。
   用途：把页面对局里某一手的局面抠出来，离线看「为什么选了这个落点」。
   用法：node _debug/replay-case.mjs <case.json> [--cands=12] [--dump]
   加载方式照抄 _debug/probe/replay-state.mjs。 */
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { loadBotBundle } from "../tools/lib/bot-bundle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const PLAN = loadBotBundle().source;   /* src/shared/bot/ 模块拼接 */

function matchBlock(src, start){
  let i = start, depth = 0, inStr = null, inLineC = false, inBlockC = false, inTpl = false;
  for(; i < src.length; i++){
    const ch = src[i], prev = src[i-1];
    if(inLineC){ if(ch === "\n") inLineC = false; continue; }
    if(inBlockC){ if(ch === "*" && src[i+1] === "/"){ inBlockC = false; i++; } continue; }
    if(inStr){ if(ch === "\\"){ i++; continue; } if(ch === inStr) inStr = null; continue; }
    if(inTpl){ if(ch === "\\"){ i++; continue; } if(ch === "`") inTpl = false; continue; }
    if(ch === "/" && src[i+1] === "/"){ inLineC = true; i++; continue; }
    if(ch === "/" && src[i+1] === "*"){ inBlockC = true; i++; continue; }
    if(ch === '"' || ch === "'"){ inStr = ch; continue; }
    if(ch === "`"){ inTpl = true; continue; }
    if(ch === "{" || ch === "(" || ch === "[") depth++;
    else if(ch === "}" || ch === ")" || ch === "]"){ depth--; if(depth === 0) return src.slice(start, i+1); }
  }
  throw new Error("unbalanced block at " + start);
}
function grabFn(src, name){
  const k = src.indexOf("function " + name + "(");
  if(k < 0) throw new Error("function not found: " + name);
  const b = src.indexOf("{", k);
  return src.slice(k, b) + matchBlock(src, b);
}
function grabDecl(src, decl){
  const re = new RegExp("^(?:const|var|let) " + decl + "\\s*=", "m");
  const m = re.exec(src);
  if(!m) throw new Error("decl not found: " + decl);
  const start = m.index, eq = src.indexOf("=", start);
  let i = eq + 1, depth = 0, inStr = null, inTpl = false, inLineC = false, inBlockC = false;
  for(; i < src.length; i++){
    const ch = src[i];
    if(inLineC){ if(ch === "\n") inLineC = false; continue; }
    if(inBlockC){ if(ch === "*" && src[i+1] === "/"){ inBlockC = false; i++; } continue; }
    if(inStr){ if(ch === "\\"){ i++; continue; } if(ch === inStr) inStr = null; continue; }
    if(inTpl){ if(ch === "\\"){ i++; continue; } if(ch === "`") inTpl = false; continue; }
    if(ch === "/" && src[i+1] === "/"){ inLineC = true; i++; continue; }
    if(ch === "/" && src[i+1] === "*"){ inBlockC = true; i++; continue; }
    if(ch === '"' || ch === "'"){ inStr = ch; continue; }
    if(ch === "`"){ inTpl = true; continue; }
    if(ch === "{" || ch === "(" || ch === "[") depth++;
    else if(ch === "}" || ch === ")" || ch === "]") depth--;
    else if(ch === ";" && depth === 0) return src.slice(start, i+1);
  }
  throw new Error("unterminated decl: " + decl);
}

const parts = [];
for(const d of ["COLS","FIELD_ROWS","BUF","TOT","SPAWN_UP","TYPES","COLOR","BASE_MATRIX","KICK_JLSTZ","KICK_I","KICK_I_PLUS","BOT_GENE_DEFAULT"])
  parts.push(grabDecl(ENG, d));
parts.push("const tune={ srsPlus:true };");
for(const f of ["rotateMatrix","kickTable","occupied","sfxComboAttack","attackLines","atkTotal","stackHeight"])
  parts.push(grabFn(ENG, f));
{
  const k = ENG.indexOf("const SHAPES = {};");
  const end = ENG.indexOf("function occupied(", k);
  parts.push(ENG.slice(k, end));
}
const driver = `
var window = {};
var versusMode = function(){ return true; };
var vsStats = { P:{ clear:[0,0,0,0,0], lines:0 }, B:{ clear:[0,0,0,0,0], lines:0 } };
var pieces = 0, lines = 0, b2b = false, combo = 0;
var botAtk = [];
var botGene = BOT_GENE_DEFAULT;
function holeCount(b){
  var hs = botHoleState(b), out = 0;
  for(var c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    var seen = false;
    for(var r=0;r<TOT;r++){ if(b[r][c]) seen = true; else if(seen){ out++; break; } }
  }
  return { all: hs.holes, out: out };
}
function boardShape(b){
  var hh = [], maxH = 0, bump = 0;
  for(var c=0;c<COLS;c++){
    var h = 0;
    for(var r=0;r<TOT;r++){ if(b[r][c]){ h = TOT - r; break; } }
    hh.push(h);
    if(h > maxH) maxH = h;
  }
  for(var c2=1;c2<COLS;c2++) bump += Math.abs(hh[c2] - hh[c2-1]);
  var lo = Math.min.apply(null, hh), hi = Math.max.apply(null, hh);
  return { hh: hh, maxH: maxH, bump: bump, spread: hi - lo };
}
globalThis.__api = {
  plan: function(state){ return botPlanActions(state); },
  cands: function(state){
    var hs = botHoleState(state.board);
    var list = botCandidates(state.board, state.cur.type, (state.next||[])[0] || null, false, hs);
    var out = [];
    for(var i=0;i<list.length;i++){
      var c = list[i], nb = c.sim.grid;
      var h = holeCount(nb);
      var sh = boardShape(nb);
      out.push({ rot:c.rot, x:c.x, y:c.y, score:Math.round(c.sim.score), lines:c.sim.lines,
                 holes:h.all, holesOut:h.out, netHoles:h.all - hs.holes,
                 tsSlot:!!c.sim.isTSlot, hh:sh.hh, maxH:sh.maxH, bump:sh.bump, spread:sh.spread });
    }
    out.sort(function(a,b){ return b.score - a.score; });
    return { preHoles: hs.holes, n: list.length, list: out };
  },
  flags: function(){ return { well: botWellCol, goal: botGoal, protect: botProtectWell, tsOn: botTSpotOn,
    orderds: botOrdRelax, waiveA: (typeof BOT_TS_WAIVE_A !== "undefined") ? BOT_TS_WAIVE_A : "?" }; },
  setState: function(w, g){ botWellCol = w; botWellW = 1; botGoal = g; botGoalSide = "P"; }
};
`;
const SRC = parts.join("\n") + "\n" + PLAN + "\n" + driver;

const TOT = 40, COLS = 10, BUF = 20;
const argv = process.argv.slice(2);
const file = argv.find(a => !a.startsWith("--"));
const candN = (() => { const a = argv.find(x => x.startsWith("--cands=")); return a ? parseInt(a.split("=")[1], 10) : 12; })();
const rawSpec = JSON.parse(fs.readFileSync(file, "utf8"));
const specs = Array.isArray(rawSpec) ? rawSpec : [rawSpec];
const quiet = argv.includes("--quiet") || specs.length > 1;

function makeCtx(){
  const ctx = vm.createContext({ console, performance, Date, Math, JSON, Array, Object, String, Number, Boolean, Error, isFinite, parseInt, parseFloat, globalThis: null });
  ctx.globalThis = ctx;
  vm.runInContext(SRC, ctx, { filename: "bot-sandbox.js" });
  return ctx;
}
function runOne(spec, label){
  const ctx = makeCtx();
  const board = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(false);
    const line = (spec.board && spec.board[r]) || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch && ch !== "." && ch !== "0" && ch !== " ") row[c] = ch; }
    board.push(row);
  }
  const cur = spec.cur || { type: spec.type, rot: 0, x: 3, y: BUF };
  const state = {
    board: board, cur: cur, next: spec.next || [], hold: spec.hold || null,
    canHold: (spec.canHold === undefined ? true : !!spec.canHold),
    __side: "A", pieces: spec.pieces || 0, b2b: !!spec.b2b, combo: spec.combo | 0,
    lines: spec.lines | 0, quads: spec.quads | 0, quadsOpp: 0,
    garbageWaves: [], garbageOppWaves: [], garbage: 0, backfire: false
  };
  vm.runInContext("pieces = " + (spec.pieces || 0) + "; lines = " + (spec.lines | 0) + "; b2b = " + !!spec.b2b + "; combo = " + (spec.combo | 0) + ";", ctx);
  if(spec.gene) vm.runInContext("botGene = " + JSON.stringify(spec.gene) + ";", ctx);
  ctx.__api.setState((typeof spec.well === "number") ? spec.well : -1, spec.goal || "well");
  if(spec.quads) vm.runInContext("vsStats.P.clear[4] = " + (spec.quads | 0) + ";", ctx);
  if(spec.extraSet) vm.runInContext(spec.extraSet + ";", ctx);
  if(process.env.PLAN_SET) vm.runInContext(process.env.PLAN_SET + ";", ctx);
  const t0 = performance.now();
  const plan = ctx.__api.plan(state);
  const ms = performance.now() - t0;
  const C = ctx.__api.cands(state);
  if(!quiet){
    console.log("case =", label, " · cur =", cur.type + " rot" + cur.rot + " x" + cur.x + " y" + cur.y,
                " · hold =", state.hold, " · next =", state.next.join(""), " · pieces =", state.pieces,
                " · well =", spec.well, " · goal =", spec.goal, " · b2b =", state.b2b, " combo =", state.combo);
    console.log("计划 =", JSON.stringify(plan), " (" + ms.toFixed(1) + "ms)");
    console.log("flags =", JSON.stringify(ctx.__api.flags()));
    console.log("候选 = " + C.n + " 个 · 手前洞(全场) = " + C.preHoles);
    for(const c of C.list.slice(0, candN)){
      console.log("  rot" + c.rot + " x" + c.x + " y" + c.y + "  score=" + c.score +
        "  lines=" + c.lines + "  holes=" + c.holes + "  holesOut=" + c.holesOut + "  net=" + c.netHoles +
        "  maxH=" + c.maxH + "  spread=" + c.spread + "  bump=" + c.bump +
        "  h=[" + c.hh.join(",") + "]" + (c.tsSlot ? "  [tsSlot]" : ""));
    }
  }
  return { label, cur: cur.type, plan, flags: ctx.__api.flags(), preHoles: C.preHoles, n: C.n, list: C.list, ms: Math.round(ms) };
}
const results = [];
for(let i = 0; i < specs.length; i++){
  const label = specs.length > 1 ? (file.split(/[\\/]/).pop() + "#" + (i + 1)) : path.basename(file);
  results.push(runOne(specs[i], label));
}
if(quiet){
  console.log("cases = " + results.length + " · 参数 = " + (process.env.PLAN_SET || "-"));
  for(const r of results){
    const best = r.list && r.list[0];
    console.log(r.label + "  " + r.cur + " plan=" + JSON.stringify(r.plan) + " (" + r.ms + "ms)" +
      " · 候选=" + r.n + " · 最佳=" + (best ? ("x" + best.x + " score=" + best.score + " lines=" + best.lines +
      " net=" + best.netHoles + " maxH=" + best.maxH + " spread=" + best.spread + " h=[" + best.hh.join(",") + "]") : "-") +
      " · well=" + r.flags.well + " goal=" + r.flags.goal);
  }
}
if(process.env.DUMP_JSON) console.log(JSON.stringify(results));

