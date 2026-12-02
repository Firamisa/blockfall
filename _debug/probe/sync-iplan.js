/* 关掉异步规划 + 开单人 + 给 botPlanActions 装日志（只记录"手上是 I"的决策）
   用法：DSH_PRE_FILE 指向本文件 */
(() => {
  try{
    const a = document.getElementById("labAsync");
    if(a && a.checked) a.click();
  }catch(e){}
  try{
    const cb = document.getElementById("labSolo");
    if(cb && !cb.checked) cb.click();
  }catch(e){}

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
        try{
          const rows = [];
          for(let r = TOT - 6; r < TOT; r++){
            let s = "";
            for(let c = 0; c < COLS; c++) s += state.board[r][c] ? "#" : ".";
            rows.push(s);
          }
          console.log("[IPLAN] goal=" + botGoal + " well=" + botWellCol + " pre=" + botPreQuadOn +
                      " hold=" + state.hold + " canHold=" + state.canHold +
                      " next=" + (state.next || []).join("") +
                      " plan=" + JSON.stringify(plan) + (err ? (" ERR=" + err) : "") +
                      " band=" + JSON.stringify(rows));
        }catch(e){}
      }
      return plan;
    };
  }, 4);
  return "sync+iplan";
})()
