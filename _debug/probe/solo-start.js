(() => {
  const cb = document.getElementById("labSolo");
  if(cb && !cb.checked) cb.click();
  if(typeof window.__labOpeningReseed === "undefined") window.__labOpeningReseed = true;
  /* 允许用 URL hash 临时改实验参数，避免每次 A/B 都要改源码重构建：
       #la=0        关掉下一块前瞻
       #ionly=30    BOT_IONLY_W
       #reseed=0    关掉开局重掷
     顶层的 let 绑定在其他脚本里可以直接赋值。 */
  const h = location.hash || "";
  const num = (k) => { const m = new RegExp(k + "=(-?[0-9.]+)").exec(h); return m ? parseFloat(m[1]) : null; };
  const got = {};
  const la = num("la");
  if(la !== null && typeof BOT_LOOKAHEAD_W2 !== "undefined"){ BOT_LOOKAHEAD_W2 = la; got.la = BOT_LOOKAHEAD_W2; }
  const ly = num("layers");
  if(ly !== null && typeof BOT_LOOKAHEAD_LAYERS !== "undefined"){ BOT_LOOKAHEAD_LAYERS = ly; got.layers = BOT_LOOKAHEAD_LAYERS; }
  const io = num("ionly");
  if(io !== null && typeof BOT_IONLY_W !== "undefined"){ BOT_IONLY_W = io; got.ionly = BOT_IONLY_W; }
  const im = num("ionlydig");
  if(im !== null && typeof BOT_IONLY_MIN_DIG !== "undefined"){ BOT_IONLY_MIN_DIG = im; got.ionlydig = BOT_IONLY_MIN_DIG; }
  const lk = num("latopk");
  if(lk !== null && typeof BOT_LOOKAHEAD_TOPK !== "undefined"){ BOT_LOOKAHEAD_TOPK = lk; got.latopk = BOT_LOOKAHEAD_TOPK; }
  const rs = num("reseed");
  if(rs !== null){ window.__labOpeningReseed = !!rs; got.reseed = window.__labOpeningReseed; }
  /* 把 anytime 深搜钉在固定深度：否则"这次有没有算完深度 4/5"取决于 CPU 抖动，
     同一个种子跑两次结果都不一样，A/B 就没法比。 */
  const md = num("maxd");
  if(md !== null && typeof BOT_MAX_DEPTH !== "undefined"){ BOT_MAX_DEPTH = md; got.maxd = BOT_MAX_DEPTH; }
  const tk = num("think");
  if(tk !== null && typeof BOT_THINK_MS !== "undefined"){ BOT_THINK_MS = tk; got.think = BOT_THINK_MS; }
  const qf = num("qfill");
  if(qf !== null && typeof BOT_QUAD_FILL_W !== "undefined"){ BOT_QUAD_FILL_W = qf; got.qfill = BOT_QUAD_FILL_W; }
  const nm = num("noordmax");
  if(nm !== null && typeof BOT_NO_ORD_MAXH !== "undefined"){ BOT_NO_ORD_MAXH = nm; got.noordmax = BOT_NO_ORD_MAXH; }
  return JSON.stringify({ solo: cb ? cb.checked : null, hasStats: typeof vsStats !== "undefined",
                          hasPlanner: typeof botPlanActions === "function", overrides: got });
})()
