/* 玩家 / BOT 落块规则一致性回归（Node，fast）
   ----------------------------------------------------------------------------
   固定 2026-12-19 用户判定后的口径：
     · 自然重力下落与显式软降都走 fieldAfterDescend：lastAction=fall、新最低行补满锁定重置；
     · BOT 与玩家共用 fieldTouchLockReset / fieldStepForcedFall：15 次重置、耗尽强制下压 / 原地锁定；
     · 消行后都走 fieldStepSpawnWindow：先消行动画，塌陷后仍等待完整 spawnWait；
     · BOT 支持 180°（KICK_180 六段测试，lastKick=0，O 块原地成功并消耗重置）。
   直接切当前 src/shared/engine.js 的真实函数与 makeBotField 执行。
   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabFn, grabDecl, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

function makeCtx() {
  const parts = [];
  for (const d of ["COLS", "FIELD_ROWS", "BUF", "TOT", "TYPES", "BASE_MATRIX", "COLOR", "MAX_FALL", "MIN_FALL_MS",
    "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "KICK_180", "CLEAR_WORD"]) parts.push(grabDecl(ENG, d));
  const k = ENG.indexOf("const SHAPES = {};");
  if (k < 0) throw new Error("SHAPES block not found");
  parts.push(ENG.slice(k, ENG.indexOf("function occupied(", k)));
  for (const f of ["rotateMatrix", "kickTable", "occupied", "boardFitsOn", "tSpinCornersOn",
    "isImmobileOn", "detectSpinOn", "spinDisplayText", "spinColorOf", "writePieceCellsOn",
    "sfxComboAttack", "attackLines", "atkTotal", "stackHeight", "makeBotField",
    "fieldTakePreRot", "fieldFlushPreToPlan", "fieldStepFall", "fieldStepSpawnWindow",
    "softDropIntervalMs", "softFallIntervalMs", "botActionTickMs",
    "fieldLowestRow", "fieldResetLockState", "fieldAfterDescend", "fieldSoftDropAction", "fieldTouchLockReset",
    "fieldExhaustLockResets", "fieldStepForcedFall", "fieldMoveHorizontal", "fieldTryRotate"]) parts.push(grabFn(ENG, f));

  const ctx = {
    console, Math, JSON, Array, Object, String, Number, Boolean, Error, Date,
    isFinite, parseInt, parseFloat,
    document: { createElement: () => ({ textContent: "", appendChild() {} }), createTextNode: () => ({}) },
    window: {},
    tune: { sound: false, spawnWait: 80, srsPlus: true, resets: 15, lock: 500, allMini: false, sdf: 30 },
    versusMode: () => true,
    endlessRules: () => false,
    meleeMode: () => false,
    versusPreset: () => "pps",
    labSameSeq: false, seqNext: () => "I", seqCursor: { B: { pos: 0 }, P: { pos: 0 } },
    botBagRand: () => 0.5, garbRand: () => 0.5, bagSeedActive: () => 1,
    resetLimit: () => ctx.tune.resets,
    lockDelayMs: () => ctx.tune.lock,
    speedMs: () => 1000,
    clearDelayMs: () => 220,
    turnSpawnBlockedFor: () => false,
    vsStats: { P: { clear: [] }, B: { clear: [], pieces: 0, lines: 0, atk: 0, taken: 0, spin: 0, maxH: 0 } },
    playerAtk: [], botAtk: [], botGarbagePending: 0,
    botTakeGarbage() {}, resolveAttack() {}, vsLogEvent() {}, playerTakeGarbage() {},
    botPlayLog: [], botBoardLines: () => [], botTraceGet: () => null, botTraceEnd() {}, botTraceBegin() {}, botCheckPreview() {},
    sfxClear() {}, sfxCymbal() {}, sfxCombo() {}, sfxPerfectClear() {}, sfxLock() {},
    el: () => null,
  };
  vm.createContext(ctx);
  vm.runInContext(parts.join("\n"), ctx, { filename: "engine-field-parity.js" });
  const api = vm.runInContext("({ TOT: TOT, COLS: COLS, occupied: occupied, makeBotField: makeBotField, fieldLowestRow: fieldLowestRow })", ctx);
  Object.assign(ctx, api);
  ctx.blank = () => Array.from({ length: ctx.TOT }, () => new Array(ctx.COLS).fill(0));
  return ctx;
}
function botField(ctx, gravity = true) {
  const F = ctx.makeBotField({ gravity, sound: false, clearInfo: false, log: false });
  F.board = ctx.blank();
  F.dead = false; F.clearing = null; F.clearAcc = 0; F.spawnWait = null; F.spawnHold = false;
  F.gravityOn = gravity; F.gravAcc = 0; F.lockAcc = 0; F.grounded = false;
  F.lockResets = 0; F.lockFloorRow = 0; F.forcedFall = false; F.forceLock = false;
  F.lastAction = "spawn"; F.lastKick = 0; F.b2b = false; F.combo = -1;
  return F;
}

/* 1) 自然重力与显式 soft 走同一规则：lastAction=fall、新最低行刷新并补满重置 */
{
  const ctx = makeCtx();
  const G = botField(ctx, true);
  G.cur = { type: "T", rot: 0, x: 3, y: 20 };
  G.lastAction = "rotate"; G.lastKick = 0;
  G.lockResets = 6; G.lockAcc = 320;
  G.update(1000);
  const naturalLow = ctx.fieldLowestRow(G.cur);
  chk("BOT 自然重力下落一格：y+1 且 lastAction=fall", G.cur.y === 21 && G.lastAction === "fall" && G.grounded === false,
    `y=${G.cur.y} action=${G.lastAction} grounded=${G.grounded}`);
  chk("自然重力落到新最低行：补满锁定重置并清 lockAcc", naturalLow === G.lockFloorRow && G.lockResets === 0 && G.lockAcc === 0,
    `low=${naturalLow} floor=${G.lockFloorRow} resets=${G.lockResets} lockAcc=${G.lockAcc}`);
  const satisfied = G.drop();
  chk("同一帧自然重力已下落一格后，BOT soft 的这一步由重力满足、不再叠加第二格",
    G.cur.y === 21 && satisfied === true && G.gravAcc === 0,
    `y=${G.cur.y} ret=${satisfied} acc=${G.gravAcc}`);
  const cadenceSoft = ctx.botActionTickMs("soft", 30), cadenceOther = ctx.botActionTickMs("left", 30);
  const playerSoftBefore = ctx.softDropIntervalMs(), playerSoft30 = ctx.softFallIntervalMs();
  ctx.tune.sdf = 5;
  const playerSoft5 = ctx.softDropIntervalMs();
  const cadenceSoftAfterSdf = ctx.botActionTickMs("soft", 30);
  const cadenceSoft60 = ctx.botActionTickMs("soft", 60), cadenceOther60 = ctx.botActionTickMs("hard", 60);
  ctx.tune.sdf = 30;
  chk("BOT 所有动作统一基础节拍：默认 soft 与其它动作同为30ms，不再跟随玩家 SDF；传入60时也同为60ms",
    cadenceSoft === 30 && cadenceOther === 30 && cadenceSoftAfterSdf === 30 &&
    cadenceSoft60 === 60 && cadenceOther60 === 60 &&
    playerSoft30 === playerSoftBefore && playerSoft5 === 5 && cadenceSoftAfterSdf !== playerSoft5,
    `soft=${cadenceSoft}/${cadenceSoftAfterSdf} other=${cadenceOther} soft60=${cadenceSoft60} other60=${cadenceOther60} playerSoft=${playerSoftBefore}->${playerSoft5}`);

  /* 在 T 块周围补实角：若仍保留 rotate 会判 T-Spin；实际自然下落已置 fall，必须不算。 */
  for (const [r, c] of [[21, 3], [21, 5], [23, 3], [23, 5]]) G.board[r][c] = 1;
  const asRotate = ctx.detectSpinOn(G.board, G.cur.type, G.cur.rot, G.cur.x, G.cur.y, "rotate", 0, false);
  const asActual = ctx.detectSpinOn(G.board, G.cur.type, G.cur.rot, G.cur.x, G.cur.y, G.lastAction, G.lastKick, false);
  chk("自然落下一格后不保留旋转 Spin 判定", asRotate.spin === true && asActual.spin === false,
    `rotate=${asRotate.spin} actual=${asActual.spin}`);

  const S = botField(ctx, true);
  S.cur = { type: "T", rot: 0, x: 3, y: 20 };
  S.lastAction = "rotate"; S.lockResets = 6; S.lockAcc = 320;
  const ok = S.drop();
  chk("BOT 显式 soft 与自然重力结果一致", ok === true && S.cur.y === G.cur.y - 0 && S.lastAction === "fall" &&
    S.lockFloorRow === naturalLow && S.lockResets === 0 && S.lockAcc === 0,
    `drop=${ok} y=${S.cur.y} action=${S.lastAction} low=${S.lockFloorRow} resets=${S.lockResets}`);
  S.lockResets = 9; S.lockAcc = 250;
  const before = S.lockFloorRow;
  S.drop();
  chk("再次下落到新最低行：重置计数归零、锁定计时清零", S.lockFloorRow === before + 1 && S.lockResets === 0 && S.lockAcc === 0,
    `low=${S.lockFloorRow} resets=${S.lockResets} acc=${S.lockAcc}`);
}

/* 2) BOT 接入玩家同款锁定重置：成功旋转清 lockAcc / 消耗一次；耗尽后原地 forceLock */
{
  const ctx = makeCtx();
  const F = botField(ctx, true);
  F.cur = { type: "O", rot: 0, x: 4, y: 38 };
  F.lockFloorRow = ctx.fieldLowestRow(F.cur);
  F.update(400);
  chk("贴地 400ms 只累计锁定计时、尚未锁定", F.lockAcc === 400 && F.pieces === 0 && F.cur !== null,
    `lockAcc=${F.lockAcc} pieces=${F.pieces}`);
  const rotated = F.rotate(1);
  chk("BOT 贴地旋转成功：lockResets 0→1，lockAcc 清零", rotated === true && F.lockResets === 1 && F.lockAcc === 0 && F.lastAction === "rotate",
    `rot=${rotated} resets=${F.lockResets} acc=${F.lockAcc} action=${F.lastAction}`);
  F.update(499);
  chk("旋转后可再撑 499ms 而不锁（玩家同款重置）", F.pieces === 0 && F.cur !== null && Math.abs(F.lockAcc - 499) < 1e-9,
    `pieces=${F.pieces} lockAcc=${F.lockAcc}`);
  F.update(2);
  chk("重置后的 500ms 到点自动锁定", F.pieces === 1 && F.cur === null, `pieces=${F.pieces} cur=${F.cur}`);

  const E = botField(ctx, true);
  E.cur = { type: "O", rot: 0, x: 4, y: 38 };
  E.lockFloorRow = ctx.fieldLowestRow(E.cur);
  E.lockResets = ctx.tune.resets - 1; E.lockAcc = 200; E.grounded = true;
  const okE = E.rotate(1);
  chk("BOT 第 15 次重置耗尽且下方无空间：旋转仍成立，进入 forceLock",
    okE === true && E.forceLock === true && E.forcedFall === false && E.lockAcc === ctx.tune.lock && E.pieces === 0,
    `rot=${okE} force=${E.forceLock} forcedFall=${E.forcedFall} acc=${E.lockAcc}`);
  E.update(1);
  chk("forceLock 在下一帧场地更新开头原地锁定（与玩家主循环同优先级）", E.pieces === 1 && E.cur === null && E.forceLock === false,
    `pieces=${E.pieces} force=${E.forceLock}`);
}

/* 3) 共用强制下落状态机：一帧最多 MAX_FALL 格；未到历史最低行则保持 forcedFall，跨帧继续 */
{
  const ctx = makeCtx();
  const f = {
    cur: { type: "O", rot: 0, x: 4, y: 0 }, clearing: null,
    fits: (type, rot, x, y) => y + 1 <= 45,
    lockResets: 14, lockAcc: 0, lockFloorRow: 35, forcedFall: false, forceLock: false,
    gravAcc: 0, grounded: true, lastAction: "rotate",
  };
  const cont = ctx.fieldTouchLockReset(f, 15, 500);
  chk("耗尽重置且仍高于历史最低行：一帧强制下压 MAX_FALL=20 格并保留 forcedFall",
    cont === true && f.cur.y === 20 && f.forcedFall === true && f.gravAcc === 0 && f.lockAcc === 0 && f.lockResets === 15,
    `y=${f.cur.y} forced=${f.forcedFall} resets=${f.lockResets}`);
  const waitMore = ctx.fieldStepForcedFall(f, 500);
  chk("下一次场地更新继续下压到历史最低行以下：补满重置并退出 forcedFall",
    waitMore === false && f.cur.y === 35 && f.forcedFall === false && f.lockFloorRow === 36 && f.lockResets === 0 && f.forceLock === false,
    `y=${f.cur.y} forced=${f.forcedFall} floor=${f.lockFloorRow} resets=${f.lockResets}`);
}

/* 4) 共用出块窗口：消行塌陷后不立即出块；完整 spawnWait 后同帧才 spawn；hold 释放不重走间隔 */
{
  const ctx = makeCtx();
  const ev = [];
  let blocked = false;
  const f = {
    dead: false, clearing: [36, 37], clearAcc: 0, spawnWait: null, spawnHold: false,
    collapseCleared() { ev.push("collapse"); this.clearing = null; this.clearAcc = 0; },
    spawnBlocked() { return blocked; },
    spawnFromWindow() { ev.push("spawn"); },
  };
  const p1 = ctx.fieldStepSpawnWindow(f, 220, 220, 80);
  chk("出块窗口：消行动画 220ms 到点仅塌陷并进入 spawnWait=0，不立即出块",
    p1 === "clearing" && f.clearing === null && f.spawnWait === 0 && ev.join(",") === "collapse",
    `phase=${p1} wait=${f.spawnWait} events=${ev.join(",")}`);
  ctx.fieldStepSpawnWindow(f, 79, 220, 80);
  chk("出块窗口：塌陷后 79ms 仍未出块（玩家不再抄近路）", f.spawnWait === 79 && ev.join(",") === "collapse",
    `wait=${f.spawnWait} events=${ev.join(",")}`);
  ctx.fieldStepSpawnWindow(f, 1, 220, 80);
  chk("出块窗口：累计满 80ms 才调用 spawn，且清空 spawnWait", f.spawnWait === null && ev.join(",") === "collapse,spawn",
    `wait=${f.spawnWait} events=${ev.join(",")}`);
  f.spawnWait = null; f.spawnHold = true; blocked = true;
  const p2 = ctx.fieldStepSpawnWindow(f, 16, 220, 80);
  const heldEvents = ev.join(",");
  blocked = false;
  const p3 = ctx.fieldStepSpawnWindow(f, 16, 220, 80);
  chk("出块窗口：spawnHold 被阻挡时不出块、不重走 spawnWait；解除阻挡当帧立即出块",
    p2 === "hold" && heldEvents === "collapse,spawn" && p3 === "hold" && f.spawnWait === null && f.spawnHold === false && ev.join(",") === "collapse,spawn,spawn",
    `p2=${p2} held=${heldEvents} p3=${p3} events=${ev.join(",")}`);
}

/* 5) BOT 180°：与玩家 tryRotate180 共用 fieldTryRotate；KICK_180 生效，lastKick 固定 0 */
{
  const ctx = makeCtx();
  const F = botField(ctx, true);
  F.cur = { type: "T", rot: 0, x: 3, y: 20 };
  F.lockFloorRow = ctx.fieldLowestRow(F.cur);
  F.grounded = true; F.lockAcc = 250; F.lockResets = 3;
  const ok = F.rotate180();
  chk("BOT rotate180：T 0→2，lastAction=rotate、lastKick=0，并消耗一次锁定重置",
    ok === true && F.cur.rot === 2 && F.cur.x === 3 && F.cur.y === 20 && F.lastAction === "rotate" && F.lastKick === 0 &&
    F.lockAcc === 0 && F.lockResets === 4,
    `ok=${ok} pose=${F.cur.x},${F.cur.y}r${F.cur.rot} lastKick=${F.lastKick} resets=${F.lockResets}`);

  const K = botField(ctx, true);
  const orig = ctx.occupied("T", 2, 3, 20);
  const shifted = new Set(ctx.occupied("T", 2, 3, 19).map((p) => p.join(",")));
  const block = orig.find((p) => !shifted.has(p.join(",")));
  if (!block) throw new Error("找不到仅阻挡原地 180 的格子");
  K.board[block[1]][block[0]] = 1;
  K.cur = { type: "T", rot: 0, x: 3, y: 20 };
  K.lockFloorRow = ctx.fieldLowestRow(K.cur);
  const kicked = K.rotate180();
  chk("180° 原地目标被挡时按 KICK_180 第二段 [0,-1] 上抬成功；lastKick 仍为 0",
    kicked === true && K.cur.rot === 2 && K.cur.x === 3 && K.cur.y === 19 && K.lastKick === 0 && ctx.boardFitsOn(K.board, "T", 2, K.cur.x, K.cur.y),
    `ok=${kicked} pose=${K.cur.x},${K.cur.y}r${K.cur.rot} lastKick=${K.lastKick} blocker=${block}`);

  const O = botField(ctx, true);
  O.cur = { type: "O", rot: 1, x: 4, y: 38 };
  O.lockFloorRow = ctx.fieldLowestRow(O.cur); O.lockResets = 2; O.lockAcc = 100;
  const okO = O.rotate180();
  chk("O 块 180° 原地成功但同样消耗一次锁定重置", okO === true && O.cur.rot === 1 && O.lastAction === "rotate" &&
    O.lastKick === 0 && O.lockResets === 3 && O.lockAcc === 0, `ok=${okO} rot=${O.cur.rot} resets=${O.lockResets}`);

  const actionSrc = grabFn(ENG, "applyBotAction");
  const patchSrc = fs.readFileSync(path.join(ROOT, "src/pages/player/patch.js"), "utf8");
  const meleeSrc = fs.readFileSync(path.join(ROOT, "src/pages/player/melee.js"), "utf8");
  chk("BOT 动作入口（引擎 applyBotAction、玩家页 patch、混战 applyAct）均接入 180/flip",
    /case "180": case "flip": BotField\.rotate180\(\)/.test(actionSrc) &&
    /case "180": case "flip": BotField\.rotate180\(\)/.test(patchSrc) &&
    /case "180": case "flip": F\.rotate180\(\)/.test(meleeSrc));
}

console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
