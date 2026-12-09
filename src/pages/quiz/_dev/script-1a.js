
"use strict";
/* SECTION: constants */
/* 实验室选项：两侧使用同一条方块序列（持久化在 localStorage，加载时恢复） */
try{ if(localStorage.getItem("lab.sameSeq") === "1") labSameSeq = true; }catch(e){}
const COLS = 10, ROWS = 20;
const FIELD_ROWS = 40;             // 标准 10×40 内部矩阵
const BUF = FIELD_ROWS - ROWS;     // 20：首个可见完整行在矩阵中的行号
const TOT = FIELD_ROWS;
const VIS_ROWS = ROWS + 0.5;       // 可见高度：底部完整 20 格 + 顶部半格缓冲
const OVER_ROWS = 1.5;             // 预留超屏模式：顶部条带显示的行数（20.5 + 1.5 = 22 行总高度）
const TOP_TINT = 2.5;              // 顶部高亮区高度（2 行生成区 + 上方半格）
const SPAWN_UP = 2;                // 生成位置被占时，最多向上尝试 2 格
const TYPES = ["I","J","L","O","S","T","Z"];
const COLOR = { I:"#2ee6f6", J:"#4b7bff", L:"#ffab3d", O:"#ffd93d", S:"#3ddc84", T:"#c05cff", Z:"#ff5c7a", G:"#7c8698" };
const BASE_MATRIX = {
  I: [[0,0,0,0],[1,1,1,1],[0,0,0,0],[0,0,0,0]],
  J: [[1,0,0],[1,1,1],[0,0,0]],
  L: [[0,0,1],[1,1,1],[0,0,0]],
  O: [[1,1],[1,1]],
  S: [[0,1,1],[1,1,0],[0,0,0]],
  T: [[0,1,0],[1,1,1],[0,0,0]],
  Z: [[1,1,0],[0,1,1],[0,0,0]]
};
/* 踢墙偏移：x 向右为正，y 向下为正（已按标准 SRS 表翻转纵轴符号） */
const KICK_JLSTZ = {
  "01":[[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
  "10":[[0,0],[1,0],[1,1],[0,-2],[1,-2]],
  "12":[[0,0],[1,0],[1,1],[0,-2],[1,-2]],
  "21":[[0,0],[-1,0],[-1,-1],[0,2],[-1,2]],
  "23":[[0,0],[1,0],[1,-1],[0,2],[1,2]],
  "32":[[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
  "30":[[0,0],[-1,0],[-1,1],[0,-2],[-1,-2]],
  "03":[[0,0],[1,0],[1,-1],[0,2],[1,2]]
};
/* I 踢墙偏移（同样翻转纵轴）。第 4/5 测试的 y 符号与 JLSTZ 不同，
   贴地旋转要靠向上 2 格的偏移抬起，写反会失去标准的 I 地面踢墙。 */
const KICK_I = {
  "01":[[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
  "10":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "12":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
  "21":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "23":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "32":[[0,0],[-2,0],[1,0],[-2,1],[1,-2]],
  "30":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "03":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]]
};

/* 180° 旋转踢墙：与主流实现一致的六段测试，按「起手朝向 → 目标朝向」分组。
   每组依次是：原地 → 抬 / 压一格 → 左右解锁 → 左右「拉链」，东↔西两向没有向下的踢墙，
   改为两格高的跳（TALL JUMP）。y 向下为正，所以向上的位移写成负值。
   朝向编号：0 = 北（上）、1 = 东（右）、2 = 南（下）、3 = 西（左）。 */
const KICK_180 = {
  "02":[[0,0],[0,-1],[1,-1],[-1,-1],[1,0],[-1,0]],   // 北 → 南：抬离地面 / 左右解锁 / 左右拉链
  "20":[[0,0],[0,1],[-1,1],[1,1],[-1,0],[1,0]],      // 南 → 北：压离天花板
  "13":[[0,0],[1,0],[1,-2],[1,-1],[0,-2],[0,-1]],    // 东 → 西：贴墙 / 高跳 / 受限跳 / 拉链
  "31":[[0,0],[-1,0],[-1,-2],[-1,-1],[0,-2],[0,-1]]  // 西 → 东：镜像
};

/* SRS+：I 块单独一张踢墙表，左右（顺时针 / 逆时针）两侧互为镜像，转起来不会“偏手”：
   SRS 里 0→R 先往左探 2 格、R→2 先往左探 1 格；SRS+ 把这两步换成右侧优先的对称版本，
   贴墙 / 地面踢墙两个方向都能成立。生成时的预旋转也走这张表，所以从出场朝向起就对称。 */
const KICK_I_PLUS = {
  "01":[[0,0],[1,0],[-2,0],[-2,1],[1,-2]],
  "12":[[0,0],[-1,0],[2,0],[-1,-2],[2,1]],
  "23":[[0,0],[2,0],[-1,0],[2,-1],[-1,2]],
  "30":[[0,0],[1,0],[-2,0],[1,2],[-2,-1]],
  "10":[[0,0],[-1,0],[2,0],[-1,2],[2,-1]],
  "21":[[0,0],[-2,0],[1,0],[-2,-1],[1,2]],
  "32":[[0,0],[1,0],[-2,0],[1,-2],[-2,1]],
  "03":[[0,0],[-1,0],[2,0],[2,1],[-1,-2]]
};
/* 按当前设置挑踢墙表：I 用 SRS+ 或 SRS 版，其余块不变 */
function kickTable(type){
  if(type === "I") return tune.srsPlus === false ? KICK_I : KICK_I_PLUS;
  return KICK_JLSTZ;
}
const DEFAULT_KEYS = {
  left:"ArrowLeft", right:"ArrowRight", cw:"ArrowUp", ccw:"KeyZ", flip:"KeyA",
  soft:"ArrowDown", hard:"Space", hold:"KeyC", pause:"KeyP", restart:"KeyR",
  undo:"Ctrl+KeyZ", redo:"Ctrl+KeyY",
  /* 「下一题」：只有挖掘挑战页把它加进设置面板（dig.js 会往 ACTIONS 里补一行），
     其它页面按键没有绑定动作；默认 N。 */
  nextPuzzle:"KeyN"
};
const KEY_LABELS = {
  ArrowLeft:"←", ArrowRight:"→", ArrowUp:"↑", ArrowDown:"↓", Space:"空格",
  Escape:"Esc", Enter:"Enter", ShiftLeft:"左 Shift", ShiftRight:"右 Shift",
  ControlLeft:"左 Ctrl", ControlRight:"右 Ctrl", AltLeft:"左 Alt", AltRight:"右 Alt"
};
const ACTIONS = [
  ["left","左移","水平向左一格"],
  ["right","右移","水平向右一格"],
  ["ccw","逆时针旋转","SRS 含踢墙"],
  ["cw","顺时针旋转","SRS 含踢墙"],
  ["flip","180° 旋转","一次转半圈，简易踢墙"],
  ["soft","软降","按住加速下落，每格 +1 分"],
  ["hard","硬降","立即落底并锁定，每格 +2 分"],
  ["hold","暂存","与暂存位互换，每块一次"],
  ["pause","暂停 / 继续","Esc 也可暂停"],
  ["restart","重新开始","清空本局并重开"],
  ["undo","撤销","练习模式：撤回上一次落块（Ctrl+Z）"],
  ["redo","重做","练习模式：恢复被撤销的落块（Ctrl+Y）"]
];
const DEFAULT_TUNE = { mode:"marathon", das:150, arr:40, sdf:30, lock:500, resets:15, dcd:0, dasClock:"precise", spawnWait:80, clearWait:220, volume:0.80, music:true, musicVolume:0.55, bgmDynamic:true, ghost:true, overflowView:true, overflowReserve:false, garbagePreview:true, blockWarn:true, sound:true, fx:true, fxMove:true, fxGarbage:true, preRotate:true, preHold:true, srsPlus:true, pieceSeams:true, skin:"outline", skinVersion:2, bfCap:14, bfTrainingPressure:false, bfStartWaves:2 };

/* 游戏模式：马拉松（标准规则）、练习（无重力、锁定与重置无限、可撤销重做）、
   人机对战、单人反噬练习（Backfire：只玩自己一块场地，自己打出的攻击下一块出场前抬回自己）。 */
function practiceMode(){ return tune.mode === "practice"; }
/* 【挖掘挑战页 additive 钩子】实时试做展开右侧 BOT 场地时，引擎模式会临时切到 versus（双场地排版），
   但玩家自己这一侧必须继续按「练习模式」规则玩（无限 HOLD、撤销等）。
   这个标志只由挖掘挑战页在实时试做期间设置，其它页面恒为 false/未定义。 */
function playerPracticeLike(){
  return practiceMode() || (typeof window !== "undefined" && !!window.__digPlayerPractice);
}
function versusMode(){ return tune.mode === "versus"; }
function soloBackfireMode(){ return tune.mode === "backfire"; }
/* 核弹练习：攻击「直接」变成自己的待抬垃圾（不进攻击条的正常抵消 / 吃下队列） */
function soloNukeMode(){ return tune.mode === "nuke"; }
/* 垃圾训练：单人 + 按块数固定波次注入垃圾（复用 Backfire 的单场地/队列语义，但不回弹攻击）。
   通过 window.__garbageTrain 标记启用；不对应独立 tune.mode，避免复制一整套布局/模式代码。 */
function garbageTrainMode(){ return !!window.__garbageTrain && soloBackfireMode(); }
/* 零重力规则：练习模式、人机对战、单人反噬练习 / 核弹练习都固定 0G、锁定与重置无限 */
function endlessRules(){ return practiceMode() || versusMode() || soloBackfireMode() || soloNukeMode(); }
function resetLimit(){ return endlessRules() ? Infinity : Math.max(0, Number(tune.resets) || 0); }

const STORE_KEYS = "blockfall.keys.v1", STORE_TUNE = "blockfall.tune.v1", STORE_BEST = "blockfall.best.v1", STORE_RECORDS = "blockfall.records.v1";
const MAX_FALL = 20; // 强制下压（重置额度用尽后的 forcedFall）：单帧最多 20 格、逐格检测碰撞
/* 最高速度 20G = 每 1/60 秒最多 20 格（= 1200 格/秒），换算成「每格最短间隔 ms」。
   重力与软降都按这个**时间基**计算：30/60/120/144Hz 下实际下落速度一致（不再按帧封顶）。
   注：MAX_FALL 只用于强制下压，不参与普通重力/软降的限速。 */
const MIN_FALL_MS = (1000 / 60) / MAX_FALL; // ≈0.8333ms/格 = 20G 上限

/* 速度：全部等级都用标准公式直接算（见 speedMs），公式值快于 20G 时由 MIN_FALL_MS 封顶；
   下落用时间累加器，实际速度与帧率无关。 */
/* 锁定延迟：19 级及以前完全用设置滑块；20 级起把高阶锁定表的 M1 映射到 20 级，
   之后每级对应 M2、M3……，并取「滑块值」与「该级表值」中的较小值，保证不会更宽松。
   表只有 M1–M21 共 21 档（491.6 → 91.6），20 级以后每升一级就换一档；40 级封顶在 M21。
   之前这张表被补成了 30 项、前 10 项都是 491.6，导致 20–29 级表值一直是 491.6，
   和默认滑块 500ms 几乎一样 → “超过 20G 后锁定延迟没有变短”。 */
const HIGH_LOCK_MS = [
  491.6, 460, 420, 380, 340, 291.6, 280, 260, 250, 220, 191.6,
  190, 180, 170, 160, 141.6, 140, 130, 120, 110, 91.6
];
function lockTableIndex(){
  const lv = Math.max(1, level);
  if(lv < 20) return -1;
  return Math.min(HIGH_LOCK_MS.length - 1, lv - 20); // 20 级 = M1
}
function lockDelayMs(){
  if(endlessRules()) return Infinity; // 练习 / 对战：不自动锁定
  const slider = Math.max(0, Number(tune.lock) || 0);
  const idx = lockTableIndex();
  if(idx < 0) return slider; // 19 级已进入 20G，但仍用滑块
  return Math.min(slider, HIGH_LOCK_MS[idx]);
}
function fmtMs(ms){ return Number.isInteger(ms) ? String(ms) : ms.toFixed(1); }
/* 锁定延迟文案：20 级起标出当前生效的档位，方便确认表值有没有真的压下来 */
function lockText(){
  if(endlessRules()) return "∞";
  const ms = lockDelayMs();
  const idx = lockTableIndex();
  if(idx < 0) return fmtMs(ms) + "ms";
  const table = HIGH_LOCK_MS[idx];
  return fmtMs(ms) + "ms（M" + (idx + 1) + (ms < table ? " · 滑块更短" : "") + "）";
}
function clearDelayMs(){
  const v = Number(tune.clearWait);
  return (isFinite(v) && v >= 0) ? v : 220;   /* 0 = 不显示消行延迟（立刻塌落） */
}

/* SECTION: state */
let board, bag = [], queue = [], cur = null, curState = null, curSpawn = null; // curSpawn：本块的生成位（撤销时放回这里）
let holdType = null, canHold = true;
let score = 0, lines = 0, level = 1, combo = -1, b2b = false, tspins = 0;
let b2bChain = 0;            // 连续 B2B 的次数（HOLD 下方的 “B2B ×N”）
let lastClear = { spin:"", lines:0, b2b:0, combo:0 }; // HOLD 下方显示的消行信息
let clearInfoMs = 1e9;       // 距上次显示消行信息过了多久（用于 1 秒常显 + 1 秒淡出）
let botClearInfoMs = 1e9;    // 同上，BOT 侧独立计时
const CLEAR_WORD = { 1:"SINGLE", 2:"DOUBLE", 3:"TRIPLE", 4:"QUAD" };
let best = 0;
try{ best = Number(localStorage.getItem(STORE_BEST) || 0); }catch(e){}
if(!isFinite(best) || best < 0) best = 0; // 防止本地存储被写入坏值 / 访问被禁用
let playMs = 0, pieces = 0, hudLevel = 1; // 本局有效用时 / 已放置块数（暂停时间不计入用时）
let running = false, paused = false, over = false, pausedByModal = false;
let gravityAcc = 0, lockAcc = 0, lockResets = 0, lockFloorRow = 0, grounded = false;
let forceLock = false;
let hardDropLock = false; // 本次锁定是否由硬降触发：决定播放硬降音还是锁定音
let forcedFall = false; // 重置额度用尽后的强制下落：最高重力、不穿模
let clearing = null, clearAcc = 0;
let clutchPending = false; // 上一次落块是否消除了行：决定下一块被堵时能否触发 Clutch 抬升
let spawnWait = null;      // 锁定后到下一块出现前的窗口计时；null = 不在窗口内
let pieceUid = 0;          // 每一块四连方的唯一编号：场地渲染靠它把同一块的格子连起来画
                           // 窗口时长使用 tune.spawnWait（手感设置里的「出块间隔」）
let lastAction = "", lastKick = 0;
let keys = loadJSON(STORE_KEYS, DEFAULT_KEYS);
let tune = loadJSON(STORE_TUNE, DEFAULT_TUNE);
/* 旧存档迁移：皮肤的默认值改成了「描边」。
   只有“老存档”（还没写过 skinVersion 的那份）才迁移，用户之后自己选的皮肤照常保存、不再被覆盖。 */
const rawTune = (function(){ try{ return JSON.parse(localStorage.getItem(STORE_TUNE) || "null"); }catch(e){ return null; } })();
if(rawTune){
  if(rawTune.fxMove === undefined) tune.fxMove = rawTune.fx !== false;
  if(rawTune.fxGarbage === undefined) tune.fxGarbage = rawTune.fx !== false;
}
/* 音效一次性修复：早期版本/测试页面可能把 fx 写成 false 存在本地，
   这里只在「从未写过 soundVersion」时把它恢复成开，之后用户自己关掉不会再被覆盖。 */
if(rawTune && rawTune.soundVersion !== 1){
  tune.fx = (rawTune.fx === undefined ? true : true);
  tune.soundVersion = 1;
  saveTune();
}
if(rawTune && (rawTune.skinVersion !== 2 || rawTune.skin === "shadow")){
  tune.skin = "outline";
  tune.skinVersion = 2;
  saveTune();
}
/* 背景音乐是后加的开关：老存档如果之前把「音效」关掉了，默认也把音乐关掉
   （尊重用户原来的静音意图）；用户之后自己打开音乐就正常保存，不再覆盖。 */
if(rawTune && rawTune.sound === false && rawTune.music === undefined){
  tune.music = false;
  saveTune();
}
/* 超屏视野：默认开启。旧存档没有 overflowView 时 loadJSON 会自动补上 DEFAULT_TUNE 的 true；
   渲染判断统一用 tune.overflowView !== false —— 只有明确存成 false 才关闭。
   显示方案：
     · 默认（overflowReserve 未开）：场地布局保持原来的 20.5 行，缓冲行方块画在场地画布外侧
       （挂在 board-wrap 里的绝对定位 overlay，和攻击条同一思路：向上延伸、不占布局）；
     · overflowReserve === true：旧的「22 行」方案，缩小场地、在布局内预留顶部条带。
   overflowReserve 默认关；旧存档没有这个键 → loadJSON 补 false → 走默认外侧模式。
   只在「超屏视野」开启时生效（overflowReserveOn 里同时判断）。
   测试钩子：网址带 #overflowview=off / #overflowview=0 时只在本次页面关闭（不写存档，用于回归对比）；
             #overflowreserve=on|off 只在本次页面临时切换预留模式（不写存档，用于截图 / 回归）。
   ⚠ hash 临时覆盖不能落盘：后续任何 saveTune() 都要把被 hash 覆盖的字段还原成原值再写，
   否则用户改别的设置时会把"预览模式"永久存进存档。 */
let ovHashPreview = false, ovHashTouchedView = false, ovHashTouchedReserve = false;
let ovHashSavedView = null, ovHashSavedReserve = null;
try{
  const h = location.hash || "";
  const noteHash = function(){
    if(!ovHashPreview){
      ovHashPreview = true;
      ovHashSavedView = tune.overflowView;
      ovHashSavedReserve = tune.overflowReserve;
    }
  };
  if(/(?:^|[#&])overflowview=(?:off|0)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedView = true; tune.overflowView = false; }
  if(/(?:^|[#&])overflowreserve=(?:off|0)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedReserve = true; tune.overflowReserve = false; }
  else if(/(?:^|[#&])overflowreserve=(?:on|1)(?:&|$)/.test(h)){ noteHash(); ovHashTouchedReserve = true; tune.overflowReserve = true; }
}catch(e){}
function overflowViewOn(){ return tune.overflowView !== false; }
function overflowReserveOn(){ return overflowViewOn() && tune.overflowReserve === true; }
let held = {
  L:{ down:false, downAt:0, t:0, next:0, blocked:false, charged:false, pending:false, dcdUntil:0, dcdT:0 },
  R:{ down:false, downAt:0, t:0, next:0, blocked:false, charged:false, pending:false, dcdUntil:0, dcdT:0 },
  active:null, soft:false
};
/* 横移计时用「真实按键时刻」，不用每帧累加：
   t = 现在 - downAt = 已经按住多少毫秒。掉帧、卡顿、切后台都只会让这一帧晚点执行，
   不会把卡顿的时间算进按住时长（之前「按一下就贴墙」就是累加器把一帧 100ms 的
   卡顿整段记进了 DAS）。DAS / ARR 仍然按毫秒算，不受帧率影响。 */
function gameNow(){ try{ return performance.now(); } catch(e){ return Date.now(); } }
/* 事件自带的时间戳和 performance.now() 同一条时间轴，用的是「事件真正发生的时刻」。
   主线程被卡住时，keydown/keyup 会晚派发：如果直接用派发时刻，按住时长会被记短/记长。
   所以按下时刻优先用 e.timeStamp；时基对不上（个别环境是 epoch 毫秒）就退回当前时刻。 */
function eventClock(evTs){
  const now = gameNow();
  if(typeof evTs !== "number" || !(evTs > 0)) return now;
  let ts = evTs;
  if(ts > 1e12) ts -= (performance.timeOrigin || 0);
  if(Math.abs(now - ts) > 2000) return now;   // 时基不一致：宁可退回
  return ts;
}
function updateHeldClock(){
  const now = gameNow();
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    /* DCD：跨块接续延迟窗口内，DAS 充能冻结在接续瞬间的进度，
       窗口结束后从同一进度继续，不把窗口时间算进按住时长。 */
    if(st.dcdUntil){
      if(now < st.dcdUntil){
        st.t = st.dcdT;
        st.charged = st.t >= st.next;
        continue;
      }
      st.downAt = now - st.dcdT;
      st.dcdUntil = 0;
    }
    const heldMs = now - st.downAt;
    st.t = heldMs > 0 ? heldMs : 0;
    if(st.t >= st.next) st.charged = true;
  }
}
/* SECTION: pre-input（消行等待期预输入）
   按住旋转 / 暂存键即武装，中途松手即解除；窗口结束时仍按住才结算触发，
   只点一下（已松开）不生效。旋转与暂存可同时武装、同时触发。 */
let pre = { cwDown:false, ccwDown:false, lastDir:0, holdDown:false };
function inWindow(){ return clearing !== null || spawnWait !== null; }
function preRotDir(){
  if(pre.cwDown && pre.ccwDown) return pre.lastDir;   // 两向都按住时取最后按下者
  if(pre.cwDown) return 1;
  if(pre.ccwDown) return -1;
  return 0;
}
function clearPreInput(){ pre.cwDown = pre.ccwDown = pre.holdDown = false; pre.lastDir = 0; }
/* 游戏进行中始终跟随旋转 / 暂存键的物理按住状态——锁定前就按住也算预输入；
   窗口内松开即解除；锁定开新窗时按键先于窗口发生，需在此补捕当前按住状态 */
function capturePreOnLock(){
  // 只有「按住型」需要在锁定瞬间补捕物理按住状态；点击型 / 关闭时都不做
  if(preModeOf("rot") === "hold"){
    if(heldKeyOf("cw")) pre.cwDown = true;
    if(heldKeyOf("ccw")) pre.ccwDown = true;
  }
  if(preModeOf("hold") === "hold" && heldKeyOf("hold")) pre.holdDown = true;
}
function heldKeyOf(action){ return !!keyPhys[action]; }
let keyPhys = {}; // action -> 物理按住（keydown 记录，keyup 清除）
let downActs = {}; // 物理键位 -> 按下时解析到的动作（keyup 反查用：组合键抬起时 combo 可能凑不出来）
/* 预输入三种模式：off = 不接受；hold = 窗口内按住、出块时仍按住才生效；
   click = 窗口内点一下即锁存，出块时结算一次（连点只一次，旋转取最后方向）。 */
function preModeOf(act){
  let m = act === "hold" ? tune.preHoldMode : tune.preRotMode;
  if(m !== "off" && m !== "hold" && m !== "click") m = "click";
  return m;
}
function selTune(id, key, freq){
  const n = el(id);
  if(!n) return;
  n.addEventListener("change", function(){
    tune[key] = n.value;
    try{ saveTune(); }catch(e){}
    try{ beep(freq || 640, .04, "square", .02); }catch(e){}
    syncTuneUI();
  });
}
function preSel(id, key, freq){
  const n = el(id);
  if(!n) return;
  n.value = preModeOf(key === "preHoldMode" ? "hold" : "rot");
  n.addEventListener("change", function(){
    tune[key] = n.value;
    try{ saveTune(); }catch(e){}
    try{ beep(freq, .04, "square", .02); }catch(e){}
  });
}function setKeyPhys(action, down){
  keyPhys[action] = down;
  if(over) return;
  const mode = preModeOf(action === "hold" ? "hold" : "rot");
  if(mode === "off") return;
  if(mode === "click"){
    if(!down) return;                 // 松开不解除
    if(!inWindow()) return;           // 只在方块出现前的窗口内锁存
    if(action === "cw"){ pre.cwDown = true; pre.lastDir = 1; }
    else if(action === "ccw"){ pre.ccwDown = true; pre.lastDir = -1; }
    else if(action === "hold") pre.holdDown = true;
    return;
  }
  // 按住型：跟随物理按住状态，窗口内松手即解除
  if(action === "cw"){ pre.cwDown = down; if(down) pre.lastDir = 1; }
  else if(action === "ccw"){ pre.ccwDown = down; if(down) pre.lastDir = -1; }
  else if(action === "hold") pre.holdDown = down;
}
/* 按下方向键：该侧独立充能，并成为当前生效侧 */
/* 计时口径（设置里可切）：
     precise = 用按键真实发生的时刻（e.timeStamp）。掉帧 / 主线程卡顿只会让这一帧晚点处理，
               不会把卡顿算进按住时长 —— 这是默认值。
     loose   = 用「程序处理到这一下」的时刻（gameNow()）。输入被推迟时按下时刻也跟着推迟，
               于是同一段物理按住时间会被记短/记长，手感更"软"，但和帧节奏绑在一起。 */
/* 计时固定为「按键真正发生的时刻」：卡顿只会让这一帧晚点处理，不会把卡顿算进按住时长。 */
function shiftClock(evTs){ return eventClock(evTs); }
function pressShift(side, evTs){
  updateHeldClock();   // 先把两侧的按住时长刷新到此刻，日志里的 t 才是真实值
  const at = shiftClock(evTs);
  const lag = gameNow() - at;
  inLogEnsureT0();
  ilog("KEY↓", side + " 按下前 " + inHeldText() + inEvText(at, lag) + " | cur=" + inCurText());
  const st = held[side];
  st.down = true; st.downAt = at; st.t = Math.max(0, gameNow() - at);
  st.next = tune.das; st.blocked = false; st.charged = false;
  st.dcdUntil = 0; st.dcdT = 0;
  held.active = side;
  // 场上没有方块（消行 / 出块窗口里按下的）：这一下按键的 1 格留到出块时补
  st.pending = !cur;
  tryMove(side === "L" ? -1 : 1, 0);
}
/* 松开方向键：若另一侧仍按住，当前生效侧回退到它，其充能进度保留 */
function releaseShift(side, evTs){
  updateHeldClock();   // 松开前刷新，日志里的 t 就是真实按住时长
  const st = held[side];
  if(!st.down) return;
  const upEv = shiftClock(evTs), upNow = gameNow();
  const heldMs = Math.max(0, upEv - st.downAt);
  inLogUpAt[side] = upNow;      // 记录“松开被处理”的时刻，供 !!JUMP 判断同帧松开
  st.down = false; st.pending = false;
  if(edgeBumpSide === side) edgeBumpSide = null;
  st.dcdUntil = 0; st.dcdT = 0;
  inLogEnsureT0();
  ilog("KEY↑", side + " 松开 按住" + heldMs.toFixed(1) + "ms" + inEvText(upEv, upNow - upEv) + " " + inHeldText());
  if(held.active !== side) return;
  const other = side === "L" ? held.R : held.L;
  held.active = other.down ? (side === "L" ? "R" : "L") : null;
}
/* 出块后接续方向键：按住不放时，蓄力计时是连续的（跨块不清零）——
   已充满就按 ARR 续移（出块前蓄 DAS：ARR=0 时一出场贴墙），没充满就接着蓄剩下的部分。
   只有「松开再按」才会在 pressShift 里把 t 清回 0。 */
function rearmShift(){
  const now = gameNow();
  const dcd = Math.max(0, Number(tune.dcd) || 0);
  let any = null;
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    any = k;
    /* DCD 只作用于「跨块时已经按住」的方向：出块窗口里刚按下的键（pending）
       仍按新按下处理，不冻结它的 DAS。 */
    if(dcd > 0 && !st.pending){
      st.dcdUntil = now + dcd;
      st.dcdT = st.t;
    } else {
      st.dcdUntil = 0; st.dcdT = 0;
    }
    if(st.blocked || st.charged || st.t >= st.next){ st.blocked = false; st.next = st.t; }
  }
  if(any) held.active = (held.active && held[held.active].down) ? held.active : any;
  // 窗口期里按下的那一下：补上 1 格（当时场上没有方块，tryMove 没生效）
  if(held.active){
    const st = held[held.active];
    if(st && st.down && st.pending){
      st.pending = false;
      tryMove(held.active === "L" ? -1 : 1, 0);
    }
  }
}
/* 旋转后：只解除贴墙暂停，下一次移动仍等一个 ARR，不提前触发也不重置 DAS 充能 */
function rearmAfterRotate(){
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down || !st.blocked) continue;
    st.blocked = false;
    st.next = st.t + Math.max(tune.arr, 1);
  }
}
/* 方块移动后，原本撞墙/撞块停下的方向可能重新有空间：
   解除 blocked，并把重复计时对齐到当前时刻，避免解除后一次补跳好几格 */
function releaseWallBlock(){
  for(const k of ["L","R"]){
    const st = held[k];
    if(st.blocked){ st.blocked = false; st.next = st.t; }
  }
}
/* 暂停 / 失焦 / 改键时清空所有按住状态，避免恢复后出现“自己往左走”“软降卡住” */
function clearInputState(){
  for(const k of ["L","R"]){
    const st = held[k];
    st.down = false; st.downAt = 0; st.t = 0; st.next = 0; st.blocked = false; st.charged = false; st.pending = false; st.dcdUntil = 0; st.dcdT = 0;
  }
  held.active = null; held.soft = false; edgeBumpSide = null;
  keyPhys = {}; downActs = {}; clearPreInput();
}
let rafId = 0, prevTs = 0;

function loadJSON(k, d){
  try{ const v = JSON.parse(localStorage.getItem(k)); if(!v || typeof v !== "object") return Object.assign({}, d);
    const out = Object.assign({}, d); for(const p in d) if(typeof v[p] === typeof d[p]) out[p] = v[p]; return out; }
  catch(e){ return Object.assign({}, d); }
}
function saveKeys(){ try{ localStorage.setItem(STORE_KEYS, JSON.stringify(keys)); }catch(e){} }
function saveTune(){
  try{
    let out = tune;
    if(ovHashPreview){
      /* 有 hash 临时覆盖时：被覆盖过的字段写回原值，避免把预览模式永久存档 */
      out = Object.assign({}, tune);
      if(ovHashTouchedView) out.overflowView = ovHashSavedView;
      if(ovHashTouchedReserve) out.overflowReserve = ovHashSavedReserve;
    }
    localStorage.setItem(STORE_TUNE, JSON.stringify(out));
  }catch(e){}
}

/* SECTION: local records（本地成绩记录，只存于当前浏览器） */
function loadRecords(){
  try{
    const v = JSON.parse(localStorage.getItem(STORE_RECORDS));
    if(!Array.isArray(v)) return [];
    return v.filter(function(r){ return r && typeof r.score === "number" && isFinite(r.score); })
      .sort(function(a, b){ return b.score - a.score; }).slice(0, 10);
  }catch(e){ return []; }
}
let records = loadRecords();
if(records.length && records[0].score > best) best = records[0].score; // 最高分与记录保持一致
function saveRecords(){ try{ localStorage.setItem(STORE_RECORDS, JSON.stringify(records)); }catch(e){} }
function pw2(n){ return (n < 10 ? "0" : "") + n; }
function fmtTime(ms){
  const total = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(total / 3600), m = Math.floor(total % 3600 / 60), s = total % 60;
  return (h ? h + ":" + pw2(m) : String(m)) + ":" + pw2(s);
}
function fmtDate(ts){
  const d = new Date(ts || Date.now());
  return pw2(d.getMonth() + 1) + "-" + pw2(d.getDate()) + " " + pw2(d.getHours()) + ":" + pw2(d.getMinutes());
}
function addRecord(entry){
  if(!entry || !(entry.score > 0)) return;
  records.push(entry);
  records.sort(function(a, b){ return (b.score - a.score) || (b.lines - a.lines) || (b.time - a.time); });
  records = records.slice(0, 10);
  saveRecords();
  renderRecords();
}
function renderRecords(){
  const box = el("recordRows");
  const empty = el("recordEmpty");
  box.textContent = "";
  if(!records.length){ if(empty) empty.style.display = ""; return; }
  if(empty) empty.style.display = "none";
  records.forEach(function(r, i){
    const tr = document.createElement("tr");
    const rank = document.createElement("td"); rank.textContent = "#" + (i + 1);
    const sc = document.createElement("td"); const b = document.createElement("b"); b.textContent = r.score; sc.appendChild(b);
    const ln = document.createElement("td"); ln.textContent = r.lines || 0;
    const lv = document.createElement("td"); lv.textContent = r.level || 1;
    const tm = document.createElement("td"); tm.textContent = fmtTime((r.time || 0) * 1000);
    const dt = document.createElement("td"); dt.textContent = fmtDate(r.at); dt.style.color = "var(--dim)";
    tr.appendChild(rank); tr.appendChild(sc); tr.appendChild(ln); tr.appendChild(lv); tr.appendChild(tm); tr.appendChild(dt);
    box.appendChild(tr);
  });
}

/* SECTION: piece geometry */
function rotateMatrix(m){
  const n = m.length, out = [];
  for(let r=0;r<n;r++){ out.push([]); for(let c=0;c<n;c++) out[r].push(m[n-1-c][r]); }
  return out;
}
const SHAPES = {};
for(const t of TYPES){
  const states = []; let m = BASE_MATRIX[t];
  for(let s=0;s<4;s++){
    const cells = [];
    for(let r=0;r<m.length;r++) for(let c=0;c<m.length;c++) if(m[r][c]) cells.push([r,c]);
    states.push({ cells:cells, size:m.length });
    m = rotateMatrix(m);
  }
  SHAPES[t] = states;
}
function occupied(type, rot, x, y){
  const st = SHAPES[type][rot];
  const out = [];
  for(const p of st.cells) out.push([p[1] + x, p[0] + y]);
  return out;
}
function fits(type, rot, x, y){
  for(const p of occupied(type, rot, x, y)){
    const c = p[0], r = p[1];
    if(c < 0 || c >= COLS || r >= TOT) return false;
    if(r >= 0 && board[r][c]) return false;
  }
  return true;
}

/* SECTION: randomizer */
/* 方块队列专用的随机源。
   - 没设种子（默认）→ 直接用 Math.random，行为和以前完全一样；
   - 设了种子（URL 里写 `#seed=12345`，或调用 bagSetSeed）→ 用 xorshift32，
     并且**每局开始（reset）都回到同一个种子**，所以「同一种子 = 同一序列」。
   为什么必须和 Math.random 分开：特效 / 音效 / 震屏也从 Math.random 取值，
   它们一次消行调多少次取决于帧数 —— 共用一条流的话，同样是种子 5，第二袋就不一样了。
   单独一条流以后，实际对局里「同种子同序列」才真的成立，回放和 A/B 才有意义。 */
let bagSeedIn = 0, bagSeedState = 0;
/* 没填种子（随机模式）时，每局开始生成一个随机种子，并真的用它驱动洗袋/垃圾列：
   这样设置里显示的「本局种子」是可复现的（把该值填回输入框即可重放同一序列）。 */
let randomSeedForRun = 0;
/* 垃圾行的「空缺列」也要跟种子走：否则同一种子每局吃到的垃圾列不同，
   回放/对比就没法复现。这里用**独立的**随机流（种子派生），
   不和方块队列共用，避免"吃垃圾"改变方块顺序。 */
let garbSeedState = 0;
function garbSetSeed(s){
  const v = ((s >>> 0) ^ 0x9E3779B9) >>> 0;
  garbSeedState = v || 0;
}
function garbRand(){
  if(!garbSeedState) return Math.random();
  let x = garbSeedState || 1;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  garbSeedState = x;
  return x / 4294967296;
}
function bagSetSeed(s){
  bagSeedIn = (s >>> 0) || 0;
  bagSeedState = bagSeedIn;
  garbSetSeed(bagSeedIn);
  /* 清掉可能已经用 Math.random 抽好的 bag/queue —— 否则种子对最前面几块无效，
     "同一个种子"会跑出不同开局（实测种子 5 一次 L,J,I… 另一次 T,O,T…）。 */
  try{ bag = []; queue = []; }catch(e){}
}
function bagSeedReset(){
  if(!bagSeedIn) randomSeedForRun = ((Math.random() * 0xffffffff) >>> 0) || 1;
  const s = bagSeedIn || randomSeedForRun;
  bagSeedState = s;
  garbSetSeed(s);
}
function bagSeed(){ return bagSeedIn; }
/* 当前这一局实际生效的种子：用户填了就用用户的，否则用本局生成的随机种子（供设置面板显示） */
function bagSeedActive(){ return bagSeedIn || randomSeedForRun; }
function bagRand(){
  if(!bagSeedState) return Math.random();
  let x = bagSeedState;
  x ^= x << 13; x >>>= 0;
  x ^= x >>> 17;
  x ^= x << 5; x >>>= 0;
  bagSeedState = x;
  return x / 4294967296;
}
/* Backfire 上限：堆到这么高就不再抬垃圾（多余的直接丢弃）。默认 14（轻度压力口径）。
   上限来源：① 网址 `#bfcap=NN` 优先（测试 / 回归用，不写存档）；② 否则用设置里的 tune.bfCap（8~20，默认 14）。 */
let BF_CAP_H = -1;   // < 0 = 没有 hash 覆盖
try{
  const __sm = /(?:^|[#&])seed=(\d+)/.exec((typeof location !== "undefined" && location.hash) || "");
  if(__sm) bagSetSeed(parseInt(__sm[1], 10));
  /* Backfire / Nuke 隐藏入口：`#backfire=1`（正常队列语义）/ `#nuke=1`（攻击直返）。
     两者互斥；同时给时 Nuke 优先。 */
  if(/(?:^|[#&])nuke=1/.test((location.hash || ""))){ window.__nuke = true; window.__backfire = false; }
  else if(/(?:^|[#&])backfire=1/.test((location.hash || ""))) window.__backfire = true;
  /* 序列种子不做跨刷新持久化：刷新后回到随机（要固定序列请用 URL #seed=... 或重新填写）。
     顺手清掉旧版本留下的持久化键，避免「刷新后又变回上次的种子」。 */
  if(!window.__backfire && !window.__nuke){
    try{ localStorage.removeItem("blockfall.seed.v1"); }catch(e){}
  }
  const __cm = /(?:^|[#&])bfcap=(\d+)/.exec((location.hash || ""));
  if(__cm) BF_CAP_H = Math.max(0, Math.min(20, parseInt(__cm[1], 10) || 0));
  window.__bagSetSeed = bagSetSeed;          // 控制台 / 测试入口
  window.__bagSeed = bagSeed;
  window.__bagSeedActive = bagSeedActive;
}catch(e){}
/* 当前生效的反噬上限：hash 覆盖优先，否则读 tune.bfCap（默认 14，夹在 8~20） */
function bfCapLimit(){
  if(BF_CAP_H >= 0) return BF_CAP_H;
  const v = Math.floor(Number(tune.bfCap));
  if(!isFinite(v)) return 14;
  return Math.max(8, Math.min(20, v));
}
function refill(){ if(bag.length === 0){ bag = TYPES.slice(); for(let i=bag.length-1;i>0;i--){ const j = Math.floor(bagRand()*(i+1)); const tmp = bag[i]; bag[i] = bag[j]; bag[j] = tmp; } } }
function takeType(){ refill(); return bag.pop(); }
/* queueEnd 与 queue 一一对应：true 表示这一块是本袋（7 块）的最后一块，
   NEXT 预览就在它下面画一条分隔细线。 */
let queueEnd = [];
/* ---------- 共享方块序列（实验室「同序列」选项）----------
   两侧各自 7-bag 随机的话，运气不同就没法比。开这个选项后两侧共用一条 bag 序列：
   各有一个游标（第几个 bag + 其中第几个），按顺序从同一条序列取 → 「第 N 块」两边一样。
   每开局时游标归零，所以两边的第 1、2、3…块完全一致（暂存不影响取块顺序）。 */
let labSameSeq = false;
let seqBags = [], seqCursor = { P: { bag: 0, pos: 0 }, B: { bag: 0, pos: 0 } };
function seqShuffleBag(){
  const b = TYPES.slice();
  for(let i=b.length-1;i>0;i--){ const j = Math.floor(bagRand()*(i+1)); const t = b[i]; b[i] = b[j]; b[j] = t; }
  return b;
}
function seqReset(){
  seqBags = [seqShuffleBag()];
  seqCursor.P = { bag: 0, pos: 0 };
  seqCursor.B = { bag: 0, pos: 0 };
}
function seqNext(side){
  const c = seqCursor[side];
  if(c.pos >= 7){ c.bag++; c.pos = 0; }
  while(seqBags.length <= c.bag) seqBags.push(seqShuffleBag());
  const t = seqBags[c.bag][c.pos];
  c.pos++;
  return t;
}
function ensureQueue(){
  /* 【挖掘挑战页 additive 钩子】固定题面序列：window.__digActive 时只从 __digQueue.list 取块，
     绝不随机补块；取完（idx>=list.length）后不再补，由 spawn 的序列耗尽钩子结算 FAIL。
     其它页面 __digActive 为 false → 完全走原逻辑。 */
  if(typeof window !== "undefined" && window.__digActive && window.__digQueue){
    const dq = window.__digQueue;
    while(queue.length < 6 && dq.idx < dq.list.length){
      queue.push(dq.list[dq.idx++]);
      queueEnd.push(dq.idx % 7 === 0);
    }
    if(dq.idx >= dq.list.length && queue.length === 0) dq.exhausted = true;
    return;
  }
  while(queue.length < 6){
    if(labSameSeq){
      const t = seqNext("P");
      queue.push(t);
      queueEnd.push(seqCursor.P.pos === 7);   // 这一块是它自己那袋的最后一块
    }else{
      refill();
      const t = bag.pop();
      queue.push(t);
      queueEnd.push(bag.length === 0);
    }
  }
}

/* SECTION: spawn & hold */
/* 生成判定：除了常规碰撞，还要求方块所有格都在棋盘行 0 以上，
   避免向上尝试 / 踢墙把方块的一部分推到棋盘外导致锁定后凭空消失 */
function fitsSpawn(type, rot, x, y){
  if(!fits(type, rot, x, y)) return false;
  for(const p of occupied(type, rot, x, y)) if(p[1] < 0) return false;
  return true;
}
/* 从标准生成位开始，逐格向上尝试，最高 SPAWN_UP 格。
   每一层先尝试预旋转及其踢墙，再退回生成朝向；都没有位置才真正结束。 */
function findSpawn(type, preRot){
  const x0 = type === "O" ? 4 : 3;
  for(let up = 0; up <= SPAWN_UP; up++){
    const y0 = BUF - up;
    if(preRot && type !== "O"){
      const to = (preRot + 4) % 4;
      const table = kickTable(type)["0" + String(to)];
      for(let i=0;i<table.length;i++){
        const k = table[i];
        if(fitsSpawn(type, to, x0 + k[0], y0 + k[1])) return { rot:to, x:x0 + k[0], y:y0 + k[1], kick:i };
      }
    }
    if(fitsSpawn(type, 0, x0, y0)) return { rot:0, x:x0, y:y0, kick:0 };
  }
  return null;
}
/* Clutch：刚消过行时，若下一块在标准生成位（含向上 2 格）都放不下，
   就继续向上抬，直到找到最近的可生成高度为止，**不限制抬升格数**；
   抬到矩阵顶端（y=0）仍放不下才算真正结束。 */
function findSpawnClutch(type, preRot){
  const x0 = type === "O" ? 4 : 3;
  for(let y0 = BUF - SPAWN_UP - 1; y0 >= 0; y0--){
    if(preRot && type !== "O"){
      const to = (preRot + 4) % 4;
      const table = kickTable(type)["0" + String(to)];
      for(let i=0;i<table.length;i++){
        const k = table[i];
        if(fitsSpawn(type, to, x0 + k[0], y0 + k[1])) return { rot:to, x:x0 + k[0], y:y0 + k[1], kick:i, clutch:true };
      }
    }
    if(fitsSpawn(type, 0, x0, y0)) return { rot:0, x:x0, y:y0, kick:0, clutch:true };
  }
  return null;
}
function spawn(type, fromHold, preRot){
  /* 【挖掘挑战页 additive 钩子】题面序列用尽、且没有「换出来的块」可出 → FAIL（不得随机补块） */
  if(typeof window !== "undefined" && window.__digActive && !type &&
     window.__digQueue && window.__digQueue.exhausted && !queue.length &&
     typeof window.__digOnFinish === "function"){
    try{ window.__digOnFinish("sequence"); }catch(e){}
    return;
  }
  // 人机对战：自己比对手多放了 2 块就先暂停出块，等对手追上
  /* 【挖掘挑战页 additive 钩子】BOT 实时试做：右场地是独立演示，不参与「领先 2 块」节流，
     否则玩家不在操作时 BOT 放两块就停住。 */
  if(versusMode() && !type && (pieces - BotField.pieces) >= 2 &&
     !(typeof window !== "undefined" && window.__digBotLive)){
    spawnWait = 0;
    return;
  }
  /* 单人反噬/核弹练习：方块放置后，如果场上垃圾行低于 4 行，补一波 4 行攻击（进攻击条待受） */
  if((soloBackfireMode() || soloNukeMode()) && typeof bfSoloMaybeAfterLockWave === "function"){
    try{ bfSoloMaybeAfterLockWave(); }catch(e){}
    if(over) return;
  }
  /* 上一块没消行吃到的垃圾行，在这一块出场前先抬起来。
     ⚠ 不能要求 `!type`：实验室出块时总是带类型（spawn(t)），
     那个条件会让 pending 垃圾永远抬不起来（Backfire 时表现为"攻击条有、地形不动"）。
     Backfire（单人反噬 / 隐藏 #backfire=1）：攻击先按正常对局规则进 playerAtk 攻击条，
     0 消行时吃下最老一波 → playerGarbagePending；这里再按 cap 限制抬升量，
     多余行保留在 pending 队列（正常对局语义，不再像旧实现那样直接丢弃）。 */
  if(backfirePending > 0){ playerGarbagePending += backfirePending; backfirePending = 0; }
  /* 垃圾训练：到达波次块数就先 enqueue 一波攻击（真实队列语义：消行可抵消、0 消行才吃下） */
  if(garbageTrainMode()){ try{ garbageTrainStep(); }catch(e){} }
  if((versusMode() || soloBackfireMode() || soloNukeMode()) && playerGarbagePending > 0){
    /* 垃圾训练不设高度上限：玩家页要测真实水平，垃圾行必须完整抬起（顶死即结束）。
       只有反噬/核弹练习才用 bfCap 保护。 */
    const capMode = !garbageTrainMode() && (soloBackfireMode() || soloNukeMode() ||
      (typeof window !== "undefined" && (!!window.__backfire || !!window.__nuke)));
    let g = playerGarbagePending;
    if(capMode){
      const capH = bfCapLimit();
      const hNow = stackHeight(board);
      g = Math.max(0, Math.min(playerGarbagePending, capH - hNow));
    }
    if(g > 0){
      playerGarbagePending -= g;
      try{ window.__spawnG = (window.__spawnG || 0) + 1; window.__spawnGLines = g; }catch(e){}
      if(versusMode()) vsStats.P.taken += g;
      if(soloBackfireMode() || soloNukeMode()) bfRunRaiseBegin(g);
      const bfHole = playerTakeGarbage(g);
      if(soloBackfireMode() || soloNukeMode()) bfRunRaiseEnd(g, bfHole);
    }
    if(over) return;
  }
  const t = type || (function(){ ensureQueue(); queueEnd.shift(); return queue.shift(); })();
  ensureQueue();
  let spot = findSpawn(t, preRot);
  // Clutch：本次出块紧跟在一次消行之后，且标准生成区被堵 → 强制抬到最近可生成的高度
  if(!spot && clutchPending) spot = findSpawnClutch(t, preRot);
  clutchPending = false;
  // 游戏结束：连 Clutch 抬到矩阵顶端都放不下（判定基于预输入生效后的朝向）
  if(!spot){ finish(); return; }
  cur = { type:t, rot:spot.rot, x:spot.x, y:spot.y, uid: ++pieceUid };
  edgeBumpSide = null;
  /* 对局记录（模仿学习用）：出块时快照「落块前的棋盘 + 队列 + 暂存」，
     锁定的时候把「最终落点」补上 —— 这就是「局面 → 你选了什么落点」的样本。 */
  try{ playSnap = { type: t, board: boardLines(), next: queue.slice(0, 5), hold: holdType, canHold: canHold }; }catch(e){ playSnap = null; }
  try{ botTraceBegin(cur, "A"); }catch(e){}
  curSpawn = { rot: spot.rot, x: spot.x, y: spot.y };
  curState = SHAPES[t][spot.rot];
  grounded = false; lockAcc = 0; lockResets = 0; lockFloorRow = pieceLowestRow(); gravityAcc = held.soft ? fallInterval() : 0;
  forcedFall = false;
  canHold = playerPracticeLike() ? true : (fromHold ? false : true); // 练习模式/挖掘试做：暂存不限次数
  lastAction = "spawn"; lastKick = spot.kick;
  ilog("SPAWN", t + " x" + spot.x + " y" + spot.y + " r" + spot.rot + (fromHold ? " (暂存换出)" : "") + "  " + inHeldText());
  inLogX = null;
  if(spot.clutch){
    // 抬升格数 = 标准生成位与最终高度之差
    const lifted = BUF - spot.y;
    toast("CLUTCH · 抬升 " + lifted + " 格", true);
    beep(520, .06, "triangle", .02);
  }
  rearmShift();
}
function doHold(){
  // 练习模式不限制暂存次数（canHold 一直为 true），马拉松模式每块只有一次
  if(!cur || !running || paused || over || clearing || (!canHold && !playerPracticeLike()) || forceLock || forcedFall) return;
  const prev = holdType;
  holdType = cur.type;
  spawn(prev == null ? null : prev, true);
  canHold = playerPracticeLike() ? true : false;
  /* 与右侧 BOT 的 Hold 音效保持一致（520Hz / 0.06s / 0.02） */
  beep(520, .06, "triangle", .02);
}
/* 消行窗口结束时的预输入结算：先预暂存（决定出哪个块），再预旋转（决定朝向）。
   两者可同时触发；旋转若与场地重叠按规则失效退回；最终仍重叠则判定游戏结束。 */
function resolvePreInput(){
  let wantHold = pre.holdDown && preModeOf("hold") !== "off", dir = preRotDir();
  ilog("PRE", "hold=" + wantHold + " rot=" + dir + "  " + inHeldText());
  if(preModeOf("rot") === "off") dir = 0;
  clearPreInput();
  if(wantHold){
    const incoming = queue.shift();      // 本来要出的块被存入暂存位
    queueEnd.shift();
    const prev = holdType;
    holdType = incoming;
    ensureQueue();
    spawn(prev == null ? null : prev, true, dir);
    canHold = playerPracticeLike() ? true : false; // 与普通暂存一致：换出的块不可再次暂存（练习/挖掘试做不限）
    beep(240, .03, "triangle", .012);
    return;
  }
  spawn(null, false, dir);
}

/* SECTION: movement */
function tryMove(dx, dy){
  if(!cur || clearing) return false;
  if(fits(cur.type, cur.rot, cur.x + dx, cur.y + dy)){
    cur.x += dx; cur.y += dy;
    if(dx !== 0){
      edgeBumpSide = null;
      lastAction = "move";
      ilog("MOVE", (dx < 0 ? "←" : "→") + " x" + (cur.x - dx) + "→" + cur.x + "  " + inHeldText());
      // 已经离开原来的墙面：解除两侧的撞墙暂停，松开反向键后 DAS 能立刻接续
      releaseWallBlock();
      // 重置额度用尽且当前列下不去时会立刻锁定：返回 false 让 DAS 循环停下，
      // 避免方块继续“飞”到别的列再判定。
      if(!touchLockReset()) return false;
    }
    else if(dy > 0){
      lastAction = "fall"; grounded = false;
      // 只有落到比本块历史最低点更低的位置，才重置锁定计时与重置次数；
      // 向上踢墙后落回原高度时，lockAcc 保留，避免无限刷新锁定延迟。
      const low = pieceLowestRow();
      if(low > lockFloorRow){
        lockFloorRow = low;
        lockResets = 0;
        lockAcc = 0;
      }
      // 下落（重力 / 软降）可能让原本被挡住的方向重新有空间，
      // 解除撞墙暂停，下一帧 DAS 会继续尝试横移
      releaseWallBlock();
    }
    if(dx !== 0) moveSfx("h");
    else if(dy > 0 && held.soft) moveSfx("v");
    return true;
  }
  if(dx !== 0 && tune.fxMove && cur){
    const side = dx < 0 ? "L" : "R";
    let edge = false;
    for(const [c] of occupied(cur.type, cur.rot, cur.x, cur.y)){
      if((dx < 0 && c + dx < 0) || (dx > 0 && c + dx >= COLS)){ edge = true; break; }
    }
    if(edge && edgeBumpSide !== side){
      edgeBumpSide = side;
      shakeX = dx * 1.6;
      shakeVX = 0;
    }
  }
  return false;
}
function tryRotate(dir){
  if(!cur || clearing) return false;
  if(cur.type === "O"){
    // O 块旋转不改变姿态，但按准则同样算一次成功旋转：会刷新锁定计时并消耗一次重置
    lastAction = "rotate"; lastKick = 0;
    touchLockReset();
    rearmAfterRotate();
    beep(280,.025,"triangle",.015);
    return true;
  }
  const from = cur.rot, to = (from + dir + 4) % 4;
  const table = kickTable(cur.type)[String(from) + String(to)];
  for(let i=0;i<table.length;i++){
    const k = table[i];
    if(fits(cur.type, to, cur.x + k[0], cur.y + k[1])){
      cur.x += k[0]; cur.y += k[1]; cur.rot = to; curState = SHAPES[cur.type][to];
      lastAction = "rotate"; lastKick = i; touchLockReset();
      ilog("ROT", (dir > 0 ? "cw" : "ccw") + " kick" + i + " → r" + to + " x" + cur.x + "  " + inHeldText());
      rearmAfterRotate();
      beep(280,.025,"triangle",.015);
      return true;
    }
  }
  beep(140,.05,"sawtooth",.021);
  return false;
}
/* 180° 旋转：直接把姿态转到 (rot+2)%4，用 KICK_180 里对应朝向的六段踢墙依次尝试。
   O 块转 180° 外观不变，但仍按一次成功旋转处理（刷新锁定计时、消耗一次重置）。
   180° 不套用 TST 的末段大偏移规则，所以 lastKick 记 0。 */
function tryRotate180(){
  if(!cur || clearing) return false;
  if(cur.type === "O"){
    lastAction = "rotate"; lastKick = 0;
    touchLockReset();
    rearmAfterRotate();
    beep(280,.025,"triangle",.015);
    return true;
  }
  const from = cur.rot, to = (from + 2) % 4;
  const table = KICK_180[String(from) + String(to)] || KICK_180["02"];
  for(let i = 0; i < table.length; i++){
    const k = table[i];
    if(fits(cur.type, to, cur.x + k[0], cur.y + k[1])){
      cur.x += k[0]; cur.y += k[1]; cur.rot = to; curState = SHAPES[cur.type][to];
      lastAction = "rotate"; lastKick = 0;
      ilog("ROT", "180 kick" + i + " → r" + to + " x" + cur.x + "  " + inHeldText());
      touchLockReset();
      rearmAfterRotate();
      beep(280,.025,"triangle",.015);
      return true;
    }
  }
  beep(140,.05,"sawtooth",.021);
  return false;
}
function pieceLowestRow(){
  if(!cur) return 0;
  let low = 0;
  for(const p of occupied(cur.type, cur.rot, cur.x, cur.y)) if(p[1] > low) low = p[1];
  return low;
}
function touchLockReset(){
  if(!cur) return;
  // 空中与地面的成功移动/旋转都会消耗一次锁定重置额度；
  // 只有落到新的最低行才通过 lockFloorRow 补满。练习模式额度无限，永远不会耗尽。
  const lim = resetLimit();
  if(lockResets < lim){ lockAcc = 0; lockResets++; }
  if(lockResets >= lim) return exhaustLockResets();
  return true;
}
/* 重置次数用尽：就在**当前所在列**先做强制下落，逐格检测、不穿模，最多 20 格；
   落到重置高度以下就刷新重置次数与重置高度，返回 true 让玩家继续操作（ARR=0 的飞行可以接着走）；
   连一格都下不去才原地立即锁定，返回 false 让调用方停止本次横移。 */
function exhaustLockResets(){
  if(!cur || clearing) return true;
  let steps = 0;
  while(steps < MAX_FALL && pieceLowestRow() <= lockFloorRow && fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    cur.y += 1;
    steps++;
  }
  gravityAcc = 0;
  lockAcc = 0;
  if(pieceLowestRow() > lockFloorRow){
    forcedFall = false; // 已经在重置高度以下
    lockFloorRow = pieceLowestRow();
    lockResets = 0;
    releaseWallBlock();
    return true;
  }
  if(fits(cur.type, cur.rot, cur.x, cur.y + 1)){
    forcedFall = true; // 本帧到达 20 格上限，交给下一次强制下落继续
    return true;
  }
  forcedFall = false;
  lockAcc = lockDelayMs();
  forceLock = true; // 下方没有空间：下一帧在原地锁定
  return false;
}
function ghostY(){
  if(!cur) return 0;
  let y = cur.y;
  while(fits(cur.type, cur.rot, cur.x, y + 1)) y++;
  return y;
}
function hardDrop(){
  if(!cur || !running || paused || over || clearing) return;
  const gy = ghostY(), d = gy - cur.y;
  // 只有在空中发生位移才视为下落并清除旋转标记；旋转入位后原地硬降保留 rotate，T-Spin 成立
  if(d > 0){ score += d * 2; cur.y = gy; lastAction = "drop"; }
  hardDropLock = true; // 这一下锁定归硬降所有：只播硬降音，不再叠锁定音
  lockPiece();
}
/* SECTION: lock & spin detection */
function cellState(r, c){
  if(c < 0 || c >= COLS || r >= TOT) return 1;
  if(r < 0) return 0;
  return board[r][c] ? 1 : 0;
}
function detectSpin(){
  if(!cur || cur.type !== "T" || lastAction !== "rotate") return { spin:false, mini:false };
  // T 的中心格在 3×3 盒的 (1,1)
  const cr = cur.y + 1, cc = cur.x + 1;
  const corners = [[cr-1,cc-1],[cr-1,cc+1],[cr+1,cc-1],[cr+1,cc+1]];
  let filled = 0; for(const p of corners) if(cellState(p[0], p[1])) filled++;
  if(filled < 3) return { spin:false, mini:false };
  // 正面两角：rot0 朝上→上两角，rot1 朝右→右两角，rot2 朝下→下两角，rot3 朝左→左两角
  let frontIdx;
  if(cur.rot === 0) frontIdx = [0,1];
  else if(cur.rot === 1) frontIdx = [1,3];
  else if(cur.rot === 2) frontIdx = [2,3];
  else frontIdx = [0,2];
  const frontBoth = cellState(corners[frontIdx[0]][0], corners[frontIdx[0]][1]) && cellState(corners[frontIdx[1]][0], corners[frontIdx[1]][1]);
  let spin = true, mini = !frontBoth;
  if(lastKick === 4) mini = false; // 末段大偏移（TST 类踢墙）按完整 T-Spin 计
  return { spin:spin, mini:mini };
}
/* SECTION: undo / redo（练习模式）
   每落下一块之前存一份完整快照；撤销就把快照恢复回来（那块会以落下前的姿态回到手里），
   重做则把撤销掉的那一步再放回去。只要又落了一块，重做栈就清空。 */
const MAX_UNDO = 300;
let undoStack = [], redoStack = [];
function cloneBoard(src){
  const out = [];
  for(let r=0;r<TOT;r++){
    const row = [];
    for(let c=0;c<COLS;c++){
      const cellData = src[r][c];
      row.push(cellData ? { t: cellData.t, id: cellData.id } : 0);
    }
    out.push(row);
  }
  return out;
}
function snapState(useSpawn){
  let c = null;
  if(cur){
    const s = (useSpawn && curSpawn) ? curSpawn : cur; // 撤销用生成位，其余情况用当前姿态
    c = { type: cur.type, rot: s.rot, x: s.x, y: s.y, uid: cur.uid };
  }
  return {
    board: cloneBoard(board),
    cur: c,
    spawn: curSpawn ? { rot: curSpawn.rot, x: curSpawn.x, y: curSpawn.y } : null,
    holdType: holdType, canHold: canHold,
    queue: queue.slice(), bag: bag.slice(), queueEnd: queueEnd.slice(),
    score: score, lines: lines, level: level, combo: combo, b2b: b2b, tspins: tspins,
    b2bChain: b2bChain,
    lastClear: { spin: lastClear.spin, lines: lastClear.lines, b2b: lastClear.b2b, combo: lastClear.combo },
    clearInfoMs: clearInfoMs,
    pieces: pieces, pieceUid: pieceUid, clutchPending: clutchPending,
    playerAtk: (typeof playerAtk !== "undefined") ? playerAtk.slice() : [],
    playerGarbagePending: (typeof playerGarbagePending === "number") ? playerGarbagePending : 0,
    gtWaves: (typeof gtWaves === "number") ? gtWaves : 0,
    gtNextAt: (typeof gtNextAt === "number") ? gtNextAt : 0,
    labTrain: (function(){ try{ return (typeof window !== "undefined" && typeof window.__labTrainSnapshot === "function") ? window.__labTrainSnapshot() : null; }catch(e){ return null; } })()
  };
}
function restoreState(s){
  board = cloneBoard(s.board);
  cur = s.cur ? { type: s.cur.type, rot: s.cur.rot, x: s.cur.x, y: s.cur.y, uid: s.cur.uid } : null;
  curSpawn = s.spawn ? { rot: s.spawn.rot, x: s.spawn.x, y: s.spawn.y } : (s.cur ? { rot: s.cur.rot, x: s.cur.x, y: s.cur.y } : null);
  curState = cur ? SHAPES[cur.type][cur.rot] : null;
  holdType = s.holdType; canHold = s.canHold;
  queue = s.queue.slice(); bag = s.bag.slice(); queueEnd = (s.queueEnd || []).slice();
  score = s.score; lines = s.lines; level = s.level; combo = s.combo; b2b = s.b2b; tspins = s.tspins;
  b2bChain = s.b2bChain || 0;
  clearInfoMs = s.clearInfoMs == null ? 1e9 : s.clearInfoMs;
  lastClear = s.lastClear ? { spin: s.lastClear.spin, lines: s.lastClear.lines, b2b: s.lastClear.b2b, combo: s.lastClear.combo }
                          : { spin:"", lines:0, b2b:0, combo:0 };
  renderClearInfo();
  hideAllClear();
  pieces = s.pieces; pieceUid = s.pieceUid; clutchPending = s.clutchPending;
  try{ if(Array.isArray(s.playerAtk)) playerAtk = s.playerAtk.slice(); }catch(e){}
  try{ if(typeof s.playerGarbagePending === "number") playerGarbagePending = s.playerGarbagePending; }catch(e){}
  try{ if(typeof s.gtWaves === "number") gtWaves = s.gtWaves; }catch(e){}
  try{ if(typeof s.gtNextAt === "number") gtNextAt = s.gtNextAt; }catch(e){}
  try{ if(s.labTrain && typeof window !== "undefined" && typeof window.__labTrainRestore === "function") window.__labTrainRestore(s.labTrain); }catch(e){}
  clearing = null; clearAcc = 0; spawnWait = null;
  gravityAcc = 0; lockAcc = 0; lockResets = 0; grounded = false;
  forceLock = false; forcedFall = false; hardDropLock = false;
  lockFloorRow = cur ? pieceLowestRow() : 0;
  hudLevel = 0; // 让下一次 updateHud 强制刷新重力显示
  updateHud(); draw(); drawMini(true);
}
function pushUndoSnapshot(){
  undoStack.push(snapState(true)); // 记的是“这块还在生成位”的状态，撤销后它会回到生成位
  if(undoStack.length > MAX_UNDO) undoStack.shift();
  redoStack.length = 0; // 又落了一块：后续重做步骤失效
}
function clearUndo(){
  undoStack.length = 0;
  redoStack.length = 0;
}
function undoMove(){
  if(!playerPracticeLike()){ toast("撤销只在练习模式可用"); return; }
  if(!running || paused || over) return;
  if(!undoStack.length){ toast("没有可撤销的落块"); return; }
  redoStack.push(snapState());
  restoreState(undoStack.pop());
  toast("撤销", false);
  beep(300, .04, "triangle", .02);
}
/* 实验室「BOT 每落一块→记录/撤销→手动指定落点」的桥：直接暴露快照/恢复，
   不受练习模式限制（只在实验室纠错模式里由页面调用）。 */
function labCorrectionSnap(){
  return snapState(true);
}
function labCorrectionRestore(snap){
  if(!snap) return false;
  try{
    restoreState(snap);
    redoStack.length = 0;
    toast("已撤销 BOT 落点，请手动指定", false);
    return true;
  }catch(e){ return false; }
}
try{
  window.__labCorrectionSnap = labCorrectionSnap;
  window.__labCorrectionRestore = labCorrectionRestore;
}catch(e){}

function redoMove(){
  if(!playerPracticeLike()) return;
  if(!running || paused || over) return;
  if(!redoStack.length){ toast("没有可重做的落块"); return; }
  undoStack.push(snapState());
  restoreState(redoStack.pop());
  toast("重做", false);
  beep(520, .04, "triangle", .02);
}

/* ---------- 对局记录（模仿学习）----------
   每一块记一条：落块前的棋盘 / 队列 / 暂存 → 你最终把它放在哪里（rot,x,y）+ 消了几行 / 是不是 T-Spin。
   导出：控制台里跑 __exportPlay()（或设置面板的「导出对局记录」按钮），会下载一个 JSON。
   做学习时：把 JSON 交给 _debug/fit.mjs，它会枚举这块的所有落点、用特征拟合「你会选哪个」。 */
var playLog = [], playSnap = null;
var botPlayLog = [];   // 右侧 BOT 的逐块落点快照（导出对局记录时一起带上）
/* 对战观测（E1）：攻击/抵消/垃圾抬升事件，用于算抵消率和死亡前 pending */
var vsTrace = { v: 1, events: [] };
function vsTraceEvent(kind, data){
  try{
    if(!vsTrace || !vsTrace.events) return;
    vsTrace.events.push(Object.assign({ t: Date.now(), k: kind }, data || {}));
    if(vsTrace.events.length > 4000) vsTrace.events.shift();
  }catch(e){}
}
try{ window.__playLog = playLog; window.__botPlayLog = botPlayLog; window.__vsTrace = vsTrace; }catch(e){}
function botBoardLines(){
  const out = [];
  const bd = (typeof BotField !== "undefined" && BotField && BotField.board) ? BotField.board : [];
  for(let r=0;r<TOT;r++){
    let s = "";
    for(let c=0;c<COLS;c++){
      const v = bd[r] ? bd[r][c] : 0;
      if(!v) s += ".";
      else if(v === "G" || (v && v.t === "G")) s += "G";
      else s += "#";
    }
    out.push(s);
  }
  return out;
}
function boardLines(){
  const out = [];
  for(let r=0;r<TOT;r++){
    let s = "";
    for(let c=0;c<COLS;c++){
      const v = board[r][c];
      if(!v) s += ".";
      else if(v === "G" || (v && v.t === "G")) s += "G";   // 垃圾行单独标出来（拟合时能看"是不是在垃圾上打"）
      else s += "#";
    }
    out.push(s);
  }
  return out;
}
function playRecord(type, rot, x, y, lines, spin){
  if(!playSnap || playSnap.type !== type) return;
  playLog.push({
    type: type, board: playSnap.board, next: playSnap.next, hold: playSnap.hold,
    canHold: (playSnap.canHold !== false),     /* 录下来才能 1:1 复现决策（少这一个字段就对不上） */
    pending: (function(){ try{ return (atkTotal(playerAtk) + (playerGarbagePending | 0)) | 0; }catch(e){ return 0; } })(),
    plan: (function(){ try{ return (window.__lastPlanCopy || []).slice(0, 14); }catch(e){ return null; } })(),
    well: (function(){ try{ return (typeof window.__lastWell === "number") ? window.__lastWell : null; }catch(e){ return null; } })(),
    goal: (function(){ try{ return window.__lastGoal || null; }catch(e){ return null; } })(),
    choice: (function(){ try{ return window.__lastChoice || null; }catch(e){ return null; } })(),
    why: (function(){ try{ return window.__lastPlanWhy || ""; }catch(e){ return ""; } })(),
    rot: rot, x: x, y: y, lines: lines, spin: (spin && spin.spin) ? (spin.mini ? "mini" : "ts") : "",
    b2b: (typeof b2b !== "undefined") ? !!b2b : false,
    combo: (typeof combo !== "undefined") ? (combo | 0) : 0,
    mode: tune.mode, at: Date.now()
  });
  if(playLog.length > 800) playLog.shift();
  playSnap = null;
}
function playExport(){
  const botMode = (function(){
    try{
      if(window.__portfolioBOT) return "portfolio";
      var v = localStorage.getItem("lab.botOpp");
      return v || "default";
    }catch(e){ return "?"; }
  })();
  return JSON.stringify({ v: 4, mode: tune.mode, botMode: botMode, n: playLog.length, recs: playLog,
    botN: botPlayLog.length, botRecs: botPlayLog, vsTrace: vsTrace });
}
try{
  window.__playRecord = playRecord;
  window.__playJSON = playExport;
  window.__exportPlay = function(){
    const txt = playExport();
    try{
      const a = document.createElement("a");
      a.href = "data:application/json;charset=utf-8," + encodeURIComponent(txt);
      a.download = "play-" + new Date().toISOString().replace(/[:.]/g, "-") + ".json";
      document.body.appendChild(a); a.click(); a.remove();
    }catch(e){}
    return txt.length;
  };
  /* 设置面板上的按钮（页面有这个按钮才生效） */
  const bindPlayBtn = function(){
    const b = document.getElementById("btnExportPlay");
    if(b && !b.__bound){
      b.__bound = 1;
      b.addEventListener("click", function(){
        try{ window.__exportPlay(); toast("已导出对局记录（" + playLog.length + " 块）", false); }catch(e){}
      });
    }
  };
  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", bindPlayBtn);
  else bindPlayBtn();
}catch(e){}
function lockPiece(){
  if(!cur) return;
  /* 单人反噬练习：落块前采样一次（洞指标按「每块落块前」口径，和 hole-audit2 一致） */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfSampleBeforeLock(); }catch(e){} }
  try{ botTraceEnd(cur, "A"); }catch(e){}
  try{ botCheckPreview(cur, "__botPreviewRef", "A"); }catch(e){}
  try{
    const csA2 = occupied(cur.type, cur.rot, cur.x, cur.y);
    let ovA = 0, canFallA = true;
    for(const p of csA2){ const c = p[0], r = p[1]; if(r >= 0 && r < TOT && c >= 0 && c < COLS){ if(board[r][c]) ovA++; const nr = r + 1; if(nr >= TOT || (nr >= 0 && board[nr][c])) canFallA = false; } }
    if(ovA || canFallA){ (window.__botLockLog = window.__botLockLog || []).push({ side:"A", type:cur.type, rot:cur.rot, x:cur.x, y:cur.y, overlap:ovA, float: canFallA ? 1 : 0, oob:0, rows:[] }); }
  }catch(e){}
  if(playerPracticeLike() || window.__labCorrectionOn) pushUndoSnapshot(); // 练习/挖掘试做/实验室纠错：落块前先存快照
  const viaHardDrop = hardDropLock; hardDropLock = false;
  const spin = detectSpin();
  for(const p of occupied(cur.type, cur.rot, cur.x, cur.y)){
    const c = p[0], r = p[1];
    if(r >= 0 && r < TOT && c >= 0 && c < COLS) board[r][c] = { t: cur.type, id: cur.uid };
  }
  const full = [];
  for(let r=0;r<TOT;r++){ let s = true; for(let c=0;c<COLS;c++) if(!board[r][c]){ s = false; break; } if(s) full.push(r); }
  if(soloBackfireMode() || soloNukeMode()){ try{ bfLockEvent(full, spin); }catch(e){} }
  /* 挖掘挑战：玩家每块落点记录（自动保存用；只在 dig 页 __digActive 时生效） */
  if(typeof window !== "undefined" && window.__digActive && typeof window.__digOnLock === "function"){
    try{ window.__digOnLock({ type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: full.length,
      holdType: holdType, canHold: canHold, spin: !!(spin && spin.spin) }); }catch(e){}
  }
  try{ playRecord(cur.type, cur.rot, cur.x, cur.y, full.length, spin); }catch(e){}
  /* 实验室做题模式：锁定瞬间回报真实落点（不能靠轮询，硬降在同一帧就锁定了） */
  try{ if(typeof window !== "undefined" && window.__labQuizOnLock) window.__labQuizOnLock({ type: cur.type, rot: cur.rot, x: cur.x, y: cur.y, lines: full.length, spin: spin ? { spin: !!spin.spin, mini: !!spin.mini } : null }); }catch(e){}
  clearing = full.length ? full : null; clearAcc = 0;
  clutchPending = full.length > 0; // 刚消过行：下一块被堵时可以 Clutch 抬升
  if(!clearing) spawnWait = 0;
  capturePreOnLock(); // 按键先于窗口发生：此刻仍按住的旋转 / 暂存键武装为预输入
  applyScore(full.length, spin, full);
  pieces++;
  /* 【挖掘挑战页 additive 钩子】玩家每放下一块：BOT 实时试做的「单步跟随」用它来触发下一步
     （只有挖掘页会挂这个回调；其它页面不挂，行为不变）。 */
  if(typeof window !== "undefined" && typeof window.__digOnPlayerLock === "function"){
    try{ window.__digOnPlayerLock(pieces); }catch(e){}
  }
  // 硬降锁定只播硬降音；自然落底锁定只播锁定音。两者互斥，不叠在一起
  ilog("LOCK", cur.type + " x" + cur.x + " y" + cur.y + " r" + cur.rot + " 消" + full.length +
    (spin.spin ? (spin.mini ? " mini" : " T-Spin") : "") + (viaHardDrop ? " 硬降" : "") + "  " + inHeldText());
  inLogX = null;
  if(viaHardDrop && tune.fxMove) shakeImpulse(0, 1, 2.6);
  if(viaHardDrop) sfxHardDrop();
  else if(!full.length && !spin.spin) sfxLock();
  cur = null;
  if(full.length){
    if(tune.fxMove) shakeImpulse(0, 1, full.length >= 4 ? 7 : 3);
  } else {
    combo = -1;
  }
  updateHud();
}
/* Backfire 攻击结算（单人反噬 / 隐藏 #backfire=1）：先按正常对局规则抵消自己的待受攻击，
   剩余攻击「发给自己」（反噬回弹）压回 playerAtk 队列，等下一次 0 消行时被吃掉。 */
function applyBackfireAttack(atk){
  let left = Math.max(0, atk | 0);
  while(left > 0 && playerAtk.length){
    const w = Math.max(0, playerAtk[0] | 0);
    if(w <= left){ left -= w; playerAtk.shift(); }
    else { playerAtk[0] = w - left; left = 0; }
  }
  if(left > 0) playerAtk.push(left);
}
function applyScore(n, spin, fullRows){
  const lv = level; // 本次消除按“升级前”的等级结算，升级从下一次落块开始生效
  if(n > 0){
    lines += n;
    if(!versusMode()){ // 对战模式不升级，也不弹 LEVEL 提示
      const levelNow = Math.floor(lines / 10) + 1;
      if(levelNow > level){ level = levelNow; toast("LEVEL " + level, true); bgmAccent("levelup"); }
    }
  }
  // 全消（Perfect Clear）也算困难线：既能开启 B2B，也能延续 B2B
  const perfect = n > 0 && isBoardEmpty(fullRows);
  const hard = n >= 4 || (spin.spin && n > 0) || perfect;
  const isB2B = n > 0 && hard && b2b;
  // 本次消除属于第 combo+1 连击：附加攻击按 Zone Battle 表叠加到消除类型的音级上
  const extraAtk = n > 0 ? sfxComboAttack(combo + 1) : 0;
  if(n > 0 || spin.spin) sfxClear(n, spin, isB2B, extraAtk);
  if(isB2B) sfxCymbal(); // B2B 成立时单独叠一记镲声
  /* 配乐加花：和声内的和弦刺，行数越多越亮；B2B / 全消再叠镲 */
  if(n > 0) bgmAccent("clear", { lines: n, b2b: isB2B, perfect: perfect });
  let base = 0, tag = "";
  if(spin.spin){
    if(spin.mini){
      base = n === 0 ? 100 : (n === 1 ? 200 : 400);
      tag = "T-Spin Mini" + (n ? " " + cnLines(n) : "");
    } else {
      base = n === 0 ? 400 : (n === 1 ? 800 : (n === 2 ? 1200 : 1600));
      tag = "T-Spin" + (n ? " " + cnLines(n) : "");
    }
    if(n > 0) tspins++;
  } else if(n > 0){
    base = [0,100,300,500,800][n];
    tag = cnLines(n) + "消除";
  }
  let gain = base * lv;
  if(n > 0 && hard && b2b) gain = Math.round(gain * 1.5);
  if(n > 0){
    if(hard && b2b) tag = "B2B " + tag;
    b2b = hard;
    combo++;
    if(combo > 0){
      gain += 50 * combo * lv;
      tag = tag + " · Combo ×" + combo;
      sfxCombo(combo);
    }
    // Perfect Clear：待消除行塌陷后全场为空
    if(perfect){
      const pc = [0,1000,2000,3000,8000][n];
      gain += pc * lv;
      tag = tag + " · PERFECT CLEAR";
      sfxPerfectClear();
      showAllClear();
    }
  } else if(spin.spin){
    // 纯旋转落位（无消行）不影响 B2B 状态
  } else {
    combo = -1; // 无消除的落块只中断连消，不破坏 Back-to-Back
  }
  // 消行的文字信息改由 HOLD 下方的固定面板显示，这里不再往场地上方弹提示
  if(gain > 0) score += gain;
  // 落到 HOLD 下方的消行信息：T-Spin / 行数 / B2B / Combo
  if(n > 0){
    if(hard) b2bChain = isB2B ? (b2bChain + 1) : 0; // 0 = 本条 B2B 链刚起步，还没有“连续”次数
    else b2bChain = 0;
    lastClear = {
      spin: spin.spin ? (spin.mini ? "MINI T-SPIN" : "T-SPIN") : "",
      lines: n,
      b2b: isB2B ? b2bChain : 0,
      combo: combo > 0 ? combo : 0
    };
  } else if(spin.spin){
    lastClear = { spin: spin.mini ? "MINI T-SPIN" : "T-SPIN", lines: 0, b2b: 0, combo: 0 };
  }
  if(n > 0 || spin.spin) clearInfoMs = 0; // 有新信息就重新计时（常显 1 秒 + 淡出 1 秒）
  renderClearInfo();
  // 对战：消行产生攻击（先抵消自己的待受攻击，剩下的发给对手）；没消行则吃下最下方一波
  if(versusMode()){
    const st = vsStats.P;
    st.pieces++;
    if(n > 0){
      st.lines += n; st.clear[n] = (st.clear[n] || 0) + 1;
      /* 2026-11-27：玩家/AI-A 侧的 T-Spin 计数以前没写进 vsStats.P.spin（只有右侧 BotField 写），
         导致实验室 autostep 的 vsStats.P.spin 恒为 0，没法把「T-Spin 消行」和普通消行分开统计。 */
      if(spin && spin.spin) st.spin = (st.spin | 0) + 1;
      const atk = attackLines(n, spin, isB2B, perfect, extraAtk);
      if(atk > 0){
        st.atk += atk;
        /* Nuke：攻击「直接」变垃圾（下一块 spawn 前按 cap 抬回自己，不进攻击条队列）；
           Backfire：先按正常对局规则抵消自己的待受攻击，剩余「发给自己」压回 playerAtk；
           两者都没有 → 原对战逻辑（发给对手）。 */
        if(typeof window !== "undefined" && window.__nuke){
          backfirePending += atk;
          window.__bfPush = (window.__bfPush || 0) + 1;
        }
        else if(typeof window !== "undefined" && window.__backfire){
          applyBackfireAttack(atk);
          window.__bfPush = (window.__bfPush || 0) + 1;
        }
        else resolveAttack(playerAtk, botAtk, atk);
      }
      /* 攻击效率实验的采集钩子：只在实验室页存在；玩家页没有这个函数，等于 no-op */
      if(window.__atkClear){
        try{ window.__atkClear("P", { n:n, spin:!!(spin && spin.spin), mini:!!(spin && spin.mini),
          b2b:!!isB2B, pc:!!perfect, combo:combo, chain:isB2B ? b2bChain + 1 : 0,
          atk:atk, comboAtk:extraAtk }); }catch(e){}
      }
      vsLogEvent("P", "消" + n + "行（" + (cur ? cur.type : "?") + (spin.spin ? "/T-Spin" : "") + (perfect ? "/全消" : "") +
        "）攻" + atk + " 待受" + atkTotal(playerAtk));
    } else if(playerAtk.length){
      const g = playerAtk.shift();
      playerGarbagePending += g; st.taken += g;
      try{ window.__bfTake = (window.__bfTake || 0) + 1; }catch(e){}
      vsLogEvent("P", "无消行 吃垃圾 " + g + " 行（余 " + atkTotal(playerAtk) + "）");
    }
    st.maxH = Math.max(st.maxH, stackHeight(board));
  } else if(soloBackfireMode() || soloNukeMode()){
    /* 单人压力练习：
       · 反噬练习（backfire）：攻击先按正常对局规则压进 playerAtk（抵消 / 剩余压回），
         0 消行时吃下最老一波 → playerGarbagePending，下一块 spawn 前按 bfCapLimit() 抬回自己；
       · 核弹练习（nuke）：攻击**直接**进 backfirePending（下一块 spawn 前按 cap 抬回自己），
         不进攻击条的 normal cancel / eat 队列，0 消行也不会吃攻击条。 */
    const bf = bfRunEnsure();
    const nuke = soloNukeMode();
    if(n > 0){
      const atk = attackLines(n, spin, isB2B, perfect, extraAtk);
      if(atk > 0){
        if(garbageTrainMode()){
          /* 垃圾训练：攻击只用来抵消待受垃圾，剩余不发回自己（没有对手可发） */
          try{ cancelAtk(playerAtk, atk); }catch(e){}
        } else if(nuke) backfirePending += atk;
        else applyBackfireAttack(atk);
        if(bf){ bf.atkOut += atk; bfEv.atk += atk; }
        try{ window.__bfPush = (window.__bfPush || 0) + 1; }catch(e){}
      }
      if(n >= 4){ if(bf) bf.quads++; if(bfEv) bfEv.quads++; }
      if(bf) bf.linesCleared += n;
    } else if(playerAtk.length){
      const g = playerAtk.shift();
      playerGarbagePending += g;
      try{ window.__bfTake = (window.__bfTake || 0) + 1; }catch(e){}
    }
    if(bf) bf.maxH = Math.max(bf.maxH, stackHeight(board));
  }
}
function isBoardEmpty(exclude){
  const set = {}; if(exclude) for(const r of exclude) set[r] = 1;
  for(let r=0;r<TOT;r++){
    if(set[r]) continue;
    for(let c=0;c<COLS;c++) if(board[r][c]) return false;
  }
  return true;
}
function cnLines(n){ return ["","单行","双行","三行","四行"][n] || (n + " 行"); }

/* SECTION: game lifecycle */
function reset(){
  board = [];
  for(let r=0;r<TOT;r++) board.push(new Array(COLS).fill(0));
  bag = []; queue = []; queueEnd = []; holdType = null; canHold = true;
  bagSeedReset();              // 同一种子 → 每一局都从同一袋序列重新开始；随机模式则生成本局种子
  try{ if(window.__updateSeedUI) window.__updateSeedUI(); }catch(e){}
  if(labSameSeq) seqReset();   // 新局：两侧游标归零，从同一条 bag 序列重新开始
  score = 0; lines = 0; level = 1; combo = -1; b2b = false; tspins = 0;
  b2bChain = 0; lastClear = { spin:"", lines:0, b2b:0, combo:0 }; clearInfoMs = 1e9; renderClearInfo(); hideAllClear();
  try{ window.__resetN = (window.__resetN || 0) + 1; }catch(e){}
  if(versusMode()){ vsBotPlan = []; playerAtk = []; botAtk = []; playerGarbagePending = 0; botGarbagePending = 0; BotField.reset(); botBeginLearning(); }
  else if(soloBackfireMode() || soloNukeMode()){ playerAtk = []; botAtk = []; playerGarbagePending = 0; botGarbagePending = 0; backfirePending = 0; window.__bfPush = 0; window.__bfApplied = 0; }
  playMs = 0; pieces = 0; hudLevel = 0; shakeX = 0; shakeY = 0; shakeVX = 0; shakeVY = 0; shakeTargetX = 0; shakeTargetY = 0; garbageJitterMag = 0; garbageJitterX = 0; garbageJitterY = 0; pieceUid = 0; // hudLevel=0 让下一次刷新强制重算“重力”显示
  gravityAcc = 0; lockAcc = 0; lockResets = 0; grounded = false; forceLock = false; forcedFall = false;
  clearInputState();
  clearing = null; spawnWait = null; cur = null; curSpawn = null; edgeBumpSide = null; over = false; paused = false; pausedByModal = false;
  clutchPending = false; hardDropLock = false;
  clearUndo();
  bfEvalHide();
  if(soloBackfireMode() || soloNukeMode()) bfRunReset(); else bfRunClear();
  /* 单人反噬/核弹练习：开局往攻击条放 N 波待受攻击（默认 2 波 × 4 行）；不再预铺开局垃圾行 */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfSoloInitPressure(); }catch(e){} }
  if(garbageTrainMode()){ try{ garbageTrainReset(); }catch(e){} }
  ensureQueue();
  spawn(null, false);
}
function start(){
  reset(); running = true;
  layout();   // 换模式 / 首次开局后按当前模式（特别是有没有 versus 双场地）重新排版
  if(versusMode()){ vsLogBegin(); inLogReset(); }
  ensureAudio();
  bgmStateAcc = 0;
  syncBgm();  // 用户点「开始」= 一次手势，配乐的 AudioContext 在这里解锁
  hideOverlay();
  prevTs = 0; if(rafId) cancelAnimationFrame(rafId);
  rafId = requestAnimationFrame(loop);
  updateHud();
}
/* 人机对战结算：谁先顶死谁输 */
function finishVersus(playerWon){
  try{ (window.__endLog = window.__endLog || []).push({ t: Date.now(), playerWon: !!playerWon, pieces: pieces, lines: lines }); }catch(e){}
  if(over) return;
  vsResult = playerWon ? "玩家胜（BOT 被顶出）" : "玩家负（自己被顶出）";
  vsLogEvent("!", vsResult);
  botEndLearning(playerWon);
  over = true; running = false; cur = null;
  clearInputState();
  showOverlay(playerWon ? "你赢了" : "你输了",
    "落块 " + pieces + " 对 " + BotField.pieces + " · 消行 " + lines + " 对 " + BotField.lines +
    (playerWon ? "　BOT 被顶出" : "　自己那块场地被顶出"),
    "再来一局", "resume");
  bgmEndMusic();
  updateHud();
  beep(playerWon ? 880 : 90, playerWon ? .22 : .35, playerWon ? "triangle" : "sawtooth", .06);
}
function finish(){
  if(over) return;
  /* 【挖掘挑战页 additive 钩子】顶出 / 放不下由页面自己结算（显示挖掘挑战结果卡） */
  if(typeof window !== "undefined" && window.__digActive && typeof window.__digOnFinish === "function"){
    over = true; running = false; cur = null;
    clearInputState();
    try{ window.__digOnFinish("topout"); }catch(e){}
    return;
  }
  if(versusMode()){ finishVersus(false); return; }
  over = true; running = false; cur = null;
  clearInputState();
  // 本地记录与最高分只统计马拉松模式；练习 / 反噬练习模式不计入
  const ranked = !playerPracticeLike() && !soloBackfireMode() && !soloNukeMode();
  const record = ranked && score > best;
  if(record){ best = score; try{ localStorage.setItem(STORE_BEST, String(best)); }catch(e){} }
  const pps = playMs > 0 ? pieces / (playMs / 1000) : 0;
  if(ranked) addRecord({ score:score, lines:lines, level:level, tspins:tspins, time:Math.round(playMs / 1000), at:Date.now() });
  showOverlay("本局结束",
    "得分 " + score + " · 消行 " + lines + " · 等级 " + level + " · T-Spin " + tspins + " 次" +
    " · 落块 " + pieces + " · 用时 " + fmtTime(playMs) + " · PPS " + pps.toFixed(2) +
    (record ? "　★ 新纪录" : "") +
    (ranked ? "" : (garbageTrainMode() ? "　（垃圾训练不计入记录）" : (soloNukeMode() ? "　（核弹练习不计入记录）" : (soloBackfireMode() ? "　（反噬练习不计入记录）" : "　（练习模式不计入记录）")))), "再来一局");
  /* 单人反噬练习：本局结束 → 在场地遮罩上显示「本局表现评估卡」（含洞指标 / 评级 / 导出 JSON） */
  if(soloBackfireMode() || soloNukeMode()){ try{ bfEvalOpen(); }catch(e){ try{ console.warn("bfEvalOpen", e); }catch(_){} } }
  bgmEndMusic();
  updateHud();
  beep(90,.4,"sawtooth",.07);
}
function settleSoloRun(){
  if(over) return;
  if(!(soloBackfireMode() || soloNukeMode())) return;
  if(!running) return;
  /* 玩家主动结算：不再必须自己堆到顶；直接走 finish() → bfEvalOpen() 出评估卡 */
  finish();
}
function togglePause(){
  if(!running || over) return;
  paused = !paused;
  if(paused){
    clearInputState();
    showOverlay("已暂停", "按 " + keyName(keys.pause) + " 或 Esc 继续", "继续", "resume");
  } else hideOverlay();
  bgmPauseMusic(paused);
  updateHud();
}
/* 标准下落曲线：每格秒数 = (0.8 − (L−1)×0.007)^(L−1)
   1 级以上全部由公式直接算出，不查表：18 级约 1.48ms（≈11G），19 级公式值已快于 20G，
   因此统一 clamp 到 20G（MIN_FALL_MS）。重力用「时间累加器」下落，速度与帧率无关。 */
function speedMs(){
  if(endlessRules()) return Infinity; // 练习 / 对战：重力固定 0，不随等级变化
  const lv = Math.max(1, level);
  const f = 0.8 - (lv - 1) * 0.007;
  const raw = Math.max(0.01, Math.pow(Math.max(0.05, f), lv - 1) * 1000);
  return Math.max(MIN_FALL_MS, raw); // 最高 20G（时间基：0.8333ms/格，帧率无关）
}
/* 1G = 每帧 1 格 = 16.67ms/格，用于显示 */
function speedG(){ return 16.6667 / speedMs(); }
/* 重力文案：只有两种单位——1G 以上写 G（19 级起由 20G 上限封顶，统一 20G），
   1G 以下直接写每格毫秒数（早期等级写成 G 只有 0.0x，看不出差距）。 */
function gravityText(){
  if(endlessRules()) return "0G";
  const g = speedG();
  if(g >= 20) return "20G";
  if(g >= 1) return g.toFixed(2) + "G";
  return Math.round(speedMs()) + "ms/格";
}
/* 下落间隔：未软降时用重力间隔；软降时取两者中更快的那个。
   软降速度同样封顶 20G：SDF 小于 MIN_FALL_MS（含 SDF=0「一步到底」）时按 20G 处理，
   所以软降永远不会超过 20G。练习模式重力 0，但软降仍按 SDF（同样封顶 20G）生效。 */
function fallInterval(){
  const softMs = Math.max(0, Number(tune.sdf) || 0);
  const softIv = Math.max(softMs, MIN_FALL_MS); // 软降不比 20G 快（0.8333ms/格封顶）
  if(endlessRules()) return held.soft ? softIv : Infinity;
  const g = speedMs(); // 已经是 ≥ MIN_FALL_MS
  if(!held.soft) return g;
  return Math.min(g, softIv);
}

/* SECTION: loop */
function loop(ts){
  rafId = requestAnimationFrame(loop);
  if(!prevTs) prevTs = ts;
  let dt = ts - prevTs; prevTs = ts;
  if(dt > 100) dt = 100;
  // 横移计时按真实按键时刻刷新（见 updateHeldClock），不受这一帧 dt 的影响
  updateHeldClock();
  if(dt > 40) ilog("!!STALL", "本帧 dt=" + dt.toFixed(0) + "ms（主线程被卡；横移按真实按住时长算，不受影响）");
  inLogFrameTick();
  updateShake(dt);
  /* 【挖掘挑战页 additive 钩子】BOT 实时试做：玩家结算/暂停后仍要让右侧 BOT 继续演示 */
  const digBotLive = versusMode() && typeof window !== "undefined" && window.__digBotLive && !window.__digBotDone;
  if(versusMode() && ((running && !paused && !over) || digBotLive)) tickBot(dt);
  if(!running || paused || over){ draw(); drawMini(); return; }
  if(forceLock){
    forceLock = false;
    if(cur && !clearing) lockPiece(); // 重置额度耗尽且无法下移：原地锁定
    draw(); drawMini(); return;
  }
  playMs += dt;
  bgmTick(dt);
  clearInfoMs += dt; botClearInfoMs += dt; updateClearFade(); // 消行信息：常显 1 秒后开始淡出

  // 锁定后 → 下一块出现前的窗口：有消行时窗口 = 消行动画时长，无消行时为短暂出块间隔；
  // 窗口内按住旋转 / 暂存即武装预输入；横移不充能（见下），窗口结束仍按住才结算触发
  if(clearing || spawnWait !== null){
    /* 窗口期不需要再累加：updateHeldClock 每一帧都用真实按键时刻重算 t，
       所以「出块前蓄 DAS」天然成立（按住的时间照算）。 */
    if(clearing) clearAcc += dt; else spawnWait += dt;
    if(clearing && clearAcc >= clearDelayMs()){ collapseRows(); clearing = null; resolvePreInput(); }
    else if(!clearing && spawnWait >= Math.max(0, Number(tune.spawnWait) || 0)){ spawnWait = null; resolvePreInput(); }
    draw(); drawMini(); return;
  }
  if(!cur){ forcedFall = false; draw(); drawMini(); return; }

  // 重置额度用尽后的强制下落：按最高重力一帧最多 20 格，逐格做碰撞检测、不穿模；
  // 只下压到「重置高度以下最近的一行」为止，落到那里就刷新重置次数与重置高度；
  // 一格都下不去（正下方已被占据）才原地立即锁定。
  if(forcedFall){
    let steps = 0;
    while(steps < MAX_FALL && pieceLowestRow() <= lockFloorRow && fits(cur.type, cur.rot, cur.x, cur.y + 1)){
      cur.y += 1;
      steps++;
    }
    gravityAcc = 0;
    lockAcc = 0;
    releaseWallBlock();
    if(pieceLowestRow() > lockFloorRow){
      forcedFall = false; // 已经落到重置高度以下最近的一行
      lockFloorRow = pieceLowestRow();
      lockResets = 0;
    } else if(fits(cur.type, cur.rot, cur.x, cur.y + 1)){
      draw(); drawMini(); // 本帧到 20 格上限且还没降到重置高度以下，下一帧继续
      return;
    } else {
      forcedFall = false; // 无法落到重置高度以下：原地立即锁定
      lockAcc = lockDelayMs();
      forceLock = true;
    }
  }

  // DAS / ARR 横移：左右各自独立充能，仅最后按下且仍按住的一侧执行移动
  for(const k of ["L","R"]){
    const st = held[k];
    if(!st.down) continue;
    if(st.dcdUntil && gameNow() < st.dcdUntil) continue; // 跨块接续延迟：窗口内不移动、不续 ARR
    let guard = 0;
    while(held.active === k && !st.blocked && !forceLock && st.t >= st.next && guard++ < 30){
      if(!tryMove(k === "L" ? -1 : 1, 0)){ st.blocked = true; break; }
      if(tune.arr === 0) st.next = st.t;
      else st.next += Math.max(tune.arr, 1);
    }
  }
  // 下落：重力与软降共用同一条时间累加通道，软降时取两者中更快的那个。
  // 关键：iv 已经保证 ≥ MIN_FALL_MS（20G = 0.8333ms/格），所以**不需要按帧限步**：
  // 每帧最多下落 dt/iv 格（30fps 40 格、60fps 20 格、120fps 10 格…），
  // 格/秒恒定 = 1200（20G 时），帧率高低不再影响实际速度；低帧率也不会变慢。
  // 每一格都单独走 tryMove 的碰撞检测，所以一帧补多格也不会穿模。
  const iv = fallInterval();
  // 积压最多留一个间隔（从重力切软降/反向时不会把攒的时间一次性补出来）
  gravityAcc = Math.min(gravityAcc, iv);
  gravityAcc += dt;
  let steps = 0;
  // 安全上限：按时间最多需要的步数（+2 容错），正常情况下不会触发
  const maxSteps = Math.max(1, Math.ceil(dt / iv) + 2);
  while(gravityAcc >= iv && steps < maxSteps){
    gravityAcc -= iv;
    if(!tryMove(0,1)){ gravityAcc = 0; break; } // 触底后清空积压，避免落地瞬间补跳
    if(held.soft) score += 1;
    steps++;
  }
  if(gravityAcc >= iv && steps >= maxSteps) gravityAcc = 0; // 异常积压：丢弃，避免下一帧爆发
  grounded = !fits(cur.type, cur.rot, cur.x, cur.y + 1);
  if(grounded){
    gravityAcc = 0; // 触地即重置重力计时；重新离开地面时再从头计时
    lockAcc += dt;
    if(lockAcc >= lockDelayMs()) lockPiece();
  }
  // 空中不强制清零 lockAcc：向上踢墙后落回原高度时保留旧计时，
  // 只有落到新的最低行（上面的 fall 分支）才会重置。
  updateHud();
  draw();
  drawMini();
}
/* 消行会把一块四连方从中间截断。塌陷前先按“4 邻接连通块”给剩下的小块重新编号，
   这样被截断的两半在塌陷后即使重新贴在一起，也会因为编号不同而画出接缝 —— 视觉上是断开的。 */
function splitPiecesOnClear(clearSet){
  const old = [];
  for(let r=0;r<TOT;r++){
    const row = [];
    for(let c=0;c<COLS;c++){ const b = board[r][c]; row.push(b ? b.id : 0); }
    old.push(row);
  }
  const seen = {};
  for(let r=0;r<TOT;r++){
    if(clearSet[r]) continue;
    for(let c=0;c<COLS;c++){
      const src = old[r][c];
      if(!src || seen[r + "," + c]) continue;
      const newId = ++pieceUid;
      const stack = [[r, c]];
      seen[r + "," + c] = 1;
      while(stack.length){
        const q = stack.pop(), rr = q[0], cc = q[1];
        board[rr][cc].id = newId;
        const nbr = [[rr + 1, cc], [rr - 1, cc], [rr, cc + 1], [rr, cc - 1]];
        for(const n of nbr){
          const nr = n[0], nc = n[1];
          if(nr < 0 || nr >= TOT || nc < 0 || nc >= COLS) continue;
          if(clearSet[nr] || seen[nr + "," + nc]) continue;
          if(old[nr][nc] !== src) continue;
          seen[nr + "," + nc] = 1;
          stack.push([nr, nc]);
        }
      }
    }
  }
}
function collapseRows(){
  const set = {}; for(const r of clearing) set[r] = 1;
  splitPiecesOnClear(set);
  const keep = [];
  for(let r=0;r<TOT;r++) if(!set[r]) keep.push(board[r]);
  while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
  board = keep;
}

/* SECTION: drawing */
const cvBoard = document.getElementById("board");
const ctxB = cvBoard.getContext("2d");
const cvHold = document.getElementById("cvHold");
const cvNext = document.getElementById("cvNext");
const boardWrapEl = document.getElementById("boardWrap");
/* 设备像素精确渲染的关键量（详见 layout / sizeFieldCanvas）：
     cellDev = 一个格子的设备像素尺寸（偶数；偶数保证 VIS_ROWS=20.5 行也是整数设备像素）；
     cell    = cellDev / dpr（CSS px，通常带小数，布局 / 文字仍按它算）；
     px(n)   = round(n*cell*dpr) = round(n*cellDev) = n*cellDev，所有格子坐标都是整数设备像素。
   于是：位图宽 = cellDev*COLS、位图高 = cellDev*20.5 都是整数；CSS 尺寸 = 位图/dpr（可带小数），
   浏览器按 1:1 采样，网格线 / 方块边缘正好落在设备像素上，不再被整块缩放。 */
let cell = 26, cellDev = 26, miniCell = 26, dpr = 1, miniSig = "", nextSlots = 5, nextHorizontal = false;
/* 把场地元素（wrap）吸附到设备像素：内容盒左上角常落在 77.5 CSS px 这类半像素位置，
   会把网格线 / 方块边缘抗锯齿成两行灰边。FIELD_SNAP 记录施加的亚像素布局偏移
   （position:relative + left/top，见 snapFieldWraps；不用 transform，避免合成层重采样）。 */
const FIELD_SNAP = { player: { x: 0, y: 0 }, bot: { x: 0, y: 0 } };
/* 读画布边框宽度（CSS px）。#board 现在是 border:0，这里保留通用逻辑以兼容模板改动。 */
function canvasBorderBox(cv){
  try{
    const cs = getComputedStyle(cv);
    return {
      l: parseFloat(cs.borderLeftWidth) || 0, r: parseFloat(cs.borderRightWidth) || 0,
      t: parseFloat(cs.borderTopWidth) || 0, b: parseFloat(cs.borderBottomWidth) || 0
    };
  }catch(e){ return { l: 0, r: 0, t: 0, b: 0 }; }
}

const SIDE_PAD = 20, STAGE_GAP = 12;
let sideCols = [];

function layout(){
  const stage = document.querySelector(".stage");
  const cs = getComputedStyle(stage);
  const padX = parseFloat(cs.paddingLeft) + parseFloat(cs.paddingRight);
  const padY = parseFloat(cs.paddingTop) + parseFloat(cs.paddingBottom);
  const availW = stage.clientWidth - padX, availH = stage.clientHeight - padY;
  if(availW < 120 || availH < 160) return;
  dpr = Math.min(3, window.devicePixelRatio || 1);
  if(!sideCols.length) sideCols = Array.prototype.slice.call(document.querySelectorAll(".col.side"));
  // 手机竖屏用 grid（两侧卡片并排在地盘上方），桌面用 flex 横排；两者都按“紧凑模式”算棋盘
  const vertical = cs.flexDirection === "column" || cs.display === "grid";
  let cellW, cellH;
  // 超屏视野：备用显示方案的纵向预算
  //  · 预留模式（overflowReserve=true）：把 OVER_ROWS 行也算进预算，场地缩小、顶部条带占布局内空间；
  //  · 默认外侧模式：预算保持原来的 VIS_ROWS（20.5 行），尺寸 / 位置与没有超屏视野时完全一致，
  //    缓冲行方块由 position:fixed 的 overlay 画到场地画布之外，不参与布局。
  const ovRows = overflowReserveOn() ? OVER_ROWS : 0;

  if(vertical){
    // 紧凑模式：预览压成小尺寸并横排，量完高度再决定场地格子
    miniCell = 13; nextHorizontal = true;
    nextSlots = availW >= 345 ? 4 : (availW >= 290 ? 3 : 2); // 按宽度决定横排预览个数
    for(const c of sideCols) c.style.width = "";
    drawMini(true);
    // 两列预览并排，占一行；取较高的一列，别把两列高度相加
    const sideH = sideCols.reduce(function(a, c){ return Math.max(a, c.offsetHeight); }, 0) + 8;
    cellW = Math.floor(availW / COLS); // 窄屏下 BOT 场地会被隐藏，按一块场地算
    cellH = Math.floor((availH - sideH - 8) / (VIS_ROWS + ovRows));
  } else {
    // 宽屏：场地 10 格 + 左右各 4 格预览，一并参与横向宽度分配，预览与场地格子等大
    nextSlots = 5; nextHorizontal = false;
    // 宽屏：场地 + 左右各 4 格预览一起参与宽度分配；对战时再多一块 BOT 场地与一个栏间距
    const vs = versusMode();
    const gaps = vs ? 3 : 2;
    // 侧栏宽度 = cell*4 + SIDE_PAD；对战有 4 个侧栏（玩家 HOLD/NEXT + BOT HOLD/NEXT）
    const cols = vs ? COLS * 2 + 16 : COLS + 8;
    const pads = vs ? 4 : 2;
    // 攻击条预留：对战两块场地各 14px；单人反噬练习只有玩家侧一条（#boardWrap padding-left:14px）
    const barPad = vs ? 44 : ((soloBackfireMode() || soloNukeMode()) ? 14 : 0);
    cellW = Math.floor((availW - pads * SIDE_PAD - gaps * STAGE_GAP - barPad) / cols);
    cellH = Math.floor((availH - 8) / (VIS_ROWS + ovRows));
  }
  /* ---------- 设备像素精确的场地尺寸 ----------
     旧做法：CSS 宽高 = cell*COLS / cell*VIS_ROWS（VIS_ROWS=20.5 → 高度常带 .5），
     位图宽高 = round(x*dpr) 只能取整 → CSS/dpr 与位图尺寸对不上，浏览器把整块 canvas
     轻微缩放（例如 881.5 CSS vs 882 位图），场地内部网格不再是整数设备像素。
     现在先选「偶数设备格宽」cellDev，再由它反推 CSS 尺寸（允许小数），保证位图尺寸
     与 CSS*dpr 严格相等。 */
  const fitCss = Math.max(8, Math.min(cellW, cellH));
  const maxCellDev = Math.max(2, Math.floor(Math.min(cellW, cellH) * dpr)); // 不超宽度 / 高度预算
  let dev = 2 * Math.max(1, Math.round(fitCss * dpr / 2));
  while(dev > 2 && dev > maxCellDev) dev -= 2;
  cellDev = dev;
  cell = cellDev / dpr;
  miniCell = vertical ? 13 : cell;
  botMiniSig = "";   // 尺寸变了必须让 BOT 侧 HOLD/NEXT 重新初始化画布
  for(const c of sideCols) c.style.width = vertical ? "" : (cell * 4 + SIDE_PAD) + "px";
  FIELD_TOP_ROW = fieldTopRowNow();   // 普通 19.5 / 预留模式 18（画布顶部对应的矩阵行）
  sizeFieldCanvas(cvBoard);
  const cvBot = el("botBoard");
  if(cvBot) sizeFieldCanvas(cvBot);
  layoutOverflow();
  snapFieldWraps();  // 场地（含所有 overlay）整体吸附到整数设备像素
  drawMini(true);
  draw();
  alignOverlayToField();   // 暂停/结算遮罩始终贴住场地（不是 wrap 的留白区域）
  bfEvalAlign();           // 单人反噬练习的评估卡同样贴住场地（卡未显示时不做任何事）
}
/* 场地画布 = 设备像素精确：位图 = cellDev*COLS × cellDev*VIS_ROWS（都是整数），
   CSS 尺寸 = 位图/dpr（可带小数），并解除 max-width / max-height 造成的二次缩放。 */
/* 场地（主画布）实际显示的总行数：普通 20.5 行；预留超屏模式 22 行（20.5 + 1.5 行缓冲）。
   画布顶部对应的矩阵行坐标 = TOT - fieldRows（普通 19.5、预留 18）。 */
let FIELD_TOP_ROW = 19.5;
function fieldRowsNow(){ return overflowReserveOn() ? (VIS_ROWS + OVER_ROWS) : VIS_ROWS; }function fieldTopRowNow(){ return TOT - fieldRowsNow(); }
function sizeFieldCanvas(cv){
  if(!cv) return;
  const wDev = cellDev * COLS, hDev = cellDev * fieldRowsNow();
  if(cv.width !== wDev) cv.width = wDev;
  if(cv.height !== hDev) cv.height = hDev;
  const b = canvasBorderBox(cv);   // #board 现在 border:0；保留补偿逻辑以兼容旧样式
  cv.style.width = (wDev / dpr + b.l + b.r) + "px";
  cv.style.height = (hDev / dpr + b.t + b.b) + "px";
  cv.style.maxWidth = "none";
  cv.style.maxHeight = "none";
}
function fieldWrapFor(side){ return document.getElementById(side === "bot" ? "botWrap" : "boardWrap"); }
function fieldCanvasFor(side){ return side === "bot" ? el("botBoard") : cvBoard; }
/* 把场地元素整体吸附到设备像素网格。
   ★ 实现要点（实测数据见 _debug/pixel-align/pixel-align-report.md）：
     用 transform: translate3d(小数 px) 把 wrap 位移到「布局位置正好是整数设备像素」会
     让整个 wrap 变成合成层，浏览器在 dpr=1.25 时按 0.5 设备像素做双线性重采样 →
     画布内容反而变糊（1px 网格线被摊成 2 列灰边）。而 Chrome 绘制 canvas 时本身会把
     目标矩形 snap 到最近的整数设备像素；只要让 canvas 的「布局位置」落在整数设备像素附近
     （误差 ≤0.5），它就按 1:1 采样绘制，网格 / 方块边缘天然清晰。
     所以这里改用 position:relative + left/top 的亚像素布局偏移（不走合成层），
     把场地内容盒左上角的「布局坐标 × dpr」吸附到最近整数；屏幕震动仍用 transform（只玩家侧）。
   FIELD_SNAP 记录这次施加的 CSS 偏移，便于自检 / 报告。 */
function snapFieldWraps(){
  for(const side of ["player", "bot"]){
    const snap = FIELD_SNAP[side], wrap = fieldWrapFor(side), cv = fieldCanvasFor(side);
    snap.x = 0; snap.y = 0;
    if(!wrap || !cv) continue;
    if(getComputedStyle(wrap).display === "none"){ wrap.style.left = ""; wrap.style.top = ""; continue; }
    /* 先清掉上一轮的偏移 / 震动 transform，量到的才是真正的布局位置 */
    wrap.style.transform = "";
    wrap.style.left = "";
    wrap.style.top = "";
    let shiftX = 0, shiftY = 0;
    for(let pass = 0; pass < 2; pass++){
      const rect = cv.getBoundingClientRect();
      if(!(rect.width > 2) || !(rect.height > 2)){ shiftX = 0; shiftY = 0; break; }
      const b = canvasBorderBox(cv);
      const left = rect.left + b.l, top = rect.top + b.t;
      const dx = Math.round(left * dpr) / dpr - left;
      const dy = Math.round(top * dpr) / dpr - top;
      if(Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4) break;
      shiftX += dx; shiftY += dy;
      wrap.style.left = shiftX.toFixed(4) + "px";
      wrap.style.top = shiftY.toFixed(4) + "px";
    }
    if(Math.abs(shiftX) < 1e-4 && Math.abs(shiftY) < 1e-4){ wrap.style.left = ""; wrap.style.top = ""; shiftX = 0; shiftY = 0; }
    snap.x = shiftX; snap.y = shiftY;
  }
  applyFieldTransform(0, 0);
}
/* 每帧写 wrap 的 transform：只用于屏幕震动（玩家侧）。没有震动时清空 transform，
   避免 wrap 变成合成层导致 canvas 被重采样（吸附偏移已用 position:relative 实现）。 */
function applyFieldTransform(sx, sy){
  /* 振动偏移也吸附到整数设备像素：layout 已由 snapFieldWraps 对齐，这里取整后
     1:1 采样，避免小数 translate3d 在 dpr=1.25 时把画面重采样成灰边。 */
  const ax = Math.round(sx * dpr) / dpr;
  const ay = Math.round(sy * dpr) / dpr;
  const v = (Math.abs(ax) < 1e-4 && Math.abs(ay) < 1e-4)
    ? "" : ("translate3d(" + ax + "px," + ay + "px,0)");
  if(boardWrapEl && boardWrapEl.style.transform !== v) boardWrapEl.style.transform = v;
  const bw = el("botWrap");
  if(bw && bw.style.transform) bw.style.transform = "";
}
function px(n){ return Math.round(n * dpr); }
/* SECTION: 超屏视野（overflow view）
   在主场地可见区（VIS_ROWS = 20.5 行）上方显示 OVER_ROWS 行缓冲视野里的方块：
   已锁方块（含垃圾格 G）与处于高位的当前块。只影响绘制 / 布局，
   碰撞、计分、BOT 决策等游戏逻辑仍然只用原来的 10×40 矩阵。

   两套显示方案（由设置决定）：
   ① 默认「外侧悬空」：场地布局与关闭超屏视野时完全一样（20.5 行预算、cell 不变、位置不变）。
      缓冲行方块画在一块 position:fixed 的透明 overlay canvas 上，叠在页面空间里向上延伸，
      不占布局。没有缓冲内容时 overlay 全透明 → 视觉上完全不存在（没有常驻暗条 / 占位）。
   ② overflowReserve === true（可选开关，默认关，仅在超屏视野开启时生效）：
      旧的「22 行」方案 —— cell 按 20.5+OVER_ROWS 行预算缩小，顶部条带是 board-wrap 的
      流式子元素、占布局内空间，主场地整体下移。
   两套方案的坐标映射一致：条带底边与主场地可见区顶边（矩阵行 19.5）重合，
   y(r) = (r - BUF + 0.5 + OVER_ROWS) * cell。行 18 完整显示在画布外，行 19 上半格在画布、
   下半格在主场地顶部半格，接缝连续；高出行 19 的当前块格子也会画到画布外侧。
   画布位图保持透明（深色底由 CSS background 提供 / 外侧模式只在有内容时按内容包围盒画一块
   深色底），这样测试钩子用 getImageData 的非透明像素就能真正量到“有没有画东西”。 */
let ovCvL = null, ovCvR = null;          // 预留模式：board-wrap 里的流式条带
let ovOutL = null, ovOutR = null;        // 默认模式：body 上 position:fixed 的透明 overlay
const ovOutSig = { player:"", bot:"" };  // overlay 几何签名缓存：位置没变就不写样式
function ovCanvasFor(side){
  const id = side === "bot" ? "overflowBot" : "overflowBoard";
  let cv = document.getElementById(id);
  if(cv) return cv;
  const wrap = document.getElementById(side === "bot" ? "botWrap" : "boardWrap");
  const boardCv = document.getElementById(side === "bot" ? "botBoard" : "board");
  if(!wrap || !boardCv) return null;
  cv = document.createElement("canvas");
  cv.id = id;
  cv.className = "overflow-view";
  cv.setAttribute("aria-hidden", "true");
  /* 内联样式：两页共用同一引擎，模板不必重复维护；视觉与 #board 保持同一套深色底 / 细边框 / 阴影。
     边框用 box-shadow 外圈代替 border：不占盒模型，条带内容尺寸可以和场地内容盒严格相等。 */
  cv.style.cssText = "display:none;width:0;height:0;background:#080b18;border:0;border-radius:0;" +
    "box-shadow:0 0 0 1px var(--line),0 0 0 1px #000 inset,0 -12px 30px rgba(0,0,0,.42);touch-action:none;";
  wrap.insertBefore(cv, boardCv);
  return cv;
}
/* 默认外侧模式的 overlay：挂在场地 wrap 里（与攻击条同一思路：position:absolute + 底部/顶部对齐），
   高度可以超出场地画布向上延伸；因为是 wrap 的子元素，屏幕震动/布局变化会跟着场地一起动，
   不需要每帧用 getBoundingClientRect 同步。透明、不接收鼠标事件，也不影响布局。 */
function ovOuterCanvasFor(side){
  const id = side === "bot" ? "overflowOutBot" : "overflowOut";
  let cv = document.getElementById(id);
  if(cv) return cv;
  cv = document.createElement("canvas");
  cv.id = id;
  cv.className = "overflow-out";
  cv.setAttribute("aria-hidden", "true");
  cv.style.cssText = "position:absolute;left:0;top:0;display:none;width:0;height:0;pointer-events:none;z-index:5;" +
    "background:transparent;border:0;padding:0;margin:0;";
  const wrap = document.getElementById(side === "bot" ? "botWrap" : "boardWrap");
  if(wrap) wrap.appendChild(cv);
  else (document.body || document.documentElement).appendChild(cv);
  return cv;
}
function ensureOverflowCanvases(){
  if(!ovCvL) ovCvL = ovCanvasFor("player");
  if(!ovCvR) ovCvR = ovCanvasFor("bot");
  if(!ovOutL) ovOutL = ovOuterCanvasFor("player");
  if(!ovOutR) ovOutR = ovOuterCanvasFor("bot");
}
function hideOverflowCanvas(cv){
  if(!cv) return;
  cv.style.display = "none";
  cv.style.width = "0px"; cv.style.height = "0px";
  if(cv.width || cv.height){ cv.width = 0; cv.height = 0; }
}
function botWrapVisible(){
  const w = el("botWrap");
  return !!w && getComputedStyle(w).display !== "none";
}
/* 预留模式的流内条带：内容位图 = cellDev*COLS × cellDev*OVER_ROWS（整数设备像素），
   CSS 尺寸 = 位图/dpr；它与场地画布同宽、同一设备像素网格，条带内容底边正好接场地内容顶边。 */
function sizeOverflowStrip(cv){
  if(!cv) return;
  const wDev = cellDev * COLS, hDev = cellDev * OVER_ROWS;
  if(cv.width !== wDev) cv.width = wDev;
  if(cv.height !== hDev) cv.height = hDev;
  const b = canvasBorderBox(cv);
  cv.style.display = "block";
  cv.style.width = (wDev / dpr + b.l + b.r) + "px";
  cv.style.height = (hDev / dpr + b.t + b.b) + "px";
  cv.style.maxWidth = "none";
}
/* 布局后调用：预留模式按当前 cell 摆好流内条带（并把 wrap 改竖排）；
   外侧模式的 overlay 位置在 draw() 里按场地 rect 实时同步；关闭 / 预留 / BOT 隐藏时清零隐藏。 */
function layoutOverflow(){
  ensureOverflowCanvases();
  const reserve = overflowReserveOn();
  const items = [
    { cv: ovCvL, wrap: el("boardWrap") },
    { cv: ovCvR, wrap: el("botWrap") }
  ];
  for(const it of items){
    if(it.wrap) it.wrap.style.flexDirection = "";   // 预留模式已改为单块 22 行画布，不再竖排条带
    if(it.cv) hideOverflowCanvas(it.cv);            // 旧的流内条带不再使用
  }
  // 外侧 overlay：只在「超屏视野开 + 非预留模式」时显示；BOT 场地不可见时右侧也清零
  ovOutSig.player = ""; ovOutSig.bot = "";
  const outer = overflowViewOn() && !reserve;
  if(!outer){ hideOverflowCanvas(ovOutL); hideOverflowCanvas(ovOutR); return; }
  if(!botWrapVisible()) hideOverflowCanvas(ovOutR);
}
/* ---------- overlay 与场地共用的设备像素网格 ----------
   把「场地画布内容盒」的几何一次算清（CSS / 设备像素都给）。超屏视野的外侧 overlay、
   垃圾行抬升预览 / 生成位 ❌ 的顶部 overlay 全部用它，保证与场地逐像素对齐：
     · 横向：overlay 位图宽 = 场地画布位图宽（= cellDev*COLS），列坐标直接 c*cellDev，
       不再用「实测列宽 × dpr 反推」；
     · 纵向：overlay 底边 = 场地内容盒顶边（整数设备像素），overlay 里行 r 的顶边
       = H + (r-19.5)*cellDev；
     · 位置写成「目标设备像素 / dpr」的 CSS 值，和场地共用同一设备像素网格。 */
function fieldContentGeom(boardCv){
  if(!boardCv || !boardCv.getBoundingClientRect) return null;
  const rect = boardCv.getBoundingClientRect();
  if(!(rect.width > 2) || !(rect.height > 2)) return null;
  const b = canvasBorderBox(boardCv);
  const w = rect.width - b.l - b.r, h = rect.height - b.t - b.b;
  if(!(w > 2) || !(h > 2)) return null;
  const wrap = boardCv.parentElement || document.body;
  const wr = wrap && wrap.getBoundingClientRect ? wrap.getBoundingClientRect() : { left: 0, top: 0 };
  const wb = wrap ? canvasBorderBox(wrap) : { l: 0, t: 0 };
  /* 场地 wrap 已吸附到整数设备像素，round 只是消掉浮点误差；overlay 是 wrap 内的绝对定位
     元素（包含块 = wrap 的 padding box / 边框内沿），所以位置要换成相对 wrap 的 CSS 偏移。 */
  return {
    wDev: cellDev * COLS,          // 与场地画布位图宽严格一致
    hDev: cellDev * fieldRowsNow(),
    cellDev: cellDev,
    leftDev: Math.round((rect.left + b.l) * dpr),
    topDev: Math.round((rect.top + b.t) * dpr),
    wrapPadLeft: wr.left + wb.l,
    wrapPadTop: wr.top + wb.t
  };
}
/* 顶部 overlay 的完整几何：位图尺寸 + 相对 wrap 的 CSS 位置。
   maxUpRows = 向上最多画几行（外侧超屏视野 19.5 行；垃圾预览 / ❌ 顶部 overlay 20 行）。
   高度取「场地顶边到视口顶」与 maxUpRows 的较小值，至少半格（与旧行为一致）。 */
function fieldTopOverlayGeom(boardCv, maxUpRows){
  const g = fieldContentGeom(boardCv);
  if(!g) return null;
  const spaceUpDev = Math.max(0, g.topDev);
  const maxUpDev = Math.max(1, Math.round(maxUpRows * cellDev));
  const hDev = Math.max(Math.round(cellDev / 2), Math.min(spaceUpDev, maxUpDev));
  return {
    wDev: g.wDev, hDev: hDev, cellDev: g.cellDev,
    leftDev: g.leftDev, topDev: g.topDev,
    leftCss: g.leftDev / dpr - g.wrapPadLeft,          // overlay 左边（相对 wrap padding box）
    topCss: (g.topDev - hDev) / dpr - g.wrapPadTop     // overlay 上边：底边 = 场地内容顶边
  };
}
/* 只在几何变化时改样式 / 位图尺寸（每帧 draw 都会调用，避免无谓的样式失效） */
function ovPlaceOuter(cv, g, sigKey){
  if(!cv || !g) return;
  const sig = [g.leftCss.toFixed(3), g.topCss.toFixed(3), g.wDev, g.hDev, dpr].join("|");
  if(ovOutSig[sigKey] !== sig){
    ovOutSig[sigKey] = sig;
    cv.style.display = "block";
    cv.style.width = (g.wDev / dpr) + "px";
    cv.style.height = (g.hDev / dpr) + "px";
    cv.style.left = g.leftCss.toFixed(4) + "px";
    cv.style.top = g.topCss.toFixed(4) + "px";
    if(cv.width !== g.wDev) cv.width = g.wDev;
    if(cv.height !== g.hDev) cv.height = g.hDev;
  }else if(cv.style.display === "none"){
    cv.style.display = "block";
  }
}
function ovRowY(r){ return (r - BUF + 0.5 + OVER_ROWS) * cell; }
/* 画预留模式的流内条带（旧方案）：boardRef = 主矩阵（玩家 board / BOT BotField.board），
   curPiece = 当前块，clearRows = 正在消除的行（与主场地一样先跳过）。 */
function drawOverflowView(cv, boardRef, curPiece, clearRows, curAlpha, divider, side){
  if(!cv || !overflowReserveOn() || cv.style.display === "none") return;
  const W = cv.width, H = cv.height;
  if(!W || !H) return;
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  /* 预留模式：条带底部 1.5 行补上生成区高亮，使高亮从 22 行可视区最上方开始、
     合计 4 行（条带 1.5 + 主场地 2.5）。渐变按主场地高亮的斜率向上外推，
     条带底边颜色 = 主场地高亮顶边颜色 → 两段拼起来是一条连续渐变的色带，没有接缝/色差。 */
  const isBot = side === "bot";
  const tintRgb = isBot ? "255,110,150" : "46,230,246";
  const mainTopA = isBot ? 0.10 : 0.13;              // 主场地高亮顶边（= 条带底边）
  const slope = isBot ? (0.06 / 2.5) : (0.06 / 2.5); // 主场地高亮向下淡出的斜率（每行）
  const stripTopA = mainTopA + 1.5 * slope;
  const tg = ctx.createLinearGradient(0, 0, 0, Math.max(1, H));
  tg.addColorStop(0, "rgba(" + tintRgb + "," + stripTopA.toFixed(3) + ")");
  tg.addColorStop(1, "rgba(" + tintRgb + "," + mainTopA.toFixed(3) + ")");
  ctx.fillStyle = tg;
  ctx.fillRect(0, 0, W, H);
  const hair = Math.max(1, Math.round(dpr));
  /* 网格：竖线贯穿；横线只画缓冲行边界（画布底边另画一条有颜色的分隔线）。
     用 fillRect 画整数设备像素宽度的实心线（不用 stroke）：坐标全在整数设备像素上，
     线宽 = round(dpr) 设备像素，线内纯色、没有抗锯齿灰边。 */
  const lw = Math.max(1, Math.round(dpr));
  const half = lw >> 1;
  ctx.fillStyle = "rgba(120,140,200,.10)";
  for(let c=1;c<COLS;c++){
    const x = px(c*cell) - half;
    ctx.fillRect(x, 0, lw, H);
  }
  /* 条带只显示矩阵行 18/19（行 19 上半格）；18 是行 18 顶边、19 是行 18/19 的交界。 */
  for(let r=BUF-2; r<BUF; r++){
    const y = px(ovRowY(r)) - half;
    if(y < 0 || y > H) continue;
    ctx.fillRect(0, y, W, lw);
  }
  // 已锁方块：矩阵行 18/19（行 19 上半格露出），和主场地行 19 下半格拼成完整一行
  const groups = new Map();
  for(let r=BUF-2; r<BUF; r++){
    if(r < 0) continue;
    if(clearRows && clearRows.indexOf(r) >= 0) continue;
    for(let c=0;c<COLS;c++){
      const cd = boardRef[r][c]; if(!cd) continue;
      let g = groups.get(cd.id);
      if(!g){ g = { t: cd.t, id: cd.id, cells: [] }; groups.set(cd.id, g); }
      g.cells.push({ r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(ovRowY(r)), y1: px(ovRowY(r+1)) });
    }
  }
  for(const g of groups.values()){
    drawPieceGroup(ctx, g.cells, g.t, function(q, dr, dc){
      const rr = q.r + dr, cc = q.c + dc;
      if(rr < 0 || rr >= TOT || cc < 0 || cc >= COLS) return false;
      const nb = boardRef[rr][cc];
      return !!nb && nb.id === g.id;
    }, 1);
  }
  // 当前块：只画落在缓冲行里的格子（visible 区里的格子由主场地画），
  // same() 用整块的全部格子判断，跨画布接缝处不会被误画成断开的边。
  if(curPiece){
    const all = {};
    const cells = [];
    for(const q of occupied(curPiece.type, curPiece.rot, curPiece.x, curPiece.y)){
      const c = q[0], r = q[1];
      if(r < 0) continue;
      all[r + "," + c] = 1;
      if(r >= BUF) continue;
      cells.push({ r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(ovRowY(r)), y1: px(ovRowY(r+1)) });
    }
    if(cells.length){
      drawPieceGroup(ctx, cells, curPiece.type, function(q, dr, dc){ return !!all[(q.r + dr) + "," + (q.c + dc)]; },
        curAlpha == null ? 1 : curAlpha);
    }
  }
  /* 条带底部不再画分隔线：高亮跨条带/主场地连续，任何一条横线都会被看成「接缝」。
     行 18/19 的边界由网格线区分即可。 */
}
/* 默认外侧模式：把缓冲行内容画到场地画布外侧（上方）的透明 overlay 上。
   boardCv = 主场地画布（#board / #botBoard），boardRef = 主矩阵，curPiece = 当前块，
   clearRows = 正在消除的行（与主场地一致先跳过）。
   没有缓冲内容时 overlay 直接 display:none —— 不画底、不留暗条、不占位、DOM 上也不可见。 */
function drawOverflowOuter(cv, boardCv, boardRef, curPiece, clearRows, curAlpha, sigKey){
  if(!cv) return;
  const active = overflowViewOn() && !overflowReserveOn();
  const g = active ? fieldTopOverlayGeom(boardCv, BUF - 0.5) : null;
  if(!active || !g){
    if(cv.style.display !== "none") hideOverflowCanvas(cv);
    ovOutSig[sigKey] = "";
    return;
  }
  // 位图尺寸由几何算出（与场地共用同一设备像素网格），内容为空时连样式都不写
  const W = g.wDev, H = g.hDev;
  if(!boardRef){
    if(cv.style.display !== "none") hideOverflowCanvas(cv);
    ovOutSig[sigKey] = "";
    return;
  }
  /* 列 / 行坐标直接用设备像素格宽 cellDev（= 场地画布位图宽/COLS），不再用实测 rect 反推：
     overlay 位图宽 == 场地位图宽，同一列在两边落在完全相同的设备像素列上。 */
  const X0 = function(c){ return c * g.cellDev; };
  const X1 = function(c){ return (c + 1) * g.cellDev; };
  /* 纵向映射（画布坐标，顶=0、底=H）：画布底边 = 场地可见区顶边 = 矩阵行 19.5。
     行 r 的顶边 y = H + (r − 19.5)×cellDev；cellDev 是偶数 → 半格也是整数设备像素。
     高度 H 会随「场地顶到视口顶」的空间变化，所以上面能一直画到屏幕最上方。 */
  const Y0 = function(r){ return H + (r - FIELD_TOP_ROW) * g.cellDev; };
  const Y1 = function(r){ return H + (r - 18.5) * g.cellDev; };
  /* 从「画布顶边还能看见的最上面一行」开始扫，向上最多到矩阵行 0 */
  const startRow = Math.max(0, Math.min(BUF - 1, Math.floor(18.5 - H / g.cellDev)));
  // 直接叠加：不画内容包围盒底色/描边（此前那层深色圆角框就是用户看到的外侧边框）。
  // 已锁方块：从 startRow 开始、多取一行让半格接缝连续。
  const groups = new Map();
  for(let r = startRow; r < BUF; r++){
    if(r < 0) continue;
    if(clearRows && clearRows.indexOf(r) >= 0) continue;
    for(let c = 0; c < COLS; c++){
      const cd = boardRef[r][c]; if(!cd) continue;
      const x0 = X0(c), x1 = X1(c), y0 = Y0(r), y1 = Y1(r);
      let grp = groups.get(cd.id);
      if(!grp){ grp = { t: cd.t, id: cd.id, cells: [] }; groups.set(cd.id, grp); }
      grp.cells.push({ r: r, c: c, x0: x0, x1: x1, y0: y0, y1: y1 });
    }
  }
  // 当前块：只画行号 < BUF 的格子（可见区里的格子由主场地画）；
  // same() 用整块全部格子判断，跨 overlay 接缝不会被误画成断开。
  let curCells = null, curSet = null;
  if(curPiece){
    curCells = []; curSet = {};
    for(const q of occupied(curPiece.type, curPiece.rot, curPiece.x, curPiece.y)){
      const c = q[0], r = q[1];
      if(r < 0) continue;
      curSet[r + "," + c] = 1;
      if(r >= BUF) continue;
      const x0 = X0(c), x1 = X1(c), y0 = Y0(r), y1 = Y1(r);
      curCells.push({ r: r, c: c, x0: x0, x1: x1, y0: y0, y1: y1 });
    }
    if(!curCells.length) curCells = null;
  }
  if(!groups.size && !curCells){
    // 没有缓冲内容：overlay 直接隐藏（下一次有内容时按签名重新定位 + 重建位图）
    if(cv.style.display !== "none") hideOverflowCanvas(cv);
    ovOutSig[sigKey] = "";
    return;
  }
  ovPlaceOuter(cv, g, sigKey);
  const ctx = cv.getContext("2d");
  ctx.clearRect(0, 0, W, H);
  // 直接叠加在页面上：不画深色底/圆角框/描边，只画方块本体（与 AI 页可视化同风格）。
  for(const grp of groups.values()){
    drawPieceGroup(ctx, grp.cells, grp.t, function(q, dr, dc){
      const rr = q.r + dr, cc = q.c + dc;
      if(rr < 0 || rr >= TOT || cc < 0 || cc >= COLS) return false;
      const nb = boardRef[rr][cc];
      return !!nb && nb.id === grp.id;
    }, 1);
  }
  if(curCells){
    drawPieceGroup(ctx, curCells, curPiece.type, function(q, dr, dc){
      return !!curSet[(q.r + dr) + "," + (q.c + dc)];
    }, curAlpha == null ? 1 : curAlpha);
  }
}
function drawOverflowLeft(){
  if(overflowReserveOn()){
    if(ovCvL) hideOverflowCanvas(ovCvL);   // 预留模式：缓冲行由 22 行主画布直接画，不再用条带
    return;
  }
  drawOverflowOuter(ovOutL, cvBoard, board, cur, clearing, grounded ? 0.92 : 1, "player");
}
function drawOverflowBot(){
  if(overflowReserveOn()){
    if(ovCvR) hideOverflowCanvas(ovCvR);   // 同上
    return;
  }
  drawOverflowOuter(ovOutR, el("botBoard"), BotField.board, BotField.cur, BotField.clearing, 1, "bot");
}
function draw(){
  gpTopPassBegin();   // 每帧重置「顶部 overlay 用过没有」；用过的保持显示，没用过的在本帧末尾隐藏
  if(versusMode()) drawBotBoard();
  else {
    if(ovOutR && ovOutR.style.display !== "none"){
      // 非对战模式 BOT 场地隐藏：外侧 overlay 是挂在 body 上的固定层，必须显式收掉旧内容
      hideOverflowCanvas(ovOutR);
      ovOutSig.bot = "";
    }
    gpTopEnd("bot");
  }
  /* 攻击条：人机对战画双方；单人反噬练习只画自己的 backfirePending；其余模式清像素并隐藏 */
  drawAttackBars();
  /* 屏幕震动：只位移玩家场地容器（含遮罩、飘字、overlay canvas）。
     设备像素吸附不在这里做（用 position:relative 的亚像素偏移，见 snapFieldWraps）：
     translate3d 会生成合成层，dpr=1.25 时按 0.5 设备像素重采样 → 画布反而变糊。 */
  applyFieldTransform(shakeX + garbageJitterX, shakeY + garbageJitterY);
  const W = cvBoard.width, H = cvBoard.height;
  ctxB.clearRect(0,0,W,H);
  ctxB.fillStyle = "#080b18"; ctxB.fillRect(0,0,W,H);
  // 棋盘行 → 画布 y：画布顶部对应 FIELD_TOP_ROW（普通 19.5 行；预留模式 18）
  const rowY = function(r){ return (r - FIELD_TOP_ROW) * cell; };

  // 顶部高亮区：普通 2.5 行；预留模式 4 行（单块 22 行画布，从可视区最上方开始，无接缝）
  const tintRows = TOP_TINT + (overflowReserveOn() ? 1.5 : 0);
  const tintH = px(tintRows * cell);
  const tint = ctxB.createLinearGradient(0, 0, 0, Math.max(1, tintH));
  tint.addColorStop(0, "rgba(46,230,246,.13)");
  tint.addColorStop(0.55, "rgba(46,230,246,.10)");
  tint.addColorStop(1, "rgba(46,230,246,.07)");
  ctxB.fillStyle = tint;
  ctxB.fillRect(0, 0, W, tintH);
  const hair = Math.max(1, Math.round(dpr));
  ctxB.fillStyle = "rgba(46,230,246,.22)";
  ctxB.fillRect(0, Math.max(0, tintH - hair), W, hair);

  // 井壁与网格：整数设备像素实心线（不用 stroke，避免半像素抗锯齿成两行灰边）
  const gridLw = Math.max(1, Math.round(dpr)), gridHalf = gridLw >> 1;
  ctxB.fillStyle = "rgba(120,140,200,.10)";
  for(let c=1;c<COLS;c++){
    ctxB.fillRect(px(c*cell) - gridHalf, 0, gridLw, H);
  }
  for(let r=Math.ceil(FIELD_TOP_ROW);r<TOT;r++){
    const gy = px(rowY(r)) - gridHalf;
    if(gy < 0 || gy > H) continue;
    ctxB.fillRect(0, gy, W, gridLw);
  }

  // 固定块（含上方露出的半格缓冲行）；正在消除的行先跳过，稍后整行覆盖
  // 按「块编号」分组后再画：图案皮肤需要把整块四连方裁剪出来，纹路才能跨格子连续
  const groups = new Map();
  for(let r=Math.max(0, Math.ceil(FIELD_TOP_ROW)-1);r<TOT;r++){
    if(clearing && clearing.indexOf(r) >= 0) continue;
    for(let c=0;c<COLS;c++){
      const cd = board[r][c]; if(!cd) continue;
      let g = groups.get(cd.id);
      if(!g){ g = { t: cd.t, id: cd.id, cells: [] }; groups.set(cd.id, g); }
      g.cells.push({ r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(rowY(r)), y1: px(rowY(r+1)) });
    }
  }
  for(const g of groups.values()){
    drawPieceGroup(ctxB, g.cells, g.t, function(q, dr, dc){
      const rr = q.r + dr, cc = q.c + dc;
      if(rr < 0 || rr >= TOT || cc < 0 || cc >= COLS) return false;
      const nb = board[rr][cc];
      return !!nb && nb.id === g.id;
    }, 1);
  }
  // 消行闪白：整行一条矩形，而不是逐格填充。
  // 逐格 fillRect 在小数格子宽度下会留下 1px 竖缝，看起来像“断成几列”；
  // 同时保持足够亮度并让透明度始终合法，避免闪烁中突然变透明或 fillStyle 赋值失效。
  if(clearing){
    const pulse = 0.5 + 0.5 * Math.sin(clearAcc / 22);
    const a = 0.72 + 0.18 * pulse;
    ctxB.fillStyle = "rgba(255,255,255," + a.toFixed(3) + ")";
    for(const r of clearing){
      const y0 = px(rowY(r)), y1 = px(rowY(r + 1));
      ctxB.fillRect(0, y0, W, Math.max(1, y1 - y0));
    }
  }
  // 超屏视野：缓冲行里的已锁方块 + 高位当前块（只影响绘制；放在当前块分支之前，cur 为空时也要画）
  drawOverflowLeft();
  if(cur){
    // 幽灵
    if(tune.ghost){
      const gy = ghostY();
      if(gy !== cur.y){
        for(const p of occupied(cur.type, cur.rot, cur.x, gy)){
          const c = p[0], r = p[1]; if(r < 0) continue;
          ghostBlock(ctxB, c*cell, rowY(r), cell, COLOR[cur.type]);
        }
      }
    }
    // 当前块：同样按“同一块内部不描边”的方式画，轮廓就是这块四连方的形状
    const curCells = occupied(cur.type, cur.rot, cur.x, cur.y).filter(function(p){ return p[1] >= 0; });
    const curSet = {};
    for(const p of curCells) curSet[p[1] + "," + p[0]] = 1;
    const curList = curCells.map(function(p){
      const c = p[0], r = p[1];
      return { r: r, c: c, x0: px(c*cell), x1: px((c+1)*cell), y0: px(rowY(r)), y1: px(rowY(r+1)) };
    });
    drawPieceGroup(ctxB, curList, cur.type, function(q, dr, dc){
      return !!curSet[(q.r + dr) + "," + (q.c + dc)];
    }, grounded ? 0.92 : 1);
  }
  // 垃圾行抬升预览：叠加在最上层（只多画一条虚线，不改游戏状态；没有待受攻击时什么都不画）
  drawGarbagePreview(ctxB, board, gpPendingLinesLeft(), W, H, "player");
  // 方块阻挡预警：下一块「实际生成位」的红色 ❌（可见区 → 主场地；上方 → 顶部 overlay）+ HOLD / 场地红色外发光
  bwDrawSpawnX(ctxB, cvBoard, "player", board, queue[0], gpPendingLinesLeft(), W, H);
  bwUpdateSide("player");
  bwUpdateSide("bot");   // 非对战模式右场地隐藏：这里顺手清掉可能残留的红影
  gpTopEnd("player");
}
/* 方块皮肤
   ① flat  ：纯平面色（也是一种“图案”），块内完全平接，只在整块外圈有一点点明暗；
   ② stripe：整块裁剪后填一条 45° 斜纹，纹路以整块包围盒的左上角为原点，
             所以会连续地穿过同一个四连方的所有格子，而不同方块之间各画各的（纹路不连）。
   皮肤在「设置 → 手感」里切换。 */
const TILE_CACHE = Object.create(null);
const PATTERN_CACHE = Object.create(null);
const PATTERN_FILL = new WeakMap(); // 每个 canvas 上下文一份，CanvasPattern 不跨上下文复用
function blockTile(type){
  const hit = TILE_CACHE[type];
  if(hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = cv.height = 16;
  const c = cv.getContext("2d");
  c.fillStyle = COLOR[type];
  c.fillRect(0, 0, 16, 16);
  TILE_CACHE[type] = cv;
  return cv;
}
function shadeHex(hex, k){
  const n = parseInt(hex.slice(1), 16);
  const r = Math.max(0, Math.min(255, Math.round(((n >> 16) & 255) * k)));
  const g = Math.max(0, Math.min(255, Math.round(((n >> 8) & 255) * k)));
  const b = Math.max(0, Math.min(255, Math.round((n & 255) * k)));
  return "rgb(" + r + "," + g + "," + b + ")";
}
function stripeTile(type, size){
  const key = type + "@" + size;
  const hit = PATTERN_CACHE[key];
  if(hit) return hit;
  const cv = document.createElement("canvas");
  cv.width = cv.height = size;
  const c = cv.getContext("2d");
  // 底色抬亮一点：整体观感比纯色皮肤更亮，不会被暗纹“压灰”
  c.fillStyle = shadeHex(COLOR[type], 1.06);
  c.fillRect(0, 0, size, size);
  // 亮纹（比底色亮一档，是主视觉）
  c.strokeStyle = shadeHex(COLOR[type], 1.42);
  c.lineWidth = Math.max(2, Math.round(size * 0.20));
  c.beginPath();
  for(let i = -size; i <= size * 2; i += size / 2){ c.moveTo(i, 0); c.lineTo(i + size, size); }
  c.stroke();
  // 极淡的暗线只用来勾出斜向节奏，不能把整块压暗
  c.strokeStyle = shadeHex(COLOR[type], 0.94);
  c.lineWidth = Math.max(1, Math.round(size * 0.06));
  c.beginPath();
  for(let i = -size - size / 4; i <= size * 2; i += size / 2){ c.moveTo(i, 0); c.lineTo(i + size, size); }
  c.stroke();
  PATTERN_CACHE[key] = cv;
  return cv;
}
function stripeFill(ctx, type, size){
  let m = PATTERN_FILL.get(ctx);
  if(!m){ m = Object.create(null); PATTERN_FILL.set(ctx, m); }
  const key = type + "@" + size;
  if(!m[key]) m[key] = ctx.createPattern(stripeTile(type, size), "repeat");
  return m[key];
}
/* 描边：整块一条连续纵向渐变 + 沿外轮廓一圈清晰的实心描边（整数像素矩形，直角、无圆角）。
   描边整条画在块内侧，所以相邻两块各自有边、不会互相盖住。 */
function drawOutlinePiece(ctx, cells, type, same, alpha){
  let minX = cells[0].x0, maxX = cells[0].x1, minY = cells[0].y0, maxY = cells[0].y1;
  for(const q of cells){
    if(q.x0 < minX) minX = q.x0; if(q.x1 > maxX) maxX = q.x1;
    if(q.y0 < minY) minY = q.y0; if(q.y1 > maxY) maxY = q.y1;
  }
  ctx.save();
  ctx.beginPath();
  for(const q of cells) ctx.rect(q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
  ctx.clip();
  const g = ctx.createLinearGradient(0, minY, 0, maxY + 1);
  g.addColorStop(0, shadeHex(COLOR[type], 1.10));
  g.addColorStop(0.45, COLOR[type]);
  g.addColorStop(1, shadeHex(COLOR[type], 0.86));
  ctx.globalAlpha = alpha;
  ctx.fillStyle = g;
  ctx.fillRect(minX, minY, Math.max(1, maxX - minX), Math.max(1, maxY - minY));
  ctx.globalAlpha = 1;
  // 实心描边：贴着块边界、全部画在内侧，直角，没有半透明羽化
  const t = Math.max(1, Math.round(dpr * 1.5));
  const border = shadeHex(COLOR[type], 0.52);
  ctx.fillStyle = border;
  for(const q of cells){
    const w = Math.max(1, q.x1 - q.x0), h = Math.max(1, q.y1 - q.y0);
    if(!same(q, -1, 0)) ctx.fillRect(q.x0, q.y0, w, t);
    if(!same(q, 1, 0)) ctx.fillRect(q.x0, q.y0 + h - t, w, t);
    if(!same(q, 0, -1)) ctx.fillRect(q.x0, q.y0, t, h);
    if(!same(q, 0, 1)) ctx.fillRect(q.x0 + w - t, q.y0, t, h);
  }
  // 上沿再压一条亮线，做出清晰的棱。
  // 按「同一行里连续的格子」成段来画，只在整段的两端（外侧边）内缩，段中间不留缺口，
  // 否则每一格的亮线两端各缩 t，格与格之间就会空出 2t，看起来是断的。
  const rows = new Map();
  for(const q of cells){
    if(same(q, -1, 0)) continue; // 上方还有本块的格子：这里不是上沿
    let arr = rows.get(q.r);
    if(!arr){ arr = []; rows.set(q.r, arr); }
    arr.push(q);
  }
  ctx.fillStyle = "rgba(255,255,255,.22)";
  for(const arr of rows.values()){
    arr.sort(function(a, b){ return a.c - b.c; });
    let start = arr[0], prev = arr[0];
    for(let i = 1; i <= arr.length; i++){
      const q = arr[i];
      if(q && q.c === prev.c + 1){ prev = q; continue; } // 同一段的相邻格
      const leftInset = same(start, 0, -1) ? 0 : t;      // 左端是外侧才内缩
      const rightInset = same(prev, 0, 1) ? 0 : t;       // 右端是外侧才内缩
      const x = start.x0 + leftInset;
      const w = (prev.x1 - start.x0) - leftInset - rightInset;
      if(w > 0) ctx.fillRect(x, start.y0 + t, w, t);
      start = q; prev = q;
    }
  }
  ctx.restore();
}
/* 画一整块四连方：cells = [{ r, c, x0, y0, x1, y1 }]（设备像素边界），
   same(q, dr, dc) 判断相邻格是否属于同一块。 */
function drawPieceGroup(ctx, cells, type, same, alpha){
  if(!cells.length) return;
  const a = alpha == null ? 1 : alpha;
  if(tune.skin === "stripe"){
    // 先把整块的形状裁出来，再按「块包围盒左上角」对齐填纹路 → 纹路跨格子连续
    ctx.save();
    ctx.beginPath();
    for(const q of cells) ctx.rect(q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
    ctx.clip();
    let minX = cells[0].x0, minY = cells[0].y0;
    for(const q of cells){ if(q.x0 < minX) minX = q.x0; if(q.y0 < minY) minY = q.y0; }
    ctx.translate(minX, minY);
    const size = Math.max(8, Math.round((cells[0].x1 - cells[0].x0) * 0.5));
    ctx.globalAlpha = a;
    ctx.fillStyle = stripeFill(ctx, type, size);
    ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.globalAlpha = 1;
    ctx.restore();
  } else if(tune.skin === "outline"){
    drawOutlinePiece(ctx, cells, type, same, a);
    return; // 描边皮肤自己就带清晰边框，不再叠一层暗缝
  } else {
    ctx.globalAlpha = a;
    for(const q of cells) ctx.drawImage(blockTile(type), q.x0, q.y0, Math.max(1, q.x1 - q.x0), Math.max(1, q.y1 - q.y0));
    ctx.globalAlpha = 1;
  }
  if(!tune.pieceSeams) return;
  // 暗缝只画在「不属于同一块」的边上；上沿再压一条极淡的亮线做轮廓
  const t = Math.max(1, Math.round(dpr));
  ctx.fillStyle = "rgba(6,9,20,.55)";
  for(const q of cells){
    const w = Math.max(1, q.x1 - q.x0), h = Math.max(1, q.y1 - q.y0);
    if(!same(q, -1, 0)) ctx.fillRect(q.x0, q.y0, w, t);
    if(!same(q, 1, 0)) ctx.fillRect(q.x0, q.y0 + h - t, w, t);
    if(!same(q, 0, -1)) ctx.fillRect(q.x0, q.y0, t, h);
    if(!same(q, 0, 1)) ctx.fillRect(q.x0 + w - t, q.y0, t, h);
  }
  ctx.fillStyle = "rgba(255,255,255,.07)";
  for(const q of cells){
    if(same(q, -1, 0)) continue;
    ctx.fillRect(q.x0, q.y0 + t, Math.max(1, q.x1 - q.x0), t);
  }
}
function ghostBlock(ctx, x, y, s, color){
  const g = Math.round(x*dpr), h = Math.round(y*dpr), w2 = Math.round(s*dpr);
  ctx.strokeStyle = color; ctx.globalAlpha = .50; ctx.lineWidth = Math.max(1, dpr);
  ctx.strokeRect(g + dpr, h + dpr, w2 - dpr*2, w2 - dpr*2);
  ctx.globalAlpha = .08; ctx.fillStyle = color; ctx.fillRect(g, h, w2, w2); ctx.globalAlpha = 1;
}
function drawPieceInBox(ctx, type, bx, by, bw, bh, cs){
  const st = SHAPES[type][0];
  let minR = 9, maxR = -1, minC = 9, maxC = -1;
  for(const p of st.cells){ minR = Math.min(minR,p[0]); maxR = Math.max(maxR,p[0]); minC = Math.min(minC,p[1]); maxC = Math.max(maxC,p[1]); }
  const pw = (maxC-minC+1)*cs, ph = (maxR-minR+1)*cs;
  const ox = bx + (bw - pw)/2, oy = by + (bh - ph)/2;
  const set = {};
  for(const p of st.cells) set[(p[0]-minR) + "," + (p[1]-minC)] = 1;
  const cells = st.cells.map(function(p){
    const rr = p[0]-minR, cc = p[1]-minC;
    return {
      r: rr, c: cc,
      x0: Math.round((ox + cc*cs)*dpr), x1: Math.round((ox + (cc+1)*cs)*dpr),
      y0: Math.round((oy + rr*cs)*dpr), y1: Math.round((oy + (rr+1)*cs)*dpr)
    };
  });
  drawPieceGroup(ctx, cells, type, function(q, dr, dc){ return !!set[(q.r+dr) + "," + (q.c+dc)]; }, 1);
}
/* BOT 侧的 HOLD / NEXT 预览（宽屏才显示，见 .bot-side 的媒体查询） */
let botMiniSig = "";
function drawBotMini(){
  const cvH = el("cvBotHold"), cvN = el("cvBotNext");
  if(!cvH || !cvN) return;
  const cs = miniCell;
  const gap = cs * 0.5;
  const holdSlot = cs * 2;
  const nextSlot = cs * 2 + gap;
  const cssW = cs * 4.5;
  const slots = 5;
  const sig = [miniCell, dpr, holdSlot, nextSlot, cssW, BotField.hold,
    BotField.canHold ? 1 : 0, BotField.queue.slice(0, slots).join(""),
    BotField.queueEnd.slice(0, slots).join("")].join("|");
  if(sig === botMiniSig) return;
  botMiniSig = sig;
  const setMini = function(cv, w, h){
    cv.style.width = w + "px"; cv.style.height = h + "px";
    cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    const ctx = cv.getContext("2d");
    ctx.clearRect(0, 0, cv.width, cv.height);
    return ctx;
  };
  const hc = setMini(cvH, cssW, holdSlot);
  cvH.style.opacity = BotField.canHold ? "" : "0.35";
  if(BotField.hold) drawPieceInBox(hc, BotField.hold, 0, 0, cssW, holdSlot, cs);
  const nc = setMini(cvN, cssW, slots * nextSlot);
  for(let i=0;i<slots;i++){
    if(!BotField.queue[i]) continue;
    drawPieceInBox(nc, BotField.queue[i], 0, i * nextSlot, cssW, holdSlot, cs);
  }
  const lineLen = Math.round(cs * 4.5 * dpr);
  const lineThick = Math.max(1, Math.round(dpr));
  nc.fillStyle = "rgba(143,154,196,.55)";
  for(let i=0;i<slots && i<BotField.queue.length;i++){
    if(!BotField.queueEnd[i]) continue;
    const cy = (i * nextSlot + holdSlot + gap / 2) * dpr;
    nc.fillRect(0, Math.round(cy - lineThick / 2), lineLen, lineThick);
  }
}

function drawMini(force){
  if(versusMode()) drawBotMini();   // BOT 侧的预览先画，别被下面的签名缓存挡掉
  const cs = miniCell;
  const gap = cs * 0.5; // Next 每块之间的半格间隔
  const holdSlot = cs * 2;
  const nextSlot = cs * 2 + gap;
  const cssW = cs * 4.5;
  // 手机竖屏空间紧张：Next 横向排成一行；桌面保持竖排。
  // 横排时每格必须容得下最宽的 I（4 格），否则相邻预览会叠在一起。
  const hGap = Math.max(2, Math.round(cs * 0.3));
  const hSlot = cs * 4.5 + hGap;
  const nextW = nextHorizontal ? nextSlots * hSlot - hGap : cssW;
  const nextH = nextHorizontal ? holdSlot : nextSlots * nextSlot;
  const sig = [cell, miniCell, dpr, nextSlots, nextHorizontal ? 1 : 0, cssW, nextW, nextH, holdSlot, nextSlot, hSlot, holdType, canHold ? 1 : 0, queue.slice(0,nextSlots).join(""), queueEnd.slice(0,nextSlots).join("")].join("|");
  if(!force && sig === miniSig) return;
  miniSig = sig;
  const setMini = function(cv, cssW2, cssH){
    cv.style.width = cssW2 + "px"; cv.style.height = cssH + "px";
    cv.width = Math.round(cssW2 * dpr); cv.height = Math.round(cssH * dpr);
    const ctx = cv.getContext("2d");
    ctx.clearRect(0,0,cv.width,cv.height);
    return { ctx:ctx };
  };
  const a = setMini(cvHold, cssW, holdSlot);
  cvHold.style.opacity = canHold ? "" : "0.35"; // 本块已用掉暂存：整块预览变暗
  if(holdType){
    drawPieceInBox(a.ctx, holdType, 0, 0, cssW, holdSlot, cs);
  } // 暂存为空时留白，不画任何文字
  const b = setMini(cvNext, nextW, nextH);
  for(let i=0;i<nextSlots;i++){
    if(!queue[i]) continue;
    // 每块占 4.5×2 格的槽位（I 也能完整放下，并给袋分隔线留出宽度）
    if(nextHorizontal) drawPieceInBox(b.ctx, queue[i], i * hSlot, 0, cs * 4.5, holdSlot, cs);
    else drawPieceInBox(b.ctx, queue[i], 0, i * nextSlot, cssW, holdSlot, cs);
  }
  // 每袋最后一块与下一块之间的空隙正中，画一条 4.5 格长的细线标出 7-bag 分界
  const lineLen = Math.round(cs * 4.5 * dpr);
  const lineThick = Math.max(1, Math.round(dpr));
  b.ctx.fillStyle = "rgba(143,154,196,.55)";
  for(let i=0;i<nextSlots && i<queue.length;i++){
    if(!queueEnd[i]) continue;
    if(nextHorizontal){
      // 横排：竖线，落在本槽右缘与下一槽左缘之间的空隙中线
      const cx = (i * hSlot + cs * 4.5 + hGap / 2) * dpr;
      b.ctx.fillRect(Math.round(cx - lineThick / 2), 0, lineThick, Math.round(holdSlot * dpr));
    } else {
      // 竖排：横线，落在本槽底边与下一槽顶边之间的空隙中线
      const cy = (i * nextSlot + holdSlot + gap / 2) * dpr;
      b.ctx.fillRect(Math.round(nextW / 2 * dpr - lineLen / 2), Math.round(cy - lineThick / 2), lineLen, lineThick);
    }
  }
}

/* SECTION: fx & toast */
let shakeX = 0, shakeY = 0, shakeVX = 0, shakeVY = 0;
let shakeTargetX = 0, shakeTargetY = 0;
let edgeBumpSide = null;
let garbageJitterMag = 0, garbageJitterX = 0, garbageJitterY = 0;
const SHAKE_K_HOLD = 0.18, SHAKE_DAMP_HOLD = 0.849;   // 按下：快速到位
const SHAKE_K_RELEASE = 0.36, SHAKE_DAMP_RELEASE = 1.2; // 松开：更强、更快
const SHAKE_MAX = 32;
function shakeImpulse(dx, dy, mag){
  shakeX += dx * mag; shakeY += dy * mag;
  shakeVX += dx * mag * 0.35; shakeVY += dy * mag * 0.35;
  shakeX = Math.max(-SHAKE_MAX, Math.min(SHAKE_MAX, shakeX));
  shakeY = Math.max(-SHAKE_MAX, Math.min(SHAKE_MAX, shakeY));
}
function shakeGarbage(lines){
  if(!tune.fxGarbage) return;
  /* 垃圾行用独立随机抖动包络（旧版手感）：逐帧随机 X/Y，短时间衰减。 */
  garbageJitterMag = Math.max(garbageJitterMag, 2 + (lines | 0));
}
function updateShake(dt){
  if(garbageJitterMag > 0.01){
    garbageJitterX = (Math.random() * 2 - 1) * garbageJitterMag;
    garbageJitterY = (Math.random() * 2 - 1) * garbageJitterMag * 0.7;
    garbageJitterMag = Math.max(0, garbageJitterMag - dt * 0.045);
  } else {
    garbageJitterMag = 0; garbageJitterX = 0; garbageJitterY = 0;
  }
  /* 按住方向 / 软降时保持一个稳定目标偏移；松开后目标归零，弹簧只回弹一次。
     这样 DAS 重复触发和软降重复推进不会反复叠加冲量。 */
  let tx = 0, ty = 0;
  if(tune.fxMove && held.soft) ty = 1.3;
  if(tune.fxMove && edgeBumpSide === "L") tx = -1.6;
  else if(tune.fxMove && edgeBumpSide === "R") tx = 1.6;
  shakeTargetX = tx; shakeTargetY = ty;
  if(!shakeX && !shakeY && !shakeVX && !shakeVY && !tx && !ty) return;
  const f = Math.min(2, dt / 16.667);
  const returning = !shakeTargetX && !shakeTargetY;
  const k = returning ? SHAKE_K_RELEASE : SHAKE_K_HOLD;
  const c = returning ? SHAKE_DAMP_RELEASE : SHAKE_DAMP_HOLD;
  shakeVX += ((shakeTargetX - shakeX) * k - shakeVX * c) * f;
  shakeVY += ((shakeTargetY - shakeY) * k - shakeVY * c) * f;
  shakeX += shakeVX * f; shakeY += shakeVY * f;
  if(Math.abs(shakeX - shakeTargetX) < 0.03 && Math.abs(shakeY - shakeTargetY) < 0.03 &&
     Math.abs(shakeVX) < 0.03 && Math.abs(shakeVY) < 0.03 && !shakeTargetX && !shakeTargetY){
    shakeX = shakeY = shakeVX = shakeVY = 0;
  }
}
const toastEl = document.getElementById("toast");
function toast(text, big){
  const d = document.createElement("div");
  d.textContent = text; if(big) d.className = "big";
  toastEl.appendChild(d);
  setTimeout(function(){ if(d.parentNode) d.parentNode.removeChild(d); }, 1000);
}
/* 全消（Perfect Clear）：场地正中弹出「ALL / CLEAR」大字，停留约 1.3 秒后淡出 */
let allClearTimer = 0;
function showAllClear(){
  const node = el("allClear");
  if(!node) return;
  node.style.fontSize = Math.round(cell * 2.15) + "px";
  node.style.opacity = "1";
  clearTimeout(allClearTimer);
  allClearTimer = setTimeout(function(){ node.style.opacity = "0"; }, 1300);
}
/* 右侧 BOT 场地也要显示 ALL CLEAR（以前只在玩家侧调用，BOT 全消没有任何提示） */
let botAllClearTimer = 0;
function showBotAllClear(){
  const node = el("botAllClear");
  if(!node) return;
  node.style.fontSize = Math.round(cell * 2.15) + "px";
  node.style.opacity = "1";
  clearTimeout(botAllClearTimer);
  botAllClearTimer = setTimeout(function(){ node.style.opacity = "0"; }, 1300);
}
function hideAllClear(){
  const node = el("allClear");
  if(node) node.style.opacity = "0";
  const bnode = el("botAllClear");
  if(bnode) bnode.style.opacity = "0";
  clearTimeout(allClearTimer);
  clearTimeout(botAllClearTimer);
}
/* SECTION: audio */
let actx = null;
let sfxMaster = null, sfxComp = null, sfxLimiter = null, sfxVerb = null;
const SFX_BOOST = 1.0;   // 主增益保持单位增益，响度交给源增益与包络
const SOURCE_GAIN = 6.0; // 振荡器/噪声源的基础增益：0.1 × 6.0 = 0.6
function clampVolume(v){
  v = Number(v);
  return isFinite(v) ? Math.max(0, Math.min(1, v)) : 0.8;
}
/* 十二平均律：A4 = 440Hz，所有音高都由 MIDI 号算出：f = 440 × 2^((m−69)/12)。
   音阶表不再手写频率，避免四舍五入误差与“纯律比例”混进来。 */
const A4_HZ = 440;
function etFreq(midi){ return A4_HZ * Math.pow(2, (midi - 69) / 12); }
const ET_P5 = Math.pow(2, 7 / 12);   // 十二平均律的纯五度（700 音分）
/* C 大调音阶（F G A B C D E F）F4–F6：攻击 1→7 行的起手根音是第 1→7 号音 */
const SFX_SCALE = [65, 67, 69, 71, 72, 74, 76, 77, 79, 81, 83, 84, 86, 88, 89].map(etFreq);
/* 攻击 0 行的消行（单行、Mini T-Spin Single）与两种空转统一用 F3 起手（仍是 C 大调音级），
   比攻击 1 行及以上的 G4 低一个八度多一个大二度（共 9 个半音） */
const SFX_F3 = etFreq(53);
/* Combo 低音：C 大调 C3→A5，Combo 1 = C3，每多一连击上升一度 */
const SFX_C_MAJOR = [48, 50, 52, 53, 55, 57, 59, 60, 62, 64, 65, 67, 69, 71, 72, 74, 76, 77, 79, 81].map(etFreq);
/* Zone Battle 式连击表：1→0，2–3→1，4–11→2，12+→3 行 */
function sfxComboAttack(combo){
  const c = Math.max(1, Math.min(20, Math.floor(Number(combo) || 1)));
  if(c <= 1) return 0;
  if(c <= 3) return 1;
  if(c <= 11) return 2;
  return 3;
}
function sfxNote(i){ return SFX_SCALE[Math.max(0, Math.min(SFX_SCALE.length - 1, i))]; }
/* 攻击行数 → 起手音：0 行是 F3，1 行起是 C 大调音阶对应音级 */
function sfxRootOf(attack){
  const a = Math.max(0, Math.floor(Number(attack) || 0));
  return a <= 0 ? SFX_F3 : sfxNote(a);
}
/* 音级位移比例：B2B +1 级，Combo 附加攻击再叠加 0–3 级。
   整段按「目标级 / 原级」的比例整体移动 → 音程关系与原来完全一致。 */
function sfxClearTr(base, b2b, extra){
  const shift = (b2b ? 1 : 0) + Math.max(0, Math.min(3, Math.floor(Number(extra) || 0)));
  return shift ? sfxRootOf(base + shift) / sfxRootOf(base) : 1;
}
/* 与试听页定稿一致：T-Spin 全家族初版 T-Spin Single 音色 */
const SFX_TSPIN = { filter:8500, filterTo:7000, q:1, octaveGain:0.018, octaveFilter:8000, hiss:{ filterType:"bandpass", freq:3500, to:6500, q:1, gain:0.015 } };
/* 普通消行用暗色音色；Mini 用原普通音色；Quad 用 T-Spin 音色的根音→五音 */
const SFX_DARK = { filter:1200, filterTo:600, q:1, hiss:{ filterType:"lowpass", freq:800, q:1, gain:0.015 } };
const SFX_CLEAR = { filter:1800, filterTo:800, q:1, hiss:{ freq:4200, gain:0.02 } };

function ensureAudio(){
  if(!tune.sound) return false;
  if(actx){
    if(actx.state === "suspended") actx.resume();
    return true;
  }
  try{
    const AC = window.AudioContext || window.webkitAudioContext;
    if(!AC) return false;
    actx = new AC();
    sfxComp = actx.createDynamicsCompressor();
    sfxComp.threshold.value = -8;
    sfxComp.knee.value = 12;
    sfxComp.ratio.value = 3;
    sfxComp.attack.value = 0.005;
    sfxComp.release.value = 0.18;
    sfxLimiter = actx.createDynamicsCompressor();
    sfxLimiter.threshold.value = -2;
    sfxLimiter.knee.value = 0;
    sfxLimiter.ratio.value = 20;
    sfxLimiter.attack.value = 0.002;
    sfxLimiter.release.value = 0.1;
    sfxComp.connect(sfxLimiter);
    sfxLimiter.connect(actx.destination);

    sfxMaster = actx.createGain();
    sfxMaster.gain.value = clampVolume(tune.volume) * SFX_BOOST;

    // 通透 AIR 固定开启：140Hz 高切 + 8.5k 高架
    const airHP = actx.createBiquadFilter();
    airHP.type = "highpass";
    airHP.frequency.value = 140;
    airHP.Q.value = 0.7;
    const airShelf = actx.createBiquadFilter();
    airShelf.type = "highshelf";
    airShelf.frequency.value = 8500;
    airShelf.gain.value = 3;
    sfxMaster.connect(airHP);
    airHP.connect(airShelf);
    airShelf.connect(sfxComp);

    // 并行高频激励：2.5kHz 以上软饱和，约 3.5% 混入
    const exciterHP = actx.createBiquadFilter();
    exciterHP.type = "highpass";
    exciterHP.frequency.value = 2500;
    exciterHP.Q.value = 0.7;
    const exciterDrive = actx.createGain();
    exciterDrive.gain.value = 3;
    const shaper = actx.createWaveShaper();
    const curve = new Float32Array(1024);
    for(let i = 0; i < curve.length; i++){
      const x = i * 2 / (curve.length - 1) - 1;
      curve[i] = Math.tanh(x * 1.7) / Math.tanh(1.7);
    }
    shaper.curve = curve;
    shaper.oversample = "2x";
    const exciterGain = actx.createGain();
    exciterGain.gain.value = 0.035;
    sfxMaster.connect(exciterHP);
    exciterHP.connect(exciterDrive);
    exciterDrive.connect(shaper);
    shaper.connect(exciterGain);
    exciterGain.connect(sfxComp);

    // 混响：18ms 预延迟，返回也经过 AIR 高切
    const len = Math.max(1, Math.floor(actx.sampleRate * 0.55));
    const ir = actx.createBuffer(2, len, actx.sampleRate);
    for(let ch = 0; ch < 2; ch++){
      const d = ir.getChannelData(ch);
      for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6);
    }
    const conv = actx.createConvolver();
    conv.buffer = ir;
    const wet = actx.createGain();
    wet.gain.value = 0.15;
    const pre = actx.createDelay(0.08);
    pre.delayTime.value = 0.018;
    const vin = actx.createGain();
    vin.connect(pre);
    pre.connect(conv);
    conv.connect(wet);
    wet.connect(sfxMaster);
    sfxVerb = vin;
    if(actx.state === "suspended") actx.resume();
    return true;
  }catch(e){
    actx = null;
    return false;
  }
}

function setSfxVolume(v){
  tune.volume = clampVolume(v);
  if(sfxMaster && actx) sfxMaster.gain.setTargetAtTime(tune.volume * SFX_BOOST, actx.currentTime, 0.03);
}

function sfxTone(freq, t, dur, opt){
  if(!actx) return;
  opt = opt || {};
  dur = Math.max(0.02, dur);
  const osc = actx.createOscillator();
  const g = actx.createGain();
  osc.type = opt.type || "sine";
  osc.frequency.setValueAtTime(Math.max(20, freq), t);
  let out = osc;
  if(opt.filter){
    const flt = actx.createBiquadFilter();
    flt.type = opt.filterType || "lowpass";
    // 通透版：暗色音色低通打开更多，T-Spin 打开约 28%
    const scale = opt.filter < 3000 ? 1.55 : 1.28;
    const fStart = Math.min(20000, opt.filter * scale);
    const fEnd = opt.filterTo ? Math.min(20000, opt.filterTo * scale) : 0;
    flt.frequency.setValueAtTime(fStart, t);
    if(fEnd) flt.frequency.exponentialRampToValueAtTime(Math.max(80, fEnd), t + dur);
    flt.Q.value = opt.q == null ? 1 : opt.q;
    osc.connect(flt);
    out = flt;
  }
  const peak = Math.max(0.0002, (opt.gain == null ? 0.1 : opt.gain) * SOURCE_GAIN);
  const attack = Math.min(dur * 0.3, 0.003);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + attack);
  g.gain.exponentialRampToValueAtTime(0.0015, t + dur);
  out.connect(g);
  let finalOut = g;
  if(opt.pan && actx.createStereoPanner){
    const p = actx.createStereoPanner();
    p.pan.value = Math.max(-1, Math.min(1, opt.pan));
    g.connect(p);
    finalOut = p;
  }
  finalOut.connect(sfxMaster);
  if(opt.wet !== false && sfxVerb) g.connect(sfxVerb);
  osc.start(t);
  osc.stop(t + dur + 0.03);
}

/* 底鼓式瞬态合成：正弦振荡器音高快速下扫 + 快速衰减包络。
   freqFrom → freqTo：音高下扫区间；sweep：下扫时长；
   decay：振幅衰减时长；gain：主体增益。干信号直出，不挂混响，
   避免尾巴糊掉“确认感”。
   （当前没有被调用，留给硬降 / 锁定的后续手调：sfxKick(t, {freqFrom, freqTo, sweep, decay, gain})） */
function sfxKick(t, opt){
  if(!actx) return;
  opt = opt || {};
  const freqFrom = opt.freqFrom || 150;
  const freqTo = opt.freqTo || 48;
  const sweep = opt.sweep || 0.05;
  const decay = opt.decay || 0.18;
  const peak = Math.max(0.0002, (opt.gain == null ? 0.12 : opt.gain) * SOURCE_GAIN);
  const osc = actx.createOscillator();
  osc.type = "sine";
  osc.frequency.setValueAtTime(freqFrom, t);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqTo), t + sweep);
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(peak, t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0008, t + decay);
  osc.connect(g);
  g.connect(sfxMaster);
  osc.start(t);
  osc.stop(t + decay + 0.02);
}

function sfxHiss(t, dur, opt){
  if(!actx) return;
  opt = opt || {};
  const len = Math.max(1, Math.floor(actx.sampleRate * dur));
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const d = buf.getChannelData(0);
  for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const flt = actx.createBiquadFilter();
  flt.type = opt.filterType || "highpass";
  flt.frequency.setValueAtTime(opt.freq || 2000, t);
  if(opt.to) flt.frequency.exponentialRampToValueAtTime(opt.to, t + dur);
  flt.Q.value = opt.q == null ? 1 : opt.q;
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, (opt.gain || 0.05) * SOURCE_GAIN), t + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0015, t + dur);
  src.connect(flt);
  flt.connect(g);
  g.connect(sfxMaster);
  if(opt.wet !== false && sfxVerb) g.connect(sfxVerb);
  src.start(t);
  src.stop(t + dur);
}

/* 极短高频瞬态：硬降开头那一下“嚓”。
   （当前未被调用，留作可选层：接回硬降里就能补上 5–7kHz 的锐度。）
   噪声 + 0.4ms 起音的极快包络 + 5kHz 高通 + 6.8kHz 提亮，
   并且**直接接限幅器**而不是主总线 —— 绕开压缩器，避免被同时砸下去的低频主体压掉。
   这是让高频瞬态在混音里真正听得见的关键。 */
function sfxTick(t, gain){
  if(!actx || !sfxLimiter) return;
  const len = Math.max(1, Math.floor(actx.sampleRate * 0.012));
  const buf = actx.createBuffer(1, len, actx.sampleRate);
  const d = buf.getChannelData(0);
  for(let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.2);
  const src = actx.createBufferSource();
  src.buffer = buf;
  const hp = actx.createBiquadFilter();
  hp.type = "highpass"; hp.frequency.value = 5000; hp.Q.value = 0.7;
  const bell = actx.createBiquadFilter();
  bell.type = "peaking"; bell.frequency.value = 6800; bell.gain.value = 7; bell.Q.value = 1.1;
  const g = actx.createGain();
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, gain * SOURCE_GAIN), t + 0.0004);
  g.gain.exponentialRampToValueAtTime(0.0012, t + 0.010);
  src.connect(hp); hp.connect(bell); bell.connect(g); g.connect(sfxLimiter);
  src.start(t); src.stop(t + 0.016);
}

/* 普通消 1/2/3：暗色单音短版，起手音按攻击行数取（0 行 F3，1/2 行 G4/A4），
   B2B 与 Combo 附加攻击再按音级往上推 */
function sfxNormal(n, b2b, t, extra){
  const base = Math.max(0, Math.min(SFX_SCALE.length - 2, n - 1));
  const root = sfxRootOf(base) * sfxClearTr(base, b2b, extra);
  sfxTone(root, t, 0.085, { type:"triangle", gain:0.1, filter:SFX_DARK.filter, filterTo:SFX_DARK.filterTo, q:SFX_DARK.q, wet:false });
  sfxHiss(t, 0.018, SFX_DARK.hiss);
}

/* Mini T-Spin Single：攻击 0 行，F3 起；B2B 取攻击 1 行的起手音 G4 */
function sfxMiniSingle(b2b, t, extra){
  const root = SFX_F3 * sfxClearTr(0, b2b, extra);
  sfxTone(root, t, 0.126, { type:"triangle", gain:0.1, filter:SFX_CLEAR.filter, filterTo:SFX_CLEAR.filterTo, q:SFX_CLEAR.q, wet:false });
  sfxHiss(t, 0.035, SFX_CLEAR.hiss);
}

/* Mini T-Spin Double：G4 起的三音上行，攻击 1 行 */
function sfxMiniDouble(b2b, t, extra){
  const base = 1, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 1, 2].map(o => sfxNote(base + o) * tr);
  sfxHiss(t, 0.035, SFX_CLEAR.hiss);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 2 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.085 - i * 0.01, filter:SFX_CLEAR.filter, filterTo:SFX_CLEAR.filterTo, q:SFX_CLEAR.q, wet:false });
  });
}

/* T-Spin 全家族：初版 T-Spin Single 的三角波 + 轻八度泛音；B2B / 附加攻击时整段按音级上移 */
function sfxTSpinSingle(b2b, t, extra){
  const base = 2, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 2, 3].map(o => sfxNote(base + o) * tr);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 2 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.09, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.015, 0.04, SFX_TSPIN.hiss);
}

function sfxTSpinDouble(b2b, t, extra){
  const base = 4, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 1, 3, 5].map(o => sfxNote(base + o) * tr); // C5 / D5 / F5 / A5
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 3 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.085, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.01, 0.1, SFX_TSPIN.hiss);
}

/* T-Spin Triple：五音上行，写法与 TSS/TSD 一致（级进为主、避开小二度、一个八度内） */
function sfxTSpinTriple(b2b, t, extra){
  const base = 6, tr = sfxClearTr(base, b2b, extra);
  const notes = [0, 2, 3, 5, 7].map(o => sfxNote(base + o) * tr);
  notes.forEach((f, i) => {
    const st = t + i * 0.072;
    const d = i === 4 ? 0.198 : 0.126;
    sfxTone(f, st, d, { type:"triangle", gain:0.08, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, st, d * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t + 0.01, 0.12, SFX_TSPIN.hiss);
}

/* 空转（0 行）：F3 根音 + 八度泛音。T-Spin 空转与 Mini T-Spin 空转共用同一个音效 */
function sfxTSpinZero(t){
  const f = SFX_F3;
  sfxTone(f, t, 0.126, { type:"triangle", gain:0.09, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
  sfxTone(f * 2, t + 0.009, 0.081, { type:"sine", gain:SFX_TSPIN.octaveGain, filter:SFX_TSPIN.octaveFilter, wet:false });
  sfxHiss(t + 0.015, 0.04, SFX_TSPIN.hiss);
}

/* Quad（四行）：根音 → 五度 → 八度 先后播放，使用 T-Spin 音色 */
function sfxQuad(b2b, t, extra){
  const base = 4, tr = sfxClearTr(base, b2b, extra);
  const root = sfxNote(base) * tr;
  const notes = [root, root * ET_P5, root * 2]; // 根音 → 五度（平均律）→ 八度
  const starts = [0, 0.08, 0.16];
  const durs = [0.14, 0.14, 0.22];
  notes.forEach((f, i) => {
    sfxTone(f, t + starts[i], durs[i], { type:"triangle", gain:0.06, filter:SFX_TSPIN.filter, filterTo:SFX_TSPIN.filterTo, q:SFX_TSPIN.q, wet:true });
    sfxTone(f * 2, t + starts[i], durs[i] * 0.85, { type:"sine", gain:SFX_TSPIN.octaveGain * 0.8, filter:SFX_TSPIN.octaveFilter, wet:false });
  });
  sfxHiss(t, 0.18, SFX_TSPIN.hiss);
}

/* B2B 专用镲声：全部由噪声合成，单独一层叠在消行音上，不依附任何消除类型。
   8kHz 带通做镲片主体、5.6kHz 高通做亮边、2.6kHz 带通补一点钢片厚度，主体走混响拉出尾音。 */
function sfxCymbal(){
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.015;
  sfxHiss(t, 0.42, { filterType:"bandpass", freq:8200, to:6000, q:1.5, gain:0.045, wet:true });
  sfxHiss(t + 0.004, 0.30, { filterType:"highpass", freq:5600, q:0.9, gain:0.026, wet:true });
  sfxHiss(t + 0.002, 0.16, { filterType:"bandpass", freq:2600, to:2350, q:1.1, gain:0.016, wet:false });
  sfxHiss(t, 0.045, { filterType:"highpass", freq:9200, q:0.7, gain:0.03, wet:false });
}

/* 消行 / T-Spin 音效入口：B2B 从 C 大调音阶升一级；extraDeg 是 Combo 附加攻击（0–3 行），
   也按音级叠加到消除类型上，所以连击越长同一个消除越高。 */
function sfxClear(n, spin, isB2B, extraDeg){
  try{
    if(!ensureAudio()) return;
    const t = actx.currentTime + 0.015;
    const b2b = !!isB2B;
    const extra = Math.max(0, Math.min(3, Math.floor(Number(extraDeg) || 0)));
    const sp = spin || { spin:false, mini:false };
    if(sp.spin){
      if(sp.mini){
        if(n <= 0) sfxTSpinZero(t); // Mini 空转与 T-Spin 空转同音效
        else if(n === 1) sfxMiniSingle(b2b, t, extra);
        else sfxMiniDouble(b2b, t, extra);
      } else {
        if(n <= 0) sfxTSpinZero(t);
        else if(n === 1) sfxTSpinSingle(b2b, t, extra);
        else if(n === 2) sfxTSpinDouble(b2b, t, extra);
        else sfxTSpinTriple(b2b, t, extra);
      }
    } else if(n >= 4){
      sfxQuad(b2b, t, extra);
    } else if(n >= 1){
      sfxNormal(n, b2b, t, extra);
    }
  }catch(e){}
}

/* Combo 低音：C 大调单音，Combo 1 = C3，每多一连击升一度。
   同一个音高上叠五层（都算同一个音，不是和弦）：
   ① 音头冲击：短促三角波 + 高谐振低通，给“咚”的力度；
   ② 低八度主体：三角波落在 f/2，负责低音体量与“稳”的地基；
   ③ 正弦垫底：f 上的正弦，补音符本身的基频重量；
   ④ 方波咬字：带谐振的暗低通，给低音边缘，小喇叭上也听得清；
   ⑤ 低八度垫音：再一层更暗的 f/2 三角波，把地基压实（基频会被 140Hz 高通削掉一部分，
      但它的三次谐波 1.5×f 能穿过去，所以低八度的重量仍然在）。
   附加攻击不再加层次，改为把消除类型自身的音级往上推（见 sfxClear 的 extraDeg）。 */
function sfxCombo(count){
  if(!ensureAudio()) return;
  const c = Math.max(1, Math.min(20, Math.floor(Number(count) || 1)));
  const f = SFX_C_MAJOR[c - 1];
  const t = actx.currentTime + 0.015;
  sfxTone(f, t, 0.13, { type:"triangle", gain:0.034, filter:1500, filterTo:380, q:2.4, wet:false });
  sfxTone(f / 2, t, 0.46, { type:"triangle", gain:0.051, filter:480, filterTo:180, q:1.2, wet:false });
  sfxTone(f, t, 0.46, { type:"sine", gain:0.024, wet:false });
  sfxTone(f, t, 0.42, { type:"square", gain:0.022, filter:900, filterTo:380, q:1.8, wet:false });
  sfxTone(f / 2, t, 0.46, { type:"triangle", gain:0.044, filter:320, filterTo:160, q:1.0, wet:false });
}

/* Perfect Clear：固定 F 主音，根音 F4 + 五音 C5 + 八度 F5 同时发声，时值延长到 0.75s，声像居中。
   全消属于困难线，可开启 / 延续 B2B，B2B 成立时由 sfxCymbal 额外叠一记镲声。 */
function sfxPerfectClear(){
  if(!ensureAudio()) return;
  const root = etFreq(65); // F4
  const t = actx.currentTime + 0.015;
  sfxTone(root, t, 0.75, { type:"triangle", gain:0.026, filter:6000, filterTo:3000, q:0.7, pan:0, wet:true });
  sfxTone(root * ET_P5, t, 0.73, { type:"triangle", gain:0.019, filter:7000, filterTo:3500, q:0.7, pan:0, wet:true });
  sfxTone(root * 2, t, 0.71, { type:"triangle", gain:0.024, filter:9000, filterTo:4500, q:0.7, pan:0, wet:true });
  sfxHiss(t, 0.045, { filterType:"bandpass", freq:5200, to:7600, q:1.1, gain:0.012 });
}

function beep(freq, dur, type, gain){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  try{
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = type || "sine"; o.frequency.value = freq || 440;
    const now = actx.currentTime;
    const len = dur || 0.05;
    const level = (gain || 0.04) * SOURCE_GAIN;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(level, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0015, now + len);
    o.connect(g); g.connect(sfxMaster);
    o.start(now);
    o.stop(now + len + 0.02);
  }catch(e){}
}

/* 金属短鸣：几个非谐高频分音一起快速衰减，用来做“铁块砸木头”的铁味。
   freqs 是绝对频率数组（彼此不成简单整数比才像金属），decay 是整组衰减，gain 是首音峰值。 */
function sfxRing(t, freqs, decay, gain){
  if(!actx) return;
  for(let i = 0; i < freqs.length; i++){
    const o = actx.createOscillator(), g = actx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(freqs[i], t);
    const peak = Math.max(0.0002, gain * (1 - i * 0.28) * SOURCE_GAIN);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0008, t + decay * (1 - i * 0.18));
    o.connect(g); g.connect(sfxMaster);
    o.start(t); o.stop(t + decay + 0.02);
  }
}

/* 硬降的低频“咚”：照 PPT 录音的包络做的。
   （当前硬降用的是历史版本 H7 的底鼓方案，这个 function 保留着，想切回“bloom + 饱和”版时直接调用即可。）
   录音实测（40–250Hz 能量）：起音后约 30ms 才到峰值（先“鼓起来”），
   之后 −6dB @ +12ms、−12dB @ +47ms、−20dB @ +93ms、−30dB @ +194ms；
   主能量 60–120Hz，其次 120–250Hz。
   所以这里用 165→70Hz 的扫频 + 一层 95Hz 的鼓皮，起音 20ms、尾巴约 0.2s，
   再过一级 tanh 软饱和加谐波（小喇叭上也能听出“力气”），最后**直接送限幅器**：
   绕开 AIR 的 140Hz 高通，否则 70–95Hz 的基频会被削掉一大半，只剩“嘭”的残响。 */
function sfxBoom(t, gain){
  if(!actx || !sfxLimiter) return;
  const out = actx.createGain();
  out.gain.value = SOURCE_GAIN;
  const shaper = actx.createWaveShaper();
  const curve = new Float32Array(1024);
  for(let i = 0; i < curve.length; i++){
    const v = i * 2 / (curve.length - 1) - 1;
    curve[i] = Math.tanh(v * 1.3) / Math.tanh(1.3);
  }
  shaper.curve = curve;
  shaper.oversample = "2x";
  out.connect(shaper);
  shaper.connect(sfxLimiter);

  // 主扫频：165 → 70Hz，20ms 起音让声音“鼓起来”，再分两段衰减
  const o1 = actx.createOscillator(), g1 = actx.createGain();
  o1.type = "sine";
  o1.frequency.setValueAtTime(165, t);
  o1.frequency.exponentialRampToValueAtTime(70, t + 0.045);
  g1.gain.setValueAtTime(0.0001, t);
  g1.gain.exponentialRampToValueAtTime(gain, t + 0.020);
  g1.gain.exponentialRampToValueAtTime(gain * 0.35, t + 0.078);
  g1.gain.exponentialRampToValueAtTime(0.0009, t + 0.205);
  o1.connect(g1); g1.connect(out);

  // 95Hz 鼓皮层：把 60–120Hz 填满，听感更“厚”而不是更“响”
  const o2 = actx.createOscillator(), g2 = actx.createGain();
  o2.type = "sine";
  o2.frequency.setValueAtTime(95, t);
  g2.gain.setValueAtTime(0.0001, t);
  g2.gain.exponentialRampToValueAtTime(gain * 0.45, t + 0.028);
  g2.gain.exponentialRampToValueAtTime(gain * 0.15, t + 0.095);
  g2.gain.exponentialRampToValueAtTime(0.0009, t + 0.190);
  o2.connect(g2); g2.connect(out);

  o1.start(t); o1.stop(t + 0.24);
  o2.start(t); o2.stop(t + 0.22);
}

/* 硬降（历史版本 H7）：215→55Hz 的底鼓给重量，3kHz 击打点给清脆，
   850→380Hz 短噪声给“实体”，150Hz 低通噪声补一层厚度。 */
function sfxHardDrop(){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.004;
  sfxKick(t, { freqFrom:215, freqTo:55, sweep:0.055, decay:0.22, gain:0.098 });
  sfxHiss(t, 0.008, { filterType:"bandpass", freq:3000, to:2200, q:1.2, gain:0.038, wet:false });
  sfxHiss(t + 0.004, 0.040, { filterType:"bandpass", freq:850, to:380, q:1.0, gain:0.038, wet:false });
  sfxHiss(t + 0.006, 0.12, { filterType:"lowpass", freq:150, q:0.9, gain:0.030, wet:false });
}

/* 锁定（历史版本 L7）：同一族底鼓但起音更低、下扫更短、音量约六成半，
   没有低频厚度层，听感是“咚”的轻放而不是硬降那一下重击。 */
function sfxLock(){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const t = actx.currentTime + 0.004;
  sfxKick(t, { freqFrom:180, freqTo:66, sweep:0.042, decay:0.13, gain:0.075 });
  sfxHiss(t, 0.007, { filterType:"bandpass", freq:2400, to:1800, q:1.2, gain:0.030, wet:false });
  sfxHiss(t + 0.004, 0.030, { filterType:"bandpass", freq:700, to:340, q:1.0, gain:0.030, wet:false });
}

let lastMoveSfxAt = -1;
function moveSfx(kind){
  if(!tune.sound) return;
  if(!ensureAudio()) return;
  const now = actx.currentTime;
  const gap = kind === "h" ? 0.022 : 0.028;
  if(now - lastMoveSfxAt < gap) return;
  lastMoveSfxAt = now;
  try{
    /* 软降（历史版本 S6）：2.6→2.0kHz 的窄带噪声给锐度，再叠一个 800Hz 的短三角波给一点实体感。
       两段都 ≤12ms，连续下落时是一串清楚的刻度。 */
    if(kind !== "h"){
      sfxHiss(now, 0.009, { filterType:"bandpass", freq:2600, to:2000, q:1.3, gain:0.009, wet:false });
      sfxTone(800, now, 0.012, { type:"triangle", gain:0.006, wet:false });
      return;
    }
    const o = actx.createOscillator(), g = actx.createGain();
    const flt = actx.createBiquadFilter();
    o.type = "triangle";
    o.frequency.setValueAtTime(320, now);
    flt.type = "highpass";
    flt.frequency.value = 120;
    flt.Q.value = 0.7;
    const peak = 0.014 * SOURCE_GAIN;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(peak, now + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0015, now + 0.022);
    o.connect(flt); flt.connect(g); g.connect(sfxMaster);
    o.start(now); o.stop(now + 0.03);
  }catch(e){}
}

/* SECTION: bgm bridge
   ------------------------------------------------------------
   背景音乐是「可选脚本」src/shared/bgm.js：只有玩家页的 manifest 挂它，
   实验室页 / 挖掘挑战页没有 window.BlockfallBGM，所以这里每个调用都必须
   能在它不存在时安全 no-op（不要直接写 BlockfallBGM.start()）。

   状态收敛只有一处 syncBgm()：
     进行中 → 播放；暂停 / 设置弹窗 → 压低 + 闷掉高频；结束 → 收尾和弦；
     设置里关掉音乐 / 不在局中 → 停。
   局势每 160ms 采样一次交给配乐（高度 / 待受垃圾 / 连击 / B2B / 等级），
   由 bgm.js 自己做风险分级与乐器分层。 */
/* 截图 / 像素 / 布局自检（#xxxautotest、#xxxshot）时不启动配乐：
   那些测试用 rAF / 定时器逐帧比对，不需要音频线程，也避免无手势时 AudioContext
   反复 resume 失败刷控制台。用户正常打开页面不受影响。 */
let bgmTestOff = false;
try{ bgmTestOff = /(?:autotest|shot)=/.test(String(location.hash || "")); }catch(e){}
function bgmApi(){
  if(bgmTestOff) return null;
  try{ return (typeof window !== "undefined" && window.BlockfallBGM) || null; }catch(e){ return null; }
}
function bgmMusicOn(){ return tune.music !== false; }
function syncBgm(){
  const b = bgmApi();
  if(!b) return;
  try{
    if(!bgmMusicOn() || !running || over){
      b.setEnabled(false);
      return;
    }
    /* 先 setEnabled（必要时建 AudioContext），再设音量 / 动态开关：
       bgm.js 在引擎还没建好时会把音量与开关暂存，建好后立即补应用。 */
    b.setEnabled(true);
    b.setVolume(tune.musicVolume == null ? 0.55 : tune.musicVolume);
    b.setDynamic(tune.bgmDynamic !== false);
    b.setPaused(!!paused);
  }catch(e){}
}
function bgmPauseMusic(on){
  const b = bgmApi();
  if(!b) return;
  try{ b.setPaused(!!on); }catch(e){}
}
/* 结束音单独走：finish() 里 running 已经变 false，syncBgm 会把音乐停掉，
   所以这里直接给配乐一条「收尾和弦 + 淡出」的指令。 */
function bgmEndMusic(){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  try{ b.gameOver(); }catch(e){}
}
function bgmAccent(type, data){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  try{ b.accent(type, data); }catch(e){}
}
/* 局势采样：只在真正游玩时推进；暂停 / 结束不喂数据，避免风险值漂移 */
let bgmStateAcc = 0;
function bgmTick(dt){
  const b = bgmApi();
  if(!b || !bgmMusicOn()) return;
  bgmStateAcc += dt;
  if(bgmStateAcc < 160) return;
  bgmStateAcc = 0;
  try{
    b.setState({
      height: stackHeight(board),
      pending: atkTotal(playerAtk) + (playerGarbagePending | 0) + (backfirePending | 0),
      combo: combo > 0 ? combo : 0,
      b2b: !!b2b,
      level: level,
      pieces: pieces
    });
  }catch(e){}
}
/* 切后台时把音乐压低（不是停掉）：回来时按当前暂停状态恢复 */
try{
  document.addEventListener("visibilitychange", function(){
    const b = bgmApi();
    if(!b || !bgmMusicOn()) return;
    try{ b.setPaused(document.hidden ? true : !!paused); }catch(e){}
  });
}catch(e){}

/* SECTION: hud */
const el = function(id){ return document.getElementById(id); };
function ppsNow(){ return playMs > 0 ? pieces / (playMs / 1000) : 0; }
/* HOLD 下方的消行信息：显示 1 秒，再用 1 秒淡出；又有新消行就直接替换并重新计时。
   B2B 那一行不参与淡出，由 renderB2b() 按当前链条状态常驻显示。 */
const CLEAR_HOLD_MS = 1000, CLEAR_FADE_MS = 2000;
function updateClearFade(){
  let a;
  if(clearInfoMs <= CLEAR_HOLD_MS) a = 1;
  else if(clearInfoMs >= CLEAR_HOLD_MS + CLEAR_FADE_MS) a = 0;
  else a = 1 - (clearInfoMs - CLEAR_HOLD_MS) / CLEAR_FADE_MS;
  const s = a.toFixed(3);
  for(const id of ["clrSpin", "clrLines", "clrCombo"]){
    const node = el(id);
    if(node) node.style.opacity = s;
  }
  // BOT 侧同一套「常显 + 淡出」，只是各自独立计时
  let ba;
  if(botClearInfoMs <= CLEAR_HOLD_MS) ba = 1;
  else if(botClearInfoMs >= CLEAR_HOLD_MS + CLEAR_FADE_MS) ba = 0;
  else ba = 1 - (botClearInfoMs - CLEAR_HOLD_MS) / CLEAR_FADE_MS;
  const bs = ba.toFixed(3);
  for(const id of ["botClrSpin", "botClrLines", "botClrCombo"]){
    const node = el(id);
    if(node) node.style.opacity = bs;
  }
}
function renderB2b(){
  const node = el("clrB2b");
  if(!node) return;
  node.textContent = (b2b && b2bChain >= 1) ? ("B2B ×" + b2bChain) : "";
}
function renderClearInfo(){
  const linesEl = el("clrLines");
  if(!linesEl) return;
  el("clrSpin").textContent = lastClear.spin || "";
  linesEl.textContent = lastClear.lines ? (CLEAR_WORD[lastClear.lines] || (lastClear.lines + " LINES")) : "";
  const comboEl = el("clrCombo");
  comboEl.textContent = "";
  if(lastClear.combo > 0){
    const num = document.createElement("b");
    num.textContent = lastClear.combo;
    comboEl.appendChild(num);
    comboEl.appendChild(document.createTextNode("COMBO"));
  }
  renderB2b();
  updateClearFade();
}
function updateHud(){
  // 数值在桌面端显示于左下的本局状态卡，窄屏则由顶部的 chips 显示，两边都写一份
  const put = function(ids, v){
    for(const id of ids){ const node = el(id); if(node) node.textContent = v; }
  };
  put(["hScore", "sScore"], score);
  put(["hLines", "sLines"], lines);
  put(["hLevel", "sLevel"], level);
  el("sMode").textContent = versusMode() ? "人机对战" : (garbageTrainMode() ? ("垃圾训练 波" + gtWaves) : (soloNukeMode() ? "核弹练习" : (soloBackfireMode() ? "反噬练习" : (practiceMode() ? "练习" : "马拉松"))));
  el("sSpeed").textContent = gravityText();
  el("sTime").textContent = fmtTime(playMs);
  el("sPps").textContent = ppsNow().toFixed(2);
  el("btnPause").textContent = paused ? "继续" : "暂停";
  el("btnStart").textContent = (running && !over) ? "重开" : "开始";
  /* 单人反噬/核弹练习：提供「结算本局」按钮，不必自己堆到顶就能看评估卡 */
  const settleBtn = el("btnSettle");
  if(settleBtn){
    const showSettle = (soloBackfireMode() || soloNukeMode()) && running && !over;
    settleBtn.style.display = showSettle ? "" : "none";
    settleBtn.disabled = !showSettle;
  }
  if(level !== hudLevel){ hudLevel = level; renderTuneHints(); } // 升级后刷新右侧“重力”显示
}
function keyName(code){
  if(!code) return "未设置";
  if(code.indexOf("+") >= 0){ // 组合键：Ctrl+KeyZ → Ctrl+Z
    const parts = code.split("+");
    const last = parts.pop();
    return parts.join("+") + "+" + keyName(last);
  }
  if(KEY_LABELS[code]) return KEY_LABELS[code];
  if(code.indexOf("Key") === 0) return code.slice(3);
  if(code.indexOf("Digit") === 0) return code.slice(5);
  if(code.indexOf("Numpad") === 0) return "小键盘" + code.slice(6);
  return code;
}
function renderKeySummary(){
  const box = el("keySummary");
  if(!box) return; // 游玩界面已不再重复展示键位（键位在设置里看）
  box.textContent = "";
  for(const a of ACTIONS){
    const d = document.createElement("div"); d.className = "stat";
    const s = document.createElement("span"); s.textContent = a[1];
    const b = document.createElement("b"); b.textContent = keyName(keys[a[0]]);
    d.appendChild(s); d.appendChild(b); box.appendChild(d);
  }
  renderTuneHints();
}
function renderTuneHints(){
  const hint = el("ctrlHint");
  if(!hint) return; // 游玩界面已不再重复展示手感参数（都在设置里）
  hint.textContent = "";
  const tips = [
    ["模式", garbageTrainMode() ? ("垃圾训练 波" + gtWaves) : (soloNukeMode() ? "核弹练习" : (soloBackfireMode() ? "反噬练习" : (practiceMode() ? "练习" : "马拉松")))],
    ["重力", gravityText() + (speedG() >= 20 ? " · 20G（1200 格/秒）" : "")],
    ["DAS", tune.das + "ms"],
    ["ARR", tune.arr === 0 ? "即至" : tune.arr + "ms"],
    ["软降", tune.sdf === 0 ? "即落" : tune.sdf + "ms"],
    ["锁定", lockText()],
    ["出块", tune.spawnWait + "ms"],
    ["重置上限", practiceMode() ? "∞" : (tune.resets + " 次")]
  ];
  for(const t of tips){
    const d = document.createElement("div"); d.className = "stat";
    const s = document.createElement("span"); s.textContent = t[0];
    const b = document.createElement("b"); b.textContent = t[1];
    d.appendChild(s); d.appendChild(b); hint.appendChild(d);
  }
}

/* SECTION: 人机对战（versus）
   右侧 BOT 拥有一套独立的场地状态（BotField），规则与玩家一致：
   零重力、锁定延迟 / 重置次数无限、同一套 SRS 踢墙表。
   BOT 不能直接改场地：它只能返回动作字符串，由 applyBotAction() 施加（等价于模拟按键）。
   可替换的 AI 接口：
     window.MatchBot.install({ name: "我的BOT", next(state) { return "left" | "right" | "cw" | "ccw" | "soft" | "hard" | "hold" | null; } })
   state = { board, hold, next, cur, pieces, canHold }
   board 为 TOT×COLS 的二维数组，空格为 null，否则为方块类型字符串 "I"/"J"/... */
let vsPieceUid = 0;
const BotField = (function(){
  const F = {
    board: [], bag: [], queue: [], queueEnd: [], cur: null, hold: null, canHold: true,
    pieces: 0, lines: 0, dead: false, combo: -1, b2b: false, b2bChain: 0,
    clearing: null, clearAcc: 0, spawnWait: null, clutchPending: false
  };
  const makeBoard = function(){ const b = []; for(let r=0;r<TOT;r++) b.push(new Array(COLS).fill(0)); return b; };
  F.reset = function(){
    F.board = makeBoard(); F.bag = []; F.queue = []; F.queueEnd = [];
    F.cur = null; F.hold = null; F.canHold = true; F.pieces = 0; F.lines = 0; F.dead = false;
    F.combo = -1; F.b2b = false; F.b2bChain = 0;
    F.clearing = null; F.clearAcc = 0; F.spawnWait = null; F.clutchPending = false;
    F.ensureQueue(); F.spawn();
  };
  F.ensureQueue = function(){
    /* 【挖掘挑战页 additive 钩子】BOT 实时试做：右场地重放题面解法，队列必须与左侧题面完全相同。
       其它页面 window.__digBotQueue 不存在 → 完全走原逻辑。 */
    if(typeof window !== "undefined" && window.__digBotQueue){
      const dq = window.__digBotQueue;
      while(F.queue.length < 6 && dq.idx < dq.list.length){
        F.queue.push(dq.list[dq.idx++]);
        F.queueEnd.push(dq.idx % 7 === 0);
      }
      if(dq.idx >= dq.list.length && F.queue.length === 0) dq.exhausted = true;
      return;
    }
    while(F.queue.length < 6){
      if(labSameSeq){
        const t = seqNext("B");
        F.queue.push(t); F.queueEnd.push(seqCursor.B.pos === 7);
        continue;
      }
      if(!F.bag.length){
        F.bag = TYPES.slice();
        for(let i=F.bag.length-1;i>0;i--){ const j = Math.floor(Math.random()*(i+1)); const t = F.bag[i]; F.bag[i] = F.bag[j]; F.bag[j] = t; }
      }
      const t = F.bag.pop();
      F.queue.push(t); F.queueEnd.push(F.bag.length === 0);
    }
  };
  F.fits = function(type, rot, x, y){
    for(const p of occupied(type, rot, x, y)){
      const c = p[0], r = p[1];
      if(c < 0 || c >= COLS || r >= TOT) return false;
      if(r >= 0 && F.board[r][c]) return false;
    }
    return true;
  };
  F.spawn = function(type){
    if(botGarbagePending > 0 && !type){
      const g = botGarbagePending; botGarbagePending = 0;
      botTakeGarbage(g);
      if(F.dead) return;
    }
    F.ensureQueue();
    let t = type;
    if(!t){ t = F.queue.shift(); F.queueEnd.shift(); F.ensureQueue(); }
    let spot = null;
    for(let up=0; up<=SPAWN_UP && !spot; up++){
      const x = t === "O" ? 4 : 3, y = BUF - up;
      if(F.fits(t, 0, x, y)) spot = { x:x, y:y };
    }
    /* Clutch：和玩家侧同规则 —— 这一手紧跟在一次消行之后，标准生成区（含向上 2 格）被堵时，
       继续向上抬到最近的可生成高度；抬到矩阵顶端仍放不下才算真顶出。 */
    if(!spot && F.clutchPending) spot = findSpawnClutch(t);
    F.clutchPending = false;
    if(!spot){ F.dead = true; F.cur = null; return; } // 顶出：停手，等下一局
    F.cur = { type:t, rot:0, x:spot.x, y:spot.y };
    F.lastAction = "spawn"; F.lastKick = 0;
    F.canHold = true;
    try{ botTraceBegin(F.cur); }catch(e){}
  };
  F.move = function(dx){
    if(!F.cur) return false;
    if(F.fits(F.cur.type, F.cur.rot, F.cur.x + dx, F.cur.y)){ F.cur.x += dx; F.lastAction = "move"; return true; }
    return false;
  };
  F.rotate = function(dir){
    if(!F.cur) return false;
    if(F.cur.type === "O") return true;
    const from = F.cur.rot, to = (from + dir + 4) % 4;
    const table = kickTable(F.cur.type)[String(from) + String(to)] || [[0,0]];
    for(const k of table){
      if(F.fits(F.cur.type, to, F.cur.x + k[0], F.cur.y + k[1])){
        F.cur.x += k[0]; F.cur.y += k[1]; F.cur.rot = to;
        F.lastAction = "rotate"; F.lastKick = kickTable(F.cur.type)[String(from) + String(to)] ? kickTable(F.cur.type)[String(from) + String(to)].indexOf(k) : 0;
        return true;
      }
    }
    return false;
  };
  F.drop = function(){
    if(!F.cur) return false;
    if(F.fits(F.cur.type, F.cur.rot, F.cur.x, F.cur.y + 1)){ F.cur.y += 1; return true; }
    return false;
  };
  F.holdPiece = function(){
    if(!F.cur || !F.canHold) return false;
    const prev = F.hold;
    F.hold = F.cur.type;
    F.spawn(prev || undefined);
    F.canHold = false;
    return true;
  };
  F.hardDrop = function(){
    if(!F.cur) return false;
    /* 和玩家侧一致：只有「原地硬降」（旋转入位后位移为 0）才保留 lastAction = rotate，
       否则旋在空中再掉下去也被判成 T-Spin —— 之前那些「没做出来却算 Mini T-Spin」就是这个。 */
    let moved = 0;
    while(F.fits(F.cur.type, F.cur.rot, F.cur.x, F.cur.y + 1)){ F.cur.y += 1; moved++; }
    if(moved > 0) F.lastAction = "drop";
    F.lock();
    return true;
  };
  /* ---- 诊断：锁定时检查「重叠 / 悬空 / 越界」 ----------------------------------
     BOT「放错」最典型的表现就是这三类：块压进了已有方块、锁在空中、或者落到界外。
     命中就记一条日志（环形缓冲，最多 40 条），跑测试时一出现就停下来分析。 */
  let botLockLog = [];
  function botCheckLock(board, cells){
    const bad = { overlap: 0, float: 0, oob: 0 };
    let canFall = true;
    for(let i=0;i<cells.length;i++){
      const c = cells[i][0], r = cells[i][1];
      if(c < 0 || c >= COLS || r < 0 || r >= TOT){ bad.oob++; canFall = false; continue; }
      if(board[r][c]) bad.overlap++;
      /* 悬空判定：整块往下挪一格如果仍然完全合法，说明它锁在空中。
         不能按「每个格子下面都有东西」判 —— Z/S/J/L 这类形状本来就有格子是悬在空中的。 */
      const nr = r + 1;
      if(nr >= TOT || (nr >= 0 && board[nr][c])) canFall = false;
    }
    if(canFall) bad.float = 1;
    return bad;
  }
  function botLogLock(board, cur, cells, bad){
    const rows = [];
    let top = TOT;
    for(let i=0;i<cells.length;i++) if(cells[i][1] < top) top = cells[i][1];
    for(let r=Math.max(0, top-2); r<Math.min(TOT, top+6); r++){
      let s = "";
      for(let c=0;c<COLS;c++) s += board[r][c] ? "#" : ".";
      rows.push(r + ":" + s);
    }
    botLockLog.push({ t: Date.now(), type: cur.type, rot: cur.rot, x: cur.x, y: cur.y,
      overlap: bad.overlap, float: bad.float, oob: bad.oob, rows: rows });
    if(botLockLog.length > 40) botLockLog.shift();
    try{ console.warn("BOT 落子异常", JSON.stringify(botLockLog[botLockLog.length-1])); }catch(e){}
  }
  try{ window.__botLockLog = botLockLog; }catch(e){}   // 测试/调试出口
  F.lock = function(){
    if(!F.cur) return;
    let _bacts = [];
    try{ const _btr = botTraceGet("B"); if(_btr && _btr.acts) _bacts = _btr.acts.slice(); }catch(e){}
    try{ botTraceEnd(F.cur); }catch(e){}
    try{ botCheckPreview(F.cur, "__botPreviewRefB"); }catch(e){}
    const cells = occupied(F.cur.type, F.cur.rot, F.cur.x, F.cur.y);
    /* BOT 侧逐块快照：和玩家侧 playLog 同口径，导出后可直接看 BOT 堆叠/换牌 */
    try{
      botPlayLog.push({ type:F.cur.type, board:botBoardLines(), next:F.queue.slice(0,5), hold:F.hold||null,
        rot:F.cur.rot, x:F.cur.x, y:F.cur.y, lines:0,
        holdUsed: _bacts.indexOf("hold") >= 0, acts: _bacts, at:Date.now() });
      if(botPlayLog.length > 800) botPlayLog.shift();
    }catch(e){}
    const badLock = botCheckLock(F.board, cells);
    if(badLock.overlap || badLock.float || badLock.oob) botLogLock(F.board, F.cur, cells, badLock);
    // T-Spin 判定：最后一次动作是旋转，且落点满足 3 角
    let spin = null;
    if(F.cur.type === "T" && F.lastAction === "rotate"){
      const cs = botTCorners(F.board, F.cur.rot, F.cur.x, F.cur.y);
      if(cs.filled >= 3) spin = { spin: true, mini: !cs.frontBoth && F.lastKick !== 4 };
    }
    const id = ++vsPieceUid;
    for(const p of cells){
      const c = p[0], r = p[1];
      if(r >= 0 && r < TOT && c >= 0 && c < COLS) F.board[r][c] = { t: F.cur.type, id: id };
    }
    const full = [];
    for(let r=0;r<TOT;r++){ let s = true; for(let c=0;c<COLS;c++) if(!F.board[r][c]){ s = false; break; } if(s) full.push(r); }
    try{ if(botPlayLog.length) botPlayLog[botPlayLog.length-1].lines = full.length; }catch(e){}
    if(full.length){
      /* 和玩家侧一致：满行先标成「正在消除」，塌陷推迟到动画结束（F.update 里做）——
         否则右侧的满行会瞬间消失，看不到闪白和塌陷，也没有出块间隔。 */
      F.lines += full.length;
      F.clearing = full;
      F.clearAcc = 0;
    }
    F.clutchPending = full.length > 0;   // 和玩家侧 clutchPending 同口径：刚消过行 → 下一块可 Clutch
    /* 机器人的攻击要和玩家侧同一套规则：全消 / B2B / Combo 都会影响附加伤害。
       以前这里写死 attackLines(n, spin, false, false)，所以右边连续消行（Combo）
       和 B2B 的附加攻击全丢了。 */
    let perfectAfter = false;
    if(full.length > 0){
      perfectAfter = true;
      /* 满行马上要消掉，所以判「全消」时要跳过它们（场地还没塌陷） */
      const fullSet = {}; for(const r of full) fullSet[r] = 1;
      for(let r=0;r<TOT && perfectAfter;r++){
        if(fullSet[r]) continue;
        for(let c=0;c<COLS;c++) if(F.board[r][c]){ perfectAfter = false; break; }
      }
    }
    if(perfectAfter && typeof showBotAllClear === "function") showBotAllClear();
    const hardBot = full.length >= 4 || (spin && spin.spin && full.length > 0) || perfectAfter;
    const isB2Bbot = full.length > 0 && hardBot && !!F.b2b;
    const comboNow = full.length > 0 ? (F.combo + 1) : F.combo;
    const extraAtkBot = full.length > 0 ? sfxComboAttack(comboNow) : 0;
    // 对战：消行 -> 产生攻击（先抵消自己，再送给对手）；没消行 -> 吃下最下方一波
    if(versusMode()){
      const st = vsStats.B;
      st.pieces++;
      if(full.length > 0){
        st.lines += full.length; st.clear[full.length] = (st.clear[full.length] || 0) + 1;
        if(spin) st.spin++;
        const atk = attackLines(full.length, spin || { spin:false }, isB2Bbot, perfectAfter, extraAtkBot);
        if(atk > 0){ st.atk += atk; resolveAttack(botAtk, playerAtk, atk); }
        if(window.__atkClear){
          try{ window.__atkClear("B", { n:full.length, spin:!!(spin && spin.spin), mini:!!(spin && spin.mini),
            b2b:isB2Bbot, pc:perfectAfter, combo:comboNow, chain:isB2Bbot ? F.b2bChain + 1 : 0,
            atk:atk, comboAtk:extraAtkBot }); }catch(e){}
        }
        vsLogEvent("B", "消" + full.length + "行（" + F.cur.type + (spin ? (spin.mini ? "/Mini T-Spin" : "/T-Spin") : "") + (isB2Bbot ? "/B2B" : "") + (comboNow > 1 ? "/C" + comboNow : "") + (perfectAfter ? "/PC" : "") + "）攻" + atk + " 待受" + atkTotal(botAtk));
      } else if(botAtk.length){
        const g = botAtk.shift();
        botGarbagePending += g; st.taken += g;
        vsLogEvent("B", "无消行 吃垃圾 " + g + " 行（余 " + atkTotal(botAtk) + "）");
      }
      st.maxH = Math.max(st.maxH, stackHeight(F.board));
    }
    /* BOT 侧落地 / 消行：直接复用玩家侧那三个音效函数，音色和音量完全一致 */
    /* BOT 侧 combo 与消行信息：和左侧同一套措辞（SINGLE/DOUBLE/... + T-Spin + COMBO） */
    F.combo = full.length ? (F.combo + 1) : -1;
    if(full.length > 0){
      if(hardBot) F.b2bChain = isB2Bbot ? (F.b2bChain + 1) : 0;
      else F.b2bChain = 0;
      F.b2b = hardBot;
    }
    if(tune.sound){
      try{
        if(full.length){
          sfxClear(full.length, spin, isB2Bbot, extraAtkBot);
          if(perfectAfter) sfxPerfectClear();
          if(F.combo > 0) sfxCombo(F.combo);
        }else if(!(spin && spin.spin)) sfxLock();
      }catch(e){}
    }
    try{
      const sp = el("botClrSpin"), ls = el("botClrLines"), bb = el("botClrB2b"), cb = el("botClrCombo");
      /* 只有「真的消了行」才改写内容：没消行的落子完全不动它。
         否则 BOT 每 ~300ms 落一块就会把文字立刻抹掉，而左侧是保留 1 秒再淡出 —— 这就是看起来不一致的原因。 */
      if(ls && full.length){
        botClearInfoMs = 0;   // 重新开始「常显 1 秒 → 淡出 1 秒」
        sp.textContent = (spin && spin.spin) ? (spin.mini ? "MINI T-SPIN" : "T-SPIN") : "";
        ls.textContent = CLEAR_WORD[full.length] || (full.length + " LINES");
        bb.textContent = (isB2Bbot && F.b2bChain >= 1) ? ("B2B ×" + F.b2bChain) : "";
        /* 每次「消行」都重置 Combo 槽：Combo 0（新一串的第一消）就清空。
           断连（没消行）走不到这里，所以不会被清掉；数字用 <b> 包起来，字号与左侧一致。 */
        cb.textContent = "";
        if(F.combo > 0){
          const cn = document.createElement("b");
          cn.textContent = F.combo;
          cb.appendChild(cn);
          cb.appendChild(document.createTextNode("COMBO"));
        }
      }
    }catch(e){}
    F.pieces++;
    F.cur = null;
    /* 有消行 → 等动画结束再塌陷、再出块（见 F.update）；没消行 → 走普通出块间隔 */
    if(!F.clearing) F.spawnWait = 0;
  };
  /* 真正把满行去掉（消行动画结束后调用） */
  F.collapse = function(){
    if(!F.clearing) return;
    const set = {}; for(const r of F.clearing) set[r] = 1;
    const keep = [];
    for(let r=0;r<TOT;r++) if(!set[r]) keep.push(F.board[r]);
    while(keep.length < TOT) keep.unshift(new Array(COLS).fill(0));
    F.board = keep;
    F.clearing = null; F.clearAcc = 0;
  };
  /* 每帧推进：消行动画 → 塌陷 → 出块间隔 → 真正出块（时长和玩家侧同一套） */
  F.update = function(dt){
    if(F.dead) return;
    if(F.clearing){
      F.clearAcc += dt;
      if(F.clearAcc >= clearDelayMs()){ F.collapse(); F.spawnWait = 0; }
      return;
    }
    if(F.spawnWait !== null){
      F.spawnWait += dt;
      if(F.spawnWait >= Math.max(0, Number(tune.spawnWait) || 0)){ F.spawnWait = null; F.spawn(); }
    }
  };
  F.toState = function(){
    const b = [];
    for(let r=0;r<TOT;r++){
      const row = [];
      for(let c=0;c<COLS;c++){ const cell = F.board[r][c]; row.push(cell ? cell.t : null); }
      b.push(row);
    }
    return {
      board: b, hold: F.hold, next: F.queue.slice(0, 5),
      cur: F.cur ? { type: F.cur.type, rot: F.cur.rot, x: F.cur.x, y: F.cur.y } : null,
      pieces: F.pieces, canHold: F.canHold,
      b2b: F.b2b, combo: F.combo,
      /* 与内置规划器对齐的补充信息：待受攻击（总量 + 每一波）、消行数、四消数 */
      garbage: versusMode() ? atkTotal(botAtk) : 0,
      garbageOpp: versusMode() ? atkTotal(playerAtk) : 0,
      garbageWaves: versusMode() ? botAtk.slice() : [],
      garbageOppWaves: versusMode() ? playerAtk.slice() : [],
      lines: F.lines,
      /* 四消数：Worker 用 state.quads / state.quadsOpp 喂 vsStats[side].clear[4]，
         少了这两个字段，异步路径的「打完四消后进入 stack 整理 6 块」永远不会触发。
         ⚠ BotField 自己没有 clear[] 数组（只有消行动画用的 F.clearing），四消数在 vsStats.B 里。 */
      quads: (vsStats && vsStats.B && vsStats.B.clear && vsStats.B.clear[4]) | 0,
      quadsOpp: (vsStats && vsStats.P && vsStats.P.clear && vsStats.P.clear[4]) | 0,
      /* Backfire 测试台：让规划器知道「这一手自己打出的攻击会变成下一块的垃圾」 */
      backfire: !!(typeof window !== "undefined" && (window.__backfire || window.__nuke)),
      /* 综合预设（portfolio）：每步比较通用/Backfire/VS 三套预设 */
      portfolio: !!(typeof window !== "undefined" && window.__portfolioBOT),
      /* [VS] 对战模式标识：规划器据此把对战接到 Backfire 专用规划（只加字段，不改页面逻辑） */
      vs: versusMode(),
      /* 对手信息：和屏幕右侧/左侧看到的一致（场地 / 当前块 / 暂存 / 5 个 Next / 落块数 / 待受波次） */
      opp: (function(){
        var ob = [];
        for(var r=0;r<TOT;r++){
          var row = [];
          for(var c=0;c<COLS;c++){ var cd = board[r][c]; row.push(cd ? cd.t : null); }
          ob.push(row);
        }
        return {
          board: ob,
          cur: cur ? { type: cur.type, rot: cur.rot, x: cur.x, y: cur.y } : null,
          hold: holdType || null,
          next: queue.slice(0, 5),
          pieces: pieces,
          garbage: versusMode() ? atkTotal(playerAtk) : 0,
          garbageWaves: versusMode() ? playerAtk.slice() : []
        };
      })()
    };
  };
  return F;
})();

/* 默认 AI：枚举旋转 / 横移位置，用「高度 + 空洞 + 起伏 - 消行」打分，再拆成动作序列。
   botSpawnProbe 是「落完这一手之后要出的那一块」，用来判断会不会把生成区堵死（等于直接输）。 */
