/* 实验室纠错撤销：波次回退回归（browser-smoke 使用）
   走到第一波垃圾后撤销 BOT 落子，再手动落一块：
   - 撤销后实验室波次计数必须回到波前；
   - 手动落子后只应重新注入这一波，不能重复叠加。 */
(async function(){
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const $ = (id) => document.getElementById(id);
  const corr = () => { try{ return window.__labCorrState(); }catch(e){ return null; } };
  const lab = () => { try{ return window.__labTrainState(); }catch(e){ return null; } };
  const gt = () => { try{ return window.__garbageTrainState(); }catch(e){ return null; } };
  const click = (id) => { const e = $(id); if(e) e.click(); };
  click("labGarbageTrain"); await sleep(500);
  click("labCorrection"); await sleep(500);
  let before = null;
  for(let step=1; step<=14; step++){
    click("labStepBtn");
    for(let i=0;i<80;i++){ await sleep(100); const c=corr(); if(c && c.botDone) break; }
    if(lab() && lab().waves >= 1){ before = { lab: lab(), gt: gt(), corr: corr() }; break; }
  }
  if(!before) return JSON.stringify({ ok:false, reason:"no wave reached" });
  click("labCorrUndo"); await sleep(400);
  const afterUndo = { lab: lab(), gt: gt(), corr: corr() };
  /* 手动落子：BOT 计划长度/落子节拍不同的实现会让「撤销后立刻按键」偶发被吞，
     所以重试几次（多按左移无副作用，Space 落子后 hasUserAfter 置真即停）。 */
  let afterManual = null;
  for(let attempt=0; attempt<4 && !afterManual; attempt++){
    await sleep(attempt ? 600 : 80);
    window.dispatchEvent(new KeyboardEvent("keydown", { code:"ArrowLeft", key:"ArrowLeft", bubbles:true }));
    await sleep(120);
    window.dispatchEvent(new KeyboardEvent("keydown", { code:"Space", key:" ", bubbles:true }));
    for(let i=0;i<40;i++){
      await sleep(100);
      const d = corr();
      if(d && d.last && d.last.hasUserAfter){ afterManual = { lab: lab(), gt: gt(), corr: d }; break; }
    }
  }
  return JSON.stringify({ ok: !!afterManual, before: before, afterUndo: afterUndo, afterManual: afterManual });
})()