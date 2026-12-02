/**
 * cc-planner-node.mjs -- Node 侧 Cold Clear 规划器（给 tools/sim/lab-sim.mjs --planner=cc 用）
 * ============================================================================
 * 和页面 script-cc.js 的差别只在 wasm 封装：
 *   · 页面：cc-core.js 自带的经典-script 运行器（浏览器路径，已在 cc-core-test.mjs
 *     里和官方封装逐位对拍过）；
 *   · 这里：直接 import _debug/cc/coldclear.js（仓库里带 ABI 自检的官方 ESM 封装，
 *     也就是 test-cc.mjs 用的那份）。
 * **转换逻辑完全复用 cc-core.js**：buildCcInput（state→CC 输入）+
 * planToActions（CC 落点→页面动作序列，含扩展 BFS），保证 Node 数据和页面同源。
 *
 * 页面对照：
 *   - 浏览器适配器在 CC 规划失败时 next() 返回 null → 页面走内置规划器；
 *   - 这里同样在失败时调用沙箱原来的 botPlanActions（= 内置规划器）→ 回退块数与页面同口径。
 *   - 浏览器在 plan.hold 时先返回 "hold"、下一拍用新 state 重规划；lab-sim 的执行
 *     代码在「计划用完但块没落」时会做一次紧急重规划，行为等价（本模块统计 holds 次数，
 *     报告里把 lab-sim 的「计划用完兜底」按 hold 中转解释即可）。
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));

function pct(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.floor(sorted.length * p));
  return +sorted[i].toFixed(2);
}
function blank() {
  return { pieces: 0, plans: 0, ok: 0, fail: 0, fallback: 0, holds: 0, extBfs: 0, retries: 0, retryOk: 0,
    ms: [], reasons: {}, spawnY: {} };
}

/**
 * @param {{wasmPath?:string, minNodes?:number, coldclearJsPath?:string, corePath?:string}} opt
 */
export async function makeCcPlanner(opt = {}) {
  const corePath = opt.corePath || path.join(HERE, "cc-core.js");
  await import(pathToFileURL(corePath).href);        // 经典 script：执行后挂 globalThis.CC_CORE
  const CORE = globalThis.CC_CORE;
  if (!CORE) throw new Error("cc-core.js 没有挂 globalThis.CC_CORE");
  const { init, newBot } = await import(pathToFileURL(opt.coldclearJsPath || path.join(HERE, "coldclear.js")).href);
  const wasmPath = opt.wasmPath || path.join(HERE, "coldclear.wasm");
  const wasmBytes = fs.readFileSync(wasmPath);
  const cc = await init(wasmBytes);

  let minNodes = (opt.minNodes === undefined || opt.minNodes === null) ? 2000 : (opt.minNodes | 0);
  /* spawn 补偿实验（默认关）：CC_SPAWN_COMP=1 时，cur.y<20（页面生成位被占后向上抬）
     且正常转换失败 → 把 board 在 CC 坐标里平移 shift=cur.y-20 重试一次。 */
  const spawnComp = !!(opt.spawnComp !== undefined ? opt.spawnComp : (process.env.CC_SPAWN_COMP === "1"));
  const totals = blank();
  totals.seeds = 0;
  let cur = null;

  function noteFail(reason) {
    if (!cur) return;
    cur.fail++;
    cur.fallback++;
    cur.reasons[reason] = (cur.reasons[reason] || 0) + 1;
  }
  function spawnEntry(y) {
    if (y === undefined || y === null) return null;
    const k = String(y | 0);
    if (!cur.spawnY[k]) cur.spawnY[k] = { plans: 0, ok: 0, fallbacks: 0 };
    return cur.spawnY[k];
  }
  function recordSpawnPlan(y) { const e = spawnEntry(y); if (e) e.plans++; }
  function recordSpawnOk(y) { const e = spawnEntry(y); if (e) e.ok++; }
  function recordSpawnFallback(y) { const e = spawnEntry(y); if (e) e.fallbacks++; }
  function snap(actions) {
    return {
      plan: actions.slice(), planRaw: actions.slice(), err: null,
      well: -1, goal: "cc", quads: 0, stack: 0, digAt: 0, digHoles: 0, noDig: 0, digCover: 0,
      why: null, choice: null, tsPin: false,
    };
  }

  /** 规划一块：state → CC 输入 → 官方封装搜索 → 动作序列（失败返回 {ok:false}）
   *  opts.ccShift：spawn 补偿平移（0/缺省 = 标准映射，行为与页面默认一致） */
  function planOne(state, env, opts) {
    const o = opts || {};
    const input = CORE.buildCcInput(state, o);
    if (!input) return { ok: false, reason: "no-cur", ms: 0 };
    const t0 = performance.now();
    let plan = null;
    try {
      const bot = newBot({
        board: input.field, hold: input.hold, next: input.next,
        b2b: input.b2b, combo: input.combo,
        options: { minNodes: minNodes, useHold: input.useHold },
      });
      bot.options.incoming = input.incoming >>> 0;   // 待受垃圾行数（CC 顶死安全判断）
      try { plan = bot.plan(); } finally { bot.destroy(); }
    } catch (e) {
      return { ok: false, reason: "cc-throw:" + String((e && e.message) || e).slice(0, 80), ms: performance.now() - t0 };
    }
    if (!plan) return { ok: false, reason: "cc-null(dead/waiting)", ms: performance.now() - t0 };
    const conv = CORE.planToActions(plan, state, env, o);
    conv.ms = performance.now() - t0;
    conv.ccShift = o.ccShift | 0;
    conv.ccPlan = plan;
    return conv;
  }

  const planner = {
    CORE,
    wasmBytes,
    get minNodes() { return minNodes; },
    setMinNodes(n) { minNodes = Math.max(0, n | 0); return minNodes; },
    /** 把 CC 接到一个 lab-sim 沙箱上（覆盖 box.api.plan：CC 优先，失败回退内置规划器） */
    attach(box, label) {
      cur = blank();
      cur.seed = label;
      const env = {
        reachSet: box.api.eval("botReachSet"),
        botCells: box.api.eval("BOT_CELLS"),
        kickTable: box.api.eval("kickTable"),
      };
      const origPlan = box.api.plan;
      box.api.plan = function (state, mode, wxIn) {
        cur.pieces++;
        const y = (state && state.cur && state.cur.y !== undefined) ? (state.cur.y | 0) : null;
        recordSpawnPlan(y);
        const res = planOne(state, env);
        cur.plans++;
        if (res && res.ok && !res.hold && res.actions && res.actions.length) {
          cur.ok++;
          cur.ms.push(res.ms);
          if (res.via === "bfs") cur.extBfs++;
          recordSpawnOk(y);
          return snap(res.actions);
        }
        if (res && res.ok && res.hold) {
          /* 页面契约：hold 由外层执行，下一拍用新 state 重规划（lab-sim 的紧急重规划） */
          cur.ok++;
          cur.holds++;
          cur.ms.push(res.ms);
          recordSpawnOk(y);
          return snap(["hold"]);
        }
        /* spawn 补偿重试（实验开关，默认关）：cur.y<20 时平移场地再试一次 */
        if (spawnComp && y !== null && y < 20) {
          cur.retries++;
          const res2 = planOne(state, env, { ccShift: y - 20 });
          cur.plans++;
          if (res2 && res2.ok && (!res2.hold || (res2.actions && res2.actions.length))) {
            cur.ok++;
            cur.retryOk++;
            cur.ms.push(res2.ms);
            if (res2.via === "bfs") cur.extBfs++;
            recordSpawnOk(y);
            return snap(res2.hold ? ["hold"] : res2.actions);
          }
        }
        noteFail(res ? (res.reason || "no-actions") : "null-result");
        recordSpawnFallback(y);
        return origPlan(state, mode, wxIn);       // 回退内置规划器（= 页面行为）
      };
    },
    /** 结束一个种子：返回该种子的 CC 统计（含耗时 p50/p90/max） */
    endSeed(seed) {
      const s = cur;
      cur = null;
      if (!s) return null;
      s.ms.sort((a, b) => a - b);
      const out = {
        seed: seed === undefined ? s.seed : seed,
        pieces: s.pieces, plans: s.plans, ok: s.ok,
        fail: s.fail, fallback: s.fallback, holds: s.holds, extBfs: s.extBfs,
        retries: s.retries, retryOk: s.retryOk,
        reasonTypes: Object.keys(s.reasons).length, reasons: s.reasons,
        spawnY: s.spawnY,
        msP50: pct(s.ms, 0.5), msP90: pct(s.ms, 0.9), msMax: s.ms.length ? +s.ms[s.ms.length - 1].toFixed(2) : 0,
        msMean: s.ms.length ? +(s.ms.reduce((a, b) => a + b, 0) / s.ms.length).toFixed(2) : 0,
      };
      totals.seeds++;
      totals.pieces += s.pieces; totals.plans += s.plans; totals.ok += s.ok;
      totals.fail += s.fail; totals.fallback += s.fallback; totals.holds += s.holds; totals.extBfs += s.extBfs;
      totals.retries += s.retries; totals.retryOk += s.retryOk;
      for (const ms of s.ms) totals.ms.push(ms);
      for (const k in s.reasons) totals.reasons[k] = (totals.reasons[k] || 0) + s.reasons[k];
      for (const k in s.spawnY) {
        if (!totals.spawnY[k]) totals.spawnY[k] = { plans: 0, ok: 0, fallbacks: 0 };
        totals.spawnY[k].plans += s.spawnY[k].plans;
        totals.spawnY[k].ok += s.spawnY[k].ok;
        totals.spawnY[k].fallbacks += s.spawnY[k].fallbacks;
      }
      return out;
    },
    /** 全部种子的合计统计 */
    stats() {
      const ms = totals.ms.slice().sort((a, b) => a - b);
      return {
        seeds: totals.seeds, pieces: totals.pieces, plans: totals.plans, ok: totals.ok,
        fail: totals.fail, fallback: totals.fallback, holds: totals.holds, extBfs: totals.extBfs,
        retries: totals.retries, retryOk: totals.retryOk, spawnComp,
        reasons: totals.reasons,
        spawnY: totals.spawnY,
        msP50: pct(ms, 0.5), msP90: pct(ms, 0.9), msMean: ms.length ? +(ms.reduce((a, b) => a + b, 0) / ms.length).toFixed(2) : 0,
        msMax: ms.length ? +ms[ms.length - 1].toFixed(2) : 0,
        minNodes,
      };
    },
  };
  return planner;
}
