/* 人机对战 PPS 控速：混战规则的 500ms 攻击生效延迟（Node，fast）
   ----------------------------------------------------------------------------
   攻击先进入待生效队列，vsActiveMs 走到 +500ms 才并进攻击条；
   待生效期间可以被自己的消行抵消，0 消行落块只吃已生效的波。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabDecl, grabFn, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

function makeCtx() {
  const c = {
    console, Math, Number,
    window: {},
    playerAtk: [], botAtk: [],
    playerAtkStaged: [], botAtkStaged: [],
    vsActiveMs: 0,
    ppsAtkStagedMode: () => true,
    vsTraceEvent: () => {},
  };
  vm.createContext(c);
  vm.runInContext(
    grabDecl(ENG, "VERSUS_PPS_ATK_DELAY_MS") + "\n" +
    grabFn(ENG, "atkTotal") + "\n" +
    grabFn(ENG, "cancelAtk") + "\n" +
    grabFn(ENG, "atkStageWave") + "\n" +
    grabFn(ENG, "atkMatureQueue") + "\n" +
    grabFn(ENG, "stageAtk") + "\n" +
    grabFn(ENG, "cancelStagedAtk") + "\n" +
    grabFn(ENG, "matureAtkStaged") + "\n" +
    grabFn(ENG, "resolveAttack"),
    c,
    { filename: "engine-pps-atk.js" }
  );
  return c;
}
function run(c, code) { return vm.runInContext(code, c); }

{
  const c = makeCtx();
  run(c, "resolveAttack(playerAtk, botAtk, 4)");
  chk("玩家攻击先进 BOT 的待生效队列（不立刻进攻击条）",
    c.botAtk.length === 0 && c.botAtkStaged.length === 1 && c.botAtkStaged[0].rows === 4 &&
    c.botAtkStaged[0].at === 500,
    "botAtk=" + c.botAtk.length + " staged=" + JSON.stringify(c.botAtkStaged));
  c.vsActiveMs = 499; run(c, "matureAtkStaged()");
  chk("499ms 时还没生效", c.botAtk.length === 0, "botAtk=" + c.botAtk.length);
  c.vsActiveMs = 500; run(c, "matureAtkStaged()");
  chk("500ms 后并进攻击条", c.botAtk.length === 1 && c.botAtk[0] === 4 && c.botAtkStaged.length === 0,
    "botAtk=" + JSON.stringify(c.botAtk));
}

{
  const c = makeCtx();
  c.playerAtkStaged = [{ rows: 4, at: 500 }];
  run(c, "resolveAttack(playerAtk, botAtk, 3)");
  chk("自己的消行可以抵消待生效攻击（先不发给对手）",
    c.playerAtkStaged.length === 1 && c.playerAtkStaged[0].rows === 1,
    "staged=" + JSON.stringify(c.playerAtkStaged));
}

{
  const c = makeCtx();
  c.playerAtk = [2];
  c.playerAtkStaged = [{ rows: 3, at: 500 }];
  run(c, "resolveAttack(playerAtk, botAtk, 4)");
  chk("抵消顺序：先生效的 2 行，再待生效的 2 行，剩 1 行留在待生效",
    c.playerAtkStaged.length === 1 && c.playerAtkStaged[0].rows === 1 && c.botAtkStaged.length === 0,
    "staged=" + JSON.stringify(c.playerAtkStaged));
}

{
  const c = makeCtx();
  run(c, "resolveAttack(botAtk, playerAtk, 6)");
  c.vsActiveMs = 500; run(c, "matureAtkStaged()");
  chk("BOT 攻击同样延迟 500ms 后进入玩家攻击条",
    c.playerAtk.length === 1 && c.playerAtk[0] === 6,
    "playerAtk=" + JSON.stringify(c.playerAtk));
}

/* ---------- 精确统一战斗时钟：两侧同刻入队得到同一 at；到点由下一次同步立即结算，不靠帧相位 ---------- */
function makeClockCtx() {
  const c = {
    console, Math, Number, isFinite,
    window: {}, document: { hidden: false },
    versusMode: () => true, meleeMode: () => false,
    running: false, paused: false, over: false, countdownActive: false,
    playerAtk: [], botAtk: [], playerAtkStaged: [], botAtkStaged: [],
    vsActiveMs: 0, vsClockAnchorReal: null, vsClockWasActive: false,
    ppsAtkStagedMode: () => true, vsTraceEvent: () => {},
  };
  let realNow = 0;
  c.gameNow = () => realNow;
  vm.createContext(c);
  vm.runInContext(
    grabDecl(ENG, "VERSUS_PPS_ATK_DELAY_MS") + "\n" +
    grabFn(ENG, "atkTotal") + "\n" +
    grabFn(ENG, "cancelAtk") + "\n" +
    grabFn(ENG, "atkStageWave") + "\n" +
    grabFn(ENG, "atkMatureQueue") + "\n" +
    grabFn(ENG, "stageAtk") + "\n" +
    grabFn(ENG, "cancelStagedAtk") + "\n" +
    grabFn(ENG, "matureAtkStaged") + "\n" +
    grabFn(ENG, "versusCombatClockActive") + "\n" +
    grabFn(ENG, "versusClockSync") + "\n" +
    grabFn(ENG, "versusSyncCombatClock") + "\n" +
    grabFn(ENG, "resolveAttack"),
    c, { filename: "engine-versus-clock.js" });
  return { c, setNow(v) { realNow = v; } };
}
{
  const A = makeClockCtx(), B = makeClockCtx();
  for (const { c, setNow } of [A, B]) { c.running = true; setNow(1000); run(c, "versusSyncCombatClock()"); setNow(1010.25); }
  /* 两种出招方在各自的干净对局里、同一 realNow 1010.25 出手；不混在一起是为了避免 BOT 用自己的攻击抵消自己刚收到的 staged，那是另一条正确规则。 */
  run(A.c, "resolveAttack(playerAtk, botAtk, 4)");   // 玩家此刻产生 4 行 → 进 BOT staged
  run(B.c, "resolveAttack(botAtk, playerAtk, 3)");   // BOT 同刻产生 3 行 → 进玩家 staged
  chk("精确时钟：玩家/BOT 在同一个 realNow 下按同一个 vsActiveMs 记录到期时刻（+500，保留小数）",
    A.c.botAtkStaged.length === 1 && A.c.botAtkStaged[0].rows === 4 && A.c.botAtkStaged[0].at === 510.25 &&
    B.c.playerAtkStaged.length === 1 && B.c.playerAtkStaged[0].rows === 3 && B.c.playerAtkStaged[0].at === 510.25 &&
    A.c.vsActiveMs === 10.25 && B.c.vsActiveMs === 10.25,
    `A.active=${A.c.vsActiveMs} A.botStaged=${JSON.stringify(A.c.botAtkStaged)} B.active=${B.c.vsActiveMs} B.playerStaged=${JSON.stringify(B.c.playerAtkStaged)}`);
  for (const { setNow } of [A, B]) setNow(1510.249);
  run(A.c, "versusSyncCombatClock()"); run(B.c, "versusSyncCombatClock()");
  chk("精确时钟：到期前 0.001ms 两方都仍在 staged，不靠下一帧 tick 提前或推迟",
    A.c.botAtk.length === 0 && B.c.playerAtk.length === 0 && A.c.botAtkStaged.length === 1 && B.c.playerAtkStaged.length === 1,
    `A.botActive=${JSON.stringify(A.c.botAtk)} B.playerActive=${JSON.stringify(B.c.playerAtk)}`);
  for (const { setNow } of [A, B]) setNow(1510.25);
  run(A.c, "versusSyncCombatClock()"); run(B.c, "versusSyncCombatClock()");
  chk("精确时钟：到期等号时刻下一次同步立即分别转入 BOT/玩家 active（同一个截止时间）",
    JSON.stringify(A.c.botAtk) === "[4]" && A.c.botAtkStaged.length === 0 && JSON.stringify(B.c.playerAtk) === "[3]" && B.c.playerAtkStaged.length === 0,
    `A.active=${A.c.vsActiveMs} A.bot=${JSON.stringify(A.c.botAtk)} B.active=${B.c.vsActiveMs} B.player=${JSON.stringify(B.c.playerAtk)}`);

  const { c, setNow } = A;
  setNow(2000);
  run(c, "versusSyncCombatClock()");
  const beforePause = c.vsActiveMs;
  c.paused = true; setNow(2100);
  run(c, "versusClockSync()");
  setNow(2500);
  run(c, "versusClockSync()");
  const duringPause = c.vsActiveMs;
  c.paused = false;
  run(c, "versusClockSync()");
  const afterResume = c.vsActiveMs;
  setNow(2512.5);
  run(c, "versusClockSync()");
  chk("精确时钟：暂停期间不累计，恢复后只加真实活动增量（12.5ms），不补暂停时长",
    duringPause === beforePause && afterResume === beforePause && Math.abs(c.vsActiveMs - (beforePause + 12.5)) < 1e-9,
    `before=${beforePause} paused=${duringPause} resumed=${afterResume} after12.5=${c.vsActiveMs}`);
}
{
  const { c, setNow } = makeClockCtx();
  c.running = true; setNow(0); run(c, "versusClockSync()");
  setNow(100);
  run(c, "atkStageWave(playerAtkStaged, 2, versusSyncCombatClock(), VERSUS_PPS_ATK_DELAY_MS)");
  setNow(599.5); run(c, "versusSyncCombatClock()");
  const before = c.playerAtk.length === 0;
  setNow(600); run(c, "versusSyncCombatClock()");
  chk("任意小数帧间时刻同步即可精确成熟：stage@100 → due600；599.5 未到，600.0 到点立即 active",
    before && JSON.stringify(c.playerAtk) === "[2]" && c.playerAtkStaged.length === 0, `active=${JSON.stringify(c.playerAtk)}`);
}

if (!ok) process.exit(1);
console.log("PASS PPS 控速：精确统一战斗时钟 + 500ms 待生效 + 可抵消 + 到点进攻击条");
