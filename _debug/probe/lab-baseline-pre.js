/* 浏览器实测「旧 AI-A（内置调参规划器）」 vs Cold Clear：PRE（对照组）
   同序列 + CC 对手 + 关掉「简单攻击 BOT」，重开一局。 */
(() => {
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const chk = (id, on) => {
    const el = document.getElementById(id);
    if (!el) return "missing:" + id;
    if (el.checked !== on) { el.checked = on; fire(el, "change"); }
    return "ok";
  };
  const st = {};
  st.sameSeq = chk("labSameSeq", true);
  const sel = document.getElementById("labOppSel");
  if (sel) { sel.value = "cc"; fire(sel, "change"); st.opp = sel.value; }
  st.simple = chk("labSimpleBOT", false);
  st.simpleEnabled = (window.__aiSimpleBOT !== false);
  try { start(); st.restart = "ok"; } catch (e) { st.restart = "ERR:" + ((e && e.message) || e); }
  return JSON.stringify(st);
})()
