/* ============================================================================
   主菜单 · 全站启动器（src/shared/menu.js）
   ----------------------------------------------------------------------------
   为什么要有这一层：
     以前每个页面自己的「开始遮罩」就是主菜单，模式按钮一排平铺（马拉松 / 练习 /
     人机对战 / 混战 / 反噬 / 核弹 / 垃圾训练），既没区分「真人数」，也没法退出。
     现在统一成两级菜单：
       首屏  →  单人模式（1 个真人） / 多人模式（≥2 个真人）
       二级  →  具体玩法（混战再往下是多一级「开局设置」）
     并且任何时刻都能回上一层 / 回主菜单。

   结构（全部由本文件注入，四个页面共用这一份实现）：
     #gm            全屏菜单层（position:fixed，盖住 topbar 与场地）
       .gm-card     面板：面包屑 + 返回 / 关闭 + 屏幕内容 + 页脚
       #gmConfirm   「放弃本局并返回主菜单？」确认框
     #btnHome       topbar 最左侧常驻「← 主菜单」（菜单打开时隐藏）
     #ovHome        暂停 / 结算遮罩里的「返回主菜单」按钮

   导航规则（Esc / 按钮一致）：
     · 菜单里按 Esc 或「← 返回」→ 回上一级；已经在首屏就什么都不做；
     · 对局中按顶栏「← 主菜单」→ 先弹确认（放弃本局 / 继续游戏），确认后回主菜单；
     · 暂停 / 结算遮罩里点「返回主菜单」→ 同样回主菜单；
     · 设置弹窗打开时 Esc 先关设置（交给 engine 自己的处理，这里不抢）。

   页面区分：
     <body data-page="player|lab|dig|quiz">。菜单目录（PAGES / SOLO_GROUPS）在下面，
     点别页的玩法 = location.href 跳过去；点本页且本页是玩家页 = 直接开局。
     实验室 / 挖掘 / 答题页保持「打开即进入自己的流程」，主菜单随时可以叫出来，
     叫出来时对局仍在后台（它们在菜单下面继续跑），所以那两个页面有「关闭菜单」。
   ========================================================================== */
(function () {
  "use strict";
  if (typeof document === "undefined") return;

  /* ---------- 0. 站点目录 ---------- */
  var PAGES = {
    player: { file: "方块狂潮.html", name: "方块狂潮" },
    lab: { file: "AI对打实验室.html", name: "AI 对打实验室" },
    dig: { file: "挖掘挑战.html", name: "挖掘挑战" },
    /* CC 落点做题页已弃用并移至 demo\（不再参与构建）；此处直链保留仅作该页旧菜单兼容，已指向不到根目录文件。 */
    quiz: { file: "CC 落点做题.html", name: "CC 落点做题" }
  };
  var CUR = (document.body && document.body.getAttribute("data-page")) || "player";
  if (!PAGES[CUR]) CUR = "player";
  var IS_PLAYER = CUR === "player";
  var PAGE_NAME = PAGES[CUR].name;

  var MELEE_COUNT_KEY = "blockfall.melee.count";
  var SCREENS = { root: 1, solo: 1, multi: 1, melee: 1, versus: 1 };
  /* 人机对战开局设置：与玩家页 tune.versusPreset / versusPps 同步（见 syncVersusFromPage） */
  var vsPresetId = "lead", vsPps = 1.2;

  /* ---------- 目录：单人模式 ----------
     每一组 = 一行标题 + 若干张卡片；item.id 就是玩法 id。
     item.page 不写 = 当前页的玩法；写了 = 另一个页面的玩法（点一下跳过去）。 */
  var SOLO_GROUPS = [
    {
      title: "经典",
      note: "一个人刷分，成绩计入本地记录",
      items: [
        { id: "marathon", name: "马拉松", desc: "标准重力曲线 · 消行升级 · 计入本地记录", tag: "刷分" },
        { id: "master", name: "大师模式", desc: "全程 20G · 从 M10 开始 · 单独排行榜", tag: "20G" }
      ]
    },
    {
      title: "挑战 AI",
      note: "对手是 BOT —— 真人数仍然只有你一个",
      items: [
        { id: "versus", name: "人机对战", desc: "1v1 · 领先 2 块 / PPS 控速 / 玩家先放三种规则预设", tag: "1v1" }
      ]
    },
    {
      title: "训练场",
      note: "练习 0G 与反噬 / 核弹 / 垃圾训练，开局不显示倒计时，不计入记录",
      items: [
        { id: "practice", name: "练习", desc: "重力 0G · 锁定无限 · Ctrl+Z 撤销 / Ctrl+Y 重做", tag: "0G" },
        { id: "backfire", name: "反噬练习", desc: "自己消行打出的攻击原样打回自己，练接反噬", tag: "训练" },
        { id: "nuke", name: "核弹练习", desc: "攻击不进攻击条，下一块出场前直接压回自己", tag: "训练" },
        { id: "garbage", name: "垃圾训练", desc: "固定波次垃圾 · 无高度上限 · 顶死即结束", tag: "训练" }
      ]
    },
    {
      title: "其他玩法",
      note: "站点里的另外两个页面，点开直接进入",
      items: [
        { id: "lab", page: "lab", name: "AI 对打实验室", desc: "两个 BOT 互相对打，可换 BOT / 纠错 / 单步", tag: "工具" },
        { id: "dig", page: "dig", name: "挖掘挑战", desc: "给定题面与固定序列，用最少块数挖空洞", tag: "挑战" }
        /* CC 落点做题页（quiz）已停用：页面文件还在、直链可用，但不再出现在菜单里。 */
      ]
    }
  ];

  /* ---------- 目录：多人模式 ----------
     只有「混战」一个入口。玩家页的混战开局设置里可以直接加入在线房间；
     房间里的空位由 BOT 补（人数 / 对手速度就是原来的混战设置）。 */
  var MULTI_ITEMS = [
    {
      id: "melee", go: "melee", name: "混战", tag: "3~8 人",
      desc: "你 + 3~7 个 BOT 同场；玩家页也可以在开局设置里加入在线房间，和真人同场（空位 BOT 补）"
    }
  ];

  /* ---------- 1. 小工具 ---------- */
  function byId(id) { return document.getElementById(id); }
  function isFunction(f) { return typeof f === "function"; }
  function txt(s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) {
    return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;" })[c];
  }); }
  function storeGet(k, def) {
    try { var v = localStorage.getItem(k); return (v === null || v === "") ? def : v; } catch (e) { return def; }
  }
  function storeSet(k, v) { try { localStorage.setItem(k, String(v)); } catch (e) {} }

  /* 对局是否真的在进行（running / over 是 engine 的顶层 let，跨脚本可读但不在 window 上） */
  function gameLive() {
    try { return !!(running && !over); } catch (e) { return false; }
  }
  /* 在线混战测试是否可用：只有玩家页加载了 online.js 才点亮（其它页保持「开发中」） */
  function onlineReady() {
    if (!IS_PLAYER) return false;
    try { return !!(window.Online && (typeof window.Online.available !== "function" || window.Online.available())); }
    catch (e) { return false; }
  }

  /* ---------- 2. 样式（注入一次，四個页面共用） ---------- */
  var STYLE_ID = "gm-style";
  function injectStyle() {
    if (byId(STYLE_ID)) return;
    var css = [
      ".gm{--gm-ink:#e8ecff;--gm-dim:#8f9ac4;--gm-line:rgba(120,140,200,.26);--gm-accent:#2ee6f6;--gm-accent2:#c05cff;",
      "position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;",
      "padding:clamp(10px,2.6vh,36px) clamp(10px,2.6vw,36px);overflow:auto;overscroll-behavior:contain;",
      "color:var(--gm-ink);font-family:\"Segoe UI\",\"PingFang SC\",\"Microsoft YaHei\",system-ui,-apple-system,sans-serif;",
      "background:radial-gradient(1200px 700px at 12% -12%,rgba(46,230,246,.17),transparent 62%),",
      "radial-gradient(1100px 700px at 102% 8%,rgba(192,92,255,.17),transparent 58%),rgba(5,7,15,.93);",
      "-webkit-backdrop-filter:blur(7px);backdrop-filter:blur(7px);-webkit-tap-highlight-color:transparent}",
      ".gm.hide{display:none}",
      ".gm *{box-sizing:border-box}",
      "/* 只在问「要不要放弃本局」时：菜单层留作暗底，卡片收起来 */",
      ".gm.gm-asking .gm-card{display:none}",
      ".gm-card{width:min(1060px,100%);max-height:100%;display:flex;flex-direction:column;min-height:0;",
      "background:linear-gradient(180deg,rgba(19,24,48,.98),rgba(10,13,28,.99));",
      "border:1px solid var(--gm-line);border-radius:22px;overflow:hidden;",
      "box-shadow:0 40px 120px rgba(0,0,0,.72),0 0 0 1px rgba(255,255,255,.035) inset}",
      ".gm-top{flex:0 0 auto;display:flex;align-items:center;gap:12px;padding:14px 18px 12px;",
      "border-bottom:1px solid var(--gm-line);background:rgba(9,12,26,.55)}",
      ".gm-crumb{display:flex;align-items:center;gap:8px;flex:1 1 auto;min-width:0;font-size:12px;letter-spacing:1px;color:var(--gm-dim);flex-wrap:wrap}",
      ".gm-crumb button{border:0;background:none;color:var(--gm-dim);font:inherit;font-size:12px;letter-spacing:1px;cursor:pointer;padding:2px 0}",
      ".gm-crumb button:hover{color:var(--gm-accent)}",
      ".gm-crumb .sep{opacity:.5}",
      ".gm-crumb .now{color:var(--gm-ink);font-weight:600}",
      ".gm-back,.gm-x{flex:0 0 auto;display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:6px 13px;",
      "border-radius:10px;border:1px solid var(--gm-line);background:rgba(30,38,74,.5);color:var(--gm-ink);",
      "font:inherit;font-size:12px;letter-spacing:1px;cursor:pointer;transition:.15s}",
      ".gm-back:hover,.gm-x:hover{border-color:var(--gm-accent);color:var(--gm-accent)}",
      ".gm-back[hidden],.gm-x[hidden]{display:none}",
      ".gm-x{width:34px;padding:0;justify-content:center;font-size:14px}",
      ".gm-body{flex:1 1 auto;min-height:0;overflow:auto;overscroll-behavior:contain;padding:14px clamp(16px,2.4vw,30px) 18px}",
      ".gm-body::-webkit-scrollbar{width:10px}",
      ".gm-body::-webkit-scrollbar-track{background:transparent}",
      ".gm-body::-webkit-scrollbar-thumb{background:rgba(120,140,200,.26);border-radius:999px;border:2px solid transparent;background-clip:padding-box}",
      ".gm-body::-webkit-scrollbar-thumb:hover{background:rgba(46,230,246,.45);background-clip:padding-box}",
      ".gm-screen{animation:gmIn .18s ease-out}",
      "@keyframes gmIn{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}",
      ".gm-hero{display:flex;flex-direction:column;gap:10px;margin:4px 0 22px}",
      ".gm-hero h1{margin:0;font-size:clamp(26px,3.4vw,38px);letter-spacing:6px;line-height:1.15;",
      "background:linear-gradient(92deg,#2ee6f6,#8f7bff 55%,#c05cff);-webkit-background-clip:text;background-clip:text;color:transparent}",
      ".gm-hero h1 em{font-style:normal;font-size:12px;letter-spacing:6px;color:var(--gm-dim);-webkit-text-fill-color:var(--gm-dim);margin-left:12px;vertical-align:middle}",
      ".gm-hero p{margin:0;color:var(--gm-dim);font-size:13px;line-height:1.8;max-width:70ch}",
      ".gm-lead{margin:0 0 14px}",
      ".gm-lead h2{margin:0 0 5px;font-size:22px;letter-spacing:3px}",
      ".gm-lead p{margin:0;color:var(--gm-dim);font-size:13px;line-height:1.75;max-width:76ch}",
      ".gm-choices{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:14px}",
      ".gm-choice{position:relative;display:flex;flex-direction:column;gap:8px;text-align:left;padding:24px 24px 22px;",
      "border-radius:18px;border:1px solid var(--gm-line);cursor:pointer;color:var(--gm-ink);font:inherit;",
      "background:linear-gradient(160deg,rgba(34,44,86,.72),rgba(15,19,40,.72));transition:.16s;overflow:hidden}",
      ".gm-choice::after{content:\"\";position:absolute;inset:auto -30% -60% auto;width:220px;height:220px;border-radius:50%;",
      "background:radial-gradient(circle,rgba(46,230,246,.22),transparent 68%);pointer-events:none}",
      ".gm-choice.multi::after{background:radial-gradient(circle,rgba(192,92,255,.24),transparent 68%)}",
      ".gm-choice:hover{border-color:var(--gm-accent);transform:translateY(-2px);box-shadow:0 18px 44px rgba(0,0,0,.42)}",
      ".gm-choice.multi:hover{border-color:var(--gm-accent2)}",
      ".gm-choice:focus-visible{outline:2px solid var(--gm-accent);outline-offset:3px}",
      ".gm-choice-k{font-size:24px;letter-spacing:5px;font-weight:700}",
      ".gm-choice-d{font-size:13px;color:var(--gm-dim);line-height:1.7}",
      ".gm-choice-n{position:absolute;right:18px;top:16px;font-size:12px;letter-spacing:1px;color:var(--gm-dim);",
      "border:1px solid var(--gm-line);border-radius:999px;padding:3px 10px;background:rgba(8,11,24,.45)}",
      "/* 多人的两个角标：真人数 + 联机开发中（虚线黄胶囊，一眼看出联机还没开） */",
      ".gm-choice-tags{position:absolute;right:16px;top:14px;display:flex;gap:6px;align-items:center;flex-wrap:wrap;justify-content:flex-end}",
      ".gm-choice-tags .gm-choice-n{position:static;right:auto;top:auto}",
      ".gm-choice-n.gm-soon{color:#ffe27a;border-style:dashed;border-color:rgba(255,214,64,.6);background:rgba(255,206,64,.10)}",
      ".gm-choice-n.gm-live{color:#7ef0c0;border-style:solid;border-color:rgba(126,240,192,.5);background:rgba(126,240,192,.10)}",
      ".gm-soon-tag{font-style:normal;font-size:11px;letter-spacing:1px;color:#ffe27a;border:1px dashed rgba(255,214,64,.6);",
      "border-radius:999px;padding:2px 9px;margin-left:10px;vertical-align:middle;background:rgba(255,206,64,.10)}",
      ".gm-soon-tag.gm-live-tag{color:#7ef0c0;border-style:solid;border-color:rgba(126,240,192,.5);background:rgba(126,240,192,.10)}",
      ".gm-choice-d b{color:#ffe27a;font-weight:600;white-space:nowrap}",
      ".gm-group{margin:0 0 13px}",
      ".gm-group:last-child{margin-bottom:0}",
      ".gm-group>h3{margin:0 0 3px;font-size:12px;letter-spacing:3px;color:var(--gm-dim);font-weight:600;text-transform:uppercase}",
      ".gm-group>p{margin:0 0 8px;font-size:12px;color:var(--gm-dim);opacity:.86;line-height:1.6}",
      ".gm-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:10px}",
      ".gm-item{position:relative;display:flex;flex-direction:column;gap:4px;text-align:left;padding:12px 15px 13px 14px;",
      "border-radius:13px;border:1px solid var(--gm-line);background:linear-gradient(180deg,rgba(30,38,74,.52),rgba(17,21,42,.52));",
      "color:var(--gm-ink);font:inherit;cursor:pointer;transition:.15s;min-height:72px;overflow:hidden}",
      ".gm-item::before{content:\"\";position:absolute;left:0;top:0;bottom:0;width:3px;background:linear-gradient(180deg,var(--gm-accent),transparent);opacity:.5}",
      ".gm-item:hover{border-color:var(--gm-accent);transform:translateY(-2px);box-shadow:0 12px 30px rgba(0,0,0,.4)}",
      ".gm-item:hover::before{opacity:1}",
      ".gm-item:focus-visible{outline:2px solid var(--gm-accent);outline-offset:3px}",
      ".gm-item b{font-size:16px;letter-spacing:1.5px;padding-right:74px}",
      ".gm-item span{font-size:12px;line-height:1.65;color:var(--gm-dim)}",
      ".gm-item i{position:absolute;right:10px;top:10px;font-style:normal;font-size:10px;letter-spacing:.5px;",
      "color:var(--gm-dim);border:1px solid var(--gm-line);border-radius:999px;padding:2px 8px;background:rgba(8,11,24,.4)}",
      ".gm-item.is-cur{border-color:rgba(46,230,246,.5)}",
      ".gm-item.is-cur i{color:var(--gm-accent);border-color:rgba(46,230,246,.45)}",
      ".gm-item.is-jump::before{background:linear-gradient(180deg,var(--gm-accent2),transparent)}",
      ".gm-item.is-off{cursor:not-allowed;opacity:.55}",
      ".gm-item.is-off:hover{transform:none;border-color:var(--gm-line);box-shadow:none}",
      ".gm-field{display:flex;flex-direction:column;gap:12px;padding:16px;border:1px solid var(--gm-line);",
      "border-radius:14px;background:rgba(15,19,40,.5);max-width:640px}",
      ".gm-field>label{display:flex;align-items:baseline;justify-content:space-between;gap:10px;font-size:12px;letter-spacing:1px;color:var(--gm-dim)}",
      ".gm-field>label b{font-size:16px;color:var(--gm-ink);letter-spacing:0}",
      ".gm-chips{display:flex;flex-wrap:wrap;gap:8px}",
      ".gm-chip{min-width:46px;min-height:36px;padding:0 12px;border-radius:10px;border:1px solid var(--gm-line);",
      "background:rgba(30,38,74,.45);color:var(--gm-ink);font:inherit;font-size:13px;cursor:pointer;transition:.12s}",
      ".gm-chip:hover{border-color:var(--gm-accent)}",
      ".gm-chip.on{border-color:var(--gm-accent);color:#04121b;background:linear-gradient(180deg,#2ee6f6,#1b9ecb);font-weight:700}",
      ".gm-range{width:100%;accent-color:var(--gm-accent);cursor:pointer}",
      ".gm-note{margin:0;font-size:12px;line-height:1.8;color:var(--gm-dim);opacity:.9}",
      "/* 混战开局设置里的在线房间：复用 .gm-field 的盒子，只加输入框/名单 */",
      ".gm-online-form{display:flex;gap:8px;flex-wrap:wrap}",
      ".gm-input{flex:1 1 180px;min-height:38px;padding:0 11px;border-radius:9px;border:1px solid var(--gm-line);",
      "background:rgba(8,11,24,.75);color:var(--gm-ink);font:inherit;font-size:13px;min-width:0}",
      ".gm-input:focus{outline:none;border-color:var(--gm-accent)}",
      ".gm-online-list{display:flex;flex-direction:column;gap:5px;max-height:190px;overflow:auto}",
      ".gm-online-p{display:flex;align-items:center;gap:9px;padding:6px 9px;border-radius:8px;border:1px solid var(--gm-line);",
      "background:rgba(8,11,24,.42);font-size:12px}",
      ".gm-online-p b{flex:1 1 auto;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:13px;letter-spacing:.5px}",
      ".gm-online-p span{font-size:10px;color:var(--gm-dim);border:1px solid var(--gm-line);border-radius:999px;padding:1px 7px}",
      ".gm-online-p i{font-style:normal;font-size:11px;color:var(--gm-dim);min-width:66px;text-align:right}",
      ".gm-online-p.ready i{color:#7ef0c0}",
      ".gm-online-p.me{border-color:rgba(46,230,246,.45)}",
      ".gm-online-p.bot{opacity:.78}",
      "/* 在线混战里暂停/重开会和服务器脱节：跟引擎顶栏共用，直接收掉 */",
      "body.melee-online #btnStart,body.melee-online #btnPause{display:none !important}",
      ".gm-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:16px}",
      ".gm-btn{min-height:42px;padding:10px 20px;border-radius:11px;border:1px solid var(--gm-line);",
      "background:linear-gradient(180deg,#1b2245,#141936);color:var(--gm-ink);font:inherit;font-size:13px;",
      "letter-spacing:1.5px;cursor:pointer;transition:.15s}",
      ".gm-btn:hover{border-color:var(--gm-accent);transform:translateY(-1px)}",
      ".gm-btn.primary{border-color:transparent;background:linear-gradient(180deg,#2ee6f6,#1b9ecb);color:#04121b;font-weight:700}",
      ".gm-btn.danger{border-color:rgba(255,92,122,.5);color:#ff8fa3}",
      ".gm-btn.danger:hover{border-color:#ff5c7a}",
      ".gm-foot{flex:0 0 auto;display:flex;align-items:center;gap:10px;flex-wrap:wrap;padding:12px 18px 14px;",
      "border-top:1px solid var(--gm-line);background:rgba(9,12,26,.55)}",
      ".gm-tip{flex:1 1 auto;font-size:11px;letter-spacing:.5px;color:var(--gm-dim);min-width:0}",
      ".gm-tip kbd{font:inherit;font-size:11px;border:1px solid var(--gm-line);border-radius:5px;padding:0 5px;margin:0 2px;color:var(--gm-ink)}",
      ".gm-foot .gm-btn{min-height:34px;padding:6px 13px;font-size:12px;letter-spacing:1px}",
      ".gm-modal{position:absolute;inset:0;z-index:5;display:flex;align-items:center;justify-content:center;padding:18px;",
      "background:rgba(4,6,14,.7);-webkit-backdrop-filter:blur(3px);backdrop-filter:blur(3px)}",
      ".gm-modal.hide{display:none}",
      ".gm-modal-box{width:min(420px,100%);padding:22px;border-radius:18px;border:1px solid var(--gm-line);",
      "background:linear-gradient(180deg,rgba(24,30,58,.99),rgba(13,17,34,.99));box-shadow:0 30px 90px rgba(0,0,0,.7)}",
      ".gm-modal-box b{display:block;font-size:17px;letter-spacing:2px;margin-bottom:8px}",
      ".gm-modal-box p{margin:0 0 18px;font-size:13px;line-height:1.8;color:var(--gm-dim)}",
      ".gm-modal-box .gm-actions{margin-top:0}",
      ".gm-toast{position:absolute;left:50%;bottom:74px;transform:translateX(-50%);z-index:6;max-width:86%;",
      "padding:9px 16px;border-radius:999px;border:1px solid var(--gm-line);background:rgba(12,16,34,.96);",
      "font-size:12px;letter-spacing:1px;color:var(--gm-ink);box-shadow:0 12px 34px rgba(0,0,0,.5);",
      "opacity:0;pointer-events:none;transition:opacity .18s ease}",
      ".gm-toast.show{opacity:1}",
      ".gm-home{flex:0 0 auto}",
      "body.gm-open{overflow:hidden}",
      "/* 从菜单里打开「键位 / 设置」：让设置弹窗盖在菜单层上面 */",
      "body.gm-open .mask{z-index:60}",
      "@media (max-width:640px){",
      ".gm-card{border-radius:16px}",
      ".gm-top{padding:10px 12px}",
      ".gm-body{padding:16px 12px 18px}",
      ".gm-foot{padding:10px 12px 12px}",
      ".gm-choice{padding:18px 16px}",
      ".gm-choice-k{font-size:20px;letter-spacing:3px}",
      ".gm-grid{grid-template-columns:1fr}",
      ".gm-hero h1{letter-spacing:3px}",
      ".gm-hero h1 em{display:block;margin:4px 0 0}",
      "}"
    ].join("\n");
    var s = document.createElement("style");
    s.id = STYLE_ID;
    s.textContent = css;
    document.head.appendChild(s);
  }

  /* ---------- 3. 状态 ---------- */
  var layer = null, bodyEl = null, crumbEl = null, backEl = null, closeEl = null, tipEl = null;
  var toastEl = null, toastTimer = 0, confirmEl = null, confirmTextEl = null;
  var stack = ["root"];
  var openState = false;
  var meleeCount = parseInt(storeGet(MELEE_COUNT_KEY, "4"), 10) || 4;
  if (meleeCount < 3) meleeCount = 3;
  if (meleeCount > 8) meleeCount = 8;
  var meleePps = 1.2;
  /* 非玩家页：菜单只是盖在上面，开菜单时顺手把对局暂停，关掉再恢复（不弹暂停遮罩） */
  var pausedByMenu = false;
  function pauseBackdrop() {
    if (IS_PLAYER) return;
    try {
      if (!paused && running && !over) { paused = true; pausedByMenu = true; }
    } catch (e) {}
  }
  function resumeBackdrop() {
    if (!pausedByMenu) return;
    pausedByMenu = false;
    try { paused = false; } catch (e) {}
  }

  function isOpen() { return openState; }
  function topScreen() { return stack[stack.length - 1] || "root"; }

  /* ---------- 4. 建 DOM ---------- */
  function build() {
    if (layer) return;
    injectStyle();
    layer = document.createElement("div");
    layer.className = "gm hide";
    layer.id = "gm";
    layer.setAttribute("role", "dialog");
    layer.setAttribute("aria-modal", "true");
    layer.setAttribute("aria-label", "主菜单");
    layer.innerHTML = [
      '<div class="gm-card">',
      '  <div class="gm-top">',
      '    <button class="gm-back" id="gmBack" data-act="back" hidden>← 返回</button>',
      '    <div class="gm-crumb" id="gmCrumb"></div>',
      '    <button class="gm-x" id="gmClose" data-act="close" hidden title="关闭菜单（回到正在进行的对局）">✕</button>',
      '  </div>',
      '  <div class="gm-body" id="gmBody"></div>',
      '  <div class="gm-foot">',
      '    <span class="gm-tip" id="gmTip"></span>',
      '    <button class="gm-btn" data-act="settings">键位 / 设置</button>',
      '    <button class="gm-btn" data-act="records">本地记录</button>',
      '  </div>',
      '</div>',
      '<div class="gm-modal hide" id="gmConfirm">',
      '  <div class="gm-modal-box">',
      '    <b>放弃本局并返回主菜单？</b>',
      '    <p id="gmConfirmText">当前对局不会计入本地记录，进度会丢失。</p>',
      '    <div class="gm-actions">',
      '      <button class="gm-btn primary" data-act="confirm-yes">放弃并返回</button>',
      '      <button class="gm-btn" data-act="confirm-no">继续游戏</button>',
      '    </div>',
      '  </div>',
      '</div>',
      '<div class="gm-toast" id="gmToast"></div>'
    ].join("\n");
    document.body.appendChild(layer);

    bodyEl = byId("gmBody");
    crumbEl = byId("gmCrumb");
    backEl = byId("gmBack");
    closeEl = byId("gmClose");
    tipEl = byId("gmTip");
    toastEl = byId("gmToast");
    confirmEl = byId("gmConfirm");
    confirmTextEl = byId("gmConfirmText");

    layer.addEventListener("click", onClick);
    layer.addEventListener("input", onInput);
    layer.addEventListener("change", onChange);
    /* 点空白处：非玩家页（对局还在后台跑）关掉菜单；玩家页不响应，避免误触退出又没进度 */
    layer.addEventListener("mousedown", function (e) {
      if (e.target === layer && canClose()) closeMenu();
    });
  }

  /* ---------- 5. 事件分发 ---------- */
  function onClick(e) {
    var el = e.target && e.target.closest ? e.target.closest("[data-act]") : null;
    if (!el || !layer.contains(el)) return;
    var act = el.getAttribute("data-act");
    if (act === "back") { back(); return; }
    if (act === "close") { closeMenu(); return; }
    if (act === "home") { openMenu("root"); return; }
    if (act === "crumb") { goTo(el.getAttribute("data-screen")); return; }
    if (act === "go") { goTo(el.getAttribute("data-screen")); return; }
    if (act === "mode") { pickModeItem(el); return; }
    if (act === "count") { setMeleeCount(parseInt(el.getAttribute("data-val"), 10)); return; }
    if (act === "melee-start") { startMelee(); return; }
    if (act === "online-join") { joinOnline(); return; }
    if (act === "online-new-window") {
      try { window.open(location.href.split("#")[0], "_blank"); } catch (e) {}
      return;
    }
    if (act === "online-ready") { try { if (window.Online && Online.toggleReady) Online.toggleReady(); } catch (e) {} return; }
    if (act === "online-leave") { try { if (window.Online && Online.leave) Online.leave(true); } catch (e) {} render(); return; }
    if (act === "online-bot") {
      var onNow = onlineStateSafe();
      var base = (onNow && onNow.live && onNow.targetPlayers) ? (onNow.targetPlayers | 0) : meleeCount;
      if (base >= 8) { toast("最多 8 人"); return; }
      setMeleeCount(base + 1);
      return;
    }
    if (act === "vpreset") { setVsPreset(el.getAttribute("data-val")); return; }
    if (act === "versus-start") { startVersus(); return; }
    if (act === "soon") { toast(el.getAttribute("data-msg") || "这个玩法还在开发中"); return; }
    if (act === "settings") { openSettings("keys"); return; }
    if (act === "records") { openSettings("record"); return; }
    if (act === "confirm-yes") { confirmYes(); return; }
    if (act === "confirm-no") { confirmNo(); return; }
  }
  function onInput(e) {
    if (!e.target) return;
    if (e.target.id === "gmPps") {
      meleePps = clampPps(parseFloat(e.target.value));
      var v = byId("gmPpsVal");
      if (v) v.textContent = meleePps.toFixed(1);
    } else if (e.target.id === "gmVPps") {
      vsPps = clampPps(parseFloat(e.target.value));
      var vv = byId("gmVPpsVal");
      if (vv) vv.textContent = vsPps.toFixed(1) + " 块/秒";
    }
  }
  function onChange(e) {
    if (!e.target) return;
    if (e.target.id === "gmPps") {
      pushMeleeToPage();
      try { if (window.Online && Online.isOn) Online.setTarget(meleeCount, meleePps); } catch (err) {}
    }
    else if (e.target.id === "gmVPps") pushVersusToPage();
  }
  function clampPps(v) {
    if (!isFinite(v) || v <= 0) return 1.2;
    return Math.max(0.2, Math.min(8, Math.round(v * 10) / 10));
  }

  /* ---------- 6. 打开 / 关闭 / 层级 ---------- */
  function leaveRoomOnNavigate() {
    try { if (window.Online && Online.isOn && Online.isOn()) Online.leave(true); } catch (e) {}
  }
  function openMenu(screen) {
    build();
    screen = SCREENS[screen] ? screen : "root";
    if (screen !== "melee") leaveRoomOnNavigate();
    stack = (screen === "root") ? ["root"] : (screen === "melee" ? ["root", "multi", "melee"] :
      (screen === "versus" ? ["root", "solo", "versus"] : ["root", screen]));
    confirmEl.classList.add("hide");
    layer.classList.remove("gm-asking");
    layer.classList.remove("hide");
    openState = true;
    document.body.classList.add("gm-open");
    /* 主菜单遮住顶栏：顶栏那个「← 主菜单」按钮此刻没有意义 */
    syncHomeButton();
    pauseBackdrop();
    render();
  }
  function closeMenu() {
    if (!layer || !openState) return;
    stopOnlineTicker();
    openState = false;
    layer.classList.add("hide");
    layer.classList.remove("gm-asking");
    confirmEl.classList.add("hide");
    document.body.classList.remove("gm-open");
    syncHomeButton();
    resumeBackdrop();
  }
  function goTo(screen) {
    if (!SCREENS[screen]) return;
    if (topScreen() === "melee" && screen !== "melee") leaveRoomOnNavigate();
    if (screen === "root") stack = ["root"];
    else if (screen === "melee") stack = ["root", "multi", "melee"];
    else if (screen === "versus") stack = ["root", "solo", "versus"];
    else if (stack.indexOf(screen) >= 0) stack = stack.slice(0, stack.indexOf(screen) + 1);
    else stack = ["root", screen];
    render();
  }
  function back() {
    if (stack.length > 1) {
      if (topScreen() === "melee") leaveRoomOnNavigate();
      stack.pop(); render();
    }
  }
  /* 非玩家页：菜单只是盖在上面，对局还在后台 → 允许「关闭菜单」 */
  function canClose() { return !IS_PLAYER; }

  /* ---------- 7. 渲染 ---------- */
  function crumbHTML() {
    var names = { root: "主菜单", solo: "单人模式", multi: "多人模式", melee: "混战 · 开局设置", versus: "人机对战 · 开局设置" };
    var html = [];
    for (var i = 0; i < stack.length; i++) {
      var sc = stack[i];
      if (i) html.push('<span class="sep">›</span>');
      if (i === stack.length - 1) html.push('<span class="now">' + txt(names[sc] || sc) + "</span>");
      else html.push('<button data-act="crumb" data-screen="' + sc + '">' + txt(names[sc] || sc) + "</button>");
    }
    return html.join("");
  }
  function render() {
    if (!openState) return;
    stopOnlineTicker();
    var sc = topScreen();
    crumbEl.innerHTML = crumbHTML();
    backEl.hidden = stack.length <= 1;
    closeEl.hidden = !canClose();
    tipEl.innerHTML = stack.length > 1
      ? '<kbd>Esc</kbd> 返回上一级 · 当前页面：' + txt(PAGE_NAME)
      : (IS_PLAYER ? '当前页面：' + txt(PAGE_NAME) + ' · 游戏中按顶栏「← 主菜单」可随时退出' 
                   : '当前页面：' + txt(PAGE_NAME) + ' · 菜单下面这局还在跑，点 ✕ 或空白处可关掉菜单');
    bodyEl.scrollTop = 0;
    if (sc === "solo") bodyEl.innerHTML = renderSolo();
    else if (sc === "multi") bodyEl.innerHTML = renderMulti();
    else if (sc === "melee") { bodyEl.innerHTML = renderMelee(); startOnlineTicker(); }
    else if (sc === "versus") bodyEl.innerHTML = renderVersus();
    else bodyEl.innerHTML = renderRoot();
  }

  function renderRoot() {
    var online = onlineReady();
    var multiTags = online
      ? '<span class="gm-choice-n">真人 2 人以上</span><span class="gm-choice-n gm-live">可加在线房间</span>'
      : '<span class="gm-choice-n">真人 2 人以上</span><span class="gm-choice-n gm-soon">联机开发中</span>';
    var multiDesc = online
      ? '混战：你 + BOT 补位；在玩家页的混战开局设置里可以<b>加入在线房间</b>，真人同场，空位仍由 BOT 补。'
      : '混战：多块场地同场竞技，被顶出即淘汰。现在是你 + BOT 补位，<b>联机开发中</b>（接入统一服务器后真人同场）';
    return [
      '<div class="gm-screen">',
      '  <div class="gm-hero">',
      '    <h1>方块狂潮 <em>BLOCKFALL</em></h1>',
      '    <p>先按<b>真人数</b>选：只有你一个真人，还是多人同场。选完再挑具体玩法。',
      '      任何页面、任何时刻都能回主菜单；二级菜单可以一级一级退回去。</p>',
      '  </div>',
      '  <div class="gm-choices">',
      '    <button class="gm-choice solo" data-act="go" data-screen="solo">',
      '      <span class="gm-choice-n">真人 1 人</span>',
      '      <span class="gm-choice-k">单人模式</span>',
      '      <span class="gm-choice-d">马拉松 · 练习 · 人机对战 · 反噬 / 核弹 / 垃圾训练，还有实验室与挖掘</span>',
      '    </button>',
      '    <button class="gm-choice multi" data-act="go" data-screen="multi">',
      '      <span class="gm-choice-tags">' + multiTags + '</span>',
      '      <span class="gm-choice-k">多人模式</span>',
      '      <span class="gm-choice-d">' + multiDesc + '</span>',
      '    </button>',
      '  </div>',
      '</div>'
    ].join("\n");
  }

  function itemHTML(it, opts) {
    opts = opts || {};
    /* 目录里不带 page 的条目都属于玩家页（方块狂潮） */
    var target = it.page || "player";
    var isCur = target === CUR;
    var jump = target !== CUR;
    /* online 条目已并入「混战」开局设置；这里保留 soon 判断给以后可能加的条目。 */
    var soon = !!it.off;
    var cls = "gm-item";
    if (soon) cls += " is-off";
    if (isCur && !soon) cls += " is-cur";
    if (jump) cls += " is-jump";
    var attrs = ' class="' + cls + '"';
    if (soon) {
      attrs += ' data-act="soon" data-msg="' + txt(it.name + "还在开发中：" + it.desc) + '"';
    } else if (opts.act === "go") {
      attrs += ' data-act="go" data-screen="' + txt(it.go) + '"';
    } else {
      attrs += ' data-act="mode" data-mode="' + txt(it.id) + '" data-target="' + txt(target) + '"';
    }
    /* 跨页条目在角标上加一个 ↗：点下去会切到另一个页面 */
    var tag = (it.tag || (isCur ? "当前页" : "")) + (jump ? " ↗" : "");
    return [
      "<button" + attrs + ">",
      "  <b>" + txt(it.name) + "</b>",
      "  <span>" + txt(it.desc) + "</span>",
      "  <i>" + txt(tag) + "</i>",
      "</button>"
    ].join("");
  }

  function renderSolo() {
    var html = [
      '<div class="gm-screen">',
      '  <div class="gm-lead">',
      '    <h2>单人模式</h2>',
      '    <p>这里的每一局都只有你一个真人。想和别人同场，回上一级选「多人模式」。</p>',
      '  </div>'
    ];
    for (var i = 0; i < SOLO_GROUPS.length; i++) {
      var g = SOLO_GROUPS[i];
      html.push('<div class="gm-group">');
      html.push("<h3>" + txt(g.title) + "</h3>");
      if (g.note) html.push("<p>" + txt(g.note) + "</p>");
      html.push('<div class="gm-grid">');
      for (var j = 0; j < g.items.length; j++) html.push(itemHTML(g.items[j]));
      html.push("</div></div>");
    }
    html.push("</div>");
    return html.join("\n");
  }

  function renderMulti() {
    var online = onlineReady();
    var html = [
      '<div class="gm-screen">',
      '  <div class="gm-lead">',
      '    <h2>多人模式 ' + (online
        ? '<span class="gm-soon-tag gm-live-tag">可加在线房间</span>'
        : '<span class="gm-soon-tag">联机开发中</span>') + '</h2>',
      '    <p>多人混战：多块场地同时落块，消行攻击随机送给存活对手，被顶出即淘汰。',
      online
        ? '      进「混战」的开局设置即可加入在线房间（先双击根目录 <b>联机测试.cmd</b>）；'
          + '人数里空出的位置由 BOT 补，BOT 用原来的对手速度。'
        : '      现在除了你以外的玩家暂时由 BOT 补位；<b>真人联机还在开发中</b>，接入统一服务器之后就能真人同场。</p>',
      '  </div>',
      '  <div class="gm-grid">'
    ];
    for (var i = 0; i < MULTI_ITEMS.length; i++) html.push(itemHTML(MULTI_ITEMS[i], { act: "go" }));
    html.push("</div></div>");
    return html.join("\n");
  }

  function onlineStateSafe() {
    try { return (IS_PLAYER && window.Online && isFunction(window.Online.state)) ? window.Online.state() : null; }
    catch (e) { return null; }
  }
  function onlinePhaseText(on) {
    if (!on) return "未加入";
    if (on.lost) return on.serverGone ? "服务器已重启" : "连接中断，正在重试…";
    if (on.phase === "waiting") {
      var ready = (on.players || []).filter(function (p) { return !p.bot && p.ready; }).length;
      return "等待准备 · " + ready + "/" + (on.humans || 0) + " 真人已准备";
    }
    if (on.phase === "countdown") return "全员准备 · " + Math.max(1, Math.ceil((on.phaseLeft || 0) / 1000)) + " 秒后开始";
    if (on.phase === "playing") return on.you && on.you.inRound ? "对局中" : "本局进行中 · 等下一局";
    if (on.phase === "ended") return "本局结束";
    return "未加入";
  }
  function onlineReadyCount(on) {
    return (on.players || []).filter(function (p) { return !p.bot && p.ready; }).length;
  }
  function renderOnlineBox(on) {
    if (!onlineReady()) return "";
    var joined = !!(on && on.live);
    if (!joined) {
      var cfg = { server: "", name: "" };
      try { cfg = (window.Online && Online.config) ? Online.config() : cfg; } catch (e) {}
      /* 重渲染（改人数 / 改 PPS 都会 render）时不要丢掉用户刚输入、还没加入的服务器/名字 */
      var svEl = byId("gmOnlineServer"), nmEl = byId("gmOnlineName");
      var serverVal = svEl ? svEl.value : cfg.server;
      var nameVal = nmEl ? nmEl.value : cfg.name;
      return [
        '<div class="gm-field gm-online">',
        '  <label>在线房间<b id="gmOnlinePhase">未加入</b></label>',
        '  <div class="gm-online-form">',
        '    <input class="gm-input" id="gmOnlineServer" spellcheck="false" autocomplete="off" placeholder="http://127.0.0.1:8787" value="' + txt(serverVal) + '">',
        '    <input class="gm-input" id="gmOnlineName" maxlength="12" spellcheck="false" autocomplete="off" placeholder="你的名字" value="' + txt(nameVal) + '">',
        '    <button class="gm-btn" data-act="online-join">加入房间</button>',
        '    <button class="gm-btn" data-act="online-new-window">再开一个窗口</button>',
        '  </div>',
        '  <p class="gm-note">先双击根目录 <b>联机测试.cmd</b> 起服务器。加入后真人同场；',
        '    人数里空出的位置由 BOT 补（BOT 用下面的「对手速度」打）。',
        '    不加入也能直接开始离线混战。</p>',
        '</div>'
      ].join("\n");
    }
    var rows = [];
    var list = on.players || [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var tag = p.id === (on.me && on.me.id) ? "你" : (p.bot ? "BOT" : "真人");
      var st = p.place ? ("第 " + p.place + " 名") : (p.ready ? "✓ 已准备" : "等待准备");
      if (!p.inRound) st = "等下一局";
      rows.push('<div class="gm-online-p' + (p.ready ? " ready" : "") + (p.bot ? " bot" : "") + (p.id === (on.me && on.me.id) ? " me" : "") + '">' +
        '<b>' + txt(p.name) + '</b><span>' + tag + '</span><i>' + txt(st) + '</i></div>');
    }
    var fill = on.botFill || 0;
    if (on.phase === "waiting" && fill > 0) {
      for (var b = 0; b < fill; b++) {
        rows.push('<div class="gm-online-p bot"><b>BOT-' + (b + 1) + '</b><span>BOT</span><i>开局补位</i></div>');
      }
    }
    var readyTxt = (on.you && on.you.ready) ? "取消准备" : "我准备好了";
    var readyDisabled = on.phase !== "waiting" || !on.you || !on.you.inRound;
    return [
      '<div class="gm-field gm-online">',
      '  <label>在线房间<b id="gmOnlinePhase">' + txt(onlinePhaseText(on)) + '</b></label>',
      '  <div class="gm-online-list">' + rows.join("") + '</div>',
      '  <p class="gm-note">真人 <b>' + (on.humans | 0) + '</b> · BOT <b>' + (on.botFill | 0) + '</b> · 总人数 <b>' + (on.targetPlayers | 0) + '</b>。',
      '    人数空位由 BOT 补；全员准备后 3 秒倒计时开局。</p>',
      '  <div class="gm-actions">',
      '    <button class="gm-btn primary" id="gmOnlineReady" data-act="online-ready"' + (readyDisabled ? " disabled" : "") + '>' + readyTxt + '</button>',
      '    <button class="gm-btn" data-act="online-bot"' + (on.targetPlayers >= 8 ? " disabled" : "") + '>＋ 添加 BOT</button>',
      '    <button class="gm-btn" data-act="online-leave">离开房间</button>',
      '  </div>',
      '</div>'
    ].join("\n");
  }
  var onlineTicker = 0;
  function stopOnlineTicker() {
    if (onlineTicker) { clearInterval(onlineTicker); onlineTicker = 0; }
  }
  function updateOnlineTicker() {
    var on = onlineStateSafe();
    var el = byId("gmOnlinePhase");
    if (el && on) el.textContent = onlinePhaseText(on);
    var btn = byId("gmOnlineReady");
    if (btn && on) {
      btn.textContent = (on.you && on.you.ready) ? "取消准备" : "我准备好了";
      btn.disabled = on.phase !== "waiting" || !on.you || !on.you.inRound;
    }
  }
  function startOnlineTicker() {
    stopOnlineTicker();
    if (!onlineReady()) return;
    onlineTicker = setInterval(updateOnlineTicker, 250);
  }
  function onOnlineChange(kind) {
    if (!openState || topScreen() !== "melee") return;
    if (kind === "tick") { updateOnlineTicker(); return; }
    render();
  }

  function renderMelee() {
    syncMeleeFromPage();
    var on = onlineStateSafe();
    var joined = !!(on && on.live);
    /* 房间里以服务器 targetPlayers 为准（别人也可能改人数）；离线用本地设置 */
    var shownCount = (joined && on.targetPlayers) ? (on.targetPlayers | 0) : meleeCount;
    var nums = ["3", "4", "5", "6", "7", "8"];
    var chips = [];
    for (var i = 0; i < nums.length; i++) {
      var n = parseInt(nums[i], 10);
      chips.push('<button class="gm-chip' + (n === shownCount ? " on" : "") + '" data-act="count" data-val="' + n + '">' + n + " 人</button>");
    }
    var actions;
    if (joined) {
      actions = [
        '    <button class="gm-btn" data-act="online-leave">离开房间</button>',
        '    <button class="gm-btn" data-act="back">返回</button>'
      ];
    } else {
      actions = [
        '    <button class="gm-btn primary" data-act="melee-start">开始混战（' + meleeCount + ' 人）</button>',
        '    <button class="gm-btn" data-act="back">返回</button>'
      ];
    }
    return [
      '<div class="gm-screen">',
      '  <div class="gm-lead">',
      '    <h2>混战 · 开局设置</h2>',
      '    <p>你自己的场地和其它模式一样大；其余 ' + (shownCount - 1) + ' 块场地排在右边。',
      '      对手会随机用不同 BOT（DeepSeek-Quad / Hydrogen-TSpin / DeepSeek-Zero）。',
      onlineReady() ? '      <b>加入在线房间</b>后真人同场，空位仍由 BOT 补。' : '',
      '    </p>',
      '  </div>',
      '  <div class="gm-field">',
      '    <label>总人数（真人 + BOT 补位）<b>' + shownCount + ' 人</b></label>',
      '    <div class="gm-chips">' + chips.join("") + "</div>",
      '    <label>对手速度（BOT）<b id="gmPpsVal">' + meleePps.toFixed(1) + " 块/秒</b></label>",
      '    <input class="gm-range" id="gmPps" type="range" min="0.2" max="8" step="0.1" value="' + meleePps.toFixed(1) + '">',
      '    <p class="gm-note">速度只限制 BOT「下一块开始输入」的时间，出块与消行动画不受影响；',
      '      你自己的手感完全按设置里的 DAS / ARR / SDF。攻击有 500ms 生效延迟，期间消行仍可抵消。</p>',
      '  </div>',
      renderOnlineBox(on),
      '  <div class="gm-actions">',
      actions.join("\n"),
      '  </div>',
      '</div>'
    ].join("\n");
  }

  /* ---------- 8. 玩法启动 ---------- */
  function pickModeItem(el) {
    var mode = el.getAttribute("data-mode") || "";
    var target = el.getAttribute("data-target") || CUR;
    if (!mode) return;
    if (target !== CUR) {
      /* 跨页：别页的玩法直接跳过去；玩家页的玩法带上 #play= / #menu=，落地就进入 */
      if (target === "player") {
        location.href = PAGES.player.file +
          (mode === "melee" ? "#menu=melee" : (mode === "versus" ? "#menu=versus" : "#play=" + mode));
      } else {
        location.href = PAGES[target].file;
      }
      return;
    }
    if (mode === "melee") { goTo("melee"); return; }
    if (mode === "versus") { goTo("versus"); return; }
    if (!IS_PLAYER) {
      /* 当前页自己的玩法卡片：菜单只是盖在上面，关掉就回到原来那局 */
      if (target === CUR && mode === CUR) { closeMenu(); return; }
      /* 当前页不是玩家页，却点了玩家页的玩法：跳过去 */
      location.href = PAGES.player.file + "#menu=solo";
      return;
    }
    startPlayerMode(mode);
  }

  function startPlayerMode(mode) {
    closeMenu();
    try { if (window.Online && isFunction(window.Online.isOn) && window.Online.isOn()) window.Online.quit(true); } catch (e) {}
    try { if (window.Melee && window.Melee.isOn()) window.Melee.leave(); } catch (e) {}
    try { if (isFunction(bfEvalHide)) bfEvalHide(); } catch (e) {}
    var t = 0;
    if (mode === "marathon" || mode === "practice" || mode === "versus" || mode === "backfire" || mode === "nuke" || mode === "master") {
      try { pickMode(mode); t = 1; } catch (e) {}
    } else if (mode === "garbage") {
      /* 垃圾训练 = 反噬练习 + 固定波次垃圾（引擎看 window.__garbageTrain） */
      try { pickMode("backfire"); } catch (e) {}
      window.__garbageTrain = true;
      t = 1;
    }
    if (!t) return;
    try { if (typeof window.startWithCountdown === "function") window.startWithCountdown(); else start(); } catch (e) {}
  }

  function syncMeleeFromPage() {
    var pin = byId("ovMeleePps");
    if (pin) {
      var v = parseFloat(pin.value);
      if (isFinite(v) && v > 0) meleePps = clampPps(v);
    }
    var sel = byId("ovMeleeCount");
    if (sel) {
      var c = parseInt(sel.value, 10);
      if (c >= 3 && c <= 8) meleeCount = c;
    }
  }
  function setMeleeCount(n) {
    if (!isFinite(n)) return;
    meleeCount = Math.max(3, Math.min(8, n | 0));
    storeSet(MELEE_COUNT_KEY, meleeCount);
    var sel = byId("ovMeleeCount");
    if (sel) sel.value = String(meleeCount);
    try { if (window.Online && Online.isOn) Online.setTarget(meleeCount, meleePps); } catch (e) {}
    render();
  }
  /* 把菜单里的选择写回开始遮罩里那两个控件（melee.js 读的是它们，也是存档来源） */
  function pushMeleeToPage() {
    var sel = byId("ovMeleeCount");
    if (sel) sel.value = String(meleeCount);
    var pin = byId("ovMeleePps");
    if (pin) {
      pin.value = meleePps.toFixed(1);
      try { pin.dispatchEvent(new Event("change", { bubbles: false })); } catch (e) {}
    }
    storeSet(MELEE_COUNT_KEY, meleeCount);
  }
  function joinOnline() {
    var s = (byId("gmOnlineServer") || {}).value || "";
    var n = (byId("gmOnlineName") || {}).value || "";
    if (!window.Online || !isFunction(window.Online.join)) { toast("在线房间只在玩家页可用"); return; }
    var r = window.Online.join(s, n, meleeCount, meleePps);
    if (r && r.then) r.then(function (res) {
      if (res && !res.ok) toast("加入失败：" + (res.error || "未知错误"));
      else { render(); startOnlineTicker(); }
    });
  }

  function startMelee() {
    pushMeleeToPage();
    closeMenu();
    try { if (window.Online && isFunction(window.Online.isOn) && window.Online.isOn()) window.Online.quit(true); } catch (e) {}
    try { if (window.Melee && window.Melee.isOn()) window.Melee.leave(); } catch (e) {}
    if (!IS_PLAYER) { location.href = PAGES.player.file + "#menu=melee"; return; }
    var go = function(){
      try { window.Melee.enter(meleeCount); } catch (e) {
        try { pickMode("versus"); start(); } catch (e2) {}
      }
    };
    /* 离线混战：倒计时交给 Melee.start（复用引擎 start(true)+runCountdown，
       先 reset 空场、建好对手面板，倒计时结束才统一出第一块）。 */
    if (window.Melee && isFunction(window.Melee.start)) {
      try { window.Melee.start(meleeCount); }
      catch (e) { try { pickMode("versus"); start(); } catch (e2) {} }
      return;
    }
    if (typeof window.runCountdown === "function") window.runCountdown(go, "混战");
    else go();
  }

  /* ---------- 人机对战 · 开局设置（规则预设） ---------- */
  function versusPresetsSafe() {
    try { if (typeof versusPresets === "function") return versusPresets(); } catch (e) {}
    /* 兜底：引擎函数不可用时也能渲染页面（正常情况下走引擎的 VERSUS_PRESETS） */
    return [
      { id: "lead", name: "领先 2 块", sub: "BOT 先放", spawn: "任一方多 2 块 → 该方延迟出块，等对手追上", field: "0G · 锁定/重置无限", bot: "BOT 开局即行动，所有动作统一 30ms 节拍", metricName: "攻/行" },
      { id: "pps", name: "PPS 控速", sub: "混战同规则", spawn: "不按块数停顿，双方各自出块", field: "1 级 1000ms/格 · 锁定 500ms · 重置 15 次", bot: "按平均 PPS 推后下一块的输入", metricName: "攻/分" },
      { id: "alt", name: "绝对回合制", sub: "玩家先放", spawn: "玩家→BOT 严格轮转，非当前方延迟出块", field: "0G · 锁定/重置无限", bot: "只在自己的回合行动", metricName: "攻/行" }
    ];
  }
  function syncVersusFromPage() {
    try { if (typeof versusPreset === "function") vsPresetId = versusPreset(); } catch (e) {}
    try { if (typeof versusPps === "function") vsPps = versusPps(); } catch (e) {}
  }
  function pushVersusToPage() {
    try { tune.versusPreset = vsPresetId; tune.versusPps = vsPps; saveTune(); } catch (e) {}
    try { if (typeof window.__versusPresetSync === "function") window.__versusPresetSync(); } catch (e) {}
  }
  function setVsPreset(id) {
    var list = versusPresetsSafe();
    for (var i = 0; i < list.length; i++) if (list[i].id === id) { vsPresetId = id; break; }
    pushVersusToPage();
    render();
  }
  function startVersus() {
    pushVersusToPage();
    startPlayerMode("versus");
  }
  function renderVersus() {
    syncVersusFromPage();
    var list = versusPresetsSafe();
    var cur = list[0], cards = [];
    for (var i = 0; i < list.length; i++) {
      var p = list[i], on = p.id === vsPresetId;
      if (on) cur = p;
      cards.push('<button class="gm-item' + (on ? " is-cur" : "") + '" data-act="vpreset" data-val="' + txt(p.id) + '">' +
        "<b>" + txt(p.name) + (p.sub ? (" · " + txt(p.sub)) : "") + "</b>" +
        "<span>" + txt(p.spawn) + "；场地：" + txt(p.field || "") + "；BOT：" + txt(p.bot) + "</span>" +
        "<i>" + (on ? "已选 · " : "") + txt(p.metricName) + "</i></button>");
    }
    return [
      '<div class="gm-screen">',
      '  <div class="gm-lead">',
      '    <h2>人机对战 · 开局设置</h2>',
      '    <p>三种规则预设只改「出块 / BOT 输入节奏」与结算指标；攻击、消行、0G、锁定、垃圾规则完全一致。',
      '      BOT 本体的选择在游戏内「对手 AI」卡片（Cold Clear / DeepSeek-Quad / Hydrogen-TSpin / DeepSeek-Zero）。</p>',
      '  </div>',
      '  <div class="gm-field">',
      '    <label>规则预设<b id="gmVPresetVal">' + txt((cur && cur.name) || "") + '</b></label>',
      '    <div class="gm-grid">' + cards.join("") + '</div>',
      '    <label>PPS 控速：BOT 速度<b id="gmVPpsVal">' + vsPps.toFixed(1) + ' 块/秒</b></label>',
      '    <input class="gm-range" id="gmVPps" type="range" min="0.2" max="8" step="0.1" value="' + vsPps.toFixed(1) + '">',
      '    <p class="gm-note">PPS 只限制 BOT「下一块开始输入」的时间，出块 / 消行不延迟（和混战同规则）；你自己的手感不变。</p>',
      '  </div>',
      '  <div class="gm-actions">',
      '    <button class="gm-btn primary" data-act="versus-start">开始人机对战</button>',
      '    <button class="gm-btn" data-act="back">返回</button>',
      '  </div>',
      '</div>'
    ].join("\n");
  }

  /* ---------- 9. 退出对局回主菜单 ---------- */
  function requestHome() {
    if (IS_PLAYER && gameLive()) { askConfirm(); return; }
    openMenu("root");
  }
  /* 先只弹确认框（菜单卡片先不展开）：选「继续游戏」就回到原处，不丢进度 */
  function askConfirm() {
    build();
    layer.classList.remove("hide");
    layer.classList.add("gm-asking");
    confirmEl.classList.remove("hide");
    try {
      confirmTextEl.textContent = paused
        ? "本局已暂停。放弃后这一局不会计入本地记录，进度会丢失。"
        : "当前对局不会计入本地记录，进度会丢失。";
    } catch (e) {}
    openState = true;
    document.body.classList.add("gm-open");
    syncHomeButton();
  }
  function confirmYes() {
    confirmEl.classList.add("hide");
    layer.classList.remove("gm-asking");
    abandonPlayerRun();
    openMenu("root");
  }
  function confirmNo() {
    confirmEl.classList.add("hide");
    layer.classList.remove("gm-asking");
    if (IS_PLAYER) { closeMenu(); return; }
    /* 非玩家页：本来就是盖在对局上，确认框收掉后菜单继续用 */
    if (stack.length) render();
  }
  /* 玩家页放弃本局：停掉引擎循环 / 混战 / 音效，清掉场上的临时面板 */
  function abandonPlayerRun() {
    try { if (window.Online && isFunction(window.Online.isOn) && window.Online.isOn()) window.Online.quit(true); } catch (e) {}
    try { if (window.Melee && window.Melee.isOn()) window.Melee.leave(); } catch (e) {}
    try { if (isFunction(bfEvalHide)) bfEvalHide(); } catch (e) {}
    try { if (isFunction(clearInputState)) clearInputState(); } catch (e) {}
    try { over = true; running = false; paused = false; cur = null; } catch (e) {}
    try { if (typeof rafId !== "undefined" && rafId) { cancelAnimationFrame(rafId); rafId = 0; } } catch (e) {}
    try { if (isFunction(hideOverlay)) hideOverlay(); } catch (e) {}
    if (IS_PLAYER) {
      /* 玩家页：菜单打开时那局已经被放弃了，把对战相关的 body 类清掉 */
      try { document.body.classList.remove("versus", "melee", "solo-bf", "solo-nuke"); } catch (e) {}
    }
    try { if (isFunction(syncBgm)) syncBgm(); } catch (e) {}
    try { if (isFunction(updateHud)) updateHud(); } catch (e) {}
  }

  /* ---------- 10. 顶栏 / 遮罩按钮 ---------- */
  function syncHomeButton() {
    var b = byId("btnHome");
    if (!b) return;
    b.hidden = openState;
    b.style.display = openState ? "none" : "";
  }
  function ensureHomeButton() {
    if (byId("btnHome")) return;
    var bar = document.querySelector(".topbar");
    if (!bar) return;
    var b = document.createElement("button");
    b.id = "btnHome";
    b.type = "button";
    b.className = "btn ghost gm-home";
    b.textContent = "← 主菜单";
    b.title = "返回主菜单（对局中会先确认是否放弃本局）";
    b.addEventListener("click", requestHome);
    bar.insertBefore(b, bar.firstChild);
    syncHomeButton();
  }
  /* 暂停 / 结算遮罩：加一枚「返回主菜单」 */
  function ensureOverlayButton() {
    var ov = byId("overlay");
    if (!ov || byId("ovHome")) return;
    var b = document.createElement("button");
    b.id = "ovHome";
    b.type = "button";
    b.className = "btn ghost ov-home";
    b.textContent = "返回主菜单";
    b.title = "结束本局并回到主菜单";
    b.style.cssText = "margin-top:2px;opacity:.9";
    b.addEventListener("click", requestHome);
    ov.appendChild(b);
  }

  /* ---------- 11. 设置 / 记录 ---------- */
  function openSettings(tab) {
    try {
      if (isFunction(openModal)) openModal();
      else { var m = byId("mask"); if (m) m.classList.add("show"); }
    } catch (e) { return; }
    if (tab) {
      var t = document.querySelector('.tab[data-tab="' + tab + '"]');
      if (t) t.click();
    }
  }

  /* ---------- 12. 小提示 ---------- */
  function toast(msg) {
    build();
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove("show"); }, 2200);
  }

  /* ---------- 13. 键盘：Esc 逐级返回，方向键在卡片间移动 ---------- */
  function focusables() {
    if (!layer) return [];
    return Array.prototype.slice.call(layer.querySelectorAll(".gm-body [data-act], .gm-modal:not(.hide) .gm-btn")).filter(function (el) {
      return el.offsetParent !== null;
    });
  }
  function moveFocus(dir) {
    var list = focusables();
    if (!list.length) return false;
    var cur = document.activeElement;
    var i = list.indexOf(cur);
    if (i < 0) { list[dir > 0 ? 0 : list.length - 1].focus(); return true; }
    list[(i + dir + list.length) % list.length].focus();
    return true;
  }
  function onKeyDown(e) {
    /* 设置弹窗开着：全部交给 engine（它负责关弹窗、录键），这里不抢 */
    var mask = byId("mask");
    if (mask && mask.classList.contains("show")) return;
    if (!openState) {
      if (confirmEl && !confirmEl.classList.contains("hide")) {
        if (e.code === "Escape") { e.preventDefault(); e.stopPropagation(); confirmNo(); }
      }
      return;
    }
    if (e.code === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      if (confirmEl && !confirmEl.classList.contains("hide")) { confirmNo(); return; }
      if (!canClose()) back();
      else if (stack.length > 1) back();
      else closeMenu();
      return;
    }
    var tg = e.target;
    if (tg && (tg.tagName === "INPUT" || tg.tagName === "TEXTAREA" || tg.tagName === "SELECT")) return;
    /* 方向键在菜单里挪焦点 */
    if (e.code === "ArrowDown" || e.code === "ArrowUp" || e.code === "ArrowRight" || e.code === "ArrowLeft") {
      var d = (e.code === "ArrowDown" || e.code === "ArrowRight") ? 1 : -1;
      if (moveFocus(d)) { e.preventDefault(); e.stopPropagation(); return; }
    }
    /* 菜单开着时别把按键漏给游戏（否则 R 会在菜单后面偷偷开一局） */
    e.stopPropagation();
  }

  /* ---------- 14. 启动 ---------- */
  function readHashScreen() {
    var m = /(?:^#|&)menu=([a-z]+)/.exec(String(location.hash || ""));
    return m ? m[1] : "";
  }
  /* #play=marathon 之类：从别的页面直接跳到某个玩法（菜单里点玩家页玩法时用） */
  function readHashPlay() {
    var m = /(?:^#|&)play=([a-z]+)/.exec(String(location.hash || ""));
    return m ? m[1] : "";
  }
  var PLAY_IDS = { marathon: 1, practice: 1, versus: 1, backfire: 1, nuke: 1, garbage: 1, master: 1 };
  function boot() {
    try { if (window.Online && isFunction(Online.onChange)) Online.onChange(onOnlineChange); } catch (e) {}
    ensureHomeButton();
    ensureOverlayButton();
    /* 混战人数存档写回开始遮罩里的那个 select（melee.js 读的是它） */
    var sel = byId("ovMeleeCount");
    if (sel) sel.value = String(meleeCount);
    /* 玩家页的启动遮罩 = 旧主菜单。新菜单接管首屏，把它收起来；
       旧按钮还留在 DOM 里（#ovMode* 供自测/调试直接 click），只是看不见。 */
    if (IS_PLAYER) {
      try { var ov = byId("overlay"); if (ov) ov.classList.add("hide"); } catch (e) {}
    }
    var want = readHashScreen();
    if (SCREENS[want]) { openMenu(want); return; }
    var play = readHashPlay();
    if (IS_PLAYER && PLAY_IDS[play]) { startPlayerMode(play); return; }
    if (IS_PLAYER) openMenu("root");
  }

  /* 任何「开局 / 继续」都会调 engine 的 hideOverlay：顺带把菜单收掉，
     这样旧的开始按钮、自测脚本、混战 enter() 都不需要认识菜单。 */
  (function hookHideOverlay() {
    try {
      var orig = window.hideOverlay;
      if (typeof orig !== "function") return;
      window.hideOverlay = function () {
        if (openState) closeMenu();
        return orig.apply(this, arguments);
      };
    } catch (e) {}
  })();

  window.GameMenu = {
    open: openMenu,
    close: closeMenu,
    back: back,
    isOpen: isOpen,
    screen: topScreen,
    stack: function () { return stack.slice(); },
    page: function () { return CUR; },
    /* 自测出口：直接按玩法 id 开局（等价于点卡片），方便回归测试 */
    startMode: function (mode) {
      if (!IS_PLAYER) return false;
      startPlayerMode(mode);
      return true;
    },
    melee: { count: function () { return meleeCount; }, pps: function () { return meleePps; } },
    versus: { preset: function () { return vsPresetId; }, pps: function () { return vsPps; } }
  };

  window.addEventListener("keydown", onKeyDown, true);

  /* 首屏：引擎 boot 里的 showOverlay 已经先跑过了，这里把它收掉换成主菜单 */
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
