/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 85-inner-plan.js
   主规划流程 botPlanActionsInner（目标状态机/井/挖掘）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：5092-5809（共 718 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botPlanActionsInner(state){
  /* [BF2] Backfire 专用策略优先；[VS] 对战（非 backfire）复用同一套专用规划。
     src 行为：无 backfire/vs 时 botBackfirePlan2 在门控处返回 null，等价于直接落空。 */
  try{
    if(state && !state.backfire && state.vs && BOT_VS_MODE){
      const vs2 = botVsPlan(state);
      if(vs2 && vs2.length) return vs2;
    } else {
      const bf2 = botBackfirePlan2(state);
      if(bf2 && bf2.length) return bf2;
    }
  }catch(e){}
  botLastPlanTSpin = false;
  botSeqUsedTS = false;
  botLastChoice = null;        // 每次规划重置：以前只置不空，页面/playLog 里会一直残留上一次的 atkFirst 标签（诊断误导）
  botOrdRelax = 0;
  botDigNeutral = 0;
  botRelaxHole = false;
  botWellPanic = false;
  botRootCandCache = null;     // 根层候选缓存只在本手内有效
  /* 预判四消只在 AI-A 上生效（state.__side === "A"）；其余调用方完全不受影*/
  botPreQuadOn = !!(BOT_PREQUAD_A && state && state.__side === "A");
  botAOnly = !!(state && state.__side === "A");
  botIDecision = null;
  botHoldWhy = "";          // 每次规划重置：Worker 的 wx.why 要反映「这一次」为什么换牌
  botLAInfo = { gap0: 0, next: null, k: 0, best: null };
  const nextType = state.next && state.next[0];
  // 接下4 块里T 就别为了 T 槽去搭形状了（之前会把地形搭烂）
  botTSlotsOK = state.cur.type === "T" || ((state.next || []).slice(0, 5).indexOf("T") >= 0);
  /* 更严的一条：下一块（或暂存里）真的能马上拿到 T，才算「这个洞是给 T-Spin 挖的」
     botTSlotsOK 只看 块内有没T」，太宽—造完洞可能十几块都轮不到 T*/
  botTSlotNext = state.cur.type === "T" || (state.next && state.next[0] === "T") || state.hold === "T";
  botTSpinBudget = 64;      // 每次规划重置：T 槽可行性检查的总次数上
  botUpdateFlexW(state);    // 「可用块型数」只Next 窗口里真的会来的那几
  /* 下一T 还有几块到（0 = 就是手上这块 = 下一块……）
     离得越近，「留着 T 槽」越值钱 —这就是「从后面几块T 反推现在该搭什么形状」的轻量版，
     tsPot × 距离权重，让前几块主动把 T 槽的缺口填出来，而不是等 T 到了再找地方塞*/
  botTDist = (state.cur && state.cur.type === "T") ? 0
    : ((state.next || []).indexOf("T") >= 0 ? (state.next.indexOf("T") + 1) : 99);
  /* T 槽潜力只算「真的会乘出非零分」的情况：tsW = gene.tspin + 距离权重
     距离 > 3 且基因权重为 0 时乘出来恒为 0 —以前照样为每个候选跑一遍全盘扫描
     （AI-A 还能BOT_TS_POT_A 彻底关掉：纯四消打法T 槽是互斥的。） */
  botTSpotOn = botTSlotsOK && (botAOnly ? !!BOT_TS_POT_A : true) &&
    (((botGene.tspin || 0) > 0) ||
     (BOT_TS_PRED_W > 0 && botTDist >= 0 && botTDist <= 3) ||
     !!(window.ATKEXP && window.ATKEXP.needsTSPot && window.ATKEXP.needsTSPot()));
  /* 同时有两I 可用（暂存里 / 下一块）允许拿一个去补地形，否则 I 只留给井 */
  botSecondIAvail = !!(state.cur && state.cur.type === "I" &&
    (state.hold === "I" || (state.next && state.next[0] === "I")));
  /* Backfire：页面（playerState / BotField.toState）会带 backfire 标志。
     打开时把「这一手自己打出的攻击」也当待受垃圾评估（见 botSimulate 里的 bfAtk/GARB）。 */
  botBackfireOn = !!(BOT_BACKFIRE && state && state.backfire);
  /* 反推一个「T 槽目标」：只有 T 1~3 块内、且这一手不T 本身的时候才*/
  botTSlotTarget = (BOT_TS_PREP_W > 0 && botTDist >= 1 && botTDist <= 3)
    ? botTSlotTargetPick(state.board) : null;
  /* T 槽列：T 1~3 块内就留一列凹口；T 到手（botTDist===0）立刻解除，让它能转进去 */
  if(BOT_TS_SLOT && botTDist >= 1 && botTDist <= 3){
    if(botTSlotCol < 0) botTSlotCol = botTSlotColPick(state.board, botWellCol);
  } else {
    botTSlotCol = -1;
  }
  // 攻击条里每一波的攻击数都能看到：BOT 要把「场地会被抬起来」算进评
  botGarbage = versusMode() ? atkTotal(botAtkQueue || botAtk) : 0;
  /* 井列只在「落地前」定一次，整次搜索都按同一列评估（不然深层会左右摇摆）
     消行会把整片墙面一起降下来，井的深度和两侧地形都变—所以「这一手之前刚
     消过行」时重新挑一次最优井列（不是无脑换列：旧列如果仍是最优，挑出来还是它）
     消行数按侧分开记，A/B 交替规划不会互相触发*/
  const sideKey = (typeof botGoalSide !== "undefined" && botGoalSide === "B") ? "B" : "P";
  /* 优先用 state.lines：页面（playerState）和 BotField.toState() 都会带各自那侧的消行数。
     ⚠ Worker 里的 vsStats 只有 clear[4]、**没有 lines**（引擎拼 Worker 源码时只塞了 clear），
     以前这里读 vsStats[sideKey].lines 恒为 undefined→0，于是 botLastLines 永远是 0、
     clearedSinceLastPlan 永远是 false ——「消行后重新挑一次井列」在异步路径**从不触发**，
     而同步路径（页面有真的 vsStats.P.lines）正常触发，同一个 AI 两条路行为不一致。
     没有 state.lines 的调用方（预览推演 / 离线模拟）再退回 vsStats / lines 全局。 */
  const sideLines = (state && typeof state.lines === "number") ? (state.lines | 0)
    : ((typeof vsStats !== "undefined" && vsStats[sideKey] && typeof vsStats[sideKey].lines === "number")
        ? (vsStats[sideKey].lines | 0)
        : ((typeof lines !== "undefined") ? (lines | 0) : 0));
  const clearedSinceLastPlan = sideLines > botLastLines[sideKey];
  botLastLines[sideKey] = sideLines;
  botIAvailNow = ((state.cur && state.cur.type === "I") ? 1 : 0)
               + (state.hold === "I" ? 1 : 0)
               + ((state.next || []).filter(function(t){ return t === "I"; }).length);
  botWellCol = BOT_WELL ? botWellColPick(state.board, clearedSinceLastPlan ? -1 : botWellCol) : -1;
  /* 诊断：井列变了就打印（#tslog=1），带上候选的 [列, I-only 缝数, 井底高度] */
  if(BOT_TS_LOG && botWellInfo && botWellInfo.prev !== botWellCol){
    try{
      console.log("[WELL] pieces=" + (state.pieces|0) + " " + botWellInfo.prev + " -> " + botWellCol +
                  "  I可用=" + botIAvailNow +
                  "  候选=" + JSON.stringify(botWellInfo.cands));
    }catch(e){}
  }
  /* 井列与 I-only 槽冲突时换井（用户实测 种子 7 第 105 块：左侧已有 I-only 缝、
     只有 1 个 I，却仍保持 6-3 井，右侧又会再长一个缝 → 必然崩）。
     换井后 6-3 → 7-2 这类切换，能让 I-only 缝只剩一个。 */
  if(botAOnly && botWellCol >= 0){
    const rw = botWellConflictRepick(state.board, state);
    if(rw >= 0){
      try{ console.log("[WELLREPICK] " + botWellCol + " -> " + rw + "  pieces=" + (state.pieces|0)); }catch(e){}
      botWellCol = rw;
    }
  }
  const botWellPickRaw = botWellCol;      // 纯净模式要用「没被状态机改过」的那一
  /* 诊断：规划前场上「只I 能填」的竖缝总深度（看前瞻到底在防什么） */
  if(botLAInfo) botLAInfo.gap0 = botIOnlyDepthOf(state.board);
  /* 防多井（AI-A）：场上「只I 能填」的深缝 + 当前 口，而手上的 I（当暂存/Next）不够分 
     放弃靠中间的，井只保最外侧那一口：外侧填起来更容易，也不容易被后续块封住*/
  botMultiWell = null;
  botMultiWellHigh = false;
  botAbandonWells = [];
  if(botAOnly && BOT_ANTI_MULTI_WELL && BOT_WELL){
    const slots = botIOnlySlots(state.board);
    if(botWellCol >= 0) slots.push(botWellCol);
    if(slots.length >= 2){
      const iAvail = ((state.cur && state.cur.type === "I") ? 1 : 0)
                   + (state.hold === "I" ? 1 : 0)
                   + (state.next || []).filter(function(t){ return t === "I"; }).length;
      /* 触发条件：I 不够分摊 **或* 意外井已经有  深——后者说明这是一口真的多余井
         不管 Next 里还有几I 都该收掉（用户的观察：I 够的时候它就一直容忍第二口井）*/
      const extraWells = slots.filter(function(w){ return w !== botWellCol; });
      let deepExtra = false;
      if(extraWells.length){
        const mh = {};
        const hNow = (function(){
          const out2 = [];
          const surf0 = botSurfaceRows(state.board);
          for(let c0=0;c0<COLS;c0++) out2.push(TOT - surf0[c0]);
          return out2;
        })();
        for(const w0 of extraWells){
          const sd = [];
          if(w0 > 0 && w0 - 1 !== botWellCol) sd.push(hNow[w0-1] - hNow[w0]);
          if(w0 < COLS-1 && w0 + 1 !== botWellCol) sd.push(hNow[w0+1] - hNow[w0]);
          if(!sd.length) continue;
          const dep = (sd.length === 1) ? sd[0] : Math.min(sd[0], sd[1]);
          if(dep >= 3){ deepExtra = true; break; }
        }
      }
      if(iAvail < slots.length || (BOT_ANTI_MULTI_WELL && deepExtra)){
        /* 保哪一口：先比「四消就绪度」（井底往4 行填得越满越容易兑现），
           就绪度接近时再比谁更靠外（外侧不容易被后续块封住）
           这样两口井都在最边上时也有判—位置不再决定一切*/
        var mwPick = -1, mwBest = -1e9;
        for(var mwI=0; mwI<slots.length; mwI++){
          var mwCol = slots[mwI];
          /* 列 1/8 是 PRI 永久排除的列：防多井也不能把井保到这里（1 格宽边条会变成第二口井）。
             实测（2026-11-28 实时 seed5）：唯一 I-only 缝在 8，防多井把井选到 8 → 5 次单消 @57 崩。 */
          if(mwCol === 1 || mwCol === 8) continue;
          var mwFill = botWellBandFill(state.board, mwCol);
          var mwEdge = Math.min(mwCol, COLS-1-mwCol);
          var mwScore = mwFill * 100 - mwEdge * 0.5;
          if(mwScore > mwBest){ mwBest = mwScore; mwPick = mwCol; }
        }
        if(mwPick >= 0) botWellCol = mwPick;
        botAbandonWells = slots.filter(function(w){ return w !== botWellCol; });
        botMultiWell = { wells: slots.slice(), iAvail: iAvail, well: botWellCol, abandon: botAbandonWells.slice() };
        botMultiWellHigh = stackHeight(state.board) >= (BOT_MW_MIN_H | 0);
        try{ window.__multiWellN = (window.__multiWellN || 0) + 1; }catch(e){}
      }
    }
  }
  /* 有垃/ 有洞：先挖，不认井列
     垃圾行的空缺列看起来像一列“新井”；如果把它当井保着，整行永远凑不满
     就会不断往别处堆、越堆越高。这里直接把 botWellCol -1，让地形/挖洞评估接手*/
  /* [fix5] I-Only 干旱：I-only 缝数 > 可用 I 数时，
     ① 先试所有井列（含 -1 = 这手不要井）看能不能把 I-only 缝数降下来 → 换井；
     ② 一个都降不下来 → 本手果断切 dig（放弃攒井，先整地）。 */
  botIOnlyDrought = false;
  if(botAOnly && BOT_IONLY_DIG && botWellCol >= 0 && botGoal !== "dig"){
    let slotsN = 0;
    try{ slotsN = botIOnlySlots(state.board).length; }catch(e){ slotsN = 0; }
    const iAv = botIAvailNow | 0;
    if(slotsN > 0 && iAv < slotsN){
      const saveW = botWellCol;
      let bestW = saveW, bestN = slotsN;
      for(let w = -1; w < COLS; w++){
        if(w === saveW) continue;
        botWellCol = w;
        let n = 0;
        try{ n = botIOnlySlots(state.board).length; }catch(e){ n = 99; }
        if(n < bestN || (n === bestN && n < slotsN && Math.abs(w - saveW) < Math.abs(bestW - saveW))){
          bestN = n; bestW = w;
        }
      }
      botWellCol = saveW;
      if(bestW !== saveW && bestN < slotsN){
        botWellCol = bestW;                    // 换井（含 w=-1：这手先不要井）
        try{ console.log("[IONLY] 换井 " + saveW + " -> " + bestW + " slots " + slotsN + "->" + bestN + " iAv=" + iAv); }catch(e){}
      }else{
        botIOnlyDrought = true;                // 换井也降不下来 → 果断挖
        try{ console.log("[IONLY] 干旱 slots=" + slotsN + " iAv=" + iAv + " 换井无效 → dig"); }catch(e){}
      }
    }
  }
  const hs0w = botHoleState(state.board);
  let garb0 = 0;
  for(let r=0;r<TOT;r++) for(let c=0;c<COLS;c++){
    const v=state.board[r][c];
    if(v === "G" || (v && v.t === "G")) garb0++;
  }
  /* 行为目标：先完成当前目标再视情况切换；只有场地非常高（≥13 行）才优先挖掘
     well = 建井（允许最2 个洞，不因为一有洞就转去挖
     dig  = 挖掘（最3 才进入；洞清掉或降到  行时回到 well
     stack= 刚打完一发四消后的短暂进整理 块），之后回 well */
  const goalH = stackHeight(state.board);
  const goalQ = (typeof vsStats !== "undefined" && vsStats[botGoalSide] && vsStats[botGoalSide].clear) ? (vsStats[botGoalSide].clear[4] || 0) : 0;
  /* 关键几何：最高的洞（topRow）如果比井的“井口”（最低那列墙的顶面）还高
     井的四消根本清不到它——继续堆只会越堆越高。这时必须优先挖洞，而不是保井
     例外：如果最高的洞就在井列本身，那它就是“预判井底”，不算高于井口，不需要挖*/
  const surfG = botSurfaceRows(state.board);
  let wellRimRow = 0;
  for(let c=0;c<COLS;c++){
    if(botWellCol >= 0 && c >= botWellCol && c < botWellCol + botWellW) continue;
    if(surfG[c] > wellRimRow) wellRimRow = surfG[c];   // 墙最低列的顶面（行号越大越低
  }
  const topHoleInWell = (botWellCol >= 0 && hs0w.topCol >= botWellCol && hs0w.topCol < botWellCol + botWellW);
  /* 预判成功 = 全场最高洞就在指定井列里；这时才挖开它上方的覆盖，让洞直接做井底 */
  const preJudged = (botWellCol >= 0 && hs0w.holes > 0 && hs0w.topCol === botWellCol);
  const preCover = preJudged ? hs0w.cover : 0;
  const holeAboveWellRim = (botWellCol >= 0 && hs0w.holes > 0 && hs0w.topRow < wellRimRow && !topHoleInWell);
  const noDig = (typeof pieces !== "undefined" && pieces < botGoalNoDigUntil);
  const piecesNow = (typeof pieces !== "undefined" ? pieces : 0);
  /* dig 目标井列：preJudged 进入时锁定，退出判定不再用「每块重挑的井列」（井列一换就退出 = 抖动） */
  const preJudgedNow = (botGoalDigWell >= 0 && hs0w.holes > 0 && hs0w.topCol === botGoalDigWell);
  const preCoverNow = preJudgedNow ? hs0w.cover : 0;
  if(botGoal === "dig"){
    /* 退出条件：洞清 / （预判井底模式）目标井列的覆盖已挖平 / 无进度超时。
       2026-11-27 挖掘审计：去掉 goalH<=8 这种「矮就退出」条件 —— 真实对局 #130-#134
       就是「进 dig → 下一块 goalH<=8 马上退出 → 再进」，每两块把 noDig 往前推 6，
       off-well dig 被永久锁死。高堆时挖洞当然要继续，低堆时挖洞更该继续（洞是永久的）。 */
    let iOnlyLeft = 0;
    if(botGoalIOnly){
      try{ iOnlyLeft = botIOnlySlots(state.board).length; }catch(e){ iOnlyLeft = 0; }
    }
    const iOnlyDone = !botGoalIOnly || (iOnlyLeft <= (botIAvailNow | 0));
    const doneDig = botGoalDigOffWell
      ? (hs0w.holes === 0 && iOnlyDone)
      : (hs0w.holes === 0 || !preJudgedNow || preCoverNow === 0);
    /* 无进度超时：dig 连续 BOT_DIG_STALE 块 holes / coverSum 都没降 → 认定挖不动，退出冷却。
       以前 dig 没有超时，会无限期卡在 dig（真实种子 42 #130-#134 抖动、离线 290 块卡死）。 */
    const digStale = (BOT_DIG_STALE > 0) && (piecesNow - botGoalDigAt >= BOT_DIG_STALE) &&
                     hs0w.holes >= botGoalDigHoles && hs0w.coverSum >= botGoalDigCoverSum;
    if(doneDig || digStale){
      botGoal = "well";
      botGoalIOnly = false;
      const wasOffWell = botGoalDigOffWell;
      botGoalDigOffWell = false;
      botGoalDigWell = -1;
      /* 冷却：只有「off-well dig」或「真的挖出进度」才设冷却；预判 dig 短冷却。
         旧逻辑每次退出都 =pieces+6，预判入口又不看冷却 → 进/退抖动会把 noDig 一路前移。 */
      const digProgressMade = (hs0w.holes < botGoalDigHoles) || (hs0w.coverSum < botGoalDigCoverSum);
      botGoalNoDigUntil = Math.max(botGoalNoDigUntil, piecesNow + (digProgressMade ? 3 : (wasOffWell ? 6 : 2)));
    }
  } else if(botAOnly && botIOnlyDrought){
    /* [fix5] I-only 缝比可用的 I 多、换井也降不下来：果断放弃攒井先整地。
       退出：I-only 数 <= 可用 I 数（见 doneDig），或 digStale 超时。 */
    botGoal = "dig";
    botGoalDigOffWell = true;
    botGoalDigWell = -1;
    botGoalDigAt = piecesNow;
    botGoalDigHoles = hs0w.holes;
    botGoalDigCoverSum = hs0w.coverSum;
    botGoalIOnly = true;
  } else if(BOT_DIG_ENABLED && preJudged && preCover >= 2){
    /* 预判井底（洞就在当前井列）：**不看 noDig 冷却**——井列里的埋洞不挖就是永久废井。
       2026-11-27 挖掘审计用例 dig-no-thrash 要求「有洞时 dig 保持 3 块」，靠这条进入。
       浅洞（preCover<2）不值得切 dig，先按 well 打；退出由 digStale（连续 6 块无进度）兜底，
       所以不会像旧代码那样每两块进/退抖动。 */
    botGoal = "dig";
    botGoalDigOffWell = false;
    botGoalDigWell = botWellCol;
    botGoalDigAt = piecesNow;
    botGoalDigHoles = hs0w.holes;
    botGoalDigCoverSum = hs0w.coverSum;
  } else if(BOT_DIG_ENABLED && BOT_DIG_OFF_WELL && hs0w.holes > 0 && !topHoleInWell &&
            (piecesNow >= botGoalNoDigUntil || goalH >= BOT_WELL_MAXH || hs0w.cover >= 2)){
    /* 井列外有洞：2026-11-27 起不再要求「堆 8 行以上」——洞是永久的，矮的时候更该马上挖。
       冷却仍挡「刚挖过没进度的 dig」，但两种情况覆盖冷却：
         · 高堆（>=BOT_WELL_MAXH，dig 审计用例要求）；
         · 洞已经被压了 2 行以上（cover>=2，浅的 1 行洞常能靠消行顺手带掉）。 */
    botGoal = "dig";
    botGoalDigOffWell = true;
    botGoalDigWell = -1;
    botGoalDigAt = piecesNow;
    botGoalDigHoles = hs0w.holes;
    botGoalDigCoverSum = hs0w.coverSum;
  } else if(botGoal === "stack"){
    if((goalH <= 8 && hs0w.holes === 0) || piecesNow >= botGoalStackUntil) botGoal = "well";
  } else if(goalQ > botGoalQuads){
    botGoalQuads = goalQ;
    botGoal = "stack";
    botGoalStackUntil = piecesNow + 6;
  }
  /* 高堆应急（BOT_WELL_PANIC=1 时）：堆到 BOT_WELL_MAXH 以上、且不是正在 dig，
     强制进「降压模式」——之后三条井列硬守卫会放开（见 botSimulate / botCandidates），
     让 BOT 可以借井列消行把高度降下来。 */
  if(BOT_WELL_PANIC && goalH >= BOT_WELL_MAXH && botGoal !== "dig"){
    botWellPanic = true;
    botGoal = "dig";
    botGoalDigOffWell = true;    // 高堆降压：无洞也要能退出 well 逻辑
    botGoalDigWell = -1;
    botGoalDigAt = piecesNow;
    botGoalDigHoles = hs0w.holes;
    botGoalDigCoverSum = hs0w.coverSum;
  }
  if(goalQ > botGoalQuads) botGoalQuads = goalQ;
  /* 只有 dig 才放弃井列。stack（四消后6 块）继续按井规划
     实测在这个窗口里把井列归零，等于「刚打完四消就把井口盖住」，是造洞的高发期*/
  if(botGoal === "dig") botWellCol = -1;
  botProtectWell = false;
  /* 注意：这里不能再看「场上有没有垃圾行」—对战里几乎总有残留垃圾
     一旦要garb0 === 0，保护就等于永远关着，普通块会把井口盖掉
     判据只看「井列本身还开着几格」（它开着就说明垃圾也没占这一列）*/
  if(BOT_WELL && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
    /* 井口还开着多少格：井列从可见区顶端往下，连续空着的行数
       只要  就保—不许任何「非四消」的块碰井列
       之前这里有一堆例外（场上有洞 / 堆到 13 行以/ 井底被填过就放弃保护），
       而那恰恰是最需要留井等 I 的时候：结果 2~3 块普通块先把井口盖上
       I 到手也塞不进去了-bag 7 块才来一I，井口一旦被盖就彻底白堆*/
    let openRows = 0;
    for(let r=BUF;r<TOT;r++){ if(state.board[r][botWellCol]) break; openRows++; }
    if(openRows >= 2) botProtectWell = true;
  }
  /* 高堆应急：放开井列保护（否则「越堆越高 → 无干净落点 → 造洞 → 顶死」） */
  if(botWellPanic) botProtectWell = false;
  // 这两项直接来自对局状态：B2B Combo 会改变下一次消行的真实攻击
  /* B2B / Combo 用「正在规划的那一侧」的真实状态：
     右侧 BOT 自己的场地要它的 F.b2b / F.combo（state 里带过来），
     实验室里 AI-A 用的是玩家场地，退回全局b2b / combo*/
  try{
    /* 优先用 state 里的值：右侧 BOT 的 toState() 带 F.b2b / F.combo，左侧由 playerState() 传。
       ⚠ 以前写成「state 没带就退回 b2b/combo 全局」—— Worker 里根本没有 b2b/combo 这两个变量，
       抛 ReferenceError 被外层 catch 吞掉，于是**异步路径的 B2B/Combo 永远是 false/0**，
       attackLines() 少算 +1（B2B）和连击加成，影响「攻击 ≥4 就硬优先」这类判断。
       现在只用 typeof 取全局，取不到就按 false/0，不会再抛。 */
    const srcB2B = (state.b2b !== undefined) ? !!state.b2b
                 : ((typeof b2b !== "undefined") ? !!b2b : false);
    const srcCombo = (state.combo !== undefined) ? state.combo
                   : ((typeof combo !== "undefined") ? combo : 0);
    botLiveB2B = srcB2B;
    botLiveCombo = Math.max(0, Math.min(20, srcCombo || 0));
  }catch(e){}
  /* ---------- TSD 搭槽状态机（BOT_TSD_PLAN；默认关） ----------
     T 在 1~2 块内到、场上干净且不高 → goal="tsd"，锁定 botTSlotTargetPick 的目标；
     候选层禁止占用 keepSet（横杆行/竖落通道/stem），落点按 needSet 加分。
     T 到手（botTDist=0）或超时/地形变差就退出，交回 well。 */
  {
    const tPieces = (typeof pieces !== "undefined" ? pieces : 0);
    const wantT = !!(BOT_TSD_PLAN && botAOnly && botGoal !== "dig" && botWellCol >= 0 &&
                     botTDist >= 1 && botTDist <= BOT_TSD_PLAN_WIN);
    let okT = false, tgT = null, skipWhy = "";
    if(wantT){
      try{
        const hsT = botHoleState(state.board);
        const mhT = stackHeight(state.board);
        okT = (hsT.holes === 0 && mhT <= BOT_TSD_PLAN_MAXH);
        if(!okT) skipWhy = "holes=" + hsT.holes + " maxH=" + mhT;
        if(okT){
          tgT = botTSDRimPick(state.board, BOT_TSD_PLAN_NEED);
          okT = !!(tgT && tgT.need <= BOT_TSD_PLAN_NEED);
          if(!okT) skipWhy = "target=" + (tgT ? ("need" + tgT.need) : "none");
        }
      }catch(e){ okT = false; skipWhy = "err"; }
      if(BOT_TS_LOG && !okT){
        try{ console.log("[TSDSKIP] t=" + botTDist + " " + skipWhy); }catch(e){}
      }
    }
    if(!okT){
      if(botTSDActive){
        botTSDActive = false; botTSDTarget = null; botTSDStartPieces = -1;
        if(botGoal === "tsd") botGoal = "well";
      }
    }else{
      if(!botTSDActive){ botTSDActive = true; botTSDStartPieces = tPieces; }
      botTSDTarget = tgT;
      botGoal = "tsd";
      if(BOT_TS_LOG){
        try{ console.log("[TSDPLAN] t=" + botTDist + " col=" + tgT.col + " R=" + tgT.gapRow + " need=" + tgT.need + " maxH=" + stackHeight(state.board)); }catch(e){}
      }
      if(BOT_TSD_PLAN_TMO > 0 && botTSDStartPieces >= 0 && (tPieces - botTSDStartPieces) >= BOT_TSD_PLAN_TMO){
        botTSDActive = false; botTSDTarget = null; botTSDStartPieces = -1;
        if(botGoal === "tsd") botGoal = "well";
      }
    }
  }
  /* piece-level TSD：验证通过才执行（默认关） */
  if(BOT_TSD_PLAN2){
    const p2 = botTSDPlan2(state);
    if(p2){ botLastChoice = { tsdPlan2: true }; if(!botHoldWhy) botHoldWhy = "TSD2"; return p2; }
  }
  // 记下落块前的洞状态，评估里才能算「挖开了几/ 填了几个洞
  const hs0 = botHoleState(state.board);
  botPrevCover = hs0.cover; botPrevHoles = hs0.holes; botPrevHoleW = hs0.holeW; botPrevCoverSum = hs0.coverSum; botPrevMinCover = hs0.minCover; botPrevDee = hs0.dee;
  // 「这一手落下后，下一块还出得来吗」按真实的下一块类型判断（下面T-Spin / 候选评估都要用
  botSpawnProbe = nextType || null;
  /* ---------- 纯净模式（AI-A）：只有「候+ CC 评估 + 深搜----------
     上面那些手写特例（全消硬优先 / 攻击硬优/ 预判四消 / 井废填井 / T-Spin 搜索 /
     防多/ well-dig-stack 状态机）全部跳过，CC 那套统一评估自己权衡
     这一条通道是用来回答「更强的算法在这局棋里到底值不值」的，不能被老规则干扰*/
  if(botAOnly && BOT_CLEAN){
    /* 纯净模式不要继承任何外部状态：井列每块按棋盘重新挑（prev=-1），
       否则 wx 里带回来的旧井（比如 0）会一直粘住，整局都在错误的那一列打转*/
    botWellCol = BOT_WELL ? botWellColPick(state.board, -1) : -1;
    botProtectWell = false;
    botPreQuadOn = false;
    botTSlotNext = false; botTSlotCol = -1; botTSlotTarget = null;
    botAbandonWells = []; botMultiWell = null; botMultiWellHigh = false;
    botGoal = "well";
    botSpawnProbe = nextType || null;
    const seqC = botSequencePlan(state);
    if(seqC){ botLastChoice = { clean: true, plan: seqC.slice(0, 6), well: botWellCol }; return seqC; }
    const bcC = botBest(state.board, state.cur.type, nextType);
    if(bcC){ const rC = botReachSet(state.board, state.cur)[bcC.rot + "," + bcC.x]; if(rC) return rC.path.concat(["hard"]); }
    return ["hard"];
  }
  /* 攻击优先（AI-A）：直接打这一手攻击最高的落点（全= 最高攻击，自然包含在内*/
  if(botAOnly && BOT_ATK_FIRST){
    const atkPlan = botHighestAttackPlan(state);
    if(atkPlan) return atkPlan;
  }
  /* 全消硬优先（AI-A）：有能清空全场的一手就直接*/
  if(botAOnly && BOT_PC_HARD){
    const pcPlan = botPerfectClearPlan(state);
    if(pcPlan){ botLastChoice = { pc: true }; return pcPlan; }
  }
  /* 预判四消（AI-A）：井口 、手上正好是 I 且能4 直接打，不进后面的搜索比*/
  if(BOT_PREQUAD_A && state.__side === "A" && state.cur && state.cur.type === "I"){
    const quad = botQuadPlan(state);
    if(quad) return quad;
  }
  /* T-Spin 优先：TSD = 4 / 2 行、TST = 6 / 3 行，攻击效率是四消（4 / 4 行）的两倍
     只要TSD 及以上（atk 4）的现成路线，就先打；四消等T 槽时再说*/
  const tsOn = !botAOnly || BOT_TS_A;   // AI-A 纯四消可以把整套 T-Spin 机制关掉
  if(tsOn && state.cur && state.cur.type === "T"){
    let tsPlan = botFindTSpinPlanAtLeast(state.board, state.cur, BOT_TS_MIN_ATK);
    /* 双保险：再过一遍引擎同款守卫（贴地 + 末步旋转 + 3 角）。路线配发处已经校验过一次，
       这里防其它 flag 组合（BFS/回退路线）绕过去，成本 <0.1ms。 */
    if(tsPlan && !botPlanSpinOK(state.board, state.cur, tsPlan)) tsPlan = null;
    if(tsPlan){ botLastPlanTSpin = true; return tsPlan; }
    /* 诊断tslog=1 打开）：T 到手却没T-Spin 时，到底有没有槽"打出来，
       免得靠猜 门槛也找不到 = 根本没有槽；只有低门槛能找到 = 槽只够单消*/
    if(botAOnly && BOT_TS_LOG){
      let lowOk = false;
      if(BOT_TS_MIN_ATK > 1){ try{ lowOk = !!botFindTSpinPlanAtLeast(state.board, state.cur, 1); }catch(e){} }
      let maxAtk = 0;
      try{
        for(const o of botTSpinOptions(state.board, state.cur)) if(o.atk > maxAtk) maxAtk = o.atk;
      }catch(e){}
      /* 把盘面也打出来（底部 8 行、每10 字符#'=有块 'G'=垃圾，用 / 分隔），
         用户把这一行发过来，我们就能对着同一个盘面测执行器*/
      let dump = "";
      try{
        const rows = [];
        for(let r = TOT - 8; r < TOT; r++){
          let s = "";
          for(let c = 0; c < COLS; c++){
            const v = state.board[r][c];
            s += v ? ((v === "G" || (v && v.t === "G")) ? "G" : "#") : ".";
          }
          rows.push(s);
        }
        dump = " 盘面=" + rows.join("/");
      }catch(e){}
      console.log("[TS] T 到手 目标=" + botGoal + " 堆高=" + stackHeight(state.board) +
                  " 门槛=" + BOT_TS_MIN_ATK + " 最高atk=" + maxAtk + " 低门槛有" + lowOk + dump);
    }
  }
  if(tsOn && state.canHold && state.cur && state.cur.type !== "T" && state.hold === "T"){
    const tsHold = botFindTSpinPlanAtLeast(state.board, { type:"T", rot:0, x:3, y:BUF }, BOT_TS_MIN_ATK);
    if(tsHold){ botLastPlanTSpin = true; botHoldWhy="TS"; return ["hold"]; }
  }
  /* 井只I：井列永远留I（其他块只堆墙），所以「手里是 I、但井还没铺好」时hold 存着
     等井补齐再竖插四—不再判断 Next 里有没有 I
     唯一例外：同时有 2 I 可用（暂存里I，或下一块是 I）时，允许拿一个去补地形*/
  /* 这里必须要求 botWellCol >= 0。曾经放宽成"井列还没选出来也 hold I"
     结果开局反复I 存住、整体节奏被拖死（实测实时块219 130）*/
  /* 【反向取 I】井没就绪、Hold 里压着 I、场上确实有「只有 I 能填」的缝 → 把 I 换出来用掉。
     不取的话 I 一直压在 Hold 里，坏块越堆越多（用户实测种子 29：第 27 块就崩了）。
     取出后下一拍 cur=I，IKEEP 的守卫（井外有 I-only 缝时不许存）会阻止它再被存回去。 */
  if(BOT_I_GET_OUT && state.cur && state.cur.type !== "I" && state.hold === "I" &&
     state.canHold && botWellCol >= 0 && !(botIQuadPotential(state.board) >= 0.999)){
    if(state.canHold && botNeedIColumnNow(state.board)){
      botHoldWhy="IGET"; return ["hold"];
    }
  }
  if(BOT_I_HOLD && state.cur && state.cur.type === "I" && state.canHold && botWellCol >= 0){
    const readyNow = botIQuadPotential(state.board) >= 0.999;     // 现在插下去就能消 4
    const secondI = (state.hold === "I") || (state.next && state.next[0] === "I");
    if(BOT_TS_LOG) console.log("[IHOLD] 进入 canHold=" + state.canHold + " hold=" + state.hold +
                               " well=" + botWellCol + " ready=" + readyNow + " secondI=" + secondI + " goal=" + botGoal);
    if(botPreQuadOn){
      let openRows = 0;
      for(let r=BUF;r<TOT;r++){ if(state.board[r][botWellCol]) break; openRows++; }
      botIDecision = { well: botWellCol, openRows: openRows, ready: readyNow,
                       secondI: !!secondI, held: (!readyNow && !secondI) };
    }
    if(!readyNow && !secondI){
      /* 存 I 的条件（用户口径）：**井没准备好，且「Hold 里的那块」有干净落点**才存。
         否则不存——用 I 继续堆叠（BOT_WELL_HARD 会禁止 I 在井没到 4 行时碰井列）。
         以前是硬规则：只要井没就绪就 hold I，完全不看换进来的是什么 ——
         实测种子 4 第 144 块：I 被存起来、换进来的 Z 没地方放，直接造了个洞。
         （Hold 为空时，"换进来的"就是 Next[0]，按同一标准检查。） */
      const inc = state.hold || ((state.next && state.next[0]) || null);
      let okIn = true;
      if(inc){
        try{ okIn = botTypeCleanCount(state.board, botSurfaceRows(state.board), inc, 1) > 0; }catch(e){ okIn = true; }
      }
      if(okIn && !botNeedIColumnNow(state.board)){ botIKeep = true; botHoldWhy="IKEEP"; return ["hold"]; }
      botIKeep = false;
    }
  }
  /* 井深 3、手里是 I：先存起来，等下一块把井补4 再竖插四消
     否则这块 I 会被拿去铺墙，井又得等下一I —这就是「堆了井却消不了 4 行」的常见原因*/
  if(botProtectWell && botWellCol >= 0 && state.cur && state.cur.type === "I" &&
     state.canHold && state.hold !== "I"){
    const surf2 = botSurfaceRows(state.board);
    let minW2 = 99;
    for(let c=0;c<COLS;c++) if(c !== botWellCol && TOT - surf2[c] < minW2) minW2 = TOT - surf2[c];
    const hW2 = TOT - surf2[botWellCol];
    if(Math.min(4, minW2 - hW2) === 3){
      /* 存 I 之前同样要确认"换进来的那块"有干净落点（用户口径适用于所有存 I 的分支）。
         实测种子 4：这里没检查 → I 被存起、换进来的 Z 干净落点数为 0 → 直接造洞。 */
      const incW = state.hold || ((state.next && state.next[0]) || null);
      let okInW = true;
      if(incW){
        try{ okInW = botTypeCleanCount(state.board, surf2, incW, 1) > 0; }catch(e){ okInW = true; }
      }
      if(okInW && !botNeedIColumnNow(state.board)){ botHoldWhy="WELL3"; return ["hold"]; }
    }
  }
  /* TSD 换序（用户提O-T-S 场景）：手上T，但这块 T 现在放只能普通消行；
     如果先把下一块放下去，槽就刚好补好、T 下一拍能转进去打 TSD —那就hold
     做法：把下一块的几个好落点各模拟一遍，看落完之T 有没atk 的自旋路线*/
  if(BOT_TSD_HOLD && state.cur && state.cur.type === "T" && state.canHold &&
     state.next && state.next[0] && state.next[0] !== "T"){
    const n1 = state.next[0];
    let cands1 = [];
    try{ cands1 = botCandidates(state.board, n1, (state.next || [])[1]); }catch(e){ cands1 = []; }
    cands1.sort(function(a,b){ return b.sim.score - a.sim.score; });
    const K = Math.min(cands1.length, 6);
    for(let i=0;i<K;i++){
      const g = cands1[i].sim && cands1[i].sim.grid;
      if(!g || !botHasTSpinPocket(g)) continue;
      let bestAtk = 0;
      for(const o of botTSpinOptions(g, { type: "T", rot: 0, x: 3, y: BUF })){
        if(o.plan && o.atk > bestAtk) bestAtk = o.atk;
      }
      if(bestAtk >= 4){ botLastPlanTSpin = true; botHoldWhy="TSATK"; return ["hold"]; }
    }
  }
  // 1) 场上已经有能转进去的 T 槽：直接吃（T-Spin 的收益远高于普通消行）
  const tspin = BOT_HOLD_PLAN ? null : botFindTSpinPlan(state.board, state.cur);
  if(tspin) return tspin;
  // 2) 槽位已就绪但手里不是 T：用暂存T 换出来（下一块是 T 也算），别等它自己转
  if(!BOT_HOLD_PLAN && state.canHold && state.cur.type !== "T" &&
     (state.hold === "T" || (!state.hold && state.next && state.next[0] === "T"))){
    if(botFindTSpinPlan(state.board, { type:"T", rot:0, x:3, y:20 })){ botHoldWhy="TSPLAN"; return ["hold"]; }
  }
  // 3) 候选 + 两步评估。暂存判断要用它；深搜万一失败也直接复用这批候选
  const cands = botRootCandidates(state, state.cur.type, nextType, null);
  if(!cands.length){
    /* 诊断 + 紧急兜底：所有硬过滤把落点删光时，不能直接原地硬降
       （实测种子 89 第 27/53 块的 S：计划=["hard"]，块停在出生列落下）。
       这里不带任何硬过滤重新枚举一遍，取分最高的落点。 */
    try{
      if(BOT_TS_LOG){
        console.log("[CAND0] type=" + state.cur.type + " well=" + botWellCol + " next0=" + nextType +
                    " holes=" + hs0.holes + " stack=" + stackHeight(state.board));
      }
    }catch(e){}
    /* 候选为空时，先看看**换牌**能不能解决问题：
       Hold 里那块（或 Next[0]）如果还有干净落点，就把当前块存起来、换它出来。
       实测种子 89 第 27/53 块的 S：Hold 里的 J 换出来放就没洞，比原地硬降好得多。 */
    if(state.canHold){
      const altC0 = state.hold || ((state.next && state.next[0]) || null);
      if(altC0){
        let altList = [];
        try{ altList = botCandidates(state.board, altC0, state.cur.type); }catch(e){ altList = []; }
        if(altList.length){ botHoldWhy = "CAND0HOLD"; return ["hold"]; }
      }
    }
    const raw = [];
    const rotsE = (state.cur.type === "O") ? [0]
                : (state.cur.type === "I" || state.cur.type === "S" || state.cur.type === "Z") ? [0, 1]
                : [0, 1, 2, 3];
    for(const rot of rotsE){
      for(let x = -3; x < COLS + 1; x++){
        const y = botDropY(state.board, state.cur.type, rot, x);
        if(y < 0) continue;
        /* 这里必须带上当前块的真实类型：以前 botSimulateAt 写死 T，非 T 块的兜底是按 T 算的 */
        const sim = botSimulateAt(state.board, rot, x, y, state.cur.type);
        if(!sim) continue;
        raw.push({ rot: rot, x: x, y: y, sim: sim });
      }
    }
    if(raw.length){
      raw.sort(function(a, b){ return b.sim.score - a.sim.score; });
      /* 紧急兜底（所有硬过滤把候选删光）：raw 里按分数从高到低，挑第一个「真的够得着」的落点。
         以前只看 raw[0]，够不着就盲推 `left×5 + hard`—— 那等于完全不管盘面，
         可能把块横推进井列 / 造洞。够不着就干脆原地硬降（至少不会横移进危险列）。 */
      const reachE = botReachSet(state.board, state.cur);
      for(let ri = 0; ri < raw.length && ri < 8; ri++){
        const rE = reachE[raw[ri].rot + "," + raw[ri].x];
        if(rE) return rE.path.concat(["hard"]);
      }
      return ["hard"];
    }
    return ["hard"];
  }
  botLookaheadAdjust(cands, nextType, (state.next && state.next[1]) || null);   // 真正的下一块前瞻（根层，两层）
  cands.sort(function(a, b){ return b.sim.score - a.sim.score; });
  let best = cands[0];
  let bestTotal = best.sim.score;          // 没有下一块信息时，就用单步分比较暂存
  if(nextType){
    const top = cands.slice(0, 4);
    bestTotal = -1e9;
    const after2 = (state.next && state.next[1]) || null;
    for(const c of top){
      botSpawnProbe = after2;                    // 两步评估里看的是「再下一块」还出不出得
      const nx = botBest(c.sim.grid, nextType, after2);
      botSpawnProbe = nextType;
      const total = c.sim.score + (nx ? 0.7 * nx.sim.score : -60);
      if(total > bestTotal){ bestTotal = total; best = c; }
    }
  }
  /* 暂存：和「直接落当前块」用同样的两步深度做对比
     实测过两种「更聪明」的判法，都比这条差 组种× 200 块）
       · 把它交给六步深搜（BOT_HOLD_DEEP）：Hold 掉到 16%，洞 +32%
       · 换出来的那块也取4 落点各算两步（对称比较）：Hold 掉到 15%，洞 +59%
     所以保留这条朴素的比较式：它对「换一下明显更好」的场景最敏感，也最不容易把地形换烂*/
  if(state.canHold && !BOT_HOLD_PLAN){
    const heldType = state.hold || nextType || null;                 // 换出来以后手上是哪一
    const afterType2 = state.hold ? nextType : ((state.next && state.next[1]) || null);
    if(heldType && heldType !== state.cur.type){
      const alt = botBest(state.board, heldType, afterType2);
      if(alt){
        let altTotal = alt.sim.score;
        if(afterType2){
          botSpawnProbe = afterType2;
          const nx2 = botBest(alt.sim.grid, afterType2, (state.next && state.next[2]) || null);
          altTotal += 0.7 * (nx2 ? nx2.sim.score : -60);
        }
        botSpawnProbe = nextType || null;
        // 换出来那一块必须够得着这个落点，否则换了反而卡住（O 的生成位是第 5 列，别写3
        const altReach = botReachSet(state.board,
          { type: heldType, rot: 0, x: heldType === "O" ? 4 : 3, y: BUF });
        // 换出来那块得够得着、而且落完（含垃圾抬升）还能出块，否则宁可不换
        if(altReach[alt.rot + "," + alt.x] && alt.sim.spawnRoom > 0 && altTotal > bestTotal + BOT_HOLD_EDGE){ botHoldWhy="CMP"; return ["hold"]; }
      }
    }
  }
  // 5) 三手全枚举（含所有换牌时机）；关掉才走六步束搜索
  if(BOT_HOLD_PLAN){
    if(BOT_SEARCH_MODE === 2){
      const sp0 = botProtectWell;
      let ccP = null;
      botProtectWell = false;      // 纯 CC 模式：不套用手写的井列保护
      try{ ccP = botCCSearch(state); }catch(e){ ccP = null; }
      botProtectWell = sp0;
      if(BOT_TS_LOG){ try{ console.log("[CCMODE] plan=" + JSON.stringify(ccP)); }catch(e){} }
      if(ccP){ if(!botHoldWhy) botHoldWhy = "CC"; return ccP; }
    }
    if(BOT_SEARCH_MODE === 1){
      const beamP = botBeamPlan(state);
      if(beamP){ if(!botHoldWhy) botHoldWhy = "BEAM"; return beamP; }
    }
    const seq = botSequencePlan(state);
    if(seq){
      if(seq[0] === "hold" && !botHoldWhy) botHoldWhy = "SEQ";   // 序列搜索里的换牌（诊断口径）
      if(botSeqUsedTS) botLastPlanTSpin = true;
      return seq;
    }
  }
  if(USE_DEEP_PLAN){
    const deep = botDeepPlan(state);
    if(deep){
      if(deep[0] === "hold" && !botHoldWhy) botHoldWhy = "DEEP";
      return deep;
    }
  }
  // 走位：先一次性算出「这一块实际能到达哪些 (rot,x)」，再在里面按分数挑
  // 高堆时方块常常在悬空下面的洞里生成，只能左右挪一两格 —先验证能到达，才不会出现
  // 「评估选了个好位置、实际被踢墙推着落到别处」或者「走不到就原地硬降把自己堵死」
  const reach = botReachSet(state.board, state.cur);
  const rk = function(c){ return c.rot + "," + c.x; };
  const reachable = cands.filter(function(c){ return !!reach[rk(c)]; });
  // 挑选顺序：够得着且不会顶> 够得着（会顶死也比够不着强）
  const order = [];
  const bestOk = reach[rk(best)] && best.sim.spawnRoom > 0;
  if(bestOk) order.push(best);
  for(const c of reachable) if(c !== best && c.sim.spawnRoom > 0) order.push(c);
  if(reach[rk(best)] && !bestOk) order.push(best);   // 实在没有安全解才考虑会顶死的
  for(const c of reachable) if(c !== best && !(c.sim.spawnRoom > 0)) order.push(c);
  const pick = order[0];
  if(pick) return reach[rk(pick)].path.concat(["hard"]);
  /* 兜底①：井带废了就用 I 填井。放在这里（正常路径选不出落点之后）而不是提前 return，
     否则它会覆盖更好的计划（种子 42 第 115 块：I 被扔进井里只消 1 行）。 */
  if(botAOnly && BOT_WELL_FILL){
    const fillPlan = botWellFillPlan(state);
    if(fillPlan){ botLastChoice = { wellFill: true, well: botWellCol }; return fillPlan; }
  }
  /* 兜底②（挖掘审计 FIX-4）：挖洞期 / 高堆应急时别再「出生列原地硬降」——
     那一手在锯齿高堆上能造 6~17 个洞。改从全部可达落点里挑「最小伤害」的那个。 */
  if((botGoal === "dig" || botWellPanic) && state.cur){
    const em = botEmergencyPlace(state);
    if(em){ botLastChoice = { emergency: true, goal: botGoal }; return em; }
  }
  return ["hard"];
}
/* 一次BFS：当前这块从真实位置出发，用游戏里同一fits / 踢墙规则能到达哪(rot,x)
   以及到达它们的最短动作序列。方块在洞里生成时，这份集合会只剩下一两列 —这正是关键信息
   旋转只取踢墙表里「第一个放得下」的偏移（和 F.rotate 完全一致）
   一次规划里同一(棋盘, 方块) 会被2~4 次（根层四条路径各问一次）
   而这个结果只读、没人改按「棋盘引+ 方块姿势」缓存一份
   单次 BFS 实测 ~314µs，缓存下来一块棋能省 0.5~1ms*/
