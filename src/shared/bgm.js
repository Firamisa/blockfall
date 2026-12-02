/* ============================================================
   bgm.js — 方块狂潮 · Trance 动态配乐（纯 Web Audio 现场合成，无音频文件）
   ------------------------------------------------------------
   设计参照《植物大战僵尸》的「分层 stem」思路：所有乐器共用同一条
   16 分音符时钟，按「场上局势」实时开/关每一层，而不是切歌：

     · 底层（永远在）：四踩底鼓 / 拍手 / 长音 pad / 閉镲
     · 局势升温逐层加入：琶音 → 开镲 + 低音 sub → 16 分滚动贝斯 + 八度主音
       → 危险层（高音弦乐颤音 + 双倍镲）
     · 段落（前奏 / 铺垫 / 高潮 / 间奏）提供曲式起伏；危险时强制进入高潮
     · 消行 / 垃圾行来袭 / 升级 / 顶出 各有一记和声内的加花

   音乐：140 BPM，A 小调（与现有 C 大调 / F 音级的消行音效同调域），
   和弦进行 Am – F – C – G（每小节一个和弦），8 小节主旋律乐句。
   全部在线合成，单个 Oscillator / Noise 源，不加载任何素材。

   对外接口（window.BlockfallBGM）：
     start() / stop() / setEnabled(on) / setPaused(on) / setVolume(v)
     setDynamic(on) / setState({height,pending,combo,b2b,level})
     accent(type, data) / gameOver() / debug()
     setForcedTier(n) / setForcedSection(s) / setMute({层:true}) / setDry(on)
     renderOffline(sec, opt) → {rms, peak, perSecond} / renderBuffer(sec, opt) → AudioBuffer
   ============================================================ */
(function(){
"use strict";

var API = { version: 1 };

/* ---------- 基本参数 ---------- */
var BPM = 140;
var STEPS_PER_BAR = 16;
var STEP_DUR = 60 / BPM / 4;          // 16 分音符 ≈ 0.1071s
var BAR_DUR = STEP_DUR * STEPS_PER_BAR; // ≈ 1.714s
var LOOKAHEAD = 0.14;                 // 排程提前量（秒）
var TICK_MS = 25;                     // 排程轮询间隔

/* A 小调：Am – F – C – G，每小节一个和弦。
   notes 是 pad 的三和弦 voicing（MIDI，根音在低八度重复一次）；
   故意不再叠高八度：pad 顶音最高 G4(392)，把 A4(440) 以上让给主音，
   否则主音和 pad 顶音同频、听起来就是“糊”。root 是贝斯根音。 */
var CHORDS = [
  { name:"Am", root:45, notes:[57,60,64,57] },  // A3 C4 E4 A3
  { name:"F",  root:41, notes:[53,57,60,53] },  // F3 A3 C4 F3
  { name:"C",  root:48, notes:[55,60,64,55] },  // G3 C4 E4 G3
  { name:"G",  root:43, notes:[55,59,62,55] }   // G3 B3 D4 G3
];

/* 主旋律 v7：**两条相同的 2 小节 riff 反复 4 遍**，只用一个 A 小调五声音阶动机
   `E D C | A C D`（第 2 小节落到 `A G A`），第 6 小节冲 A5 做全曲高点。
   之前的版本每小节都在换音型，听感就是“随机按音符”；这一版刻意几乎不换，
   靠和弦在底下走、每 8 小节只在第 6 小节变一次，形成真正的 hook。
   五声音阶（A C D E G）对 Am–F–C–G 都协和，强拍上偶尔的 D/G 是 9 度 / 7 度色彩音。 */
var LEAD = [
  /* 1 Am : E5 D5 | C5 | A4 C5 D5 */
  [76,0,74,0, 72,0,0,0, 69,0,72,0, 74,0,0,0],
  /* 2 F  : E5 D5 | C5 | A4 G4 A4 */
  [76,0,74,0, 72,0,0,0, 69,0,67,0, 69,0,0,0],
  /* 3 C  : 同 1（riff 重复） */
  [76,0,74,0, 72,0,0,0, 69,0,72,0, 74,0,0,0],
  /* 4 G  : 同 2 */
  [76,0,74,0, 72,0,0,0, 69,0,67,0, 69,0,0,0],
  /* 5 Am : 同 1 */
  [76,0,74,0, 72,0,0,0, 69,0,72,0, 74,0,0,0],
  /* 6 F  : E5 G5 | A5 | G5 E5 D5（全曲高点） */
  [76,0,79,0, 81,0,0,0, 79,0,76,0, 74,0,0,0],
  /* 7 C  : 同 1 */
  [76,0,74,0, 72,0,0,0, 69,0,72,0, 74,0,0,0],
  /* 8 G  : 同 2 */
  [76,0,74,0, 72,0,0,0, 69,0,67,0, 69,0,0,0]
];

/* 备选旋律（Qwen 3.8 提案，仅供试听页 A/B）：
   连续八分琶音、大量 A5，过了「调内音 / 强拍和弦音」校验，但比 v6 更尖、更练习曲。
   用 BlockfallBGM.setLeadVariant("qwen") 切换，默认是 fl。 */
var LEAD_QWEN = [
  [69,0,72,0,76,0,0,79, 76,0,0,72, 0,0,0,0],
  [77,0,81,0,77,0,72,0, 77,0,0,81, 0,0,0,0],
  [79,0,76,0,72,0,76,0, 79,0,0,81, 0,0,0,0],
  [79,0,81,0,79,0,77,0, 74,0,0,76, 0,0,0,0],
  [81,0,79,0,81,0,76,0, 81,0,0,0, 76,0,0,0],
  [77,0,81,0,77,0,72,0, 69,0,0,72, 0,0,0,0],
  [72,0,76,0,79,0,81,0, 79,0,0,0, 72,0,0,0],
  [79,0,0,0, 74,0,72,0, 71,0,0,0, 74,0,71,0]
];

/* 备选旋律（Gemini 4 Hydrogen 提案 A，仅供试听页 A/B）：
   强拍全和弦音、音域 A4–A5，每小节 5–6 个音头，长音 + 三连音型动机交替，
   第 5 小节 B 段冲 A5。过 `_debug/bgm/validate.mjs`：45 音、0 调外音、0 强拍违例。
   用 BlockfallBGM.setLeadVariant("gem-a") 切换，默认是 fl。 */
var LEAD_GEM_A = [
  [76,0,72,74, 76,0,0,0, 72,0,0,0, 69,0,0,0],
  [69,0,0,0, 72,0,0,74, 77,0,0,0, 72,0,0,0],
  [79,0,76,77, 79,0,0,0, 76,0,0,0, 72,0,0,0],
  [74,0,0,0, 71,0,0,0, 74,0,0,76, 79,0,0,0],
  [81,0,76,79, 81,0,0,0, 76,0,0,0, 72,0,0,0],
  [77,0,0,0, 72,0,74,0, 77,0,0,76, 72,0,0,0],
  [76,0,0,74, 72,0,0,0, 76,0,79,0, 76,0,0,0],
  [74,0,0,0, 71,0,0,0, 79,0,0,77, 74,0,0,0]
];

/* 主旋律（fl，默认）：Gemini 3.5 Flash Lite 提案 + 强拍和弦音修正 + 后 4 小节节奏重排。
   8 小节 48 音，音域 G4–A5；每小节音头数 6,6,7,7,5,6,5,6（切分 + 长短对比），
   过 `_debug/bgm/validate.mjs`：0 调外音、0 强拍违例。 */
var LEAD_FL = [
  [69,0,72,0, 76,0,0,0, 72,0,71,0, 69,0,0,0],
  [72,0,0,74, 77,0,72,0, 72,0,0,0, 69,0,0,0],
  [67,0,72,0, 76,0,0,79, 76,0,72,0, 76,0,0,0],
  [71,0,0,74, 0,79,74,0, 74,0,72,0, 71,0,0,0],
  [76,0,79,0, 81,0,0,0, 76,0,0,0, 72,0,0,0],
  [72,0,0,74, 77,0,0,0, 77,0,76,0, 72,0,0,0],
  [76,0,0,0, 72,0,0,0, 79,0,77,0, 76,0,0,0],
  [74,0,0,0, 71,0,0,0, 79,0,77,0, 74,0,76,0]
];

/* 旋律槽：默认 fl；试听页 / 调试接口按 key 选表。新增提案在这里挂一行即可。 */
var LEAD_TABLES = {
  "v6":   LEAD,
  "qwen": LEAD_QWEN,
  "gem-a": LEAD_GEM_A,
  "fl":   LEAD_FL
};
function leadTable(name){ return LEAD_TABLES[name] || LEAD_FL; }

/* 间奏的「歌唱版」主旋律：4 行，按和弦级数（bar % 4）取，每小节两个长音。
   间奏恒在 bar%8 = 4..7（Am–F–C–G）出现，所以用和弦索引既不会错位、也没有死行。 */
var LEAD_BREAK = [
  [69,0,0,0,0,0,0,0, 76,0,0,0,0,0,0,0],   // Am：A4 → E5（低起点开五度）
  [81,0,0,0,0,0,0,0, 77,0,0,0,0,0,0,0],   // F ：A5 → F5（间奏高点）
  [76,0,0,0,0,0,0,0, 72,0,0,0,0,0,0,0],   // C ：E5 → C5
  [74,0,0,0,0,0,0,0, 71,0,0,0,0,0,0,0]    // G ：D5 → B4（接回 drop 的 E5）
];

/* ---------- 小工具 ---------- */
function mtof(m){ return 440 * Math.pow(2, (m - 69) / 12); }
function clamp(v, a, b){ v = Number(v); if(!isFinite(v)) v = a; return v < a ? a : (v > b ? b : v); }

/* ---------- 动态乐句：风险 → 等级 ---------- */
/* 4 级阈值（0→1 … 3→4）。上升即触发，下降要多跌 0.07 才回落（滞回），
   避免玩家在临界高度反复微操时乐器一直抽搐。 */
var TIER_TH = [0.18, 0.36, 0.56, 0.76];
var TIER_HYST = 0.07;

/* 局势 → 0..1 风险值。地形高度占大头，待受垃圾其次，连击 / 等级只做微调。
   另外两条「濒死」硬线（与引擎的方块阻挡预警同一口径）：
     · 高度 + 待受垃圾 ≥ 17 行 → 下一波就会顶出，直接进 4 级；
     · 高度 ≥ 18 行 → 已经贴着天花板。
   没有这两条时，纯马拉松模式（没有垃圾行）几乎摸不到 4 级，危险层永远不出现。 */
function riskOf(s){
  var h = clamp(s && s.height, 0, 20);
  var p = clamp(s && s.pending, 0, 40);
  var combo = clamp(s && s.combo, 0, 30);
  var lv = clamp(s && s.level, 1, 40);
  var hn = clamp((h - 4) / 12, 0, 1);      // 4 行以下 0，16 行满
  var pn = clamp(p / 10, 0, 1);
  var cn = clamp(combo / 8, 0, 1);
  var ln = clamp((lv - 1) / 14, 0, 1);
  var r = 0.58 * hn + 0.27 * pn + 0.08 * cn + 0.07 * ln + (s && s.b2b ? 0.04 : 0);
  if(h + p >= 17) r = Math.max(r, 0.78);
  if(h >= 18) r = Math.max(r, 0.86);
  return clamp(r, 0, 1);
}

/* 段落：前 4 小节前奏、4 小节铺垫，之后 12 小节高潮 + 4 小节间奏循环。
   危险（3 级以上）时跳过前奏 / 间奏，直接进高潮。 */
function sectionForBar(bar, tier){
  if(tier >= 3) return bar < 2 ? "build" : "drop";
  if(bar < 4) return tier >= 2 ? "build" : "intro";
  if(bar < 8) return "build";
  var p = (bar - 8) % 16;
  return p >= 12 ? "break" : "drop";
}

/* 每层开关。段落决定「编曲骨架」，等级决定「加几层」：
   intro 最简 → build 逐步加入 → drop 全奏 → break 抽掉鼓与贝斯。 */
function gatesFor(section, tier){
  var intro = section === "intro", build = section === "build";
  var brk = section === "break", drop = section === "drop";
  var t = build ? Math.max(1, tier) : (intro ? Math.min(tier, 1) : tier);
  return {
    kick:  brk ? 0 : 1,
    bass:  (intro || brk) ? 0 : 1,                 // offbeat 贝斯
    roll:  (drop && t >= 3) ? 1 : 0,               // 16 分滚动贝斯（替代 offbeat）
    pad:   1,
    hat:   brk ? 0 : 1,
    open:  (drop && t >= 2) ? 1 : 0,
    clap:  (intro || brk) ? 0 : 1,
    arp:   brk ? 1 : ((intro || t < 1) ? 0 : 1),
    lead:  (drop || brk) ? 1 : 0,
    sub:   ((drop || build) && t >= 2) ? 1 : 0,
    danger: (drop && t >= 4) ? 1 : 0,
    lead8: (drop && t >= 3) ? 1 : 0                // 主音高八度叠加
  };
}

/* ============================================================
   makeEngine(ctx, opt) — 一台配乐引擎（实时 / 离线渲染共用）
   ctx 可以是 AudioContext，也可以是 OfflineAudioContext。
   ============================================================ */
function makeEngine(ctx, opt){
  opt = opt || {};
  var sr = ctx.sampleRate;

  var st = {
    playing: false,
    enabled: true,
    paused: false,
    dynamic: true,
    volume: clamp(opt.volume == null ? 0.55 : opt.volume, 0, 1),
    bar: -1,
    step: 0,
    section: "intro",
    tier: 0,
    gateTier: -1,
    risk: 0,
    gates: gatesFor("intro", 0),
    forcedTier: -1,
    forcedSection: null,
    leadVariant: "fl",
    leadTone: "v2",
    mute: {},
    beatCount: 0,
    lastTierChangeBar: 0,
    voiceCount: 0
  };

  /* ---------- 噪声源（所有镲 / 军鼓 / 上升音共用） ---------- */
  var NOISE = (function(){
    /* 2.2 秒：最长的 riser 是 1 小节 = 1.76s，1.2 秒的缓冲会在上升音尾部被硬切 */
    var len = Math.max(1, Math.floor(sr * 2.2));
    var b = ctx.createBuffer(1, len, sr);
    var d = b.getChannelData(0);
    for(var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  })();

  function noise(t, dur, offset){
    var src = ctx.createBufferSource();
    src.buffer = NOISE;
    src.start(t, ((offset || 0) % 0.9), Math.max(0.01, dur));
    st.voiceCount++;
    return src;
  }
  function bq(type, freq, q){
    var f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q == null ? 1 : q;
    return f;
  }
  function gainNode(v){
    var g = ctx.createGain();
    g.gain.value = v == null ? 1 : v;
    return g;
  }
  function panNode(p){
    if(ctx.createStereoPanner){
      var n = ctx.createStereoPanner();
      n.pan.value = clamp(p, -1, 1);
      return n;
    }
    return gainNode(1); // 老浏览器：退化成单声道
  }
  /* 包络：起音 → 保持 → 指数收尾。指数曲线不能到 0，留 0.0008。 */
  function envGain(t, dur, atk, peak, hold){
    var g = ctx.createGain();
    var p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p, t + Math.max(0.001, atk));
    if(hold && dur > (atk + hold)){
      g.gain.setValueAtTime(p, t + atk + hold);
    }
    g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(dur, atk + 0.02));
    return g;
  }

  /* ---------- 总线 ---------- */
  var bus = {};
  bus.master = gainNode(0);           // 音乐总音量（淡入淡出）
  bus.duck = gainNode(1);             // 暂停时压低
  bus.lp = bq("lowpass", 20000, 0.6); // 暂停时闷掉
  bus.comp = ctx.createDynamicsCompressor();
  bus.comp.threshold.value = -14;
  bus.comp.knee.value = 16;
  bus.comp.ratio.value = 3;
  bus.comp.attack.value = 0.006;
  bus.comp.release.value = 0.18;
  bus.limiter = ctx.createDynamicsCompressor();
  bus.limiter.threshold.value = -1.5;
  bus.limiter.knee.value = 0;
  bus.limiter.ratio.value = 20;
  bus.limiter.attack.value = 0.002;
  bus.limiter.release.value = 0.1;

  /* 编曲总线 EQ：
     · 36Hz 以下清掉（43Hz 的 sub 大部分设备放不出，只是在喂压缩器）；
     · 180Hz 是贝斯二次谐波 / pad 基音 / 拍手 body 的共同“泥区”，切 1.8dB；
     · 2.4kHz 只轻让 1.5dB 给消行音效（不要挖空，否则主音会闷）；
     · 6.8kHz 以上提 2dB 空气感（镲片频段已下移，不需要那么多）。 */
  var hp = bq("highpass", 36, 0.7);
  var mud = bq("peaking", 180, 0.9);
  mud.gain.value = -1.8;
  var scoop = bq("peaking", 2400, 0.7);
  scoop.gain.value = -1.5;
  var air = bq("highshelf", 6200, 0.7);
  air.gain.value = 3.0;

  bus.master.connect(bus.duck);
  bus.duck.connect(bus.lp);
  bus.lp.connect(hp);
  hp.connect(mud);
  mud.connect(scoop);
  scoop.connect(air);
  air.connect(bus.comp);
  /* 限幅之后补 +1.6dB：低频收掉后整体响度会掉一截，用静态补偿找回来；
     峰值仍留在 0.8 以下（实测 0.67 × 1.2 ≈ 0.80），不会和音效叠加削波。 */
  bus.makeup = gainNode(1.2);
  bus.comp.connect(bus.limiter);
  bus.limiter.connect(bus.makeup);
  bus.makeup.connect(ctx.destination);

  /* 侧链压缩用的泵：pad / 贝斯 / 琶音 / 主音 / sub 都走这里，每拍被底鼓压一下 */
  bus.pump = gainNode(1);
  /* 消行让位单独一条增益，不去改侧链的自动化（那个参数每拍都有事件） */
  bus.clearDuck = gainNode(1);
  bus.pump.connect(bus.clearDuck);
  bus.clearDuck.connect(bus.master);

  /* 混响（生成脉冲响应，2.1s 板式） */
  var revIn = gainNode(1);
  var conv = ctx.createConvolver();
  (function(){
    var len = Math.max(1, Math.floor(sr * 1.7));
    var ir = ctx.createBuffer(2, len, sr);
    for(var ch = 0; ch < 2; ch++){
      var d = ir.getChannelData(ch);
      for(var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    conv.buffer = ir;
  })();
  var revOut = gainNode(0.68);
  revIn.connect(conv);
  conv.connect(revOut);
  revOut.connect(bus.master);
  /* 各乐器独立的混响发送量 */
  var send = {
    pad: gainNode(0.26), lead: gainNode(0.12), arp: gainNode(0.17),
    perc: gainNode(0.16), danger: gainNode(0.45), fx: gainNode(0.40)
  };
  for(var k in send) send[k].connect(revIn);

  /* 附点八分延迟（3 个 16 分），给琶音 / 主音做空间 */
  var dly = ctx.createDelay(1.5);
  dly.delayTime.value = STEP_DUR * 3;
  var dlyFb = gainNode(0.26);
  var dlyLp = bq("lowpass", 2800, 0.7);
  dly.connect(dlyLp);
  dlyLp.connect(dlyFb);
  dlyFb.connect(dly);
  var dlyOut = gainNode(0.45);
  var dlyPan = panNode(-0.35);
  dly.connect(dlyOut);
  dlyOut.connect(dlyPan);
  dlyPan.connect(bus.master);
  var dlyIn = gainNode(1);
  dlyIn.connect(dly);

  /* 每一层一个增益（开/关用 0/1 平滑过渡，就是 PvZ 的 stem 开关） */
  var L = {};
  var layerNames = ["kick","bass","pad","hat","perc","arp","lead","danger","sub","roll"];
  for(var i = 0; i < layerNames.length; i++){
    L[layerNames[i]] = gainNode(0);   // 从静音起步，由 applyGates 打开当前段落需要的层
  }
  L.kick.connect(bus.master);
  L.hat.connect(bus.master);
  L.perc.connect(bus.master);
  L.bass.connect(bus.pump);
  L.roll.connect(bus.pump);
  /* pad：220Hz 高通 + 350Hz 去 3dB（“混浊”主要来自这里）+ 1.4kHz 再让 2dB 给主音 */
  var padHP = bq("highpass", 220, 0.7);
  var padMud = bq("peaking", 350, 0.8);
  padMud.gain.value = -3.0;
  var padDip = bq("peaking", 1400, 1.0);
  padDip.gain.value = -2.0;
  L.pad.connect(padHP);
  padHP.connect(padMud);
  padMud.connect(padDip);
  padDip.connect(bus.pump);
  /* 琶音 400Hz 以下清掉：它只是高频装饰，不该往中低频加东西 */
  var arpHP = bq("highpass", 400, 0.7);
  L.arp.connect(arpHP);
  arpHP.connect(bus.pump);
  /* 主音 EQ（更保守）：500Hz 去 1dB 浑、1.3kHz 给 0.5dB 主体、2.8kHz 给 1.5dB 穿透；
     280Hz 以下清掉。主音不再靠大 boost 硬顶，靠的是「音色更简单 + 混响/延迟更少」。 */
  var leadLow = bq("peaking", 500, 0.8);
  leadLow.gain.value = -1.0;
  var leadMid = bq("peaking", 1300, 0.9);
  leadMid.gain.value = 0.5;
  var leadHi = bq("peaking", 2800, 0.8);
  leadHi.gain.value = 1.5;
  var leadHP = bq("highpass", 280, 0.7);
  L.lead.connect(leadLow);
  leadLow.connect(leadMid);
  leadMid.connect(leadHi);
  leadHi.connect(leadHP);
  leadHP.connect(bus.pump);
  L.sub.connect(bus.pump);
  L.danger.connect(bus.pump);

  /* 混响 / 延迟发送统一挂在「层增益之后」：
     这样 setMute 关掉一层时，这一层的混响尾巴和延迟也一起消失，
     不会出现「静音了主音却还能听到它的回声」。
     主音从 EQ 之后取信号，发送里也是处理过的那一版。 */
  padDip.connect(send.pad);
  leadHP.connect(send.lead);
  /* 主音延迟暂时不接：音色冻结，等 Gemini 旋律定稿后再决定空间处理。 */
  arpHP.connect(send.arp);
  arpHP.connect(dlyIn);
  L.hat.connect(send.perc);
  L.perc.connect(send.perc);
  L.danger.connect(send.danger);

  /* ---------- 乐器 ---------- */
  function kick(t, amp){
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine";
    /* 基频落在 50Hz 附近（43–46Hz 大多数设备放不出，只会占压缩器余量）；
       起振保留 150Hz 的“敲击感”，0.22s 收尾，比原来的 0.30s 更紧。 */
    o.frequency.setValueAtTime(150, t);
    o.frequency.exponentialRampToValueAtTime(62, t + 0.030);
    o.frequency.exponentialRampToValueAtTime(50, t + 0.105);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0006, t + 0.22);
    o.connect(g); g.connect(L.kick);
    o.start(t); o.stop(t + 0.24);
    st.voiceCount++;

    /* 高频点击：底鼓在小喇叭上也听得见 */
    var n = noise(t, 0.03);
    var nhp = bq("highpass", 3000, 0.8);
    var ng = envGain(t, 0.014, 0.0008, amp * 0.15);
    n.connect(nhp); nhp.connect(ng); ng.connect(L.kick);
  }

  function clap(t, amp){
    var n = noise(t, 0.21);
    var bp = bq("bandpass", 2300, 1.3);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.002);
    g.gain.exponentialRampToValueAtTime(amp * 0.35, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, t + 0.19);
    n.connect(bp); bp.connect(g); g.connect(L.perc);
    /* 拍手的“身体”：170Hz 短正弦（压低，不和贝斯抢 80–250Hz） */
    var o = ctx.createOscillator(), og = ctx.createGain();
    o.type = "sine"; o.frequency.setValueAtTime(170, t);
    o.frequency.exponentialRampToValueAtTime(140, t + 0.06);
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(amp * 0.18, t + 0.003);
    og.gain.exponentialRampToValueAtTime(0.0008, t + 0.09);
    o.connect(og); og.connect(L.perc);
    o.start(t); o.stop(t + 0.1);
  }

  function hat(t, open, amp){
    var dur = open ? 0.16 : 0.05;
    var n = noise(t, dur + 0.02, (t * 7.13) % 0.5);
    /* 镲片中心从 11kHz 下移到 9.5kHz：笔记本 / 手机外放才听得见节奏骨架 */
    var hpf = bq("highpass", open ? 5200 : 6200, 0.8);
    var bp = bq("bandpass", open ? 8000 : 9500, 1.0);
    var g = envGain(t, dur, 0.001, amp);
    n.connect(hpf); hpf.connect(bp); bp.connect(g);
    g.connect(L.hat);
  }

  /* 贝斯：两把锯齿 + 低通包络，沉稳但不糊。 */
  function bassNote(t, midi, dur, amp, cut){
    var f = mtof(midi);
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    o1.type = "sawtooth"; o2.type = "sawtooth";
    o1.frequency.value = f; o2.frequency.value = f;
    o2.detune.value = -10;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 3;
    lp.frequency.setValueAtTime(cut, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(90, cut * 0.34), t + Math.max(0.02, dur));
    var g = envGain(t, dur, 0.004, amp);
    o1.connect(lp); o2.connect(lp); lp.connect(g); g.connect(L.bass);
    o1.start(t); o2.start(t);
    o1.stop(t + dur + 0.04); o2.stop(t + dur + 0.04);
    st.voiceCount += 2;
  }

  /* 16 分滚动贝斯：更短、更亮，每拍第一个音重音 */
  function rollNote(t, midi, accent, amp){
    var f = mtof(midi);
    var o = ctx.createOscillator();
    o.type = "sawtooth"; o.frequency.value = f;
    /* 第二把用同频锯齿（轻微失谐）：原来的方波 f/2 与 sub 的 root−12 是同一个音，
       等于白叠一层低频，滚奏一密就把 30–80Hz 顶满。 */
    var o2 = ctx.createOscillator();
    o2.type = "sawtooth"; o2.frequency.value = f; o2.detune.value = -9;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 5;
    lp.frequency.setValueAtTime(accent ? 2000 : 1500, t);
    lp.frequency.exponentialRampToValueAtTime(accent ? 520 : 380, t + 0.09);
    var g = envGain(t, accent ? 0.1 : 0.085, 0.003, accent ? amp : amp * 0.72);
    o.connect(lp); o2.connect(lp); lp.connect(g); g.connect(L.roll);
    o.start(t); o2.start(t); o.stop(t + 0.12); o2.stop(t + 0.12);
    st.voiceCount += 2;
  }

  /* 长音 pad：每个和弦音三把失谐锯齿，声像铺开，低通随等级打开。 */
  function padChord(t, notes, dur, amp, cut){
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 0.8;
    lp.frequency.setValueAtTime(cut, t);
    lp.frequency.linearRampToValueAtTime(cut * 1.22, t + dur * 0.5);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.32);
    g.gain.setValueAtTime(amp, t + Math.max(0.35, dur * 0.72));
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    lp.connect(g); g.connect(L.pad);
    for(var i = 0; i < notes.length; i++){
      /* 每音 2 把锯齿（不是 3 把）：12 把锯齿的 partial 太密，是“混浊”的另一个来源。
         8 把 + ±14 cents 依然够宽，但中频干净得多。 */
      for(var j = 0; j < 2; j++){
        var op = panNode((j === 0 ? -0.45 : 0.45) + (i - 1.5) * 0.1);
        var vg = gainNode(0.24);
        op.connect(lp);
        vg.connect(op);
        var o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(notes[i]);
        o.detune.value = j === 0 ? -14 : 14;
        o.connect(vg);
        o.start(t); o.stop(t + dur + 0.05);
        st.voiceCount++;
      }
    }
  }

  /* 琶音 pluck：滤波快速收暗，附点延迟让它有“追尾”。 */
  function pluck(t, midi, amp, pan, long){
    var f = mtof(midi);
    var o1 = ctx.createOscillator(), o2 = ctx.createOscillator();
    o1.type = "sawtooth"; o1.frequency.value = f;
    o2.type = "triangle"; o2.frequency.value = f;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 2.6;
    lp.frequency.setValueAtTime(5200, t);
    lp.frequency.exponentialRampToValueAtTime(1000, t + (long ? 0.16 : 0.09));
    var g = envGain(t, long ? 0.2 : 0.115, 0.002, amp);
    var p = panNode(pan);
    o1.connect(lp); o2.connect(lp); lp.connect(g);
    g.connect(p);
    p.connect(L.arp);
    o1.start(t); o2.start(t);
    o1.stop(t + 0.22); o2.stop(t + 0.22);
    st.voiceCount += 2;
  }

  /* Trance 主音 v1（旧「电子琴」音色，保留做 A/B）：两把轻失谐锯齿 + 一把同频正弦托底。
     默认不再走这里；v2 见下面的 supersaw。 */
  function leadNoteV1(t, midi, dur, amp, pan, cut){
    var f = mtof(midi);
    var hi = cut || 7200;
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 1.4;
    lp.frequency.setValueAtTime(hi, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(1200, hi * 0.55), t + Math.min(0.16, dur));
    var g = ctx.createGain();
    var d1 = Math.min(0.12, dur * 0.5);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.006);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.75), t + 0.006 + d1);
    g.gain.exponentialRampToValueAtTime(0.0008, t + Math.max(0.08, dur));
    var p = panNode(pan == null ? 0.08 : pan);
    lp.connect(g); g.connect(p);
    p.connect(L.lead);
    for(var j = 0; j < 2; j++){
      var o = ctx.createOscillator();
      o.type = "sawtooth"; o.frequency.value = f;
      o.detune.value = (j === 0 ? -7 : 7);
      o.connect(lp);
      o.start(t); o.stop(t + dur + 0.04);
      st.voiceCount++;
    }
    var sub = ctx.createOscillator(), sg = ctx.createGain();
    sub.type = "sine"; sub.frequency.value = f;
    sg.gain.value = 0.22;
    sub.connect(sg); sg.connect(lp);
    sub.start(t); sub.stop(t + dur + 0.04);
    st.voiceCount++;
  }

  /* 软削波曲线（每台引擎只建一次）：tanh(1.6x)/tanh(1.6)，给 supersaw 一点电子“毛边”。
     放在音量包络之前、滤波之后，这样小音量的尾音不会被压平。 */
  var LEAD_DRIVE_CURVE = (function(){
    var n = 1024, c = new Float32Array(n);
    for(var i = 0; i < n; i++){
      var x = i / (n - 1) * 2 - 1;
      c[i] = Math.tanh(x * 1.6) / Math.tanh(1.6);
    }
    return c;
  })();

  /* Trance 主音 v2（supersaw，默认）：5 把失谐锯齿 + 1 把同频三角。
     和 v1 的区别就是「电子味」的来源：
       · 5 把 ±16/±7/0 cents 的锯齿互相拍频，比 2 把宽得多，也更“电”；
       · 共振低通做「起音扫上去 → 回落」的滤波包络，不是静态低通；
       · 起音 +18 cents 的短 pitch envelope，有冲击力；
       · 音量包络有 0.62 的保持段（v1 是 120ms 直接掉没），音符不再干瘪；
       · 软削波加高频毛刺，三角只给一点基音身体（给大了就又是电子琴）。 */
  function leadNoteV2(t, midi, dur, amp, pan, cut){
    var f = mtof(midi);
    var hi = (cut || 7600) + Math.min(1, dur / 0.55) * 900;   // 长音更亮一点
    var lp = ctx.createBiquadFilter();
    lp.type = "lowpass"; lp.Q.value = 3.4;
    lp.frequency.setValueAtTime(Math.max(1400, hi * 0.42), t);
    lp.frequency.exponentialRampToValueAtTime(hi * 1.18, t + 0.020);
    lp.frequency.exponentialRampToValueAtTime(
      Math.max(1700, hi * 0.52),
      t + Math.min(0.22, Math.max(0.10, dur * 0.7))
    );
    var mix = gainNode(1);
    var shaper = ctx.createWaveShaper();
    shaper.curve = LEAD_DRIVE_CURVE; shaper.oversample = "2x";
    mix.connect(lp); lp.connect(shaper);

    var g = ctx.createGain();
    /* 软削波会把峰值压下来，所以这里用 >1 的补偿系数把 RMS 拉回和 v1 同一档（实测差 6.6dB）。 */
    var peak = Math.max(0.0002, amp * 1.9);
    var sus = Math.max(0.0002, peak * 0.62);
    var rel = clamp(dur * 0.35, 0.03, 0.10);
    var tEnd = t + Math.max(0.06, dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.009);
    g.gain.exponentialRampToValueAtTime(sus, t + 0.009 + Math.min(0.11, dur * 0.5 + 0.02));
    g.gain.exponentialRampToValueAtTime(0.0008, tEnd + rel);
    shaper.connect(g);

    var p = panNode(pan == null ? 0.08 : pan);
    g.connect(p); p.connect(L.lead);

    var stopAt = tEnd + rel + 0.02;
    var detunes = [-16, -7, 0, 7, 16];
    for(var j = 0; j < detunes.length; j++){
      var o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.setValueAtTime(f * 1.0104, t);       // +18 cents
      o.frequency.exponentialRampToValueAtTime(f, t + 0.035);
      o.detune.value = detunes[j];
      var og = gainNode(0.17);
      o.connect(og); og.connect(mix);
      o.start(t); o.stop(stopAt);
      st.voiceCount++;
    }
    var tri = ctx.createOscillator(), tg = gainNode(0.12);
    tri.type = "triangle";
    tri.frequency.setValueAtTime(f * 1.0104, t);
    tri.frequency.exponentialRampToValueAtTime(f, t + 0.035);
    tri.connect(tg); tg.connect(mix);
    tri.start(t); tri.stop(stopAt);
    st.voiceCount++;
  }

  /* 3 级起的主音高八度叠层：只加一把锯齿，避免 supersaw 再乘 6 把把 CPU 顶满。 */
  function leadOctaveV2(t, midi, dur, amp, pan, cut){
    var f = mtof(midi);
    var o = ctx.createOscillator(), lp = bq("lowpass", cut || 6500, 1.2);
    var g = ctx.createGain();
    var tEnd = t + Math.max(0.05, dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.008);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp * 0.55), t + 0.09);
    g.gain.exponentialRampToValueAtTime(0.0008, tEnd + 0.05);
    o.type = "sawtooth"; o.frequency.value = f;
    var p = panNode(pan == null ? -0.25 : pan);
    o.connect(lp); lp.connect(g); g.connect(p); p.connect(L.lead);
    o.start(t); o.stop(tEnd + 0.07);
    st.voiceCount++;
  }

  /* 主音分派：默认 v2（supersaw），setLeadTone("v1") 可切回旧音色做 A/B。 */
  function leadNote(t, midi, dur, amp, pan, cut){
    if(st.leadTone === "v1") leadNoteV1(t, midi, dur, amp, pan, cut);
    else leadNoteV2(t, midi, dur, amp, pan, cut);
  }

  /* 危险层：高音弦乐颤音（窄带 + 8Hz 抖动），只在 4 级出现。 */
  function dangerPad(t, notes, dur, amp){
    var bp = bq("bandpass", 2100, 1.6);
    var g = ctx.createGain();
    g.gain.value = 0;
    var trem = ctx.createGain();
    trem.gain.value = 0.72;
    var lfo = ctx.createOscillator(), lg = ctx.createGain();
    lfo.type = "sine"; lfo.frequency.value = 7.5;
    lg.gain.value = 0.28;
    lfo.connect(lg); lg.connect(trem.gain);
    lfo.start(t); lfo.stop(t + dur);
    bp.connect(trem); trem.connect(g);
    g.connect(L.danger);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.25);
    g.gain.setValueAtTime(amp, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    for(var i = 0; i < notes.length; i++){
      for(var j = 0; j < 2; j++){
        var o = ctx.createOscillator();
        o.type = "sawtooth";
        o.frequency.value = mtof(notes[i] + 12);
        o.detune.value = (j ? 19 : -19);
        var vg = gainNode(0.18);
        o.connect(vg); vg.connect(bp);
        o.start(t); o.stop(t + dur + 0.02);
        st.voiceCount++;
      }
    }
  }

  /* sub：根音低八度正弦，托住底盘 */
  function subNote(t, midi, dur, amp){
    var o = ctx.createOscillator(), g = ctx.createGain();
    o.type = "sine"; o.frequency.value = mtof(midi);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.06);
    g.gain.setValueAtTime(amp, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    o.connect(g); g.connect(L.sub);
    o.start(t); o.stop(t + dur);
    st.voiceCount++;
  }

  /* 合成钢琴（先保留函数，等 Gemini 旋律定稿后再决定要不要用）：
     每个音用 1/2/3/4/6 次谐波叠加，高次泛音衰减更快、轻微失谐。 */
  function pianoChord(t, notes, amp, dur){
    var part = [1, 2, 3, 4, 6];
    var pg = [1, 0.42, 0.22, 0.12, 0.06];
    for(var i = 0; i < notes.length; i++){
      var f = mtof(notes[i]);
      for(var k = 0; k < part.length; k++){
        var o = ctx.createOscillator(), g = ctx.createGain();
        o.type = "sine";
        o.frequency.value = f * part[k];
        o.detune.value = k === 0 ? 0 : k * 3;
        var peak = amp * pg[k];
        var dec = Math.max(0.25, dur * (1 - k * 0.13));
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), t + 0.004);
        g.gain.exponentialRampToValueAtTime(0.0006, t + dec);
        o.connect(g); g.connect(L.pad);
        o.start(t); o.stop(t + dec + 0.05);
        st.voiceCount++;
      }
    }
  }

  /* ---------- FX ---------- */
  function riser(t, dur, amp){
    var n = noise(t, dur + 0.05);
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.Q.value = 2.2;
    bp.frequency.setValueAtTime(320, t);
    bp.frequency.exponentialRampToValueAtTime(8800, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + dur * 0.92);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur + 0.03);
    n.connect(bp); bp.connect(g); g.connect(bus.master); g.connect(send.fx);
  }

  function downlifter(t, dur, amp){
    var n = noise(t, dur);
    var bp = ctx.createBiquadFilter();
    bp.type = "bandpass"; bp.Q.value = 1.4;
    bp.frequency.setValueAtTime(7200, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(Math.max(0.0002, amp), t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0008, t + dur);
    n.connect(bp); bp.connect(g); g.connect(bus.master); g.connect(send.fx);
  }

  function crash(t, amp){
    var n = noise(t, 1.0, 0.11);
    var hp = bq("highpass", 4200, 0.7);
    var bp = bq("bandpass", 8200, 0.7);
    var g = envGain(t, 0.95, 0.002, amp);
    n.connect(hp); hp.connect(bp); bp.connect(g);
    g.connect(bus.master); g.connect(send.fx);
  }

  /* 侧链泵：底鼓落下的瞬间把 pad / 贝斯压下去，再指数回升 */
  function pumpAt(t){
    var p = bus.pump.gain;
    p.setValueAtTime(0.34, t);
    p.setTargetAtTime(1, t + 0.012, 0.085);
  }

  /* ---------- 段落地基 ---------- */
  function onBar(bar, t){
    var tier = st.forcedTier >= 0 ? st.forcedTier : st.tier;
    var sec = st.forcedSection || sectionForBar(bar, tier);
    var prev = st.section;
    var g = gatesFor(sec, tier);
    st.bar = bar;
    st.section = sec;
    st.gates = g;
    applyGates(g, t);

    var chord = CHORDS[bar % 4];
    var padCut = 760 + tier * 520;
    st.gateTier = tier;
    if(g.pad) padChord(t, chord.notes, BAR_DUR * 0.99, 0.24, padCut);
    if(g.sub) subNote(t, chord.root - 12, BAR_DUR * 0.90, 0.10);

    /* 段落切换的过门 */
    if(sec !== prev){
      if(sec === "drop"){ crash(t, 0.18); }
      else if(sec === "break"){ downlifter(t, BAR_DUR * 1.1, 0.1); crash(t, 0.1); }
    }
    /* 铺垫段最后一小节：白噪上升 + 军鼓滚奏（每小节都在铺垫段末尾） */
    if(sec === "build" && (bar % 4) === 3){
      riser(t, BAR_DUR, 0.085);
    }
  }

  /* 层增益：只在目标变化时才写自动化，避免每格都塞满 AudioParam 事件 */
  var gateState = {};
  function applyGates(g, t){
    var map = {
      kick: g.kick, bass: g.bass, pad: g.pad, hat: g.hat,
      perc: g.clap, arp: g.arp, lead: g.lead, danger: g.danger,
      sub: g.sub, roll: g.roll
    };
    for(var name in map){
      var want = map[name] ? 1 : 0;
      if(st.mute[name]) want = 0;
      if(gateState[name] === want) continue;
      gateState[name] = want;
      var p = L[name].gain;
      p.cancelScheduledValues(t);
      p.setTargetAtTime(want, t, want ? 0.06 : 0.16);
    }
  }

  /* ---------- 16 分音符排程 ---------- */
  function scheduleStep(step, t){
    var bar = Math.floor(step / STEPS_PER_BAR);
    var pos = step - bar * STEPS_PER_BAR;
    if(pos === 0) onBar(bar, t);

    var g = st.gates;
    var chord = CHORDS[((bar % 4) + 4) % 4];
    var tier = st.forcedTier >= 0 ? st.forcedTier : st.tier;
    /* 当前段落用哪条主旋律：间奏是长音歌唱版（按和弦级数取），其余是节奏动机版 */
    var mel, mi;
    if(st.section === "break"){ mel = LEAD_BREAK; mi = ((bar % 4) + 4) % 4; }
    else { mel = leadTable(st.leadVariant); mi = ((bar % 8) + 8) % 8; }

    /* 等级变化不必等整个小节：在拍点（每 4 个 16 分）就重算层开关，
       危险层最迟 0.43 秒就能进来；没有变化时不重复写自动化。 */
    if(pos !== 0 && (pos % 4) === 0 && st.gateTier !== tier){
      st.gateTier = tier;
      g = st.gates = gatesFor(st.section, tier);
      applyGates(g, t);
    }

    if(g.kick && (pos % 4) === 0){
      kick(t, pos === 0 ? 0.36 : 0.31);
      pumpAt(t);
    }

    if(g.hat){
      var accent = (pos % 4) === 0;
      if(pos % 2 === 0 || tier >= 2){
        hat(t, false, accent ? 0.15 : 0.10);
      }
      if(tier >= 4 && (pos % 2) === 1){
        hat(t, false, 0.04);
      }
      if(g.open && (pos === 2 || pos === 6 || pos === 10 || pos === 14)){
        hat(t, true, 0.11);
      }
    }

    if(g.clap && (pos === 4 || pos === 12)) clap(t, 0.42);

    /* 贝斯：3 级起改用 16 分滚动（更“推”），否则 offbeat 八分 */
    if(g.roll){
      rollNote(t, chord.root, (pos % 4) === 0, 0.21);
    } else if(g.bass && (pos % 2) === 1){
      bassNote(t, chord.root, STEP_DUR * 0.72, 0.26, 1200);
    }

    /* 琶音：和弦音 + 八度，6 音型循环。
       与主音做「hocket」：主音正在唱的格子让给主音，琶音只填空隙，
       两条线不抢同一个十六分，旋律更清楚。 */
    if(g.arp && !(g.lead && mel[mi][pos])){
      /* 和弦音 + 高八度，保证琶音落在主音的同一音区但更高一点 */
      var pool = [chord.notes[0] + 12, chord.notes[1] + 12, chord.notes[2] + 12, chord.notes[0] + 24];
      var pat = [0, 1, 2, 3, 2, 1];
      var idx = pat[pos % 6];
      var oct = (pos % 12) >= 6 ? 12 : 0;
      /* 主音在唱的时候把琶音压到 55%，两层不抢同一个音区 */
      var arpAmp = 0.085 * (g.lead ? 0.55 : 1);
      pluck(t, pool[idx] + oct, arpAmp, (idx - 1.5) * 0.22, false);
    }

    /* 主音：8 小节乐句，小节内自动连音（算到下一个音头）。
       间奏换成「长音歌唱版」旋律，和 drop 的节奏动机形成对比。 */
    if(g.lead){
      var n = mel[mi][pos];
      if(n){
        var next = 16 - pos;
        for(var k = pos + 1; k < 16; k++){ if(mel[mi][k]){ next = k - pos; break; } }
        /* 间奏的长音允许拖到整小节（12 格），drop 里最多 6 格，避免糊成一团 */
        var durCap = (st.section === "break") ? 12 : 6;
        var dur = Math.min(next, durCap) * STEP_DUR * 0.92;
        /* 力度 / 音色跟着节拍位置和时值走，避免每个音一模一样（死板感来源之一）：
           强拍稍重、弱位稍轻、长音再抬一点；长音同时更亮（cut 更大）。 */
        var leadCut = 6400 + Math.min(1, dur / 0.55) * 2600;
        var amp = 0.22 + ((pos % 4 === 0) ? 0.02 : -0.008)
                        + (pos === 0 ? 0.01 : 0)
                        + (dur > 0.3 ? 0.01 : 0);
        if(st.section === "break") amp *= 0.85;
        leadNote(t, n, dur, amp, null, leadCut);
        if(g.lead8){
          if(st.leadTone === "v1") leadNoteV1(t, n + 12, dur, amp * 0.25, -0.25, 6500);
          else leadOctaveV2(t, n + 12, dur, amp * 0.25, -0.25, 6500);
        }
      }
    }

    /* 危险层：每小节铺一次高音颤音 + 16 分双镲 + 高音三连音型 */
    if(g.danger && pos === 0){
      dangerPad(t, chord.notes, BAR_DUR * 0.98, 0.085);
    }
    if(g.danger && (pos % 2) === 0){
      /* 半拍的高音刺：根音 / 五音 / 八度快速来回，像警报一样“顶”上来 */
      var dseq = [chord.notes[0] + 24, chord.notes[2] + 24, chord.notes[0] + 24, chord.notes[3] + 24];
      pluck(t, dseq[(pos / 2) % 4], 0.06, ((pos % 4) - 1.5) * 0.3, false);
    }
    if(g.danger && (pos % 2) === 1){
      hat(t, false, 0.02);
    }
  }

  /* ---------- 运行 ---------- */
  var timer = null;
  var nextTime = 0;
  var nextStep = 0;
  var startTime = 0;
  var lastResumeTry = 0;
  /* 结束和弦的振荡器：重开时立刻掐掉，避免上一局的尾巴拖进新局 */
  var overNodes = [];

  function tick(){
    if(!st.playing) return;
    var now = ctx.currentTime;
    /* 切后台 / iOS 锁屏会让 context 挂起：最多每 2 秒试一次 resume，不要每 25ms 刷 */
    if(ctx.state === "suspended" && Date.now() - lastResumeTry > 2000){
      lastResumeTry = Date.now();
      try{
        var pr = ctx.resume();
        if(pr && pr.catch) pr.catch(function(){});
      }catch(e){}
    }
    /* 主线程被卡住太久时不要一次性补几百个音符，直接跳到“现在” */
    if(nextTime < now - 0.4){ nextStep += Math.ceil((now - nextTime) / STEP_DUR); nextTime = now + 0.02; }
    while(nextTime < now + LOOKAHEAD){
      scheduleStep(nextStep, Math.max(nextTime, now));
      st.step = nextStep;
      nextStep++;
      nextTime += STEP_DUR;
    }
  }

  function start(){
    if(st.playing) return;
    /* 上一局结束和弦 / 下坠若还在响，先停掉（否则 2 秒内重开会听到残留尾音） */
    for(var oi = 0; oi < overNodes.length; oi++){
      try{ overNodes[oi].stop(0); }catch(e){}
    }
    overNodes = [];
    st.playing = true;
    st.bar = -1; st.step = 0; st.beatCount = 0;
    st.section = "intro"; st.tier = 0; st.risk = 0;
    st.gates = gatesFor("intro", 0);
    gateState = {};
    nextStep = 0;
    startTime = ctx.currentTime;
    nextTime = startTime + 0.06;
    /* 从 0 淡入，避免和“开始游戏”的点击音撞在一起 */
    bus.master.gain.cancelScheduledValues(ctx.currentTime);
    bus.master.gain.setValueAtTime(0.0001, ctx.currentTime);
    bus.master.gain.exponentialRampToValueAtTime(Math.max(0.0002, volumeGain()), ctx.currentTime + 0.8);
    if(timer) clearInterval(timer);
    timer = setInterval(tick, TICK_MS);
    tick();
  }

  function stop(fade){
    if(!st.playing) return;
    st.playing = false;
    if(timer){ clearInterval(timer); timer = null; }
    var t = ctx.currentTime;
    bus.master.gain.cancelScheduledValues(t);
    bus.master.gain.setValueAtTime(Math.max(0.0002, bus.master.gain.value || volumeGain()), t);
    bus.master.gain.exponentialRampToValueAtTime(0.0001, t + (fade == null ? 1.2 : fade));
  }

  function volumeGain(){
    var v = clamp(st.volume, 0, 1);
    return st.enabled ? (v * v * 0.95) : 0; // 平方曲线：滑块低端更细腻
  }

  function applyVolume(){
    if(!st.playing) return;
    var t = ctx.currentTime;
    bus.master.gain.cancelScheduledValues(t);
    bus.master.gain.setTargetAtTime(Math.max(0.0001, volumeGain()), t, 0.05);
  }

  function setPaused(on){
    st.paused = !!on;
    var t = ctx.currentTime;
    bus.lp.frequency.cancelScheduledValues(t);
    bus.duck.gain.cancelScheduledValues(t);
    if(st.paused){
      bus.lp.frequency.setTargetAtTime(820, t, 0.08);
      bus.duck.gain.setTargetAtTime(0.4, t, 0.12);
    } else {
      bus.lp.frequency.setTargetAtTime(20000, t, 0.10);
      bus.duck.gain.setTargetAtTime(1, t, 0.15);
    }
  }

  /* 局势输入：实时算风险 + 滞回分级；升级 ≥2 级时插一记上升音当警报 */
  function setState(s){
    if(!st.dynamic) return;
    var r = riskOf(s || {});
    var prev = st.tier;
    /* 濒死硬线不参与平滑：高度 + 待受已经 ≥17 行时不能再等 1 秒才进危险层 */
    var hard = 0;
    if(s){
      var hh = clamp(s.height, 0, 20), pp = clamp(s.pending, 0, 40);
      if(hh + pp >= 17) hard = 0.78;
      if(hh >= 18) hard = Math.max(hard, 0.86);
    }
    st.risk = Math.max(st.risk * 0.55 + r * 0.45, hard);
    var want = 0;
    for(var i = 0; i < TIER_TH.length; i++){ if(st.risk >= TIER_TH[i]) want = i + 1; }
    if(want > prev){
      st.tier = want;
    } else if(want < prev){
      if(st.risk < TIER_TH[prev - 1] - TIER_HYST) st.tier = want;
    }
    if(st.tier - prev >= 2 && st.playing){
      var t = ctx.currentTime + 0.02;
      riser(t, 0.55, 0.075);
      crash(t + 0.5, 0.12);
      st.lastTierChangeBar = st.bar;
    }
  }

  /* 消行 / 垃圾行 / 升级的加花：全部落在当前和弦内，不会跑调 */
  function accent(type, data){
    if(!st.playing) return;
    data = data || {};
    var t = ctx.currentTime + 0.02;
    var chord = CHORDS[((Math.max(0, st.bar) % 4) + 4) % 4];
    var chordNow = chord.notes;
    if(type === "clear"){
      var n = clamp(data.lines || 1, 1, 4);
      var amp = 0.05 + n * 0.018;
      /* 让位：消行音效响起的这 0.2 秒把伴奏（经泵总线的 pad/贝斯/琶音/主音）
         压一下，音效的瞬态更清楚；下一拍底鼓会把泵重新拉回 1。 */
      try{
        var pg = bus.clearDuck.gain;
        pg.cancelScheduledValues(t);
        pg.setValueAtTime(Math.max(0.12, pg.value * 0.55), t);
        pg.linearRampToValueAtTime(1, t + 0.22);
      }catch(e){}
      /* 锯齿和弦刺，低通快速收暗：和消行音效的三角波错开音色 */
      for(var i = 0; i < chordNow.length; i++){
        var o = ctx.createOscillator(), g = envGain(t, 0.26, 0.004, amp);
        o.type = "sawtooth";
        o.frequency.value = mtof(chordNow[i] + 12);
        o.connect(g); g.connect(bus.master); g.connect(send.lead); g.connect(dlyIn);
        o.start(t); o.stop(t + 0.3);
      }
      if(data.b2b || n >= 4) crash(t, 0.08);
    } else if(type === "garbage"){
      /* 垃圾行来袭：低频闷响 + 反向噪声，提示“要抬了” */
      var o2 = ctx.createOscillator(), g2 = ctx.createGain();
      o2.type = "sine";
      o2.frequency.setValueAtTime(120, t);
      o2.frequency.exponentialRampToValueAtTime(46, t + 0.3);
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.16, t + 0.01);
      g2.gain.exponentialRampToValueAtTime(0.0008, t + 0.34);
      o2.connect(g2); g2.connect(bus.master);
      o2.start(t); o2.stop(t + 0.36);
      downlifter(t, 0.5, 0.05);
    } else if(type === "levelup"){
      /* 升级琶音：当前和弦的三个和弦音 + 根音高八度，任何和弦都不会跑调
         （以前用固定的 0/3/7/12 音程，F、C、G 三个和弦会奏出调外音）。 */
      var lvlSeq = [chordNow[0] + 12, chordNow[1] + 12, chordNow[2] + 12, chordNow[0] + 24];
      for(var k = 0; k < 4; k++){
        (function(kk){
          var tt = t + kk * 0.055;
          var oo = ctx.createOscillator(), gg = envGain(tt, 0.16, 0.004, 0.055);
          oo.type = "triangle";
          oo.frequency.value = mtof(lvlSeq[kk]);
          oo.connect(gg); gg.connect(bus.master); gg.connect(send.arp);
          oo.start(tt); oo.stop(tt + 0.18);
        })(k);
      }
    }
  }

  /* 结束：一记收尾和弦 + 下坠，随后淡出 */
  function gameOver(){
    if(!st.playing) return;
    var t = ctx.currentTime + 0.02;
    var chord = CHORDS[((Math.max(0, st.bar) % 4) + 4) % 4];
    for(var i = 0; i < chord.notes.length; i++){
      var o = ctx.createOscillator(), g = ctx.createGain();
      o.type = "sawtooth";
      o.frequency.value = mtof(chord.notes[i] - 12);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.10, t + 0.15);
      g.gain.exponentialRampToValueAtTime(0.0008, t + 2.2);
      o.connect(g); g.connect(bus.master); g.connect(send.pad);
      o.start(t); o.stop(t + 2.3);
      overNodes.push(o);
    }
    downlifter(t, 1.6, 0.09);
    stop(2.6);
  }

  return {
    start: start,
    stop: stop,
    setEnabled: function(on){
      st.enabled = !!on;
      if(st.enabled && st.playing) applyVolume();
      else if(!st.enabled) stop(0.5);
    },
    setVolume: function(v){ st.volume = clamp(v, 0, 1); applyVolume(); },
    setPaused: setPaused,
    setDynamic: function(on){ st.dynamic = !!on; if(!st.dynamic) st.tier = 2; },
    setState: setState,
    accent: accent,
    gameOver: gameOver,
    isPlaying: function(){ return st.playing; },
    debug: function(){
      return {
        playing: st.playing, enabled: st.enabled, paused: st.paused,
        dynamic: st.dynamic, volume: st.volume, bar: st.bar, step: st.step,
        section: st.section, tier: st.tier, risk: Math.round(st.risk * 1000) / 1000,
        effTier: st.forcedTier >= 0 ? st.forcedTier : st.tier,
        mute: st.mute,
        leadVariant: st.leadVariant,
        leadTone: st.leadTone,
        gates: st.gates, chord: CHORDS[((st.bar % 4) + 4) % 4].name,
        voices: st.voiceCount, ctxState: ctx.state, sampleRate: sr
      };
    },
    /* 测试 / 试听用：强制某个段落或等级（null / -1 取消） */
    setForcedSection: function(s){ st.forcedSection = s || null; },
    setForcedTier: function(n){ st.forcedTier = (n == null || n < 0) ? -1 : Math.floor(n); },
    /* 旋律 A/B/C/D：'fl'（默认）/ 'v6' / 'qwen' / 'gem-a' */
    setLeadVariant: function(name){ st.leadVariant = LEAD_TABLES[name] ? name : "fl"; },
    /* 主音音色 A/B：'v2'（默认 supersaw） / 'v1'（旧电子琴音色） */
    setLeadTone: function(name){ st.leadTone = (name === "v1") ? "v1" : "v2"; },
    /* 试听页的 solo / mute：传 { 层名: true } 关掉某层，传 { 层名: false } 恢复。
       层名是 kick/bass/roll/pad/hat/perc/arp/lead/danger/sub；为了少踩坑，
       把 gate 里的别名 clap 也映射到 perc。 */
    setMute: function(m){
      if(!m) return;
      var alias = { clap: "perc" };
      for(var k in m){
        var name = alias[k] || k;
        if(name in L) st.mute[name] = !!m[k];
      }
      applyGates(st.gates, ctx.currentTime + 0.02);
    },
    /* 干声模式（分析 / 排查用）：关掉混响与延迟的返回 */
    setDry: function(on){
      revOut.gain.value = on ? 0 : 0.68;
      dlyOut.gain.value = on ? 0 : 0.45;
    },
    /* 离线排程：从 0 开始把所有步进一次性排完（离线渲染 / 导出预览用） */
    scheduleOffline: function(seconds){
      st.playing = true; st.bar = -1; st.section = "intro"; st.risk = 0; st.tier = 0;
      gateState = {};
      var total = Math.ceil(seconds / STEP_DUR);
      for(var s = 0; s < total; s++) scheduleStep(s, s * STEP_DUR);
      bus.master.gain.setValueAtTime(volumeGain(), 0);
    }
  };
}

/* ============================================================
   实时单例
   ============================================================ */
var live = null;   // { ctx, eng }
/* 首次 ensureLive() 之前用户就改过的设置先记在这里，建好后补应用。
   否则「第一局」会先用默认音量 / 默认动态开关播出去，第二局才生效。 */
var prefs = { volume: null, dynamic: null };

function ensureLive(){
  if(live) return live;
  var AC = window.AudioContext || window.webkitAudioContext;
  if(!AC) return null;
  try{
    var c = new AC();
    live = { ctx: c, eng: makeEngine(c, {}) };
    if(prefs.volume != null) live.eng.setVolume(prefs.volume);
    if(prefs.dynamic != null) live.eng.setDynamic(prefs.dynamic);
    return live;
  }catch(e){
    return null;
  }
}

API.isSupported = function(){ return !!(window.AudioContext || window.webkitAudioContext); };
API.isPlaying = function(){ return !!(live && live.eng.isPlaying()); };

API.start = function(){
  var l = ensureLive();
  if(!l) return false;
  if(l.ctx.state === "suspended"){
    try{
      var pr = l.ctx.resume();
      if(pr && pr.catch) pr.catch(function(){});
    }catch(e){}
  }
  l.eng.start();
  return true;
};

API.stop = function(){ if(live) live.eng.stop(1.0); };

API.setEnabled = function(on){
  if(on){
    var l = ensureLive();
    if(!l) return;
    l.eng.setEnabled(true);
    if(!l.eng.isPlaying()) l.eng.start();
  } else if(live){
    live.eng.setEnabled(false);
  }
};
API.setVolume = function(v){ prefs.volume = clamp(v, 0, 1); if(live) live.eng.setVolume(prefs.volume); };
API.setPaused = function(on){ if(live) live.eng.setPaused(on); };
API.setDynamic = function(on){ prefs.dynamic = !!on; if(live) live.eng.setDynamic(prefs.dynamic); };
API.setState = function(s){ if(live) live.eng.setState(s); };
API.accent = function(type, data){ if(live) live.eng.accent(type, data); };
API.gameOver = function(){ if(live) live.eng.gameOver(); };

API.debug = function(){
  if(!live) return { playing: false, supported: API.isSupported() };
  var d = live.eng.debug();
  d.supported = true;
  return d;
};

API.setForcedSection = function(s){ if(live) live.eng.setForcedSection(s); };
API.setForcedTier = function(n){ if(live) live.eng.setForcedTier(n); };
API.setLeadVariant = function(n){ if(live) live.eng.setLeadVariant(n); };
API.setLeadTone = function(n){ if(live) live.eng.setLeadTone(n); };
API.setMute = function(m){ if(live) live.eng.setMute(m); };

/* 离线渲染出 AudioBuffer（试听页 / 自动分析用）。
   opt: { seconds, tier, section, sampleRate, volume } */
API.renderBuffer = function(seconds, opt){
  opt = opt || {};
  seconds = clamp(seconds || 8, 1, 120);
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if(!OAC) return Promise.reject(new Error("no OfflineAudioContext"));
  var sr = opt.sampleRate || 44100;
  var c = new OAC(2, Math.ceil(seconds * sr), sr);
  var eng = makeEngine(c, { volume: opt.volume == null ? 0.8 : opt.volume });
  eng.setEnabled(true);
  if(opt.tier != null) eng.setForcedTier(opt.tier);
  if(opt.section) eng.setForcedSection(opt.section);
  if(opt.leadVariant) eng.setLeadVariant(opt.leadVariant);  // 离线单层自检 / 试听导出指定旋律版本
  if(opt.leadTone) eng.setLeadTone(opt.leadTone);           // 离线渲染指定主音音色（v1/v2 A/B）
  if(opt.mute) eng.setMute(opt.mute);   // 分析 / 试听单层时用
  if(opt.dry) eng.setDry(true);         // 分析音高时关掉混响 / 延迟尾巴
  eng.scheduleOffline(seconds);
  return c.startRendering();
};

/* 离线渲染并统计：Promise<{rms, peak, perSecond, duration}>。
   不依赖声卡，可用于无头浏览器里的自动验证 / 生成试听文件。 */
API.renderOffline = function(seconds, opt){
  opt = opt || {};
  seconds = clamp(seconds || 8, 1, 120);
  var sr = opt.sampleRate || 44100;
  return API.renderBuffer(seconds, opt).then(function(buf){
    var ch0 = buf.getChannelData(0), ch1 = buf.getChannelData(1);
    var peak = 0, sum = 0, n = ch0.length;
    var per = [], segSum = 0, segN = 0;
    var step = Math.floor(sr);
    for(var i = 0; i < n; i++){
      var v = (ch0[i] + ch1[i]) * 0.5;
      if(v > peak) peak = v;
      if(-v > peak) peak = -v;
      sum += v * v;
      segSum += v * v; segN++;
      if(i % step === step - 1){
        per.push(Math.sqrt(segSum / Math.max(1, segN)));
        segSum = 0; segN = 0;
      }
    }
    if(segN > 0) per.push(Math.sqrt(segSum / segN));
    return {
      duration: buf.duration,
      rms: Math.sqrt(sum / Math.max(1, n)),
      peak: peak,
      perSecond: per,
      tier: opt.tier == null ? null : opt.tier,
      section: opt.section || null
    };
  });
};

window.BlockfallBGM = API;

/* 自动播放策略：只要用户在页面上有任何手势，就顺手把挂起的 AudioContext 唤醒。
   没有这一步时，若 start() 不是由点击触发（例如网址 #seed 自动开局），
   音乐会一直等到下一次 2 秒轮询才恢复。 */
try{
  var wake = function(){
    if(live && live.ctx.state === "suspended"){
      try{
        var p = live.ctx.resume();
        if(p && p.catch) p.catch(function(){});
      }catch(e){}
    }
  };
  document.addEventListener("pointerdown", wake, true);
  document.addEventListener("keydown", wake, true);
}catch(e){}
})();
