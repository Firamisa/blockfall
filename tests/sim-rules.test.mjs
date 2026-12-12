/* 模拟器规则对齐回归测试（Node，fast）
   ----------------------------------------------------------------------------
   引擎与 tools/sim/lib.mjs 的「0 消行 T-Spin」语义曾经不一致，会系统性高估 T-Spin 收益：
     · 引擎（玩家侧/BOT 侧一致）：0 消行（含 T-Spin）→ combo 归 -1，且吃下最老一波待受垃圾；
     · 旧 lib.mjs：0 消行 T-Spin → 保 combo、不吃垃圾。
   本测试固定住对齐后的语义，防止再分叉。exit: 0 通过；1 失败。 */
import { Field, SharedSeq, xorshift32, makeEngineBox, runGame, TOT, COLS } from "../tools/sim/lib.mjs";
import fs from "node:fs";
import vm from "node:vm";
import { grabFn, ROOT } from "../tools/sim/sandbox.mjs";
import path from "node:path";

const eng = makeEngineBox();
const seq = new SharedSeq(12345);
const garb = xorshift32(1);
const planner = { plan() { return ["hard"]; } };
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}
function blankField() {
  const F = new Field("A", seq, garb, planner, eng);
  for (let r = 0; r < TOT; r++) for (let c = 0; c < COLS; c++) F.board[r][c] = 0;
  return F;
}

/* 1) 0 消行 T-Spin：吃垃圾 + combo 归 -1 + 进 garbagePending */
{
  const F = blankField();
  F.combo = 3;
  F.atkQueue.push(4);
  F.cur = { type: "T", rot: 0, x: 3, y: 38 };
  F.detectSpin = () => ({ spin: true, mini: false });
  const taken0 = F.taken;
  F.lockPiece();
  chk("0 消 T-Spin 吃垃圾", F.taken - taken0 === 4, "taken+" + (F.taken - taken0));
  chk("0 消 T-Spin 复位 combo", F.combo === -1, "combo=" + F.combo);
  chk("0 消 T-Spin 进 garbagePending", F.garbagePending === 4, "pending=" + F.garbagePending);
}

/* 2) 普通 0 消行行为不变 */
{
  const F = blankField();
  F.combo = 2;
  F.atkQueue.push(3);
  F.cur = { type: "J", rot: 0, x: 3, y: 38 };
  F.detectSpin = () => ({ spin: false, mini: false });
  F.lockPiece();
  chk("普通 0 消行吃垃圾 + combo=-1", F.taken === 3 && F.combo === -1, "taken=" + F.taken + " combo=" + F.combo);
}

/* 3) 无待受垃圾时 0 消行 T-Spin：不吃，但 combo 仍归 -1 */
{
  const F = blankField();
  F.atkQueue.length = 0;
  F.combo = 5;
  F.cur = { type: "T", rot: 0, x: 3, y: 38 };
  F.detectSpin = () => ({ spin: true, mini: false });
  F.lockPiece();
  chk("无待受时 0 消 T-Spin 不吃、仍复位 combo", F.taken === 0 && F.combo === -1, "taken=" + F.taken + " combo=" + F.combo);
}

/* 4) engine.js 的共享 tSpinCornersOn（玩家/BOT 同一份）必须与规划器 bundle 的 botTCorners 完全同义
      （P2-1：单独加载 engine.js 的自建 harness 里 BOT 不再 ReferenceError，且 T-Spin 判定不漂移） */
{
  const engineSrc = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
  const bundleSrc = fs.readFileSync(path.join(ROOT, "src/shared/bot/35-ts-exec-routes.js"), "utf8");
  const ctx = { COLS, TOT, Math };
  vm.createContext(ctx);
  vm.runInContext(grabFn(bundleSrc, "botCellFilled") + "\n" + grabFn(bundleSrc, "botTCorners"), ctx);
  vm.runInContext(grabFn(engineSrc, "tSpinCornersOn"), ctx);
  const bt = ctx.botTCorners, bf = ctx.tSpinCornersOn;
  let s = 0x9e3779b9;
  const rand = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  let mismatch = 0, cases = 0;
  for (let t = 0; t < 200; t++) {
    const b = Array.from({ length: TOT }, () => Array.from({ length: COLS }, () => (rand() < 0.45 ? 1 : 0)));
    for (let rot = 0; rot < 4; rot++) {
      for (let i = 0; i < 8; i++) {
        cases++;
        const x = Math.floor(rand() * 8), y = Math.floor(rand() * 40);
        const a = bt(b, rot, x, y), c = bf(b, rot, x, y);
        if (a.filled !== c.filled || a.frontBoth !== c.frontBoth) mismatch++;
      }
    }
  }
  chk("引擎 tSpinCornersOn 与 bundle botTCorners 同义", mismatch === 0 && cases > 0, "cases=" + cases + " mismatch=" + mismatch);
}

/* 5) Hold 只重新生成块，不抬垃圾（与引擎统一规则） */
{
  const F = blankField();
  F.hold = "I";
  F.garbagePending = 4;
  F.doHold();
  const gRows = (bd) => { let n = 0; for (let r = 0; r < TOT; r++) { for (let c = 0; c < COLS; c++) if (bd[r][c]) { n++; break; } } return n; };
  chk("Hold 不抬垃圾（pending 保留）", gRows(F.board) === 0 && F.garbagePending === 4, "rows=" + gRows(F.board) + " pending=" + F.garbagePending);
  F.cur = null;
  F.spawn();
  chk("正常出块才抬垃圾", gRows(F.board) === 4, "rows=" + gRows(F.board));
}

/* 6) hard 之后的动作 = 下一块预输入（预旋转参与生成位判定） */
{
  let calls = 0;
  const seen = [];
  const planner = { plan(state) {
    calls++;
    seen.push(state.cur ? { rot: state.cur.rot, type: state.cur.type } : null);
    return calls === 1 ? ["hard", "cw"] : ["hard"];
  } };
  const F = new Field("A", new SharedSeq(777), xorshift32(3), planner, eng);
  for (let r = 0; r < TOT; r++) for (let c = 0; c < COLS; c++) F.board[r][c] = 0;
  /* 固定前两块：T → I（O 块旋转不改变 rot，不能用来验证预旋转） */
  F.queue = ["T", "I"]; F.queueEnd = [false, false];
  F.cur = null; F.spawn();          // 干净开局（构造时已 spawn，这里重置一手）
  F.stepPiece(null, {});            // 第一块 T：hard 后带 cw → 进 prePlan
  F.stepPiece(null, {});            // 第二块 I：spawn 应带预旋转（rot=1）
  chk("hard 后动作作为预输入（第二块 I rot=1）", seen.length >= 2 && seen[1] && seen[1].type === "I" && seen[1].rot === 1, JSON.stringify(seen.slice(0, 2)));
}

/* 7) 关闭同序列：两侧独立 7-bag，但同种子可复现 */
{
  const mk = () => { const rec = []; return { rec, planner: { plan(state) { rec.push(state.next.join("")); return ["hard"]; } } }; };
  const run = (separateBags) => {
    const a = mk(), b = mk();
    runGame({ seed: 424242, plannerA: a.planner, plannerB: b.planner, eng, maxPieces: 8, separateBags });
    return { recA: a.rec, recB: b.rec };
  };
  const sep = run(true);
  const sepAgain = run(true);
  const shared = run(false);
  const n = Math.min(sep.recA.length, sep.recB.length, 4);
  chk("独立序列可复现（同种子两次逐块一致）", n > 0 && sep.recA.slice(0, n).join("|") === sepAgain.recA.slice(0, n).join("|") &&
    sep.recB.slice(0, n).join("|") === sepAgain.recB.slice(0, n).join("|"));
  chk("独立序列：两侧序列不同", sep.recA.slice(0, n).join("|") !== sep.recB.slice(0, n).join("|"), sep.recA[0] + " / " + sep.recB[0]);
  const ns = Math.min(shared.recA.length, shared.recB.length, 4);
  chk("共享序列：两侧逐块相同", ns > 0 && shared.recA.slice(0, ns).join("|") === shared.recB.slice(0, ns).join("|"));
  chk("关闭同序列后与共享模式序列不同", sep.recA.slice(0, n).join("|") !== shared.recA.slice(0, n).join("|"));
}

/* 8) 无计划时默认 hard 兜底（不会原地空等） */
{
  const F = new Field("A", new SharedSeq(99), xorshift32(5), { plan() { return []; } }, eng);
  for (let r = 0; r < TOT; r++) for (let c = 0; c < COLS; c++) F.board[r][c] = 0;
  F.cur = null; F.spawn();
  F.stepPiece(null, {});
  chk("无计划默认硬降", F.pieces === 1, "pieces=" + F.pieces);
}

console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
