/* 在页面脚本之前注入：
   1) 固定 Math.random → 固定方块序列；
   2) 把 URL hash 里的参数写进规划器的全局 let —— 必须在**第一块落子之前**生效，
      否则开局的 3~4 块会用默认值（井列位置一换，整局都不一样，A/B 直接废掉）。
      时机：load 事件的 capture 阶段（实验室页是 load 里 boot），再加一层
      "第一次调用 botPlanActions 前"的保险。 */
(() => {
  const m = /seed=(-?\d+)/.exec(location.hash || "");
  let s = (m ? parseInt(m[1], 10) : 12345) >>> 0;
  if(!s) s = 1;
  Math.random = function(){
    s = (s + 0x6D2B79F5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  window.__seedUsed = s;

  const num = (k) => {
    const r = new RegExp("(?:^|[#&])" + k + "=(-?[0-9.]+)").exec(location.hash || "");
    return r ? parseFloat(r[1]) : null;
  };
  const SET = [
    ["la", "BOT_LOOKAHEAD_W2"], ["layers", "BOT_LOOKAHEAD_LAYERS"],
    ["branch", "BOT_LOOKAHEAD_BRANCH"], ["topk", "BOT_LOOKAHEAD_TOPK"],
    ["ionly", "BOT_IONLY_W"], ["ionlydig", "BOT_IONLY_MIN_DIG"],
    ["topw", "BOT_TOP_W"], ["topfrom", "BOT_TOP_FROM"],
    ["tspot", "BOT_TS_POT_A"], ["tsa", "BOT_TS_A"], ["wellhard", "BOT_WELL_HARD"],
    ["cceval", "BOT_CC_EVAL"], ["ccatk", "BOT_CC_ATK_W"], ["clean", "BOT_CLEAN"],
    ["tsda", "BOT_TSD_A"], ["tsdw", "BOT_TSD_W"], ["tsmin", "BOT_TS_MIN_ATK"],
    ["tsprep", "BOT_TS_PREP_W"], ["tsppen", "BOT_TS_PREP_PEN"], ["learn", "BOT_LEARN_W"], ["flex", "BOT_FLEX_W"], ["ireserve", "BOT_I_RESERVE"],
    ["tslog", "BOT_TS_LOG"], ["flexhard", "BOT_FLEX_HARD"],
    ["qfill", "BOT_QUAD_FILL_W"], ["bandw", "BOT_BAND_HOLE_W"],
    ["unfill", "BOT_UNFILLABLE_W"], ["qmodehole", "BOT_QUADMODE_HOLE_W"],
    ["noordmax", "BOT_NO_ORD_MAXH"], ["maxd", "BOT_MAX_DEPTH"], ["think", "BOT_THINK_MS"],
    ["fixd", "BOT_FIXED_DEPTH"], ["pref", "BOT_PREFETCH"],
    /* 2026-11-27：新增/常用调参键（这些变量都已加进 engine 的 BOT_FLAG_NAMES，异步也生效） */
    ["ihold", "BOT_I_HOLD"], ["iget", "BOT_I_GET_OUT"], ["iquadonly", "BOT_I_WELL_QUAD_ONLY"],
    ["tsinplace", "BOT_TS_INPLACE_ONLY"], ["tsrest", "BOT_TS_REST_ONLY"], ["tshape", "BOT_TS_SHAPE_W"],
    ["wellband", "BOT_WELL_BAND"], ["wellbandw", "BOT_WELL_BAND_W"],
    ["deepw", "BOT_DEEP_W"], ["deepgap", "BOT_DEEP_GAP"],
    ["nonewwell", "BOT_NO_NEW_WELL"], ["wellrepick", "BOT_WELL_REPICK"], ["antimulti", "BOT_ANTI_MULTI_WELL"],
    ["valley", "BOT_VALLEY_W"], ["multiwell", "BOT_MULTIWELL_W"],
    ["bfmodel", "BOT_BACKFIRE"], ["holdedge", "BOT_HOLD_EDGE"], ["presimk", "BOT_PRESIM_K"],
    /* 2026-11-27：T-Spin 造洞豁免（AI-A 单独开关）+ 其它新实验键 */
    ["tswaive", "BOT_TS_WAIVE"], ["tswaivea", "BOT_TS_WAIVE_A"], ["tspot", "BOT_TS_POT_A"],
    ["relax", "BOT_RELAX_FALLBACK"], ["digstale", "BOT_DIG_STALE"], ["wellpanic", "BOT_WELL_PANIC"],
    ["digheight", "BOT_DIG_HEIGHT_W"], ["stepw", "BOT_STEP_W"], ["valley", "BOT_VALLEY_W"],
    ["deepw", "BOT_DEEP_W"], ["flexw", "BOT_FLEX_W"], ["topw", "BOT_TOP_W"],
    /* 2026-11-27 深夜：CC 式表面质量三项（6-3 堆叠用） */
    ["bumpall", "BOT_BUMPALL_W"], ["bumpallq", "BOT_BUMPALL_SQ_W"],
    ["imbal", "BOT_IMBAL_W"], ["imbalgap", "BOT_IMBAL_GAP"], ["wellcol", "BOT_WELLCOL_W"],
    /* 2026-11-28 早：6-3 专用 */
    ["cavity", "BOT_CAVITY_W"], ["balance", "BOT_BALANCE_HARD"], ["balancek", "BOT_BALANCE_K"],
    ["riskd", "BOT_RISK_DEPTH"], ["riskgap", "BOT_RISK_GAP"], ["riskdip", "BOT_RISK_DIP"],
    ["walldip", "BOT_WALL_DIP_W"], ["walldipgap", "BOT_WALL_DIP_GAP"],
    ["rootregion", "BOT_ROOT_REGION"], ["rootregiongap", "BOT_ROOT_REGION_GAP"],
    ["smallregion", "BOT_SMALL_REGION_W"], ["smallhole", "BOT_SMALL_HOLE_W"],
    ["wallsched", "BOT_WALL_SCHED"], ["wallschedd", "BOT_WALL_SCHED_D"],
    ["searchmode", "BOT_SEARCH_MODE"], ["beamw", "BOT_BEAM_W"], ["beamk", "BOT_BEAM_K"],
    ["beamd", "BOT_BEAM_DEPTH"], ["beamhold", "BOT_BEAM_HOLD"], ["beamsig", "BOT_BEAM_SIG"],
    ["ccnodes", "BOT_CC_NODES"], ["ccdepth", "BOT_CC_DEPTH"], ["cchold", "BOT_CC_HOLD"],
    ["ccspin", "BOT_CC_SPIN"], ["ccusehand", "BOT_CC_USE_HAND"], ["ccprob", "BOT_CC_PROB"],
    ["tsdplan", "BOT_TSD_PLAN"], ["tsdwin", "BOT_TSD_PLAN_WIN"], ["tsdneed", "BOT_TSD_PLAN_NEED"],
    ["tsdprep", "BOT_TSD_PLAN_W"], ["tsdpen", "BOT_TSD_PLAN_PEN"], ["tsdmaxh", "BOT_TSD_PLAN_MAXH"],
    ["tsdplan2", "BOT_TSD_PLAN2"], ["tsdp2k", "BOT_TSD_P2_K"],
    ["rampcheck", "BOT_ROOT_CAND_CACHE"], ["early", "BOT_EARLY_PIECES"]
  ];
  window.__applied = {};
  window.__applyHash = function(){
    /* 规划器还没加载时绝不能写这些名字：先写就会在全局对象上建同名属性，
       等 bot-planner.js 再声明同名 let 就变成 "already been declared" → 整页报错。 */
    if(typeof window.botPlanActions !== "function") return false;
    const g = window;
    if(window.__appliedAtPieces === undefined){
      try{ window.__appliedAtPieces = (typeof pieces !== "undefined" ? pieces : -1); }catch(e){ window.__appliedAtPieces = -1; }
    }
    for(const [hk, varName] of SET){
      const v = num(hk);
      if(v === null) continue;
      try{ g.eval(varName + " = " + v + "; window.__applied['" + varName + "'] = " + v + ";"); }catch(e){}
    }
    const bh = num("branches");
    if(bh !== null){ try{ g.eval("HOLD_BRANCHES[0] = " + bh + "; window.__applied.branches = " + bh + ";"); }catch(e){} }
    const rs = num("reseed");
    if(rs !== null) window.__labOpeningReseed = !!rs;
    /* 0G：marathon 会越升级越快，方块在动作序列中途自己掉，落点变成"看这次跑了多久" */
    try{ g.eval("tune.mode = 'versus'; level = 1;"); }catch(e){}
  };
  /* ① load 的 capture 阶段（比实验室页自己的 boot 早） */
  window.addEventListener("load", window.__applyHash, true);
  /* ② 保险：第一次真正规划之前再套一次 */
  let wrapped = false;
  const iv = setInterval(function(){
    if(wrapped) return;
    const g = window;
    if(typeof g.botPlanActions === "function"){
      const orig = g.botPlanActions;
      g.botPlanActions = function(state){
        window.__applyHash();
        g.botPlanActions = orig;          // 只包一次，之后直接走原函数
        return orig(state);
      };
      wrapped = true;
      clearInterval(iv);
    }
  }, 4);
  /* ③ 页面已经 ready 的情况（直接调用；规划器没加载就什么都不做） */
  window.__applyHash();
})()
