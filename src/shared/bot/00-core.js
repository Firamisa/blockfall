/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 00-core.js
   规划器全局状态 + CC 权重 + 盘面洞/井/垃圾统计
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：1-305（共 305 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 这段是「BOT 规划器」的完整实现；Web Worker 会原样拷出去跑（labBuildWorkerSource*/
let botSpawnProbe = null;
/* 只有「接下来几块里真的有 T」时，才值得为了 T 槽去牺牲地形（否则就是白搭形状） */
let botTSlotsOK = true;
/* T 槽潜力是否值得算：tsPot 只乘 botGene.tspin / 实验模块ts 权重
   两者都0 时算出来也是0 —以前每个候选都白算一次全盘扫描，占了规划时间的大头*/
let botTSpotOn = false;
/* 当前待受垃圾行数（BOT 攻击条里所有波次之和）：评估时要把「场地被顶起来」算进去 */
let botGarbage = 0;
/* 哪一条「待受攻击」队列属于正在规划的这一侧：
   右侧 BOT 自己吃的botAtk，玩家侧（实验室AI-A 用的就是玩家场地）吃的是 playerAtk
   以前统一写死 botAtk，导AI-A 一直在按对手的待受量评估*/
let botAtkQueue = null;
/* 评估里要用0 列高度的中位数」，每次评估slice().sort() 会白白分900 块
   这块 scratch 只做插入排序用，复用、不分配（结果完全一致）*/
const BOT_VSORT_SCRATCH = new Array(COLS);
/* botBoardScore 第一趟扫描用scratch（全部逐次覆盖，复用以免掉 2700 次分块） */
const BOT_FHR_SCRATCH = new Array(COLS), BOT_FHA_SCRATCH = new Array(COLS);
const BOT_ABOVE_SCRATCH = new Array(COLS), BOT_SEEN_SCRATCH = new Array(COLS);
const BOT_FFR_SCRATCH = new Array(COLS);
/* Cold Clear 式统一评估用的 scratch 与权重（权重照抄 cold-clear standard.rs 默认值） */
const BOT_CC_H = new Array(COLS), BOT_CC_COVER = new Array(COLS), BOT_CC_CAV = new Array(COLS);
const BOT_CC_OH = new Array(COLS), BOT_CC_FF = new Array(COLS);
const BOT_CC_FHR = new Array(COLS), BOT_CC_FHA = new Array(COLS), BOT_CC_ABOVE = new Array(COLS);
let BOT_CC_EVAL = 0;       // AI-A 是否改用 CC 式统一评估（实测：纯四消目标下不如手写规则，默认关
let BOT_CLEAN = 0;         // AI-A 纯净模式：只有「候+ CC 评估 + 深搜」，手写特例全跳
let BOT_CC_TOPHALF = 10, BOT_CC_TOPQUARTER = 15, BOT_CC_JEOPARDY = 16;
let BOT_CC_ATK_W = 0;      // 攻击值额外加分（CC 的权重已经含clear4 里，默认不加
let BOT_CC_CLEAR1 = -800, BOT_CC_CLEAR2 = -600, BOT_CC_CLEAR3 = -400, BOT_CC_CLEAR4 = 390;
let BOT_CC_BAND = 34;      // 「井口那 4 行填得多满」的奖励（把四消带这个目标写成特征）
/* CC T 槽权重（4 个斜角填了几多少分）：三格角 = 407，比四消 390 还高 */
let BOT_CC_TSLOT_ON = 1;
let BOT_CC_TSLOT = [8, 148, 192, 407];
const BOT_CC_WEIGHT = {
  height: -39, bumpiness: -24, bumpiness_sq: -7, row_transitions: -5,
  holes: -17, holes_sq: -1, cavity: -173, cavity_sq: -3, overhang: -34,
  top_half: -150, top_quarter: -511, jeopardy: -11, well_depth: 57,
  well_column: [20, 23, 20, 50, 59, 21, 59, 10, -10, 24]
};
/* 浅洞列表：上方只压了 maxCover 行的洞（cover 越小越好挖）
   返回每个浅洞的列/覆盖行数，用来判断「这一手是不是在补压住洞的那一行」*/
function botMaxHeight(board){
  let m = 0;
  for(let r=0;r<TOT;r++){
    let hit = false;
    for(let c=0;c<COLS;c++){ if(board[r][c]){ hit = true; break; } }
    if(hit){ m = TOT - r; break; }
  }
  return m;
}
function botShallowHoles(board, maxCover){
  const out = [];
  for(let c=0;c<COLS;c++){
    let seen = false, filled = 0;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ seen = true; filled++; }
      else if(seen && filled > 0 && filled <= maxCover) out.push({ col: c, row: r, cover: filled });
    }
  }
  return out;
}
/* 同一块棋盘会被同一手的所有候选反复问「有哪些浅洞」——它只跟落块***的棋盘有关，
   所以按棋盘引用缓存一份。没缓存时每sim 都要400 格。（结果完全一样） */
let botShallowKey = null, botShallowCover = -1, botShallowVal = null;
function botShallowHolesCached(board, maxCover){
  if(botShallowKey === board && botShallowCover === maxCover) return botShallowVal;
  botShallowKey = board; botShallowCover = maxCover; botShallowVal = botShallowHoles(board, maxCover);
  return botShallowVal;
}
/* 落块前的洞状态：用来算「这一手挖开了几/ 填了几个洞」的奖励 */
let botPrevCover = 0, botPrevHoles = 0, botPrevHoleW = 0, botPrevCoverSum = 0, botPrevMinCover = 0, botPrevDee = 0;
/* 洞的统计*任何地方都算**（井列也算），并且记下「高度权重」的—
   洞越高增长越快（底端 ，顶），用来给新造出来的洞定罚
   以前井列里的洞单独豁免，等于告诉 BOT「为了保住井，把块塞到别处、在高处戳个洞也行」，
   结果井保住了、地形烂—现在一律算洞*/
function botHoleState(board){  let holes = 0, topRow = TOT, topCol = -1, cover = 0, holeW = 0, coverSum = 0, minCover = 99, dee = 0;
  for(let c=0;c<COLS;c++){
    let seen = false, filled = 0;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ seen = true; filled++; }      // filled = 这一列在当前格上方的方块
      else if(seen){
        holes++;
        coverSum += filled;                          // 所有洞的覆盖行数总和：任一个洞被挖开，这个数都会
        if(filled < minCover) minCover = filled;     // 挖开任意一个洞所需的最少行
        if(filled > dee) dee = filled;               // 覆盖行数最多的洞（“最高的洞”）
        const hf = (TOT - r) / TOT;                  // 0 = 场地底端 = 顶端
        holeW += hf * hf;                            // 平方：越靠上罚得越狠
        if(r < topRow){ topRow = r; topCol = c; cover = filled; }      // 更靠上的洞行 换基
        else if(r === topRow && filled > cover){ cover = filled; topCol = c; }
      }
    }
  }
  return { holes: holes, cover: cover, coverSum: coverSum, minCover: holes ? minCover : 0, dee: dee, topRow: topRow, topCol: topCol, holeW: holeW };
}
/* 井列怎么定：有洞的列不能当井（往那边填等于继续造洞）；
   优先最矮的列，并列取最右（贴墙的井只需要一侧保持高度）
   上一手定下的井还能用就继续用 —每次规划都换一列，看起来就像在乱放*/
function botWellColPick(board, prev){
  const hs = [], bad = [], holeRow = [];
  for(let c=0;c<COLS;c++){
    let h = 0, seen = false, hole = false, hrow = TOT;    for(let r=0;r<TOT;r++){
      if(board[r][c]){ if(!seen){ seen = true; h = TOT - r; } }
      else if(seen){ hole = true; if(hrow === TOT) hrow = r; }
    }
    hs.push(h); bad.push(hole); holeRow.push(hrow);
  }
  /* 井列优先级（权重从高到低，原 + 镜像版，镜像略低）：
        6-3(6) > 3-6(3) > 5-4(5) > 4-5(4) > 9-0(9) > 0-9(0) > 7-2(7) > 2-7(2)
     ⚠ 列 1 和列 8 **永久排除**（用户要求：它们贴着边，很难兼顾 T-Spin，等想清楚再加回来）
     2026-11-27 深夜修正：之前一轮把 PRI 改成"边井优先"（0>9>3>…）来回避塌崩，是**治标**：
     用户指出 6-3 堆叠是现代效率最高的堆法，Cold Clear 的 well_column 权重也是第 4/6 列最高
     （`_debug/tools/options.yaml`: [20,23,20,50,59,21,59,10,-10,24]）。
     正确方向是让**评估/搜索学会把 6-3 堆好**，不是换井。PRI 已恢复成 6 优先。 */
  const PRI = [[6, 40], [3, 36], [5, 30], [4, 26], [9, 20], [0, 16], [7, 10], [2, 6]];
  const PRI_EXCLUDED = { 1: 1, 8: 1 };      // 不做新井的列
  const topHole = botHoleState(board);
  /* 场上没洞：井列优先从“最低的几列”里选，结合深度/两侧地形打分，避免把井开在高处
     白白浪费可用高度（消行只能从高处消）*/
  const noHolesNow = (topHole.holes === 0);
  function baseOf(n){
    if(topHole.holes > 0 && topHole.topCol === n) return TOT - topHole.topRow;
    return bad[n] ? (TOT - holeRow[n]) : hs[n];
  }
  function sideInfo(n){
    let lMin = 99, lMax = 0, rMin = 99, rMax = 0;
    for(let c=0;c<COLS;c++){
      if(c === n || bad[c]) continue;
      if(c < n){ if(hs[c] < lMin) lMin = hs[c]; if(hs[c] > lMax) lMax = hs[c]; }
      else { if(hs[c] < rMin) rMin = hs[c]; if(hs[c] > rMax) rMax = hs[c]; }
    }
    return { lMin: lMin, lMax: lMax, rMin: rMin, rMax: rMax };
  }
  function wellOk(n, loose, keep){
    if(n < 0 || n >= COLS) return false;
    const b = baseOf(n);
    const isTopHoleCol = (topHole.holes > 0 && topHole.topCol === n);
    if(keep){
      /* 保留旧井：只要求它还是个「坑」就行（比最低的墙低 ≥1）。
         以前有"井底高度 > 10 就拒绝"的上限，结果**很深很健康的井**被踢掉
         （实测种子 6 第 89 块：井列从第 28 行到底全空、深 12 行，却被判不合格
         → 井列变成 -1 → 后续 T 就地消了一行）。只保留"快顶到天花板"这一个极端保护。 */
      if(b > TOT - 6 && !isTopHoleCol) return false;
      let wall = TOT;
      for(let c=0;c<COLS;c++) if(c !== n && !bad[c] && hs[c] < wall) wall = hs[c];
      if(wall - b < 1) return false;
    }else{
      /* 新建/切换井：空列必须低；有洞列以洞为井底，最高洞所在列不受深度上限限制 */
      if(!bad[n] && hs[n] > 1) return false;
      if(bad[n] && b > 8 && !isTopHoleCol) return false;
    }
    const s = sideInfo(n);
    const spread = Math.max(s.lMax - s.lMin, s.rMax - s.rMin);
    const top = Math.max(s.lMax, s.rMax);
    /* 最高洞所在列：即使场地偏高、两侧略歪，也放宽条件让它当井。
       两侧高度差的限制从 5 放宽到 8：实测种子 6 第 89 块，左侧有 8 层高墙（spread=6）
       导致**所有列都不合格**、井列变成 -1，然后就地消单行了。 */
    return (loose || isTopHoleCol) ? (spread <= 9 && top <= 16) : (spread <= 8 && top <= 14);
  }
  /* 预判到最高洞：在保留旧井之前，直接切到最高洞所在列（洞做井底）。
     ⚠ 这条会**绕过**「I-only 缝 → 最低列 → PRI」的整套优先级，实测会把井拉到 0 列，
     所以默认关（BOT_WELL_HOLE_PICK=0）。 */
  if(BOT_WELL_HOLE_PICK && topHole.holes > 0 && topHole.topCol >= 0 && topHole.topCol < COLS &&
     topHole.topCol !== prev && wellOk(topHole.topCol, false, false)){
    return topHole.topCol;
  }
  /* 实验强制列（6-3 / 5-4 / 7-2 等）：合适才强制；不合适立即走优先级
     强制列按“新建”判断：井列低即可，不要求井深已*/
  if(botWellForce >= 0 && wellOk(botWellForce, false, false)) return botWellForce;
  /* 强粘性（默认关）：6/4/3 是 CC well_column 的高分列，旧井还立着就别为「低 1~2 行」换井。
     换井会把旧井变成第二口井，而且 6-3 的整套墙/平衡判断都按当前井列算。 */
  if(BOT_WELL_STICKY && prev >= 0 && (prev === 6 || prev === 4 || prev === 3) && wellOk(prev, false, true)) return prev;
  /* 选井顺序（用户口径）：
       ① **I-only 缝数 − 可用 I 数**（当前块/Hold/Next 里的 I），**≤0 一律算 0**
       ② **列最低**（井底越低越好）
       ③ 最后才看优先级列表 PRI（6-3 优先那一套）
     旧的"更深就切"捷径会抢在①之前做决定，所以这里直接按上面三条排序。 */
  const iAvail = (typeof botIAvailNow === "number") ? botIAvailNow : 0;
  /* 【干旱】判定必须是**全局一次**的：可用 I = 0 且场上确实存在 I-only 地形。
     否则会出现"列 0 用普通键、其它列用干旱键"的混比（实测 #105 因此又选到 0）。 */
  let drought = false;
  if(iAvail <= 0){
    try{ drought = botIOnlySlots(board).length > 0; }catch(e){ drought = false; }
  }
  function wellKey(c){
    const save = botWellCol;
    botWellCol = c;
    let n = 0;
    try{ n = botIOnlySlots(board).length; }catch(e){ n = 0; }
    botWellCol = save;
    /* 干旱：按 最低列 → 更靠边 */
    if(drought) return [baseOf(c), Math.min(c, COLS - 1 - c)];
    const need = Math.max(0, n - iAvail);      // 可用 I 抵掉后还差几口
    return [need, baseOf(c)];                  // 同分时交给 PRI 顺序
  }
  /* 【干旱】可用 I = 0 时如果旧井还能用，就**继续用它**（反正没有 I 去填，挪井没意义）；
     只有旧井不可用（被填平/封住）时，才按"最低列 → 更靠边"重新选。 */
  if(iAvail <= 0 && prev >= 0 && prev < COLS && wellOk(prev, false, true)) return prev;
  let bestC = -1, bestK = null;
  const candLog = [];
  const dbg = [];
  /* 候选集：PRI 里"能新建"的列 + **旧井（按保留模式判断，允许它已经有深度）**。
     不把旧井放进来是不行的：堆高之后几乎没有列满足"新建井"要求，
     候选会变成空 → 井列被踢成 -1，然后随便跳到某一列（实测种子 6/29 中后期乱跳）。 */
  const cands = [];
  for(const [c] of PRI){
    const oNew = wellOk(c, false, false);
    const oKeep = wellOk(c, false, true);
    dbg.push([c, oNew ? 1 : 0, oKeep ? 1 : 0, baseOf(c)]);
    if(oNew) cands.push(c);
  }
  if(prev >= 0 && prev < COLS && cands.indexOf(prev) < 0 && wellOk(prev, false, true)) cands.push(prev);
  try{ if(botWellInfo) botWellInfo.dbg = dbg; }catch(e){}
  for(const c of cands){
    const k = wellKey(c);
    candLog.push([c, k[0], k[1]]);
    if(!bestK || k[0] < bestK[0] ||
       (k[0] === bestK[0] && k[1] < bestK[1])){
      bestK = k; bestC = c;
    }
  }
  try{ botWellInfo = { prev: prev, pick: bestC, key: bestK, cands: candLog }; }catch(e){}
  if(bestC >= 0){
    /* 粘性：旧井的缺口不差于最优解、且井底最多只高 1 行 → 留着不换。
       否则井列会在 6/7/0 之间来回漂（实测 #106 6→7、#112 7→0）。 */
    if(prev >= 0 && prev < COLS && prev !== bestC && wellOk(prev, false, true)){
      const kp = wellKey(prev);
      if(kp[0] <= bestK[0] && kp[1] <= bestK[1] + 1) return prev;
    }
    return bestC;
  }
  /* 【兜底：永远要有一个井】
     没有任何列满足 wellOk 时（实测种子 6 第 89 块），以前会返回 -1 = "不要井"，
     结果 I 全被浪费：这局 I 的用法是 9 次四消 / 3 次三消 / 7 次空放，
     三消和空放全部发生在 well=-1 的时期。所以这里必须兜底：
       ① 旧井**还在**（还比最低墙低 ≥1 行、没被填平/封住）就继续用它；
       ② 旧井已经死了，才取最低的那一列（同高按 PRI 顺序）。
     ⚠ 以前是 `if(prev >= 0 && prev < COLS) return prev;` —— 无条件返回旧井，
     旧井被垃圾/塌陷填平之后整局都会守着一口死井（I 永远四消不了）。 */
  if(prev >= 0 && prev < COLS){
    let wall = TOT;
    for(let c=0;c<COLS;c++) if(c !== prev && !bad[c] && hs[c] < wall) wall = hs[c];
    if(wall - baseOf(prev) >= 1) return prev;
  }
  let fallback = -1, fbH = 1e9;
  for(const [c] of PRI){
    const h = hs[c];
    if(h < fbH){ fbH = h; fallback = c; }
  }
  return fallback;
}
/* 把待受垃圾叠到棋盘底部：整块上抬 G 行，底部G 行，空缺放在 gapCol
   上抬时被挤出场地的行如果有块，说明这一手会被垃圾顶死
   gapCol 省略时退回「最高列」这个最坏假设（只给「还出不出得来」这类硬判断用）*/
function botLiftWithGarbage(board, G, gapCol){
  if(G <= 0) return { board: board, dead: false };
  let dead = false;
  for(let r=0;r<G && r<TOT;r++){
    for(let c=0;c<COLS;c++) if(board[r][c]){ dead = true; break; }
    if(dead) break;
  }
  if(gapCol === undefined || gapCol === null){
    const surf = botSurfaceRows(board);
    let gapRow = TOT;
    gapCol = 0;
    for(let c=0;c<COLS;c++) if(surf[c] < gapRow){ gapRow = surf[c]; gapCol = c; }
  }
  // 行号越小越靠上：垃圾从底部顶进来，所以原来的r 行要挪到 r-G，上面前 G 行被挤出场地
  const out = [];
  for(let r=0;r<TOT-G;r++) out.push(board[r + G].slice());
  while(out.length < TOT) out.push(new Array(COLS).fill(0));
  for(let r=TOT-G;r<TOT;r++){
    for(let c=0;c<COLS;c++) if(c !== gapCol) out[r][c] = "G";
  }
  return { board: out, dead: dead };
}
/* 垃圾的空缺列怎么猜：真实对局里每一波的空缺列是随机的（同一波内所有行同一列）
   以前直接按「最高列」算，等于假设每一波都会在最高那列下面戳一个注定挖不掉的新洞，
   于是所有候选都同样难看，BOT 反而失去判断力、只往别的地方堆
   现在按列高分成三档取代表列（/ / 高），用加权平均算期望：
   洞落在有空间的地方是能挖开的，落在最高列才是真倒霉*/
let DIG_REWARD = true;   // 挖开预判洞上方的覆盖直接加分；只看“覆盖减少的行数”，不看消了几行
let BOT_GARB_EV = false;  // false = 空缺只按最高列算（实测按期望值算反而更容易堆高
function botGarbageGaps(board, G){
  const surf = botSurfaceRows(board);
  const cols = [];
  for(let c=0;c<COLS;c++) cols.push(c);
  cols.sort(function(a,b){ return surf[b] - surf[a] || a - b; });   // surf = 列更矮，排前
  const pick = function(i){ return cols[Math.max(0, Math.min(COLS - 1, Math.round(i)))]; };
  if(!BOT_GARB_EV) return [{ col: cols[COLS - 1], w: 1, mid: true }];   // 老行为：只按最高列
  return [
    { col: pick(1), w: 0.30 },                 // 矮的一档：洞落在还有空间的地方
    { col: pick(4.5), w: 0.40, mid: true },    // 中间一档（中位数）
    { col: pick(8), w: 0.30 }                  // 高的一档：最坏情
  ];
}
/* 形状格子偏移缓存：cells = [[dc, dr], ...]（相对落(x, y)）
   原来 botFitsBoard / botSimulate 每次调用都走 occupied() 现建数组 —
   硬降落要从顶上试到落底，一块就要建 20~40 个小数组，这是模拟的主要开销之一
   这里预展开一次，之后只做 4 次整数比较*/
const BOT_CELLS = {};
for(const t of TYPES){
  BOT_CELLS[t] = SHAPES[t].map(function(st){
    return st.cells.map(function(p){ return [p[1], p[0]]; });
  });
}
