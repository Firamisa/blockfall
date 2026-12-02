/* ============================================================
   挖掘挑战 · 题目生成器（确定性：同 seed → 同地形 / 同垃圾行 / 同方块序列）
   ------------------------------------------------------------
   目标：清掉盘面上所有「洞」（同列中「空、且上方任意位置有实心格」的格子）。
   题目 = 10×20 可见区（引擎 40 行矩阵的底部 20 行）：
     · 底部 4~6 行垃圾（G），每行缺口列由 seed 独立随机（不保证同一列）；
     · 垃圾上方放 1~2 个小固定块（悬垂地形），让洞更真实；保证开局至少 1 个洞、不会一开局顶死；
     · 固定方块序列：seeded 7-bag 打乱，长度 50（玩家与 BOT 共用同一序列）。
   同一 seed 在任何页面 / BOT 得到完全相同的题面。
   ============================================================ */
(function(root){
  "use strict";
  var TOT = 40, COLS = 10, BUF = 20, SEQ_LEN = 50;

  /* 字符串 → 32 位 hash（FNV-1a）：字符串 seed 也能稳定生成同一题 */
  function strHash(str){
    var h = 2166136261 >>> 0;
    var s = String(str == null ? "" : str);
    for(var i=0;i<s.length;i++){
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }
  /* seed 输入：纯数字（含负号）按数值取 uint32；其它按字符串 hash。0 视作 1，避免固定序列退化 */
  function parseSeed(input){
    var s = String(input == null ? "" : input).trim();
    var h;
    if(/^-?\d+$/.test(s)) h = (parseInt(s, 10) >>> 0);
    else h = strHash(s);
    if(!h) h = 1;
    return h >>> 0;
  }
  /* mulberry32：小而稳定的确定性 PRNG */
  function mulberry32(a){
    a = a >>> 0;
    return function(){
      a = (a + 0x6D2B79F5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  function randInt(rng, n){ return Math.floor(rng() * n); }
  function shuffle(arr, rng){
    for(var i=arr.length-1;i>0;i--){ var j = randInt(rng, i+1); var t = arr[i]; arr[i] = arr[j]; arr[j] = t; }
    return arr;
  }
  function emptyBoard(){
    var bd = [];
    for(var r=0;r<TOT;r++) bd.push(new Array(COLS).fill(0));
    return bd;
  }
  /* 洞：同列中「空、且上方任意位置有实心格」的格子（与引擎 / hole-audit 同口径） */
  function holesOf(bd){
    var out = [];
    for(var c=0;c<COLS;c++){
      var seen = false;
      for(var r=0;r<TOT;r++){
        var v = bd[r] ? bd[r][c] : 0;
        if(v) seen = true;
        else if(seen) out.push({ r: r, c: c });
      }
    }
    return out;
  }
  function countHoles(bd){ return holesOf(bd).length; }
  function stackHeight(bd){
    for(var r=0;r<TOT;r++){ for(var c=0;c<COLS;c++) if(bd[r][c]) return TOT - r; }
    return 0;
  }
  /* 垃圾上方的小固定块（rot 0 的格子偏移；只用于悬垂地形，不参与 BOT 规划权重） */
  var MINI = {
    J: [[0,0],[1,0],[1,1],[1,2]],
    L: [[0,2],[1,0],[1,1],[1,2]],
    S: [[0,1],[0,2],[1,0],[1,1]],
    Z: [[0,0],[0,1],[1,1],[1,2]],
    T: [[0,1],[1,0],[1,1],[1,2]],
    I: [[0,0],[0,1],[0,2],[0,3]],
    O: [[0,0],[0,1],[1,0],[1,1]]
  };
  var MINI_LIST = ["J","L","S","Z","T","I","O"];
  function normCells(cells){
    var minR = 99, minC = 99;
    for(var i=0;i<cells.length;i++){ minR = Math.min(minR, cells[i][0]); minC = Math.min(minC, cells[i][1]); }
    var out = [];
    for(var j=0;j<cells.length;j++) out.push([cells[j][0] - minR, cells[j][1] - minC]);
    out.sort(function(a,b){ return (a[0]-b[0]) || (a[1]-b[1]); });
    return out;
  }
  function rotateCells(cells){
    var out = [];
    for(var i=0;i<cells.length;i++) out.push([cells[i][1], -cells[i][0]]);
    return normCells(out);
  }
  function rotationsOf(type){
    var out = [], seen = {}, cur = normCells(MINI[type]);
    for(var k=0;k<4;k++){
      var key = cur.map(function(x){ return x[0] + "," + x[1]; }).join(";");
      if(!seen[key]){ seen[key] = 1; out.push(cur); }
      cur = rotateCells(cur);
    }
    return out;
  }
  function boardBumpiness(bd){
    var hs = [], maxH = 0;
    for(var c=0;c<COLS;c++){
      var h = 0;
      for(var r=0;r<TOT;r++){ if(bd[r][c]){ h = TOT - r; break; } }
      hs.push(h); maxH = Math.max(maxH, h);
    }
    var diff = 0;
    for(var i=1;i<hs.length;i++) diff += Math.abs(hs[i] - hs[i-1]);
    return { bump: diff, maxH: maxH };
  }
  /* 生成地形时也要遵守真实规则：落块后满行立即消掉并让上面的行下落 */
  function clearFullRows(bd){
    var cleared = 0, guard = 0;
    while(guard++ < TOT){
      var full = [];
      for(var r=0;r<TOT;r++){
        var s = true;
        for(var c=0;c<COLS;c++) if(!bd[r][c]){ s = false; break; }
        if(s) full.push(r);
      }
      if(!full.length) break;
      var keep = [];
      for(var r2=0;r2<TOT;r2++){ if(full.indexOf(r2) < 0) keep.push(bd[r2]); }
      while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
      for(var r3=0;r3<TOT;r3++) bd[r3] = keep[r3];
      cleared += full.length;
    }
    return cleared;
  }

  /* 生成题面（确定性） */
  function generate(seedInput){
    var seed = parseSeed(seedInput);
    var rng = mulberry32((seed ^ 0x9E3779B9) >>> 0);
    var board = emptyBoard();
    var idSeq = 1;
    var garbageRows = 4 + randInt(rng, 3);          // 4~6 行
    var holeCols = [];
    for(var i=0;i<garbageRows;i++) holeCols.push(randInt(rng, COLS));
    /* 避免所有垃圾行恰好同一缺口列（那样通常一个洞都没有）：改掉其中一行的缺口列 */
    var same = true;
    for(var k=1;k<holeCols.length;k++) if(holeCols[k] !== holeCols[0]){ same = false; break; }
    if(same && holeCols.length > 1){
      var alt = (holeCols[0] + 1 + randInt(rng, COLS-1)) % COLS;
      holeCols[holeCols.length - 1] = alt;
    }
    for(var gi=0; gi<garbageRows; gi++){
      var r = TOT - 1 - gi, hc = holeCols[gi];
      for(var c=0;c<COLS;c++){
        if(c !== hc) board[r][c] = { t: "G", id: idSeq++ };
      }
    }
    /* 地形只由「垃圾行」组成：不再放任意悬垂装饰块。
       这样题目一定是真实对局里能出现的地形（垃圾行由攻击抬升产生），
       不会出现“只有失误才搭得出来”的悬空/奇怪塔。
       保证开局至少 1 个洞：若随机缺口恰好没有形成洞，就把最下面一行的缺口列改成
       与最上面垃圾行缺口不同的列 —— 最上面那行在那一列有实心格，于是底层缺口成为洞。 */
    var extras = [];
    var topGarbageRow = TOT - garbageRows;
    if(countHoles(board) === 0){
      var topHole = holeCols[garbageRows - 1];
      var altHole = (topHole + 1 + randInt(rng, COLS - 1)) % COLS;
      holeCols[0] = altHole;
      var bottomRow = TOT - 1;
      for(var bc=0; bc<COLS; bc++) board[bottomRow][bc] = (bc === altHole) ? 0 : { t: "G", id: idSeq++ };
    }
    /* 在垃圾上按真实“落块”方式放 1~2 个随机旋转的方块：
       - 每个旋转/列都从上方竖直下落，保证有支撑；
       - 只接受「底边每格都有支撑」（不悬挑）且不新增洞的落点；
       - 评分优先堆平（bumpiness），再压低高度。
       这样地形是正常落块能搭出来的，不会出现悬空/奇怪塔。 */
    var boardBeforeExtras = board.map(function(row){ return row.slice(); });
    var extraN = 1 + randInt(rng, 2);
    for(var e=0; e<extraN; e++){
      var etype = MINI_LIST[randInt(rng, MINI_LIST.length)];
      var rots = rotationsOf(etype);
      var best = null;
      var holesBefore = countHoles(board);
      for(var ri=0; ri<rots.length; ri++){
        var cells = rots[ri];
        var maxDc = 0;
        for(var q=0;q<cells.length;q++) maxDc = Math.max(maxDc, cells[q][1]);
        for(var x=0; x<=COLS-1-maxDc; x++){
          var canAt = function(yy){
            if(yy < 1) return false;
            for(var qq=0; qq<cells.length; qq++){
              var rr = yy + cells[qq][0], cc = x + cells[qq][1];
              if(rr < 0 || rr >= TOT || cc < 0 || cc >= COLS || board[rr][cc]) return false;
            }
            return true;
          };
          var y = topGarbageRow - 1;
          if(!canAt(y)) continue;
          while(canAt(y + 1)) y++;
          /* 底边支撑：每个“块内下方没有格子”的格，下面必须是地形/垃圾 */
          var flat = true;
          for(var s=0;s<cells.length;s++){
            var sr = y + cells[s][0], sc = x + cells[s][1];
            var hasBelowInPiece = false;
            for(var t=0;t<cells.length;t++){
              if(cells[t][1] === cells[s][1] && cells[t][0] === cells[s][0] + 1){ hasBelowInPiece = true; break; }
            }
            if(!hasBelowInPiece && (sr + 1 >= TOT || !board[sr + 1][sc])){ flat = false; break; }
          }
          if(!flat) continue;
          var tmp = board.map(function(row){ return row.slice(); });
          for(var p2=0;p2<cells.length;p2++) tmp[y + cells[p2][0]][x + cells[p2][1]] = { t: etype, id: 999999 };
          clearFullRows(tmp);
          var afterHoles = countHoles(tmp);
          if(afterHoles > holesBefore) continue;   // 不用装饰块新增洞
          /* 落块后如果填满行，真实规则会立刻消行并让上面下落；评分也按消行后的盘面算 */
          var bs = boardBumpiness(tmp);
          if(bs.maxH > 12) continue;               // 不会一开局顶死
          var score = bs.bump * 10 + bs.maxH * 3;
          if(!best || score < best.score) best = { rot: ri, cells: cells, x: x, y: y, score: score };
        }
      }
      if(!best) continue;
      var eid = idSeq++;
      for(var q5=0;q5<best.cells.length;q5++)
        board[best.y + best.cells[q5][0]][best.x + best.cells[q5][1]] = { t: etype, id: eid };
      clearFullRows(board);   // 真实落块规则：满行立刻消
      extras.push({ type: etype, rot: best.rot, x: best.x, y: best.y });
    }
    /* 装饰块可能把最后一个洞盖掉：退回纯垃圾地形，保证题面仍有洞 */
    if(countHoles(board) === 0){
      board = boardBeforeExtras.map(function(row){ return row.slice(); });
      extras = [];
    }
    /* 固定方块序列：seeded 7-bag，50 块 */
    var TYPES = ["I","J","L","O","S","T","Z"];
    var queue = [];
    while(queue.length < SEQ_LEN){
      var bag = shuffle(TYPES.slice(), rng);
      for(var b=0;b<bag.length && queue.length<SEQ_LEN;b++) queue.push(bag[b]);
    }
    var initialHoles = countHoles(board);
    return {
      seed: seed,
      gen: 4,
      seedInput: String(seedInput == null ? "" : seedInput).trim() || String(seed),
      board: board,
      queue: queue,
      garbageRows: garbageRows,
      holeCols: holeCols,
      extras: extras,
      /* 挖掘深度：原始场地上共有多少个洞需要被挖开（同一 seed 固定） */
      depth: initialHoles,
      holes: initialHoles,
      stackHeight: stackHeight(board)
    };
  }
  /* 题面签名（自检 / 分享对照用：只取地形 + 序列，转成纯字符串） */
  function boardText(bd){
    var out = [];
    for(var r=0;r<TOT;r++){
      var line = "";
      for(var c=0;c<COLS;c++){ var v = bd[r][c]; line += v ? (v.t === "G" ? "G" : "#") : "."; }
      out.push(line);
    }
    return out.join("\n");
  }
  function signature(p){
    return p.seed + "|" + p.garbageRows + "|" + p.holeCols.join(",") + "|" + p.queue.join("") + "|" + boardText(p.board);
  }

  root.DigPuzzle = {
    TOT: TOT, COLS: COLS, BUF: BUF, SEQ_LEN: SEQ_LEN,
    strHash: strHash, parseSeed: parseSeed, mulberry32: mulberry32,
    holesOf: holesOf, countHoles: countHoles, stackHeight: stackHeight,
    emptyBoard: emptyBoard, generate: generate, boardText: boardText, signature: signature
  };
})(typeof window !== "undefined" ? window : globalThis);
