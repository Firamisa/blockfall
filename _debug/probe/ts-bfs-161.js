/* 用 #161 的盘面测试通用 BFS：能不能找到那个 DT 炮的 TSD */
(() => {
  const ROWS = ["..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........","..........",".....##...","..#..###..","###..##...","###.###.##","#######..#","######...#","#######.##","#######.##","G.GGGGGGGG","GGG.GGGGGG","GGG.GGGGGG","GGG.GGGGGG","GGG.GGGGGG","GGGGGGG.GG","GGGGGGG.GG","GGGGGGG.GG","GGGGGGG.GG","GGG.GGGGGG","GGGGGGGG.G","G.GGGGGGGG"];
  const b = [];
  for(let r = 0; r < TOT; r++){
    const row = new Array(COLS).fill(0);
    const line = ROWS[r] || "";
    for(let c = 0; c < COLS; c++){ const ch = line[c]; if(ch && ch !== ".") row[c] = 1; }
    b.push(row);
  }
  try{ botAOnly = true; }catch(e){}
  let routes = [], err = null;
  try{ routes = botTSpinRoutes(b, { type: "T", rot: 0, x: 3, y: BUF }, 4); }
  catch(e){ err = String(e); }
  let oldN = 0;
  try{ oldN = botTSpinOptions(b, { type: "T", rot: 0, x: 3, y: BUF }).filter(o => o.plan && o.atk >= 4).length; }catch(e){}
  return JSON.stringify({
    err: err, oldN: oldN, bfsN: routes.length,
    top: routes.slice(0, 3).map(r => ({ rot: r.rot, x: r.x, y: r.y, atk: r.atk, ki: r.ki, plan: r.plan.slice(0, 12) })),
    hasTarget: routes.some(r => r.rot === 2 && r.x === 6)
  });
})()
