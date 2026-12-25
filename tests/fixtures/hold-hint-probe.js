/* 浏览器探针 · 练习模式 AI 提示：Hold 槽为空时也要能提示「先 Hold 再放换入块」
   ----------------------------------------------------------------------------
   每个局面的盘面 / 当前块 / 暂存 / Next 均固定；规划器在这些局面首动作确实选 hold：
     - quad 空暂存：当前 Z，计划 ["hold","cw","hard"] → 入场块 = next[0] = L；
     - h2   空暂存：当前 I，计划 ["hold","left","left","left","hard"] → 入场块 = next[0] = O；
     - zero 空暂存：当前 I，计划同上 → 入场块 = next[0] = O；
     - quad / h2 已有暂存 I：仍应提示使用暂存块 I（回归，不被本次修改破坏）。
   返回 JSON 供 tests/hold-hint-browser.test.mjs 断言。 */
(async () => {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = { ok: false, errors: [], cases: {} };
  const OCC = "........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../L.L....L.L/.LG....L.L/LGLL...L.L/L.LG...L.G/G......L../G..LLL.G../LLGLLGLL.L";
  const EMPTY = "........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........../........L./...L....L./L..L...LLL/G..LL..LLL/LGLLL.LLLL/..LGLLLLL./.GGGLLLLL./G..GLL.GGL/..L..LLLGL";
  function setState(boardStr, curType, hold, next) {
    const rows = boardStr.split("/");
    const b = [];
    for (let r = 0; r < TOT; r++) {
      const row = new Array(COLS).fill(0);
      for (let c = 0; c < COLS; c++) {
        const ch = rows[r] && rows[r][c];
        if (ch && ch !== ".") row[c] = { t: ch === "#" ? "G" : ch, id: 9000 + r * 10 + c };
      }
      b.push(row);
    }
    board = b;
    holdType = hold || null;
    canHold = true;
    queue = next.slice();
    pieces = 20; lines = 0; b2b = false; combo = -1;
    clearing = null; spawnWait = null; spawnHold = false; clutchPending = false;
    cur = null; curSpawn = null;
    spawn(curType, false);
  }
  try {
    pickMode("practice");
    start();
    await wait(300);
    const sel = document.getElementById("aiHintBot");
    const cases = [
      { name: "quad_empty", bot: "quad", board: OCC, cur: "Z", hold: null, next: ["L", "I", "L", "Z", "T"], expectType: "L", expectHold: true },
      { name: "h2_empty", bot: "h2", board: EMPTY, cur: "I", hold: null, next: ["O", "T", "J", "I", "S"], expectType: "O", expectHold: true },
      { name: "zero_empty", bot: "zero", board: EMPTY, cur: "I", hold: null, next: ["O", "T", "J", "I", "S"], expectType: "O", expectHold: true },
      { name: "quad_stored", bot: "quad", board: OCC, cur: "Z", hold: "I", next: ["L", "I", "L", "Z", "T"], expectType: "I", expectHold: true },
      { name: "h2_stored", bot: "h2", board: OCC, cur: "Z", hold: "I", next: ["L", "I", "L", "Z", "T"], expectType: "I", expectHold: true },
    ];
    for (const cs of cases) {
      sel.value = cs.bot;
      sel.dispatchEvent(new Event("change"));
      await wait(60);
      setState(cs.board, cs.cur, cs.hold, cs.next);
      await wait(1800);   // 提示默认延迟 1000ms，留足规划耗时
      const st = window.__aiHint ? window.__aiHint.state() : null;
      const hint = st && st.hint;
      let overlap = -1;
      if (hint) {
        overlap = 0;
        try {
          for (const p of occupied(hint.type, hint.rot, hint.x, hint.y)) {
            const c = p[0], r = p[1];
            if (r >= 0 && r < TOT && c >= 0 && c < COLS && board[r][c]) overlap++;
          }
        } catch (e) { overlap = -1; }
      }
      out.cases[cs.name] = {
        cur: cur && cur.type, hold: holdType, next0: queue[0],
        expectType: cs.expectType, expectHold: cs.expectHold,
        hint: hint, overlap: overlap,
        status: (document.getElementById("aiHintState") || {}).textContent || "",
      };
    }
    out.ok = true;
  } catch (e) { out.errors.push(String(e && e.stack || e)); }
  return JSON.stringify(out);
})()
