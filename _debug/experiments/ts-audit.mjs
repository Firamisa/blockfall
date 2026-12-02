/* T-Spin 执行链路审计（离线，Node 直接跑，不需要浏览器）
   ------------------------------------------------------------------
   加载 **原文** src/shared/bot-planner.js（不复制、不修改），并把 engine.js 里
   T-Spin 判定/走子所需的纯函数切出来拼进同一个 vm 沙箱，于是：

     · botTSpinOptions / botFindTSpinPlanAtLeast / botTSpinRoutes … 用的都是仓库里的真实实现
     · 执行结果用 engine.js 的 detectSpin 原文判定（不是重新实现的近似）

   用法：
     node _debug/ts-audit.mjs                 # 跑全部审计，结果 JSON 落 _debug/ts-audit/
     node _debug/ts-audit.mjs --quick         # 只跑几何 + 真实记录命中（秒级）
     node _debug/ts-audit.mjs --geo           # 只打印靶子盘面的候选细节（调试几何用）
     node _debug/ts-audit.mjs --root          # 额外跑根层决策（botPlanActions）审计
     node _debug/ts-audit.mjs --case 228      # 单条真实记录细节
*/
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { createRequire } from "node:module";
import { loadBotBundle } from "../tools/lib/bot-bundle.mjs";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUTDIR = path.join(ROOT, "_debug", "ts-audit");
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const PLAN = loadBotBundle().source;   /* src/shared/bot/ 模块拼接 */

/* ======================================================================
   一、从 engine.js 原文里按名字切出顶层声明（同 _debug/planner-sim.mjs 的做法）
   ====================================================================== */
function matchBlock(src, start){
  let i = start, depth = 0, inStr = null, inLineC = false, inBlockC = false, inTpl = false;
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
    else if(ch === "}" || ch === ")" || ch === "]"){
      depth--;
      if(depth === 0) return src.slice(start, i+1);
    }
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
for(const d of ["COLS", "FIELD_ROWS", "BUF", "TOT", "SPAWN_UP", "TYPES", "COLOR", "BASE_MATRIX",
                "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "KICK_180", "BOT_GENE_DEFAULT"]) parts.push(grabDecl(ENG, d));
parts.push("const tune = { srsPlus:true, mode:'versus' };");
for(const f of ["rotateMatrix", "kickTable", "occupied", "fits", "sfxComboAttack", "attackLines",
                "atkTotal", "stackHeight", "cellState", "detectSpin"]) parts.push(grabFn(ENG, f));
parts.push(grabDecl(ENG, "SHAPES"));
{
  const k = ENG.indexOf("const SHAPES = {};");
  const end = ENG.indexOf("function occupied(", k);
  parts[parts.length - 1] = ENG.slice(k, end);
}

/* ======================================================================
   二、沙箱 driver
   ====================================================================== */
const driver = `
var window = {};
var versusMode = function(){ return true; };
var vsStats = { P:{ clear:[0,0,0,0,0], lines:0, atk:0, spin:0, pieces:0, taken:0, maxH:0 },
                B:{ clear:[0,0,0,0,0], lines:0, atk:0, spin:0, pieces:0, taken:0, maxH:0 } };
var pieces = 0, lines = 0, b2b = false, combo = 0;
var botAtk = [], playerAtk = [];
var cur = null, lastAction = "", lastKick = 0, board = [];
function __setBoard(b){
  board = b.map(function(row){
    return row.map(function(c){ return (c === "#" || c === "G" || c === 1 || c === true) ? 1 : 0; });
  });
  return board;
}
function __engineSpin(b, type, rot, x, y, la, lk){
  __setBoard(b); cur = { type:type||"T", rot:rot|0, x:x|0, y:y|0 };
  lastAction = la; lastKick = lk | 0;
  return detectSpin();
}
/* engine 语义执行器：rotate/move/drop 逐条对齐 engine.js 748-773 / 715-747 / 852-859，
   锁定时调用 detectSpin 原文。opts.hold / opts.next / opts.canHold 支持换牌。
   返回 trace（每步是否真的生效 + lastAction/lastKick） */
function __exec(b, type, rot, x, y, plan, opts){
  opts = opts || {};
  var bd = __setBoard(b);
  cur = { type: (type || "T"), rot: rot | 0, x: x | 0, y: y | 0 };
  lastAction = "spawn"; lastKick = 0;
  var holdType = (opts.hold === undefined ? null : opts.hold);
  var nextQ = (opts.next || []).slice();
  var canHold = (opts.canHold !== false);
  var trace = [], cleared = 0, spin = false, mini = false, lockAt = -1, lockCells = null, lockedType = null;
  function spawnAt(t){
    return { type: t, rot: 0, x: (t === "O" ? 4 : 3), y: BUF };
  }
  function fitsAt(t, r, xx, yy){
    var cells = SHAPES[t][r].cells;
    for(var i=0;i<cells.length;i++){
      var c = xx + cells[i][1], rr = yy + cells[i][0];
      if(c < 0 || c >= COLS || rr >= TOT) return false;
      if(rr >= 0 && bd[rr][c]) return false;
    }
    return true;
  }
  function doLock(){
    var cells = occupied(cur.type, cur.rot, cur.x, cur.y);
    var sp = detectSpin(); spin = !!sp.spin; mini = !!sp.mini; lockAt = trace.length;
    lockCells = cells; lockedType = cur.type;
    for(var i=0;i<cells.length;i++){
      var c = cells[i][0], r = cells[i][1];
      if(r >= 0 && r < TOT && c >= 0 && c < COLS) bd[r][c] = 1;
    }
    var full = [];
    for(var r2=0;r2<TOT;r2++){ var f=true; for(var c2=0;c2<COLS;c2++) if(!bd[r2][c2]){ f=false; break; } if(f) full.push(r2); }
    cleared += full.length;
    if(full.length){
      var nb = [];
      for(var r3=0;r3<TOT;r3++) if(full.indexOf(r3) < 0) nb.push(bd[r3]);
      while(nb.length < TOT) nb.unshift(new Array(COLS).fill(0));
      bd = nb;
    }
    return full.length;
  }
  for(var ai=0; ai<plan.length; ai++){
    var a = plan[ai], applied = false;
    if(lockAt >= 0){ trace.push({ act:a, applied:false, afterLock:true }); continue; }
    if(a === "left" || a === "right"){
      var nx = cur.x + (a === "right" ? 1 : -1);
      if(fitsAt(cur.type, cur.rot, nx, cur.y)){ cur.x = nx; lastAction = "move"; applied = true; }
    } else if(a === "soft" || a === "down"){
      if(fitsAt(cur.type, cur.rot, cur.x, cur.y + 1)){ cur.y += 1; lastAction = "fall"; applied = true; }
    } else if(a === "cw" || a === "ccw"){
      var to = (a === "cw") ? (cur.rot + 1) % 4 : (cur.rot + 3) % 4;
      var table = kickTable(cur.type)[String(cur.rot) + String(to)] || [[0,0]];
      for(var t=0;t<table.length;t++){
        var k = table[t];
        if(fitsAt(cur.type, to, cur.x + k[0], cur.y + k[1])){
          cur.x += k[0]; cur.y += k[1]; cur.rot = to;
          lastAction = "rotate"; lastKick = t; applied = true; break;
        }
      }
    } else if(a === "flip" || a === "180"){
      /* engine 的 tryRotate180：KICK_180 表按顺序 first-fit；lastKick 恒记 0（不影响 mini） */
      var to180 = (cur.rot + 2) % 4;
      var kt = KICK_180[String(cur.rot) + String(to180)] || KICK_180["02"] || [[0,0]];
      for(var t180=0;t180<kt.length;t180++){
        var k180 = kt[t180];
        if(fitsAt(cur.type, to180, cur.x + k180[0], cur.y + k180[1])){
          cur.x += k180[0]; cur.y += k180[1]; cur.rot = to180;
          lastAction = "rotate"; lastKick = 0; applied = true; break;
        }
      }
    } else if(a === "hard" || a === "drop"){
      var moved = 0, gy = cur.y;
      while(fitsAt(cur.type, cur.rot, cur.x, gy + 1)){ gy += 1; moved++; }
      cur.y = gy;
      if(moved > 0) lastAction = "drop";
      applied = true;
      doLock();
    } else if(a === "hold"){
      if(!canHold){ applied = false; }
      else {
        var incoming = holdType || nextQ.shift() || null;
        if(incoming){
          holdType = cur.type;
          if(opts.engineHold !== false){
            cur = spawnAt(incoming);
            lastAction = "spawn"; lastKick = 0;
          }
          canHold = false; applied = true;
        }
      }
    }
    trace.push({ act:a, applied:applied, rot:cur.rot, x:cur.x, y:cur.y,
                 lastAction:lastAction, lastKick:lastKick, type:cur.type });
  }
  var lastApplied = null, lastKickUsed = null;
  for(var ti=trace.length-1;ti>=0;ti--){ if(trace[ti].applied && !trace[ti].afterLock){ lastApplied = trace[ti].act; lastKickUsed = trace[ti].lastKick; break; } }
  return { ok: lockAt >= 0, spin: spin, mini: mini, lines: cleared, trace: trace,
           end: { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y },
           lockedType: lockedType,
           lastApplied: lastApplied, lastKick: lastKickUsed, lockCells: lockCells,
           hold: holdType, next: nextQ, canHold: canHold, board: bd };
}
/* 修复方案里的「引擎同款守卫」原型：报告 docs/ts-audit-report.md 步骤 2 的 botPlanSpinOK。
   这里直接实现在沙箱里，用来实测「加上守卫后假阳性是否归零、真 T-Spin 会不会被误杀」 */
function __planSpinOK(b, curIn, plan){
  var type = (curIn && curIn.type) || "T";
  if(type !== "T") return null;
  var i = plan.length - 1;
  while(i >= 0 && (plan[i] === "hard" || plan[i] === "drop")) i--;
  if(i < 0 || (plan[i] !== "cw" && plan[i] !== "ccw")) return null;
  var lastRotIdx = i;
  var end = botPlanEnd(b, curIn, plan, type);
  if(!end) return null;
  if(botFitsBoard(b, "T", end.rot, end.x, end.y + 1)) return null;
  var cs = botTCorners(b, end.rot, end.x, end.y);
  if(cs.filled < 3) return null;
  var pre = botPlanEnd(b, curIn, plan.slice(0, lastRotIdx), type);
  if(!pre) return null;
  var to = (plan[lastRotIdx] === "cw") ? (pre.rot + 1) % 4 : (pre.rot + 3) % 4;
  var table = kickTable("T")[String(pre.rot) + String(to)] || [[0,0]];
  var ki = -1;
  for(var t = 0; t < table.length; t++){
    if(botFitsBoard(b, "T", to, pre.x + table[t][0], pre.y + table[t][1])){ ki = t; break; }
  }
  if(ki < 0) return null;
  var mini = !cs.frontBoth && ki !== 4;
  return { rot: end.rot, x: end.x, y: end.y, mini: mini, ki: ki };
}
globalThis.__api = {
  opts:        function(b, c){ return botTSpinOptions(b, c); },
  find:        function(b, c, minAtk){ return botFindTSpinPlanAtLeast(b, c, minAtk); },
  findPlan:    function(b, c){ return botFindTSpinPlan(b, c); },
  routes:      function(b, c, minAtk){ return botTSpinRoutes(b, c, minAtk); },
  corners:     function(b, rot, x, y){ return botTCorners(b, rot, x, y); },
  potential:   function(b){ return botTSpinPotential(b); },
  slotShape:   function(b){ return botTSlotShape(b); },
  hasPocket:   function(b){ return botHasTSpinPocket(b); },
  isKickIn:    function(b, rot, x, y){ return botTSpinIsKickIn(b, rot, x, y); },
  planEnd:     function(b, c, p, t){ return botPlanEnd(b, c, p, t); },
  planSpinOK:  function(b, c, p){ return __planSpinOK(b, c, p); },
  routeTo:     function(b, c, cand){ return botRouteToTSpin(b, c, cand); },
  bfsRoute:    function(b, c, target){ return botPlanRoute(b, c, target); },
  fitsBoard:   function(b, t, rot, x, y){ return botFitsBoard(b, t, rot, x, y); },
  dropY:       function(b, t, rot, x){ return botDropY(b, t, rot, x); },
  simulateAt:  function(b, rot, x, y, t){ return botSimulateAt(b, rot, x, y, t); },
  boardScore:  function(b, cl, ts){ return botBoardScore(b, cl || 0, !!ts); },
  attack:      attackLines,
  kickTable:   kickTable,
  kick180:     function(rot, to){ return KICK_180[String(rot) + String(to)] || KICK_180["02"] || [[0,0]]; },
  occupied:    occupied,
  TOT: TOT, COLS: COLS, BUF: BUF, TYPES: TYPES,
  engineSpin:  function(b, type, rot, x, y, la, lk){ return __engineSpin(b, type, rot, x, y, la, lk); },
  exec:        function(b, type, rot, x, y, plan, opts){ return __exec(b, type, rot, x, y, plan, opts); },
  setGlobals:  function(o){
    if(o.botAOnly !== undefined) botAOnly = !!o.botAOnly;
    if(o.botGene !== undefined) botGene = o.botGene;
    if(o.botGarbage !== undefined) botGarbage = o.botGarbage;
    if(o.botSpawnProbe !== undefined) botSpawnProbe = o.botSpawnProbe;
    if(o.botProtectWell !== undefined) botProtectWell = !!o.botProtectWell;
    if(o.botWellCol !== undefined) botWellCol = o.botWellCol;
    if(o.botWellW !== undefined) botWellW = o.botWellW;
    if(o.botAtkQueue !== undefined) botAtkQueue = o.botAtkQueue;
    if(o.botLiveB2B !== undefined) botLiveB2B = !!o.botLiveB2B;
    if(o.botLiveCombo !== undefined) botLiveCombo = o.botLiveCombo;
    if(o.botPrevHoles !== undefined) botPrevHoles = o.botPrevHoles;
    if(o.botPrevCover !== undefined) botPrevCover = o.botPrevCover;
    if(o.botPrevCoverSum !== undefined) botPrevCoverSum = o.botPrevCoverSum;
    if(o.botPrevMinCover !== undefined) botPrevMinCover = o.botPrevMinCover;
    if(o.botPrevDee !== undefined) botPrevDee = o.botPrevDee;
    if(o.botPrevHoleW !== undefined) botPrevHoleW = o.botPrevHoleW;
    return true;
  },
  getState: function(){
    return { botAOnly: botAOnly, gene: botGene, botGarbage: botGarbage, botSpawnProbe: botSpawnProbe,
             botProtectWell: botProtectWell, botWellCol: botWellCol, botWellW: botWellW,
             botTDist: (typeof botTDist !== "undefined") ? botTDist : null,
             botTSlotNext: (typeof botTSlotNext !== "undefined") ? botTSlotNext : null,
             botLiveB2B: botLiveB2B, botLiveCombo: botLiveCombo };
  },
  planRoot:    function(state){ return botPlanActions(state); },
  getGene:     function(){ return BOT_GENE_DEFAULT; },
  getPlanMeta: function(){
    return { lastTS: (typeof botLastPlanTSpin !== "undefined") ? !!botLastPlanTSpin : null,
             why: (typeof botHoldWhy !== "undefined") ? botHoldWhy : "",
             choice: (typeof botLastChoice !== "undefined") ? botLastChoice : null,
             well: (typeof botWellCol !== "undefined") ? botWellCol : null };
  },
  getFlags:    function(){ return {
      BOT_TS_A: BOT_TS_A, BOT_TS_MIN_ATK: BOT_TS_MIN_ATK, BOT_TS_BFS: BOT_TS_BFS,
      BOT_TS_INPLACE_ONLY: BOT_TS_INPLACE_ONLY, BOT_TS_REST_ONLY: BOT_TS_REST_ONLY,
      BOT_TS_WELL_OK: BOT_TS_WELL_OK, BOT_TS_POT_A: BOT_TS_POT_A, BOT_TS_WAIVE: BOT_TS_WAIVE,
      BOT_TS_WAIVE_MIN: BOT_TS_WAIVE_MIN, BOT_CLEAN: BOT_CLEAN, BOT_ATK_FIRST: BOT_ATK_FIRST, BOT_PC_HARD: BOT_PC_HARD,
      BOT_PREQUAD_A: BOT_PREQUAD_A, BOT_WELL_HARD: BOT_WELL_HARD, BOT_WELL: BOT_WELL,
      BOT_NO_ORD_HARD: BOT_NO_ORD_HARD, BOT_HOLD_PLAN: BOT_HOLD_PLAN, BOT_TSD_HOLD: BOT_TSD_HOLD,
      BOT_TS_SHAPE_W: BOT_TS_SHAPE_W, BOT_TSD_A: BOT_TSD_A, BOT_I_HOLD: BOT_I_HOLD
  }; }
};
`;

/* ======================================================================
   三、加载沙箱
   ====================================================================== */
let SANDBOX = null;
function loadPlanner(){
  const src = parts.join("\n") + "\n" + PLAN + "\n" + driver;
  const ctx = vm.createContext({ console, performance, Date, Math, JSON, Array, Object, String, Number,
    Boolean, Error, isFinite, parseInt, parseFloat, globalThis: null, setTimeout, clearTimeout });
  ctx.globalThis = ctx;
  vm.runInContext(src, ctx, { filename: "ts-audit-sandbox.js" });
  SANDBOX = { ctx, api: ctx.__api };
  return SANDBOX;
}
function api(){ if(!SANDBOX) throw new Error("loadPlanner first"); return SANDBOX.api; }
function setFlag(name, val){
  if(!/^[A-Za-z_$][\w$]*$/.test(name)) throw new Error("bad flag name " + name);
  vm.runInContext(name + " = " + JSON.stringify(val) + ";", SANDBOX.ctx);
}
function setFlags(obj){ for(const k in obj) setFlag(k, obj[k]); }

/* 默认 flags = 仓库当前默认（docs/STATUS.md 800 行描述的那套） */
const FLAGS_CURRENT = {
  BOT_TS_INPLACE_ONLY: 1, BOT_TS_MIN_ATK: 4, BOT_TS_A: 1, BOT_TS_BFS: 0,
  BOT_TS_REST_ONLY: 1, BOT_TS_WELL_OK: 1, BOT_TS_POT_A: 1, BOT_CLEAN: 0, BOT_ATK_FIRST: 1, BOT_PC_HARD: 1, BOT_PREQUAD_A: 1, BOT_WELL_HARD: 1,
  BOT_WELL: true, BOT_NO_ORD_HARD: 1, BOT_HOLD_PLAN: true, BOT_TSD_HOLD: true,
  BOT_TS_SHAPE_W: 0, BOT_TSD_A: 0, BOT_I_HOLD: false
};
/* A/B 里要打开的几组 */
const FLAGS_KICK = { ...FLAGS_CURRENT, BOT_TS_INPLACE_ONLY: 0 };
const FLAGS_KICK_BFS = { ...FLAGS_KICK, BOT_TS_BFS: 1 };
const FLAGS_KICK_BFS_LOW = { ...FLAGS_KICK_BFS, BOT_TS_MIN_ATK: 4 };

/* ======================================================================
   四、棋盘 / 记录工具
   ====================================================================== */
const TOT = 40, COLS = 10;
function emptyBoard(){ return Array.from({ length: TOT }, () => new Array(COLS).fill(0)); }
function fromAscii(rows){
  const b = emptyBoard();
  const off = TOT - rows.length;
  for(let i = 0; i < rows.length; i++){
    const row = String(rows[i]);
    for(let c = 0; c < COLS; c++){
      const ch = row[c];
      if(ch && ch !== ".") b[off + i][c] = 1;
    }
  }
  return b;
}
function toAscii(b, fromRow){
  const out = [];
  for(let r = fromRow === undefined ? 0 : fromRow; r < TOT; r++){
    let s = "";
    for(let c = 0; c < COLS; c++) s += b[r][c] ? "#" : ".";
    out.push(s);
  }
  return out;
}
function recordBoard(r){
  const b = emptyBoard();
  for(let i = 0; i < TOT; i++){
    const line = (r.board && r.board[i]) || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch === "#" || ch === "G") b[i][c] = 1; }
  }
  return b;
}
function loadRecords(){
  const all = JSON.parse(fs.readFileSync(path.join(ROOT, "_debug", "play-merged.json"), "utf8"));
  return Array.isArray(all) ? all : (all.recs || []);
}
/* T 的最终落点是否真的能消掉 r.lines 行（用 engine 的 occupied/行满判定离线验证，防记录噪声） */
function verifyRecordSpot(board, rot, x, y, lines){
  const A = api();
  const cells = A.occupied("T", rot, x, y);
  const g = board.map(row => row.slice());
  for(const p of cells){
    const c = p[0], r = p[1];
    if(c < 0 || c >= COLS || r < 0 || r >= TOT) return { valid: false, reason: "oob" };
    if(g[r][c]) return { valid: false, reason: "overlap" };
    g[r][c] = 1;
  }
  let cl = 0;
  for(let r = 0; r < TOT; r++){ let f = true; for(let c = 0; c < COLS; c++) if(!g[r][c]){ f = false; break; } if(f) cl++; }
  return { valid: cl === lines, clears: cl, reason: cl === lines ? "" : "clears=" + cl + "≠" + lines };
}

/* ======================================================================
   五、规划上下文：用真正的入口 botPlanActions 跑一次，把内部全局量初始化成
   真实规划时的样子（botWellCol / botProtectWell / botSpawnProbe / botGarbage …），
   之后同一块盘面上问 botTSpinOptions 才和「根层 TS 分支里的那次调用」等价。
   ====================================================================== */
function makeState(board, curType, opts){
  opts = opts || {};
  const cur = opts.cur || { type: curType, rot: 0, x: curType === "O" ? 4 : 3, y: 20 };
  return {
    board: board,
    cur: cur,
    next: opts.next || ["I","O","S","Z","L","J","T"],
    hold: (opts.hold === undefined ? null : opts.hold),
    canHold: opts.canHold !== false,
    __side: "A",
    b2b: !!opts.b2b, combo: opts.combo | 0, lines: opts.lines | 0,
    pieces: opts.pieces | 0,
    garbageWaves: []
  };
}
function prepareContext(state, flags){
  setFlags(flags || FLAGS_CURRENT);
  const A = api();
  let plan = null, err = null;
  try{ plan = A.planRoot(state); }catch(e){ err = String(e && e.stack || e); }
  const meta = A.getPlanMeta();
  const gs = A.getState();
  return { plan, err, meta, globals: gs, flags: A.getFlags() };
}
/* 在已初始化的上下文里问「这个盘面 + 手上的 T 能不能找到 T-Spin」，并按 engine 语义执行 */
function tspinProbe(board, cur, flags, minAtk){
  const A = api();
  const st = makeState(board, "T", { cur });
  const ctx = prepareContext(st, flags);
  let opts = [], findRes = null, optsErr = null;
  try{ opts = A.opts(board, cur); }catch(e){ optsErr = String(e && e.message || e); }
  const withPlan = opts.filter(o => o.plan && o.plan.length);
  try{ findRes = A.find(board, cur, minAtk || 1); } catch(e){ findRes = null; }
  const exec = findRes ? A.exec(board, "T", cur.rot, cur.x, cur.y, findRes) : null;
  return { ctx, opts, withPlan, findRes, exec, optsErr };
}

/* ======================================================================
   六、审计靶子
   ====================================================================== */
/* 真·用户 TSD 几何（从用户实战记录 #5 的盘面反推出来的最小版，见 docs/STATUS.md 256-266）：
     row R-1 : 只有 stem 左侧一格有块（单侧屋檐），stem 列 / 右侧空
     row R   : stem-1, stem, stem+1 三格空（横杆落这里）
     row R+1 : 只有 stem 列空（stem 孔）
   最后 T(rot2) 落 R 行横杆 + R+1 stem，消 2 行 = TSD。
   注意：T 不是「直接硬降」进去的——它先以 rot1/rot3 竖着落进 R 行的 3 格缺口，
   最后一次旋转靠 (±1,+2)/(0,-2) 类踢墙沉到最终位置。 */
function userTSDGeometry(){
  const b = emptyBoard();
  const stem = 7, R = 38;                 /* 最终 T 中心列 7，横杆行 38 */
  for(let c = 0; c < COLS; c++){
    if(c !== stem - 1 && c !== stem && c !== stem + 1) b[R][c] = 1;   /* R 行三格空 */
    if(c !== stem) b[R + 1][c] = 1;                                  /* R+1 只 stem 空 */
  }
  b[R - 1][stem - 1] = 1;                                            /* 单侧屋檐（stem 左侧） */
  return b;
}
/* 教科书经典 TSD（两侧都有屋檐、1 格 stem 孔，靠最后一段 (1,2) 踢墙沉进去） */
function classicTSD(){
  const b = emptyBoard();
  const stem = 5, R = 37;
  for(let c = 0; c < COLS; c++){
    if(c !== stem - 1 && c !== stem && c !== stem + 1) b[R][c] = 1;
    if(c !== stem) b[R + 1][c] = 1;
  }
  b[R - 1][stem - 1] = 1;
  b[R - 1][stem + 1] = 1;
  return b;
}
/* 反例靶子：1 行深、3 格宽的凹口（T 原地转能进，但只可能单消） */
function shallowNotch(){
  const b = emptyBoard();
  b[39][3] = 1; b[39][4] = 1; b[39][5] = 1;
  for(let c = 0; c < COLS; c++) if(c < 3 || c > 5) b[39][c] = 1;
  return b;
}
/* 反例靶子：完全空盘（任何 T-Spin 都不可能） */
function emptyTarget(){ return emptyBoard(); }
/* 反例靶子：平场地（底部两行全满）——没有任何凹口 */
function flatField(){
  const b = emptyBoard();
  for(let c = 0; c < COLS; c++){ b[38][c] = 1; b[39][c] = 1; }
  return b;
}
/* 反例靶子：平场地 + 只有 2 个角的凹口（T 转完只有 2 角，按规则不算 T-Spin） */
function twoCornerNotch(){
  const b = flatField();
  b[39][4] = 0;                      /* 1 格深的单点坑：四角里最多 2 个实心 */
  return b;
}
/* 反例靶子：1 行深、3 格宽的表面凹口（T 原地转最多单消，不是 TSD；
   若连 3 角都不满足则任何 T-Spin 都不成立） */
function oneDeepNotch(){
  const b = emptyBoard();
  for(let c = 0; c < COLS; c++) b[39][c] = 1;
  b[39][3] = 0; b[39][4] = 0; b[39][5] = 0;   /* 底行 3 格空 */
  for(let c = 0; c < COLS; c++) b[38][c] = 1; /* 上面一行全满 = 屋檐 */
  b[38][4] = 0;                                /* 只留中间 1 格通道 */
  return b;
}
/* 反例靶子：1 格宽 3 行深的竖槽（I 井，T 进不去） */
function oneWideWell(){
  const b = emptyBoard();
  for(let r = 0; r < 3; r++) for(let c = 0; c < COLS; c++) if(c !== 4) b[37 + r][c] = 1;
  /* 井底那一行也填满两侧 */
  return b;
}

/* ======================================================================
   七、主审计
   ====================================================================== */
const ARGS = process.argv.slice(2);
const MODE_QUICK = ARGS.includes("--quick");
const MODE_GEO = ARGS.includes("--geo");
const MODE_ROOT = ARGS.includes("--root") || !MODE_QUICK;
const MODE_ALL = ARGS.includes("--all");
const MODE_VERBOSE_SIM = ARGS.includes("--sim-verbose");
const MODE_FIX = ARGS.includes("--fix") || !MODE_QUICK;
const MODE_POTENTIAL = ARGS.includes("--potential") || !MODE_QUICK;
const MODE_SCAN = ARGS.includes("--scan") || !MODE_QUICK;
const MODE_PERF = ARGS.includes("--perf") || !MODE_QUICK;
const MODE_ONLY_VERIFY = ARGS.includes("--only-verify");
const FUMEN_STR = (() => { const i = ARGS.indexOf("--fumen"); return i >= 0 ? String(ARGS[i + 1] || "") : ""; })();
const TAG = (() => { const i = ARGS.indexOf("--tag"); return i >= 0 ? String(ARGS[i + 1] || "").replace(/[^\w.-]/g, "_") : ""; })();
const ONLY_CASE = (() => { const i = ARGS.indexOf("--case"); return i >= 0 ? parseInt(ARGS[i+1], 10) : -1; })();

const REPORT = { generated: new Date().toISOString(), mode: ARGS.join(" ") };

function fmtBest(o){
  if(!o) return "null";
  return "atk" + o.atk + "/lines" + ((o.sim && o.sim.lines) | 0) + (o.mini ? "/mini" : "/full") +
         (o.direct ? "/direct" : ("/ki" + o.ki)) + (o.twoStep ? "/twoStep" : "") +
         "→r" + o.rot + "x" + o.x + "y" + o.y;
}

function auditGeometry(){
  const A = api();
  const targets = [
    { name: "user-TSD-STATUS256", board: userTSDGeometry(),
      desc: "R-1 单侧屋檐 + R 三格空 + R+1 仅 stem 空" },
    { name: "classic-TSD", board: classicTSD(),
      desc: "两侧屋檐的经典 TSD" },
    { name: "flat-field", board: flatField(), desc: "反例：平场地（底部 2 行全满）" },
    { name: "two-corner-notch", board: twoCornerNotch(), desc: "反例：只有 2 角的单点坑" },
    { name: "one-deep-notch", board: oneDeepNotch(), desc: "反例：1 行深 3 格宽凹口" },
    { name: "one-wide-well", board: oneWideWell(), desc: "反例：1 格宽竖槽（I 井）" },
    { name: "empty-board", board: emptyTarget(), desc: "反例：空盘，不可能 T-Spin" }
  ];
  const out = [];
  for(const t of targets){
    const cur = { type: "T", rot: 0, x: 3, y: 20 };
    const row = { name: t.name, desc: t.desc, board: toAscii(t.board, 32) };
    for(const [mode, flags] of [["inplace", FLAGS_CURRENT], ["kick", FLAGS_KICK], ["kickBfs", FLAGS_KICK_BFS]]){
      const p = tspinProbe(t.board, cur, flags, 1);
      const find4 = (() => { try{ return A.find(t.board, cur, 4); }catch(e){ return null; } })();
      const find4exec = find4 ? A.exec(t.board, "T", 0, 3, 20, find4) : null;
      row[mode] = {
        ctxErr: p.ctx.err,
        optCount: p.opts.length,
        planCount: p.withPlan.length,
        twoStep: p.opts.filter(o => o.twoStep).length,
        direct: p.opts.filter(o => o.direct).length,
        best: p.opts.length ? fmtBest(p.opts.slice().sort((a, b) => b.atk - a.atk || b.sim.score - a.sim.score)[0]) : null,
        bestPlan: (() => {
          const c = p.opts.slice().sort((a, b) => b.atk - a.atk || b.sim.score - a.sim.score)[0];
          return c && c.plan ? c.plan : null;
        })(),
        atkHist: (() => { const h = {}; for(const o of p.withPlan) h[o.atk] = (h[o.atk] || 0) + 1; return h; })(),
        find1: p.findRes, find1exec: p.exec ? { spin: p.exec.spin, mini: p.exec.mini, lines: p.exec.lines,
                                               lastApplied: p.exec.lastApplied, end: p.exec.end } : null,
        find4, find4exec: find4exec ? { spin: find4exec.spin, mini: find4exec.mini, lines: find4exec.lines,
                                        end: find4exec.end } : null
      };
    }
    out.push(row);
  }
  return out;
}

function auditRealRecords(records){
  const A = api();
  const spins = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const per = [];
  for(const { r, i } of spins){
    const board = recordBoard(r);
    const spot = verifyRecordSpot(board, r.rot, r.x, r.y, r.lines);
    const cur = { type: "T", rot: 0, x: 3, y: 20 };
    const rec = { idx: i, want: { rot: r.rot, x: r.x, y: r.y, lines: r.lines, spin: r.spin },
                  spot, boardAscii: toAscii(board, 28) };
    for(const [mode, flags] of [["inplace", FLAGS_CURRENT], ["kick", FLAGS_KICK], ["kickBfs", FLAGS_KICK_BFS]]){
      const p = tspinProbe(board, cur, flags, 1);
      const find4 = (() => { try{ return A.find(board, cur, 4); }catch(e){ return null; } })();
      const find1 = p.findRes;
      const hit = p.withPlan.filter(o => o.rot === r.rot && o.x === r.x);
      const atk4 = p.opts.filter(o => o.atk >= 4);
      const atk4plan = atk4.filter(o => o.plan && o.plan.length);
      /* ★ 把每个「有 plan 的候选」都按 engine 语义执行一遍：bot 认为能 T-Spin，
         引擎到底判不判 spin / mini / 消几行 / 攻击多少 —— 这是假阳性的直接检验 */
      const execStats = { tried: 0, spin: 0, noSpin: 0, miniMismatch: 0, atkMismatch: 0, linesMismatch: 0,
                          noSpinCases: [], miniMismatchCases: [], atkMismatchCases: [] };
      for(const o of p.withPlan){
        const e = A.exec(board, "T", cur.rot, cur.x, cur.y, o.plan);
        execStats.tried++;
        if(!e.ok) continue;
        if(e.spin) execStats.spin++; else { execStats.noSpin++;
          if(execStats.noSpinCases.length < 4) execStats.noSpinCases.push({ plan: o.plan, atk: o.atk,
            mini: !!o.mini, lines: o.sim && o.sim.lines, end: e.end, lastApplied: e.lastApplied }); }
        if(e.spin && (!!o.mini) !== (!!e.mini)){
          execStats.miniMismatch++;
          if(execStats.miniMismatchCases.length < 4) execStats.miniMismatchCases.push({ plan: o.plan,
            botMini: !!o.mini, engineMini: !!e.mini, botAtk: o.atk });
        }
        if(e.spin){
          const engineAtk = A.attack(e.lines, { spin: true, mini: e.mini }, false, false);
          if(engineAtk !== o.atk || e.lines !== ((o.sim && o.sim.lines) | 0)){
            if(engineAtk !== o.atk){ execStats.atkMismatch++;
              if(execStats.atkMismatchCases.length < 4) execStats.atkMismatchCases.push({ plan: o.plan,
                botAtk: o.atk, engineAtk, botLines: (o.sim && o.sim.lines) | 0, engineLines: e.lines,
                botMini: !!o.mini, engineMini: !!e.mini, engineSpin: e.spin }); }
            if(e.lines !== ((o.sim && o.sim.lines) | 0)) execStats.linesMismatch++;
          }
        }
      }
      const find4exec = find4 ? (() => {
        const e = A.exec(board, "T", cur.rot, cur.x, cur.y, find4);
        const cand = p.opts.find(o => o.plan && JSON.stringify(o.plan) === JSON.stringify(find4));
        return { spin: e.spin, mini: e.mini, lines: e.lines, end: e.end, lastApplied: e.lastApplied,
                 botMini: cand ? !!cand.mini : null, botAtk: cand ? cand.atk : null,
                 engineAtk: e.spin ? A.attack(e.lines, { spin: true, mini: e.mini }, false, false) : null };
      })() : null;
      rec[mode] = {
        err: p.ctx.err || p.optsErr || null,
        optCount: p.opts.length, planCount: p.withPlan.length,
        hitTarget: hit.length > 0,
        hitTargetAtk4: hit.filter(o => o.atk >= 4).length > 0,
        hit: hit.slice(0, 2).map(o => ({ atk: o.atk, lines: o.sim.lines, mini: !!o.mini,
                                         ki: o.ki, two: !!o.twoStep, direct: !!o.direct,
                                         plan: (o.plan || []).slice(0, 12) })),
        maxAtk: p.opts.reduce((m, o) => Math.max(m, o.atk), 0),
        nAtk4: atk4.length, nAtk4plan: atk4plan.length,
        execStats,
        find4: find4exec,
        find1: find1 ? { plan: find1, exec: p.exec ? { spin: p.exec.spin, mini: p.exec.mini,
                                                      lines: p.exec.lines, end: p.exec.end,
                                                      lastApplied: p.exec.lastApplied } : null } : null,
        best: p.opts.length ? fmtBest(p.opts.slice().sort((a, b) => b.atk - a.atk || b.sim.score - a.sim.score)[0]) : null
      };
    }
    per.push(rec);
  }
  /* 汇总 */
  const summary = {};
  for(const mode of ["inplace", "kick", "kickBfs"]){
    const rows = per.filter(p => p[mode] && !p[mode].err);
    const es = { tried: 0, spin: 0, noSpin: 0, miniMismatch: 0, atkMismatch: 0, linesMismatch: 0 };
    for(const p of rows){
      const e = p[mode].execStats;
      for(const k in es) es[k] += e[k] | 0;
    }
    summary[mode] = {
      total: per.length,
      hitTarget: rows.filter(p => p[mode].hitTarget).length,
      hitTargetAtk4: rows.filter(p => p[mode].hitTargetAtk4).length,
      find1: rows.filter(p => p[mode].find1).length,
      find1Spin: rows.filter(p => p[mode].find1 && p[mode].find1.exec && p[mode].find1.exec.spin).length,
      find1NoSpin: rows.filter(p => p[mode].find1 && p[mode].find1.exec && p[mode].find1.exec.ok && !p[mode].find1.exec.spin).length,
      find4: rows.filter(p => p[mode].find4).length,
      find4Spin: rows.filter(p => p[mode].find4 && p[mode].find4.spin).length,
      find4NoSpin: rows.filter(p => p[mode].find4 && !p[mode].find4.spin).length,
      find4MiniMismatch: rows.filter(p => p[mode].find4 && p[mode].find4.botMini !== null &&
                                          p[mode].find4.botMini !== p[mode].find4.mini).length,
      find4AtkMismatch: rows.filter(p => p[mode].find4 && p[mode].find4.botAtk !== null &&
                                         p[mode].find4.botAtk !== p[mode].find4.engineAtk).length,
      candExec: es,
      maxAtkHist: (() => { const h = {}; for(const p of rows) h[p[mode].maxAtk] = (h[p[mode].maxAtk] || 0) + 1; return h; })(),
      err: per.length - rows.length || 0
    };
  }
  return { per, summary };
}

/* 根层审计：对每条真实 T-Spin 记录，看 botPlanActions 到底返回什么、执行后 engine 判不判 spin。
   这是「有现成槽却不打」的直接证据（false negative）。 */
function auditRoot(records, subset){
  const A = api();
  const spins = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const all = records.map((r, i) => ({ r, i }));
  const cases = subset === "all" ? all
              : (subset === "allT" ? all.filter(o => o.r.type === "T") : spins);
  const per = [];
  for(const { r, i } of cases){
    const board = recordBoard(r);
    const state = makeState(board, "T", {
      next: r.next || undefined, hold: (r.hold === undefined ? null : r.hold),
      canHold: true
    });
    const rec = { idx: i, recType: r.type, recSpin: r.spin, recLines: r.lines,
                  want: (r.type === "T" ? { rot: r.rot, x: r.x, y: r.y } : null) };
    for(const [mode, flags] of [["current", FLAGS_CURRENT], ["kick", FLAGS_KICK], ["kickBfs", FLAGS_KICK_BFS]]){
      const ctx = prepareContext(state, flags);
      const plan = ctx.plan;
      const exec = plan ? A.exec(board, "T", 0, 3, 20, plan) : null;
      rec[mode] = {
        err: ctx.err,
        plan: plan ? plan.slice(0, 16) : null,
        lastTS: ctx.meta.lastTS, why: ctx.meta.why, choice: ctx.meta.choice,
        end: exec ? exec.end : null,
        execSpin: exec ? exec.spin : null,
        execMini: exec ? exec.mini : null,
        execLines: exec ? exec.lines : null,
        lastApplied: exec ? exec.lastApplied : null,
        matchesWant: !!(exec && r.type === "T" && exec.end.rot === r.rot && exec.end.x === r.x)
      };
    }
    per.push(rec);
  }
  const summary = {};
  for(const mode of ["current", "kick", "kickBfs"]){
    const rows = per.filter(p => p[mode] && !p[mode].err);
    summary[mode] = {
      total: per.length,
      spins: rows.filter(p => p[mode].execSpin).length,
      spinsOnTruth: rows.filter(p => p[mode].execSpin && p[mode].matchesWant).length,
      falsePositive: rows.filter(p => p[mode].lastTS && p[mode].exec && !p[mode].execSpin).length,
      rotatePlanButNoSpin: rows.filter(p => p[mode].plan && p[mode].plan.length > 1 &&
        (p[mode].plan[p[mode].plan.length - 2] === "cw" || p[mode].plan[p[mode].plan.length - 2] === "ccw") &&
        p[mode].exec && !p[mode].execSpin).length,
      holds: rows.filter(p => p[mode].plan && p[mode].plan[0] === "hold").length,
      matchesWant: rows.filter(p => p[mode].matchesWant).length
    };
  }
  return { per, summary };
}

/* ======================================================================
   八、实验室式短模拟：0G + 逐动作执行 + engine 判定
   （和 _debug/planner-sim.mjs 同一个套路，但这里额外统计 T-Spin 相关量）
   ====================================================================== */
function rng(seed){
  let s = (seed >>> 0) || 1;
  return function(){ s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
function runSim(opts){
  const A = api();
  const PIECES = opts.pieces | 0, SEED = opts.seed | 0;
  const rnd = rng(SEED);
  const makeBag = () => { const t = ["I","J","L","O","S","T","Z"]; for(let i=t.length-1;i>0;i--){ const j = Math.floor(rnd()*(i+1)); const tmp=t[i]; t[i]=t[j]; t[j]=tmp; } return t; };
  let queue = [];
  const nextType = () => { if(!queue.length) queue = makeBag(); return queue.shift(); };
  /* 预填 next 窗口 */
  for(let i=0;i<6;i++) queue.push(nextType());
  let board = emptyBoard(), lines = 0, piecesPlaced = 0;
  let hold = null, canHold = true, b2b = false, combo = 0, well = -1;
  const stats = { pieces: 0, tPieces: 0, tSpinPlans: 0, tSpinExec: 0, tSpinExecTruth: 0,
                  whiteSpinPlans: 0, whiteSpinNoSpin: 0, holds: 0, holdTS: 0, holdTSMiss: 0,
                  lines: 0, planMsTotal: 0, maxPlanMs: 0, errCount: 0,
                  misses: [], events: [] };
  let dead = false, pendingType = null;
  for(let step = 0; step < PIECES && !dead; step++){
    let type;
    if(pendingType){ type = pendingType; pendingType = null; }
    else { type = queue.shift(); if(queue.length < 6) queue.push(nextType()); }
    const spawnX = (type === "O") ? 4 : 3;
    if(!A.fitsBoard(board, type, 0, spawnX, 20)){ stats.deadAt = step; break; }
    let cur = { type: type, rot: 0, x: spawnX, y: 20 };
    const state = makeState(board, type, { cur: cur, next: queue.slice(0, 5), hold: hold,
                                           canHold: canHold, b2b: b2b, combo: combo, lines: lines, pieces: piecesPlaced });
    A.setGlobals({ botAOnly: true, botGene: A.getGene ? MAIN_GENE : MAIN_GENE, botGarbage: 0,
                   botSpawnProbe: queue[0] || null, botAtkQueue: [],
                   botLiveB2B: b2b, botLiveCombo: combo, botWellCol: well,
                   botProtectWell: false, botWellW: 1 });
    const t0 = Date.now();
    let plan = null, err = null;
    try{ plan = A.planRoot(state); }catch(e){ err = String(e && e.message || e); }
    const dt = Date.now() - t0;
    stats.planMsTotal += dt; if(dt > stats.maxPlanMs) stats.maxPlanMs = dt;
    if(err){ stats.errCount++; plan = ["hard"]; }
    const meta = A.getPlanMeta();
    const gs = A.getState();
    well = (gs.botWellCol === null || gs.botWellCol === undefined) ? -1 : gs.botWellCol;
    const pl = (plan || ["hard"]).slice();
    const exec = A.exec(board, type, cur.rot, cur.x, cur.y, pl, { hold: hold, next: queue.slice(), canHold: canHold });
    /* 统计：T 块 + 计划里带旋转的动作序列 */
    const ev = { step: step, type: type, plan: pl.slice(0, 14), why: meta.why, lastTS: !!meta.lastTS,
                 spin: exec.spin, mini: exec.mini, lines: exec.lines,
                 end: exec.end, lastApplied: exec.lastApplied, rotActs: pl.filter(a => a === "cw" || a === "ccw").length };
    if(pl[0] === "hold"){
      stats.holds++;
      if(meta.why === "TS" || meta.why === "TSATK" || meta.why === "TSPLAN"){ stats.holdTS++; ev.holdForTS = true; }
    } else if(type === "T"){
      stats.tPieces++;
      const attempted = meta.lastTS || (pl.length >= 2 && (pl[pl.length - 2] === "cw" || pl[pl.length - 2] === "ccw"));
      if(attempted) stats.tSpinPlans++;
      if(exec.spin){ stats.tSpinExec++; ev.attempted = attempted; }
      else if(attempted){ stats.tSpinAttemptNoSpin++; }   /* 想转但没转成（假阳性） */
      if(attempted && !exec.spin && stats.misses.length < 12){
        stats.misses.push({ step: step, plan: pl.slice(0, 14), why: meta.why, execEnd: exec.end,
                            lastApplied: exec.lastApplied, trace: exec.trace.slice(0, 16) });
      }
      /* 白转：计划里出现 ≥2 次旋转，但最后没判出 spin */
      if(ev.rotActs >= 2 && !exec.spin) stats.whiteSpinNoSpin++;
      if(ev.rotActs >= 2) stats.whiteSpinPlans++;
    }
    /* 执行结果写回棋盘 / 消行 / 下一块 */
    board = exec.board;
    lines += exec.lines;
    stats.lines += exec.lines;
    piecesPlaced++;
    b2b = exec.lines >= 4 || (exec.spin && exec.lines > 0) || b2b;
    combo = exec.lines > 0 ? combo + 1 : -1;
    canHold = exec.canHold;
    if(pl[0] === "hold"){
      /* 换牌：手上的块进 hold，换出来的块下一轮直接用（不再从队列拿）。
         exec 返回的 next 已经反映了「hold 为空时从 next[0] 取走一块」 */
      hold = exec.hold;
      pendingType = exec.end.type;
      queue = exec.next.slice();
      while(queue.length < 6) queue.push(nextType());
    }
    stats.events.push(ev);
  }
  stats.pieces = piecesPlaced;
  stats.lines = lines;
  stats.avgPlanMs = piecesPlaced ? (stats.planMsTotal / piecesPlaced) : 0;
  return stats;
}
/* ======================================================================
   十、修复候选 A/B：不同 flags 组合下，根层到底打不打得成真实 T-Spin
   ====================================================================== */
const FIX_VARIANTS = [
  { id: "V0-current", flags: { ...FLAGS_CURRENT }, note: "现状" },
  { id: "V1-inplace0", flags: { ...FLAGS_CURRENT, BOT_TS_INPLACE_ONLY: 0 }, note: "只打开踢墙型" },
  { id: "V2-inplace0+bfs", flags: { ...FLAGS_KICK_BFS }, note: "再打开通用 BFS 路线" },
  { id: "V3-inplace0+bfs+minAtk1", flags: { ...FLAGS_KICK_BFS, BOT_TS_MIN_ATK: 1 }, note: "门槛降到 1（会连 T-Spin 单消一起打）" },
  { id: "V4-inplace0+bfs+holdplan0", flags: { ...FLAGS_KICK_BFS, BOT_HOLD_PLAN: false }, note: "再启用「现成槽直接吃」分支（3438 行）" },
  { id: "V5-inplace0+bfs+holdplan0+minAtk1", flags: { ...FLAGS_KICK_BFS, BOT_HOLD_PLAN: false, BOT_TS_MIN_ATK: 1 }, note: "全打开" },
  { id: "V6-inplace0+bfs+noTSDhold", flags: { ...FLAGS_KICK_BFS, BOT_TSD_HOLD: false }, note: "关掉「预判 TSD 换牌」" }
];
import crypto from "node:crypto";
function lineOf(src, needle){
  const i = src.indexOf(needle);
  return i < 0 ? -1 : (src.slice(0, i).split("\n").length);
}
function buildLineMap(plannerText, engineText, labText){
  const P = plannerText, E = engineText;
  const map = {};
  const names = {
    planner: {
      "botTSpinPotential": "function botTSpinPotential(",
      "botHasTSpinPocket": "function botHasTSpinPocket(",
      "botTCorners": "function botTCorners(",
      "botTSpinIsKickIn": "function botTSpinIsKickIn(",
      "botTSpinOptions": "function botTSpinOptions(",
      "botTCorners": "function botTCorners(",
      "botTSpinIsKickIn": "function botTSpinIsKickIn(",
      "botPlanEnd": "function botPlanEnd(",
      "botTSpinPlanRouting": "先试贪心路线；对不上终点就用 BFS",
      "planEndOnlyChecksPosition": "if(!plan || !end || end.rot !== c.rot",
      "botFindTSpinPlan": "function botFindTSpinPlan(",
      "botFindTSpinPlanAtLeast": "function botFindTSpinPlanAtLeast(",
      "botTSpinRoutes": "function botTSpinRoutes(",
      "botTSpinRoutesTerminal": "这个状态能不能作为终点（贴地 + 最后一步是旋转 + 3 角）",
      "botRouteToTSpin": "function botRouteToTSpin(",
      "botPlanRoute": "function botPlanRoute(",
      "botTSpinPotential": "function botTSpinPotential(",
      "botTSpinEvaluatedInScore": "const tsPot = (tsPre !== undefined && tsPre !== null)",
      "botTSpotOn": "botTSpotOn = botTSlotsOK &&",
      "waiveTS": "const waiveTS = function(sim, prevHS, grid){",
      "botPlanActionsInner": "function botPlanActionsInner(",
      "botHighestAttackPlan": "function botHighestAttackPlan(",
      "botPerfectClearPlan": "function botPerfectClearPlan(",
      "botSequencePlan": "function botSequencePlan(",
      "BOT_TS_MIN_ATK": "let BOT_TS_MIN_ATK",
      "BOT_TS_MIN_ATK_default": "let BOT_TS_MIN_ATK = 4",
      "BOT_TS_INPLACE_ONLY": "let BOT_TS_INPLACE_ONLY",
      "BOT_TS_REST_ONLY": "let BOT_TS_REST_ONLY",
      "BOT_TS_BFS": "let BOT_TS_BFS",
      "BOT_TS_WAIVE": "let BOT_TS_WAIVE =",
      "BOT_TS_WAIVE_MIN": "let BOT_TS_WAIVE_MIN",
      "BOT_HOLD_PLAN": "let BOT_HOLD_PLAN",
      "BOT_ATK_FIRST": "let BOT_ATK_FIRST",
      "BOT_PC_HARD": "let BOT_PC_HARD",
      "TSD_HOLD_branch": "BOT_TSD_HOLD && state.cur",
      "root_tspin_branch": "const tsPlan = botFindTSpinPlanAtLeast",
      "root_findPlan_branch": "const tspin = BOT_HOLD_PLAN ? null : botFindTSpinPlan",
      "root_holdT_for_slot": "槽位已就绪但手里不是 T",
      "inplace_skip_1": "if(BOT_TS_INPLACE_ONLY) continue;   /* 只保留\"原位能旋\"",
      "inplace_skip_2": "if(BOT_TS_INPLACE_ONLY) continue;   /* 两段旋转也属于踢墙型",
      "direct_tspin_enum": "再来一类：直接落到槽里"
    },
    engine: {
      "tryMove": "function tryMove(",
      "tryRotate": "function tryRotate(",
      "tryRotate180": "function tryRotate180(",
      "hardDrop": "function hardDrop(",
      "detectSpin": "function detectSpin(",
      "lastKick4_mini_rule": "if(lastKick === 4) mini = false"
    },
    labExecutor: {
      "applyAct": "function applyAct(act){",
      "rotFailGuard": "旋转失败守卫：计划里写的是"
    }
  };
  for(const group in names){
    map[group] = {};
    for(const key in names[group]){
      const srcText = group === "planner" ? P : (group === "engine" ? E : labText);
      map[group][key] = srcText ? lineOf(srcText, names[group][key]) : null;
    }
  }
  return map;
}
function buildSourceInfo(){
  const sha = (t) => crypto.createHash("sha256").update(t).digest("hex").slice(0, 16);
  const labPath = path.join(ROOT, "AI对打实验室.html");
  const labText = fs.existsSync(labPath) ? fs.readFileSync(labPath, "utf8") : "";
  return {
    planner: { file: "src/shared/bot-planner.js", sha256: sha(PLAN), lines: PLAN.split("\n").length },
    engine: { file: "src/shared/engine.js", sha256: sha(ENG), lines: ENG.split("\n").length },
    labHtml: { file: "AI对打实验室.html", sha256: sha(labText), lines: labText.split("\n").length },
    lineMap: buildLineMap(PLAN, ENG, labText)
  };
}
let MAIN_GENE = null;   /* main() 里设置，runSim 用 */

/* ======================================================================
   十一、修复候选 A/B
   ====================================================================== */
function auditFixVariants(records){
  const A = api();
  const spins = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const out = [];
  for(const v of FIX_VARIANTS){
    const row = { id: v.id, note: v.note, total: spins.length, spins: 0, matches: 0, holds: 0,
                  singleOrMini: 0, errs: 0, falsePositive: 0, rotateNoSpin: 0, planMs: [], cases: [] };
    for(const { r, i } of spins){
      const board = recordBoard(r);
      const state = makeState(board, "T", { next: r.next || undefined,
        hold: (r.hold === undefined ? null : r.hold), canHold: true });
      let ctx;
      const t0 = performance.now();
      try{ ctx = prepareContext(state, v.flags); }catch(e){ row.errs++; continue; }
      const dt = performance.now() - t0;
      row.planMs.push(dt);
      if(ctx.err) { row.errs++; continue; }
      const plan = ctx.plan;
      const exec = plan ? A.exec(board, "T", 0, 3, 20, plan) : null;
      const spin = !!(exec && exec.spin);
      const match = !!(exec && exec.end.rot === r.rot && exec.end.x === r.x);
      const intent = !!(ctx.meta.lastTS || (plan && plan[0] === "hold" &&
                       /^(TS|TSPLAN|TSATK)/.test(String(ctx.meta.why || ""))));
      const rotEnd = !!(plan && plan.length > 1 &&
                        (plan[plan.length - 2] === "cw" || plan[plan.length - 2] === "ccw"));
      if(spin) row.spins++;
      if(match) row.matches++;
      if(plan && plan[0] === "hold") row.holds++;
      if(spin && exec.lines <= 1) row.singleOrMini++;
      if(intent && !spin) row.falsePositive++;
      if(!intent && rotEnd && !spin) row.rotateNoSpin++;
      row.cases.push({ idx: i, spin: spin, match: match, lines: exec ? exec.lines : null,
                       mini: exec ? !!exec.mini : null, intent: intent, rotEnd: rotEnd,
                       why: ctx.meta.why, plan: plan ? plan.slice(0, 10) : null });
    }
    out.push(row);
  }
  return out;
}
/* 「评估层要 T-Spin / 执行层看不到」的不一致：botTSpinPotential vs botTSpinOptions(INPLACE) */
function auditPotential(records){
  const A = api();
  const spins = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const rows = [];
  for(const { r, i } of spins){
    const board = recordBoard(r);
    const pot = A.potential(board);
    const cur = { type: "T", rot: 0, x: 3, y: 20 };
    let inplace = 0, kick = 0;
    setFlags(FLAGS_CURRENT);
    try{ inplace = A.opts(board, cur).filter(o => o.plan && o.plan.length).length; }catch(e){}
    setFlags(FLAGS_KICK_BFS);
    try{ kick = A.opts(board, cur).filter(o => o.plan && o.plan.length).length; }catch(e){}
    setFlags(FLAGS_CURRENT);
    rows.push({ idx: i, lines: r.lines, potential: pot, inplaceCands: inplace, kickCands: kick });
  }
  /* 几何靶子也测 */
  const geo = [
    { name: "user-TSD", board: userTSDGeometry() },
    { name: "classic-TSD", board: classicTSD() },
    { name: "empty", board: emptyTarget() }
  ].map(g => ({ name: g.name, potential: A.potential(g.board) }));
  return { rows, geo };
}

/* ======================================================================
   十二、全量盘面扫描：在所有真实记录盘面上枚举 T-Spin 候选并按 engine 执行，
   找「bot 认为能 T-Spin（给了 plan）但 engine 判不出 spin / mini 不一致」的案例
   ====================================================================== */
function auditScan(records, flags, label, prepared){
  const A = api();
  const cur = { type: "T", rot: 0, x: 3, y: 20 };
  const stats = { label: label, boards: records.length, boardsWithCands: 0, boardsWithPlan: 0,
                  boardsWithAtk4Valid: 0,
                  cands: 0, candsWithPlan: 0, execSpin: 0, execNoSpin: 0,
                  atk4Plans: 0, atk4Spin: 0, atk4NoSpin: 0,
                  guardPass: 0, guardFail: 0, guardMismatch: 0, guardMiniMismatch: 0,
                  guardAtk4Pass: 0, guardAtk4Pruned: 0,
                  miniMismatch: 0, atkMismatch: 0, linesMismatch: 0,
                  noSpinCases: [], atk4NoSpinCases: [], guardMismatchCases: [],
                  notEnd2Rotate: 0, notEnd2RotateCases: [] };
  for(let bi = 0; bi < records.length; bi++){
    const board = recordBoard(records[bi]);
    let opts = [];
    try{
      if(prepared && prepared[bi]){ setFlags(flags); }
      else {
        const st = makeState(board, "T", {});
        prepareContext(st, flags);
      }
      opts = A.opts(board, cur);
    }catch(e){ continue; }
    if(opts.length) stats.boardsWithCands++;
    const withPlan = opts.filter(o => o.plan && o.plan.length);
    if(withPlan.length) stats.boardsWithPlan++;
    stats.cands += opts.length;
    stats.candsWithPlan += withPlan.length;
    let boardHasValidAtk4 = false;
    for(const o of withPlan){
      let e;
      try{ e = A.exec(board, "T", 0, 3, 20, o.plan); }catch(err){ continue; }
      /* 修复方案里的守卫原型实测：guard 通过 vs engine 真判 spin 是否一致 */
      let g = null;
      try{ g = A.planSpinOK(board, { type:"T", rot:0, x:3, y:20 }, o.plan); }catch(err){ g = null; }
      if(g) stats.guardPass++; else stats.guardFail++;
      const engineSpin = !!(e.ok && e.spin);
      if(!!g !== engineSpin){
        stats.guardMismatch++;
        if(stats.guardMismatchCases.length < 8) stats.guardMismatchCases.push({ board: bi,
          plan: o.plan, guard: !!g, engineSpin: engineSpin, atk: o.atk });
      }
      if(g && engineSpin && (!!g.mini) !== (!!e.mini)) stats.guardMiniMismatch++;
      if(o.atk >= 4){ if(g) stats.guardAtk4Pass++; else stats.guardAtk4Pruned++; }
      if(o.atk >= 4){ stats.atk4Plans++; if(e.ok && e.spin){ stats.atk4Spin++; boardHasValidAtk4 = true; } }
      if(!e.ok) continue;
      if(e.spin){
        stats.execSpin++;
        const engAtk = A.attack(e.lines, { spin: true, mini: e.mini }, false, false);
        if((!!o.mini) !== (!!e.mini)){
          stats.miniMismatch++;
          if(stats.miniMismatch <= 8) stats.noSpinCases.push({ kind: "miniMismatch", board: bi,
            plan: o.plan, botMini: !!o.mini, engineMini: !!e.mini, botAtk: o.atk, engineAtk: engAtk });
        }
        if(engAtk !== o.atk || e.lines !== ((o.sim && o.sim.lines) | 0)){
          if(engAtk !== o.atk) stats.atkMismatch++;
          if(e.lines !== ((o.sim && o.sim.lines) | 0)) stats.linesMismatch++;
        }
      } else {
        stats.execNoSpin++;
        if(o.atk >= 4) stats.atk4NoSpin++;
        const last2 = o.plan[o.plan.length - 2];
        if(last2 !== "cw" && last2 !== "ccw"){
          stats.notEnd2Rotate++;
          if(stats.notEnd2RotateCases.length < 8) stats.notEnd2RotateCases.push({ board: bi,
            plan: o.plan, atk: o.atk, lines: o.sim && o.sim.lines, end: e.end, lastApplied: e.lastApplied });
        }
        if(stats.noSpinCases.length < 8) stats.noSpinCases.push({ kind: "noSpin", board: bi,
          plan: o.plan, atk: o.atk, lines: o.sim && o.sim.lines, end: e.end, lastApplied: e.lastApplied });
        if(o.atk >= 4 && stats.atk4NoSpinCases.length < 8) stats.atk4NoSpinCases.push({ board: bi,
          plan: o.plan, atk: o.atk, lines: o.sim && o.sim.lines, end: e.end, lastApplied: e.lastApplied });
      }
    }
    if(boardHasValidAtk4) stats.boardsWithAtk4Valid++;
  }
  return stats;
}
/* ======================================================================
   十三、规划预算：打开踢墙型后 botTSpinOptions 候选数/耗时变化
   ====================================================================== */
function auditPerf(records, sampleEvery){
  const A = api();
  const cur = { type: "T", rot: 0, x: 3, y: 20 };
  const out = { sample: 0, current: { cands: 0, ms: 0, t: 0, findMs: 0 },
                kick: { cands: 0, ms: 0, t: 0, findMs: 0 },
                kickBfs: { cands: 0, ms: 0, t: 0, findMs: 0 }, perBoard: [] };
  const reps = 3;
  const modes = [["current", FLAGS_CURRENT], ["kick", FLAGS_KICK], ["kickBfs", FLAGS_KICK_BFS]];
  for(let bi = 0; bi < records.length; bi += sampleEvery){
    const board = recordBoard(records[bi]);
    /* 先用一次 botPlanActions 初始化上下文（和真实规划时一致） */
    try{ prepareContext(makeState(board, "T", {}), FLAGS_CURRENT); }catch(e){ continue; }
    out.sample++;
    const row = { idx: bi };
    for(const [mode, flags] of modes){
      setFlags(flags);
      let n = 0;
      const t0 = performance.now();
      for(let r = 0; r < reps; r++){
        let opts = [];
        try{ opts = A.opts(board, cur); }catch(e){}
        n = opts.length;
      }
      const dt = (performance.now() - t0) / reps;
      /* find(minAtk=4) 的总耗时（含 botTSpinOptions + 可选 BFS 路线） */
      const tf0 = performance.now();
      try{ A.find(board, cur, 4); }catch(e){}
      const findMs = performance.now() - tf0;
      out[mode].cands += n; out[mode].ms += dt; out[mode].t++; out[mode].findMs += findMs;
      row[mode] = { cands: n, ms: +dt.toFixed(3), findMs: +findMs.toFixed(3) };
    }
    setFlags(FLAGS_CURRENT);
    out.perBoard.push(row);
  }
  for(const mode of ["current", "kick", "kickBfs"]){
    if(out[mode].t){
      out[mode].avgCands = +(out[mode].cands / out[mode].t).toFixed(2);
      out[mode].avgMs = +(out[mode].ms / out[mode].t).toFixed(3);
      out[mode].avgFindMs = +(out[mode].findMs / out[mode].t).toFixed(3);
    }
  }
  return out;
}

/* ======================================================================
   十四、练习模式 T-Spin 校验器（_debug/ts-audit/practice-ts-verify.js）离线验证
   把「页面注入探针」的同一份源码放进沙箱跑，确认它判出来的结论和 audit 一致，
   并给出「练习模式里实际会弹什么提示」的预期统计。
   ====================================================================== */
const PROBE_PATH = path.join(OUTDIR, "practice-ts-verify.js");
function loadProbeIntoSandbox(){
  if(!fs.existsSync(PROBE_PATH)) return { err: "probe-missing: " + PROBE_PATH };
  const ctx = SANDBOX.ctx;
  try{
    vm.runInContext(`
      window.botTSpinOptions = botTSpinOptions;
      window.botFindTSpinPlanAtLeast = botFindTSpinPlanAtLeast;
      window.botTSpinRoutes = botTSpinRoutes;
      window.botPlanEnd = botPlanEnd;
      window.occupied = occupied;
      window.attackLines = attackLines;
      window.sfxComboAttack = sfxComboAttack;
      window.kickTable = kickTable;
      window.practiceMode = function(){ return true; };
      window.playRecord = function(){};
      window.toast = function(m){ (globalThis.__toastLog = globalThis.__toastLog || []).push(String(m)); };
    `, ctx);
    const src = fs.readFileSync(PROBE_PATH, "utf8");
    vm.runInContext(src, ctx, { filename: "practice-ts-verify.js" });
    if(!ctx.window.__tsVerify) return { err: "probe-install-failed" };
    return { api: ctx.window.__tsVerify };
  }catch(e){ return { err: String(e && (e.stack || e.message) || e) }; }
}
function auditProbeVerify(records, probe, liveFlags){
  const V = probe.api;
  const LIVE = liveFlags || api().getFlags();
  const spinRecs = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const plainT = records.map((r, i) => ({ r, i })).filter(o => o.r.type === "T" && !o.r.spin);
  const out = { probeVersion: V.version, liveFlags: LIVE, configs: [], selfTest: null, negative: null };
  /* 自检必须用当前 build 的真实 flags（否则会读到上一个审计段留下的旧 flags） */
  setFlags(LIVE);
  try{ out.selfTest = V.selfTest(); }catch(e){ out.selfTest = { error: String(e) }; }
  /* 当前 build 的 flags（live）+ 两个对照配置 */
  for(const cfg of [{ label: "live(当前build)", flags: LIVE },
                    { label: "live-no-bfs", flags: { ...LIVE, BOT_TS_BFS: 0 } },
                    { label: "legacy-inplace-only", flags: { ...LIVE, BOT_TS_INPLACE_ONLY: 1, BOT_TS_BFS: 0 } }]){
    setFlags(cfg.flags);
    const tally = { label: cfg.label, total: spinRecs.length, bot_ok: 0, bot_miss_shape: 0,
                    bot_miss_route: 0, bot_miss_target: 0, bot_ignore_zero_atk: 0, error: 0, detail: [] };
    for(const { r, i } of spinRecs){
      let entry;
      try{
        const res = V.judge(r.board, { rot: r.rot, x: r.x, y: r.y });
        const verdict = V.classify(res, { rot: r.rot, x: r.x, y: r.y, lines: r.lines, mini: false, humanSpin: true });
        entry = { idx: i, lines: r.lines, code: verdict.code,
                  shape: res.shapeFound, route: res.routeFound, exact: res.exactTarget,
                  candCount: res.candCount, tsdCount: res.tsdCount, bestAtk: res.bestAtk };
        if(tally[verdict.code] !== undefined) tally[verdict.code]++; else tally.error++;
      }catch(e){ tall.errors++; entry = { idx: i, code: "exception", err: String(e) }; }
      if(entry && entry.code !== "bot_ok"){
        /* 帮排查：同一盘面上规划器自己的 find(1) 能否给出路线 */
        try{
          const p1 = api().find(recordBoard(r), { type: "T", rot: 0, x: 3, y: 20 }, 1);
          entry.findPlan1 = p1 ? p1.slice(0, 12) : null;
          entry.findPlan1End = p1 ? api().planEnd(recordBoard(r), { type: "T", rot: 0, x: 3, y: 20 }, p1) : null;
        }catch(e){ entry.findPlan1Err = String(e); }
      }
      if(entry.code !== "bot_ok") tally.detail.push(entry);
    }
    /* 「BOT 能但你直接放了」：非 T-Spin 的 T 记录 */
    const hint = { total: plainT.length, bot_can_human_not: 0, cases: [] };
    for(const { r, i } of plainT){
      try{
        const res = V.judge(r.board, { rot: r.rot, x: r.x, y: r.y });
        const verdict = V.classify(res, { rot: r.rot, x: r.x, y: r.y, lines: r.lines, mini: false, humanSpin: false });
        if(verdict.code === "bot_can_human_not"){
          hint.bot_can_human_not++;
          hint.cases.push({ idx: i, tsdBestAtk: res.tsdBestAtk,
                            target: (res.tsdSample[0] || null) });
        }
      }catch(e){}
    }
    /* 反例盘面：平场地 + 平场地2角坑，人工假装打 T-Spin → 必须判成 miss_shape 而不是 bot_ok */
    const negBoards = [
      { name: "flat-field", board: toAscii(flatField(), 32) },
      { name: "two-corner-notch", board: toAscii(twoCornerNotch(), 32) },
      { name: "empty-board", board: toAscii(emptyBoard(), 32) }
    ];
    const neg = negBoards.map(b => {
      let code = "?";
      try{
        const res = V.judge(b.board, { rot: 2, x: 4, y: 36 });
        code = V.classify(res, { rot: 2, x: 4, y: 36, lines: 2, mini: false, humanSpin: true }).code;
      }catch(e){ code = "error:" + String(e); }
      return { name: b.name, code: code };
    });
    tally.plainT_hint = hint;
    tally.negative = neg;
    out.configs.push(tally);
  }
  setFlags(FLAGS_CURRENT);
  return out;
}

/* 当前 build 的真实 flags 下，28 条真人 T-Spin 根层能不能真的打成（验证 lead 的修复） */
function auditLive(records, liveFlags){
  const A = api();
  const spins = records.map((r, i) => ({ r, i })).filter(o => o.r.spin && o.r.type === "T");
  const out = { flags: liveFlags, total: spins.length, spins: 0, matches: 0, holds: 0,
                planMs: [], cases: [] };
  for(const { r, i } of spins){
    const board = recordBoard(r);
    const state = makeState(board, "T", { next: r.next || undefined,
      hold: (r.hold === undefined ? null : r.hold), canHold: true });
    const t0 = performance.now();
    let ctx;
    try{ ctx = prepareContext(state, liveFlags); }catch(e){ out.cases.push({ idx: i, err: String(e) }); continue; }
    const dt = performance.now() - t0; out.planMs.push(dt);
    const plan = ctx.plan;
    const exec = plan ? A.exec(board, "T", 0, 3, 20, plan) : null;
    const spin = !!(exec && exec.spin);
    const match = !!(exec && exec.end.rot === r.rot && exec.end.x === r.x);
    if(spin) out.spins++;
    if(match) out.matches++;
    if(plan && plan[0] === "hold") out.holds++;
    out.cases.push({ idx: i, spin: spin, match: match, lines: exec ? exec.lines : null,
                     mini: exec ? !!exec.mini : null, why: ctx.meta.why,
                     plan: plan ? plan.slice(0, 12) : null });
  }
  const ms = out.planMs.slice().sort((a, b) => a - b);
  out.planMedianMs = ms.length ? +ms[Math.floor(ms.length / 2)].toFixed(1) : null;
  delete out.planMs;
  return out;
}

/* ======================================================================
   十五、fumen 盘面 T-Spin 审计（--fumen "v115@..."）：用户给的真实地形（如 BT炮）
   解码 fumen → 还原「出块前盘面」（fumen 里画出的 T 格视为目标落点，从场地里清掉）
   → 检查 BOT 的枚举模型 / 通用 BFS / 含 180° 旋转的 BFS 能不能找到这个 T-Spin。
   ====================================================================== */
function fumenToLetters(str){
  const require = createRequire(import.meta.url);
  const fumen = require(path.join(ROOT, "_debug", "fumen", "index.js"));
  const pages = fumen.decoder.decode(str);
  const arr = pages[0]._field.toFieldNumberArray();
  const MN = ["", "I", "L", "O", "Z", "T", "J", "S"];
  const letters = Array.from({ length: TOT }, () => new Array(COLS).fill("."));
  for(let fr = 0; fr < 23; fr++){
    const ourRow = (TOT - 23) + (22 - fr);
    for(let c = 0; c < COLS; c++){
      const v = arr[fr * COLS + c] || 0;
      if(!v) continue;
      letters[ourRow][c] = v === 8 ? "G" : (MN[v] || "X");
    }
  }
  return { letters, pages: pages.length, hasOperation: pages[0].operation ? pages[0].operation.type : null };
}
function lettersToAscii(letters){ return letters.map(row => row.join("")); }
function lettersToBoard(letters, clearT){
  return letters.map(row => row.map(ch => (ch !== "." && !(clearT && ch === "T")) ? 1 : 0));
}
function deriveTSpinTarget(letters, A){
  const cells = [];
  for(let r = 0; r < TOT; r++) for(let c = 0; c < COLS; c++) if(letters[r][c] === "T") cells.push([r, c]);
  if(cells.length !== 4) return null;
  for(let rot = 0; rot < 4; rot++){
    for(let x = -3; x < COLS + 2; x++){
      for(let y = 0; y < TOT; y++){
        const occ = A.occupied("T", rot, x, y);
        if(occ.length !== 4) continue;
        let ok = true;
        for(const p of occ) if(!cells.some(q => q[0] === p[1] && q[1] === p[0])){ ok = false; break; }
        if(ok) return { rot, x, y, cells };
      }
    }
  }
  return null;
}
/* 自写 BFS（和 botPlanRoute 同语义，但可开关 180° 旋转）；返回到 target 的最短路径 + 所有 T-Spin 终点 */
function bfsTSpin(board, spawn, allowFlip, target){
  const A = api();
  const fits = (rot, x, y) => A.fitsBoard(board, "T", rot, x, y);
  const key = (r, x, y) => r + "," + x + "," + y;
  const seen = new Set([key(spawn.rot, spawn.x, spawn.y)]);
  let q = [{ rot: spawn.rot, x: spawn.x, y: spawn.y, path: [], lastAct: null, lastKi: null }];
  const spins = [];
  let targetPath = null, targetDepth = -1;
  for(let depth = 0; depth < 48 && q.length; depth++){
    const nq = [];
    for(const s of q){
      const isRot = (s.lastAct === "cw" || s.lastAct === "ccw" || s.lastAct === "flip");
      if(isRot && !fits(s.rot, s.x, s.y + 1)){
        const cs = A.corners(board, s.rot, s.x, s.y);
        if(cs.filled >= 3){
          spins.push({ rot: s.rot, x: s.x, y: s.y, lastAct: s.lastAct, ki: s.lastKi,
                       mini: !cs.frontBoth && s.lastKi !== 4 && s.lastAct !== "flip",
                       path: s.path.concat(["hard"]) });
        }
      }
      if(target && !targetPath && s.rot === target.rot && s.x === target.x && s.y === target.y){
        targetPath = s.path.concat(["hard"]); targetDepth = depth;
      }
      const push = (rot, x, y, act, ki) => {
        if(x < -3 || x > COLS + 2 || y < 0 || y >= TOT) return;
        if(!fits(rot, x, y)) return;
        const k = key(rot, x, y);
        if(seen.has(k)) return;
        seen.add(k);
        nq.push({ rot, x, y, path: s.path.concat([act]), lastAct: act, lastKi: ki });
      };
      for(const a of ["cw", "ccw", "left", "right", "soft"]){
        if(a === "left" || a === "right"){
          push(s.rot, s.x + (a === "right" ? 1 : -1), s.y, a, null); continue;
        }
        if(a === "soft"){ push(s.rot, s.x, s.y + 1, a, null); continue; }
        const to = (a === "cw") ? (s.rot + 1) % 4 : (s.rot + 3) % 4;
        const table = A.kickTable("T")[String(s.rot) + String(to)] || [[0,0]];
        for(let t = 0; t < table.length; t++){
          const k = table[t];
          if(fits(to, s.x + k[0], s.y + k[1])){ push(to, s.x + k[0], s.y + k[1], a, t); break; }
        }
      }
      if(allowFlip){
        const to = (s.rot + 2) % 4;
        const table = A.kick180(s.rot, to);
        for(let t = 0; t < table.length; t++){
          const k = table[t];
          if(fits(to, s.x + k[0], s.y + k[1])){ push(to, s.x + k[0], s.y + k[1], "flip", 0); break; }
        }
      }
    }
    q = nq;
  }
  return { spins, targetPath, targetDepth, visited: seen.size };
}
function auditFumen(fumenStr, liveFlags){
  const A = api();
  const out = { fumen: fumenStr, liveFlags };
  const dec = fumenToLetters(fumenStr);
  out.pages = dec.pages; out.hasOperation = dec.hasOperation;
  const letters = dec.letters;
  const ascii = lettersToAscii(letters);
  out.boardAscii = ascii;
  /* 打印有内容的部分（从最上面有块的行开始） */
  let top = 0; while(top < TOT - 1 && ascii[top] === "..........") top++;
  out.printRows = ascii.slice(Math.max(0, top - 1)).map((s, i) => String(Math.max(0, top - 1) + i).padStart(2) + " " + s);
  const target = deriveTSpinTarget(letters, A);
  out.target = target ? { rot: target.rot, x: target.x, y: target.y } : null;
  const preBoard = lettersToBoard(letters, true);   /* 把 fumen 里画出的 T 清掉 = 出块前盘面 */
  out.preBoardAscii = lettersToAscii(preBoard.map(row => row.map(v => v ? "#" : ".")));
  if(!target){
    out.err = "fumen 里没有恰好 4 格的 T（无法推断目标 T-Spin 落点）";
    return out;
  }
  /* 目标是否满足引擎 T-Spin 判定（角/行数/贴地） */
  const occ = A.occupied("T", target.rot, target.x, target.y);
  let overlap = 0, below = false;
  const g = preBoard.map(row => row.slice());
  for(const p of occ){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS && g[r][c]) overlap++;
    if(!A.fitsBoard(preBoard, "T", target.rot, target.x, target.y + 1)) below = false;
  }
  for(const p of occ){ const c = p[0], r = p[1]; if(r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = 1; }
  let cleared = 0;
  for(let r = 0; r < TOT; r++){ let full = true; for(let c = 0; c < COLS; c++) if(!g[r][c]){ full = false; break; } if(full) cleared++; }
  const cs = A.corners(preBoard, target.rot, target.x, target.y);
  out.targetCheck = { overlap, corners: cs.filled, frontBoth: cs.frontBoth,
                      resting: !A.fitsBoard(preBoard, "T", target.rot, target.x, target.y + 1),
                      lines: cleared, mini: !cs.frontBoth,
                      engineAtk: cleared > 0 ? A.attack(preBoard ? cleared : 0, { spin: true, mini: !cs.frontBoth }, false, false) : 0 };
  setFlags(liveFlags);
  /* 生成位候选（engine findSpawn：preRot 0..3 各自可能） */
  const spawns = [];
  for(let preRot = 0; preRot <= 3; preRot++){
    for(let up = 0; up <= 2; up++){
      const y0 = 20 - up;
      if(preRot){
        const to = preRot % 4;
        const table = A.kickTable("T")["0" + String(to)] || [[0,0]];
        let sp = null;
        for(let i = 0; i < table.length; i++){
          const k = table[i];
          const cand = { type: "T", rot: to, x: 3 + k[0], y: y0 + k[1] };
          if(A.fitsBoard(preBoard, "T", to, cand.x, cand.y)){ sp = cand; break; }
        }
        if(sp) spawns.push(sp); else if(up === 0) spawns.push({ type: "T", rot: 0, x: 3, y: y0, preRotTried: to });
      } else if(A.fitsBoard(preBoard, "T", 0, 3, y0)){
        spawns.push({ type: "T", rot: 0, x: 3, y: y0 }); break;
      }
    }
  }
  const uniq = []; const sseen = new Set();
  for(const s of spawns){ const k = s.rot + "|" + s.x + "|" + s.y; if(!sseen.has(k)){ sseen.add(k); uniq.push(s); } }
  out.spawns = uniq;
  const spawn0 = { type: "T", rot: 0, x: 3, y: 20 };
  /* BOT 现有模型：botTSpinOptions / findTSpinPlanAtLeast（=带/不带 BFS） */
  const st = makeState(preBoard, "T", {});
  const ctx = prepareContext(st, liveFlags);
  out.bot = { rootPlan: ctx.plan, rootExec: null, meta: ctx.meta };
  if(ctx.plan) {
    const e = A.exec(preBoard, "T", 0, 3, 20, ctx.plan);
    out.bot.rootExec = { spin: e.spin, lines: e.lines, end: e.end };
  }
  const opts = (() => { try{ return A.opts(preBoard, spawn0); }catch(e){ return []; } })();
  out.bot.optsCount = opts.length;
  out.bot.topCands = opts.slice(0, 8).map(o => ({ atk: o.atk, lines: o.sim && o.sim.lines,
    mini: !!o.mini, rot: o.rot, x: o.x, y: o.y, ki: o.ki, twoStep: !!o.twoStep,
    direct: !!o.direct, hasPlan: !!o.plan }));
  out.bot.targetInOpts = opts.some(o => o.rot === target.rot && o.x === target.x && o.y === target.y);
  out.bot.targetInOptsWithPlan = opts.some(o => o.rot === target.rot && o.x === target.x &&
                                                  o.y === target.y && o.plan && o.plan.length);
  for(const minAtk of [1, 4]){
    let p = null; try{ p = A.find(preBoard, spawn0, minAtk); }catch(e){}
    out.bot["find" + minAtk] = p ? { plan: p,
      exec: (() => { const e = A.exec(preBoard, "T", 0, 3, 20, p); return { spin: e.spin, lines: e.lines, end: e.end, lastApplied: e.lastApplied }; })() } : null;
  }
  for(const minAtk of [1, 4]){
    let rs = []; try{ rs = A.routes(preBoard, spawn0, minAtk); }catch(e){}
    out.bot["routes" + minAtk] = { count: rs.length,
      target: rs.some(r => r.rot === target.rot && r.x === target.x && r.y === target.y),
      top: rs.slice(0, 6).map(r => ({ atk: r.atk, rot: r.rot, x: r.x, y: r.y, ki: r.ki,
                                      planLen: (r.plan || []).length })) };
  }
  /* 自写 BFS：不含 180 / 含 180；并验证路径执行后的引擎判定 */
  for(const [label, allowFlip] of [["bfsNoFlip", false], ["bfsFlip", true]]){
    const b = bfsTSpin(preBoard, spawn0, allowFlip, target);
    const entry = { allowFlip, targetPath: b.targetPath, targetDepth: b.targetDepth,
                    spinsCount: b.spins.length, visited: b.visited,
                    targetSpin: b.spins.some(s => s.rot === target.rot && s.x === target.x && s.y === target.y),
                    sample: b.spins.slice(0, 8).map(s => ({ rot: s.rot, x: s.x, y: s.y, lastAct: s.lastAct, ki: s.ki, mini: s.mini })) };
    if(b.targetPath){
      const e = A.exec(preBoard, "T", 0, 3, 20, b.targetPath);
      entry.exec = { spin: e.spin, lines: e.lines, end: e.end, lastApplied: e.lastApplied };
      entry.pathActs = b.targetPath;
    }
    out[label] = entry;
  }
  /* 生成位变体（预旋转出块）下：BOT 能不能识别 + BFS(含180) 能不能到 */
  out.spawnVariants = uniq.map(sp => {
    const opts2 = (() => { try{ return A.opts(preBoard, sp); }catch(e){ return []; } })();
    const b = bfsTSpin(preBoard, sp, true, target);
    let find1 = null; try{ find1 = A.find(preBoard, sp, 1); }catch(e){}
    return { spawn: { rot: sp.rot, x: sp.x, y: sp.y },
             optsCount: opts2.length,
             targetInOpts: opts2.some(o => o.rot === target.rot && o.x === target.x && o.plan && o.plan.length),
             find1: find1 ? { plan: find1,
               exec: (() => { const e = A.exec(preBoard, "T", sp.rot, sp.x, sp.y, find1); return { spin: e.spin, lines: e.lines, end: e.end }; })() } : null,
             bfsTargetPath: b.targetPath, bfsTargetDepth: b.targetDepth };
  });
  /* 练习模式探针（practice-ts-verify.js）对这块盘面的判定 = 玩家实际会看到的提示 */
  const probeLoaded = loadProbeIntoSandbox();
  if(!probeLoaded.err){
    try{
      const V = probeLoaded.api;
      const placement = { rot: target.rot, x: target.x, y: target.y };
      const res = V.judge(out.preBoardAscii, placement);
      out.probe = {
        judge: { shapeFound: res.shapeFound, routeFound: res.routeFound,
                 exactTarget: res.exactTarget, exactVia: res.exactVia,
                 candCount: res.candCount, planCount: res.planCount,
                 routesScan: res.routesScan, tsdCount: res.tsdCount, bestAtk: res.bestAtk },
        asHumanSpin: V.classify(res, { rot: target.rot, x: target.x, y: target.y,
                                       lines: out.targetCheck.lines, mini: !!out.targetCheck.mini,
                                       humanSpin: true }),
        asHumanNoSpin: V.classify(res, { rot: target.rot, x: target.x, y: target.y,
                                         lines: out.targetCheck.lines, mini: !!out.targetCheck.mini,
                                         humanSpin: false })
      };
    }catch(e){ out.probe = { error: String(e && (e.stack || e.message) || e) }; }
  }else out.probe = { error: probeLoaded.err };
  return out;
}

function main(){
  fs.mkdirSync(OUTDIR, { recursive: true });
  loadPlanner();
  const A = api();
  const gene = { ...A.getGene() };
  gene.tspin = 3;                       /* labEnsureClients / LAB_A.plan 对 AI-A 的固定调优 */
  gene.atk = (gene.atk || 0) + 0.6;
  A.setGlobals({ botAOnly: true, botGene: gene, botGarbage: 0, botSpawnProbe: null,
                 botProtectWell: false, botWellCol: -1, botWellW: 1, botAtkQueue: [],
                 botLiveB2B: false, botLiveCombo: 0 });
  REPORT.gene = gene;
  MAIN_GENE = gene;
  REPORT.defaultFlags = A.getFlags();
  const LIVE_FLAGS = A.getFlags();          /* 当前 src 的真实默认 flags（lead 可能已改） */
  REPORT.liveFlags = LIVE_FLAGS;
  REPORT.source = buildSourceInfo();
  console.log("== 源码快照 ==");
  console.log("  planner sha256:" + REPORT.source.planner.sha256 + " (" + REPORT.source.planner.lines + " 行) · engine sha256:" +
              REPORT.source.engine.sha256 + " (" + REPORT.source.engine.lines + " 行)");
  console.log("  行号表: " + JSON.stringify(REPORT.source.lineMap.planner));

  if(FUMEN_STR){
    console.log("\n=== fumen 盘面 T-Spin 审计 ===\n  " + FUMEN_STR);
    const fout = auditFumen(FUMEN_STR, LIVE_FLAGS);
    REPORT.fumen = fout;
    for(const line of (fout.printRows || [])) console.log("  " + line);
    console.log("  目标 T 落点: " + JSON.stringify(fout.target));
    console.log("  目标判定: " + JSON.stringify(fout.targetCheck));
    console.log("  BOT: opts=" + fout.bot.optsCount + " targetInOpts=" + fout.bot.targetInOpts +
                " targetInOptsWithPlan=" + fout.bot.targetInOptsWithPlan);
    console.log("       rootPlan=" + JSON.stringify(fout.bot.rootPlan) + " rootExec=" + JSON.stringify(fout.bot.rootExec));
    console.log("       find1=" + (fout.bot.find1 ? JSON.stringify(fout.bot.find1) : "null"));
    console.log("       find4=" + (fout.bot.find4 ? JSON.stringify(fout.bot.find4) : "null"));
    console.log("       routes1=" + JSON.stringify(fout.bot.routes1));
    console.log("       routes4=" + JSON.stringify(fout.bot.routes4));
    console.log("  BFS(不含180): " + JSON.stringify(fout.bfsNoFlip));
    console.log("  BFS(含180)  : " + JSON.stringify(fout.bfsFlip));
    console.log("  生成位变体: " + JSON.stringify(fout.spawnVariants));
    console.log("  探针(practice-ts-verify): " + JSON.stringify(fout.probe));
    saveReport("fumen.json", fout);
    return;
  }
  if(ARGS.includes("--fumen-all")){
    console.log("\n=== fumen 地形台账批量审计（_debug/ts-audit/fumen-cases.json） ===");
    const casesFile = path.join(OUTDIR, "fumen-cases.json");
    const all = JSON.parse(fs.readFileSync(casesFile, "utf8")).cases || [];
    const rows = [];
    for(const c of all){
      console.log("\n-- " + c.name + "  " + c.fumen);
      let out;
      try{ out = auditFumen(c.fumen, LIVE_FLAGS); }
      catch(e){ console.log("   ERR " + (e && e.stack || e)); rows.push({ name: c.name, error: String(e) }); continue; }
      out.name = c.name; out.note = c.note; out.expected = c.target;
      const p = out.probe && out.probe.asHumanSpin ? out.probe.asHumanSpin.code : "?";
      const probeVia = out.probe && out.probe.judge ? out.probe.judge.exactVia : null;
      console.log("   目标=" + JSON.stringify(out.target) + " 判定=" + JSON.stringify(out.targetCheck));
      console.log("   BOT枚举=" + out.bot.optsCount + " 命中目标=" + out.bot.targetInOptsWithPlan +
                  " routes(4)目标=" + out.bot.routes4.target + " 根层执行=" + JSON.stringify(out.bot.rootExec));
      console.log("   探针=" + p + (probeVia ? (" via " + probeVia) : "") + " ｜" + (c.note || ""));
      rows.push({ name: c.name, target: out.target, targetCheck: out.targetCheck,
                  botOpts: out.bot.optsCount, botTargetInOpts: out.bot.targetInOptsWithPlan,
                  routes4Target: out.bot.routes4.target, rootExec: out.bot.rootExec,
                  probeCode: p, probeVia: probeVia, note: c.note });
    }
    REPORT.fumenAll = rows;
    saveReport("fumen-all.json", rows);
    return;
  }
  console.log("== 沙箱加载 OK（engine.js 原文函数 + bot-planner.js 原文） ==");
  console.log("默认 flags: " + JSON.stringify(A.getFlags()));
  /* 自检：空盘 + T 的 simulateAt / boardScore 不能是 NaN */
  const simEmpty = A.simulateAt(emptyBoard(), 0, 3, 20, "T");
  const bsEmpty = A.boardScore(emptyBoard(), 0, false);
  console.log("自检 simulateAt=" + (simEmpty ? simEmpty.score : "null") +
              " boardScore=" + (bsEmpty ? bsEmpty.score : "null"));
  if(simEmpty && !isFinite(simEmpty.score)) console.warn("  ⚠ simulateAt.score 非有限数：上下文没初始化好");

  const records = loadRecords();
  REPORT.records = { total: records.length, spinRecords: records.filter(r => r.spin).length,
                     tSpinRecords: records.filter(r => r.spin && r.type === "T").length,
                     tRecords: records.filter(r => r.type === "T").length };

  /* --time：量一次 botPlanActions 的真实耗时（决定短模拟能跑多少块） */
  if(ARGS.includes("--time")){
    const boards = [
      { name: "empty", board: emptyBoard() },
      { name: "record#5", board: recordBoard(records.find(r => r.spin) || { board: [] }) }
    ];
    for(const b of boards){
      const st = makeState(b.board, "T", {});
      const t0 = Date.now();
      let plan = null;
      try{ plan = A.planRoot(st); }catch(e){ console.log("err " + e.message); }
      const dt = Date.now() - t0;
      console.log("  planRoot(" + b.name + ") = " + dt + "ms plan=" + JSON.stringify(plan && plan.slice(0, 8)));
    }
    return;
  }

  console.log("\n=== 审计 1：T-Spin 几何靶子 ===");
  const geo = auditGeometry();
  for(const g of geo){
    console.log("-- " + g.name + "  (" + g.desc + ")");
    for(const mode of ["inplace", "kick", "kickBfs"]){
      const m = g[mode];
      console.log("   [" + mode.padEnd(7) + "] err=" + (m.ctxErr || "-") +
        "  opts=" + m.optCount + " withPlan=" + m.planCount + " (direct=" + m.direct + ",two=" + m.twoStep + ")" +
        " best=" + m.best + " atkHist=" + JSON.stringify(m.atkHist));
      if(m.find1) console.log("             find(1)=" + JSON.stringify(m.find1) +
        " → exec spin=" + (m.find1exec ? m.find1exec.spin + " lines=" + m.find1exec.lines + " last=" + m.find1exec.lastApplied : "-"));
      if(m.find4) console.log("             find(4)=" + JSON.stringify(m.find4) +
        " → exec spin=" + (m.find4exec ? m.find4exec.spin + " lines=" + m.find4exec.lines : "-"));
    }
  }
  REPORT.geometry = geo;
  if(MODE_GEO){ saveReport("geo.json", REPORT); return; }

  if(ONLY_CASE >= 0){
    const one = records.map((r, i) => ({ r, i })).filter(o => o.i === ONLY_CASE);
    const detail = auditRealRecords(one.map(o => o.r).map((r, k) => Object.assign({}, r, { __idx: one[k].i })));
    console.log(JSON.stringify(detail, null, 2));
    return;
  }

  console.log("\n=== 审计 2：28 条真实 T-Spin 记录（botTSpinOptions 命中率） ===");
  const real = auditRealRecords(records);
  console.log("记录总数 " + records.length + "，T-Spin 记录 " + REPORT.records.tSpinRecords);
  const tbl = {};
  for(const [k, v] of Object.entries(real.summary)) tbl[k] = {
    total: v.total, hitTarget: v.hitTarget, hitTargetAtk4: v.hitTargetAtk4,
    find1: v.find1, find1Spin: v.find1Spin, find1NoSpin: v.find1NoSpin,
    find4: v.find4, find4Spin: v.find4Spin, find4NoSpin: v.find4NoSpin,
    candExecSpin: v.candExec.spin, candExecNoSpin: v.candExec.noSpin,
    miniMis: v.candExec.miniMismatch, atkMis: v.candExec.atkMismatch
  };
  console.table(tbl);
  REPORT.real = real;

  if(MODE_FIX){
    console.log("\n=== 审计 2b：修复候选 A/B（28 条真实 T-Spin，根层实际执行结果） ===");
    const fix = auditFixVariants(records);
    console.table(fix.map(r => ({ variant: r.id, spins: r.spins, matches: r.matches,
      singleOrMini: r.singleOrMini, holds: r.holds, falsePositive: r.falsePositive, errs: r.errs })));
    for(const r of fix){
      const missed = r.cases.filter(c => !c.spin).map(c => c.idx);
      const ms = r.planMs.slice().sort((a, b) => a - b);
      const med = ms.length ? ms[Math.floor(ms.length / 2)] : 0;
      console.log("  " + r.id.padEnd(34) + " 未打出: " + JSON.stringify(missed) +
                  "  规划中位=" + med.toFixed(0) + "ms  (" + r.note + ")");
      r.planMedianMs = +med.toFixed(1);
      delete r.planMs;   /* fix.json 里不留原始数组 */
    }
    REPORT.fix = fix;
    saveReport("fix.json", fix);
  }
  if(MODE_POTENTIAL){
    console.log("\n=== 审计 2c：评估层 vs 执行层不一致（botTSpinPotential vs botTSpinOptions） ===");
    const pot = auditPotential(records);
    const bad = pot.rows.filter(r => r.potential >= 4 && r.inplaceCands === 0);
    console.log("  28 条真实 TSD/TST 盘面里：botTSpinPotential>=4 但 INPLACE 执行器 0 个候选 = " +
                bad.length + "/" + pot.rows.length);
    console.log("  几何靶子 potential: " + JSON.stringify(pot.geo));
    console.log("  明细（前 10）: " + JSON.stringify(pot.rows.slice(0, 10)));
    REPORT.potential = pot;
  }

  if(ARGS.includes("--verify") || MODE_ONLY_VERIFY || !MODE_QUICK){
    console.log("\n=== 审计 2f：练习模式 T-Spin 校验器探针（practice-ts-verify.js）离线验证 ===");
    console.log("  当前 build 的真实 flags: " + JSON.stringify(LIVE_FLAGS));
    setFlags(LIVE_FLAGS);
    const loaded = loadProbeIntoSandbox();
    if(loaded.err){
      console.log("  ⚠ 探针没加载：" + loaded.err);
    }else{
      const pv = auditProbeVerify(records, loaded, LIVE_FLAGS);
      const live = auditLive(records, LIVE_FLAGS);
      REPORT.probe = pv;
      REPORT.live = live;
      const st = pv.selfTest && pv.selfTest.results ? pv.selfTest.results : null;
      if(st){
        console.log("  探针自检 userTSD: shape=" + st.userTSD.judge.shapeFound + " route=" + st.userTSD.judge.routeFound +
                    " exact=" + st.userTSD.judge.exactTarget + " → 真人打 T-Spin 时提示: " + st.userTSD.asHumanSpin.code +
                    "；真人普通落子时提示: " + st.userTSD.asHumanNoSpin.code);
        console.log("  探针自检 flat  : shape=" + st.flat.judge.shapeFound + " → 普通落子提示: " + st.flat.asHumanNoSpin.code);
        if(st.btCannon){
          console.log("  探针自检 BT炮 : shape=" + st.btCannon.judge.shapeFound +
                      " exact=" + st.btCannon.judge.exactTarget + " via=" + st.btCannon.judge.exactVia +
                      " → 真人打该 T-Spin 时提示: " + st.btCannon.asHumanSpin.code);
        }
        if(st.policy){
          console.log("  探针自检 攻击表: MiniSingle 无B2B=" + st.policy.miniSingleNoB2B +
                      " 有B2B=" + st.policy.miniSingleWithB2B +
                      " 有B2B+Combo=" + st.policy.miniSingleWithB2BCombo +
                      " TSD+有B2B=" + st.policy.tsdWithB2B +
                      " 0攻击忽略码=" + st.policy.zeroAtkIgnored);
        }
      }
      for(const c of pv.configs){
        console.log("  [" + c.label.padEnd(20) + "] 28 条真人 T-Spin → bot_ok=" + c.bot_ok +
                    " 漏检(形状)=" + c.bot_miss_shape + " 漏检(路线)=" + c.bot_miss_route +
                    " 漏检(落点)=" + c.bot_miss_target + " 0攻击忽略=" + c.bot_ignore_zero_atk +
                    " 异常=" + c.error);
        console.log("                        非 T-Spin 的 T 记录里 BOT 提示「可做 TSD/TST 你没做」= " +
                    c.plainT_hint.bot_can_human_not + "/" + c.plainT_hint.total +
                    "；反例盘面(假装打 T-Spin) → " +
                    c.negative.map(n => n.name + ":" + n.code).join(", "));
      }
      console.log("  当前 build 根层实测：28 条真人 T-Spin 打成 spin=" + live.spins + "/" + live.total +
                  "，落点一致=" + live.matches + "，hold=" + live.holds +
                  "，规划中位=" + live.planMedianMs + "ms");
      saveReport("verify.json", pv);
      saveReport("live.json", live);
      if(MODE_ONLY_VERIFY) return;
    }
  }
  setFlags(FLAGS_CURRENT);

  if(MODE_SCAN){
    console.log("\n=== 审计 2d：全量真实盘面扫描（bot 给了 plan 的候选 vs engine 判定） ===");
    const scans = [];
    /* 上下文（botWellCol / botProtectWell / botSpawnProbe …）先按盘面算一次，三种 flags 复用 */
    const prepared = records.map(r => {
      try{ prepareContext(makeState(recordBoard(r), "T", {}), FLAGS_CURRENT); return true; }catch(e){ return false; }
    });
    for(const cfg of [{ label: "current", flags: FLAGS_CURRENT }, { label: "kick", flags: FLAGS_KICK },
                      { label: "kickBfs", flags: FLAGS_KICK_BFS }]){
      const s = auditScan(records, cfg.flags, cfg.label, prepared);
      scans.push(s);
      console.log("  [" + cfg.label.padEnd(8) + "] 盘面=" + s.boards + " 有候选盘面=" + s.boardsWithCands +
        " 候选=" + s.cands + " 有plan=" + s.candsWithPlan +
        " exec判spin=" + s.execSpin + " exec无spin=" + s.execNoSpin +
        " atk4的plan=" + s.atk4Plans + "(真spin " + s.atk4Spin + " / 假 " + s.atk4NoSpin + ")" +
        " 有有效atk4盘面=" + s.boardsWithAtk4Valid +
        " mini不一致=" + s.miniMismatch + " atk不一致=" + s.atkMismatch +
        " | 守卫通过=" + s.guardPass + " 拦住=" + s.guardFail + " 守卫vsEngine不一致=" + s.guardMismatch +
        " 守卫mini不一致=" + s.guardMiniMismatch +
        " | atk4守卫通过=" + s.guardAtk4Pass + " / 被拦=" + s.guardAtk4Pruned +
        " 末尾非旋转=" + s.notEnd2Rotate);
    }
    REPORT.scan = scans;
    saveReport("scan.json", scans);
  }
  if(MODE_PERF){
    console.log("\n=== 审计 2e：规划预算（botTSpinOptions 候选数 / 耗时，开踢墙前后） ===");
    const perf = auditPerf(records, 4);
    console.log("  样本盘面=" + perf.sample);
    for(const mode of ["current", "kick", "kickBfs"]){
      console.log("  [" + mode.padEnd(8) + "] 平均候选=" + perf[mode].avgCands +
                  " 平均耗时=" + perf[mode].avgMs + "ms  find(4)平均=" + perf[mode].avgFindMs + "ms");
    }
    REPORT.perf = perf;
    saveReport("perf.json", perf);
  }

  if(MODE_ROOT){
    console.log("\n=== 审计 3：根层决策 botPlanActions（false negative / false positive） ===");
    const root = auditRoot(records, "spin");
    console.table(Object.fromEntries(Object.entries(root.summary).map(([k, v]) => [k, v])));
    REPORT.root = root;
    /* 假阳性深挖：所有 232 条记录里 type=T 的，current/kick 两种 flag 下
       「计划倒数第二步是旋转但 engine 判不出 spin」的案例 */
    console.log("\n=== 审计 4：全量 T 记录上的执行一致性（假阳性扫描） ===");
    const allT = auditRoot(records, "allT");
    REPORT.allT = allT;
    console.table(Object.fromEntries(Object.entries(allT.summary).map(([k, v]) => [k, v])));
    const fpCases = [];
    for(const p of allT.per){
      for(const mode of ["current", "kick"]){
        const m = p[mode];
        if(!m || !m.plan) continue;
        if(m.plan[m.plan.length - 2] !== "cw" && m.plan[m.plan.length - 2] !== "ccw") continue;
        if(m.execSpin) continue;
        fpCases.push({ idx: p.idx, mode, plan: m.plan, end: m.end, lastApplied: m.lastApplied,
                       lastTS: m.lastTS, lines: m.execLines });
      }
    }
    console.log("假阳性候选（计划末尾是旋转但 engine 判不出 spin）: " + fpCases.length);
    if(fpCases.length) console.log(JSON.stringify(fpCases.slice(0, 12), null, 2));
    REPORT.falsePositives = fpCases;
    /* 假阴性清单：真实 T-Spin 记录在当前 flags 下根层没有打出 spin 的 */
    const fn = root.per.filter(p => p.current && !p.current.execSpin)
      .map(p => ({ idx: p.idx, want: p.want, plan: p.current.plan, end: p.current.end,
                   lastTS: p.current.lastTS, maxAtk4: (real.per.find(q => q.idx === p.idx) || {}) }));
    REPORT.falseNegatives = fn.map(p => ({ idx: p.idx, want: p.want, plan: p.plan, end: p.end, lastTS: p.lastTS }));
    console.log("当前 flags 下真实的 28 个 T-Spin 里根层没打成的: " + fn.length + "/" + root.per.length);
  }

  /* ===== 审计 5：实验室式短模拟（A/B：INPLACE_ONLY=1 vs 0） ===== */
  if(ARGS.includes("--sim")){
    const i = ARGS.indexOf("--sim");
    const pieces = Math.max(10, parseInt(ARGS[i + 1] || "60", 10) || 60);
    const seeds = (ARGS.includes("--seed") ? String(ARGS[ARGS.indexOf("--seed") + 1]).split(",") : ["1234"])
      .map(s => parseInt(s, 10)).filter(v => isFinite(v));
    console.log("\n=== 审计 5：实验室式短模拟（0G，逐动作执行，engine 原文判定） ===");
    const runs = [];
    for(const cfg of [{ mode: "current", flags: FLAGS_CURRENT }, { mode: "kick", flags: FLAGS_KICK },
                      { mode: "kickBfs", flags: FLAGS_KICK_BFS }]){
      for(const seed of seeds){
        setFlags(cfg.flags);
        const st = runSim({ pieces, seed });
        const row = { mode: cfg.mode, seed, pieces: st.pieces, lines: st.lines, tPieces: st.tPieces,
                      tSpinPlans: st.tSpinPlans, tSpinExec: st.tSpinExec,
                      tSpinAttemptNoSpin: st.tSpinAttemptNoSpin,
                      whiteSpinPlans: st.whiteSpinPlans, whiteSpinNoSpin: st.whiteSpinNoSpin,
                      holds: st.holds, holdTS: st.holdTS, holdTSMiss: st.holdTSMiss,
                      avgPlanMs: +st.avgPlanMs.toFixed(1), maxPlanMs: st.maxPlanMs, errCount: st.errCount };
        runs.push(row);
        console.log("  " + cfg.mode.padEnd(8) + " seed=" + seed + " 块=" + st.pieces + "/" + st.lines +
          " 行 T块=" + st.tPieces + " 想转=" + st.tSpinPlans + " engine判spin=" + st.tSpinExec +
          " 想转却没判=" + st.tSpinAttemptNoSpin + " 白转(≥2旋转无spin)=" + st.whiteSpinNoSpin +
          " hold=" + st.holds + "(为TS=" + st.holdTS + " 落空=" + st.holdTSMiss + ")" +
          " 规划均值=" + st.avgPlanMs.toFixed(1) + "ms");
        if(MODE_VERBOSE_SIM) console.log(JSON.stringify(st.events.filter(e => e.type === "T"), null, 1));
      }
    }
    REPORT.sim = runs;
    saveReport("sim.json", runs);
  }

  saveReport("report.json", REPORT);
}
function saveReport(name, data){
  const fn = TAG ? name.replace(/\.json$/, "." + TAG + ".json") : name;
  const p = path.join(OUTDIR, fn);
  fs.writeFileSync(p, JSON.stringify(data, null, 2), "utf8");
  console.log("→ " + p);
}
try{ main(); }catch(e){
  console.error("[FAIL] " + (e && e.stack || e));
  process.exit(1);
}
