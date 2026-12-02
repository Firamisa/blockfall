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
