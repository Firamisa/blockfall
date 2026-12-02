/* 单元测试：场地上有洞时，预判四消（botQuadPlan）是否被拒
   构造：井列 6 空 4 行、带内其余填满（可以消四），但在别处造一个被埋住的洞 */
(() => {
  const mk = function(){ const b=[]; for(let r=0;r<TOT;r++) b.push(new Array(COLS).fill(0)); return b; };
  function build(withHole){
    const b = mk();
    /* 底部 4 行：除井列 6 外全满 */
    for(let r=TOT-4;r<TOT;r++) for(let c=0;c<COLS;c++) if(c !== 6) b[r][c] = 1;
    if(withHole){
      b[TOT-1][1] = 0;              /* 底层挖空 */
      b[TOT-2][1] = 1;              /* 上面盖住 → 形成一个洞 */
    }
    return b;
  }
  const next = ["I","S","Z","O","L"];
  const run = function(withHole){
    const b = build(withHole);
    const st = { board: b, cur: { type: "I", rot: 0, x: 3, y: BUF }, next: next, hold: null, canHold: true, __side: "A" };
    try{ botWellCol = 6; botGarbage = 0; }catch(e){}
    let plan = null, err = null;
    try{ plan = botQuadPlan(st); }catch(e){ err = String(e); }
    return { withHole: withHole, quad: !!plan, plan: plan ? plan.slice(0,6) : null, err: err };
  };
  const a = run(false);
  const b = run(true);
  return JSON.stringify({ clean: a, holed: b, flag: (typeof BOT_QUAD_NO_HOLE !== "undefined") ? BOT_QUAD_NO_HOLE : "undef" });
})()
