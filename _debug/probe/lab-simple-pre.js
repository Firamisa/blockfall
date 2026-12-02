/* 浏览器实测 AI-A（简单攻击 BOT） vs Cold Clear：PRE 脚本
   在页面加载 1.2s 后执行：开「同序列」、对手切 Cold Clear、确认「简单攻击 BOT」勾上，然后重开一局。 */
(() => {
  const fire = (el, type) => el.dispatchEvent(new Event(type, { bubbles: true }));
  const chk = (id, on) => {
    const el = document.getElementById(id);
    if (!el) return "missing:" + id;
    if (el.checked !== on) { el.checked = on; fire(el, "change"); }
    return "ok";
  };
  const st = {};
  window.__aiSimpleDebug = true;
  st.sameSeq = chk("labSameSeq", true);
  const sel = document.getElementById("labOppSel");
  if (sel) { sel.value = "cc"; fire(sel, "change"); st.opp = sel.value; }
  st.simple = chk("labSimpleBOT", true);
  st.hasSimple = (typeof aiASimplePlan === "function");
  st.simpleEnabled = (window.__aiSimpleBOT !== false);
  try { start(); st.restart = "ok"; } catch (e) { st.restart = "ERR:" + ((e && e.message) || e); }
  return JSON.stringify(st);
})()
