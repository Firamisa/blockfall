/* 浏览器单人口径验证（对照组）：单人模式 + 同序列 + 关闭「简单攻击 BOT」（走旧内置规划器）。
   URL hash: #seed=N */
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
  st.solo = chk("labSolo", true);
  st.simple = chk("labSimpleBOT", false);
  try { start(); st.restart = "ok"; } catch (e) { st.restart = "ERR:" + ((e && e.message) || e); }
  return JSON.stringify(st);
})()
