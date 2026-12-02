/**
 * cc-core.js -- Cold Clear 接入「共享核心」（经典 script，无 import/export）
 * ============================================================================
 * 这个文件同时被两条路径使用：
 *   1) 浏览器：tools/gen-cc-wasm.mjs 把它和 _debug/cc/cc-browser.js 拼成
 *      src/shared/coldclear/cc-adapter.js（经典 <script>，构建时内联进单文件页面；
 *      玩家页与实验室页共用这一份）。
 *   2) Node：_debug/lab-sim.mjs --planner=cc / _debug/cc/cc-core-test.mjs 用
 *      `import()` 执行这个文件（只做副作用），再从 globalThis.CC_CORE 取函数。
 *
 * 它包含两件事：
 *   A. 一个最小 wasm C-ABI 运行器（createRunner）：从 Uint8Array 同步实例化
 *      coldclear.wasm，按 C API 每块重新 launch → request → poll，读回 CCMove。
 *      （等价 _debug/cc/coldclear.js 的 init()/newBot().planFor() 子集，但**不是 ESM**，
 *       所以能直接放进 file:// 的单文件页面；浏览器里由 cc-browser.js 用
 *       atob(window.__CC_WASM_B64) 得到字节后调用。）
 *   B. 状态/落点转换（buildCcInput / planToActions）：页面 state ↔ CC 输入/输出，
 *      含「CC 落点 → 页面 botReachSet 可达动作序列 + hard」的匹配与合法性校验。
 *
 * 坐标约定（两边都写清楚，避免翻错）：
 *   页面 engine.js：board[40][10]，row 0 = 顶（上面 20 行是缓冲），row 39 = 底；
 *                   cur.y 是矩阵行号（越大越靠下）；可见区 = row 20..39。
 *   Cold Clear：    field 40 行，y = 0 是**最底行**，y = 39 是顶；可见区 = y 0..19。
 *   映射：页面 row r ↔ CC y = 39 - r；CC 落点 (x, y) → 页面格 (c=x, r=39-y)。
 *   两者可见区完全对齐（页面 row20 = CC y19 = 可见顶行），spawn 行也一致。
 *
 * 许可证：Cold Clear 本体 MPL-2.0（wasm 里含其源码）；本文件是独立 JS 适配层。
 */
(function (root) {
  "use strict";

  var VERSION = "cc-core/2026-11-29";

  /* ------------------------------------------------------------------ 常量 */
  var TOT = 40, COLS = 10;               // 与页面 engine.js 的 TOT/COLS 一致
  var PIECE_INDEX = { I: 0, O: 1, T: 2, L: 3, J: 4, S: 5, Z: 6 };
  var PIECE_NAMES = ["I", "O", "T", "L", "J", "S", "Z"];

  /* repr(C) wasm32 结构体大小 / 偏移（与 _debug/cc/coldclear.js 一致，且由
     test-cc.mjs 的 ABI 自检验证过；这里只取接入需要的子集） */
  var SIZE = { options: 28, weights: 180, move: 152, placement: 32, board: 400, u32: 4 };
  var PLAN_CAPACITY = 64;
  var MAX_QUEUE = 64;          // 与 coldclear.js 的缓冲布局保持一致（每块只真传 6 块）
  var OFF_OPT = {
    mode: 0, spawnRule: 4, pcloop: 8, minNodes: 12, maxNodes: 16,
    threads: 20, useHold: 24, speculate: 25,
  };
  var OFF_MOVE = {
    hold: 0, expectedX: 1, expectedY: 5, movementCount: 9, movements: 12,
    nodes: 140, depth: 144, originalRank: 148,
  };
  var OFF_PLACEMENT = { piece: 0, tspin: 4, expectedX: 8, expectedY: 12, clearedLines: 16 };

  var REQUIRED_EXPORTS = [
    "memory", "cc_alloc", "cc_free", "cc_default_options", "cc_default_weights",
    "cc_launch_with_board_async", "cc_destroy_async",
    "cc_request_next_move", "cc_poll_next_move",
  ];

  function now() {
    if (typeof performance !== "undefined" && performance.now) return performance.now();
    return Date.now();
  }

  /* ------------------------------------------------------------ 字节/格子工具 */
  function toBytes(source) {
    if (!source) throw new Error("createRunner(source): 需要 wasm 字节");
    if (source instanceof ArrayBuffer) return new Uint8Array(source);
    if (typeof ArrayBuffer !== "undefined" && ArrayBuffer.isView && ArrayBuffer.isView(source)) {
      return new Uint8Array(source.buffer, source.byteOffset, source.byteLength);
    }
    throw new Error("createRunner(source): 不支持的类型 " + Object.prototype.toString.call(source) + "（先解 base64 成 Uint8Array）");
  }

  function pieceIndex(p) {
    if (p === null || p === undefined) return -1;
    if (typeof p === "number") return (p >= 0 && p <= 6) ? p : -1;
    var i = PIECE_INDEX[String(p).trim().toUpperCase()];
    return (i === undefined) ? -1 : i;
  }
  function pieceName(i) { return (i >= 0 && i < 7) ? PIECE_NAMES[i] : null; }

  /* 页面 board（row0=顶）→ CC 的 400 字节 field（y=0=底）。占用 = 非 null（含 "G"）。
     opts.ccShift（实验开关）：标准映射是页面行 r ↔ CC y = 39-r；非 0 时改为
       CC y = 39-r+shift  ⇔  页面行 r = 39-y+shift
     用途：页面 BOT 场地生成位被占时会向上抬（cur.y=19/18），而 CC 的
     SpawnRule::Row19Or20 只认「生成行 y=19 / y=20」。取 shift = cur.y-20 可以让
     CC 的生成行与页面实际生成行对齐（内容整体在 CC 坐标里下移 k 行，CC 顶部多出
     k 行空行，页面底部 k 行落到 CC 字段外 = 裁掉）。落点反向映射必须用同一个
     shift（见 planToActions），否则会把块放到错误位置。shift=0 = 原有行为。 */
  function boardToCcField(board, opts) {
    var shift = (opts && opts.ccShift) ? (opts.ccShift | 0) : 0;
    var out = new Uint8Array(SIZE.board);
    if (!board) return out;
    for (var y = 0; y < 40; y++) {
      var r = 39 - y + shift;          // CC y → 页面行
      if (r < 0 || r > 39) continue;   // 底部裁掉 / 顶部补空
      var row = board[r];
      if (!row) continue;
      for (var x = 0; x < 10; x++) out[y * 10 + x] = row[x] ? 1 : 0;
    }
    return out;
  }

  /* 页面 board 签名（400 字符）：判断「规划期间场地变没变」。
     state.board 每次都是新数组，所以用内容签名，不能比引用。 */
  function boardSig(board) {
    if (!board) return "";
    var s = "";
    for (var r = 0; r < 40; r++) {
      var row = board[r];
      if (!row) { s += ".........."; continue; }
      for (var c = 0; c < 10; c++) s += row[c] ? (row[c].t || "#") : ".";
    }
    return s;
  }

  /* 页面 state → CC 输入。返回 null 表示这块不该问 CC（无 cur）。
     opts.ccShift 见 boardToCcField（spawn 补偿实验，默认 0 = 原有行为）。 */
  function buildCcInput(state, opts) {
    if (!state || !state.cur) return null;
    var cur = state.cur;
    var shift = (opts && opts.ccShift) ? (opts.ccShift | 0) : 0;
    var next = [cur.type];
    if (state.next && state.next.length) {
      for (var i = 0; i < state.next.length && next.length < MAX_QUEUE; i++) {
        if (state.next[i]) next.push(state.next[i]);
      }
    }
    var combo = (state.combo | 0);
    if (combo < 0) combo = 0;                 // 页面 -1 基 → CC 0 基（无连击 = 0）
    var add = Math.max(0, state.garbage | 0); // 待受垃圾行数（CC 用来做顶死安全判断）
    return {
      field: boardToCcField(state.board, { ccShift: shift }),
      hold: (state.hold === undefined || state.hold === null) ? null : state.hold,
      next: next,
      b2b: !!state.b2b,
      combo: combo,
      incoming: add,
      /* 页面刚换过牌（canHold=false）时不能再用 hold，交给 CC 的 use_hold 开关 */
      useHold: state.canHold !== false,
      ccShift: shift,
    };
  }

  /* ------------------------------------------------------- 块几何 / 硬降落点
     cc-core 自己不依赖页面全局：只在 planToActions 里用 env.botCells（= 页面的
     BOT_CELLS：类型/旋转 → 4 个 [dc,dr] 偏移，与 occupied() 同源）。 */
  function cellsAt(botCells, type, rot, x, y) {
    var offs = botCells[type] && botCells[type][rot];
    if (!offs) return null;
    var out = [];
    for (var i = 0; i < offs.length; i++) out.push([x + offs[i][0], y + offs[i][1]]);
    return out;
  }
  function fitsOn(board, botCells, type, rot, x, y) {
    var cells = cellsAt(botCells, type, rot, x, y);
    if (!cells) return false;
    for (var i = 0; i < cells.length; i++) {
      var c = cells[i][0], r = cells[i][1];
      if (c < 0 || c >= COLS || r >= TOT) return false;
      if (r >= 0 && board[r][c]) return false;
    }
    return true;
  }
  /* 从 y0 处继续硬降到的最终 y（不是从顶上算！必须保留 BFS 走到洞里的能力） */
  function fallYFrom(board, botCells, type, rot, x, y0) {
    var y = y0;
    for (var guard = 0; guard < 60; guard++) {
      if (!fitsOn(board, botCells, type, rot, x, y + 1)) return y;
      y++;
    }
    return y;
  }

  /* 影子推演：把页面动作作用到 (rot,x,y) 上；返回新的位置，失败返回 null。
     - left/right/soft：同页面 tryMove（fits 才生效）
     - cw/ccw：同页面 tryRotate（kick 表第一个放得下的偏移）→ 需要 env.kickTable（页面全局）
     - hard：落到 fallYFrom；hold 不支持（缓存里不会出现）
     用途：浏览器适配器在一拍一拍返回缓存动作时，用它核对「上一步真的按计划执行了」，
     防止被挡/被抬行后还傻傻把旧计划走完。 */
  function shadowApply(board, botCells, type, shadow, act, env) {
    if (!shadow) return null;
    var rot = shadow.rot, x = shadow.x, y = shadow.y;
    if (act === "left" || act === "right") {
      var nx = x + (act === "left" ? -1 : 1);
      return fitsOn(board, botCells, type, rot, nx, y) ? { rot: rot, x: nx, y: y } : null;
    }
    if (act === "soft") {
      return fitsOn(board, botCells, type, rot, x, y + 1) ? { rot: rot, x: x, y: y + 1 } : null;
    }
    if (act === "cw" || act === "ccw") {
      if (type === "O") return { rot: 0, x: x, y: y };
      var dir = act === "cw" ? 1 : -1;
      var to = (rot + dir + 4) % 4;
      var table = null;
      try { table = env && env.kickTable ? env.kickTable(type) : null; } catch (e) { table = null; }
      var kicks = (table && table[String(rot) + String(to)]) || [[0, 0]];
      for (var i = 0; i < kicks.length; i++) {
        var k = kicks[i];
        if (fitsOn(board, botCells, type, to, x + k[0], y + k[1])) return { rot: to, x: x + k[0], y: y + k[1] };
      }
      return null;
    }
    if (act === "hard") {
      return { rot: rot, x: x, y: fallYFrom(board, botCells, type, rot, x, y) };
    }
    return null;
  }

  /* 扩展 BFS：页面 botReachSet 的动作路径上限是 14 步（规划器自己的需要），
     但「先把块挪到井口再一路 soft 到底」这种落法要 15~25 步。CC 的落点如果
     属于这一类（典型：T-Spin 转进 1 格宽的槽），第一阶段会匹配不上；这里用
     同一套规则（left/right/soft/cw/ccw + 踢墙表取第一个放得下）做一次完整 BFS，
     路径上限放宽到 maxPath（默认 60），一旦匹配就返回最短动作序列 + hard。
     状态空间最多 4*10*40=1600 个，实测 <1ms，只有失配时才跑。 */
  function bfsFindActions(board, cur, target, env, opts) {
    if (!cur || !env || !env.botCells) return null;
    opts = opts || {};
    var maxPath = opts.maxPath === undefined ? 60 : opts.maxPath;
    var maxStates = opts.maxStates === undefined ? 20000 : opts.maxStates;
    var bc = env.botCells, type = cur.type;
    var fits = function (rot, x, y) { return fitsOn(board, bc, type, rot, x, y); };
    var key = function (rot, x, y) { return rot + "," + x + "," + y; };
    var start = key(cur.rot, cur.x, cur.y);
    var seen = {}; seen[start] = 1;
    var q = [{ rot: cur.rot, x: cur.x, y: cur.y, path: [] }];
    var head = 0, guard = 0;
    while (head < q.length && guard++ < maxStates) {
      var s = q[head++];
      /* 先试「从这里直接硬降」 */
      var dy = fallYFrom(board, bc, type, s.rot, s.x, s.y);
      var cells = cellsAt(bc, type, s.rot, s.x, dy);
      if (cells && cells.length === 4) {
        var hit = true, seenCell = {};
        for (var i = 0; i < 4; i++) {
          var kk = cells[i][0] + "," + cells[i][1];
          if (!target[kk] || seenCell[kk]) { hit = false; break; }
          seenCell[kk] = 1;
        }
        if (hit) {
          var acts = s.path.slice(); acts.push("hard");
          return { actions: acts, matched: { rot: s.rot, x: s.x, y: dy }, pathLen: s.path.length };
        }
      }
      if (s.path.length >= maxPath) continue;
      var push = function (rot, x, y, act) {
        var k = key(rot, x, y);
        if (seen[k]) return;
        seen[k] = 1;
        q.push({ rot: rot, x: x, y: y, path: s.path.concat([act]) });
      };
      if (fits(s.rot, s.x - 1, s.y)) push(s.rot, s.x - 1, s.y, "left");
      if (fits(s.rot, s.x + 1, s.y)) push(s.rot, s.x + 1, s.y, "right");
      if (fits(s.rot, s.x, s.y + 1)) push(s.rot, s.x, s.y + 1, "soft");
      var kt = env.kickTable ? env.kickTable(type) : null;
      for (var d = 0; d < 2; d++) {
        var dir = d === 0 ? 1 : -1;
        var to = (s.rot + dir + 4) % 4;
        var kicks = (kt && kt[String(s.rot) + String(to)]) || [[0, 0]];
        for (var ki = 0; ki < kicks.length; ki++) {
          var k2 = kicks[ki];
          if (fits(to, s.x + k2[0], s.y + k2[1])) { push(to, s.x + k2[0], s.y + k2[1], dir === 1 ? "cw" : "ccw"); break; }
        }
      }
    }
    return null;
  }

  /* ---------------------------------------------------- CC plan → 页面动作序列
     CC plan：{ hold:bool, piece:0..6, cells:[[x,y]×4]（y=0 底）, nodes, ... }
     返回：{ ok:true, hold:true, actions:["hold"] }
       或 { ok:true, hold:false, actions:[...path, "hard"], matched:{rot,x,y} }
       或 { ok:false, reason }
     动作来源：页面全局 botReachSet(state.board, state.cur) 枚举可达 (rot,x) 及其
     最短路径（left/right/soft/cw/ccw）；再用 BOT_CELLS 从该状态继续硬降，验证最终
     4 格与 CC 落点完全一致。匹配不上就是 SRS+ / 标准 SRS 差异等情况 → 回退。
     opts.ccShift：与 buildCcInput 的补偿平移一致，落到页面时要反向移回去；
     缺省 0 = 原有行为。 */
  function planToActions(plan, state, env, opts) {
    if (!plan) return { ok: false, reason: "no-plan" };
    if (plan.bad) return { ok: false, reason: plan.reason || "bad-plan" };
    if (plan.hold) return { ok: true, hold: true, actions: ["hold"] };
    var cur = state && state.cur;
    if (!cur) return { ok: false, reason: "no-cur" };
    if (!env || !env.reachSet || !env.botCells) return { ok: false, reason: "no-env" };
    var shift = (opts && opts.ccShift) ? (opts.ccShift | 0) : 0;
    var type = cur.type;
    if (plan.piece !== undefined && plan.piece >= 0 && pieceName(plan.piece) && pieceName(plan.piece) !== type) {
      return { ok: false, reason: "piece-mismatch(" + pieceName(plan.piece) + "!=" + type + ")" };
    }
    var target = {}, nT = 0, i, cells = plan.cells || [];
    for (i = 0; i < cells.length; i++) {
      var cc = cells[i][0] | 0, cy = cells[i][1] | 0;
      if (cc < 0 || cc >= COLS || cy < 0 || cy >= TOT) return { ok: false, reason: "cc-cell-oob" };
      var pr = TOT - 1 - cy + shift;          // CC 落点 y → 页面行（补偿时反向平移）
      if (pr < 0 || pr >= TOT) return { ok: false, reason: "cc-cell-shift-oob" };
      var k = cc + "," + pr;
      if (!target[k]) { target[k] = 1; nT++; }
    }
    if (nT !== 4) return { ok: false, reason: "cc-cells(" + nT + ")" };

    var reach;
    try { reach = env.reachSet(state.board, cur); } catch (e) { return { ok: false, reason: "reach-throw:" + e }; }
    if (!reach) return { ok: false, reason: "no-reach" };

    var best = null, bestLen = 1e9, bestSoft = 1e9;
    for (var key in reach) {
      var st = reach[key];
      if (!st) continue;
      var rot = st.rot | 0, x = st.x | 0;
      var y0 = (st.y === undefined || st.y === null) ? 0 : (st.y | 0);
      /* BFS 的 y 可能已经在洞里（低于从顶部算的落点）→ 必须从 y0 继续硬降 */
      var dropY = fallYFrom(state.board, env.botCells, type, rot, x, y0);
      var absCells = cellsAt(env.botCells, type, rot, x, dropY);
      if (!absCells || absCells.length !== 4) continue;
      var seen = {}, match = true;
      for (i = 0; i < 4; i++) {
        var kk = absCells[i][0] + "," + absCells[i][1];
        if (!target[kk] || seen[kk]) { match = false; break; }
        seen[kk] = 1;
      }
      if (!match) continue;
      var path = st.path || [];
      var softN = 0;
      for (i = 0; i < path.length; i++) if (path[i] === "soft") softN++;
      if (path.length < bestLen || (path.length === bestLen && softN < bestSoft)) {
        best = { rot: rot, x: x, y: dropY, path: path };
        bestLen = path.length; bestSoft = softN;
      }
    }
    if (!best) {
      /* 第一阶段失配：用放宽路径上限的完整 BFS 再找一次（T-Spin 进窄槽等） */
      var ext = bfsFindActions(state.board, cur, target, env, env && env.bfsOpts);
      if (ext) {
        return { ok: true, hold: false, actions: ext.actions, matched: ext.matched, targetCells: nT, via: "bfs" };
      }
      return { ok: false, reason: "no-reachable-match" };
    }
    var actions = best.path.slice();
    actions.push("hard");
    return { ok: true, hold: false, actions: actions, matched: { rot: best.rot, x: best.x, y: best.y }, targetCells: nT };
  }

  /* ======================================================================
     B. 最小 wasm C-ABI 运行器（浏览器用；Node 对拍用）
     ====================================================================== */
  function Runner(instance, settings) {
    settings = settings || {};
    this.instance = instance;
    this.exports = instance.exports;
    var e = this.exports;
    for (var i = 0; i < REQUIRED_EXPORTS.length; i++) {
      var name = REQUIRED_EXPORTS[i];
      if (name === "memory") {
        if (!(e.memory instanceof WebAssembly.Memory)) throw new Error("coldclear.wasm: 缺少 memory 导出");
      } else if (typeof e[name] !== "function") {
        throw new Error("coldclear.wasm: 缺少 C API 导出 " + name);
      }
    }
    this.settings = {
      minNodes: (settings.minNodes === undefined || settings.minNodes === null) ? 2000 : (settings.minNodes >>> 0),
      maxNodes: (settings.maxNodes === undefined || settings.maxNodes === null) ? 4000000 : (settings.maxNodes >>> 0),
      mode: (settings.mode === undefined) ? 0 : (settings.mode >>> 0),        // 0 = 0G
      spawnRule: (settings.spawnRule === undefined) ? 0 : (settings.spawnRule >>> 0), // 0 = Row19Or20
    };
    if (!(this.settings.minNodes < this.settings.maxNodes)) this.settings.minNodes = 2000;
    /* 持久缓冲（与 coldclear.js 同款布局；destroy() 时释放） */
    this.optPtr = e.cc_alloc(SIZE.options);
    this.weightsPtr = e.cc_alloc(SIZE.weights);
    this.boardPtr = e.cc_alloc(SIZE.board);
    this.piecesPtr = e.cc_alloc(SIZE.u32 * MAX_QUEUE);
    this.holdPtr = e.cc_alloc(SIZE.u32);
    this.movePtr = e.cc_alloc(SIZE.move);
    this.planPtr = e.cc_alloc(SIZE.placement * PLAN_CAPACITY);
    this.planLenPtr = e.cc_alloc(SIZE.u32);
    e.cc_default_weights(this.weightsPtr);
    this.bot = 0;
    this.destroyed = false;
    this.planCount = 0;
    this.msTotal = 0;
    this.msMax = 0;
  }
  Runner.prototype.dv = function () { return new DataView(this.exports.memory.buffer); };
  Runner.prototype.u8 = function () { return new Uint8Array(this.exports.memory.buffer); };

  Runner.prototype._writeOptions = function (useHold) {
    var e = this.exports, p = this.optPtr;
    e.cc_default_options(p);
    var dv = this.dv();
    dv.setInt32(p + OFF_OPT.mode, this.settings.mode | 0, true);
    dv.setInt32(p + OFF_OPT.spawnRule, this.settings.spawnRule | 0, true);
    dv.setInt32(p + OFF_OPT.pcloop, 0, true);
    dv.setUint32(p + OFF_OPT.minNodes, this.settings.minNodes >>> 0, true);
    dv.setUint32(p + OFF_OPT.maxNodes, this.settings.maxNodes >>> 0, true);
    dv.setUint32(p + OFF_OPT.threads, 1, true);
    dv.setUint8(p + OFF_OPT.useHold, useHold ? 1 : 0);
    dv.setUint8(p + OFF_OPT.speculate, 1);
  };

  Runner.prototype._destroyBot = function () {
    if (this.bot) {
      try { this.exports.cc_destroy_async(this.bot); } catch (e) { /* ignore */ }
      this.bot = 0;
    }
  };

  /**
   * 规划一块（纯 wasm 搜索，不做页面动作转换）。
   * @param {object} input  buildCcInput(state) 的返回值
   * @returns {{ok:true, plan:object, ms:number}|{ok:false, reason:string, ms:number}}
   */
  Runner.prototype.planRaw = function (input) {
    if (this.destroyed) return { ok: false, reason: "destroyed", ms: 0 };
    if (!input) return { ok: false, reason: "no-input", ms: 0 };
    var e = this.exports, t0 = now();
    try {
      this._destroyBot();
      this._writeOptions(!!input.useHold);
      var dv = this.dv();
      this.u8().set(input.field, this.boardPtr);
      var queue = input.next || [];
      if (queue.length > MAX_QUEUE) queue = queue.slice(0, MAX_QUEUE);
      var count = 0;
      for (var i = 0; i < queue.length; i++) {
        var idx = pieceIndex(queue[i]);
        if (idx < 0) continue;
        dv.setInt32(this.piecesPtr + count * SIZE.u32, idx, true);
        count++;
      }
      if (count === 0) return { ok: false, reason: "empty-queue", ms: now() - t0 };
      var holdIdx = pieceIndex(input.hold);
      var holdPtr = 0;
      if (holdIdx >= 0) { dv.setInt32(this.holdPtr, holdIdx, true); holdPtr = this.holdPtr; }
      var bot = e.cc_launch_with_board_async(
        this.optPtr, this.weightsPtr, 0, this.boardPtr, 0, holdPtr,
        input.b2b ? 1 : 0, (input.combo | 0) >>> 0, this.piecesPtr, count
      );
      if (!bot) return { ok: false, reason: "launch-null", ms: now() - t0 };
      this.bot = bot;
      e.cc_request_next_move(bot, (input.incoming | 0) >>> 0);
      dv = this.dv();
      dv.setUint32(this.planLenPtr, PLAN_CAPACITY, true);
      var status = e.cc_poll_next_move(bot, this.movePtr, this.planPtr, this.planLenPtr);
      var ms = now() - t0;
      if (status !== 0) {
        this._destroyBot();
        return { ok: false, reason: status === 1 ? "waiting" : "dead", ms: ms };
      }
      dv = this.dv();
      var mv = this.movePtr;
      var hold = dv.getUint8(mv + OFF_MOVE.hold) !== 0;
      var cells = [];
      for (var k = 0; k < 4; k++) {
        cells.push([dv.getUint8(mv + OFF_MOVE.expectedX + k), dv.getUint8(mv + OFF_MOVE.expectedY + k)]);
      }
      var nodes = dv.getUint32(mv + OFF_MOVE.nodes, true);
      var depth = dv.getUint32(mv + OFF_MOVE.depth, true);
      var planLen = Math.min(dv.getUint32(this.planLenPtr, true), PLAN_CAPACITY);
      var piece = -1;
      if (planLen > 0) piece = dv.getInt32(this.planPtr + OFF_PLACEMENT.piece, true);
      this._destroyBot();          // poll 已经把这一手在 CC 内部走掉了；每块重新 launch
      this.planCount++;
      this.msTotal += ms;
      if (ms > this.msMax) this.msMax = ms;
      return {
        ok: true, ms: ms,
        plan: { hold: hold, piece: piece, cells: cells, nodes: nodes, depth: depth, planLen: planLen },
      };
    } catch (err) {
      this._destroyBot();
      return { ok: false, reason: "exception:" + (err && err.message ? err.message : err), ms: now() - t0 };
    }
  };

  /**
   * 完整一步：input → wasm 搜索 → plan → 页面动作序列。
   * env = { reachSet(board,cur), botCells, kickTable? }
   * opts = { ccShift?:number }（spawn 补偿实验；0/缺省 = 原有行为）
   */
  Runner.prototype.plan = function (state, env, opts) {
    var o = opts || {};
    var input = buildCcInput(state, o);
    if (!input) return { ok: false, hold: false, reason: "no-cur", ms: 0 };
    var raw = this.planRaw(input);
    if (!raw.ok) return { ok: false, hold: false, reason: raw.reason, ms: raw.ms };
    var conv = planToActions(raw.plan, state, env, o);
    conv.ms = raw.ms;
    conv.ccShift = o.ccShift | 0;
    conv.ccPlan = raw.plan;
    conv.input = input;
    return conv;
  };

  Runner.prototype.setStrength = function (minNodes) {
    var n = minNodes >>> 0;
    if (!(n < this.settings.maxNodes)) n = 2000;
    this.settings.minNodes = n;
    return n;
  };
  Runner.prototype.stats = function () {
    return {
      minNodes: this.settings.minNodes,
      planCount: this.planCount,
      msTotal: this.msTotal,
      msMean: this.planCount ? this.msTotal / this.planCount : 0,
      msMax: this.msMax,
    };
  };
  Runner.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    this._destroyBot();
    var e = this.exports, frees = [
      [this.optPtr, SIZE.options], [this.weightsPtr, SIZE.weights],
      [this.boardPtr, SIZE.board], [this.piecesPtr, SIZE.u32 * MAX_QUEUE],
      [this.holdPtr, SIZE.u32], [this.movePtr, SIZE.move],
      [this.planPtr, SIZE.placement * PLAN_CAPACITY], [this.planLenPtr, SIZE.u32],
    ];
    for (var i = 0; i < frees.length; i++) { if (frees[i][0]) e.cc_free(frees[i][0], frees[i][1]); }
    this.optPtr = this.weightsPtr = this.boardPtr = this.piecesPtr = 0;
    this.holdPtr = this.movePtr = this.planPtr = this.planLenPtr = 0;
  };

  function createRunner(source, settings) {
    if (typeof WebAssembly === "undefined") throw new Error("WebAssembly 不可用（浏览器过旧？）");
    var bytes = toBytes(source);
    var module = new WebAssembly.Module(bytes);          // 同步编译（264KB，~20ms）
    var imports = WebAssembly.Module.imports(module);
    if (imports.length) throw new Error("coldclear.wasm 应该是 0 imports，实际 " + imports.length);
    var instance = new WebAssembly.Instance(module, {});
    return new Runner(instance, settings);
  }

  /* --------------------------------------------------------------- 导出 */
  var API = {
    VERSION: VERSION,
    TOT: TOT, COLS: COLS,
    PIECE_INDEX: PIECE_INDEX,
    PIECE_NAMES: PIECE_NAMES,
    createRunner: createRunner,
    boardToCcField: boardToCcField,
    boardSig: boardSig,
    buildCcInput: buildCcInput,
    planToActions: planToActions,
    bfsFindActions: bfsFindActions,
    shadowApply: shadowApply,
    fallYFrom: fallYFrom,
    fitsOn: fitsOn,
    cellsAt: cellsAt,
    pieceIndex: pieceIndex,
  };
  root.CC_CORE = API;
  if (typeof module !== "undefined" && module.exports) module.exports = API;
})(typeof globalThis !== "undefined" ? globalThis : this);
