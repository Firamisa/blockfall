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
