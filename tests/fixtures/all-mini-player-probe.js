(function(){
  var out = {};
  function emptyBoard(){
    var b = [];
    for(var r = 0; r < TOT; r++) b.push(new Array(COLS).fill(0));
    return b;
  }
  function blockers(cells){
    var b = emptyBoard();
    cells.forEach(function(p){ b[p[1]][p[0]] = { t: "G", id: 8000 + p[1] * 10 + p[0] }; });
    return b;
  }
  function spinAt(type, rot, x, y, blocks, action, kick){
    board = blockers(blocks);
    cur = { type: type, rot: rot, x: x, y: y, uid: 42 };
    lastAction = action || "rotate";
    lastKick = kick || 0;
    var s = detectSpin();
    return { spin: !!s.spin, mini: !!s.mini, kind: s.kind || "", piece: s.piece || "" };
  }
  try{
    var sw = document.getElementById("swAllMini");
    out.hasSwitch = !!sw;
    out.defaultAllMini = tune.allMini === false;
    out.switchOff = !!sw && !sw.classList.contains("on");

    /* 真实开关点击 → tune / class / localStorage 三处同步 */
    sw.click();
    out.clickOn = tune.allMini === true && sw.classList.contains("on");
    var savedOn = null;
    try{ savedOn = JSON.parse(localStorage.getItem("blockfall.tune.v1") || "null"); }catch(e){}
    out.savedOn = !!savedOn && savedOn.allMini === true;

    /* 玩家侧 detectSpin()：实际读取 tune.allMini，三角规则优先 */
    tune.allMini = true;
    out.tFull = spinAt("T", 0, 1, 30, [[1,30],[3,30],[1,32]]);
    out.tMini = spinAt("T", 0, 0, 38, [[2,38]]);
    out.tFallback = spinAt("T", 0, 0, 32, [[2,32],[0,34]]);
    out.iMini = spinAt("I", 0, 0, 32, [[0,32],[4,33],[0,34]]);
    out.oMini = spinAt("O", 0, 0, 32, [[2,32],[2,33],[0,31],[0,34]]);
    out.iNotRotate = spinAt("I", 0, 0, 32, [[0,32],[4,33],[0,34]], "fall");

    tune.allMini = false;
    out.offIBefore = out.iMini;
    out.iOff = spinAt("I", 0, 0, 32, [[0,32],[4,33],[0,34]]);
    out.oOff = spinAt("O", 0, 0, 32, [[2,32],[2,33],[0,31],[0,34]]);
    out.tFallbackOff = spinAt("T", 0, 0, 32, [[2,32],[0,34]]);
    out.tFullOff = spinAt("T", 0, 1, 30, [[1,30],[3,30],[1,32]]);
    out.tMiniOff = spinAt("T", 0, 0, 38, [[2,38]]);
    tune.allMini = true;

    /* 真实计分 / HUD 路径：Mini Spin Triple(L) → Spin 栏文字与 L 块色 */
    function normColor(hex){ var d = document.createElement("div"); d.style.color = hex; return d.style.color; }
    function clearCase(n, spin, rows){
      board = emptyBoard();
      board[0][0] = { t: "G", id: 1 };          // 避免触发 Perfect Clear
      lines = 0; score = 0; level = 1; combo = -1; b2b = false; b2bChain = 0; tspins = 0;
      tune.mode = "marathon"; tune.sound = false;
      lastClear = { spin: "", piece: "", lines: 0, b2b: 0, combo: 0 };
      clearInfoMs = 1e9;
      applyScore(n, spin, rows);
      var elSpin = document.getElementById("clrSpin");
      return {
        text: elSpin.textContent,
        color: elSpin.style.color,
        expectColor: normColor(COLOR[spin.piece] || ""),
        lastSpin: lastClear.spin,
        lastPiece: lastClear.piece,
        lines: lastClear.lines,
        scoreDelta: score,
        tspins: tspins
      };
    }
    cur = { type: "L", rot: 0, x: 4, y: 32, uid: 43 };
    out.clearL3 = clearCase(3, { spin: true, mini: true, kind: "mini-spin", piece: "L" }, [37,38,39]);
    cur = { type: "T", rot: 0, x: 4, y: 32, uid: 44 };
    out.clearT2 = clearCase(2, { spin: true, mini: true, kind: "mini-tspin", piece: "T" }, [38,39]);
    out.plainAfterSpin = clearCase(1, { spin: false, mini: false }, [39]);

    /* 第二次点击关闭 → 恢复原行为并存档 false */
    sw.click();
    out.clickOff = tune.allMini === false && !sw.classList.contains("on");
    var savedOff = null;
    try{ savedOff = JSON.parse(localStorage.getItem("blockfall.tune.v1") || "null"); }catch(e){}
    out.savedOff = !!savedOff && savedOff.allMini === false;

    out.tuneHasAllMini = Object.prototype.hasOwnProperty.call(tune, "allMini");
    out.ok = true;
    return JSON.stringify(out);
  }catch(e){
    out.ok = false;
    out.error = String((e && e.stack) || e);
    return JSON.stringify(out);
  }
})()
