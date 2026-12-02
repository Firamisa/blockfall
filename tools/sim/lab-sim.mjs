/* 离线快速对局模拟器（复刻「AI对打实验室」页 AI-A · 单人 · 无垃圾 · 0G · 单步同步 对局）
   ============================================================================
   用途：把「6 个种子 × 2 分钟 headless Chrome」的回归压成秒级 Node 运行；
        改完 src/shared/bot/ 模块 / 相关开关后先在这里跑，再决定要不要上 Chrome。
   验收：同 seed 的 pieces / quads / ordinary / firstHole 要和
        _debug/run-step.ps1 -Cases "#maxd=3" -Seeds 1..6 -Pieces 200 的基线一致。

   做法：
     1) 规划器：vm 沙箱 = engine.js 切出的纯计算依赖 + src/shared/bot/ 模块拼接
        （环境与页面 Worker 的 botBuildWorkerSource 同款，见 tools/sim/sandbox.mjs）。
     2) 方块序列：engine.js 同款 xorshift32（seed>>>0）→ 每袋 Fisher-Yates 洗
        TYPES=[I,J,L,O,S,T,Z] → bag.pop()（与 refill/takeType 一致）。seed 1 第一袋 = IZOTJSL。
     3) 几何 / 操作：SHAPES 用 BASE_MATRIX + rotateMatrix 生成（直接取沙箱里的 SHAPES），
        occupied / fits / tryMove / tryRotate（kickTable 第一个放得下）/ hold / hardDrop /
        锁定消行 / SPAWN_UP 生成抬升 / Clutch 抬升 —— 逐条复刻 engine.js。
     4) 每块流程：复刻 script-5.js tick 的 sync 分支 + LAB_A.plan 的基因调整
        （genes.A 的 atk+0.6 / tspin=3），规划前后对称传/读 well/goal/...；
        旋转失败守卫、计划用完的「每块一次紧急重规划」也照做。
     5) AI-A 的基因：页面 beginGenes() = botGeneNoise(BOT_GENE_DEFAULT, 0.30)，
        随机数来自 _debug/probe/seed.js 覆盖的 splitmix Math.random；
        它之前 BotField.reset() 洗 B 侧那一袋用掉 6 次 —— 默认 offset=6。
     6) 失败判定：复刻 autostep 探针（洞 / 普通消行，>30 块后才收；T-Spin 覆盖豁免）。

   用法：
     node tools/sim/lab-sim.mjs                                  # 默认 seeds 1..6, n=200
     node tools/sim/lab-sim.mjs --seeds=1,2,3 --n=200
     node tools/sim/lab-sim.mjs --json                           # 机器可读
     node tools/sim/lab-sim.mjs --trace --seeds=2                # 逐块 trace
     node tools/sim/lab-sim.mjs --planner=_debug/lab-sim/planner-old.js   # A/B：换规划器文件
     node tools/sim/lab-sim.mjs --planner=page                    # 用 HTML 内联的规划器（= 上次 build 进页面的版本）
     node tools/sim/lab-sim.mjs --planner=cc                      # 右侧对手换成 Cold Clear wasm（= 实验室页面「对手 AI: Cold Clear」的同一套转换；A/B 用）
     node tools/sim/lab-sim.mjs --planner=cc --cc-min-nodes=5000  # Cold Clear 强度（默认 2000 ≈ 3.8ms/块）
     node tools/sim/lab-sim.mjs --save-planner=tools/sim/.out/p.js # 把本次加载的规划器原文存快照，便于复现
     node tools/sim/lab-sim.mjs --set "BOT_TS_WAIVE_A=1;BOT_NO_ORD_HARD=0" # A/B：改规划器开关
     node tools/sim/lab-sim.mjs --no-ts-exempt                    # 关掉 T-Spin 覆盖豁免
     node tools/sim/lab-sim.mjs --hole-well=first|current|none    # 洞统计排除哪一列
     node tools/sim/lab-sim.mjs --gene=default                    # 用默认基因（不做 ±30% 噪声）
     node tools/sim/lab-sim.mjs --gene-offset=6 --gene-sigma=0.30

  脚本对手压力（--vs-opp，只影响 lab-sim；默认不开启，行为与之前完全一致）：
     node tools/sim/lab-sim.mjs --vs-opp=rate:8 --bf-survive       # 每 100 块发 8 行（2 波 × 4 行）
     node tools/sim/lab-sim.mjs --vs-opp=rate:12,bias:3 --bf-survive  # 固定缺口列 3（同列连续垃圾）
     node tools/sim/lab-sim.mjs --vs-opp=burst:4:15 --bf-survive   # 每 15 块爆发 4 行（模拟四消/B2B 爆发）
     node tools/sim/lab-sim.mjs --vs-opp=rate:8,cancel --bf-survive  # 队列语义：消行攻击可抵消待受波
     node tools/sim/lab-sim.mjs --vs-opp-selftest                  # 垃圾行抬升 / 统计一致性自检
   语义：垃圾波进入 spawn() 前逐波抬起（engine playerTakeGarbage 同款：一波一行数、整行 9 实心 +
         1 缺口、缺口列默认随机）；direct（默认）= 对手到点即落，不对消行攻击做抵消；
         cancel = engine 对战队列语义（攻击先抵消待受波，没消行就吃下最老一波）。

   退出码：0 = 全部与基线一致；1 = 有差异；2 = 规划异常/加载失败。
*/
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { makeBotSandbox, ROOT, PLAN_PATH, loadPlannerSource } from "./sandbox.mjs";

/* ------------------------------------------------------------------ 参数 */
function usage() {
  const src = fs.readFileSync(new URL(import.meta.url), "utf8");
  console.log(src.split("*/")[0].replace(/^\/\*/, "").replace(/\s+$/, ""));
}
function parseArgs(argv) {
  const o = {
    seeds: [1, 2, 3, 4, 5, 6], n: 200, json: false, trace: false,
    planner: "", sets: [], geneOffset: 6, geneSigma: 0.30, geneMode: "noise",
    tsExempt: true, holeWell: "first", baseline: true, maxPlanMs: 0, out: "",
    debugSpawn: false, savePlanner: "", probePlan: "", engine: "",
    garbage: 0, garbageEvery: 0, backfire: false, nuke: false, bfCap: 16, labGene: "on", wellForce: -1,
    bfSurvive: false, vsOppRaw: "", vsOpp: null, vsOppSelftest: false,
    ccMinNodes: 2000,
  };
  const argvList = argv.slice(2);
  for (let i = 0; i < argvList.length; i++) {
    const a = argvList[i];
    let m;
    if ((m = /^--seeds=(.+)$/.exec(a))) {
      const list = [];
      for (const part of m[1].split(",")) {
        const r = /^(\d+)-(\d+)$/.exec(part.trim());
        if (r) { const lo = parseInt(r[1], 10), hi = parseInt(r[2], 10); for (let s = lo; s <= hi; s++) list.push(s); }
        else { const v = parseInt(part, 10); if (Number.isFinite(v)) list.push(v); }
      }
      o.seeds = list;
    }
    else if ((m = /^--n=(\d+)$/.exec(a))) o.n = parseInt(m[1], 10);
    else if (a === "--json") o.json = true;
    else if (a === "--trace") o.trace = true;
    else if (a === "--no-baseline") o.baseline = false;
    else if ((m = /^--planner=(.+)$/.exec(a))) o.planner = m[1];
    else if ((m = /^--cc-min-nodes=(\d+)$/.exec(a))) o.ccMinNodes = parseInt(m[1], 10);
    else if ((m = /^--set=(.+)$/.exec(a))) { for (const kv of m[1].split(";")) if (kv.trim()) o.sets.push(kv.trim()); }
    else if (a === "--set") { const v = argvList[++i]; if (v) for (const kv of v.split(";")) if (kv.trim()) o.sets.push(kv.trim()); }
    else if ((m = /^--gene-offset=(\d+)$/.exec(a))) o.geneOffset = parseInt(m[1], 10);
    else if ((m = /^--gene-sigma=([\d.]+)$/.exec(a))) o.geneSigma = parseFloat(m[1]);
    else if ((m = /^--gene=(default|noise)$/.exec(a))) o.geneMode = m[1];
    else if (a === "--no-ts-exempt") o.tsExempt = false;
    else if ((m = /^--hole-well=(first|current|none)$/.exec(a))) o.holeWell = m[1];
    else if ((m = /^--max-plan-ms=(\d+)$/.exec(a))) o.maxPlanMs = parseInt(m[1], 10);
    else if (a === "--debug-spawn") o.debugSpawn = true;
    else if ((m = /^--engine=(.+)$/.exec(a))) o.engine = m[1];
    else if ((m = /^--probe-plan=(.+)$/.exec(a))) o.probePlan = m[1];
    else if ((m = /^--save-planner=(.+)$/.exec(a))) o.savePlanner = m[1];
    else if ((m = /^--out=(.+)$/.exec(a))) o.out = m[1];
    /* 垃圾 / 自伤工况（复刻「AI 对打」里 AI-A 真实会吃到的压力）：
       --garbage=N --garbage-every=K：每 K 块抬 N 行（对手攻击的近似，无上限）
       --nuke：Nuke（直返）——自己打出的攻击**直接**变成下一块出场前抬回自己的垃圾（页面 #nuke=1），
               上限 --bf-cap；历史 AI 基线 BF5（直返）用这个复现。
       --backfire：Backfire（正常队列语义）——攻击先进自己的待受攻击条（先抵消、剩余压回），
               0 消行才吃下最老一波 → 下一块出场前按 --bf-cap 抬起（页面 #backfire=1）。 */
    else if ((m = /^--garbage=(\d+)$/.exec(a))) o.garbage = parseInt(m[1], 10);
    else if ((m = /^--garbage-every=(\d+)$/.exec(a))) o.garbageEvery = parseInt(m[1], 10);
    else if (a === "--backfire") o.backfire = true;
    else if (a === "--nuke") o.nuke = true;
    /* Backfire 生存测试：垃圾行工况下「洞」是垃圾行自带、要靠消行清掉的，不算失败；
       只以顶死/达到块数为结局（更接近页面上真实 Backfire 的判据） */
    else if (a === "--bf-survive") o.bfSurvive = true;
    else if ((m = /^--lab-gene=(on|off)$/.exec(a))) o.labGene = m[1];
    else if ((m = /^--well=(\d+)$/.exec(a))) o.wellForce = parseInt(m[1], 10);
    else if ((m = /^--bf-cap=(\d+)$/.exec(a))) o.bfCap = parseInt(m[1], 10);
    /* 脚本对手压力（--vs-opp）：rate:N / burst:K:J / bias:COL / cancel；解析推迟到常量定义后 */
    else if ((m = /^--vs-opp=(.+)$/.exec(a))) o.vsOppRaw = m[1];
    else if (a === "--vs-opp") { const v = argvList[++i]; if (v) o.vsOppRaw = v; }
    else if (a === "--vs-opp-selftest") o.vsOppSelftest = true;
    else if (a === "--survive") o.bfSurvive = true;   /* --bf-survive 的别名：只看顶死 */
    else if (a === "--help" || a === "-h") { usage(); process.exit(0); }
    else { console.error("未知参数: " + a + "（--help 看用法）"); process.exit(2); }
  }
  return o;
}
const ARG = parseArgs(process.argv);

/* ----------------------------------------------------------------- 规划器开关
   --planner=cc：右侧对手换成 Cold Clear wasm（实验室页「对手 AI: Cold Clear」同款）。
   只加这一条分支：默认路径（未指定 --planner 或 --planner=page/文件）完全不受影响。 */
const IS_CC = ARG.planner === "cc";
if (IS_CC) ARG.baseline = false;    // CC 模式不对照内置规划器的基线（没有意义，只会全 ✗）

/* ----------------------------------------------------------------- 规划器快照
   注意：src/shared/bot/ 模块可能正被别的会话修改。**整个进程只读一次**，
   6 个种子用同一份原文，结果才是自洽的；meta 里记 sha1，方便和 run-step 对齐版本。
   --planner=page：直接用「开发版 HTML 里内联的规划器」（= 上次 build 进页面的版本，
                   也就是 run-step 基线实际跑的那一版）。
   --planner=<文件>：用指定快照（A/B、复现基线都靠它）。
   --save-planner=<文件>：把本次实际加载的规划器原文另存一份，便于事后复现。 */
const PLANNER_PATH = (ARG.planner && ARG.planner !== "page" && !IS_CC)
  ? path.resolve(ROOT, ARG.planner)
  : (ARG.planner === "page" ? "page(AI对打实验室.html)" : "src/shared/bot/ (模块拼接)");
const ENGINE_PATH = ARG.engine ? path.resolve(ROOT, ARG.engine) : path.join(ROOT, "src/shared/engine.js");
let PLANNER_SRC, PLANNER_SHA;
try {
  if (ARG.planner === "page") {
    const html = fs.readFileSync(path.join(ROOT, "AI对打实验室.html"), "utf8");
    const a = html.indexOf("/*#BOT-BEGIN*/"), b = html.indexOf("/*#BOT-END*/");
    if (a < 0 || b < a) throw new Error("HTML 里没有 BOT-BEGIN/BOT-END 标记");
    PLANNER_SRC = html.slice(a + "/*#BOT-BEGIN*/".length, b);
  } else if (ARG.planner && !IS_CC) {
    PLANNER_SRC = fs.readFileSync(PLANNER_PATH, "utf8");
  } else {
    /* 默认 = src/shared/bot/ 模块拼接（--planner=cc 的兜底规划器也用同一份） */
    PLANNER_SRC = loadPlannerSource();
  }
  PLANNER_SHA = crypto.createHash("sha1").update(PLANNER_SRC, "utf8").digest("hex").slice(0, 12);
  if (ARG.savePlanner) {
    fs.writeFileSync(path.resolve(ROOT, ARG.savePlanner), PLANNER_SRC, "utf8");
    console.error("[snapshot] 规划器原文已存到 " + ARG.savePlanner + "（sha " + PLANNER_SHA + "）");
  }
} catch (e) {
  console.error("[FAIL] 读不到规划器: " + PLANNER_PATH + " · " + e.message);
  process.exit(2);
}

/* ------------------------------------------------- Cold Clear（--planner=cc）
   只在这一条分支里加载 wasm；默认路径不会 import 任何 cc 模块（行为保持逐块一致）。 */
let CC_PLANNER = null;
if (IS_CC) {
  try {
    const { makeCcPlanner } = await import("./cc/cc-planner-node.mjs");
    CC_PLANNER = await makeCcPlanner({ minNodes: ARG.ccMinNodes });
    console.error("[cc] Cold Clear wasm 已加载（minNodes=" + CC_PLANNER.minNodes + "，转换逻辑 = 页面 cc-core.js）");
  } catch (e) {
    console.error("[FAIL] Cold Clear 初始化失败：" + String((e && e.stack) || e).split("\n").slice(0, 6).join("\n"));
    process.exit(2);
  }
}

/* ------------------------------------------------------- 基线（run-step.ps1） */
const BASELINE = {
  1: { pieces: 200, quads: 19, ordinary: 0, holes: 0 },
  2: { pieces: 140, quads: 13, ordinary: 0, holes: 1 },
  3: { pieces: 200, quads: 19, ordinary: 0, holes: 0 },
  4: { pieces: 200, quads: 19, ordinary: 0, holes: 0 },
  5: { pieces: 39, quads: 2, ordinary: 0, holes: 1 },
  6: { pieces: 200, quads: 19, ordinary: 0, holes: 0 },
};

const TOT = 40, COLS = 10, BUF = 20, SPAWN_UP = 2;
const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];

/* ------------------------------------------------------ 脚本对手（--vs-opp）
   只改 lab-sim 的调试工况：把「对手稳定输出 / 爆发」折算成垃圾波，按 engine 的
   playerTakeGarbage 语义抬起（一波一个缺口列、整行 9 实心 + 1 缺口）。
   压力口径（默认 direct）：
     · 对手到点发出的行数 = 玩家实际承受的垃圾行（相当于对手的攻击已经穿过抵消，
       属于「净落下的压力」）；玩家自己打出的攻击只记录在 atkOut，不再抵消。
     · cancel 选项 = engine 对战队列语义：攻击先把待受波抵消掉，没消行就吃下最老一波。 */
function parseVsOpp(str) {
  const o = { mode: "", rate: 0, k: 0, j: 0, bias: -1, cancel: false };
  for (const tokRaw of String(str).split(",")) {
    const tok = tokRaw.trim();
    if (!tok) continue;
    let m;
    if ((m = /^rate:(\d+)$/.exec(tok))) { o.mode = "rate"; o.rate = parseInt(m[1], 10); }
    else if ((m = /^burst:(\d+):(\d+)$/.exec(tok))) { o.mode = "burst"; o.k = parseInt(m[1], 10); o.j = parseInt(m[2], 10); }
    else if ((m = /^bias:(\d+)$/.exec(tok))) o.bias = parseInt(m[1], 10);
    else if (tok === "cancel" || tok === "cancel:1") o.cancel = true;
    else if (tok === "direct" || tok === "cancel:0") o.cancel = false;
    else throw new Error("无法解析 --vs-opp 片段: " + tok);
  }
  if (o.mode === "rate") {
    if (!(o.rate >= 0 && o.rate <= 100)) throw new Error("rate 需在 0~100 行/100 块");
  } else if (o.mode === "burst") {
    if (!(o.k >= 1 && o.k <= 20)) throw new Error("burst 的 K 需在 1~20 行");
    if (!(o.j >= 1 && o.j <= 1000)) throw new Error("burst 的 J 需在 1~1000 块");
  } else {
    throw new Error("--vs-opp 需要 rate:N 或 burst:K:J（可选 bias:COL / cancel）");
  }
  if (!(o.bias >= -1 && o.bias < COLS)) throw new Error("bias 列需在 0~" + (COLS - 1));
  return o;
}
/* 生成对手出招排期：[{ at: 第几块之后发出, rows: 本次垃圾行数 }]
   · rate:N  → 每个 100 块区间均分成 ceil(N/4) 波（每波 ≤4 行），在区间内均匀取点；
               例：rate:8 → 第 50/100 块各 4 行；rate:12 → 第 33/67/100 块各 4 行。
   · burst:K:J → 每 J 块爆发一波 K 行。 */
function buildOppSchedule(opp, n) {
  const out = [];
  if (opp.mode === "rate") {
    if (opp.rate <= 0) return out;
    const k = Math.ceil(opp.rate / 4);
    const base = Math.floor(opp.rate / k), rem = opp.rate - base * k;
    const sizes = [];
    for (let i = 0; i < k; i++) sizes.push(base + (i < rem ? 1 : 0));
    for (let block = 0; block * 100 < n; block++) {
      for (let i = 0; i < k; i++) {
        const at = block * 100 + Math.round((100 * (i + 1)) / k);
        if (at > n) continue;
        out.push({ at, rows: sizes[i] });
      }
    }
  } else if (opp.mode === "burst") {
    for (let at = opp.j; at <= n; at += opp.j) out.push({ at, rows: opp.k });
  }
  out.sort((a, b) => a.at - b.at);
  return out;
}
/* 解析/校验 --vs-opp（依赖上面的 COLS）：出错直接退出，不影响默认路径 */
function parseVsOppOrDie(raw) {
  try { return parseVsOpp(raw); }
  catch (e) { console.error("[FAIL] " + e.message); process.exit(2); }
}
ARG.vsOpp = ARG.vsOppRaw ? parseVsOppOrDie(ARG.vsOppRaw) : null;

/* ------------------------------------------------- engine.js 同款随机数 / 队列 */
function makeBagRng(seed) {
  let x = (seed >>> 0);
  return function () {
    if (!x) return Math.random();
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    return x / 4294967296;
  };
}
/* _debug/probe/seed.js 覆盖的 Math.random（splitmix） */
function makeSplitmix(seed) {
  let s = (seed >>> 0) || 1;
  return {
    next() {
      s = (s + 0x6D2B79F5) >>> 0;
      let t = s;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    skip(n) { for (let i = 0; i < n; i++) this.next(); },
  };
}
/* engine.js botGeneNoise 原样（页面 sigma=0.30，clamp 到 [0.02, 3]） */
function botGeneNoise(base, geneDefault, sigma, rnd) {
  const g = {};
  for (const k of Object.keys(geneDefault)) {
    const src = typeof base[k] === "number" ? base[k] : geneDefault[k];
    const v = src * (1 + (rnd.next() * 2 - 1) * sigma);
    g[k] = Math.max(0.02, Math.min(3.0, v));
  }
  return g;
}

/* ------------------------------------------------------------- 一局模拟器 */
class Sim {
  /**
   * @param {number} seed
   * @param {{api:any, cells:any}} box 规划器沙箱（每个种子一个，避免规划器内部全局串味）
   * @param {object} opt
   */
  constructor(seed, box, opt) {
    this.seed = seed;
    this.api = box.api;
    this.cells = box.cells;
    this.opt = opt;
    this.rng = makeBagRng(seed);
    this.bag = [];
    this.queue = [];
    this.board = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
    this.hold = null;
    this.canHold = true;
    this.cur = null;
    this.uid = 0;
    this.pieces = 0;
    this.lines = 0;
    this.vsClear = [0, 0, 0, 0, 0];     /* vsStats.P.clear（原始，含 T-Spin 消行） */
    this.spinClears = 0;                /* 旋转消除次数（= 页面 engine 的 tspins 全局口径：spin 且 n>0） */
    this.spinDetail = { s1: 0, s2: 0, s3: 0, mini: 0 };   /* TSS/TSD/TST/T-Spin Mini 次数 */
    this.maxH = 0;                      /* 对局过程中出现过的最高堆高（engine stackHeight 口径） */
    this.b2b = false;
    this.combo = -1;
    this.clutchPending = false;
    this.lastAction = "";
    this.lastKick = 0;
    this.topout = false;
    this.lastLock = null;
    this.planErrors = [];
    this.rotFails = 0;
    this.planAborts = 0;
    this.emergencyReplans = 0;
    this.planMs = [];
    this.trace = [];
    this.stop = null;
    this.firstFail = null;              /* 第一次 failCheck 命中的快照 */
    this.asyncWell = null;              /* 页面 lastWorkerWx.well（开局异步规划那一次回传的井列） */
    /* 垃圾行（对手攻击 / Backfire）：每波空缺列用独立随机流（engine 的 garbRand 也不与方块共用） */
    this.bfPending = 0;                 /* Nuke 直返 / spawn 已吃待抬行数（engine backfirePending / playerGarbagePending） */
    this.attackQueue = [];              /* Backfire 队列：自己打出的攻击（engine playerAtk，等 0 消行才吃） */
    this.pendingWaves = [];             /* 已吃下/已到点的垃圾波 [{rows, hole, src}]，spawn 前逐波抬起 */
    this.taken = 0;                     /* 实际抬起的总行数（engine vsStats.P.taken 口径） */
    this.garbWaves = 0;                 /* 实际抬起的波数（一波 = 一次 playerTakeGarbage） */
    this.garbHoleCols = [];             /* 每波实际缺口列（审计用） */
    this.atkOut = 0;                    /* 自己打出的攻击合计（Backfire 时 = 自伤来源） */
    this.atkSent = 0;                   /* cancel 模式下超出抵消、送给对手的攻击（脚本对手不处理） */
    this.opp = opt.vsOpp || null;       /* --vs-opp 脚本对手配置 */
    this.oppIncoming = [];              /* cancel 模式：对手已发出、尚未落地的攻击波 [{rows, hole}] */
    this.oppIdx = 0;                    /* 排期游标 */
    this.oppSentRows = 0;               /* 脚本对手已发出的总行数 */
    this.oppSentWaves = 0;              /* 脚本对手已发出的总波数 */
    this.oppSchedule = this.opp ? buildOppSchedule(this.opp, opt.n | 0) : [];
    this.garbRng = makeSplitmix(((seed ^ 0x5bd1e995) >>> 0) || 1);
    this.garbageMode = (opt.garbageEvery | 0) > 0 || !!opt.backfire || !!opt.nuke || !!this.opp;
    this._kickCache = new Map();
    this.ensureQueue();
    this.spawn(null);
  }
  /* ---- 脚本对手（--vs-opp）：到点的攻击波进入队列 ---- */
  scheduleOppDue() {
    while (this.oppIdx < this.oppSchedule.length && this.oppSchedule[this.oppIdx].at <= this.pieces) {
      const s = this.oppSchedule[this.oppIdx++];
      const hole = this.opp.bias >= 0 ? this.opp.bias : -1;
      this.oppSentRows += s.rows;
      this.oppSentWaves++;
      const w = { rows: s.rows, hole };
      if (this.opp.cancel) this.oppIncoming.push(w);            /* 队列语义：等玩家没消行才落 */
      else this.pendingWaves.push({ rows: s.rows, hole, src: "opp" });   /* direct：下一块前直接抬起 */
    }
  }
  /* ---- cancel 模式：消行攻击先抵消待受波（engine resolveAttack/cancelAtk 同口径） ---- */
  cancelOppIncoming(atk) {
    let left = atk;
    while (left > 0 && this.oppIncoming.length) {
      const w = this.oppIncoming[0];
      if (left >= w.rows) { left -= w.rows; this.oppIncoming.shift(); }
      else { w.rows -= left; left = 0; }
    }
    this.atkSent += left;
  }
  /* ---- 规划器 state.garbage / garbageWaves（页面 playerState 同口径：待受攻击波） ---- */
  garbStateWaves() {
    const out = [];
    if (this.opt.nuke && this.bfPending > 0) out.push(this.bfPending);          /* 直返：下一块前抬 */
    if (this.opt.backfire) {
      for (const w of this.attackQueue) out.push(w.rows);                       /* 队列：待受自己攻击（0 消行吃） */
      for (const w of this.pendingWaves) out.push(w.rows);                      /* 已吃下、下一块前抬 */
    } else if (this.opt.nuke) {
      for (const w of this.pendingWaves) out.push(w.rows);
    } else if (this.opp) {
      if (this.opp.cancel) for (const w of this.oppIncoming) out.push(w.rows);
      else for (const w of this.pendingWaves) out.push(w.rows);
    } else {
      for (const w of this.pendingWaves) out.push(w.rows);
    }
    return out.filter((v) => v > 0);
  }
  /* Backfire 队列语义（engine applyBackfireAttack）：攻击先抵消自己最老一波，剩余压回队尾 */
  pushBackfireAttack(atk) {
    let left = Math.max(0, atk | 0);
    while (left > 0 && this.attackQueue.length) {
      const w = this.attackQueue[0];
      if (w.rows <= left) { left -= w.rows; this.attackQueue.shift(); }
      else { w.rows -= left; left = 0; }
    }
    if (left > 0) this.attackQueue.push({ rows: left, src: "self" });
  }
  garbStateTotal() {
    let t = 0;
    for (const v of this.garbStateWaves()) t += v;
    return t;
  }
  /* ---- 队列（engine.js refill / takeType / ensureQueue） ---- */
  refill() {
    if (this.bag.length === 0) {
      this.bag = TYPES.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(this.rng() * (i + 1));
        const t = this.bag[i]; this.bag[i] = this.bag[j]; this.bag[j] = t;
      }
    }
  }
  takeType() { this.refill(); return this.bag.pop(); }
  ensureQueue() { while (this.queue.length < 6) this.queue.push(this.takeType()); }
  /* ---- 几何（engine.js occupied / fits / fitsSpawn） ---- */
  shapeCells(type, rot) { return this.cells[type][rot].cells; }
  occupied(type, rot, x, y) {
    const out = [];
    for (const p of this.shapeCells(type, rot)) out.push([p[1] + x, p[0] + y]);   /* [col,row] */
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
    if (!this._kickCache.has(type)) this._kickCache.set(type, this.api.eval("kickTable(" + JSON.stringify(type) + ")"));
    return this._kickCache.get(type);
  }
  /* ---- 生成（engine.js findSpawn / findSpawnClutch / spawn） ---- */
  findSpawn(type) {
    const x0 = type === "O" ? 4 : 3;
    for (let up = 0; up <= SPAWN_UP; up++) {
      const y0 = BUF - up;
      if (this.fitsSpawn(type, 0, x0, y0)) return { rot: 0, x: x0, y: y0, kick: 0 };
    }
    return null;
  }
  findSpawnClutch(type) {
    const x0 = type === "O" ? 4 : 3;
    for (let y0 = BUF - SPAWN_UP - 1; y0 >= 0; y0--) {
      if (this.fitsSpawn(type, 0, x0, y0)) return { rot: 0, x: x0, y: y0, kick: 0, clutch: true };
    }
    return null;
  }
  spawn(type) {
    /* --vs-opp：对手攻击先「到达」（在出块/抬垃圾之前）——cancel 模式下规划器本块就能看到待受波，
       本块消行的攻击可以抵消它；direct 模式到达即进入待抬队列，下面立刻抬起。 */
    if (this.opp) this.scheduleOppDue();
    /* 垃圾行：在出块前抬起（engine.js spawn() 同一顺序：先 backfirePending 再 playerGarbagePending） */
    if (this.garbageMode) {
      /* 1) Nuke 直返：按 bfCap 截断（只抬到 bfCap，绝不压低地形；engine bfCapLimit 同口径） */
      if (this.opt.nuke && this.bfPending > 0) {
        const cap = this.opt.bfCap | 0, h = this.stackHeight();
        const gb = h >= cap ? 0 : Math.min(this.bfPending, cap - h);
        this.bfPending = 0;
        if (gb > 0) { this.takeGarbage(gb, -1); if (this.topout) { this.cur = null; return; } }
      }
      /* 2) Backfire 队列：已吃下的自伤波按 bfCap 抬起，超过 cap 的部分保留到下一次 spawn
            （engine playerGarbagePending 先整体按 cap 截断、余量留在队列里） */
      if (this.opt.backfire) {
        const cap = this.opt.bfCap | 0;
        const rest = [];
        for (const w of this.pendingWaves) {
          if (w.src !== "backfire") { rest.push(w); continue; }
          const h = this.stackHeight();
          const gb = h >= cap ? 0 : Math.min(w.rows, cap - h);
          if (gb > 0) { this.takeGarbage(gb, -1); if (this.topout) { this.cur = null; return; } }
          if (w.rows - gb > 0) rest.push({ rows: w.rows - gb, hole: w.hole, src: "backfire" });
        }
        this.pendingWaves = rest;
      }
      /* 3) 对手 / 合成垃圾波：逐波抬起（一波一个缺口列，同 engine playerTakeGarbage 的波语义） */
      if (this.pendingWaves.length) {
        const waves = this.pendingWaves;
        this.pendingWaves = [];
        for (const w of waves) {
          if (w.rows <= 0) continue;
          this.takeGarbage(w.rows, w.hole);
          if (this.topout) { this.cur = null; return; }
        }
      }
    }
    const t = type || (this.ensureQueue(), this.queue.shift());
    this.ensureQueue();
    if (this.opt.debugSpawn) console.error("[spawn] type=" + (type || "queue") + " -> " + t + " queue=[" + this.queue.join("") + "] hold=" + this.hold);
    let spot = this.findSpawn(t);
    if (this.opt.debugSpawn) console.error("        findSpawn(" + t + ") = " + JSON.stringify(spot));
    if (!spot && this.clutchPending) spot = this.findSpawnClutch(t);
    this.clutchPending = false;
    if (!spot) { this.topout = true; this.cur = null; return; }
    /* 复刻 engine.js spawn() 里的 playSnap（playLog 每块的「落块前快照」）：
       ⚠ 页面这个快照是在 canHold 重置**之前**抓的，而且换牌时被 doHold→spawn 再覆盖一次，
       所以它的 hold/canHold/next 是「这一块最后一次 spawn 那一刻」的值 —— 和规划时的
       playerState() 不完全一样（已知限制，见 _debug/hole-audit-run.mjs 注释）。
       这里照着记，--trace 才能和页面导出的 playLog 逐字段对照。 */
    this.playSnap = {
      type: t, next: this.queue.slice(0, 5), hold: this.hold, canHold: this.canHold,
      board: this.opt.trace ? this.board.map((row) => row.map((v) => (v === "G" ? "G" : (v ? "#" : "."))).join("")) : null,
    };
    this.cur = { type: t, rot: spot.rot, x: spot.x, y: spot.y, uid: ++this.uid };
    this.canHold = true;            /* spawn(..., fromHold=false) */
    this.lastAction = "spawn"; this.lastKick = spot.kick;
  }
  /* ---- 移动 / 旋转 / 硬降（engine.js 复刻） ---- */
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
    if (this.opt.debugSpawn) console.error("[hold] cur=" + this.cur.type + " prevHold=" + prev + " -> spawn(" + (prev == null ? "queue" : prev) + ")");
    this.spawn(prev == null ? null : prev);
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
      default: break;               /* "" / null / undefined：页面 applyAct 也不处理 */
    }
  }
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
  /* ---- 锁定（engine.js lockPiece + applyScore 的规则部分） ---- */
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
    /* applyScore（versus 分支：统计 + B2B/Combo 口径） */
    if (n > 0) {
      this.lines += n;
      this.vsClear[n] = (this.vsClear[n] || 0) + 1;
      /* 页面 engine.applyScore() 里旋转消除是全局 tspins++（n>0）；
         ⚠ vsStats.P.spin 在 engine.js 里只有右侧 BotField 会自增（2777~2787 行），
         玩家/AI-A 侧 applyScore 的 versus 分支没有 st.spin++ —— 页面 autostep 读的
         vsStats.P.spin 恒为 0，区分不了 TSD 和双消。这里按 tspins 的真实语义统计。 */
      if (spin.spin) {
        this.spinClears++;
        if (n === 1) this.spinDetail.s1++;
        else if (n === 2) this.spinDetail.s2++;
        else if (n === 3) this.spinDetail.s3++;
        if (spin.mini) this.spinDetail.mini++;
      }
    }
    const perfect = n > 0 && this.isBoardEmpty(full);
    const hard = n >= 4 || (spin.spin && n > 0) || perfect;
    /* 攻击值要在 b2b/combo 更新**之前**按 engine.applyScore 的口径算：
       isB2B = 本次消行是困难线且此前已有 B2B；extraAtk = sfxComboAttack(combo+1) */
    if (n > 0 && this.garbageMode) {
      const isB2B = hard && this.b2b;
      let extra = 0;
      try { extra = this.api.comboAtk(this.combo + 1); } catch (e) { extra = 0; }
      let atk = 0;
      try { atk = this.api.attack(n, isB2B, perfect, extra); } catch (e) { atk = 0; }
      this.atkOut += atk;
      if (this.opt.nuke) this.bfPending += atk;                 /* Nuke：直返，下一块 spawn 前按 cap 抬 */
      else if (this.opt.backfire) this.pushBackfireAttack(atk);  /* Backfire：正常队列（抵消 / 剩余压回） */
      else if (this.opp && this.opp.cancel) this.cancelOppIncoming(atk);
    }
    if (n > 0) { this.b2b = hard; this.combo++; }
    else if (spin.spin) { /* 纯旋转落位不影响 B2B / Combo */ }
    else { this.combo = -1; }
    this.pieces++;
    /* 合成对手攻击（--garbage/--garbage-every）：每 K 块压 N 行 */
    if ((this.opt.garbageEvery | 0) > 0 && this.pieces % this.opt.garbageEvery === 0 && !this.topout) {
      this.pendingWaves.push({ rows: this.opt.garbage | 0, hole: -1, src: "garbage" });
    }
    /* --vs-opp：到点的对手攻击波在 spawn() 里到达（见 spawn 开头） */
    /* cancel / Backfire 队列语义：没有消行就吃下最老一波（engine applyScore 的 else if(playerAtk.length) 分支） */
    if (this.opp && this.opp.cancel && n === 0 && this.oppIncoming.length) {
      const w = this.oppIncoming.shift();
      this.pendingWaves.push({ rows: w.rows, hole: w.hole, src: "opp" });
    }
    /* Backfire 队列：0 消行吃下自己最老一波攻击 → 下一块 spawn 前（按 cap）抬起 */
    if (this.opt.backfire && n === 0 && this.attackQueue.length) {
      const w = this.attackQueue.shift();
      this.pendingWaves.push({ rows: w.rows, hole: -1, src: "backfire" });
    }
    this.lastLock = {
      type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: n,
      spin: spin.spin ? (spin.mini ? "mini" : "ts") : "",
      lastAction: this.lastAction, lastKick: this.lastKick,
      b2b: this.b2b, combo: this.combo,
    };
    this.cur = null;
    if (n > 0) this.collapse(full);
    /* engine.applyScore 里 vsStats[side].maxH = max(maxH, stackHeight(board)) */
    const hNow = this.stackHeight();
    if (hNow > this.maxH) this.maxH = hNow;
  }
  /* engine.js stackHeight()：从顶往下第一个有块的行 → TOT - r */
  stackHeight() {
    for (let r = 0; r < TOT; r++) {
      for (let c = 0; c < COLS; c++) if (this.board[r][c]) return TOT - r;
    }
    return 0;
  }
  /* engine.js playerTakeGarbage()：整波同一空缺列，行从底部顶进来，顶行有块 = 顶死。
     holeSpec >= 0 时用指定缺口列（--vs-opp=...,bias:COL），否则用独立随机流抽。 */
  takeGarbage(g, holeSpec) {
    if (g <= 0) return;
    const hole = (holeSpec != null && holeSpec >= 0) ? holeSpec : Math.floor(this.garbRng.next() * COLS);
    let out = false;
    for (let i = 0; i < g; i++) {
      const top = this.board.shift();
      for (const cd of top) if (cd) { out = true; break; }
      const row = new Array(COLS).fill(null);
      for (let c = 0; c < COLS; c++) if (c !== hole) row[c] = "G";
      this.board.push(row);
    }
    this.taken += g;
    this.garbWaves++;
    this.garbHoleCols.push(hole);
    if (out) this.topout = true;
  }
  collapse(rows) {
    const set = new Set(rows);
    const keep = [];
    for (let r = 0; r < TOT; r++) if (!set.has(r)) keep.push(this.board[r]);
    while (keep.length < TOT) keep.unshift(new Array(COLS).fill(null));
    this.board = keep;
  }
  /* ---- 页面 playerState() ---- */
  makeState() {
    const cur = this.cur;
    return {
      board: this.board.map((row) => row.slice()),
      hold: this.hold,
      next: this.queue.slice(0, 5),
      cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
      pieces: this.pieces,
      canHold: this.canHold,
      __side: "A",
      lines: this.lines,
      b2b: this.b2b,
      combo: this.combo,
      quads: this.vsClear[4] | 0,
      quadsOpp: 0,
      garbage: this.garbStateTotal(),
      garbageOpp: 0,
      garbageWaves: this.garbStateWaves(),
      garbageOppWaves: [],
      backfire: !!(this.opt.backfire || this.opt.nuke),
      /* [VS] 对战标识：只在启用 --vs-opp 时给（默认 undefined = 与改动前逐块一致）。
         src 规划器不读该字段；vs-planner 用它把对战模式接到专用规划器上。 */
      vs: this.opt.vsOpp ? true : undefined,
    };
  }
  /* ---- autostep 的 failCheck（含 T-Spin 覆盖豁免） ---- */
  failCheck(wellCol) {
    const b = this.board;
    let holes = 0;
    const cols = [];
    for (let c = 0; c < COLS; c++) {
      if (c === wellCol) continue;
      let seen = false;
      for (let r = 0; r < TOT; r++) {
        if (b[r][c]) seen = true;
        else if (seen) { holes++; cols.push(c); break; }
      }
    }
    const ord = [this.vsClear[1] | 0, this.vsClear[2] | 0, this.vsClear[3] | 0];
    const ordinaryNonspin = ord[0] + ord[1] + ord[2] - this.spinClears;
    let tsCovers = false;
    if (holes > 0 && cols.length && this.opt.tsExempt) {
      try { tsCovers = !!this.api.tspinCovers(b, cols); } catch (e) { tsCovers = false; }
    }
    const info = { holes, cols, ord, ordinaryNonspin, spin: this.spinClears };
    /* 垃圾行工况（对手攻击 / Backfire）：普通消行是合法的降压手段，不算失败；
       只有「洞（且 T-Spin 消不掉）」和顶死算失败。 */
    if (this.garbageMode) return (holes > 0 && !tsCovers && !this.opt.bfSurvive) ? info : null;
    /* 失败判据（新口径，2026-11-27 由 lead 定）：
       洞（沿用 T-Spin 覆盖豁免）或「非 T-Spin 的 1~3 行消」>0。T-Spin 消行不算普通消行。 */
    if (holes > 0 && !tsCovers) return info;
    if (ordinaryNonspin > 0) return info;
    return null;
  }
}

/* 规划 + 执行一块（复刻 script-5 tick 的 sync 分支；页面一拍一个动作，0G 下同步执行等价）。
   返回 { st, r, planFinal }；执行后 sim.cur 应为 null（已锁定）。 */
function planAndExecutePiece(sim, api, opt) {
  /* ---- 规划（script-5.js tick sync 分支 + LAB_A.plan） ---- */
  const st = sim.makeState();
  const t1 = performance.now();
  let r = null;
  try { r = api.plan(st, "A"); } catch (e) { sim.planErrors.push("plan throw: " + String(e.message || e)); }
  const dt = performance.now() - t1;
  sim.planMs.push(dt);
  if (opt.maxPlanMs && dt > opt.maxPlanMs) sim.planErrors.push("plan " + dt.toFixed(0) + "ms > " + opt.maxPlanMs + "ms");
  if (r && r.err) sim.planErrors.push("planner err: " + String(r.err).split("\n")[0]);
  if (sim.asyncWell === null && r) sim.asyncWell = r.well;

  let plan = r && r.planRaw ? r.planRaw.slice() : null;
  if (!plan || !plan.length) {
    /* 页面：LAB_A.plan 返回空 → 退回 botPlanActions(playerState())（genes.A 不再 +0.6/tspin3） */
    let r2 = null;
    try { r2 = api.plan(sim.makeState(), "fallback"); } catch (e) { r2 = null; }
    if (r2 && r2.err) sim.planErrors.push("fallback err: " + String(r2.err).split("\n")[0]);
    plan = r2 && r2.planRaw && r2.planRaw.length ? r2.planRaw.slice() : ["hard"];
  }

  /* ---- 执行 ---- */
  let actions = plan.slice();
  let abortOnce = false;
  let steps = 0;
  let finalPlan = plan;          /* 页面 window.__lastPlanCopy：紧急重规划成功时会被覆盖 */
  for (;;) {
    let a = actions.shift();
    while ((a === "" || a === null || a === undefined) && actions.length) a = actions.shift();
    if (a === "" || a === null || a === undefined) {
      /* 计划用完但块还没落：每块一次紧急同步重规划，仍不行才原地硬降 */
      sim.planAborts++;
      let recovered = false;
      if (sim.cur && !abortOnce) {
        abortOnce = true;
        sim.emergencyReplans++;
        let r3 = null;
        try { r3 = api.plan(sim.makeState(), "plain"); } catch (e) { r3 = null; }
        if (r3 && r3.planRaw && r3.planRaw.length) { actions = r3.planRaw.slice(); finalPlan = r3.planRaw.slice(); recovered = true; continue; }
      }
      if (!recovered) { if (sim.cur) sim.applyAct("hard"); break; }
    }
    if (sim.cur && a === "hold") { sim.applyAct("hold"); continue; }
    const before = sim.cur ? (sim.cur.rot + "|" + sim.cur.x + "|" + sim.cur.y) : "";
    sim.applyAct(a);
    if ((a === "cw" || a === "ccw") && sim.cur) {
      const after = sim.cur.rot + "|" + sim.cur.x + "|" + sim.cur.y;
      if (after === before) {
        sim.rotFails++;
        actions = [];           /* 旋转失败守卫：作废计划，下一拍重规划 */
      }
    }
    if (!sim.cur) break;
    if (++steps > 400) { sim.planErrors.push("执行步数超限"); break; }
  }
  return { st, r, planFinal: finalPlan };
}

/* --------------------------------------------------------------- 单种子运行 */
function runSeed(seed, opt) {
  const t0 = performance.now();
  const box = makeBotSandbox({
    plannerPath: opt.plannerPath,
    plannerText: opt.plannerText,
    enginePath: opt.enginePath,
    flags: { BOT_MAX_DEPTH: 3 },              /* run-step.ps1 -Cases "#maxd=3" */
  });
  const api = box.api;
  for (const kv of opt.sets) api.eval(kv + ";");
  /* --planner=cc：把 Cold Clear 接到本种子的沙箱上（覆盖 api.plan，失败自动回退内置规划器） */
  if (opt.ccPlanner) opt.ccPlanner.attach(box, seed);
  const sim = new Sim(seed, box, opt);

  /* AI-A 基因 = 页面 beginGenes()：botGeneNoise(BOT_GENE_DEFAULT, 0.30)。
     随机流 = seed.js 的 splitmix；在它之前 BotField.reset() 洗 B 侧一袋用掉 6 次。 */
  const geneDefault = JSON.parse(JSON.stringify(api.geneDefault));
  let geneA;
  if (opt.geneMode === "default") {
    geneA = JSON.parse(JSON.stringify(geneDefault));
  } else {
    const rnd = makeSplitmix(seed);
    if (opt.geneOffset) rnd.skip(opt.geneOffset);
    geneA = botGeneNoise(geneDefault, geneDefault, opt.geneSigma, rnd);
  }
  api.setGene(geneA);
  api.setNoLabGene(opt.labGene === "off");
  api.setWellForce(opt.wellForce === undefined ? -1 : opt.wellForce);
  api.resetState();

  let guard = 0;
  while (!sim.topout && sim.pieces < opt.n) {
    if (++guard > opt.n * 4 + 100) { sim.planErrors.push("guard: 循环没有推进"); break; }
    if (!sim.cur) sim.spawn(null);
    if (!sim.cur) break;

    /* ---- 规划 + 执行（script-5.js tick sync 分支 + LAB_A.plan） ---- */
    const { st, r, planFinal } = planAndExecutePiece(sim, api, opt);
    if (sim.cur) { sim.planErrors.push("块未锁定（执行后仍有 cur）"); break; }
    if (opt.trace) {
      const snap = sim.playSnap || {};
      sim.trace.push(Object.assign({ p: sim.pieces }, sim.lastLock, {
        plan: planFinal.slice(),
        hold: snap.hold === undefined ? st.hold : snap.hold,
        canHold: snap.canHold === undefined ? st.canHold : snap.canHold,
        next: (snap.next || st.next).slice(),
        /* 规划那一刻的真实状态（⚠ type/lastLock 是「锁定的那块」，计划以 hold 开头时
           规划时的 cur 是队列里那块，和锁定块不同 —— 诊断/局面重放必须用 curPlan） */
        curPlan: st.cur ? st.cur.type : null,
        board: snap.board || null,
        pieces0: st.pieces,
        holdPlan: st.hold, canHoldPlan: st.canHold,
        lines0: st.lines, b2b0: st.b2b, combo0: st.combo,
        wellAfter: r ? r.well : null, goalAfter: r ? r.goal : null,
        tsPinPlan: r ? !!r.tsPin : null,
      }));
    }

    /* ---- 锁定后：出下一块（页面 spawnWait 80ms 后 resolvePreInput → spawn(null,false)） ---- */
    sim.spawn(null);

    /* ---- autostep 收工判定：先看目标，再看洞/普通消行（>30 块后才收） ---- */
    /* 垃圾工况下若最后一块的 spawn 抬升顶死，按顶死算（否则 rate 波正好落在第 n 块时会被误判成 target） */
    if (sim.topout && sim.garbageMode) { sim.stop = { reason: "topout", holes: 0, holeCols: [], ordinary: 0 }; break; }
    if (sim.pieces >= opt.n) { sim.stop = { reason: "target", holes: 0, holeCols: [], ordinary: 0 }; break; }
    if (sim.topout) { sim.stop = { reason: "topout", holes: 0, holeCols: [], ordinary: 0 }; break; }
    const curWell = api.stateGlobals().well;
    const wellCol = opt.holeWell === "none" ? -1
      : opt.holeWell === "first" ? (sim.asyncWell === null || sim.asyncWell === undefined ? -1 : sim.asyncWell)
      : (curWell === undefined ? -1 : curWell);
    const f = sim.failCheck(wellCol);
    if (f && !sim.firstFail) {
      sim.firstFail = {
        p: sim.pieces, holes: f.holes, cols: f.cols.slice(), ord: f.ord.slice(),
        ordNoSpin: f.ordinaryNonspin, spin: f.spin,
        cause: (f.holes > 0 ? "洞" : "普通消行"),
      };
    }
    if (f && sim.pieces > 30) { sim.stop = { reason: "fail", holes: f.holes, holeCols: f.cols, ordinary: f.ordinaryNonspin }; break; }
  }
  if (!sim.stop) sim.stop = { reason: sim.pieces >= opt.n ? "target" : (sim.topout ? "topout" : "loop-end"), holes: 0, holeCols: [], ordinary: 0 };
  const totalMs = performance.now() - t0;

  const ordinaryRaw = (sim.vsClear[1] | 0) + (sim.vsClear[2] | 0) + (sim.vsClear[3] | 0);
  const ordinary = ordinaryRaw - sim.spinClears;      /* 非 T-Spin 的 1~3 行消（新口径） */
  sim.planMs.sort((a, b) => a - b);
  const out = {
    seed, pieces: sim.pieces, quads: sim.vsClear[4] | 0, ordinary,
    ordinaryRaw, ordinaryDetail: [sim.vsClear[1] | 0, sim.vsClear[2] | 0, sim.vsClear[3] | 0],
    spin: sim.spinClears, spinDetail: Object.assign({}, sim.spinDetail),
    holes: sim.stop.holes | 0, holeCols: sim.stop.holeCols || [],
    firstHole: sim.firstFail ? { piece: sim.firstFail.p, col: (sim.firstFail.cols || [])[0] } : null,
    firstFail: sim.firstFail,
    maxH: sim.maxH, maxHFinal: sim.stackHeight(),
    taken: sim.taken, atkOut: sim.atkOut, garbWaves: sim.garbWaves,
    atkSent: sim.atkSent, oppSentRows: sim.oppSentRows, oppSentWaves: sim.oppSentWaves,
    oppIncomingRows: sim.oppIncoming.reduce((s, w) => s + w.rows, 0),
    garbHoleCols: sim.garbHoleCols,
    stop: sim.stop.reason,
    clean: sim.stop.reason === "target",
    well: sim.asyncWell,
    planErrors: sim.planErrors, rotFails: sim.rotFails,
    planAborts: sim.planAborts, emergencyReplans: sim.emergencyReplans,
    ms: Math.round(totalMs), planMsP50: sim.planMs.length ? +sim.planMs[Math.floor(sim.planMs.length / 2)].toFixed(1) : 0,
    planMsMax: sim.planMs.length ? +sim.planMs[sim.planMs.length - 1].toFixed(1) : 0,
    geneA,
    trace: sim.trace,
  };
  if (opt.ccPlanner) out.ccStats = opt.ccPlanner.endSeed(seed);   /* --planner=cc 的每种子统计 */
  return out;
}

/* ------------------------------------------------------------------- 主流程 */
let meta = null;
try {
  const probe = makeBotSandbox({ plannerPath: PLANNER_PATH, plannerText: PLANNER_SRC, enginePath: ENGINE_PATH, flags: { BOT_MAX_DEPTH: 3 } });
  meta = {
    planner: PLANNER_PATH === PLAN_PATH ? path.relative(ROOT, PLAN_PATH) : PLANNER_PATH,
    engine: path.relative(ROOT, ENGINE_PATH),
    plannerSha: PLANNER_SHA,
    plannerBytes: Buffer.byteLength(PLANNER_SRC),
    engineSha: crypto.createHash("sha1").update(fs.readFileSync(ENGINE_PATH)).digest("hex").slice(0, 12),
    engineBytes: Buffer.byteLength(probe.engineSrc),
    flags: probe.flags, sets: ARG.sets,
    geneOffset: ARG.geneOffset, geneSigma: ARG.geneSigma, geneMode: ARG.geneMode,
    tsExempt: ARG.tsExempt, holeWell: ARG.holeWell, n: ARG.n,
    garbage: ARG.garbage, garbageEvery: ARG.garbageEvery, backfire: ARG.backfire, nuke: !!ARG.nuke, bfCap: ARG.bfCap,
    bfSurvive: !!ARG.bfSurvive,
    vsOpp: ARG.vsOpp ? (function () {
      const sch = buildOppSchedule(ARG.vsOpp, ARG.n);
      let rows = 0;
      for (const s of sch) rows += s.rows;
      return Object.assign({}, ARG.vsOpp, {
        scheduleWaves: sch.length, scheduleRows: rows,
        rowsPer100: ARG.vsOpp.mode === "rate" ? ARG.vsOpp.rate : null,
      });
    })() : null,
  };
} catch (e) {
  console.error("[FAIL] 规划器沙箱加载失败（语法错误 / 缺依赖）：");
  console.error(String((e && e.stack) || e).split("\n").slice(0, 14).join("\n"));
  process.exit(2);
}
if (IS_CC && CC_PLANNER) {
  /* 展示用：CC 模式下「规划器」其实是 Cold Clear wasm；沙箱里的 bot-planner 只用来
     驱动对局规则/统计/回退（和页面一模一样：页面回退时也是走内置规划器）。 */
  meta.planner = "Cold Clear wasm（tools/sim/cc/coldclear.wasm · minNodes=" + CC_PLANNER.minNodes + "）";
  meta.plannerSha = "cc:" + crypto.createHash("sha1").update(CC_PLANNER.wasmBytes).digest("hex").slice(0, 12);
  meta.plannerBytes = CC_PLANNER.wasmBytes.length;
  meta.cc = { minNodes: CC_PLANNER.minNodes };
}

/* ---- 自检：--vs-opp-selftest（垃圾波抬升 / 统计一致性 / 对手排期，只读不跑对局） ---- */
if (ARG.vsOppSelftest) {
  const box = makeBotSandbox({ plannerPath: PLANNER_PATH, plannerText: PLANNER_SRC, enginePath: ENGINE_PATH, flags: { BOT_MAX_DEPTH: 3 } });
  const baseOpt = Object.assign({}, ARG, { n: 0, vsOpp: null, backfire: false, nuke: false, garbage: 0, garbageEvery: 0, trace: false, debugSpawn: false });
  const fails = [];
  const check = (name, cond, detail) => {
    if (!cond) fails.push(name + (detail ? " · " + detail : ""));
    console.log((cond ? "  [PASS] " : "  [FAIL] ") + name + (detail ? " · " + detail : ""));
  };
  console.log("== --vs-opp 自检 ==");
  /* 1) 对手排期 */
  const sRate = buildOppSchedule(parseVsOpp("rate:8"), 1000);
  check("rate:8 排期 20 波（10 个 100 块区间 × 2 波）", sRate.length === 20, "实际 " + sRate.length);
  check("rate:8 每 100 块共 8 行", sRate.filter((w) => w.at <= 100).reduce((s, w) => s + w.rows, 0) === 8);
  check("rate:8 每波 1~4 行", sRate.every((w) => w.rows >= 1 && w.rows <= 4), "实际 " + sRate.map((w) => w.rows).join(","));
  check("rate:8 到点单调递增", sRate.every((w, i) => i === 0 || w.at >= sRate[i - 1].at));
  check("rate:8 首波在第 50 块", sRate[0].at === 50, "实际 " + sRate[0].at);
  const sBurst = buildOppSchedule(parseVsOpp("burst:4:15"), 1000);
  check("burst:4:15 排期 66 波", sBurst.length === 66, "实际 " + sBurst.length);
  check("burst:4:15 每波 4 行 / 间隔 15", sBurst.every((w, i) => w.rows === 4 && w.at === (i + 1) * 15));
  const sBias = parseVsOpp("rate:12,bias:3,cancel");
  check("bias/cancel 解析", sBias.rate === 12 && sBias.bias === 3 && sBias.cancel === true);
  const s12 = buildOppSchedule(parseVsOpp("rate:12"), 1000);
  check("rate:12 每 100 块 3 波 × 4 行", s12.filter((w) => w.at <= 100).map((w) => w.rows).join(",") === "4,4,4");

  /* 2) 垃圾行格式 / 抬升 / 统计（engine playerTakeGarbage 同款） */
  const sim = new Sim(1, box, baseOpt);
  check("新局盘面为空", sim.stackHeight() === 0);
  sim.board[TOT - 1][0] = "X";                       /* 底部放标记块，验证整体上抬 */
  sim.takeGarbage(2, 3);                             /* 指定缺口列 3 */
  check("bias 波：底部 2 行缺口列 3 为空", sim.board[TOT - 1][3] === null && sim.board[TOT - 2][3] === null);
  check("bias 波：每行 9 实心 + 1 缺口", sim.board[TOT - 1].filter((v) => v === "G").length === 9 &&
    sim.board[TOT - 2].filter((v) => v === "G").length === 9);
  check("抬升 2 行后底部标记上移 2 行", sim.board[TOT - 3][0] === "X", JSON.stringify(sim.board[TOT - 3]));
  check("统计一致：taken=2 · garbWaves=1 · 缺口列=3",
    sim.taken === 2 && sim.garbWaves === 1 && sim.garbHoleCols.join(",") === "3");
  sim.takeGarbage(3, -1);                            /* 随机缺口列 */
  const h3 = sim.garbHoleCols[1];
  check("随机波：整波同列、列在 0~9、三行同缺口", h3 >= 0 && h3 < COLS &&
    sim.board[TOT - 1][h3] === null && sim.board[TOT - 2][h3] === null && sim.board[TOT - 3][h3] === null, "hole=" + h3);
  check("统计一致：taken=5 · garbWaves=2", sim.taken === 5 && sim.garbWaves === 2);
  const simT = new Sim(2, box, baseOpt);
  simT.board[0][5] = "X";                            /* 顶行有块：抬 1 行必定顶死 */
  simT.takeGarbage(1, 0);
  check("顶行有块时抬升 → topout", simT.topout === true && simT.taken === 1);

  /* 3) 对手到点 → spawn 前逐波抬起（direct 默认） */
  const simD = new Sim(3, box, Object.assign({}, baseOpt, { n: 1000, vsOpp: parseVsOpp("rate:8") }));
  simD.pieces = 50; simD.scheduleOppDue();
  check("direct：第 50 块后 4 行波进入待抬队列", simD.pendingWaves.length === 1 && simD.pendingWaves[0].rows === 4 && simD.oppSentRows === 4);
  const takenB = simD.taken;
  simD.spawn(null);
  check("direct：spawn 前抬起 4 行（taken +4 / 波数 +1）", simD.taken === takenB + 4 && simD.garbWaves === 1);
  check("direct：抬升后盘面底部 4 行是垃圾行", [0, 1, 2, 3].every((i) =>
    simD.board[TOT - 1 - i].filter((v) => v === "G").length === 9));
  const simB = new Sim(4, box, Object.assign({}, baseOpt, { n: 1000, vsOpp: parseVsOpp("rate:8,bias:3") }));
  simB.pieces = 50; simB.scheduleOppDue(); simB.spawn(null);
  check("bias:3：对手波实际缺口列 = 3", simB.garbHoleCols.join(",") === "3" && simB.board[TOT - 1][3] === null);

  /* 4) cancel 模式：攻击先抵消待受波，多出的送对手 */
  const simC = new Sim(5, box, Object.assign({}, baseOpt, { n: 1000, vsOpp: parseVsOpp("rate:8,cancel") }));
  simC.pieces = 50; simC.scheduleOppDue();
  check("cancel：波进入待受队列（不是待抬）", simC.oppIncoming.length === 1 && simC.oppIncoming[0].rows === 4 && simC.pendingWaves.length === 0);
  simC.cancelOppIncoming(3);
  check("cancel：攻击 3 抵消 3 行", simC.oppIncoming.length === 1 && simC.oppIncoming[0].rows === 1 && simC.atkSent === 0);
  simC.cancelOppIncoming(5);
  check("cancel：剩余 1 行被抵消、超出 4 行送出", simC.oppIncoming.length === 0 && simC.atkSent === 4);

  if (fails.length) { console.error("[FAIL] 自检失败 " + fails.length + " 项：\n  - " + fails.join("\n  - ")); process.exit(1); }
  console.log("[OK] --vs-opp 自检全部通过（" + (fails.length ? fails.length : 0) + " 项失败）");
  process.exit(0);
}

/* ---- 调试：--probe-plan=<json> 对给定局面跑一次「规划+执行」，检查 T-Spin 等落点判定 ----
   spec = { seed?, board: [40 行字符串 或 0..40 行（底部对齐）], cur:{type,rot,x,y},
            hold?, canHold?, lastAction?, lastKick?, gene? } */
if (ARG.probePlan) {
  const spec = JSON.parse(fs.readFileSync(path.resolve(ROOT, ARG.probePlan), "utf8"));
  const box = makeBotSandbox({ plannerPath: PLANNER_PATH, plannerText: PLANNER_SRC, enginePath: ENGINE_PATH, flags: { BOT_MAX_DEPTH: 3 } });
  const api = box.api;
  for (const kv of ARG.sets) api.eval(kv + ";");
  const seed = spec.seed === undefined ? (ARG.seeds[0] || 1) : spec.seed;
  const sim = new Sim(seed, box, Object.assign({}, ARG, { trace: false }));
  const geneDefault = JSON.parse(JSON.stringify(api.geneDefault));
  let geneA = spec.gene ? spec.gene : null;
  if (!geneA) {
    const rnd = makeSplitmix(seed);
    if (ARG.geneOffset) rnd.skip(ARG.geneOffset);
    geneA = botGeneNoise(geneDefault, geneDefault, ARG.geneSigma, rnd);
  }
  api.setGene(geneA);
  api.setNoLabGene(ARG.labGene === "off");
  api.resetState();
  /* 盘面：40 行直接覆盖；少于 40 行按「底部对齐」放到最后 N 行 */
  const rows = spec.board || [];
  const off = Math.max(0, TOT - rows.length);
  sim.board = Array.from({ length: TOT }, () => new Array(COLS).fill(null));
  for (let i = 0; i < rows.length && off + i < TOT; i++) {
    const row = rows[i];
    for (let c = 0; c < COLS; c++) {
      const ch = row[c];
      if (ch && ch !== "." && ch !== " ") sim.board[off + i][c] = ch;
    }
  }
  sim.cur = { type: spec.cur.type, rot: spec.cur.rot | 0, x: spec.cur.x | 0, y: spec.cur.y | 0, uid: ++sim.uid };
  sim.hold = spec.hold || null;
  sim.canHold = spec.canHold !== false;
  sim.lastAction = spec.lastAction || "spawn";
  sim.lastKick = spec.lastKick | 0;
  const t1 = performance.now();
  const res = planAndExecutePiece(sim, api, ARG);
  const ms = performance.now() - t1;
  console.log(JSON.stringify({
    plan: res.planFinal, planMs: +ms.toFixed(1), planErr: res.r ? res.r.err : null,
    tsPinFlag: res.r ? !!res.r.tsPin : null, well: res.r ? res.r.well : null, goal: res.r ? res.r.goal : null,
    lock: sim.lastLock, maxH: sim.maxH, spinClears: sim.spinClears,
    boardAfter: sim.board.slice(TOT - Math.min(14, TOT)).map((row) => row.map((v) => (v ? "#" : ".")).join("")),
  }, null, 1));
  process.exit(sim.planErrors.length ? 2 : 0);
}

const results = [];
try {
  for (const seed of ARG.seeds) results.push(runSeed(seed, Object.assign({ plannerPath: PLANNER_PATH, plannerText: PLANNER_SRC, enginePath: ENGINE_PATH, ccPlanner: CC_PLANNER }, ARG)));
} catch (e) {
  console.error("[FAIL] " + String((e && e.stack) || e));
  process.exit(2);
}

const rows = results.map((r) => {
  const b = ARG.baseline ? BASELINE[r.seed] : null;
  const ok = b ? (r.pieces === b.pieces && r.quads === b.quads && r.ordinary === b.ordinary && r.holes === b.holes) : null;
  return {
    seed: r.seed,
    measured: { pieces: r.pieces, quads: r.quads, ordinary: r.ordinary, holes: r.holes },
    baseline: b, match: ok, firstHole: r.firstHole, stop: r.stop, well: r.well, clean: r.clean,
    fail: r.firstFail ? {
      piece: r.firstFail.p, cause: r.firstFail.cause, holes: r.firstFail.holes,
      cols: r.firstFail.cols, ordNoSpin: r.firstFail.ordNoSpin, spin: r.firstFail.spin,
    } : null,
    maxH: r.maxH, maxHFinal: r.maxHFinal,
    taken: r.taken, atkOut: r.atkOut, garbWaves: r.garbWaves,
    atkSent: r.atkSent, oppSent: r.oppSentRows, oppWaves: r.oppSentWaves,
    oppIncomingRows: r.oppIncomingRows, garbHoleCols: r.garbHoleCols,
    trace: ARG.trace ? r.trace : undefined,
    spin: r.spin, spinDetail: r.spinDetail, ordinaryRaw: r.ordinaryRaw, ordinaryDetail: r.ordinaryDetail,
    planErrors: r.planErrors, rotFails: r.rotFails, planAborts: r.planAborts,
    emergencyReplans: r.emergencyReplans, ms: r.ms, planMsP50: r.planMsP50, planMsMax: r.planMsMax,
    cc: r.ccStats || undefined,   /* --planner=cc：Cold Clear 的规划/回退/耗时统计 */
  };
});
const allMatch = rows.every((x) => x.match !== false);

/* 打印用小工具 */
function spinShort(sd) {
  if (!sd) return "0";
  const parts = [];
  if (sd.s1) parts.push("TSS" + sd.s1);
  if (sd.s2) parts.push("TSD" + sd.s2);
  if (sd.s3) parts.push("TST" + sd.s3);
  if (sd.mini) parts.push("mini" + sd.mini);
  return parts.join(",") || "0";
}
function stopText(stop) {
  if (stop === "target") return "干净";
  if (stop === "fail") return "失败";
  if (stop === "topout") return "顶死";
  return stop;
}

if (ARG.out) {
  /* --out=path：只写 JSON 文件（方便和存档逐块对比），不打印大 JSON */
  fs.writeFileSync(path.resolve(ROOT, ARG.out), JSON.stringify({ meta, rows, results, allMatch }, null, 1), "utf8");
  console.error("[out] " + ARG.out + "（" + results.length + " 个种子）");
} else if (ARG.json) {
  console.log(JSON.stringify({ meta, rows, results, allMatch }, null, 1));
} else {
  console.log("== 离线模拟：AI-A 单人 / 无垃圾 / 0G / 单步同步 ==");
  console.log("规划器: " + meta.planner + "（sha " + meta.plannerSha + " · " + meta.plannerBytes + "B）" +
    (ARG.sets.length ? " · set=" + ARG.sets.join(";") : ""));
  console.log("参数: n=" + ARG.n + " · maxd=" + meta.flags.BOT_MAX_DEPTH +
    " · gene=" + ARG.geneMode + "(offset " + ARG.geneOffset + ", sigma " + ARG.geneSigma + ")" +
    " · tsExempt=" + ARG.tsExempt + " · holeWell=" + ARG.holeWell);
  console.log("");
  const pad = (s, n) => String(s).padEnd(n);
  console.log("seed | pieces | quads | ordNoSpin | spin | holes | maxH | firstHole/失败原因       | 基线(p/q/o/h) | 判定");
  console.log("-----+--------+-------+-----------+------+-------+------+-------------------------+---------------+-----");
  for (const r of rows) {
    const m = r.measured, b = r.baseline;
    const spinStr = r.spin + (r.spin ? "(" + spinShort(r.spinDetail) + ")" : "");
    const bs = b ? (b.pieces + "/" + b.quads + "/" + b.ordinary + "/" + b.holes) : "-";
    const fail_str = r.fail
      ? ("第" + r.fail.piece + "块·" + r.fail.cause +
         (r.fail.cause === "洞" ? "(列" + (r.fail.cols || []).join(",") + ")" : "(ordNoSpin=" + r.fail.ordNoSpin + ")"))
      : "-";
    console.log(" " + String(r.seed).padStart(2) + "  | " + pad(m.pieces, 6) + " | " + pad(m.quads, 5) + " | " +
      pad(m.ordinary, 9) + " | " + pad(spinStr, 4) + " | " + pad(m.holes, 5) + " | " + pad(r.maxH, 4) + " | " +
      pad(fail_str, 23) + " | " + pad(bs, 13) + " | " +
      (r.match === null ? "-" : r.match ? "✓" : "✗") + " " + (r.clean ? "干净" : stopText(r.stop)) +
      (r.ordinaryRaw !== m.ordinary ? " [raw消=" + r.ordinaryRaw + "]" : ""));
  }
  console.log("");
  const totMs = rows.reduce((s, r) => s + r.ms, 0);
  const cleanRows = rows.filter((r) => r.clean);
  console.log("干净率: " + cleanRows.length + "/" + rows.length + "（到 " + ARG.n + " 块无洞/无非T-Spin消行/无顶死）" +
    (cleanRows.length ? " · 干净局 maxH: " + cleanRows.map((r) => "s" + r.seed + "=" + r.maxH).join(" ") +
      " → 最大 " + Math.max(...cleanRows.map((r) => r.maxH)) : ""));
  console.log("旋转消除: 合计 " + rows.reduce((s, r) => s + r.spin, 0) + " 次 " +
    rows.filter((r) => r.spin).map((r) => "seed" + r.seed + ":" + spinShort(r.spinDetail)).join(" ") +
    " · T-Spin 消行不算普通消行（新口径）");
  console.log("合计: pieces " + rows.reduce((s, r) => s + r.measured.pieces, 0) +
    " · quads " + rows.reduce((s, r) => s + r.measured.quads, 0) +
    " · ordNoSpin " + rows.reduce((s, r) => s + r.measured.ordinary, 0) +
    " · spin " + rows.reduce((s, r) => s + r.spin, 0) +
    " · holes " + rows.reduce((s, r) => s + r.measured.holes, 0) +
    " · 顶死 " + rows.filter((r) => r.stop === "topout").length);
  /* ---- 垃圾 / 脚本对手压力明细（只在开启压力工况时打印；默认输出不变） ---- */
  if (ARG.vsOpp || ARG.backfire || ARG.nuke || (ARG.garbageEvery | 0) > 0) {
    const modeText = ARG.vsOpp
      ? ("vs-opp=" + (ARG.vsOpp.mode === "rate" ? ("rate:" + ARG.vsOpp.rate) : ("burst:" + ARG.vsOpp.k + ":" + ARG.vsOpp.j)) +
         (ARG.vsOpp.bias >= 0 ? ",bias:" + ARG.vsOpp.bias : "") + (ARG.vsOpp.cancel ? ",cancel" : ",direct"))
      : (ARG.nuke ? ("nuke(直返) · cap=" + ARG.bfCap) : (ARG.backfire ? ("backfire(队列) · cap=" + ARG.bfCap) : ("garbage=" + ARG.garbage + "/" + ARG.garbageEvery)));
    const stopText2 = (s2) => s2 === "target" ? "满局" : s2 === "topout" ? "顶死" : s2 === "fail" ? "失败" : s2;
    console.log("");
    console.log("-- 垃圾/对战压力明细：" + modeText + (ARG.bfSurvive ? " · survive（只以顶死/到块数收工）" : "") + " --");
    console.log("seed | oppSent | taken | waves | atkOut | atkSent | maxH | pieces | stop");
    console.log("-----+---------+-------+-------+--------+---------+------+--------+-----");
    for (const r of rows) {
      console.log(" " + String(r.seed).padStart(2) + "  | " + pad(r.oppSent | 0, 7) + " | " + pad(r.taken | 0, 5) + " | " +
        pad(r.garbWaves | 0, 5) + " | " + pad(r.atkOut | 0, 6) + " | " + pad(r.atkSent | 0, 7) + " | " +
        pad(r.maxH, 4) + " | " + pad(r.measured.pieces, 6) + " | " + stopText2(r.stop));
    }
    const sum = (f) => rows.reduce((s, r) => s + f(r), 0);
    const avg = (f) => (rows.length ? sum(f) / rows.length : 0);
    const fullN = rows.filter((r) => r.stop === "target").length;
    console.log("");
    console.log("压力汇总: 满局 " + fullN + "/" + rows.length + " · 平均存活 " + avg((r) => r.measured.pieces).toFixed(1) + " 块" +
      " · atkOut 合计 " + sum((r) => r.atkOut) + "（均值 " + avg((r) => r.atkOut).toFixed(1) + "）" +
      " · taken 合计 " + sum((r) => r.taken) + "（均值 " + avg((r) => r.taken).toFixed(1) + "）" +
      " · 波数 " + sum((r) => r.garbWaves) + " · oppSent " + sum((r) => r.oppSent | 0) +
      " · 顶死 " + rows.filter((r) => r.stop === "topout").length +
      " · quads 合计 " + sum((r) => r.measured.quads) +
      " · maxH 最高 " + Math.max(...rows.map((r) => r.maxH)));
  }
  console.log("规划异常: " + rows.map((r) => r.seed + ":" + r.planErrors.length).join(" ") +
    " · 旋转失败守卫: " + rows.map((r) => r.seed + ":" + r.rotFails).join(" ") +
    " · 计划用完兜底: " + rows.map((r) => r.seed + ":" + r.planAborts + "/紧急" + r.emergencyReplans).join(" "));
  /* --planner=cc：Cold Clear 自己的规划/回退/耗时（页面同款转换层） */
  if (IS_CC && CC_PLANNER) {
    const cs = CC_PLANNER.stats();
    const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) : "0.0") + "%";
    console.log("");
    console.log("-- Cold Clear（minNodes=" + cs.minNodes + "）--");
    console.log("CC 规划: " + cs.ok + "/" + cs.plans + " 次成功（块 " + cs.pieces + "）" +
      " · 失败回退 " + cs.fail + " 次（" + pct(cs.fail, cs.plans) + "）" +
      " · hold 中转 " + cs.holds + " 次 · 扩展BFS补位 " + cs.extBfs + " 次");
    console.log("CC 每块耗时（含转换）: p50=" + cs.msP50 + "ms · p90=" + cs.msP90 + "ms · mean=" + cs.msMean + "ms · max=" + cs.msMax + "ms");
    if (Object.keys(cs.reasons).length) console.log("CC 回退原因: " + JSON.stringify(cs.reasons));
  }
  console.log("耗时: 合计 " + totMs + "ms（" + results.length + " 个种子）· 每块规划 p50 max " +
    Math.max(...rows.map((r) => r.planMsP50)) + "ms · 单块 max " + Math.max(...rows.map((r) => r.planMsMax)) + "ms");
  if (rows.some((r) => r.planErrors.length)) {
    console.log("\n-- 规划异常明细 --");
    for (const r of rows) for (const e of r.planErrors.slice(0, 5)) console.log("  seed " + r.seed + ": " + e);
  }
  console.log(!ARG.baseline ? "[DONE] 跑完（未对照基线）" : allMatch ? "[OK] 全部种子与基线完全一致" : "[DIFF] 有种子与基线不一致（见上表 ✗）");
  if (ARG.trace) {
    for (const r of results) {
      console.log("\n== seed " + r.seed + " trace（" + r.pieces + " 块）==");
      for (const t of r.trace) {
        console.log(String(t.p).padStart(3) + " " + t.type + " r" + t.rot + " x" + String(t.x).padStart(2) +
          " y" + String(t.y).padStart(2) + " 消" + t.lines + (t.spin ? " " + t.spin : "") +
          " b2b=" + (t.b2b ? 1 : 0) + " combo=" + t.combo + " plan=" + JSON.stringify(t.plan));
      }
    }
  }
}

if (results.some((r) => r.planErrors.length)) process.exitCode = 2;
else if (!allMatch && ARG.baseline) process.exitCode = 1;
