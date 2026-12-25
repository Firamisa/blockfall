/* 引擎修复回归探针（browser-smoke --full 使用）
   ----------------------------------------------------------------------------
   覆盖两处引擎 bug（2026-12-09 修复）：
   P0-1 右侧 BOT 的 Clutch 必须按 **BOT 自己的盘面** 找抬升高度（以前误用玩家盘面 →
        可能生成到自身方块重叠处，或玩家盘面堵时被误判顶出）。
   P0-2 实验室纠错撤销：快照正好拍在「上一块已锁定、下一块未生成」的空档（cur=null）时，
        恢复后必须能继续出下一块（以前 clearing/spawnWait 都被置 null → 永不出块卡死）。
   用法：玩家页（方块狂潮.html）+ start() 后执行；返回 JSON 供 browser-smoke.mjs 断言。 */
(async function(){
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const out = {};

  try {
    if (typeof start === "function") start();
    await sleep(800);
    out.ready = { running: !!running, pieces: pieces, cur: cur ? cur.type : null };
    /* P2：toState() 应显式带 __side:"B"（约定显式化，经典规划器不再靠 undefined 走隐含分支）。
       玩家页默认对手是 CC，BotField 可能还没被 reset（board=[]）→ 先初始化再取。 */
    if (!BotField.board || BotField.board.length !== TOT) BotField.reset();
    out.toState = { side: (BotField.toState() || {}).__side };
  } catch (e) { out.ready = "ERR:" + ((e && e.stack) || e); }

  /* P0-2：空档快照恢复后应自动出下一块（玩家页没有 AI 自动落子，落下的块会停在场上） */
  try {
    const snap = window.__labCorrectionSnap();
    snap.cur = null; snap.spawn = null;      /* 模拟「已锁定、未出块」空档 */
    window.__labCorrectionRestore(snap);
    let spawned = null;
    for (let i = 0; i < 10; i++) {
      await sleep(120);
      if (typeof cur !== "undefined" && cur) { spawned = { type: cur.type, x: cur.x, y: cur.y, ms: (i + 1) * 120 }; break; }
    }
    out.gapRestore = { spawned: spawned, spawnWait: (typeof spawnWait !== "undefined") ? String(spawnWait) : "?" };
  } catch (e) { out.gapRestore = "ERR:" + ((e && e.stack) || e); }

  /* P0-1：BOT 盘面 17..21 行填满（标准生成位全堵）+ 玩家盘面 0..17 行填满（旧 bug 会让 BOT 判死）；
     正确实现应只按 BOT 自己的盘面 Clutch 抬到 y=15（T rot0），且不与自身方块重叠。 */
  try {
    const playerSave = board.map(r => r.slice());
    BotField.reset();
    botGarbagePending = 0;
    for (let r = 17; r <= 21; r++) for (let c = 0; c < 10; c++) BotField.board[r][c] = { t: "G", id: 1 };
    for (let r = 0; r <= 17; r++) for (let c = 0; c < 10; c++) board[r][c] = { t: "G", id: 1 };
    BotField.queue = ["T", "I", "J", "L", "O", "S", "Z", "T", "I", "J", "L", "O", "S", "Z"];
    BotField.queueEnd = [];
    BotField.canHold = true;
    BotField.clutchPending = true;
    BotField.spawn();
    let overlap = 0;
    if (BotField.cur) {
      for (const p of occupied(BotField.cur.type, BotField.cur.rot, BotField.cur.x, BotField.cur.y)) {
        const c = p[0], r = p[1];
        if (r >= 0 && r < TOT && c >= 0 && c < COLS && BotField.board[r][c]) overlap++;
      }
    }
    out.clutch = {
      dead: !!BotField.dead, overlap: overlap,
      cur: BotField.cur ? { t: BotField.cur.type, x: BotField.cur.x, y: BotField.cur.y } : null
    };
    for (let r = 0; r < TOT; r++) for (let c = 0; c < COLS; c++) board[r][c] = playerSave[r][c];
  } catch (e) { out.clutch = "ERR:" + ((e && e.stack) || e); }

  /* ================= 2026-12-09 第二轮规则统一（这些会改页面状态，放最后跑） ================= */
  /* 数「含垃圾格的行数」：抬一波 4 行就是 4 行（每行 9 个 G 格，数格子会变 36） */
  const countG = (bd) => { let n = 0; for (let r = 0; r < TOT; r++) { for (let c = 0; c < COLS; c++) { const cd = bd[r][c]; if (cd && (cd.t === "G" || cd === "G")) { n++; break; } } } return n; };

  /* BOT 动作节拍：所有动作（含软降）均跟随传入的基础节拍 */
  try {
    out.tickMs = {
      soft: (typeof botActionTickMs === "function") ? botActionTickMs("soft", 30) : "?",
      hard30: (typeof botActionTickMs === "function") ? botActionTickMs("hard", 30) : "?",
      hard60: (typeof botActionTickMs === "function") ? botActionTickMs("hard", 60) : "?",
      soft60: (typeof botActionTickMs === "function") ? botActionTickMs("soft", 60) : "?"
    };
  } catch (e) { out.tickMs = "ERR:" + ((e && e.stack) || e); }

  /* P1：只有马拉松模式提升等级 */
  try {
    const mode0 = tune.mode, lines0 = lines, lvl0 = level, score0 = score;
    tune.mode = "practice"; lines = 100; level = 1;
    applyScore(4, { spin: false, mini: false }, [39]);
    const practiceLevel = level;
    tune.mode = "marathon"; lines = 100; level = 1;
    applyScore(4, { spin: false, mini: false }, [39]);
    const marathonLevel = level;
    tune.mode = mode0; lines = lines0; level = lvl0; score = score0;
    out.levelRule = { practice: practiceLevel, marathon: marathonLevel };
  } catch (e) { out.levelRule = "ERR:" + ((e && e.stack) || e); }

  /* P2：Hold 只重新生成块，不触发抬垃圾（玩家侧） */
  try {
    const bSave = board.map(r => r.slice());
    const qSave = queue.slice(), qeSave = queueEnd.slice();
    const holdSave = holdType, pendSave = playerGarbagePending, curSave = cur, overSave = over;
    const modeSave2 = tune.mode;
    tune.mode = "versus";                   /* 抬垃圾只在对战/反噬/核弹模式生效 */
    for (let r = 0; r < TOT; r++) for (let c = 0; c < COLS; c++) board[r][c] = 0;
    playerGarbagePending = 4;
    spawn("T", true);                       /* hold 路径：不抬 */
    const holdRows = countG(board), holdPend = playerGarbagePending;
    spawn("T", false);                      /* 正常出块：抬 4 行 */
    const normalRows = countG(board);
    board = bSave; queue = qSave; queueEnd = qeSave; holdType = holdSave;
    playerGarbagePending = pendSave; cur = curSave; over = overSave; tune.mode = modeSave2;
    out.playerHoldRise = { holdRows: holdRows, holdPending: holdPend, normalRows: normalRows };
  } catch (e) { out.playerHoldRise = "ERR:" + ((e && e.stack) || e); }

  /* P3：Hold 不抬垃圾（BOT 侧）+ T-Spin 统一：软降清 rotate 标记 */
  try {
    BotField.reset();
    BotField.hold = "I";
    botGarbagePending = 4;
    BotField.holdPiece();
    const botHoldRows = countG(BotField.board), botHoldPend = botGarbagePending;
    botGarbagePending = 0;
    BotField.reset();
    BotField.cur = { type: "T", rot: 0, x: 3, y: 30 };
    BotField.lastAction = "rotate"; BotField.lastKick = 3;
    BotField.drop();
    out.botRules = { holdRows: botHoldRows, holdPending: botHoldPend, softAction: BotField.lastAction, curY: BotField.cur ? BotField.cur.y : null };
  } catch (e) { out.botRules = "ERR:" + ((e && e.stack) || e); }

  /* P4：hard 之后的动作 = 下一块预输入（预旋转参与生成位判定） */
  try {
    BotField.reset();
    vsBotPlan = ["hard", "cw"]; vsBotPrePlan = [];
    const first = botShiftPlan();
    const preLen = vsBotPrePlan.length;
    BotField.cur = null;
    BotField.spawn();
    out.preInput = { first: first, preLen: preLen, rot: BotField.cur ? BotField.cur.rot : null,
      type: BotField.cur ? BotField.cur.type : null,
      preLeft: vsBotPrePlan.length, planLeft: vsBotPlan.length };
    vsBotPlan = []; vsBotPrePlan = []; BotField.reset();
  } catch (e) { out.preInput = "ERR:" + ((e && e.stack) || e); }

  /* P5：无计划兜底硬降（导入的 BOT 返回 null 时不能原地空等） */
  try {
    const modeSave3 = tune.mode;
    tune.mode = "versus";
    if (typeof running !== "undefined" && (!running || over || paused)) { try{ start(); }catch(e){} }
    await sleep(300);
    window.MatchBot.install({ name: "null-bot", next: function(){ return null; } });
    if (!BotField.board || BotField.board.length !== TOT) BotField.reset();
    const before = BotField.pieces;
    let after = before;
    for (let i = 0; i < 30; i++) {
      await sleep(100);
      after = BotField.pieces;
      if (after > before) break;
    }
    window.MatchBot.useDefault();
    BotField.reset();
    tune.mode = modeSave3;
    out.noPlanFallback = { before: before, after: after, running: !!running, over: !!over };
  } catch (e) { out.noPlanFallback = "ERR:" + ((e && e.stack) || e); }

  return JSON.stringify(out);
})()
