/* ============================================================
   AI-A 经典规划器 · 完整导出（可直接导入游戏页）
   ------------------------------------------------------------
   由 tools/gen-bots.mjs 自动生成，请勿手改（改 src/shared/bot/ 下的模块后重新生成）。
   来源：src/shared/bot/ 16 模块 · sha256 c870d5e3478a
   内容：规划器全部函数/常量 + 引擎依赖检查 + 基因默认值 + 状态驱动。
   依赖：只依赖游戏引擎本身的全局对象（TOT / COLS / BUF / TYPES / SHAPES /
         occupied / kickTable / attackLines / sfxComboAttack / stackHeight /
         versusMode / atkTotal / vsStats），玩家页和实验室页都有。
   用法：实验室 / 玩家页「导入 BOT」选这个文件；导入后由 MatchBot.install 接管。
   ============================================================ */
(function(){
  "use strict";
  /* 引擎依赖检查：缺了就直接报清楚，别在规划里莫名抛错 */
  var NEED = ["TOT","COLS","BUF","TYPES","SHAPES","occupied","kickTable","attackLines",
              "sfxComboAttack","stackHeight","versusMode","atkTotal","vsStats"];
  (function(){
    var miss = [];
    for(var i=0;i<NEED.length;i++){
      try{ if(typeof eval(NEED[i]) === "undefined") miss.push(NEED[i]); }catch(e){ miss.push(NEED[i]); }
    }
    if(miss.length) throw new Error("导出的 AI-A 缺少引擎依赖: " + miss.join(", "));
  })();

  /* 基因默认值：与 engine.js 的 BOT_GENE_DEFAULT 同源；导出时按实验室 AI-A 的调优
     （atk +0.6、tspin 3）复制一份，规划器共用同一个 botGene 全局。 */
  const BOT_GENE_VER = 11;
  const BOT_GENE_DEFAULT = { agg: 0.40, lines: 0.76, holes: 3.00, cover: 1.00, dee: 0, high: 10.0, dig: 4.0, bump: 0.03, atk: 0.6, tspin: 0 };
  let botGene = (function(){ var g = {}; for(var k in BOT_GENE_DEFAULT) g[k] = BOT_GENE_DEFAULT[k]; g.atk = (g.atk || 0) + 0.6; g.tspin = 3; return g; })();

/* ======================== 规划器源码（自动拼接） ======================== */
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
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 10-geometry.js
   形状格缓存、预计算表、fits/dropY 几何工具
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：306-450（共 145 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* ===== 【性能】预计算静态表（启动时建一次；语义与逐次现算完全一致） =====
   BOT_ROTLIST[t]      ：枚举落点时要试的朝向（O 1 个；I/S/Z 2 个；其余 4 个）
   BOT_CLEANMETA[t][r] ：{ xa, xb, n, dc[], dr[], cols[], drB[], nc0 }
       dc/dr = 每格相对落点的列/行偏移（与 BOT_CELLS 完全同源）
       xa/xb = 该朝向能放进 0..COLS-1 的 x 范围（原实现靠 botDropYFrom 返回 -1 跳过）
       cols/drB = 该朝向出现过的每一列 + 这一列里最低格的行偏移（判洞只看它下面一格）
   BOT_HF / BOT_HF2    ：botBoardScore 第一趟扫描里每行的 hf=(TOT-r)/TOT 与 hf²
   BOT_HEIGHTS_SCRATCH ：botBoardScore 的列高数组（每次覆写，不再分配）
   BOT_EMPTY_ROW        ：常量空行（模拟里行只读；botSimulate 写入前一定先 slice） */
const BOT_ROTLIST = {};
const BOT_CLEANMETA = {};
for(const t of TYPES){
  const rots = (t === "O") ? [0] : (t === "I" || t === "S" || t === "Z") ? [0, 1] : [0, 1, 2, 3];
  BOT_ROTLIST[t] = rots;
  BOT_CLEANMETA[t] = [];
  for(let r = 0; r < BOT_CELLS[t].length; r++){
    const cells = BOT_CELLS[t][r];
    const dc = [], dr = [], colBottom = {};
    let minD = 99, maxD = -99;
    for(let i = 0; i < cells.length; i++){
      const cc = cells[i][0], rr = cells[i][1];
      dc.push(cc); dr.push(rr);
      if(cc < minD) minD = cc;
      if(cc > maxD) maxD = cc;
      const b = colBottom[cc];
      if(b === undefined || rr > b) colBottom[cc] = rr;
    }
    const cols = [], drB = [];
    for(const kk in colBottom){ cols.push(+kk); drB.push(colBottom[kk]); }
    BOT_CLEANMETA[t][r] = { xa: Math.max(-3, -minD), xb: Math.min(COLS, COLS - 1 - maxD),
                            n: cells.length, dc: dc, dr: dr, cols: cols, drB: drB, nc0: cols.length };
  }
}
const BOT_HF = new Array(TOT), BOT_HF2 = new Array(TOT);
for(let r = 0; r < TOT; r++){ const hf = (TOT - r) / TOT; BOT_HF[r] = hf; BOT_HF2[r] = hf * hf; }
const BOT_HEIGHTS_SCRATCH = new Array(COLS);
/* T 踢墙表查表（kickTable("T") 恒为 KICK_JLSTZ；原来每次 botTSpinPotential 都要
   String(a)+String(b) 现拼 key，96 次/调用 × 20 次/规划） */
const BOT_T_KICK = (function(){
  const srcT = kickTable("T"), out = [];
  for(let a = 0; a < 4; a++){
    out[a] = [];
    for(let b = 0; b < 4; b++) out[a][b] = srcT[String(a) + String(b)] || null;
  }
  return out;
})();

function botFitsBoard(board, type, rot, x, y){
  const cells = BOT_CELLS[type][rot];
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0], r = y + cells[i][1];
    if(c < 0 || c >= COLS || r >= TOT) return false;
    if(r >= 0 && board[r][c]) return false;
  }
  return true;
}
/* 硬降落点（用「每列第一个实心行」直接算，再往下补几步）：
   对任意落点，(y + dr) 必须小于它所在列surf，所y surf[c] - 1 - dr
   取所有格子的最小值就是上界；这个位置上一定放得下 —再往下逐行试，得到
   和「从 y=0 一while(fits) y++」完全一致（比上界更高的位置只会更空）
   有悬/ 凹槽时结果同样正确：上界只会偏保守，不会漏掉能放的位置*/
function botDropYFrom(board, type, rot, x, surf){
  const m = BOT_CLEANMETA[type][rot];
  const dc = m.dc, dr = m.dr, n = m.n;
  let bound = TOT - 2;
  for(let i=0;i<n;i++){
    const c = x + dc[i];
    if(c < 0 || c >= COLS) return -1;
    const lim = surf[c] - 1 - dr[i];
    if(lim < bound) bound = lim;
  }
  if(bound < 0) return botDropY(board, type, rot, x);   // 顶上被占 / 有凹槽：退回逐行
  for(let i=0;i<n;i++){
    const c = x + dc[i], r = bound + dr[i];
    if(r >= TOT) return botDropY(board, type, rot, x);
    if(r >= 0 && board[r][c]) return botDropY(board, type, rot, x);
  }
  let y = bound;
  for(;;){
    const ny = y + 1;
    let ok = true;
    for(let i=0;i<n;i++){
      const c = x + dc[i], r = ny + dr[i];
      if(c < 0 || c >= COLS || r >= TOT){ ok = false; break; }
      if(r >= 0 && board[r][c]){ ok = false; break; }
    }
    if(!ok) return y;
    y = ny;
  }
}
/* 硬降落点（不分配数组）：等价于「从 y=0 开始一while(fits) y++」
   放不下（y=0 就被挡）时返-1*/
function botDropY(board, type, rot, x){
  const cells = BOT_CELLS[type][rot];
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0], r = cells[i][1];
    if(c < 0 || c >= COLS || r >= TOT) return -1;
    if(r >= 0 && board[r][c]) return -1;
  }
  let y = 0;
  for(;;){
    const ny = y + 1;
    let ok = true;
    for(let i=0;i<cells.length;i++){
      const c = x + cells[i][0], r = ny + cells[i][1];
      if(c < 0 || c >= COLS || r >= TOT){ ok = false; break; }
      if(r >= 0 && board[r][c]){ ok = false; break; }
    }
    if(!ok) return y;
    y = ny;
  }
}
/* 每列「顶面行号」：该列最上面一块实心所在行；空列 = TOT。
   （原在文件末尾的 legacy 井位模块里，被全篇 live 代码使用，清理时搬到这里） */
function botSurfaceRows(board){
  const out = [];
  for(let c=0;c<COLS;c++){
    let r = 0;
    while(r < TOT && !board[r][c]) r++;
    out.push(r);
  }
  return out;
}
/* 把一块放(rot, x) 的最低位并结算消行，返回落地后的棋盘与评*/
/* 这块落完后，场上是否存在「值得做的 T 槽」；返回其中最好的 T-Spin 攻击行数
   两类都要看：
     1) 直接落到底就满足 3 角（浅槽）；
     2) 先竖着落到底、再90° 塞进去（带盖/带檐的槽，实战里T-Spin 基本都是这种）
   只做便宜fits / 3 角判断，真的够格了才跑模拟，所以放进候选评估里也不至于太慢*/
/* 「预I 四消」：井列现在丢一I 下去，能不能直接4 行？
   botTSpinPotential 是同一类东—奖励「下一I 就能兑现」的场地
   而不是等 I 到手了才发现井没准备好、只能拿它去堆叠。返0~1（能消几/ 4）*/
function botIQuadPotential(board, heights){
  if(botWellCol < 0 || botWellCol >= COLS) return 0;
  const col = botWellCol;
  let floor = TOT;                            // 井底的第一个实心行：I 就落在这上面
  if(heights && heights[col] > 0){
    const fr = TOT - heights[col];
    if(fr >= BUF) floor = fr;                 // 正常局面 O(1)；堆过 BUF 的高栈退回原循环
    else for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  }else{
    for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  }
  if(floor < BUF + 4) return 0;               // 井里放不下 4 行
  let rows = 0;
  for(let k=1;k<=4;k++){
    const row = board[floor - k];
    let full = true;
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(!row[c]){ full = false; break; }
    }
    if(full) rows++;
  }
  return rows / 4;
}
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 20-tspin-predict.js
   I 四消潜力、T 槽目标与 TSD 预规划辅助
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：451-799（共 349 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 「反T-Spin 槽位」：T 还有几块到的时候，先算出「把槽搭在哪里、还缺哪几格」
   TSD 槽的几何是固定的两行
     上排：只x 这一格是空的（T 的竖杆落这里），其余 9 列要填满
     下排：x-1 / x / x+1 三格是空的（T 的横杠落这里），其余 7 列要填满
     并且 x 列上方要留空，T 才能竖着落进去再转
   于是「反推」就是：在这两行里，除了 T 要占4 格之外，还缺哪些格子 —
   接下来的几块就往那些格子上补，同时别去占 T 要占的那 4 格*/
function botTSlotTargetPick(board){
  /* 几何按用户给的最TSD 图（这是唯一能真的转进去的形状）
       R-1 行：x 列必须空（T 竖着落下来的通道），x-1 / x+1 至少一侧有块（单侧屋檐
       R   行：x-1 / x / x+1 三格全空（横杆落这里
       R+1 行：只有 x 空（stem 孔），x-1 / x+1 必须有块
     井列**不排*：从用户的对局数据看（28 TSD 23 个落在同一列）
     他的 TSD 槽就是那口井 —同一1 格宽通道，I 来了打四消、T 来了TSD
     旧版把井列和两侧排除掉，所以永远搭不出他要的形状（实测 spin 一直是 0）*/
  const hs = botSurfaceRows(board);
  let best = null;
  for(let x = 1; x < COLS - 1; x++){
    /* 行号不能hs[x] —井列是全空的，hs[x] 会是 TOT（表面在场地底下）
       TSD 的两行位置由**两侧墙顶**决定：横杆行在墙顶下一行附近*/
    const wl = (hs[x-1] >= TOT) ? BUF : hs[x-1];
    const wr = (hs[x+1] >= TOT) ? BUF : hs[x+1];
    const wallTop = Math.max(wl, wr);
    for(let R = wallTop; R <= wallTop + 2; R++){
      if(R < BUF + 2 || R + 1 >= TOT) continue;
      if(board[R][x-1] || board[R][x] || board[R][x+1]) continue;
      if(board[R+1][x]) continue;
      if(!board[R+1][x-1] || !board[R+1][x+1]) continue;
      if(R - 1 <= 0) continue;
      if(board[R-1][x]) continue;
      if(!board[R-1][x-1] && !board[R-1][x+1]) continue;
      let need = 0;
      for(let c=0;c<COLS;c++){
        if(c === botWellCol) continue;
        if(c === x - 1 || c === x || c === x + 1) continue;
        if(!board[R][c]) need++;
        if(!board[R+1][c]) need++;
      }
      if(need > 10) continue;
      const sc = need * 2 + Math.abs(hs[x] - R);
      if(!best || sc < best.sc) best = { col: x, R: R, need: need, sc: sc };
    }
  }
  if(!best) return null;
  const needSet = {}, keepSet = {};
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    if(c !== best.col - 1 && c !== best.col && c !== best.col + 1 && !board[best.R][c]) needSet[best.R + "," + c] = 1;
    if(c !== best.col - 1 && c !== best.col && c !== best.col + 1 && !board[best.R + 1][c]) needSet[(best.R + 1) + "," + c] = 1;
  }
  /* 不能占：T 4 + 通道正上方那*/
  keepSet[best.R + "," + (best.col - 1)] = 1;
  keepSet[best.R + "," + best.col] = 1;
  keepSet[best.R + "," + (best.col + 1)] = 1;
  keepSet[(best.R + 1) + "," + best.col] = 1;
  keepSet[(best.R - 1) + "," + best.col] = 1;
  return { col: best.col, gapRow: best.R, barRow: best.R + 1, need: best.need,
           needSet: needSet, keepSet: keepSet };
}
/* piece-level TSD 规划器（BOT_TSD_PLAN2）：只在高分候选里搜「接下来 1~2 块」的具体落点，
   终点用 botTSpinOptions 验证 T 真能转进去（atk>=4）；验证不过整条作废。
   和打分 bias 的区别：这里存的是具体计划，只有验证通过才执行，最坏只是多算一点。 */
let BOT_TSD_PLAN2 = 0;
let BOT_TSD_P2_K = 6;
let BOT_TSD_P2_DIST = 2;    // 最多提前几块规划（1 = 只规划当前这一手，T 必须下一块到）
function botTSDPlan2(state){
  if(!BOT_TSD_PLAN2 || !botAOnly || !state.cur) return null;
  if(state.cur.type === "T") return null;
  const dist = botTDist;
  if(dist < 1 || dist > Math.max(1, BOT_TSD_P2_DIST | 0)) return null;
  /* 只在干净、不高的局面里规划 TSD：避免拿洞/塔去换一次 TSD */
  try{
    if(botHoleState(state.board).holes > 0) return null;
    if(stackHeight(state.board) > BOT_TSD_PLAN_MAXH) return null;
  }catch(e){ return null; }
  const tg = botTSDRimPick(state.board, BOT_TSD_PLAN_NEED);
  if(!tg) return null;
  const pre = [state.cur.type];
  for(let i = 0; i < dist - 1; i++){
    const t = (state.next || [])[i];
    if(!t) return null;
    pre.push(t);
  }
  const keepSet = tg.keepSet, needSet = tg.needSet;
  const reach0 = botReachSet(state.board, state.cur);
  const sp0 = botProtectWell;
  botProtectWell = false;
  let found = null;
  /* TSD 空腔本身会被算成「洞」（屋顶压着空格），所以只允许目标三列里有洞，其它列必须干净 */
  const holesOutside = function(board){
    const skipA = tg.col - 1, skipB = tg.col, skipC = tg.col + 1;
    let n = 0;
    for(let c = 0; c < COLS; c++){
      if(c === skipA || c === skipB || c === skipC) continue;
      let seen = false;
      for(let r = 0; r < TOT; r++){
        if(board[r][c]) seen = true;
        else if(seen){ n++; break; }
      }
    }
    return n;
  };
  const tsdAtk = function(board){
    let bestAtk = 0;
    try{
      for(const o of botTSpinOptions(board, { type: "T", rot: 0, x: 3, y: BUF })){
        if(o.plan && o.atk > bestAtk) bestAtk = o.atk;
      }
    }catch(e){ bestAtk = 0; }
    return bestAtk;
  };
  const scorePl = function(board, type, pl){
    let sc = 0;
    const cells = BOT_CELLS[type][pl.rot];
    for(const p of cells){
      const r = pl.y + p[1], c = pl.x + p[0];
      const key = r + "," + c;
      if(needSet[key]) sc += 40;
      if(keepSet[key]) sc -= 30;
    }
    if(pl.lines > 0 && pl.lines < 4) sc -= 400;
    if(pl.lines >= 4) sc += 60;
    try{
      const hb = botHoleState(board).holes, ha = botHoleState(pl.grid).holes;
      sc -= Math.max(0, ha - hb) * 300;
    }catch(e){}
    return sc;
  };
  try{
    const rec = function(board, idx, first){
      if(idx >= pre.length){
        /* 终局：目标三列以外必须没有洞（三列内的空腔就是 TSD 本身） */
        try{
          if(holesOutside(board) > 0) return false;
          if(stackHeight(board) > BOT_TSD_PLAN_MAXH) return false;
        }catch(e){ return false; }
        if(tsdAtk(board) >= 4){ found = { plan: first }; return true; }
        return false;
      }
      const type = pre[idx];
      const pls = ccPlacements(board, type);
      if(!pls.length) return false;
      const scored = [];
      for(const pl of pls) scored.push({ pl: pl, sc: scorePl(board, type, pl) });
      scored.sort(function(a, b){ return b.sc - a.sc; });
      const K = Math.max(2, BOT_TSD_P2_K | 0);
      for(let i = 0; i < scored.length && i < K; i++){
        const pl = scored[i].pl;
        let firstNext = first;
        if(idx === 0){
          const r = reach0[pl.rot + "," + pl.x];
          if(!r) continue;
          firstNext = r.path.concat(["hard"]);
        }
        if(rec(pl.grid, idx + 1, firstNext)) return true;
      }
      return false;
    };
    rec(state.board, 0, null);
  }catch(e){ found = null; }
  botProtectWell = sp0;
  return found ? found.plan : null;
}
/* 「rim 型」TSD 目标：只认井列，且井两壁同高（差 <=2 时补平）。
   几何（已用 tmp-tsd-geom 验证，botTSpinOptions 返回 atk6/lines7）：
     高度 h+2：一侧井壁上方有屋顶（悬挑块）
     高度 h+1：三格全空（T 的横杆行）——x-1/x/x+1
     高度 h  ：两侧井壁已填到 h（stem 行，只有井列 x 空）
     其余列高度必须 >= h+1（横杆行/清行才满）
   need 只算「补平低侧井壁 + 抬高不足的列 + 补屋顶」，通常 <=4，不再要求补两整行。 */
function botTSDRimPick(board, maxNeed){
  const w = botWellCol;
  if(!(w > 0 && w < COLS - 1)) return null;
  const hs = botSurfaceRows(board);
  const H = function(c){ return hs[c] >= TOT ? 0 : (TOT - hs[c]); };
  const hL = H(w-1), hR = H(w+1);
  const h = Math.max(hL, hR);
  if(h < 3 || Math.abs(hL - hR) > 2) return null;
  const barRow = TOT - (h + 1);
  if(barRow < BUF || barRow + 1 >= TOT) return null;
  for(const c of [w-1, w, w+1]) if(board[barRow][c]) return null;   // 横杆行必须空
  if(board[barRow + 1][w]) return null;                              // stem 必须空（井）
  let need = 0; const needSet = {};
  /* 补平低的那侧井壁到 h */
  for(const c of [w-1, w+1]){
    const hc = H(c);
    for(let hh = hc; hh < h; hh++){ need++; needSet[(TOT - 1 - hh) + "," + c] = 1; }
  }
  /* 其它列必须到 h+1，否则横杆行/清行不满 */
  for(let c = 0; c < COLS; c++){
    if(c === w || c === w - 1 || c === w + 1) continue;
    if(H(c) < h + 1){ need++; needSet[barRow + "," + c] = 1; }
  }
  /* 屋顶：h+2 高度上，x-1 或 x+1 至少一侧有块；没有就补一侧 */
  const roofRow = TOT - (h + 2);
  let roof = 0;
  if(roofRow >= 0){
    if(board[roofRow][w-1]) roof++;
    if(board[roofRow][w+1]) roof++;
    if(!roof){ need++; needSet[roofRow + "," + (w - 1)] = 1; }
  }
  if(need > maxNeed) return null;
  const keepSet = {};
  for(const c of [w - 1, w, w + 1]) keepSet[barRow + "," + c] = 1;
  return { col: w, gapRow: barRow, barRow: barRow, need: need, needSet: needSet, keepSet: keepSet };
}
/* 「T 槽列」：T 还有几块到的时候，选一列留1 格宽的凹口（不往里放块）
   让两侧堆起来 T 到时就能转进去。这是「预T-Spin」真正缺的一环：
   实测平场地上 45 次找路线 0 次命中，因为根本没有凹口*/
let BOT_TS_SLOT = false;    // 预留一列当 T 槽：能让 T 真的转进去（实测 19 T 3 次旋转入位 次算 T-Spin），
                            // 但代价是那一列连1~3 块不能放，攻/块从 0.35 掉到 0.28、四7.4
                            // 而且这些 T-Spin 基本不消行（atk 0）。等“把槽两侧两行填到只1 格”做完再开
let botTSlotCol = -1;       // 正在留的 T 槽列1 = 没在留）
function botTSlotColPick(board, wellCol){
  const hs = [];
  for(let c=0;c<COLS;c++){
    let h = 0;
    for(let r=0;r<TOT;r++){ if(board[r][c]){ h = TOT - r; break; } }
    hs.push(h);
  }
  let best = -1, bestSc = -1e9;
  for(let c=1;c<COLS-1;c++){
    if(c === wellCol || c === wellCol - 1 || c === wellCol + 1) continue;   // 别贴着井，井壁要稳
    const l = hs[c-1], r = hs[c+1];
    let sc = -hs[c] * 2;                       // 越低越好（留出凹口不占高度）
    if(l >= hs[c] + 1 && r >= hs[c] + 1) sc += 6;   // 两侧本来就比它高：天然凹
    sc -= Math.abs(l - r) * 2;                 // 两侧高度越接近越
    if(sc > bestSc){ bestSc = sc; best = c; }
  }
  return best;
}
/* 【性能】只算「T 落在 (rot,x,y) 之后会消几行」——botTSpinPotential 用它代替 botSimulateAt。
   以前每个候选都走 botSimulateAt（复制 40×10 棋盘 + 全盘 botBoardScore），实测
   botTSpinPotential 单次 556µs，是整个规划（24ms/块）里最大的一块；
   而这里只需要消行数（进 attackLines），几十微秒就能算完。 */
function botTLinesAt(board, rot, x, y){
  const cells = BOT_CELLS["T"][rot];
  let lines = 0;
  for(let i=0;i<cells.length;i++){
    const r = y + cells[i][1];
    if(r < 0) continue;
    /* 同一行只算一次（T 每行最多 3 格，去重很便宜） */
    let dup = false;
    for(let j=0;j<i;j++){ if(y + cells[j][1] === r){ dup = true; break; } }
    if(dup) continue;
    let pc = 0;
    for(let j=0;j<cells.length;j++){ if(y + cells[j][1] === r) pc++; }
    const row = board[r];
    let filled = 0;
    for(let c=0;c<COLS;c++){ if(row && row[c]) filled++; }
    if(filled + pc === COLS) lines++;
  }
  return lines;
}
function botTSpinPotential(board){
  let best = 0;
  /* 用 surface 表 O(1) 求硬降落点（等价于逐行 fits 的 while 循环，但省掉 ~80 次格检查/位置）。
     这个函数是规划里最热的几项之一（根层每个候选一次），不能用 botSimulateAt。 */
  const surf = botSurfaceRows(board);
  for(let rot=0; rot<4; rot++){
    for(let x=-2; x<COLS; x++){
      const y = botDropYFrom(board, "T", rot, x, surf);
      if(y < 0) continue;
      const cs = botTCorners(board, rot, x, y);
      if(cs.filled < 3) continue;
      const atk = attackLines(botTLinesAt(board, rot, x, y), { spin:true, mini:!cs.frontBoth }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
      if(atk > best){ best = atk; if(best >= 6) return 6; }   /* 6 = TST 上限，提前收工 */
    }
  }
  for(let preRot=0; preRot<4; preRot++){
    for(let px=-2; px<COLS; px++){
      const py = botDropYFrom(board, "T", preRot, px, surf);
      if(py <= 0) continue;
      /* dir = +1 / -1 两次；原来 for(const dir of [1,-1]) 每轮新建一个数组 */
      for(let di=0; di<2; di++){
        const dir = (di === 0) ? 1 : -1;
        const rot = (preRot + dir + 4) % 4;
        const table = BOT_T_KICK[preRot][rot];
        if(!table) continue;
        let fx = null, fy = null, ki = -1;
        for(let i=0;i<table.length;i++){
          const k = table[i];
          if(botFitsBoard(board, "T", rot, px + k[0], py + k[1])){ fx = px + k[0]; fy = py + k[1]; ki = i; break; }
        }
        if(fx === null) continue;
        const cs = botTCorners(board, rot, fx, fy);
        if(cs.filled < 3) continue;
        const atk = attackLines(botTLinesAt(board, rot, fx, fy), { spin:true, mini:!cs.frontBoth && ki !== 4 }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
        if(atk > best){ best = atk; if(best >= 6) return 6; }
      }
    }
  }
  return best;
}
/* 生成区还剩多少余地：0 = 下一块根本出不来（BOT 直接被判负）
   BotField.spawn 用的是同一套规则：BUF 往上最多试 SPAWN_UP 格，先试标准生成点
   返回3/2/1 分别表示还能在最下面 / 抬一/ 抬两格的位置生成，越大越安全*/
function botSpawnRoom(board, type){
  const t = type || "T";
  for(let up=0; up<=SPAWN_UP; up++){
    const x = t === "O" ? 4 : 3, y = BUF - up;
    if(botFitsBoard(board, t, 0, x, y)) return SPAWN_UP + 1 - up;
  }
  return 0;
}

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
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 40-flags-hold-lookahead.js
   Hold 规划、前瞻、学习评分、井带填充等旗标与工具
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：2408-2793（共 386 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let BOT_HOLD_PLAN = true;   // 关掉就退回「六步束搜索 + 两步比较暂存
let HOLD_DEPTH = 4;         // 规划几手（cur + 3 Next + Hold
let botLiveB2B = false, botLiveCombo = 0;   // 当前对局B2B / Combo 状态（每次规划前同步）
let BOT_CLEAR_W = 4.0;      // 每点攻击值多少分 4 16 分，3 2 8 分，2 1 4 分）
let BOT_SINGLE_PEN = 8.0;   // 没挖洞也没填洞的「无效单消」额外代价（堆得低时按这个罚       // 单消挖开一行洞值多少分（只按「根部就存在的洞」算
let BOT_DIG_ENABLED = true; // 只在“最高洞所在列已被预判为井”时挖开该列上方的覆盖，然后就用这列当井
/* ---------- 井位（攒四消---------
   干净场地时留一列不放块，等 I 落井一发四消；没有井的话平坦堆叠只能一行行消，
   攻击效率极低（单0 攻击）。井= 其他列里最矮的- 井列高度*/
let BOT_WELL = true;
let BOT_WELL_W = 6.0;       // 井深每多一行值多少分 = 一发四消）
let BOT_WELL_BONUS = 4.0;   // 井还立着（深1）就有的底分，避免随手把最后一格填
let BOT_WELL_DEPTH = 6;     // 井深有效上限 = 一发四消；4~6 行都算正常，超过 6 行开始倒扣
let BOT_WELL_OVER_W = 10;   // 井深超过 6 行后，每多一行扣多少分（白扔的高度，逼它早点I 四消
/* 已停用（2026-11-27）：以前「全场没有干净落点」时按洞数压分（每多 1 洞扣 120）。
   现在改成按「落完之后的纯地形分」保底（见 botCandidates 里的 no-clean 分支），这个常量不再使用。 */
let BOT_NOCHOICE_HOLE_W = 120;
let BOT_STEP_W = 0;         // 台阶代价（默认关：实测会为了“表面更平”去造新洞，得不偿失
/* 强粘性：旧井在 6/4/3 且还立着时直接保留（0=关，1=开） */
let BOT_WELL_STICKY = 0;
let BOT_WELL_WALL_W = 0;    // 井两侧墙面高度差的代价（默认关：同上，容易为了齐平牺牲干净落点
/* ---------- Cold Clear 式「表面质量」三项（2026-11-27 深夜，用户口径） ----------
   用户指出：井列 6 = 6-3 堆叠是现代效率最高的堆法，CC 的 well_column 权重也是第 4/6 列最高
   （`_debug/tools/options.yaml`: [20,23,20,50,59,21,59,10,-10,24]）。所以塌崩不是井位问题，
   是评估里**起伏/井位/左右平衡**几乎没权重：
     · 原 `bump` 只 0.03/行，而且跳过井列两侧 → 6-3 的左右高差在评估里完全不可见；
     · CC 对应项：bumpiness -24、bumpiness_sq -7、well_column +59（col4/6）、row_transitions -5。
   下面三个开关默认 0（行为不变），A/B 用：
     BOT_BUMPALL_W     全列 |Δh|（**包含井两侧**，CC 口径）每行扣多少
     BOT_BUMPALL_SQ_W  同上，平方项
     BOT_IMBAL_W       井左右两片「最高点」之差超过 BOT_IMBAL_GAP 的部分，每行扣多少
     BOT_WELLCOL_W     井列偏好（CC well_column，0~1 归一化后乘这个权重；col6/4=+1、col0=0、col8≈-0.77）
   CC 的原始权重除以 ~24 就落到我们这套分的量纲（我们的 clear4≈16、CC 的 clear4=390）。 */
let BOT_BUMPALL_W = 0, BOT_BUMPALL_SQ_W = 0;
let BOT_IMBAL_W = 0, BOT_IMBAL_GAP = 2;
let BOT_WELLCOL_W = 0;
/* CC cavity（1 格宽竖缝）每格代价；默认 0。CC 原权重 -173 ≈ 我们量纲 -7 */
let BOT_CAVITY_W = 0;
/* 6-3 硬约束：井列在中间时，落子后左右两片最高点差 > K 且没消 4 行 → 剔除（有替代时才生效） */
let BOT_BALANCE_HARD = 0, BOT_BALANCE_K = 3;
/* 6-3 根层区域约束：两片最高点差 >= BOT_ROOT_REGION_GAP 时当前块只走低的那片（0=关，1=开） */
let BOT_ROOT_REGION = 0, BOT_ROOT_REGION_GAP = 3;
/* 危险局面加深：井两侧最高点差 >= BOT_RISK_GAP 时，把保底深度提到 BOT_RISK_DEPTH（0=关） */
let BOT_RISK_DEPTH = 0, BOT_RISK_GAP = 3;
/* 另一种危险触发：井壁凹坑 >= BOT_RISK_DIP 行时也加深（0=关；凹坑是 6-3 最典型的不可逆坏形） */
let BOT_RISK_DIP = 0;
/* ---------- 搜索结构实验（2026-11-28）----------
   0 = 现有 4/4/3/3 DFS（默认，行为不变）
   1 = CC/MisaMino 式 beam：每层保留 W 条路线、每节点展开 K 个落点、可见行签名去重。
   目的不是"再调一个权重"，而是换掉"每层只按即时分留 4 条"的贪心剪枝。 */
let BOT_SEARCH_MODE = 0;
let BOT_BEAM_W = 16;        // 每层保留路线数
let BOT_BEAM_K = 5;         // 每个节点展开的落点数
let BOT_BEAM_DEPTH = 4;     // 搜几块
let BOT_BEAM_HOLD = 1;      // 根层是否加暂存支线
let BOT_BEAM_SIG = 1;       // 是否按盘面签名去重（置换表）
/* 井壁「凹坑」：紧贴井的那一列比它外侧的邻居低 → 6-3 里这一列**填不了**：
   竖 L/J 的脚会踩进井列（被井列保护挡住），I 又要留给四消；只能靠横向块在高度还齐时补。
   所以要在凹坑只有 1~2 行时就按住，不能等 3 行（iOnlyPen 90/行的阈值）才反应。 */
let BOT_WALL_DIP_W = 0, BOT_WALL_DIP_GAP = 0;
/* 井壁调度器（2026-11-28）：井壁相对外侧邻居出现 >= D 行凹坑的落点直接剔除（消 4 行豁免）。
   0=关，1=只在根层生效，2=所有搜索节点。比软权重更硬：软权重 W=150 在早段有效、尾段会逼出坏形状。 */
let BOT_WALL_SCHED = 0, BOT_WALL_SCHED_D = 2;
/* 6-3 窄的那一片（井在 6 → 右侧 7-9 只有 3 格）是整局最脆弱的地方：
   里面一旦有锯齿/洞，块就放不进去，BOT 只能一直堆另一侧 → 塔。
   单独给「窄片的内部起伏」和「窄片里的洞」加罚（默认 0，A/B 用）。 */
let BOT_SMALL_REGION_W = 0, BOT_SMALL_HOLE_W = 0;
let BOT_IONLY_W = 90;        // 预判 期间「只I 能填1 格宽竖缝」代价（每多 1 行深）——离线调参结
                            /* 22 90 试过（照 Cold Clear cavity:covered 10:1），真·固定序下反而更差：
                               90 0/6 干净跑完2 1/6（种3 57 掉到 200）。之前的"90 更好"是随机序列造成的假象*/
let BOT_IONLY_MIN_DIG = 3;   // 多深才算「只I 能填」：3 = J/L 能补的不算；2 = 2 行也
/* 顶部陡升罚分（学 Cold Clear top_half / top_quarter）：超过 BOT_TOP_FROM 行后按平方加速扣
   0 = 关。我们的 agg 是线性的，在1 vs 14 行」之间拉不开差距，实测崩盘都是从堆过 10 行开始*/
let BOT_TOP_W = 2;          // 顶部陡升权重（2026-11-27：配合 flex=1 时把 6 种子从 4/6 提到 5/6）
let BOT_TOP_FROM = 11;
/* 真正的「下一块前瞻」（AI-A 专属，见 botNextValue / botLookaheadAdjust）：
   落完当前块后，把真正的下一块在每个落点各模拟一次，取它最好的结果
   再多搜一—对这个落点之后的「再下一块」同样枚举一遍，取最好成绩
   价= score(下一块落 + W2 × score(再下一块的落点)，再加权进当前候选的分
   不再靠 格台= 苗头」去猜形状*/
/* 【实测结论，2026-11-26】根层前瞻在确定性测试里是净亏的
     4 个种子（depth 3G、固定序列）——不开前瞻 1/4 通过 0/4 0/4
   原因：深搜第 1 层本来就用同一botBoardScore 展开了下一块，这里再加一次等
   下一块的价~1.2 倍计权，把当下的判断压下去了
   所以默认关掉（0），实现保留、可随时 #la=0.5 打开再试*/
let BOT_LOOKAHEAD_W2 = 0;       // 前瞻价值的权重 = 关；0.5 = 开
let BOT_LOOKAHEAD_LAYERS = 2;   // 前瞻搜几层（1 = 只看下一块；2 = 再搜一层）
let BOT_LOOKAHEAD_BRANCH = 2;   // 第二层只对第一层的前几个落点展开（成本控制）
let BOT_LOOKAHEAD_TOPK = 5;     // 只给分数最高的这么多个候选算前瞻（两层很贵，别开太大
let BOT_LOOKAHEAD_MARGIN = 30;  // 只在这点分差以内的候选之间用前瞻重排（差太多就不翻案
let BOT_LOOKAHEAD_DEAD = 220;   // 下一块在这块地上一个落点都没有时，扣多少分
/* 只有 I 能干净填上的「深缝」：某列比左右两侧都 行（1 格宽、开口朝上）
   场上有多个这样的缝时，就得多I 才填得完 —防多井机制用它来数*/
function botIOnlySlots(board){
  const surf = botSurfaceRows(board);
  const h = [];
  for(let c=0;c<COLS;c++) h.push(TOT - surf[c]);
  /* 用户口径：**排除井列，左侧和右侧地形分别测**。
     井列相当于一堵墙：左右两侧各自成为独立地形，只在区域内比较邻居高度。
     某个区域只剩 1 列时（例如井在列 1 → 左侧只有列 0），那块只有竖 I 能填，
     直接算作 I-only。 */
  const out = [];
  const w = botWellCol;
  const regions = (w < 0) ? [[0, COLS - 1]]
                : (w === 0) ? [[1, COLS - 1]]
                : (w === COLS - 1) ? [[0, COLS - 2]]
                : [[0, w - 1], [w + 1, COLS - 1]];
  for(const [a, b] of regions){
    if(b < a) continue;
    if(b === a){ out.push(a); continue; }        // 单列区域：只有竖 I 能填
    for(let c = a; c <= b; c++){
      const sides = [];
      if(c > a) sides.push(h[c - 1] - h[c]);
      if(c < b) sides.push(h[c + 1] - h[c]);
      const depth = (sides.length === 1) ? sides[0] : Math.min(sides[0], sides[1]);
      if(depth >= 3) out.push(c);
    }
  }
  return out;
}
/* 井列与「I-only 槽」冲突时重选井列。
   背景（用户实测 种子 7 第 105 块）：左侧已经有一个 I-only 缝，此时只有 1 个 I；
   如果还保持 6-3 井，右侧还会再长出一个 I-only 缝 → 两个缝只有 1 个 I，必然崩。
   这时应该换井列（例如 7-2），让 I-only 缝只剩 1 个。
   返回 -1 表示不换。 */
function botWellConflictRepick(board, state){
  if(!BOT_WELL_REPICK || botWellCol < 0) return -1;
  const slots0 = botIOnlySlots(board);
  if(!slots0.length) return -1;                      // 没冲突
  const iAvail = ((state.cur && state.cur.type === "I") ? 1 : 0)
               + (state.hold === "I" ? 1 : 0)
               + ((state.next || []).filter(function(t){ return t === "I"; }).length);
  if(iAvail > slots0.length) return -1;              // I 够用，不必换
  const keep = botWellCol;
  let best = -1, bestN = slots0.length;
  /* 候选井列按现有优先级试（6-3 最优先，7-2 也在列） */
  const cands = [6, 3, 5, 4, 9, 0, 7, 2, 8, 1];
  for(const w of cands){
    if(w === keep) continue;
    botWellCol = w;
    const n = botIOnlySlots(board).length;
    if(n < bestN){ bestN = n; best = w; if(n === 0) break; }
  }
  botWellCol = keep;
  return best;
}
/* 井列之外有没有「只有 I 能填」的槽：有的话这一手就不该把 I 存起来，
   应该用 I 去填那个缝（用户实测：种子 4 第 170 块，左侧有 I-only 缝却把 I hold 了）。 */
function botNeedIColumnNow(board){
  try{ return botIOnlySlots(board).length > 0; }catch(e){ return false; }
}
/* ---------- 真正的「下一块前瞻」（AI-A---------
   以前这里是 格深的小台阶就当苗头、按半价罚」—那只是从形状本身猜，
   根本不知道下一块是什么。现在是真的把下一块枚举一遍：
   落完当前块之后，*真正的下一*（state.next[0]）在每个落点各模拟一次，
   用和当前这一手完全相同的评估函数（botSimulate botBoardScore）打分，
   取其中最高的那个分当作「这块地给下一块留下的上限」
   这个分数已经涵盖了新造的洞、I-only 竖缝、四消带里的洞、起伏、还能不能出块…
   比任何手写的形状规则都全面，也不需要猜 格台阶算不算苗头」
   当前候选的总分 = 这一手的+ BOT_LOOKAHEAD_W2 × 下一块的最好成绩*/
/* 「只I 能填1 格宽竖缝」总深度：判据botBoardScore 里的 iOnlyPen 完全一
   （某列比它可比的邻居都低  行，深度dig-1；井列既不参与自身判断也不参与邻居比较）*/
function botIOnlyDepthOf(board){
  const surf = botSurfaceRows(board);
  const h = new Array(COLS);
  for(let c=0;c<COLS;c++) h[c] = TOT - surf[c];
  let sum = 0;
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    const sides = [];
    if(c > 0 && c - 1 !== botWellCol) sides.push(h[c-1] - h[c]);
    if(c < COLS-1 && c + 1 !== botWellCol) sides.push(h[c+1] - h[c]);
    if(!sides.length) continue;
    const dig = (sides.length === 1) ? sides[0] : Math.min(sides[0], sides[1]);
    if(dig >= BOT_IONLY_MIN_DIG) sum += (dig - 1);
  }
  return sum;
}
/* 下一t 在这张场地上能拿到的最好结果（两层）：
     价= max over 落点 [ score(t 的落 + BOT_LOOKAHEAD_W2 × t2 在该落点之后的最好成]
   落点直接复用**深搜同一* botCandidates（同一套硬约束：不许造洞、不许普通消行
   井列保护、T 槽……），所以前瞻不会推荐一搜索里根本不允许"的落点
   第二层只对第一层的BOT_LOOKAHEAD_BRANCH 个落点展开（成本控制点）
   t2 为空 / BOT_LOOKAHEAD_LAYERS<2 时退化成一层
   返回 { val, rot, x, lv }；一个落点都没有 null（这块地把下一块憋死了）*/
function botNextValue(board, t, t2){
  if(!t) return null;
  const raw = botCandidates(board, t, t2, true, null);       // 1 层：和深搜同一套候
  if(!raw || !raw.length) return null;
  const list = raw.slice().sort(function(a,b){ return b.sim.score - a.sim.score; });
  const deep = (BOT_LOOKAHEAD_LAYERS >= 2 && t2) ? t2 : null;
  let best = null;
  for(let i=0;i<list.length;i++){
    if(deep && i >= BOT_LOOKAHEAD_BRANCH) break;      // 第二层只展开前几
    const p = list[i];
    let v = p.sim.score;
    let lv = 1;
    if(deep){
      const l2 = botCandidates(p.sim.grid, deep, null, true, null);
      let m = -1e9;
      if(l2) for(const q of l2) if(q.sim.score > m) m = q.sim.score;
      if(m > -1e9){ v += BOT_LOOKAHEAD_W2 * m; lv = 2; }
      else v -= BOT_LOOKAHEAD_DEAD;                   // 再下一块直接没地方
    }
    if(!best || v > best.val) best = { val: v, rot: p.rot, x: p.x, lv: lv };
  }
  return best;
}
/* 把前瞻价值加进候选分数：只算分数最高的 K 个（其余本来也选不中）
   而且只在K 个里「和最好那一手差 BOT_LOOKAHEAD_MARGIN」的那几个之间重排
   成本K × (34 + BRANCH × 34) botSimulate。AI-A 专属；没有井（不是冲四消的阶段）时整条不动*/
function botLookaheadAdjust(cands, t, t2){
  if(!botAOnly || BOT_LOOKAHEAD_W2 <= 0) return cands;
  if(!t || botWellCol < 0 || !cands || cands.length < 2) return cands;
  cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
  const K = Math.min(cands.length, BOT_LOOKAHEAD_TOPK);
  /* 只在「和当前最好那一手分数接近」的候选之间用前瞻重新排序
     30 分以上的落点，前瞻再好看也不该翻掉它（那是把当下让给未来，实测会更差）*/
  const topScore = cands[0].sim.score;
  let top = null;
  for(let i=0;i<K;i++){
    const c = cands[i];
    if(!c || !c.sim || !c.sim.grid) continue;
    if(c.sim.laVal !== undefined) continue;            // 同一批候选只算一
    if(i > 0 && c.sim.score < topScore - BOT_LOOKAHEAD_MARGIN) break;
    const nb = botNextValue(c.sim.grid, t, t2);
    if(!nb){
      c.sim.laVal = null;
      c.sim.score -= BOT_LOOKAHEAD_DEAD;               // 下一块在这块地上一个落点都没有
      continue;
    }
    c.sim.laVal = nb.val;
    c.sim.score += BOT_LOOKAHEAD_W2 * nb.val;
    if(!top || nb.val > top.val) top = { val: nb.val, rot: nb.rot, x: nb.x, lv: nb.lv };
  }
  if(!botLAInfo) botLAInfo = { gap0: 0, next: null, k: 0, best: null };
  botLAInfo.next = t;
  botLAInfo.k = K;
  botLAInfo.best = top;
  return cands;
}
/* ---------- 学习型评估（从用户对局里拟合出来的线性偏好）----------
   数据来源：用户在"四消对局里录225 块（`_debug/play-quad.json`），
   `_debug/fit.mjs` 学出 17 个特征的权重，与你实际选择top-1 一致率 **67.7%（验70%*
   权重已换算回原量纲（洞每-1.87、最高行每行 -0.26、碰井列 -2.98…）
   注意：这逐块偏好"，不是完整策—多块计划（搭 TSD 槽那种）它表达不了，
   所以默认权重是 0（关），用来和现有手写评估做 A/B*/
let BOT_LEARN_W = 300;          // 学习型评估的混合权重（默300 = 离线调参得到的最优；0 = 关）
let BOT_LEARN_CELLS = null;     // 当前这一手的格子（给"有没有碰井列"用），由 botSimulate 设置
const BOT_LEARN_RAW = {
  holes: -1.869, coverSum: -0.0408, bump: 0.011, bumpSq: 0.0055, rowTrans: -0.096,
  heightSum: -0.0246, maxH: -0.2585, cavity: 0.047, topHalf: -0.1385, lines: 0.3725,
  quadBand: -0.12, wellDepth: -0.075, touchedWell: -2.98, wellH: -0.059, lrGap: 0.0685,
  tslot3: 0.04, tslot2: -0.01
};
function botLearnScore(board, cleared, placedCells, hIn, holesIn, coverSumIn){
  /* hIn/holesIn/coverSumIn 由 botBoardScore 的第一趟扫描顺带提供（定义完全一致：
     h[c] = TOT - 该列第一个实心行；holes/coverSum 同那一趟的统计）。
     不传时（外部/测试调用）退回原来自扫一遍的实现。 */
  let h, holes = 0, coverSum = 0;
  if(hIn){
    h = hIn; holes = holesIn; coverSum = coverSumIn;
  }else{
    h = new Array(COLS);
    for(let c=0;c<COLS;c++){
      let seen = false, above = 0;
      for(let r=0;r<TOT;r++){
        if(board[r][c]){ if(!seen){ h[c] = TOT - r; seen = true; } above++; }
        else if(seen){ holes++; coverSum += above; }
      }
      if(!(c in h)) h[c] = 0;
    }
  }
  let bump = 0, bumpSq = 0;
  for(let c=1;c<COLS;c++){ const d = Math.abs(h[c]-h[c-1]); bump += d; bumpSq += d*d; }
  /* 行跳变（rowTrans）：最高实心行之上全是空行，每行恰好贡献 2 次跳变
     （prev 从 1 开始 → 第一格 0 跳一次；行尾 !prev 再跳一次），所以整段用公式跳过，
     只逐格扫有块的顶行往下 —— 与原 40 行逐格扫描逐位一致 */
  let topR = TOT;
  for(let c=0;c<COLS;c++){ const t0 = TOT - h[c]; if(t0 < topR) topR = t0; }
  let rowTrans = topR * 2;
  for(let r=topR;r<TOT;r++){
    const row = board[r];
    let prev = 1;
    for(let c=0;c<COLS;c++){ const v = row[c] ? 1 : 0; if(v !== prev) rowTrans++; prev = v; }
    if(!prev) rowTrans++;
  }
  let heightSum = 0, maxH = 0, topHalf = 0;
  for(let c=0;c<COLS;c++){ heightSum += h[c]; if(h[c] > maxH) maxH = h[c]; if(h[c] > 10) topHalf += h[c] - 10; }
  /* cavity：BUF 行以下、上方有块的空格；topR 之上全是空行不可能有 cavity → 从 max(BUF,topR) 起 */
  let cavity = 0;
  const cavFrom = topR > BUF ? topR : BUF;
  for(let r=cavFrom;r<TOT;r++){
    const row = board[r];
    for(let c=0;c<COLS;c++){
      if(row[c]) continue;
      const lg = c > 0 && row[c-1], rg = c < COLS-1 && row[c+1];
      if(lg && rg) cavity++;
    }
  }
  const wcol = botWellCol;
  let wellDepth = 0, wellBand = 0, wellH = 0, lrGap = 0, touchedWell = 0;
  if(wcol >= 0 && wcol < COLS){
    let wall = TOT;
    for(let k=0;k<COLS;k++) if(k !== wcol && h[k] < wall) wall = h[k];
    wellDepth = Math.max(0, wall - h[wcol]);
    wellH = h[wcol];
    /* floor = 井列从 BUF 起第一个实心行；没堆过 BUF 时就是 TOT - h[wcol]（O(1)），
       堆过 BUF 的高栈才走原 20 行循环（保持逐位一致） */
    let floor = TOT;
    if(h[wcol] > 0){
      const fr = TOT - h[wcol];
      if(fr >= BUF) floor = fr;
      else for(let r=BUF;r<TOT;r++){ if(board[r][wcol]){ floor = r; break; } }
    }
    if(floor - 4 >= BUF){
      let filled = 0, total = 0;
      for(let r=floor-4;r<floor;r++){
        const row = board[r];
        for(let k=0;k<COLS;k++){ if(k === wcol) continue; total++; if(row[k]) filled++; }
      }
      const ratio = total ? (filled / total) : 0;
      wellBand = ratio * ratio;
    }
    let lh = 0, rh = 0;
    for(let k=0;k<wcol;k++) if(h[k] > lh) lh = h[k];
    for(let k=wcol+1;k<COLS;k++) if(h[k] > rh) rh = h[k];
    lrGap = Math.abs(lh - rh);
    if(placedCells){
      /* 新版本从 botSimulate 直接传 0/1（碰没碰井列），不再为每手分配 cells 数组；
         传数组时保持旧行为 */
      if(typeof placedCells === "number") touchedWell = placedCells;
      else for(let i=0;i<placedCells.length;i++) if(placedCells[i][0] === wcol){ touchedWell = 1; break; }
    }
  }
  let tslot3 = 0, tslot2 = 0;
  for(let c=0;c<COLS;c++){
    const top = TOT - h[c];
    if(top < BUF+1 || top >= TOT) continue;
    /* solid(r,k) 的等价内联：k 越界或 r>=TOT 记 1，r<0 记 0（top>=BUF+1 保证 top-1>=0） */
    const rowA = board[top-1];
    const rowB = (top+1 < TOT) ? board[top+1] : null;
    let n3 = 0;
    if(c <= 0) n3++; else if(rowA[c-1]) n3++;
    if(c >= COLS-1) n3++; else if(rowA[c+1]) n3++;
    if(rowB === null) n3 += 2;
    else {
      if(c <= 0) n3++; else if(rowB[c-1]) n3++;
      if(c >= COLS-1) n3++; else if(rowB[c+1]) n3++;
    }
    if(n3 >= 3) tslot3++; else if(n3 === 2) tslot2++;
  }
  const R = BOT_LEARN_RAW;
  return R.holes*holes + R.coverSum*coverSum + R.bump*bump + R.bumpSq*bumpSq +
         R.rowTrans*rowTrans + R.heightSum*heightSum + R.maxH*maxH + R.cavity*cavity +
         R.topHalf*topHalf + R.lines*cleared + R.quadBand*wellBand + R.wellDepth*wellDepth +
         R.touchedWell*touchedWell + R.wellH*wellH + R.lrGap*lrGap + R.tslot3*tslot3 + R.tslot2*tslot2;
}
/* 某个候选井列的「四消就绪度」：井底往上那 4 行里，非井列格子填满的比例（0~1）
   多井时用它决定保哪一—位置够外只是次要条件，真正能兑现四消的那口才值得留*/
function botWellBandFill(board, col){
  let floor = TOT;
  for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  if(floor < 4) return 0;
  let filled = 0, total = 0;
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      total++;
      if(board[r][c]) filled++;
    }
  }
  return total ? (filled / total) : 0;
}
let BOT_ANTI_MULTI_WELL = 1;
/* [fix5/用户口径] I-Only 干旱策略：I-only 槽数 > 可用 I 数时先换井（含放弃井）；
   换井也降不下来就果断切 dig（放弃攒井，先整地/填缝）。0 = 旧行为。 */
let BOT_IONLY_DIG = 0;
/* [fix6/D] 根层「安全首手」：首手造洞、或首手打 1~3 行普通消行 → 该路径扣 BOT_ROOT_SAFE_PEN。
   只在根层生效；两分支都没有安全手时所有首手同罚（相对顺序不变）。 */
let BOT_ROOT_SAFE = 1;
/* ===== [BF2] Backfire 专用生存策略 =====
   目标：Backfire（自己打出的攻击变垃圾）下长期存活 + 保持一定火力。
   做法：不依赖 6-3 井，改为「低堆平板 + 普通消行降压 + 垃圾波挖掘 + 2 层前瞻」。
   只在 state.backfire 为真时生效；普通对局完全不受影响（默认开，但由 backfire 门控）。 */
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 41-flags-backfire-vs.js
   BF2/BF3/BF4/BFI/BFK 反噬与 VS 预设旗标块
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：2794-3299（共 506 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let BOT_BF_MODE = 1;
let BOT_BF_MAXH_HARD = 18;   // 落完超过这个高度直接判负分
let BOT_BF_TOP_SOFT = 6;     // 高度软目标：超过开始罚
let BOT_BF_HEIGHT_W = 40;    // 超过 TOP_SOFT 后每行罚
let BOT_BF_FILL9_W = 800;    // 这一手把某行填到「只差 1 格」的奖励（填行=更快消行）
let BOT_BF_FILL8_W = 250;    // 填到「差 2 格」的奖励
let BOT_BF_DIG_W = 1200;     // 清掉 1 行垃圾波
let BOT_BF_GAPFILL_W = 900;  // 开口垃圾波：填掉缺口列一格
let BOT_BF_COVER_W = 450;    // 被埋垃圾波：每削 1 行 cover
let BOT_BF_SINGLE_W = 600;   // 单消（0 攻击，最安全）
let BOT_BF_CLEAR_W = 600;    // 任何消行的降压奖励
let BOT_BF_QUAD_SAFE_H = 6;  // 只有在这个高度以下才允许四消（安全火力）
let BOT_BF_QUAD_PEN = 1500;  // 不安全高度四消的罚
let BOT_BF_HOLE_W = 1500;    // 新造洞的罚
let BOT_BF_2PLY = 1;         // 2 层前瞻
let BOT_BF_2PLY_W = 0.55;    // 二层分数折扣
/* ===== [BF3] 自适应 Backfire 策略（按局面开/关修法，避免固定合并的「救一批崩另一批」） =====
   三个相位每手规划时判定；只有 trap/creep/safe 相位会改变评分，其余局面与 BF2 逐块一致。
   BOT_BF3_ADAPT=0 -> 完全退回 BF2（用于回归校验）。 */
let BOT_BF3_ADAPT = 1;              // 总开关：0 = 与 BF2 基线逐块一致
let BOT_BF3_AFIX = 1;               // trap 相位：启用 A1/A2/A3/A4
/* 最优自适应配置（= e-r1：6 seeds 总存活 4039 > 基线 3119；宽门控 V1 只有 2287，见 e-report.md）：
   trap 改为「窄门控」——只有在「盘面真的危险」（maxH>=18）或「被埋波够深且堆还不算高」
   （cover>=6 且 maxH<=14）或「洞数很多」（>=14）时才启用 A1..A4；
   普通的 wave.cover>0 不算 emergency（实测它在 6 个种子的前 100 手命中 56~76%，宽门控会变成全时 A-fix）。 */
let BOT_BF3_TRAP_MAXH = 18;         // trap 判定：盘面最高列 >= 此值
let BOT_BF3_TRAP_HOLES = 14;        // trap 判定：全盘洞格数 >= 此值
let BOT_BF3_TRAP_WAVE = 1;          // trap 判定：底部被埋垃圾波 cover>0
let BOT_BF3_TRAP_COVER = 6;         // trap 判定：被埋波触发要求 cover >= 此值（0 = 任意 cover>0）
let BOT_BF3_TRAP_WAVE_MAXH = 14;    // trap 判定：被埋波触发只在这些盘面高度以下（99 = 不限）
let BOT_BF3_A1 = 1;                 // trap 内分项开关：A1 自伤攻击风险
let BOT_BF3_A2 = 1;                 // A2 四消看消前行高
let BOT_BF3_A3 = 1;                 // A3 高压自救 + 超高额外罚
let BOT_BF3_A4 = 1;                 // A4 被埋波剥 cover / 禁加高缺口列
let BOT_BF3_CREEP = 1;              // creep 相位：临时采用 bf-b 的陡高度权重
let BOT_BF3_CREEP_MAXH = 8;         // creep 判定：盘面最高列 >= 此值
let BOT_BF3_CREEP_GARB = 4;         // creep 判定：盘上未清垃圾行（含 G 的行）>= 此值
let BOT_BF3_CREEP_TOPSOFT = 8;      // creep 相位 TOP_SOFT（bf-b V13）
let BOT_BF3_CREEP_HEIGHT_W = 120;   // creep 相位 HEIGHT_W（bf-b V13）
let BOT_BF3_CREEP_FILL9_W = 900;    // creep 相位 FILL9_W（bf-b V13）
let BOT_BF3_SAFEFIRE = 0;           // safe 相位：低堆无波时四消小奖励（bf-d 证明火力奖励多半无效，默认关）
let BOT_BF3_SAFEFIRE_W = 300;       // safe 相位四消奖励
let BOT_BF3_SAFE_MAXH = 4;          // safe 判定：盘面最高列 <= 此值
let BOT_BF3_LOG = 0;                // 诊断：1 = 每 100 手打印相位累计；2 = 每手打印相位（stderr）
/* bf-a 的 A1/A3/A4 参数（沿用其调参值，只在 trap 相位生效） */
let BOT_BF_ATK_RISK_W = 700;        // [A1] 每行自伤攻击 x 超出安全高度的风险
let BOT_BF_RESCUE_W = 1500;         // [A3] 高压自救：每消 1 行 x 超高行数的额外奖励
let BOT_BF_HIHEIGHT_W = 300;        // [A3] preH>9 后每行额外高度罚
let BOT_BF_BURIED_COVER_W = 2500;   // [A4] 被埋波每剥 1 层 cover 奖励
let BOT_BF_BURY_PEN = 8000;         // [A4] 把被埋波缺口列继续加高的罚
/* ===== [BF4] 堆叠优化：相位滞回 + cover 分带（详见 f-report.md） =====
   两项都可单独关；都关（或 BOT_BF3_ADAPT=0）时与 e-planner 逐块一致。 */
let BOT_BF4_HYST = 0;                 // 1 = trap/creep 加滞回；f-report 实测严格滞回有害(2305/1869)，最终默认关
let BOT_BF4_TRAP_EXIT_N = 4;          // trap 退出：连续 N 块满足恢复条件
let BOT_BF4_TRAP_EXIT_MAXH = 12;      // trap 恢复条件：maxH <= 此值
let BOT_BF4_TRAP_EXIT_HOLES = 6;      // trap 恢复条件：全盘洞格 <= 此值
let BOT_BF4_CREEP_EXIT_N = 3;         // creep 退出：连续 N 块满足恢复条件
let BOT_BF4_CREEP_EXIT_MAXH = 7;      // creep 恢复条件：maxH <= 此值
let BOT_BF4_CREEP_EXIT_GARB = 2;      // creep 恢复条件：盘上含 G 的垃圾行 <= 此值
let BOT_BF4_BANDS = 1;                // 1 = cover 分带（高 cover 用更激进的 A3/A4 权重）
let BOT_BF4_HI_COVER = 9;             // [BFI] 最优：cover>=9 才启用激进分带（f=8；hc9 实测 4268->4914）
let BOT_BF4_HI_BURIED_W = 4000;       // cover>=HI：A4 每剥 1 层 cover 奖励
let BOT_BF4_HI_BURY_PEN = 12000;      // cover>=HI：A4 把缺口列继续加高的罚
let BOT_BF4_HI_RESCUE_W = 2000;       // cover>=HI：A3 高压自救每消 1 行 x 超高行数奖励
let BOT_BF4_HI_HIHEIGHT_W = 450;      // cover>=HI：A3 preH>9 后每行额外高度罚
let BOT_BF4_LOG = 0;                  // 诊断：1 = 每 100 次规划打印相位/滞回统计（stderr）
/* 滞回状态（botBF4EvalPhase 按「块」推进） */
let botBF4LastPieces = -1;            // 上次规划时的 pieces（重复规划同一块不重复计数）
let botBF4TrapHold = false, botBF4CreepHold = false;
let botBF4TrapExitStreak = 0, botBF4CreepExitStreak = 0;
let botBF4TrapPlans = 0, botBF4CreepPlans = 0, botBF4HiCoverPlans = 0;
let botBF4EnterTrap = 0, botBF4EnterCreep = 0;
/* 本手生效的 A3/A4 权重（botBFScore2 读取；每手先回落基线，再由 cover 分带覆盖） */
let botBF4BuriedCoverW = 2500, botBF4BuryPen = 8000, botBF4RescueW = 1500, botBF4HiHeightW = 300;
/* ===== [BFI] i 版：分带触发加码 + 强度分级 + 相位组合（详见 i-report.md） =====
   新旋钮全默认关时与 f-planner 逐块一致；BOT_BFI_BANDS=1 才启用三档 ladder。 */
let BOT_BFI_BANDS = 1;              // [默认=最优] 1 = 启用 i 版三档分带（0 = 完全沿用 f 的单档行为）
let BOT_BFI_REQ = 0;                // 1 = tier>=2 还要「局面真的危险」才保留
let BOT_BFI_REQ_HOLES = 10;         // 危险条件：全盘洞格 >= 此值
let BOT_BFI_REQ_MAXH = 12;          // 危险条件：maxH >= 此值
let BOT_BFI_REQ_TAKEN = 0;          // 危险条件：累计垃圾行 >= 此值（0 = 关）
let BOT_BFI_REQ_PIECES = 0;         // 危险条件：pieces >= 此值（0 = 关）
let BOT_BFI_REQ_DEMOTE = 0;         // 不满足危险条件时降到的档位（0=基座,1=中档）
let BOT_BFI_A3_REQ = 0;             // 1 = A3 单独加码（不满足危险条件时 A3 回落基座）
let BOT_BFI_A4_REQ = 0;             // 1 = A4 单独加码（不满足危险条件时 A4 回落基座）
let BOT_BFI_MID_COVER = 8;          // [默认=最优] 中档 cover 下界（=8：cover==8 用中档，>=HI_COVER 用激进档）
let BOT_BFI_MID_BURIED_W = 4000;    // [默认=最优] 中档：A4 剥 cover 奖励（=激进值：cover==8 就激进剥）
let BOT_BFI_MID_BURY_PEN = 12000;   // [默认=最优] 中档：A4 加高缺口列罚（=激进值）
let BOT_BFI_MID_RESCUE_W = 1500;    // [默认=最优] 中档：A3 自救奖励（=BF3 基座，不激进）
let BOT_BFI_MID_HIHEIGHT_W = 300;   // [默认=最优] 中档：A3 超高高度罚（=BF3 基座，不激进）
let BOT_BFI_ULTRA_COVER = 0;        // 0 = 关；>0 = cover>=此值进第三档
let BOT_BFI_ULTRA_BURIED_W = 6000;  // 第三档权重
let BOT_BFI_ULTRA_BURY_PEN = 16000;
let BOT_BFI_ULTRA_RESCUE_W = 3000;
let BOT_BFI_ULTRA_HIHEIGHT_W = 600;
let BOT_BFI_PHASE = 0;              // 0=关 1=trap 早期封顶 2=低累计垃圾封顶
let BOT_BFI_EARLY_PIECES = 60;      // 相位 1：pieces < 此值 = 早期
let BOT_BFI_EARLY_CAP = 2;          // 相位 1：早期最高档位（0=基座,1=中,2=高,3=超）
let BOT_BFI_TAKEN_MIN = 10;         // 相位 2：累计垃圾 < 此值 = 前期
let BOT_BFI_TAKEN_CAP = 2;          // 相位 2：前期最高档位
let BOT_BFI_TAKEN_FLOOR = 0;        // >0 = 累计垃圾 >= 此值把档位抬到 >= TAKEN_FLOOR_TIER
let BOT_BFI_TAKEN_FLOOR_TIER = 2;
let BOT_BFI_LOG = 0;                // 1 = 每 100 手打印档位计数
let botBFITaken = 0;                // 累计吃垃圾行（近似 taken，仅门控用）
let botBFILastGarb = 0;
let botBFITierPlans = [0, 0, 0, 0]; // 各档命中手数（诊断）
let botBFILastTier = 0;

/* ===== [BFK] k 版：Backfire 专用规划器的 hold（换牌）支持 =====
   背景（审计）：BOT_BF_MODE=1 走 botBackfirePlan2 时只枚举「当前块」落点，从不考虑换牌，
   Backfire 对局里 BOT 的 hold 使用次数 = 0（普通模式约 35%）。
   做法：当 state.canHold && state.cur 时，取 held = state.hold || state.next[0]（== 执行层
   lab-sim doHold→spawn 出的新块），用 botReachSet(board,{held,rot:0,x:(O?4:3),y:BUF}) 枚举
   held 的全部可达落点，用同一套 botBFLightPlace + botBFScore2 打分（2 层前瞻用换牌后的下一块：
   state.hold ? next[0] : next[1]），与直接落的 best 比较；换牌分必须 > 直接 best + MARGIN 才选换牌，
   返回 ["hold"].concat(path, ["hard"])（执行层先 hold 再按 path 走，path 从 held 的生成位出发）。
   本段所有代码只在 botBackfirePlan2（state.backfire 门控）内触发；BOT_BFK_HOLD=0 时
   评分算术与基线（i-planner / BF4b）逐块一致。 */
let BOT_BFK_HOLD = 1;            // 1 = 专用规划器枚举「换牌打」支线（0 = 基线行为，用于回归）
let BOT_BFJ_HOLD_MARGIN = 0;     // 换牌打得分需超过直接落 best 分的 margin（点数；本轮 A/B 0/200/500）
let BOT_BFK_HH_PEN = 0;          // 高堆相位「新造洞」每格额外罚（0 = 关；洞审计：高堆 15-19 是自造洞重灾区）
let BOT_BFK_HH_MIN = 15;         // 高堆相位判定：落子后 maxH >= 此值
let BOT_BFK_LOG = 0;             // 诊断：1 = 每 100 次专用规划打印 hold 支线计数（stderr）
/* ===== [VS] 对战模式复用 Backfire 专用规划器（仅 vs-planner.js 内置，src 默认不启用）=====
   背景：纯外部压力（无 backfire）下 BF5 的 backfire 路径被 state.backfire 门控挡住，
   对战模式仍在用旧通用规划器（v-report：rate:8 纯外部 131.8 块 vs backfire+外部 459 块）。
   本段让 state.vs（且非 backfire）时走 botVsPlan：复用 botBackfirePlan2 的 hold 支线 +
   自适应相位（trap/creep/cover 分带）+ 垃圾波挖掘，并针对对战修正：
   - 对战攻击不回收成自家垃圾：关 A1 自伤风险、高堆四消不再按自伤罚（BOT_VS_NOA1/BOT_VS_QUAD_PEN）；
   - 外部垃圾波是真实威胁：强化挖波/剥 cover，并额外压低堆高（BOT_VS_*）。
   BOT_VS_MODE=0 或非 vs/backfire 时：botVsPlan 不触发、botBFScore2(…,vs) 的 vs 分支全不走，
   与 src 规划器逐块一致（vs 参数只由 botVsPlan 内部传入）。 */
let BOT_VS_MODE = 1;              // 总开关：1 = 对战（state.vs 且非 backfire）走 botVsPlan
let BOT_VS_NOA1 = 1;              // 1 = 关掉 A1 自伤攻击风险 + 高堆四消自伤罚（对战攻击不回收）
let BOT_VS_QUAD_PEN = 0;          // vs 下高堆四消罚（src 为 BOT_BF_QUAD_PEN=1500；对战默认 0）
let BOT_VS_DIG_W = 1600;          // 清掉 1 行垃圾波（src 1200）
let BOT_VS_COVER_W = 700;         // 被埋波每削 1 层 cover（src 450）
let BOT_VS_GAPFILL_W = 1100;      // 开口垃圾波填缺口列（src 900）
let BOT_VS_HI_H = 8;              // 堆高软上限：高于此值额外罚（对战外部垃圾抬升是主要死因）
let BOT_VS_HI_W = 80;             // 额外高度罚 / 行
let BOT_VS_A3 = 1;                // 1 = 高压自救始终生效（不只在 trap 相位）
let BOT_VS_RESCUE_H = 10;         // 自救触发：落子前 maxH >= 此值
let BOT_VS_RESCUE_W = 1500;       // 自救：每消 1 行 x 超高行数
let BOT_VS_A4 = 1;                // 1 = 被埋波剥 cover / 禁加高缺口列始终生效（不只在 trap 相位）
let BOT_VS_BURIED_COVER_W = 2600; // vs 无分带时的剥 cover 奖励（src A4 基座 2500）
let BOT_VS_BURY_PEN = 9000;       // vs 无分带时加高被埋波缺口列的罚（src A4 基座 8000）
let BOT_VS_LOG = 0;               // 诊断：1 = 每 100 次 vs 规划打印一行
let botBFVsPlans = 0;             // 诊断：botVsPlan 调用次数
let botBFVsHoldPlans = 0;         // 诊断：vs 路径 hold 支线命中次数
let botBFVsLogTick = function(){
  if(!BOT_VS_MODE || !BOT_VS_LOG) return;
  if(botBFVsPlans % 100 !== 0) return;
  try{ console.log("[VS] plans=" + botBFVsPlans + " hold=" + botBFVsHoldPlans); }catch(e){}
};
/* ===== [VS] 开关段结束 ===== */
let botBFKPlans = 0, botBFKHoldEligible = 0, botBFKHoldPlans = 0;
function botBFKLogTick(){
  if(!BOT_BFK_LOG) return;
  if(botBFKPlans % 100 !== 0) return;
  try{ console.log("[BFK] plans=" + botBFKPlans + " eligible=" + botBFKHoldEligible + " hold=" + botBFKHoldPlans); }catch(e){}
}
/* 相位状态（botBF3SetPhase 每手设置一次；botBFScore2/ botBFFillGain 读取） */
let botBF3Trap = false, botBF3Creep = false, botBF3Safe = false;
let botBF3TopSoft = 6, botBF3HeightW = 40, botBF3Fill9W = 800;
let botBF3Plans = 0, botBF3TrapPlans = 0, botBF3CreepPlans = 0, botBF3SafePlans = 0;
let botBF3ByH = 0, botBF3ByHoles = 0, botBF3ByWave = 0;   // trap 各触发条件命中次数（诊断）
let botBFOn = false;
let BOT_ROOT_SAFE_PEN = 1000000;
let botIOnlyDrought = false;   // 本次规划是否触发「I-only 干旱且换井无效」→ 本手进 dig
let botGoalIOnly = false;      // 当前 dig 目标是为了解决 I-only 干旱（退出条件不同）    // 防多井：多口井且 I 不够时，只保最外侧那口
/* 不许新造出"意外（除井列外、比可比邻居 的列）
   这比"相邻高度 就罚精确：井列本身不算，只看意外多出来的那口*/
let BOT_NO_NEW_WELL = 0;
let BOT_ABANDON_W = 20;         // 被放弃的井列：每填进（或盖住）一格给多少
let BOT_DIG_FILL_W = 10;    // 洞上方只1~2 行时，补掉「压住洞那行」空格每格奖励多少分
let BOT_I_EDGE_W = 0;       // 挖洞期（没井）手上是 I 的「越靠边越好」权重（默认关：实测没必要）
let BOT_QUADMODE_HOLE_W = 30; // 「只打四消」阶段（带内无洞）时，全场任何洞每格再扣多少
let BOT_BAND_HOLE_W = 20;   // 四消带（井底往4 行）里出现洞：每格扣多少 —这一发四消直接废了（离线调参结果
                            /* 试过 90/110/140/180，在"真·固定序下与 40 逐块完全一致（6 个种子）保持 40
                               之前"140 更好"是随机序列造成的假象*/
let BOT_NO_ORD_MAXH = 8;   // 「不许普通消行」只在堆这个值时生效；更高就允许自救（离线调参结果）
let BOT_NO_ORD_W = 0;       // 普通消行（1~3 行）惩罚：0 = 放开，允许打 Combo；四消仍优先
let BOT_NO_ORD_HARD = 0;    // 0 = 不再硬禁普通消行
/* [fix3/diag A] 换牌支线里「I 要留给四消」的硬禁（IswapBlockedB）只在「直接落这一块还有干净落点」时生效。
   旧行为：只要井没就绪（iPot<1）就禁止换 I → 直接落全造洞时无路可走（14 个失败种子里 12 个是这条）。
   0 = 旧行为，1 = 修好后行为。 */
let BOT_ISWAP_GUARD = 1;
/* [fix3/diag B] 普通消行硬禁是否不受 stackHeight 上限限制。旧行为：stackHeight > BOT_NO_ORD_MAXH 时
   整段禁令跳过 → 高位时主动打普通单消。1 = 始终先剔除 1~3 行消、只有剔完没候选才回退。 */
let BOT_NO_ORD_ALLH = 1;
/* [fix3/diag C] 根层「直接落有干净候选时，hold 支线第一手也不许造洞」。0 = 旧行为。 */
let BOT_HOLD_CLEAN_ROOT = 0;    // 0 = 不再在序列根层剔除普通消行（放开 Combo）
let BOT_UNFILLABLE_W = 12; // 「Next 窗口里没有块型能填」的洞：每格扣多少（I 不算，井列不算）
let BOT_NARROW_HOLE_W = 0;  // 1 格的洞（只有 I/J/L 竖着能填）每格额外罚多少
let BOT_FLEX_ONLY_SZO = 0; // 1 = 只统S/Z/O（已改为下面的新口径
let BOT_FLEX_NO_I = 1;     // 1 = 统计时排I（I 能放任意列、且填井必用一个，计入会虚高）
let BOT_FLEX_SZO_X2 = 0;   // 1 = S/Z/O 权重 ×2（这三种更难放），保J/L/T ×1这三种更难放
let BOT_FLEX_W = 1;         // 「可用块型数」权重：>=0 同时会启用硬过滤（下一步要放的那块必须有干净落点）。
                            // 2026-11-27 A/B：0 → 4/6 干净；1 = 5/6（6 种子×200 块），1.5 起种子 4 崩、2 崩种子 1；
                            // 硬过滤单独开（0.05）与 0 完全一致 → 起作用的其实是这个软权重。
/* 硬过滤：Next 窗口里的块（I 外）必须都还有地方放，否则这个落点直接不选（用户的两段式第一段） */
let BOT_FLEX_HARD = 1;
/* [fix4] 硬过滤的取舍：0 = 旧行为（两者都满足优先，再退其一）；
   1 = 用户口径：普通分支「至少满足其一」即可，只有**同类分支**（Next[0] 与 Hold 同型 /
       Next[0] 与当前块同型，两块会抢同一批位置）才「两者都满足优先」。 */
let BOT_FLEX_EITHER_FIRST = 0;
                            // 度量的是「干净落点的个数总和」（botFlexCount），不是没有
let BOT_FLEX_BINARY = true; // false = 干净落点「个数」版（SZO 口径下实测攻击最高：244 / 49 四消
let BOT_FLEX_POW = 2;       // 对块型数取幂1 会放大不同场地之间的差距
let BOT_FLEX_SKIP_WELL = true; // 计算可用块型数时是否排除「落在井列」的落点
/* I 块的去向权重：井1 格宽的，只有 I 能一次补4 行；7-bag 7 块才 1 I
   这三项决定「I 该不该留给井」，调大更像人（更守井），调小更愿意I 去补行*/
let BOT_I_WELL_W = 60;      // 井口  且整块落在井奖励（下一手就是四消）
/* I 落进井列时，必须能消 4 行；否则剔掉这个候选（实测种子 42 第 115 块白扔一个 I） */
let BOT_I_WELL_QUAD_ONLY = 1;
let BOT_I_WASTE_W = 45;     // 有井却把 I 落在别处 处罚（等于这一袋的 I 白扔
let BOT_I_EARLY_W = 25;     // 井口只有 2~3 行就I 塞进小罚（没消行，还占掉井）
let BOT_I_POT_W = 30;       // 「预I 四消」：井列补一I 能消的行0~1) × 这个权重
/* I 的「保留」规则：井口已经快铺好了（四消就绪度 > 阈值）却把 I 打到井外
   等于白丢一次四—用户指出的正是这条
   实测 种子）这*是倒退*：种4 70 42、种6 200 184
   原因：一刀切的罚金只会扭曲落点，没法表把这I 存起。默认关，留作实验
   正确做法应该是显式的 hold 决策（井0% hold 空着时才I）*/
let BOT_I_RESERVE = 1;
let BOT_I_RESERVE_W = 120;
let BOT_I_RESERVE_MIN = 0.25;
/* 井太宽（不是 1 格）时每1 格扣多少 格宽的缺= 四消带永远铺不满
   实测默认 0（关）：80 时开局全崩（所有种子第 4 块就崩、普通消3~7 次）
   因为开局平地阶段这个罚分把所填平"的落点一起罚掉了。留作实验*/
/* 「预T 槽」的距离权重：还有几块到 T，就越发值钱去留槽（0 = 手上就是 T，不额外加权）
   tsPot 本身是「T 现在放进去能拿多少攻击」，乘上这个权重就等于「提前几块把槽搭好」*/
let BOT_TS_PRED_W = 8;
/* AI-A 是否计算「T 槽潜力」：纯四消打法和 T 槽是互斥的（T 槽要故意留凹口，而四消带要求平）
   关掉能省掉评估里最贵的一项，且对 AI-A 的选择影响很小 —开关化，方A/B*/
let BOT_TS_POT_A = 1;
/* AI-A 是否保留整套 T-Spin 机制（tsPot / 造洞豁免 / 根层 TSD 优先搜索）
   纯四消和 T 槽互斥：T 槽要故意留凹口，而四消带要求平整。实测关掉以
   每节86µs 60µs，且 6 个种子的结果没有变差（见 docs/STATUS.md）*/
let BOT_TS_A = 1;
/* AI-A 纯四消：井列只允许被「四消」占用（详见 botSimulate 里同名判断）*/
let BOT_WELL_HARD = 1;
/* TSD 槽特征（AI-A）：表面凹口按 / 3 角」给分，引导 BOT 在正常堆叠里自然长出 T 槽
   0 = 关。CC 的等价项tslot[4] = [8,148,192,407]*/
let BOT_TSD_A = 0;         // 表面 T 槽特征（默认关：执行botTSpinOptions 目前找不到任TSD，见 STATUS
let BOT_TSD_W = 40;
/* 根层「有 T-Spin 路线就先打」的最低攻击门槛 = 只认 TSD/TST（四消级别）
   1~2 = T-Spin 单消也接受（用来验证这条管线通不通，不属于纯四消目标）*/
let BOT_TS_MIN_ATK = 4;
/* T-Spin 最少消几行才允许执行：1 = 允许 T-Spin Single/Mini（容易在井列/洞上方造洞），
   2 = 只认 T-Spin Double/Triple（默认，用户要求：单消做完会堵洞，收益只有 1~2 攻击）。
   botTSpinOptions 里所有候选统一过滤，避免通过序列搜索/portfolio 等路径漏掉 TSS。 */
let BOT_TS_SINGLE_CLEAN = 1;   // 1 = 允许“不堵洞”的 TSS/Mini（不新造洞、不占井）；0 = 只做 TSD/TST+
/* TSS/Mini 的额外优先级扣分（同一局面有 TSD 时优先 TSD；0 = 不额外扣） */
let BOT_TS_SINGLE_PEN = 30;
/* 只认「踢墙进入」的 T-Spin：没有屋檐、纯硬降就能到的位置一律不算（见 botTSpinIsKickIn）。
   默认 0：常规 T-Spin 里也有"落点就是自然位置"的合法情况。 */
/* 「原地转」（没踢墙）最多能消几行。用户的规则：原地转最多 T-Spin Single / Mini 单消；
   要吃 2~3 行必须是踢墙进入（有屋檐、且位置比纯硬降更低）。 */
/* 诊断开关：T 到手却没T-Spin 时在控制台打印原因（#tslog=1*/
/* 井列保护：单列井期间 T 不许碰井列
   BOT_TS_WELL_OK=1 时「吃 2 行以上的 TSD/TST」例外放行（TSD stem 孔天然落在井列上
   用户给的盘面就是这种）。⚠ 实测默认 0：开启后六种子整体变差（200/200/200/123 138/181/113/48），
   说明"为了TSD 去动井列"在整体上得不偿失，留作实验*/
let BOT_TS_WELL_OK = 1;
/* T 槽形状分（MisaMino 口径）：每出现一个 T1 / T2 / 单侧屋檐的坑给多少分。
   0 = 关。这三个分值决定「主动搭槽」的力度。
   ⚠ 实测默认关：开着时普通消行从 11 涨到 25~29，权重还没标定好。 */
let BOT_TS_SHAPE_W = 0;
let BOT_TS_SHAPE_T1 = 15;
let BOT_TS_SHAPE_T2 = 35;
let BOT_TS_SHAPE_PIT = 50;
/* 通用 T-Spin 路线 BFS：任意交错"旋转(带踢墙) / 左右 / 下落"，覆盖 DT 炮那种
   「踢两次墙 → 再软降 → 再旋进槽」的走法。
   2026-11-27：默认改为 1（审计：+BFS 后 28 条真实 T-Spin 命中 27/28 = 全部 TSD/TST；
   关闭时 DT 炮型 #161 找不到。BFS 只在「手上是 T 且便宜枚举没找到」时才跑，成本可控）。 */
let BOT_TS_BFS = 1;
/* 序列搜索里「换出 hold 里的 T、枚举 T-Spin 落点」这条支线：默认关（见调用点注释）。
   根层 T 分支（botFindTSpinPlanAtLeast）不受这个开关影响。 */
let BOT_TS_HOLD_SEARCH = 0;
/* 只保留「原位能旋」的 T-Spin：踢墙型 / DT炮 / 两段旋转全部关掉。
   2026-11-27：默认改为 0（审计根因 R1：INPLACE_ONLY=1 时 28 条真实 TSD/TST 命中 0/28、
   根层执行 spin 0/28 —— 用户说的「有现成 T-Spin 槽却转不进去」全是它。
   打开踢墙型后必须配合 botPlanSpinOK 守卫，防止「转了但引擎不判 spin」的假计划）。 */
let BOT_TS_INPLACE_ONLY = 0;
/* 搜索里是否还枚举 T-Spin 路线（默认关：改成"形状打分 + 通用落点枚举"） */
let BOT_TS_SEARCH_ROUTE = 0;
/* 「转完必须贴地」：踢墙后如果还能再往下掉一格，硬降会把 rotate 标记清成 drop，
   落地就不算 T-Spin 了。用户确认这条是引擎的真实规则。 */
let BOT_TS_REST_ONLY = 1;
/* 诊断开关：T 到手却没打 T-Spin 时在控制台打印原因（#tslog=1） */
let BOT_TS_LOG = 0;
let botPlanDbgN = 0;
let botHoldWhy = "";   /* 最近一次返回 ["hold"] 的分支来源（诊断用） */            // 诊断：前 8 次规划无条件记录（看 Worker 里到底收到了什么状态）
let botTDist = 99;              // 下一块 T 还有几块到（99 = 窗口里没有 T）
/* 「反推 T 槽」的落点权重：T 在几块内到达时，往槽的缺口上补格子加分、占掉 T 的 4 格扣分 */
let BOT_TS_PREP_W = 0;      // 「主动搭 T 槽」的落点权重：默认关。用户结论：不主动搭槽，
                            // 只在「T 本来就会消行」的场面上看有没有能转进去的打法（挖掘时自然削出来的槽也算）
let BOT_TS_PREP_PEN = 25;
/* ---------- TSD 搭槽状态机（2026-11-28，用户口径：稳定 T-Spin 也可以）----------
   思路：T 在 BOT_TSD_PLAN_WIN 块内到达、场上干净且不高时，进入 goal="tsd"：
     · 用 botTSlotTargetPick 选出目标（单侧屋檐 + 3 格横杆位 + stem），锁定 2~3 块；
     · 落点按 target.needSet 加分、keepSet 扣分，并在候选层禁止占用 keepSet；
     · T 到手后由根层 T-Spin 分支执行；超时/地形变差就退出回 well。
   开关默认 0，A/B 用；需要同时把 BOT_TS_MIN_ATK 设 4（只认 TSD/TST）。 */
let BOT_TSD_PLAN = 0;
let BOT_TSD_PLAN_WIN = 2;
let BOT_TSD_PLAN_NEED = 4;
let BOT_TSD_PLAN_W = 40;
let BOT_TSD_PLAN_PEN = 25;
let BOT_TSD_PLAN_MAXH = 12;
let BOT_TSD_PLAN_TMO = 4;
let BOT_TSD_PLAN_HARD = 1;   // 1 = 候选层硬禁止占用 keepSet；0 = 只靠软扣分（更温和）
let botTSDActive = false;
let botTSDTarget = null;
let botTSDStartPieces = -1;
let botTSlotTarget = null;  // { col, gapRow, barRow, need, needSet, keepSet }：这一轮要搭的 T 
/* 「T HOLD、让下一块先落」把 TSD 槽补好（O-T-S 场景）：见面即成立才 hold，避免空*/
let BOT_TSD_HOLD = true;
/* 「I HOLD、让后面一两块把井补齐，再I 四消」——用户提I-J-S 场景（预判消4*/
let BOT_I_HOLD = false;
/* 反向取 I：井没就绪、Hold 里压着 I、场上有「只有 I 能填」的缝时，把 I 换出来用掉。
   不开的话 I 会一直压在 Hold 里，坏块越堆越多（用户实测种子 29 第 27 块就崩）。 */
let BOT_I_GET_OUT = 0;
/* 井列与 I-only 槽冲突时重选井列（例如 6-3 → 7-2，让 I-only 缝只剩一个） */
let BOT_WELL_REPICK = 0;   /* 旧的临时补丁：选井已由 botWellColPick 统一处理 */
let botIKeep = false;       // 本次规划是否「把 I 存起来留给井
/* Backfire（测试台）：打开时「这一手自己打出的攻击」会变成下一块的垃圾。
   页面用 state.backfire 告诉规划器；BOT_BACKFIRE 是总开关。
   ⚠ 实测（seed 1，40 秒，backfire 一局）：这个建模一开，AI 会算出来「每发四消都给自己留
   一条 4 格深的垃圾缝」，于是**干脆不清行**（0 行 vs 关闭时 12 行 / 3 四消）——对它自己
   更不利（不打攻击）。所以默认 **0（关）**，要 A/B 用 `#bfmodel=1` 打开。 */
let BOT_BACKFIRE = 0;
let BOT_PORTFOLIO = 1;       // 综合预设总开关（state.portfolio 门控）
let botBackfireOn = false;
/* 观测计数（以前写在 window.__xxx 上 —— Worker 里 window=self，页面永远读到 0；现在走 wx 回传） */
let botFlexHits = 0, botFlexHits2 = 0, botNewWellBlocked = 0;
/* 「下一块直接可用的落点」：序列搜索本来就要往后看好几块，这里把最优分支第 2 块的落点
   （以及它被选中时那一格的场地签名 / hold / next[0]）留下来。页面在下一块出生时如果
   发现盘面/块/暂存/Next 全部没变，就直接把它换成动作（O(1)，不用再等 Worker 规划）。
   相关：botSequencePlan（写入）、botPlanCached（消费）、script-5 的预规划命中逻辑。 */
/* 预规划缓存（「下一块落点」）总开关。默认 **0（关）**：
   2026-11-27 实测（seed 1、单人 120 秒、深度 4+300ms）：开 = 361 块 / 28 四消 / **10 次普通消行 / 1 洞**；
   关 = 339 块 / 33 四消 / 0 普通消行 / 0 洞。缓存命中的是「单步 botCandidates 的最好落点」，
   没有经过整段搜索（序列/深搜、NO_ORD_HARD 等计划级过滤），所以快 6% 但质量明显掉一档。
   要用 `#pref=1`（探针）或把它改成 1 再试。 */
let BOT_PREFETCH = 0;
let botCachedPlace = null;
/* 和引擎的 botBoardSigOf 同一格式：规划器模拟出来的 grid 里格子是类型字符串，引擎棋盘里是对象 */
function botPlaceSig(b){
  try{
    return b.map(function(r){
      return r.map(function(c){ if(!c) return "."; return (typeof c === "object") ? (c.t || ".") : String(c); }).join("");
    }).join("");
  }catch(e){ return ""; }
}
let botSecondIAvail = false; // 同时2 I 可用（暂下一块是 I）时才允许拿一个去补地                               // 实测：只开块型数时，排除井列让「有/没有」版0.331 升到 0.3526%）；
                                // 但在「台个数版」这个默认组合里，排除井列反而从 0.432 掉到 0.387（−10%）
                                // 所以默认不排除；想复现那组就把它设 true
let BOT_FLEX_CAP = 40;      // 个数版：某种块最多数多少个干净落点（防止极端局面白算太多）
let BOT_FLEX_REF = 8;       // 某种块数到这么多个干净落点，就算「这一种很富裕」（用于归一化）
                            // 实测（同种子 90 秒，跨局累计）：只开这个、关掉台0.346/0.345
                            // 明显差于只开台阶0.414/0.456；但「台+ 这个」一起开3 组里 2 组更
                            // .467/0.408/0.400 vs 0.378/0.213/0.451），所以默认两个都开
                            // 想单独对比：BOT_STEP_W 0 就只剩这一项
let botFlexW = null;        // { w: {I..Z 权重}, sum }：由当前 Next 窗口决定；null = 七种各算一
let BOT_WELL_BAND = 2;      // 建井期「相邻列落差」允许几行（ 不罚；落 开始罚026-11-27 由全局高差 4 改来
let BOT_WELL_BAND_W = 8;    // 相邻落差每超1 行的代价（落 一律按这个权重，不再有 3~4 的轻罚）
let BOT_DEEP_GAP = 4;       // 高度差超4 行开始「优先填底
let BOT_DEEP_W = 6;         // 高出「最低列 + BOT_DEEP_GAP」的每一行扣多少分。
                            // 2026-11-27 自动扫描（16 种子×200 块）里 16 在训练集上更好（14/16 vs 11/16），
                            // 但**留出集 17-32 反向变差**（7/16 vs 10/16），合计都是 21/32 → 判定为过拟合，
                            // 保持 6。想试新值用 #deepw=16（seed.js 已加 hash 键）。
let BOT_WELL_MAXH = 13;     // 堆到这么高就放弃攒井，先保命
let BOT_WELL_MAXHOLES = 0;  // 场上有洞就放弃井模式（先挖洞；有洞时堆井会把洞埋死）
let BOT_WELL_MAXG = 4;      // 待受攻击超过这么多行才放弃攒井（以前0，一点攻击就慌）
let BOT_HOLE_PEN_N = 45;    // 新造一个洞（任何地方）的固定代
let BOT_HOLE_PEN_W = 110;   // 再按「洞的高度权重平方」加罚：贴着场地顶端 = 满额 +110，贴+0
let BOT_BURY_W = 30;        // 把最高的洞（视觉最上方，cover）再埋深一行的重罚
let BOT_DIG_HEIGHT_W = 10;  // 挖洞期每加高 1 行扣多少分（挖洞审计：默认 10，让 dig 期不再往上堆）
let BOT_DIG_PROGRESS_W = 12; // 挖洞进度：洞上方覆盖总数每减1 行奖励多少（不要求同时消行）
let BOT_DIG_BURY_W = 20;    // 洞上方覆盖总数每增1 行：罚多少（补了空格但把洞埋= 无效；
                            // 2026-11-27 挖掘审计：10 → 20，dig 期「埋洞」手数 30/502，且多数有中性候选
let BOT_CLEAR_DIG_W = 10;   // 消行同时把最高的洞挖开一行，值多少分
let BOT_CLEAR_FILL_W = 8;   // 消行同时填掉一个原有的洞，值多少分（且这一手不许造新洞）
let BOT_CLEAR_NODIG_PEN = 12; // 有洞时消行但 cover 不降、洞也没填：多消（双/四）的无效推进惩
let BOT_TOP_DIG_W = 25;     // 消行把最高洞cover 削下一行：额外奖励（高于普通挖10/行）
let BOT_OPEN_HOLE_W = 50;   // 这一手直接把最高洞cover 削到 0（洞露出来、下一块能填）
                            // 两项合起来远大于消行/攒井的收益，所BOT 会先找不造洞的落点；
                            // 实在躲不开时，挑最低、最浅的那个
let BOT_WELL_WAIVE_COVER = false; // 最高洞所在的列还矮于中位高度时，填它不算「压洞
let BOT_VALLEY_W = 6;       // 除井列外，比中位BOT_VALLEY_GAP 行以上的列：每差一行扣多少分（补低处，优先于高处平整）
let BOT_MULTIWELL_W = 3;    // 多井惩罚：某列比左右两侧都低  行时，按“两侧最小落差”扣分（意外第二口井
/* 多井（防多井已触发）时：先取消「造新洞」惩罚、优先消行降高度，再回头挖。
   对应 botMultiWell != null 的局面（多口 I-only 深缝 / I 不够分）。 */
let BOT_MW_RELAX = 1;       // 1 = 多井时临时放开新洞惩罚
let BOT_MW_CLEAR_W = 160;   // 多井时每消 1 行额外奖励（优先降高度）
let BOT_MW_LOWH_W = 8;      // 多井时高度越低额外奖励 / 每行（目标高度见下）
let BOT_MW_TARGET_H = 20;   // 多井降高目标：maxH 越低于它奖励越多
let BOT_MW_MIN_H = 10;      // 只有当前堆高 >= 这个值才启动「多井降高应急」；低堆时保持原严格评估
let botMultiWellHigh = false; // 本次规划是否多井 + 高堆（决定是否放开新洞惩罚）
let BOT_VALLEY_GAP = 2;     // 矮这么多行以内不算深
let BOT_COVER_CAP = 0;      // 「压在洞上」的代价到这么多行就封顶 = 不封顶；实测封顶会让挖垃圾时乱压洞）
let botWellCol = -1;        // 当前井列（-1 = 这次不攒井）。宽井时是左边那一列。
let botWellInfo = null;     // 诊断：最近一次选井的候选与键值 [列, I-only 缝数, 井底高度]
let botIAvailNow = 0;       // 当前局面可用的 I 数（当前块/Hold/Next），选井时用来抵掉 I-only 需求
let botLastLines = { P: 0, B: 0 };   // 各侧上一次规划时的总消行数：变了说明刚消过行，井列要重
let botWellW = 1;           // 井宽 = 单列 I 井；3 = 6-3 开局的三列井/8/9
let botWellForce = -1;      // 实验用：强制井列（n-m 堆叠的井在第 n 列）
/* 选井时"预判最高洞、把井切到那一列"的旧捷径：会绕过新的优先级，默认关 */
let BOT_WELL_HOLE_PICK = 0;
let botGoal = "well";       // 行为目标：well 建井 / dig 挖掘 / stack 打井后短暂进
let botGoalQuads = 0;       // 该侧已完成的四消数（建井目标完成判定
let botGoalStackUntil = 0;  // stack 目标截止的块
let botGoalDigOffWell = false; // 这次 dig 是去打「井列外的洞
let BOT_DIG_OFF_WELL = true;   // 井列外有洞、堆8 行以上时也切去挖洞（否则会一直保井堆到顶死）
let botGoalDigAt = 0;       // 进入 dig 目标时的块数（超时兜底）
let botGoalDigHoles = 0;    // 进入 dig 时的洞数（进度判定）
let botGoalDigCoverSum = 0; // 进入 dig 时的 coverSum（挖掘进度判定：洞上方压的方块总数）
let botGoalDigWell = -1;    // preJudged dig 的目标井列（进入时锁定；井列重挑/退出判定都用它，防抖）
let botGoalNoDigUntil = 0;  // dig 超时退出后的冷却：这之前不再进dig，先真正建井
/* ---------- dig 生命周期 / 高堆应急（2026-11-27 挖掘审计）---------- */
/* dig 连续这么多块完全没有进度（holes 与 coverSum 都没降）→ 认定「挖不动」，退出冷却。
   以前 dig 可以无限持续（真实种子 42 的 #130-#134 抖动、离线自对弈 290 块卡在 dig），
   这是「挖掘挖不开、地形越来越烂」的直接原因之一。0 = 关。 */
let BOT_DIG_STALE = 6;
/* 高堆应急：堆高 >= BOT_WELL_MAXH 时切到「降压模式」（等价 dig：放弃井列评分），
   并临时放开「井列只许四消碰 / 井列保护 / I 只四消进井」三条硬守卫，
   让 BOT 能用井列消行把高度降下来，而不是越堆越高直到被逼造洞/顶死。
   0 = 关（保持旧行为）；1 = 开（实验）。 */
let BOT_WELL_PANIC = 0;
let botWellPanic = false;   // 本次规划是否处于高堆应急模式
let botGoalSide = "P";      // 当前规划侧（vsStats 用）
let botSeqUsedTS = false;   // 本次序列规划是否选了 T-Spin 分支
let botTSlotNext = false;   // 下一块（或暂存）真的能马上拿T：造洞T-Spin 用时才豁
let botLastPlanTSpin = false; // 本次最终计划是否属T-Spin 操作（供单人测试判断洞是否合法）
let botProtectWell = false; // true = 攒井期禁止用井列做非四消落子（见 botSimulate
let BOT_THINK_MS = 300;     // 只在 BOT_FIXED_DEPTH=0（旧 anytime）时用：深度 3 必算完，更深层抢这么多预算
let BOT_MAX_DEPTH = 5;      // 最多加深到几手：场上块 + 5 Next + Hold，不超过这个信息
/* BOT_FIXED_DEPTH：>0 = **只搜到这一层**（深度 3..这个值必算完、不看时间、确定），0 = 旧 anytime。
   2026-11-27 晚：离线模拟器 32 个非 SZO 种子的证据 —— 深度 3 干净 21/32，深度 4 **29/32**
   （四消 483→558，洞 10→1）。配合本轮的三处提速（botTSpinPotential 4×、根层候选缓存、模拟只复制落子行），
   深度 4 的规划 p50 约 70ms/块（原来深度 3 的 3 倍开销被压到 ~2.3 倍），实时页 200 块仍能在 60 秒内跑完。
   `#maxd=3&fixd=3` 可随时退回旧口径。 */
let BOT_FIXED_DEPTH = 4;
/* 开局前 N 块强制用深度 3（0=关）。实验过 40：32 种子干净率反而 29→26（纯深度 4 更好），
   说明「早段深度 3 + 后段深度 4」的切换本身会把路线带歪；默认保持 0。A/B 用 `#early=40`。 */
let BOT_EARLY_PIECES = 0;
let BOT_TS_WAIVE = true;    // 造出的洞下一步就能被 T-Spin 消掉时，豁免「新造洞」惩
/* AI-A 单独的豁免开关（2026-11-27）：
   用户口径「先稳定消 4」——AI-A 的 T-Spin 执行还没修好之前，豁免放出去的是
   「为 T-Spin 造的洞」，但 T 到位时常常转不进去/只值一个 T-Spin 单消，
   洞就永久留在场上。默认关：AI-A 一律不许「主动造洞换 T-Spin」，
   有现成的 T-Spin 槽仍然会由根层 TS 分支去吃（那条路不需要豁免）。 */
let BOT_TS_WAIVE_A = 0;
let BOT_TS_WAIVE_W = 1.5;   // 豁免力度：每新造一个洞退 dig × 这个系数（调= 更敢T-Spin 造槽
let BOT_TS_WAIVE_MIN = 1;   // 只有攻击 这个值的 T-Spin 才豁免（4 = 只认 TSD / TST
let BOT_TS_CHECK_PER_NODE = 12; // 每个候选集最多查几个「造洞落点」的 T-Spin 可行
let BOT_PRESIM_K = 14;      // 全場都要造洞时，只给「净增洞最少、落得最低」的K 个做完整模拟
let BOT_PRESIM_HOLE_K = 6;  // 有干净落点时，额外保留几个「造洞」候选给 T 槽豁免用
let botTSpinBudget = 0;     // 本次规划还能查多少次 T-Spin 可行性（防止全场造洞时规划卡住）
let botOrdRelax = 0;        // 本次规划里「为了不造洞而放行普通消行」的候选集个数（诊断/观测用）
let botDigNeutral = 0;      // 本次规划里「dig 期只保留不埋洞的中性落点」的候选集个数（诊断用）
let botRelaxHole = false;   // 仅在 botCandidates 的兜底递归里为 true：放宽井列占用/普通消行以避开永久洞
/* 兜底开关：正常候选全在造洞时，是否用放宽规则再找「无洞但可能要普通消行」的落点。
   默认 0：实测全开（1）会把「无干净落点的旱地」变成普通消行，打乱四消节奏：
   基线 4/6 → 2/6（种子 3 从 200 掉到 163）。保留代码 + 开关，等有「只在高堆/dig 期」
   的定向触发条件再打开。 */
let BOT_RELAX_FALLBACK = 0;
let HOLD_BRANCH = 4;        // 1 手每块保留几个落点（越深越少，控制算量）
const HOLD_BRANCHES = [4, 4, 3, 3, 3];
/* ---------- 预判四消（AI-A 专属----------
   口径（和调参时定的一致）
     · 未来队列里没I        正常堆叠
     · 未来队列里有  I    正常堆叠（可以拿其中一个去补地形）
     · 未来队列里只1 I，且井口够深 把这I 当作「已经落进井里」，
       从搜索队列里拿掉，继续用后面的方块堆叠；再用暂存块补一块回来，
       相当于「多1 Next」（暂存块是真实可见的信息）
   只对 AI-A 生效（state.__side === "A"），实验室右侧和玩家页都不受影响*/
let BOT_ATK_FIRST = 1;      // 1 = 攻击行数优先（≥4 行攻击就硬打，全消自然包含）（AI-A
let BOT_PC_HARD = 1;        // 1 = 能全消就硬优先（AI-A
let BOT_WELL_FILL = 1;      // 1 = 井带废了就用 I 填井（已降级为兜底，见 botPlanActionsInner 末尾）
let BOT_PREQUAD_A = 1;          // 1 = AI-A 启用预判四消
let BOT_PREQUAD_MIN_OPEN = 4;   // 井口至少几行空位才值得预判
let BOT_QUAD_FILL_W = 10;       // 井口上方 4 行「填充率²」的奖励026-11-27：先取消，后按用户要求改10；原 20
/* 预判四消要求场地上没有洞（用户：为了凑四消而让场地带洞不划算，宁可先补地形*/
let BOT_QUAD_NO_HOLE = 0;
/* 井没就绪时不许换I 打掉（默认关：实测开着会让实时块数~219 掉到 ~130*/
let botPreQuadOn = false;       // 本次规划是否AI-A 预判（botPlanActions 里设置）
let botAOnly = false;           // 本次规划是不AI-A（左侧）；AI-A 专属实验都挂这个开
let botIDecision = null;        // 最近一次「AI-A 手上I」的决策记录（调试用
let botMultiWell = null;        // 最近一次触发防多井的记录（调试用）
let botLastChoice = null;       // 最近一次决策的上下文（计划/井列/目标，调试用
let botLAInfo = null;           // 最近一次「下一块前瞻」的结果（调试用：wx.la
let botAbandonWells = [];       // 被放弃的井列：这些列要主动填掉（填进盖住都给分）
let botPreQuadInfo = null;      // 最近一次预判的结果（调试用
function botBuildSearchQueue(state, keep){
  const raw = [state.cur.type].concat((state.next || []).slice(0, keep || 7));
  botPreQuadInfo = null;
  if(!BOT_PREQUAD_A || !state || state.__side !== "A") return raw;
  const fut = raw.slice(1);
  let nI = 0, pos = -1;
  for(let i=0;i<fut.length;i++){ if(fut[i] === "I"){ nI++; if(pos < 0) pos = i; } }
  if(nI !== 1) return raw;                       // 没有 I / 两个以上 I：正常堆
  const col = (typeof botWellCol === "number") ? botWellCol : -1;
  if(col < 0) return raw;
  let open = 0;
  for(let r=BUF;r<TOT;r++){ if(!state.board[r][col]) open++; }
  if(open < BOT_PREQUAD_MIN_OPEN) return raw;    // 井太浅，预判没意
  const q = raw.slice();
  const skipAt = pos + 1;                        // raw 里这I 的下
  q.splice(skipAt, 1);                           // 视为已经放进井里
  if(state.hold && state.hold !== "I" && q.indexOf(state.hold) < 0) q.push(state.hold);
  botPreQuadInfo = { on: true, nI: nI, skipAt: skipAt, queue: q.slice(0, 7).join("") };
  return q;
}
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 42-plan-primitives.js
   搜索队列/井带失效/四消/全消/最高攻击等基础计划
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3300-3461（共 162 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 预判四消的「硬优先」：井口 、手上是 I、这一块竖着放进井里真的能消 4 直接打四消
   搜索偶尔会因为「后面几块的总分」把这手换成横着堆叠，但四消能清空井 + 4 行攻击，
   价值远高于那点地形分（实测会把井搭坏）。只AI-A 生效*/
/* 井的「四消带」是不是已经废了：井底往上那 4 行里，只要有一格在井列之外
   而且*从上方再也填不到**的（同列上方已经有块压着 = 被盖住），这 4 行就永远凑不满，
   四消不可能成立。这时别再守—直接I 把井填掉（见 botWellFillPlan）
   canFillGap = 手头还有第二I 可用：这时「带内有一列竖缺口」不算废 —
   拿这I 去补缺口、留另一块打四消就行（不然会把这I 直接填进井里，用户报的正是这个）*/
function botWellBandDead(board, col, canFillGap){
  if(col < 0) return false;
  let floor = TOT;
  for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  if(floor - 4 < 0) return false;
  /* 【可达性】以前用「同列上方有块压着 = 填不到」判断，但那太粗：
     被压住的格子只要能从侧面滑进去（比如横放的 I）其实填得到。
     这里改成真正的可达性：从顶部空格出发做 flood fill（4 邻接、**不穿过井列**，
     井列是留给 I 的通道），带内任何一格可达就说明还能填。
     只有「带内存在不可达的空格」才算废（这一带永远凑不满 → 四消不可能）。 */
  const seen = [];
  for(let r=0;r<TOT;r++){ seen.push(new Array(COLS).fill(0)); }
  const stack = [];
  for(let c=0;c<COLS;c++){
    if(c === col) continue;
    if(!board[0][c]){ seen[0][c] = 1; stack.push([0, c]); }
  }
  while(stack.length){
    const cur = stack.pop();
    const r0 = cur[0], c0 = cur[1];
    const nb = [[r0-1,c0],[r0+1,c0],[r0,c0-1],[r0,c0+1]];
    for(const n of nb){
      const nr = n[0], nc = n[1];
      if(nr < 0 || nr >= TOT || nc < 0 || nc >= COLS) continue;
      if(nc === col) continue;                 // 不穿过井列
      if(seen[nr][nc] || board[nr][nc]) continue;
      seen[nr][nc] = 1;
      stack.push([nr, nc]);
    }
  }
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(board[r][c]) continue;               // 已填
      if(!seen[r][c]) return true;            // 带内有填不到的空格 → 这带废了
    }
  }
  /* 带内剩下的空格如果全在同一列、且上下相连  只有I 能填，别的块填进去必然先造洞
     这种也算「带废了」：与其等一个不知道什么时候来I，不如直接用 I 把井填掉
     但「还有第二个 I 可用」时不算废：缺口直接用这I 补上，另一块留给四消*/
  const emptyCells = [];
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(!board[r][c]) emptyCells.push(c);
    }
  }
  if(emptyCells.length >= 3){
    let sameCol = true;
    for(let i=1;i<emptyCells.length;i++){ if(emptyCells[i] !== emptyCells[0]){ sameCol = false; break; } }
    if(sameCol && !canFillGap) return true;
  }
  return false;
}
/* 井废了：I 竖着插进井里（不要求4 行，纯粹把井填掉、别让它继续吊着*/
function botWellFillPlan(state){
  const col = botWellCol;
  if(col < 0 || !state.cur || state.cur.type !== "I") return null;
  if(!botWellBandDead(state.board, col, botSecondIAvail)) return null;
  const reach = botReachSet(state.board, state.cur);
  let openRows = 0;
  for(let r=BUF;r<TOT;r++){ if(state.board[r][col]) break; openRows++; }
  if(openRows < 3) return null;                  // 井太浅，I 也不划算
  /* I 的竖姿：rot1 x+2、rot3 x+1 */
  const cand = [[1, col - 2], [3, col - 1]];
  for(let i=0;i<cand.length;i++){
    const rot = cand[i][0], x = cand[i][1];
    if(x < 0 || x >= COLS) continue;
    if(!reach[rot + "," + x]) continue;
    const cells = occupied("I", rot, x, BUF);
    let inWell = true;
    for(let k=0;k<cells.length;k++){ if(cells[k][0] !== col){ inWell = false; break; } }
    if(!inWell) continue;
    return reach[rot + "," + x].path.concat(["hard"]);
  }
  return null;
}
function botQuadPlan(state){
  const col = botWellCol;
  if(col < 0 || botGarbage > BOT_WELL_MAXG) return null;
  let openRows = 0;
  for(let r=BUF;r<TOT;r++){ if(state.board[r][col]) break; openRows++; }
  if(openRows < 4) return null;
  const hs = botHoleState(state.board);
  const cands = botRootCandidates(state, "I", (state.next && state.next[0]) || null, hs);
  const reach = botReachSet(state.board, state.cur);
  let best = null;
  for(let i=0;i<cands.length;i++){
    const c = cands[i];
    if((c.sim.lines | 0) < 4) continue;
    /* 【场上有洞就不硬消四】用户的要求：为了凑四消而让场地带洞/造洞不划算，宁可先补地形
       所以预判四消只在「当前场地一个洞都没有」时走这条捷径；有洞时交给正常搜
       （那里有「不许造洞」的硬约束和挖掘逻辑）*/
    if(BOT_QUAD_NO_HOLE && hs.holes > 0) continue;
    /* I 的竖姿占格不x 列：rot1 x+2、rot3 x+1 —必须按实际格子判断「整块落在井列*/
    const cells = occupied("I", c.rot, c.x, c.y);
    let allWell = true;
    for(let k=0;k<cells.length;k++){ if(cells[k][0] !== col){ allWell = false; break; } }
    if(!allWell) continue;
    if(!reach[c.rot + "," + c.x]) continue;
    if(!best || c.sim.score > best.sim.score) best = c;
  }
  if(!best) return null;
  botPreQuadInfo = { on: true, quad: true, col: col, rot: best.rot, x: best.x };
  botIDecision = { well: col, quad: true, rot: best.rot, x: best.x };
  return reach[best.rot + "," + best.x].path.concat(["hard"]);
}
/* 攻击行数优先：这一手攻击最高的落点（全消攻击最高，会被自然选中，不用单开特例）
   只在最高攻击达到四消级别（）时才硬优先，避免为1~2 行攻击破坏地形*/
function botHighestAttackPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botRootCandidates(state, state.cur.type, (state.next && state.next[0]) || null, hs);
    /* 真正的下一块前瞻（两层）：同样是四消，也要挑那个不给后面两块挖坑的位置*/
    botLookaheadAdjust(cs, (state.next && state.next[0]) || null, (state.next && state.next[1]) || null);
    let best = null, bestAtk = 0;
    for(let i=0;i<cs.length;i++){
      const c = cs[i];
      if(!c.sim || (c.sim.lines | 0) < 1) continue;
      if(!reach[c.rot + "," + c.x]) continue;
      let pc = true;
      for(let r=0;r<TOT && pc;r++){ for(let cc=0;cc<COLS;cc++){ if(c.sim.grid[r][cc]){ pc = false; break; } } }
      const atk = attackLines(c.sim.lines | 0, null, botLiveB2B, pc, sfxComboAttack(botLiveCombo + 1));
      if(atk > bestAtk || (atk === bestAtk && best && c.sim.score > best.sim.score)){ bestAtk = atk; best = c; }
    }
    if(!best || bestAtk < 4) return null;
    botLastChoice = { atkFirst: true, atk: bestAtk };
    return reach[best.rot + "," + best.x].path.concat(["hard"]);
  }catch(e){ return null; }
}
/* 全消（Perfect Clear）：这一手落+ 消行后全场清空
   这是最高价值的一手（攻击高、场地归零），AI-A 有就直接打，不再为井 / 四消让路*/
function botPerfectClearPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botRootCandidates(state, state.cur.type, (state.next && state.next[0]) || null, hs);
    let best = null;
    for(let i=0;i<cs.length;i++){
      const c = cs[i];
      if(!c.sim || (c.sim.lines | 0) < 1) continue;
      if(!reach[c.rot + "," + c.x]) continue;
      let empty = true;
      for(let r=0;r<TOT && empty;r++){ for(let cc=0;cc<COLS;cc++){ if(c.sim.grid[r][cc]){ empty = false; break; } } }
      if(empty && (!best || c.sim.score > best.sim.score)) best = c;
    }
    if(!best) return null;
    return reach[best.rot + "," + best.x].path.concat(["hard"]);
  }catch(e){ return null; }
}
/* [fix6/D] 根层首手是否「安全」：不造新洞、也不打 1~3 行普通消行 */
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 50-sequence-beam.js
   序列深搜（botSequencePlan）+ beam 搜索
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3462-3806（共 345 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botRootSafePen(sim, prevHS){
  if(!BOT_ROOT_SAFE || !sim) return 0;
  const nh = sim.holes | 0, ph = prevHS ? (prevHS.holes | 0) : 0;
  const l = sim.lines | 0;
  if(nh > ph || (l > 0 && l < 4)) return -BOT_ROOT_SAFE_PEN;
  return 0;
}
function botSequencePlan(state){
  /* anytime：先用深2 算出一个能用的方案，再一层层加深，直到用BOT_THINK_MS
     时间不够就把上一层算完的结果交回—再也不会因为一次规划卡住半天*/
  const nowMs = function(){ try{ return performance.now(); }catch(e){ return Date.now(); } };
  const t0 = nowMs(), deadline = t0 + BOT_THINK_MS;
  /* 保底深度 = BOT_FIXED_DEPTH（0 当作 3，即旧的 anytime）；再往上到 BOT_MAX_DEPTH 用 BOT_THINK_MS 预算 */
  const curPiecesNow = (typeof pieces !== "undefined" ? pieces : 0);
  const earlyOnly = (BOT_EARLY_PIECES > 0 && curPiecesNow < BOT_EARLY_PIECES);
  /* 危险局面加深（默认关）：井在中间（6-3/5-4）且左右两片最高点差 >= BOT_RISK_GAP 时，
     把保底深度提到 BOT_RISK_DEPTH。这类局面占比低，是用时间换正确取舍的地方。 */
  let riskD = 0;
  if(BOT_RISK_DEPTH > 0 && botWellCol > 0 && botWellCol < COLS - 1){
    let lMaxR = 0, rMaxR = 0, dipR = 0;
    try{
      const surfR = botSurfaceRows(state.board);
      const hR = [];
      for(let c=0;c<COLS;c++) hR.push(TOT - surfR[c]);
      for(let c=0;c<COLS;c++){
        const hh = hR[c];
        if(c < botWellCol){ if(hh > lMaxR) lMaxR = hh; }
        else if(c > botWellCol){ if(hh > rMaxR) rMaxR = hh; }
      }
      if(botWellCol > 1) dipR += Math.max(0, hR[botWellCol - 2] - hR[botWellCol - 1] - BOT_WALL_DIP_GAP);
      if(botWellCol < COLS - 2) dipR += Math.max(0, hR[botWellCol + 2] - hR[botWellCol + 1] - BOT_WALL_DIP_GAP);
    }catch(e){ lMaxR = rMaxR = dipR = 0; }
    if(Math.abs(lMaxR - rMaxR) >= BOT_RISK_GAP) riskD = BOT_RISK_DEPTH | 0;
    if(BOT_RISK_DIP > 0 && dipR >= BOT_RISK_DIP) riskD = BOT_RISK_DEPTH | 0;
  }
  const fixD = earlyOnly ? 3 : Math.max(3, Math.min(Math.max((BOT_FIXED_DEPTH | 0) || 3, riskD), Math.max(BOT_MAX_DEPTH, 3)));
  /* BOT_FIXED_DEPTH>0：只搜到这一层（确定 + 快）；=0：旧 anytime，一直加深到 BOT_MAX_DEPTH，超预算就停 */
  const maxD = earlyOnly ? 3 : ((BOT_FIXED_DEPTH | 0) > 0 ? fixD : BOT_MAX_DEPTH);
  let seqDepth = 2, seqAbort = false, seqNodes = 0, seqDeadline = deadline;
  const pcs = botBuildSearchQueue(state, 5);
  while(pcs.length < HOLD_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const hs0 = botHoleState(state.board);
  const reach0 = botReachSet(state.board, state.cur);
  let best = null;
  /* T 上方补一块、把槽盖住，本来要按「新造洞」重罚（每格 dig×1.5）
     但如果这一手造出来的洞下一步就能被 T-Spin 消掉、地形也不差，那这就是划算的
     把「新造洞」那部分惩罚退回来。只退窟窿惩罚，地形分（堆/ 起伏 / 覆盖）照旧*/
  const digW = botGene.dig === undefined ? 2.0 : botGene.dig;
  const waiveTS = function(sim, prevHS, grid){
    let sc = sim.score;
    if(!BOT_TS_WAIVE || !(!botAOnly || (BOT_TS_A && BOT_TS_WAIVE_A)) || digW <= 0 || !botTSlotsOK) return sc;
    const nh = sim.holes - prevHS.holes;
    if(nh <= 0) return sc;
    const opts = botTSpinOptions(grid, { type: "T", rot: 0, x: 3, y: BUF });
    let best = 0;
    for(const o of opts) if(o.plan && o.atk > best) best = o.atk;
    if(best >= BOT_TS_WAIVE_MIN) sc += digW * BOT_TS_WAIVE_W * nh;
    return sc;
  };
  const spawnReach = function(board, t){
    return botReachSet(board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
  };
  const visit = function(board, hold, qi, canHold, depth, first, sum, hs, b2bS, comboS, ts){
    const piece = pcs[qi];
    if(seqAbort) return;
    if((++seqNodes & 63) === 0 && nowMs() > seqDeadline) seqAbort = true;
    if(depth >= seqDepth || !piece){
      /* 终局场地分：除了地形分，再加「还有几种（要来的）方块能干净落下」—
         这一步之后场地越「宽容」，后面越不会被逼着造洞*/
      let term = botBoardScore(board, 0, false, hs, 0).score;
      if(BOT_FLEX_W > 0) term += BOT_FLEX_W * botFlexScore(board);
      const val = sum + BOT_TERM_W * term;
      if(!best || val > best.val) best = { val: val, plan: first || ["hard"], ts: !!ts };
      return;
    }
    /* B2B / Combo 要沿搜索路径往下传：现在消行估值是按真实攻击值算的，
       这两项不跟着变就会把「连消」和「B2B 加成」低估*/
    const sb0 = botLiveB2B, sc0 = botLiveCombo;
    if(b2bS !== undefined) botLiveB2B = b2bS;
    if(comboS !== undefined) botLiveCombo = comboS;
    const after = pcs[qi + 1] || null;
    const w = BOT_LAYER_W[depth] || 0.2;
    const nb = HOLD_BRANCHES[depth] || 3;
    // A) 直接落这一
    /* 根层复用根候选缓存（和主路径/ATK/PC 同一 key），深处才是新盘面、照常算 */
    const cands = (depth === 0 && board === state.board)
      ? botRootCandidates(state, piece, after, hs)
      : botCandidates(board, piece, after, depth > 0, hs);
    if(cands.length){
      /* 根层才做下一块前瞻：深处的每次展开都算一遍会直接吃掉 think 预算 */
      if(depth === 0) botLookaheadAdjust(cands, after, pcs[qi + 2] || null);
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const reach = depth === 0
        ? (piece === state.cur.type ? reach0 : spawnReach(board, piece)) : null;
      /* 6-3 根层区域约束（默认关）：左右两片最高点差 >= gap 时，当前块只走低的那片
         （低片没有任何可达落点则放弃约束）。3 格宽那侧一旦落后很难补：
         竖 L/J 的脚会踩进井列（被井保护挡住），I 又要留给四消，所以宁可在根层强制去补它。 */
      let lowSide = 0;
      if(depth === 0 && BOT_ROOT_REGION > 0 && botWellCol > 0 && botWellCol < COLS - 1){
        let lM0 = 0, rM0 = 0;
        try{
          const srf0 = botSurfaceRows(board);
          for(let c0=0;c0<COLS;c0++){
            const h0 = TOT - srf0[c0];
            if(c0 < botWellCol){ if(h0 > lM0) lM0 = h0; }
            else if(c0 > botWellCol){ if(h0 > rM0) rM0 = h0; }
          }
        }catch(e){ lM0 = rM0 = 0; }
        if(Math.abs(lM0 - rM0) >= BOT_ROOT_REGION_GAP){
          const side = (lM0 < rM0) ? 1 : 2;
          let has = false;
          for(let i0=0;i0<cands.length && !has;i0++){
            const c0 = cands[i0];
            if(!reach[c0.rot + "," + c0.x]) continue;
            const cc0 = BOT_CELLS[piece][c0.rot];
            let mn0 = 99, mx0 = -1;
            for(let k0=0;k0<cc0.length;k0++){ const col0 = c0.x + cc0[k0][0]; if(col0 < mn0) mn0 = col0; if(col0 > mx0) mx0 = col0; }
            if(side === 1 ? (mx0 < botWellCol) : (mn0 > botWellCol)) has = true;
          }
          if(has) lowSide = side;
        }
      }
      let used = 0;
      for(const c of cands){
        if(depth === 0 && !reach[c.rot + "," + c.x]) continue;
        if(depth === 0 && lowSide){
          const cc1 = BOT_CELLS[piece][c.rot];
          let mn1 = 99, mx1 = -1;
          for(let k1=0;k1<cc1.length;k1++){ const col1 = c.x + cc1[k1][0]; if(col1 < mn1) mn1 = col1; if(col1 > mx1) mx1 = col1; }
          if(lowSide === 1 ? !(mx1 < botWellCol) : !(mn1 > botWellCol)) continue;
        }
        if(used++ >= nb) break;
        const acts = first || (depth === 0 ? reach[c.rot + "," + c.x].path.concat(["hard"]) : null);
        visit(c.sim.grid, hold, qi + 1, true, depth + 1, acts,
          sum + w * waiveTS(c.sim, hs, c.sim.grid) + (depth === 0 ? botRootSafePen(c.sim, hs) : 0),
          c.sim.hs, c.sim.b2b, c.sim.combo, ts);
      }
    }
    /* T-Spin 的路线枚举：**默认不进搜索**（路线枚举太脆，MisaMino/CC 都不这么做）
       现在"搭槽"由评估里的形状分（T1/T2/单侧屋檐）驱动，落点交给通用枚举
       只有在根层且手上就是 T 时，才用路线枚举做最终确认（botPlanActions 里的 TS 分支）*/
    if(BOT_TS_SEARCH_ROUTE && piece === "T" && depth <= 3){
      const start = depth === 0 ? state.cur : { type: "T", rot: 0, x: 3, y: BUF };
      let ti = 0;
      for(const op of botTSpinOptions(board, start)){
        if(ti++ >= 4) break;
        if(depth === 0 && !op.plan) continue;
        const acts = first || (depth === 0 ? op.plan : null);
        visit(op.sim.grid, hold, qi + 1, true, depth + 1, acts,
          sum + w * (op.sim.score + op.atk * (botGene.atk === undefined ? 0.6 : botGene.atk) * 12),
          { cover: op.sim.holeDepth, holes: op.sim.holes, holeW: op.sim.holeW, digOK: false }, op.sim.b2b, op.sim.combo, true);
      }
    }
    // B) 先暂存，再落换出来的那一
    if(canHold){
      /* 暂存换出来的到底是哪一块：暂存位空着时，引擎换出来的*真实队列*（state.next[0]），
         不是搜索队列pcs[qi+1]。平时两者相同，但「预判四消」会把即将来的那I 从搜索队列里
         摘掉（见 botBuildSearchQueue），此时若被摘掉的正好是队列头（skipAt===1），
         pcs[qi+1] 就变成了 I 后面的那一—于是计划T 的路径生成，引擎却换I 来执行，
         表现就是「S 换成I，然I 在出生列横着硬降」（用户报的 bug，LJSITOZ 开局的第 3 手；
         当前构建#seed=5793 正好给出这个开局，可离线复现_debug/probe/replay-state.mjs）
         这种情况必须按真实队列头取换牌块，并且换完以后从 pcs[qi+1] 接回后续队列*/
      const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !hold);
      const t = pqSkip ? ((state.next && state.next[0]) || null) : (hold || pcs[qi + 1]);
      /* 同上：井没就绪时不许换进 I 去打掉（否则 I 会在出生列横着落下、顺手消 1 行）*/
      /* [fix3/diag A] 直接落这一块还有「不新增洞」的落点时，才按「I 要留给四消」禁止换出 I。
         direct 分支全军造洞时，放行换 I 去救急（否则只能选一个永久洞）。 */
      const anyCleanDirectB = !!(BOT_ISWAP_GUARD && cands && cands.length && hs &&
        cands.some(function(c){ return c.sim && c.sim.holes <= hs.holes; }));
      const IswapBlockedB = !!(botAOnly && t === "I" && botIQuadPotential(board) < 0.999 &&
        (!BOT_ISWAP_GUARD || anyCleanDirectB));
      if(BOT_TS_LOG && t === "I"){
        try{ console.log("[ISWAP] B 分支 t=I blocked=" + IswapBlockedB + " pot=" + botIQuadPotential(board) +
                         " aOnly=" + botAOnly + " pqSkip=" + pqSkip); }catch(e){}
      }
      if(t && t !== piece && !IswapBlockedB){
        /* 换完以后队列走到哪一块：pqSkip 时被摘掉I 就是刚打掉的那块，下一块是 pcs[qi+1] */
        const hq = pqSkip ? qi + 1 : (hold ? qi + 1 : qi + 2);
        let tc = botCandidates(board, t, pcs[hq] || null, depth > 0, hs);
        /* [fix3/diag C] 根层：直接落分支有干净候选时，换牌支线的第一手也不许造洞
           （否则深搜会为了 2~3 块后的假想收益，用 hold 打出一手永久洞）。 */
        if(BOT_HOLD_CLEAN_ROOT && depth === 0 && anyCleanDirectB && tc.length > 1){
          const cleanT = tc.filter(function(c){ return c.sim && c.sim.holes <= hs.holes; });
          if(cleanT.length) tc = cleanT;
        }
        if(tc.length){
          tc.sort(function(a,b){ return b.sim.score - a.sim.score; });
          const tReach = depth === 0 ? spawnReach(board, t) : null;
          let tu = 0;
          for(const c of tc){
            if(depth === 0 && !tReach[c.rot + "," + c.x]) continue;
            if(tu++ >= nb) break;
            const acts = first || (depth === 0
              ? ["hold"].concat(tReach[c.rot + "," + c.x].path.concat(["hard"])) : null);
            visit(c.sim.grid, piece, hq, true, depth + 1, acts,
              sum + w * waiveTS(c.sim, hs, c.sim.grid) + (depth === 0 ? botRootSafePen(c.sim, hs) : 0),
              c.sim.hs, c.sim.b2b, c.sim.combo, ts);
          }
        }
        // 换出来的T：检查能不能立刻转进现成的槽（这就是「用 Hold 调换顺序立刻发动 T-Spin」）
        /* 2026-11-27：默认关（BOT_TS_HOLD_SEARCH=0）。打开踢墙型以后，这里的枚举会返回大量
           T-Spin 候选（含 T-Spin Single/Mini），序列搜索会为了它们提前 hold T ——
           即使当前块不是 T，根层计划也会被这条支线改掉，而且实际执行时下一块重新规划
           可能选别的落点（「hold 了却没打成」）。根层「手上是 T 且真有 TSD/TST」的入口不受影响。 */
        if(BOT_TS_HOLD_SEARCH && t === "T" && depth <= 3){
          const start = { type: "T", rot: 0, x: 3, y: BUF };
          let ti2 = 0;
          for(const op of botTSpinOptions(board, start)){
            if(ti2++ >= 4) break;
            if(depth === 0 && !op.plan) continue;
            visit(op.sim.grid, piece, hq, true, depth + 1,
              first || (depth === 0 ? ["hold"].concat(op.plan) : null),
              sum + w * (op.sim.score + op.atk * (botGene.atk === undefined ? 0.6 : botGene.atk) * 12),
              { cover: op.sim.holeDepth, holes: op.sim.holes, holeW: op.sim.holeW, digOK: false }, op.sim.b2b, op.sim.combo, true);
          }
        }
      }
    }
    botLiveB2B = sb0; botLiveCombo = sc0;   // 还原，别让兄弟分支拿到子树的状
  };
  let outPlan = null;
  // 第一遍就从深3 起步：深2 太近视，地形会越堆越高（时间不够时它就是保底方案
  for(seqDepth = 3; seqDepth <= maxD; seqDepth++){
    best = null; seqAbort = false;
    /* 保底深度（3..fixD）必须算完：它是保底方案，被时限打断就等于「这次没有方案」，
       结果整段退回六步束搜索 —那条路没Hold 支线，表现就是「完全不换牌」*/
    seqDeadline = (seqDepth <= fixD) ? Infinity : deadline;
    visit(state.board, state.hold, 0, state.canHold, 0, null, 0, hs0, botLiveB2B, botLiveCombo);
    if(seqAbort) break;                 // 这次没算完，丢掉，用上一次的
    if(best) outPlan = best.plan;
  }
  botSeqUsedTS = best ? !!best.ts : false;
  return outPlan;
}
/* ---------- beam 搜索（实验，BOT_SEARCH_MODE=1）----------
   和 botSequencePlan 的 DFS 对比：
     · DFS：每层只按「即时分」留 4 条边，剪枝在节点上；
     · beam：每层按「累计加权分」留 W 条路线，每节点展开 K 个落点，最后按终局场面分排序。
   每层用可见行签名去重（同一盘面走不同顺序 = 同一状态，只留分高的一条）。
   根层额外保留暂存支线（和 DFS 的 B 分支同口径），保证最终 plan 的第一段动作可执行。 */
function botBeamSig(board, hold){
  let s = hold || "-";
  for(let r=BUF;r<TOT;r++){
    const row = board[r];
    let bits = 0;
    for(let c=0;c<COLS;c++) if(row[c]) bits |= (1 << c);
    s += String.fromCharCode(bits + 1);
  }
  return s;
}
function botBeamPlan(state){
  if(!state || !state.cur) return null;
  const pcs = botBuildSearchQueue(state, 7);
  while(pcs.length < BOT_BEAM_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const hs0 = botHoleState(state.board);
  const reach0 = botReachSet(state.board, state.cur);
  const W = Math.max(4, BOT_BEAM_W | 0), K = Math.max(2, BOT_BEAM_K | 0);
  const D = Math.max(2, Math.min(6, BOT_BEAM_DEPTH | 0));
  const pushNode = function(arr, node){ arr.push(node); };
  let beam = [];
  /* 根层：当前块的全部可达落点，按即时分取前 W */
  const rootC = botCandidates(state.board, state.cur.type, pcs[1] || null, false, hs0);
  rootC.sort(function(a,b){ return b.sim.score - a.sim.score; });
  let rn = 0;
  for(const c of rootC){
    const r = reach0[c.rot + "," + c.x];
    if(!r) continue;
    if(rn++ >= W) break;
    pushNode(beam, { board: c.sim.grid, hold: state.hold, qi: 1, sum: c.sim.score,
      plan: r.path.concat(["hard"]), hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
  }
  /* 根层暂存支线：换出来的块从生成位出发，plan 前缀加 hold */
  if(BOT_BEAM_HOLD && state.canHold){
    const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !state.hold);
    const t = pqSkip ? ((state.next && state.next[0]) || null) : (state.hold || pcs[1]);
    const tBlocked = !!(t && t === "I" && botIQuadPotential(state.board) < 0.999);
    if(t && t !== state.cur.type && !tBlocked){
      const tq = pqSkip ? 1 : (state.hold ? 1 : 2);
      const afterT = pcs[tq] || null;
      const tc = botCandidates(state.board, t, afterT, false, hs0);
      tc.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const tr = botReachSet(state.board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
      let tn = 0;
      const tCap = Math.max(4, W >> 1);
      for(const c of tc){
        const r = tr[c.rot + "," + c.x];
        if(!r) continue;
        if(tn++ >= tCap) break;
        pushNode(beam, { board: c.sim.grid, hold: state.cur.type, qi: tq, sum: c.sim.score,
          plan: ["hold"].concat(r.path).concat(["hard"]), hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
      }
    }
  }
  if(!beam.length) return null;
  const sb0 = botLiveB2B, sc0 = botLiveCombo;
  for(let lv=1; lv<D; lv++){
    const layerW = BOT_LAYER_W[lv] || 0.2;
    const next = [];
    for(const node of beam){
      const piece = pcs[node.qi];
      if(!piece) continue;
      botLiveB2B = node.b2b; botLiveCombo = node.combo;
      let cands = [];
      try{ cands = botCandidates(node.board, piece, pcs[node.qi + 1] || null, true, node.hs); }catch(e){ cands = []; }
      if(!cands.length) continue;
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      let used = 0;
      for(const c of cands){
        if(used++ >= K) break;
        next.push({ board: c.sim.grid, hold: node.hold, qi: node.qi + 1,
          sum: node.sum + layerW * c.sim.score, plan: node.plan,
          hs: c.sim.hs, b2b: c.sim.b2b, combo: c.sim.combo });
      }
    }
    botLiveB2B = sb0; botLiveCombo = sc0;
    if(!next.length) break;
    let list = next;
    if(BOT_BEAM_SIG){
      const top = new Map();
      for(const nd of list){
        const sig = botBeamSig(nd.board, nd.hold);
        const prev = top.get(sig);
        if(!prev || nd.sum > prev.sum) top.set(sig, nd);
      }
      list = Array.from(top.values());
    }
    list.sort(function(a,b){ return b.sum - a.sum; });
    beam = list.slice(0, W);
  }
  let best = null;
  for(const node of beam){
    let term = 0;
    try{ term = botBoardScore(node.board, 0, false, node.hs, 0).score; }catch(e){ term = 0; }
    const val = node.sum + BOT_TERM_W * term;
    if(!best || val > best.val) best = { val: val, node: node };
  }
  botSeqUsedTS = false;
  return best ? best.node.plan : null;
}
/* ---------- Cold Clear 式 DAG 搜索（实验，BOT_SEARCH_MODE=2） ----------
   参考 CC 的 search 结构（见 docs/cc-port.md）：从根往下挑一个"最值得展开"的叶子 →
   展开它的全部落点挂到树上 → 把 max(R + E_child) 反向传回根；预算是展开节点数。
   和现有 DFS 的区别：不是"每层按即时分留 4 条"，而是全局挑最有希望的路径继续加深，
   并且 reward（消行/火力，局部）和 value（场地特征，可继承）分开算。
   本版是确定性版本（取 max，不做概率抽样），且**不执行 T-Spin**，先用 CC 的特征分验证结构。 */
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 60-cc-deep-portfolio.js
   Cold Clear 搜索 / 深搜 / 预览 / 综合预设
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：3807-4432（共 626 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let BOT_CC_NODES = 300;      // 展开节点预算
let BOT_CC_DEPTH = 5;        // 最多看几块
let BOT_CC_HOLD = 1;         // 根层枚举暂存
let BOT_CC_B2B = 104;        // CC b2b_clear 权重
let BOT_CC_USE_HAND = 0;     // 1 = 特征分改用现有手写 botBoardScore；2 = 连消行奖励也用手写口径 + 禁普通消行
let BOT_CC_QUAD_ONLY = 1;    // 2 模式：堆高 <= BOT_NO_ORD_MAXH 时只保留「不消行 / 消4行」的落点
let BOT_CC_SPIN = 1;         // 是否把 T 的旋转进槽（botTSpinOptions）也作为 DAG 的落点
let BOT_CC_PROB = 0;         // 1 = CC 概率选择子节点（P∝((E-min)²+10)/((i-1)²+1)）；0 = 纯 max
                             // 实测：概率采样在 1-4 种子上更差（普通 3~8 次、p50 30~98ms），默认关
/* 确定性 RNG：种子来自盘面签名+当前块+块数，保证同一局面 A/B 可复现 */
function ccRngFromState(state){
  let h = 2166136261;
  const s = botBeamSig(state.board, (state.hold || "-")) + "|" + (state.cur ? state.cur.type : "?") +
    "|" + (typeof pieces !== "undefined" ? pieces : 0);
  for(let i = 0; i < s.length; i++){ h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); }
  let x = (h >>> 0) || 1;
  return function(){ x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return x / 4294967296; };
}
function ccFeatureEval(board){
  try{
    if(BOT_CC_USE_HAND) return botBoardScore(board, 0, false, null, 0).score;
    return botCCScore(board, 0).score;
  }catch(e){ return 0; }
}
function ccHandReward(lines, perfect, b2bBefore, comboAfter){
  if(lines <= 0) return 0;
  let atk = 0;
  try{ atk = attackLines(lines, null, b2bBefore, perfect, sfxComboAttack(comboAfter)); }catch(e){ atk = 0; }
  return atk * BOT_CLEAR_W + (lines === 1 ? -BOT_SINGLE_PEN : 0);
}
/* CC 的 T-Spin 奖励：tspin1/2/3 = 121/410/602，mini1/2 = -158/-93；clear 的 b2b 另加 */
function ccSpinReward(lines, mini, perfect, b2bBefore){
  let r = 0;
  if(lines > 0){
    if(mini) r = [0, -158, -93, 0, 0][lines] || 0;
    else r = [0, 121, 410, 602, 0][lines] || 0;
  }
  if(perfect) r += 999;
  if(b2bBefore) r += BOT_CC_B2B;
  return r;
}
function ccClearReward(lines, perfect, b2bBefore){
  if(lines <= 0) return 0;
  let r = [0, BOT_CC_CLEAR1, BOT_CC_CLEAR2, BOT_CC_CLEAR3, BOT_CC_CLEAR4][lines] || 0;
  if(perfect) r += 999;
  if((lines >= 4 || perfect) && b2bBefore) r += BOT_CC_B2B;
  return r;
}
function ccPlacements(board, type){
  const surf = botSurfaceRows(board);
  const rots = type === "O" ? [0] : (type === "I" || type === "S" || type === "Z") ? [0, 1] : [0, 1, 2, 3];
  const out = [];
  for(const rot of rots){
    const cells = BOT_CELLS[type][rot];
    for(let x = -3; x < COLS + 1; x++){
      const y = botDropYFrom(board, type, rot, x, surf);
      if(y < 0) continue;
      const g = [];
      for(let r = 0; r < TOT; r++) g.push(board[r].slice());
      let ok = true;
      for(const p of cells){
        const c = x + p[0], r = y + p[1];
        if(c < 0 || c >= COLS || r >= TOT){ ok = false; break; }
        if(r >= 0){ if(g[r][c]){ ok = false; break; } g[r][c] = type; }
      }
      if(!ok) continue;
      let lines = 0;
      const keep = [];
      for(let r = 0; r < TOT; r++){
        let full = true;
        for(let c = 0; c < COLS; c++) if(!g[r][c]){ full = false; break; }
        if(full){ lines++; continue; }
        keep.push(g[r]);
      }
      const perfect = lines > 0 && keep.length === 0;
      while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
      out.push({ rot: rot, x: x, y: y, grid: keep, lines: lines, perfect: perfect });
    }
  }
  return out;
}
function ccNode(board, hold, qi, b2b, combo, depth, piece, parent, edgeR){
  return { board: board, hold: hold, qi: qi, b2b: b2b, combo: combo, depth: depth,
    piece: piece, parent: parent || null, edgeR: edgeR || 0,
    value: ccFeatureEval(board), children: null };
}
function ccExpand(node, queue){
  if(node.children) return;
  if(node.depth >= BOT_CC_DEPTH || !node.piece){ node.children = []; return; }
  const kids = [];
  /* 直接落这块 */
  const qonly = (BOT_CC_USE_HAND === 2 && BOT_CC_QUAD_ONLY && stackHeight(node.board) <= BOT_NO_ORD_MAXH);
  let pls = ccPlacements(node.board, node.piece);
  if(qonly){
    const keep = [];
    for(const p of pls) if(p.lines === 0 || p.lines >= 4) keep.push(p);
    if(keep.length) pls = keep;
  }
  for(const pl of pls){
    const hard = pl.lines >= 4 || pl.perfect;
    const b2b = pl.lines > 0 ? hard : node.b2b;
    const combo = pl.lines > 0 ? Math.min(20, node.combo + 1) : -1;
    const R = (BOT_CC_USE_HAND === 2)
      ? ccHandReward(pl.lines, pl.perfect, node.b2b, Math.min(20, node.combo + 1))
      : ccClearReward(pl.lines, pl.perfect, node.b2b);
    const nextPiece = queue[node.qi] || null;
    const kid = ccNode(pl.grid, node.hold, node.qi + 1, b2b, combo, node.depth + 1, nextPiece, node, R);
    kid.move = pl;
    kids.push(kid);
  }
  /* T 块：把「旋转进槽」也作为一类落点（CC 的主武器） */
  if(BOT_CC_SPIN && node.piece === "T"){
    const sb = botLiveB2B, sc = botLiveCombo;
    botLiveB2B = node.b2b; botLiveCombo = node.combo;
    let opts = [];
    try{ opts = botTSpinOptions(node.board, { type: "T", rot: 0, x: 3, y: BUF }); }catch(e){ opts = []; }
    botLiveB2B = sb; botLiveCombo = sc;
    if(BOT_TS_LOG && node.depth === 0){
      try{ console.log("[CCSPIN] opts=" + opts.length + " withPlan=" + opts.filter(function(o){ return !!o.plan; }).length); }catch(e){}
    }
    for(const op of opts){
      if(!op.plan) continue;
      const lines = (op.sim && op.sim.lines) | 0;
      if(lines <= 0) continue;               // 不消行的 T-Spin 不接（只增加分支）
      const R = (BOT_CC_USE_HAND === 2)
        ? (op.atk * BOT_CLEAR_W)
        : ccSpinReward(lines, op.mini, false, node.b2b);
      const kid = ccNode(op.sim.grid, node.hold, node.qi + 1, true, Math.min(20, node.combo + 1),
        node.depth + 1, queue[node.qi] || null, node, R);
      kid.move = { rot: op.rot, x: op.x, y: op.y, grid: op.sim.grid, lines: lines,
        perfect: false, spin: true, mini: op.mini };
      kid.spinPlan = (node.depth === 0) ? op.plan : null;
      kids.push(kid);
    }
  }
  /* 根层：先暂存、再落换出来的那块（更深层不做，控制成本；DFS 里也是根层为主） */
  if(BOT_CC_HOLD && node.depth === 0 && node.hold !== node.piece){
    const t = node.hold || queue[node.qi];
    if(t && t !== node.piece){
      const newHold = node.piece;
      const nqi = node.hold ? node.qi + 1 : node.qi + 2;
      const np = queue[nqi] || null;
      let tpls = ccPlacements(node.board, t);
      if(qonly){
        const keep = [];
        for(const p of tpls) if(p.lines === 0 || p.lines >= 4) keep.push(p);
        if(keep.length) tpls = keep;
      }
      for(const pl of tpls){
        const hard = pl.lines >= 4 || pl.perfect;
        const b2b = pl.lines > 0 ? hard : node.b2b;
        const combo = pl.lines > 0 ? Math.min(20, node.combo + 1) : -1;
        const R = (BOT_CC_USE_HAND === 2)
          ? ccHandReward(pl.lines, pl.perfect, node.b2b, Math.min(20, node.combo + 1))
          : ccClearReward(pl.lines, pl.perfect, node.b2b);
        const kid = ccNode(pl.grid, newHold, nqi, b2b, combo, node.depth + 1, np, node, R);
        kid.move = pl; kid.holdMove = true;
        kids.push(kid);
      }
    }
  }
  node.children = kids;
}
function ccBackprop(node){
  while(node.parent){
    const p = node.parent;
    let best = -Infinity;
    for(const c of p.children){
      const v = c.edgeR + c.value;
      if(v > best) best = v;
    }
    p.value = best;
    node = p;
  }
}
function ccDescend(root, rng){
  let n = root;
  for(let guard = 0; guard < 64; guard++){
    if(!n.children) return n;          // 未展开的叶子
    if(!n.children.length) return null; // 死路
    let pick;
    if(BOT_CC_PROB && rng){
      /* CC 口径：按 (E_i+ - min)²+10 除以排名平方采样——比纯 max 会去看更多路线 */
      const cs = n.children;
      const vals = new Array(cs.length);
      let minV = Infinity;
      for(let i = 0; i < cs.length; i++){
        const v = cs[i].edgeR + cs[i].value;
        vals[i] = v;
        if(v < minV) minV = v;
      }
      const idx = new Array(cs.length);
      for(let i = 0; i < cs.length; i++) idx[i] = i;
      idx.sort(function(a, b){ return vals[b] - vals[a]; });
      const w = new Array(cs.length);
      let total = 0;
      for(let rank = 0; rank < idx.length; rank++){
        const i = idx[rank];
        const d = vals[i] - minV;
        const wi = (d * d + 10) / (rank * rank + 1);
        w[i] = wi; total += wi;
      }
      let r = rng() * total;
      let chosen = idx[0];
      for(const i of idx){
        r -= w[i];
        if(r <= 0){ chosen = i; break; }
      }
      pick = cs[chosen];
    }else{
      pick = n.children[0];
      let bv = pick.edgeR + pick.value;
      for(const c of n.children){
        const v = c.edgeR + c.value;
        if(v > bv){ bv = v; pick = c; }
      }
    }
    n = pick;
  }
  return n;
}
function botCCSearch(state){
  if(!state || !state.cur) return null;
  const queue = (state.next || []).slice(0, 5);
  const root = ccNode(state.board, state.hold || null, 0, botLiveB2B, botLiveCombo, 0, state.cur.type, null, 0);
  const rng = (BOT_CC_PROB ? ccRngFromState(state) : null);
  let budget = Math.max(20, BOT_CC_NODES | 0);
  while(budget-- > 0){
    const leaf = ccDescend(root, rng);
    if(!leaf) break;
    ccExpand(leaf, queue);
    ccBackprop(leaf);
  }
  let best = null, bv = -Infinity;
  for(const c of root.children || []){
    const v = c.edgeR + c.value;
    if(v > bv){ bv = v; best = c; }
  }
  if(!best || !best.move) return null;
  const m = best.move;
  if(m.spin){
    if(best.spinPlan) return best.spinPlan;
    return null;
  }
  if(best.holdMove){
    const t = state.hold || queue[0];
    if(!t) return null;
    const tr = botReachSet(state.board, { type: t, rot: 0, x: t === "O" ? 4 : 3, y: BUF });
    const r = tr[m.rot + "," + m.x];
    if(!r) return null;
    return ["hold"].concat(r.path).concat(["hard"]);
  }
  const r0 = botReachSet(state.board, state.cur)[m.rot + "," + m.x];
  if(!r0) return null;
  return r0.path.concat(["hard"]);
}
/* ---------- 多步前瞻（束搜索）：当前+ 暂存 + 接下来几----------
   只做「当+ 下一块」两步的话很容易陷进局部最优：这一手把地形堆得很漂亮，
   但下一下下块没地方放。这里对「当前块 + 往5 块」做束搜索：
     每一层展开落点，按「加权累计分」保留最好的 BEAM 条路线，走完把第一步拿出来执行
   关键一条：最后再加一个「终局场地分」
   只看各层加权和的话，衰减0.2 的深层几乎不起作用，评分实际上还是只顾眼前—
   而「先平整堆几行、再一次性挖开」这种打法的收益要到4~5 块才兑现
   加上终局分之后，比的是「这几块走完以后场地到底怎么样」，也就是真正在预判
   分数按层衰减 / 0.72 / 0.52 / 0.38 / 0.28 / 0.2），所以仍然以当前这一手为主
   深层不再T 槽潜力、也不重复叠垃圾行（那些只影响当前这一步）
   所以整次搜索大约只多花十几毫秒*/
let USE_DEEP_PLAN = true;  // 关掉就退回原来的「当+ 下一块」两步评
let BOT_DEPTH = 6;          // 当前+ 5 块后
let BOT_BEAM = 8;           // 每层保留的路线数
let BOT_TERM_W = 0.85;      // 终局场地分的权重 = 只看各层加权和）
let BOT_HOLD_EDGE = 1;      // 换牌要比不换多赢几分才换：调小（可以负数 更爱Hold
let BOT_HOLD_DEEP = false;  // 深搜里也开一条暂存支线（实测被上面的两步比较完全覆盖，留着可开
let BOT_HOLD_MARGIN = 1.5;  // 换牌要多赢这么多分才换，避免来回抖动
const BOT_LAYER_W = [1, 0.72, 0.52, 0.38, 0.28, 0.2, 0.14];
function botDeepPlan(state){
  const pcs = botBuildSearchQueue(state, 7);
  // 队列比搜索深度短时补最后一块兜底：暂存支线比普通支线多看一块，不能因为取不到牌就整条消
  while(pcs.length < BOT_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const reach0 = botReachSet(state.board, state.cur);
  const hs0 = botHoleState(state.board);
  let beam = [{
    board: state.board, hold: state.hold, canHold: state.canHold,
    piece: pcs[0], qi: 1, sum: 0, plan: null, hs: hs0
  }];
  for(let lv=0; lv<BOT_DEPTH; lv++){
    const g0 = botGarbage;
    if(lv > 0) botGarbage = 0;                 // 垃圾只影响当前这一
    const next = [];
    const cap = lv === 0 ? 48 : 10;            // 第一层全看，深层每节点只留最优几
    for(const node of beam){
      if(!node.piece) continue;
      /* 暂存支线（只在根层）：把手里这块存进去、立刻打换出来的那块
         以前「要不要暂存」是拿「当+ 下一块」的两步比较硬判的，跟深搜的六步不在一个尺度上
         所以经常出现「换一下明显更好但 BOT 就是不换」。现在暂存就是根层的一条普通支线，
         和别的落点一起走完六块再比总分；能不能换、换出来打哪块，都由同一套评估自己选
         注意只在根层开，且换完canHold 关掉，避免往下层层层暂存（以前就这么死循环过）*/
      const variants = [{ v: node, swap: false }];
      if(BOT_HOLD_DEEP && lv === 0 && node.plan === null && node.canHold && node.hold !== node.piece){
        /* botSequencePlan B 分支同一个坑：暂存位空着时引擎换出来的是真实队列头，
           预判四消把队列头I 摘掉以后 pcs[node.qi] 已经不是它了（见那里的详细注释）*/
        const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !node.hold);
        const t = pqSkip ? ((state.next && state.next[0]) || null) : (node.hold || pcs[node.qi] || null);
        /* 不许「换I 然后直接打掉」：I 是留给井的
           这条以前只拦「当前块I」，所以会出现 S→I + ["hold","hard"] 这种
           「把 I 换进来立着硬降」—G I 停在出生列横着落，顺手1 
           （实测种5 3 手就是这个）。井已经就绪（能直接消四）时才允许换I*/
        const IswapBlocked = !!(botAOnly && t === "I" && botIQuadPotential(node.board) < 0.999);
        if(t && t !== node.piece && !IswapBlocked){
          variants.push({ swap: true, v: {
            board: node.board, hs: node.hs, piece: t,
            qi: pqSkip ? node.qi : (node.hold ? node.qi : node.qi + 1),
            hold: node.piece, canHold: false, plan: null, sum: node.sum
          } });
        }
      }
      for(const vv of variants){
        const v = vv.v;
        const after = pcs[v.qi] || null;
        const cands = botCandidates(v.board, v.piece, after, lv > 0, v.hs);
        if(!cands.length) continue;
        let reachV = null;
        if(lv === 0){
          // 换出来的那块是从标准生成点出来的，不能沿用当前这块的「可达集合
          reachV = (!vv.swap && v.piece === state.cur.type && v.plan === null) ? reach0
            : botReachSet(v.board, { type: v.piece, rot: 0, x: v.piece === "O" ? 4 : 3, y: BUF });
        }
        cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
        for(let i=0; i<cands.length && i<cap; i++){
          const c = cands[i];
          let plan = v.plan || null;
          if(lv === 0){
            // 第一层必须真的走得到（高堆时尤其重要
            const r = reachV[c.rot + "," + c.x];
            if(!r) continue;
            plan = r.path.concat(["hard"]);
            if(vv.swap) plan = ["hold"].concat(plan);
          }
          next.push({
            board: c.sim.grid, hold: v.hold, canHold: true,
            piece: pcs[v.qi] || null, qi: v.qi + 1,
            sum: v.sum + (BOT_LAYER_W[lv] || 0.2) * c.sim.score,
            plan: plan, swapRoot: vv.swap || !!node.swapRoot,
            hs: { cover: c.sim.hs.cover, holes: c.sim.hs.holes, holeW: c.sim.hs.holeW, coverSum: c.sim.hs.coverSum, minCover: c.sim.hs.minCover, dee: c.sim.hs.dee, digOK: false }
          });
        }
      }
    }
    botGarbage = g0;
    if(!next.length) break;
    next.sort(function(a,b){ return b.sum - a.sum; });
    /* 暂存支线每一层都要保底留一条：
       一是根层普通落点有几十个、暂存只有十来个，直接比总分暂存根本进不了前八；
       二是进了前八也会因为第一块不一样、累计分略低，在下一层又被挤出去（实测就是这样，
       hold 使用率直接掉0）。所以给暂存这条线单独留一个名额，让它走完六块再公平比较*/
    const swaps = next.filter(function(n){ return n.swapRoot; });
    const plains = next.filter(function(n){ return !n.swapRoot; });
    beam = plains.slice(0, BOT_BEAM);
    if(swaps.length) beam.push(swaps[0]);
  }
  // 终局：不再看这一手多漂亮，直接对「走完这几块之后的场地」整体评
  const ranked = [];
  for(const node of beam){
    if(!node.plan) continue;
    const term = BOT_TERM_W > 0 ? botBoardScore(node.board, 0, false, node.hs, 0).score : 0;
    ranked.push({ node: node, val: node.sum + BOT_TERM_W * term });
  }
  if(!ranked.length) return null;
  ranked.sort(function(a,b){ return b.val - a.val; });

  const top = ranked[0];
  if(top.node.plan[0] === "hold"){
    // 换牌要赢过「不换里最好的一条」一个明显的余量才换，否则会来回抖动
    const plain = ranked.find(function(r){ return r.node.plan[0] !== "hold"; });
    if(plain && top.val <= plain.val + BOT_HOLD_MARGIN) return plain.node.plan;
    /* 换牌前确认「换进来的那块」有干净落点（用户口径）：没有的话宁可走不换那条。
       实测种子 4：这条分支也会 hold I、把 Z 换出来造洞。 */
    const inc = (state.hold && state.hold !== "I") ? state.hold : ((state.next && state.next[0]) || null);
    let okIn = true;
    if(inc){
      try{ okIn = botTypeCleanCount(state.board, botSurfaceRows(state.board), inc, 1) > 0; }catch(e){ okIn = true; }
    }
    if(!okIn && plain) return plain.node.plan;
    /* 井外还有「只有 I 能填」的缝：不要 hold，用 I 去填 */
    if(botNeedIColumnNow(state.board) && plain) return plain.node.plan;
    botHoldWhy="I2"; return ["hold"];   // 换出来的那块下一拍会重新完整规划
  }
  return top.node.plan;
}
/* ---------- 预览：接下来几块大概落在----------
   第一块按「真正的计划动作」逐条推演（含踢墙、暂存），后面的块用单步最
   （botCandidates 第一名，BOT 自己的评估口径一致）
   结果只用来画外侧框线，不参与任何评分*/
function botPreviewPlace(board, type, rot, x, y){
  const g = board.map(function(row){ return row.slice(); });
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) g[r][c] = type;
  }
  const keep = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!g[r][c]){ full = false; break; }
    if(!full) keep.push(g[r]);
  }
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  return keep;
}
function botPreviewByActions(board, type, startRot, startX, plan, startY){
  let rot = startRot | 0, x = startX;
  /* 起点 y 以前写死 BUF：高地形（SPAWN_UP / Clutch 把块抬高）时预览会从生成区里开始，
     落点算错。调用方给 y 就用给的（练习模式 AI 提示传真实生成位；实验室传当前块 y），
     不给则维持原来的标准生成位。 */
  let y = (typeof startY === "number" && isFinite(startY)) ? startY : BUF;
  for(const a of plan || []){
    if(a === "left" || a === "right"){
      const dx = (a === "left") ? -1 : 1;
      if(botFitsBoard(board, type, rot, x + dx, y)) x += dx;
    } else if(a === "cw" || a === "ccw"){
      const nr = (rot + (a === "cw" ? 1 : 3)) % 4;
      let table = null;
      try{ table = kickTable(type)[String(rot) + String(nr)]; }catch(e){ table = null; }
      if(!table) table = [[0,0]];
      for(const k of table){
        if(botFitsBoard(board, type, nr, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = nr; break; }
      }
    } else if(a === "180" || a === "flip"){
      /* 与 fieldTryRotate(f, 2) 同一口径：O 块原地成功但姿态不变；其余块按 KICK_180
         六段踢墙把 (rot+2)%4 落下，成功时 lastKick 固定 0（不影响落点推演）。
         Hydrogen 根层会产出 "180"，以前这里不认它 → 提示仍按未旋转姿态画，落点错误。 */
      if(type !== "O"){
        const nr180 = (rot + 2) & 3;
        let table180 = null;
        try{ table180 = (typeof KICK_180 !== "undefined" && KICK_180) ? KICK_180[String(rot) + String(nr180)] : null; }catch(e){ table180 = null; }
        if(!table180) table180 = [[0, 0]];
        for(const k of table180){
          if(botFitsBoard(board, type, nr180, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = nr180; break; }
        }
      }
    } else if(a === "soft"){
      if(botFitsBoard(board, type, rot, x, y + 1)) y++;
    } else if(a === "hard"){
      while(botFitsBoard(board, type, rot, x, y + 1)) y++;
      break;
    }
  }
  return { type: type, rot: rot, x: x, y: y };
}
/* 用「真实规划器」算下一块会放哪：临时借用 botPlanActions，算完把被它改动的全局量全部还原
   只在单步模式（截图用）时调用 —每块一次完整规划，正常对局不会走这里*/
function botPreviewNextPlace(board, type, q, holdT, opts){
  opts = opts || {};
  const save = {
    well: botWellCol, wellW: botWellW, goal: botGoal, quads: botGoalQuads, stackUntil: botGoalStackUntil,
    digAt: botGoalDigAt, digHoles: botGoalDigHoles, noDig: botGoalNoDigUntil, side: botGoalSide,
    protect: botProtectWell, tslots: botTSlotsOK, tspot: botTSpotOn, tsnext: botTSlotNext,
    tsbudget: botTSpinBudget, garbage: botGarbage, b2b: botLiveB2B, combo: botLiveCombo,
    flex: botFlexW, probe: botSpawnProbe, prevHS: { h: botPrevHoles, c: botPrevCover, cs: botPrevCoverSum,
      mc: botPrevMinCover, d: botPrevDee, hw: botPrevHoleW },
    linesP: botLastLines.P, linesB: botLastLines.B, lastTS: botLastPlanTSpin, seqTS: botSeqUsedTS
  };
  let plan = null, held = false, plc = null;
  try{
    plan = botPlanActions({
      board: board, hold: holdT || null, next: (q || []).slice(0, 5),
      cur: { type: type, rot: 0, x: (type === "O" ? 4 : 3), y: BUF },
      pieces: 99999, canHold: true,
      /* 挖掘挑战可显式使用 Backfire 专用规划（低堆 + 垃圾波挖掘 + hold）；
         默认 false = 原通用规划器，旧页面行为不变。 */
      backfire: !!opts.backfire
    });
    held = !!(plan && plan[0] === "hold");
    let t = type, x0 = (type === "O") ? 4 : 3, acts = (plan || []).slice();
    if(acts[0] === "hold"){
      const h = holdT || (q || [])[0];
      if(h){ t = h; x0 = (h === "O") ? 4 : 3; acts = acts.slice(1); }
      else acts = [];
    }
    if(acts.length){
      plc = botPreviewByActions(board, t, 0, x0, acts);
    } else {
      /* 计划只有「hold」（换完下一拍才重新规划）：退回单步最优，别画*/
      const cands = botCandidates(board, t, (q || [])[0]);
      if(cands.length){
        cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
        const c = cands[0];
        plc = { type: t, rot: c.rot, x: c.x, y: botDropY(board, t, c.rot, c.x) };
      }
    }
  }catch(e){ plc = null; }
  botWellCol = save.well; botWellW = save.wellW; botGoal = save.goal; botGoalQuads = save.quads;
  botGoalStackUntil = save.stackUntil; botGoalDigAt = save.digAt; botGoalDigHoles = save.digHoles;
  botGoalNoDigUntil = save.noDig; botGoalSide = save.side; botProtectWell = save.protect;
  botTSlotsOK = save.tslots; botTSpotOn = save.tspot; botTSlotNext = save.tsnext;
  botTSpinBudget = save.tsbudget; botGarbage = save.garbage; botLiveB2B = save.b2b; botLiveCombo = save.combo;
  botFlexW = save.flex; botSpawnProbe = save.probe;
  botPrevHoles = save.prevHS.h; botPrevCover = save.prevHS.c; botPrevCoverSum = save.prevHS.cs;
  botPrevMinCover = save.prevHS.mc; botPrevDee = save.prevHS.d; botPrevHoleW = save.prevHS.hw;
  botLastLines.P = save.linesP; botLastLines.B = save.linesB;
  botLastPlanTSpin = save.lastTS; botSeqUsedTS = save.seqTS;
  return plc ? { plc: plc, held: held } : null;
}
function botPreview(board, cur, plan, nextList, holdType, n, usePlanner, opts){
  const out = [];
  if(!cur) return out;
  opts = opts || {};
  let bd = board.map(function(row){ return row.slice(); });
  let q = (nextList || []).slice();
  let holdNow = holdType || null;
  /* ---- 1 块：严格按这一手的真实计划推演（type/rot/x/y 与实际落点一致） ----
     起点 y 优先用 cur.y（高地形下真正生成位可能在 BUF 上方；练习模式 AI 提示、实验室都靠它）；
     以前写死 BUF，高地形落点会算到场地上方 / 与已有方块重叠。 */
  let type = cur.type, startX = cur.x, startRot = cur.rot | 0, acts = (plan || []).slice();
  let startY = (typeof cur.y === "number" && isFinite(cur.y)) ? cur.y : BUF;
  if(!acts.length) return out;
  if(acts[0] === "hold"){
    const h = holdNow || q[0];
    if(!h) return out;
    if(!holdNow) q = q.slice(1);
    type = h;
    /* Hold 换出来的块在**它自己的**生成位出生：调用方可传 opts.holdSpawn（画提示时算好的
       SPAWN_UP / Clutch 位）；没传就保持原来的标准生成位。 */
    const hs = opts.holdSpawn;
    startX = hs ? (hs.x | 0) : ((h === "O") ? 4 : 3);
    startRot = hs ? (hs.rot | 0) : 0;
    startY = hs ? (hs.y | 0) : BUF;
    holdNow = cur.type;                    // 原来的当前块进了暂存
    acts = acts.slice(1);
  }
  /* 计划只有「hold」：这一手不落子，下一拍才会重新规—这时不画预览
     否则会把换出来的块画在出生位上，和实际落点对不上*/
  if(!acts.length) return out;
  const first = botPreviewByActions(bd, type, startRot, startX, acts, startY);
  if(!first || first.y < 0) return out;
  out.push(first);
  bd = botPreviewPlace(bd, first.type, first.rot, first.x, first.y);
  if(n <= 1) return out;

  /* ---- 2 块：预测（单步模式下用真实规划器重算，平时用单步最优） ---- */
  for(let k = 1; k < n; k++){
    const t = q[0];
    if(!t) break;
    let plc = null;
    if(usePlanner){
      const r = botPreviewNextPlace(bd, t, q.slice(1), holdNow);
      if(r && r.plc) plc = r.plc;
    }
    if(!plc){
      const cands = botCandidates(bd, t, q[1]);
      if(!cands.length) break;
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const c = cands[0];
      plc = { type: t, rot: c.rot, x: c.x, y: botDropY(bd, t, c.rot, c.x) };
    }
    if(!plc || plc.y < 0) break;
    out.push(plc);
    bd = botPreviewPlace(bd, plc.type, plc.rot, plc.x, plc.y);
    if(plc.type === t) q = q.slice(1);   // 正常从队列取
    else holdNow = t;                    // 这一块是靠暂存换出来的：t 进了暂存
  }
  return out;
}
/* 计划：对当前块的所有落点做「当+ 下一块」两步评估，必要时先用一次暂*/
/* 诊断包装：只#tslog=1 且手上是 I 时打一行（入口状+ 最终计划）
   包在规划器内部，页面 / Worker 两条路径都能看到*/
/* 预设法（portfolio）：同一局面分别问「通用 / Backfire / VS」三套预设，取模拟落点后
   统一评估最好的一手。只在 state.portfolio 为真时生效；失败返回 null 回退普通路径。 */
function botPortfolioMaxH(grid){
  for(let r=0;r<TOT;r++){ for(let c=0;c<COLS;c++) if(grid[r][c]) return TOT - r; }
  return 0;
}
function botPortfolioGarbageRows(grid){
  let n = 0;
  for(let c=0;c<COLS;c++){
    let seen = false, g = 0;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ seen = true; if(grid[r][c] === "G" || grid[r][c].t === "G") g++; } }
    if(g > 0) n++;
  }
  return n;
}
function botPortfolioPlan(state){
  if(!BOT_PORTFOLIO || !state || !state.cur || !state.board) return null;
  const variants = [
    { tag:"base", backfire:false, vs:false },
    { tag:"bf", backfire:true, vs:false },
    { tag:"vs", backfire:false, vs:true }
  ];
  let best = null;
  for(const v of variants){
    let plan = null;
    try{
      plan = botPlanActions(Object.assign({}, state, {
        portfolio:false, _portfolioInner:true, backfire:!!v.backfire, vs:!!v.vs
      }));
    }catch(e){ plan = null; }
    if(!plan || !plan.length) continue;
    /* hold 开头的计划不能直接用 botPlanEnd 评（换牌后的块型不同）；先保留为兜底 */
    if(plan[0] === "hold"){
      if(!best) best = { plan: plan, score: -1e9, variant: v };
      continue;
    }
    let end = null, sim = null;
    try{
      end = botPlanEnd(state.board, state.cur, plan, state.cur.type);
      if(end) sim = botSimulateAt(state.board, end.rot, end.x, end.y, state.cur.type);
    }catch(e){ sim = null; }
    if(!sim) continue;
    const maxH = botPortfolioMaxH(sim.grid);
    const garb = botPortfolioGarbageRows(sim.grid);
    /* 统一评分：优先不增加洞/低堆；对战额外奖励实际攻击，避免退化成保守生存 */
    let atk = 0;
    try{ atk = attackLines(sim.lines || 0, null, !!botLiveB2B, false, 0); }catch(e){ atk = 0; }
    const score = (sim.score || 0) - (sim.holes || 0) * 260 - maxH * 8 - garb * 25
      + (sim.lines || 0) * 120 + atk * 420;
    if(!best || score > best.score) best = { plan: plan, score: score, variant: v };
  }
  /* P5：把 hold 也作为一个显式候选（之前 hold 计划只做兜底，不参与评分） */
  if(state.canHold){
    const held = state.hold || (state.next && state.next[0]) || null;
    if(held && held !== state.cur.type){
      try{
        const rset = botReachSet(state.board, { type: held, rot: 0, x: held === "O" ? 4 : 3, y: BUF });
        for(const kk in rset){
          const st = rset[kk];
          if(!st || !st.path) continue;
          const y = botDropY(state.board, held, st.rot, st.x);
          if(y < 0) continue;
          const sim = botSimulateAt(state.board, st.rot, st.x, y, held);
          if(!sim) continue;
          let atk = 0;
          try{ atk = attackLines(sim.lines || 0, null, !!botLiveB2B, false, 0); }catch(e){ atk = 0; }
          const maxH = botPortfolioMaxH(sim.grid);
          const garb = botPortfolioGarbageRows(sim.grid);
          const score = (sim.score || 0) - (sim.holes || 0) * 260 - maxH * 8 - garb * 25
            + (sim.lines || 0) * 120 + atk * 420;
          if(!best || score > best.score){
            best = { plan: ["hold"].concat(st.path, ["hard"]), score: score,
              variant: { tag:"hold", backfire:false, vs:true } };
          }
        }
      }catch(e){}
    }
  }
  if(!best) return null;
  /* 用选中的预设再规划一次，恢复规划器全局模式（后续 prefetch / 日志才一致） */
  try{
    botPlanActions(Object.assign({}, state, {
      portfolio:false, _portfolioInner:true, backfire:!!best.variant.backfire, vs:!!best.variant.vs
    }));
  }catch(e){}
  return best.plan;
}

/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 90-entry.js
   对外入口 botPlanActions + 预规划缓存
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4433-4511（共 79 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botPlanActions(state){
  if(state && state.portfolio && !state._portfolioInner){
    const pp = botPortfolioPlan(state);
    if(pp) return pp;
  }
  botCachedPlace = null;          // 每次规划先清空：只有本次搜索真的产出了「下一块」才写回
  let r = botPlanActionsInner(state);
  /* 折叠末尾的连续软降：0G 下"先摆好位置再硬降"和"一格一格软降到底"在多数情况下落点相同，
     但前者只要 1 拍、后者要十几拍（这是"做不成 T-Spin 时还在软降"和整体变慢的来源）。
     ⚠ 但有些软降是**必须的**（要钻到屋檐底下），折叠会改变落点（实测普通消行从 0 涨到 20）。
     所以只在**折叠后终点不变**时才折叠（用 botPlanEnd 真的模拟一遍比较）。 */
  if(r && r.length > 1){
    let i = r.length - 1;
    while(i >= 0 && (r[i] === "soft" || r[i] === "down")) i--;
    if(i < r.length - 1){
      const out = r.slice(0, i + 1);
      if(out.length && out[out.length - 1] === "hard") out.pop();
      out.push("hard");
      let same = false;
      try{
        const a = botPlanEnd(state.board, state.cur, r, state.cur.type);
        const b = botPlanEnd(state.board, state.cur, out, state.cur.type);
        same = !!(a && b && a.rot === b.rot && a.x === b.x && a.y === b.y);
      }catch(e){ same = false; }
      if(same) r = out;
    }
  }
  /* ---------- 「下一块」预规划缓存 ----------
     这一手的落点定了之后，直接把「落子 + 消行」后的盘面算出来，再给真正要出的下一块挑一个落点，
     连同盘面签名 / hold / next[0] 交给页面。下一块出生时这四项全一致 → 页面直接把它翻成动作，
     不用再等一次完整规划（约 150~350ms）。任何一项不一致就丢弃、走正常规划。
     代价只是一次 botCandidates（约 10~20ms），远小于省掉的整次规划。
     ⚠ 只对这一手「不换牌」的计划做：换牌后落的是换进来的那块，用当前块的形状去推会推错。 */
  botCachedPlace = null;
  try{
    if(BOT_PREFETCH && r && r.length && r[0] !== "hold" && state && state.cur && state.next && state.next.length){
      const end = botPlanEnd(state.board, state.cur, r, state.cur.type);
      if(end){
        const sim = botSimulateAt(state.board, end.rot, end.x, end.y, state.cur.type);
        if(sim && sim.grid){
          const nx = state.next[0] || null;
          const n0 = state.next[1] || null;
          if(nx){
            const cs = botCandidates(sim.grid, nx, n0, true, null);
            if(cs && cs.length){
              cs.sort(function(a, b){ return b.sim.score - a.sim.score; });
              botCachedPlace = { type: nx, rot: cs[0].rot, x: cs[0].x,
                                 hold: (state.hold || null), n0: n0, sig: botPlaceSig(sim.grid) };
            }
          }
        }
      }
    }
  }catch(e){ botCachedPlace = null; }
  /* 诊断：返回的是「只有 hold」时，打印是哪个分支决定的（#tslog=1 可见） */
  if(BOT_TS_LOG && r && r.length === 1 && r[0] === "hold"){
    try{
      console.log("[HOLDWHY] " + botHoldWhy + " cur=" + (state && state.cur ? state.cur.type : "?") +
                  " hold=" + (state ? state.hold : "?") + " next=" + (state && state.next ? state.next.slice(0,3).join("") : "?"));
    }catch(e){}
  }
  if(BOT_TS_LOG && botPlanDbgN < 8){
    botPlanDbgN++;
    try{
      console.log("[PDBG] #" + botPlanDbgN + " type=" + (state && state.cur ? state.cur.type : "?") +
                  " side=" + (state ? state.__side : "?") + " pieces=" + (state ? state.pieces : "?") +
                  " aOnly=" + botAOnly + " -> " + JSON.stringify(r));
    }catch(e){}
  }
  if(BOT_TS_LOG && botAOnly && state && state.cur && state.cur.type === "I"){
    try{
      console.log("[IPLAN] pieces=" + (state.pieces !== undefined ? state.pieces : "?") +
                  " goal=" + botGoal + " well=" + botWellCol + " pre=" + botPreQuadOn +
                  " hold=" + state.hold + " canHold=" + state.canHold +
                  " next=" + (state.next || []).join("") + " -> " + JSON.stringify(r));
    }catch(e){}
  }
  return r;
}
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 75-backfire-plan.js
   反噬专用评分与规划（botBackfirePlan2）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4512-4981（共 470 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
/* 预规划命中：把上一块搜索留下的「下一块落点」直接翻成动作，不再跑一次搜索。
   调用方（实验室页）必须先确认是同一局面：盘面签名 / 块型 / hold / next[0] 全一致。
   返回 null = 这个缓存不能用（够不着 / 块型不符），调用方走正常规划。 */
function botPlanCached(state, place){
  if(!place || !state || !state.cur) return null;
  if(state.cur.type !== place.type) return null;
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ return null; }
  const r = reach && reach[place.rot + "," + place.x];
  if(!r) return null;
  return r.path.concat(["hard"]);
}
/* ===== [BF2] Backfire 专用规划 ===== */
/* 垃圾波：底部连续「整行只缺 1 格」的行（缺口同列）。cover=缺口列上方连续实心行数 */
function botBFWave2(board){
  let gapCol = -1, count = 0, topRow = -1;
  for(let r=TOT-1;r>=0;r--){
    let empty = -1, nEmpty = 0;
    for(let c=0;c<COLS;c++){ if(!board[r][c]){ nEmpty++; if(empty < 0) empty = c; } }
    if(nEmpty !== 1) break;
    if(gapCol < 0) gapCol = empty;
    else if(empty !== gapCol) break;
    topRow = r; count++;
  }
  if(count === 0 || gapCol < 0) return null;
  let cover = 0;
  for(let r=topRow-1;r>=0;r--){ if(board[r][gapCol]) cover++; else break; }
  return { col: gapCol, count: count, topRow: topRow, cover: cover, open: cover === 0 };
}
function botBFLayout2(grid){
  const heights = new Array(COLS);
  let maxH = 0;
  for(let c=0;c<COLS;c++){
    let first = -1;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ first = r; break; } }
    heights[c] = (first < 0) ? 0 : (TOT - first);
    if(heights[c] > maxH) maxH = heights[c];
  }
  let bump = 0;
  for(let c=1;c<COLS;c++) bump += Math.abs(heights[c] - heights[c-1]);
  return { heights: heights, maxH: maxH, bump: bump };
}
/* [VS] 布局缓存：botBFScore2 的 vs 分支要反复算同一盘面的 preH（2 层前瞻里 board 是同一个
   p1.grid 对象），按对象引用缓存，纯函数结果不变，只省时间。 */
function botBFLayCached(grid){
  let l = grid.__bfLay;
  if(!l){ l = botBFLayout2(grid); try{ grid.__bfLay = l; }catch(e){} }
  return l;
}
/* 全盘洞格数（轻量：逐列找第一个实心后数空格） */
function botBFHoleCells(grid){
  let n = 0;
  for(let c=0;c<COLS;c++){
    let first = -1;
    for(let r=0;r<TOT;r++){ if(grid[r][c]){ first = r; break; } }
    if(first < 0) continue;
    for(let r=first+1;r<TOT;r++) if(!grid[r][c]) n++;
  }
  return n;
}
/* 轻量硬降+落块+消行（不跑 botBoardScore，用于 2 层前瞻） */
function botBFLightPlace(board, type, rot, x){
  const y = botDropY(board, type, rot, x);
  if(y < 0) return null;
  const grid = board.map(function(row){ return row.slice(); });
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = type;
  }
  let cleared = 0;
  const keep = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
    if(full) cleared++; else keep.push(grid[r]);
  }
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  return { grid: keep, cleared: cleared, y: y };
}
function botBFGapCells(board, wave){
  if(!wave) return 0;
  let n = 0;
  for(let r=wave.topRow;r<TOT;r++) if(board[r][wave.col]) n++;
  return n;
}
/* 这一手每格落下后，所在行离「满」多近：越接近满行给分越高（促进行完成 → 消行降压） */
function botBFFillGain(board, type, rot, x, y){
  let g = 0;
  try{
    for(const p of occupied(type, rot, x, y)){
      const r = p[1], c = p[0];
      if(r < 0 || r >= TOT || c < 0 || c >= COLS) continue;
      let filled = 0;
      for(let cc=0;cc<COLS;cc++) if(board[r][cc]) filled++;
      const after = filled + 1;
      if(after === COLS) g += BOT_BF_SINGLE_W * 0.5;
      else if(after === COLS - 1) g += botBF3Fill9W;   /* [BF3] creep 相位临时用 bf-b 的 900 */
      else if(after === COLS - 2) g += BOT_BF_FILL8_W;
    }
  }catch(e){}
  return g;
}
/* [BF3] 盘面上「含垃圾格 G」的行数（未清掉的垃圾行；lab-sim 里是 "G"，engine.toState 里是 "G"） */
function botBF3GarbRows(board){
  let n = 0;
  for(let r=0;r<TOT;r++){
    const row = board[r];
    for(let c=0;c<COLS;c++){
      const v = row[c];
      if(v === "G" || (v && v.t === "G")){ n++; break; }
    }
  }
  return n;
}
/* [BF3] 每手规划时判定相位；同时把本手生效的权重写进 botBF3* 全局。
   注意：非 trap/creep/safe 时写回的就是 BF2 基线常量 -> 评分与基线逐块一致。 */
/* [BF4] 按「块」推进一次相位判定：窄门控原判 + 滞回 + cover 分带。
   只有 pieces 变化（新块）时才调用；同一块的兜底/紧急重复规划复用上一次结果。 */
function botBF4EvalPhase(board, wave, pieces){
  const lay = botBFLayout2(board);
  const holes = botBFHoleCells(board);
  const garb = botBF3GarbRows(board);
  /* [BFI] 累计垃圾行（近似 taken）：只统计新块之间的正增量 */
  if(garb > botBFILastGarb) botBFITaken += (garb - botBFILastGarb);
  botBFILastGarb = garb;
  /* 基座窄门控（e-planner 原判） */
  const byH = lay.maxH >= BOT_BF3_TRAP_MAXH;
  const byHoles = holes >= BOT_BF3_TRAP_HOLES;
  const byWave = !!BOT_BF3_TRAP_WAVE && !!(wave && wave.cover > 0) &&
    (wave.cover >= BOT_BF3_TRAP_COVER) && (lay.maxH <= BOT_BF3_TRAP_WAVE_MAXH);
  if(byH) botBF3ByH++;
  if(byHoles) botBF3ByHoles++;
  if(byWave) botBF3ByWave++;
  const rawTrap = byH || byHoles || byWave;
  const rawCreep = (lay.maxH >= BOT_BF3_CREEP_MAXH) && (garb >= BOT_BF3_CREEP_GARB);
  if(BOT_BF4_HYST){
    /* trap：危险即进；恢复条件（maxH/洞都降到很低）需连续 N 块才退 */
    if(rawTrap){ botBF4TrapHold = true; botBF4TrapExitStreak = 0; botBF4EnterTrap++; }
    else if(botBF4TrapHold){
      const okExit = (lay.maxH <= BOT_BF4_TRAP_EXIT_MAXH) && (holes <= BOT_BF4_TRAP_EXIT_HOLES);
      botBF4TrapExitStreak = okExit ? (botBF4TrapExitStreak + 1) : 0;
      if(botBF4TrapExitStreak >= BOT_BF4_TRAP_EXIT_N){ botBF4TrapHold = false; botBF4TrapExitStreak = 0; }
    }
    /* creep：trap 保持时被遮蔽；恢复条件需连续 N 块才退 */
    if(!botBF4TrapHold){
      if(rawCreep){ botBF4CreepHold = true; botBF4CreepExitStreak = 0; botBF4EnterCreep++; }
      else if(botBF4CreepHold){
        const okExit = (lay.maxH <= BOT_BF4_CREEP_EXIT_MAXH) && (garb <= BOT_BF4_CREEP_EXIT_GARB);
        botBF4CreepExitStreak = okExit ? (botBF4CreepExitStreak + 1) : 0;
        if(botBF4CreepExitStreak >= BOT_BF4_CREEP_EXIT_N){ botBF4CreepHold = false; botBF4CreepExitStreak = 0; }
      }
    }
    botBF3Trap = !!BOT_BF3_AFIX && botBF4TrapHold;
    botBF3Creep = !botBF3Trap && !!BOT_BF3_CREEP && botBF4CreepHold;
  } else {
    botBF3Trap = !!BOT_BF3_AFIX && !!rawTrap;
    botBF3Creep = !botBF3Trap && !!BOT_BF3_CREEP && !!rawCreep;
  }
  botBF3Safe = false;
  if(botBF3Trap) botBF3TrapPlans++;
  else if(botBF3Creep) botBF3CreepPlans++;
  /* [BFI] cover 分带：f 的单档 = BFI_BANDS=0 时的特例；BFI_BANDS=1 时走三档 ladder + 触发加码 + 相位。 */
  let bfiTier = 0;                     /* 0=基座 1=中 2=高 3=超 */
  let bfiDanger = true;
  if(botBF3Trap && BOT_BF4_BANDS && wave && wave.cover > 0){
    const hiCov = BOT_BF4_HI_COVER;
    if(wave.cover >= hiCov) bfiTier = 2;
    if(BOT_BFI_BANDS){
      if(wave.cover >= BOT_BFI_MID_COVER && wave.cover < hiCov) bfiTier = 1;
      if(BOT_BFI_ULTRA_COVER > 0 && wave.cover >= BOT_BFI_ULTRA_COVER) bfiTier = 3;
      /* 局面「真的危险」判定：任一条件成立 */
      bfiDanger = (holes >= BOT_BFI_REQ_HOLES) || (lay.maxH >= BOT_BFI_REQ_MAXH) ||
        (BOT_BFI_REQ_TAKEN > 0 && botBFITaken >= BOT_BFI_REQ_TAKEN) ||
        (BOT_BFI_REQ_PIECES > 0 && pieces >= BOT_BFI_REQ_PIECES);
      if(BOT_BFI_REQ && bfiTier >= 2 && !bfiDanger) bfiTier = BOT_BFI_REQ_DEMOTE;
      /* 相位组合 */
      if(BOT_BFI_PHASE === 1 && pieces < BOT_BFI_EARLY_PIECES && bfiTier > BOT_BFI_EARLY_CAP) bfiTier = BOT_BFI_EARLY_CAP;
      if(BOT_BFI_PHASE === 2 && botBFITaken < BOT_BFI_TAKEN_MIN && bfiTier > BOT_BFI_TAKEN_CAP) bfiTier = BOT_BFI_TAKEN_CAP;
      if(BOT_BFI_TAKEN_FLOOR > 0 && botBFITaken >= BOT_BFI_TAKEN_FLOOR && bfiTier < BOT_BFI_TAKEN_FLOOR_TIER) bfiTier = BOT_BFI_TAKEN_FLOOR_TIER;
    }
    if(bfiTier === 3){
      botBF4BuriedCoverW = BOT_BFI_ULTRA_BURIED_W;
      botBF4BuryPen = BOT_BFI_ULTRA_BURY_PEN;
      botBF4RescueW = BOT_BFI_ULTRA_RESCUE_W;
      botBF4HiHeightW = BOT_BFI_ULTRA_HIHEIGHT_W;
    } else if(bfiTier === 2){
      botBF4BuriedCoverW = BOT_BF4_HI_BURIED_W;
      botBF4BuryPen = BOT_BF4_HI_BURY_PEN;
      botBF4RescueW = BOT_BF4_HI_RESCUE_W;
      botBF4HiHeightW = BOT_BF4_HI_HIHEIGHT_W;
    } else if(bfiTier === 1){
      botBF4BuriedCoverW = BOT_BFI_MID_BURIED_W;
      botBF4BuryPen = BOT_BFI_MID_BURY_PEN;
      botBF4RescueW = BOT_BFI_MID_RESCUE_W;
      botBF4HiHeightW = BOT_BFI_MID_HIHEIGHT_W;
    }
    if(bfiTier > 0){
      /* A3/A4 独立加码：不满足危险条件时该组单独回落基座 */
      if(bfiTier >= 2 && BOT_BFI_A3_REQ && !bfiDanger){
        botBF4RescueW = BOT_BF_RESCUE_W;
        botBF4HiHeightW = BOT_BF_HIHEIGHT_W;
      }
      if(bfiTier >= 2 && BOT_BFI_A4_REQ && !bfiDanger){
        botBF4BuriedCoverW = BOT_BF_BURIED_COVER_W;
        botBF4BuryPen = BOT_BF_BURY_PEN;
      }
      botBF4HiCoverPlans++;
      botBFITierPlans[bfiTier]++;
      if(BOT_BFI_LOG) botBFILastTier = bfiTier;
    }
  }
}
function botBF3SetPhase(board, wave, pieces){
  botBF3Trap = false; botBF3Creep = false; botBF3Safe = false;
  /* [BF4] A3/A4 权重先回落基座值；cover 分带按本手 cover 覆盖 */
  botBF4BuriedCoverW = BOT_BF_BURIED_COVER_W;
  botBF4BuryPen = BOT_BF_BURY_PEN;
  botBF4RescueW = BOT_BF_RESCUE_W;
  botBF4HiHeightW = BOT_BF_HIHEIGHT_W;
  if(BOT_BF3_ADAPT){
    const pc = pieces | 0;
    if(pc < botBF4LastPieces){          /* pieces 变小 = 新对局：清空滞回记忆与诊断计数 */
      botBF4TrapHold = false; botBF4CreepHold = false;
      botBF4TrapExitStreak = 0; botBF4CreepExitStreak = 0;
      botBF4TrapPlans = 0; botBF4CreepPlans = 0; botBF4HiCoverPlans = 0;
      botBF4EnterTrap = 0; botBF4EnterCreep = 0;
      botBF3ByH = 0; botBF3ByHoles = 0; botBF3ByWave = 0;
      botBF4LastPieces = -1;
      botBFITaken = 0; botBFILastGarb = 0; botBFITierPlans = [0, 0, 0, 0];
      botBFKPlans = 0; botBFKHoldEligible = 0; botBFKHoldPlans = 0;
    }
    if(pc !== botBF4LastPieces){        /* 新块才推进一次（同一块重复规划不重复计数） */
      botBF4LastPieces = pc;
      botBF4EvalPhase(board, wave, pc);
    }
    if(!botBF3Trap && !botBF3Creep){
      botBF3Safe = !!BOT_BF3_SAFEFIRE && botBFLayout2(board).maxH <= BOT_BF3_SAFE_MAXH && !wave;
      if(botBF3Safe) botBF3SafePlans++;
    }
  }
  botBF3TopSoft = botBF3Creep ? BOT_BF3_CREEP_TOPSOFT : BOT_BF_TOP_SOFT;
  botBF3HeightW = botBF3Creep ? BOT_BF3_CREEP_HEIGHT_W : BOT_BF_HEIGHT_W;
  botBF3Fill9W  = botBF3Creep ? BOT_BF3_CREEP_FILL9_W  : BOT_BF_FILL9_W;
  botBF3Plans++;
  if(BOT_BF4_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      console.log("[BF4] plans=" + botBF3Plans + " trapPlans=" + botBF3TrapPlans +
        " creepPlans=" + botBF3CreepPlans + " safePlans=" + botBF3SafePlans +
        " hiCover=" + botBF4HiCoverPlans + " enterTrap=" + botBF4EnterTrap +
        " enterCreep=" + botBF4EnterCreep + " trapHold=" + (botBF4TrapHold?1:0) +
        " creepHold=" + (botBF4CreepHold?1:0));
    }catch(e){}
  }
  if(BOT_BFI_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      console.log("[BFI] plans=" + botBF3Plans + " tier0=" + botBFITierPlans[0] +
        " tier1=" + botBFITierPlans[1] + " tier2=" + botBFITierPlans[2] + " tier3=" + botBFITierPlans[3] +
        " taken~=" + botBFITaken);
    }catch(e){}
  }
  if(BOT_BF3_LOG === 2){
    try{
      const lay = botBFLayout2(board);
      console.log("[BF3P] p=" + (pieces|0) + " trap=" + (botBF3Trap?1:0) +
        " creep=" + (botBF3Creep?1:0) + " safe=" + (botBF3Safe?1:0) +
        " maxH=" + lay.maxH + " holes=" + botBFHoleCells(board) + " garb=" + botBF3GarbRows(board) +
        (wave ? " wave=" + wave.cover + "/" + wave.count : " wave=-"));
    }catch(e){}
  }
  if(BOT_BF3_LOG === 1 && (botBF3Plans % 100 === 0)){
    try{
      const lay = botBFLayout2(board);
      console.log("[BF3] plans=" + botBF3Plans + " trap=" + botBF3TrapPlans +
        "(byH=" + botBF3ByH + ",byHoles=" + botBF3ByHoles + ",byWave=" + botBF3ByWave + ")" +
        " creep=" + botBF3CreepPlans + " safe=" + botBF3SafePlans +
        " maxH=" + lay.maxH + " holes=" + botBFHoleCells(board) +
        (wave ? " waveCov=" + wave.cover + "/cnt" + wave.count : " wave=-"));
    }catch(e){}
  }
}
function botBFScore2(board, grid, cleared, wave, vs){
  const lay = botBFLayout2(grid);
  /* [BF3] trap 相位才需要「落子/消行前」布局（A1/A2/A3 用）；非 trap 不算，保持基线路径。
     [VS] 对战路径（vs=true）的 preH 只服务「高压自救」，cleared>0 才算（性能）。 */
  const preH = (botBF3Trap || (vs && cleared > 0)) ? botBFLayCached(board).maxH : -1;
  const afix = botBF3Trap;                 // trap 相位：A1/A2/A3/A4
  let sc = 0;
  const bfHolesAfter = botBFHoleCells(grid);
  sc -= bfHolesAfter * BOT_BF_HOLE_W;
  /* [BFK] 高堆相位新造洞加罚：只罚「相对落子前新增」的洞格（旧洞不算新增），默认关。 */
  if(BOT_BFK_HH_PEN > 0 && lay.maxH >= BOT_BFK_HH_MIN){
    const bfNewHoles = bfHolesAfter - botBFHoleCells(board);
    if(bfNewHoles > 0) sc -= bfNewHoles * BOT_BFK_HH_PEN;
  }
  sc -= Math.max(0, lay.maxH - botBF3TopSoft) * botBF3HeightW;   // [BF3] creep 相位临时用 b 权重
  if(vs && lay.maxH > BOT_VS_HI_H) sc -= (lay.maxH - BOT_VS_HI_H) * BOT_VS_HI_W;   // [VS] 外部垃圾下压低堆高
  if(afix && BOT_BF3_A3 && preH > 9) sc -= (preH - 9) * botBF4HiHeightW;   /* [BF4] 分带可换激进值 */   // [A3] 高压段额外高度罚
  sc -= lay.bump * 6;
  sc += cleared * BOT_BF_CLEAR_W;
  if(cleared === 1) sc += BOT_BF_SINGLE_W;
  /* [A1] Backfire 自伤模型（仅 trap）：本手打出的攻击下一块变垃圾行抬回自己，
     落点越高，随机缺口越可能埋进自家堆（cover>0）-> 挖不动。 */
  if(afix && BOT_BF3_A1 && !(vs && BOT_VS_NOA1)){   /* [VS] 对战攻击不回收成自家垃圾：关 A1 */
    let selfAtk = 0;
    if(cleared === 2) selfAtk = 1;
    else if(cleared === 3) selfAtk = 2;
    else if(cleared >= 4) selfAtk = 4;
    if(selfAtk > 0){
      const riskH = Math.max(preH, lay.maxH);
      if(riskH > BOT_BF_QUAD_SAFE_H){
        sc -= selfAtk * (riskH - BOT_BF_QUAD_SAFE_H) * BOT_BF_ATK_RISK_W;
      }
    }
  }
  if(cleared >= 4){
    if(vs && BOT_VS_NOA1){
      /* [VS] 对战攻击不回收成自家垃圾：高堆四消不再按自伤罚（BOT_VS_QUAD_PEN 默认 0） */
      if(lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;
      else sc -= BOT_VS_QUAD_PEN;
    } else if(afix && BOT_BF3_A2){
      /* [A2] 四消安全判定看「消行前」高度（backfire 的 cover 由旧堆高度决定；原版看消后高度会漏判） */
      if(preH <= BOT_BF_QUAD_SAFE_H && lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;
      else sc -= BOT_BF_QUAD_PEN;
    } else {
      if(lay.maxH <= BOT_BF_QUAD_SAFE_H) sc += 400;       /* 低堆四消＝安全火力 */
      else sc -= BOT_BF_QUAD_PEN;                          /* 高堆四消＝再吃一波垃圾 */
    }
  }
  /* [BF3] safe 相位：低堆无波时给四消一点点安全火力奖励（默认关） */
  if(botBF3Safe && cleared >= 4) sc += BOT_BF3_SAFEFIRE_W;
  /* [A3] 高压自救（仅 trap）：>=10 行时消行是唯一降压手段，额外强奖励 */
  if(afix && BOT_BF3_A3 && preH >= 10 && cleared > 0) sc += cleared * (preH - 7) * botBF4RescueW;   /* [BF4] 分带 */
  /* [VS] 外部垃圾下「高压自救」始终生效（不只在 trap）：>=10 行时消行是唯一降压手段 */
  if(vs && !afix && BOT_VS_A3 && preH >= BOT_VS_RESCUE_H && cleared > 0)
    sc += cleared * (preH - (BOT_VS_RESCUE_H - 3)) * BOT_VS_RESCUE_W;
  /* 垃圾波处理优先级最高 */
  if(wave){
    const nw = botBFWave2(grid);
    const postN = nw ? nw.count : 0;
    const postCover = nw ? nw.cover : 0;
    const rowCut = wave.count - postN;
    const coverCut = wave.cover - postCover;
    sc += rowCut * (vs ? BOT_VS_DIG_W : BOT_BF_DIG_W);                       /* [VS] 强化挖垃圾波 */
    if(coverCut > 0) sc += coverCut * (vs ? BOT_VS_COVER_W : BOT_BF_COVER_W);
    if((afix && BOT_BF3_A4) || (vs && BOT_VS_A4)){
      /* [A4] 被埋波（trap 或 [VS] 对战）：唯一出路是单消剥 cover，重奖；
         同时严禁继续加高缺口列（否则 cover 只增不减）。 */
      const buriedW = (vs && !afix) ? BOT_VS_BURIED_COVER_W : botBF4BuriedCoverW;   /* [BF4] 分带 */
      const buryPen = (vs && !afix) ? BOT_VS_BURY_PEN : botBF4BuryPen;              /* [BF4] 分带 */
      if(coverCut > 0) sc += coverCut * buriedW;
      if(nw && nw.col === wave.col && nw.cover > wave.cover) sc -= buryPen;
    }
    if(wave.open){
      const before = botBFGapCells(board, wave), after = botBFGapCells(grid, wave);
      sc += (after - before) * (vs ? BOT_VS_GAPFILL_W : BOT_BF_GAPFILL_W);   /* [VS] */
      if(after <= before && rowCut <= 0) sc -= 400;       /* 开口的波却不填缺口：浪费 */
    } else if(coverCut <= 0 && cleared <= 0){
      const before = botBFGapCells(board, wave), after = botBFGapCells(grid, wave);
      if(after > before) sc -= 900;
    }
    const covBefore = wave.cover, covAfter = (nw && nw.col === wave.col) ? nw.cover : 0;
    if(covAfter > covBefore) sc -= 1500;
  }
  if(lay.maxH > BOT_BF_MAXH_HARD) sc -= 1e6;
  return sc;
}
function botBackfirePlan2(state){
  if(!BOT_BF_MODE || !state || !state.cur || !state.board || !state.backfire) return null;
  botBFOn = true;
  botBFKPlans++;
  botBFKLogTick();
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ reach = null; }
  if(!reach) return null;
  const wave = botBFWave2(state.board);
  botBF3SetPhase(state.board, wave, state.pieces);   /* [BF3] 每手规划时判定相位（trap/creep/safe） */
  const nxt = (state.next && state.next[0]) || null;
  let best = null, bestSc = -1e18;
  for(const k in reach){
    const st = reach[k];
    const p1 = botBFLightPlace(state.board, state.cur.type, st.rot, st.x);
    if(!p1) continue;
    let sc = botBFScore2(state.board, p1.grid, p1.cleared, wave)
      + botBFFillGain(state.board, state.cur.type, st.rot, st.x, p1.y);
    /* 2 层前瞻：用下一块的最佳落点评估这一手的后续 */
    if(BOT_BF_2PLY && nxt){
      let best2 = -1e18;
      const wave2 = botBFWave2(p1.grid);
      const spawnX = nxt === "O" ? 4 : 3;
      let reach2 = null;
      try{ reach2 = botReachSet(p1.grid, { type: nxt, rot: 0, x: spawnX, y: BUF }); }catch(e){ reach2 = null; }
      if(reach2){
        let cnt = 0;
        for(const k2 in reach2){
          if(cnt++ > 60) break;
          const st2 = reach2[k2];
          const p2 = botBFLightPlace(p1.grid, nxt, st2.rot, st2.x);
          if(!p2) continue;
          const sc2 = botBFScore2(p1.grid, p2.grid, p2.cleared, wave2)
            + botBFFillGain(p1.grid, nxt, st2.rot, st2.x, p2.y);
          if(sc2 > best2) best2 = sc2;
        }
      }
      if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
    }
    if(sc > bestSc){ bestSc = sc; best = st; }
  }
  /* ===== [BFK] 换牌支线 =====
     held = 暂存块（空则抽队列第一块）；held === cur.type 时换牌无意义，跳过。
     换牌后执行层会先 doHold→spawn(held)，held 从标准生成位 (rot0, x, BUF) 出生；
     所以 reachH 也从该出生位枚举，返回 ["hold"].concat(path,["hard"])。
     换牌后的下一块：有暂存 → next[0]（队列不变）；无暂存 → next[1]（next[0] 被抽到手上）。 */
  if(BOT_BFK_HOLD && state.canHold){
    const held = state.hold || ((state.next && state.next[0]) || null);
    if(held && held !== state.cur.type){
      botBFKHoldEligible++;
      const nxtH = state.hold ? ((state.next && state.next[0]) || null)
                              : ((state.next && state.next[1]) || null);
      const spawnXH = held === "O" ? 4 : 3;
      let reachH = null;
      try{ reachH = botReachSet(state.board, { type: held, rot: 0, x: spawnXH, y: BUF }); }catch(e){ reachH = null; }
      let bestH = null, bestHSc = -1e18;
      if(reachH){
        for(const kh in reachH){
          const sth = reachH[kh];
          const ph = botBFLightPlace(state.board, held, sth.rot, sth.x);
          if(!ph) continue;
          let sc = botBFScore2(state.board, ph.grid, ph.cleared, wave)
            + botBFFillGain(state.board, held, sth.rot, sth.x, ph.y);
          if(BOT_BF_2PLY && nxtH){
            let best2 = -1e18;
            const wave2 = botBFWave2(ph.grid);
            const spawnX2 = nxtH === "O" ? 4 : 3;
            let reach2 = null;
            try{ reach2 = botReachSet(ph.grid, { type: nxtH, rot: 0, x: spawnX2, y: BUF }); }catch(e){ reach2 = null; }
            if(reach2){
              let cnt = 0;
              for(const k2 in reach2){
                if(cnt++ > 60) break;
                const st2 = reach2[k2];
                const p2 = botBFLightPlace(ph.grid, nxtH, st2.rot, st2.x);
                if(!p2) continue;
                const sc2 = botBFScore2(ph.grid, p2.grid, p2.cleared, wave2)
                  + botBFFillGain(ph.grid, nxtH, st2.rot, st2.x, p2.y);
                if(sc2 > best2) best2 = sc2;
              }
            }
            if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
          }
          if(sc > bestHSc){ bestHSc = sc; bestH = sth; }
        }
      }
      if(bestH && bestHSc > bestSc + BOT_BFJ_HOLD_MARGIN){
        const pathH = (bestH.path && bestH.path.length) ? bestH.path.slice() : [];
        pathH.push("hard");
        botWellCol = -1;
        botGoal = "bf";
        botBFKHoldPlans++;
        botBFKLogTick();
        return ["hold"].concat(pathH);
      }
    }
  }
  if(!best) return null;
  const path = (best.path && best.path.length) ? best.path.slice() : [];
  path.push("hard");
  botWellCol = -1;
  botGoal = "bf";
  return path;
}
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 80-vs-plan.js
   对战专用规划（botVsPlan）
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：4982-5091（共 110 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
function botVsPlan(state){
  /* [VS] 对战模式（state.vs 且非 backfire）：复用 Backfire 专用规划器。
     与 botBackfirePlan2 的差异全部由传进 botBFScore2 的 vs=true 生效（见 [VS] 开关段）。 */
  if(!BOT_VS_MODE || !BOT_BF_MODE || !state || !state.cur || !state.board) return null;
  if(state.backfire || !state.vs) return null;
  botBFOn = true;
  botBFKPlans++;
  botBFVsPlans++;
  botBFKLogTick();
  botBFVsLogTick();
  let reach = null;
  try{ reach = botReachSet(state.board, state.cur); }catch(e){ reach = null; }
  if(!reach) return null;
  const wave = botBFWave2(state.board);
  botBF3SetPhase(state.board, wave, state.pieces);   /* [BF3] 每手规划时判定相位（trap/creep/safe） */
  const nxt = (state.next && state.next[0]) || null;
  let best = null, bestSc = -1e18;
  for(const k in reach){
    const st = reach[k];
    const p1 = botBFLightPlace(state.board, state.cur.type, st.rot, st.x);
    if(!p1) continue;
    let sc = botBFScore2(state.board, p1.grid, p1.cleared, wave, true)
      + botBFFillGain(state.board, state.cur.type, st.rot, st.x, p1.y);
    /* 2 层前瞻：用下一块的最佳落点评估这一手的后续 */
    if(BOT_BF_2PLY && nxt){
      let best2 = -1e18;
      const wave2 = botBFWave2(p1.grid);
      const spawnX = nxt === "O" ? 4 : 3;
      let reach2 = null;
      try{ reach2 = botReachSet(p1.grid, { type: nxt, rot: 0, x: spawnX, y: BUF }); }catch(e){ reach2 = null; }
      if(reach2){
        let cnt = 0;
        for(const k2 in reach2){
          if(cnt++ > 60) break;
          const st2 = reach2[k2];
          const p2 = botBFLightPlace(p1.grid, nxt, st2.rot, st2.x);
          if(!p2) continue;
          const sc2 = botBFScore2(p1.grid, p2.grid, p2.cleared, wave2, true)
            + botBFFillGain(p1.grid, nxt, st2.rot, st2.x, p2.y);
          if(sc2 > best2) best2 = sc2;
        }
      }
      if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
    }
    if(sc > bestSc){ bestSc = sc; best = st; }
  }
  /* ===== [BFK] 换牌支线 =====
     held = 暂存块（空则抽队列第一块）；held === cur.type 时换牌无意义，跳过。
     换牌后执行层会先 doHold→spawn(held)，held 从标准生成位 (rot0, x, BUF) 出生；
     所以 reachH 也从该出生位枚举，返回 ["hold"].concat(path,["hard"])。
     换牌后的下一块：有暂存 → next[0]（队列不变）；无暂存 → next[1]（next[0] 被抽到手上）。 */
  if(BOT_BFK_HOLD && state.canHold){
    const held = state.hold || ((state.next && state.next[0]) || null);
    if(held && held !== state.cur.type){
      botBFKHoldEligible++;
      const nxtH = state.hold ? ((state.next && state.next[0]) || null)
                              : ((state.next && state.next[1]) || null);
      const spawnXH = held === "O" ? 4 : 3;
      let reachH = null;
      try{ reachH = botReachSet(state.board, { type: held, rot: 0, x: spawnXH, y: BUF }); }catch(e){ reachH = null; }
      let bestH = null, bestHSc = -1e18;
      if(reachH){
        for(const kh in reachH){
          const sth = reachH[kh];
          const ph = botBFLightPlace(state.board, held, sth.rot, sth.x);
          if(!ph) continue;
          let sc = botBFScore2(state.board, ph.grid, ph.cleared, wave, true)
            + botBFFillGain(state.board, held, sth.rot, sth.x, ph.y);
          if(BOT_BF_2PLY && nxtH){
            let best2 = -1e18;
            const wave2 = botBFWave2(ph.grid);
            const spawnX2 = nxtH === "O" ? 4 : 3;
            let reach2 = null;
            try{ reach2 = botReachSet(ph.grid, { type: nxtH, rot: 0, x: spawnX2, y: BUF }); }catch(e){ reach2 = null; }
            if(reach2){
              let cnt = 0;
              for(const k2 in reach2){
                if(cnt++ > 60) break;
                const st2 = reach2[k2];
                const p2 = botBFLightPlace(ph.grid, nxtH, st2.rot, st2.x);
                if(!p2) continue;
                const sc2 = botBFScore2(ph.grid, p2.grid, p2.cleared, wave2, true)
                  + botBFFillGain(ph.grid, nxtH, st2.rot, st2.x, p2.y);
                if(sc2 > best2) best2 = sc2;
              }
            }
            if(best2 > -1e17) sc += BOT_BF_2PLY_W * best2;
          }
          if(sc > bestHSc){ bestHSc = sc; bestH = sth; }
        }
      }
      if(bestH && bestHSc > bestSc + BOT_BFJ_HOLD_MARGIN){
        const pathH = (bestH.path && bestH.path.length) ? bestH.path.slice() : [];
        pathH.push("hard");
        botWellCol = -1;
        botGoal = "bf";
        botBFKHoldPlans++;
        botBFVsHoldPlans++;
        botBFKLogTick();
        return ["hold"].concat(pathH);
      }
    }
  }
  if(!best) return null;
  const path = (best.path && best.path.length) ? best.path.slice() : [];
  path.push("hard");
  botWellCol = -1;
  botGoal = "bf";
  return path;
}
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
/* ============================================================================
   BOT 规划器模块（片段，不独立运行）— 35-ts-exec-routes.js
   可达集/落地模拟/应急/T-Spin 计划与路线搜索
   ----------------------------------------------------------------------------
   拆分前单体源文件行号（历史对照）：5810-6445（共 636 行）
   由 tools/build.mjs 按 src/shared/bot/manifest.json 的顺序拼接；
   拼接后注入页面的 BOT-BEGIN…BOT-END 标记之间（Worker 要读整段原文）。
   修改请改本文件，不要改页面/生成物。
   ============================================================================ */
let botReachKeyBoard = null, botReachKeyStr = "", botReachVal = null;
function botReachSet(board, cur){
  const sig = cur.type + "|" + cur.rot + "|" + cur.x + "|" + cur.y;
  if(botReachKeyBoard === board && botReachKeyStr === sig && botReachVal) return botReachVal;
  const r = botReachSetRaw(board, cur);
  botReachKeyBoard = board; botReachKeyStr = sig; botReachVal = r;
  return r;
}
function botReachSetRaw(board, cur){
  const t = cur.type;
  const key = function(rot, x, y){ return rot + "," + x + "," + y; };
  const seen = {}; seen[key(cur.rot, cur.x, cur.y)] = 1;
  const q = [{ rot: cur.rot, x: cur.x, y: cur.y, path: [] }];
  const out = {};
  let guard = 0;
  while(q.length && guard++ < 3000){
    const s = q.shift();
    const k = s.rot + "," + s.x;
    if(!out[k]) out[k] = s;                        // BFS 先到先得 = 最短序
    if(s.path.length >= 14) continue;
    const push = function(rot, x, y, act){
      const kk = key(rot, x, y);
      if(seen[kk]) return;
      seen[kk] = 1;
      q.push({ rot: rot, x: x, y: y, path: s.path.concat([act]) });
    };
    if(botFitsBoard(board, t, s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left");
    if(botFitsBoard(board, t, s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right");
    if(botFitsBoard(board, t, s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft");
    for(const dir of [1, -1]){
      const to = (s.rot + dir + 4) % 4;
      const table = kickTable(t)[String(s.rot) + String(to)] || [[0,0]];
      for(const kk of table){
        if(botFitsBoard(board, t, to, s.x + kk[0], s.y + kk[1])){
          push(to, s.x + kk[0], s.y + kk[1], dir === 1 ? "cw" : "ccw");
          break;                                   // 游戏里也只取第一个放得下的踢墙偏
        }
      }
    }
  }
  return out;
}

/* ---------- T-Spin 角判+ 快速旋转入位搜索（只枚举「已经落地的 T 槽」再反推---------- */
function botCellFilled(board, r, c){
  /* 和 engine cellState(861-864) 完全一致：墙 / 地板 / 越界算实心，棋盘上方(r<0)算空。
     以前 r<0 也算实心，贴顶的角会多算一个（虽然实测样本没触发，但 T-Spin 守卫要同款）。 */
  if(c < 0 || c >= COLS || r >= TOT) return true;
  if(r < 0) return false;
  return !!board[r][c];
}
function botTCorners(board, rot, x, y){
  const cr = y + 1, cc = x + 1;
  const f00 = botCellFilled(board, cr-1, cc-1), f01 = botCellFilled(board, cr-1, cc+1);
  const f10 = botCellFilled(board, cr+1, cc-1), f11 = botCellFilled(board, cr+1, cc+1);
  let filled = 0;
  if(f00) filled++;
  if(f01) filled++;
  if(f10) filled++;
  if(f11) filled++;
  /* 本来 corners/frontIdx 两个数组都是新建的；这里按 rot 直接取对应的两个角 */
  let frontBoth;
  if(rot === 0) frontBoth = f00 && f01;
  else if(rot === 1) frontBoth = f01 && f11;
  else if(rot === 2) frontBoth = f10 && f11;
  else frontBoth = f00 && f10;
  return { filled: filled, frontBoth: frontBoth };
}
/* 在 (rot,x,y) 落一块并评估。type 省略时按 T（T-Spin 评估器就是这么用的）。
   ⚠ 以前这里把 "T" 写死了，而 CAND0 的兜底枚举是把「当前块」的 rot/x/y 传进来的 ——
   非 T 块会被按 T 去 fits / 占格 / 评分，兜底等于瞎选（这也是「没有干净落点时乱放」的一个来源）。 */
function botSimulateAt(board, rot, x, y, type){
  const t = type || "T";
  if(!botFitsBoard(board, t, rot, x, y)) return null;
  const grid = board.map(function(row){ return row.slice(); });
  for(const p of occupied(t, rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = t;
  }
  let cleared = 0;
  const remain = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
    if(full) cleared++; else remain.push(grid[r]);
  }
  while(remain.length < TOT) remain.unshift(new Array(COLS).fill(0));
  // 和普通落点用同一套地形评估（withTSpot=false：这里若再去T 槽会递归
  const st = botBoardScore(remain, cleared, false);
  const nB2B = cleared > 0 ? true : botLiveB2B;   // T-Spin 消行算「难消」，B2B 成立
  const nCombo = cleared > 0 ? Math.min(20, botLiveCombo + 1) : 0;
  return { b2b: nB2B, combo: nCombo, lines: cleared, grid: remain, score: st.score, holes: st.holes, holeDepth: st.cover, holeW: st.holeW };
}
/* 【最后兜底：最小伤害落点】挖洞期 / 高堆应急时，正常挑选链全失败会退回 `["hard"]`
   （从出生列原地硬降），在锯齿状高堆上那一手能造 6~17 个洞（挖掘审计 F1/F3/F4）。
   这里在全部可达落点里按「不增加洞上方覆盖 > 不增加洞数 > 落完不更高」挑一个，
   实在找不到可达落点才让调用方用 ["hard"]。 */
function botEmergencyPlace(state){
  try{
    if(!state || !state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs0 = botHoleState(state.board);
    let best = null, bestKey = null;
    for(const k in reach){
      const st = reach[k];
      let y = st.y;
      while(botFitsBoard(state.board, state.cur.type, st.rot, st.x, y + 1)) y++;
      const sim = botSimulateAt(state.board, st.rot, st.x, y, state.cur.type);
      if(!sim) continue;
      const dCover = sim.hs.coverSum - hs0.coverSum;
      const dHole = sim.holes - hs0.holes;
      const mh = botMaxHeight(sim.grid);
      const key = [dCover > 0 ? 1 : 0, dCover, dHole > 0 ? 1 : 0, dHole, mh];
      let better = !bestKey;
      if(!better){
        for(let i = 0; i < key.length; i++){
          if(key[i] !== bestKey[i]){ better = key[i] < bestKey[i]; break; }
        }
      }
      if(better){ bestKey = key; best = st; }
    }
    return best ? best.path.concat(["hard"]) : null;
  }catch(e){ return null; }
}
/* 把一串联动作T 上模拟一遍，返回终点 {rot,x,y}；中途走不通返null
   用来校验 botRouteToTSpin 生成的计划是否真的能到目标位 —之前不校验，
   会出算出的终点能2 行、但动作序列根本走不到那（用户实测到转错"）*/
/* 模拟一串动作，返回落点 (rot,x,y)。type 省略时用 cur.type（以前写死 "T"，
   非 T 块的模拟会按 T 的踢墙/形状算 → "折叠末尾软降" 那条判断对所有非 T 块都是错的）。 */
function botPlanEnd(board, cur, plan, type){
  if(!cur || !plan || !plan.length) return null;
  const tt = type || cur.type || "T";
  let rot = cur.rot, x = cur.x, y = cur.y;
  for(let i=0;i<plan.length;i++){
    const a = plan[i];
    if(a === "cw" || a === "ccw"){
      const to = (a === "cw") ? (rot + 1) % 4 : (rot + 3) % 4;
      const table = kickTable(tt)[String(rot) + String(to)] || [[0,0]];
      let ok = false;
      for(let t=0;t<table.length;t++){
        const k = table[t];
        if(botFitsBoard(board, tt, to, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = to; ok = true; break; }
      }
      if(!ok) return null;
    } else if(a === "left" || a === "right"){
      const nx = x + (a === "right" ? 1 : -1);
      if(!botFitsBoard(board, tt, rot, nx, y)) return null;
      x = nx;
    } else if(a === "soft" || a === "down"){
      if(!botFitsBoard(board, tt, rot, x, y + 1)) return null;
      y++;
    } else if(a === "hard" || a === "drop"){
      while(botFitsBoard(board, tt, rot, x, y + 1)) y++;
    } else {
      return null;                                  /* hold 等动作不在模拟范围内 */
    }
  }
  return { rot: rot, x: x, y: y };
}
/* 【T-Spin 计划守卫（引擎同款）】判断一条计划执行完以后，engine 的 detectSpin 会不会真的判 T-Spin。
   来历：botRouteToTSpin 失败时回退的 botPlanRoute 只保证「到达终点」，不保证最后一手是旋转；
   engine 的 hardDrop 若在空中还有位移会把 lastAction 改成 "drop" → 判定 false。
   232 个真实盘面扫描里 atk≥4 的 187 个计划有 18 个是这种「转了却不是 T-Spin」的假计划。
   返回 {rot,x,y,mini,ki}；不满足 engine 判定时返回 null。 */
function botPlanSpinOK(board, cur, plan){
  const type = (cur && cur.type) || "T";
  if(type !== "T" || !plan || !plan.length) return null;
  /* ① 跳过末尾 hard/drop 后，最后一步必须是 cw/ccw（engine lastAction==="rotate"） */
  let i = plan.length - 1;
  while(i >= 0 && (plan[i] === "hard" || plan[i] === "drop")) i--;
  if(i < 0 || (plan[i] !== "cw" && plan[i] !== "ccw")) return null;
  const lastRotIdx = i;
  /* ② 终点存在且贴地（否则执行 hard 时还会有位移，lastAction 被改成 drop） */
  const end = botPlanEnd(board, cur, plan, type);
  if(!end) return null;
  if(botFitsBoard(board, "T", end.rot, end.x, end.y + 1)) return null;
  /* ③ 3 角 ≥3（botTCorners 已和 engine cellState 同口径） */
  const cs = botTCorners(board, end.rot, end.x, end.y);
  if(cs.filled < 3) return null;
  /* ④ 最后一段旋转实际用了哪个踢墙偏移（engine: lastKick===4 才取消 mini） */
  const pre = botPlanEnd(board, cur, plan.slice(0, lastRotIdx), type);
  if(!pre) return null;
  const to = (plan[lastRotIdx] === "cw") ? (pre.rot + 1) % 4 : (pre.rot + 3) % 4;
  const table = kickTable("T")[String(pre.rot) + String(to)] || [[0,0]];
  let ki = -1;
  for(let t=0;t<table.length;t++){
    if(botFitsBoard(board, "T", to, pre.x + table[t][0], pre.y + table[t][1])){ ki = t; break; }
  }
  if(ki < 0) return null;
  const mini = !cs.frontBoth && ki !== 4;
  return { rot: end.rot, x: end.x, y: end.y, mini: mini, ki: ki };
}
/* 给一个目标终(rot,x,y) **搜一条可行的动作序列**（BFS）
   为什么需要它：botRouteToTSpin 那套贪心路线会算错（用户实测"转了但没打成 TSD"），
   路线算错"不等这个 T-Spin 不可——所以不能因为路线失败就丢掉候选
   状态空间很小（4 朝向 × ~14 × 40 行），深度限 12，T 到手时才调用一次*/
function botPlanRoute(board, cur, target){
  if(!cur || !target) return null;
  const key = function(r, x, y){ return r + "," + x + "," + y; };
  const seen = {};
  seen[key(cur.rot, cur.x, cur.y)] = 1;
  let q = [{ rot: cur.rot, x: cur.x, y: cur.y, path: [] }];
  for(let depth = 0; depth < 48 && q.length; depth++){
    const nq = [];
    for(let si = 0; si < q.length; si++){
      const st = q[si];
      if(st.rot === target.rot && st.x === target.x && st.y === target.y) return st.path.concat(["hard"]);
      const push = function(rot, x, y, act){
        if(x < -3 || x > COLS + 2 || y < 0 || y >= TOT) return;
        const k = key(rot, x, y);
        if(seen[k]) return;
        seen[k] = 1;
        nq.push({ rot: rot, x: x, y: y, path: st.path.concat([act]) });
      };
      for(const a of ["cw", "ccw"]){
        const to = (a === "cw") ? (st.rot + 1) % 4 : (st.rot + 3) % 4;
        const table = kickTable("T")[String(st.rot) + String(to)] || [[0,0]];
        for(let t = 0; t < table.length; t++){
          const k = table[t];
          if(botFitsBoard(board, "T", to, st.x + k[0], st.y + k[1])){ push(to, st.x + k[0], st.y + k[1], a); break; }
        }
      }
      if(botFitsBoard(board, "T", st.rot, st.x - 1, st.y)) push(st.rot, st.x - 1, st.y, "left");
      if(botFitsBoard(board, "T", st.rot, st.x + 1, st.y)) push(st.rot, st.x + 1, st.y, "right");
      if(botFitsBoard(board, "T", st.rot, st.x, st.y + 1)) push(st.rot, st.x, st.y + 1, "soft");
    }
    q = nq;
  }
  return null;
}
/* 从「预旋转姿态直接落到底」出发，再转到目标位——这正是实战里最常见T-Spin 进法 */
/* 枚举「转得进去的 T-Spin」候选：sim（落地结果）plan（走位），按分数排序
   规划器会把它们当成普通落点的一种来比较，这样「换牌立刻打 T-Spin」和
   「先铺平、以后再消」是在同一把尺子上选，不用专门去搭 T 槽*/
function botIsWellCol(c){
  return botWellCol >= 0 && c >= botWellCol && c < botWellCol + botWellW;
}
function botUsesWell(type, rot, x, y){
  if(botWellCol < 0) return false;
  for(const p of occupied(type, rot, x, y)) if(botIsWellCol(p[0])) return true;
  return false;
}
/* 「这真的是踢墙进入，而不是原地转」——用户指出的问题
   没有屋檐的话 T 只是原地转，不算踢墙。两条硬条件：
     ① 最终位置必须**低于**该朝向的纯硬降位置（否则纯硬降就能到，等于没踢）；
     ② 上方（中心格的上一行）至少一侧有实块 = 屋檐；只有墙/地板算角，不算屋檐。 */
function botTSpinIsKickIn(board, rot, x, y){
  if(!botFitsBoard(board, "T", rot, x, 0)) return false;
  let drop = 0;
  while(botFitsBoard(board, "T", rot, x, drop + 1)) drop++;
  if(y <= drop) return false;                       // 没被踢下
  const cr = y + 1, cc = x + 1;
  const blockAt = function(r, c){
    return (c >= 0 && c < COLS && r >= 0 && r < TOT && board[r][c]) ? 1 : 0;
  };
  return (blockAt(cr - 1, cc - 1) + blockAt(cr - 1, cc + 1)) > 0;   // 必须有屋
}
/* T-Spin 的廉价必要条件：游戏自己的判据是「T 中心格的 4 个斜角里至少 3 个是实心
   （见 detectSpin；墙 / 地板也算实心）。棋盘上没有任何空格满足这一条时，T-Spin
   一定不成立 —这一个扫描比整套 botTSpinOptions 个朝× 每个落点 × 踢墙表）
   便宜五十倍以上，是规划提速的主要来源*/
function botHasTSpinPocket(board){
  const solid = function(r, c){
    if(c < 0 || c >= COLS || r >= TOT) return 1;    // / 地板算实心（cellState 一致）
    if(r < 0) return 0;
    return board[r][c] ? 1 : 0;
  };
  for(let r=0;r<TOT;r++){
    for(let c=0;c<COLS;c++){
      if(board[r][c]) continue;
      if(solid(r-1, c-1) + solid(r-1, c+1) + solid(r+1, c-1) + solid(r+1, c+1) >= 3) return true;
    }
  }
  return false;
}
/* TSS/Mini 过滤：TSS 也有不堵洞的解法，不能直接排除；
   只拒绝「占井列 / 新造洞 / 增加已有洞的覆盖」的 TSS/Mini。TSD+ 全部放行。 */
function botTSpinCandidateOK(board, sim, rot, x, y){
  if(!sim) return false;
  if((sim.lines | 0) >= 2) return true;
  if(!BOT_TS_SINGLE_CLEAN) return false;
  if(botProtectWell && botWellW === 1 && botUsesWell("T", rot, x, y)) return false;
  try{
    const h0 = botHoleState(board);
    const h1 = botHoleState(sim.grid);
    return (h1.holes <= h0.holes) && (h1.coverSum <= h0.coverSum);
  }catch(e){ return false; }
}
function botTSpinOptions(board, cur){
  if(!cur || cur.type !== "T") return [];
  if(!botHasTSpinPocket(board)) return [];
  const cands = [];
  for(let preRot=0; preRot<4; preRot++){
    for(let px=-2; px<COLS; px++){
      if(!botFitsBoard(board, "T", preRot, px, 0)) continue;
      let py = 0;
      while(botFitsBoard(board, "T", preRot, px, py + 1)) py++;
      if(py === 0) continue;
      for(const dir of [1, -1]){
        const rot = (preRot + dir + 4) % 4;
        const table = kickTable("T")[String(preRot) + String(rot)];
        if(!table) continue;
        /* 关键：踢墙表*每个**放得下的偏移都要试，不能取到第一个就 break
           普通落点用 [0,0] 就够，但 T-Spin 恰恰要靠后面的偏移（索引 4 的经典下沉踢
           才能塞进槽里 —以前 break 在第一个偏移上，所T-Spin 几乎永远找不到*/
        for(let i=0;i<table.length;i++){
          if(BOT_TS_INPLACE_ONLY) continue;   /* 只保留"原位能旋"的 T-Spin：踢墙型全部跳过 */
          const k = table[i];
          const fx = px + k[0], fy = py + k[1];
          if(!botFitsBoard(board, "T", rot, fx, fy)) continue;
          const cs = botTCorners(board, rot, fx, fy);
          if(cs.filled < 3) continue;
          const sim = botSimulateAt(board, rot, fx, fy);
          if(!sim) continue;
          /* 用户给的完整规则（按最终朝向分）：
               · 朝左 / 朝右（rot1/rot3）：原地转最多单消；要吃 2~3 *必须**(±1,+2) 踢墙
               · 朝上 / 朝下（rot0/rot2）：原地转就可以 TSD 行） 行仍然必须踢
             之前只写原地转最多单，对朝上/朝下过严，会漏掉合法 TSD*/
          /* 「原地转」的判定要看**整条链有没有用过非零踢墙偏移**：
             只要用过（i !== 0），哪怕最终位置就是自然落点，也是"踢墙进入"，可以吃 2~3 行。
             实测 #228 的 TST 就是这样：最终位置是自然落点，但第二段用了 (±1,+2)。 */
          const kicked = (i !== 0) || botTSpinIsKickIn(board, rot, fx, fy);
          const lr = (rot === 1 || rot === 3);
          if(!kicked){
            if(lr && sim.lines > 1) continue;
            if(!lr && sim.lines > 2) continue;
          }
          if(lr && sim.lines >= 2 && !(Math.abs(k[0]) === 1 && k[1] === 2)) continue;
          /* "תѾֹ" hardDrop ֻ d>0 ʱŰ lastAction ĳ "drop"
              rotate  T-Spinλñ****µһ񣩣
             ·ʱᱻгͨ  " T-Spinʵʴ򲻳"Դ */
          if(BOT_TS_REST_ONLY && botFitsBoard(board, "T", rot, fx, fy + 1)) continue;
          const mini = !cs.frontBoth && i !== 4;
          const atk = attackLines(sim.lines, { spin:true, mini:mini }, false, false);
          if(atk < 1) continue;                 // 至少要有攻击才值得
          // 转完以后（含垃圾抬升）下一块还出得来吗？出不来就直接放弃这个槽
          const lifted = botLiftWithGarbage(sim.grid, botGarbage);
          if(botSpawnRoom(lifted.board, botSpawnProbe) <= 0) continue;
          // 地形分用同一套评估（含深/ 起伏），攻击权重放低一档：
          // 这样「朝左还是朝右」两种单T-Spin 会按留下的地形来挑，而不是只看攻击数
          let sc = sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0) -
                   ((sim.lines | 0) === 1 ? BOT_TS_SINGLE_PEN : 0);
          if(lifted.dead) sc -= 200;
          if(botGarbage > 0) sc += botGarbage * 2;   // 有攻击在路上：先把攻击条吃掉更
          /* 井列保护：单列井期间 T 不许碰井列（BOT_TS_WELL_OK=1 TSD/TST 例外*/
          if(botProtectWell && botWellW === 1 && !(BOT_TS_WELL_OK && atk >= 4) && botUsesWell("T", rot, fx, fy)) continue;
          if(!botTSpinCandidateOK(board, sim, rot, fx, fy)) continue;
          cands.push({ preRot: preRot, px: px, py: py, dir: dir, rot: rot, x: fx, y: fy, ki: i, atk: atk,
            score: sc, sim: sim, mini: mini });
        }
      }
      /* ---- 两段旋转（第二段---
         实战里的 TST / 深入槽的 TSD 常常是「先转一次拿到位置、再转一次进槽」：
         单段模型只枚自由落体停下的那个姿态转一，够不到这种路线
         （实测用户记#228 TST 就是两段：单段找不到，n=0）
         这里从第一段的落点继续转一次，再按同样规则评估。代价：每个候选多 2×5 fits*/
      for(const dir1 of [1, -1]){
        const rotA = (preRot + dir1 + 4) % 4;
        const tableA = kickTable("T")[String(preRot) + String(rotA)];
        if(!tableA) continue;
        for(let ia=0; ia<tableA.length; ia++){
          const ka = tableA[ia];
          const ax = px + ka[0], ay = py + ka[1];
          if(!botFitsBoard(board, "T", rotA, ax, ay)) continue;
          for(const dir2 of [1, -1]){
            const rotB = (rotA + dir2 + 4) % 4;
            if(rotB === preRot) continue;              // 转回原姿态没意义
            const tableB = kickTable("T")[String(rotA) + String(rotB)];
            if(!tableB) continue;
            for(let ib=0; ib<tableB.length; ib++){
              if(BOT_TS_INPLACE_ONLY) continue;   /* 两段旋转也属于踢墙型：跳过 */
              const kb = tableB[ib];
              const bx = ax + kb[0], by = ay + kb[1];
              if(!botFitsBoard(board, "T", rotB, bx, by)) continue;
              const cs = botTCorners(board, rotB, bx, by);
              if(cs.filled < 3) continue;
              /* 同上：转完必须已经贴地，否则落地时 lastAction 变成 drop、不算 T-Spin */
              if(BOT_TS_REST_ONLY && botFitsBoard(board, "T", rotB, bx, by + 1)) continue;
              const sim = botSimulateAt(board, rotB, bx, by);
              if(!sim) continue;
              /* 两段旋转的落点同样按「最终朝向」分（见第一段注释） */
              const kickedB = (ia !== 0 || ib !== 0) || botTSpinIsKickIn(board, rotB, bx, by);
              const lrB = (rotB === 1 || rotB === 3);
              if(!kickedB){
                if(lrB && sim.lines > 1) continue;
                if(!lrB && sim.lines > 2) continue;
              }
              /* 朝左 / 朝右TSD*链上任何一*用了 (±1,+2) 都算
                 —因为"先踢墙、再空转"也能做成（用户指出的情形228 TST 就是 two-step ki=4）*/
              if(lrB && sim.lines >= 2 &&
                 !((Math.abs(kb[0]) === 1 && kb[1] === 2) || (Math.abs(ka[0]) === 1 && ka[1] === 2))) continue;
              const mini = !cs.frontBoth && ib !== 4;
              const atk = attackLines(sim.lines, { spin:true, mini:mini }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
              if(atk < 1) continue;
              const lifted = botLiftWithGarbage(sim.grid, botGarbage);
              if(botSpawnRoom(lifted.board, botSpawnProbe) <= 0) continue;
              if(botProtectWell && botWellW === 1 && !(BOT_TS_WELL_OK && atk >= 4) && botUsesWell("T", rotB, bx, by)) continue;
              const sc = sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0) - 1 -
                         ((sim.lines | 0) === 1 ? BOT_TS_SINGLE_PEN : 0);   // 多转一步，略降优先
              if(!botTSpinCandidateOK(board, sim, rotB, bx, by)) continue;
              cands.push({ preRot: preRot, px: px, py: py, dir: dir1, dir2: dir2, rot: rotB, x: bx, y: by,
                           ki: ib, atk: atk, score: sc, sim: sim, mini: mini, twoStep: true });
            }
          }
        }
      }
    }
  }
  /* 再来一类：直接落到槽里、最后原地「转一下再转回来」也T-Spin（末步仍rotate）
     这条覆盖的是 T 的杆朝左 / 朝右的姿态 —— 以前只枚举「先掉到底再转一下」，
     所以只有杆朝下那种姿态能被找到，朝左 / 朝右的 T-Spin Single 全被漏掉了。 */
  for(let rot=0; rot<4; rot++){
    for(let x=-2; x<COLS; x++){
      if(!botFitsBoard(board, "T", rot, x, 0)) continue;
      let y = 0;
      while(botFitsBoard(board, "T", rot, x, y + 1)) y++;
      if(y === 0) continue;
      if((rot + 1) % 4 === 0 && rot === 0) continue;
      const cs = botTCorners(board, rot, x, y);
      if(cs.filled < 3) continue;
      const sim = botSimulateAt(board, rot, x, y);
      if(!sim) continue;
      const mini = !cs.frontBoth;
      const atk = attackLines(sim.lines, { spin:true, mini:mini }, false, false);
      if(atk < 1) continue;
      if(botProtectWell && botWellW === 1 && !(BOT_TS_WELL_OK && atk >= 4) && botUsesWell("T", rot, x, y)) continue;   // 同上
      if(!botTSpinCandidateOK(board, sim, rot, x, y)) continue;
      cands.push({ rot: rot, x: x, y: y, direct: true, atk: atk, mini: mini, sim: sim,
        score: sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0) -
               ((sim.lines | 0) === 1 ? BOT_TS_SINGLE_PEN : 0) });
    }
  }
  if(!cands.length) return cands;
  cands.sort(function(a,b){ return b.score - a.score; });
  for(let i=0;i<cands.length && i<8;i++){
    const c = cands[i];
    /* 先试贪心路线；对不上终点就用 BFS 重新搜一条（而不是丢掉这个候选，
       因为"路线算错"不等T-Spin 不可）。最后用 botPlanSpinOK 做**引擎同款**校验：
       终点位置 + 贴地 + 末步旋转 + 3 角 + 实际 lastKick 判 mini。
       只用终点校验会把「转了但引擎不判 T-Spin」的假计划放出去（232 盘面里有 18 个）。 */
    let plan = botRouteToTSpin(board, cur, c);
    let end = plan ? botPlanEnd(board, cur, plan) : null;
    const match = end && end.rot === c.rot && end.x === c.x && end.y === c.y;
    if(!match) plan = botPlanRoute(board, cur, c);
    const ok = plan ? botPlanSpinOK(board, cur, plan) : null;
    if(!ok) continue;
    if(ok.rot !== c.rot || ok.x !== c.x || ok.y !== c.y) continue;
    c.plan = plan;
    /* 按实际执行口径重算 mini / atk（BOT_TS_MIN_ATK 门槛用的是这个 atk） */
    c.mini = ok.mini;
    c.atk = attackLines((c.sim && c.sim.lines) | 0, { spin:true, mini:ok.mini }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
  }
  return cands;
}
function botFindTSpinPlan(board, cur){
  for(const o of botTSpinOptions(board, cur)) if(o.plan) return o.plan;
  return null;
}
/* 【通用 T-Spin 路线搜索】对棋子状态 (rot,x,y) 做 BFS，动作可以是
   旋转（带 SRS 踢墙）、左右移动、下落一格——**任意交错**。
   终点条件完全照引擎语义：
     · 贴地（不能再往下掉一格）——否则硬降会清掉 rotate 标记；
     · 最后一步必须是旋转（lastAction === "rotate"）；
     · 3 斜角 ≥3（frontBoth 判 mini）。
   这样「踢两次墙 → 再软降 → 再旋进槽」（DT 炮）这类走法也能被找到，
   而以前"从自由落体停住的姿态最多转两次"的模型覆盖不到。
   代价：一次 BFS 约 10^3 个状态，只在"手上是 T"时调用。 */
function botTSpinRoutes(board, cur, minAtk){
  if(!cur || cur.type !== "T") return [];
  const key = function(r, x, y){ return r + "," + x + "," + y; };
  const seen = {};
  seen[key(cur.rot, cur.x, cur.y)] = 1;
  let q = [{ rot: cur.rot, x: cur.x, y: cur.y, path: [], lastRot: -1 }];
  const out = [];
  for(let depth = 0; depth < 48 && q.length; depth++){
    const nq = [];
    for(let si = 0; si < q.length; si++){
      const st = q[si];
      const last = st.path.length ? st.path[st.path.length - 1] : null;
      /* ① 这个状态能不能作为终点（贴地 + 最后一步是旋转 + 3 角） */
      if((last === "cw" || last === "ccw") && !botFitsBoard(board, "T", st.rot, st.x, st.y + 1)){
        const cs = botTCorners(board, st.rot, st.x, st.y);
        if(cs.filled >= 3){
          const mini = !cs.frontBoth && st.lastRot !== 4;
          const sim = botSimulateAt(board, st.rot, st.x, st.y);
          if(sim){
            const atk = attackLines(sim.lines, { spin:true, mini:mini }, botLiveB2B, false, sfxComboAttack(botLiveCombo + 1));
            if(atk >= minAtk){
              out.push({ rot: st.rot, x: st.x, y: st.y, atk: atk, mini: mini, sim: sim,
                         plan: st.path.concat(["hard"]), route: "bfs", ki: st.lastRot });
            }
          }
        }
      }
      /* ② 扩展状态 */
      const push = function(rot, x, y, act, lr){
        if(x < -3 || x > COLS + 2 || y < 0 || y >= TOT) return;
        if(!botFitsBoard(board, "T", rot, x, y)) return;
        const k = key(rot, x, y);
        if(seen[k]) return;
        seen[k] = 1;
        nq.push({ rot: rot, x: x, y: y, path: st.path.concat([act]), lastRot: (lr === undefined ? st.lastRot : lr) });
      };
      for(const a of ["cw", "ccw"]){
        const to = (a === "cw") ? (st.rot + 1) % 4 : (st.rot + 3) % 4;
        const table = kickTable("T")[String(st.rot) + String(to)] || [[0,0]];
        for(let t = 0; t < table.length; t++){
          const k = table[t];
          if(botFitsBoard(board, "T", to, st.x + k[0], st.y + k[1])){ push(to, st.x + k[0], st.y + k[1], a, t); break; }
        }
      }
      push(st.rot, st.x - 1, st.y, "left");
      push(st.rot, st.x + 1, st.y, "right");
      push(st.rot, st.x, st.y + 1, "soft");
    }
    q = nq;
  }
  out.sort(function(a, b){ return (b.atk * 1000 + b.sim.score) - (a.atk * 1000 + a.sim.score); });
  return out;
}
function botFindTSpinPlanAtLeast(board, cur, minAtk){
  /* ① 先用老的"落点 + 一两次旋转"枚举（便宜，覆盖大多数常规 T-Spin） */
  for(const o of botTSpinOptions(board, cur)) if(o.plan && o.atk >= minAtk) return o.plan;
  /* ② 找不到就用通用 BFS：任意交错"旋转(带踢墙) / 左右 / 下落"，
        覆盖「踢两次墙 → 软降 → 再旋进槽」这类 DT 炮路线。 */
  if(BOT_TS_BFS){
    const r = botTSpinRoutes(board, cur, minAtk);
    if(r.length) return r[0].plan;
  }
  return null;
}
/* 生成动作：先在生成高度转preRot，横移到 px，软降到 py，最后一转、硬*/
function botRouteToTSpin(board, cur, c){
  const plan = [];
  if(c.direct){
    // 目标姿态是「直接落进去」：转好朝向、横移、软降到目标，再原地转一下转回来
    let rot = cur.rot, x = cur.x, y = cur.y, guard = 0;
    while(rot !== c.rot && guard++ < 3){
      const d = (c.rot - rot + 4) % 4;
      if(d === 2) return null;                       // 一步只90°
      plan.push(d === 1 ? "cw" : "ccw");
      const to = d === 1 ? (rot + 1) % 4 : (rot + 3) % 4;
      const t2 = kickTable("T")[String(rot) + String(to)] || [[0,0]];
      let moved = false;
      for(const kk of t2){
        if(botFitsBoard(board, "T", to, x + kk[0], y + kk[1])){ x += kk[0]; y += kk[1]; rot = to; moved = true; break; }
      }
      if(!moved) return null;
    }
    if(rot !== c.rot) return null;
    const dx = c.x - x;
    for(let i=0;i<Math.abs(dx);i++){
      const nx = x + (dx > 0 ? 1 : -1);
      if(!botFitsBoard(board, "T", rot, nx, y)) return null;
      x = nx; plan.push(dx > 0 ? "right" : "left");
    }
    if(x !== c.x) return null;
    while(y < c.y){
      if(!botFitsBoard(board, "T", rot, x, y + 1)) return null;
      y++; plan.push("soft");
    }
    if(y !== c.y) return null;
    // 原地「转一下、转回来」：两步都必须是零位移（否则最后不落在目标格）
    const to = (rot + 1) % 4;
    if(!botFitsBoard(board, "T", to, x, y)) return null;
    if(!botFitsBoard(board, "T", rot, x, y)) return null;
    // 回合制对战没有重力，必须用硬降锁块；原地硬降（位0）会保留 lastAction=rotate
    // 所T-Spin 判定仍然成立（玩家侧 hardDrop 也是这个规则）
    plan.push("cw", "ccw", "hard");
    return plan;
  }
  let rot = cur.rot, x = cur.x, y = cur.y, ok = true;
  let guard = 0;
  while(rot !== c.preRot && guard++ < 3){
    const d = (c.preRot - rot + 4) % 4;
    if(d === 1){ plan.push("cw"); }
    else if(d === 3){ plan.push("ccw"); }
    else { ok = false; break; }
    const to = d === 1 ? (rot + 1) % 4 : (rot + 3) % 4;
    const t2 = kickTable("T")[String(rot) + String(to)] || [[0,0]];
    let moved = false;
    for(const kk of t2){
      if(botFitsBoard(board, "T", to, x + kk[0], y + kk[1])){ x += kk[0]; y += kk[1]; rot = to; moved = true; break; }
    }
    if(!moved){ ok = false; break; }
  }
  if(!ok) return null;
  const dx = c.px - x;
  for(let i=0;i<Math.abs(dx);i++){
    const nx = x + (dx > 0 ? 1 : -1);
    if(!botFitsBoard(board, "T", rot, nx, y)) return null;
    plan.push(dx > 0 ? "right" : "left"); x = nx;
  }
  while(y < c.py){
    if(!botFitsBoard(board, "T", rot, x, y + 1)) return null;
    plan.push("soft"); y++;
  }
  plan.push(c.dir === 1 ? "cw" : "ccw");
  // 硬降锁块；旋转已经完成，原地硬降位移 0，lastAction 仍是 rotate
  plan.push("hard");
  return plan;
}



/* ====================== 规划器源码结束 ====================== */

  /* ---------- 驱动：每侧各自保存井列/目标状态，把 state 交给规划器 ----------
     与页面同步路径 / 离线沙箱（tools/sim/sandbox.mjs）同一套状态映射，
     保证导出文件在页面里导入后行为与内置 AI-A 一致。 */
  var myWell = -1, myGoal = "well", myQuads = 0, myStack = 0;
  var myDigAt = 0, myDigHoles = 0, myNoDig = 0, myDigCover = 0;
  var plan = [];
  function planOnce(state){
    var sk = (state.__side === "A") ? "P" : "B";
    vsStats.P.clear[4] = state.quads | 0;
    vsStats.B.clear[4] = state.quadsOpp | 0;
    vsStats[sk].lines = state.lines | 0;
    lines = state.lines | 0;
    pieces = state.pieces | 0;
    b2b = !!state.b2b;
    combo = (state.combo === undefined) ? combo : (state.combo | 0);
    botAtkQueue = (state.garbageWaves || []).slice();
    botWellCol = myWell; botWellW = 1; botWellForce = -1;
    botGoal = myGoal; botGoalQuads = myQuads; botGoalStackUntil = myStack;
    botGoalDigAt = myDigAt; botGoalDigHoles = myDigHoles; botGoalNoDigUntil = myNoDig;
    botGoalDigCoverSum = myDigCover;
    botGoalSide = sk;
    var p = null;
    try{ p = botPlanActions(state); }catch(e){ p = ["hard"]; }
    myWell = botWellCol; myGoal = botGoal; myQuads = botGoalQuads; myStack = botGoalStackUntil;
    myDigAt = botGoalDigAt; myDigHoles = botGoalDigHoles; myNoDig = botGoalNoDigUntil;
    myDigCover = botGoalDigCoverSum;
    return (p && p.length) ? p : ["hard"];
  }
  MatchBot.install({
    name: "AI-A（经典规划器导出）",
    next: function(state){
      if(!state || !state.cur) return null;
      if(!plan.length) plan = planOnce(state);
      return plan.shift() || null;
    }
  });
})();
