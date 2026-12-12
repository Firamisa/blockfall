/* 浏览器冒烟 · 高地形：练习模式 AI 提示落点 + Clutch 后 Hold 抬升
   ----------------------------------------------------------------------------
   A) 把场地堆到生成区（row 18 起，col 0 留井），强制一次 Clutch 出块（y < BUF）。
      等 AI 提示算出后：提示的落点不能与棋盘重叠，也不能跑到实际生成位上面。
   B) 同一高场地再 Clutch 出块 → 按 Hold：换出的块也应被 Clutch 抬升（不能判死）。
   返回 JSON 供 browser-smoke.mjs 断言。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { errors: [] };
  const blankBoard = () => { const b = []; for (let r = 0; r < TOT; r++) b.push(new Array(COLS).fill(0)); return b; };
  const highBoard = () => {
    const b = blankBoard();
    for (let r = 18; r < TOT; r++) for (let c = 1; c < COLS; c++) b[r][c] = { t: "L", id: 1000 + r * 10 + c };
    return b;
  };
  const overlap = (piece) => {
    let n = 0;
    try {
      for (const p of occupied(piece.type, piece.rot, piece.x, piece.y)) {
        const c = p[0], r = p[1];
        if (r >= 0 && r < TOT && c >= 0 && c < COLS && board[r][c]) n++;
      }
    } catch (e) { return -1; }
    return n;
  };

  try {
    pickMode("practice");
    start();
  } catch (e) { out.errors.push("start: " + e); return JSON.stringify(out); }
  await wait(250);

  /* ---------- A) 高地形 + Clutch 出块 → AI 提示 ---------- */
  try {
    board = highBoard();
    cur = null; curSpawn = null; clearing = null; spawnWait = null; clutchPending = true; canHold = true;
    spawn(null, false);
    out.spawnA = { cur: cur ? { type: cur.type, x: cur.x, y: cur.y } : null,
      spawn: curSpawn ? { rot: curSpawn.rot, x: curSpawn.x, y: curSpawn.y } : null,
      clutchPending: !!clutchPending, over: !!over };
    await wait(1400);   // 提示默认延迟 1000ms
    const st = window.__aiHint ? window.__aiHint.state() : null;
    out.hint = st ? st.hint : null;
    out.hintOverlap = out.hint ? overlap(out.hint) : -1;
    out.hintAboveSpawn = (out.hint && curSpawn) ? (out.hint.y < curSpawn.y) : null;
    out.hintState = (document.getElementById("aiHintState") || {}).textContent || "";
  } catch (e) { out.errors.push("A: " + e); }

  /* ---------- B) Clutch 后 Hold ---------- */
  try {
    start();
    await wait(150);
    board = highBoard();
    cur = null; curSpawn = null; clearing = null; spawnWait = null; clutchPending = true; canHold = true;
    spawn(null, false);
    out.beforeHold = { cur: cur ? { type: cur.type, x: cur.x, y: cur.y } : null, over: !!over };
    doHold();
    out.afterHold = { cur: cur ? { type: cur.type, x: cur.x, y: cur.y } : null,
      spawn: curSpawn ? { rot: curSpawn.rot, x: curSpawn.x, y: curSpawn.y } : null,
      hold: holdType, over: !!over };
    out.holdOverlap = cur ? overlap({ type: cur.type, rot: cur.rot, x: cur.x, y: cur.y }) : -1;
  } catch (e) { out.errors.push("B: " + e); }

  return JSON.stringify(out);
})()
