/* Node 端 BOT 规划器冒烟 / 对局模拟器（不需要浏览器）
   ------------------------------------------------------------
   用途：改完 src/shared/bot/ 模块后先在这里跑一遍，
   能在 1 秒内抓到语法错误、TDZ（Cannot access 'x' before initialization）、
   ReferenceError（Worker 判死的真凶）以及"某块直接顶死"这类明显回归。

   做法：把 engine.js 里规划器依赖的纯计算函数切出来 + src/shared/bot/ 模块拼接拼起来，
   在 vm 里 eval，然后自己跑一个「硬降 → 锁定 → 消行 → 出下一块」的最小对局循环。
   ★ 这是简化版对局（不含垃圾行 / Hold 会重置 canHold 之外的细节），
     真正的实机验证仍然要用 _debug/cdp.js 跑实验室页。

   用法：node tools/sim/planner-sim.mjs [块数] [种子]
*/
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { loadBotBundle } from "../lib/bot-bundle.mjs";

let fnstat = null;   // PROFILE_FNS=1 时的函数级计时表

const ROOT = path.resolve(import.meta.dirname, "..", "..");
const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const PLAN = loadBotBundle().source;   /* src/shared/bot/ 模块按 manifest 拼接 */

/* ---------- 从 engine.js 里按名字切出顶层声明 ---------- */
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
  const body = matchBlock(src, b);
  return src.slice(k, b) + body;
}
function grabDecl(src, decl){
  const re = new RegExp("^(?:const|var|let) " + decl + "\\s*=", "m");
  const m = re.exec(src);
  if(!m) throw new Error("decl not found: " + decl);
  const start = m.index;
  const eq = src.indexOf("=", start);
  let i = eq + 1;
  /* 扫到顶层的分号 */
  let depth = 0, inStr = null, inTpl = false, inLineC = false, inBlockC = false;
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
                "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "BOT_GENE_DEFAULT"]) parts.push(grabDecl(ENG, d));
parts.push("const tune={ srsPlus:true };");
for(const f of ["rotateMatrix", "kickTable", "occupied", "sfxComboAttack", "attackLines", "atkTotal", "stackHeight"])
  parts.push(grabFn(ENG, f));
parts.push(grabDecl(ENG, "SHAPES"));
/* SHAPES 在 engine.js 里是「声明 + for 循环填充」，grabDecl 只拿到 `const SHAPES = {};`
   再往下那几行填充代码要一起拿 */
{
  const k = ENG.indexOf("const SHAPES = {};");
  const end = ENG.indexOf("function occupied(", k);
  const tail = ENG.slice(k, end);
  parts[parts.length - 1] = tail;       // 用整段（声明 + 填充）替换掉
}

/* ---------- 组装沙箱源码 ---------- */
const driver = `
var window = {};
var versusMode = function(){ return true; };
var vsStats = { P:{ clear:[0,0,0,0,0] }, B:{ clear:[0,0,0,0,0] } };
var pieces = 0, lines = 0, b2b = false, combo = 0;
var botAtk = [];
var botGene = BOT_GENE_DEFAULT;
globalThis.__api = {
  plan: function(state){ return botPlanActions(state); },
  cells: BOT_CELLS,
  setPieces: function(v){ pieces = v; },
  setLines: function(v){ lines = v; },
  lookahead: botNextValue,
  iOnlyDepth: botIOnlyDepthOf,
  adjust: botLookaheadAdjust
};
`;

const src = parts.join("\n") + "\n" + PLAN + "\n" + driver;
let api;
try{
  const ctx = vm.createContext({ console, performance, Date, Math, JSON, Array, Object, String, Number, Boolean, Error, isFinite, parseInt, parseFloat, globalThis: null });
  ctx.globalThis = ctx;
  vm.runInContext(src, ctx, { filename: "bot-sandbox.js" });
  /* 统计「每块规划算了多少个落点（节点）」：和 MisaMino / Cold Clear 的节点预算做对比用 */
  const origSim = ctx.botSimulate;
  ctx.__nodes = 0;
  ctx.botSimulate = function(){
    ctx.__nodes++;
    return origSim.apply(null, arguments);
  };
  api = ctx.__api;
  api.nodes = function(v){ if(v === 0) ctx.__nodes = 0; return ctx.__nodes; };
  if(process.env.PROFILE_FNS === "1"){
    ctx.__fnstat = {};
    fnstat = ctx.__fnstat;
    for(const fn of ["botBoardScore","botSimulate","botHoleBadCount","botIQuadPotential","botTSpinPotential","botCandidates","botReachSet","botHoleState","botDropY","botSpawnRoom","botLearnScore","botFlexScore","botTLinesAt","botTypeCleanCount","botSurfaceRows"]){
      const orig = ctx[fn];
      if(typeof orig !== "function") continue;
      ctx.__fnstat[fn] = { n: 0, ms: 0 };
      ctx[fn] = function(){
        const t = performance.now();
        const r = orig.apply(null, arguments);
        const st = ctx.__fnstat[fn];
        st.n++; st.ms += performance.now() - t;
        return r;
      };
    }
  }
  if(process.env.PLAN_SET){
    for(const kv of process.env.PLAN_SET.split(";")){
      if(!kv.trim()) continue;
      try{ vm.runInContext(kv.trim() + ";", ctx); }catch(e){ console.error("[PLAN_SET] " + kv + " → " + e.message); }
    }
    console.error("[PLAN_SET] " + process.env.PLAN_SET);
  }
}catch(e){
  console.error("[FAIL] 规划器加载失败（语法 / 顶层 TDZ / 缺依赖）：");
  console.error(String(e && e.stack || e).split("\n").slice(0, 12).join("\n"));
  process.exit(1);
}

/* ---------- 最小对局循环 ---------- */
const TOT = 40, COLS = 10, BUF = 20;
function emptyBoard(){ return Array.from({length: TOT}, () => new Array(COLS).fill(false)); }
function cloneBoard(b){ return b.map(r => r.slice()); }
function makeBag(rnd){
  const t = ["I","J","L","O","S","T","Z"];
  for(let i=t.length-1;i>0;i--){ const j = Math.floor(rnd()*(i+1)); const tmp=t[i]; t[i]=t[j]; t[j]=tmp; }
  return t;
}
function rng(seed){
  let s = (seed >>> 0) || 1;
  return function(){ s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}

const PIECES = parseInt(process.argv[2] || "300", 10);
const SEED = parseInt(process.argv[3] || "1234567", 10);
const rnd = rng(SEED);

let queue = [];
function nextType(){ if(!queue.length) queue = makeBag(rnd); return queue.shift(); }
let board = emptyBoard();
let type = nextType();
let next = [nextType(), nextType(), nextType()];
let hold = null, canHold = true;
let pieceCount = 0, quadCount = 0, lineCount = 0, ordinaryClears = 0, errCount = 0;
const firstHole = [];
let planMs = [], planMax = 0;
let nodeMs = [];
let lastState = null;

function applyAction(st, act){
  /* st = { type, rot, x, y } */
  if(act === "left") st.x--;
  else if(act === "right") st.x++;
  else if(act === "cw") st.rot = (st.rot+1) & 3;
  else if(act === "ccw") st.rot = (st.rot+3) & 3;
  else if(act === "flip") st.rot = (st.rot+2) & 3;
}

function lockCells(st){
  const out = [];
  for(const c of api.cells[st.type][st.rot]) out.push([st.x + c[0], st.y + c[1]]);
  return out;
}
function dropTo(board, st){
  let y = st.y;
  for(;;){
    const ny = y + 1;
    let ok = true;
    for(const c of api.cells[st.type][st.rot]){
      const r = ny + c[1], cc = st.x + c[0];
      if(r >= TOT || cc < 0 || cc >= COLS || board[r][cc]){ ok = false; break; }
    }
    if(!ok) break;
    y = ny;
  }
  return y;
}

for(let step=0; step<PIECES; step++){
  const st = { type, rot: 0, x: type === "O" ? 4 : 3, y: BUF };
  const state = {
    board: cloneBoard(board), cur: st, next: next.slice(), hold: hold,
    canHold: canHold, __side: "A", b2b: false, combo: 0,
    garbageWaves: [], quads: quadCount, quadsOpp: 0
  };
  api.setPieces(pieceCount);
  api.nodes(0);
  const t0 = performance.now();
  let plan = null, err = null;
  lastState = state;
  try{ plan = api.plan(state); }catch(e){ err = String(e && e.stack || e).split("\n").slice(0,4).join(" | "); }
  const dt = performance.now() - t0;
  nodeMs.push({ n: api.nodes(), ms: dt });
  planMs.push(dt); if(dt > planMax) planMax = dt;
  if(err){
    errCount++;
    if(errCount <= 3) console.log("[ERR] 第 " + pieceCount + " 块 " + type + "：" + err);
    plan = ["hard"];
  }

  let usedHold = false;
  const acts = (plan || ["hard"]).slice();
  for(let ai=0; ai<acts.length; ai++){
    const a = acts[ai];
    if(a === "hold"){
      if(!canHold){ continue; }
      const h = hold; hold = st.type; if(h === null){ st.type = next.shift(); next.push(nextType()); } else st.type = h;
      st.rot = 0; st.x = st.type === "O" ? 4 : 3; st.y = BUF;
      canHold = false; usedHold = true;
      continue;
    }
    if(a === "hard" || a === "" || a == null) continue;
    applyAction(st, a);
  }
  st.y = dropTo(board, st);
  const cells = lockCells(st);
  let oob = false;
  for(const [c, r] of cells){
    if(c < 0 || c >= COLS || r >= TOT){ oob = true; break; }
    if(board[r][c]){ oob = true; break; }
  }
  if(oob){
    console.log("[TOPDIE] 第 " + pieceCount + " 块 " + type + " 落子非法，plan=" + JSON.stringify(plan));
    break;
  }
  for(const [c, r] of cells) board[r][c] = type;

  let cleared = 0;
  for(let r = TOT-1; r >= 0; r--){
    let full = true;
    for(let c=0;c<COLS;c++) if(!board[r][c]){ full = false; break; }
    if(full){
      board.splice(r, 1); board.unshift(new Array(COLS).fill(false));
      cleared++; r++;
    }
  }
  pieceCount++;
  if(cleared === 4) quadCount++;
  else if(cleared > 0) ordinaryClears++;
  lineCount += cleared;

  if(!usedHold) canHold = true;
  type = next.shift(); next.push(nextType());

  /* 洞检测（只在井外） */
  const dump = process.env.DUMP === "1";
  if(dump && pieceCount > 0){
    const rows = [];
    for(let r=BUF;r<TOT;r++){
      let s = "";
      for(let c=0;c<COLS;c++) s += board[r][c] ? "#" : ".";
      if(s.indexOf("#") >= 0) rows.push(String(r).padStart(2) + " " + s);
    }
    console.log("[第 " + pieceCount + " 块 " + type + " 之后] plan=" + JSON.stringify(plan) + "\n" + rows.join("\n"));
  }
  for(let c=0;c<COLS;c++){
    let seen = false;
    for(let r=0;r<TOT;r++){
      if(board[r][c]) seen = true;
      else if(seen){
        if(!firstHole.length) firstHole.push({ piece: pieceCount, col: c, row: r });
        break;
      }
    }
  }
  if(firstHole.length) break;
}

planMs.sort((a,b)=>a-b);
/* BENCH=1：拿最后一手的局面反复重规划，得到稳定的「每节点微秒」估算 */
if(process.env.BENCH === "1" && lastState){
  const N = parseInt(process.env.BENCH_N || "30", 10);
  let tt = 0, nn = 0;
  for(let k = 0; k < N; k++){
    api.setPieces(pieceCount);
    api.nodes(0);
    const tb = performance.now();
    try{ api.plan(lastState); }catch(e){}
    tt += performance.now() - tb;
    nn += api.nodes();
  }
  const ms = tt / N, nodes = nn / N;
  console.log("BENCH 每块 " + ms.toFixed(2) + "ms · 节点 " + nodes.toFixed(0) +
              " · 每节点 " + (nn ? (tt * 1000 / nn).toFixed(2) : "0") + "µs");
  if(fnstat){
    console.log("---- 函数级（含嵌套，总耗时含采样开销）----");
    Object.entries(fnstat).sort((a,b)=>b[1].ms-a[1].ms).forEach(function(e){
      const k = e[0], v = e[1];
      console.log("  " + k.padEnd(20) + " 调用 " + String(v.n).padStart(7) + " 次 · " +
                  v.ms.toFixed(0) + "ms · 每次 " + (v.n ? (v.ms*1000/v.n).toFixed(2) : "0") + "µs");
    });
  }
}
const p50 = planMs[Math.floor(planMs.length*0.5)] || 0;
const p95 = planMs[Math.floor(planMs.length*0.95)] || 0;
console.log("---- 结果（种子 " + SEED + "，目标 " + PIECES + " 块）----");
console.log("落子 " + pieceCount + " 块 · 四消 " + quadCount + " · 普通消行 " + ordinaryClears +
            " · 总消行 " + lineCount + " · 规划异常 " + errCount);
console.log("规划耗时 p50 " + p50.toFixed(1) + "ms · p95 " + p95.toFixed(1) + "ms · max " + planMax.toFixed(1) + "ms");
/* 节点吞吐：每块规划算多少个落点、每节点多少微秒 —— 和 MisaMino / Cold Clear 的节点预算对比用 */
if(nodeMs.length){
  const ns = nodeMs.map(v => v.n).sort((a,b)=>a-b);
  const totN = nodeMs.reduce((s,v)=>s+v.n, 0);
  const totMs = nodeMs.reduce((s,v)=>s+v.ms, 0);
  const perNode = totN ? (totMs * 1000 / totN) : 0;
  console.log("每块节点数 p50 " + ns[Math.floor(ns.length/2)] + " · p95 " + ns[Math.floor(ns.length*0.95)] +
              " · 合计 " + totN + " 个 | 每节点 " + perNode.toFixed(2) + "µs | 吞吐 " +
              (totN / (totMs/1000) / 1000).toFixed(0) + "k 节点/秒");
}

if(firstHole.length) console.log("首次出洞：第 " + firstHole[0].piece + " 块后，列 " + firstHole[0].col + " 行 " + firstHole[0].row);
else console.log("无洞（跑完 " + pieceCount + " 块）");
process.exit(errCount === 0 && !firstHole.length ? 0 : (errCount ? 2 : 1));
