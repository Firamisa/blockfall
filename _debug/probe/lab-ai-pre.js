/* 浏览器实测通用 PRE：同序列 + 选对手（cc|base）+ 选 AI-A（simple|old），然后重开一局。
   URL hash 参数：&opp=base / &aiA=old（默认 opp=cc、aiA=simple） */
(() => {
  const h = location.hash || "";
  const wantOpp = /(?:^|[#&])opp=base/.test(h) ? "base" : "cc";
  const wantOld = /(?:^|[#&])aiA=old/.test(h);
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const chk = (id, on) => {
    const el = document.getElementById(id);
    if (!el) return "missing:" + id;
    if (el.checked !== on) { el.checked = on; fire(el, "change"); }
    return "ok";
  };
  const st = { opp: wantOpp, aiA: wantOld ? "old" : "simple" };
  window.__aiSimpleDebug = true;
  st.sameSeq = chk("labSameSeq", true);
  const sel = document.getElementById("labOppSel");
  if (sel) { sel.value = wantOpp; fire(sel, "change"); }
  st.simple = chk("labSimpleBOT", !wantOld);
  st.simpleEnabled = (window.__aiSimpleBOT !== false);
  try { start(); st.restart = "ok"; } catch (e) { st.restart = "ERR:" + ((e && e.message) || e); }
  return JSON.stringify(st);
})()
