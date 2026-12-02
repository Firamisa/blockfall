/* 诊断：把 botPlanActions 包一层，凡是「手上是 I」的规划都记录
   入口状态（goal/well/preQuadOn/候选数）+ 返回的计划 + 盘面。
   用法：DSH_PRE_FILE 指向本文件（在页面里执行），并关掉异步，日志看 DSH_LOG=1 的输出。 */
(() => {
  let wrapped = false;
  const iv = setInterval(function(){
    if(wrapped) return;
    const orig = window.botPlanActions;
    if(typeof orig !== "function") return;
    wrapped = true;
    clearInterval(iv);
    window.botPlanActions = function(state){
      const isI = !!(state && state.cur && state.cur.type === "I");
      let plan = null, err = null;
      try{ plan = orig(state); }catch(e){ err = String(e); }
      if(isI){
        const rows = [];
        try{
          for(let r = TOT - 6; r < TOT; r++){
            let s = "";
            for(let c = 0; c < COLS; c++) s += state.board[r][c] ? "#" : ".";
            rows.push(s);
          }
        }catch(e){}
        try{
          console.log("[IPLAN] goal=" + botGoal + " well=" + botWellCol + " wW=" + botWellW +
                      " pre=" + botPreQuadOn + " hold=" + state.hold + " canHold=" + state.canHold +
                      " next=" + (state.next || []).join("") +
                      " plan=" + JSON.stringify(plan) + (err ? (" ERR=" + err) : "") +
                      " band=" + JSON.stringify(rows));
        }catch(e){}
      }
      return plan;
    };
  }, 4);
  return "iplan installed";
})()
