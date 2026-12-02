/**
 * cc-browser.js -- Cold Clear 浏览器适配器（经典 script，无 import/export）
 * ============================================================================
 * 由 tools/gen-cc-wasm.mjs 拼到 _debug/cc/cc-core.js 后面，生成
 * src/shared/coldclear/cc-adapter.js 并进页面（玩家页 / 实验室页共用；
 * 在 manifest scripts 里，实验室页排在 script-5.js 之前）。
 * 页面侧用法（两边一致）：window.CCCBot.ready() / enable() / reEnable() /
 * next(state) / reset() / statusText() / stats()；玩家页在 tickBot 里接管右侧
 * BOT，实验室页在 DEFAULT_BOT.next 里接管。
 *
 * 职责：
 *   1. 懒加载：第一次点「对手 AI: Cold Clear」时才
 *        atob(window.__CC_WASM_B64) → Uint8Array → CC_CORE.createRunner()
 *      （同步 WebAssembly.Module + Instance；**不用 fetch / instantiateStreaming**，
 *        file:// 下也能工作）。失败 → 禁用并回退内置「原基准」；
 *      reEnable() 可以清掉禁用/初始化缓存后重试（用户手动切回 CC 用）。
 *   2. 每块一个决策：state → CC 输入 → wasm 搜索 → CC 落点 → 页面动作序列。
 *      动作序列来自页面全局 botReachSet/BOT_CELLS（与内置规划器同一套踢墙规则），
 *      所以 SRS+ 等规则差异不会静默放错：匹配不上就返回 null 让外层走原逻辑。
 *   3. 计划缓存：规划只在「新块」时做一次，同一块内逐拍返回缓存动作；用
 *      board 签名 + 类型 + canHold + 影子位置校验计划是否还有效，被垃圾抬起 /
 *      换牌 / 动作被挡都会自动重算。
 *   4. 失败分级（2026-11-29 修）：
 *      · **本块回退不是致命错误**：转换失败 / 落点不可达 / 影子被挡 / CC dead /
 *        缺少页面几何函数 → 只记 pieceFallbacks + 原因直方图，返回 null 让上层
 *        本块回退内置规划器；同一块内不再反复重试（suppressed 抑制），下一块
 *        CC 仍然接管。**不再累加 failStreak、不会因此自动禁用。**
 *      · 只有 wasm 初始化失败 / 规划过程抛异常才计入致命失败；连续 3 次异常
 *        setDisabled()，但 reEnable() 能把禁用状态救回来（用户手动切回 CC）。
 *   5. spawn 高度统计 + 实验补偿：
 *      · 每次规划记录页面矩阵 cur.y（20=标准位，19/18=生成位被占后向上抬），
 *        stats.spawnY = { y: {plans, ok, fallbacks} }，用于分析「高阶 spawn 是否
 *        更容易触发本块回退」。
 *      · 实验开关 window.BOT_CC_SPAWN_COMP=1（默认关）：正常转换失败且 cur.y<20 时，
 *        把 board 在 CC 坐标里平移 shift=cur.y-20 重试一次（顶部补空行、底部裁切，
 *        落点用同一个 shift 反向映射），仍失败才本块回退。
 *
 * 对外全局：window.CCCBot（window.ccOpponent 为别名），接口见文件末尾。
 */
(function (root) {
  "use strict";
  if (!root || root.__CC_BROWSER_LOADED__) return;
  root.__CC_BROWSER_LOADED__ = true;

  var CORE = root.CC_CORE;
  var SLOW_MS = 1000;          // 单次规划超过这个就算「慢」（只记录，不直接禁用）
  var FAIL_STREAK_LIMIT = 3;   // 连续「致命」失败（异常 / 初始化失败）3 次自动禁用

  var started = false;         // 是否已经尝试过初始化
  var runner = null;
  var disabled = false;
  var disabledReason = "";
  var initMs = 0;

  var cache = null;            // { type, boardSig, canHold, acts:[...], shadow:{rot,x,y} }
  var failStreak = 0;          // 只统计致命失败（异常 / 初始化失败）
  var lastMs = null;
  /* 同一块内已经本块回退过：{ boardSig, type, pieces }。命中就返回 null 不再重试，
     避免实验室页「每拍问一次」把同一个块重复规划 + 重复计数。 */
  var suppress = null;

  function blankStats() {
    return {
      plans: 0,            // 真正问过 CC 的块数（含补偿重试）
      ok: 0,               // CC 给出可用计划/动作的次数
      fallbacks: 0,        // 兼容旧口径：外部 noteFallback + 本块回退的总次数
      pieceFallbacks: 0,   // 本块回退次数（非致命）
      suppressed: 0,       // 同一块内被抑制、没有重复问 CC 的 tick 数
      fails: 0,            // 致命失败（异常 / wasm 初始化失败）次数
      holds: 0,
      slow: 0,
      shadowBlocked: 0,    // 缓存的下一步影子推演被挡 → 计划作废重规划（通常能自愈）
      cacheLost: 0,        // 缓存因场地/换牌/用尽而作废的次数
      retries: 0,          // spawn 补偿重试次数（实验开关打开才有）
      retryOk: 0,          // spawn 补偿重试成功的次数
      disabledCount: 0,    // 自动/手动禁用次数（reEnable 可清零重来）
      msTotal: 0, msMax: 0, lastReason: "",
      fallbackReasons: {}, // 原因直方图：target-unreachable / shadow-blocked / cc-dead / ...
      spawnY: {},          // 页面矩阵 cur.y → { plans, ok, fallbacks }
    };
  }
  var stats = blankStats();
  var onChange = null;

  function notify() {
    try { if (typeof root.__ccLabStateCb === "function") root.__ccLabStateCb(); } catch (e) {}
    try { if (typeof onChange === "function") onChange(); } catch (e) {}
  }
  function now() {
    if (typeof performance !== "undefined" && performance.now) return performance.now();
    return Date.now();
  }
  function inc(map, key) {
    if (map[key] === undefined) map[key] = 0;
    map[key]++;
  }
  function trimReason(reason) {
    var s = String(reason === undefined || reason === null ? "" : reason);
    return s.length > 160 ? s.slice(0, 160) + "…" : s;
  }
  /* 把内部失败原因归到报告用的桶里（target-unreachable / shadow-blocked / cc-dead / ...） */
  function classify(reason) {
    var r = trimReason(reason);
    if (r.indexOf("exception:") >= 0) return "exception";
    if (r.indexOf("shadow-blocked") >= 0) return "shadow-blocked";
    if (r.indexOf("no-reachable-match") >= 0) return "target-unreachable";
    if (r.indexOf("first-action-invalid") >= 0) return "first-action-invalid";
    if (r.indexOf("no-reach") >= 0 || r.indexOf("reach-throw") >= 0) return "reach-error";
    if (r.indexOf("piece-mismatch") >= 0) return "piece-mismatch";
    if (r.indexOf("cc-cell") >= 0) return "bad-cells";
    if (r.indexOf("dead") >= 0) return "cc-dead";
    if (r.indexOf("waiting") >= 0) return "cc-waiting";
    if (r.indexOf("empty-queue") >= 0) return "empty-queue";
    if (r.indexOf("launch-null") >= 0) return "launch-null";
    if (r.indexOf("no-plan") >= 0) return "no-plan";
    if (r.indexOf("bad-plan") >= 0) return "bad-plan";
    if (r.indexOf("empty-actions") >= 0) return "empty-actions";
    if (r.indexOf("no-env") >= 0) return "no-env";
    if (r.indexOf("no-cur") >= 0 || r.indexOf("no-input") >= 0) return "no-cur";
    if (r.indexOf("null-result") >= 0) return "null-result";
    return "other";
  }

  /* spawn 高度（页面矩阵 cur.y）直方图：20=标准位，19/18=生成位被占后向上抬 */
  function spawnEntry(y) {
    var k = String(y | 0);
    if (!stats.spawnY[k]) stats.spawnY[k] = { plans: 0, ok: 0, fallbacks: 0 };
    return stats.spawnY[k];
  }
  function recordSpawnPlan(y) {
    if (y === undefined || y === null) return;
    spawnEntry(y).plans++;
  }
  function recordSpawnOk(y) {
    if (y === undefined || y === null) return;
    spawnEntry(y).ok++;
  }
  function recordSpawnFallback(y) {
    if (y === undefined || y === null) return;
    spawnEntry(y).fallbacks++;
  }

  function setDisabled(reason) {
    disabled = true;
    disabledReason = String(reason || "未知原因");
    stats.disabledCount++;
    cache = null;
    suppress = null;
    try { if (runner) { runner.destroy(); } } catch (e) {}
    runner = null;
    notify();
  }
  /* 致命失败：只给「规划异常 / wasm 初始化失败」用；本块回退不走这里 */
  function noteFail(reason) {
    stats.fails++;
    stats.lastReason = "fatal:" + trimReason(reason);
    failStreak++;
    cache = null;
    if (failStreak >= FAIL_STREAK_LIMIT) {
      setDisabled("连续致命失败 " + failStreak + " 次（最后一次：" + trimReason(reason) + "）");
    } else {
      notify();
    }
  }
  function noteOk(ms) {
    stats.ok++;
    failStreak = 0;
    if (ms !== null && ms !== undefined) {
      lastMs = ms;
      if (ms > stats.msMax) stats.msMax = ms;
      if (ms > SLOW_MS) stats.slow++;
    }
  }

  /* 页面全局依赖：botReachSet / BOT_CELLS 来自 engine.js + bot-planner.js（经典 script
     的顶层声明，后续 script 可见）；kickTable 用于影子推演。全部延迟到调用时取，
     避免脚本加载顺序问题。 */
  function pageEnv() {
    var reach = (typeof botReachSet === "function") ? botReachSet
      : (root.botReachSet || null);
    var cells = (typeof BOT_CELLS !== "undefined") ? BOT_CELLS : (root.BOT_CELLS || null);
    var kick = (typeof kickTable === "function") ? kickTable
      : (root.kickTable || null);
    if (!reach || !cells) return null;
    return { reachSet: reach, botCells: cells, kickTable: kick || null };
  }

  function decodeBase64(b64) {
    var bin;
    if (typeof atob === "function") bin = atob(b64);
    else {
      /* 兜底（理论上浏览器都有 atob；Node 里测浏览器路径时可能没有） */
      var B = (typeof Buffer !== "undefined") ? Buffer : null;
      if (!B) throw new Error("环境没有 atob，无法解码 wasm");
      bin = B.from(b64, "base64").toString("binary");
    }
    var n = bin.length;
    var bytes = new Uint8Array(n);
    for (var i = 0; i < n; i++) bytes[i] = bin.charCodeAt(i) & 0xff;
    return bytes;
  }

  /* 懒加载：第一块之前同步完成（atob + Module 编译 ≈ 20~60ms，只发生一次） */
  function ensure() {
    if (disabled) return { ok: false, reason: disabledReason };
    if (runner) return { ok: true };
    if (started) return { ok: false, reason: "初始化失败：" + disabledReason };
    started = true;
    var t0 = now();
    try {
      if (!CORE) throw new Error("缺少 CC_CORE（cc-core.js 没加载）");
      var b64 = root.__CC_WASM_B64;
      if (typeof b64 !== "string" || !b64.length) throw new Error("缺少 window.__CC_WASM_B64（cc-wasm-data.js 没加载）");
      var bytes = decodeBase64(b64);
      runner = CORE.createRunner(bytes, { minNodes: root.__CC_MIN_NODES || 2000 });
      initMs = now() - t0;
      failStreak = 0;
      notify();
      return { ok: true };
    } catch (err) {
      started = true;
      runner = null;
      disabled = true;
      disabledReason = "wasm 初始化失败：" + (err && err.message ? err.message : err);
      stats.disabledCount++;
      notify();
      return { ok: false, reason: disabledReason };
    }
  }

  function ready() {
    return !disabled && !!runner;
  }

  /* spawn 补偿实验开关：默认关。window.BOT_CC_SPAWN_COMP=1 打开（也认 __CC_SPAWN_COMP）。 */
  function spawnCompEnabled() {
    try {
      if (root.BOT_CC_SPAWN_COMP !== undefined && root.BOT_CC_SPAWN_COMP !== null) {
        return Number(root.BOT_CC_SPAWN_COMP) === 1;
      }
      if (root.__CC_SPAWN_COMP !== undefined && root.__CC_SPAWN_COMP !== null) {
        return Number(root.__CC_SPAWN_COMP) === 1;
      }
    } catch (e) {}
    return false;
  }

  /* 本块回退（非致命）：记统计 + 原因直方图 + 同块抑制，返回 null。 */
  function pieceFallback(state, sig, y, rawReason) {
    var reason = trimReason(rawReason || "null-result");
    var bucket = classify(reason);
    stats.pieceFallbacks++;
    stats.fallbacks++;
    inc(stats.fallbackReasons, bucket);
    stats.lastReason = "piece-fallback:" + bucket + "(" + reason + ")";
    cache = null;
    recordSpawnFallback(y);
    suppress = {
      boardSig: sig,
      type: (state && state.cur) ? state.cur.type : "",
      pieces: (state && state.pieces !== undefined) ? (state.pieces | 0) : -1,
    };
    notify();
    return null;
  }

  /* 把一次 runner.plan 的结果变成「本拍动作」。
     成功 → { act }；失败 → { retryable, reason, bucket }。 */
  function applyPlan(res, state, env, sig, canHold, ms, y) {
    var okPlan = !!(res && res.ok);
    if (okPlan && !res.hold && res.actions && res.actions.length) {
      var first = res.actions[0];
      var shadow0 = { rot: state.cur.rot, x: state.cur.x, y: state.cur.y };
      var ns0 = null;
      try {
        ns0 = CORE.shadowApply(state.board, env.botCells, state.cur.type, shadow0, first, env);
      } catch (e) {
        noteFail("exception:shadowApply:" + (e && e.message ? e.message : e));
        return { retryable: false, reason: "exception:shadowApply", bucket: "exception" };
      }
      if (!ns0) return { retryable: true, reason: "first-action-invalid(" + first + ")", bucket: "first-action-invalid" };
      var rest = res.actions.slice(1);
      if (rest.length) {
        cache = { type: state.cur.type, boardSig: sig, canHold: canHold, acts: rest, shadow: ns0 };
      }
      suppress = null;
      recordSpawnOk(y);
      noteOk(ms);
      return { act: first };
    }
    if (okPlan && res.hold) {
      stats.holds++;
      suppress = null;
      recordSpawnOk(y);
      noteOk(ms);
      return { act: "hold" };
    }
    var reason = res ? (res.reason || "no-actions") : "null-result";
    /* CC 内部 planRaw 的 "exception:" 是规划过程抛异常 → 致命（连续 3 次禁用） */
    if (String(reason).indexOf("exception:") === 0) {
      noteFail(reason);
      return { retryable: false, reason: reason, bucket: "exception" };
    }
    if (okPlan && !res.hold && (!res.actions || !res.actions.length)) reason = "empty-actions";
    return { retryable: true, reason: reason, bucket: classify(reason) };
  }

  /* 每块一个决策。返回动作字符串或 null（null = 本拍不动/本块回退内置规划器）。 */
  function next(state) {
    try {
      if (disabled || !runner) return null;
      if (!state || !state.cur) return null;
      var sig = CORE.boardSig(state.board);
      var canHold = state.canHold !== false;
      var y = state.cur.y | 0;
      var pieces = (state.pieces !== undefined && state.pieces !== null) ? (state.pieces | 0) : -1;

      /* ---- 0) 同一块已经本块回退过：直接让上层继续用内置，别重复规划 ---- */
      if (suppress && suppress.boardSig === sig && suppress.type === state.cur.type && suppress.pieces === pieces) {
        stats.suppressed++;
        return null;
      }
      var env = pageEnv();
      if (!env) return pieceFallback(state, sig, y, "no-env:页面缺少 botReachSet/BOT_CELLS");

      /* ---- 1) 同一块内：返回缓存的下一步（先核对上一步真的按计划执行了） ---- */
      if (cache && cache.type === state.cur.type && cache.boardSig === sig && cache.canHold === canHold) {
        var sh = cache.shadow;
        if (sh && sh.rot === state.cur.rot && sh.x === state.cur.x && sh.y === state.cur.y && cache.acts.length) {
          var act = cache.acts[0];
          var ns = CORE.shadowApply(state.board, env.botCells, cache.type, sh, act, env);
          if (ns) {
            cache.acts.shift();
            cache.shadow = ns;
            if (act === "hold") {
              stats.holds++;
              cache = null;                    // hold 后局面全变：下一拍必须重新规划
              notify();
            }
            return act;
          }
          stats.lastReason = "shadow-blocked(" + act + ")";
          stats.shadowBlocked++;
        }
        cache = null;                          // 计划失效（被挡 / 场面变了 / 用完了）
        stats.cacheLost++;
      }

      /* ---- 2) 新块（或计划失效）：问一次 CC ---- */
      var t0 = now();
      var res = runner.plan(state, env);
      var ms = now() - t0;
      stats.plans++;
      stats.msTotal += ms;
      recordSpawnPlan(y);
      var out = applyPlan(res, state, env, sig, canHold, ms, y);
      if (out.act) return out.act;

      /* ---- 3) spawn 补偿实验（默认关）：cur.y<20（生成位被占后向上抬）且正常失败时，
         把场地在 CC 坐标里平移 shift=cur.y-20 再试一次；落点用同一个 shift 反向映射，
         planToActions 仍然用真实 board 验证可达/合法，所以不会产生非法动作。 ---- */
      if (out.retryable && spawnCompEnabled() && y < 20 && out.bucket !== "exception") {
        var shift = y - 20;
        stats.retries++;
        var t1 = now();
        var res2 = runner.plan(state, env, { ccShift: shift });
        var ms2 = now() - t1;
        stats.plans++;
        stats.msTotal += ms2;
        var out2 = applyPlan(res2, state, env, sig, canHold, ms2, y);
        if (out2.act) {
          stats.retryOk++;
          return out2.act;
        }
        out.reason = out.reason + " | comp-retry:" + out2.reason;
      }

      /* ---- 4) 本块回退（非致命，下一块 CC 仍接管） ---- */
      return pieceFallback(state, sig, y, out.reason);
    } catch (e) {
      noteFail("exception:" + (e && e.message ? e.message : e));
      return null;
    }
  }

  /* ------------------------------------------------------------- 对外接口 */
  var CCCBot = {
    version: (CORE && CORE.VERSION ? CORE.VERSION : "cc-core") + "+browser",
    /** 懒加载 wasm；返回 {ok, reason}。选「Cold Clear」时调一次。 */
    enable: function () {
      var r = ensure();
      if (r.ok) notify();
      return r;
    },
    /** 清掉禁用 / 初始化缓存 / 失败计数后重新 ensure()。
        用户手动切回 Cold Clear 时必须走这里（否则 disabled 后 enable() 不会重试）。
        返回 {ok, reason, wasDisabled, prevReason}；未禁用的普通重启用也安全。 */
    reEnable: function () {
      var wasDisabled = disabled;
      var prevReason = disabledReason;
      disabled = false;
      disabledReason = "";
      started = false;
      failStreak = 0;
      cache = null;
      suppress = null;
      lastMs = null;
      var r = ensure();
      if (!r.ok) {
        /* 初始化错误里 disabledReason 已被 ensure() 填好 */
        notify();
        return { ok: false, reason: (r && r.reason) || disabledReason || "初始化失败", wasDisabled: wasDisabled, prevReason: prevReason };
      }
      notify();
      return { ok: true, reason: "", wasDisabled: wasDisabled, prevReason: prevReason };
    },
    ready: ready,
    isDisabled: function () { return disabled; },
    disabledReason: function () { return disabledReason; },
    next: next,
    /** 一局重开 / 换模式时清缓存与计数（保留已加载的 wasm 与启用状态） */
    reset: function () {
      cache = null;
      suppress = null;
      failStreak = 0;
      lastMs = null;
      stats = blankStats();
      notify();
    },
    /** 关闭并释放 wasm 实例（切回原基准时可调；本页只在初始化失败时自动调） */
    disable: function (reason) { setDisabled(reason || "手动关闭"); },
    /** 强度：minNodes（默认 2000 ≈ 3.8ms/块；5000/10000 更强但更慢） */
    setStrength: function (n) {
      n = parseInt(n, 10);
      if (!isFinite(n) || n < 0) return runner ? runner.settings.minNodes : 0;
      root.__CC_MIN_NODES = n;
      if (runner) runner.setStrength(n);
      notify();
      return n;
    },
    strength: function () {
      return runner ? runner.settings.minNodes : (root.__CC_MIN_NODES || 2000);
    },
    /** 统计（调试 / 报告用） */
    stats: function () {
      var s = {};
      for (var k in stats) s[k] = stats[k];
      /* 深拷贝两份直方图，避免调用方改到内部状态 */
      var fr = {}, sy = {};
      for (var k2 in stats.fallbackReasons) fr[k2] = stats.fallbackReasons[k2];
      for (var k3 in stats.spawnY) sy[k3] = { plans: stats.spawnY[k3].plans, ok: stats.spawnY[k3].ok, fallbacks: stats.spawnY[k3].fallbacks };
      s.fallbackReasons = fr;
      s.spawnY = sy;
      s.spawnCompEnabled = spawnCompEnabled();
      s.ready = ready();
      s.disabled = disabled;
      s.disabledReason = disabledReason;
      s.initMs = initMs;
      s.lastMs = lastMs;
      s.minNodes = runner ? runner.settings.minNodes : (root.__CC_MIN_NODES || 2000);
      s.wasm = runner ? runner.stats() : null;
      s.failed = disabled ? true : false;
      return s;
    },
    /** 状态栏文案（script-5 的 paint/切换器会显示） */
    statusText: function () {
      if (disabled) return "回退原基准（" + disabledReason + "）";
      if (!started) return "未启用";
      if (!runner) return "初始化中…";
      var s = stats;
      var txt = "已就绪 · " + (lastMs === null ? "—" : lastMs.toFixed(1) + "ms") + "/块";
      if (s.pieceFallbacks) txt += "（本块回退 " + s.pieceFallbacks + "）";
      else if (s.retries) txt += "（补偿重试 " + s.retries + "/成功 " + s.retryOk + "）";
      if (s.fails) txt += " · 异常 " + s.fails;
      if (s.holds) txt += " · hold " + s.holds;
      return txt;
    },
    /** 供切换器标记「CC 生成的动作被外层采信」/「落回原基准」的次数 */
    noteFallback: function (reason) {
      stats.fallbacks++;
      stats.lastReason = String(reason || "fallback");
      notify();
    },
    /** 脚本-5 在 CC 抛异常时调（计入致命失败并可能禁用） */
    fail: function (e) { noteFail("outer-exception:" + (e && e.message ? e.message : e)); },
    /** 调试：直接暴露 core / runner / 当前缓存（控制台用） */
    _core: function () { return CORE; },
    _runner: function () { return runner; },
    _cache: function () { return cache; },
    _stats: function () { return stats; },
    _setOnChange: function (fn) { onChange = typeof fn === "function" ? fn : null; },
  };

  root.CCCBot = CCCBot;
  root.ccOpponent = CCCBot;          // 别名（任务要求两个全局都挂）
  root.ccColdClear = CCCBot;         // 兼容用
})(typeof window !== "undefined" ? window : this);
