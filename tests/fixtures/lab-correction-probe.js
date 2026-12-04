/* 实验室 BOT 纠错模式交互探针（browser-smoke 使用）：
   开启 垃圾训练 + 纠错 + 单步 → BOT 放一块 → 记录/撤销 → 键盘手动放一块。
   返回 before/undo/after 状态，供 tests/browser-smoke.mjs 断言。 */
(async function(){
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const click = (id) => { const e = $(id); if(e) e.click(); };
  click("labGarbageTrain"); await sleep(400);
  click("labCorrection"); await sleep(400);
  click("labStepBtn");
  let afterBot = null;
  for(let i=0;i<50;i++){
    await sleep(100);
    afterBot = window.__labCorrState && window.__labCorrState();
    if(afterBot && afterBot.botDone) break;
  }
  const undoDisabled = $("labCorrUndo") ? $("labCorrUndo").disabled : null;
  if($("labCorrUndo") && !$("labCorrUndo").disabled){ click("labCorrUndo"); await sleep(350); }
  const afterUndo = window.__labCorrState && window.__labCorrState();
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowLeft", key: "ArrowLeft", bubbles: true }));
  await sleep(80);
  window.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
  let done = null;
  for(let i=0;i<50;i++){
    await sleep(100);
    done = window.__labCorrState && window.__labCorrState();
    if(done && done.last && done.last.hasUserAfter) break;
  }
  return JSON.stringify({
    hasCheck: !!$("labCorrection"), hasUndo: !!$("labCorrUndo"), hasExport: !!$("labCorrExport"),
    afterBot, undoDisabled, afterUndo, done
  });
})()