/* 软降「被挡后恢复立即补落」（Node，fast）
   ----------------------------------------------------------------------------
   按住软降时方块本来被挡住（grounded=true）；一旦横移 / 旋转 / 局面变化
   重新出现下落空间，应立刻补落 1 格（不等 SDF），然后重新按 SDF 计时。
   这里直接抽引擎里的 softDropCatchUp / playerCanFall 跑。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabFn, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}
function makeCtx() {
  const ctx = {
    console, Math,
    held: { soft: false },
    cur: { x: 0, y: 0 },
    clearing: false,
    grounded: false,
    gravityAcc: 123,
    softCatchUpFrame: false,
    drops: 0,
    dropOk: true,
    canFall: true,
    is20G: false,
    is20GGravity() { return ctx.is20G; },
    playerCanFall() { return ctx.canFall; },
    PLAYER_FIELD_ADAPTER: {
      dropOne() { if (!ctx.dropOk) return false; ctx.drops++; return true; },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(grabFn(ENG, "softDropCatchUp"), ctx, { filename: "engine-softdrop-catchup.js" });
  return ctx;
}

{
  const c = makeCtx();
  c.held.soft = true; c.grounded = true; c.canFall = true;
  const ret = vm.runInContext("softDropCatchUp()", c);
  chk("被挡后恢复可下落：立即补落一格", ret === true && c.drops === 1,
    "ret=" + ret + " drops=" + c.drops);
  chk("补落后重新按 SDF 计时（gravityAcc=0、本帧不再叠加 dt）、不再算贴地", c.gravityAcc === 0 && c.softCatchUpFrame === true && c.grounded === false,
    "acc=" + c.gravityAcc + " grounded=" + c.grounded);
}
{
  const c = makeCtx();
  c.held.soft = true; c.grounded = true; c.canFall = false;
  const ret = vm.runInContext("softDropCatchUp()", c);
  chk("仍被挡住：不补落", ret === false && c.drops === 0 && c.gravityAcc === 123,
    "ret=" + ret + " drops=" + c.drops);
}
{
  const c = makeCtx();
  c.held.soft = true; c.grounded = false; c.canFall = true;
  const ret = vm.runInContext("softDropCatchUp()", c);
  chk("本来就在空中：不触发“恢复补落”", ret === false && c.drops === 0);
}
{
  const c = makeCtx();
  c.held.soft = false; c.grounded = true; c.canFall = true;
  const ret = vm.runInContext("softDropCatchUp()", c);
  chk("没按软降：不补落", ret === false && c.drops === 0);
}

/* 横移每格都触发补落，但同一帧最多掉 1 格（不会一次掉好几格） */
function makeLoopCtx() {
  const ctx = {
    console, Math,
    COLS: 10,
    held: {
      L: { down: true, downAt: 0, t: 100, next: 0, blocked: false, tap: false, dcdUntil: 0 },
      R: { down: false, downAt: 0, t: 0, next: 0, blocked: false, tap: false, dcdUntil: 0 },
      active: "L", soft: true,
    },
    tune: { arr: 0 },
    forceLock: false,
    clearing: false,
    cur: { x: 5, y: 10 },
    grounded: true,
    gravityAcc: 123,
    softCatchUpFrame: false,
    moves: 0,
    drops: 0,
    is20G: false,
    is20GGravity() { return ctx.is20G; },
    gameNow: () => 0,
    retryTapBuffer() {},
  };
  /* 列 5..9 在 y>=11 有地形；3..4 是空档；y>=20 是底 */
  ctx.canFallAt = function (x, y) {
    if (y >= 20) return false;
    return !(x >= 5 && y >= 11);
  };
  ctx.playerCanFall = function () { return ctx.canFallAt(ctx.cur.x, ctx.cur.y); };
  ctx.tryMove = function (dx) {
    const nx = ctx.cur.x + dx;
    if (nx < 0 || nx >= ctx.COLS) return false;
    ctx.moves++; ctx.cur.x = nx; return true;
  };
  ctx.PLAYER_FIELD_ADAPTER = {
    dropOne() {
      if (!ctx.canFallAt(ctx.cur.x, ctx.cur.y)) return false;
      ctx.cur.y++; ctx.drops++; return true;
    },
  };
  vm.createContext(ctx);
  vm.runInContext(
    grabFn(ENG, "stepHorizontalMoves") + "\n" + grabFn(ENG, "softDropCatchUp"),
    ctx,
    { filename: "engine-softdrop-loop.js" }
  );
  return ctx;
}
{
  const c = makeLoopCtx();
  vm.runInContext("stepHorizontalMoves()", c);
  chk("横移每格触发补落：离开支撑面立刻落 1 格", c.drops === 1 && c.cur.y === 11,
    "drops=" + c.drops + " y=" + c.cur.y);
  chk("同一帧不会一次掉好几格（后续横移不再触发）", c.moves === 5 && c.cur.x === 0,
    "moves=" + c.moves + " x=" + c.cur.x);
  chk("补落后开始按 SDF 计时（gravityAcc=0）", c.gravityAcc === 0, "acc=" + c.gravityAcc);
}

/* 20G 自然重力：补落直接落到支撑面（不显示逐格过程） */
function make20GCtx() {
  const ctx = {
    console, Math,
    TOT: 40,
    held: { soft: false },
    cur: { x: 0, y: 10 },
    clearing: false,
    grounded: true,
    gravityAcc: 123,
    softCatchUpFrame: false,
    drops: 0,
    dropLimit: 4,
    is20GGravity() { return true; },
    playerCanFall() { return ctx.drops < ctx.dropLimit; },
    PLAYER_FIELD_ADAPTER: {
      dropOne() {
        if (ctx.drops >= ctx.dropLimit) return false;
        ctx.drops++; return true;
      },
    },
  };
  vm.createContext(ctx);
  vm.runInContext(grabFn(ENG, "softDropCatchUp"), ctx, { filename: "engine-softdrop-20g.js" });
  return ctx;
}
{
  const c = make20GCtx();
  const ret = vm.runInContext("softDropCatchUp()", c);
  chk("20G：补落直接落到支撑面（不是只掉 1 格）", ret === true && c.drops === 4,
    "ret=" + ret + " drops=" + c.drops);
  chk("20G：落完后算贴地、SDF 计时清零", c.grounded === true && c.gravityAcc === 0,
    "grounded=" + c.grounded + " acc=" + c.gravityAcc);
}

if (!ok) process.exit(1);
console.log("PASS 软降补落（被挡恢复立即落；普通重力一帧最多一格；20G 直接落地）");
