
(() => {
  const rows = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........",".........#",".....##..#","...####..#","...#######","...#######","##.#######","##.#######","##.#######"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const line = new Array(COLS).fill(0);
    const s = rows[r] || "";
    for(let c = 0; c < COLS; c++){ if(s[c] && s[c] !== ".") line[c] = 1; }
    b.push(line);
  }
  const surf = botSurfaceRows(b);
  const pre = botHoleCount(b);
  const bad = [];
  let total = 0, fastClean = 0, bruteClean = 0;
  for(const t of TYPES){
    const rots = (t === "O") ? 1 : (t === "I" || t === "S" || t === "Z") ? 2 : 4;
    for(let rot = 0; rot < rots; rot++){
      for(let x = -3; x < COLS + 1; x++){
        const y = botDropY(b, t, rot, x);
        if(y < 0) continue;
        const cells = BOT_CELLS[t][rot];
        let ok = true;
        for(const p of cells){ if(!botFitsBoard(b, t, rot, x, y)) { ok = false; break; } }
        if(!ok) continue;
        /* 暴力：落下去之后数洞 */
        const nb = b.map(r => r.slice());
        for(const p of cells){ const c = x + p[0], r = y + p[1]; if(r >= 0) nb[r][c] = 1; }
        const brute = botHoleCount(nb) <= pre;
        /* 快速版：只问"这一个落点"是否干净（用同样的逐列扫描规则） */
        let newHoles = 0;
        for(let i = 0; i < cells.length && !newHoles; i++){
          const c = x + cells[i][0];
          let bottom = -1;
          for(let j = 0; j < cells.length; j++) if(cells[j][0] === c - x && cells[j][1] > bottom) bottom = cells[j][1];
          if(cells[i][1] !== bottom) continue;
          for(let r = y + bottom + 1; r < TOT; r++){ if(b[r][c]) break; if(r >= 0){ newHoles++; break; } }
        }
        const fast = (newHoles === 0);
        total++;
        if(fast) fastClean++;
        if(brute) bruteClean++;
        if(fast !== brute) bad.push({ t: t, rot: rot, x: x, y: y, fast: fast, brute: brute });
      }
    }
  }
  /* 也检查整个函数的计数是否等于暴力法的计数（排除井列） */
  let sumFast = 0, sumBrute = 0;
  for(const t of TYPES){
    sumFast += botTypeCleanCount(b, surf, t, 9999);
    let n = 0;
    const rots = (t === "O") ? 1 : (t === "I" || t === "S" || t === "Z") ? 2 : 4;
    for(let rot = 0; rot < rots; rot++){
      for(let x = -3; x < COLS + 1; x++){
        const y = botDropY(b, t, rot, x);
        if(y < 0) continue;
        const cells = BOT_CELLS[t][rot];
        let fits = true;
        for(const p of cells) if(!botFitsBoard(b, t, rot, x, y)) { fits = false; break; }
        if(!fits) continue;
        if(BOT_FLEX_SKIP_WELL && botWellCol >= 0){
          let uw = false;
          for(const p of cells) if(botIsWellCol(x + p[0])) uw = true;
          if(uw) continue;
        }
        const nb = b.map(r => r.slice());
        for(const p of cells){ const c = x + p[0], r = y + p[1]; if(r >= 0) nb[r][c] = 1; }
        if(botHoleCount(nb) <= pre) n++;
      }
    }
    sumBrute += n;
  }
  return JSON.stringify({ total: total, fastClean: fastClean, bruteClean: bruteClean,
                          mismatches: bad.length, sample: bad.slice(0, 6),
                          sumFast: sumFast, sumBrute: sumBrute });
})()
