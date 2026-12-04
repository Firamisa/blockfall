/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 31-eval.js
   CC 式评分 + botBoardScore 手写评分 + flex/clean 特征
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：1065-1971（共 907 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botCCScore(board, cleared){
  const heights = BOT_CC_H;
  const covered = BOT_CC_COVER;      // 每列：洞
  const cavity = BOT_CC_CAV;         // 每列 格宽竖缝里的格子
  const overhang = BOT_CC_OH;        // 每列：压住洞的那些格子数 洞的 cover 之和
  const firstFill = BOT_CC_FF;
  const fhRow = BOT_CC_FHR, fhAbove = BOT_CC_FHA, aboveCnt = BOT_CC_ABOVE;
  let holes = 0, cavityCells = 0, overhangCells = 0;
  let topHalf = 0, topQuarter = 0, jeopardy = 0;
  for(let c=0;c<COLS;c++){
    covered[c] = 0; cavity[c] = 0; overhang[c] = 0; firstFill[c] = -1;
    heights[c] = 0; fhRow[c] = TOT; fhAbove[c] = 0; aboveCnt[c] = 0;
  }
  let hsum = 0;
  for(let r=0;r<TOT;r++){
    const row = board[r];
    for(let c=0;c<COLS;c++){
      const v = row[c];
      if(v){
        if(firstFill[c] < 0) firstFill[c] = r;
        aboveCnt[c]++;
        continue;
      }
      /* 空且上方有块 一个「被盖住的格子」；左右都被占则1 格宽竖缝（cavity*/
      if(aboveCnt[c] > 0){
        covered[c]++;
        overhangCells += aboveCnt[c];          // 这个洞上方压了多少块（overhang 的总量
        const lg = (c > 0) && board[r][c-1];
        const rg = (c < COLS-1) && board[r][c+1];
        if(lg && rg){ cavity[c]++; cavityCells++; }
        if(fhRow[c] === TOT){ fhRow[c] = r; fhAbove[c] = aboveCnt[c]; }
      }
    }
  }
  for(let c=0;c<COLS;c++){
    const h = (firstFill[c] < 0) ? 0 : (TOT - firstFill[c]);
    heights[c] = h; hsum += h;
    holes += covered[c];
    if(h > BOT_CC_TOPHALF) topHalf += (h - BOT_CC_TOPHALF);
    if(h > BOT_CC_TOPQUARTER) topQuarter += (h - BOT_CC_TOPQUARTER);
    if(h > BOT_CC_JEOPARDY) jeopardy += (h - BOT_CC_JEOPARDY);
  }
  /* 起伏 / 行内断点 */
  let bump = 0, bumpSq = 0;
  for(let c=1;c<COLS;c++){ const d = Math.abs(heights[c]-heights[c-1]); bump += d; bumpSq += d*d; }
  let rowTrans = 0;
  for(let r=0;r<TOT;r++){
    const row = board[r];
    let prev = 1;                       // 左边界当作实心：贴边不算断点
    for(let c=0;c<COLS;c++){ const cur = row[c] ? 1 : 0; if(cur !== prev) rowTrans++; prev = cur; }
    if(prev === 0) rowTrans++;          // 右边
  }
  /* 井：深度 = 井列两侧墙的最低高- 井列高度 */
  let wellDepth = 0;
  if(botWellCol >= 0){
    let wallMin = 99;
    for(let c=0;c<COLS;c++) if(c !== botWellCol && heights[c] < wallMin) wallMin = heights[c];
    if(wallMin < 99) wellDepth = Math.max(0, wallMin - heights[botWellCol]);
  }
  const g = botGene;
  const atk = attackLines(cleared, null, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
  const clrW = [0, BOT_CC_CLEAR1, BOT_CC_CLEAR2, BOT_CC_CLEAR3, BOT_CC_CLEAR4];
  let score = 0;
  score += BOT_CC_WEIGHT.height * hsum;
  score += BOT_CC_WEIGHT.bumpiness * bump + BOT_CC_WEIGHT.bumpiness_sq * bumpSq;
  score += BOT_CC_WEIGHT.row_transitions * rowTrans;
  score += BOT_CC_WEIGHT.holes * holes + BOT_CC_WEIGHT.holes_sq * holes * holes;
  score += BOT_CC_WEIGHT.cavity * cavityCells + BOT_CC_WEIGHT.cavity_sq * cavityCells * cavityCells;
  score += BOT_CC_WEIGHT.overhang * overhangCells;
  score += BOT_CC_WEIGHT.top_half * topHalf + BOT_CC_WEIGHT.top_quarter * topQuarter + BOT_CC_WEIGHT.jeopardy * jeopardy;
  score += BOT_CC_WEIGHT.well_depth * wellDepth;
  if(botWellCol >= 0) score += BOT_CC_WEIGHT.well_column[botWellCol];
  /* 四消带填充率：井底往4 行、除井列以外填满的比例—这是把「等 I 一发四消
     这个专属目标写成一个普通特征，让统一评估也能主动把带铺好*/
  if(BOT_CC_BAND > 0 && botWellCol >= 0){
    let floorR = TOT;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]){ floorR = r; break; } }
    if(floorR - 4 >= BUF){
      let filled = 0, total = 0;
      for(let r=floorR-4;r<floorR;r++){
        for(let c=0;c<COLS;c++){
          if(c === botWellCol) continue;
          total++;
          if(board[r][c]) filled++;
        }
      }
      const ratio = total ? (filled / total) : 0;
      score += ratio * ratio * BOT_CC_BAND;
    }
  }
  /* T 槽（CC tslot 特征）：给每个「能塞进 T 的空格」按 4 个斜角里填了几个来计数，
     权重 [8,148,192,407] —三格角填满的槽407，比四消90）还高
     这正Cold Clear TSD 为主的原因：TSD = 4 / 2 行，效率是四消的两倍
     我们的评估以前完全没有这一项，所TSD 根本不会看中"*/
  let tslot0 = 0, tslot1 = 0, tslot2 = 0, tslot3 = 0;
  if(BOT_CC_TSLOT_ON){
    for(let r=BUF;r<TOT;r++){
      const row = board[r];
      const below = (r + 1 < TOT) ? board[r+1] : null;
      for(let c=0;c<COLS;c++){
        if(row[c]) continue;
        if(!(below === null || below[c])) continue;      // 下面得是实心（或者贴底）
        /* 只认「露天」的槽：这一列上方没有块（r < 该列最上面的实心行）
           否则洞里那些被埋着的空格也会被算成 T 槽，BOT 会为了凑角去挖洞*/
        if(firstFill[c] >= 0 && r > firstFill[c]) continue;
        let corners = 0;
        if(c > 0 && r > 0 && board[r-1][c-1]) corners++;
        if(c < COLS-1 && r > 0 && board[r-1][c+1]) corners++;
        if(c > 0 && r < TOT-1 && board[r+1][c-1]) corners++;
        if(c < COLS-1 && r < TOT-1 && board[r+1][c+1]) corners++;
        if(corners === 0) tslot0++;
        else if(corners === 1) tslot1++;
        else if(corners === 2) tslot2++;
        else tslot3++;
      }
    }
    score += BOT_CC_TSLOT[0] * tslot0 + BOT_CC_TSLOT[1] * tslot1 +
             BOT_CC_TSLOT[2] * tslot2 + BOT_CC_TSLOT[3] * tslot3;
  }
  score += (clrW[cleared] || 0) + atk * BOT_CC_ATK_W;
  let mh = 0, topHoleRow = TOT, coverTop = 0, coverSum2 = 0, minCover2 = 99, dee2 = 0;
  for(let c=0;c<COLS;c++){
    if(heights[c] > mh) mh = heights[c];
    if(covered[c]){
      coverSum2 += fhAbove[c] + (covered[c] - 1);
      if(fhAbove[c] < minCover2) minCover2 = fhAbove[c];
    }
    if(fhRow[c] < topHoleRow){ topHoleRow = fhRow[c]; coverTop = fhAbove[c]; }
  }
  return { score: score, agg: hsum, bump: bump, step: 0, iPot: 0, holes: holes, cover: holes ? coverTop : 0,
           dee: 0, high: topHalf, dig: 0, maxH: mh, well: wellDepth > 0 ? wellDepth : 0, holeW: holes,
           holePen: 0, coverSum: holes ? coverSum2 : 0, minCover: holes ? minCover2 : 0 };
}

/* ---------- T 槽形状打分（照搬 MisaMino 的判据；参考实现 misa_ai.cpp:638，文件已归档） ----------
   要点：**不枚举旋转路线**，只给"落完之后表面长什么样"打分。强 AI（MisaMino）就是这么做的：
     T1  ：某层的缺口只有 1 格（T 的杆位）
     T2  ：某层缺口正好 3 格（T 的横杠位，比 T1 更值钱）
     T坑 ：该层 1 格空、两侧都有块，且**上方恰好一侧更高**（单侧屋檐）→ 能踢进去的 TSD 形
   路线枚举（botTSpinOptions）只留作"T 到手时的根层确认"，不再参与搜索里的权衡。 */
function botTSlotShape(board){
  const h = new Array(COLS).fill(0);
  for(let c=0;c<COLS;c++){
    for(let r=0;r<TOT;r++){ if(board[r][c]){ h[c] = TOT - r; break; } }
  }
  let t1 = 0, t2 = 0, pit = 0;
  for(let idx=1; idx<COLS-1; idx++){
    const L = h[idx-1], C = h[idx], R = h[idx+1];
    if(L <= C || R <= C) continue;              // 必须比两侧都的坑
    const Y = Math.min(L, R);                   // 两侧都填到的高度 = 这层的层
    if(C >= Y) continue;
    /* 这一层除 idx 附近三格外，其余列必须都填到 Y（否则不是干净的缺口） */
    let ok = true;
    for(let c=0;c<COLS;c++){
      if(c === idx || c === idx-1 || c === idx+1) continue;
      if(h[c] < Y){ ok = false; break; }
    }
    if(!ok) continue;
    if(L < Y && R < Y){ t2++; }                 // 3 格空 T2
    else if(L >= Y && R >= Y){
      t1++;                                     // 1 格空、两侧有T1
      if(((L > Y) ? 1 : 0) + ((R > Y) ? 1 : 0) === 1) pit++;   // 单侧屋檐 可踢进去TSD
    }
  }
  return { t1: t1, t2: t2, pit: pit };
}
function botBoardScore(board, cleared, withTSpot, prevHS, tsPre){
  /* AI-A Cold Clear 式统一评估：一套特+ 一组调好的权重，不再靠手写特例*/
  if(botAOnly && (BOT_CC_EVAL || BOT_CLEAN)) return botCCScore(board, cleared);
  /* T 槽形状分（MisaMino 口径）：T1 / T2 / 单侧屋檐的坑 */
  let tsShape = 0;
  if(botAOnly && BOT_TS_SHAPE_W > 0 && BOT_TS_A){
    const sh = botTSlotShape(board);
    tsShape = sh.t1 * BOT_TS_SHAPE_T1 + sh.t2 * BOT_TS_SHAPE_T2 + sh.pit * BOT_TS_SHAPE_PIT;
  }
  /* 学习型评估（从用户对局拟合出来的偏好）：只在开关打开时混进去 */
  let learnBonus = 0;
  const heights = BOT_HEIGHTS_SCRATCH;
  const botVSort = BOT_VSORT_SCRATCH;    // 中位高度的插入排序用（复用，不分配）
  /* 洞的代价分三项（「洞 空格且同列上方有块，所有这样的格子都算）：
       holes  = 洞的格子数，轻罚（这些格子迟早要填）
       cover  = **最上面那一行洞*压得最多的行数。这一行（最小的行号）是"卡住一
                那个洞：它不被清掉，下面的洞也动不了。所以只在更高处挖出新洞才会被罚
                把下面的洞埋得更深不影响 cover
       dee    = 全场最深洞的覆盖行数，默认 0（按"下方的洞埋深没影处理），
                想更保守可以调大
     之前是「每个洞 × 各自覆盖行数」累加，导致 BOT 完全不敢在有洞的列上堆块*/
  let holes = 0, cover = 0, dee = 0, high = 0, holeW = 0, topHoleCol = -1, garbCells = 0, coverSum = 0, minCover = 99, cavityCells = 0;
  /* 6-3 窄片边界（井在中间时列数少的那一片）；两个开关都关时保持 -1，零开销 */
  let sLo = -1, sHi = -1, smallHoles = 0;
  if(BOT_SMALL_REGION_W > 0 || BOT_SMALL_HOLE_W > 0){
    if(botWellCol > 0 && botWellCol < COLS - 1){
      const lw = botWellCol, rw = COLS - 1 - botWellCol;
      if(lw <= rw){ sLo = 0; sHi = botWellCol - 1; } else { sLo = botWellCol + 1; sHi = COLS - 1; }
    }
  }
  /* 一次扫描同时算出：列高、洞数、cover 总和、最高洞所在行/列
     之前先单独扫一遍找 topHoleRow，再整个棋盘扫第二遍 —每块 sim 都要800 格，
     而这400 格就够了：每列只记「最上面那个洞」的行号和它上方压了几块*/
  let topHoleRow = TOT;
  /* 复用 scratch（每次评估都 new 三个 10 元数= 一块棋 2700 次分配）
     语义完全一样：每个格子只被写一次，之后只读*/
  const firstHoleRow = BOT_FHR_SCRATCH, firstHoleAbove = BOT_FHA_SCRATCH, aboveCol = BOT_ABOVE_SCRATCH, seenCol = BOT_SEEN_SCRATCH;
  const firstFillRow = BOT_FFR_SCRATCH;
  for(let c=0;c<COLS;c++){ firstHoleRow[c] = TOT; firstHoleAbove[c] = 0; aboveCol[c] = 0; seenCol[c] = 0; firstFillRow[c] = -1; }
  /* 按行扫（外层行、内层列）：每格只做一board[r] 解引用，比按列扫
     （board[r][c] 每次两跳）快得多，结果逐格等价*/
  for(let r=0;r<TOT;r++){
    const row = board[r];
    const hf = BOT_HF[r];
    for(let c=0;c<COLS;c++){
      const v = row[c];
      if(v){
        if(v === "G" || (typeof v === "object" && v.t === "G")) garbCells++;
        if(!seenCol[c]){ seenCol[c] = 1; firstFillRow[c] = r; }
        aboveCol[c]++;
      } else if(seenCol[c]){
        /* 任何地方的洞都算（井列也算）：井列被填死只是「放弃这一发四消」（well 归零），
           但那些空洞本身照样是场上要挖的洞 —以前给井列开口子，BOT 就为了保
           把块塞到别处、在高处戳个新洞，井保住了地形却更烂*/
        const above = aboveCol[c];
        holes++;
        coverSum += above;
        if(above < minCover) minCover = above;
        /* CC cavity：1 格宽竖缝（左右同层都有块）——6-3 的 3 格宽那侧最容易先长出这种缝 */
        if(c > 0 && c < COLS-1 && row[c-1] && row[c+1]) cavityCells++;
        if(c >= sLo && c <= sHi) smallHoles++;
        // 「洞越高，罚越重」：行号越小 = 视觉上越靠上，权重越大（场地底端 0，顶1
        high += hf;
        holeW += BOT_HF2[r];
        if(above > dee) dee = above;
        if(firstHoleRow[c] === TOT){ firstHoleRow[c] = r; firstHoleAbove[c] = above; }
      }
    }
  }
  for(let c=0;c<COLS;c++) heights[c] = firstFillRow[c] < 0 ? 0 : (TOT - firstFillRow[c]);
  /* 井壁四列高度（井左壁/左外侧、井右壁/右外侧）：给「井壁调度器」判凹坑用 */
  let wallL = 0, outL = 0, wallR = 0, outR = 0;
  if(botWellCol >= 0){
    if(botWellCol > 0){
      wallL = heights[botWellCol - 1];
      if(botWellCol > 1) outL = heights[botWellCol - 2];
    }
    if(botWellCol < COLS - 1){
      wallR = heights[botWellCol + 1];
      if(botWellCol < COLS - 2) outR = heights[botWellCol + 2];
    }
  }
  /* 高度差（全场最- 最低）：好几项罚分在差得不够大时恒0
     算一spread 就能把这些循环整段跳过（结果完全一样）
     纯四消阶段场地大部分时候是平的 省下的是真金白银*/
  let minH = TOT, maxHNow = 0, lMaxNow = 0, rMaxNow = 0;
  const splitWell = (botWellCol > 0 && botWellCol < COLS - 1);
  for(let c=0;c<COLS;c++){
    const hh = heights[c];
    if(hh < minH) minH = hh;
    if(hh > maxHNow) maxHNow = hh;
    /* 井把场地切成左右两片：分别记最高点，给「6-3 左右平衡」用 */
    if(splitWell){
      if(c < botWellCol){ if(hh > lMaxNow) lMaxNow = hh; }
      else if(c > botWellCol){ if(hh > rMaxNow) rMaxNow = hh; }
    }
  }
  const spread = maxHNow - minH;
  /* 学习型评估（从用户对局拟合出来的偏好）：复用上面第一趟扫描的结果，不再重扫全盘 */
  if(botAOnly && BOT_LEARN_W > 0) learnBonus = BOT_LEARN_W * botLearnScore(board, cleared, BOT_LEARN_CELLS, heights, holes, coverSum);
  for(let c=0;c<COLS;c++){
    if(firstHoleRow[c] < topHoleRow){ topHoleRow = firstHoleRow[c]; topHoleCol = c; cover = firstHoleAbove[c]; }
    else if(firstHoleRow[c] === topHoleRow && firstHoleRow[c] < TOT && firstHoleAbove[c] > cover){ cover = firstHoleAbove[c]; topHoleCol = c; }
  }
  /* 「洞列不许高过其他列」这条实测没用：洞能不能挖开，取决于洞上面压了几行，
     而不是这一列相对别人高多少。正确做法见后面buryPen / clearDig*/
  const wellHole = false;   // 井列不再特殊对待：被填死well 会因为深度归零自己消
  let bump = 0, agg = 0;
  /* 井列把场地切成左/右两块：起伏只在各自那侧算
     以前跨井也算 bump，井壁（高）和井底（0）的落差把这一项撑爆，
     两侧真实的锯齿反而看不出—于是紧挨井口那一列被搭出「需I 才能补」的缺口也不痛*/
  for(let c=0;c<COLS;c++){
    agg += heights[c];
    if(c && c !== botWellCol && c - 1 !== botWellCol) bump += Math.abs(heights[c] - heights[c-1]);
  }
  /* ---------- CC 式表面质量三项（2026-11-27 深夜；权重默认 0 = 行为不变） ---------- */
  let bumpAll = 0, bumpAllSq = 0;
  if(BOT_BUMPALL_W > 0 || BOT_BUMPALL_SQ_W > 0){
    for(let c=1;c<COLS;c++){
      const d = Math.abs(heights[c] - heights[c-1]);
      bumpAll += d; bumpAllSq += d*d;
    }
  }
  /* 井左右两片的最高点差：6-3 堆叠最怕「一侧长成塔、另一侧还是地板」——
     井把场地切开后，相邻列 |Δh| 完全看不到这个差（跨井的两对又被跳过） */
  let imbal = 0;
  if(BOT_IMBAL_W > 0 && botWellCol > 0 && botWellCol < COLS - 1){
    let lMax = 0, rMax = 0;
    for(let c=0;c<botWellCol;c++) if(heights[c] > lMax) lMax = heights[c];
    for(let c=botWellCol+1;c<COLS;c++) if(heights[c] > rMax) rMax = heights[c];
    imbal = Math.max(0, Math.abs(lMax - rMax) - BOT_IMBAL_GAP);
  }
  /* CC well_column 偏好（col4/6 最高）：归一化到 ~[-0.8, 1]，只为稳住 6-3/5-4 的井位 */
  let wellColBias = 0;
  if(BOT_WELLCOL_W > 0 && botWellCol >= 0){
    wellColBias = BOT_WELLCOL_W * ((BOT_CC_WEIGHT.well_column[botWellCol] - 20) / 39);
  }
  /* 井壁凹坑：紧贴井的两列分别和自己的外侧邻居比，低出来的行数累加 */
  let wallDip = 0;
  if(BOT_WALL_DIP_W > 0 && botWellCol >= 0){
    if(botWellCol > 0 && botWellCol - 2 >= 0){
      wallDip += Math.max(0, heights[botWellCol - 2] - heights[botWellCol - 1] - BOT_WALL_DIP_GAP);
    }
    if(botWellCol < COLS - 1 && botWellCol + 2 < COLS){
      wallDip += Math.max(0, heights[botWellCol + 2] - heights[botWellCol + 1] - BOT_WALL_DIP_GAP);
    }
  }
  /* 6-3 窄片内部起伏 */
  let smallRough = 0;
  if(BOT_SMALL_REGION_W > 0 && sLo >= 0){
    for(let c=sLo+1;c<=sHi;c++) smallRough += Math.abs(heights[c] - heights[c-1]);
  }
  /* 预判4 期间（AI-A）：I 是留给井的，所以「只I 才填得平」的地形一律当坏地形
     典型形状 格宽、左右（或边墙一侧）都比它高  的竖—用别的块填必然造洞
     只能等下一I，而这一袋的 I 已经预定给井了*/
  let iOnlyPen = 0;
  /* 缝至少要比邻居低 BOT_IONLY_MIN_DIG 行；整场高度差都不够时不可能出现，整段跳过*/
  if(botAOnly && BOT_IONLY_W > 0 && botWellCol >= 0 && spread >= BOT_IONLY_MIN_DIG){
    for(let c=0;c<COLS;c++){
      if(c === botWellCol) continue;
      const h = heights[c];
      /* 井列既不参与「自身是不是窄缝」，也不参与和邻居比较：
         贴着井的那一列只看外侧邻居（井底永远0，拿它比就把这一侧永远判成「不深」）*/
      const hasL = (c > 0 && c - 1 !== botWellCol);
      const hasR = (c < COLS-1 && c + 1 !== botWellCol);
      let dig;
      if(hasL && hasR){ const dl = heights[c-1] - h, dr2 = heights[c+1] - h; dig = dl < dr2 ? dl : dr2; }
      else if(hasL) dig = heights[c-1] - h;
      else if(hasR) dig = heights[c+1] - h;
      else continue;
      /* 只罚「真的只I 能填」的缝：默认井深  行（竖着J/L 就能2 行，不算 I-only）
         以前2 行也罚、再1 行台阶半价，属于凭形状猜，已经删掉*/
      if(dig >= BOT_IONLY_MIN_DIG) iOnlyPen += (dig - 1) * BOT_IONLY_W;
    }
  }
  let wallPen = 0;
  if(BOT_WELL_WALL_W > 0 && botWellCol > 0 && botWellCol < COLS-1){
    wallPen = Math.abs(heights[botWellCol-1] - heights[botWellCol+1]) * BOT_WELL_WALL_W;
  }
  /* 台阶惩罚：相邻列高度差超1 行就是「锯齿」。这不只是难—
     方块落上去一定会把低那列的上方格住，于是「任何落点都造洞」
     实测一张阶梯形场地（高[11,12,11,9,8,9,0,8,11,9]）里 34 J 落点
     全部造洞、零个干净落点，BOT 只能退化成「挑最少洞的」
     原来bump 权重只有 0.03（等于没管），这里单独按「超1 行的落差」罚
     井列附近不罚：井壁本来就要比井底高一截*/
  let stepPen = 0;
  if(BOT_STEP_W > 0){
    for(let c=1;c<COLS;c++){
      if(c === botWellCol || c - 1 === botWellCol) continue;
      const dd = Math.abs(heights[c] - heights[c-1]);
      if(dd > 1) stepPen += (dd - 1) * BOT_STEP_W;
    }
  }
  /* 窄洞（宽 1 格）：只I / J / L 竖着能填，I 通常要留给井 这种形状等于「逼你I 去填」
     「可用块型数」按 Next 窗口加权，Next 里没J 时这种洞不会被察觉；这条Next 无关，直接按形状罚*/
  let narrowHole = 0;
  if(BOT_NARROW_HOLE_W > 0 && holes > 0){
    for(let c=0;c<COLS;c++){
      let above = false;
      for(let r=0;r<TOT;r++){
        if(board[r][c]){ above = true; continue; }
        if(!above) continue;
        const lOpen = (c > 0) && !board[r][c-1];
        const rOpen = (c < COLS-1) && !board[r][c+1];
        if(!lOpen && !rOpen) narrowHole++;
      }
    }
  }
  /* 四消带里有没有洞：I 只填井列，补不了别处的洞 —带内一有洞，这发四消就废了*/
  let bandHole = 0, bandClean = true;
  if(BOT_BAND_HOLE_W > 0 && botWellCol >= 0){
    let floorR = TOT;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]){ floorR = r; break; } }
    if(floorR - 4 >= BUF){
      /* 「这一格上方有没有块 「该列最上面那个实心行的行号 < r」，heights 上面已经算过
         （firstFilledRow = TOT - heights[c]）→ O(1)，不用再往上扫一列*/
      for(let r=floorR-4;r<floorR;r++){
        const rowB = board[r];
        for(let c=0;c<COLS;c++){
          if(c === botWellCol) continue;
          if(rowB[c]) continue;
          if(heights[c] > 0 && (TOT - heights[c]) < r){ bandHole++; bandClean = false; }
        }
      }
    }
  }
  /* 只打四消的阶段：带内干净时，场上任何洞都会逼出普通消一律加重罚 */
  /* 只打四消阶段：有井时场上任何洞都会逼出普通消加重罚（不引bandClean，避免作用域问题*/
  const qmodeHolePen = (holes > 0 && botWellCol >= 0) ? holes * BOT_QUADMODE_HOLE_W : 0;
  /* 「没人能填的洞」：场上一个洞都没有时直接跳过（这一步本身要扫全+ 逐洞找填补者，
     是评估里最贵的一项；纯四消阶段大多数时候洞里是 0，白扫非常亏）*/
  const unfillable = (holes > 0) ? botHoleBadCount(board, firstFillRow) : 0;
  const maxH = maxHNow;
  /* 消行奖励按「攻击数」给，而不是按消掉几行
     攻击表里 4 = 4 = 2 = 1、单= 0，所以单消本身几乎不给分
     只保留两条能拿分的情—真把洞挖开了（最高洞的覆盖行数下降），或者把洞填掉了
     这样「消 1」就只在挖洞 / 平衡地形时才会出现，不会再为了凑消行去造洞*/
  /* 攻击数按游戏里的真实规则实时算：T-Spin（这条路径没有旋转，交给 botTSpinOptions 算）
     B2B、Combo、全消都会改变攻击值。以前那张 4 / 3 2 / 2 1」的死表
     等于永远不开 B2B Combo，多消和全消的收益被低估*/
  const perfectClear = (cleared > 0 && maxH === 0);
  const clearAtk = attackLines(cleared, null, botLiveB2B, perfectClear, sfxComboAttack(botLiveCombo + 1));
  let bonus = clearAtk * BOT_CLEAR_W;
  if(cleared === 1){
    const pvH1 = prevHS ? prevHS.holes : botPrevHoles;
    const pvCS1 = prevHS ? (prevHS.coverSum === undefined ? coverSum : prevHS.coverSum) : botPrevCoverSum;
    /* 挖洞进度按「所有洞 cover 总和的下降」算：最高的洞可能换下移
       只看某个洞的 cover 会出现“消了行但所需行数没减少”的假象
       总和下降 = 真的消掉了洞上方的行*/
    const dugAny = (pvCS1 > coverSum) || (pvH1 > holes);
    /* 无效单消：既没挖开原有的洞、也没填掉洞 —纯属为了消行而消行
       消掉一行会agg 10 格（ 分），不压一点就总账还是赚的，所以这里扣回来
       堆得低时重罚（没理由消），堆得高时轻罚（可能是在降压）*/
    if(!dugAny) bonus -= (maxH < 10 ? BOT_SINGLE_PEN : BOT_SINGLE_PEN * 0.4);
  }
  /* 单消惩罚：只在「这一手什么都没变好」时才罚
     如果消掉这一行正好把最高的洞挖开（覆盖行数变少）或者把洞填掉了
     那就是在挖洞，不该再—以前一4，导致明明能解开洞也不做
     另外基准值也14 降到 8：单消本身不是罪，只是收益低*/

  /* 井位（well）：留一列不放块，攒一发四消
     只有「这一列比其他所有列都低至少 4 行」才真能攒出四消，所以用
     「其他列里最矮的那列 - 井列高度」（0~4）当深度，越够越值钱
     以前没有这一项：平坦堆叠时每一行迟早会被填满，只能一行一行地消，
     单消 / 双消的攻击效率极低；有了井，普通块根本凑不满一行，只能I 落井四消
     只在「没有垃圾行、没有待受攻击、洞不多」时开：有垃圾时要先消行抵消
     攒井会把场地堆高、还会挡住垃圾行的消行；洞多了先挖洞*/
  const wellHolesMax = (typeof botGoal !== "undefined" && (botGoal === "well" || botGoal === "stack")) ? 2 : BOT_WELL_MAXHOLES;
  const wellMode = BOT_WELL && botWellCol >= 0 && !wellHole && garbCells === 0 && holes <= wellHolesMax &&
                   botGarbage <= BOT_WELL_MAXG && maxH <= BOT_WELL_MAXH;
  let well = 0;
  if(wellMode){
    /* 预判：井底用全场最高的洞，而不是“井列自己的洞”——井列自己的洞可能在很深的地方，
       拿它当井底会把井深算错
       注意：这*不用**再跑一botHoleState —上面第一趟扫描已经算出了 topHoleRow
       （全场最上面的那个洞），两者定义完全一致。以前每次评估多400 格*/
    let hw = (holes > 0) ? (TOT - topHoleRow) : 0;
    let wall = TOT;
    for(let c=0;c<COLS;c++) if(!botIsWellCol(c) && heights[c] < wall) wall = heights[c];
    const rawDep = Math.max(0, wall - hw);
    /* 井深有效区间 4~6 行：4 行就够一发四消，6 行往上每多一行都是白扔的高度
       0~3 行仍然给「还立着的井」一点底分（正在建墙），但超6 行要按行倒扣
       否则 BOT 会心甘情愿围着一10 格深的空沟堆墙（实测就是这样堆到 11~12 行）*/
    const dep = Math.min(BOT_WELL_DEPTH, rawDep);
    if(dep > 0) well = BOT_WELL_W * dep + BOT_WELL_BONUS;
    if(rawDep > BOT_WELL_DEPTH) well -= (rawDep - BOT_WELL_DEPTH) * BOT_WELL_OVER_W;
  }
  /* 深谷 / 多口井（用户报的那个卡死）：一行要能消掉，必须所有列都填到那一行
     除井列以外，任何比中位高度矮BOT_VALLEY_GAP 行以上的列都是「第二口井」—
     留着它，整行就永远凑不满，BOT 只能往别的列上堆、越堆越高
     每差一行都扣分把它往上拉；井列自己豁免（一口井是允许的）
     只在「没有垃圾行 / 没有待受攻击 / 洞不多」时开：这时才是在补地形，
     有垃圾要顶进来时先把行消掉更划算*/
  const valleyMode = BOT_VALLEY_W > 0 && garbCells === 0 && holes <= BOT_WELL_MAXHOLES &&
                     botGarbage <= BOT_WELL_MAXG && maxH <= BOT_WELL_MAXH;
  let valley = 0;
  /* spread BOT_VALLEY_GAP vmed - h - gap 必然 0（vmed max，h min）→ valley 恒为 0
     整段（含 10 元排序）跳过*/
  if(valleyMode && spread > BOT_VALLEY_GAP){
    /* 中位高度：以前每次评估都 heights.slice().sort()（分+ 排序，一块棋 900 次评=
       900 次分配）。改成往复用数组里插入排序，结果完全一样，但不再分配*/
    for(let c=0;c<COLS;c++) botVSort[c] = heights[c];
    for(let i=1;i<COLS;i++){
      const v = botVSort[i];
      let j = i - 1;
      while(j >= 0 && botVSort[j] > v){ botVSort[j+1] = botVSort[j]; j--; }
      botVSort[j+1] = v;
    }
    const vmed = (botVSort[(COLS >> 1) - 1] + botVSort[COLS >> 1]) / 2;
    for(let c=0;c<COLS;c++){
      if(c === botWellCol) continue;
      const gap2 = vmed - heights[c] - BOT_VALLEY_GAP;
      if(gap2 > 0) valley += Math.min(gap2, 8);
    }
  }

  const g = botGene;
  const attack = clearAtk;
  const tsPot = (tsPre !== undefined && tsPre !== null) ? tsPre
    : ((withTSpot && botTSpotOn) ? botTSpinPotential(board) : 0);
  /* T 槽权重：基因里的 tspin（默0 距离权重（T 越近越值钱）
     距离 1 +6 +4 +2；更/ T 只剩基因权重*/
  const tsW = (g.tspin || 0) +
    ((botTDist >= 0 && botTDist <= 3) ? BOT_TS_PRED_W * (1 - botTDist / 4) : 0);
  /* 预判 I 四消：井列现在补一I 就能消几行（0~1）。这是「井是否已经准备好」的直接度量
     BOT 主动把墙铺到井口、而不是等 I 来了才发现没地方放*/
  const iPot = (BOT_I_POT_W > 0) ? botIQuadPotential(board, heights) : 0;
  const coverW = (g.cover === undefined ? 0.8 : g.cover);
  const deeW = (g.dee === undefined ? 0 : g.dee);
  const highW = (g.high === undefined ? 3.0 : g.high);
  const digW = BOT_DIG_ENABLED ? (g.dig === undefined ? 2.0 : g.dig) : 0;
  // 挖洞奖励（只看「变化量」）：最高的洞上方少了几行、或者洞被填掉了，额外加分
  // 这是常用downstacking 思路：消掉压在洞上的那几行才是真正在「挖」，光不压是保守
  // prevHS 必须传「这一手之前」的洞状态，多步搜索里每一层才能各自算各自的转移奖励
  const pvCover = prevHS ? prevHS.cover : botPrevCover;
  const pvHoles = prevHS ? prevHS.holes : botPrevHoles;
  const pvHoleW = prevHS ? (prevHS.holeW === undefined ? botPrevHoleW : prevHS.holeW) : botPrevHoleW;
  // 挖洞奖励只在「真正要执行的那一手」算：深搜里每一层都给的话，同一个挖洞动作会
  // 6 层累加放大，BOT 会为了凑挖掘奖励去造洞、堆高（实测洞数翻倍、攻击掉一半）
  const digOn = !prevHS || prevHS.digOK !== false;
  /* 只罚「变差」，不奖「变好」：
     给「挖开」发奖励的话，BOT 会为了凑这点奖励去先造洞再挖（实测洞数翻倍、攻击掉一半）
     所以默认只算代—这一手如果新造了洞、或者把最高的洞压得更深，就扣分
     想让它主动挖（downstacking）可以把 DIG_REWARD 打开*/
  /* 「补墙」豁免：最高洞所在的那一列如果还矮于全场中位高度，说明它是要被填起来
     一面墙 —不填它这一行就永远凑不满、只能越堆越高（这就是「多列深+ 其中一个井
     正好压在最高的洞上方」时卡死的原因）。这种「补墙」的块不算压洞，cover 的代价先免掉
     等它填到中位高度以上、真的开始把洞埋深了，再按原样罚*/
  let coverEff = cover;
  if(BOT_WELL_WAIVE_COVER && valleyMode && botWellCol >= 0 && topHoleCol >= 0){
    const srt = heights.slice().sort(function(a,b){ return a - b; });
    const med = (srt[(COLS >> 1) - 1] + srt[COLS >> 1]) / 2;
    if(heights[topHoleCol] < med) coverEff = 0;
  }
  /* 多井应急：取消新洞惩罚，改优先消行/降高度（先降下来，再回头挖） */
  const mwRelax = botAOnly && BOT_MW_RELAX && !!botMultiWellHigh;
  let dig = 0;
  if(digOn && pvCover > 0){
    /* 挖掘的唯一目标是：用最少块数把预判洞上方的覆盖削掉，且不造新洞
       直接按“覆盖减少的行数”给扣分；消行数本身不参与这里*/
    if(coverEff > pvCover) dig -= (coverEff - pvCover) * 3;             // 又往洞上压了
    else if(coverEff < pvCover) dig += (pvCover - coverEff) * 8;        // 直接削掉覆盖
    else dig -= 2;                                                      // 没进展：白费一
  }
  /* 新造洞的代价（这一手多出来的洞，任何地方都算）
       base  = 每多一个洞的固定代价；
       wsum  = 「高度权重平方」的增量：同样多一个洞，挖在场地下方只有一点点，挖在顶上就是满—
               这就是「洞越高罚越重」。两项加起来，造洞的代价远大于消行 / 攒井的收益，
       所BOT 会优先选「不造洞」的落点，实在躲不开才挑最低最浅的
     只在真正要执行的那一手算（digOn）：搜索结果里每层都加会被层数放大，反而诱发造洞*/
  const newHoleN = Math.max(0, holes - pvHoles);
  const newHoleW = Math.max(0, holeW - pvHoleW);
  /* 消行时的挖洞取向
     - 直接把最高的洞挖开（cover 下降）→ 奖励
     - 把原有的洞填掉（holes 下降）→ 奖励，但这一手不许新造洞（newHoleN === 0），
       避免「先造洞再挖洞」来刷奖励；
     - 消行反而把洞压得更深（cover 上升）→ 额外罚
     只看这一手之前就存在的洞；新洞的代价holePen 单独处理*/
  const pvCoverSum = prevHS ? (prevHS.coverSum === undefined ? coverSum : prevHS.coverSum) : botPrevCoverSum;
  const dugRows = Math.max(0, pvCoverSum - coverSum);
  const filledHoles = Math.max(0, pvHoles - holes);
  /* 最高的洞（视觉最上方）这一手被挖开了几行；cover 0 = 直接挖开、洞已经露出来，
     下一块就能填。这种“立即能挖开”的落点要单独重奖，不能因为消行后地形分低就被放弃*/
  const topDug = Math.max(0, pvCover - cover);
  const openHole = (cleared > 0 && pvCover > 0 && cover === 0);
  let clearDig = 0;
  if(cleared > 0){
    if(newHoleN === 0){
      clearDig += BOT_CLEAR_DIG_W * dugRows;
      clearDig += BOT_CLEAR_FILL_W * Math.min(filledHoles, pvHoles);
      /* 立即挖开/cover 的奖励也必须在「这一手没造新洞」时才给
         否则 BOT 会先造一个洞再挖它来刷奖励*/
      clearDig += BOT_TOP_DIG_W * topDug;
      if(openHole) clearDig += BOT_OPEN_HOLE_W;
    }
    /* 只看最高的洞：cover 没降、也没填掉洞，就是无效推进。下方的洞不计*/
    if(cleared > 1 && pvHoles > 0 && dugRows === 0 && filledHoles === 0){
      clearDig -= BOT_CLEAR_NODIG_PEN;
    }
  }
  /* 埋洞惩罚只看「最高的洞 视觉最上方（行号最小）的那个洞cover
     消行时它上面的行被清掉，cover 会降；但消完后“最高洞”可能换成下一行的洞，
     只看 cover 会看不到刚才那一手已经把旧最高洞挖开—所以挖洞进度另coverSum 下降*/
  const buryPen = (cover > pvCover) ? (cover - pvCover) * BOT_BURY_W : 0;
  /* 挖洞进度（不依赖消没消行）：coverSum = 所有洞上方压着的方块总数
     减少 = 真的在把洞挖开；增= 又把洞埋深了 —哪怕同时补了几个空格也是白补
     以前只在「这一手消了行」时才奖励挖洞，于是「填几个空格、顺手把洞上加高」看起来也不亏*/
  let digProgress = 0;
  if(digOn && BOT_DIG_PROGRESS_W > 0){
    const dCover = coverSum - pvCoverSum;
    /* 挖开一= 真进度；把洞上加= 白干（哪怕同一手补了几个空格）
       「消行但没削到洞上方」不会进这里（coverSum 没变），所以不会误奖励*/
    if(dCover < 0) digProgress += (-dCover) * BOT_DIG_PROGRESS_W;
    else if(dCover > 0) digProgress -= dCover * BOT_DIG_BURY_W;
  }
  let holePen = 0;
  if(!mwRelax && digOn && newHoleN > 0){
    holePen = BOT_HOLE_PEN_N * newHoleN + BOT_HOLE_PEN_W * newHoleW;
    /* 不再因为「这一手能挖洞」而减免新洞惩罚：那会诱导先造洞再挖
       挖洞奖励本身也只newHoleN === 0 时给*/
  }
  if(digOn){
    if(newHoleN > 0 && !mwRelax) dig -= newHoleN * 3;                    // 挖洞罚分（多井应急时先放宽）
    else if(DIG_REWARD && newHoleN === 0) dig += Math.max(0, pvHoles - holes) * 1.5;
  }
  // 洞越深，代价增长越快：这样它在「压一行」和「挖两行」之间会主动选挖
  /* 压洞代价封顶：一个洞被压4 行以上时，再怎么压代价也不再增加
     否则「要把整行凑满、必须从洞上方那一列填上去」时，越填越亏，BOT 就一直躲着
     那几列不—行永远凑不满，只能越堆越高（多口深井 + 井在洞上方时卡死）*/
  const coverCap = (BOT_COVER_CAP > 0 && coverEff > BOT_COVER_CAP) ? BOT_COVER_CAP : coverEff;
  const coverCost = coverW * coverCap + coverW * 0.35 * coverCap * coverCap;
  /* 堆井期平墙，但别为平墙造洞
      - 这一手只要新造了洞（newHoleN > 0），就不参与平墙评分
        洞的代价已经holePen 处理，不能让「表面齐平」压过「别造洞」
      - 026-11-27 改】只比较**相邻**墙列的高度差，不再看「最- 最低」的全局高差
        旧口径（sp = hi - lo）等于要求整面墙都填到跟最高列差不多，于是 AI 会一直优先去
        低的那几—用户要取消的就是这个行为
        新口径：逐对|h[c] - h[c-1]|*先按这一对算罚分d-2) × BOT_WELL_BAND_W）再累加**
        `BOT_WELL_BAND = 2` 以内不罚，落 一×BOT_WELL_BAND_W(8)（不再有 3~4 的轻罚）
        几处台阶同时存在时是叠加的（不是只取最陡的一处）
        井列不参与比较（井壁本来就该比井底高一截），所以：
          · 井两侧的列各自只*外侧**邻居比，不会跨过井互相比（跨井落差归 BOT_WELL_WALL_W 管，默认 0）；
          · 场地边缘c=0 / c=COLS-1 各只出现在一对里，不做环绕*/
  let bandPen = 0;
  if(botProtectWell && botWellCol >= 0 && newHoleN === 0){
    for(let c = 1; c < COLS; c++){
      if(botIsWellCol(c) || botIsWellCol(c - 1)) continue;
      const d = Math.abs(heights[c] - heights[c - 1]);
      if(d > BOT_WELL_BAND) bandPen += (d - BOT_WELL_BAND) * BOT_WELL_BAND_W;
    }
  }
  /* 高度差过大时优先填底：除井列外，任何列高出「最低列 + 4」的部分都扣分
     I 一次最多补 4 行；超过 4 行的落差靠高列继续堆是补不上的，只会把多列深井越堆越高
     这一项不newHoleN：哪怕要临时造一个洞，也先把最低的列补起来，别让高列继续长*/
  let bottomPen = 0;
  if(BOT_DEEP_W > 0){
    let lo = 99, hi = 0;
    for(let c=0;c<COLS;c++){
      if(botProtectWell && botIsWellCol(c)) continue;
      if(heights[c] < lo) lo = heights[c];
      if(heights[c] > hi) hi = heights[c];
    }
    if(hi - lo > BOT_DEEP_GAP){
      const base = lo + BOT_DEEP_GAP;
      for(let c=0;c<COLS;c++){
        if(botProtectWell && botIsWellCol(c)) continue;
        if(heights[c] > base) bottomPen += (heights[c] - base) * BOT_DEEP_W;
      }
    }
  }
  /* TSD 槽（CC tslot 特征，AI-A）：只在**表面**数 / 2 角」的凹口
     每列恰有一个候选格（最上面那格实心的正上方），所以整段只10 次判断，几乎免费
     为什么按特征而不是按"规划"：老的 botTSlotTargetPick 要凭空补满两行（~8 格）
     T 1~3 块后就到了，根本来不及；CC 的做法是让凹*自然长出*，权重一给就自己堆成槽
     2 = 现成1 格宽凹口（T 竖着落进去就能转）；3 = 立刻可打 TSD*/
  let tsdSlot = 0;
  if(botAOnly && BOT_TSD_A && BOT_TSD_W > 0){
    for(let c=0;c<COLS;c++){
      const top = TOT - heights[c] - 1;            // 表面那格实心的正上方
      if(top < BUF || top >= TOT) continue;
      if(heights[c] === 0) continue;               // 空列：没支持"
      let corners = 0;
      if(c > 0 && top > 0 && board[top-1][c-1]) corners++;
      if(c < COLS-1 && top > 0 && board[top-1][c+1]) corners++;
      if(c > 0 && board[top+1][c-1]) corners++;
      if(c < COLS-1 && board[top+1][c+1]) corners++;
      if(corners >= 3) tsdSlot += BOT_TSD_W * 3;
      else if(corners === 2) tsdSlot += BOT_TSD_W;
    }
  }
  /* 顶部陡升罚分（AI-A，学 Cold Clear top_half / top_quarter）：
     高度超过 BOT_TOP_FROM 之后按平方加速扣分。线性的 agg 罚分在1 vs 14 行」之间拉不开差距
     而实测的崩盘几乎都是从堆10 行开始的 —这里要让它「越高越不敢」
     挖洞期不罚：那时候主动削高是对的*/
  let topPen = 0;
  if(botAOnly && BOT_TOP_W > 0 && botGoal !== "dig"){
    for(let c=0;c<COLS;c++){
      const hh = heights[c] - BOT_TOP_FROM;
      if(hh > 0) topPen += hh * hh * BOT_TOP_W;
    }
  }
  /* 多井惩罚：某列比左右两侧都低  = 意外的第二口井。一行永远凑不满
     堆会越来越高；指定井列不算（那一口井是故意的）*/
  let multiWellPen = 0;
  /* 第二口井要求「比左右都低  行」→ 整场高度< 3 时不可能存在，整段跳过*/
  if(spread >= 3) for(let c=0;c<COLS;c++){
    if(botIsWellCol(c)) continue;
    const gl = (c > 0) ? (heights[c-1] - heights[c]) : -99;
    const gr = (c < COLS-1) ? (heights[c+1] - heights[c]) : -99;
    let mwD = 0;
    if(gl >= 3 && gr >= 3) mwD = Math.min(gl, gr);
    else if(c === 0 && gr >= 3) mwD = gr;                 // 边列只有一侧可比：贴边的深缝同样算“第二口井
    else if(c === COLS-1 && gl >= 3) mwD = gl;
    if(mwD > 0) multiWellPen += mwD;
  }
  let mwBonus = 0;
  if(mwRelax){
    if(cleared > 0) mwBonus += cleared * BOT_MW_CLEAR_W;
    mwBonus += Math.max(0, BOT_MW_TARGET_H - maxH) * BOT_MW_LOWH_W;
  }
  const score = -g.agg * agg + g.lines * cleared - g.holes * holes
              - coverCost - deeW * dee
              - highW * high + digW * dig - holePen
              - g.bump * bump - wallPen - iOnlyPen - bandHole * BOT_BAND_HOLE_W - narrowHole * BOT_NARROW_HOLE_W - unfillable * BOT_UNFILLABLE_W - qmodeHolePen + g.atk * attack + tsW * tsPot + tsdSlot + tsShape + bonus + well + BOT_I_POT_W * iPot - BOT_VALLEY_W * valley - BOT_MULTIWELL_W * multiWellPen - bandPen - bottomPen - buryPen - stepPen - topPen + learnBonus + (BOT_DIG_ENABLED ? clearDig : 0) + digProgress
              - BOT_BUMPALL_W * bumpAll - BOT_BUMPALL_SQ_W * bumpAllSq - BOT_IMBAL_W * imbal + wellColBias
              - BOT_CAVITY_W * cavityCells - BOT_WALL_DIP_W * wallDip
              - BOT_SMALL_REGION_W * smallRough - BOT_SMALL_HOLE_W * smallHoles + mwBonus;
  return { score: score, agg: agg, bump: bump, step: stepPen, iPot: iPot, holes: holes, cover: cover, dee: dee, high: high,
    dig: dig, maxH: maxH, well: well, holeW: holeW, holePen: holePen, coverSum: coverSum, minCover: holes ? minCover : 0, mwRelax: mwRelax,
    lMax: lMaxNow, rMax: rMaxNow, cavity: cavityCells,
    wallL: wallL, outL: outL, wallR: wallR, outR: outR };
}
/* 场地「可用块型数」：7 种方块里，有多少种还存在「落下去不新增洞」的落点
   这是「下一块会不会被逼着造洞」的直接度量：阶梯形场地上可能只1~2 种还放得下，
   一出一块就得戳洞；平坦 / 留了合适凹口的场地 7 种都有
   加权版：只算 Next 窗口里真的会来的块型（越靠前权重越大），窗口里没有的块型跳过 —
   评估的是「我马上要用的这几块放不放得下」，而不是抽象的「七种全能放」
   只看落点和「新增洞」计数，不建棋盘、不评分*/
function botUpdateFlexW(state){
  const w = { I:0, J:0, L:0, O:0, S:0, T:0, Z:0 };
  let sum = 0;
  const src = (state.next || []).slice(0, 5);
  for(let k=0;k<src.length;k++){
    const t = src[k];
    if(t == null || w[t] === undefined) continue;
    const ww = Math.pow(0.55, k);        // 越靠前越重要
    w[t] += ww; sum += ww;
  }
  if(state.hold && w[state.hold] !== undefined){ w[state.hold] += 0.6; sum += 0.6; }
  /* 只把 S/Z/O 当成「难放的块型」来算：实测这三种明显比其它类型更难找干净落点
     把它们当主要信号（其它类型权重清零）后，「块型数」更贴近真实压力*/
  if(BOT_FLEX_NO_I) w.I = 0;
  if(BOT_FLEX_SZO_X2){ w.S *= 2; w.Z *= 2; w.O *= 2; }
  if(BOT_FLEX_ONLY_SZO){
    for(const k in w){ if(k !== "S" && k !== "Z" && k !== "O") w[k] = 0; }
  }
  botFlexW = (sum > 0) ? { w: w, sum: sum } : null;
  /* 硬过滤口径（用户最新）：
       ① Next[0] 不是 I → 「Next[0] 或 Hold（Hold 为 I 就不看）」其一有干净落点即可；
       ② Next[0] 是 I   → 「只看 Hold」必须有干净落点（I 自己进井，不参与要求）；
       ③ **当前块是 I 且 Hold 不是 I** → 必须保证 Hold 那块落完之后有干净落点。
          原因：I 换不换，Hold 里那块迟早要出来；如果不 hold 就是"用 I 继续堆"，
          这时 I 的落点必须给那块留出位置，否则就是种子 4 第 145 块那种"Z 没地方放 → 造洞"。 */
  if(botFlexW){
    botFlexW.next0 = (src[0] || null);
    botFlexW.next1 = (src[1] || null);
    botFlexW.holdOk = (state.hold && state.hold !== "I") ? state.hold : null;
    botFlexW.curType = (state.cur ? state.cur.type : null);
  }
}
/* 某种方块还有多少个「落下去不新增洞」的落点（数cap 就停，省时间）
   注意这里是「个数」，不是「有没有」：同一种块能干净落下的位置越多，
   说明这块地越宽容（只1 个位置能放，下一块稍一变就卡住）*/
/* 某种方块还有多少个「落下去不新增洞」的落点（数到 cap 就停，省时间）
   【性能·行为不变】cap===1（默认 BOT_FLEX_BINARY 的路径，= 只问「有没有」）走快速路径：
     · 硬降点由 surf 直接给出：y = min(该块每一列 surf[c] - 1 - 该列最低格行偏移)。
       这个位置一定放得下（每个格子都在本列第一个实心行之上），且再往下必重叠
       （至少一列的最低格已经贴着表面），所以它就等于 botDropYFrom 的返回；
     · 判洞只需看每个出现过的列「最低格的下一格」是不是本列表面（或在场地外）。
   只有 y<0（顶上被挤，原实现也退回 botDropY 的逐行算法）时才走原慢路径。
   cap>1（BOT_FLEX_BINARY=false 的个数版）保留原实现，结果逐位一致。 */
function botTypeCleanOneSlow(board, surf, t, rot, x){
  const y = botDropYFrom(board, t, rot, x, surf);
  if(y < 0) return 0;
  const cells = BOT_CELLS[t][rot];
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0];
    let bottom = -1;
    for(let j=0;j<cells.length;j++){
      if(cells[j][0] === c && cells[j][1] > bottom) bottom = cells[j][1];
    }
    if(bottom < 0 || cells[i][1] !== bottom) continue;
    const r0 = y + bottom + 1;
    if(r0 < TOT && r0 >= 0 && !board[r0][c]) return 0;
  }
  return 1;
}
function botTypeCleanCount(board, surf, t, cap){
  const rots = BOT_ROTLIST[t];
  const skipWell = (BOT_FLEX_SKIP_WELL && botWellCol >= 0);
  const wcol = botWellCol, wend = botWellCol + botWellW;
  if(cap === 1){
    for(let ri=0; ri<rots.length; ri++){
      const rot = rots[ri];
      const m = BOT_CLEANMETA[t][rot];
      const dc = m.dc, dr = m.dr, n = m.n, cols = m.cols, drB = m.drB, nc0 = m.nc0;
      for(let x = m.xa; x <= m.xb; x++){
        if(skipWell){
          let usesWell = false;
          for(let i=0;i<n;i++){
            const c = x + dc[i];
            if(c >= wcol && c < wend){ usesWell = true; break; }
          }
          if(usesWell) continue;
        }
        let bound = TOT - 2;
        for(let i=0;i<n;i++){
          const lim = surf[x + dc[i]] - 1 - dr[i];
          if(lim < bound) bound = lim;
        }
        if(bound < 0){
          if(botTypeCleanOneSlow(board, surf, t, rot, x) > 0) return 1;
          continue;
        }
        let clean = true;
        for(let k=0;k<nc0;k++){
          const below = bound + drB[k] + 1;
          if(below < TOT && below !== surf[x + cols[k]]){ clean = false; break; }
        }
        if(clean) return 1;
      }
    }
    return 0;
  }
  /* cap > 1：原实现（BOT_FLEX_BINARY=false 时的「干净落点个数」版），逐位保留 */
  const cellsList = BOT_CELLS[t];
  let cnt = 0;
  for(let ri=0; ri<rots.length; ri++){
    const rot = rots[ri];
    const cells = cellsList[rot];
    for(let x=-3; x<COLS+1; x++){
      const y = botDropYFrom(board, t, rot, x, surf);
      if(y < 0) continue;
      if(BOT_FLEX_SKIP_WELL && botWellCol >= 0){
        let usesWell2 = false;
        for(let i=0;i<cells.length;i++){
          if(botIsWellCol(x + cells[i][0])){ usesWell2 = true; break; }
        }
        if(usesWell2) continue;
      }
      let newHoles = 0;
      for(let i=0;i<cells.length && !newHoles;i++){
        const c = x + cells[i][0];
        let bottom = -1;
        for(let j=0;j<cells.length;j++){
          if(cells[j][0] === c && cells[j][1] > bottom) bottom = cells[j][1];
        }
        if(i >= 0 && cells[i][1] !== bottom) continue;
        if(bottom < 0) continue;
        const r0 = y + bottom + 1;
        if(r0 < TOT && r0 >= 0 && !board[r0][c]) newHoles++;
      }
      if(newHoles === 0){
        cnt++;
        if(cnt >= cap) return cap;
      }
    }
  }
  return cnt;
}
function botFlexCount(board){
  const surf = botSurfaceRows(board);
  const wmap = botFlexW ? botFlexW.w : null;
  let got = 0, wsum = 0;
  for(let ti=0;ti<TYPES.length;ti++){
    const t = TYPES[ti];
    const wt = wmap ? (wmap[t] || 0) : 1;
    if(wt <= 0) continue;
    wsum += wt;
    if(BOT_FLEX_BINARY){
      /* 「有 / 没有」版：这种块只要能找到一个干净落点就算 1（数1 就停，很快） */
      const cnt = botTypeCleanCount(board, surf, t, 1);
      if(cnt > 0) got += wt;
    } else {
      /* 「个数」版：干净落点的个数求和，BOT_FLEX_REF 个算「这一种很富裕*/
      got += wt * botTypeCleanCount(board, surf, t, BOT_FLEX_CAP) / BOT_FLEX_REF;
    }
  }
  if(wsum <= 0) return 0;
  /* 加权平均后乘 7：两种模式都落在 0~7 量级（个数版可以超过 7）*/
  return got / wsum * TYPES.length;
}
/* 实际参与评分的值：取幂可以放大差距² = 49 3² = 9，而线性只7 3*/
/* 填不上的洞：按洞所在行的空段宽度推出「能填它的块型」，再和 Next 窗口比对
   墙宽 1 只有 J/L 竖着能补（I 留给井，不算）；2 O/S/Z/J/L J/L/S/Z/T；更只能I（也不算）
   如果窗口里一种都没有，这块地形就是「等不到人来填」→ 记一个坏洞。井列不参与（那是留I 的）*/
function botHoleBadCount(board, surfIn){
  const wmap = botFlexW ? botFlexW.w : null;
  const surfH = surfIn || botSurfaceRows(board);
  let bad = 0;
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    const s0raw = surfH[c];
    const s0 = (s0raw < 0) ? TOT : s0raw;   /* botBoardScore 传进来的 firstFillRow 用 -1 表示空列 */
    if(s0 >= TOT) continue;              /* 空列：没有洞 */
    /* 洞只可能在「第一个实心行」下面；上面全是空格，原实现的 above 标志在这里恒 false */
    for(let r=s0+1;r<TOT;r++){
      const row = board[r];
      if(row[c]) continue;
      let l = c, rr = c;
      /* 量宽度时把井列当墙：井列永远是空的，若把它算进空段，紧贴井的 1 格缺口会被误判成 2 */
      while(l > 0 && !row[l-1] && (l - 1) !== botWellCol) l--;
      while(rr < COLS-1 && !row[rr+1] && (rr + 1) !== botWellCol) rr++;
      const w = rr - l + 1;
      let types;
      /* 能填这个缺口的块型（I 留给井，不算）：
         · 1 格宽 行深：J / L 竖着
         · 2 格宽：O 直接扣；J / L 横着也够；S / Z 只有在两侧差 1 行（有台阶）时才可能无洞落
         · 3 格宽：T 的凸起朝下正好填中间那一格、上面三格压在两侧；J / L 横着、I 横着都行
         · 更宽：只有 I 横着，也算「没人能填」 */
      if(w <= 1) types = ["J","L","T"];          // 1 格宽：J/L 竖插；T 朝左/朝右/朝下都能
      else if(w === 2){
        types = ["O","J","L"];
        const colL = l - 1, colR = rr + 1;
        if(colL >= 0 && colR < COLS && colL !== botWellCol && colR !== botWellCol){
          const d = surfH[colR] - surfH[colL];     // = 右边更低（左高右低）
          if(d === 1) types.push("Z");             // 左高右低 Z 的台
          else if(d === -1) types.push("S");       // 右高左低 S 的台
        }
      }
      else if(w === 3) types = ["T","J","L"];    // 3 格宽：T 朝上正好铺满那行
      else types = [];
      /* 有「多余的 I」（暂存/下一块也是 I，或根本没井）时，I 也可以拿来填 */
      const iFree = (typeof botWellCol !== "number" || botWellCol < 0 || botSecondIAvail);
      if(iFree) types.push("I");
      let ok = false;
      for(let i=0;i<types.length;i++){
        const wt = wmap ? (wmap[types[i]] || 0) : 1;
        if(wt > 0){ ok = true; break; }
      }
      if(!ok) bad++;
    }
  }
  return bad;
}
function botFlexScore(board){
  return Math.pow(botFlexCount(board), BOT_FLEX_POW);
}
