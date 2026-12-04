/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 34-candidates.js
   落点候选生成 + 各类过滤器 + 根层候选
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：1972-2407（共 436 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botCandidates(board, type, afterType, noTSpot, prevHS){
  const out = [];
  /* 旋转去重：O 4 个朝向、I/S/Z rot2/rot3 rot0/rot1 是同一形状
     硬降落点完全一样。以前每种都枚举一遍，白算掉将近三成候选*/
  const rots = type === "O" ? [0]
    : (type === "I" || type === "S" || type === "Z") ? [0, 1]
    : [0, 1, 2, 3];
  /* T 槽潜力要先算一遍「这块落完之后的场地」，是单次评估里最贵的一项
     全枚举时没必要每个候选都算：先按不含 T 槽的地形分排序，只给K 个补算，
     再重排。和「每个都算」相比只是把几乎不可能入选的落点省掉，选择基本不变*/
  const wantTS = botTSpotOn && !noTSpot;
  /* 多井应急：取消“只从干净落点里挑”的预筛；允许为了消行/降高度先造洞，之后再挖 */
  const mwRelax = botAOnly && BOT_MW_RELAX && !!botMultiWellHigh;
  /* 廉价预筛（不建棋盘、不评分）：
       用「每列第一个实心行」直接算出硬降落点（botDropYFrom）；
       数出这一手会新增几个洞、填掉几个原有的—纯整数运算
     有「净增洞 0」的落点时，只给这些做完整模拟（硬约束最终也只会留下它们）；
     一个都没有时才按「净增洞最少、落得最低」取BOT_PRESIM_K 个
     实测每块 sim 3µs，而这一遍预筛总共只要 0.5µs 左右 —大多数局面下
     三分之二的候选根本不需要算完整分*/
  const surf = botSurfaceRows(board);
  const pre = [];
  for(const rot of rots){
    const cells = BOT_CELLS[type][rot];
    for(let x=-3; x<COLS+1; x++){
      const y = botDropYFrom(board, type, rot, x, surf);
      if(y < 0) continue;
      let newHoles = 0, filled = 0;
      for(let i=0;i<cells.length;i++){
        const c = x + cells[i][0], r = y + cells[i][1];
        if(r < 0) continue;
        /* 下方那格被盖新洞（除非下方那格也是本块的格子*/
        const br = r + 1;
        if(br < TOT && !board[br][c]){
          let selfAbove = false;
          for(let j=0;j<cells.length;j++){
            if(cells[j][0] === cells[i][0] && cells[j][1] === cells[i][1] + 1){ selfAbove = true; break; }
          }
          if(!selfAbove) newHoles++;
        }
        /* 这一格落在本列最高实心行之下 它填进了一个原有的*/
        if(r > surf[c]) filled++;
      }
      pre.push({ rot: rot, x: x, y: y, net: newHoles - filled });
    }
  }
  let pool = pre;
  if(pre.length > 1 && !mwRelax){
    const clean = [];
    for(const p of pre) if(p.net <= 0) clean.push(p);
    if(clean.length){
      pool = clean;
      /* 有干净落点时，仍然保留少量「造洞」候选：T 槽豁免要靠它们（不保留就永远
         打不出刻意挖T 槽）。只在下一块真能拿T 时才多算这几个*/
      if(BOT_TS_WAIVE && (!botAOnly || (BOT_TS_A && BOT_TS_WAIVE_A)) && botTSlotNext){
        const holed = [];
        for(const p of pre) if(p.net > 0) holed.push(p);
        holed.sort(function(a,b){ return (a.net - b.net) || (b.y - a.y); });
        for(let i=0;i<holed.length && i<BOT_PRESIM_HOLE_K;i++) pool.push(holed[i]);
      }
    } else {
      pre.sort(function(a,b){ return (a.net - b.net) || (b.y - a.y); });
      pool = pre.slice(0, BOT_PRESIM_K);
    }
  }
  if(mwRelax && pool.length > BOT_PRESIM_K * 3) pool = pool.slice(0, BOT_PRESIM_K * 3);
  for(const p of pool){
    const sim = botSimulate(board, type, p.rot, p.x, afterType, wantTS ? true : noTSpot, prevHS, p.y);
    if(sim) out.push({ rot: p.rot, x: p.x, y: p.y, sim: sim });
  }
  /* 硬约束（AI-A 纯四消）：井还健康、又不在挖洞期时*不许打普通消*~3 行）
     一次普通消行就把「等 I 的四行带」拆掉了：本来再填两块就能四消，消掉 2 行等
     把已经铺好的一半白干，而且节奏一乱后面就再也对不I 的到来
     以前只靠 BOT_NO_ORD_W 20 分，被「消行顺手压低堆高」的收益盖过去了
     堆得很高 BOT_NO_ORD_MAXH）时放行自救；只有一个落点都不普通消行时才回退*/
  /* 注意：这*不要**要求 botWellCol >= 0 —开局前几块井列可能还没选出来，
     以前加了这个条件，导致种5 3 块就打了个普通单消（开局禁令根本没生效）*/
  if(botAOnly && BOT_NO_ORD_HARD && !mwRelax && botGoal !== "dig" && out.length > 1 &&
     (BOT_NO_ORD_ALLH || stackHeight(board) <= BOT_NO_ORD_MAXH)){
    /* 普通消行禁令的前提是「还有别的干净落点」。两种口径：
       · 默认（严格）：直接砍掉所有 1~3 行消行（旧行为，调参就按这个）；
       · botRelaxHole（兜底通道）：「全场没有干净落点」时的第二轮枚举，
         如果去掉普通消行就一个干净落点都不剩，而干净候选全是普通消行，就放行它们。
         否则 BOT 只能去造永久洞（种子 2 第 139 块，140 块死）。 */
    const preHoleN0 = (prevHS && prevHS.holes !== undefined) ? prevHS.holes : botHoleState(board).holes;
    const isClean0 = function(c){ return c.sim.holes <= preHoleN0; };
    const nonOrdClean = [], cleanOrd = [], nonOrd = [];
    for(const c of out){
      const l = c.sim.lines | 0;
      const isOrd = (l > 0 && l < 4);
      if(!isOrd) nonOrd.push(c);
      if(isClean0(c)){
        if(isOrd) cleanOrd.push(c);
        else nonOrdClean.push(c);
      }
    }
    if(botRelaxHole && !nonOrdClean.length && cleanOrd.length){
      out.length = 0;
      for(const c of cleanOrd) out.push(c);
      botOrdRelax = (typeof botOrdRelax === "number" ? botOrdRelax : 0) + 1;
    } else if(nonOrd.length){
      out.length = 0;
      for(const c of nonOrd) out.push(c);
    }
    if(BOT_TS_LOG){
      console.log("[ORDBAN] " + type + " 目标=" + botGoal + " 候" + out.length +
                  " 干净非普通=" + nonOrdClean.length + " 干净普通=" + cleanOrd.length +
                  " relax=" + (botRelaxHole ? 1 : 0) + " 堆高=" + stackHeight(board));
    }
  } else if(botAOnly && BOT_NO_ORD_HARD && BOT_TS_LOG){
    console.log("[ORDBAN] 未生目标=" + botGoal + " 候" + out.length + " 堆高=" + stackHeight(board) + " (maxH=" + BOT_NO_ORD_MAXH + ")");
  }
  if(wantTS && out.length > 1){
    out.sort(function(a,b){ return b.sim.score - a.sim.score; });
    const K = Math.min(14, out.length);
    for(let i=0;i<K;i++){
      const c = out[i];
      const s2 = botSimulate(board, type, c.rot, c.x, afterType, false, prevHS, c.y);
      if(s2) c.sim = s2;
    }
    out.sort(function(a,b){ return b.sim.score - a.sim.score; });
  }
  /* 用户问的「为什么加了相邻高度差惩罚，还是会出现两列」—
     因为高度差只是症状：想要的井本身就是  的落差，意外多出来的才是坏的
     所以这里改判据*这一手不许新造出"意外**（除井列外、比可比邻居 的列）
     已经存在的意外井不管（那是历史遗留，交给防多井机制去填），只新造出来的"
     想在井里竖插当然允许——井列本身被 botIOnlySlots 排除了*/
  if(botAOnly && BOT_NO_NEW_WELL && out.length > 1 && botWellCol >= 0){
    const preWells = {};
    for(const w0 of botIOnlySlots(board)) preWells[w0] = 1;
    const keep = [];
    for(const c of out){
      let bad = false;
      for(const w1 of botIOnlySlots(c.sim.grid)){ if(!preWells[w1]){ bad = true; break; } }
      if(!bad) keep.push(c);
    }
    if(keep.length){
      /* 注意：要先记下「有没有被过滤掉」，再重置 out（以前的写法在重置之后比较，恒为 false） */
      const filtered = keep.length < out.length;
      out.length = 0;
      for(const c of keep) out.push(c);
      if(filtered) botNewWellBlocked++;
      try{ window.__newWellBlocked = (window.__newWellBlocked || 0) + (filtered ? 1 : 0); }catch(e){}
    }
  }
  /* 【I 只能四消进井】I 落进井列时，如果这一手消不到 4 行就剔掉。
     实测种子 42 第 115 块：井里只铺了 1 行，I 被扔进井里消 1 行，白扔一个 I。
     全部候选都被剔掉时保留原样（否则无路可走，交给 CAND0 的换牌/兜底）。 */
  if(botAOnly && BOT_I_WELL_QUAD_ONLY && type === "I" && out.length > 1 && !botWellPanic){
    const keepI = [];
    for(const c of out){
      let uw = false;
      try{ uw = botUsesWell("I", c.rot, c.x, c.y); }catch(e){ uw = false; }
      if(uw && c.sim.lines < 4) continue;
      keepI.push(c);
    }
    if(keepI.length && keepI.length < out.length){
      out.length = 0;
      for(const c of keepI) out.push(c);
    }
  }
  /* dig 期「不许把洞埋得更深」的硬约束（2026-11-27 挖掘审计 FIX-4）：
     dig 时如果存在「洞数不增、且洞上方覆盖总数也不增」的中性落点，就只保留它们。
     以前 dig 只有软评分（埋一行 -10/20 分，被其它项淹没），实测 502 手 dig 里 30 手埋洞、
     其中 18 手明明有中性落点却选了埋洞（且能把洞埋死到再也挖不开）。
     注意：不强制要求「消行」——中性落点里仍然优先靠评分挑。 */
  if(botAOnly && botGoal === "dig" && out.length > 1){
    const hsD = botHoleState(board);
    if(hsD.holes > 0){
      const neutral = [];
      for(const c of out){
        if(c.sim.holes <= hsD.holes && c.sim.hs && c.sim.hs.coverSum <= hsD.coverSum) neutral.push(c);
      }
      if(neutral.length && neutral.length < out.length){
        out.length = 0;
        for(const c of neutral) out.push(c);
        botDigNeutral = (typeof botDigNeutral === "number" ? botDigNeutral : 0) + 1;
      }
    }
  }
  /* 硬约束：这一手不许造洞（除了「造出来下一步就能用 T-Spin 消掉」的槽）
     为什么不能只holePen：单步评分里1 cover=3 的洞要扣 45~48 分，看着够重
     可在多手搜索里，后面几层的绝对分动辄 -200 ~ -6005 分被淹没 —
     实测（种1234567，第 13 块）BOT 宁可J 的脚踩在更高的右邻列上、让竖着
     那条腿悬在空列上方（col7 高度 2、col8 高度 5），造出 cover=3 的洞，只因为
     「把右边低处填起来」的深搜总分比干净落点150 分。所以要在这里直接剔除
     只有在「一个干净落点都没有」时才回退到原候选（否则会无路可走）*/
  const preHoleN = (prevHS && prevHS.holes !== undefined) ? prevHS.holes : botHoleState(board).holes;
  /* 【兜底通道 botRelaxHole】正常枚举里「一个不新造洞的落点都没有」时，用放宽规则再枚举一次：
     借井列消行（井列格子全在消掉的行里）与「唯一的干净落点是普通消行」都放行，
     宁可打一发单/双消，也不要留一个永远挖不掉的洞（种子 2 第 139 块就是这么死的）。
     只在确实无干净落点时触发，所以默认的严格井列保护/禁普通消行在绝大多数手上完全不变。 */
  if(botAOnly && !botRelaxHole && BOT_RELAX_FALLBACK){
    let anyClean = false;
    for(let i=0;i<out.length;i++){ if(out[i].sim.holes <= preHoleN){ anyClean = true; break; } }
    if(out.length && !anyClean){
      botRelaxHole = true;
      let r2 = null;
      try{ r2 = botCandidates(board, type, afterType, noTSpot, prevHS); }catch(e){ r2 = null; }
      botRelaxHole = false;
      if(r2 && r2.length){
        for(let i=0;i<r2.length;i++){
          if(r2[i].sim.holes <= preHoleN) return botFlexHardFilter(r2);
        }
      }
    }
  }
  /* TSD 状态机：禁止占用锁定目标的 keepSet（T 的竖落通道 / 横杆行 / stem）。
     有替代落点才过滤；全被过滤就退回原列表，避免无路可走。 */
  if(botAOnly && BOT_TSD_PLAN_HARD && botTSDActive && botTSDTarget && botGoal === "tsd" && out.length > 1){
    const keepT = [];
    for(const c of out){
      if((c.sim.lines | 0) >= 4){ keepT.push(c); continue; }
      let bad = false;
      try{
        const cs = occupied(type, c.rot, c.x, c.y);
        for(const p of cs){ if(botTSDTarget.keepSet[p[1] + "," + p[0]]){ bad = true; break; } }
      }catch(e){ bad = false; }
      if(!bad) keepT.push(c);
    }
    if(keepT.length && keepT.length < out.length){
      out.length = 0;
      for(const c of keepT) out.push(c);
    }
  }
  if(out.length > 1){
    const clean = [], holed = [];
    for(const c of out){ if(c.sim.holes <= preHoleN) clean.push(c); else holed.push(c); }
    /* T 槽豁免的检查很贵（botTSpinOptions 一0.1~0.2ms）。造洞的落点如果每个都查，
       全场都在造洞时规划会3 倍（实测 106ms/33ms/块）。所以：
       只查「按分数最可能被选中」的K 个造洞落点
       每次规划总共只查 botTSpinBudget 次，超了就一律按坏洞处理
       结果：T-Spin 该怎么打还是怎么打（真正会被选中的那几个都查过），但代价有上限*/
    if(holed.length && BOT_TS_WAIVE && (!botAOnly || (BOT_TS_A && BOT_TS_WAIVE_A)) && botTSlotNext && botTSpinBudget > 0){
      holed.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const K = Math.min(holed.length, BOT_TS_CHECK_PER_NODE);
      for(let i=0;i<K && botTSpinBudget>0;i++){
        const c = holed[i];
        if(!botHasTSpinPocket(c.sim.grid)) continue;
        botTSpinBudget--;
        let bestAtk = 0;
        for(const o of botTSpinOptions(c.sim.grid, { type: "T", rot: 0, x: 3, y: BUF })){
          if(o.plan && o.atk > bestAtk) bestAtk = o.atk;
        }
        if(bestAtk >= BOT_TS_WAIVE_MIN) c.sim.isTSlot = true;
      }
    }
    const tsSlot = holed.filter(function(c){ return c.sim.isTSlot; });
    if(clean.length) return botFlexHardFilter(botBalanceFilter(botWallSchedFilter(tsSlot.length ? clean.concat(tsSlot) : clean, surf, noTSpot)));
    /* 【全场没有干净落点 → 保底用「地形最好」的落点】（用户口径 2026-11-27）
       以前这里按「洞最少优先」压分：每多 1 个洞再扣 BOT_NOCHOICE_HOLE_W(120)，
       结果会把「地形明显更好、只多一个浅洞」的落点排到后面，甚至选中把井/通道堵死的形状。
       现在改成：既然这一手必然造洞，就按**落完之后的纯地形分**挑最好的那个 ——
       洞数 / 高度 / 起伏 / 井 / 四消带 都在 botBoardScore 里，只是把「消行带来的攻击收益」剔除
       （cleared 传 0；而消行让场地变矮的收益已经体现在 grid 里了）。
       直接覆盖 sim.score：下游（根层排序、序列搜索、深搜）都按 sim.score 排，等于整个保底链都按地形挑。 */
    for(const c of out){
      try{ c.sim.score = botBoardScore(c.sim.grid, 0, false, c.sim.hs || null, 0).score; }
      catch(e){ /* 拿不到地形分就保留原分，不影响兜底 */ }
    }
  }
  /* 用户的两段式选点 · 第一段：只留下「Next 窗口里的块（I 外）都还有地方放」的候选
     这是硬过滤而不是软权重 —用户的原话是"先根据马上要来的几个 Next 有没有位置放来选择"
     一个都不满足时退回原列表（否则会无路可走）*/
  return botFlexHardFilter(botBalanceFilter(botWallSchedFilter(out, surf, noTSpot)));
}
/* 井壁调度器：剔除「把井壁凹坑做到 >= D 行」的落点（消 4 行豁免）。
   凹坑 = 外侧邻居高度 - 井壁高度，取正。为什么要硬剔除而不是扣分：
   凹坑 >= 2 之后竖 J/L 都填不了（脚踩高邻居会留洞 / 脚朝井被井保护挡住），只有 I（要留给四消）
   或横向块（要求高度已齐平）能补——等于不可逆。种子 1 第 12 块的 S 就是这手造的 3 行凹坑。 */
function botWallSchedFilter(list, surf, deep){
  if(!botAOnly || BOT_WALL_SCHED <= 0 || list.length < 2) return list;
  if(!(botWellCol > 1 && botWellCol < COLS - 2)) return list;
  if(BOT_WALL_SCHED === 1 && deep) return list;
  const w = botWellCol;
  const preHeights = [TOT - surf[w-2], TOT - surf[w-1], TOT - surf[w+1], TOT - surf[w+2]];
  const preL = Math.max(0, preHeights[0] - preHeights[1]);
  const preR = Math.max(0, preHeights[3] - preHeights[2]);
  const keep = [];
  for(let i=0;i<list.length;i++){
    const c = list[i];
    if((c.sim.lines | 0) >= 4){ keep.push(c); continue; }
    if(c.sim.wallL === undefined){ keep.push(c); continue; }
    const postL = (c.sim.outL | 0) - (c.sim.wallL | 0);
    const postR = (c.sim.outR | 0) - (c.sim.wallR | 0);
    if((postL >= BOT_WALL_SCHED_D && postL > preL) || (postR >= BOT_WALL_SCHED_D && postR > preR)) continue;
    keep.push(c);
  }
  if(keep.length && keep.length < list.length) return keep;
  return list;
}
/* 6-3 硬约束（默认关）：井列在中间时，落子后「左右两片最高点差 > K」且这一手没消 4 行 → 剔除。
   只在还有别的候选时生效；全被剔掉就退回原列表（避免无路可走）。
   为什么用最高点而不是平均：6-3 的失败形态就是一侧长成塔（种子 1 第 19 块左 12 / 右 8），
   平均高度会被另一侧的深坑拉平，看不到塔。 */
function botBalanceFilter(list){
  if(!botAOnly || BOT_BALANCE_HARD <= 0 || list.length < 2) return list;
  if(!(botWellCol > 0 && botWellCol < COLS - 1)) return list;
  const keep = [];
  for(let i=0;i<list.length;i++){
    const c = list[i];
    if((c.sim.lines | 0) >= 4){ keep.push(c); continue; }
    const d = Math.abs((c.sim.lMax | 0) - (c.sim.rMax | 0));
    if(d <= BOT_BALANCE_K) keep.push(c);
  }
  if(keep.length && keep.length < list.length) return keep;
  return list;
}
/* 硬过滤实现（放在外面，好让 botCandidates 的两条返回路径都走它）
   用户的两段式第一段，按他的最新口径：**只硬性要求「下一步真正要放的那块」
   （Next 里第一个非 I 的块；若都是 I 就退到 Hold）还有干净落点**；
   再往后的 Next 不硬性要求 —— 它们的压力靠 botFlexW 的软权重体现（越靠后权重越低）。 */
function botFlexHardFilter(list){
  if(!botAOnly || !BOT_FLEX_HARD || !botFlexW || list.length < 2) return list;
  const n = botFlexW.next0 || null;        // Next[0]（真正的下一块）
  const h = botFlexW.holdOk || null;       // Hold（I 不算）
  const curType = botFlexW.curType || null;  // 当前块类型
  const curOk = (curType && curType !== "I") ? curType : null;
  /* 用户口径（分两种情况，本质是"放完之后，**还没放的那块**必须还有地方"）：
       ① 这个候选是「用当前块放置」：
            Next[0] 非 I → 「Next[0] 或 Hold（Hold 为 I 不看）」其一有干净落点；
            Next[0] 是 I → 只看 Hold；
       ② 这个候选是「用 Hold 那块放置」：
            Next[0] 非 I → 「Next[0] 或 当前块（当前块为 I 不看）」其一有干净落点；
            Next[0] 是 I → 只看当前块。 */
  const keep = [];
  const both = [], either = [];            // 两级：两者都满足 > 满足其一
  const n1 = botFlexW.next1 || null;       // Next[1]
  /* [fix4] 新口径：普通分支只要「其一」；同类分支才要「两者都满足」 */
  const sameBoth = [], sameEither = [];
  for(let i=0;i<list.length;i++){
    const c = list[i];
    const isHold = !!c.hold;
    const sameType = (!isHold && !!n && !!h && n === h) || (isHold && !!n && !!curOk && n === curOk);
    let one = null, two = null;
    if(!isHold && n && h && n === h){
      /* ③ 用当前块放置，且 **Next[0] 与 Hold 同型**：
         这两块会抢同一批位置，Next[1] 可能就没地方放了。
         所以改成要求「Next[1] 或 Hold（Hold 为 I 不看）」其一有干净落点。 */
      one = (n1 && n1 !== "I") ? n1 : null;
      two = h;
    } else if(isHold){
      /* ④ 用 Hold 块放置，且 **Next[0] 与当前块同型**：同理，两块同型会抢位置，
         改成要求「Next[1] 或 当前块（当前块为 I 不看）」其一有干净落点。 */
      if(n && curOk && n === curOk){
        one = (n1 && n1 !== "I") ? n1 : null;
        two = curOk;
      } else {
        one = (n && n !== "I") ? n : null;
        two = curOk;
      }
    } else {
      one = (n && n !== "I") ? n : null;
      two = h;
    }
    if(!one && !two){ both.push(c); either.push(c); continue; }   // 没有可检查的块 → 不要求
    const surf = botSurfaceRows(c.sim.grid);
    /* 没有可检查项的一方视为"自动满足"，这样"两者都满足"退化为只剩存在的那一项 */
    const okA = one ? (botTypeCleanCount(c.sim.grid, surf, one, 1) > 0) : true;
    const okB = two ? (botTypeCleanCount(c.sim.grid, surf, two, 1) > 0) : true;
    if(okA && okB) both.push(c);
    if(okA || okB) either.push(c);
    if(BOT_FLEX_EITHER_FIRST){
      if(sameType){ if(okA && okB) sameBoth.push(c); else if(okA || okB) sameEither.push(c); }
      else if(okA || okB) keep.push(c);
    }
  }
  if(BOT_FLEX_EITHER_FIRST){
    /* 普通分支（任一侧满足即可）+ 同类分支里「两者都满足」的 → 优先返回；
       一个都没有时才退到「同类分支只满足其一」。 */
    const out = keep.concat(sameBoth);
    if(out.length && out.length <= list.length){
      if(out.length < list.length){
        botFlexHits++;
        try{ window.__flexHits = (window.__flexHits || 0) + 1; }catch(e){}
      }
      return out;
    }
    const out2 = keep.concat(sameEither);
    if(out2.length && out2.length < list.length){
      botFlexHits2++;
      try{ window.__flexHits2 = (window.__flexHits2 || 0) + 1; }catch(e){}
      return out2;
    }
    return list;
  }
  if(both.length && both.length <= list.length){
    if(both.length < list.length){
      botFlexHits++;
      try{ window.__flexHits = (window.__flexHits || 0) + 1; }catch(e){}
    }
    return both;                            // 优先：两者都满足
  }
  if(either.length && either.length < list.length){
    botFlexHits2++;
    try{ window.__flexHits2 = (window.__flexHits2 || 0) + 1; }catch(e){}
    return either;                          // 退而求其次：满足其一
  }
  return list;
}
function botBest(board, type, afterType, prevHS){
  let best = null;
  for(const c of botCandidates(board, type, afterType, false, prevHS)) if(!best || c.sim.score > best.sim.score) best = c;
  return best;
}
/* 【性能】根层候选缓存（AI-A）：
   一次 botPlanActionsInner 里，同一张根盘面 + 同块 + 同 afterType 会算好几遍：
   botHighestAttackPlan / botPerfectClearPlan / botQuadPlan / 主候选 / 序列搜索根层。
   每遍都是「~50 个 botSimulate + 14 次 botTSpinPotential」，是规划里最贵的一段。
   这些调用互不改写候选（BOT_LOOKAHEAD_W2=0 时 botLookaheadAdjust 直接 return），
   所以同一 key 直接复用结果，行为逐位不变。
   ⚠ 前瞻 W2>0 时它会改 c.sim.score（累加），不能共享，直接退回原函数。 */
function botRootCandidates(state, type, afterType, prevHS){
  if(!botAOnly || !BOT_ROOT_CAND_CACHE || BOT_LOOKAHEAD_W2 > 0){
    return botCandidates(state.board, type, afterType, false, prevHS);
  }
  const hs = prevHS || botHoleState(state.board);
  const key = type + "|" + (afterType || "") + "|" + hs.holes;
  const arr = botRootCandCache;
  if(arr){
    for(let i=0;i<arr.length;i++){
      if(arr[i].board === state.board && arr[i].key === key) return arr[i].list;
    }
  }
  const list = botCandidates(state.board, type, afterType, false, hs);
  if(!arr){ botRootCandCache = [{ board: state.board, key: key, list: list }]; }
  else { arr.push({ board: state.board, key: key, list: list }); if(arr.length > 4) arr.shift(); }
  return list;
}
let BOT_ROOT_CAND_CACHE = 1;   // 根层候选缓存开关（A/B 用）
let botRootCandCache = null;
/* ---------- 「当前块 + 2 Next + Hold」全枚举（三手规划）----------
   只看三手，但把「换不换、第几手换」全部枚举出来，每块只保留最好的几个落点
   最后用同一套场地评估比总分。暂存槽为空时，换出来的是下一Next
   所以要多看一—这样一共覆6 条不同的方块放置序列
     cur n1 n2            hold h n1 n2
     cur hold h n2        cur n1 hold h
     hold h hold cur n2   hold h n1 hold cur
   和六步束搜索相比：这条路径短，但每一种换牌时机都真算到底，不会被束宽剪掉*/
