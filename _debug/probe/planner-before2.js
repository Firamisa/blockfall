/* ← 这段是「BOT 规划器」的完整实现；Web Worker 会原样拷出去跑（见 labBuildWorkerSource） */
let botSpawnProbe = null;
/* 只有「接下来几块里真的有 T」时，才值得为了 T 槽去牺牲地形（否则就是白搭形状） */
let botTSlotsOK = true;
/* T 槽潜力是否值得算：tsPot 只乘 botGene.tspin / 实验模块的 ts 权重，
   两者都是 0 时算出来也是乘 0 —— 以前每个候选都白算一次全盘扫描，占了规划时间的大头。 */
let botTSpotOn = false;
/* 当前待受垃圾行数（BOT 攻击条里所有波次之和）：评估时要把「场地被顶起来」算进去 */
let botGarbage = 0;
/* 哪一条「待受攻击」队列属于正在规划的这一侧：
   右侧 BOT 自己吃的是 botAtk，玩家侧（实验室里 AI-A 用的就是玩家场地）吃的是 playerAtk。
   以前统一写死 botAtk，导致 AI-A 一直在按对手的待受量评估。 */
let botAtkQueue = null;
/* 评估里要用「10 列高度的中位数」，每次评估都 slice().sort() 会白白分配 900 次/块。
   这块 scratch 只做插入排序用，复用、不分配（结果完全一致）。 */
const BOT_VSORT_SCRATCH = new Array(COLS);
/* botBoardScore 第一趟扫描用的 scratch（全部逐次覆盖，复用以免掉 2700 次分配/块） */
const BOT_FHR_SCRATCH = new Array(COLS), BOT_FHA_SCRATCH = new Array(COLS);
const BOT_ABOVE_SCRATCH = new Array(COLS), BOT_SEEN_SCRATCH = new Array(COLS);
const BOT_FFR_SCRATCH = new Array(COLS);
/* Cold Clear 式统一评估用的 scratch 与权重（权重照抄 cold-clear 的 standard.rs 默认值） */
const BOT_CC_H = new Array(COLS), BOT_CC_COVER = new Array(COLS), BOT_CC_CAV = new Array(COLS);
const BOT_CC_OH = new Array(COLS), BOT_CC_FF = new Array(COLS);
const BOT_CC_FHR = new Array(COLS), BOT_CC_FHA = new Array(COLS), BOT_CC_ABOVE = new Array(COLS);
let BOT_CC_EVAL = 0;       // AI-A 是否改用 CC 式统一评估（实测：纯四消目标下不如手写规则，默认关）
let BOT_CLEAN = 0;         // AI-A 纯净模式：只有「候选 + CC 评估 + 深搜」，手写特例全跳过
let BOT_CC_TOPHALF = 10, BOT_CC_TOPQUARTER = 15, BOT_CC_JEOPARDY = 16;
let BOT_CC_ATK_W = 0;      // 攻击值额外加分（CC 的权重已经含在 clear4 里，默认不加）
let BOT_CC_CLEAR1 = -800, BOT_CC_CLEAR2 = -600, BOT_CC_CLEAR3 = -400, BOT_CC_CLEAR4 = 390;
let BOT_CC_BAND = 34;      // 「井口那 4 行填得多满」的奖励（把四消带这个目标写成特征）
/* CC 的 T 槽权重（4 个斜角填了几个 → 多少分）：三格角 = 407，比四消 390 还高 */
let BOT_CC_TSLOT_ON = 1;
let BOT_CC_TSLOT = [8, 148, 192, 407];
const BOT_CC_WEIGHT = {
  height: -39, bumpiness: -24, bumpiness_sq: -7, row_transitions: -5,
  holes: -17, holes_sq: -1, cavity: -173, cavity_sq: -3, overhang: -34,
  top_half: -150, top_quarter: -511, jeopardy: -11, well_depth: 57,
  well_column: [20, 23, 20, 50, 59, 21, 59, 10, -10, 24]
};
/* 浅洞列表：上方只压了 ≤ maxCover 行的洞（cover 越小越好挖）。
   返回每个浅洞的列/行/覆盖行数，用来判断「这一手是不是在补压住洞的那一行」。 */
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
/* 同一块棋盘会被同一手的所有候选反复问「有哪些浅洞」——它只跟落块**前**的棋盘有关，
   所以按棋盘引用缓存一份。没缓存时每次 sim 都要扫 400 格。（结果完全一样） */
let botShallowKey = null, botShallowCover = -1, botShallowVal = null;
function botShallowHolesCached(board, maxCover){
  if(botShallowKey === board && botShallowCover === maxCover) return botShallowVal;
  botShallowKey = board; botShallowCover = maxCover; botShallowVal = botShallowHoles(board, maxCover);
  return botShallowVal;
}
/* 落块前的洞状态：用来算「这一手挖开了几行 / 填了几个洞」的奖励 */
let botPrevCover = 0, botPrevHoles = 0, botPrevHoleW = 0, botPrevCoverSum = 0, botPrevMinCover = 0, botPrevDee = 0;
/* 洞的统计：**任何地方都算**（井列也算），并且记下「高度权重」的和 ——
   洞越高增长越快（底端 ≈0，顶端 ≈1），用来给新造出来的洞定罚。
   以前井列里的洞单独豁免，等于告诉 BOT「为了保住井，把块塞到别处、在高处戳个洞也行」，
   结果井保住了、地形烂了 —— 现在一律算洞。 */
function botHoleState(board){  let holes = 0, topRow = TOT, topCol = -1, cover = 0, holeW = 0, coverSum = 0, minCover = 99, dee = 0;
  for(let c=0;c<COLS;c++){
    let seen = false, filled = 0;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ seen = true; filled++; }      // filled = 这一列在当前格上方的方块数
      else if(seen){
        holes++;
        coverSum += filled;                          // 所有洞的覆盖行数总和：任一个洞被挖开，这个数都会降
        if(filled < minCover) minCover = filled;     // 挖开任意一个洞所需的最少行数
        if(filled > dee) dee = filled;               // 覆盖行数最多的洞（“最高的洞”）
        const hf = (TOT - r) / TOT;                  // 0 = 场地底端，1 = 顶端
        holeW += hf * hf;                            // 平方：越靠上罚得越狠
        if(r < topRow){ topRow = r; topCol = c; cover = filled; }      // 更靠上的洞行 → 换基准
        else if(r === topRow && filled > cover){ cover = filled; topCol = c; }
      }
    }
  }
  return { holes: holes, cover: cover, coverSum: coverSum, minCover: holes ? minCover : 0, dee: dee, topRow: topRow, topCol: topCol, holeW: holeW };
}
/* 井列怎么定：有洞的列不能当井（往那边填等于继续造洞）；
   优先最矮的列，并列取最右（贴墙的井只需要一侧保持高度）；
   上一手定下的井还能用就继续用 —— 每次规划都换一列，看起来就像在乱放。 */
function botWellColPick(board, prev){
  const hs = [], bad = [], holeRow = [];
  for(let c=0;c<COLS;c++){
    let h = 0, seen = false, hole = false, hrow = TOT;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ if(!seen){ seen = true; h = TOT - r; } }
      else if(seen){ hole = true; if(hrow === TOT) hrow = r; }
    }
    hs.push(h); bad.push(hole); holeRow.push(hrow);
  }
  /* 井列优先级（权重从高到低，原版 + 镜像版，镜像略低）：
     6-3(6) > 3-6(3) > 5-4(5) > 4-5(4) > 9-0(9) > 0-9(0) > 7-2(7) > 2-7(2) > 8-1(8) > 1-8(1)。
     8-1 / 1-8 权重最低，但其它列都不合适时仍可用。
     有洞的列也可以当井：把那个洞“预判”为井底，至少省 1 行高度。 */
  const PRI = [[6, 40], [3, 36], [5, 30], [4, 26], [9, 20], [0, 16], [7, 10], [2, 6], [8, 0], [1, -4]];
  const topHole = botHoleState(board);
  /* 场上没洞：井列优先从“最低的几列”里选，结合深度/两侧地形打分，避免把井开在高处、
     白白浪费可用高度（消行只能从高处消）。 */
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
      /* 保留旧井：井底（含“洞作井底”）可以更深，只要井深仍 ≥4。
         最高洞所在列例外：它就是要预判成新井的那一列。 */
      if(b > 8 && !isTopHoleCol) return false;
      let wall = TOT;
      for(let c=0;c<COLS;c++) if(c !== n && !bad[c] && hs[c] < wall) wall = hs[c];
      if(wall - b < 4) return false;
    }else{
      /* 新建/切换井：空列必须低；有洞列以洞为井底，最高洞所在列不受深度上限限制 */
      if(!bad[n] && hs[n] > 1) return false;
      if(bad[n] && b > 8 && !isTopHoleCol) return false;
    }
    const s = sideInfo(n);
    const spread = Math.max(s.lMax - s.lMin, s.rMax - s.rMin);
    const top = Math.max(s.lMax, s.rMax);
    /* 最高洞所在列：即使场地偏高、两侧略歪，也放宽条件让它当井 */
    return (loose || isTopHoleCol) ? (spread <= 7 && top <= 14) : (spread <= 5 && top <= 12);
  }
  /* 预判到最高洞：在保留旧井之前，直接切到最高洞所在列（洞做井底） */
  if(topHole.holes > 0 && topHole.topCol >= 0 && topHole.topCol < COLS &&
     topHole.topCol !== prev && wellOk(topHole.topCol, false, false)){
    return topHole.topCol;
  }
  /* 实验强制列（6-3 / 5-4 / 7-2 等）：合适才强制；不合适立即走优先级。
     强制列按“新建”判断：井列空/低即可，不要求井深已经 ≥4。 */
  if(botWellForce >= 0 && wellOk(botWellForce, false, false)) return botWellForce;
  /* 上一口井还“能用”（空井，或有井底/洞底但井深仍 ≥4）就继续用；
     但如果别处出现了比它更深的井，直接切过去，不为了“不放弃旧井”而错过更深的新井。
     注意：这条也负责让「刚开的井」稳住（深度 0 时靠 `hs[prev]===0` 保留），
     去掉它会导致井列每块都在漂移 —— 实测 2/6 → 0/6。纯净模式另走一条路（不继承 prev）。 */
  if(prev >= 0 && prev < COLS && (wellOk(prev, false, true) || (!bad[prev] && hs[prev] === 0))){
    let prevWall = TOT;
    for(let c=0;c<COLS;c++) if(c !== prev && !bad[c] && hs[c] < prevWall) prevWall = hs[c];
    const prevDepth = prevWall - baseOf(prev);
    for(const [c] of PRI){
      if(c === prev || !wellOk(c, false, false)) continue;
      let wall = TOT;
      for(let x=0;x<COLS;x++) if(x !== c && !bad[x] && hs[x] < wall) wall = hs[x];
      if(wall - baseOf(c) > prevDepth + 1) return c;
    }
    for(const p of PRI) if(p[0] === prev) return prev;
  }
  let bestC = -1, bestSc = -1e9;
  for(const [c, pri] of PRI){
    if(!wellOk(c, false, false)) continue;
    const s = sideInfo(c);
    const b = baseOf(c);
    let wall = TOT;
    for(let x=0;x<COLS;x++) if(x !== c && !bad[x] && hs[x] < wall) wall = hs[x];
    let sc = pri * (noHolesNow ? 0.25 : 1);
    sc += (2 - Math.min(2, b)) * (noHolesNow ? 22 : 8);
    sc += Math.min(6, Math.max(0, wall - b)) * (noHolesNow ? 14 : 5);
    /* 预判到洞：最高洞所在列优先当新井（洞直接做井底，省高度） */
    if(topHole.holes > 0 && c === topHole.topCol) sc += 30;
    if(bad[c]) sc += 12;                    // 洞作井底：额外奖励（至少省 1 行）
    sc -= Math.max(0, (s.lMax - s.lMin) - 3) * 2;
    sc -= Math.max(0, (s.rMax - s.rMin) - 3) * 2;
    sc -= Math.max(0, Math.max(s.lMax, s.rMax) - 8) * 2;
    if(sc > bestSc){ bestSc = sc; bestC = c; }
  }
  if(bestC >= 0) return bestC;
  /* 其它都不合适：必要时用 8-1 / 1-8（最低权重） */
  if(wellOk(8, true, false)) return 8;
  if(wellOk(1, true, false)) return 1;
  return -1;
}
/* 把待受垃圾叠到棋盘底部：整块上抬 G 行，底部补 G 行，空缺放在 gapCol。
   上抬时被挤出场地的行如果有块，说明这一手会被垃圾顶死。
   gapCol 省略时退回「最高列」这个最坏假设（只给「还出不出得来」这类硬判断用）。 */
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
  // 行号越小越靠上：垃圾从底部顶进来，所以原来的第 r 行要挪到 r-G，上面前 G 行被挤出场地
  const out = [];
  for(let r=0;r<TOT-G;r++) out.push(board[r + G].slice());
  while(out.length < TOT) out.push(new Array(COLS).fill(0));
  for(let r=TOT-G;r<TOT;r++){
    for(let c=0;c<COLS;c++) if(c !== gapCol) out[r][c] = "G";
  }
  return { board: out, dead: dead };
}
/* 垃圾的空缺列怎么猜：真实对局里每一波的空缺列是随机的（同一波内所有行同一列）。
   以前直接按「最高列」算，等于假设每一波都会在最高那列下面戳一个注定挖不掉的新洞，
   于是所有候选都同样难看，BOT 反而失去判断力、只往别的地方堆。
   现在按列高分成三档取代表列（矮 / 中 / 高），用加权平均算期望：
   洞落在有空间的地方是能挖开的，落在最高列才是真倒霉。 */
let DIG_REWARD = true;   // 挖开预判洞上方的覆盖直接加分；只看“覆盖减少的行数”，不看消了几行
let BOT_GARB_EV = false;  // false = 空缺只按最高列算（实测按期望值算反而更容易堆高）
function botGarbageGaps(board, G){
  const surf = botSurfaceRows(board);
  const cols = [];
  for(let c=0;c<COLS;c++) cols.push(c);
  cols.sort(function(a,b){ return surf[b] - surf[a] || a - b; });   // surf 大 = 列更矮，排前面
  const pick = function(i){ return cols[Math.max(0, Math.min(COLS - 1, Math.round(i)))]; };
  if(!BOT_GARB_EV) return [{ col: cols[COLS - 1], w: 1, mid: true }];   // 老行为：只按最高列
  return [
    { col: pick(1), w: 0.30 },                 // 矮的一档：洞落在还有空间的地方
    { col: pick(4.5), w: 0.40, mid: true },    // 中间一档（中位数）
    { col: pick(8), w: 0.30 }                  // 高的一档：最坏情况
  ];
}
/* 形状格子偏移缓存：cells = [[dc, dr], ...]（相对落点 (x, y)）。
   原来 botFitsBoard / botSimulate 每次调用都走 occupied() 现建数组 ——
   硬降落要从顶上试到落底，一块就要建 20~40 个小数组，这是模拟的主要开销之一。
   这里预展开一次，之后只做 4 次整数比较。 */
const BOT_CELLS = {};
for(const t of TYPES){
  BOT_CELLS[t] = SHAPES[t].map(function(st){
    return st.cells.map(function(p){ return [p[1], p[0]]; });
  });
}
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
   对任意落点，(y + dr) 必须小于它所在列的 surf，所以 y ≤ surf[c] - 1 - dr。
   取所有格子的最小值就是上界；这个位置上一定放得下 —— 再往下逐行试，得到的
   和「从 y=0 一路 while(fits) y++」完全一致（比上界更高的位置只会更空）。
   有悬空 / 凹槽时结果同样正确：上界只会偏保守，不会漏掉能放的位置。 */
function botDropYFrom(board, type, rot, x, surf){
  const cells = BOT_CELLS[type][rot];
  let bound = TOT - 2;
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0];
    if(c < 0 || c >= COLS) return -1;
    const lim = surf[c] - 1 - cells[i][1];
    if(lim < bound) bound = lim;
  }
  if(bound < 0) return botDropY(board, type, rot, x);   // 顶上被占 / 有凹槽：退回逐行试
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0], r = bound + cells[i][1];
    if(r >= TOT) return botDropY(board, type, rot, x);
    if(r >= 0 && board[r][c]) return botDropY(board, type, rot, x);
  }
  let y = bound;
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
/* 硬降落点（不分配数组）：等价于「从 y=0 开始一路 while(fits) y++」。
   放不下（y=0 就被挡）时返回 -1。 */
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
/* 把一块放在 (rot, x) 的最低位并结算消行，返回落地后的棋盘与评分 */
/* 这块落完后，场上是否存在「值得做的 T 槽」；返回其中最好的 T-Spin 攻击行数。
   两类都要看：
     1) 直接落到底就满足 3 角（浅槽）；
     2) 先竖着落到底、再转 90° 塞进去（带盖/带檐的槽，实战里的 T-Spin 基本都是这种）。
   只做便宜的 fits / 3 角判断，真的够格了才跑模拟，所以放进候选评估里也不至于太慢。 */
/* 「预判 I 四消」：井列现在丢一个 I 下去，能不能直接消 4 行？
   和 botTSpinPotential 是同一类东西 —— 奖励「下一块 I 就能兑现」的场地，
   而不是等 I 到手了才发现井没准备好、只能拿它去堆叠。返回 0~1（能消几行 / 4）。 */
function botIQuadPotential(board){
  if(botWellCol < 0 || botWellCol >= COLS) return 0;
  const col = botWellCol;
  let floor = TOT;                            // 井底的第一个实心行：I 就落在这上面
  for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  if(floor < BUF + 4) return 0;               // 井里放不下 4 行
  let rows = 0;
  for(let k=1;k<=4;k++){
    const r = floor - k;
    let full = true;
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(!board[r][c]){ full = false; break; }
    }
    if(full) rows++;
  }
  return rows / 4;
}
/* 「反推 T-Spin 槽位」：T 还有几块到的时候，先算出「把槽搭在哪里、还缺哪几格」。
   TSD 槽的几何是固定的两行：
     上排：只有 x 这一格是空的（T 的竖杆落这里），其余 9 列要填满；
     下排：x-1 / x / x+1 三格是空的（T 的横杠落这里），其余 7 列要填满；
     并且 x 列上方要留空，T 才能竖着落进去再转。
   于是「反推」就是：在这两行里，除了 T 要占的 4 格之外，还缺哪些格子 ——
   接下来的几块就往那些格子上补，同时别去占 T 要占的那 4 格。 */
function botTSlotTargetPick(board){
  /* ⚠ 几何按用户给的最小 TSD 图（这是唯一能真的转进去的形状）：
       R-1 行：x 列必须空（T 竖着落下来的通道），x-1 / x+1 至少一侧有块（单侧屋檐）
       R   行：x-1 / x / x+1 三格全空（横杆落这里）
       R+1 行：只有 x 空（stem 孔），x-1 / x+1 必须有块
     ⚠ 井列**不排除**：从用户的对局数据看（28 个 TSD 里 23 个落在同一列），
     他的 TSD 槽就是那口井 —— 同一个 1 格宽通道，I 来了打四消、T 来了打 TSD。
     旧版把井列和两侧排除掉，所以永远搭不出他要的形状（实测 spin 一直是 0）。 */
  const hs = botSurfaceRows(board);
  let best = null;
  for(let x = 1; x < COLS - 1; x++){
    /* 行号不能从 hs[x] 推 —— 井列是全空的，hs[x] 会是 TOT（表面在场地底下）。
       TSD 的两行位置由**两侧墙顶**决定：横杆行在墙顶下一行附近。 */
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
  /* 不能占：T 的 4 格 + 通道正上方那格 */
  keepSet[best.R + "," + (best.col - 1)] = 1;
  keepSet[best.R + "," + best.col] = 1;
  keepSet[best.R + "," + (best.col + 1)] = 1;
  keepSet[(best.R + 1) + "," + best.col] = 1;
  keepSet[(best.R - 1) + "," + best.col] = 1;
  return { col: best.col, gapRow: best.R, barRow: best.R + 1, need: best.need,
           needSet: needSet, keepSet: keepSet };
}
/* 「T 槽列」：T 还有几块到的时候，选一列留成 1 格宽的凹口（不往里放块），
   让两侧堆起来 → T 到时就能转进去。这是「预判 T-Spin」真正缺的一环：
   实测平场地上 45 次找路线 0 次命中，因为根本没有凹口。 */
let BOT_TS_SLOT = false;    // 预留一列当 T 槽：能让 T 真的转进去（实测 19 个 T 里 3 次旋转入位、1 次算 T-Spin），
                            // 但代价是那一列连续 1~3 块不能放，攻/块从 0.35 掉到 0.28、四消 7→5.4，
                            // 而且这些 T-Spin 基本不消行（atk 0）。等“把槽两侧两行填到只差 1 格”做完再开。
let botTSlotCol = -1;       // 正在留的 T 槽列（-1 = 没在留）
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
    if(l >= hs[c] + 1 && r >= hs[c] + 1) sc += 6;   // 两侧本来就比它高：天然凹口
    sc -= Math.abs(l - r) * 2;                 // 两侧高度越接近越好
    if(sc > bestSc){ bestSc = sc; best = c; }
  }
  return best;
}
function botTSpinPotential(board){
  let best = 0;
  for(let rot=0; rot<4; rot++){
    for(let x=-2; x<COLS; x++){
      if(!botFitsBoard(board, "T", rot, x, 0)) continue;
      let y = 0;
      while(botFitsBoard(board, "T", rot, x, y + 1)) y++;
      const cs = botTCorners(board, rot, x, y);
      if(cs.filled < 3) continue;
      const sim = botSimulateAt(board, rot, x, y);
      if(!sim) continue;
      const atk = attackLines(sim.lines, { spin:true, mini:!cs.frontBoth }, false, false);
      if(atk > best) best = atk;
    }
  }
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
        let fx = null, fy = null, ki = -1;
        for(let i=0;i<table.length;i++){
          const k = table[i];
          if(botFitsBoard(board, "T", rot, px + k[0], py + k[1])){ fx = px + k[0]; fy = py + k[1]; ki = i; break; }
        }
        if(fx === null) continue;
        const cs = botTCorners(board, rot, fx, fy);
        if(cs.filled < 3) continue;
        const sim = botSimulateAt(board, rot, fx, fy);
        if(!sim) continue;
        const atk = attackLines(sim.lines, { spin:true, mini:!cs.frontBoth && ki !== 4 }, false, false);
        if(atk > best) best = atk;
      }
    }
  }
  return best;
}
/* 生成区还剩多少余地：0 = 下一块根本出不来（BOT 直接被判负）。
   和 BotField.spawn 用的是同一套规则：从 BUF 往上最多试 SPAWN_UP 格，先试标准生成点。
   返回值 3/2/1 分别表示还能在最下面 / 抬一格 / 抬两格的位置生成，越大越安全。 */
function botSpawnRoom(board, type){
  const t = type || "T";
  for(let up=0; up<=SPAWN_UP; up++){
    const x = t === "O" ? 4 : 3, y = BUF - up;
    if(botFitsBoard(board, t, 0, x, y)) return SPAWN_UP + 1 - up;
  }
  return 0;
}

function botSimulate(board, type, rot, x, afterType, noTSpot, prevHS, y0){
  const y = (y0 === undefined) ? botDropY(board, type, rot, x) : y0;
  if(y < 0) return null;
  const cells = BOT_CELLS[type][rot];
  const grid = board.map(function(row){ return row.slice(); });
  for(let i=0;i<cells.length;i++){
    const c = x + cells[i][0], r = y + cells[i][1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = type;
  }
  let cleared = 0;
  const remain = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
    if(full) cleared++; else remain.push(grid[r]);
  }
  while(remain.length < TOT) remain.unshift(new Array(COLS).fill(0));
  /* 全消（Perfect Clear）：消行后全场为空。井位保护必须给全消让路 ——
     最后一块常常要填进井列才能清空，不能因为「井列不许碰」把全消挡掉。 */
  let isPC = false;
  if(cleared > 0){
    isPC = true;
    for(let r=0;r<TOT && isPC;r++){
      for(let c=0;c<COLS;c++) if(remain[r][c]){ isPC = false; break; }
    }
  }
  /* 井位保护：攒井期间，普通落子不许碰井列；三列井的 T-Spin 走单独的 T-Spin 通道。 */
  if(botProtectWell && botWellCol >= 0 && cleared < 4 && !isPC){
    let usesWell = false;
    for(let i=0;i<cells.length;i++){ if(botIsWellCol(x + cells[i][0])){ usesWell = true; break; } }
    if(usesWell) return null;
  }
  /* 【AI-A 纯四消】井列只允许被「四消」占用：任何只消 1~3 行却用了井列的落点直接非法。
     以前靠 botProtectWell（要求井口还剩 ≥2 行），一旦井口只剩 1 行保护就自动关了，
     于是一个 I 会冲进井里消 1~3 行 —— 那正是「四次一消的节奏被打断」的来源。
     注意：botWellFillPlan（井带废了用 I 填井）是另走一条路，不受这里影响。 */
  if(botAOnly && BOT_WELL_HARD && !BOT_CLEAN && botWellCol >= 0 && cleared < 4){
    for(let i=0;i<cells.length;i++){
      if(botIsWellCol(x + cells[i][0])) return null;
    }
  }
  /* T 槽列保护：留槽期间普通块不许占这一列（T 自己不受限），两侧照常往上堆，
     自然就形成一个 1 格宽、深度 1~2 的凹口 —— T 到时才转得进去。 */
  if(BOT_TS_SLOT && botTSlotCol >= 0 && type !== "T"){
    for(const p of occupied(type, rot, x, y)){
      if(p[0] === botTSlotCol) return null;
    }
  }
  // T 槽潜力只跟落完之后的场地有关，三种垃圾空缺列共用一次计算
  const tsPot = (!noTSpot && botTSpotOn) ? botTSpinPotential(remain) : 0;
  const after = afterType || botSpawnProbe;
  /* 学习型评估要用「这一手占了哪些格子」判断有没有碰井列 */
  BOT_LEARN_CELLS = occupied(type, rot, x, y);
  /* 【I 保留】井口已经快铺好了却把这块 I 打到井外 → 白丢一次四消。
     用户原话："只有 1 块 I 时优先用于预判而不是堆叠"。只在这一手消不到 4 行、
     且没落在井列时罚；罚金随井的成熟度（iPot）提高。必须放在这里：
     botBoardScore 只拿到棋盘，不认识当前块是什么（之前放进去直接 ReferenceError）。 */
  let iReservePen = 0;
  if(botAOnly && BOT_I_RESERVE && type === "I" && botWellCol >= 0 && cleared < 4 && !botUsesWell("I", rot, x, y)){
    const iPotNow = botIQuadPotential(board);      // 井口成熟度（0~1），只在 I 这一手算，便宜
    if(iPotNow > BOT_I_RESERVE_MIN) iReservePen = BOT_I_RESERVE_W * iPotNow;
  }
  const evalView = function(view, dead){
    const st = botBoardScore(view, cleared, false, prevHS, tsPot);
    let sc = st.score - iReservePen;
    /* 「可用块型数」：这一手之后还有几种（Next 窗口里的）方块能干净落下。
       只在当前这一手（noTSpot=false）算 —— 一局只评估几十个候选，代价可以忽略。 */
    if(!noTSpot && BOT_FLEX_W > 0) sc += BOT_FLEX_W * botFlexScore(view);
    if(botGarbage > 0){
      // 头顶有攻击时，消行价值更高（既抵消攻击，又把抬起来的场地压回去）
      sc += cleared * 5 + (cleared > 0 ? Math.min(botGarbage, cleared) * 4 : 0);
      if(dead) sc -= 900;                             // 这一手会被垃圾顶出 → 几乎不能选
    }
    return { sc: sc, st: st };
  };
  let score = 0, refBoard = remain, hs = null, deadAny = false, room = 4;
  if(botGarbage > 0){
    // 空缺列不确定 → 按三档代表列算期望，而不是只按最坏情况
    for(const gp of botGarbageGaps(remain, botGarbage)){
      const lifted = botLiftWithGarbage(remain, botGarbage, gp.col);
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
  /* I 块是井唯一的“子弹”：7-bag 每 7 块才发 1 个，被横着拿去堆叠/补行，这一袋就消不了四。
     所以按「这一块 I 的去向」加权（不硬性强制，交给搜索自己权衡）：
       · 井口开着 ≥4 且整块落进井列 → 奖励（这是四消）
       · 井口开着但深度不足 4 就塞进井里 → 小罚（没消行，白占井）
       · 有井却把 I 落在别处 → 罚（等于丢掉这一袋的 I） */
  if(type === "I" && !BOT_CLEAN && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
    let openRows = 0;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]) break; openRows++; }
    if(openRows >= 2){
      let allWell = true;
      for(const p of occupied(type, rot, x, y)){ if(p[0] !== botWellCol){ allWell = false; break; } }
      if(allWell && openRows >= 4) score += BOT_I_WELL_W;
      else if(allWell) score -= BOT_I_EARLY_W;
      else if(!botSecondIAvail) score -= BOT_I_WASTE_W;   // 只有 1 个 I 时别拿它去堆叠（软约束，别硬删候选）
    }
  }
  /* 预判四消（AI-A）：井口上方那 4 行填得越满，越接近「I 到手就能消 4」。
     满的不用再奖励（那时就是等 I），所以只按「填充率的平方」加成。 */
  if(botPreQuadOn && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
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
      const cells = occupied(type, rot, x, y);
      for(let i=0;i<cells.length;i++){
        const p = cells[i];
        if(p[0] !== botWellCol && p[1] >= floorRow-4 && p[1] < floorRow && !board[p[1]][p[0]]) filled++;
      }
      const ratio = cellsN ? (filled / cellsN) : 0;
      score += ratio * ratio * BOT_QUAD_FILL_W;
    }
  }
  /* 反推 T 槽：T 在 1~3 块内时，往槽的缺口补格子加分、占掉 T 的 4 格扣分。
     这样前几块会主动把 TSD 的两行铺出来，而不是等 T 到了才临时找地方转。 */
  if(BOT_TS_PREP_W > 0 && botTSlotTarget && type !== "T" && botTDist >= 1 && botTDist <= 3){
    let gain = 0;
    for(const p of occupied(type, rot, x, y)){
      const key = p[1] + "," + p[0];
      if(botTSlotTarget.needSet[key]) gain += BOT_TS_PREP_W;
      if(botTSlotTarget.keepSet[key]) gain -= BOT_TS_PREP_PEN;
    }
    score += gain;
  }
  /* 挖洞效率：洞上方只压了 1~2 行时，把「压住洞的那一行」的空格补上就是在挖开它
     （补满即消行、洞立刻露出来）。以前只奖励「真的消了行」，补一半不算，
     于是 BOT 宁可拿 O 把堆高两行，也不肯用 J 去补那一格 —— 结果洞越埋越深。 */
  if(BOT_DIG_FILL_W > 0 && botAOnly && !BOT_CLEAN){
    const shallow = botShallowHolesCached(board, 2);
    const dropY = shallow.length ? botDropY(board, type, rot, x) : -1;
    if(shallow.length && dropY >= 0){
      const cells = occupied(type, rot, x, dropY);
      const hit = {};
      for(let i=0;i<shallow.length;i++){
        const sh = shallow[i];
        const coverRow = sh.row - sh.cover;          // 最靠近洞的那一行
        for(let k=0;k<cells.length;k++){
          const p = cells[k];
          if(p[1] !== coverRow || p[0] === sh.col) continue;
          if(board[p[1]][p[0]]) continue;
          const key = p[1] + "," + p[0];
          if(hit[key]) continue;
          hit[key] = 1;
          score += BOT_DIG_FILL_W;
        }
      }
    }
  }
  /* 被放弃的井：主动填掉。落在那一列（不管是竖 I 插进去、还是用别的块盖上去）都给分 ——
     放任不管的话它会一直张着嘴等 I，而这一袋的 I 已经不够分了。 */
  if(botAOnly && botAbandonWells.length && BOT_ABANDON_W > 0){
    const dyA = botDropY(board, type, rot, x);
    if(dyA >= 0){
      const csA = occupied(type, rot, x, dyA);
      for(let i=0;i<csA.length;i++){
        if(botAbandonWells.indexOf(csA[i][0]) >= 0) score += BOT_ABANDON_W;
      }
    }
  }
  /* AI-A：手上是 I、又刚好处在「没井」的挖洞期（botWellCol < 0）时，别把 I 丢在中间 ——
     越靠边越好。挖洞期把 I 扔在场上中间是最亏的：既消不了 4，又挡了后续的挖掘路线。 */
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
  /* 挖洞期还往上堆是最亏的：就算没直接埋住洞，堆高也会让「消掉洞上方那几行」越来越难。
     所以加高要单独付代价，越加越贵 —— 这样「下一块能挖开」时，这一手会主动选不加高的落点。 */
  if(botAOnly && botGoal === "dig" && BOT_DIG_HEIGHT_W > 0){
    const hBefore = botMaxHeight(board), hAfter = botMaxHeight(refBoard);
    if(hAfter > hBefore) score -= (hAfter - hBefore) * BOT_DIG_HEIGHT_W;
  }
  // 落完这一手，下一块还出得来吗？出不来等于直接输。这里只记录结果、不改分数
  // （改分数会盖掉「空洞 / 起伏」的判断），真正的取舍放在 botPlanActions 的挑选顺序里。
  /* 井还健康（带内无洞）时不该去打普通消行：那会把「等 I 来消 4」的节奏打断。 */
  if(cleared > 0 && cleared < 4 && botWellCol >= 0 && BOT_NO_ORD_W > 0 &&
     stackHeight(board) <= BOT_NO_ORD_MAXH) score -= BOT_NO_ORD_W;
  const nB2B = cleared > 0 ? (cleared === 4 || isPC) : botLiveB2B;
  const nCombo = cleared > 0 ? Math.min(20, botLiveCombo + 1) : 0;
  return { b2b: nB2B, combo: nCombo, grid: refBoard, lines: cleared, score: score, agg: hs.agg, holes: hs.holes,
    holeDepth: hs.cover, cleared: cleared, spawnRoom: room, garbageDead: deadAny,
    hs: { cover: hs.cover, holes: hs.holes, holeW: hs.holeW, coverSum: hs.coverSum, minCover: hs.minCover, dee: hs.dee } };
}
/* 统一的地形评估（落块和 T-Spin 都用它，避免两套分数不可比）：
     堆高 agg、起伏 bump、空洞 holes、**深洞 holeDepth**（要挖几行才能通）、
     消行类型加成、T 槽潜力（只有接下来几块里有 T 时才计入）。
   holeDepth 是「每个洞上方压了几块」的累加：埋在底下要消好几行才能挖开的洞，
   代价是浅洞的好几倍 —— 这是之前 BOT 老爱压出深洞的直接原因。 */
  /* ---------- Cold Clear 式统一评估（AI-A 主评估）----------
     把 MisaMino / Cold Clear 这类成熟对战 AI 的做法搬过来：**不再堆手写特例**，
     而是一套特征 + 一组调好的权重，让深搜去权衡。
     权重直接照抄 cold-clear `bot/src/evaluation/standard.rs` 的默认值
     （他们就是在 10 宽对战棋盘上调的），只把 top_half / top_quarter 的行高阈值
     改成我们 20 行可见区对应的 10 / 15。
     返回结构和 botBoardScore 一致，所以 botSimulate 那边不用改。 */
function botCCScore(board, cleared){
  const heights = BOT_CC_H;
  const covered = BOT_CC_COVER;      // 每列：洞数
  const cavity = BOT_CC_CAV;         // 每列：1 格宽竖缝里的格子数
  const overhang = BOT_CC_OH;        // 每列：压住洞的那些格子数（= 洞的 cover 之和）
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
      /* 空且上方有块 → 一个「被盖住的格子」；左右都被占则是 1 格宽竖缝（cavity） */
      if(aboveCnt[c] > 0){
        covered[c]++;
        overhangCells += aboveCnt[c];          // 这个洞上方压了多少块（overhang 的总量）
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
    if(prev === 0) rowTrans++;          // 右边界
  }
  /* 井：深度 = 井列两侧墙的最低高度 - 井列高度 */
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
  /* 四消带填充率：井底往上 4 行、除井列以外填满的比例² —— 这是把「等 I 一发四消」
     这个专属目标写成一个普通特征，让统一评估也能主动把带铺好。 */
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
  /* T 槽（CC 的 tslot 特征）：给每个「能塞进 T 的空格」按 4 个斜角里填了几个来计数，
     权重 [8,148,192,407] —— 三格角填满的槽值 407，比四消（390）还高。
     这正是 Cold Clear 以 TSD 为主的原因：TSD = 4 攻 / 2 行，效率是四消的两倍。
     我们的评估以前完全没有这一项，所以 TSD 根本不会被"看中"。 */
  let tslot0 = 0, tslot1 = 0, tslot2 = 0, tslot3 = 0;
  if(BOT_CC_TSLOT_ON){
    for(let r=BUF;r<TOT;r++){
      const row = board[r];
      const below = (r + 1 < TOT) ? board[r+1] : null;
      for(let c=0;c<COLS;c++){
        if(row[c]) continue;
        if(!(below === null || below[c])) continue;      // 下面得是实心（或者贴底）
        /* 只认「露天」的槽：这一列上方没有块（r < 该列最上面的实心行）。
           否则洞里那些被埋着的空格也会被算成 T 槽，BOT 会为了凑角去挖洞。 */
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

function botBoardScore(board, cleared, withTSpot, prevHS, tsPre){
  /* AI-A 走 Cold Clear 式统一评估：一套特征 + 一组调好的权重，不再靠手写特例。 */
  if(botAOnly && (BOT_CC_EVAL || BOT_CLEAN)) return botCCScore(board, cleared);
  /* 学习型评估（从用户对局拟合出来的偏好）：只在开关打开时混进去 */
  const learnBonus = (botAOnly && BOT_LEARN_W > 0) ? BOT_LEARN_W * botLearnScore(board, cleared, BOT_LEARN_CELLS) : 0;
  const heights = [];
  const botVSort = BOT_VSORT_SCRATCH;    // 中位高度的插入排序用（复用，不分配）
  /* 洞的代价分三项（「洞」= 空格且同列上方有块，所有这样的格子都算）：
       holes  = 洞的格子数，轻罚（这些格子迟早要填）
       cover  = **最上面那一行洞里**压得最多的行数。这一行（最小的行号）是"卡住一切"的
                那个洞：它不被清掉，下面的洞也动不了。所以只在更高处挖出新洞才会被罚；
                把下面的洞埋得更深不影响 cover。
       dee    = 全场最深洞的覆盖行数，默认 0（按"下方的洞埋深没影响"处理），
                想更保守可以调大。
     之前是「每个洞 × 各自覆盖行数」累加，导致 BOT 完全不敢在有洞的列上堆块。 */
  let holes = 0, cover = 0, dee = 0, high = 0, holeW = 0, topHoleCol = -1, garbCells = 0, coverSum = 0, minCover = 99;
  /* 一次扫描同时算出：列高、洞数、cover 总和、最高洞所在行/列。
     之前先单独扫一遍找 topHoleRow，再整个棋盘扫第二遍 —— 每块 sim 都要扫 800 格，
     而这里 400 格就够了：每列只记「最上面那个洞」的行号和它上方压了几块。 */
  let topHoleRow = TOT;
  /* 复用 scratch（每次评估都 new 三个 10 元数组 = 一块棋 2700 次分配）。
     语义完全一样：每个格子只被写一次，之后只读。 */
  const firstHoleRow = BOT_FHR_SCRATCH, firstHoleAbove = BOT_FHA_SCRATCH, aboveCol = BOT_ABOVE_SCRATCH, seenCol = BOT_SEEN_SCRATCH;
  const firstFillRow = BOT_FFR_SCRATCH;
  for(let c=0;c<COLS;c++){ firstHoleRow[c] = TOT; firstHoleAbove[c] = 0; aboveCol[c] = 0; seenCol[c] = 0; firstFillRow[c] = -1; }
  /* 按行扫（外层行、内层列）：每格只做一次 board[r] 解引用，比按列扫
     （board[r][c] 每次两跳）快得多，结果逐格等价。 */
  for(let r=0;r<TOT;r++){
    const row = board[r];
    const hf = (TOT - r) / TOT;
    for(let c=0;c<COLS;c++){
      const v = row[c];
      if(v){
        if(v === "G" || (typeof v === "object" && v.t === "G")) garbCells++;
        if(!seenCol[c]){ seenCol[c] = 1; firstFillRow[c] = r; }
        aboveCol[c]++;
      } else if(seenCol[c]){
        /* 任何地方的洞都算（井列也算）：井列被填死只是「放弃这一发四消」（well 归零），
           但那些空洞本身照样是场上要挖的洞 —— 以前给井列开口子，BOT 就为了保井
           把块塞到别处、在高处戳个新洞，井保住了地形却更烂。 */
        const above = aboveCol[c];
        holes++;
        coverSum += above;
        if(above < minCover) minCover = above;
        // 「洞越高，罚越重」：行号越小 = 视觉上越靠上，权重越大（场地底端 ≈ 0，顶端 ≈ 1）
        high += hf;
        holeW += hf * hf;
        if(above > dee) dee = above;
        if(firstHoleRow[c] === TOT){ firstHoleRow[c] = r; firstHoleAbove[c] = above; }
      }
    }
  }
  for(let c=0;c<COLS;c++) heights.push(firstFillRow[c] < 0 ? 0 : (TOT - firstFillRow[c]));
  /* 高度差（全场最高 - 最低）：好几项罚分在差得不够大时恒为 0，
     算一次 spread 就能把这些循环整段跳过（结果完全一样）。
     纯四消阶段场地大部分时候是平的 → 省下的是真金白银。 */
  let minH = TOT, maxHNow = 0;
  for(let c=0;c<COLS;c++){ const hh = heights[c]; if(hh < minH) minH = hh; if(hh > maxHNow) maxHNow = hh; }
  const spread = maxHNow - minH;
  for(let c=0;c<COLS;c++){
    if(firstHoleRow[c] < topHoleRow){ topHoleRow = firstHoleRow[c]; topHoleCol = c; cover = firstHoleAbove[c]; }
    else if(firstHoleRow[c] === topHoleRow && firstHoleRow[c] < TOT && firstHoleAbove[c] > cover){ cover = firstHoleAbove[c]; topHoleCol = c; }
  }
  /* 「洞列不许高过其他列」这条实测没用：洞能不能挖开，取决于洞上面压了几行，
     而不是这一列相对别人高多少。正确做法见后面的 buryPen / clearDig。 */
  const wellHole = false;   // 井列不再特殊对待：被填死时 well 会因为深度归零自己消失
  let bump = 0, agg = 0;
  /* 井列把场地切成左/右两块：起伏只在各自那侧算。
     以前跨井也算 bump，井壁（高）和井底（0）的落差把这一项撑爆，
     两侧真实的锯齿反而看不出来 —— 于是紧挨井口那一列被搭出「需要 I 才能补」的缺口也不痛。 */
  for(let c=0;c<COLS;c++){
    agg += heights[c];
    if(c && c !== botWellCol && c - 1 !== botWellCol) bump += Math.abs(heights[c] - heights[c-1]);
  }
  /* 预判消 4 期间（AI-A）：I 是留给井的，所以「只有 I 才填得平」的地形一律当坏地形。
     典型形状：1 格宽、左右（或边墙一侧）都比它高 ≥2 的竖缝 —— 用别的块填必然造洞，
     只能等下一个 I，而这一袋的 I 已经预定给井了。 */
  let iOnlyPen = 0;
  /* 缝至少要比邻居低 BOT_IONLY_MIN_DIG 行；整场高度差都不够时不可能出现，整段跳过。 */
  if(botAOnly && BOT_IONLY_W > 0 && botWellCol >= 0 && spread >= BOT_IONLY_MIN_DIG){
    for(let c=0;c<COLS;c++){
      if(c === botWellCol) continue;
      const h = heights[c];
      /* 井列既不参与「自身是不是窄缝」，也不参与和邻居比较：
         贴着井的那一列只看外侧邻居（井底永远是 0，拿它比就把这一侧永远判成「不深」）。 */
      const sides = [];
      if(c > 0 && c - 1 !== botWellCol) sides.push(heights[c-1] - h);
      if(c < COLS-1 && c + 1 !== botWellCol) sides.push(heights[c+1] - h);
      if(!sides.length) continue;
      const dig = (sides.length === 1) ? sides[0] : Math.min(sides[0], sides[1]);
      /* 只罚「真的只有 I 能填」的缝：默认井深 ≥3 行（竖着的 J/L 就能补 2 行，不算 I-only）。
         以前连 2 行也罚、再加 1 行台阶半价，属于凭形状猜，已经删掉。 */
      if(dig >= BOT_IONLY_MIN_DIG) iOnlyPen += (dig - 1) * BOT_IONLY_W;
    }
  }
  let wallPen = 0;
  if(BOT_WELL_WALL_W > 0 && botWellCol > 0 && botWellCol < COLS-1){
    wallPen = Math.abs(heights[botWellCol-1] - heights[botWellCol+1]) * BOT_WELL_WALL_W;
  }
  /* 台阶惩罚：相邻列高度差超过 1 行就是「锯齿」。这不只是难看 ——
     方块落上去一定会把低那列的上方格住，于是「任何落点都造洞」。
     实测一张阶梯形场地（高度 [11,12,11,9,8,9,0,8,11,9]）里 34 个 J 落点
     全部造洞、零个干净落点，BOT 只能退化成「挑最少洞的」。
     原来的 bump 权重只有 0.03（等于没管），这里单独按「超过 1 行的落差」罚。
     井列附近不罚：井壁本来就要比井底高一截。 */
  let stepPen = 0;
  if(BOT_STEP_W > 0){
    for(let c=1;c<COLS;c++){
      if(c === botWellCol || c - 1 === botWellCol) continue;
      const dd = Math.abs(heights[c] - heights[c-1]);
      if(dd > 1) stepPen += (dd - 1) * BOT_STEP_W;
    }
  }
  /* 窄洞（宽 1 格）：只有 I / J / L 竖着能填，而 I 通常要留给井 → 这种形状等于「逼你拿 I 去填」。
     「可用块型数」按 Next 窗口加权，Next 里没有 J 时这种洞不会被察觉；这条与 Next 无关，直接按形状罚。 */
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
  /* 四消带里有没有洞：I 只填井列，补不了别处的洞 —— 带内一有洞，这发四消就废了。 */
  let bandHole = 0, bandClean = true;
  if(BOT_BAND_HOLE_W > 0 && botWellCol >= 0){
    let floorR = TOT;
    for(let r=BUF;r<TOT;r++){ if(board[r][botWellCol]){ floorR = r; break; } }
    if(floorR - 4 >= BUF){
      /* 「这一格上方有没有块」= 「该列最上面那个实心行的行号 < r」，而 heights 上面已经算过了
         （firstFilledRow = TOT - heights[c]）→ O(1)，不用再往上扫一列。 */
      for(let r=floorR-4;r<floorR;r++){
        for(let c=0;c<COLS;c++){
          if(c === botWellCol) continue;
          if(board[r][c]) continue;
          if(heights[c] > 0 && (TOT - heights[c]) < r){ bandHole++; bandClean = false; }
        }
      }
    }
  }
  /* 只打四消的阶段：带内干净时，场上任何洞都会逼出普通消行 → 一律加重罚 */
  /* 只打四消阶段：有井时场上任何洞都会逼出普通消行 → 加重罚（不引用 bandClean，避免作用域问题） */
  const qmodeHolePen = (holes > 0 && botWellCol >= 0) ? holes * BOT_QUADMODE_HOLE_W : 0;
  /* 「没人能填的洞」：场上一个洞都没有时直接跳过（这一步本身要扫全盘 + 逐洞找填补者，
     是评估里最贵的一项；纯四消阶段大多数时候洞里是 0，白扫非常亏）。 */
  const unfillable = (holes > 0) ? botHoleBadCount(board) : 0;
  const maxH = Math.max.apply(null, heights);
  /* 消行奖励按「攻击数」给，而不是按消掉几行：
     攻击表里 4 消 = 4、3 消 = 2、2 消 = 1、单消 = 0，所以单消本身几乎不给分，
     只保留两条能拿分的情形 —— 真把洞挖开了（最高洞的覆盖行数下降），或者把洞填掉了。
     这样「消 1」就只在挖洞 / 平衡地形时才会出现，不会再为了凑消行去造洞。 */
  /* 攻击数按游戏里的真实规则实时算：T-Spin（这条路径没有旋转，交给 botTSpinOptions 算）、
     B2B、Combo、全消都会改变攻击值。以前那张「4 消=4 / 3 消=2 / 2 消=1」的死表
     等于永远不开 B2B 和 Combo，多消和全消的收益被低估。 */
  const perfectClear = (cleared > 0 && maxH === 0);
  const clearAtk = attackLines(cleared, null, botLiveB2B, perfectClear, sfxComboAttack(botLiveCombo + 1));
  let bonus = clearAtk * BOT_CLEAR_W;
  if(cleared === 1){
    const pvH1 = prevHS ? prevHS.holes : botPrevHoles;
    const pvCS1 = prevHS ? (prevHS.coverSum === undefined ? coverSum : prevHS.coverSum) : botPrevCoverSum;
    /* 挖洞进度按「所有洞 cover 总和的下降」算：最高的洞可能换人/下移，
       只看某个洞的 cover 会出现“消了行但所需行数没减少”的假象；
       总和下降 = 真的消掉了洞上方的行。 */
    const dugAny = (pvCS1 > coverSum) || (pvH1 > holes);
    /* 无效单消：既没挖开原有的洞、也没填掉洞 —— 纯属为了消行而消行。
       消掉一行会让 agg 掉 10 格（≈5 分），不压一点就总账还是赚的，所以这里扣回来：
       堆得低时重罚（没理由消），堆得高时轻罚（可能是在降压）。 */
    if(!dugAny) bonus -= (maxH < 10 ? BOT_SINGLE_PEN : BOT_SINGLE_PEN * 0.4);
  }
  /* 单消惩罚：只在「这一手什么都没变好」时才罚。
     如果消掉这一行正好把最高的洞挖开（覆盖行数变少）或者把洞填掉了，
     那就是在挖洞，不该再罚 —— 以前一律 −14，导致明明能解开洞也不做。
     另外基准值也从 14 降到 8：单消本身不是罪，只是收益低。 */

  /* 井位（well）：留一列不放块，攒一发四消。
     只有「这一列比其他所有列都低至少 4 行」才真能攒出四消，所以用
     「其他列里最矮的那列 - 井列高度」（0~4）当深度，越够越值钱。
     以前没有这一项：平坦堆叠时每一行迟早会被填满，只能一行一行地消，
     单消 / 双消的攻击效率极低；有了井，普通块根本凑不满一行，只能等 I 落井四消。
     只在「没有垃圾行、没有待受攻击、洞不多」时开：有垃圾时要先消行抵消、
     攒井会把场地堆高、还会挡住垃圾行的消行；洞多了先挖洞。 */
  const wellHolesMax = (typeof botGoal !== "undefined" && (botGoal === "well" || botGoal === "stack")) ? 2 : BOT_WELL_MAXHOLES;
  const wellMode = BOT_WELL && botWellCol >= 0 && !wellHole && garbCells === 0 && holes <= wellHolesMax &&
                   botGarbage <= BOT_WELL_MAXG && maxH <= BOT_WELL_MAXH;
  let well = 0;
  if(wellMode){
    /* 预判：井底用全场最高的洞，而不是“井列自己的洞”——井列自己的洞可能在很深的地方，
       拿它当井底会把井深算错。
       注意：这里**不用**再跑一遍 botHoleState —— 上面第一趟扫描已经算出了 topHoleRow
       （全场最上面的那个洞），两者定义完全一致。以前每次评估多扫 400 格。 */
    let hw = (holes > 0) ? (TOT - topHoleRow) : 0;
    let wall = TOT;
    for(let c=0;c<COLS;c++) if(!botIsWellCol(c) && heights[c] < wall) wall = heights[c];
    const rawDep = Math.max(0, wall - hw);
    /* 井深有效区间 4~6 行：4 行就够一发四消，6 行往上每多一行都是白扔的高度。
       0~3 行仍然给「还立着的井」一点底分（正在建墙），但超过 6 行要按行倒扣，
       否则 BOT 会心甘情愿围着一口 10 格深的空沟堆墙（实测就是这样堆到 11~12 行）。 */
    const dep = Math.min(BOT_WELL_DEPTH, rawDep);
    if(dep > 0) well = BOT_WELL_W * dep + BOT_WELL_BONUS;
    if(rawDep > BOT_WELL_DEPTH) well -= (rawDep - BOT_WELL_DEPTH) * BOT_WELL_OVER_W;
  }
  /* 深谷 / 多口井（用户报的那个卡死）：一行要能消掉，必须所有列都填到那一行。
     除井列以外，任何比中位高度矮出 BOT_VALLEY_GAP 行以上的列都是「第二口井」——
     留着它，整行就永远凑不满，BOT 只能往别的列上堆、越堆越高。
     每差一行都扣分把它往上拉；井列自己豁免（一口井是允许的）。
     只在「没有垃圾行 / 没有待受攻击 / 洞不多」时开：这时才是在补地形，
     有垃圾要顶进来时先把行消掉更划算。 */
  const valleyMode = BOT_VALLEY_W > 0 && garbCells === 0 && holes <= BOT_WELL_MAXHOLES &&
                     botGarbage <= BOT_WELL_MAXG && maxH <= BOT_WELL_MAXH;
  let valley = 0;
  /* spread ≤ BOT_VALLEY_GAP 时 vmed - h - gap 必然 ≤ 0（vmed ≤ max，h ≥ min）→ valley 恒为 0，
     整段（含 10 元排序）跳过。 */
  if(valleyMode && spread > BOT_VALLEY_GAP){
    /* 中位高度：以前每次评估都 heights.slice().sort()（分配 + 排序，一块棋 900 次评估 =
       900 次分配）。改成往复用数组里插入排序，结果完全一样，但不再分配。 */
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
  /* T 槽权重：基因里的 tspin（默认 0）+ 距离权重（T 越近越值钱）。
     距离 1 块 → +6；2 块 → +4；3 块 → +2；更远 / 没 T → 只剩基因权重。 */
  const tsW = (g.tspin || 0) +
    ((botTDist >= 0 && botTDist <= 3) ? BOT_TS_PRED_W * (1 - botTDist / 4) : 0);
  /* 预判 I 四消：井列现在补一个 I 就能消几行（0~1）。这是「井是否已经准备好」的直接度量，
     让 BOT 主动把墙铺到井口、而不是等 I 来了才发现没地方放。 */
  const iPot = (BOT_I_POT_W > 0) ? botIQuadPotential(board) : 0;
  const coverW = (g.cover === undefined ? 0.8 : g.cover);
  const deeW = (g.dee === undefined ? 0 : g.dee);
  const highW = (g.high === undefined ? 3.0 : g.high);
  const digW = BOT_DIG_ENABLED ? (g.dig === undefined ? 2.0 : g.dig) : 0;
  // 挖洞奖励（只看「变化量」）：最高的洞上方少了几行、或者洞被填掉了，额外加分。
  // 这是常用的 downstacking 思路：消掉压在洞上的那几行才是真正在「挖」，光不压是保守。
  // prevHS 必须传「这一手之前」的洞状态，多步搜索里每一层才能各自算各自的转移奖励。
  const pvCover = prevHS ? prevHS.cover : botPrevCover;
  const pvHoles = prevHS ? prevHS.holes : botPrevHoles;
  const pvHoleW = prevHS ? (prevHS.holeW === undefined ? botPrevHoleW : prevHS.holeW) : botPrevHoleW;
  // 挖洞奖励只在「真正要执行的那一手」算：深搜里每一层都给的话，同一个挖洞动作会被
  // 6 层累加放大，BOT 会为了凑挖掘奖励去造洞、堆高（实测洞数翻倍、攻击掉一半）。
  const digOn = !prevHS || prevHS.digOK !== false;
  /* 只罚「变差」，不奖「变好」：
     给「挖开」发奖励的话，BOT 会为了凑这点奖励去先造洞再挖（实测洞数翻倍、攻击掉一半），
     所以默认只算代价 —— 这一手如果新造了洞、或者把最高的洞压得更深，就扣分。
     想让它主动挖（downstacking）可以把 DIG_REWARD 打开。 */
  /* 「补墙」豁免：最高洞所在的那一列如果还矮于全场中位高度，说明它是要被填起来的
     一面墙 —— 不填它这一行就永远凑不满、只能越堆越高（这就是「多列深井 + 其中一个井
     正好压在最高的洞上方」时卡死的原因）。这种「补墙」的块不算压洞，cover 的代价先免掉；
     等它填到中位高度以上、真的开始把洞埋深了，再按原样罚。 */
  let coverEff = cover;
  if(BOT_WELL_WAIVE_COVER && valleyMode && botWellCol >= 0 && topHoleCol >= 0){
    const srt = heights.slice().sort(function(a,b){ return a - b; });
    const med = (srt[(COLS >> 1) - 1] + srt[COLS >> 1]) / 2;
    if(heights[topHoleCol] < med) coverEff = 0;
  }
  let dig = 0;
  if(digOn && pvCover > 0){
    /* 挖掘的唯一目标是：用最少块数把预判洞上方的覆盖削掉，且不造新洞。
       直接按“覆盖减少的行数”给分/扣分；消行数本身不参与这里。 */
    if(coverEff > pvCover) dig -= (coverEff - pvCover) * 3;             // 又往洞上压了
    else if(coverEff < pvCover) dig += (pvCover - coverEff) * 8;        // 直接削掉覆盖
    else dig -= 2;                                                      // 没进展：白费一块
  }
  /* 新造洞的代价（这一手多出来的洞，任何地方都算）：
       base  = 每多一个洞的固定代价；
       wsum  = 「高度权重平方」的增量：同样多一个洞，挖在场地下方只有一点点，挖在顶上就是满额 ——
               这就是「洞越高罚越重」。两项加起来，造洞的代价远大于消行 / 攒井的收益，
       所以 BOT 会优先选「不造洞」的落点，实在躲不开才挑最低最浅的。
     只在真正要执行的那一手算（digOn）：搜索结果里每层都加会被层数放大，反而诱发造洞。 */
  const newHoleN = Math.max(0, holes - pvHoles);
  const newHoleW = Math.max(0, holeW - pvHoleW);
  /* 消行时的挖洞取向：
     - 直接把最高的洞挖开（cover 下降）→ 奖励；
     - 把原有的洞填掉（holes 下降）→ 奖励，但这一手不许新造洞（newHoleN === 0），
       避免「先造洞再挖洞」来刷奖励；
     - 消行反而把洞压得更深（cover 上升）→ 额外罚。
     只看这一手之前就存在的洞；新洞的代价由 holePen 单独处理。 */
  const pvCoverSum = prevHS ? (prevHS.coverSum === undefined ? coverSum : prevHS.coverSum) : botPrevCoverSum;
  const dugRows = Math.max(0, pvCoverSum - coverSum);
  const filledHoles = Math.max(0, pvHoles - holes);
  /* 最高的洞（视觉最上方）这一手被挖开了几行；cover 归 0 = 直接挖开、洞已经露出来，
     下一块就能填。这种“立即能挖开”的落点要单独重奖，不能因为消行后地形分低就被放弃。 */
  const topDug = Math.max(0, pvCover - cover);
  const openHole = (cleared > 0 && pvCover > 0 && cover === 0);
  let clearDig = 0;
  if(cleared > 0){
    if(newHoleN === 0){
      clearDig += BOT_CLEAR_DIG_W * dugRows;
      clearDig += BOT_CLEAR_FILL_W * Math.min(filledHoles, pvHoles);
      /* 立即挖开/削 cover 的奖励也必须在「这一手没造新洞」时才给；
         否则 BOT 会先造一个洞再挖它来刷奖励。 */
      clearDig += BOT_TOP_DIG_W * topDug;
      if(openHole) clearDig += BOT_OPEN_HOLE_W;
    }
    /* 只看最高的洞：cover 没降、也没填掉洞，就是无效推进。下方的洞不计。 */
    if(cleared > 1 && pvHoles > 0 && dugRows === 0 && filledHoles === 0){
      clearDig -= BOT_CLEAR_NODIG_PEN;
    }
  }
  /* 埋洞惩罚只看「最高的洞」= 视觉最上方（行号最小）的那个洞的 cover。
     消行时它上面的行被清掉，cover 会降；但消完后“最高洞”可能换成下一行的洞，
     只看 cover 会看不到刚才那一手已经把旧最高洞挖开了 —— 所以挖洞进度另看 coverSum 下降。 */
  const buryPen = (cover > pvCover) ? (cover - pvCover) * BOT_BURY_W : 0;
  /* 挖洞进度（不依赖消没消行）：coverSum = 所有洞上方压着的方块总数。
     减少 = 真的在把洞挖开；增加 = 又把洞埋深了 —— 哪怕同时补了几个空格也是白补。
     以前只在「这一手消了行」时才奖励挖洞，于是「填几个空格、顺手把洞上加高」看起来也不亏。 */
  let digProgress = 0;
  if(digOn && BOT_DIG_PROGRESS_W > 0){
    const dCover = coverSum - pvCoverSum;
    /* 挖开一层 = 真进度；把洞上加高 = 白干（哪怕同一手补了几个空格）。
       「消行但没削到洞上方」不会进这里（coverSum 没变），所以不会误奖励。 */
    if(dCover < 0) digProgress += (-dCover) * BOT_DIG_PROGRESS_W;
    else if(dCover > 0) digProgress -= dCover * BOT_DIG_BURY_W;
  }
  let holePen = 0;
  if(digOn && newHoleN > 0){
    holePen = BOT_HOLE_PEN_N * newHoleN + BOT_HOLE_PEN_W * newHoleW;
    /* 不再因为「这一手能挖洞」而减免新洞惩罚：那会诱导先造洞再挖。
       挖洞奖励本身也只在 newHoleN === 0 时给。 */
  }
  if(digOn){
    if(newHoleN > 0) dig -= newHoleN * 3;                                // 挖洞罚分（新洞代价加大）
    else if(DIG_REWARD && newHoleN === 0) dig += Math.max(0, pvHoles - holes) * 1.5;
  }
  // 洞越深，代价增长越快：这样它在「压一行」和「挖两行」之间会主动选挖
  /* 压洞代价封顶：一个洞被压到 4 行以上时，再怎么压代价也不再增加。
     否则「要把整行凑满、必须从洞上方那一列填上去」时，越填越亏，BOT 就一直躲着
     那几列不填 —— 行永远凑不满，只能越堆越高（多口深井 + 井在洞上方时卡死）。 */
  const coverCap = (BOT_COVER_CAP > 0 && coverEff > BOT_COVER_CAP) ? BOT_COVER_CAP : coverEff;
  const coverCost = coverW * coverCap + coverW * 0.35 * coverCap * coverCap;
  /* 堆井期：其余 9 列的高度尽量齐平（差 ≤2 最优，最多不超过 3）。
     以前只罚相邻起伏（bump 0.18），一列高、一列低的「大台阶」几乎不痛不痒，
     于是墙越铺越歪、井深够了也凑不齐整行。这里按「最高 - 最低」直接罚。 */
  /* 堆井期平墙，但别为平墙造洞：
     - I 一次能补 4 行：其余列差 ≤2 最好，3~4 行只轻微扣分，>4 才明显扣；
     - 这一手只要新造了洞（newHoleN > 0），就不参与平墙评分。
       洞的代价已经由 holePen 处理，不能让「表面齐平」压过「别造洞」。 */
  let bandPen = 0;
  if(botProtectWell && botWellCol >= 0 && newHoleN === 0){
    let hi = -1, lo = 99;
    for(let c=0;c<COLS;c++){
      if(botIsWellCol(c)) continue;
      if(heights[c] > hi) hi = heights[c];
      if(heights[c] < lo) lo = heights[c];
    }
    if(hi >= 0){
      const sp = hi - lo;
      if(sp > BOT_WELL_BAND) bandPen = (sp - BOT_WELL_BAND) * BOT_WELL_BAND_W;
      else if(sp > 2) bandPen = (sp - 2) * BOT_WELL_BAND_SOFT;
    }
  }
  /* 高度差过大时优先填底：除井列外，任何列高出「最低列 + 4」的部分都扣分。
     I 一次最多补 4 行；超过 4 行的落差靠高列继续堆是补不上的，只会把多列深井越堆越高。
     这一项不看 newHoleN：哪怕要临时造一个洞，也先把最低的列补起来，别让高列继续长。 */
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
  /* TSD 槽（CC 的 tslot 特征，AI-A）：只在**表面**数「3 角 / 2 角」的凹口。
     每列恰有一个候选格（最上面那格实心的正上方），所以整段只有 10 次判断，几乎免费。
     为什么按特征而不是按"规划"：老的 botTSlotTargetPick 要凭空补满两行（~8 格），
     而 T 1~3 块后就到了，根本来不及；CC 的做法是让凹口**自然长出来**，权重一给就自己堆成槽。
     2 角 = 现成的 1 格宽凹口（T 竖着落进去就能转）；3 角 = 立刻可打 TSD。 */
  let tsdSlot = 0;
  if(botAOnly && BOT_TSD_A && BOT_TSD_W > 0){
    for(let c=0;c<COLS;c++){
      const top = TOT - heights[c] - 1;            // 表面那格实心的正上方
      if(top < BUF || top >= TOT) continue;
      if(heights[c] === 0) continue;               // 空列：没有"支持"
      let corners = 0;
      if(c > 0 && top > 0 && board[top-1][c-1]) corners++;
      if(c < COLS-1 && top > 0 && board[top-1][c+1]) corners++;
      if(c > 0 && board[top+1][c-1]) corners++;
      if(c < COLS-1 && board[top+1][c+1]) corners++;
      if(corners >= 3) tsdSlot += BOT_TSD_W * 3;
      else if(corners === 2) tsdSlot += BOT_TSD_W;
    }
  }
  /* 顶部陡升罚分（AI-A，学 Cold Clear 的 top_half / top_quarter）：
     高度超过 BOT_TOP_FROM 之后按平方加速扣分。线性的 agg 罚分在「11 行 vs 14 行」之间拉不开差距，
     而实测的崩盘几乎都是从堆过 10 行开始的 —— 这里要让它「越高越不敢」。
     挖洞期不罚：那时候主动削高是对的。 */
  let topPen = 0;
  if(botAOnly && BOT_TOP_W > 0 && botGoal !== "dig"){
    for(let c=0;c<COLS;c++){
      const hh = heights[c] - BOT_TOP_FROM;
      if(hh > 0) topPen += hh * hh * BOT_TOP_W;
    }
  }
  /* 多井惩罚：某列比左右两侧都低 ≥3 行 = 意外的第二口井。一行永远凑不满，
     堆会越来越高；指定井列不算（那一口井是故意的）。 */
  let multiWellPen = 0;
  /* 第二口井要求「比左右都低 ≥3 行」→ 整场高度差 < 3 时不可能存在，整段跳过。 */
  if(spread >= 3) for(let c=0;c<COLS;c++){
    if(botIsWellCol(c)) continue;
    const gl = (c > 0) ? (heights[c-1] - heights[c]) : -99;
    const gr = (c < COLS-1) ? (heights[c+1] - heights[c]) : -99;
    let mwD = 0;
    if(gl >= 3 && gr >= 3) mwD = Math.min(gl, gr);
    else if(c === 0 && gr >= 3) mwD = gr;                 // 边列只有一侧可比：贴边的深缝同样算“第二口井”
    else if(c === COLS-1 && gl >= 3) mwD = gl;
    if(mwD > 0) multiWellPen += mwD;
  }
  const score = -g.agg * agg + g.lines * cleared - g.holes * holes
              - coverCost - deeW * dee
              - highW * high + digW * dig - holePen
              - g.bump * bump - wallPen - iOnlyPen - bandHole * BOT_BAND_HOLE_W - narrowHole * BOT_NARROW_HOLE_W - unfillable * BOT_UNFILLABLE_W - qmodeHolePen + g.atk * attack + tsW * tsPot + tsdSlot + bonus + well + BOT_I_POT_W * iPot - BOT_VALLEY_W * valley - BOT_MULTIWELL_W * multiWellPen - bandPen - bottomPen - buryPen - stepPen - topPen + learnBonus + (BOT_DIG_ENABLED ? clearDig : 0) + digProgress;
  return { score: score, agg: agg, bump: bump, step: stepPen, iPot: iPot, holes: holes, cover: cover, dee: dee, high: high,
    dig: dig, maxH: maxH, well: well, holeW: holeW, holePen: holePen, coverSum: coverSum, minCover: holes ? minCover : 0 };
}
/* 场地「可用块型数」：7 种方块里，有多少种还存在「落下去不新增洞」的落点。
   这是「下一块会不会被逼着造洞」的直接度量：阶梯形场地上可能只剩 1~2 种还放得下，
   一出一块就得戳洞；平坦 / 留了合适凹口的场地 7 种都有。
   加权版：只算 Next 窗口里真的会来的块型（越靠前权重越大），窗口里没有的块型跳过 ——
   评估的是「我马上要用的这几块放不放得下」，而不是抽象的「七种全能放」。
   只看落点和「新增洞」计数，不建棋盘、不评分。 */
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
  /* 只把 S/Z/O 当成「难放的块型」来算：实测这三种明显比其它类型更难找干净落点，
     把它们当主要信号（其它类型权重清零）后，「块型数」更贴近真实压力。 */
  if(BOT_FLEX_NO_I) w.I = 0;
  if(BOT_FLEX_SZO_X2){ w.S *= 2; w.Z *= 2; w.O *= 2; }
  if(BOT_FLEX_ONLY_SZO){
    for(const k in w){ if(k !== "S" && k !== "Z" && k !== "O") w[k] = 0; }
  }
  botFlexW = (sum > 0) ? { w: w, sum: sum } : null;
  /* 「下一步真正要放的那块」：从 Next[0] 起找第一个不是 I 的块
     （I 是留给井的，井永远有位置，所以不参与硬性要求）。
     硬过滤的口径（用户最新）：**Next 里第一个非 I 的块 与 Hold 两者其一**有干净落点即可。 */
  let urgent = null;
  for(let k = 0; k < Math.min(3, src.length); k++){
    if(src[k] && src[k] !== "I"){ urgent = src[k]; break; }
  }
  const alt = (state.hold && state.hold !== "I") ? state.hold : null;
  if(botFlexW){ botFlexW.urgent = urgent; botFlexW.alt = alt; }
}
/* 某种方块还有多少个「落下去不新增洞」的落点（数到 cap 就停，省时间）。
   注意这里是「个数」，不是「有没有」：同一种块能干净落下的位置越多，
   说明这块地越宽容（只有 1 个位置能放，下一块稍一变就卡住）。 */
function botTypeCleanCount(board, surf, t, cap){
  const rots = (t === "O") ? 1 : (t === "I" || t === "S" || t === "Z") ? 2 : 4;
  let cnt = 0;
  for(let rot=0; rot<rots; rot++){
    const cells = BOT_CELLS[t][rot];
    for(let x=-3; x<COLS+1; x++){
      const y = botDropYFrom(board, t, rot, x, surf);
      if(y < 0) continue;
      /* 井列不算「可用落点」：那一列是留给四消的，任何块落进去都不算“还能干净放下”，
         否则一口深井会让 I 永远算“可放”，把「井以外还有没有余地」这个信号冲掉。 */
      if(BOT_FLEX_SKIP_WELL && botWellCol >= 0){
        let usesWell = false;
        for(let i=0;i<cells.length;i++){
          if(botIsWellCol(x + cells[i][0])){ usesWell = true; break; }
        }
        if(usesWell) continue;
      }
      let newHoles = 0;
      for(let i=0;i<cells.length && !newHoles;i++){
        const c = x + cells[i][0], r = y + cells[i][1];
        if(r < 0) continue;
        const br = r + 1;
        if(br < TOT && !board[br][c]){
          let selfAbove = false;
          for(let j=0;j<cells.length;j++){
            if(cells[j][0] === cells[i][0] && cells[j][1] === cells[i][1] + 1){ selfAbove = true; break; }
          }
          if(!selfAbove) newHoles++;
        }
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
      /* 「有 / 没有」版：这种块只要能找到一个干净落点就算 1（数到 1 就停，很快） */
      const cnt = botTypeCleanCount(board, surf, t, 1);
      if(cnt > 0) got += wt;
    } else {
      /* 「个数」版：干净落点的个数求和，BOT_FLEX_REF 个算「这一种很富裕」 */
      got += wt * botTypeCleanCount(board, surf, t, BOT_FLEX_CAP) / BOT_FLEX_REF;
    }
  }
  if(wsum <= 0) return 0;
  /* 加权平均后乘 7：两种模式都落在 0~7 量级（个数版可以超过 7）。 */
  return got / wsum * TYPES.length;
}
/* 实际参与评分的值：取幂可以放大差距（7² = 49 对 3² = 9，而线性只有 7 对 3） */
/* 填不上的洞：按洞所在行的空段宽度推出「能填它的块型」，再和 Next 窗口比对。
   墙宽 1 → 只有 J/L 竖着能补（I 留给井，不算）；2 → O/S/Z/J/L；3 → J/L/S/Z/T；更宽 → 只能靠 I（也不算）。
   如果窗口里一种都没有，这块地形就是「等不到人来填」→ 记一个坏洞。井列不参与（那是留给 I 的）。 */
function botHoleBadCount(board){
  const wmap = botFlexW ? botFlexW.w : null;
  const surfH = botSurfaceRows(board);
  let bad = 0;
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    let above = false;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ above = true; continue; }
      if(!above) continue;
      let l = c, rr = c;
      /* 量宽度时把井列当墙：井列永远是空的，若把它算进空段，紧贴井的 1 格缺口会被误判成 2 格 */
      while(l > 0 && !board[r][l-1] && (l - 1) !== botWellCol) l--;
      while(rr < COLS-1 && !board[r][rr+1] && (rr + 1) !== botWellCol) rr++;
      const w = rr - l + 1;
      let types;
      /* 能填这个缺口的块型（I 留给井，不算）：
         · 1 格宽、1 行深：J / L 竖着插
         · 2 格宽：O 直接扣；J / L 横着也够；S / Z **只有在两侧差 1 行（有台阶）时**才可能无洞落下
         · 3 格宽：T 的凸起朝下正好填中间那一格、上面三格压在两侧；J / L 横着、I 横着都行
         · 更宽：只有 I 横着，也算「没人能填」 */
      if(w <= 1) types = ["J","L","T"];          // 1 格宽：J/L 竖插；T 朝左/朝右/朝下都能塞
      else if(w === 2){
        types = ["O","J","L"];
        const colL = l - 1, colR = rr + 1;
        if(colL >= 0 && colR < COLS && colL !== botWellCol && colR !== botWellCol){
          const d = surfH[colR] - surfH[colL];     // 正 = 右边更低（左高右低）
          if(d === 1) types.push("Z");             // 左高右低 → Z 的台阶
          else if(d === -1) types.push("S");       // 右高左低 → S 的台阶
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
function botCandidates(board, type, afterType, noTSpot, prevHS){
  const out = [];
  /* 旋转去重：O 的 4 个朝向、I/S/Z 的 rot2/rot3 与 rot0/rot1 是同一形状，
     硬降落点完全一样。以前每种都枚举一遍，白算掉将近三成候选。 */
  const rots = type === "O" ? [0]
    : (type === "I" || type === "S" || type === "Z") ? [0, 1]
    : [0, 1, 2, 3];
  /* T 槽潜力要先算一遍「这块落完之后的场地」，是单次评估里最贵的一项。
     全枚举时没必要每个候选都算：先按不含 T 槽的地形分排序，只给前 K 个补算，
     再重排。和「每个都算」相比只是把几乎不可能入选的落点省掉，选择基本不变。 */
  const wantTS = botTSpotOn && !noTSpot;
  /* 廉价预筛（不建棋盘、不评分）：
       ① 用「每列第一个实心行」直接算出硬降落点（见 botDropYFrom）；
       ② 数出这一手会新增几个洞、填掉几个原有的洞 —— 纯整数运算。
     有「净增洞 ≤ 0」的落点时，只给这些做完整模拟（硬约束最终也只会留下它们）；
     一个都没有时才按「净增洞最少、落得最低」取前 BOT_PRESIM_K 个。
     实测每块 sim 约 3µs，而这一遍预筛总共只要 0.5µs 左右 —— 大多数局面下
     三分之二的候选根本不需要算完整分。 */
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
        /* 下方那格被盖住 → 新洞（除非下方那格也是本块的格子） */
        const br = r + 1;
        if(br < TOT && !board[br][c]){
          let selfAbove = false;
          for(let j=0;j<cells.length;j++){
            if(cells[j][0] === cells[i][0] && cells[j][1] === cells[i][1] + 1){ selfAbove = true; break; }
          }
          if(!selfAbove) newHoles++;
        }
        /* 这一格落在本列最高实心行之下 → 它填进了一个原有的洞 */
        if(r > surf[c]) filled++;
      }
      pre.push({ rot: rot, x: x, y: y, net: newHoles - filled });
    }
  }
  let pool = pre;
  if(pre.length > 1){
    const clean = [];
    for(const p of pre) if(p.net <= 0) clean.push(p);
    if(clean.length){
      pool = clean;
      /* 有干净落点时，仍然保留少量「造洞」候选：T 槽豁免要靠它们（不保留就永远
         打不出刻意挖的 T 槽）。只在下一块真能拿到 T 时才多算这几个。 */
      if(BOT_TS_WAIVE && (!botAOnly || BOT_TS_A) && botTSlotNext){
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
  for(const p of pool){
    const sim = botSimulate(board, type, p.rot, p.x, afterType, wantTS ? true : noTSpot, prevHS, p.y);
    if(sim) out.push({ rot: p.rot, x: p.x, y: p.y, sim: sim });
  }
  /* 硬约束（AI-A 纯四消）：井还健康、又不在挖洞期时，**不许打普通消行**（1~3 行）。
     一次普通消行就把「等 I 的四行带」拆掉了：本来再填两块就能四消，消掉 2 行等于
     把已经铺好的一半白干，而且节奏一乱后面就再也对不上 I 的到来。
     以前只靠 BOT_NO_ORD_W 扣 20 分，被「消行顺手压低堆高」的收益盖过去了。
     堆得很高（> BOT_NO_ORD_MAXH）时放行自救；只有一个落点都不普通消行时才回退。 */
  /* 注意：这里**不要**要求 botWellCol >= 0 —— 开局前几块井列可能还没选出来，
     以前加了这个条件，导致种子 5 第 3 块就打了个普通单消（开局禁令根本没生效）。 */
  if(botAOnly && BOT_NO_ORD_HARD && botGoal !== "dig" && out.length > 1 &&
     stackHeight(board) <= BOT_NO_ORD_MAXH){
    const keep = [];
    for(const c of out){ const l = c.sim.lines | 0; if(!(l > 0 && l < 4)) keep.push(c); }
    if(keep.length){
      out.length = 0;
      for(const c of keep) out.push(c);
    }
    if(BOT_TS_LOG){
      const ordN = out.length - keep.length;
      console.log("[ORDBAN] 块=" + type + " 目标=" + botGoal + " 候选=" + out.length +
                  " 其中普通消行=" + (out.filter(function(c){ return (c.sim.lines|0) > 0 && (c.sim.lines|0) < 4; }).length) +
                  " 保留=" + keep.length + " 堆高=" + stackHeight(board));
    }
  } else if(botAOnly && BOT_NO_ORD_HARD && BOT_TS_LOG){
    console.log("[ORDBAN] 未生效 目标=" + botGoal + " 候选=" + out.length + " 堆高=" + stackHeight(board) + " (maxH=" + BOT_NO_ORD_MAXH + ")");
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
  /* 硬约束：这一手不许造洞（除了「造出来下一步就能用 T-Spin 消掉」的槽）。
     为什么不能只靠 holePen：单步评分里造 1 个 cover=3 的洞要扣 45~48 分，看着够重，
     可在多手搜索里，后面几层的绝对分动辄 -200 ~ -600，45 分被淹没 ——
     实测（种子 1234567，第 13 块）BOT 宁可把 J 的脚踩在更高的右邻列上、让竖着的
     那条腿悬在空列上方（col7 高度 2、col8 高度 5），造出 cover=3 的洞，只因为
     「把右边低处填起来」的深搜总分比干净落点高 150 分。所以要在这里直接剔除。
     只有在「一个干净落点都没有」时才回退到原候选（否则会无路可走）。 */
  const preHoleN = (prevHS && prevHS.holes !== undefined) ? prevHS.holes : botHoleState(board).holes;
  if(out.length > 1){
    const clean = [], holed = [];
    for(const c of out){ if(c.sim.holes <= preHoleN) clean.push(c); else holed.push(c); }
    /* T 槽豁免的检查很贵（botTSpinOptions 一次 0.1~0.2ms）。造洞的落点如果每个都查，
       全场都在造洞时规划会慢 3 倍（实测 106ms/块 → 33ms/块）。所以：
       ① 只查「按分数最可能被选中」的前 K 个造洞落点；
       ② 每次规划总共只查 botTSpinBudget 次，超了就一律按坏洞处理。
       结果：T-Spin 该怎么打还是怎么打（真正会被选中的那几个都查过），但代价有上限。 */
    if(holed.length && BOT_TS_WAIVE && (!botAOnly || BOT_TS_A) && botTSlotNext && botTSpinBudget > 0){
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
    if(clean.length) return botFlexHardFilter(tsSlot.length ? clean.concat(tsSlot) : clean);
    /* 全场一个干净落点都没有（被自己的井 / 深沟挤住了）：这时才允许造洞，
       但必须「洞最少优先」——按分数挑会为了消 2 行多换 5 个洞
       （实测：7 个洞 + 消 2 行的分支分 −468，比 2 个洞的 −554 还高）。
       直接压 sim.score，让上层搜索/束宽也一起看到这个代价。 */
    let minH = 99;
    for(const c of out) if(c.sim.holes < minH) minH = c.sim.holes;
    for(const c of out) c.sim.score -= (c.sim.holes - minH) * BOT_NOCHOICE_HOLE_W;
  }
  /* 用户的两段式选点 · 第一段：只留下「Next 窗口里的块（除 I 外）都还有地方放」的候选。
     这是硬过滤而不是软权重 —— 用户的原话是"先根据马上要来的几个 Next 有没有位置放来选择"。
     一个都不满足时退回原列表（否则会无路可走）。 */
  return botFlexHardFilter(out);
}
/* 硬过滤实现（放在外面，好让 botCandidates 的两条返回路径都走它）
   用户的两段式第一段，按他的最新口径：**只硬性要求「下一步真正要放的那块」
   （Next 里第一个非 I 的块；若都是 I 就退到 Hold）还有干净落点**。
   再往后的 Next 不硬性要求 —— 它们的压力靠 botFlexW 的软权重体现（越靠后权重越低）。 */
function botFlexHardFilter(list){
  if(!botAOnly || !BOT_FLEX_HARD || !botFlexW || list.length < 2) return list;
  const u = botFlexW.urgent || null;        // Next 里第一个非 I 的块
  const a = botFlexW.alt || null;           // Hold 里的块
  if(!u && !a) return list;                 // 两者都看不到 → 不做硬性要求
  const keep = [];
  for(let i=0;i<list.length;i++){
    const c = list[i];
    const surf = botSurfaceRows(c.sim.grid);
    /* 用户口径：Next 里第一个非 I 的块 **或** Hold，两者其一有干净落点就放行 */
    if((u && botTypeCleanCount(c.sim.grid, surf, u, 1) > 0) ||
       (a && botTypeCleanCount(c.sim.grid, surf, a, 1) > 0)) keep.push(c);
  }
  if(keep.length && keep.length < list.length){
    try{ window.__flexHits = (window.__flexHits || 0) + 1; }catch(e){}
    return keep;
  }
  return list;
}
function botBest(board, type, afterType, prevHS){
  let best = null;
  for(const c of botCandidates(board, type, afterType, false, prevHS)) if(!best || c.sim.score > best.sim.score) best = c;
  return best;
}
/* ---------- 「当前块 + 2 个 Next + Hold」全枚举（三手规划）----------
   只看三手，但把「换不换、第几手换」全部枚举出来，每块只保留最好的几个落点，
   最后用同一套场地评估比总分。暂存槽为空时，换出来的是下一个 Next，
   所以要多看一块 —— 这样一共覆盖 6 条不同的方块放置序列：
     ① cur → n1 → n2            ② hold h → n1 → n2
     ③ cur → hold h → n2        ④ cur → n1 → hold h
     ⑤ hold h → hold cur → n2   ⑥ hold h → n1 → hold cur
   和六步束搜索相比：这条路径短，但每一种换牌时机都真算到底，不会被束宽剪掉。 */
let BOT_HOLD_PLAN = true;   // 关掉就退回「六步束搜索 + 两步比较暂存」
let HOLD_DEPTH = 4;         // 规划几手（cur + 3 个 Next + Hold）
let botLiveB2B = false, botLiveCombo = 0;   // 当前对局的 B2B / Combo 状态（每次规划前同步）
let BOT_CLEAR_W = 4.0;      // 每点攻击值多少分（4 消=4 → 16 分，3 消=2 → 8 分，2 消=1 → 4 分）
let BOT_DIG_W = 6.0;
let BOT_SINGLE_PEN = 8.0;   // 没挖洞也没填洞的「无效单消」额外代价（堆得低时按这个罚）        // 单消挖开一行洞值多少分（只按「根部就存在的洞」算）
let BOT_DIG_ENABLED = true; // 只在“最高洞所在列已被预判为井”时挖开该列上方的覆盖，然后就用这列当井
/* ---------- 井位（攒四消）----------
   干净场地时留一列不放块，等 I 落井一发四消；没有井的话平坦堆叠只能一行行消，
   攻击效率极低（单消 0 攻击）。井深 = 其他列里最矮的列 - 井列高度。 */
let BOT_WELL = true;
let BOT_WELL_W = 6.0;       // 井深每多一行值多少分（4 行 = 一发四消）
let BOT_WELL_BONUS = 4.0;   // 井还立着（深度 ≥ 1）就有的底分，避免随手把最后一格填掉
let BOT_WELL_DEPTH = 6;     // 井深有效上限（4 行 = 一发四消；4~6 行都算正常，超过 6 行开始倒扣）
let BOT_WELL_OVER_W = 10;   // 井深超过 6 行后，每多一行扣多少分（白扔的高度，逼它早点插 I 四消）
let BOT_NOCHOICE_HOLE_W = 120; // 全场都没有「不造洞」的落点时，每多 1 个洞额外压多少分（最少洞优先）
let BOT_STEP_W = 0;         // 台阶代价（默认关：实测会为了“表面更平”去造新洞，得不偿失）
let BOT_WELL_WALL_W = 0;    // 井两侧墙面高度差的代价（默认关：同上，容易为了齐平牺牲干净落点）
let BOT_IONLY_W = 90;        // 预判消4 期间「只有 I 能填的 1 格宽竖缝」代价（每多 1 行深）——离线调参结果
                            /* 22 → 90 试过（照 Cold Clear 的 cavity:covered ≈ 10:1），在"真·固定序列"下反而更差：
                               90 是 0/6 干净跑完，22 是 1/6（种子 3 从 57 掉到 200）。之前的"90 更好"是随机序列造成的假象。 */
let BOT_IONLY_MIN_DIG = 3;   // 多深才算「只有 I 能填」：3 = 竖 J/L 能补的不算；2 = 连 2 行也罚
/* 顶部陡升罚分（学 Cold Clear 的 top_half / top_quarter）：超过 BOT_TOP_FROM 行后按平方加速扣。
   0 = 关。我们的 agg 是线性的，在「11 行 vs 14 行」之间拉不开差距，实测崩盘都是从堆过 10 行开始。 */
let BOT_TOP_W = 0;
let BOT_TOP_FROM = 11;
/* 真正的「下一块前瞻」（AI-A 专属，见 botNextValue / botLookaheadAdjust）：
   落完当前块后，把真正的下一块在每个落点各模拟一次，取它最好的结果；
   再多搜一层 —— 对这个落点之后的「再下一块」同样枚举一遍，取最好成绩。
   价值 = score(下一块落点) + W2 × score(再下一块的落点)，再加权进当前候选的分。
   不再靠「1 格台阶 = 苗头」去猜形状。 */
/* 【实测结论，2026-11-26】根层前瞻在确定性测试里是净亏的：
     4 个种子（depth 3、0G、固定序列）——不开前瞻 1/4 通过，1 层 0/4，2 层 0/4。
   原因：深搜第 1 层本来就用同一套 botBoardScore 展开了下一块，这里再加一次等于
   把"下一块的价值"按 ~1.2 倍计权，把当下的判断压下去了。
   所以默认关掉（0），实现保留、可随时 #la=0.5 打开再试。 */
let BOT_LOOKAHEAD_W2 = 0;       // 前瞻价值的权重（0 = 关；0.5 = 开）
let BOT_LOOKAHEAD_LAYERS = 2;   // 前瞻搜几层（1 = 只看下一块；2 = 再搜一层）
let BOT_LOOKAHEAD_BRANCH = 2;   // 第二层只对第一层的前几个落点展开（成本控制）
let BOT_LOOKAHEAD_TOPK = 5;     // 只给分数最高的这么多个候选算前瞻（两层很贵，别开太大）
let BOT_LOOKAHEAD_MARGIN = 30;  // 只在这点分差以内的候选之间用前瞻重排（差太多就不翻案）
let BOT_LOOKAHEAD_DEAD = 220;   // 下一块在这块地上一个落点都没有时，扣多少分
/* 只有 I 能干净填上的「深缝」：某列比左右两侧都低 ≥3 行（1 格宽、开口朝上）。
   场上有多个这样的缝时，就得多发 I 才填得完 —— 防多井机制用它来数。 */
function botIOnlySlots(board){
  const surf = botSurfaceRows(board);
  const h = [];
  for(let c=0;c<COLS;c++) h.push(TOT - surf[c]);
  const out = [];
  for(let c=0;c<COLS;c++){
    if(c === botWellCol) continue;
    /* 和「I-only 窄缝」的惩罚同一套判据：井列既不参与自身判断、也不参与邻居比较，
       贴着井的那一列只看外侧邻居；贴边列只有一侧可比。 */
    const sides = [];
    if(c > 0 && c - 1 !== botWellCol) sides.push(h[c-1] - h[c]);
    if(c < COLS-1 && c + 1 !== botWellCol) sides.push(h[c+1] - h[c]);
    if(!sides.length) continue;
    const depth = (sides.length === 1) ? sides[0] : Math.min(sides[0], sides[1]);
    if(depth >= 3) out.push(c);
  }
  return out;
}
/* ---------- 真正的「下一块前瞻」（AI-A）----------
   以前这里是「1 格深的小台阶就当苗头、按半价罚」—— 那只是从形状本身猜，
   根本不知道下一块是什么。现在是真的把下一块枚举一遍：
   落完当前块之后，把**真正的下一块**（state.next[0]）在每个落点各模拟一次，
   用和当前这一手完全相同的评估函数（botSimulate → botBoardScore）打分，
   取其中最高的那个分当作「这块地给下一块留下的上限」。
   这个分数已经涵盖了新造的洞、I-only 竖缝、四消带里的洞、起伏、还能不能出块……
   比任何手写的形状规则都全面，也不需要猜「1 格台阶算不算苗头」。
   当前候选的总分 = 这一手的分 + BOT_LOOKAHEAD_W2 × 下一块的最好成绩。 */
/* 「只有 I 能填的 1 格宽竖缝」总深度：判据和 botBoardScore 里的 iOnlyPen 完全一致
   （某列比它可比的邻居都低 ≥2 行，深度记 dig-1；井列既不参与自身判断也不参与邻居比较）。 */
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
/* 下一块 t 在这张场地上能拿到的最好结果（两层）：
     价值 = max over 落点 [ score(t 的落点) + BOT_LOOKAHEAD_W2 × t2 在该落点之后的最好成绩 ]
   落点直接复用**深搜同一个** botCandidates（同一套硬约束：不许造洞、不许普通消行、
   井列保护、T 槽……），所以前瞻不会推荐一个"搜索里根本不允许"的落点。
   第二层只对第一层的前 BOT_LOOKAHEAD_BRANCH 个落点展开（成本控制点）。
   t2 为空 / BOT_LOOKAHEAD_LAYERS<2 时退化成一层。
   返回 { val, rot, x, lv }；一个落点都没有 → null（这块地把下一块憋死了）。 */
function botNextValue(board, t, t2){
  if(!t) return null;
  const raw = botCandidates(board, t, t2, true, null);       // 第 1 层：和深搜同一套候选
  if(!raw || !raw.length) return null;
  const list = raw.slice().sort(function(a,b){ return b.sim.score - a.sim.score; });
  const deep = (BOT_LOOKAHEAD_LAYERS >= 2 && t2) ? t2 : null;
  let best = null;
  for(let i=0;i<list.length;i++){
    if(deep && i >= BOT_LOOKAHEAD_BRANCH) break;      // 第二层只展开前几个
    const p = list[i];
    let v = p.sim.score;
    let lv = 1;
    if(deep){
      const l2 = botCandidates(p.sim.grid, deep, null, true, null);
      let m = -1e9;
      if(l2) for(const q of l2) if(q.sim.score > m) m = q.sim.score;
      if(m > -1e9){ v += BOT_LOOKAHEAD_W2 * m; lv = 2; }
      else v -= BOT_LOOKAHEAD_DEAD;                   // 再下一块直接没地方放
    }
    if(!best || v > best.val) best = { val: v, rot: p.rot, x: p.x, lv: lv };
  }
  return best;
}
/* 把前瞻价值加进候选分数：只算分数最高的 K 个（其余本来也选不中），
   而且只在这 K 个里「和最好那一手差 ≤ BOT_LOOKAHEAD_MARGIN」的那几个之间重排。
   成本约 K × (34 + BRANCH × 34) 次 botSimulate。AI-A 专属；没有井（不是冲四消的阶段）时整条不动。 */
function botLookaheadAdjust(cands, t, t2){
  if(!botAOnly || BOT_LOOKAHEAD_W2 <= 0) return cands;
  if(!t || botWellCol < 0 || !cands || cands.length < 2) return cands;
  cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
  const K = Math.min(cands.length, BOT_LOOKAHEAD_TOPK);
  /* 只在「和当前最好那一手分数接近」的候选之间用前瞻重新排序：
     差 30 分以上的落点，前瞻再好看也不该翻掉它（那是把当下让给未来，实测会更差）。 */
  const topScore = cands[0].sim.score;
  let top = null;
  for(let i=0;i<K;i++){
    const c = cands[i];
    if(!c || !c.sim || !c.sim.grid) continue;
    if(c.sim.laVal !== undefined) continue;            // 同一批候选只算一次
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
   数据来源：用户在"四消向"对局里录的 225 块（`_debug/play-quad.json`），
   用 `_debug/fit.mjs` 学出 17 个特征的权重，与你实际选择的 top-1 一致率 **67.7%（验证 70%）**。
   权重已换算回原量纲（洞每格 -1.87、最高行每行 -0.26、碰井列 -2.98…）。
   注意：这是"逐块偏好"，不是完整策略 —— 多块计划（搭 TSD 槽那种）它表达不了，
   所以默认权重是 0（关），用来和现有手写评估做 A/B。 */
let BOT_LEARN_W = 300;          // 学习型评估的混合权重（默认 300 = 离线调参得到的最优；0 = 关）
let BOT_LEARN_CELLS = null;     // 当前这一手的格子（给"有没有碰井列"用），由 botSimulate 设置
const BOT_LEARN_RAW = {
  holes: -1.869, coverSum: -0.0408, bump: 0.011, bumpSq: 0.0055, rowTrans: -0.096,
  heightSum: -0.0246, maxH: -0.2585, cavity: 0.047, topHalf: -0.1385, lines: 0.3725,
  quadBand: -0.12, wellDepth: -0.075, touchedWell: -2.98, wellH: -0.059, lrGap: 0.0685,
  tslot3: 0.04, tslot2: -0.01
};
function botLearnScore(board, cleared, placedCells){
  const h = new Array(COLS);
  let holes = 0, coverSum = 0;
  for(let c=0;c<COLS;c++){
    let seen = false, above = 0;
    for(let r=0;r<TOT;r++){
      if(board[r][c]){ if(!seen){ h[c] = TOT - r; seen = true; } above++; }
      else if(seen){ holes++; coverSum += above; }
    }
    if(!(c in h)) h[c] = 0;
  }
  let bump = 0, bumpSq = 0;
  for(let c=1;c<COLS;c++){ const d = Math.abs(h[c]-h[c-1]); bump += d; bumpSq += d*d; }
  let rowTrans = 0;
  for(let r=0;r<TOT;r++){
    let prev = 1;
    for(let c=0;c<COLS;c++){ const v = board[r][c] ? 1 : 0; if(v !== prev) rowTrans++; prev = v; }
    if(!prev) rowTrans++;
  }
  let heightSum = 0, maxH = 0, topHalf = 0;
  for(let c=0;c<COLS;c++){ heightSum += h[c]; if(h[c] > maxH) maxH = h[c]; if(h[c] > 10) topHalf += h[c] - 10; }
  let cavity = 0;
  for(let r=BUF;r<TOT;r++){
    for(let c=0;c<COLS;c++){
      if(board[r][c]) continue;
      const lg = c > 0 && board[r][c-1], rg = c < COLS-1 && board[r][c+1];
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
    let floor = TOT;
    for(let r=BUF;r<TOT;r++){ if(board[r][wcol]){ floor = r; break; } }
    if(floor - 4 >= BUF){
      let filled = 0, total = 0;
      for(let r=floor-4;r<floor;r++) for(let k=0;k<COLS;k++){ if(k === wcol) continue; total++; if(board[r][k]) filled++; }
      const ratio = total ? filled/total : 0;
      wellBand = ratio * ratio;
    }
    let lh = 0, rh = 0;
    for(let k=0;k<wcol;k++) if(h[k] > lh) lh = h[k];
    for(let k=wcol+1;k<COLS;k++) if(h[k] > rh) rh = h[k];
    lrGap = Math.abs(lh - rh);
    if(placedCells) for(let i=0;i<placedCells.length;i++) if(placedCells[i][0] === wcol){ touchedWell = 1; break; }
  }
  let tslot3 = 0, tslot2 = 0;
  for(let c=0;c<COLS;c++){
    const top = TOT - h[c];
    if(top < BUF+1 || top >= TOT) continue;
    const solid = function(r,k){ return (k < 0 || k >= COLS || r >= TOT) ? 1 : (r < 0 ? 0 : (board[r][k] ? 1 : 0)); };
    const n3 = solid(top-1,c-1) + solid(top-1,c+1) + solid(top+1,c-1) + solid(top+1,c+1);
    if(n3 >= 3) tslot3++; else if(n3 === 2) tslot2++;
  }
  const R = BOT_LEARN_RAW;
  return R.holes*holes + R.coverSum*coverSum + R.bump*bump + R.bumpSq*bumpSq +
         R.rowTrans*rowTrans + R.heightSum*heightSum + R.maxH*maxH + R.cavity*cavity +
         R.topHalf*topHalf + R.lines*cleared + R.quadBand*wellBand + R.wellDepth*wellDepth +
         R.touchedWell*touchedWell + R.wellH*wellH + R.lrGap*lrGap + R.tslot3*tslot3 + R.tslot2*tslot2;
}
/* 某个候选井列的「四消就绪度」：井底往上那 4 行里，非井列格子填满的比例（0~1）。
   多井时用它决定保哪一口 —— 位置够外只是次要条件，真正能兑现四消的那口才值得留。 */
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
let BOT_ANTI_MULTI_WELL = 1;    // 防多井：多口井且 I 不够时，只保最外侧那口
let BOT_ABANDON_W = 20;         // 被放弃的井列：每填进（或盖住）一格给多少分
let BOT_DIG_FILL_W = 10;    // 洞上方只剩 1~2 行时，补掉「压住洞那行」空格每格奖励多少分
let BOT_I_EDGE_W = 0;       // 挖洞期（没井）手上是 I 的「越靠边越好」权重（默认关：实测没必要）
let BOT_QUADMODE_HOLE_W = 30; // 「只打四消」阶段（带内无洞）时，全场任何洞每格再扣多少
let BOT_BAND_HOLE_W = 20;   // 四消带（井底往上 4 行）里出现洞：每格扣多少 —— 这一发四消直接废了（离线调参结果）
                            /* 试过 90/110/140/180，在"真·固定序列"下与 40 逐块完全一致（6 个种子）→ 保持 40。
                               之前"140 更好"是随机序列造成的假象。 */
let BOT_NO_ORD_MAXH = 8;   // 「不许普通消行」只在堆高 ≤ 这个值时生效；更高就允许自救（离线调参结果）
let BOT_NO_ORD_W = 20;      // 井的健康时打普通消行（1~3 行）：扣多少
let BOT_NO_ORD_HARD = 1;    // AI-A 纯四消：普通消行直接剔除（堆高 > BOT_NO_ORD_MAXH 时放行）
let BOT_UNFILLABLE_W = 12; // 「Next 窗口里没有块型能填」的洞：每格扣多少（I 不算，井列不算）
let BOT_NARROW_HOLE_W = 0;  // 宽 1 格的洞（只有 I/J/L 竖着能填）每格额外罚多少
let BOT_FLEX_ONLY_SZO = 0; // 1 = 只统计 S/Z/O（已改为下面的新口径）
let BOT_FLEX_NO_I = 1;     // 1 = 统计时排除 I（I 能放任意列、且填井必用一个，计入会虚高）
let BOT_FLEX_SZO_X2 = 0;   // 1 = S/Z/O 权重 ×2（这三种更难放），保留 J/L/T 各 ×1这三种更难放）
let BOT_FLEX_W = 0;         // 「可用块型数」权重（当前关闭，观察坏洞判定 + 其它项的效果）。
/* 硬过滤：Next 窗口里的块（除 I 外）必须都还有地方放，否则这个落点直接不选（用户的两段式第一段） */
let BOT_FLEX_HARD = 1;
                            // 度量的是「干净落点的个数总和」（见 botFlexCount），不是有/没有。
let BOT_FLEX_BINARY = true; // false = 干净落点「个数」版（SZO 口径下实测攻击最高：244 / 49 四消）
let BOT_FLEX_POW = 2;       // 对块型数取幂：>1 会放大不同场地之间的差距
let BOT_FLEX_SKIP_WELL = true; // 计算可用块型数时是否排除「落在井列」的落点。
/* I 块的去向权重：井是 1 格宽的，只有 I 能一次补满 4 行；7-bag 每 7 块才 1 个 I。
   这三项决定「I 该不该留给井」，调大更像人（更守井），调小更愿意拿 I 去补行。 */
let BOT_I_WELL_W = 60;      // 井口 ≥4 且整块落在井列 → 奖励（下一手就是四消）
let BOT_I_WASTE_W = 45;     // 有井却把 I 落在别处 → 处罚（等于这一袋的 I 白扔）
let BOT_I_EARLY_W = 25;     // 井口只有 2~3 行就把 I 塞进去 → 小罚（没消行，还占掉井）
let BOT_I_POT_W = 30;       // 「预判 I 四消」：井列补一个 I 能消的行数(0~1) × 这个权重
/* I 的「保留」规则：井口已经快铺好了（四消就绪度 > 阈值）却把 I 打到井外，
   等于白丢一次四消 —— 用户指出的正是这条。
   ⚠ 实测（6 种子）这版**是倒退的**：种子 4 从 70 → 42、种子 6 从 200 → 184。
   原因：一刀切的罚金只会扭曲落点，没法表达"把这块 I 存起来"。默认关，留作实验。
   正确做法应该是显式的 hold 决策（井口 ≥50% 且 hold 空着时才存 I）。 */
let BOT_I_RESERVE = 0;
let BOT_I_RESERVE_W = 120;
let BOT_I_RESERVE_MIN = 0.25;
/* 井太宽（不是 1 格）时每多 1 格扣多少：3 格宽的缺口 = 四消带永远铺不满。
   ⚠ 实测默认 0（关）：给 80 时开局全崩（所有种子第 4 块就崩、普通消行 3~7 次），
   因为开局平地阶段这个罚分把所有"填平"的落点一起罚掉了。留作实验。 */
let BOT_WELL_WIDE_W = 0;
/* 「预判 T 槽」的距离权重：还有几块到 T，就越发值钱去留槽（0 = 手上就是 T，不额外加权）。
   tsPot 本身是「T 现在放进去能拿多少攻击」，乘上这个权重就等于「提前几块把槽搭好」。 */
let BOT_TS_PRED_W = 8;
/* AI-A 是否计算「T 槽潜力」：纯四消打法和 T 槽是互斥的（T 槽要故意留凹口，而四消带要求平），
   关掉能省掉评估里最贵的一项，且对 AI-A 的选择影响很小 —— 开关化，方便 A/B。 */
let BOT_TS_POT_A = 1;
/* AI-A 是否保留整套 T-Spin 机制（tsPot / 造洞豁免 / 根层 TSD 优先搜索）。
   纯四消和 T 槽互斥：T 槽要故意留凹口，而四消带要求平整。实测关掉以后
   每节点 86µs → 60µs，且 6 个种子的结果没有变差（见 docs/STATUS.md）。 */
let BOT_TS_A = 1;
/* AI-A 纯四消：井列只允许被「四消」占用（详见 botSimulate 里同名判断）。 */
let BOT_WELL_HARD = 1;
/* TSD 槽特征（AI-A）：表面凹口按「2 角 / 3 角」给分，引导 BOT 在正常堆叠里自然长出 T 槽。
   0 = 关。CC 的等价项是 tslot[4] = [8,148,192,407]。 */
let BOT_TSD_A = 0;         // 表面 T 槽特征（默认关：执行器 botTSpinOptions 目前找不到任何 TSD，见 STATUS）
let BOT_TSD_W = 40;
/* 根层「有 T-Spin 路线就先打」的最低攻击门槛。4 = 只认 TSD/TST（四消级别）；
   1~2 = 连 T-Spin 单消也接受（用来验证这条管线通不通，不属于纯四消目标）。 */
let BOT_TS_MIN_ATK = 4;
/* 只认「踢墙进入」的 T-Spin：没有屋檐、纯硬降就能到的位置一律不算（见 botTSpinIsKickIn） */
let BOT_TS_KICK_ONLY = 0;
/* 「原地转」（没踢墙）最多能消几行。用户的规则：原地转最多 T-Spin Single / Mini 单消，
   要吃 2~3 行必须是踢墙进入（有屋檐、且位置比纯硬降更低）。 */
let BOT_TS_INPLACE_MAX_LINES = 1;
/* 诊断开关：T 到手却没打 T-Spin 时在控制台打印原因（#tslog=1） */
/* 井列保护：单列井期间 T 不许碰井列。
   BOT_TS_WELL_OK=1 时「吃 2 行以上的 TSD/TST」例外放行（TSD 的 stem 孔天然落在井列上，
   用户给的盘面就是这种）。⚠ 实测默认 0：开启后六种子整体变差（200/200/200/123 → 138/181/113/48），
   说明"为了打 TSD 去动井列"在整体上得不偿失，留作实验。 */
let BOT_TS_WELL_OK = 1;
/* 诊断开关：T 到手却没打 T-Spin 时在控制台打印原因（#tslog=1） */
let BOT_TS_LOG = 0;
let botPlanDbgN = 0;            // 诊断：前 8 次规划无条件记录（看 Worker 里到底收到了什么状态）
let botTDist = 99;          // 下一块 T 还有几块到（99 = 窗口里没有 T）
/* 「反推 T 槽」的落点权重：T 在几块内到达时，往槽的缺口上补格子加分、占掉 T 的 4 格扣分 */
let BOT_TS_PREP_W = 0;      // 「主动搭 T 槽」的落点权重：默认关。用户结论：不主动搭槽，
                            // 只在「T 本来就会消行」的场面上看有没有能转进去的打法（挖掘时自然削出来的槽也算）。
let BOT_TS_PREP_PEN = 25;
let botTSlotTarget = null;  // { col, gapRow, barRow, need, needSet, keepSet }：这一轮要搭的 T 槽
/* 「T 先 HOLD、让下一块先落」把 TSD 槽补好（O-T-S 场景）：见面即成立才 hold，避免空换 */
let BOT_TSD_HOLD = true;
/* 「I 先 HOLD、让后面一两块把井补齐，再用 I 四消」——用户提的 I-J-S 场景（预判消4） */
let BOT_I_HOLD = true;
let botIKeep = false;       // 本次规划是否「把 I 存起来留给井」
let botSecondIAvail = false; // 同时有 2 个 I 可用（暂存/下一块是 I）时才允许拿一个去补地形                                // 实测：只开块型数时，排除井列让「有/没有」版从 0.331 升到 0.352（+6%）；
                                // 但在「台阶+个数版」这个默认组合里，排除井列反而从 0.432 掉到 0.387（−10%）。
                                // 所以默认不排除；想复现那组就把它设 true。
let BOT_FLEX_CAP = 40;      // 个数版：某种块最多数多少个干净落点（防止极端局面白算太多）
let BOT_FLEX_REF = 8;       // 某种块数到这么多个干净落点，就算「这一种很富裕」（用于归一化）
                            // 实测（同种子 90 秒，跨局累计）：只开这个、关掉台阶 → 攻/块 0.346/0.345，
                            // 明显差于只开台阶的 0.414/0.456；但「台阶 + 这个」一起开时 3 组里 2 组更好
                            // （0.467/0.408/0.400 vs 0.378/0.213/0.451），所以默认两个都开。
                            // 想单独对比：把 BOT_STEP_W 设 0 就只剩这一项。
let botFlexW = null;        // { w: {I..Z 权重}, sum }：由当前 Next 窗口决定；null = 七种各算一份
let BOT_WELL_BAND = 4;      // 其余列差 ≤4 不重罚（I 一次能补 4 行）
let BOT_WELL_BAND_W = 8;    // 超过 4 行后每行的代价
let BOT_WELL_BAND_SOFT = 2; // 3~4 行的轻微代价
let BOT_DEEP_GAP = 4;       // 高度差超过 4 行开始「优先填底」
let BOT_DEEP_W = 6;         // 高出「最低列 + 4」的每一行扣多少分
let BOT_WELL_MAXH = 13;     // 堆到这么高就放弃攒井，先保命
let BOT_WELL_MAXHOLES = 0;  // 场上有洞就放弃井模式（先挖洞；有洞时堆井会把洞埋死）
let BOT_WELL_MAXG = 4;      // 待受攻击超过这么多行才放弃攒井（以前是 0，一点攻击就慌）
let BOT_HOLE_PEN_N = 45;    // 新造一个洞（任何地方）的固定代价
let BOT_HOLE_PEN_W = 110;   // 再按「洞的高度权重平方」加罚：贴着场地顶端 = 满额 +110，贴底 ≈ +0
let BOT_BURY_W = 30;        // 把最高的洞（视觉最上方，cover）再埋深一行的重罚
let BOT_DIG_HEIGHT_W = 0;   // 挖洞期每加高 1 行扣多少分（当前关闭，观察效果）
let BOT_DIG_PROGRESS_W = 12; // 挖洞进度：洞上方覆盖总数每减少 1 行奖励多少（不要求同时消行）
let BOT_DIG_BURY_W = 10;    // 洞上方覆盖总数每增加 1 行：罚多少（补了空格但把洞埋深 = 无效）
let BOT_CLEAR_DIG_W = 10;   // 消行同时把最高的洞挖开一行，值多少分
let BOT_CLEAR_FILL_W = 8;   // 消行同时填掉一个原有的洞，值多少分（且这一手不许造新洞）
let BOT_CLEAR_BLOCK_W = 12; // 消行反而把洞压得更深：每多压一行的额外代价
let BOT_CLEAR_NODIG_PEN = 12; // 有洞时消行但 cover 不降、洞也没填：多消（双/三/四）的无效推进惩罚
let BOT_TOP_DIG_W = 25;     // 消行把最高洞的 cover 削下一行：额外奖励（高于普通挖洞 10/行）
let BOT_OPEN_HOLE_W = 50;   // 这一手直接把最高洞的 cover 削到 0（洞露出来、下一块能填）
                            // 两项合起来远大于消行/攒井的收益，所以 BOT 会先找不造洞的落点；
                            // 实在躲不开时，挑最低、最浅的那个洞
let BOT_WELL_WAIVE_COVER = false; // 最高洞所在的列还矮于中位高度时，填它不算「压洞」
let BOT_VALLEY_W = 6;       // 除井列外，比中位矮 BOT_VALLEY_GAP 行以上的列：每差一行扣多少分（补低处，优先于高处平整）
let BOT_MULTIWELL_W = 3;    // 多井惩罚：某列比左右两侧都低 ≥3 行时，按“两侧最小落差”扣分（意外第二口井）
let BOT_VALLEY_GAP = 2;     // 矮这么多行以内不算深谷
let BOT_COVER_CAP = 0;      // 「压在洞上」的代价到这么多行就封顶（0 = 不封顶；实测封顶会让挖垃圾时乱压洞）
let botWellCol = -1;        // 当前井列（-1 = 这次不攒井）；3 宽井时是左边那一列
let botLastLines = { P: 0, B: 0 };   // 各侧上一次规划时的总消行数：变了说明刚消过行，井列要重挑
let botWellW = 1;           // 井宽：1 = 单列 I 井；3 = 6-3 开局的三列井（7/8/9）
let botWellForce = -1;      // 实验用：强制井列（n-m 堆叠的井在第 n 列）
let botGoal = "well";       // 行为目标：well 建井 / dig 挖掘 / stack 打井后短暂进攻
let botGoalQuads = 0;       // 该侧已完成的四消数（建井目标完成判定）
let botGoalStackUntil = 0;  // stack 目标截止的块数
let botGoalDigOffWell = false; // 这次 dig 是去打「井列外的洞」
let BOT_DIG_OFF_WELL = true;   // 井列外有洞、堆到 8 行以上时也切去挖洞（否则会一直保井堆到顶死）
let botGoalDigAt = 0;       // 进入 dig 目标时的块数（超时兜底）
let botGoalDigHoles = 0;    // 进入 dig 时的洞数（进度判定）
let botGoalNoDigUntil = 0;  // dig 超时退出后的冷却：这之前不再进入 dig，先真正建井
let botGoalSide = "P";      // 当前规划侧（读 vsStats 用）
let botSeqUsedTS = false;   // 本次序列规划是否选了 T-Spin 分支
let botTSlotNext = false;   // 下一块（或暂存）真的能马上拿到 T：造洞给 T-Spin 用时才豁免
let botLastPlanTSpin = false; // 本次最终计划是否属于 T-Spin 操作（供单人测试判断洞是否合法）
let botProtectWell = false; // true = 攒井期禁止用井列做非四消落子（见 botSimulate）
let BOT_THINK_MS = 30;      // 规划跑在 Worker 里；预算别给太大，否则每块都要等它算完才开始动
let BOT_MAX_DEPTH = 5;      // 最多加深到几手：场上块 + 5 Next + Hold，不超过这个信息量
let BOT_TS_WAIVE = true;    // 造出的洞下一步就能被 T-Spin 消掉时，豁免「新造洞」惩罚
let BOT_TS_WAIVE_W = 1.5;   // 豁免力度：每新造一个洞退 dig × 这个系数（调高 = 更敢为 T-Spin 造槽）
let BOT_TS_WAIVE_MIN = 1;   // 只有攻击 ≥ 这个值的 T-Spin 才豁免（4 = 只认 TSD / TST）
let BOT_TS_CHECK_PER_NODE = 12; // 每个候选集最多查几个「造洞落点」的 T-Spin 可行性
let BOT_PRESIM_K = 14;      // 全場都要造洞时，只给「净增洞最少、落得最低」的前 K 个做完整模拟
let BOT_PRESIM_HOLE_K = 6;  // 有干净落点时，额外保留几个「造洞」候选给 T 槽豁免用
let botTSpinBudget = 0;     // 本次规划还能查多少次 T-Spin 可行性（防止全场造洞时规划卡住）
let HOLD_BRANCH = 4;        // 第 1 手每块保留几个落点（越深越少，控制算量）
const HOLD_BRANCHES = [4, 4, 3, 3, 3];
/* ---------- 预判四消（AI-A 专属） ----------
   口径（和调参时定的一致）：
     · 未来队列里没有 I        → 正常堆叠
     · 未来队列里有 ≥2 个 I    → 正常堆叠（可以拿其中一个去补地形）
     · 未来队列里只有 1 个 I，且井口够深 → 把这个 I 当作「已经落进井里」，
       从搜索队列里拿掉，继续用后面的方块堆叠；再用暂存块补一块回来，
       相当于「多看 1 个 Next」（暂存块是真实可见的信息）。
   只对 AI-A 生效（state.__side === "A"），实验室右侧和玩家页都不受影响。 */
let BOT_ATK_FIRST = 1;      // 1 = 攻击行数优先（≥4 行攻击就硬打，全消自然包含）（AI-A）
let BOT_PC_HARD = 1;        // 1 = 能全消就硬优先（AI-A）
let BOT_WELL_FILL = 1;      // 1 = 井的四消带废了就改用 I 把井填掉（AI-A）
let BOT_PREQUAD_A = 1;          // 1 = AI-A 启用预判四消
let BOT_PREQUAD_MIN_OPEN = 4;   // 井口至少几行空位才值得预判
let BOT_QUAD_FILL_W = 20;       // 井口上方 4 行「填充率²」的奖励（把 4 行补齐，等 I 来消）——离线调参结果
/* 预判四消要求场地上没有洞（用户：为了凑四消而让场地带洞不划算，宁可先补地形） */
let BOT_QUAD_NO_HOLE = 0;
/* 井没就绪时不许换进 I 打掉（默认关：实测开着会让实时块数从 ~219 掉到 ~130） */
let BOT_I_SWAP_BLOCK = 0;
let botPreQuadOn = false;       // 本次规划是否走 AI-A 预判（botPlanActions 里设置）
let botAOnly = false;           // 本次规划是不是 AI-A（左侧）；AI-A 专属实验都挂这个开关
let botIDecision = null;        // 最近一次「AI-A 手上是 I」的决策记录（调试用）
let botMultiWell = null;        // 最近一次触发防多井的记录（调试用）
let botLastChoice = null;       // 最近一次决策的上下文（计划/井列/目标，调试用）
let botLAInfo = null;           // 最近一次「下一块前瞻」的结果（调试用：wx.la）
let botAbandonWells = [];       // 被放弃的井列：这些列要主动填掉（填进去/盖住都给分）
let botPreQuadInfo = null;      // 最近一次预判的结果（调试用）
function botBuildSearchQueue(state, keep){
  const raw = [state.cur.type].concat((state.next || []).slice(0, keep || 7));
  botPreQuadInfo = null;
  if(!BOT_PREQUAD_A || !state || state.__side !== "A") return raw;
  const fut = raw.slice(1);
  let nI = 0, pos = -1;
  for(let i=0;i<fut.length;i++){ if(fut[i] === "I"){ nI++; if(pos < 0) pos = i; } }
  if(nI !== 1) return raw;                       // 没有 I / 两个以上 I：正常堆叠
  const col = (typeof botWellCol === "number") ? botWellCol : -1;
  if(col < 0) return raw;
  let open = 0;
  for(let r=BUF;r<TOT;r++){ if(!state.board[r][col]) open++; }
  if(open < BOT_PREQUAD_MIN_OPEN) return raw;    // 井太浅，预判没意义
  const q = raw.slice();
  const skipAt = pos + 1;                        // raw 里这个 I 的下标
  q.splice(skipAt, 1);                           // 视为已经放进井里
  if(state.hold && state.hold !== "I" && q.indexOf(state.hold) < 0) q.push(state.hold);
  botPreQuadInfo = { on: true, nI: nI, skipAt: skipAt, queue: q.slice(0, 7).join("") };
  return q;
}
/* 预判四消的「硬优先」：井口 ≥4、手上是 I、这一块竖着放进井里真的能消 4 行 → 直接打四消。
   搜索偶尔会因为「后面几块的总分」把这手换成横着堆叠，但四消能清空井 + 4 行攻击，
   价值远高于那点地形分（实测会把井搭坏）。只在 AI-A 生效。 */
/* 井的「四消带」是不是已经废了：井底往上那 4 行里，只要有一格在井列之外、
   而且是**从上方再也填不到**的（同列上方已经有块压着 = 被盖住），这 4 行就永远凑不满，
   四消不可能成立。这时别再守井 —— 直接用 I 把井填掉（见 botWellFillPlan）。
   canFillGap = 手头还有第二个 I 可用：这时「带内有一列竖缺口」不算废 ——
   拿这块 I 去补缺口、留另一块打四消就行（不然会把这块 I 直接填进井里，用户报的正是这个）。 */
function botWellBandDead(board, col, canFillGap){
  if(col < 0) return false;
  let floor = TOT;
  for(let r=BUF;r<TOT;r++){ if(board[r][col]){ floor = r; break; } }
  if(floor - 4 < 0) return false;
  const surf = botSurfaceRows(board);
  for(let r=floor-4;r<floor;r++){
    for(let c=0;c<COLS;c++){
      if(c === col) continue;
      if(board[r][c]) continue;              // 已填
      if(surf[c] <= r) return true;          // 这一列表面在洞上方 → 被压住，填不到了
    }
  }
  /* 带内剩下的空格如果全在同一列、且上下相连 ≥2 格 → 只有竖 I 能填，别的块填进去必然先造洞。
     这种也算「带废了」：与其等一个不知道什么时候来的 I，不如直接用 I 把井填掉。
     ⚠ 但「还有第二个 I 可用」时不算废：缺口直接用这块 I 补上，另一块留给四消。 */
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
    if(sameCol) return true;
  }
  return false;
}
/* 井废了：用 I 竖着插进井里（不要求消 4 行，纯粹把井填掉、别让它继续吊着） */
function botWellFillPlan(state){
  const col = botWellCol;
  if(col < 0 || !state.cur || state.cur.type !== "I") return null;
  if(!botWellBandDead(state.board, col)) return null;
  const reach = botReachSet(state.board, state.cur);
  let openRows = 0;
  for(let r=BUF;r<TOT;r++){ if(state.board[r][col]) break; openRows++; }
  if(openRows < 3) return null;                  // 井太浅，塞 I 也不划算
  /* I 的竖姿：rot1 占 x+2、rot3 占 x+1 */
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
  const cands = botCandidates(state.board, "I", (state.next && state.next[0]) || null, false, hs);
  const reach = botReachSet(state.board, state.cur);
  let best = null;
  for(let i=0;i<cands.length;i++){
    const c = cands[i];
    if((c.sim.lines | 0) < 4) continue;
    /* 【场上有洞就不硬消四】用户的要求：为了凑四消而让场地带洞/造洞不划算，宁可先补地形。
       所以预判四消只在「当前场地一个洞都没有」时走这条捷径；有洞时交给正常搜索
       （那里有「不许造洞」的硬约束和挖掘逻辑）。 */
    if(BOT_QUAD_NO_HOLE && hs.holes > 0) continue;
    /* I 的竖姿占格不是 x 列：rot1 占 x+2、rot3 占 x+1 —— 必须按实际格子判断「整块落在井列」 */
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
/* 攻击行数优先：这一手攻击最高的落点（全消攻击最高，会被自然选中，不用单开特例）。
   只在最高攻击达到四消级别（≥4）时才硬优先，避免为了 1~2 行攻击破坏地形。 */
function botHighestAttackPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botCandidates(state.board, state.cur.type, (state.next && state.next[0]) || null, false, hs);
    /* 真正的下一块前瞻（两层）：同样是四消，也要挑那个不给后面两块挖坑的位置。 */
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
/* 全消（Perfect Clear）：这一手落下 + 消行后全场清空。
   这是最高价值的一手（攻击高、场地归零），AI-A 有就直接打，不再为井 / 四消让路。 */
function botPerfectClearPlan(state){
  try{
    if(!state.cur) return null;
    const reach = botReachSet(state.board, state.cur);
    const hs = botHoleState(state.board);
    const cs = botCandidates(state.board, state.cur.type, (state.next && state.next[0]) || null, false, hs);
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
function botSequencePlan(state){
  /* anytime：先用深度 2 算出一个能用的方案，再一层层加深，直到用完 BOT_THINK_MS。
     时间不够就把上一层算完的结果交回去 —— 再也不会因为一次规划卡住半天。 */
  const nowMs = function(){ try{ return performance.now(); }catch(e){ return Date.now(); } };
  const t0 = nowMs(), deadline = t0 + BOT_THINK_MS;
  let seqDepth = 2, seqAbort = false, seqNodes = 0, seqDeadline = deadline;
  const pcs = botBuildSearchQueue(state, 5);
  while(pcs.length < HOLD_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const hs0 = botHoleState(state.board);
  const reach0 = botReachSet(state.board, state.cur);
  let best = null;
  /* 在 T 上方补一块、把槽盖住，本来要按「新造洞」重罚（每格 dig×1.5）。
     但如果这一手造出来的洞下一步就能被 T-Spin 消掉、地形也不差，那这就是划算的：
     把「新造洞」那部分惩罚退回来。只退窟窿惩罚，地形分（堆高 / 起伏 / 覆盖）照旧。 */
  const digW = botGene.dig === undefined ? 2.0 : botGene.dig;
  const waiveTS = function(sim, prevHS, grid){
    let sc = sim.score;
    if(!BOT_TS_WAIVE || !(!botAOnly || BOT_TS_A) || digW <= 0 || !botTSlotsOK) return sc;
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
      /* 终局场地分：除了地形分，再加「还有几种（要来的）方块能干净落下」——
         这一步之后场地越「宽容」，后面越不会被逼着造洞。 */
      let term = botBoardScore(board, 0, false, hs, 0).score;
      if(BOT_FLEX_W > 0) term += BOT_FLEX_W * botFlexScore(board);
      const val = sum + BOT_TERM_W * term;
      if(!best || val > best.val) best = { val: val, plan: first || ["hard"], ts: !!ts };
      return;
    }
    /* B2B / Combo 要沿搜索路径往下传：现在消行估值是按真实攻击值算的，
       这两项不跟着变就会把「连消」和「B2B 加成」低估。 */
    const sb0 = botLiveB2B, sc0 = botLiveCombo;
    if(b2bS !== undefined) botLiveB2B = b2bS;
    if(comboS !== undefined) botLiveCombo = comboS;
    const after = pcs[qi + 1] || null;
    const w = BOT_LAYER_W[depth] || 0.2;
    const nb = HOLD_BRANCHES[depth] || 3;
    // A) 直接落这一块
    const cands = botCandidates(board, piece, after, depth > 0, hs);
    if(cands.length){
      /* 根层才做下一块前瞻：深处的每次展开都算一遍会直接吃掉 think 预算 */
      if(depth === 0) botLookaheadAdjust(cands, after, pcs[qi + 2] || null);
      cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
      const reach = depth === 0
        ? (piece === state.cur.type ? reach0 : spawnReach(board, piece)) : null;
      let used = 0;
      for(const c of cands){
        if(depth === 0 && !reach[c.rot + "," + c.x]) continue;
        if(used++ >= nb) break;
        const acts = first || (depth === 0 ? reach[c.rot + "," + c.x].path.concat(["hard"]) : null);
        visit(c.sim.grid, hold, qi + 1, true, depth + 1, acts, sum + w * waiveTS(c.sim, hs, c.sim.grid), c.sim.hs, c.sim.b2b, c.sim.combo, ts);
      }
    }
    /* T-Spin 当成「普通落点的一种」参与比较：只有真转得进去、而且分数划算才会被选。
       以前它是硬编码的提前返回（有槽就打），所以会为了凑槽把地形搭烂；
       这里配合「用 Hold 把 T 提前调出来」，就不需要专门做 T 坑了。 */
    if(piece === "T" && depth <= 3){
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
    // B) 先暂存，再落换出来的那一块
    if(canHold){
      /* ⚠ 暂存换出来的到底是哪一块：暂存位空着时，引擎换出来的是**真实队列头**（state.next[0]），
         不是搜索队列的 pcs[qi+1]。平时两者相同，但「预判四消」会把即将来的那个 I 从搜索队列里
         摘掉（见 botBuildSearchQueue），此时若被摘掉的正好是队列头（skipAt===1），
         pcs[qi+1] 就变成了 I 后面的那一块 —— 于是计划按 T 的路径生成，引擎却换出 I 来执行，
         表现就是「S 换成了 I，然后 I 在出生列横着硬降」（用户报的 bug，LJSITOZ 开局的第 3 手；
         当前构建里 #seed=5793 正好给出这个开局，可离线复现见 _debug/probe/replay-state.mjs）。
         这种情况必须按真实队列头取换牌块，并且换完以后从 pcs[qi+1] 接回后续队列。 */
      const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !hold);
      const t = pqSkip ? ((state.next && state.next[0]) || null) : (hold || pcs[qi + 1]);
      /* 同上：井没就绪时不许换进 I 去打掉（否则 I 会在出生列横着落下、顺手消 1 行）。 */
      const IswapBlockedB = !!(botAOnly && t === "I" && botIQuadPotential(board) < 0.999);
      if(BOT_TS_LOG && t === "I"){
        try{ console.log("[ISWAP] B 分支 t=I blocked=" + IswapBlockedB + " pot=" + botIQuadPotential(board) +
                         " aOnly=" + botAOnly + " pqSkip=" + pqSkip); }catch(e){}
      }
      if(t && t !== piece && !IswapBlockedB){
        /* 换完以后队列走到哪一块：pqSkip 时被摘掉的 I 就是刚打掉的那块，下一块是 pcs[qi+1] */
        const hq = pqSkip ? qi + 1 : (hold ? qi + 1 : qi + 2);
        const tc = botCandidates(board, t, pcs[hq] || null, depth > 0, hs);
        if(tc.length){
          tc.sort(function(a,b){ return b.sim.score - a.sim.score; });
          const tReach = depth === 0 ? spawnReach(board, t) : null;
          let tu = 0;
          for(const c of tc){
            if(depth === 0 && !tReach[c.rot + "," + c.x]) continue;
            if(tu++ >= nb) break;
            const acts = first || (depth === 0
              ? ["hold"].concat(tReach[c.rot + "," + c.x].path.concat(["hard"])) : null);
            visit(c.sim.grid, piece, hq, true, depth + 1, acts, sum + w * waiveTS(c.sim, hs, c.sim.grid), c.sim.hs, c.sim.b2b, c.sim.combo, ts);
          }
        }
        // 换出来的是 T：检查能不能立刻转进现成的槽（这就是「用 Hold 调换顺序立刻发动 T-Spin」）
        if(t === "T" && depth <= 3){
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
    botLiveB2B = sb0; botLiveCombo = sc0;   // 还原，别让兄弟分支拿到子树的状态
  };
  let outPlan = null;
  // 第一遍就从深度 3 起步：深度 2 太近视，地形会越堆越高（时间不够时它就是保底方案）
  for(seqDepth = 3; seqDepth <= BOT_MAX_DEPTH; seqDepth++){
    best = null; seqAbort = false;
    /* 第一遍（深度 3）必须算完：它是保底方案，被时限打断就等于「这次没有方案」，
       结果整段退回六步束搜索 —— 那条路没有 Hold 支线，表现就是「完全不换牌」。 */
    seqDeadline = (seqDepth === 3) ? Infinity : deadline;
    visit(state.board, state.hold, 0, state.canHold, 0, null, 0, hs0, botLiveB2B, botLiveCombo);
    if(seqAbort) break;                 // 这次没算完，丢掉，用上一次的
    if(best) outPlan = best.plan;
  }
  botSeqUsedTS = best ? !!best.ts : false;
  return outPlan;
}/* ---------- 多步前瞻（束搜索）：当前块 + 暂存 + 接下来几块 ----------
   只做「当前 + 下一块」两步的话很容易陷进局部最优：这一手把地形堆得很漂亮，
   但下一块/下下块没地方放。这里对「当前块 + 往后 5 块」做束搜索：
     每一层展开落点，按「加权累计分」保留最好的 BEAM 条路线，走完把第一步拿出来执行。
   关键一条：最后再加一个「终局场地分」。
   只看各层加权和的话，衰减到 0.2 的深层几乎不起作用，评分实际上还是只顾眼前——
   而「先平整堆几行、再一次性挖开」这种打法的收益要到第 4~5 块才兑现。
   加上终局分之后，比的是「这几块走完以后场地到底怎么样」，也就是真正在预判。
   分数按层衰减（1 / 0.72 / 0.52 / 0.38 / 0.28 / 0.2），所以仍然以当前这一手为主。
   深层不再算 T 槽潜力、也不重复叠垃圾行（那些只影响当前这一步），
   所以整次搜索大约只多花十几毫秒。 */
let USE_DEEP_PLAN = true;  // 关掉就退回原来的「当前 + 下一块」两步评估
let BOT_DEPTH = 6;          // 当前块 + 5 块后续
let BOT_BEAM = 8;           // 每层保留的路线数
let BOT_TERM_W = 0.85;      // 终局场地分的权重（0 = 只看各层加权和）
let BOT_HOLD_EDGE = 1;      // 换牌要比不换多赢几分才换：调小（可以负数）= 更爱用 Hold
let BOT_HOLD_DEEP = false;  // 深搜里也开一条暂存支线（实测被上面的两步比较完全覆盖，留着可开）
let BOT_HOLD_MARGIN = 1.5;  // 换牌要多赢这么多分才换，避免来回抖动
const BOT_LAYER_W = [1, 0.72, 0.52, 0.38, 0.28, 0.2, 0.14];
function botDeepPlan(state){
  const pcs = botBuildSearchQueue(state, 7);
  // 队列比搜索深度短时补最后一块兜底：暂存支线比普通支线多看一块，不能因为取不到牌就整条消失
  while(pcs.length < BOT_DEPTH + 2) pcs.push(pcs[pcs.length - 1]);
  const reach0 = botReachSet(state.board, state.cur);
  const hs0 = botHoleState(state.board);
  let beam = [{
    board: state.board, hold: state.hold, canHold: state.canHold,
    piece: pcs[0], qi: 1, sum: 0, plan: null, hs: hs0
  }];
  for(let lv=0; lv<BOT_DEPTH; lv++){
    const g0 = botGarbage;
    if(lv > 0) botGarbage = 0;                 // 垃圾只影响当前这一手
    const next = [];
    const cap = lv === 0 ? 48 : 10;            // 第一层全看，深层每节点只留最优几个
    for(const node of beam){
      if(!node.piece) continue;
      /* 暂存支线（只在根层）：把手里这块存进去、立刻打换出来的那块。
         以前「要不要暂存」是拿「当前 + 下一块」的两步比较硬判的，跟深搜的六步不在一个尺度上，
         所以经常出现「换一下明显更好但 BOT 就是不换」。现在暂存就是根层的一条普通支线，
         和别的落点一起走完六块再比总分；能不能换、换出来打哪块，都由同一套评估自己选。
         注意只在根层开，且换完把 canHold 关掉，避免往下层层层暂存（以前就这么死循环过）。 */
      const variants = [{ v: node, swap: false }];
      if(BOT_HOLD_DEEP && lv === 0 && node.plan === null && node.canHold && node.hold !== node.piece){
        /* 和 botSequencePlan 的 B 分支同一个坑：暂存位空着时引擎换出来的是真实队列头，
           预判四消把队列头的 I 摘掉以后 pcs[node.qi] 已经不是它了（见那里的详细注释）。 */
        const pqSkip = !!(botPreQuadInfo && botPreQuadInfo.on && botPreQuadInfo.skipAt === 1 && !node.hold);
        const t = pqSkip ? ((state.next && state.next[0]) || null) : (node.hold || pcs[node.qi] || null);
        /* 不许「换进 I 然后直接打掉」：I 是留给井的。
           这条以前只拦「当前块是 I」，所以会出现 S→I + ["hold","hard"] 这种
           「把 I 换进来立着硬降」——0G 下 I 停在出生列横着落，顺手消 1 行
           （实测种子 5 第 3 手就是这个）。井已经就绪（能直接消四）时才允许换进 I。 */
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
          // 换出来的那块是从标准生成点出来的，不能沿用当前这块的「可达集合」
          reachV = (!vv.swap && v.piece === state.cur.type && v.plan === null) ? reach0
            : botReachSet(v.board, { type: v.piece, rot: 0, x: v.piece === "O" ? 4 : 3, y: BUF });
        }
        cands.sort(function(a,b){ return b.sim.score - a.sim.score; });
        for(let i=0; i<cands.length && i<cap; i++){
          const c = cands[i];
          let plan = v.plan || null;
          if(lv === 0){
            // 第一层必须真的走得到（高堆时尤其重要）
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
       hold 使用率直接掉到 0）。所以给暂存这条线单独留一个名额，让它走完六块再公平比较。 */
    const swaps = next.filter(function(n){ return n.swapRoot; });
    const plains = next.filter(function(n){ return !n.swapRoot; });
    beam = plains.slice(0, BOT_BEAM);
    if(swaps.length) beam.push(swaps[0]);
  }
  // 终局：不再看这一手多漂亮，直接对「走完这几块之后的场地」整体评分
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
    return ["hold"];   // 换出来的那块下一拍会重新完整规划
  }
  return top.node.plan;
}
/* ---------- 预览：接下来几块大概落在哪 ----------
   第一块按「真正的计划动作」逐条推演（含踢墙、暂存），后面的块用单步最优
   （botCandidates 第一名，和 BOT 自己的评估口径一致）。
   结果只用来画外侧框线，不参与任何评分。 */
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
function botPreviewByActions(board, type, startRot, startX, plan){
  let rot = startRot | 0, x = startX, y = BUF;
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
    } else if(a === "soft"){
      if(botFitsBoard(board, type, rot, x, y + 1)) y++;
    } else if(a === "hard"){
      while(botFitsBoard(board, type, rot, x, y + 1)) y++;
      break;
    }
  }
  return { type: type, rot: rot, x: x, y: y };
}
/* 用「真实规划器」算下一块会放哪：临时借用 botPlanActions，算完把被它改动的全局量全部还原。
   只在单步模式（截图用）时调用 —— 每块一次完整规划，正常对局不会走这里。 */
function botPreviewNextPlace(board, type, q, holdT){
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
      pieces: 99999, canHold: true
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
      /* 计划只有「hold」（换完下一拍才重新规划）：退回单步最优，别画错 */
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
function botPreview(board, cur, plan, nextList, holdType, n, usePlanner){
  const out = [];
  if(!cur) return out;
  let bd = board.map(function(row){ return row.slice(); });
  let q = (nextList || []).slice();
  let holdNow = holdType || null;
  /* ---- 第 1 块：严格按这一手的真实计划推演（type/rot/x 与实际落点一致） ---- */
  let type = cur.type, startX = cur.x, startRot = cur.rot | 0, acts = (plan || []).slice();
  if(!acts.length) return out;
  if(acts[0] === "hold"){
    const h = holdNow || q[0];
    if(!h) return out;
    if(!holdNow) q = q.slice(1);
    type = h; startX = (h === "O") ? 4 : 3; startRot = 0;
    holdNow = cur.type;                    // 原来的当前块进了暂存
    acts = acts.slice(1);
  }
  /* 计划只有「hold」：这一手不落子，下一拍才会重新规划 —— 这时不画预览，
     否则会把换出来的块画在出生位上，和实际落点对不上。 */
  if(!acts.length) return out;
  const first = botPreviewByActions(bd, type, startRot, startX, acts);
  if(!first || first.y < 0) return out;
  out.push(first);
  bd = botPreviewPlace(bd, first.type, first.rot, first.x, first.y);
  if(n <= 1) return out;

  /* ---- 第 2、3 块：预测（单步模式下用真实规划器重算，平时用单步最优） ---- */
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
/* 计划：对当前块的所有落点做「当前 + 下一块」两步评估，必要时先用一次暂存 */
/* 诊断包装：只在 #tslog=1 且手上是 I 时打一行（入口状态 + 最终计划）。
   包在规划器内部，页面 / Worker 两条路径都能看到。 */
function botPlanActions(state){
  const r = botPlanActionsInner(state);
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
      console.log("[IPLAN] 入 pieces=" + (state.pieces !== undefined ? state.pieces : "?") +
                  " goal=" + botGoal + " well=" + botWellCol + " pre=" + botPreQuadOn +
                  " hold=" + state.hold + " canHold=" + state.canHold +
                  " next=" + (state.next || []).join("") + " -> " + JSON.stringify(r));
    }catch(e){}
  }
  return r;
}
function botPlanActionsInner(state){
  botLastPlanTSpin = false;
  botSeqUsedTS = false;
  /* 预判四消只在 AI-A 上生效（state.__side === "A"）；其余调用方完全不受影响 */
  botPreQuadOn = !!(BOT_PREQUAD_A && state && state.__side === "A");
  botAOnly = !!(state && state.__side === "A");
  botIDecision = null;
  botLAInfo = { gap0: 0, next: null, k: 0, best: null };
  const nextType = state.next && state.next[0];
  // 接下来 4 块里没 T 就别为了 T 槽去搭形状了（之前会把地形搭烂）
  botTSlotsOK = state.cur.type === "T" || ((state.next || []).slice(0, 5).indexOf("T") >= 0);
  /* 更严的一条：下一块（或暂存里）真的能马上拿到 T，才算「这个洞是给 T-Spin 挖的」。
     botTSlotsOK 只看「5 块内有没有 T」，太宽松 —— 造完洞可能十几块都轮不到 T。 */
  botTSlotNext = state.cur.type === "T" || (state.next && state.next[0] === "T") || state.hold === "T";
  botTSpinBudget = 64;      // 每次规划重置：T 槽可行性检查的总次数上限
  botUpdateFlexW(state);    // 「可用块型数」只算 Next 窗口里真的会来的那几种
  /* 下一块 T 还有几块到（0 = 就是手上这块，1 = 下一块……）：
     离得越近，「留着 T 槽」越值钱 —— 这就是「从后面几块的 T 反推现在该搭什么形状」的轻量版，
     用 tsPot × 距离权重，让前几块主动把 T 槽的缺口填出来，而不是等 T 到了再找地方塞。 */
  botTDist = (state.cur && state.cur.type === "T") ? 0
    : ((state.next || []).indexOf("T") >= 0 ? (state.next.indexOf("T") + 1) : 99);
  /* T 槽潜力只算「真的会乘出非零分」的情况：tsW = gene.tspin + 距离权重，
     距离 > 3 且基因权重为 0 时乘出来恒为 0 —— 以前照样为每个候选跑一遍全盘扫描。
     （AI-A 还能用 BOT_TS_POT_A 彻底关掉：纯四消打法和 T 槽是互斥的。） */
  botTSpotOn = botTSlotsOK && (botAOnly ? !!BOT_TS_POT_A : true) &&
    (((botGene.tspin || 0) > 0) ||
     (BOT_TS_PRED_W > 0 && botTDist >= 0 && botTDist <= 3) ||
     !!(window.ATKEXP && window.ATKEXP.needsTSPot && window.ATKEXP.needsTSPot()));
  /* 同时有两个 I 可用（暂存里 / 下一块）→ 允许拿一个去补地形，否则 I 只留给井 */
  botSecondIAvail = !!(state.cur && state.cur.type === "I" &&
    (state.hold === "I" || (state.next && state.next[0] === "I")));
  /* 反推一个「T 槽目标」：只有 T 在 1~3 块内、且这一手不是 T 本身的时候才搭 */
  botTSlotTarget = (BOT_TS_PREP_W > 0 && botTDist >= 1 && botTDist <= 3)
    ? botTSlotTargetPick(state.board) : null;
  /* T 槽列：T 在 1~3 块内就留一列凹口；T 到手（botTDist===0）立刻解除，让它能转进去 */
  if(BOT_TS_SLOT && botTDist >= 1 && botTDist <= 3){
    if(botTSlotCol < 0) botTSlotCol = botTSlotColPick(state.board, botWellCol);
  } else {
    botTSlotCol = -1;
  }
  // 攻击条里每一波的攻击数都能看到：BOT 要把「场地会被抬起来」算进评估
  botGarbage = versusMode() ? atkTotal(botAtkQueue || botAtk) : 0;
  /* 井列只在「落地前」定一次，整次搜索都按同一列评估（不然深层会左右摇摆）。
     消行会把整片墙面一起降下来，井的深度和两侧地形都变了 —— 所以「这一手之前刚
     消过行」时重新挑一次最优井列（不是无脑换列：旧列如果仍是最优，挑出来还是它）。
     消行数按侧分开记，A/B 交替规划不会互相触发。 */
  const sideKey = (typeof botGoalSide !== "undefined" && botGoalSide === "B") ? "B" : "P";
  const sideLines = (typeof vsStats !== "undefined" && vsStats[sideKey])
    ? (vsStats[sideKey].lines | 0)
    : ((typeof lines !== "undefined") ? (lines | 0) : 0);
  const clearedSinceLastPlan = sideLines > botLastLines[sideKey];
  botLastLines[sideKey] = sideLines;
  botWellCol = BOT_WELL ? botWellColPick(state.board, clearedSinceLastPlan ? -1 : botWellCol) : -1;
  const botWellPickRaw = botWellCol;      // 纯净模式要用「没被状态机改过」的那一列
  /* 诊断：规划前场上「只有 I 能填」的竖缝总深度（看前瞻到底在防什么） */
  if(botLAInfo) botLAInfo.gap0 = botIOnlyDepthOf(state.board);
  /* 防多井（AI-A）：场上「只有 I 能填」的深缝 + 当前井 ≥2 口，而手上的 I（当前/暂存/Next）不够分 →
     放弃靠中间的，井只保最外侧那一口：外侧填起来更容易，也不容易被后续块封住。 */
  botMultiWell = null;
  botAbandonWells = [];
  if(botAOnly && BOT_ANTI_MULTI_WELL && BOT_WELL){
    const slots = botIOnlySlots(state.board);
    if(botWellCol >= 0) slots.push(botWellCol);
    if(slots.length >= 2){
      const iAvail = ((state.cur && state.cur.type === "I") ? 1 : 0)
                   + (state.hold === "I" ? 1 : 0)
                   + (state.next || []).filter(function(t){ return t === "I"; }).length;
      if(iAvail < slots.length){
        /* 保哪一口：先比「四消就绪度」（井底往上 4 行填得越满越容易兑现），
           就绪度接近时再比谁更靠外（外侧不容易被后续块封住）。
           这样两口井都在最边上时也有判据 —— 位置不再决定一切。 */
        var mwPick = -1, mwBest = -1e9;
        for(var mwI=0; mwI<slots.length; mwI++){
          var mwCol = slots[mwI];
          var mwFill = botWellBandFill(state.board, mwCol);
          var mwEdge = Math.min(mwCol, COLS-1-mwCol);
          var mwScore = mwFill * 100 - mwEdge * 0.5;
          if(mwScore > mwBest){ mwBest = mwScore; mwPick = mwCol; }
        }
        if(mwPick >= 0) botWellCol = mwPick;
        botAbandonWells = slots.filter(function(w){ return w !== botWellCol; });
        botMultiWell = { wells: slots.slice(), iAvail: iAvail, well: botWellCol, abandon: botAbandonWells.slice() };
      }
    }
  }
  /* 有垃圾 / 有洞：先挖，不认井列。
     垃圾行的空缺列看起来像一列“新井”；如果把它当井保着，整行永远凑不满，
     就会不断往别处堆、越堆越高。这里直接把 botWellCol 归 -1，让地形/挖洞评估接手。 */
  const hs0w = botHoleState(state.board);
  let garb0 = 0;
  for(let r=0;r<TOT;r++) for(let c=0;c<COLS;c++){
    const v=state.board[r][c];
    if(v === "G" || (v && v.t === "G")) garb0++;
  }
  /* 行为目标：先完成当前目标再视情况切换；只有场地非常高（≥13 行）才优先挖掘。
     well = 建井（允许最多 2 个洞，不因为一有洞就转去挖）
     dig  = 挖掘（最高 ≥13 才进入；洞清掉或降到 ≤8 行时回到 well）
     stack= 刚打完一发四消后的短暂进攻/整理（6 块），之后回 well */
  const goalH = stackHeight(state.board);
  const goalQ = (typeof vsStats !== "undefined" && vsStats[botGoalSide] && vsStats[botGoalSide].clear) ? (vsStats[botGoalSide].clear[4] || 0) : 0;
  /* 关键几何：最高的洞（topRow）如果比井的“井口”（最低那列墙的顶面）还高，
     井的四消根本清不到它——继续堆只会越堆越高。这时必须优先挖洞，而不是保井。
     例外：如果最高的洞就在井列本身，那它就是“预判井底”，不算高于井口，不需要挖。 */
  const surfG = botSurfaceRows(state.board);
  let wellRimRow = 0;
  for(let c=0;c<COLS;c++){
    if(botWellCol >= 0 && c >= botWellCol && c < botWellCol + botWellW) continue;
    if(surfG[c] > wellRimRow) wellRimRow = surfG[c];   // 墙最低列的顶面（行号越大越低）
  }
  const topHoleInWell = (botWellCol >= 0 && hs0w.topCol >= botWellCol && hs0w.topCol < botWellCol + botWellW);
  /* 预判成功 = 全场最高洞就在指定井列里；这时才挖开它上方的覆盖，让洞直接做井底 */
  const preJudged = (botWellCol >= 0 && hs0w.holes > 0 && hs0w.topCol === botWellCol);
  const preCover = preJudged ? hs0w.cover : 0;
  const holeAboveWellRim = (botWellCol >= 0 && hs0w.holes > 0 && hs0w.topRow < wellRimRow && !topHoleInWell);
  const noDig = (typeof pieces !== "undefined" && pieces < botGoalNoDigUntil);
  if(botGoal === "dig"){
    /* 退出条件：洞清掉 / 高度降下来 / （预判井底模式）覆盖已挖平。
       井外洞的模式不看 preJudged —— 那种洞本来就不在井列上。 */
    const doneDig = botGoalDigOffWell
      ? (hs0w.holes === 0 || goalH <= 6)
      : (hs0w.holes === 0 || goalH <= 8 || !preJudged || preCover === 0);
    if(doneDig){
      botGoal = "well";
      botGoalDigOffWell = false;
      botGoalNoDigUntil = (typeof pieces !== "undefined" ? pieces : 0) + 6;
    }
  } else if(BOT_DIG_ENABLED && preJudged && preCover > 0){
    botGoal = "dig";
    botGoalDigOffWell = false;
    botGoalDigAt = (typeof pieces !== "undefined" ? pieces : 0);
    botGoalDigHoles = hs0w.holes;
  } else if(BOT_DIG_ENABLED && BOT_DIG_OFF_WELL && hs0w.holes > 0 && !topHoleInWell && goalH >= 8 &&
            (typeof pieces === "undefined" ? 0 : pieces) >= botGoalNoDigUntil){
    /* 井列外压着洞、堆到 8 行以上：井的四消根本清不到它，继续保井只会越堆越高直到顶死。
       切去挖洞：dig 模式会放弃井列，把「削低洞上方覆盖」当成主要收益。 */
    botGoal = "dig";
    botGoalDigOffWell = true;
    botGoalDigAt = (typeof pieces !== "undefined" ? pieces : 0);
    botGoalDigHoles = hs0w.holes;
  } else if(botGoal === "stack"){
    if((goalH <= 8 && hs0w.holes === 0) || (typeof pieces !== "undefined" && pieces >= botGoalStackUntil)) botGoal = "well";
  } else if(goalQ > botGoalQuads){
    botGoalQuads = goalQ;
    botGoal = "stack";
    botGoalStackUntil = (typeof pieces !== "undefined" ? pieces : 0) + 6;
  }
  if(goalQ > botGoalQuads) botGoalQuads = goalQ;
  /* 只有 dig 才放弃井列。stack（四消后那 6 块）继续按井规划：
     实测在这个窗口里把井列归零，等于「刚打完四消就把井口盖住」，是造洞的高发期。 */
  if(botGoal === "dig") botWellCol = -1;
  botProtectWell = false;
  /* 注意：这里不能再看「场上有没有垃圾行」—— 对战里几乎总有残留垃圾，
     一旦要求 garb0 === 0，保护就等于永远关着，普通块会把井口盖掉。
     判据只看「井列本身还开着几格」（它开着就说明垃圾也没占这一列）。 */
  if(BOT_WELL && botWellCol >= 0 && botGarbage <= BOT_WELL_MAXG){
    /* 井口还开着多少格：井列从可见区顶端往下，连续空着的行数。
       只要 ≥2 就保护 —— 不许任何「非四消」的块碰井列。
       之前这里有一堆例外（场上有洞 / 堆到 13 行以上 / 井底被填过就放弃保护），
       而那恰恰是最需要留井等 I 的时候：结果 2~3 块普通块先把井口盖上，
       I 到手也塞不进去了。7-bag 每 7 块才来一个 I，井口一旦被盖就彻底白堆。 */
    let openRows = 0;
    for(let r=BUF;r<TOT;r++){ if(state.board[r][botWellCol]) break; openRows++; }
    if(openRows >= 2) botProtectWell = true;
  }
  // 这两项直接来自对局状态：B2B 与 Combo 会改变下一次消行的真实攻击值
  /* B2B / Combo 用「正在规划的那一侧」的真实状态：
     右侧 BOT 自己的场地要它的 F.b2b / F.combo（state 里带过来），
     实验室里 AI-A 用的是玩家场地，退回全局的 b2b / combo。 */
  try{
    const srcB2B = (state.b2b === undefined) ? !!b2b : !!state.b2b;
    const srcCombo = (state.combo === undefined) ? combo : state.combo;
    botLiveB2B = srcB2B;
    botLiveCombo = Math.max(0, Math.min(20, srcCombo || 0));
  }catch(e){}
  // 记下落块前的洞状态，评估里才能算「挖开了几行 / 填了几个洞」
  const hs0 = botHoleState(state.board);
  botPrevCover = hs0.cover; botPrevHoles = hs0.holes; botPrevHoleW = hs0.holeW; botPrevCoverSum = hs0.coverSum; botPrevMinCover = hs0.minCover; botPrevDee = hs0.dee;
  // 「这一手落下后，下一块还出得来吗」按真实的下一块类型判断（下面的 T-Spin / 候选评估都要用）
  botSpawnProbe = nextType || null;
  /* ---------- 纯净模式（AI-A）：只有「候选 + CC 评估 + 深搜」 ----------
     上面那些手写特例（全消硬优先 / 攻击硬优先 / 预判四消 / 井废填井 / T-Spin 搜索 /
     防多井 / well-dig-stack 状态机）全部跳过，让 CC 那套统一评估自己权衡。
     这一条通道是用来回答「更强的算法在这局棋里到底值不值」的，不能被老规则干扰。 */
  if(botAOnly && BOT_CLEAN){
    /* 纯净模式不要继承任何外部状态：井列每块按棋盘重新挑（prev=-1），
       否则 wx 里带回来的旧井（比如 0）会一直粘住，整局都在错误的那一列打转。 */
    botWellCol = BOT_WELL ? botWellColPick(state.board, -1) : -1;
    botProtectWell = false;
    botPreQuadOn = false;
    botTSlotNext = false; botTSlotCol = -1; botTSlotTarget = null;
    botAbandonWells = []; botMultiWell = null;
    botGoal = "well";
    botSpawnProbe = nextType || null;
    const seqC = botSequencePlan(state);
    if(seqC){ botLastChoice = { clean: true, plan: seqC.slice(0, 6), well: botWellCol }; return seqC; }
    const bcC = botBest(state.board, state.cur.type, nextType);
    if(bcC){ const rC = botReachSet(state.board, state.cur)[bcC.rot + "," + bcC.x]; if(rC) return rC.path.concat(["hard"]); }
    return ["hard"];
  }
  /* 井废了 → 直接用 I 填井（只对 AI-A；不要求消 4 行） */
  if(botAOnly && BOT_WELL_FILL){
    const fillPlan = botWellFillPlan(state);
    if(fillPlan){ botLastChoice = { wellFill: true, well: botWellCol }; return fillPlan; }
  }
  /* 攻击优先（AI-A）：直接打这一手攻击最高的落点（全消 = 最高攻击，自然包含在内） */
  if(botAOnly && BOT_ATK_FIRST){
    const atkPlan = botHighestAttackPlan(state);
    if(atkPlan) return atkPlan;
  }
  /* 全消硬优先（AI-A）：有能清空全场的一手就直接打 */
  if(botAOnly && BOT_PC_HARD){
    const pcPlan = botPerfectClearPlan(state);
    if(pcPlan){ botLastChoice = { pc: true }; return pcPlan; }
  }
  /* 预判四消（AI-A）：井口 ≥4、手上正好是 I 且能消 4 行 → 直接打，不进后面的搜索比较 */
  if(BOT_PREQUAD_A && state.__side === "A" && state.cur && state.cur.type === "I"){
    const quad = botQuadPlan(state);
    if(quad) return quad;
  }
  /* T-Spin 优先：TSD = 4 攻 / 2 行、TST = 6 攻 / 3 行，攻击效率是四消（4 攻 / 4 行）的两倍。
     只要有 TSD 及以上（atk ≥ 4）的现成路线，就先打；四消等没 T 槽时再说。 */
  const tsOn = !botAOnly || BOT_TS_A;   // AI-A 纯四消可以把整套 T-Spin 机制关掉
  if(tsOn && state.cur && state.cur.type === "T"){
    const tsPlan = botFindTSpinPlanAtLeast(state.board, state.cur, BOT_TS_MIN_ATK);
    if(tsPlan){ botLastPlanTSpin = true; return tsPlan; }
    /* 诊断（#tslog=1 打开）：T 到手却没打 T-Spin 时，把"到底有没有槽"打出来，
       免得靠猜。0 门槛也找不到 = 根本没有槽；只有低门槛能找到 = 槽只够单消。 */
    if(botAOnly && BOT_TS_LOG){
      let lowOk = false;
      if(BOT_TS_MIN_ATK > 1){ try{ lowOk = !!botFindTSpinPlanAtLeast(state.board, state.cur, 1); }catch(e){} }
      let maxAtk = 0;
      try{
        for(const o of botTSpinOptions(state.board, state.cur)) if(o.atk > maxAtk) maxAtk = o.atk;
      }catch(e){}
      /* 把盘面也打出来（底部 8 行、每行 10 字符，'#'=有块 'G'=垃圾，用 / 分隔），
         用户把这一行发过来，我们就能对着同一个盘面测执行器。 */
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
                  " 门槛=" + BOT_TS_MIN_ATK + " 最高atk=" + maxAtk + " 低门槛有解=" + lowOk + dump);
    }
  }
  if(tsOn && state.canHold && state.cur && state.cur.type !== "T" && state.hold === "T"){
    const tsHold = botFindTSpinPlanAtLeast(state.board, { type:"T", rot:0, x:3, y:BUF }, BOT_TS_MIN_ATK);
    if(tsHold){ botLastPlanTSpin = true; return ["hold"]; }
  }
  /* 井只认 I：井列永远留给 I（其他块只堆墙），所以「手里是 I、但井还没铺好」时先 hold 存着，
     等井补齐再竖插四消 —— 不再判断 Next 里有没有 I。
     唯一例外：同时有 2 个 I 可用（暂存里是 I，或下一块是 I）时，允许拿一个去补地形。 */
  /* ⚠ 这里必须要求 botWellCol >= 0。曾经放宽成"井列还没选出来也 hold I"，
     结果开局反复把 I 存住、整体节奏被拖死（实测实时块数 219 → 130）。 */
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
    if(!readyNow && !secondI){ botIKeep = true; return ["hold"]; }
  }
  /* 井深 3、手里是 I：先存起来，等下一块把井补到 4 再竖插四消。
     否则这块 I 会被拿去铺墙，井又得等下一个 I —— 这就是「堆了井却消不了 4 行」的常见原因。 */
  if(botProtectWell && botWellCol >= 0 && state.cur && state.cur.type === "I" &&
     state.canHold && state.hold !== "I"){
    const surf2 = botSurfaceRows(state.board);
    let minW2 = 99;
    for(let c=0;c<COLS;c++) if(c !== botWellCol && TOT - surf2[c] < minW2) minW2 = TOT - surf2[c];
    const hW2 = TOT - surf2[botWellCol];
    if(Math.min(4, minW2 - hW2) === 3) return ["hold"];
  }
  /* TSD 换序（用户提的 O-T-S 场景）：手上是 T，但这块 T 现在放只能普通消行；
     如果先把下一块放下去，槽就刚好补好、T 下一拍能转进去打 TSD —— 那就先 hold。
     做法：把下一块的几个好落点各模拟一遍，看落完之后 T 有没有 atk≥4 的自旋路线。 */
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
      if(bestAtk >= 4){ botLastPlanTSpin = true; return ["hold"]; }
    }
  }
  // 1) 场上已经有能转进去的 T 槽：直接吃（T-Spin 的收益远高于普通消行）
  const tspin = BOT_HOLD_PLAN ? null : botFindTSpinPlan(state.board, state.cur);
  if(tspin) return tspin;
  // 2) 槽位已就绪但手里不是 T：用暂存把 T 换出来（下一块是 T 也算），别等它自己转
  if(!BOT_HOLD_PLAN && state.canHold && state.cur.type !== "T" &&
     (state.hold === "T" || (!state.hold && state.next && state.next[0] === "T"))){
    if(botFindTSpinPlan(state.board, { type:"T", rot:0, x:3, y:20 })) return ["hold"];
  }
  // 3) 目标轮廓规划器的井位打法：默认关闭 —— 实测它虽然能留住井，但两侧各自堆叠
  //    会不断攒出空洞，井永远等不到能消的那一行（见 USE_PROFILE_WELL 的说明）。
  if(USE_PROFILE_WELL){
    const well = botWellStep(state);
    if(well) return well;
  }
  // 4) 候选 + 两步评估。暂存判断要用它；深搜万一失败也直接复用这批候选。
  const cands = botCandidates(state.board, state.cur.type, nextType);
  if(!cands.length) return ["hard"];
  botLookaheadAdjust(cands, nextType, (state.next && state.next[1]) || null);   // 真正的下一块前瞻（根层，两层）
  cands.sort(function(a, b){ return b.sim.score - a.sim.score; });
  let best = cands[0];
  let bestTotal = best.sim.score;          // 没有下一块信息时，就用单步分比较暂存
  if(nextType){
    const top = cands.slice(0, 4);
    bestTotal = -1e9;
    const after2 = (state.next && state.next[1]) || null;
    for(const c of top){
      botSpawnProbe = after2;                    // 两步评估里看的是「再下一块」还出不出得来
      const nx = botBest(c.sim.grid, nextType, after2);
      botSpawnProbe = nextType;
      const total = c.sim.score + (nx ? 0.7 * nx.sim.score : -60);
      if(total > bestTotal){ bestTotal = total; best = c; }
    }
  }
  /* 暂存：和「直接落当前块」用同样的两步深度做对比。
     实测过两种「更聪明」的判法，都比这条差（6 组种子 × 200 块）：
       · 把它交给六步深搜（BOT_HOLD_DEEP）：Hold 掉到 16%，洞 +32%
       · 换出来的那块也取前 4 落点各算两步（对称比较）：Hold 掉到 15%，洞 +59%
     所以保留这条朴素的比较式：它对「换一下明显更好」的场景最敏感，也最不容易把地形换烂。 */
  if(state.canHold && !BOT_HOLD_PLAN){
    const heldType = state.hold || nextType || null;                 // 换出来以后手上是哪一块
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
        // 换出来那一块必须够得着这个落点，否则换了反而卡住（O 的生成位是第 5 列，别写死 3）
        const altReach = botReachSet(state.board,
          { type: heldType, rot: 0, x: heldType === "O" ? 4 : 3, y: BUF });
        // 换出来那块得够得着、而且落完（含垃圾抬升）还能出块，否则宁可不换
        if(altReach[alt.rot + "," + alt.x] && alt.sim.spawnRoom > 0 && altTotal > bestTotal + BOT_HOLD_EDGE) return ["hold"];
      }
    }
  }
  // 5) 三手全枚举（含所有换牌时机）；关掉才走六步束搜索
  if(BOT_HOLD_PLAN){
    const seq = botSequencePlan(state);
    if(seq){ if(botSeqUsedTS) botLastPlanTSpin = true; return seq; }
  }
  if(USE_DEEP_PLAN){
    const deep = botDeepPlan(state);
    if(deep) return deep;
  }
  // 走位：先一次性算出「这一块实际能到达哪些 (rot,x)」，再在里面按分数挑。
  // 高堆时方块常常在悬空下面的洞里生成，只能左右挪一两格 —— 先验证能到达，才不会出现
  // 「评估选了个好位置、实际被踢墙推着落到别处」或者「走不到就原地硬降把自己堵死」。
  const reach = botReachSet(state.board, state.cur);
  const rk = function(c){ return c.rot + "," + c.x; };
  const reachable = cands.filter(function(c){ return !!reach[rk(c)]; });
  // 挑选顺序：够得着且不会顶死 > 够得着（会顶死也比够不着强）
  const order = [];
  const bestOk = reach[rk(best)] && best.sim.spawnRoom > 0;
  if(bestOk) order.push(best);
  for(const c of reachable) if(c !== best && c.sim.spawnRoom > 0) order.push(c);
  if(reach[rk(best)] && !bestOk) order.push(best);   // 实在没有安全解才考虑会顶死的
  for(const c of reachable) if(c !== best && !(c.sim.spawnRoom > 0)) order.push(c);
  const pick = order[0];
  return pick ? reach[rk(pick)].path.concat(["hard"]) : ["hard"];
}
/* 一次性 BFS：当前这块从真实位置出发，用游戏里同一套 fits / 踢墙规则能到达哪些 (rot,x)，
   以及到达它们的最短动作序列。方块在洞里生成时，这份集合会只剩下一两列 —— 这正是关键信息。
   旋转只取踢墙表里「第一个放得下」的偏移（和 F.rotate 完全一致）。
   一次规划里同一个 (棋盘, 方块) 会被问 2~4 次（根层四条路径各问一次），
   而这个结果只读、没人改它 → 按「棋盘引用 + 方块姿势」缓存一份。
   单次 BFS 实测 ~314µs，缓存下来一块棋能省 0.5~1ms。 */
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
    if(!out[k]) out[k] = s;                        // BFS 先到先得 = 最短序列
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
          break;                                   // 游戏里也只取第一个放得下的踢墙偏移
        }
      }
    }
  }
  return out;
}

/* ---------- T-Spin：3 角判定 + 快速旋转入位搜索（只枚举「已经落地的 T 槽」再反推） ---------- */
function botCellFilled(board, r, c){
  if(r < 0 || r >= TOT || c < 0 || c >= COLS) return true; // 墙 / 地面算实心角
  return !!board[r][c];
}
function botTCorners(board, rot, x, y){
  const cr = y + 1, cc = x + 1;
  const corners = [[cr-1,cc-1],[cr-1,cc+1],[cr+1,cc-1],[cr+1,cc+1]];
  let filled = 0;
  for(const p of corners) if(botCellFilled(board, p[0], p[1])) filled++;
  let frontIdx;
  if(rot === 0) frontIdx = [0,1];
  else if(rot === 1) frontIdx = [1,3];
  else if(rot === 2) frontIdx = [2,3];
  else frontIdx = [0,2];
  const frontBoth = botCellFilled(board, corners[frontIdx[0]][0], corners[frontIdx[0]][1]) &&
                    botCellFilled(board, corners[frontIdx[1]][0], corners[frontIdx[1]][1]);
  return { filled: filled, frontBoth: frontBoth };
}
function botSimulateAt(board, rot, x, y){
  if(!botFitsBoard(board, "T", rot, x, y)) return null;
  const grid = board.map(function(row){ return row.slice(); });
  for(const p of occupied("T", rot, x, y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = "T";
  }
  let cleared = 0;
  const remain = [];
  for(let r=0;r<TOT;r++){
    let full = true;
    for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
    if(full) cleared++; else remain.push(grid[r]);
  }
  while(remain.length < TOT) remain.unshift(new Array(COLS).fill(0));
  // 和普通落点用同一套地形评估（withTSpot=false：这里若再去算 T 槽会递归）
  const st = botBoardScore(remain, cleared, false);
  const nB2B = cleared > 0 ? true : botLiveB2B;   // T-Spin 消行算「难消」，B2B 成立
  const nCombo = cleared > 0 ? Math.min(20, botLiveCombo + 1) : 0;
  return { b2b: nB2B, combo: nCombo, lines: cleared, grid: remain, score: st.score, holes: st.holes, holeDepth: st.cover, holeW: st.holeW };
}
/* 把「转到 preRot → 横移 → 软降到 preY → 最后一转 → 硬降」翻译成动作，并模拟验证 */
function botBuildTSpinPlan(board, cur, target){
  for(const dir of [1, -1]){
    const preRot = (target.rot - dir + 4) % 4;
    const table = kickTable("T")[String(preRot) + String(target.rot)] || [[0,0]];
    for(const k of table){
      const px = target.x - k[0], py = target.y - k[1];
      if(!botFitsBoard(board, "T", preRot, px, py)) continue;
      // 游戏里的旋转按踢墙表顺序取第一个可放下的位置，必须正好落在 target
      let landing = null;
      for(const kk of table){
        if(botFitsBoard(board, "T", target.rot, px + kk[0], py + kk[1])){ landing = [px + kk[0], py + kk[1]]; break; }
      }
      if(!landing || landing[0] !== target.x || landing[1] !== target.y) continue;
      // 从当前块出发：先转 preRot、横移、软降
      const plan = [];
      let rot = cur.rot, x = cur.x, y = cur.y, ok = true;
      let guard = 0;
      while(rot !== preRot && guard++ < 3){
        const d = (preRot - rot + 4) % 4;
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
      if(!ok) continue;
      const dx = px - x;
      for(let i=0;i<Math.abs(dx);i++){
        const nx = x + (dx > 0 ? 1 : -1);
        if(!botFitsBoard(board, "T", rot, nx, y)){ ok = false; break; }
        plan.push(dx > 0 ? "right" : "left"); x = nx;
      }
      if(!ok) continue;
      while(y < py){
        if(!botFitsBoard(board, "T", rot, x, y + 1)){ ok = false; break; }
        plan.push("soft"); y++;
      }
      if(!ok) continue;
      plan.push(dir === 1 ? "cw" : "ccw");
      plan.push("hard");
      return plan;
    }
  }
  return null;
}
/* 把一串联动作在 T 上模拟一遍，返回终点 {rot,x,y}；中途走不通返回 null。
   用来校验 botRouteToTSpin 生成的计划是否真的能到目标位 —— 之前不校验，
   会出现"算出的终点能消 2 行、但动作序列根本走不到那儿"（用户实测到的"转错"）。 */
function botPlanEnd(board, cur, plan){
  if(!cur || !plan || !plan.length) return null;
  let rot = cur.rot, x = cur.x, y = cur.y;
  for(let i=0;i<plan.length;i++){
    const a = plan[i];
    if(a === "cw" || a === "ccw"){
      const to = (a === "cw") ? (rot + 1) % 4 : (rot + 3) % 4;
      const table = kickTable("T")[String(rot) + String(to)] || [[0,0]];
      let ok = false;
      for(let t=0;t<table.length;t++){
        const k = table[t];
        if(botFitsBoard(board, "T", to, x + k[0], y + k[1])){ x += k[0]; y += k[1]; rot = to; ok = true; break; }
      }
      if(!ok) return null;
    } else if(a === "left" || a === "right"){
      const nx = x + (a === "right" ? 1 : -1);
      if(!botFitsBoard(board, "T", rot, nx, y)) return null;
      x = nx;
    } else if(a === "soft" || a === "down"){
      if(!botFitsBoard(board, "T", rot, x, y + 1)) return null;
      y++;
    } else if(a === "hard" || a === "drop"){
      while(botFitsBoard(board, "T", rot, x, y + 1)) y++;
    } else {
      return null;                                  /* hold 等动作不在模拟范围内 */
    }
  }
  return { rot: rot, x: x, y: y };
}
/* 给一个目标终点 (rot,x,y) **搜一条可行的动作序列**（BFS）。
   为什么需要它：botRouteToTSpin 那套贪心路线会算错（用户实测"转了但没打成 TSD"），
   而"路线算错"不等于"这个 T-Spin 不可行"——所以不能因为路线失败就丢掉候选。
   状态空间很小（4 朝向 × ~14 列 × 40 行），深度限 12，T 到手时才调用一次。 */
function botPlanRoute(board, cur, target){
  if(!cur || !target) return null;
  const key = function(r, x, y){ return r + "," + x + "," + y; };
  const seen = {};
  seen[key(cur.rot, cur.x, cur.y)] = 1;
  let q = [{ rot: cur.rot, x: cur.x, y: cur.y, path: [] }];
  for(let depth = 0; depth < 12 && q.length; depth++){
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
/* 从「预旋转姿态直接落到底」出发，再转到目标位——这正是实战里最常见的 T-Spin 进法 */
/* 枚举「转得进去的 T-Spin」候选：带 sim（落地结果）和 plan（走位），按分数排序。
   规划器会把它们当成普通落点的一种来比较，这样「换牌立刻打 T-Spin」和
   「先铺平、以后再消」是在同一把尺子上选，不用专门去搭 T 槽。 */
function botIsWellCol(c){
  return botWellCol >= 0 && c >= botWellCol && c < botWellCol + botWellW;
}
function botUsesWell(type, rot, x, y){
  if(botWellCol < 0) return false;
  for(const p of occupied(type, rot, x, y)) if(botIsWellCol(p[0])) return true;
  return false;
}
/* 「这真的是踢墙进入，而不是原地转」——用户指出的问题：
   没有屋檐的话 T 只是原地转，不算踢墙。
   两条硬条件：
     ① 最终位置必须**低于**该朝向的纯硬降位置（否则纯硬降就能到，等于没踢）；
     ② 上方（中心格的上一行）至少一侧有实块 = 屋檐；只有墙/地板算角不算屋檐。 */
function botTSpinIsKickIn(board, rot, x, y){
  if(!botFitsBoard(board, "T", rot, x, 0)) return false;
  let drop = 0;
  while(botFitsBoard(board, "T", rot, x, drop + 1)) drop++;
  if(y <= drop) return false;                       // 没被踢下去
  const cr = y + 1, cc = x + 1;
  const blockAt = function(r, c){
    return (c >= 0 && c < COLS && r >= 0 && r < TOT && board[r][c]) ? 1 : 0;
  };
  return (blockAt(cr - 1, cc - 1) + blockAt(cr - 1, cc + 1)) > 0;   // 必须有屋檐
}
/* T-Spin 的廉价必要条件：游戏自己的判据是「T 中心格的 4 个斜角里至少 3 个是实心」
   （见 detectSpin；墙 / 地板也算实心）。棋盘上没有任何空格满足这一条时，T-Spin
   一定不成立 —— 这一个扫描比整套 botTSpinOptions（4 个朝向 × 每个落点 × 踢墙表）
   便宜五十倍以上，是规划提速的主要来源。 */
function botHasTSpinPocket(board){
  const solid = function(r, c){
    if(c < 0 || c >= COLS || r >= TOT) return 1;    // 墙 / 地板算实心（和 cellState 一致）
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
        /* 关键：踢墙表里**每个**放得下的偏移都要试，不能取到第一个就 break。
           普通落点用 [0,0] 就够，但 T-Spin 恰恰要靠后面的偏移（索引 4 的经典下沉踢）
           才能塞进槽里 —— 以前 break 在第一个偏移上，所以 T-Spin 几乎永远找不到。 */
        for(let i=0;i<table.length;i++){
          const k = table[i];
          const fx = px + k[0], fy = py + k[1];
          if(!botFitsBoard(board, "T", rot, fx, fy)) continue;
          const cs = botTCorners(board, rot, fx, fy);
          if(cs.filled < 3) continue;
          const sim = botSimulateAt(board, rot, fx, fy);
          if(!sim) continue;
          /* 用户给的完整规则（按最终朝向分）：
               · 朝左 / 朝右（rot1/rot3）：原地转最多单消；要吃 2~3 行**必须**用 (±1,+2) 踢墙
               · 朝上 / 朝下（rot0/rot2）：原地转就可以 TSD（2 行）；3 行仍然必须踢
             之前只写了"原地转最多单消"，对朝上/朝下过严，会漏掉合法 TSD。 */
          const kicked = botTSpinIsKickIn(board, rot, fx, fy);
          const lr = (rot === 1 || rot === 3);
          if(!kicked){
            if(lr && sim.lines > 1) continue;
            if(!lr && sim.lines > 2) continue;
          }
          if(lr && sim.lines >= 2 && !(Math.abs(k[0]) === 1 && k[1] === 2)) continue;
          const mini = !cs.frontBoth && i !== 4;
          const atk = attackLines(sim.lines, { spin:true, mini:mini }, false, false);
          if(atk < 1) continue;                 // 至少要有攻击才值得绕
          // 转完以后（含垃圾抬升）下一块还出得来吗？出不来就直接放弃这个槽
          const lifted = botLiftWithGarbage(sim.grid, botGarbage);
          if(botSpawnRoom(lifted.board, botSpawnProbe) <= 0) continue;
          // 地形分用同一套评估（含深洞 / 起伏），攻击权重放低一档：
          // 这样「朝左还是朝右」两种单消 T-Spin 会按留下的地形来挑，而不是只看攻击数。
          let sc = sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0);
          if(lifted.dead) sc -= 200;
          if(botGarbage > 0) sc += botGarbage * 2;   // 有攻击在路上：先把攻击条吃掉更值
          /* 井列保护：单列井期间 T 不许碰井列（BOT_TS_WELL_OK=1 时 TSD/TST 例外） */
          if(botProtectWell && botWellW === 1 && !(BOT_TS_WELL_OK && atk >= 4) && botUsesWell("T", rot, fx, fy)) continue;
          cands.push({ preRot: preRot, px: px, py: py, dir: dir, rot: rot, x: fx, y: fy, ki: i, atk: atk,
            score: sc, sim: sim, mini: mini });
        }
      }
      /* ---- 两段旋转（第二段）----
         实战里的 TST / 深入槽的 TSD 常常是「先转一次拿到位置、再转一次进槽」：
         单段模型只枚举"自由落体停下的那个姿态转一次"，够不到这种路线
         （实测用户记录 #228 的 TST 就是两段：单段找不到，n=0）。
         这里从第一段的落点继续转一次，再按同样规则评估。代价：每个候选多 2×5 次 fits。 */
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
              const kb = tableB[ib];
              const bx = ax + kb[0], by = ay + kb[1];
              if(!botFitsBoard(board, "T", rotB, bx, by)) continue;
              const cs = botTCorners(board, rotB, bx, by);
              if(cs.filled < 3) continue;
              const sim = botSimulateAt(board, rotB, bx, by);
              if(!sim) continue;
              /* 两段旋转的落点同样按「最终朝向」分（见第一段注释） */
              const kickedB = botTSpinIsKickIn(board, rotB, bx, by);
              const lrB = (rotB === 1 || rotB === 3);
              if(!kickedB){
                if(lrB && sim.lines > 1) continue;
                if(!lrB && sim.lines > 2) continue;
              }
              /* 朝左 / 朝右的 TSD：**链上任何一段**用了 (±1,+2) 都算
                 —— 因为"先踢墙、再空转"也能做成（用户指出的情形；#228 的 TST 就是 two-step 的 ki=4）。 */
              if(lrB && sim.lines >= 2 &&
                 !((Math.abs(kb[0]) === 1 && kb[1] === 2) || (Math.abs(ka[0]) === 1 && ka[1] === 2))) continue;
              const mini = !cs.frontBoth && ib !== 4;
              const atk = attackLines(sim.lines, { spin:true, mini:mini }, false, false);
              if(atk < 1) continue;
              const lifted = botLiftWithGarbage(sim.grid, botGarbage);
              if(botSpawnRoom(lifted.board, botSpawnProbe) <= 0) continue;
              if(botProtectWell && botWellW === 1 && !(BOT_TS_WELL_OK && atk >= 4) && botUsesWell("T", rotB, bx, by)) continue;
              const sc = sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0) - 1;   // 多转一步，略降优先级
              cands.push({ preRot: preRot, px: px, py: py, dir: dir1, dir2: dir2, rot: rotB, x: bx, y: by,
                           ki: ib, atk: atk, score: sc, sim: sim, mini: mini, twoStep: true });
            }
          }
        }
      }
    }
  }
  /* 再来一类：直接落到槽里、最后原地「转一下再转回来」也算 T-Spin（末步仍是 rotate）。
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
      cands.push({ rot: rot, x: x, y: y, direct: true, atk: atk, mini: mini, sim: sim,
        score: sim.score + atk * 10 + (mini ? 0 : 8) + (atk >= 4 ? 10 : 0) });
    }
  }
  if(!cands.length) return cands;
  cands.sort(function(a,b){ return b.score - a.score; });
  for(let i=0;i<cands.length && i<8;i++){
    const c = cands[i];
    /* 先试贪心路线；对不上终点就用 BFS 重新搜一条（而不是丢掉这个候选，
       因为"路线算错"不等于"T-Spin 不可行"）。最后仍然校验终点。 */
    let plan = botRouteToTSpin(board, cur, c);
    let end = plan ? botPlanEnd(board, cur, plan) : null;
    const match = end && end.rot === c.rot && end.x === c.x && end.y === c.y;
    if(!match){
      plan = botPlanRoute(board, cur, c);
      end = plan ? botPlanEnd(board, cur, plan) : null;
    }
    if(!plan || !end || end.rot !== c.rot || end.x !== c.x || end.y !== c.y) continue;
    c.plan = plan;
  }
  return cands;
}
function botFindTSpinPlan(board, cur){
  for(const o of botTSpinOptions(board, cur)) if(o.plan) return o.plan;
  return null;
}
function botFindTSpinPlanAtLeast(board, cur, minAtk){
  for(const o of botTSpinOptions(board, cur)) if(o.plan && o.atk >= minAtk) return o.plan;
  return null;
}
/* 生成动作：先在生成高度转到 preRot，横移到 px，软降到 py，最后一转、硬降 */
function botRouteToTSpin(board, cur, c){
  const plan = [];
  if(c.direct){
    // 目标姿态是「直接落进去」：转好朝向、横移、软降到目标，再原地转一下转回来
    let rot = cur.rot, x = cur.x, y = cur.y, guard = 0;
    while(rot !== c.rot && guard++ < 3){
      const d = (c.rot - rot + 4) % 4;
      if(d === 2) return null;                       // 一步只转 90°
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
    // 回合制对战没有重力，必须用硬降锁块；原地硬降（位移 0）会保留 lastAction=rotate，
    // 所以 T-Spin 判定仍然成立（玩家侧 hardDrop 也是这个规则）。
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


/* ---------- 目标轮廓规划器 + 井位打法 ----------
   目标轮廓 = 每列「顶面应该停在哪一行」（绝对行号）。落点评分：
       Σ |落完后顶面 − 目标顶面|  + 空洞×3  + 比目标还高的额外加罚
   和原来那套贪心评估的根本区别：它对「堆太高」和「堆太低」同时扣分，
   所以能把形状压准，而不是一路上分。

   为什么必须换：想做 T-Spin / 四行消，BOT 需要有意识地留出一条 1 格宽的井。
   原来那套贪心评估只会一路平铺（每行都会补满、立刻消掉），永远留不出井；
   想把井留住，就必须「按目标轮廓摆」，所以先有这个规划器。
   打法：常驻一条 1 格宽的井（W 列），其余各列保持齐平；井深 ≥3 且手上有 I 时，
   竖着插进井里，一次消 4 行 = 4 点攻击（和 T-Spin Double 同档，但更容易做出来）。 */
/* 开关：目标轮廓规划器 + 井位打法。
   实测（无头 Chrome，多组固定随机序列，每档 750 块）：
     平铺打法（现在用的）  攻击 0.24/块、旋转消除 每 25 块一次、最高堆 17 行、0 死
     轮廓 + 井位打法       攻击 0.04/块、四行消 1~3 次/750 块、最高堆 19~22 行
   卡点很具体：
     1) 井列不能碰，左右就成了各自独立的 4 宽 / 5 宽小场地；
     2) 平地上放 S/Z 必然留下「上面有块、下面空一格」的洞（上下两行各占两格），
        洞一攒起来，井深够了也没有整行能消，I 竖插进去照样白插；
     3) 想让 I 真的收 4 行，需要「填满某 4 行」的多块序列搜索，而不是逐块贪心。
   所以默认关闭，代码留着当实验件（改成 true 就能试）。
   要做成，下一步应该是给「填满若干行」写一个位掩码 DFS 求解器（像完美清除那样）。 */
const USE_PROFILE_WELL = false;
const WELL_COL = 4;          // 井列
const WELL_MAX_H = 12;       // 堆到这么高就先放弃井、回归平铺保命
let botWell = null;          // { W }：井位打法是否启用

function botTopRowOf(board){
  for(let r=0;r<TOT;r++){
    for(let c=0;c<COLS;c++) if(board[r][c]) return r;
  }
  return TOT;
}
function botSurfaceRows(board){
  const out = [];
  for(let c=0;c<COLS;c++){
    let r = 0;
    while(r < TOT && !board[r][c]) r++;
    out.push(r);
  }
  return out;
}
function botHoleCount(board){
  let n = 0;
  for(let c=0;c<COLS;c++){
    let seen = false;
    for(let r=0;r<TOT;r++){
      if(board[r][c]) seen = true;
      else if(seen) n++;
    }
  }
  return n;
}
/* 井还干净吗：井列从顶到底没有「悬空块」（有洞就说明井废了） */
function botWellClean(board){
  let seen = false;
  for(let r=TOT-1;r>=0;r--){
    if(board[r][WELL_COL]) seen = true;
    else if(seen) return false;
  }
  return true;
}
function botWellOn(board){
  const top = botTopRowOf(board);
  if(top !== TOT && TOT - top >= WELL_MAX_H) return false;   // 太高先保命
  return botWellClean(board);
}
/* 目标轮廓：除井列外，各列都按「最高的那一列」对齐；井列不动 */
function botWellTarget(board){
  const surf = botSurfaceRows(board);
  let H = TOT;
  for(let c=0;c<COLS;c++) if(c !== WELL_COL && surf[c] < H) H = surf[c];
  const target = surf.slice();
  for(let c=0;c<COLS;c++) if(c !== WELL_COL) target[c] = H;
  return target;
}
function botWellCost(board, target){
  const surf = botSurfaceRows(board);
  let cost = botHoleCount(board) * 3;
  for(let c=0;c<COLS;c++){
    if(c === WELL_COL) continue;
    const d = surf[c] - target[c];
    cost += Math.abs(d);
    if(d < 0) cost += 1.5 * (-d);
  }
  return cost;
}
/* 井列以外的空洞数（井本身不算洞） */
function botHolesOut(board){
  let n = 0;
  for(let c=0;c<COLS;c++){
    if(c === WELL_COL) continue;
    let seen = false;
    for(let r=0;r<TOT;r++){
      if(board[r][c]) seen = true;
      else if(seen) n++;
    }
  }
  return n;
}
/* 按轮廓挑落点：只走可达落点、不碰井列、不许新增空洞、不许消行。
   「不许新增空洞」是这套打法的命门：井不能碰，左右两块小场地一旦攒出洞，
   井深够了也没有整行可消，I 插进去照样白插（实测就是这么崩的）。 */
function botWellPick(b, cur, target){
  const reach = botReachSet(b, cur);
  let best = null, bestCost = 1e9;
  const holes0 = botHolesOut(b);
  for(const k in reach){
    const st = reach[k];
    let y = st.y;
    while(botFitsBoard(b, cur.type, st.rot, st.x, y + 1)) y++;
    const cells = occupied(cur.type, st.rot, st.x, y);
    let bad = false;
    for(const p of cells) if(p[0] === WELL_COL){ bad = true; break; }
    if(bad) continue;
    const grid = b.map(function(row){ return row.slice(); });
    for(const p of cells){
      const c = p[0], r = p[1];
      if(r >= 0 && r < TOT && c >= 0 && c < COLS) grid[r][c] = cur.type;
    }
    let cleared = 0;
    for(let r=0;r<TOT;r++){
      let full = true;
      for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
      if(full) cleared++;
    }
    if(cleared) continue;
    if(botHolesOut(grid) > holes0) continue;        // 不许新增空洞
    const cost = botWellCost(grid, target);
    if(cost < bestCost){ bestCost = cost; best = { st: st, cost: cost }; }
  }
  return best;
}
/* I 竖插井里：井够深就直接收 4 行 */
function botWellICash(state){
  if(!state.cur || state.cur.type !== "I") return null;
  const b = state.board;
  const surf = botSurfaceRows(b);
  const depth = TOT - surf[WELL_COL];       // 井列从顶到「第一块」的空格数
  const reach = botReachSet(b, state.cur);
  for(const rot of [1, 3]){
    const x = rot === 1 ? WELL_COL - 2 : WELL_COL - 3;   // I 竖着时占 x+2 / x+1 列
    const st = reach[rot + "," + x];
    if(!st) continue;
    let y = st.y;
    while(botFitsBoard(b, "I", rot, x, y + 1)) y++;
    const grid = b.map(function(row){ return row.slice(); });
    let cleared = 0;
    for(const p of occupied("I", rot, x, y)){ if(p[1] >= 0 && p[1] < TOT) grid[p[1]][p[0]] = "I"; }
    for(let r=0;r<TOT;r++){
      let full = true;
      for(let c=0;c<COLS;c++) if(!grid[r][c]){ full = false; break; }
      if(full) cleared++;
    }
    if(cleared >= 3 || (depth >= 2 && cleared >= 2)) return st.path.concat(["hard"]);
  }
  return null;
}
/* 井位打法的一步；返回 null 表示这一步交给普通打法 */
function botWellStep(state){
  const b = state.board;
  if(!botWellOn(b)){ botWell = null; return null; }
  if(!botWell) botWell = { W: WELL_COL };
  const cash = botWellICash(state);
  if(cash) return cash;
  const target = botWellTarget(b);
  const pick = botWellPick(b, state.cur, target);
  if(!pick) return null;                    // 摆不出来就退回普通打法
  return pick.st.path.concat(["hard"]);
}
