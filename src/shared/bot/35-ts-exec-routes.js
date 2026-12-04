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


