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

if (!ok) process.exit(1);
console.log("PASS PPS 控速：攻击 500ms 待生效 + 可抵消 + 到点进攻击条");
