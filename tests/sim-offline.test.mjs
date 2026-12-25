/* 离线模拟器规则对齐回归（Node，fast；不需要浏览器 / 生产 BOT）
   ----------------------------------------------------------------------------
   固定夹具：
     1) Clutch：消行后标准位堵 → 正常出块 Clutch；未锁定前 HOLD 换牌仍可 Clutch；下一次未消行锁定后失效；
     2) PPS：自然重力/显式 soft 的 lastAction / 最低行、500ms 自动锁定、15 次锁定重置耗尽、平均 PPS 输入锁、动作统一 30ms 节拍；
     3) staged：499/500/501ms 边界、planner 状态不可见、先抵消已生效再抵消待生效、0 消行不吃未成熟、runGame 逐帧交付；
     4) alt：只有当前回合方规划/出块，动作按 A→B 轮转；lead：领先 ≥2 方窗口走完进 spawnHold，追平后当帧出块。
   exit: 0 通过；1 失败。 */
import { makeEngineBox, Field, SharedSeq, xorshift32, simulateTraining, runGame, TOT, COLS } from "../tools/sim/lib.mjs";

const eng = makeEngineBox();
const hard = { name: "hard", plan() { return ["hard"]; } };
let ok = true;
function chk(name, cond, extra) {
  console.log((cond ? "PASS " : "FAIL ") + name + (extra === undefined ? "" : "  (" + extra + ")"));
  if (!cond) ok = false;
}
const blank = () => Array.from({ length: TOT }, () => new Array(COLS).fill(null));
function mk(preset = "0g", opts = {}, planner = hard) {
  return new Field("A", new SharedSeq(7), xorshift32(3), planner, eng, Object.assign({ preset }, opts));
}

/* 1) Hold-Clutch 生命周期（固定盘面；当前引擎 spawn / hold 路径共用同一 findSpawn*On） */
{
  const F = mk("0g");
  F.board = blank();
  for (const [r, c] of [[18, 4], [19, 3], [19, 4], [19, 5], [20, 3], [20, 4], [20, 5], [21, 3], [21, 4], [21, 5]]) F.board[r][c] = "L";
  for (let c = 0; c < COLS; c++) if (c !== 4 && c !== 5) F.board[39][c] = "L";
  F.cur = { type: "O", rot: 0, x: 4, y: 38 };
  F.lastAction = "spawn"; F.canHold = true; F.clutchPending = false;
  F.lockPiece();
  chk("消行锁定后 clutchPending=true", F.clutchPending === true && F.lastLock.lines === 1 && F.cur === null,
    `clutch=${F.clutchPending} lines=${F.lastLock.lines}`);
  const preStd = eng.findSpawnSpotOn(F.board, "T", 0);
  const preClutch = eng.findSpawnClutchOn(F.board, "T", 0);
  chk("夹具：消行后标准生成位被堵，Clutch 仍可生成", preStd === null && preClutch && preClutch.clutch === true && preClutch.y === 17,
    `std=${JSON.stringify(preStd)} clutch=${JSON.stringify(preClutch)}`);
  F.spawn("T");
  chk("消行后正常出块走 Clutch，且出块不清 pending", F.cur && F.cur.x === preClutch.x && F.cur.y === preClutch.y && F.clutchPending === true,
    `cur=${JSON.stringify(F.cur)} pending=${F.clutchPending}`);
  F.hold = "T";
  F.doHold();
  chk("出块后、本次锁定前 HOLD 换牌：标准位仍堵时继续 Clutch（旧代码在此判死）",
    F.dead === false && F.cur && F.cur.type === "T" && F.cur.y === preClutch.y && F.clutchPending === true && F.canHold === false,
    `dead=${F.dead} cur=${JSON.stringify(F.cur)} pending=${F.clutchPending}`);
  F.hardDrop();
  chk("下一次锁定未消行：clutchPending 立即变 false", F.lastLock.lines === 0 && F.clutchPending === false, `lines=${F.lastLock.lines} pending=${F.clutchPending}`);
  F.spawn("T");
  chk("能力消失后同一堵位再正常出块：判死、无当前块", F.dead === true && F.cur === null, `dead=${F.dead} cur=${F.cur}`);
}

/* 2) PPS 物理与锁定重置（与更新后的玩家/BOT 共用引擎状态机） */
{
  const F = mk("pps", { pps: 8 });
  F.board = blank();
  F.cur = { type: "O", rot: 0, x: 4, y: 20 };
  F.lastAction = "rotate"; F.lastKick = 0;
  eng.fieldResetLockState(F); F.gravAcc = 0; F.lockAcc = 0; F.lockResets = 6;
  F.update(1000);
  chk("PPS 自然重力 1G：1000ms 下落一格，lastAction=fall、新最低行补满重置",
    F.cur.y === 21 && F.lastAction === "fall" && F.lockResets === 0 && F.lockFloorRow === 22 && F.lockAcc === 0,
    `y=${F.cur.y} action=${F.lastAction} resets=${F.lockResets} low=${F.lockFloorRow}`);
  let guard = 0;
  while (F.cur && guard++ < 500) F.update(100);
  chk("自然重力落到底后贴地满 500ms 自动锁定", F.autoLocks === 1 && F.pieces === 1 && F.cur === null && F.lastLockReason === "auto" && F.lastLock.y === 38,
    `auto=${F.autoLocks} pieces=${F.pieces} t=${F.nowMs} lock=${JSON.stringify(F.lastLock)}`);

  const R = mk("pps", { pps: 8 }); R.board = blank();
  R.cur = { type: "O", rot: 0, x: 4, y: 38 };
  eng.fieldResetLockState(R); R.gravAcc = 0; R.lockAcc = 0; R.grounded = true;
  R.update(400);
  const rotated = R.tryRotate(1);
  chk("PPS 贴地成功旋转：消耗一次重置并清 lockAcc", rotated === true && R.lockResets === 1 && R.lockAcc === 0 && R.pieces === 0,
    `rot=${rotated} resets=${R.lockResets} acc=${R.lockAcc}`);
  R.update(499);
  const alive499 = R.pieces === 0 && R.cur !== null;
  R.update(2);
  chk("重置后可再撑 499ms；再过 2ms 达 500ms 自动锁定", alive499 && R.pieces === 1 && R.cur === null && R.autoLocks === 1,
    `alive499=${alive499} pieces=${R.pieces} auto=${R.autoLocks}`);

  const E = mk("pps", { pps: 8 }); E.board = blank();
  E.cur = { type: "O", rot: 0, x: 4, y: 38 };
  eng.fieldResetLockState(E); E.gravAcc = 0; E.lockAcc = 200; E.grounded = true; E.lockResets = E.resetLimit - 1;
  const er = E.tryRotate(1);
  const forcedSet = E.forceLock === true && E.forcedFall === false && E.pieces === 0;
  E.update(1);
  chk("第 15 次重置耗尽且无法下压：写 forceLock，下一帧开头原地锁定", er === true && forcedSet && E.pieces === 1 && E.cur === null,
    `rot=${er} forcedSet=${forcedSet} pieces=${E.pieces}`);
}

/* 3) PPS 输入节流（0.2 / 8）、所有动作统一 30ms 节拍、重力与 soft 同帧可叠加两格 */
{
  const wall0 = performance.now();
  const low = simulateTraining({ seed: 7, planner: hard, eng, maxPieces: 4, preset: "pps", pps: 0.2, tickMs: 10 });
  const high = simulateTraining({ seed: 7, planner: hard, eng, maxPieces: 4, preset: "pps", pps: 8, tickMs: 10 });
  const wallMs = performance.now() - wall0;
  chk("PPS 平均输入锁：0.2 与 8 两端都可完成且速度相差一个数量级以上",
    low.result.pieces === 4 && high.result.pieces === 4 && low.result.inputLocks === 3 && high.result.inputLocks === 3 && low.result.simulatedMs > high.result.simulatedMs * 10,
    `low=${low.result.simulatedMs}ms/${low.result.inputLocks}锁 high=${high.result.simulatedMs}ms/${high.result.inputLocks}锁`);
  chk("PPS 低目标约受累计均值约束（4 块 0.2 PPS → 虚拟时钟 ≥15s）", low.result.simulatedMs >= (3 / 0.2) * 1000,
    `virtual=${low.result.simulatedMs}ms`);
  chk("虚拟时钟不插入真实等待：两端共 15420ms 虚拟时间，同步墙钟耗时远小于 2s", wallMs < 2000,
    `wall=${wallMs.toFixed(1)}ms virtual=${low.result.simulatedMs + high.result.simulatedMs}ms`);

  const F = mk("pps", { pps: 8 }, { plan() { return ["soft", "soft", "soft", "hard"]; } });
  F.board = blank();
  const ev = [];
  const orig = F._applyTimedAction;
  F._applyTimedAction = function (act) { ev.push({ act, t: this.nowMs, yBefore: this.cur && this.cur.y }); return orig.call(this, act); };
  for (let i = 0; i < 12; i++) F.tick(10);
  chk("动作节拍：BOT 所有动作（含 soft）统一为30ms/格；每次 soft 只下移1格，一帧最多一个动作",
    ev.map((e) => e.act).join(",") === "soft,soft,soft,hard" && ev[0].t === 10 && ev[1].t === 40 && ev[2].t === 70 && ev[3].t === 100 &&
    ev[0].yBefore === 20 && ev[1].yBefore === 21 && ev[2].yBefore === 22 && F.pieces === 1 && F.softMs === 30,
    ev.map((e) => `${e.act}@${e.t}${e.act === "soft" ? `:${e.yBefore}→${e.yBefore + 1}` : ""}`).join(" ") + ` pieces=${F.pieces} softMs=${F.softMs}`);

  const G = mk("pps", { pps: 8 }, { plan() { return ["soft", "hard"]; } }); G.board = blank();
  G.gravAcc = 990;
  const ge = []; const og = G._applyTimedAction;
  G._applyTimedAction = function (act) { ge.push({ act, t: this.nowMs, y: this.cur && this.cur.y }); return og.call(this, act); };
  G.tick(10);
  chk("同一帧自然重力与 soft 都到点：只下落1格（重力已消耗这次软降额度，不再叠加第二格）",
    G.cur.y === 21 && ge.length === 1 && ge[0].act === "soft" && ge[0].t === 10 && G.lastAction === "fall" && G.gravAcc === 0,
    `y=${G.cur.y} events=${JSON.stringify(ge)} action=${G.lastAction} gravAcc=${G.gravAcc}`);
}

/* 4) 500ms staged 队列与抵消顺序 */
{
  const F = mk("pps"); F.board = blank();
  F.receiveAttack(4);
  const staged0 = F.atkStaged.length === 1 && F.atkStaged[0].rows === 4 && F.atkStaged[0].at === 500;
  const st0 = F.makeState();
  chk("PPS 攻击默认进 staged(at=now+500)，规划器只看到已生效 active（garbage=0、waves=[]）",
    staged0 && F.atkQueue.length === 0 && st0.garbage === 0 && st0.garbageWaves.length === 0, `staged=${JSON.stringify(F.atkStaged)} state.garbage=${st0.garbage}`);
  F.update(499);
  const before = F.atkQueue.length === 0 && F.atkStaged.length === 1 && F.garbagePending === 0;
  F.update(1);
  chk("499ms 未成熟；500ms（含等号）才进 atkQueue，规划器此时可见",
    before && F.nowMs === 500 && F.atkQueue.length === 1 && F.atkQueue[0] === 4 && F.atkStaged.length === 0 && F.makeState().garbage === 4,
    `now=${F.nowMs} queue=${JSON.stringify(F.atkQueue)} staged=${JSON.stringify(F.atkStaged)}`);
  const G = mk("pps"); G.receiveAttack(4); G.update(501);
  chk("501ms 同样已成熟（边界后行为一致）", G.atkQueue.length === 1 && G.atkStaged.length === 0, `queue=${JSON.stringify(G.atkQueue)}`);

  const C = mk("pps"); C.atkQueue = [2]; C.atkStaged = [{ rows: 3, at: 500 }];
  C.pushAttack(4);
  chk("抵消顺序：先已生效 2 行，再待生效 2 行；剩 1 行仍留自己 staged，atkSent=0",
    C.atkQueue.length === 0 && C.atkStaged.length === 1 && C.atkStaged[0].rows === 1 && C.atkSent === 0 && C.canceled === 4,
    `active=${JSON.stringify(C.atkQueue)} staged=${JSON.stringify(C.atkStaged)} sent=${C.atkSent} canceled=${C.canceled}`);
  const D = mk("pps"); D.atkQueue = [2]; D.atkStaged = [{ rows: 3, at: 500 }];
  D.pushAttack(6);
  chk("已生效 2 + 待生效 3 全抵消后余 1 行才计入 atkSent", D.atkQueue.length === 0 && D.atkStaged.length === 0 && D.atkSent === 1 && D.canceled === 5,
    `sent=${D.atkSent} canceled=${D.canceled} staged=${JSON.stringify(D.atkStaged)}`);

  const Z = mk("pps"); Z.board = blank(); Z.receiveAttack(4, { staged: true, at: 500 });
  Z.cur = { type: "O", rot: 0, x: 4, y: 38 }; Z.lastAction = "spawn";
  Z.lockPiece("manual");
  chk("0 消行锁定只吃已生效队列；未成熟 staged 不动、不计 taken/pending",
    Z.lastLock.lines === 0 && Z.taken === 0 && Z.garbagePending === 0 && Z.atkQueue.length === 0 && Z.atkStaged.length === 1 && Z.atkStaged[0].rows === 4,
    `taken=${Z.taken} pending=${Z.garbagePending} staged=${JSON.stringify(Z.atkStaged)}`);
  const M = mk("pps"); M.board = blank(); M.receiveAttack(4); M.update(500);
  M.cur = { type: "O", rot: 0, x: 4, y: 38 }; M.lastAction = "spawn"; M.lockPiece("manual");
  chk("到点成熟后，下一次 0 消行锁定才吃下整波 4 行进 garbagePending", M.atkQueue.length === 0 && M.taken === 4 && M.garbagePending === 4,
    `taken=${M.taken} pending=${M.garbagePending}`);
}

/* 5) runGame 逐帧交付：A 锁定产生的攻击 → B 的 staged；到点后才会被 B 的 0 消行吃下 */
{
  const runInjected = (staged, maxPieces) => {
    const orig = Field.prototype.lockPiece;
    let hit = false;
    /* 空场硬降本身不消行、攻击为 0；在 A 的第一次锁定后注入 engine.resolveAttack 同口径的 4 行攻击，专门测交付/成熟。 */
    Field.prototype.lockPiece = function (reason) {
      const before = this.pieces;
      const out = orig.apply(this, arguments);
      if (!hit && this.side === "A" && this.pieces > before && reason === "hard") { hit = true; this.pushAttack(4); }
      return out;
    };
    try { return runGame({ seed: 7, plannerA: hard, plannerB: hard, eng, maxPieces, preset: "pps", pps: 8, staged, tickMs: 5 }); }
    finally { Field.prototype.lockPiece = orig; }
  };
  const st = runInjected(true, 1);
  chk("PPS 对局：A 的 4 行攻击进 B.atkStaged（at=交付时刻+500），未满 500ms B 吃不到",
    st.A.atkSent === 4 && st.B.atkStaged.length === 1 && st.B.atkStaged[0].rows === 4 && st.B.atkStaged[0].at === 505 && st.B.taken === 0,
    `sent=${st.A.atkSent} B.staged=${JSON.stringify(st.B.atkStaged)} taken=${st.B.taken} now=${st.simulatedMs}`);
  const im = runInjected(false, 1);
  chk("对照 --no-staged：同一交付直接进 B 已生效队列，B 同帧 0 消行立即吃下 4 行",
    im.A.atkSent === 4 && im.B.atkStaged.length === 0 && im.B.taken === 4,
    `sent=${im.A.atkSent} taken=${im.B.taken} staged=${JSON.stringify(im.B.atkStaged)}`);
  const late = runInjected(true, 10);
  chk("PPS 对局继续到 500ms 后：staged 成熟 → B 的 0 消行吃下并最终在出块前抬升",
    late.B.atkStaged.length === 0 && late.B.taken >= 4 && late.B.garbageRises >= 1 && late.simulatedMs > 505,
    `now=${late.simulatedMs} taken=${late.B.taken} rises=${late.B.garbageRises} staged=${JSON.stringify(late.B.atkStaged)}`);
}

/* 6) alt：共享 turnSide；只有当前方动作，锁定切换；两侧各自打满上限 */
{
  const ev = [];
  const orig = Field.prototype._applyTimedAction;
  Field.prototype._applyTimedAction = function (act) { ev.push({ side: this.side, act, t: this.nowMs }); return orig.call(this, act); };
  let r;
  try { r = runGame({ seed: 7, plannerA: hard, plannerB: hard, eng, maxPieces: 6, preset: "alt", tickMs: 10 }); }
  finally { Field.prototype._applyTimedAction = orig; }
  const pattern = ev.map((e) => e.side).join("");
  chk("alt：只有回合方出块/执行动作，动作严格 A,B,A,B…（每块一个动作，共 12 次）",
    r.timed === true && r.preset === "alt" && r.winner === "cap" && pattern === "ABABABABABAB" && r.A.pieces === 6 && r.B.pieces === 6 && r.A.acts === 6 && r.B.acts === 6,
    `pattern=${pattern} A=${r.A.pieces}/${r.A.acts} B=${r.B.pieces}/${r.B.acts} winner=${r.winner}`);
  chk("alt：A=玩家先手先锁定；两侧共用同一虚拟时钟（首帧先 A 后 B）",
    ev[0].side === "A" && ev[1].side === "B" && ev[0].t === 10 && ev[1].t === 10 && ev.every((e) => e.act === "hard"),
    ev.slice(0, 4).map((e) => `${e.side}:${e.t}`).join(" "));
}

/* 7) lead：A 快速硬降领先到 2 块 → 出块窗口走完进 spawnHold；B 追回一块后 A 当帧出块、不重走 80ms */
{
  const events = [];
  let bCalls = 0;
  const fastA = { name: "fastA", plan() { return ["hard"]; } };
  const slowStartB = {
    name: "slowStartB",
    plan() {
      bCalls++;
      return bCalls === 1 ? ["left", "right", "left", "right", "left", "right", "left", "right"] : ["hard"];
    },
  };
  const origAct = Field.prototype._applyTimedAction;
  const origSpawn = Field.prototype.spawn;
  Field.prototype._applyTimedAction = function (act) { events.push({ side: this.side, kind: "act", act, t: this.nowMs }); return origAct.call(this, act); };
  Field.prototype.spawn = function (type, fromHold) {
    const hadCur = !!this.cur;
    const out = origSpawn.apply(this, arguments);
    if (!hadCur && this.cur && !fromHold && !type) events.push({ side: this.side, kind: "spawn", t: this.nowMs });
    return out;
  };
  let r;
  try { r = runGame({ seed: 7, plannerA: fastA, plannerB: slowStartB, eng, maxPieces: 3, preset: "lead", tickMs: 10 }); }
  finally { Field.prototype._applyTimedAction = origAct; Field.prototype.spawn = origSpawn; }
  const aHard = events.filter((e) => e.side === "A" && e.kind === "act" && e.act === "hard").map((e) => e.t);
  const aSpawn = events.filter((e) => e.side === "A" && e.kind === "spawn").map((e) => e.t);
  const bHard = events.filter((e) => e.side === "B" && e.kind === "act" && e.act === "hard").map((e) => e.t);
  chk("lead 夹具：B 先做 8 个非锁定动作（到 220ms），A 在第 110ms 已锁 2 块",
    aHard[0] === 10 && aHard[1] === 110 && bHard[0] === 250,
    `A hard=${JSON.stringify(aHard)} B hard=${JSON.stringify(bHard)} B plans=${bCalls}`);
  chk("lead：A 第 2 块后 spawnWait 到点（190ms）因领先 2 块被拦；B 在 250ms 追回一块，A 下一帧（260ms）立即出块",
    aSpawn.join(",") === "0,90,260" && !aSpawn.includes(190) && bHard[0] === 250,
    `A spawn=${JSON.stringify(aSpawn)} B lock=${bHard[0]}`);
  chk("lead：等待期间不为 A 规划/执行空当前块；释放后正常完成到各自 3 块",
    r.winner === "cap" && r.A.pieces === 3 && r.A.acts === 3 && r.B.pieces === 3 && r.B.acts === 11 && aHard[2] === 280 && bCalls === 4,
    `winner=${r.winner} A=${r.A.pieces}/${r.A.acts} B=${r.B.pieces}/${r.B.acts} B.plans=${bCalls} A.hard=${JSON.stringify(aHard)}`);
}

console.log(ok ? "\n全部通过" : "\n有失败");
process.exit(ok ? 0 : 1);
