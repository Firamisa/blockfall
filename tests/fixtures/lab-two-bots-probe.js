/* 实验室两侧 BOT 选择回归探针（browser-smoke 使用）
   ----------------------------------------------------------------------------
   验证：
   1. 左侧「AI-A」与右侧「AI-B」都有同一套选择器（quad/h2/pc/zero/classic/cc）；
   2. 切换成不同 BOT 后：两个场地标签/表格表头/导入名同步更新，且两侧都在正常落块；
   3. 结算标题显示正确的胜方名字（用 forced dead 触发一次 finishVersus）；
   4. 所有动作（含软降）统一跟随基础节拍，不再单独区分软降。 */
(async function(){
  const sleep = (ms) => new Promise(r => setTimeout(r, ms));
  const out = {};
  const $ = (id) => document.getElementById(id);
  const fire = (id, val) => { const s = $(id); if(!s) return false; s.value = val; s.dispatchEvent(new Event("change", { bubbles: true })); return true; };
  const labels = () => ({
    tagA: ($("labTagA") || {}).textContent,
    tagB: (document.querySelector("#botWrap .bot-tag") || {}).textContent,
    nameA: ($("labBotNameA") || {}).textContent,
    nameB: ($("labBotName") || {}).textContent,
    hdrA: ($("labColHdrA") || {}).textContent,
    hdrB: ($("labColHdrB") || {}).textContent,
    bots: window.__labBots || null
  });

  try {
    out.selExists = !!$("labBotSelA") && !!$("labOppSel");
    out.optsA = $("labBotSelA") ? Array.from($("labBotSelA").options).map(o => o.value) : null;
    out.optsB = $("labOppSel") ? Array.from($("labOppSel").options).map(o => o.value) : null;
    out.tick = {
      soft: (typeof botActionTickMs === "function") ? botActionTickMs("soft", 30) : "?",
      hard30: (typeof botActionTickMs === "function") ? botActionTickMs("hard", 30) : "?",
      hard60: (typeof botActionTickMs === "function") ? botActionTickMs("hard", 60) : "?",
      soft60: (typeof botActionTickMs === "function") ? botActionTickMs("soft", 60) : "?"
    };
    out.initial = labels();
  } catch (e) { out.setup = "ERR:" + ((e && e.stack) || e); }

  /* 切到「左 Hydrogen-TSpin / 右 DeepSeek-Quad」，跑一会儿看两边是否都在落块 */
  try {
    out.switchA = fire("labBotSelA", "h2");
    out.switchB = fire("labOppSel", "quad");
    const p0 = pieces, b0 = BotField.pieces, r0 = window.__resetN | 0;
    const samples = [];
    for (let k = 0; k < 8; k++) {
      await sleep(200);
      samples.push({ t: (k + 1) * 200, p: pieces, b: BotField.pieces, over: !!over, run: !!running, resetN: window.__resetN | 0 });
    }
    out.afterSwitch = labels();
    out.advance = { pieces0: p0, pieces1: pieces, bot0: b0, bot1: BotField.pieces };
    out.advTrace = { resets: (window.__resetN | 0) - r0, samples: samples };
  } catch (e) { out.afterSwitch = "ERR:" + ((e && e.stack) || e); }

  /* 胜方标题（右侧胜）：先把右侧切到 Hydrogen-TSpin，再直接触发一次「玩家/左侧输」结算 */
  try {
    /* 左=DeepSeek-Quad、右=DeepSeek-Zero：右侧胜应显示「DeepSeek-Zero 胜」，不能串成左侧名字 */
    fire("labBotSelA", "quad");
    fire("labOppSel", "zero");
    out.switchB2 = $("labOppSel").value;
    await sleep(150);
    if (typeof finishVersus === "function") finishVersus(false);
    let title2 = "";
    for (let i = 0; i < 20; i++) {
      await sleep(60);
      title2 = ($("ovTitle") || {}).textContent || "";
      if (title2) break;
    }
    out.winTitleRight = title2;
  } catch (e) { out.winTitleRight = "ERR:" + ((e && e.stack) || e); }
  /* 等自动开下一局，然后验证「左侧胜」标题 */
  await sleep(3200);
  try {
    out.restart = { running: !!running, over: !!over };
    fire("labBotSelA", "h2");
    fire("labOppSel", "quad");
    await sleep(400);
    out.winTitleLeft = "";
  } catch (e) { out.restart = "ERR:" + ((e && e.stack) || e); }

  /* 结算标题：强制右侧 BOT 顶出 → playerWon=true → 应显示左侧名「Hydrogen-TSpin 胜」 */
  try {
    out.overBefore = !!over;
    fire("labBotSelA", "h2");
    fire("labOppSel", "quad");
    await sleep(300);
    BotField.dead = true;
    let title = "";
    for (let i = 0; i < 20; i++) {
      await sleep(60);
      title = ($("ovTitle") || {}).textContent || "";
      if (title) break;
    }
    out.winTitleLeft = title;
  } catch (e) { out.winTitleLeft = "ERR:" + ((e && e.stack) || e); }

  return JSON.stringify(out);
})()
