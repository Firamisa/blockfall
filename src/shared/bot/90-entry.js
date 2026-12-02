/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 90-entry.js
   对外入口 botPlanActions + 预规划缓存
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4433-4511（共 79 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botPlanActions(state){
  if(state && state.portfolio && !state._portfolioInner){
    const pp = botPortfolioPlan(state);
    if(pp) return pp;
  }
  botCachedPlace = null;          // 每次规划先清空：只有本次搜索真的产出了「下一块」才写回
  let r = botPlanActionsInner(state);
  /* 折叠末尾的连续软降：0G 下"先摆好位置再硬降"和"一格一格软降到底"在多数情况下落点相同，
     但前者只要 1 拍、后者要十几拍（这是"做不成 T-Spin 时还在软降"和整体变慢的来源）。
     ⚠ 但有些软降是**必须的**（要钻到屋檐底下），折叠会改变落点（实测普通消行从 0 涨到 20）。
     所以只在**折叠后终点不变**时才折叠（用 botPlanEnd 真的模拟一遍比较）。 */
  if(r && r.length > 1){
    let i = r.length - 1;
    while(i >= 0 && (r[i] === "soft" || r[i] === "down")) i--;
    if(i < r.length - 1){
      const out = r.slice(0, i + 1);
      if(out.length && out[out.length - 1] === "hard") out.pop();
      out.push("hard");
      let same = false;
      try{
        const a = botPlanEnd(state.board, state.cur, r, state.cur.type);
        const b = botPlanEnd(state.board, state.cur, out, state.cur.type);
        same = !!(a && b && a.rot === b.rot && a.x === b.x && a.y === b.y);
      }catch(e){ same = false; }
      if(same) r = out;
    }
  }
  /* ---------- 「下一块」预规划缓存 ----------
     这一手的落点定了之后，直接把「落子 + 消行」后的盘面算出来，再给真正要出的下一块挑一个落点，
     连同盘面签名 / hold / next[0] 交给页面。下一块出生时这四项全一致 → 页面直接把它翻成动作，
     不用再等一次完整规划（约 150~350ms）。任何一项不一致就丢弃、走正常规划。
     代价只是一次 botCandidates（约 10~20ms），远小于省掉的整次规划。
     ⚠ 只对这一手「不换牌」的计划做：换牌后落的是换进来的那块，用当前块的形状去推会推错。 */
  botCachedPlace = null;
  try{
    if(BOT_PREFETCH && r && r.length && r[0] !== "hold" && state && state.cur && state.next && state.next.length){
      const end = botPlanEnd(state.board, state.cur, r, state.cur.type);
      if(end){
        const sim = botSimulateAt(state.board, end.rot, end.x, end.y, state.cur.type);
        if(sim && sim.grid){
          const nx = state.next[0] || null;
          const n0 = state.next[1] || null;
          if(nx){
            const cs = botCandidates(sim.grid, nx, n0, true, null);
            if(cs && cs.length){
              cs.sort(function(a, b){ return b.sim.score - a.sim.score; });
              botCachedPlace = { type: nx, rot: cs[0].rot, x: cs[0].x,
                                 hold: (state.hold || null), n0: n0, sig: botPlaceSig(sim.grid) };
            }
          }
        }
      }
    }
  }catch(e){ botCachedPlace = null; }
  /* 诊断：返回的是「只有 hold」时，打印是哪个分支决定的（#tslog=1 可见） */
  if(BOT_TS_LOG && r && r.length === 1 && r[0] === "hold"){
    try{
      console.log("[HOLDWHY] " + botHoldWhy + " cur=" + (state && state.cur ? state.cur.type : "?") +
                  " hold=" + (state ? state.hold : "?") + " next=" + (state && state.next ? state.next.slice(0,3).join("") : "?"));
    }catch(e){}
  }
  if(BOT_TS_LOG && botPlanDbgN < 8){
    botPlanDbgN++;
    try{
      console.log("[PDBG] #" + botPlanDbgN + " type=" + (state && state.cur ? state.cur.type : "?") +
                  " side=" + (state ? state.__side : "?") + " pieces=" + (state ? state.pieces : "?") +
                  " aOnly=" + botAOnly + " -> " + JSON.stringify(r));
    }catch(e){}
  }
  if(BOT_TS_LOG && botAOnly && state && state.cur && state.cur.type === "I"){
    try{
      console.log("[IPLAN] pieces=" + (state.pieces !== undefined ? state.pieces : "?") +
                  " goal=" + botGoal + " well=" + botWellCol + " pre=" + botPreQuadOn +
                  " hold=" + state.hold + " canHold=" + state.canHold +
                  " next=" + (state.next || []).join("") + " -> " + JSON.stringify(r));
    }catch(e){}
  }
  return r;
}
