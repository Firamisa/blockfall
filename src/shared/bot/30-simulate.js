/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 30-simulate.js
   botSimulate 单块模拟（最热函数）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：800-1064（共 265 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botSimulate(board, type, rot, x, afterType, noTSpot, prevHS, y0){
  const y = (y0 === undefined) ? botDropY(board, type, rot, x) : y0;
  if(y < 0) return null;
  const cells = BOT_CELLS[type][rot];
  /* 【性能】只复制「这一块落到的行」，其余行共享引用（棋盘/行在模拟里只读，下游也不会原地改行）。
     以前每个模拟都 board.map(row => row.slice())：一块棋 ~200 次模拟 × 40 行 = 8000 个数组分配，
     GC 占规划时间的很大一块。 */
  const grid = board.slice();
  for(let i=0;i<cells.length;i++){
    const r = y + cells[i][1];
    if(r < 0 || r >= TOT) continue;
    let row = grid[r];
    if(row === board[r]){ row = board[r].slice(); grid[r] = row; }   /* 本行第一次用到才复制 */
    row[x + cells[i][0]] = type;
  }
  let cleared = 0;
  const remain = [];
  for(let r=0;r<TOT;r++){
    const row = grid[r];
    let full = true;
    for(let c=0;c<COLS;c++) if(!row[c]){ full = false; break; }
    if(full) cleared++; else remain.push(row);
  }
  while(remain.length < TOT) remain.unshift(new Array(COLS).fill(0));
  /* 全消（Perfect Clear）：消行后全场为空。井位保护必须给全消让路 —
     最后一块常常要填进井列才能清空，不能因为「井列不许碰」把全消挡掉*/
  let isPC = false;
  if(cleared > 0){
    isPC = true;
    for(let r=0;r<TOT && isPC;r++){
      for(let c=0;c<COLS;c++) if(remain[r][c]){ isPC = false; break; }
    }
  }
  /* 井列占用是否「无害」：这一手占到的井列格子如果**全都落在会被消掉的行里**，
     消完行以后井列就恢复原样（没有被堵住）。这种「借井列消一行/几行」应该允许：
     2026-11-27 种子 2 第 139 块就是全场唯一的干净落点必须借井列消 1 行，
     旧逻辑把井列一律判非法 → 一个干净落点都不剩 → 只能造一个永久洞，140 块死。
     真正的坏情况是「把井列填了但没消行」——那才堵井，仍然禁止。 */
  let wellUseHits = false;
  for(let i=0;i<cells.length;i++){ if(botIsWellCol(x + cells[i][0])){ wellUseHits = true; break; } }
  let wellUseCleans = false;
  if(wellUseHits && cleared > 0){
    wellUseCleans = true;
    for(let i=0;i<cells.length && wellUseCleans;i++){
      const c = x + cells[i][0], r = y + cells[i][1];
      if(!botIsWellCol(c)) continue;
      if(r < 0 || r >= TOT){ wellUseCleans = false; break; }
      for(let cc=0;cc<COLS;cc++){ if(!grid[r][cc]){ wellUseCleans = false; break; } }
    }
  }
  /* 井位保护：攒井期间，普通落子不许碰井列；三列井T-Spin 走单独的 T-Spin 通道
     2026-11-27 例外（只在「全场已无干净落点」的兜底通道 botRelaxHole 里生效）：
     如果这一手占到的井列格子**全都落在会被消掉的行里**，消完行井列就恢复原样，
     借井列消一行不算堵井。种子 2 第 139 块就是唯一干净落点必须借井列消 1 行，
     不放宽就只能造永久洞（140 块死）。 */
  if(botProtectWell && botWellCol >= 0 && cleared < 4 && !isPC && !botWellPanic){
    if(wellUseHits && !(botRelaxHole && wellUseCleans)) return null;
  }
  /* 【AI-A 纯四消】井列只允许被「四消」占用：任何只消 1~3 行却用了井列的落点直接非法
     以前botProtectWell（要求井口还 行），一旦井口只1 行保护就自动关了
     于是一I 会冲进井里消 1~3 —那正是「四次一消的节奏被打断」的来源
     注意：botWellFillPlan（井带废了用 I 填井）是另走一条路，不受这里影响*/
  if(botAOnly && BOT_WELL_HARD && !BOT_CLEAN && botWellCol >= 0 && cleared < 4 && !botWellPanic){
    if(wellUseHits && !(botRelaxHole && wellUseCleans)) return null;
  }
  /* T 槽列保护：留槽期间普通块不许占这一列（T 自己不受限），两侧照常往上堆
     自然就形成一1 格宽、深1~2 的凹—T 到时才转得进去*/
  if(BOT_TS_SLOT && botTSlotCol >= 0 && type !== "T"){
    for(const p of occupied(type, rot, x, y)){
      if(p[0] === botTSlotCol) return null;
    }
  }
  // T 槽潜力只跟落完之后的场地有关，三种垃圾空缺列共用一次计
  const tsPot = (!noTSpot && botTSpotOn) ? botTSpinPotential(remain) : 0;
  const after = afterType || botSpawnProbe;
  /* 学习型评估只需要知道「这一手有没有碰井列」——直接算 0/1，不再为每手分配 cells 数组 */
  let learnTouchWell = 0;
  if(botWellCol >= 0){
    for(let iw=0;iw<cells.length;iw++){ if(botIsWellCol(x + cells[iw][0])){ learnTouchWell = 1; break; } }
  }
  BOT_LEARN_CELLS = learnTouchWell;
  /* 【I 保留】井口已经快铺好了却把这I 打到井外 白丢一次四消
     用户原话只有 1 I 时优先用于预判而不是堆。只在这一手消不到 4 行
     且没落在井列时罚；罚金随井的成熟度（iPot）提高。必须放在这里：
     botBoardScore 只拿到棋盘，不认识当前块是什么（之前放进去直ReferenceError）*/
  let iReservePen = 0;
  if(botAOnly && BOT_I_RESERVE && type === "I" && botWellCol >= 0 && cleared < 4 && !botUsesWell("I", rot, x, y)){
    const iPotNow = botIQuadPotential(board);      // 井口成熟度（0~1），只在 I 这一手算，便
    if(iPotNow > BOT_I_RESERVE_MIN) iReservePen = BOT_I_RESERVE_W * iPotNow;
  }
  /* Backfire：这一手自己打出的攻击会在下一块出场前抬回来（引擎的 backfirePending）。
     把它的行数并进「待受垃圾」再评估地形 —— 否则 AI 会把四消/普通消当成纯收益，
     而 backfire 下它们是自伤（四消净高度不变、普通消净亏）。只在页面声明 backfire 时生效。 */
  const bfAtk = (botBackfireOn && cleared > 0)
    ? attackLines(cleared, null, botLiveB2B, isPC, sfxComboAttack(botLiveCombo + 1)) : 0;
  const GARB = botGarbage + bfAtk;
  const evalView = function(view, dead){
    const st = botBoardScore(view, cleared, false, prevHS, tsPot);
    let sc = st.score - iReservePen;
    /* 「可用块型数」：这一手之后还有几种（Next 窗口里的）方块能干净落下
       只在当前这一手（noTSpot=false）算 —一局只评估几十个候选，代价可以忽略*/
    if(!noTSpot && BOT_FLEX_W > 0) sc += BOT_FLEX_W * botFlexScore(view);
    if(GARB > 0){
      // 头顶有攻击时，消行价值更高（既抵消攻击，又把抬起来的场地压回去）
      sc += cleared * 5 + (cleared > 0 ? Math.min(GARB, cleared) * 4 : 0);
      if(dead) sc -= 900;                             // 这一手会被垃圾顶几乎不能
    }
    return { sc: sc, st: st };
  };
  let score = 0, refBoard = remain, hs = null, deadAny = false, room = 4;
  if(GARB > 0){
    // 空缺列不确定 按三档代表列算期望，而不是只按最坏情
    for(const gp of botGarbageGaps(remain, GARB)){
      const lifted = botLiftWithGarbage(remain, GARB, gp.col);
      const r = evalView(lifted.board, lifted.dead);
      score += gp.w * r.sc;
      if(lifted.dead) deadAny = true;
      const rm = botSpawnRoom(lifted.board, after);
      if(rm < room) room = rm;
      if(gp.mid){ refBoard = lifted.board; hs = r.st; }
    }
  }else{
    const r = evalView(remain, false);
    score = r.sc; hs = r.st;
    room = botSpawnRoom(remain, after);
  }
  /* I 块是井唯一的“子弹”：7-bag 7 块才1 个，被横着拿去堆叠/补行，这一袋就消不了四
     所以按「这一I 的去向」加权（不硬性强制，交给搜索自己权衡）：
       · 井口开着  且整块落进井奖励（这是四消）
       · 井口开着但深度不4 就塞进井小罚（没消行，白占井
       · 有井却把 I 落在别处 罚（等于丢掉这一袋的 I*/
  if(type === "I" && !BOT_CLEAN && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
    let openRows = 0;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]) break; openRows++; }
    if(openRows >= 2){
      let allWell = true;
      for(const p of occupied(type, rot, x, y)){ if(p[0] !== botWellCol){ allWell = false; break; } }
      if(allWell && openRows >= 4) score += BOT_I_WELL_W;
      else if(allWell) score -= BOT_I_EARLY_W;
      else if(!botSecondIAvail) score -= BOT_I_WASTE_W;   // 只有 1 I 时别拿它去堆叠（软约束，别硬删候选）
    }
  }
  /* 预判四消（AI-A）：井口上方4 行填得越满，越接近「I 到手就能4」
     满的不用再奖励（那时就是I），所以只按「填充率的平方」加成
     2026-11-27 这条奖励先被取消0）、随后按用户要求改回 10（原 20）；权重0 时整段跳过，
     连这 36 格扫描都不做（省得每个候选白36 格）*/
  if(BOT_QUAD_FILL_W > 0 && botPreQuadOn && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
    let floorRow = TOT;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]){ floorRow = r; break; } }
    if(floorRow - 4 >= BUF){
      let filled = 0, cellsN = 0;
      for(let r=floorRow-4;r<floorRow;r++){
        for(let c=0;c<COLS;c++){
          if(c === botWellCol) continue;
          cellsN++;
          if(board[r][c]) filled++;
        }
      }
      for(let i=0;i<cells.length;i++){
        const pc = x + cells[i][0], pr = y + cells[i][1];
        if(pc !== botWellCol && pr >= floorRow-4 && pr < floorRow && !board[pr][pc]) filled++;
      }
      const ratio = cellsN ? (filled / cellsN) : 0;
      score += ratio * ratio * BOT_QUAD_FILL_W;
    }
  }
  /* 反推 T 槽：T 1~3 块内时，往槽的缺口补格子加分、占T 4 格扣分
     这样前几块会主动TSD 的两行铺出来，而不是等 T 到了才临时找地方转*/
  if(BOT_TS_PREP_W > 0 && botTSlotTarget && type !== "T" && botTDist >= 1 && botTDist <= 3){
    let gain = 0;
    for(const p of occupied(type, rot, x, y)){
      const key = p[1] + "," + p[0];
      if(botTSlotTarget.needSet[key]) gain += BOT_TS_PREP_W;
      if(botTSlotTarget.keepSet[key]) gain -= BOT_TS_PREP_PEN;
    }
    score += gain;
  }
  /* TSD 状态机：按锁定目标铺横杆行/补 stem，同时重罚占用竖落通道 */
  if(botAOnly && botTSDActive && botTSDTarget && type !== "T"){
    let gain = 0;
    for(const p of occupied(type, rot, x, y)){
      const key = p[1] + "," + p[0];
      if(botTSDTarget.needSet[key]) gain += BOT_TSD_PLAN_W;
      if(botTSDTarget.keepSet[key]) gain -= BOT_TSD_PLAN_PEN;
    }
    score += gain;
  }
  /* 挖洞效率：洞上方只压1~2 行时，把「压住洞的那一行」的空格补上就是在挖开
     （补满即消行、洞立刻露出来）。以前只奖励「真的消了行」，补一半不算，
     于是 BOT 宁可O 把堆高两行，也不肯用 J 去补那一—结果洞越埋越深*/
  if(BOT_DIG_FILL_W > 0 && botAOnly && !BOT_CLEAN){
    const shallow = botShallowHolesCached(board, 2);
    /* dropY 就是本函数开头算好的 y（botDropYFrom 与 botDropY 结果一致；
       这里原来又跑一遍 botDropY，纯浪费） */
    if(shallow.length){
      const hit = {};
      for(let i=0;i<shallow.length;i++){
        const sh = shallow[i];
        const coverRow = sh.row - sh.cover;          // 最靠近洞的那一
        for(let k=0;k<cells.length;k++){
          const pc = x + cells[k][0], pr = y + cells[k][1];
          if(pr !== coverRow || pc === sh.col) continue;
          if(board[pr][pc]) continue;
          const key = pr + "," + pc;
          if(hit[key]) continue;
          hit[key] = 1;
          score += BOT_DIG_FILL_W;
        }
      }
    }
  }
  /* 被放弃的井：主动填掉。落在那一列（不管是竖 I 插进去、还是用别的块盖上去）都给分 —
     放任不管的话它会一直张着嘴等 I，而这一袋的 I 已经不够分了*/
  if(botAOnly && botAbandonWells.length && BOT_ABANDON_W > 0){
    const dyA = botDropY(board, type, rot, x);
    if(dyA >= 0){
      const csA = occupied(type, rot, x, dyA);
      for(let i=0;i<csA.length;i++){
        if(botAbandonWells.indexOf(csA[i][0]) >= 0) score += BOT_ABANDON_W;
      }
    }
  }
  /* AI-A：手上是 I、又刚好处在「没井」的挖洞期（botWellCol < 0）时，别I 丢在中间 —
     越靠边越好。挖洞期I 扔在场上中间是最亏的：既消不4，又挡了后续的挖掘路线*/
  if(botAOnly && type === "I" && botWellCol < 0 && BOT_I_EDGE_W > 0){
    const dyI = botDropY(board, "I", rot, x);
    if(dyI >= 0){
      const csI = occupied("I", rot, x, dyI);
      let minC = 99, maxC = -1;
      for(let i=0;i<csI.length;i++){ const cc = csI[i][0]; if(cc < minC) minC = cc; if(cc > maxC) maxC = cc; }
      const eDist = Math.min(minC, COLS - 1 - maxC);
      if(eDist > 0) score -= eDist * BOT_I_EDGE_W;
    }
  }
  /* 挖洞期还往上堆是最亏的：就算没直接埋住洞，堆高也会让「消掉洞上方那几行」越来越难
     所以加高要单独付代价，越加越贵 —这样「下一块能挖开」时，这一手会主动选不加高的落点*/
  if(botAOnly && botGoal === "dig" && BOT_DIG_HEIGHT_W > 0){
    const hBefore = botMaxHeight(board), hAfter = botMaxHeight(refBoard);
    if(hAfter > hBefore) score -= (hAfter - hBefore) * BOT_DIG_HEIGHT_W;
  }
  // 落完这一手，下一块还出得来吗？出不来等于直接输。这里只记录结果、不改分
  // （改分数会盖掉「空/ 起伏」的判断），真正的取舍放botPlanActions 的挑选顺序里
  /* 井还健康（带内无洞）时不该去打普通消行：那会把「等 I 来消 4」的节奏打断*/
  if(cleared > 0 && cleared < 4 && botWellCol >= 0 && BOT_NO_ORD_W > 0 &&
     stackHeight(board) <= BOT_NO_ORD_MAXH) score -= BOT_NO_ORD_W;
  const nB2B = cleared > 0 ? (cleared === 4 || isPC) : botLiveB2B;
  const nCombo = cleared > 0 ? Math.min(20, botLiveCombo + 1) : 0;
  return { b2b: nB2B, combo: nCombo, grid: refBoard, lines: cleared, score: score, agg: hs.agg, holes: hs.holes,
    holeDepth: hs.cover, cleared: cleared, spawnRoom: room, garbageDead: deadAny,
    lMax: hs.lMax, rMax: hs.rMax, cavity: hs.cavity,
    wallL: hs.wallL, outL: hs.outL, wallR: hs.wallR, outR: hs.outR,
    hs: { cover: hs.cover, holes: hs.holes, holeW: hs.holeW, coverSum: hs.coverSum, minCover: hs.minCover, dee: hs.dee } };
}
/* 统一的地形评估（落块T-Spin 都用它，避免两套分数不可比）
     堆高 agg、起bump、空holes*深洞 holeDepth**（要挖几行才能通）
     消行类型加成、T 槽潜力（只有接下来几块里T 时才计入）
   holeDepth 是「每个洞上方压了几块」的累加：埋在底下要消好几行才能挖开的洞
   代价是浅洞的好几—这是之前 BOT 老爱压出深洞的直接原因*/
  /* ---------- Cold Clear 式统一评估（AI-A 主评估）----------
     MisaMino / Cold Clear 这类成熟对战 AI 的做法搬过来*不再堆手写特*
     而是一套特+ 一组调好的权重，让深搜去权衡
     权重直接照抄 cold-clear `bot/src/evaluation/standard.rs` 的默认
     （他们就是在 10 宽对战棋盘上调的），只把 top_half / top_quarter 的行高阈
     改成我们 20 行可见区对应10 / 15
     返回结构botBoardScore 一致，所botSimulate 那边不用改*/
