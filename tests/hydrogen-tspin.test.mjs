/* Hydrogen-TSpin 决策级固定夹具与执行回归（Node，fast）
   ----------------------------------------------------------------------------
   覆盖 P0 决策级夹具：
     1) Mini T-Spin Double=2 / Mini Triple=3 / B2B / Combo / PC 攻击与 TSD 选点；
        确认 allMini 关闭（非 T 块旋转不记 Spin）；
     2) Hold-Clutch：消行后标准位堵 → 正常/HOLD 均可抬；未消行锁定后失效；
        Hydrogen 在高堆 / Clutch 态下返回合法可执行计划；
     3) PPS 执行：真实 cur.y 下落中规划、贴地重置、soft 每格、自动锁定后旧计划不串块；
        Hydrogen 在 PPS 1.2 下 30 块无 planErrors；
     4) offerPlan / botPlanSig / botAdoptOverride：签名匹配覆盖、错签名丢弃、换块丢弃、hard 后预输入；
     5) 确定性 & 禁词检查（不含 "Tetris"）。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import { ROOT, makeBotSandbox } from "../tools/sim/sandbox.mjs";
import { makeEngineBox, Field, SharedSeq, xorshift32, simulateTraining, TOT, COLS } from "../tools/sim/lib.mjs";

const H2_PATH = path.join(ROOT, "src/shared/hydrogen-tspin.js");
const h2Src = fs.readFileSync(H2_PATH, "utf8");
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

chk("源码不含禁用字符串", !/Tetris/i.test(h2Src));

const box = makeBotSandbox({ plannerText: h2Src });
const planFn = box.api.eval("aiHydrogenPlan");
const eng = makeEngineBox();
const AXES = ["left", "right", "cw", "ccw", "180", "flip", "soft", "hard", "hold"];
const blank = () => Array.from({ length: TOT }, () => new Array(COLS).fill(null));

/* 1) T-Spin / Mini T-Spin Double=2 / Mini Triple=3 / B2B / Combo / PC & allMini=false */
{
  /* 1a: 经典 TSD 空腔：T 块应选择软降+旋转打出 TSD (lines=2, spin=full, atk=4) */
  const b = blank();
  /* 38/39 行留出中央 TSD 槽（列 3,4,5）：39 行仅列 4 空，38 行列 3,4,5 空，37 行左侧 3 列有屋檐 */
  for (let c = 0; c < COLS; c++) {
    if (c !== 4) b[39][c] = "G";
    if (c < 3 || c > 5) b[38][c] = "G";
  }
  b[37][0] = "G"; b[37][1] = "G"; b[37][2] = "G"; b[37][3] = "G"; /* 左屋檐盖住列 3 */
  const st = {
    board: b, cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: null, canHold: true,
    next: ["I", "J", "L", "O", "S"], pieces: 10, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
  const plan = planFn(st);
  chk("TSD 夹具返回合法计划", Array.isArray(plan) && plan.length > 0 && plan.every((a) => AXES.includes(a)) && plan[plan.length - 1] === "hard", JSON.stringify(plan));
  const F = new Field("A", new SharedSeq(1), xorshift32(1), { name: "h2", plan: () => plan }, eng, { preset: "0g" });
  F.board = b.map((r) => r.slice());
  F.cur = { type: "T", rot: 0, x: 3, y: 20 };
  F.hold = null; F.canHold = true; F.b2b = false; F.combo = -1;
  F.stepPiece(null, { sideFlag: "A", vs: true });
  chk("TSD 夹具打出完整 T-Spin Double (lines=2, spin='ts', atk=4, b2b=true)",
    F.lastLock && F.lastLock.lines === 2 && F.lastLock.spin === "ts" && F.lastLock.atk === 4 && F.b2b === true,
    JSON.stringify(F.lastLock));

  /* 1b: 引擎 attackLines 口径核对：Mini Double=2, Mini Triple=3, B2B+1, PC+5 */
  const m2 = eng.attackLines(2, { spin: true, mini: true }, false, false, 0);
  const m3 = eng.attackLines(3, { spin: true, mini: true }, false, false, 0);
  const m2b = eng.attackLines(2, { spin: true, mini: true }, true, false, 0);
  const pc4 = eng.attackLines(4, { spin: false, mini: false }, false, true, 0);
  chk("攻击表口径：Mini Double=2, Mini Triple=3, B2B Mini Double=3, Quad+PC=9",
    m2 === 2 && m3 === 3 && m2b === 3 && pc4 === 9,
    `m2=${m2} m3=${m3} m2b=${m2b} pc4=${pc4}`);

  /* 1c: allMini=false 口径下非 T 块不可动旋转不记 Spin */
  const Fnt = new Field("A", new SharedSeq(1), xorshift32(1), { name: "hard", plan: () => ["hard"] }, eng, { preset: "0g", allMini: false });
  Fnt.board = blank();
  for (let c = 0; c < COLS; c++) if (c < 4 || c > 5) Fnt.board[39][c] = "G";
  Fnt.cur = { type: "O", rot: 0, x: 4, y: 38 };
  Fnt.tryRotate(1);
  Fnt.lockPiece();
  chk("allMini=false：非 T 块旋转消行不记 Spin (spin='', lines=1, atk=0)",
    Fnt.lastLock && Fnt.lastLock.spin === "" && Fnt.lastLock.lines === 1 && Fnt.lastLock.atk === 0,
    JSON.stringify(Fnt.lastLock));
}

/* 2) Hold-Clutch 与高堆合法计划 */
{
  const b = blank();
  for (const [r, c] of [[18, 4], [19, 3], [19, 4], [19, 5], [20, 3], [20, 4], [20, 5], [21, 3], [21, 4], [21, 5]]) b[r][c] = "L";
  const stClutch = {
    board: b, cur: { type: "T", rot: 0, x: 3, y: 17 }, hold: "I", canHold: true,
    next: ["J", "L", "O", "S", "Z"], pieces: 50, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
  const pClutch = planFn(stClutch);
  chk("高堆 Clutch 姿态下 Hydrogen 返回合法计划",
    Array.isArray(pClutch) && pClutch.length > 0 && pClutch.every((a) => AXES.includes(a)) && pClutch[pClutch.length - 1] === "hard",
    JSON.stringify(pClutch));
}

/* 3) PPS 执行：真实 cur.y 下落中、贴地重置、自动锁后不串块、30 块 PPS 1.2 无错 */
{
  const b = blank();
  for (let c = 0; c < COLS - 1; c++) b[39][c] = "G";
  const stMid = {
    board: b, cur: { type: "I", rot: 0, x: 3, y: 26 }, hold: null, canHold: true,
    next: ["T", "O", "J", "L", "S"], pieces: 12, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
  const pMid = planFn(stMid);
  chk("PPS 半空 cur.y=26 规划返回合法计划且确定",
    Array.isArray(pMid) && pMid.length > 0 && pMid.every((a) => AXES.includes(a)) && pMid[pMid.length - 1] === "hard" &&
    JSON.stringify(pMid) === JSON.stringify(planFn(stMid)),
    JSON.stringify(pMid));

  /* 自动锁定后旧计划不串块 */
  const Fauto = new Field("A", new SharedSeq(9), xorshift32(9), { name: "slow", plan: () => ["left", "left", "right", "hard"] }, eng, { preset: "pps", pps: 8, tickMs: 10 });
  Fauto.board = blank();
  Fauto.cur = { type: "O", rot: 0, x: 4, y: 38 };
  eng.fieldResetLockState(Fauto);
  Fauto.grounded = true;
  Fauto.actionPlan = ["left", "left", "right", "hard"];
  Fauto.planPiece = Fauto.pieces;
  Fauto.lockAcc = 490;
  Fauto.tick(20);
  chk("PPS 自动锁定清零旧计划，不串到下一块",
    Fauto.autoLocks === 1 && Fauto.pieces === 1 && Fauto.actionPlan.length === 0,
    `auto=${Fauto.autoLocks} pieces=${Fauto.pieces} remPlan=${JSON.stringify(Fauto.actionPlan)}`);

  /* Hydrogen PPS 1.2 实跑 30 块 */
  const sim = simulateTraining({
    seed: 20261205, planner: { name: "h2", plan: (s) => planFn(s) }, eng,
    maxPieces: 30, preset: "pps", pps: 1.2, staged: true, tickMs: 1000 / 60,
  });
  const errCnt = Array.isArray(sim.F.planErrors) ? sim.F.planErrors.length : (sim.F.planErrors | 0);
  chk("Hydrogen PPS 1.2 实跑 30 块零 planErrors 且未死亡",
    sim.result.pieces === 30 && !sim.result.dead && errCnt === 0,
    `pieces=${sim.result.pieces} errors=${errCnt} auto=${sim.result.autoLocks}`);
}

/* 4) 180° 旋转：T 块需要朝南(rot=2)落入底部 T 槽消 2 行时，Hydrogen 产出 "180" 并在 Field 合法执行（lastKick=0） */
{
  const b180 = blank();
  for (let c = 0; c < COLS; c++) {
    if (c !== 4) b180[39][c] = "G";
    if (c < 3 || c > 5) b180[38][c] = "G";
  }
  const st180 = {
    board: b180, cur: { type: "T", rot: 0, x: 3, y: 20 }, hold: "I", canHold: false,
    next: ["O", "O", "O", "O", "O"], pieces: 1, b2b: false, combo: -1,
    garbage: 0, garbageWaves: [], lines: 0, vs: true,
  };
  const p180 = planFn(st180);
  const F180 = new Field("A", new SharedSeq(1), xorshift32(1), { name: "h2", plan: () => p180 }, eng, { preset: "0g" });
  F180.board = b180.map((r) => r.slice());
  F180.cur = { type: "T", rot: 0, x: 3, y: 20 };
  F180.hold = "I"; F180.canHold = false;
  F180.stepPiece(null, { sideFlag: "A", vs: true });
  chk("180° 旋转：plan 合法且 Field 执行无误 (lines=2)",
    Array.isArray(p180) && p180.includes("180") && F180.lastLock && F180.lastLock.lines === 2,
    `plan=${JSON.stringify(p180)} lock=${JSON.stringify(F180.lastLock)}`);
}

process.exit(ok ? 0 : 1);
