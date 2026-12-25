/* 离线对局模拟器 · 规划器沙箱
   ----------------------------------------------------------------------------
   把 engine.js 里规划器依赖的纯计算部分切出来，再拼上 src/shared/bot/ 模块拼接的规划器
   原文，在 vm 里跑 —— 环境与页面「异步规划 Worker」里拼出来的沙箱一致
   （见 engine.js botBuildWorkerSource：TOT/COLS/BUF/TYPES/SHAPES/KICK 表/
     tune{srsPlus:true}/vsStats/versusMode()/occupied/kickTable/attackLines/
     sfxComboAttack/stackHeight/atkTotal）。同步路径是同一套规划器 + 页面更全的
   全局，二者在这些依赖上行为一致。

   ★ 规划器不复制：每次运行都直接用 tools/lib/bot-bundle.mjs 拼 src/shared/bot/ 模块。
   ★ 与页面同步路径的对应关系：
       - page: botGene = genes.A; LAB_A.plan(): 复制 botGene、atk+0.6、tspin=3
               再 botPlanActions(state)、最后还原 botGene  → 本文件 mode:"A"
       - page: 计划用完的紧急重规划直接用页面 botGene（= BOT_GENE_DEFAULT，
               没有 +0.6/ tspin 调整）→ 本文件 mode:"plain"
       - page: 规划前把 wellA/goalA/... 写进 botWellCol/goal 等全局，规划后回读
               → 本文件每次 planOnce 前写 W_*，规划后回读
   用法（Node 侧）：
     import { makeBotSandbox } from "./lab-sim/sandbox.mjs";
     const box = makeBotSandbox({ plannerPath?, flags? });
     box.setGene(geneA);                       // 页面 genes.A
     const r = box.plan(state, "A");           // { plan, well, goal, ... }
*/
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import crypto from "node:crypto";
import { loadBotBundle, BOT_DIR, BOT_MANIFEST_PATH } from "../lib/bot-bundle.mjs";

export const ROOT = path.resolve(import.meta.dirname, "..", "..");
export const ENG_PATH = path.join(ROOT, "src/shared/engine.js");
/* 规划器已模块化到 src/shared/bot/：PLAN_PATH 是"规划器源"的标识路径（manifest），
   取源码请用 loadPlannerSource()。旧代码里 PLAN_PATH 仅用于展示/比较。 */
export const PLAN_PATH = BOT_MANIFEST_PATH;
export function loadPlannerSource() { return loadBotBundle().source; }

/* ---------- 从 engine.js 里按名字切出顶层声明 ---------- */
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
export function grabFn(src, name) {
  const k = src.indexOf("function " + name + "(");
  if (k < 0) throw new Error("function not found: " + name);
  const b = src.indexOf("{", k);
  return src.slice(k, b) + matchBlock(src, b);
}
export function grabDecl(src, decl) {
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

/* 和 Worker 沙箱同一套依赖（engine.js botBuildWorkerSource 的 head + extra 列表）。
   注意 ROWS 和 COLS 是同一条声明（const COLS = 10, ROWS = 20），grabDecl("COLS") 已带上。 */
const DECLS = ["COLS", "FIELD_ROWS", "BUF", "TOT", "SPAWN_UP", "TYPES", "BASE_MATRIX",
  "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "KICK_180", "BOT_GENE_DEFAULT",
  /* 离线场地规则：直接读当前引擎的配置/节拍，不复制硬编码值。 */
  "DEFAULT_TUNE", "VERSUS_PPS_ATK_DELAY_MS", "VS_BOT_TICK_MS", "MAX_FALL", "MIN_FALL_MS"];
const FNS = ["rotateMatrix", "kickTable", "occupied", "sfxComboAttack", "attackLines", "atkTotal", "stackHeight",
  /* 生成位 / Clutch / Spin / 下落锁定与动作节拍：供 tools/sim/lib.mjs 的 Field 复用。 */
  "boardFitsOn", "fitsSpawnOn", "findSpawnSpotOn", "findSpawnClutchOn",
  "tSpinCornersOn", "isImmobileOn", "detectSpinOn", "fieldStepFall", "fieldStepSpawnWindow", "botActionTickMs",
  "softDropIntervalMs", "softFallIntervalMs",
  /* staged 攻击的纯队列原语：引擎与离线虚拟时钟用同一份入队 / 到期搬运 / 抵消实现。 */
  "atkStageWave", "atkMatureQueue", "cancelStagedAtk",
  /* 玩家 / BOT 共用落块状态机：离线 Field 直接调用，避免模拟器再维护一份重置 / 强制下落规则。 */
  "fieldLowestRow", "fieldResetLockState", "fieldAfterDescend", "fieldSoftDropAction", "fieldTouchLockReset",
  "fieldExhaustLockResets", "fieldStepForcedFall", "fieldMoveHorizontal", "fieldTryRotate"];

/* 与 engine.js botBuildWorkerSource 的 head 完全一致的环境补齐：
   规划器读的 vsStats / b2b / combo / lines / pieces / botGene / versusMode 在这里补上。 */
const HEAD = `
const vsStats = { P:{ clear:[0,0,0,0,0] }, B:{ clear:[0,0,0,0,0] } };
function versusMode(){ return true; }
var b2b = false, combo = 0, lines = 0, pieces = 0;
var botAtk = [];
var botGene = BOT_GENE_DEFAULT;
`;

const DRIVER = String.raw`
/* ---- 页面同步路径的状态映射 + LAB_A 基因调整（等价 script-5 tick 的 sync 分支） ---- */
var W_WELL = -1, W_GOAL = "well", W_QUADS = 0, W_STACK = 0, W_DIGAT = 0, W_DIGHOLES = 0, W_NODIG = 0;
var CURR_GENE = null, LAST_PLAN_ERR = null;
var FORCE_WELL = -1;   /* A/B：强制井列（页面同步会每块把 botWellForce 复位，这里再压回去） */
function __applySyncGlobals(state){
  vsStats.P.clear[4] = state.quads | 0;
  vsStats.B.clear[4] = state.quadsOpp | 0;
  vsStats.P.lines = state.lines | 0;
  lines = state.lines | 0;
  pieces = state.pieces | 0;
  b2b = (state.b2b === undefined) ? b2b : !!state.b2b;
  combo = (state.combo === undefined) ? combo : (state.combo | 0);
  botAtkQueue = (state.garbageWaves || []).slice();
  botWellCol = W_WELL; botWellW = 1; botWellForce = -1;
  if(FORCE_WELL >= 0) botWellForce = FORCE_WELL;
  botGoal = W_GOAL; botGoalQuads = W_QUADS; botGoalStackUntil = W_STACK;
  botGoalDigAt = W_DIGAT; botGoalDigHoles = W_DIGHOLES; botGoalNoDigUntil = W_NODIG;
  botGoalSide = "P";
}
function __pageGene(g){ return { atk: (g.atk || 0) + 0.6, tspin: 3 }; }
var NO_LAB_GENE = false;   /* A/B：关掉页面 LAB_A.plan 的 atk+0.6 / tspin=3，用纯基因跑 */
function __doPlan(state, mode){
  LAST_PLAN_ERR = null;
  var g0 = botGene;
  if(mode === "plain"){
    /* 页面紧急重规划（计划用完但块没落）：直接用页面 botGene。
       页面 botGene 在整个对局里从未被 genes.A 覆盖（LAB_A.plan 用完会还原），
       所以这里用的是引擎默认基因 BOT_GENE_DEFAULT（没有 +0.6 / tspin=3 的调整）。 */
    botGene = BOT_GENE_DEFAULT;
  } else {
    var g = {}, base = CURR_GENE || BOT_GENE_DEFAULT;
    for(var k in base) g[k] = base[k];
    if(mode === "A" && !NO_LAB_GENE){ g.atk = (g.atk || 0) + 0.6; g.tspin = 3; }   /* LAB_A.plan 的调优 */
    botGene = g;
  }
  var p = null;
  try{ p = botPlanActions(state); }catch(e){ LAST_PLAN_ERR = String((e && e.stack) || e); p = null; }
  botGene = g0;
  return p;
}
function __snapshotOut(p){
  return {
    plan: (p && p.length) ? p.slice() : ["hard"],
    planRaw: p ? p.slice() : null,
    err: LAST_PLAN_ERR,
    well: botWellCol, goal: botGoal, quads: botGoalQuads, stack: botGoalStackUntil,
    digAt: botGoalDigAt, digHoles: botGoalDigHoles, noDig: botGoalNoDigUntil,
    why: botHoldWhy, choice: botLastChoice, tsPin: !!botLastPlanTSpin
  };
}
function __readBack(r){
  W_WELL = r.well; W_GOAL = r.goal; W_QUADS = r.quads; W_STACK = r.stack;
  W_DIGAT = r.digAt; W_DIGHOLES = r.digHoles; W_NODIG = r.noDig;
}
function W_planOnce(state, mode, wxIn){
  if(wxIn){
    W_WELL = (wxIn.well === undefined) ? -1 : wxIn.well;
    W_GOAL = wxIn.goal || "well";
    W_QUADS = wxIn.quads | 0; W_STACK = wxIn.stack | 0;
    W_DIGAT = wxIn.digAt | 0; W_DIGHOLES = wxIn.digHoles | 0; W_NODIG = wxIn.noDig | 0;
  }
  __applySyncGlobals(state);
  var p = __doPlan(state, mode);
  var out = __snapshotOut(p);
  if(mode !== "plain") __readBack(out);
  return out;
}
globalThis.__api = {
  cells: SHAPES,
  geneDefault: BOT_GENE_DEFAULT,
  setGene: function(g){ CURR_GENE = g; },
  setNoLabGene: function(v){ NO_LAB_GENE = !!v; },
  setWellForce: function(v){ FORCE_WELL = (v | 0); },
  /* 新开一局时页面 beginGenes() 会把 wellA/goalA/... 重置成这些初值 */
  resetState: function(){
    W_WELL = -1; W_GOAL = "well"; W_QUADS = 0; W_STACK = 0;
    W_DIGAT = 0; W_DIGHOLES = 0; W_NODIG = 0;
  },
  plan: function(state, mode, wxIn){ return W_planOnce(state, mode || "A", wxIn || null); },
  stateGlobals: function(){ return { well: W_WELL, goal: W_GOAL, quads: W_QUADS, stack: W_STACK,
    digAt: W_DIGAT, digHoles: W_DIGHOLES, noDig: W_NODIG }; },
  /* autostep 的「洞能不能被 T-Spin 消掉」豁免：复刻 _debug/probe/autostep.js failCheck */
  tspinCovers: function(board, cols){
    try{
      var opts = botTSpinOptions(board, { type: "T", rot: 0, x: 3, y: BUF });
      for(var i = 0; i < opts.length; i++){
        var o = opts[i];
        if(!o.plan) continue;
        var cs = occupied("T", o.rot, o.x, o.y);
        for(var k = 0; k < cs.length; k++) if(cols.indexOf(cs[k][0]) >= 0) return true;
      }
    }catch(e){}
    return false;
  },
  set: function(name, value){ (0, eval)(name + " = " + JSON.stringify(value) + ";"); },
  eval: function(code){ return (0, eval)(code); },
  get: function(name){ return (0, eval)(name); },
  /* 攻击值（engine.applyScore 同口径）：垃圾行工况下由 lab-sim 调用来决定「这一手打多少攻击」 */
  attack: function(n, isB2B, perfect, extra){ return attackLines(n, null, isB2B, perfect, extra); },
  comboAtk: function(c){ return sfxComboAttack(c); },
  flags: function(){ return {
    BOT_MAX_DEPTH: BOT_MAX_DEPTH, BOT_FIXED_DEPTH: BOT_FIXED_DEPTH, BOT_TS_WAIVE_A: BOT_TS_WAIVE_A,
    BOT_TS_WAIVE: BOT_TS_WAIVE, BOT_NO_ORD_HARD: BOT_NO_ORD_HARD, BOT_WELL_HARD: BOT_WELL_HARD,
    BOT_PREFETCH: BOT_PREFETCH, BOT_THINK_MS: BOT_THINK_MS, BOT_LOOKAHEAD_W2: BOT_LOOKAHEAD_W2
  }; }
};
`;

/**
 * 建规划器沙箱。
 * @param {{plannerPath?:string, plannerText?:string, flags?:Object<string,number|boolean>, enginePath?:string}} opt
 * @returns {{ctx:any, api:any, plan:(state:any, mode?:string)=>any, cells:any, engineSrc:string, plannerSrc:string, plannerPath:string, fingerprint:string}}
 */
export function makeBotSandbox(opt = {}) {
  const plannerPath = opt.plannerPath || BOT_DIR;
  const ENG = fs.readFileSync(opt.enginePath || ENG_PATH, "utf8");
  /* 规划器原文默认现读现用（= src/shared/bot/ 模块拼接）；
     也可以传 plannerText / plannerPath 固定一份快照（A/B 时避免文件被并发修改） */
  const PLAN = opt.plannerText != null
    ? String(opt.plannerText)
    : (opt.plannerPath ? fs.readFileSync(opt.plannerPath, "utf8") : loadPlannerSource());

  const parts = [];
  for (const d of DECLS) parts.push(grabDecl(ENG, d));
  parts.push("const tune={ srsPlus:true, sdf:30 };"); // 与 DEFAULT_TUNE.sdf 默认软降间隔一致（只供纯函数节拍读取）
  for (const f of FNS) parts.push(grabFn(ENG, f));
  /* SHAPES 在 engine.js 里是「声明 + for 循环填充」，整段取过来 */
  {
    const k = ENG.indexOf("const SHAPES = {};");
    if (k < 0) throw new Error("SHAPES block not found");
    const end = ENG.indexOf("function occupied(", k);
    parts.push(ENG.slice(k, end));
  }

  const src = parts.join("\n") + "\n" + HEAD + "\n" + PLAN + "\n" + DRIVER;
  const ctx = vm.createContext({
    console, performance, Date, Math, JSON, Array, Object, String, Number, Boolean,
    Error, isFinite, parseInt, parseFloat, globalThis: null,
  });
  ctx.globalThis = ctx;
  ctx.window = {};                    /* Worker 里 window = self；规划器只写诊断字段 */
  vm.runInContext(src, ctx, { filename: "lab-sim-bot-sandbox.js" });

  const api = ctx.__api;
  /* 页面 flags（等价 #hash 参数）：默认 BOT_MAX_DEPTH=3 = run-step.ps1 的 -Cases "#maxd=3" */
  const flags = Object.assign({ BOT_MAX_DEPTH: 3 }, opt.flags || {});
  for (const [k, v] of Object.entries(flags)) api.set(k, v);

  const fingerprint = crypto.createHash("sha1").update(PLAN).digest("hex").slice(0, 12);

  return {
    ctx, api, cells: api.cells, engineSrc: ENG, plannerSrc: PLAN, plannerPath,
    flags, fingerprint,
    plan(state, mode = "A") { return api.plan(state, mode); },
  };
}
