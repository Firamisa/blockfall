/* 练习模式 AI 提示落点推演回归（Node，fast）
   ----------------------------------------------------------------------------
   历史 bug：Hydrogen-TSpin 根层新接入 `180` 旋转后，AI 提示共用的
   botPreviewByActions() 只认 left/right/cw/ccw/soft/hard，把 `180` 当成空操作：
   计划 ["180","hard"] 明明应转到 rot=2 落入 T 槽，提示却按 rot=0 画，落点轮廓错误。
   本文件验证：
     1) 180 / flip 与引擎 fieldTryRotate(f,2) + KICK_180 同口径（含需要踢墙抬升的情况、O 块姿态不变）；
     2) Hydrogen 真实输出的 180 计划：botPreview 首块落点 == 引擎 0G Field 实际锁定姿态；
     3) 固定种子随机盘面上 Hydrogen 的计划（含 hold/180/soft）逐块与引擎实际落点一致；
        Quad 只走 left/right/cw/ccw/soft/hard/hold，作为基线同样核对。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";
import { makeEngineBox, Field, SharedSeq, xorshift32, TOT, COLS, BUF } from "../tools/sim/lib.mjs";

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

const pbox = makeBotSandbox({});
const preview = pbox.api.eval("botPreview");
const byActions = pbox.api.eval("botPreviewByActions");
const h2Src = fs.readFileSync(path.join(ROOT, "src/shared/hydrogen-tspin.js"), "utf8");
const h2box = makeBotSandbox({ plannerText: h2Src });
const planFn = h2box.api.eval("aiHydrogenPlan");
const eng = makeEngineBox();
const blank = () => Array.from({ length: TOT }, () => new Array(COLS).fill(null));
const pose = (p) => p ? [p.type, p.rot, p.x, p.y] : null;
const same = (a, b) => !!a && !!b && a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
function runField(board, cur, plan, hold, canHold, queue) {
  const F = new Field("A", new SharedSeq(1), xorshift32(1), { name: "hint-probe", plan: () => plan }, eng, { preset: "0g" });
  F.board = board.map((r) => r.slice());
  F.cur = { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y };
  F.hold = hold == null ? null : hold;
  F.canHold = canHold !== false;
  if (Array.isArray(queue)) F.queue = queue.slice();   // 空暂存位 hold 会从队列换入 next[0]
  F.b2b = false; F.combo = -1;
  F.stepPiece(null, { sideFlag: "A", vs: true });
  return F.lastLock || null;
}
function boardFromRows(str) {
  return str.split("/").map((row) => row.split("").map((ch) => (ch === "." ? null : ch)));
}

/* 1) TSD 槽：Hydrogen 计划 ["180","hard"] —— 修前提示 rot=0，修后 rot=2 */
{
  const b = blank();
  for (let c = 0; c < COLS; c++) { if (c !== 4) b[39][c] = "G"; if (c < 3 || c > 5) b[38][c] = "G"; }
  const st = {
    board: b, cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: "I", canHold: false,
    next: ["O", "O", "O", "O", "O"], pieces: 1, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
  const plan = planFn(st);
  chk("Hydrogen 在 180 TSD 局面输出 180", Array.isArray(plan) && plan.includes("180"), JSON.stringify(plan));
  const pv = preview(b.map((r) => r.slice()), { type: "T", rot: 0, x: 3, y: 20 }, plan, st.next, "I", 1, false);
  const lock = runField(b, { type: "T", rot: 0, x: 3, y: 20 }, plan, "I", false);
  chk("180 TSD：botPreview 首块 = rot2 @(3,37)", same(pose(pv && pv[0]), ["T", 2, 3, 37]), JSON.stringify(pv && pv[0]));
  chk("180 TSD：提示落点 = 引擎 Field 实际锁定姿态（rot2 @(3,37)，消 2 行）",
    same(pose(pv && pv[0]), pose(lock)) && lock.rot === 2 && lock.x === 3 && lock.y === 37 && lock.lines === 2,
    JSON.stringify({ preview: pv && pv[0], actual: lock }));
  const aFlip = byActions(b, "T", 0, 3, ["flip", "hard"], 20);
  chk("动作别名 flip 与 180 等价", same(pose(aFlip), ["T", 2, 3, 37]), JSON.stringify(aFlip));
}

/* 2) 直接转 180 会撞地：KICK_180 第二段向上抬 1 格后成功，再硬降到支撑位 y=36 */
{
  const b = blank();
  for (let c = 0; c < COLS; c++) b[39][c] = "G";
  const a = byActions(b, "T", 0, 3, ["180", "hard"], 37);
  const lock = runField(b, { type: "T", rot: 0, x: 3, y: 37 }, ["180", "hard"], null, true);
  chk("180 踢墙：撞地时走 KICK_180 抬升一段，最终 rot2 @(3,36)",
    same(pose(a), ["T", 2, 3, 36]), JSON.stringify({ fallbackNaive: ["T", 0, 3, 37], got: a }));
  chk("180 踢墙：提示姿态 = 引擎实际锁定姿态", same(pose(a), pose(lock)), JSON.stringify({ preview: a, actual: lock }));
}

/* 3) O 块 180：引擎原地成功但姿态/rot 不变；提示也不得改成 rot2 */
{
  const b = blank();
  const a = byActions(b, "O", 0, 4, ["180", "hard"], 20);
  const pv = preview(b.map((r) => r.slice()), { type: "O", rot: 0, x: 4, y: 20 }, ["180", "hard"], ["T", "I", "L", "J", "S"], null, 1, false);
  const lock = runField(b, { type: "O", rot: 0, x: 4, y: 20 }, ["180", "hard"], null, true);
  chk("O 块 180 保持 rot=0，提示落点 = 引擎实际姿态",
    same(pose(a), ["O", 0, 4, 38]) && same(pose(pv && pv[0]), pose(a)) && same(pose(lock), pose(a)),
    JSON.stringify({ preview: pv && pv[0], actual: lock }));
}

/* 4) 暂存位为空时主动 Hold：规划器首动作 hold → 换入 next[0]，提示必须推演换入块的真实落点
   历史问题：提示层遇到 holdType 为空就把 canHold 置 false 重新规划，练习开局暂存恒空 → 永远不提示 Hold。
   本夹具验证推演素材：Hydrogen 原计划 ["hold", ...] 的剩余动作本来就是按换入块生成的，
   botPreview 传 holdSpawn=换入块真实生成位后得到的是 O 的落点，且与引擎真实执行 hold+后续动作的锁定姿态一致。 */
{
  const EMPTY_ROWS = "........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........L./...L....L./L..L...LLL/G..LL..LLL/LGLLL.LLLL/..LGLLLLL./.GGGLLLLL./G..GLL.GGL/..L..LLLGL";
  const board = boardFromRows(EMPTY_ROWS);
  const cur = { type: "I", rot: 0, x: 3, y: BUF };
  const next = ["O", "T", "J", "I", "S"];
  const st = {
    board: board.map((r) => r.slice()), cur: { ...cur }, hold: null, canHold: true, next: next.slice(),
    pieces: 20, b2b: false, combo: -1, garbage: 0, garbageWaves: [], garbageOpp: 0, garbageOppWaves: [], lines: 0, vs: false,
  };
  const plan = planFn(st);
  chk("空暂存位：Hydrogen 首动作确实选 hold（换入 next[0]=O）", Array.isArray(plan) && plan[0] === "hold", JSON.stringify(plan));
  const incoming = next[0];
  const hs = { rot: 0, x: incoming === "O" ? 4 : 3, y: BUF };
  const pv = preview(board.map((r) => r.slice()), cur, plan, next.slice(), null, 1, false, { holdSpawn: hs });
  const lock = runField(board, cur, plan, null, true, next);
  chk("空暂存位 Hold：botPreview 消费首条 hold，从 O 的真实生成位推演 → O@(1,33)",
    same(pose(pv && pv[0]), ["O", 0, 1, 33]), JSON.stringify(pv && pv[0]));
  chk("空暂存位 Hold：提示推演落点 = 引擎真实执行 hold+后续动作的实际锁定姿态（类型/旋转/坐标一致，不是当前块 I）",
    same(pose(pv && pv[0]), pose(lock)) && lock.type === "O", JSON.stringify({ preview: pv && pv[0], actual: lock }));
}

/* 5) 随机盘面：Hydrogen 全量计划（含 hold/180/soft/ccw…）与 Quad 基线 */
function rnd(seed) { let s = seed >>> 0; return () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; }
{
  const r = rnd(424242);
  const types = "TILJOSZ";
  const stats = { h2: { tested: 0, bad: [] }, quad: { tested: 0, bad: [] } };
  for (let k = 0; k < 90; k++) {
    const bd = blank();
    const hmax = Math.floor(3 + r() * 12);
    for (let c = 0; c < COLS; c++) {
      const h = Math.floor(r() * (hmax + 1));
      for (let i = 0; i < h; i++) { if (r() < 0.2) continue; bd[39 - i][c] = r() < 0.3 ? "G" : "L"; }
    }
    const cur = types[Math.floor(r() * 7)];
    const next = Array.from({ length: 5 }, () => types[Math.floor(r() * 7)]);
    const hold = r() < 0.5 ? types[Math.floor(r() * 7)] : null;
    const canHold = r() < 0.8;
    const sx = cur === "O" ? 4 : 3;
    if (!h2box.api.eval("boardFitsOn")(bd, cur, 0, sx, BUF)) continue;
    const st = {
      board: bd.map((row) => row.slice()), cur: { type: cur, rot: 0, x: sx, y: BUF }, hold, canHold, next,
      pieces: 20, b2b: false, combo: -1, garbage: 0, garbageWaves: [], garbageOpp: 0, garbageOppWaves: [], lines: 0, vs: false,
    };
    for (const which of ["h2", "quad"]) {
      let pl = null;
      try { pl = which === "h2" ? planFn(st) : pbox.plan(st).plan; } catch (e) { pl = null; }
      if (!Array.isArray(pl) || !pl.length) continue;
      if (pl[0] === "hold" && (pl.length === 1 || hold == null)) continue;   // 空 Hold 换牌依赖真实队列顺序，不在本夹具范围
      let pv = null, lock = null;
      try { pv = preview(bd.map((row) => row.slice()), { type: cur, rot: 0, x: sx, y: BUF }, pl, next, hold, 1, false); } catch (e) { pv = null; }
      try { lock = runField(bd, { type: cur, rot: 0, x: sx, y: BUF }, pl, hold, canHold); } catch (e) { lock = null; }
      if (!lock || !pv || !pv[0]) continue;
      const s = stats[which]; s.tested++;
      if (!same(pose(pv[0]), pose(lock))) { if (s.bad.length < 5) s.bad.push({ k, cur, hold, plan: pl.join(" "), preview: pose(pv[0]), actual: pose(lock) }); }
    }
  }
  for (const which of ["h2", "quad"]) {
    const s = stats[which];
    chk(which + " 随机练习盘面：提示首块落点全部等于引擎实际锁定姿态（" + s.tested + " 局）",
      s.tested >= 30 && s.bad.length === 0, s.bad.length ? JSON.stringify(s.bad) : "mismatch=0");
  }
}

process.exit(ok ? 0 : 1);
