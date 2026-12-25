/* 引擎 BOT 侧「音效 / 等待」一致性回归（Node，fast）
   ----------------------------------------------------------------------------
   两个曾经和左侧（玩家侧）不一致的地方：

   1) 右侧 B2B 音效：左侧 applyScore 在 isB2B 成立时除了 sfxClear 还会叠一记镲声
      （`if(isB2B) sfxCymbal()`），BotField.lock 以前只调 sfxClear →
      右侧连续四消只有音级上移、没有镲声，听起来「右侧没播 B2B 音效」。
      这里直接在 vm 里跑 BotField（从 engine.js 现切现用），抓右侧两记连续四消的真实调用序列。

   2) 单步/回合制等待：实验室以前把整个 tickBot 掐掉（`if(!stepAllowB()) return;`），
      连 BotField.update(dt)（消行动画 → 塌陷 → 出块间隔 → 出块）一起停，
      右侧在等待时卡在空场 / 正在闪的满行上；左侧的场地推进在引擎主循环里，
      只停 AI 的手。现在改用 window.__vsBotPauseActions 钩子：场地照常推进、只冻结动作。
      这里固定住「暂停时 update 仍被调用、BOT 动作不被调用」。

   exit: 0 通过；1 失败。 */
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { grabFn, grabDecl, ROOT } from "../tools/sim/sandbox.mjs";

const ENG = fs.readFileSync(path.join(ROOT, "src/shared/engine.js"), "utf8");
const LAB_SRC = fs.readFileSync(path.join(ROOT, "src/pages/lab/script-5.js"), "utf8");

let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}

/* ---------- 1) 右侧 B2B：抓 BotField.lock 的音效调用 ---------- */
function makeBotFieldCtx() {
  const parts = [];
  for (const d of ["COLS", "FIELD_ROWS", "BUF", "TOT", "TYPES", "BASE_MATRIX", "COLOR", "MAX_FALL",
    "KICK_JLSTZ", "KICK_I", "KICK_I_PLUS", "KICK_180", "CLEAR_WORD"]) parts.push(grabDecl(ENG, d));
  {
    /* SHAPES 是「声明 + for 循环填充」，整段取过来（和 tools/sim/sandbox.mjs 同一做法） */
    const k = ENG.indexOf("const SHAPES = {};");
    if (k < 0) throw new Error("SHAPES block not found");
    parts.push(ENG.slice(k, ENG.indexOf("function occupied(", k)));
  }
  for (const f of ["rotateMatrix", "kickTable", "occupied", "boardFitsOn", "tSpinCornersOn",
    "isImmobileOn", "detectSpinOn", "spinDisplayText", "spinColorOf",
    "writePieceCellsOn", "sfxComboAttack", "attackLines", "atkTotal", "stackHeight",
    /* BotField 现在是工厂：1v1 的单例由 makeBotField({legacy:true}) 建出来（状态代理到全局变量） */
    "makeBotField", "fieldTakePreRot", "fieldFlushPreToPlan", "fieldStepFall",
    /* 玩家/BOT 共用落块状态机（makeBotField 的 F.reset/spawn/move/rotate/drop/update 会调用） */
    "fieldLowestRow", "fieldResetLockState", "fieldAfterDescend", "fieldSoftDropAction", "fieldTouchLockReset",
    "fieldExhaustLockResets", "fieldStepForcedFall", "fieldMoveHorizontal", "fieldTryRotate",
    "fieldStepSpawnWindow"]) parts.push(grabFn(ENG, f));
  parts.push("let botAtk = [], botGarbagePending = 0, vsBotPlan = [], vsBotPrePlan = [];");
  parts.push("var pieces = 0;");   // 引擎里是 let pieces；vm 里用 var 以便测试直接改（ctx.pieces）
  parts.push("const BotField = makeBotField({ legacy: true, side: \"B\" });");

  const calls = [];
  const rec = (fn) => function () { calls.push({ fn, args: Array.prototype.slice.call(arguments) }); };
  const ctx = {
    console, Math, JSON, Array, Object, String, Number, Boolean, Error, Date,
    isFinite, parseInt, parseFloat,
    document: { createElement: () => ({ textContent: "", appendChild() {} }), createTextNode: () => ({}) },
    window: {},
    tune: { sound: true, spawnWait: 0, srsPlus: true },
    versusMode: () => true,
    meleeMode: () => false,
    versusPreset: () => "lead",
    /* 规则预设在页面里由 turnSpawnBlockedFor 统一判定；这里用「领先 2 块」的等价实现，
       专注测 F.update 的 hold 机制（PPS / 绝对回合制由浏览器冒烟覆盖）。 */
    turnSpawnBlockedFor: (side, my, opp) => (my - opp) >= 2,
    vsStats: { P: { clear: [] }, B: { clear: [], pieces: 0, lines: 0, atk: 0, taken: 0, spin: 0, maxH: 0 } },
    playerAtk: [], botAtk: [], botGarbagePending: 0,
    botTakeGarbage() {}, resolveAttack() {}, vsLogEvent() {},
    playerTakeGarbage() {},
    botPlayLog: [], botBoardLines: () => [],
    botTraceGet: () => null, botTraceEnd() {}, botTraceBegin() {}, botCheckPreview() {},
    botPreTakeRot: () => 0, botPreFlushToPlan() {},
    vsPieceUid: 0,
    findSpawnSpotOn: () => ({ rot: 0, x: 3, y: 18, kick: 0 }), findSpawnClutchOn: () => null,
    labSameSeq: false, seqNext: () => "I", seqCursor: { B: { pos: 0 } }, botBagRand: () => 0.5,
    bagSeedActive: () => 20261211,
    speedMs: () => 1000, lockDelayMs: () => 500,
    resetLimit: () => (tune.resets === undefined ? Infinity : tune.resets),
    botClearInfoMs: 0,
    clearDelayMs: () => 220,
    el: () => null,
    sfxClear: rec("sfxClear"), sfxCymbal: rec("sfxCymbal"), sfxCombo: rec("sfxCombo"),
    sfxPerfectClear: rec("sfxPerfectClear"), sfxLock: rec("sfxLock"),
  };
  vm.createContext(ctx);
  vm.runInContext(parts.join("\n"), ctx, { filename: "engine-botfield-sfx.js" });
  /* const/let 在 vm 里是「全局词法绑定」，不会挂到 context 对象上 → 再求值一次取出来 */
  const api = vm.runInContext("({ TOT: TOT, COLS: COLS, occupied: occupied, BotField: BotField, makeBotField: makeBotField })", ctx);
  return { ctx: Object.assign(ctx, api), calls, F: api.BotField };
}

function findIPlacement(ctx, targetKeys) {
  for (let rot = 0; rot < 4; rot++) {
    for (let x = -4; x < 10 + 4; x++) {
      for (let y = -4; y < 40 + 4; y++) {
        let cs;
        try { cs = ctx.occupied("I", rot, x, y); } catch (e) { continue; }
        if (!cs || cs.length !== 4) continue;
        const keys = cs.map((p) => p[0] + "," + p[1]).sort().join(";");
        if (keys === targetKeys) return { rot, x, y };
      }
    }
  }
  return null;
}

function setupQuad(ctx, F) {
  /* 底部 4 行只空出最右列 → 竖直 I 补进去就是四消；再在 TOT-5 行留一块，避免「全消」分支 */
  const b = [];
  for (let r = 0; r < ctx.TOT; r++) b.push(new Array(ctx.COLS).fill(0));
  for (let r = ctx.TOT - 4; r < ctx.TOT; r++) for (let c = 0; c < ctx.COLS - 1; c++) b[r][c] = { t: "L", id: 1000 + r };
  b[ctx.TOT - 5][0] = { t: "L", id: 2000 };
  const holes = [];
  for (let r = ctx.TOT - 4; r < ctx.TOT; r++) holes.push((ctx.COLS - 1) + "," + r);
  const spot = findIPlacement(ctx, holes.sort().join(";"));
  if (!spot) throw new Error("找不到能补满 4 行的竖直 I 落点");
  F.board = b;
  F.clearing = null; F.clearAcc = 0; F.spawnWait = null;
  F.cur = { type: "I", rot: spot.rot, x: spot.x, y: spot.y, uid: 900000 + (F.pieces | 0) };
  F.lastAction = "hard"; F.lastKick = 0;
}

{
  const { ctx, calls, F } = makeBotFieldCtx();
  F.board = []; F.clearing = null; F.spawnWait = null; F.cur = null;
  F.b2b = false; F.b2bChain = 0; F.combo = -1; F.pieces = 0; F.lines = 0;

  /* 第一记四消：B2B 还没成立 → 只有 sfxClear(b2b=false) */
  calls.length = 0;
  setupQuad(ctx, F);
  F.lock();
  const first = calls.map((c) => c.fn);
  const firstArgs = calls.filter((c) => c.fn === "sfxClear").map((c) => c.args);
  chk("右侧第一记四消：sfxClear(b2b=false) 且不叠镲",
    first.join(",") === "sfxClear" && firstArgs.length === 1 && firstArgs[0][2] === false,
    JSON.stringify(first) + " / " + JSON.stringify(firstArgs));
  chk("右侧第一记四消后 B2B 状态开启", F.b2b === true && F.lines === 4, "b2b=" + F.b2b + " lines=" + F.lines);

  /* 第二记四消：B2B 成立 → sfxClear(b2b=true) + sfxCymbal（和左侧同一套） */
  calls.length = 0;
  setupQuad(ctx, F);
  F.lock();
  const second = calls.map((c) => c.fn);
  const secondArgs = calls.filter((c) => c.fn === "sfxClear").map((c) => c.args);
  chk("右侧第二记四消：sfxClear(b2b=true) + sfxCymbal（B2B 音效完整）",
    second[0] === "sfxClear" && second[1] === "sfxCymbal" && secondArgs.length === 1 && secondArgs[0][2] === true,
    JSON.stringify(second) + " / " + JSON.stringify(secondArgs));
  chk("右侧 B2B 链条计数为 1", F.b2bChain === 1, "b2bChain=" + F.b2bChain);
}

/* ---------- 2) 多实例：混战里每个玩家一块场地，状态必须互不干扰 ---------- */
{
  const { ctx, F } = makeBotFieldCtx();
  const mk = (name) => ctx.makeBotField({ name: name, side: name, sound: false, clearInfo: false, log: false });
  const A = mk("A"), B = mk("B");
  chk("多实例：棋盘 / 队列 / 待受攻击 / 计划都是各自独立的",
    A.board !== B.board && A.queue !== B.queue && A.atk !== B.atk && A.stats !== B.stats);

  A.atk.push(5);
  chk("多实例：给 A 的待受攻击不会进 B", B.atk.length === 0 && A.atk.length === 1);

  A.plan = ["left", "hard", "cw"]; B.plan = ["right"];
  const a1 = A.shiftPlan(), b1 = B.shiftPlan();
  const a2 = A.shiftPlan();                 // hard 之后的 cw → 进 A 自己的 prePlan
  chk("多实例：计划各自推进（A 的 hard 后续动作进自己的 prePlan）",
    a1 === "left" && a2 === "hard" && b1 === "right" && B.prePlan.length === 0 &&
    A.plan.length === 0 && A.prePlan.join(",") === "cw",
    "A.pre=" + A.prePlan.join(",") + " B.pre=" + B.prePlan.join(","));

  /* A 打一记四消：只有 A 的消行 / 统计 / 攻击回调变化 */
  let gotAtk = 0;
  A.onAttack = (atk) => { gotAtk += atk; };
  A.b2b = false; A.combo = -1;
  setupQuad(ctx, A);
  A.lock();
  chk("多实例：A 四消只改 A 的盘面（B 仍为空）",
    A.lines === 4 && B.lines === 0 && B.board.every((row) => row.every((c) => !c)),
    "A.lines=" + A.lines + " B.lines=" + B.lines);
  chk("多实例：A 的攻击通过自己的 onAttack 发出（不写全局 botAtk）",
    gotAtk === 4 && ctx.botAtk.length === 0, "got=" + gotAtk + " botAtk=" + ctx.botAtk.length);
  chk("多实例：A 的统计只记 A", A.stats.lines === 4 && B.stats.lines === 0,
    "A=" + A.stats.lines + " B=" + B.stats.lines);
  void F;
}

/* ---------- 2b) 方块序列：同序列 = 每名玩家完全一致；关同序列 = 独立且同种子可复现 ---------- */
{
  const { ctx } = makeBotFieldCtx();
  const mk = (index) => ctx.makeBotField({ index: index, sound: false, clearInfo: false, log: false });
  const queueOf = (F) => { F.ensureQueue(); return F.queue.join(""); };
  /* 关闭「同序列」：种子 + 序号派生各自的 7-bag 随机流 */
  const a1 = queueOf(mk(0)), a2 = queueOf(mk(0)), b1 = queueOf(mk(1));
  chk("关闭同序列：同种子同序号的两块场地序列一致（可复现）", a1 === a2 && a1.length === 6, a1 + " / " + a2);
  chk("关闭同序列：不同序号的玩家序列不同", a1 !== b1, a1 + " / " + b1);
  chk("关闭同序列：每个玩家的前 6 块互不重复（自己的 7-bag）", new Set(a1.split("")).size === 6, a1);

  /* 打开「同序列」：每名玩家一个独立游标走同一条序列 → 6 块完全相同 */
  ctx.labSameSeq = true;
  ctx.seqCursor = {};
  ctx.seqNext = function(key){
    const c = ctx.seqCursor[key] || (ctx.seqCursor[key] = { bag: 0, pos: 0 });
    if(c.pos >= 7){ c.bag++; c.pos = 0; }
    const t = "IJLOSTZ"[c.pos]; c.pos++;
    return t;
  };
  const c0 = queueOf(mk(0)), c3 = queueOf(mk(3));
  chk("同序列：不同玩家（各自游标）拿到完全相同的 6 块", c0 === c3 && c0 === "IJLOST", c0 + " / " + c3);
  ctx.labSameSeq = false;
}

/* ---------- 3) 单步等待：场地推进不冻结、BOT 动作冻结 ---------- */
function makeTickBotCtx() {
  const src = grabFn(ENG, "tickBot") + "\n" + grabFn(ENG, "botActionTickMs") + "\n"
    + "var vsBotTickAt = 0;\nvar VS_BOT_TICK_MS = 30;\nvar vsBotImpl = null;\n";
  const st = { updates: 0, asks: 0, acts: [], finished: 0, paused: false };
  const ctx = {
    console, Math, JSON, Object, Array, String, Number, Boolean, Error,
    vsBotTickAt: 0, VS_BOT_TICK_MS: 30, vsBotImpl: null,
    vsPlanPiece: -1, vsPlanOverride: null, vsBotPlan: [],
    botAdoptOverride: () => false, botTakeOverrideAction: () => null,
    versusMode: () => true,
    versusPreset: () => "lead",
    versusMatchTick() {},
    versusBotPpsLocked: () => false,
    running: true, paused: false, over: false,
    pieces: 0,
    finishVersus: () => { st.finished++; },
    BotField: { update() { st.updates++; }, dead: false, pieces: 0, cur: { type: "T", rot: 0, x: 3, y: 20 }, toState() { return {}; } },
    DEFAULT_BOT: { next() { st.asks++; return "hard"; } },
    applyBotAction: (a) => { st.acts.push(a); },
    botActionTickMs: (act, base) => base,
    window: { __vsBotPauseActions: () => st.paused },
  };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "engine-tickbot.js" });
  return { ctx, st };
}

{
  const { ctx, st } = makeTickBotCtx();
  /* 正常（未暂停）：场地推进 + BOT 出手 */
  st.paused = false;
  ctx.tickBot(16);
  chk("tickBot 正常时：BotField.update + BOT 动作都发生",
    st.updates === 1 && st.asks === 1 && st.acts.join(",") === "hard",
    "update=" + st.updates + " ask=" + st.asks + " acts=" + JSON.stringify(st.acts));

  /* 暂停（单步等待）：场地照常推进，BOT 不出手 */
  st.paused = true;
  const u0 = st.updates, a0 = st.asks;
  for (let i = 0; i < 5; i++) ctx.tickBot(16);
  chk("单步等待时：BotField.update 继续跑（消行/塌陷/出块不被冻住）", st.updates - u0 === 5, "update+" + (st.updates - u0));
  chk("单步等待时：BOT 不出手", st.asks === a0, "ask=" + st.asks);

  /* 恢复：立即恢复出手 */
  st.paused = false;
  ctx.tickBot(16);
  chk("解除等待后 BOT 立即恢复出手", st.asks === a0 + 1 && st.acts.length === 2, "ask=" + st.asks);
}

/* ---------- 3) 实验室接线：用钩子而不是整段掐掉 tickBot ---------- */
chk("实验室通过 __vsBotPauseActions 冻结动作（只在 labSolo 时整段跳过 tickBot）",
  /__vsBotPauseActions/.test(LAB_SRC) && !/if\(!stepAllowB\(\)\)\s*return;/.test(LAB_SRC));

/* ---------- 2c) 混战场地：按当前规则（马拉松 1 级）下落 + 锁定延迟 ---------- */
{
  const { ctx } = makeBotFieldCtx();
  const mk = () => ctx.makeBotField({ gravity: true, sound: false, clearInfo: false, log: false });
  const blank = () => { const b = []; for (let r = 0; r < ctx.TOT; r++) b.push(new Array(ctx.COLS).fill(0)); return b; };
  const G = mk();
  G.board = blank();
  G.cur = { type: "T", rot: 0, x: 3, y: 20 };
  G.update(1000);
  chk("混战场地按 1000ms/格 下落（1 秒 1 格）", G.cur.y === 21, "y=" + G.cur.y);
  G.update(500);
  chk("不足 1 格的时间只累积不下落", G.cur.y === 21, "y=" + G.cur.y);
  G.update(500);
  chk("再积满 1 格继续下落", G.cur.y === 22, "y=" + G.cur.y);
  /* 贴地：锁定延迟到点自动锁定（不需要 BOT 出手） */
  G.cur = { type: "T", rot: 0, x: 3, y: 38 };
  G.update(400);
  chk("贴地不足锁定延迟不锁", G.pieces === 0, "pieces=" + G.pieces);
  G.update(200);
  chk("贴地超过锁定延迟自动锁定", G.pieces === 1 && G.cur === null, "pieces=" + G.pieces);
  /* 1v1 单例：不传 gravity → 0G，不下落 */
  const L = ctx.makeBotField({ sound: false, clearInfo: false, log: false });
  L.board = blank();
  L.cur = { type: "T", rot: 0, x: 3, y: 20 };
  L.update(2000);
  chk("1v1 场地仍是 0G（没有重力，不自动下落）", L.cur.y === 20 && L.gravityOn === false, "y=" + L.cur.y);
}

/* ---------- 2d) 回合制 1v1：出块间隔走完后按「领先 2 块」延迟出块，追平当帧立即出块 ---------- */
{
  const { ctx } = makeBotFieldCtx();
  const blank = () => { const b = []; for (let r = 0; r < ctx.TOT; r++) b.push(new Array(ctx.COLS).fill(0)); return b; };
  const F = ctx.BotField;   // 1v1 legacy 单例
  F.board = blank(); F.cur = null; F.clearing = null; F.spawnWait = null; F.spawnHold = false;
  F.pieces = 3; ctx.pieces = 1;        // 本侧领先 2 块
  F.spawnWait = 0;                     // 出块间隔到点（vm 的 tune.spawnWait = 0）
  F.update(16);
  chk("回合制：出块间隔走完仍领先 2 块 → 不出块（进等待，不重走间隔）",
    F.cur === null && F.spawnHold === true && F.spawnWait === null,
    "cur=" + !!F.cur + " hold=" + F.spawnHold + " spawnWait=" + F.spawnWait);
  F.update(10); F.update(10); F.update(10);
  chk("回合制：等待期间保持无块（不是每 80ms 重试、也不会自己冒出来）",
    F.cur === null && F.spawnHold === true && F.spawnWait === null,
    "cur=" + !!F.cur + " hold=" + F.spawnHold + " spawnWait=" + F.spawnWait);
  ctx.pieces = 2;                      // 对手追上一块 → 差距 1
  F.update(16);
  chk("回合制：差距回到 1 的同一帧立即出块（不再等一个出块间隔）",
    F.cur !== null && F.spawnHold === false, "cur=" + (F.cur && F.cur.type) + " hold=" + F.spawnHold);
  /* 混战实例（非 legacy）不吃这条规则：同样的块数关系照常出块 */
  const M = ctx.makeBotField({ gravity: true, sound: false, clearInfo: false, log: false });
  M.board = blank(); M.cur = null; M.spawnWait = 0; M.spawnHold = false;
  M.pieces = 3; ctx.pieces = 1;
  M.update(16);
  chk("回合制：混战实例（非 legacy）不受影响，照常出块",
    M.cur !== null && M.spawnHold === false, "cur=" + (M.cur && M.cur.type) + " hold=" + M.spawnHold);
}
console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
