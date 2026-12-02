
/* ============================================================================
   SECTION: AI-A「调优」—— 攻击权重倾斜（只给实验室左边用）
   ----------------------------------------------------------------------------
   上一版试过「建井 + I 四消」的宏观规划，实战有两个硬伤：
     1) 建井期必须不消行，AI-B 一攻击，井列不是被垃圾填死就是被防守落子填死；
     2) 自定义的 buildScore 为了补低列，会接受 T 倒放 / J、L 横架这种「白填三列、
        下面戳两个洞」的落点，开局几块就把地形堆坏（日志里第一块 T 就造了 2 个洞）。
   所以主路径改回成熟的地形评估，只做一件事：攻击项权重 +1.4。
   地形分（洞 / 堆高 / 覆盖 / 井位）完全不变，堆叠、消行、保命的手感和原来一致，
   只是更愿意为攻击留一点空间。
   下面的建井函数（pickWell / buildScore / fireI / TSD ...）保留作实验记录，
   plan() 已经不再调用它们。
   ========================================================================== */
window.LAB_A = (function(){
  "use strict";

  var EDGE = [0,9,1,8,2,7,3,6,4,5];
  var well = -1;
  var mode = "build";
  var S = { fire:0, tsd:0, hold:0, defend:0, fallback:0, maxBuildH:0 };
  var LOG = [];
  function note(o){ if(LOG.length < 120) LOG.push(o); }
  var AVOID = -1;   // >=0 时，旧评估器在枚举落点时禁止使用这一列（建井用）
  var TUNING = false;

  function atkTotal(q){ var t=0; for(var i=0;i<q.length;i++) t += q[i]; return t; }
  function cleanCol(board, c){
    var seen=false;
    for(var r=TOT-1;r>=0;r--){
      if(board[r][c]) seen=true;
      else if(seen) return false;
    }
    return true;
  }
  function heightsOf(board){
    var h=[];
    for(var c=0;c<COLS;c++){
      var r=0; while(r<TOT && !board[r][c]) r++;
      h.push(TOT-r);
    }
    return h;
  }
  function hasGarbage(board){
    for(var r=0;r<TOT;r++) for(var c=0;c<COLS;c++){
      var v=board[r][c];
      if(v === "G" || (v && v.t === "G")) return true;
    }
    return false;
  }
  function pickWell(board){
    /* 井列只看「表面高度」：哪一列最矮就用哪一列，靠边的优先。
       列里有洞也没关系 —— I 是从上面落下来的，井底就是这一列现在的表面。 */
    var h=heightsOf(board), best=-1;
    for(var i=0;i<EDGE.length;i++){
      var c=EDGE[i];
      if(best < 0 || h[c] < h[best]) best=c;
    }
    return best;
  }
  function needsDefense(board){
    /* 有攻击在身就先消行抵消：建井期吃垃圾会把井列填死，得不偿失。
       等队列清空、进入安全窗口，再继续铺井。 */
    if(atkTotal(playerAtk) > 0) return true;
    var h=heightsOf(board), maxH=0;
    for(var c=0;c<COLS;c++) if(h[c] > maxH) maxH=h[c];
    if(maxH >= 12) return true;
    if(botHoleState(board).holes > 6) return true;
    return false;
  }

  /* 把一块落到底；allowWell=false 时任何一格碰到井列都直接放弃 */
  function place(board, type, rot, x, allowWell){
    if(!botFitsBoard(board, type, rot, x, 0)) return null;
    var y=0;
    while(botFitsBoard(board, type, rot, x, y+1)) y++;
    var cells=occupied(type, rot, x, y);
    var i, p;
    for(i=0;i<cells.length;i++){
      p=cells[i];
      if(!allowWell && p[0] === well) return null;
    }
    var grid=[];
    for(var r=0;r<TOT;r++) grid.push(board[r].slice());
    for(i=0;i<cells.length;i++){
      p=cells[i];
      if(p[1] >= 0 && p[1] < TOT && p[0] >= 0 && p[0] < COLS) grid[p[1]][p[0]] = type;
    }
    var cleared=0, keep=[];
    for(r=0;r<TOT;r++){
      var full=true;
      for(var c=0;c<COLS;c++) if(!grid[r][c]){ full=false; break; }
      if(full) cleared++; else keep.push(grid[r]);
    }
    if(cleared){ while(keep.length<TOT) keep.unshift(new Array(COLS).fill(0)); }
    return { grid: keep, cleared: cleared, cells: cells, y: y };
  }
  function metrics(grid){
    var h=[], r, c;
    for(c=0;c<COLS;c++){
      r=0; while(r<TOT && !grid[r][c]) r++;
      h.push(TOT-r);
    }
    var holes=0, holePen=0;
    for(c=0;c<COLS;c++){
      var seen=false, above=0;
      for(r=0;r<TOT;r++){
        if(grid[r][c]){ seen=true; above++; }
        else if(seen){ holes++; holePen += 2 + above*above; }
      }
    }
    var maxH=0, minW=99;
    for(c=0;c<COLS;c++){
      if(h[c] > maxH) maxH=h[c];
      if(c !== well && h[c] < minW) minW=h[c];
    }
    return { h:h, holes:holes, holePen:holePen, maxH:maxH, minW:minW,
      depth:Math.min(4, minW - h[well]) };
  }

  /* 建井期评分：目标不是固定的 4 行，而是「除井列外顶面齐平」。
     以前用固定 target=4：一旦有列被堆到 5~8，另一些列还停在 1~2，
     分差会让 BOT 一直去补低谷，但补低谷又容易造洞，于是顶面越来越歪、井深永远到不了 4。
     改成以当前最高列为基准，所有列向它看齐；井深 = 最矮列 - 井底，到 4 就能开火。 */
  function buildScore(grid, nextType){
    var m=metrics(grid);
    var base=m.h[well];
    var H=0, c;
    for(c=0;c<COLS;c++) if(c !== well && m.h[c] > H) H=m.h[c];
    var depth=Math.min(4, m.minW - base);
    var sc = depth * 12;
    for(c=0;c<COLS;c++){
      if(c === well) continue;
      var gap=H - m.h[c];
      sc -= gap * gap * 4;                     // 顶面齐平：低得越多罚得越重，防止堆出「第二口井」
    }
    /* 洞是建井期的头号大忌：一个洞要花好几块才能挖开，绝不能为了少堆两行去换。
       老版本这里的惩罚太轻（2.0），T 倒着放、J/L 横着架一下就能白填三列，
       但会在下面戳出两个洞 —— 这就是「从开始就堆烂」的直接原因。 */
    sc -= m.holes * 30 + m.holePen * 60;
    sc -= Math.max(0, m.maxH - 10) * 8;
    if(nextType === "I") sc += depth * 4;
    return sc;
  }
  function candidates(board, type, nextType){
    var rots = type === "O" ? [0]
      : (type === "I" || type === "S" || type === "Z") ? [0,1]
      : [0,1,2,3];
    var out=[];
    for(var i=0;i<rots.length;i++){
      var rot=rots[i];
      for(var x=-2;x<COLS;x++){
        var p=place(board, type, rot, x, false);
        if(!p || p.cleared) continue;
        p.rot=rot; p.x=x; p.score=buildScore(p.grid, nextType);
        out.push(p);
      }
    }
    out.sort(function(a,b){ return b.score - a.score; });
    return out;
  }
  function lookahead(board, cur, nextType, afterNext){
    var cs=candidates(board, cur, nextType);
    if(!cs.length) return null;
    var top=cs.slice(0,8), best=null;
    for(var i=0;i<top.length;i++){
      var c=top[i], total=c.score;
      if(nextType){
        var cs2=candidates(c.grid, nextType, afterNext);
        total += cs2.length ? 0.65 * cs2[0].score : -60;
      }
      if(!best || total > best.total) best = { c:c, total:total };
    }
    return best ? best.c : null;
  }
  function reachPath(state, rot, x){
    if(!state.cur) return null;
    var reach=botReachSet(state.board, state.cur);
    var r=reach[rot + "," + x];
    return r ? r.path.concat(["hard"]) : null;
  }
  function fireI(state){
    var m=metrics(state.board);
    if(m.depth < 4) return null;
    /* I 竖起来有两个等价朝向：rot1 占 x+2 列，rot3 占 x+1 列 */
    var opts=[{ rot:1, x:well-2 }, { rot:3, x:well-1 }];
    for(var i=0;i<opts.length;i++){
      var o=opts[i];
      var p=place(state.board, "I", o.rot, o.x, true);
      if(!p || p.cleared < 4) continue;
      var path=reachPath(state, o.rot, o.x);
      if(path) return path;
    }
    return null;
  }
  function avoidsWell(o){
    var cells=occupied("T", o.rot, o.x, o.y);
    for(var i=0;i<cells.length;i++) if(cells[i][0] === well) return false;
    return true;
  }
  function tsdNow(state){
    if(!state.cur || state.cur.type !== "T") return null;
    var opts=botTSpinOptions(state.board, state.cur);
    for(var i=0;i<opts.length;i++){
      if(opts[i].plan && opts[i].atk >= 4 && avoidsWell(opts[i])) return opts[i].plan;
    }
    return null;
  }
  function tsdHold(state){
    if(!state.canHold || state.hold !== "T" || state.cur.type === "T") return null;
    var opts=botTSpinOptions(state.board, { type:"T", rot:0, x:3, y:BUF });
    for(var i=0;i<opts.length;i++){
      if(opts[i].plan && opts[i].atk >= 4 && avoidsWell(opts[i])) return ["hold"];
    }
    return null;
  }
  /* 保命时用旧评估器，但把攻击权重临时调高：同样要消行，优先挑四消 / T-Spin 的形 */
  function tactical(state){
    var g0=botGene, g={};
    for(var k in g0) g[k]=g0[k];
    g.atk=(g.atk || 0) + 0.6;
    g.tspin = 3;   // 留 T 槽：让 AI-A 也能主动做 T-Spin（B 保持默认 0）
    botGene=g;
    var p=null;
    try{ p=botPlanActions(state); }catch(e){ p=null; }
    botGene=g0;
    return p;
  }
  /* 铺井也交给旧评估器，只加一条硬约束：不许碰井列。
     旧评估器的地形分（洞 / 堆高 / 覆盖）比手写的 buildScore 稳得多，
     它会把其余 9 列铺得又平又干净；我们只负责「留一列空井」。 */
  function buildWithOld(state){
    var w0=BOT_WELL, p=null;
    AVOID=well; BOT_WELL=false;
    try{ p=botPlanActions(state); }catch(e){ p=null; }
    BOT_WELL=w0; AVOID=-1;
    return p;
  }

  function plan(state){
    if(!state || !state.cur) return null;
    var g0=botGene, g={};
    for(var k in g0) g[k]=g0[k];
    g.atk=(g.atk || 0) + 0.6;
    g.tspin = 3;   // 留 T 槽：让 AI-A 也能主动做 T-Spin（B 保持默认 0）
    botGene=g;
    var p=null;
    try{ p=botPlanActions(state); }catch(e){ p=null; }
    botGene=g0;
    mode="tuned";
    if(LOG.length < 6) note({ m:"tuned", t:state.cur.type });
    return p;
  }

  function reset(){
    well=-1; mode="tuned";
    S={ fire:0, tsd:0, hold:0, defend:0, fallback:0, maxBuildH:0 };
    LOG=[];
  }
  function stats(){
    return { mode:mode, atk:0.6, no1:0, well:-1,
      fire:S.fire, tsd:S.tsd, hold:S.hold, defend:S.defend, fallback:S.fallback, maxBuildH:S.maxBuildH };
  }
  /* ---------- 全局包装：建井期间禁止任何落点使用 AVOID 列 ---------- */
  var origSimA = botSimulate;
  botSimulate = function(){
    return origSimA.apply(null, arguments);
  };
  var origTSOA = botTSpinOptions;
  botTSpinOptions = function(board, cur){
    var opts=origTSOA(board, cur);
    if(AVOID < 0 || !opts || !opts.length) return opts;
    var out=[];
    for(var i=0;i<opts.length;i++){
      var o=opts[i];
      var cs=occupied("T", o.rot, o.x, o.y);
      var ok=true;
      for(var j=0;j<cs.length;j++) if(cs[j][0] === AVOID){ ok=false; break; }
      if(ok) out.push(o);
    }
    return out;
  };

  return { plan:plan, reset:reset, stats:stats, log:function(){ return LOG; } };
})();
