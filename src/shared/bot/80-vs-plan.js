/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 80-vs-plan.js
   对战专用规划（botVsPlan）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4982-5091（共 110 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botVsPlan(state){
  /* [VS] 对战模式（state.vs 且非 backfire）：复用 Backfire 专用规划器。
     与 botBackfirePlan2 的差异全部由传进 botBFScore2 的 vs=true 生效（见 [VS] 开关段）。 */
  if(!BOT_VS_MODE || !BOT_BF_MODE || !state || !state.cur || !state.board) return null;
  if(state.backfire || !state.vs) return null;
  botBFOn = true;
  botBFKPlans++;
  botBFVsPlans++;
  botBFKLogTick();
  botBFVsLogTick();
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ reach = null; }
  if(!reach) return null;
  const wave = botBFWave2(state.board);
  botBF3SetPhase(state.board, wave, state.pieces);   /* [BF3] 每手规划时判定相位（trap/creep/safe） */
  const nxt = (state.next && state.next[0]) || null;
  let best = null, bestSc = -1e18;
  for(const k in reach){
    const st = reach[k];
    const p1 = botBFLightPlace(state.board, state.cur.type, st.rot, st.x);
    if(!p1) continue;
    let sc = botBFScore2(state.board, p1.grid, p1.cleared, wave, true)
      + botBFFillGain(state.board, state.cur.type, st.rot, st.x, p1.y);
    /* 2 层前瞻：用下一块的最佳落点评估这一手的后续 */
    if(BOT_BF_2PLY && nxt){
      let best2 = -1e18;
      const wave2 = botBFWave2(p1.grid);
      const spawnX = nxt === "O" ? 4 : 3;
      let reach2 = null;
      try{ reach2 = botReachSet(p1.grid, { type: nxt, rot: 0, x: spawnX, y: BUF }); }catch(e){ reach2 = null; }
      if(reach2){
        let cnt = 0;
        for(const k2 in reach2){
          if(cnt++ > 60) break;
          const st2 = reach2[k2];
          const p2 = botBFLightPlace(p1.grid, nxt, st2.rot, st2.x);
          if(!p2) continue;
          const sc2 = botBFScore2(p1.grid, p2.grid, p2.cleared, wave2, true)
            + botBFFillGain(p1.grid, nxt, st2.rot, st2.x, p2.y);
          if(sc2 > best2) best2 = sc2;
        }
      }
      if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
    }
    if(sc > bestSc){ bestSc = sc; best = st; }
  }
  /* ===== [BFK] 换牌支线 =====
     held = 暂存块（空则抽队列第一块）；held === cur.type 时换牌无意义，跳过。
     换牌后执行层会先 doHold→spawn(held)，held 从标准生成位 (rot0, x, BUF) 出生；
     所以 reachH 也从该出生位枚举，返回 ["hold"].concat(path,["hard"])。
     换牌后的下一块：有暂存 → next[0]（队列不变）；无暂存 → next[1]（next[0] 被抽到手上）。 */
  if(BOT_BFK_HOLD && state.canHold){
    const held = state.hold || ((state.next && state.next[0]) || null);
    if(held && held !== state.cur.type){
      botBFKHoldEligible++;
      const nxtH = state.hold ? ((state.next && state.next[0]) || null)
                              : ((state.next && state.next[1]) || null);
      const spawnXH = held === "O" ? 4 : 3;
      let reachH = null;
      try{ reachH = botReachSet(state.board, { type: held, rot: 0, x: spawnXH, y: BUF }); }catch(e){ reachH = null; }
      let bestH = null, bestHSc = -1e18;
      if(reachH){
        for(const kh in reachH){
          const sth = reachH[kh];
          const ph = botBFLightPlace(state.board, held, sth.rot, sth.x);
          if(!ph) continue;
          let sc = botBFScore2(state.board, ph.grid, ph.cleared, wave, true)
            + botBFFillGain(state.board, held, sth.rot, sth.x, ph.y);
          if(BOT_BF_2PLY && nxtH){
            let best2 = -1e18;
            const wave2 = botBFWave2(ph.grid);
            const spawnX2 = nxtH === "O" ? 4 : 3;
            let reach2 = null;
            try{ reach2 = botReachSet(ph.grid, { type: nxtH, rot: 0, x: spawnX2, y: BUF }); }catch(e){ reach2 = null; }
            if(reach2){
              let cnt = 0;
              for(const k2 in reach2){
                if(cnt++ > 60) break;
                const st2 = reach2[k2];
                const p2 = botBFLightPlace(ph.grid, nxtH, st2.rot, st2.x);
                if(!p2) continue;
                const sc2 = botBFScore2(ph.grid, p2.grid, p2.cleared, wave2, true)
                  + botBFFillGain(ph.grid, nxtH, st2.rot, st2.x, p2.y);
                if(sc2 > best2) best2 = sc2;
              }
            }
            if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
          }
          if(sc > bestHSc){ bestHSc = sc; bestH = sth; }
        }
      }
      if(bestH && bestHSc > bestSc + BOT_BFJ_HOLD_MARGIN){
        const pathH = (bestH.path && bestH.path.length) ? bestH.path.slice() : [];
        pathH.push("hard");
        botWellCol = -1;
        botGoal = "bf";
        botBFKHoldPlans++;
        botBFVsHoldPlans++;
        botBFKLogTick();
        return ["hold"].concat(pathH);
      }
    }
  }
  if(!best) return null;
  const path = (best.path && best.path.length) ? best.path.slice() : [];
  path.push("hard");
  botWellCol = -1;
  botGoal = "bf";
  return path;
}
