/* 主菜单导航探针（browser-smoke 第 12 项）
   ----------------------------------------------------------------------------
   覆盖需求里逐条列出的行为：
     ① 首屏 = 主菜单（单人 / 多人），且顶栏「← 主菜单」在菜单里隐藏；
     ② 二级菜单 + 「← 返回」按钮能退回上一级；
     ③ Esc 在首屏不再往上退（已经在主菜单）；
     ④ 对局中顶栏「← 主菜单」→ 先确认；「继续游戏」不丢进度，「放弃并返回」回主菜单；
     ⑤ 多人 → 混战 → 开局设置（人数）→ 开始，人数确实传给了 melee.js；
     ⑥ 混战进行中也能直接退出回主菜单（场地清掉、对局停下）。
   返回 JSON 字符串给 tests/browser-smoke.mjs 断言。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  async function waitFor(fn, ms) {
    var t0 = Date.now();
    while (Date.now() - t0 < ms) {
      var v = null;
      try { v = fn(); } catch (e) { v = null; }
      if (v) return v;
      await w(80);
    }
    return null;
  }
  var o = {};

  o.boot = {
    open: GameMenu.isOpen(),
    screen: GameMenu.screen(),
    homeHidden: document.getElementById("btnHome").style.display === "none",
    ovHidden: document.getElementById("overlay").classList.contains("hide"),
    /* 多人卡片上的两个角标：真人数 + 联机（玩家页 online.js 在 → 可加在线房间） */
    multiBadges: Array.prototype.map.call(document.querySelectorAll(".gm-choice.multi .gm-choice-n"), function (e) { return e.textContent; })
  };

  /* ①→② 首屏 → 单人模式 → 返回 */
  document.querySelector('[data-act="go"][data-screen="solo"]').click(); await w(90);
  o.solo = { screen: GameMenu.screen(), stack: GameMenu.stack().join("/"), items: document.querySelectorAll(".gm-item").length };
  document.getElementById("gmBack").click(); await w(90);
  o.back = { screen: GameMenu.screen() };

  /* ②b 多人模式：只有混战一张卡；混战开局设置里有「在线房间」表单 */
  document.querySelector('[data-act="go"][data-screen="multi"]').click(); await w(90);
  o.multi = {
    screen: GameMenu.screen(),
    lead: (document.querySelector(".gm-lead h2") || {}).textContent || "",
    tags: Array.prototype.map.call(document.querySelectorAll(".gm-item i"), function (e) { return e.textContent; }),
    items: document.querySelectorAll(".gm-item").length
  };
  document.querySelector('[data-act="go"][data-screen="melee"]').click(); await w(120);
  o.meleeOnlineForm = {
    screen: GameMenu.screen(),
    stack: GameMenu.stack().join("/"),
    onlineForm: !!document.getElementById("gmOnlineServer"),
    onlineName: !!document.getElementById("gmOnlineName"),
    joinBtn: !!document.querySelector('[data-act="online-join"]'),
    countChips: document.querySelectorAll('[data-act="count"]').length
  };
  document.getElementById("gmBack").click(); await w(90);

  /* ③ 首屏按 Esc：应当留在主菜单（不能把菜单关掉） */
  document.dispatchEvent(new KeyboardEvent("keydown", { code: "Escape", key: "Escape", bubbles: true, cancelable: true }));
  await w(80);
  o.escRoot = { open: GameMenu.isOpen(), screen: GameMenu.screen() };

  /* ④ 开一局马拉松 → 顶栏返回 → 继续 → 再返回 → 放弃 */
  document.querySelector('[data-act="go"][data-screen="solo"]').click(); await w(70);
  document.querySelector('[data-mode="marathon"]').click();
  /* 引擎现在有 3-2-1 倒计时（玩家页马拉松/对战/混战），等真正 running 再断言 */
  await waitFor(function () { return running && !over; }, 6000);
  o.playing = {
    menu: GameMenu.isOpen(),
    running: running,
    mode: tune.mode,
    homeShown: document.getElementById("btnHome").style.display !== "none"
  };
  document.getElementById("btnHome").click(); await w(140);
  o.ask = { confirm: !document.getElementById("gmConfirm").classList.contains("hide"), running: running };
  document.querySelector('[data-act="confirm-no"]').click(); await w(160);
  o.declined = { menu: GameMenu.isOpen(), running: running };
  document.getElementById("btnHome").click(); await w(140);
  document.querySelector('[data-act="confirm-yes"]').click(); await w(280);
  o.abandoned = { menu: GameMenu.isOpen(), screen: GameMenu.screen(), running: running, over: over };

  /* ⑤ 多人 → 混战 → 5 人 → 开始 */
  document.querySelector('[data-act="go"][data-screen="multi"]').click(); await w(80);
  document.querySelector('[data-act="go"][data-screen="melee"]').click(); await w(80);
  o.meleeScreen = { screen: GameMenu.screen(), stack: GameMenu.stack().join("/") };
  document.querySelector('[data-act="count"][data-val="5"]').click(); await w(80);
  document.querySelector('[data-act="melee-start"]').click();
  await waitFor(function () { return window.Melee && Melee.isOn(); }, 6000);
  await w(1200);
  o.melee = {
    menu: GameMenu.isOpen(),
    on: !!(window.Melee && Melee.isOn()),
    panels: document.querySelectorAll(".mpanel").length,
    hiddenCount: (document.getElementById("ovMeleeCount") || {}).value,
    mode: tune.mode
  };

  /* ⑥ 混战进行中直接退出 */
  document.getElementById("btnHome").click(); await w(140);
  document.querySelector('[data-act="confirm-yes"]').click(); await w(300);
  o.meleeExit = {
    menu: GameMenu.isOpen(),
    screen: GameMenu.screen(),
    on: !!(window.Melee && Melee.isOn()),
    panels: document.querySelectorAll(".mpanel").length,
    running: running
  };

  return JSON.stringify(o);
})()
