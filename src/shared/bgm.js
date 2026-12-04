/* ============================================================
   方块狂潮 · 背景音乐（J-Trance v12 · 160 小节完整作品）
   ------------------------------------------------------------
   • F# 小调 / 140 BPM / 4-4 / 16 分网格；整曲 160 小节 ≈ 4:37
   • 完整曲式：Intro 16 → Verse 24 → Build 8 → Drop1 32 →
               Break 24 → Build2 8 → Drop2 32 → Outro 16
     （全部为 8 小节乐句的整数倍，段落长度 8/16/24/32，无零碎小节）
   • 多旋律重叠递进：
       M1 星轨电光  v7 Electro / Wide Saw 主旋律   Drop1 主奏 / Drop2 M1c 升华
       M2 回声      Crystal FM 钟琴对位             Drop1 后半进入，与 M1 做 16 分 hocket
       M3 苍穹残响  晶莹 Trance 钢琴              Break 主奏 → Intro 前兆 → Outro 再现
       M8 圣咏      合唱/弦乐长音                  Intro/Verse/Drop2/Outro 融合
       M4 齿轮      16 分 Pluck 琶音               全曲推进织体
       M5 脉冲      贝斯 riff（反拍 8 分 + 八度咬合）
   • 音色全部 Web Audio 现场合成（无音频文件）：
       band-limited supersaw、2-op FM 钟琴、FM 钢琴、共振滤波贝斯、
       16 分 Trance Gate pad、合唱 formant、弦乐、25% 方波 Chiptune、Mid-Bass 等
   • 母带：总线 EQ → 胶水压缩 → tanh 软削波 → 限幅 → 输出增益；
     全曲峰值预算 < 0.95（-0.45 dBFS），不靠推音量换响度。
   ============================================================ */
(function(){
"use strict";

var API = { version: 12 };

/* ============================================================
   1. 时间 / 音高基础
   ============================================================ */
var BPM = 140;
var STEPS_PER_BAR = 16;
var STEP_DUR = 60 / BPM / 4;               // 16 分 = 107.142857ms
var BAR_DUR = STEP_DUR * STEPS_PER_BAR;    // 小节 = 1714.2857ms
var TOTAL_BARS = 200;                      // 16+16+16+8+32+16+16+32+32+16
var TAIL = 3.2;                            // 结尾混响余韵
var FULL_SONG_SEC = Math.round((TOTAL_BARS * BAR_DUR + TAIL) * 10) / 10; // ≈346.1s ≈ 5:46
var LOOKAHEAD = 0.50;                      // 实时排程前瞻：容忍约 0.5s 主线程卡顿
var TICK_MS = 25;
var STALL_MS = 400;                        // 超过这个间隔判定为「排程前瞻快被吃光」的卡顿
var LOW_POWER_SEC = 4.0;                   // 卡顿后降级装饰层的持续时间（秒）

var NOTE_SEMI = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
function n2m(str){
  var m = /^([A-G])(#|b)?(\d)$/.exec(str);
  if(!m) return 69;
  return (parseInt(m[3], 10) + 1) * 12 + NOTE_SEMI[m[1]] +
    (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0);
}
function mtof(m){ return 440 * Math.pow(2, (m - 69) / 12); }
function clamp(v, a, b){ v = Number(v); if(!isFinite(v)) v = a; return v < a ? a : (v > b ? b : v); }
function stepSec(n){ return n * STEP_DUR; }

/* F# 自然小调音级 (F# G# A B C# D E)，以及和声小调导音 E#(F) */
var FSM_PCS = [1, 2, 4, 6, 8, 9, 11];
function isDiatonic(midi){
  var pc = ((Math.round(midi) % 12) + 12) % 12;
  return FSM_PCS.indexOf(pc) >= 0;
}
/* 取音阶内相距 degree 度的音（degree 可为负） */
function diatonicShift(midi, degree){
  var oct = Math.floor(midi / 12), pc = midi - oct * 12;
  var idx = FSM_PCS.indexOf(pc);
  if(idx < 0) idx = 3;
  var ni = idx + degree, no = oct;
  while(ni < 0){ ni += 7; no--; }
  while(ni > 6){ ni -= 7; no++; }
  return no * 12 + FSM_PCS[ni];
}
/* 下方的三度/六度和声音（取音阶内三度） */
function harmonyBelow(midi){ return diatonicShift(midi, -2); }
function harmonyAbove(midi){ return diatonicShift(midi, 2); }

/* ============================================================
   2. 和弦库（F# 小调，J-Pop 色彩：maj9 / add9 / 7sus4 / 王道進行）
   ============================================================ */
function ch(name, root, pad, arp, sub){
  return {
    name: name, root: root, sub: sub == null ? root - 12 : sub,
    pad: pad, arp: arp,
    bass: root
  };
}
var CH = {
  "F#m9":     ch("F#m9",     42, [54,57,61,64,68], [61,64,68,73,76,80,76,73]),
  "Dmaj9":    ch("Dmaj9",    38, [50,54,57,61,64], [57,61,64,69,73,78,73,69]),
  "Aadd9/C#": ch("Aadd9/C#", 37, [49,52,57,59,64], [57,61,64,69,71,76,71,69]),
  "Aadd9":    ch("Aadd9",    45, [57,61,64,71],    [57,61,64,69,71,76,71,69]),
  "E6":       ch("E6",       40, [52,56,59,61,64], [56,59,61,64,68,71,68,64]),
  "E7":       ch("E7",       40, [52,56,59,62],    [56,59,62,68,71,74,71,68]),
  "Eadd9":    ch("Eadd9",    40, [52,54,56,59],    [56,59,64,66,71,76,71,66]),
  "E7sus4":   ch("E7sus4",   40, [52,57,59,62],    [57,59,62,64,69,74,69,64]),
  "Bm9":      ch("Bm9",      47, [47,50,54,57,61], [54,57,61,66,69,73,69,66]),
  "C#m7":     ch("C#m7",     37, [49,52,56,59],    [56,59,61,64,68,71,68,64]),
  "C#7sus4":  ch("C#7sus4",  37, [49,54,56,59,61], [54,56,59,61,66,68,66,61]),
  "F#m7":     ch("F#m7",     42, [54,57,61,64],    [61,64,66,69,73,76,73,69]),
  "Dmaj7":    ch("Dmaj7",    38, [50,54,57,61],    [57,61,64,66,69,73,69,66])
};

/* ---- v7 版的和声进行与 4 套旋律（同项目历史版本，按 v12 的 128 小节结构改编）----
   v7 的主段循环把 5–8 小节写成 Dmaj7 / Eadd9 / C#m7 / F#m9，比 v12 原来的
   F#m9 / Dmaj9 / Bm9 / C#7sus4 更有日系「抬起来再落回去」的张力和声；这里采用它。
   4 套旋律：nhato（星轨电光）/ taishi（苍穹残响）/ otographic（黎明跃迁）/ cyber（异界脉冲），
   外加 v7 自带的 LEAD_CLIMAX_LIFT（升华变奏）与 LEAD_BREAK（Break 主题）。 */
var CH7 = {
  "F#m9":    ch("F#m9",    42, [54,61,64,68,69], [69,73,76,80,81,80,76,73]),
  "Dmaj9":   ch("Dmaj9",   38, [50,57,61,64,66], [66,69,73,76,78,76,73,69]),
  "Aadd9/C#":ch("Aadd9/C#",37, [52,57,59,64,69], [69,71,76,81,83,81,76,71]),
  "E6":      ch("E6",      40, [52,59,61,64,68], [68,71,73,76,80,76,73,71]),
  "Dmaj7":   ch("Dmaj7",   38, [50,57,61,66],    [66,69,73,78,81,78,73,69]),
  "Eadd9":   ch("Eadd9",   40, [52,59,64,66,68], [68,71,76,78,80,78,76,71]),
  "C#m7":    ch("C#m7",    37, [49,56,59,64,68], [64,68,71,76,80,76,71,68]),
  "C#7":     ch("C#7",     37, [49,56,59,65],    [65,68,71,74,77,74,71,68]),
  "F#m11":   ch("F#m11",   42, [54,59,61,64,69], [69,71,73,76,81,76,73,71]),
  "Bm9":     ch("Bm9",     35, [54,57,61,62],    [62,66,69,73,74,73,69,66], 35),
  "C#7sus4": ch("C#7sus4", 37, [49,54,56,59,65], [65,68,71,73,77,73,71,68])
};

var BANK_A = [CH7["F#m9"], CH7["Dmaj9"], CH7["Aadd9/C#"], CH7["E6"],
              CH7["Dmaj7"], CH7["Eadd9"], CH7["C#m7"], CH7["F#m9"]];
var BANK_A2 = BANK_A.slice();                 // Drop 2 后半：同和声，靠编曲/旋律升华
var BANK_A3 = [CH7["F#m9"], CH7["Dmaj9"], CH7["Aadd9/C#"], CH7["E6"],
               CH7["Dmaj7"], CH7["Eadd9"], CH7["C#7"], CH7["F#m9"]]; // cyber 的 E# 导音和声
var BANK_B = [CH["Dmaj9"], CH["E7"], CH["C#m7"], CH["F#m7"],
              CH["Dmaj9"], CH["E7"], CH["Aadd9"], CH["C#7sus4"]];      // 保留兼容（verse 已改用主段和声）
var BANK_C = [CH7["Dmaj9"], CH7["Eadd9"], CH7["F#m11"], CH7["Aadd9/C#"],
              CH7["Bm9"], CH7["C#m7"], CH7["Dmaj9"], CH7["C#7sus4"]];
var BANK_INTRO = BANK_A.slice();
var BANK_OUTRO = [CH7["F#m9"], CH7["Dmaj9"], CH7["Aadd9/C#"], CH7["E6"],
                  CH7["Dmaj7"], CH7["Eadd9"], CH7["C#7sus4"], CH7["F#m9"]];

/* ============================================================
   3. 旋律库（16 分网格；[pos, 音名, 时值(16分), 重音?]）
   ============================================================ */
function compileMelody(rows){
  var out = [];
  for(var b = 0; b < 8; b++){
    var row = new Array(16);
    var evs = rows[b] || [];
    for(var i = 0; i < evs.length; i++){
      var e = evs[i];
      row[e[0]] = { midi: n2m(e[1]), dur: e[2] == null ? 2 : e[2], accent: !!e[3] };
    }
    out.push(row);
  }
  return out;
}

/* ---- 以下旋律改编自 v7 版的 4 套主题 + 两个专用变奏（同项目历史版本，非外部曲目）---- */

/* M1 星轨电光（v7 nhato）：Drop 1 主旋律，切分跃动 + 16 分呼吸留白。 */
var M1 = compileMelody([
  [[0,"C#5",3,1],[3,"E5",3],[6,"F#5",2],[8,"G#5",2,1],[10,"A5",3],[13,"E5",3]],
  [[0,"F#5",4,1],[4,"E5",2],[6,"C#5",2],[8,"A4",3,1],[11,"E5",3],[14,"F#5",2]],
  [[0,"E5",3,1],[3,"B4",3],[6,"C#5",2],[8,"E5",3,1],[11,"A5",3],[14,"G#5",2]],
  [[0,"F#5",3],[3,"E5",3],[6,"B4",4,1],[10,"E5",2],[12,"G#5",2],[14,"B5",2]],
  [[0,"A5",3,1],[3,"F#5",2],[5,"A5",3,1],[8,"C#6",4,1],[12,"B5",2],[14,"A5",2]],
  [[0,"G#5",3,1],[3,"B5",3],[6,"E5",4],[10,"F#5",2],[12,"G#5",2],[14,"B5",2]],
  [[0,"C#6",3,1],[3,"B5",2],[5,"G#5",3],[8,"E5",3,1],[11,"G#5",3],[14,"B5",2]],
  [[0,"A5",5,1],[6,"F#5",2],[8,"E5",2],[10,"F#5",2],[12,"G#5",2],[14,"A5",2]]
]);

/* M1b 异界脉冲（v7 cyber）：Drop 2 前半的 Tech-Trance 主旋律，带 E# 导音拉扯。 */
var M1B = compileMelody([
  [[0,"F#5",2,1],[3,"C#5",2],[6,"A5",2,1],[8,"G#5",2],[10,"F#5",2],[12,"E5",2],[14,"C#5",2]],
  [[0,"D5",2],[2,"F#5",2,1],[4,"A5",2],[6,"E5",4],[10,"F#5",2],[12,"A5",2],[14,"C#6",2,1]],
  [[0,"B5",2],[2,"A5",2],[4,"E5",2],[6,"C#5",4],[10,"E5",2],[12,"A5",2],[14,"G#5",2]],
  [[0,"B5",3,1],[3,"G#5",3],[6,"E5",2],[8,"F#5",2],[10,"G#5",2],[12,"B5",2],[14,"C#6",2]],
  [[0,"D6",3,1],[3,"C#6",3],[6,"A5",2],[8,"F#5",3],[11,"A5",3],[14,"C#6",2]],
  [[0,"B5",3,1],[3,"G#5",3],[6,"E5",2],[8,"G#5",3],[11,"B5",3],[14,"D6",2]],
  [[0,"C#6",2,1],[2,"B5",2],[4,"G#5",2],[6,"E#5",4,1],[10,"G#5",2],[12,"B5",2],[14,"C#6",2]],
  [[0,"F#5",5,1],[6,"E5",2],[8,"C#5",2],[10,"E5",2],[12,"F#5",2],[14,"G#5",2]]
]);

/* M1c 升华（v7 LEAD_CLIMAX_LIFT）：Drop 2 后半的高音区爆发变奏。 */
var M1C = compileMelody([
  [[0,"F#5",3,1],[3,"A5",3],[6,"C#6",2],[8,"E6",4,1],[12,"C#6",2],[14,"B5",2]],
  [[0,"A5",4,1],[4,"F#5",2],[6,"E5",2],[8,"F#5",3,1],[11,"A5",3],[14,"C#6",2]],
  [[0,"B5",3,1],[3,"A5",3],[6,"E5",2],[8,"A5",3,1],[11,"C#6",3],[14,"E6",2]],
  [[0,"G#5",4,1],[4,"B5",2],[6,"E6",4,1],[10,"B5",2],[12,"G#5",2],[14,"E5",2]],
  [[0,"F#5",2,1],[2,"A5",2],[4,"C#6",2],[6,"D6",4,1],[10,"C#6",2],[12,"A5",2],[14,"F#5",2]],
  [[0,"G#5",3,1],[3,"B5",3],[6,"E6",4,1],[10,"D6",2],[12,"B5",2],[14,"G#5",2]],
  [[0,"C#6",3,1],[3,"E6",3],[6,"G#5",2],[8,"B5",3,1],[11,"C#6",3],[14,"E6",2]],
  [[0,"F#6",6,1],[6,"E6",2],[8,"C#6",4],[12,"A5",2],[14,"B5",2]]
]);

/* M2 回声（Qwen 3.8 Omni Flash）：FM 钟琴对位旋律，恒不占强拍，与主旋律错位。 */
var M2 = compileMelody([
  [[5,"E5",1],[6,"F#5",2],[9,"G#5",1],[10,"E5",1],[11,"C#5",1],[15,"A4",1]],
  [[6,"D5",1],[7,"F#5",1],[9,"E5",1],[11,"C#5",1],[13,"E5",1],[15,"D5",1]],
  [[5,"E5",1],[6,"C#5",2],[9,"B4",1],[13,"A5",1],[14,"C#5",1],[15,"E5",1]],
  [[5,"C#5",1],[6,"G#4",1],[7,"B4",1],[10,"E5",1],[11,"C#5",1],[15,"G#5",1]],
  [[1,"C#5",1],[3,"E5",1],[5,"F#5",1],[6,"E5",1],[7,"C#5",1],[9,"G#5",1],[11,"C#6",1]],
  [[1,"A4",1],[3,"C#5",1],[5,"D5",1],[6,"C#6",1],[7,"A4",1],[9,"F#5",1],[11,"D5",1]],
  [[1,"C#5",1],[6,"D5",1],[7,"C#5",1],[9,"A4",1],[11,"A4",1],[13,"C#5",1],[15,"D5",1]],
  [[5,"C#5",1],[6,"B4",1],[7,"C#5",1],[9,"F#5",1],[10,"C#5",1],[11,"B4",1],[15,"G#4",1]]
]);

/* M3 苍穹残响 · Breakdown（v7 LEAD_BREAK）：Break 钢琴主题 / Intro 钟琴前兆 / Outro 钢琴。 */
var M3 = compileMelody([
  [[0,"A5",6],[6,"F#5",6],[12,"E5",4]],
  [[0,"G#5",6],[6,"B5",6],[12,"E5",4]],
  [[0,"C#6",6],[6,"B5",4],[10,"A5",6]],
  [[0,"E5",6],[6,"A5",6],[12,"B5",4]],
  [[0,"C#6",6],[6,"A5",6],[12,"F#5",4]],
  [[0,"G#5",6],[6,"B5",6],[12,"E5",4]],
  [[0,"F#5",6],[6,"A5",6],[12,"C#6",4]],
  [[0,"B5",8],[8,"G#5",4],[12,"E#5",4]]
]);

/* M3T 苍穹残响（v7 taishi）：Outro 钟琴的宏大长线条。 */
var M3T = compileMelody([
  [[0,"A5",6,1],[6,"G#5",2],[8,"F#5",4],[12,"E5",2],[14,"C#5",2]],
  [[0,"E5",6,1],[6,"F#5",2],[8,"A5",4,1],[12,"B5",2],[14,"C#6",2]],
  [[0,"B5",6,1],[6,"A5",2],[8,"E5",4],[12,"F#5",2],[14,"E5",2]],
  [[0,"B4",4],[4,"E5",4],[8,"G#5",4,1],[12,"F#5",2],[14,"E5",2]],
  [[0,"F#5",4,1],[4,"A5",4],[8,"C#6",6,1],[14,"B5",2]],
  [[0,"G#5",6,1],[6,"E5",2],[8,"F#5",4],[12,"G#5",2],[14,"B5",2]],
  [[0,"C#6",4,1],[4,"B5",4],[8,"G#5",4],[12,"E5",2],[14,"G#5",2]],
  [[0,"F#5",7,1],[8,"C#5",2],[10,"E5",2],[12,"F#5",2],[14,"G#5",2]]
]);

/* M7 黎明跃迁（v7 otographic）：Verse 主歌的附点推进旋律，钟琴 + Chip 叠层。 */
var M7 = compileMelody([
  [[0,"F#5",2,1],[2,"A5",2],[4,"C#6",4,1],[8,"B5",2],[10,"A5",2],[12,"G#5",2],[14,"E5",2]],
  [[0,"F#5",3,1],[3,"A5",3],[6,"E5",4],[10,"D5",2],[12,"E5",2],[14,"F#5",2]],
  [[0,"A5",3,1],[3,"E5",3],[6,"C#5",2],[8,"E5",2],[10,"A5",3,1],[13,"B5",3]],
  [[0,"G#5",5,1],[6,"E5",2],[8,"F#5",2],[10,"G#5",3],[13,"B5",3]],
  [[0,"A5",2,1],[2,"C#6",2],[4,"D6",4,1],[8,"C#6",2],[10,"A5",2],[12,"F#5",2],[14,"A5",2]],
  [[0,"B5",3,1],[3,"G#5",3],[6,"E5",4],[10,"G#5",2],[12,"B5",2],[14,"E6",2,1]],
  [[0,"C#6",3,1],[3,"B5",3],[6,"G#5",2],[8,"E5",3],[11,"G#5",3],[14,"B5",2]],
  [[0,"A5",6,1],[6,"G#5",2],[8,"F#5",4],[12,"G#5",2],[14,"A5",2]]
]);

/* M6 低音对位：中低音区（48–62 / C3–D4）长线条，填补 Drop 里 45–64 的空档。 */
var M6 = compileMelody([
  [[0,"F#3",8],[8,"A3",8]],
  [[0,"A3",6],[6,"F#3",10]],
  [[0,"E3",8],[8,"A3",8]],
  [[0,"B3",8],[8,"G#3",8]],
  [[0,"A3",8],[8,"D4",8]],
  [[0,"B3",6],[6,"F#3",10]],
  [[0,"C#4",8],[8,"G#3",8]],
  [[0,"F#3",12],[12,"A3",4]]
]);

/* M8 圣咏：Drop 2 合唱/弦乐长音对位（全和弦音，12 step 长音）。 */
var M8 = compileMelody([
  [[0,"A5",12]], [[0,"F#5",12]], [[0,"E5",12]], [[0,"B5",12]],
  [[0,"C#6",12]], [[0,"A5",12]], [[0,"F#5",12]], [[0,"G#5",12]]
]);

/* M3END 终止：Outro 159–160 小节的钢琴收束（C#7sus4 → F#m9，强拍全部和弦音）。 */
var M3END = compileMelody([
  [],
  [],
  [],
  [],
  [],
  [],
  [[0,"C#6",3,1],[3,"B5",1],[4,"F#5",4,1],[8,"G#5",4,1],[12,"C#6",4,1]],
  [[0,"G#5",4,1],[4,"G#5",2,1],[6,"F#5",2],[8,"E5",4,1],[12,"C#5",2,1],[14,"F#5",2,1]]
]);

/* M1END / M1CEND：Drop 1 / Drop 2 最后一个小节的终止句。
   用户反馈：原旋律在长音之后还有弱起音符，不像“结束”，因此单独做终止变体：
   - Drop 1 收到 A（F#m9 的三度）→ 进入 Break 的 Dmaj9 前留一个开放终止；
   - Drop 2 收到 C#（F#m9 的五度）→ 进入 Outro 后再由 M3END 落到 F#。
   A/C# 到达后不再加任何音符，只把该音延长到小节末。 */
var M1END = compileMelody([
  [], [], [], [], [], [], [],
  [[0,"A5",16,1]]
]);
var M1CEND = compileMelody([
  [], [], [], [], [], [], [],
  [[0,"F#6",6,1],[6,"E6",2],[8,"C#6",8,1]]
]);

var MELODIES = { M1: M1, M1b: M1B, M1c: M1C, M1END: M1END, M1CEND: M1CEND,
                 M2: M2, M3: M3, M3END: M3END, M3T: M3T, M6: M6, M7: M7, M8: M8 };

/* 16 分 Pluck 琶音的序列（相对和弦 arp 数组下标） */
var ARP_SEQ = [0,1,2,3, 4,5,6,7, 6,5,4,3, 2,1,0,1];
var ARP_SEQ_OCT = [0,2,4,6, 1,3,5,7, 4,6,0,2, 5,7,1,3];

/* Stab 节奏遮罩（每小节 16 个 16 分格） */
var STAB_SOFT = [0,0,1,0, 0,0,1,0, 0,0,1,0, 0,0,1,1];
var STAB_DROP = [0,1,0,1, 0,1,0,1, 0,1,0,1, 0,1,1,1];
var STAB_DENSE = [1,0,1,0, 1,0,1,0, 1,0,1,0, 1,0,1,1];

/* ============================================================
   4. 段落编排（每个乐句 8 小节；phrases 数组决定逐 8 小节的层次递进）
   ============================================================ */

/* 默认鼓组：只在 config 里写差异 */
var DRUMS_BASE = {
  kick: "none", kickAmp: 0.78, kickCut: 20000,
  hat: "off", hatAmp: 0.14, open: false,
  clap: false, clapAmp: 0.5, snare: false, snareAmp: 0.30,
  ride: false, shaker: false,
  snareRoll: 0,          // 0 无 / 1 八分 / 2 十六分 / 3 加速
  crash: false, fill: false
};
function D(o){ var d = {}, k; for(k in DRUMS_BASE) d[k] = DRUMS_BASE[k]; if(o) for(k in o) d[k] = o[k]; return d; }

function ph(cfg){
  var out = {
    bank: cfg.bank || BANK_A,
    trim: cfg.trim == null ? 1 : cfg.trim,
    decor: cfg.decor == null ? 2 : cfg.decor,
    pad: cfg.pad || null,
    drums: cfg.drums || D(),
    bass: cfg.bass || null,
    sub: cfg.sub || null,
    stab: cfg.stab || null,
    arp: cfg.arp || null,
    lead: cfg.lead || null,
    counter: cfg.counter || null,
    descant: cfg.descant || null,
    piano: cfg.piano || null,
    strings: cfg.strings || null,
    choir: cfg.choir || null,
    chip: cfg.chip || null,
    midBass: cfg.midBass || null,
    crescendo: cfg.crescendo || null,
    lowCounter: cfg.lowCounter || null,
    pedal: cfg.pedal || null,
    barPatches: cfg.barPatches || null
  };
  return out;
}
/* 把 barPatches 合并进某个小节的配置（两层递归 + 从 0 到当前小节累加）
   Gemini 评审指出的真实问题：原实现只应用“当前小节补丁”，不继承前面小节的状态，
   会导致 Intro 第 6 小节刚进来的 bass/sub/piano 突然消失，Build 2 最后两小节
   piano/strings 音量突然回弹。改为逐小节累加，补丁只需写“变化量”。 */
function mergeCfgPatch(base, patch){
  var out = {}, k, kk;
  for(k in base) out[k] = base[k];
  for(k in patch){
    var pv = patch[k];
    if(pv && typeof pv === "object" && !Array.isArray(pv) &&
       out[k] && typeof out[k] === "object" && !Array.isArray(out[k])){
      var m = {};
      for(kk in out[k]) m[kk] = out[k][kk];
      for(kk in pv) m[kk] = pv[kk];
      out[k] = m;
    } else {
      out[k] = pv;
    }
  }
  return out;
}
function cfgForBar(phraseCfg, barInPhrase){
  if(!phraseCfg.barPatches) return phraseCfg;
  var out = {}, k;
  for(k in phraseCfg) out[k] = phraseCfg[k];
  for(var b = 0; b <= barInPhrase; b++){
    var p = phraseCfg.barPatches[b];
    if(p) out = mergeCfgPatch(out, p);
  }
  return out;
}

var SECTION_SPECS = [
  /* ---------- Intro（16 小节）：Kick/Hat 由闷到亮 → 暗 Pad 渗入 → Sub/Arp 浮现 → 无缝进 Verse ---------- */
  {
    id: "intro", cn: "前奏", from: 0, bars: 16,
    phrases: [
      ph({
        /* P1 1–8：Kick/Hat 逐小节推近；第 5 小节极暗 Pad 渗入；第 7 小节轻带 open hat/clap；
           第 8 小节平稳切成 8 分律动，不做重 fill。 */
        bank: BANK_INTRO, decor: 1,
        pad: null, drums: D({}), bass: null, sub: null, arp: null, piano: null, lead: null,
        barPatches: {
          0: { drums: D({ kick: "four", kickAmp: 0.48, kickCut: 720, hat: "offbeat", hatAmp: 0.032 }) },
          1: { drums: D({ kick: "four", kickAmp: 0.52, kickCut: 900, hat: "offbeat", hatAmp: 0.046 }) },
          2: { drums: D({ kick: "four", kickAmp: 0.55, kickCut: 1100, hat: "offbeat", hatAmp: 0.060 }) },
          3: { drums: D({ kick: "four", kickAmp: 0.58, kickCut: 1300, hat: "offbeat", hatAmp: 0.074 }) },
          4: { pad: { amp: 0.115, cut: 680,  gate: 0.12, attack: 0.70, release: 0.18 } },
          5: { pad: { amp: 0.125, cut: 950,  gate: 0.14, attack: 0.06, release: 0.16 } },
          6: { pad: { amp: 0.130, cut: 1220, gate: 0.16 }, drums: D({ kick: "four", kickAmp: 0.60, kickCut: 1400, hat: "offbeat", hatAmp: 0.080 }) },
          7: { pad: { amp: 0.135, cut: 1480, gate: 0.18 }, drums: D({ kick: "four", kickAmp: 0.62, kickCut: 1500, hat: "8", hatAmp: 0.085 }) }
        }
      }),
      ph({
        /* P2 9–16：延续 8 分律动 + Sub → 13 小节 Bass 与暗滤波 Arp 浮现 →
           末小节 pad 刚好停在 2400/0.28，与 Verse P1 完全对齐。 */
        bank: BANK_INTRO, decor: 1,
        pad: { amp: 0.135, cut: 1650, gate: 0.20, attack: 0.06, release: 0.16 },
        drums: D({ kick: "four", kickAmp: 0.63, kickCut: 1550, hat: "8", hatAmp: 0.09, open: true, clap: true, clapAmp: 0.22 }),
        bass: null, sub: { amp: 0.06 }, arp: null, piano: null, lead: null,
        barPatches: {
          0: { pad: { cut: 1650, gate: 0.20 } },
          1: { pad: { cut: 1800, gate: 0.21 }, drums: D({ kick: "four", kickAmp: 0.64, kickCut: 1650, hat: "8", hatAmp: 0.10, open: true, clap: true, clapAmp: 0.25 }) },
          2: { pad: { cut: 1920, gate: 0.22 }, drums: D({ kick: "four", kickAmp: 0.65, kickCut: 1750, hat: "8", hatAmp: 0.11, open: true, clap: true, clapAmp: 0.28, shaker: true, snare: true, snareAmp: 0.12 }) },
          3: { pad: { cut: 2040, gate: 0.23 }, sub: { amp: 0.075 } },
          4: { pad: { cut: 2140, gate: 0.24 }, bass: { mode: "off", amp: 0.15, cut: 1000 }, arp: { amp: 0.032, pat: "oct", oct: 12, cut: 1600 }, drums: D({ kick: "four", kickAmp: 0.66, kickCut: 1850, hat: "8", hatAmp: 0.12, open: true, clap: true, clapAmp: 0.31, shaker: true, snare: true, snareAmp: 0.12 }) },
          5: { pad: { cut: 2240, gate: 0.25 }, bass: { mode: "off", amp: 0.18, cut: 1300 }, arp: { amp: 0.038, pat: "oct", oct: 12, cut: 2200 }, drums: D({ kick: "four", kickAmp: 0.67, kickCut: 1900, hat: "offbeat", hatAmp: 0.125, open: true, clap: true, clapAmp: 0.32, shaker: true, snare: true, snareAmp: 0.13 }) },
          6: { pad: { cut: 2320, gate: 0.26 }, bass: { mode: "off", amp: 0.21, cut: 1600 }, arp: { amp: 0.044, pat: "oct", oct: 12, cut: 3000 }, drums: D({ kick: "four", kickAmp: 0.67, kickCut: 1950, hat: "8", hatAmp: 0.13, open: true, clap: true, clapAmp: 0.34, shaker: true, snare: true, snareAmp: 0.14 }) },
          7: { pad: { cut: 2400, gate: 0.28 }, bass: { mode: "off", amp: 0.23, cut: 1900 }, arp: { amp: 0.050, pat: "oct", oct: 12, cut: 4000 }, sub: { amp: 0.095 }, drums: D({ kick: "four", kickAmp: 0.68, kickCut: 2000, hat: "8", hatAmp: 0.14, open: true, clap: true, clapAmp: 0.38, shaker: true, snareRoll: 1 }) }
        }
      })
    ]
  },
  /* ---------- Verse（16 小节）：钟琴 + Chiptune 主歌 ---------- */
  {
    id: "verse", cn: "主歌", from: 16, bars: 16,
    phrases: [
      ph({
        bank: BANK_A, decor: 2,
        pad: { amp: 0.13, cut: 2400, gate: 0.28 },
        drums: D({ kick: "four", kickAmp: 0.68, hat: "8", hatAmp: 0.15, open: true, clap: true, clapAmp: 0.40 }),
        bass: { mode: "off", amp: 0.24, cut: 2000 },
        sub: { amp: 0.10 },
        stab: { amp: 0.055, mask: "soft" },
        arp: { amp: 0.052, pat: "up", oct: 12 },
        piano: { mode: "arp", amp: 0.065 },
        lead: { table: "M7", voice: "bell", oct: 0, amp: 0.105 },
        chip: { table: "M7", amp: 0.032, oct: 12, fromBar: 4 }
      }),
      ph({
        bank: BANK_A, decor: 2,
        pad: { amp: 0.13, cut: 2800, gate: 0.30 },
        drums: D({ kick: "four", kickAmp: 0.70, hat: "16", hatAmp: 0.13, open: true, clap: true, clapAmp: 0.42, shaker: true }),
        bass: { mode: "off", amp: 0.25, cut: 2200 },
        sub: { amp: 0.10 },
        stab: { amp: 0.06, mask: "soft" },
        arp: { amp: 0.055, pat: "up", oct: 12 },
        piano: { mode: "arp", amp: 0.07 },
        lead: { table: "M7", voice: "bell", oct: 0, amp: 0.11 },
        midBass: { amp: 0.028, mode: "16th" },
        chip: { table: "M7", amp: 0.040, oct: 12 }
      })
    ]
  },
  /* ---------- Verse B（16 小节）：BANK_B + 碎拍鼓组 + 钢琴主题，打破 4/4 单调 ---------- */
  {
    id: "verseB", cn: "主歌 B", from: 32, bars: 16,
    phrases: [
      ph({
        /* P1：sync kick 0/6/10 + half-time snare + rim，钢琴 M3 主题，M2 钟琴对位 */
        bank: BANK_B, decor: 2,
        pad: { amp: 0.13, cut: 2400, gate: 0.30 },
        drums: D({ kick: "four", kickAmp: 0.68, kickCut: 1500, hat: "16", hatAmp: 0.12, open: true, shaker: true, clap: true, clapAmp: 0.30, snare: true, snareAmp: 0.16 }),
        bass: { mode: "off", amp: 0.18, cut: 1300 },
        sub: { amp: 0.09 },
        stab: { amp: 0.05, mask: "soft" },
        arp: { amp: 0.05, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.16 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.045, fromBar: 2 },
        midBass: { amp: 0.026, mode: "16th", fromBar: 4 }
      }),
      ph({
        /* P2：钢琴 M3 加厚，M2/M6 进入，碎拍鼓组继续 */
        bank: BANK_B, decor: 2,
        pad: { amp: 0.14, cut: 2900, gate: 0.34 },
        drums: D({ kick: "four", kickAmp: 0.70, kickCut: 1550, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.34, snare: true, snareAmp: 0.18 }),
        bass: { mode: "off", amp: 0.22, cut: 1400 },
        sub: { amp: 0.10 },
        stab: { amp: 0.06, mask: "soft" },
        arp: { amp: 0.055, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.18 },
        strings: { amp: 0.03 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.055 },
        midBass: { amp: 0.032, mode: "16th" }
      })
    ]
  },
  /* ---------- Build 1（8 小节）：紧凑高密度爬升，直接接 Drop 1 ---------- */
  {
    id: "build1", cn: "铺垫 1", from: 48, bars: 8,
    phrases: [
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.14, cut: 4600, gate: 0.85 },
        drums: D({ kick: "four", kickAmp: 0.68, kickCut: 1600, hat: "16", hatAmp: 0.12, open: true, shaker: true, clap: true, clapAmp: 0.32, snareRoll: 2 }),
        bass: { mode: "off", amp: 0.20, cut: 1800 },
        sub: { amp: 0.09 },
        stab: { amp: 0.07, mask: "soft" },
        arp: { amp: 0.055, pat: "up", oct: 12 },
        piano: { mode: "arp", amp: 0.06 },
        strings: { amp: 0.045 },
        crescendo: { bars: 8, strings: [0.25, 1.0] },
        lead: { table: "M1", voice: "wide", oct: 0, amp: 0.24, cut: 5200 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.055, fromBar: 2 },
        midBass: { amp: 0.028, mode: "16th" },
        barPatches: {
          1: { drums: D({ kick: "four", kickAmp: 0.70, kickCut: 1650, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.34, snareRoll: 2 }) },
          2: { drums: D({ kick: "four", kickAmp: 0.70, kickCut: 1700, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.36, snareRoll: 2 }) },
          3: { drums: D({ kick: "four", kickAmp: 0.72, kickCut: 1750, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.38, snareRoll: 3 }) },
          4: { pad: { cut: 5200, gate: 0.88 }, drums: D({ kick: "four", kickAmp: 0.72, kickCut: 1800, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.40, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.26, cut: 6000 } },
          5: { pad: { cut: 5800, gate: 0.92 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1850, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.42, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.28, cut: 6800 } },
          6: { pad: { cut: 6400, gate: 0.96 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1900, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.44, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.30, cut: 7600 } },
          7: { pad: { cut: 7200, gate: 1.0 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1950, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.46, snareRoll: 3, fill: true }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.30, cut: 8400 } }
        }
      })
    ]
  },
  /* ---------- Drop 1（32 小节）：逐 8 小节加层 ---------- */
  {
    id: "drop1", cn: "高潮 1", from: 56, bars: 32,
    phrases: [
      /* P1：M1 主旋律单线 + 基础全套律动 */
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.14, cut: 3400, gate: 0.80 },
        drums: D({ kick: "four", kickAmp: 0.86, hat: "16", hatAmp: 0.16, clap: true, clapAmp: 0.52, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.46, cut: 1800 },
        sub: { amp: 0.13 },
        stab: { amp: 0.085, mask: "drop" },
        arp: { amp: 0.058, pat: "oct", oct: 12 },
        piano: { mode: "arp", amp: 0.06 },
        lead: { table: "M1", voice: "saw", oct: 0, amp: 0.30, cut: 6200 }
      }),
      /* P2：加入 M2 钟琴对位（hocket） */
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.14, cut: 3800, gate: 0.85 },
        drums: D({ kick: "four", kickAmp: 0.87, hat: "16", hatAmp: 0.17, open: true, clap: true, clapAmp: 0.54, snare: true, snareAmp: 0.24, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.47, cut: 2000 },
        sub: { amp: 0.13 },
        stab: { amp: 0.09, mask: "drop" },
        arp: { amp: 0.06, pat: "oct", oct: 12 },
        piano: { mode: "arp", amp: 0.06 },
        lead: { table: "M1", voice: "saw", oct: 0, amp: 0.30, cut: 6600 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.105 },
        lowCounter: { table: "M6", amp: 0.045 },
        midBass: { amp: 0.037, mode: "16th" }
      }),
      /* P3：主音高八度加厚 + 钢琴织体加密 */
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.145, cut: 4200, gate: 0.88 },
        drums: D({ kick: "four", kickAmp: 0.88, hat: "16", hatAmp: 0.18, open: true, clap: true, clapAmp: 0.56, snare: true, snareAmp: 0.27, ride: true, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.48, cut: 2200 },
        sub: { amp: 0.135 },
        stab: { amp: 0.095, mask: "dense" },
        arp: { amp: 0.062, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.065, pattern: [0,3,6,10] },
        lead: { table: "M1", voice: "saw", oct: 0, amp: 0.31, cut: 7000, octave: true, harmony: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.11 },
        lowCounter: { table: "M6", amp: 0.050 },
        midBass: { amp: 0.040, mode: "16th" }
      }),
      /* P4：M2 升八度答句 + 单小节 Mid-Bass 预告，把能量托给 Break（M1c 保留给 Drop 2） */
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.15, cut: 4600, gate: 0.90 },
        drums: D({ kick: "four", kickAmp: 0.90, hat: "16", hatAmp: 0.19, open: true, clap: true, clapAmp: 0.58, snare: true, snareAmp: 0.28, ride: true, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.50, cut: 2400 },
        sub: { amp: 0.14 },
        stab: { amp: 0.10, mask: "dense" },
        arp: { amp: 0.066, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.070, pattern: [0,3,6,10] },
        lead: { table: "M1", voice: "saw", oct: 0, amp: 0.31, cut: 7400, octave: true, harmony: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.115 },
        lowCounter: { table: "M6", amp: 0.055 },
        descant: { table: "M8", voice: "choir", amp: 0.03, fromBar: 4 },
        midBass: { amp: 0.043, mode: "16th" },
        barPatches: {
          7: { midBass: null, descant: null, counter: null, lead: { table: "M1END", voice: "saw", oct: 0, amp: 0.30, cut: 7400, octave: true } }
        }
      })
    ]
  },
  /* ---------- Break（16 小节）：钢琴 + 弦乐 + 合唱，两乐句渐强 ---------- */
  {
    id: "break", cn: "间奏", from: 88, bars: 16,
    phrases: [
      ph({
        bank: BANK_C, decor: 1,
        pad: { amp: 0.15, cut: 1700, gate: 0.10, attack: 0.30 },
        drums: D({}),
        bass: { mode: "off", amp: 0.14, cut: 900 },
        sub: { amp: 0.050 },
        arp: { amp: 0.022, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.17 },
        strings: { amp: 0.085 },
        choir: { amp: 0.060 },
        crescendo: { bars: 16, strings: [0.55, 1.45], choir: [0.50, 1.40] },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.042, fromBar: 4 }
      }),
      ph({
        bank: BANK_C, decor: 2,
        pad: { amp: 0.15, cut: 2200, gate: 0.14, attack: 0.25 },
        drums: D({}),
        bass: { mode: "off", amp: 0.14, cut: 1000 },
        sub: { amp: 0.055 },
        arp: { amp: 0.025, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.18 },
        strings: { amp: 0.085 },
        choir: { amp: 0.060 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.050 },
        midBass: { amp: 0.025, mode: "16th" }
      })
    ]
  },
  /* ---------- Build 2（16 小节）：两段式大爬升（P1 前半铺开，P2 高密度收尾） ---------- */
  {
    id: "build2", cn: "铺垫 2", from: 104, bars: 16,
    phrases: [
      ph({
        bank: BANK_A, decor: 2,
        pad: { amp: 0.15, cut: 3200, gate: 0.65 },
        drums: D({ kick: "four", kickAmp: 0.60, kickCut: 1300, hat: "8", hatAmp: 0.09, open: true, clap: true, clapAmp: 0.24, snareRoll: 1 }),
        bass: { mode: "off", amp: 0.16, cut: 1400 },
        sub: { amp: 0.09 },
        stab: { amp: 0.035, mask: "soft" },
        arp: { amp: 0.045, pat: "up", oct: 12 },
        piano: { mode: "arp", amp: 0.06 },
        strings: { amp: 0.060 },
        choir: { amp: 0.050 },
        lead: { table: "M1", voice: "wide", oct: 0, amp: 0.12, cut: 2000, fromBar: 2, toBar: 8 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.040, fromBar: 4 },
        midBass: { amp: 0.026, mode: "16th", fromBar: 4 },
        barPatches: {
          2: { drums: D({ kick: "four", kickAmp: 0.62, kickCut: 1400, hat: "8", hatAmp: 0.09, open: true, clap: true, clapAmp: 0.26, snareRoll: 1 }) },
          3: { drums: D({ kick: "four", kickAmp: 0.63, kickCut: 1450, hat: "8", hatAmp: 0.10, open: true, clap: true, clapAmp: 0.27, snareRoll: 2 }) },
          4: { pad: { cut: 4200, gate: 0.76 }, drums: D({ kick: "four", kickAmp: 0.64, kickCut: 1500, hat: "16", hatAmp: 0.10, open: true, clap: true, clapAmp: 0.28, snareRoll: 2 }), bass: { mode: "off", amp: 0.20, cut: 1500 }, sub: { amp: 0.10 }, lead: { table: "M1", voice: "wide", oct: 0, amp: 0.16, fromBar: 4, toBar: 8, cut: 3500 } },
          5: { pad: { cut: 4800, gate: 0.82 }, drums: D({ kick: "four", kickAmp: 0.66, kickCut: 1550, hat: "16", hatAmp: 0.11, open: true, clap: true, clapAmp: 0.30, snareRoll: 2 }), bass: { mode: "off", amp: 0.22, cut: 1600 }, lead: { table: "M1", voice: "wide", oct: 0, amp: 0.18, fromBar: 4, toBar: 8, cut: 4200 } },
          6: { pad: { cut: 5000, gate: 0.85 }, drums: D({ kick: "four", kickAmp: 0.67, kickCut: 1600, hat: "16", hatAmp: 0.12, open: true, clap: true, clapAmp: 0.32, snareRoll: 3 }), bass: { mode: "off", amp: 0.24, cut: 1700 }, lead: { table: "M1", voice: "wide", oct: 0, amp: 0.20, fromBar: 4, toBar: 8, cut: 5000 } },
          7: { pad: { cut: 5200, gate: 0.88 }, drums: D({ kick: "four", kickAmp: 0.68, kickCut: 1600, hat: "16", hatAmp: 0.12, open: true, clap: true, clapAmp: 0.34, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.22, fromBar: 4, toBar: 8, cut: 5200 } }
        }
      }),
      ph({
        bank: BANK_A, decor: 3,
        pad: { amp: 0.16, cut: 5200, gate: 0.88 },
        drums: D({ kick: "four", kickAmp: 0.68, kickCut: 1550, hat: "16", hatAmp: 0.12, open: true, shaker: true, clap: true, clapAmp: 0.34, snareRoll: 3 }),
        bass: { mode: "off", amp: 0.26, cut: 1800 },
        sub: { amp: 0.12 },
        stab: { amp: 0.04, mask: "soft" },
        arp: { amp: 0.045, pat: "up", oct: 12 },
        piano: { mode: "arp", amp: 0.07 },
        strings: { amp: 0.078 },
        choir: { amp: 0.062 },
        lead: { table: "M1", voice: "wide", oct: 0, amp: 0.24, cut: 5200 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.045, fromBar: 2 },
        midBass: { amp: 0.031, mode: "16th" },
        barPatches: {
          1: { drums: D({ kick: "four", kickAmp: 0.70, kickCut: 1600, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.36, snareRoll: 3 }) },
          2: { drums: D({ kick: "four", kickAmp: 0.72, kickCut: 1650, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.38, snareRoll: 3 }) },
          3: { drums: D({ kick: "four", kickAmp: 0.72, kickCut: 1700, hat: "16", hatAmp: 0.13, open: true, shaker: true, clap: true, clapAmp: 0.40, snareRoll: 3 }) },
          4: { pad: { cut: 5800, gate: 0.92 }, drums: D({ kick: "four", kickAmp: 0.72, kickCut: 1750, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.42, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.26, cut: 6000 } },
          5: { pad: { cut: 6400, gate: 0.96 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1800, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.44, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.28, cut: 7000 } },
          6: { pad: { cut: 7000, gate: 1.0 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1850, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.46, snareRoll: 3 }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.30, cut: 7800 } },
          7: { pad: { cut: 7600, gate: 1.0 }, drums: D({ kick: "four", kickAmp: 0.74, kickCut: 1900, hat: "16", hatAmp: 0.14, open: true, shaker: true, clap: true, clapAmp: 0.46, snareRoll: 3, fill: true }), lead: { table: "M1", voice: "wide", oct: 0, amp: 0.30, cut: 8600 } }
        }
      })
    ]
  },
  /* ---------- Drop 2 / Climax（32 小节）：全轨叠加，多旋律重叠 ---------- */
  {
    id: "drop2", cn: "高潮 2 · 终局", from: 120, bars: 32,
    phrases: [
      /* P1 全栈回归：M1 + M2 + 和弦织体 + Chip（M2 低八度）+ Mid-Bass；M8 暂不进入 */
      ph({
        bank: BANK_A3, decor: 4,
        pad: { amp: 0.155, cut: 4800, gate: 0.92 },
        drums: D({ kick: "four", kickAmp: 0.90, hat: "16", hatAmp: 0.19, open: true, clap: true, clapAmp: 0.60, snare: true, snareAmp: 0.30, ride: false, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.50, cut: 2400 },
        sub: { amp: 0.145 },
        stab: { amp: 0.10, mask: "dense" },
        arp: { amp: 0.07, pat: "oct", oct: 12 },
        piano: { mode: "arp", amp: 0.075 },
        strings: { amp: 0.040 },
        choir: { amp: 0.07 },
        lead: { table: "M1b", voice: "saw", oct: 0, amp: 0.32, cut: 7600, octave: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.115 },
        lowCounter: { table: "M6", amp: 0.050 },
        chip: { table: "M2", amp: 0.04, oct: -12 },
        midBass: { amp: 0.043, mode: "16th" }
      }),
      /* P2 圣咏进场：+ M8 合唱长音（唯一新增元素） */
      ph({
        bank: BANK_A3, decor: 4,
        pad: { amp: 0.16, cut: 5200, gate: 0.95 },
        drums: D({ kick: "four", kickAmp: 0.91, hat: "16", hatAmp: 0.20, open: true, clap: true, clapAmp: 0.62, snare: true, snareAmp: 0.31, ride: false, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.51, cut: 2600 },
        sub: { amp: 0.15 },
        stab: { amp: 0.105, mask: "dense" },
        arp: { amp: 0.072, pat: "oct", oct: 12 },
        piano: { mode: "arp", amp: 0.08 },
        strings: { amp: 0.045 },
        choir: { amp: 0.08 },
        lead: { table: "M1b", voice: "saw", oct: 0, amp: 0.33, cut: 8000, octave: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.115 },
        lowCounter: { table: "M6", amp: 0.055 },
        pedal: { midi: 85, amp: 0.026, pattern: [2,6,10,14] },
        descant: { table: "M8", voice: "choir", amp: 0.055 },
        chip: { table: "M2", amp: 0.04, oct: -12 },
        midBass: { amp: 0.046, mode: "16th" }
      }),
      /* P3 升华：CH_A' + M1c 登场 + M2 双音色（钟琴 + 方波）+ M8 */
      ph({
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.165, cut: 5600, gate: 0.96 },
        drums: D({ kick: "four", kickAmp: 0.92, hat: "16", hatAmp: 0.20, open: true, clap: true, clapAmp: 0.63, snare: true, snareAmp: 0.32, ride: true, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.52, cut: 2800 },
        sub: { amp: 0.15 },
        stab: { amp: 0.11, mask: "dense" },
        arp: { amp: 0.074, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.070, pattern: [0,3,6,10] },
        strings: { amp: 0.050 },
        choir: { amp: 0.085 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.335, cut: 8200, octave: true, harmony: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.12, dual: true, chipOct: -12 },
        lowCounter: { table: "M6", amp: 0.060 },
        pedal: { midi: 85, amp: 0.030, pattern: [2,6,10,14] },
        descant: { table: "M8", voice: "choir", amp: 0.06 },
        midBass: { amp: 0.050, mode: "16th" }
      }),
      /* P4 终点：M8 加三度下方第二声部，只合不堆；最后一小节收束 */
      ph({
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.17, cut: 6000, gate: 0.98 },
        drums: D({ kick: "four", kickAmp: 0.92, hat: "16", hatAmp: 0.21, open: true, clap: true, clapAmp: 0.64, snare: true, snareAmp: 0.33, ride: true, shaker: true, crash: true, fill: true }),
        bass: { mode: "off", amp: 0.52, cut: 3000 },
        sub: { amp: 0.155 },
        stab: { amp: 0.115, mask: "dense" },
        arp: { amp: 0.076, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.075, pattern: [0,3,6,10] },
        strings: { amp: 0.052 },
        choir: { amp: 0.09 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.345, cut: 8600, octave: true, harmony: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.125 },
        lowCounter: { table: "M6", amp: 0.060 },
        pedal: { midi: 85, amp: 0.030, pattern: [2,6,10,14] },
        descant: { table: "M8", voice: "choir", amp: 0.065, third: true },
        chip: { table: "M2", amp: 0.035, oct: -12 },
        midBass: { amp: 0.050, mode: "16th" },
        barPatches: {
          7: { drums: D({ kick: "none", hat: "16", hatAmp: 0.06, snareRoll: 3, fill: true }), bass: null, sub: null, lead: { table: "M1CEND", voice: "wide", oct: 0, amp: 0.30, cut: 8600 }, counter: null, descant: { table: "M8", voice: "choir", amp: 0.05, third: true }, chip: null, midBass: null }
        }
      })
    ]
  },
  /* ---------- Climax（32 小节）：全曲最高峰，M1c + M8 + M2 总融合；前 8 小节 half-time 假撤退 ---------- */
  {
    id: "climax", cn: "终极高潮", from: 152, bars: 32,
    phrases: [
      ph({
        /* P1 1–8：half-time 假撤退，底层心跳 + M1c 预告 + M8 长音，给后面 24 小节留爆发空间 */
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.16, cut: 3600, gate: 0.55 },
        drums: D({ kick: "four", kickAmp: 0.82, kickCut: 1800, hat: "16", hatAmp: 0.12, open: true, shaker: true, clap: true, clapAmp: 0.34, snare: true, snareAmp: 0.18, ride: "off" }),
        bass: { mode: "off", amp: 0.35, cut: 1800 },
        sub: { amp: 0.12 },
        stab: { amp: 0.08, mask: "dense" },
        arp: { amp: 0.06, pat: "up", oct: 12 },
        piano: { mode: "chords", amp: 0.08 },
        strings: { amp: 0.08 },
        choir: { amp: 0.05 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.14, cut: 3000, fromBar: 4 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.06, fromBar: 4 },
        lowCounter: { table: "M6", voice: "low", amp: 0.045, fromBar: 2 },
        midBass: { amp: 0.04, mode: "16th" },
        pedal: { amp: 0.012, fromBar: 4 }
      }),
      ph({
        /* P2：全速释放，M1c + M2 + M8；ride 反拍 */
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.16, cut: 5200, gate: 0.85 },
        drums: D({ kick: "four", kickAmp: 0.90, kickCut: 2200, hat: "16", hatAmp: 0.18, open: true, clap: true, clapAmp: 0.55, snare: true, snareAmp: 0.28, ghost: true, shaker: true, ride: "off" }),
        bass: { mode: "off", amp: 0.48, cut: 2600 },
        sub: { amp: 0.15 },
        stab: { amp: 0.10, mask: "dense" },
        arp: { amp: 0.07, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.10 },
        strings: { amp: 0.10 },
        choir: { amp: 0.06 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.28, cut: 6000, harmony: true, octave: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.07 },
        descant: { table: "M8", voice: "choir", amp: 0.05, fromBar: 4 },
        lowCounter: { table: "M6", voice: "low", amp: 0.05 },
        midBass: { amp: 0.045, mode: "16th" },
        pedal: { amp: 0.014 }
      }),
      ph({
        /* P3：ride 改 8 分双打，M8 全程 */
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.16, cut: 5800, gate: 0.92 },
        drums: D({ kick: "four", kickAmp: 0.92, kickCut: 2300, hat: "16", hatAmp: 0.19, open: true, clap: true, clapAmp: 0.58, snare: true, snareAmp: 0.30, ghost: true, shaker: true, ride: "8" }),
        bass: { mode: "off", amp: 0.50, cut: 2800 },
        sub: { amp: 0.155 },
        stab: { amp: 0.105, mask: "dense" },
        arp: { amp: 0.072, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.11 },
        strings: { amp: 0.11 },
        choir: { amp: 0.07 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.30, cut: 6800, harmony: true, octave: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.075 },
        descant: { table: "M8", voice: "choir", amp: 0.06 },
        lowCounter: { table: "M6", voice: "low", amp: 0.052 },
        midBass: { amp: 0.047, mode: "16th" },
        pedal: { amp: 0.015 }
      }),
      ph({
        /* P4：终局全开，最后小节 fill 后直接落 Outro */
        bank: BANK_A2, decor: 4,
        pad: { amp: 0.165, cut: 6400, gate: 0.96 },
        drums: D({ kick: "four", kickAmp: 0.92, kickCut: 2400, hat: "16", hatAmp: 0.19, open: true, clap: true, clapAmp: 0.60, snare: true, snareAmp: 0.30, ghost: true, shaker: true, ride: "8" }),
        bass: { mode: "off", amp: 0.50, cut: 3000 },
        sub: { amp: 0.16 },
        stab: { amp: 0.105, mask: "dense" },
        arp: { amp: 0.072, pat: "oct", oct: 12 },
        piano: { mode: "chords", amp: 0.11 },
        strings: { amp: 0.12 },
        choir: { amp: 0.08 },
        lead: { table: "M1c", voice: "wide", oct: 0, amp: 0.30, cut: 7200, harmony: true, octave: true },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.075 },
        descant: { table: "M8", voice: "choir", amp: 0.07 },
        lowCounter: { table: "M6", voice: "low", amp: 0.052 },
        midBass: { amp: 0.047, mode: "16th" },
        pedal: { amp: 0.015 },
        barPatches: {
          7: { drums: D({ kick: "four", kickAmp: 0.92, kickCut: 2400, hat: "16", hatAmp: 0.19, open: true, clap: true, clapAmp: 0.60, snare: true, snareAmp: 0.30, ghost: true, shaker: true, ride: "8", fill: true }) }
        }
      })
    ]
  },
  /* ---------- Outro（16 小节）：钢琴/钟琴再现 → M2/M8 融合 → F#m9 终止 ---------- */
  {
    id: "outro", cn: "尾奏", from: 184, bars: 16,
    phrases: [
      ph({
        bank: BANK_OUTRO, decor: 1,
        pad: { amp: 0.14, cut: 2600, gate: 0.12, attack: 0.25 },
        drums: D({ kick: "four", kickAmp: 0.50, kickCut: 3000, hat: "8", hatAmp: 0.06, open: true }),
        bass: { mode: "off", amp: 0.09, cut: 1000 },
        sub: { amp: 0.045 },
        arp: { amp: 0.022, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.15 },
        strings: { amp: 0.048 },
        choir: { amp: 0.038 },
        lead: { table: "M3T", voice: "bell", oct: 0, amp: 0.055, fromBar: 2, toBar: 8 },
        barPatches: {
          4: { drums: D({ kick: "four", kickAmp: 0.42, kickCut: 1800, hat: "8", hatAmp: 0.05 }) },
          5: { drums: D({ kick: "four", kickAmp: 0.34, kickCut: 1000, hat: "8", hatAmp: 0.04 }) },
          6: { drums: D({ kick: "four", kickAmp: 0.28, kickCut: 900, hat: "8", hatAmp: 0.03 }), bass: null, sub: null, pad: { cut: 2000, amp: 0.15 }, arp: null, strings: { amp: 0.05 }, choir: { amp: 0.045 }, piano: { mode: "theme", table: "M3", amp: 0.15 } },
          7: { drums: D({ kick: "four", kickAmp: 0.24, kickCut: 800, hat: "8", hatAmp: 0.025 }), bass: null, sub: null, pad: { cut: 1800, amp: 0.15 }, arp: null, strings: { amp: 0.05 }, choir: { amp: 0.045 }, piano: null }
        }
      }),
      ph({
        bank: BANK_OUTRO, decor: 1,
        pad: { amp: 0.14, cut: 1700, gate: 0.10, attack: 0.25 },
        drums: D({ kick: "four", kickAmp: 0.30, kickCut: 900, hat: "8", hatAmp: 0.035 }),
        bass: { mode: "off", amp: 0.09, cut: 800 },
        sub: { amp: 0.040 },
        arp: { amp: 0.022, pat: "up", oct: 12 },
        piano: { mode: "theme", table: "M3", amp: 0.15 },
        strings: { amp: 0.055 },
        choir: { amp: 0.045 },
        lead: { table: "M3T", voice: "bell", oct: 0, amp: 0.05, fromBar: 0, toBar: 5 },
        counter: { table: "M2", voice: "bell", oct: 0, amp: 0.035 },
        midBass: { amp: 0.025, mode: "16th" },
        descant: { table: "M8", voice: "choir", amp: 0.025, fromBar: 4 },
        barPatches: {
          4: { drums: D({ kick: "four", kickAmp: 0.24, kickCut: 800, hat: "8", hatAmp: 0.03 }), bass: null, sub: null, pad: { cut: 1500, amp: 0.14 }, arp: null, strings: { amp: 0.06 }, choir: { amp: 0.05 }, descant: { table: "M8", voice: "choir", amp: 0.028 } },
          5: { drums: D({ kick: "four", kickAmp: 0.18, kickCut: 700, hat: "8", hatAmp: 0.025 }), bass: null, sub: null, pad: { cut: 1400, amp: 0.14 }, arp: null, strings: { amp: 0.06 }, choir: { amp: 0.05 }, descant: { table: "M8", voice: "choir", amp: 0.028 } },
          6: { drums: D({ kick: "none" }), bass: null, sub: null, pad: { cut: 1600, amp: 0.15 }, arp: null, strings: { amp: 0.06 }, choir: { amp: 0.05 }, piano: { mode: "theme", table: "M3END", amp: 0.15 }, lead: null, counter: null, descant: null },
          7: { drums: D({ kick: "none" }), bass: null, sub: null, pad: { cut: 1400, amp: 0.16 }, arp: null, piano: { mode: "theme", table: "M3END", amp: 0.14 }, strings: { amp: 0.06 }, choir: { amp: 0.05 }, lead: null, counter: null, descant: null }
        }
      })
    ]
  }
];

/* 段落电平 trim（母带前的段落级配平，让 Drop 真正比 Verse/Break 更“大”）：
   Break/Outro 是呼吸段，必须明显低于 Drop；Build 略低；Drop 抬起约 +1.7dB。 */
(function applySectionTrims(){
  var TRIMS = {
    intro: 0.92, verse: 0.95, verseB: 0.97, build1: 1.00, drop1: 1.10,
    break: 0.64, build2: 1.00, drop2: 1.12, climax: 1.15, outro: 0.62
  };
  for(var i = 0; i < SECTION_SPECS.length; i++){
    var sec = SECTION_SPECS[i];
    var tr = TRIMS[sec.id] == null ? 1 : TRIMS[sec.id];
    for(var p = 0; p < sec.phrases.length; p++) sec.phrases[p].trim = tr;
  }
})();

/* 每小节预计算：段落 / 乐句 / 乐句内小节 / 和弦 / 生效配置 */
var BAR_INFO = [];(function buildBarMap(){
  for(var si = 0; si < SECTION_SPECS.length; si++){
    var sec = SECTION_SPECS[si];
    for(var off = 0; off < sec.bars; off++){
      var phraseIdx = Math.floor(off / 8);
      var barInPhrase = off % 8;
      var phraseCfg = sec.phrases[phraseIdx] || sec.phrases[sec.phrases.length - 1];
      var cfg = cfgForBar(phraseCfg, barInPhrase);
      var bank = cfg.bank;
      BAR_INFO.push({
        sectionIdx: si, section: sec, phraseIdx: phraseIdx,
        barInPhrase: barInPhrase, chord: bank[barInPhrase % 8], cfg: cfg
      });
    }
  }
})();

function sectionById(id){
  for(var i = 0; i < SECTION_SPECS.length; i++) if(SECTION_SPECS[i].id === id) return SECTION_SPECS[i];
  return null;
}

/* ============================================================
   5. 音色全局配方
   ============================================================ */
var SAW_DETUNE = [-14, -9, -4, 4, 9, 14];       // supersaw 6 声部（音分）
var SAW_PAN = [-0.72, -0.42, -0.16, 0.16, 0.42, 0.72];
var LEAD_HARMONY_AMP = 0.30;
var LEAD_OCTAVE_AMP = 0.20;
var BELL_RATIO = 2.01;                             // FM 钟琴调制比
var CHIP_DUTY = 0.25;

/* ============================================================
   makeEngine：音频引擎本体（总线 / 音色 / 调度器 / 离线渲染）
   ============================================================ */
function makeDriveCurve(k, asym){
  var n = 2048, c = new Float32Array(n);
  for(var i = 0; i < n; i++){
    var x = (i / (n - 1)) * 2 - 1;
    var y = Math.tanh(x * k + (asym || 0) * x * x);
    c[i] = clamp(y / Math.tanh(k), -1, 1);
  }
  return c;
}
/* 母带软削波：小信号增益 = 1，只压极峰（不是靠削波提响度） */
function makeSoftClipCurve(k){
  var n = 2048, c = new Float32Array(n);
  for(var i = 0; i < n; i++){
    var x = (i / (n - 1)) * 2 - 1;
    c[i] = clamp(Math.tanh(x * k) / k, -1, 1);
  }
  return c;
}

function makeEngine(ctx, opt){
  opt = opt || {};
  var sr = ctx.sampleRate;
  var isOffline = !!opt.offline;

  var st = {
    playing: false, enabled: true, paused: false, dynamic: true,
    fullSong: !!opt.fullSong,
    gameMode: opt.gameMode !== false,
    volume: clamp(opt.volume == null ? 0.68 : opt.volume, 0, 1),
    filterMul: 1.0,
    bar: -1, step: 0,
    section: "intro", sectionIdx: -1, phraseIdx: -1, barInPhrase: -1,
    cfg: null, chord: null, decor: 1,
    tier: 0, risk: 0, forcedTier: -1, forcedSection: null,
    mute: { choir: true }, voiceCount: 0,
    lastLeadMidi: 0, lastLeadEndStep: -99,
    macroOpen: 0.4,
    outroStopped: false,
    startBar: Math.max(0, Math.floor(opt.startBar || 0)),
    sectionCrash: false,
    /* 卡顿/降级状态 */
    lowPower: false, lowPowerUntil: 0,
    lastWall: 0, stallCount: 0, catchupCount: 0,
    tickCost: 0, tickCostMax: 0, tickCount: 0,
    lastStallMs: 0
  };

  /* ============================================================
     5.1 Band-limited 波表（无混叠 supersaw / 脉冲）
     ============================================================ */
  var PHASE_OFFSETS = [0.0, 1.37, 2.69, 4.05, 5.31];
  var SAW_BANDS = [], PULSE_BANDS = [];
  function createPureSawWave(numHarmonics, phaseOffset){
    var n = numHarmonics + 1;
    var real = new Float32Array(n), imag = new Float32Array(n);
    for(var h = 1; h <= numHarmonics; h++){
      var x = (h * Math.PI) / n;
      var sigma = Math.sin(x) / x;
      var amp = (h === n ? 0.5 : 1 / h) * sigma;
      real[h] = amp * Math.sin(h * phaseOffset);
      imag[h] = amp * Math.cos(h * phaseOffset);
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }
  function createPurePulseWave(numHarmonics, duty, phaseOffset){
    var n = numHarmonics + 1;
    var real = new Float32Array(n), imag = new Float32Array(n);
    for(var h = 1; h <= numHarmonics; h++){
      var x = (h * Math.PI) / n;
      var sigma = Math.sin(x) / x;
      var amp = (2 / (h * Math.PI)) * Math.sin(h * Math.PI * duty) * sigma;
      real[h] = amp * Math.sin(h * phaseOffset);
      imag[h] = amp * Math.cos(h * phaseOffset);
    }
    return ctx.createPeriodicWave(real, imag, { disableNormalization: false });
  }
  (function initWaves(){
    var nyqLimit = sr * 0.45;
    var bands = [55, 78, 110, 156, 220, 311, 440, 622, 880, 1244, 1760, 2489,
                 3520, 4978, 7040, 9956, 14080, 22050];
    for(var bi = 0; bi < bands.length; bi++){
      var upper = bands[bi];
      var h = Math.max(2, Math.min(120, Math.floor(nyqLimit / upper)));
      var sawWaves = [], pulseWaves = [];
      for(var pi = 0; pi < PHASE_OFFSETS.length; pi++){
        sawWaves.push(createPureSawWave(h, PHASE_OFFSETS[pi]));
        pulseWaves.push(createPurePulseWave(h, CHIP_DUTY, PHASE_OFFSETS[pi]));
      }
      SAW_BANDS.push({ upper: upper, waves: sawWaves });
      PULSE_BANDS.push({ upper: upper, waves: pulseWaves });
    }
  })();
  function pickSawBank(freq){
    for(var i = 0; i < SAW_BANDS.length; i++) if(freq <= SAW_BANDS[i].upper) return SAW_BANDS[i].waves;
    return SAW_BANDS[SAW_BANDS.length - 1].waves;
  }
  function pickPulseBank(freq){
    for(var i = 0; i < PULSE_BANDS.length; i++) if(freq <= PULSE_BANDS[i].upper) return PULSE_BANDS[i].waves;
    return PULSE_BANDS[PULSE_BANDS.length - 1].waves;
  }

  var NOISE = (function(){
    var len = Math.max(1, Math.floor(sr * 2.4));
    var b = ctx.createBuffer(1, len, sr);
    var d = b.getChannelData(0);
    for(var i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return b;
  })();

  /* ============================================================
     5.2 基础节点工具
     ============================================================ */
  function noise(t, dur, offset){
    var src = ctx.createBufferSource();
    src.buffer = NOISE;
    var off = Math.abs(offset || 0) % 1.8;
    src.start(t, off, Math.max(0.01, dur));
    st.voiceCount++;
    return src;
  }
  function bq(type, freq, q){
    var f = ctx.createBiquadFilter();
    f.type = type; f.frequency.value = freq; f.Q.value = q == null ? 1 : q;
    return f;
  }
  function gainNode(v){
    var g = ctx.createGain();
    g.gain.value = v == null ? 1 : v;
    return g;
  }
  function panNode(p){
    if(ctx.createStereoPanner){
      var n = ctx.createStereoPanner(); n.pan.value = clamp(p, -1, 1); return n;
    }
    return gainNode(1);
  }
  function sawOsc(t, freq, idx){
    var o = ctx.createOscillator();
    o.setPeriodicWave(pickSawBank(freq)[idx % PHASE_OFFSETS.length]);
    o.frequency.value = freq;
    st.voiceCount++;
    return o;
  }
  function pulseOsc(t, freq, idx){
    var o = ctx.createOscillator();
    o.setPeriodicWave(pickPulseBank(freq)[idx % PHASE_OFFSETS.length]);
    o.frequency.value = freq;
    st.voiceCount++;
    return o;
  }
  function sineOsc(t, freq){
    var o = ctx.createOscillator();
    o.type = "sine"; o.frequency.value = freq;
    st.voiceCount++;
    return o;
  }
  /* 快起慢落的打击包络 */
  function percEnv(t, peak, atk, decay){
    var g = ctx.createGain();
    var p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p, t + Math.max(0.0005, atk));
    g.gain.exponentialRampToValueAtTime(0.0006, t + Math.max(atk + 0.01, decay));
    return g;
  }
  /* 音符包络：atk 起音 / 保持到音符时值 / rel 收尾 */
  function noteEnv(t, dur, atk, peak, rel, tail){
    var g = ctx.createGain();
    var p = Math.max(0.0002, peak);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(p, t + Math.max(0.001, atk));
    var holdEnd = t + Math.max(atk + 0.005, dur - (rel || 0.04));
    g.gain.setValueAtTime(p, holdEnd);
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur + (tail == null ? 0.02 : tail));
    return g;
  }

  /* ============================================================
     5.3 母带总线（峰值预算：全曲 < 0.95）
     ============================================================ */
  var bus = {};
  bus.sum = gainNode(0.82);
  bus.clearDuck = gainNode(1);
  bus.duck = gainNode(1);
  bus.lp = bq("lowpass", 20000, 0.68);
  bus.outroLP = bq("lowpass", 20000, 0.7);
  bus.comp = ctx.createDynamicsCompressor();
  bus.comp.threshold.value = -15; bus.comp.knee.value = 9;
  bus.comp.ratio.value = 2.2; bus.comp.attack.value = 0.010; bus.comp.release.value = 0.17;
  var masterClip = ctx.createWaveShaper();
  masterClip.curve = makeSoftClipCurve(0.55);
  masterClip.oversample = "2x";
  bus.limiter = ctx.createDynamicsCompressor();
  bus.limiter.threshold.value = -1.5; bus.limiter.knee.value = 0;
  bus.limiter.ratio.value = 20; bus.limiter.attack.value = 0.0015; bus.limiter.release.value = 0.06;
  bus.makeup = gainNode(1.12);
  bus.outGain = gainNode(0);

  var hp = bq("highpass", 28, 0.7);
  var subShelf = bq("lowshelf", 92, 0.7); subShelf.gain.value = 1.4;
  var mud = bq("peaking", 255, 0.9); mud.gain.value = -2.2;
  var presence = bq("peaking", 2900, 0.85); presence.gain.value = 0.9;
  var air = bq("highshelf", 9800, 0.7); air.gain.value = 1.5;

  bus.sum.connect(bus.clearDuck);
  bus.clearDuck.connect(bus.duck);
  bus.duck.connect(bus.lp);
  bus.lp.connect(bus.outroLP);
  bus.outroLP.connect(hp);
  hp.connect(subShelf); subShelf.connect(mud); mud.connect(presence);
  presence.connect(air); air.connect(bus.comp);
  bus.comp.connect(masterClip);
  masterClip.connect(bus.limiter);
  bus.limiter.connect(bus.makeup);
  bus.makeup.connect(bus.outGain);

  var analyser = null;
  if(!isOffline && ctx.createAnalyser){
    analyser = ctx.createAnalyser();
    analyser.fftSize = 256; analyser.smoothingTimeConstant = 0.76;
    bus.outGain.connect(analyser); analyser.connect(ctx.destination);
  } else {
    bus.outGain.connect(ctx.destination);
  }

  /* 侧链：kick 触发。pump 用于所有 tonal 层（bass/pad/arp/stab 等），wetPump 用于效果返回 */
  bus.pumpIn = gainNode(1);
  bus.pump = gainNode(1);
  bus.wetIn = gainNode(1);
  bus.wetPump = gainNode(1);
  bus.pumpIn.connect(bus.pump); bus.pump.connect(bus.sum);
  bus.wetIn.connect(bus.wetPump); bus.wetPump.connect(bus.sum);

  /* 效果发送 */
  var send = {};
  function makeSend(name, amount, dest){
    send[name] = gainNode(amount);
    send[name].connect(dest);
  }

  /* 2.9s 大厅混响 */
  var revIn = gainNode(1);
  var revHP = bq("highpass", 480, 0.7);
  var revLP = bq("lowpass", 7200, 0.7);
  var conv = ctx.createConvolver();
  (function(){
    var len = Math.max(1, Math.floor(sr * 2.6));
    var ir = ctx.createBuffer(2, len, sr);
    var pre = Math.floor(sr * 0.024);
    for(var ch = 0; ch < 2; ch++){
      var d = ir.getChannelData(ch);
      var lp = 0;
      for(var i = pre; i < len; i++){
        var w = (Math.random() * 2 - 1) * Math.pow(1 - (i - pre) / (len - pre), 2.2);
        lp = lp * 0.38 + w * 0.62;
        d[i] = lp;
      }
    }
    conv.buffer = ir;
  })();
  var revOut = gainNode(0.8);
  revIn.connect(revHP); revHP.connect(revLP); revLP.connect(conv);
  conv.connect(revOut); revOut.connect(bus.wetIn);

  /* 3/16 附点八分 ping-pong 延迟 */
  var dlyIn = gainNode(1);
  var dlyHP = bq("highpass", 480, 0.7);
  var dlyLP = bq("lowpass", 4600, 0.7);
  var dlyL = ctx.createDelay(2), dlyR = ctx.createDelay(2);
  dlyL.delayTime.value = STEP_DUR * 3;
  dlyR.delayTime.value = STEP_DUR * 3;
  var fbL = gainNode(0.34), fbR = gainNode(0.34);
  var panL = panNode(-0.82), panR = panNode(0.82);
  var dlyOut = gainNode(0.5);
  dlyIn.connect(dlyHP); dlyHP.connect(dlyLP); dlyLP.connect(dlyL);
  dlyL.connect(fbL); fbL.connect(dlyR);
  dlyR.connect(fbR); fbR.connect(dlyL);
  dlyL.connect(panL); dlyR.connect(panR);
  panL.connect(dlyOut); panR.connect(dlyOut);
  dlyOut.connect(bus.wetIn);

  makeSend("pad", 0.34, revIn);
  makeSend("lead", 0.30, revIn);
  makeSend("leadDly", 0.24, dlyIn);
  makeSend("bell", 0.40, revIn);
  makeSend("bellDly", 0.30, dlyIn);
  makeSend("arp", 0.24, revIn);
  makeSend("arpDly", 0.28, dlyIn);
  makeSend("piano", 0.52, revIn);
  makeSend("pianoDly", 0.16, dlyIn);
  makeSend("stab", 0.16, revIn);
  makeSend("strings", 0.48, revIn);
  makeSend("choir", 0.50, revIn);
  makeSend("chip", 0.10, revIn);
  makeSend("chipDly", 0.16, dlyIn);
  makeSend("midBass", 0.12, revIn);
  makeSend("fx", 0.55, revIn);

  /* Pad 立体声合唱 */
  var chorusIn = gainNode(1);
  var chorusWet = gainNode(0.34);
  (function(){
    var dL = ctx.createDelay(0.1), dR = ctx.createDelay(0.1);
    dL.delayTime.value = 0.012; dR.delayTime.value = 0.019;
    var lfo = ctx.createOscillator();
    lfo.type = "sine"; lfo.frequency.value = 0.47;
    var gL = gainNode(0.0034), gR = gainNode(-0.0034);
    lfo.connect(gL); lfo.connect(gR);
    gL.connect(dL.delayTime); gR.connect(dR.delayTime);
    lfo.start(0);
    var pL = panNode(-0.88), pR = panNode(0.88);
    chorusIn.connect(dL); chorusIn.connect(dR);
    dL.connect(pL); dR.connect(pR);
    pL.connect(chorusWet); pR.connect(chorusWet);
    chorusWet.connect(bus.pumpIn);
  })();

  /* 16 分 Trance Gate（以 cos 相位对齐 16 分网格，drop 最深） */
  var padGate = gainNode(1);
  var padGateDepth = gainNode(0);
  padGateDepth.connect(padGate.gain);
  var padGateWave = null, padGateLfo = null;
  (function(){
    /* cos 相位：每个 16 分格正拍 gate 打开、格间压低 = J-Trance 的「哒哒哒」 */
    padGateWave = ctx.createPeriodicWave(new Float32Array([0, 1]), new Float32Array([0, 0]));
  })();
  /* 现场播放时 ctx.currentTime 任意，LFO 必须从实际首个 16 分/小节起点重新起振，
     否则 Trance Gate 的相位会和底鼓错开（Gemini 评审第 3 条）。*/
  function restartPadGateLfo(when){
    if(padGateLfo){
      try{ padGateLfo.stop(0); }catch(e){}
      try{ padGateLfo.disconnect(); }catch(e){}
    }
    padGateLfo = ctx.createOscillator();
    padGateLfo.setPeriodicWave(padGateWave);
    padGateLfo.frequency.value = BPM / 60 * 4;
    padGateLfo.connect(padGateDepth);
    try{ padGateLfo.start(when || 0); }catch(e){ try{ padGateLfo.start(0); }catch(e2){} }
  }
  restartPadGateLfo(0);

  /* ============================================================
     5.4 分轨总线
     ============================================================ */
  var L = {};
  var layerNames = ["kick","snare","hat","perc","bass","sub","pad","stab","arp",
                    "lead","bell","chip","midBass","piano","strings","choir","lowCounter","pedal","fx"];
  /* 分轨静态配平（电平预算）：先压住 Kick/Bass/Sub，再抬旋律与织体；
     后续仍会用实测 RMS 迭代。mute 时归零，恢复时回到这里的配平值。 */
  var BAL = {
    kick: 0.36, snare: 1.00, hat: 1.90, perc: 1.70,
    bass: 0.22, sub: 0.32,
    pad: 5.60, stab: 7.00, arp: 5.20,
    lead: 0.60, bell: 3.20, chip: 2.70, midBass: 2.20,
    piano: 3.20, strings: 2.40, choir: 2.40, lowCounter: 2.20, pedal: 2.00, fx: 1.60
  };
  for(var li = 0; li < layerNames.length; li++){
    L[layerNames[li]] = gainNode(BAL[layerNames[li]] == null ? 1 : BAL[layerNames[li]]);
  }

  /* 渐强自动化：strings/choir 各串一个 gain，按段落做线性 ramp，
     而不是在 barPatches 里逐小节改 amp（那会产生可听见的音量台阶）。 */
  var crescStrings = gainNode(1);
  var crescChoir = gainNode(1);

  /* 各组走不同总线：鼓直通；tonal 走侧链；主音直通；效果走 wet 侧链 */
  L.kick.connect(bus.sum);
  L.snare.connect(bus.sum);
  L.hat.connect(bus.sum);
  L.perc.connect(bus.sum);
  L.bass.connect(bus.pumpIn);
  L.sub.connect(bus.pumpIn);
  L.pad.connect(padGate);
  padGate.connect(bus.pumpIn);
  L.pad.connect(chorusIn);
  L.stab.connect(bus.pumpIn);
  L.arp.connect(bus.pumpIn);
  L.piano.connect(bus.pumpIn);
  L.strings.connect(crescStrings); crescStrings.connect(bus.pumpIn);
  L.choir.connect(crescChoir); crescChoir.connect(bus.pumpIn);
  L.lowCounter.connect(bus.pumpIn);
  L.pedal.connect(bus.pumpIn);
  L.lead.connect(bus.sum);
  L.bell.connect(bus.sum);
  L.chip.connect(bus.sum);
  L.midBass.connect(bus.pumpIn);
  L.fx.connect(bus.sum);

  /* 分轨驱动/染色 */
  var kickDrive = ctx.createWaveShaper();
  kickDrive.curve = makeDriveCurve(1.5, 0.0); kickDrive.oversample = "2x";
  L.kick.disconnect(); L.kick.connect(kickDrive); kickDrive.connect(bus.sum);

  var bassDrive = ctx.createWaveShaper();
  bassDrive.curve = makeDriveCurve(2.1, 0.06); bassDrive.oversample = "2x";
  L.bass.disconnect(); L.bass.connect(bassDrive); bassDrive.connect(bus.pumpIn);

  var leadDrive = ctx.createWaveShaper();
  leadDrive.curve = makeDriveCurve(1.30, 0.04); leadDrive.oversample = "2x";
  var leadPres = bq("peaking", 3200, 0.9); leadPres.gain.value = 1.9;
  var leadAir = bq("highshelf", 8800, 0.7); leadAir.gain.value = 2.2;
  L.lead.disconnect(); L.lead.connect(leadDrive); leadDrive.connect(leadPres);
  leadPres.connect(leadAir); leadAir.connect(bus.sum);

  var midBassDrive = ctx.createWaveShaper();
  midBassDrive.curve = makeDriveCurve(2.2, 0.06); midBassDrive.oversample = "none";
  L.midBass.disconnect(); L.midBass.connect(midBassDrive); midBassDrive.connect(bus.pumpIn);

  /* 轨内发送：lead 干声直通，湿声（混响/延迟）在音符触发时短暂让路 */
  var leadWet = gainNode(1);
  var leadDlyWet = gainNode(1);
  L.pad.connect(send.pad);
  L.lead.connect(leadWet); leadWet.connect(send.lead);
  leadAir.connect(leadDlyWet); leadDlyWet.connect(send.leadDly);
  L.bell.connect(send.bell); L.bell.connect(send.bellDly);
  L.arp.connect(send.arp); L.arp.connect(send.arpDly);
  L.piano.connect(send.piano); L.piano.connect(send.pianoDly);
  L.stab.connect(send.stab);
  crescStrings.connect(send.strings);
  crescChoir.connect(send.choir);
  L.lowCounter.connect(send.strings);
  L.pedal.connect(send.bell);
  L.pedal.connect(send.bellDly);
  L.chip.connect(send.chip); L.chip.connect(send.chipDly);
  L.midBass.connect(send.midBass);
  L.fx.connect(send.fx);
  L.snare.connect(send.stab); L.perc.connect(send.stab);

  /* Bell 音色总线：用户反馈高频偏刺，统一加一道 high shelf（含发送），
     保证 M2 对位/Intro/Verse/Outro 的 Crystal FM 都不会在 2–8k 过亮。 */
  var bellTone = bq("highshelf", 4200, 0.7);
  bellTone.gain.value = -3.5;
  L.bell.disconnect();
  L.bell.connect(bellTone);
  bellTone.connect(bus.sum);
  bellTone.connect(send.bell);
  bellTone.connect(send.bellDly);

  /* ============================================================
     5.5 侧链 / 滤波 / 混音控制
     ============================================================ */
  function pumpAt(t){
    var pumpDepth = 0.35;
    var wetDepth = 0.62;
    bus.pump.gain.setValueAtTime(pumpDepth, t);
    bus.pump.gain.setTargetAtTime(1, t + 0.008, 0.052);
    bus.wetPump.gain.setValueAtTime(wetDepth, t);
    bus.wetPump.gain.setTargetAtTime(1, t + 0.012, 0.085);
  }
  function setPadGateAt(t, depth){
    var d = clamp(depth, 0, 1);
    padGate.gain.setTargetAtTime(1 - d * 0.5, t, 0.05);
    padGateDepth.gain.setTargetAtTime(d * 0.5, t, 0.05);
  }
  function duckForAccent(t){
    try{
      var g = bus.clearDuck.gain;
      g.cancelScheduledValues(t);
      g.setValueAtTime(Math.max(0.30, g.value * 0.62), t);
      g.linearRampToValueAtTime(1, t + 0.26);
    }catch(e){}
  }
  function volumeGain(){
    var v = clamp(st.volume, 0, 1);
    return st.enabled ? (v * v * 0.98) : 0;
  }
  function applyVolume(){
    if(!st.playing) return;
    var t = ctx.currentTime;
    bus.outGain.gain.cancelScheduledValues(t);
    bus.outGain.gain.setTargetAtTime(Math.max(0.0001, volumeGain()), t, 0.04);
  }
  function applyMutes(t){
    var immediate = t <= 0.001;
    for(var i = 0; i < layerNames.length; i++){
      var n = layerNames[i];
      var target = st.mute[n] ? 0 : (BAL[n] == null ? 1 : BAL[n]);
      var p = L[n].gain;
      if(immediate){
        p.cancelScheduledValues(0);
        p.setValueAtTime(target, 0);
      } else {
        p.cancelScheduledValues(t);
        p.setValueAtTime(p.value, t);
        p.setTargetAtTime(target, t, 0.015);
      }
    }
  }
  /* 渐强/渐弱自动化：一次设置一条长 ramp，不逐小节改 amp */
  function duckLeadWet(t){
    var tt = Math.max(t, ctx.currentTime);
    leadWet.gain.cancelScheduledValues(tt);
    leadWet.gain.setTargetAtTime(0.38, tt, 0.006);
    leadWet.gain.setTargetAtTime(1.0, tt + 0.085, 0.06);
    leadDlyWet.gain.cancelScheduledValues(tt);
    leadDlyWet.gain.setTargetAtTime(0.45, tt, 0.008);
    leadDlyWet.gain.setTargetAtTime(1.0, tt + 0.10, 0.075);
  }

  function resetCrescendo(t){
    var nodes = [crescStrings, crescChoir];
    for(var i = 0; i < nodes.length; i++){
      nodes[i].gain.cancelScheduledValues(t);
      nodes[i].gain.setValueAtTime(1, t);
    }
  }

  function setCrescendo(t, spec){
    if(!spec) return;
    var dur = (spec.bars || 8) * BAR_DUR;
    var pairs = [["strings", crescStrings], ["choir", crescChoir]];
    for(var i = 0; i < pairs.length; i++){
      var arr = spec[pairs[i][0]];
      if(!arr) continue;
      var node = pairs[i][1];
      node.gain.cancelScheduledValues(t);
      node.gain.setValueAtTime(arr[0], t);
      node.gain.linearRampToValueAtTime(arr[1], t + dur);
    }
  }

  /* 默认关闭 Choir（用户要求）：仍可在试听页分层开关里重新打开 */
  applyMutes(0);

  /* ============================================================
     5.6 鼓组音色
     ============================================================ */
  function kick(t, amp, cut, driveAmt){
    var cutoff = cut == null ? 20000 : cut;
    var peak = Math.max(0.001, amp);
    var body = sineOsc(t, 200);
    body.frequency.setValueAtTime(205, t);
    body.frequency.exponentialRampToValueAtTime(54, t + 0.052);
    body.frequency.exponentialRampToValueAtTime(43, t + 0.19);
    var bg = ctx.createGain();
    bg.gain.setValueAtTime(0.0001, t);
    bg.gain.exponentialRampToValueAtTime(peak, t + 0.0025);
    bg.gain.exponentialRampToValueAtTime(peak * 0.62, t + 0.055);
    bg.gain.exponentialRampToValueAtTime(0.0006, t + 0.27);
    var lp = bq("lowpass", cutoff, 0.85);
    body.connect(bg); bg.connect(lp); lp.connect(L.kick);
    body.start(t); body.stop(t + 0.31);

    /* 点击瞬态：3.4–6 kHz 噪声（单高通，省掉一个带通节点） */
    var click = noise(t, 0.010, 0.311);
    var chp = bq("highpass", 3800, 1.1);
    var cg = percEnv(t, peak * 0.19, 0.0006, 0.012);
    click.connect(chp); chp.connect(cg); cg.connect(L.kick);

    /* 中低频 punch */
    var mid = sineOsc(t, 118);
    mid.frequency.setValueAtTime(140, t);
    mid.frequency.exponentialRampToValueAtTime(88, t + 0.055);
    var mg = percEnv(t, peak * (0.24 + (driveAmt || 0) * 0.10), 0.0015, 0.065);
    mid.connect(mg); mg.connect(L.kick);
    mid.start(t); mid.stop(t + 0.1);
    pumpAt(t);
  }

  function rim(t, amp){
    var peak = Math.max(0.001, amp);
    var o = sineOsc(t, 520);
    o.frequency.setValueAtTime(520, t);
    o.frequency.exponentialRampToValueAtTime(210, t + 0.018);
    var g = percEnv(t, peak, 0.0005, 0.028);
    o.connect(g); g.connect(L.perc);
    o.start(t); o.stop(t + 0.04);
    st.voiceCount++;
    var n = noise(t, 0.015, 0.21);
    var bp = bq("bandpass", 2400, 1.8);
    var ng = percEnv(t, peak * 0.65, 0.0005, 0.016);
    n.connect(bp); bp.connect(ng); ng.connect(L.perc);
  }

  function snare(t, amp, withBody){
    var peak = Math.max(0.001, amp);
    var n = noise(t, 0.17, 0.133);
    var bp = bq("bandpass", 1950, 0.75);
    var g = percEnv(t, peak, 0.001, 0.155);
    n.connect(bp); bp.connect(g); g.connect(L.snare);
    var n2 = noise(t, 0.05, 0.477);
    var hp2 = bq("highpass", 5200, 0.8);
    var g2 = percEnv(t, peak * 0.44, 0.0005, 0.045);
    n2.connect(hp2); hp2.connect(g2); g2.connect(L.snare);
    if(withBody !== false){
      var b = sineOsc(t, 188);
      b.frequency.setValueAtTime(196, t);
      b.frequency.exponentialRampToValueAtTime(158, t + 0.08);
      var bg = percEnv(t, peak * 0.45, 0.001, 0.085);
      b.connect(bg); bg.connect(L.snare);
      b.start(t); b.stop(t + 0.12);
    }
  }

  function clap(t, amp){
    var peak = Math.max(0.001, amp);
    var offsets = [0, 0.0085, 0.018];
    for(var i = 0; i < offsets.length; i++){
      var stT = t + offsets[i];
      var n = noise(stT, 0.028, i * 0.31);
      var bp = bq("bandpass", 1350, 1.15);
      var g = percEnv(stT, peak * 0.62, 0.0007, 0.024);
      n.connect(bp); bp.connect(g); g.connect(L.perc);
    }
    var tail = noise(t + 0.017, 0.15, 0.73);
    var tp = bq("bandpass", 1650, 1.0);
    var tg = percEnv(t + 0.017, peak * 0.42, 0.002, 0.14);
    tail.connect(tp); tp.connect(tg); tg.connect(L.perc);

    /* 宽立体声层：主体居中，左右各一层短噪声（ChatGPT 建议的“两层 Clap”），
       让 Clap 在 Drop 里不再挤在单声道中间。 */
    var wln = noise(t + 0.004, 0.13, 0.219);
    var wlf = bq("bandpass", 1500, 0.9);
    var wlg = percEnv(t + 0.004, peak * 0.22, 0.0015, 0.11);
    var wlp = panNode(-0.58);
    wln.connect(wlf); wlf.connect(wlg); wlg.connect(wlp); wlp.connect(L.perc);
    var wrn = noise(t + 0.012, 0.11, 0.553);
    var wrf = bq("bandpass", 1700, 0.9);
    var wrg = percEnv(t + 0.012, peak * 0.18, 0.0015, 0.10);
    var wrp = panNode(0.58);
    wrn.connect(wrf); wrf.connect(wrg); wrg.connect(wrp); wrp.connect(L.perc);
  }

  function hat(t, open, amp){
    var peak = Math.max(0.001, amp);
    var dur = open ? 0.24 : 0.038;
    var n = noise(t, dur + 0.03, (t * 7.31) % 1.2);
    var hp = bq("highpass", open ? 6400 : 8400, 0.85);
    var g = percEnv(t, peak, 0.0008, dur);
    n.connect(hp); hp.connect(g); g.connect(L.hat);
  }

  /* 用一个连续的噪声源 + 自动增益包络，生成一小节里的所有镲/沙锤/ride 击打：
     每个 bar 只创建 1 个 BufferSource + 1~2 个滤波器 + 1 个 Gain（而不是每击 4~5 个节点），
     大幅降低主线程节点创建量和 GC 压力；音色与逐个触发一致（白噪 + 滤波 + 快速衰减）。 */
  function percNoiseBar(t, durSec, hits, amp, filterType, filterHz, bpHz, pan, target, decay){
    if(!hits || !hits.length) return;
    var src = noise(t, durSec + 0.06, (t * 3.17) % 1.2);
    var flt = bq(filterType, filterHz, filterType === "bandpass" ? 1.0 : 0.85);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    for(var i = 0; i < hits.length; i++){
      var tt = t + hits[i][0] * STEP_DUR;
      var a = Math.max(0.0002, amp * hits[i][1]);
      g.gain.setValueAtTime(a, tt);
      g.gain.exponentialRampToValueAtTime(0.0004, tt + (decay || 0.04));
    }
    var p = panNode(pan || 0);
    src.connect(flt); flt.connect(g); g.connect(p); p.connect(target || L.hat);
  }

  function ride(t, amp){
    var peak = Math.max(0.001, amp);
    var n = noise(t, 0.32, 0.417);
    var hp = bq("highpass", 5200, 0.8);
    var bp = bq("bandpass", 8200, 0.9);
    var g = percEnv(t, peak * 0.55, 0.001, 0.30);
    n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(L.perc);
    var ping = ctx.createOscillator();
    ping.type = "square"; ping.frequency.value = 4380;
    var pg = percEnv(t, peak * 0.10, 0.0006, 0.17);
    ping.connect(pg); pg.connect(L.perc);
    ping.start(t); ping.stop(t + 0.2);
  }

  function crash(t, amp){
    var peak = Math.max(0.001, amp);
    for(var s = 0; s < 2; s++){
      var n = noise(t, 2.4, 0.21 + s * 0.37);
      var hp = bq("highpass", 3800, 0.7);
      var shelf = bq("highshelf", 7000, 0.7); shelf.gain.value = 1.5;
      var p = panNode(s === 0 ? -0.55 : 0.55);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(peak * (s === 0 ? 0.55 : 0.5), t + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0005, t + 2.35);
      n.connect(hp); hp.connect(shelf); shelf.connect(p); p.connect(g); g.connect(L.perc);
      g.connect(send.stab);
    }
  }

  function shaker(t, amp, pan){
    var peak = Math.max(0.001, amp);
    var n = noise(t, 0.07, (t * 5.17) % 1.1);
    var bp = bq("bandpass", 6200, 1.5);
    var hp = bq("highpass", 4200, 0.8);
    var g = percEnv(t, peak, 0.009, 0.065);
    var p = panNode(pan || 0);
    n.connect(hp); hp.connect(bp); bp.connect(g); g.connect(p); p.connect(L.perc);
  }

  function tom(t, midi, amp){
    var peak = Math.max(0.001, amp);
    var f = mtof(midi);
    var o = sineOsc(t, f);
    o.frequency.setValueAtTime(f * 1.35, t);
    o.frequency.exponentialRampToValueAtTime(f * 0.82, t + 0.22);
    var g = percEnv(t, peak, 0.0015, 0.26);
    o.connect(g); g.connect(L.snare);
    o.start(t); o.stop(t + 0.3);
    var n = noise(t, 0.06, 0.53);
    var hp = bq("highpass", 1200, 0.8);
    var ng = percEnv(t, peak * 0.16, 0.0008, 0.05);
    n.connect(hp); hp.connect(ng); ng.connect(L.snare);
  }

  /* ============================================================
     5.7 贝斯 / Sub
     ============================================================ */
  function bassNote(t, midi, durSteps, amp, cut, opts){
    opts = opts || {};
    var dur = Math.max(0.045, durSteps * STEP_DUR);
    var f = mtof(midi);
    var peak = Math.max(0.001, amp) * 1.18;
    var cv = Math.max(80, cut || 1200);
    var lp = bq("lowpass", cv, opts.q == null ? 5.5 : opts.q);
    lp.frequency.setValueAtTime(Math.min(sr * 0.45, cv * 2.8), t);
    lp.frequency.exponentialRampToValueAtTime(cv, t + 0.026);
    lp.frequency.exponentialRampToValueAtTime(Math.max(90, cv * (opts.bite ? 0.38 : 0.55)), t + dur * 0.9);
    var g = ctx.createGain();
    var atk = opts.atk == null ? 0.004 : opts.atk;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + atk);
    g.gain.setValueAtTime(peak, t + Math.max(atk + 0.01, dur * 0.55));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.025);
    /* 2 把失谐锯齿（低频由独立 sub 轨道托底，不再每个音符再叠一个 sine） */
    var o1 = sawOsc(t, f, 0);
    var o2 = sawOsc(t, f * Math.pow(2, 7 / 1200), 1);
    o1.connect(lp); o2.connect(lp);
    lp.connect(g); g.connect(L.bass);
    o1.start(t); o2.start(t);
    var end = t + dur + 0.03;
    o1.stop(end); o2.stop(end);
  }

  function subNote(t, midi, durSteps, amp){
    var dur = Math.max(0.15, durSteps * STEP_DUR);
    var f = mtof(midi);
    var o = sineOsc(t, f);
    var o2 = sineOsc(t, f * 2);
    var g = noteEnv(t, dur, 0.02, amp, 0.08, 0.35);
    var sub2 = gainNode(0.22);
    o.connect(g); o2.connect(sub2); sub2.connect(g);
    g.connect(L.sub);
    o.start(t); o2.start(t);
    o.stop(t + dur + 0.4); o2.stop(t + dur + 0.4);
  }

  /* ============================================================
     5.8 Pad / Stab / Arp
     ============================================================ */
  function padChord(t, notes, durSec, amp, cut, opts){
    opts = opts || {};
    var n = notes.length;
    var atk = opts.attack == null ? 0.16 : opts.attack;
    var rel = opts.release == null ? 0.5 : opts.release;
    var cv = Math.max(200, cut || 2400);
    var lp = bq("lowpass", cv, 0.72);
    lp.frequency.setValueAtTime(cv * 0.65, t);
    lp.frequency.linearRampToValueAtTime(cv, t + atk * 2.2);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + atk);
    g.gain.setValueAtTime(amp, t + Math.max(atk + 0.05, durSec - rel));
    g.gain.exponentialRampToValueAtTime(0.0006, t + durSec + 0.25);
    /* 每个和弦音 1 把锯齿 + 每音 1 个增益，左右两组声像（不再每音 2 把 × 2 个 panner） */
    var pL = panNode(-0.42), pR = panNode(0.42);
    var vg = 0.62 / n;
    for(var i = 0; i < n; i++){
      var f = mtof(notes[i]);
      var det = (i % 2 === 0) ? -6 : 6;
      var o = sawOsc(t, f * Math.pow(2, det / 1200), i % 5);
      var og = gainNode(vg);
      o.connect(og);
      og.connect(i % 2 === 0 ? pL : pR);
      o.start(t); o.stop(t + durSec + 0.3);
    }
    pL.connect(lp); pR.connect(lp);
    /* 上方色彩层（Drop 用；低功耗模式关闭） */
    if(opts.upper && n >= 3){
      var pU = panNode(0.10);
      for(var u = 0; u < 3; u++){
        var fu = mtof(notes[n - 1 - u] + 12);
        var ou = sawOsc(t, fu, (u + 2) % 5);
        var vgu = gainNode(0.22 / 3);
        ou.connect(vgu); vgu.connect(pU);
        ou.start(t); ou.stop(t + durSec + 0.3);
      }
      pU.connect(lp);
    }
    lp.connect(g); g.connect(L.pad);
  }

  function stabChord(t, notes, amp, cut, midiBoost, panAmt){
    var top = notes.slice(Math.max(0, notes.length - 3));
    var cv = cut == null ? 3600 : cut;
    var lp = bq("lowpass", cv, 1.0);
    lp.frequency.setValueAtTime(Math.min(sr * 0.45, cv * 0.55), t);
    lp.frequency.exponentialRampToValueAtTime(cv, t + 0.012);
    lp.frequency.exponentialRampToValueAtTime(Math.max(500, cv * 0.35), t + 0.16);
    var env = ctx.createGain();
    var peak = Math.max(0.001, amp);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    env.gain.exponentialRampToValueAtTime(0.0006, t + 0.20);
    var sum = gainNode(0.42);
    for(var i = 0; i < top.length; i++){
      var f = mtof(top[i] + (midiBoost || 0)) * Math.pow(2, ((i % 2 === 0) ? -8 : 8) / 1200);
      var o = sawOsc(t, f, (i + 1) % 5);
      o.connect(sum);
      o.start(t); o.stop(t + 0.24);
    }
    var p = panNode(panAmt || 0);
    sum.connect(lp); lp.connect(env); env.connect(p); p.connect(L.stab);
  }

  function arpNote(t, midi, amp, pan, accent, cut){
    var f = mtof(midi);
    var topC = cut || 5200;
    var lp = bq("lowpass", Math.max(800, topC * 0.5), 2.2);
    lp.frequency.setValueAtTime(topC, t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(600, topC * 0.29), t + 0.10);
    var g = ctx.createGain();
    var peak = Math.max(0.001, amp) * (accent ? 1.25 : 1);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.14);
    var o = sawOsc(t, f, 0);
    var p = panNode(pan || 0);
    o.connect(lp); lp.connect(g); g.connect(p); p.connect(L.arp);
    o.start(t); o.stop(t + 0.16);
  }

  /* ============================================================
     5.9 Supersaw 主音 / FM 钟琴 / 方波 / Mid-Bass
     ============================================================ */
  /* ---------- v7 音色移植 ----------
     Lead = v7 Electro Tech Lead（Pulse+Saw 咬合 + Pitch Snap + sine 基音）
     Bell = v7 Crystal FM Lead（3 声部锯齿 + FM 玻璃瞬态）
     Piano = v7 晶莹 Trance 钢琴（FM 锤击 + 三角泛音） */
  function electroLeadVoice(t, midi, durSteps, amp, opts){
    opts = opts || {};
    var dur = Math.max(0.06, durSteps * STEP_DUR) * (durSteps <= 3 ? 0.88 : 0.94);
    var f = mtof(midi);
    var stopT = t + dur + 0.09;
    var low = !!opts.lowPower;
    var light = !!opts.light;
    var openE = clamp((opts.cut || 7000) * 1.75, 2200, 16000);
    var lp = bq("lowpass", openE, 1.9);
    lp.frequency.setValueAtTime(Math.min(16000, openE * 1.12), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(1800, openE * 0.48), t + 0.055);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp * 1.12, t + 0.003);
    g.gain.setValueAtTime(amp * 0.90, t + Math.max(0.02, dur * 0.84));
    g.gain.exponentialRampToValueAtTime(0.0007, t + dur + 0.07);
    lp.connect(g); g.connect(L.lead);
    var glideFrom = opts.glideFrom ? opts.glideFrom : 0;
    var glideTime = opts.glideTime || 0.024;
    var dets = (low || light) ? [-12, 12] : [-12, -7, 0, 7, 12];
    var pans = (low || light) ? [-0.55, 0.55] : [-0.62, -0.34, 0, 0.34, 0.62];
    for(var i = 0; i < dets.length; i++){
      var o = ctx.createOscillator();
      o.setPeriodicWave(i % 2 === 0 ? pickPulseBank(f)[i % PHASE_OFFSETS.length] : pickSawBank(f)[i % PHASE_OFFSETS.length]);
      if(glideFrom > 0){
        o.frequency.setValueAtTime(glideFrom * Math.pow(2, dets[i] / 1200), t);
        o.frequency.exponentialRampToValueAtTime(f, t + glideTime);
      } else {
        o.frequency.setValueAtTime(f * 1.03, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.012);
      }
      o.detune.value = dets[i];
      var p = panNode(pans[i]);
      var vg = gainNode(1 / Math.sqrt(dets.length));
      o.connect(vg); vg.connect(p); p.connect(lp);
      o.start(t); o.stop(stopT);
      st.voiceCount++;
    }
    if(!low && !light){
      /* 厚度层：基音 sine + 低八度 sub，让 Electro Tech Lead 在 Drop 里更“有身体” */
      var s = sineOsc(t, f);
      var sg = gainNode(0.16);
      s.connect(sg); sg.connect(g);
      s.start(t); s.stop(stopT);
      /* 低八度 sine 大幅收掉，把 220–550Hz 的浑浊让给 Mid-Bass/LowCounter */
      var sub = sineOsc(t, f * 0.5);
      var subg = gainNode(0.08);
      sub.connect(subg); subg.connect(g);
      sub.start(t); sub.stop(stopT);
      /* 强拍 Transient Attack：短促高频噪声只给重音，让旋律“打”出来而不是只剩厚度 */
      if(opts.accent){
        var tk = noise(t, 0.032, 0.733);
        var thp = bq("highpass", 6500, 0.8);
        var tkg = percEnv(t, amp * 0.045, 0.0006, 0.032);
        tk.connect(thp); thp.connect(tkg); tkg.connect(L.lead);
      }
    }
  }

  /* v7 Hybrid「Wide Saw」主音：7 声部宽展开锯齿 + 正弦锚定 + Pulse Bite + Pluck 点击，
     用在 Build 与 Drop 2 后半，作为第三种主音音色填充循环、和 Electro/Crystal 区分。 */
  function wideLeadVoice(t, midi, durSteps, amp, opts){
    opts = opts || {};
    var dur = Math.max(0.06, durSteps * STEP_DUR) * (durSteps <= 3 ? 0.88 : 0.94);
    var f = mtof(midi);
    var stopT = t + dur + 0.09;
    var low = !!opts.lowPower;
    var light = !!opts.light;
    var openCut = clamp((opts.cut || 7000) * (light ? 0.62 : 1.15) + (opts.accent ? 1200 : 0), 1200, 16500);
    var lp = bq("lowpass", openCut, 1.25);
    lp.frequency.setValueAtTime(Math.min(16500, openCut * 1.14), t);
    lp.frequency.exponentialRampToValueAtTime(Math.max(2500, openCut * 0.60), t + Math.min(dur, 0.09));
    var env = ctx.createGain();
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(amp * 1.12, t + 0.004);
    env.gain.exponentialRampToValueAtTime(amp * (light ? 1.0 : 0.88), t + Math.min(dur, 0.075));
    env.gain.setValueAtTime(amp * 0.86, t + Math.max(0.03, dur * 0.85));
    env.gain.exponentialRampToValueAtTime(0.0007, t + dur + 0.075);
    lp.connect(env); env.connect(L.lead);
    var dets = light ? [-13, 13]
      : (low ? [-12, 0, 12] : [-24, -14, -5, 0, 5, 14, 24]);
    var pans = light ? [-0.58, 0.58]
      : (low ? [-0.55, 0, 0.55] : [-0.88, -0.55, -0.20, 0.0, 0.20, 0.55, 0.88]);
    var vib = null, vibG = null;
    if(!light && durSteps >= 4){
      vib = ctx.createOscillator();
      vib.type = "sine"; vib.frequency.value = 6.0;
      vibG = ctx.createGain();
      vibG.gain.setValueAtTime(0, t);
      vibG.gain.setValueAtTime(0, t + 0.14);
      vibG.gain.linearRampToValueAtTime(9, t + Math.min(dur, 0.30));
      vib.connect(vibG); vib.start(t); vib.stop(stopT);
      st.voiceCount++;
    }
    var bank = pickSawBank(f);
    var glideFrom = opts.glideFrom ? opts.glideFrom : 0;
    var glideTime = opts.glideTime || 0.024;
    for(var v = 0; v < dets.length; v++){
      var o = ctx.createOscillator();
      o.setPeriodicWave(bank[v % PHASE_OFFSETS.length]);
      if(glideFrom > 0){
        o.frequency.setValueAtTime(glideFrom, t);
        o.frequency.exponentialRampToValueAtTime(f, t + glideTime);
      } else {
        o.frequency.setValueAtTime(f * 1.018, t);
        o.frequency.exponentialRampToValueAtTime(f, t + 0.016);
      }
      o.detune.value = dets[v];
      if(vibG) vibG.connect(o.detune);
      var p = panNode(pans[v]);
      var vg = gainNode(1 / Math.sqrt(dets.length));
      o.connect(vg); vg.connect(p); p.connect(lp);
      o.start(t); o.stop(stopT);
      st.voiceCount++;
    }
    if(!light && !low){
      var sAnc = sineOsc(t, f);
      var ag = gainNode(0.22);
      sAnc.connect(ag); ag.connect(env);
      sAnc.start(t); sAnc.stop(stopT);
      if(vibG) vibG.connect(sAnc.detune);
      var pulse = ctx.createOscillator();
      pulse.setPeriodicWave(pickPulseBank(f)[0]);
      pulse.frequency.value = f;
      pulse.detune.value = 5;
      var pulseLP = bq("lowpass", clamp(openCut * 0.92, 1800, 12500), 0.85);
      var pulseGain = gainNode(0.105);
      pulse.connect(pulseLP); pulseLP.connect(pulseGain); pulseGain.connect(env);
      pulse.start(t); pulse.stop(stopT);
      st.voiceCount++;
      /* 80ms 微弱八度瞬态拨弦点缀，给循环里的 Wide Saw 一点颗粒感 */
      var click = ctx.createOscillator();
      click.type = "triangle"; click.frequency.value = f * 2;
      var clickEnv = ctx.createGain();
      clickEnv.gain.setValueAtTime(0.0001, t);
      clickEnv.gain.exponentialRampToValueAtTime(amp * 0.22, t + 0.001);
      clickEnv.gain.exponentialRampToValueAtTime(0.0004, t + 0.055);
      click.connect(clickEnv); clickEnv.connect(L.lead);
      click.start(t); click.stop(t + 0.065);
      st.voiceCount++;
      /* White-Air 瞬态：25–35ms 的柔和空气噪声，提亮 J-Trance 主音 */
      var air = noise(t, 0.034, 0.44);
      var airHp = bq("highpass", 6500, 0.7);
      var airEnv = percEnv(t, amp * 0.040, 0.001, 0.034);
      air.connect(airHp); airHp.connect(airEnv); airEnv.connect(L.lead);
    }
  }

  function wideLeadNote(t, midi, durSteps, amp, opts){
    opts = opts || {};
    duckLeadWet(t);
    wideLeadVoice(t, midi, durSteps, amp, opts);
    if(!opts.lowPower){
      if(opts.harmony) wideLeadVoice(t, harmonyBelow(midi), durSteps, amp * 0.30, { cut: opts.cut, light: true });
      if(opts.octave) wideLeadVoice(t, midi + 12, durSteps, amp * 0.20, { cut: opts.cut, light: true });
    }
  }

  function leadNote(t, midi, durSteps, amp, opts){
    opts = opts || {};
    duckLeadWet(t);
    electroLeadVoice(t, midi, durSteps, amp, opts);
    if(!opts.lowPower){
      if(opts.harmony){
        electroLeadVoice(t, harmonyBelow(midi), durSteps, amp * 0.34,
          { cut: opts.cut, light: true });
      }
      if(opts.octave){
        electroLeadVoice(t, midi + 12, durSteps, amp * 0.22,
          { cut: opts.cut, light: true });
      }
    }
  }

  function bellNote(t, midi, durSteps, amp, opts){
    opts = opts || {};
    var dur = Math.max(0.08, durSteps * STEP_DUR) * (durSteps <= 3 ? 0.90 : 0.96);
    var f = mtof(midi);
    var stopT = t + dur + 0.09;
    var low = !!opts.lowPower;
    var openC = clamp(opts.cut || 6400, 2200, 12000);
    var lp = bq("lowpass", openC, 0.90);
    lp.frequency.setValueAtTime(openC, t);
    lp.frequency.exponentialRampToValueAtTime(1100, t + Math.min(dur, 0.17));
    var envC = ctx.createGain();
    envC.gain.setValueAtTime(0.0001, t);
    envC.gain.exponentialRampToValueAtTime(amp * 1.30, t + 0.0025);
    envC.gain.exponentialRampToValueAtTime(amp * 0.28, t + Math.min(dur, 0.19));
    envC.gain.exponentialRampToValueAtTime(0.0007, t + dur + 0.07);
    var pOut = panNode((opts.pan || 0) * 0.5);
    /* 额外的固定低通，确保 Bell 的高频不刺耳（用户反馈） */
    var tame = bq("lowpass", 5800, 0.62);
    lp.connect(tame); tame.connect(envC); envC.connect(pOut); pOut.connect(L.bell);
    var dets = low ? [-10, 10] : [-13, 0, 13];
    var pans = low ? [-0.55, 0.55] : [-0.62, 0, 0.62];
    for(var i = 0; i < dets.length; i++){
      var o = ctx.createOscillator();
      o.setPeriodicWave(pickSawBank(f)[i % PHASE_OFFSETS.length]);
      o.frequency.value = f;
      o.detune.value = dets[i];
      var p = panNode(pans[i]);
      var vg = gainNode(1 / Math.sqrt(dets.length));
      o.connect(vg); vg.connect(p); p.connect(lp);
      o.start(t); o.stop(stopT);
      st.voiceCount++;
    }
    if(!low){
      var fmCar = sineOsc(t, f), fmMod = sineOsc(t, f * 3.0);
      var fmg = ctx.createGain();
      fmg.gain.setValueAtTime(f * 1.35, t);
      fmg.gain.exponentialRampToValueAtTime(f * 0.05, t + 0.075);
      var fcg = gainNode(0.30);
      fmMod.connect(fmg); fmg.connect(fmCar.frequency);
      fmCar.connect(fcg); fcg.connect(envC);
      fmMod.start(t); fmCar.start(t);
      fmMod.stop(stopT); fmCar.stop(stopT);
    }
  }

  function chipNote(t, midi, durSteps, amp, pan, octave){
    var dur = Math.max(0.05, durSteps * STEP_DUR);
    var f = mtof(midi + (octave || 12));
    var peak = Math.max(0.001, amp);
    var o = pulseOsc(t, f, 1);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
    g.gain.exponentialRampToValueAtTime(peak * 0.5, t + 0.06);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur + 0.03);
    var p = panNode(pan || 0);
    o.connect(g); g.connect(p); p.connect(L.chip);
    o.start(t); o.stop(t + dur + 0.05);
  }

  /* Mid-Bass：保留原 Acid 的 303 锯齿/共振低通性格，但整体下移到 E2–G3 中低音区，
     并加一层 sine sub 让它真正承担“中低音推动”而不是高频酸味。 */
  function midBassNote(t, midi, durSteps, amp, glideFrom){
    var dur = Math.max(0.05, durSteps * STEP_DUR);
    var f = mtof(midi);
    var peak = Math.max(0.001, amp);
    var cut = clamp(900 + f * 3.2, 520, 1800);
    var lp = bq("lowpass", cut, 6.5);
    lp.frequency.setValueAtTime(Math.min(sr * 0.45, cut * 1.55), t);
    lp.frequency.exponentialRampToValueAtTime(480, t + 0.13);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.0025);
    g.gain.exponentialRampToValueAtTime(peak * 0.42, t + Math.min(0.09, dur * 0.5));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.05);
    var o = sawOsc(t, f, 3);
    var sub = sineOsc(t, f * 0.5);
    var sg = gainNode(0.30);
    sub.connect(sg); sg.connect(lp);
    if(glideFrom > 0){
      o.frequency.setValueAtTime(glideFrom, t);
      o.frequency.exponentialRampToValueAtTime(f, t + 0.05);
    }
    o.connect(lp); lp.connect(g); g.connect(L.midBass);
    o.start(t); sub.start(t);
    o.stop(t + dur + 0.05); sub.stop(t + dur + 0.05);
    st.voiceCount++;
  }

  /* ============================================================
     5.10 钢琴 / 弦乐 / 合唱
     ============================================================ */
  /* v7 的「晶莹 Trance 钢琴」：FM 锤击（ratio 2）+ 三角泛音，明亮起音后迅速落回温暖延音 */
  function pianoNote(t, midi, durSteps, amp){
    var dur = STEP_DUR * durSteps * 0.96;
    var f = mtof(midi);
    var car = sineOsc(t, f);
    var mod = sineOsc(t, f * 2.0);
    var mg = ctx.createGain();
    mg.gain.setValueAtTime(f * 2.1, t);
    mg.gain.exponentialRampToValueAtTime(f * 0.04, t + 0.12);
    var tri = ctx.createOscillator();
    tri.type = "triangle"; tri.frequency.value = f;
    var triG = gainNode(0.32);
    var lp = bq("lowpass", clamp(7800 * st.filterMul, 1400, 15000), 0.72);
    lp.frequency.setValueAtTime(clamp(8200 * st.filterMul, 1600, 15000), t);
    lp.frequency.exponentialRampToValueAtTime(1450, t + Math.min(dur + 0.25, 0.65));
    var pan = panNode(clamp((midi - 69) / 28, -0.45, 0.45));
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.0022);
    g.gain.exponentialRampToValueAtTime(amp * 0.36, t + Math.min(dur, 0.28));
    g.gain.exponentialRampToValueAtTime(0.0006, t + dur + 0.26);
    mod.connect(mg); mg.connect(car.frequency);
    car.connect(lp); tri.connect(triG); triG.connect(lp);
    lp.connect(g); g.connect(pan); pan.connect(L.piano);
    var stopT = t + dur + 0.30;
    mod.start(t); car.start(t); tri.start(t);
    mod.stop(stopT); car.stop(stopT); tri.stop(stopT);
    st.voiceCount++;
  }

  /* v7 的「史诗弦乐感 Pad」：每个和弦音 2 把带限锯齿（±13 cents + 音高错位），
     慢起音 + 低通 320–5200Hz，暖而不亮，用来替换原来的 single-saw string。 */
  function stringsChord(t, notes, durSec, amp, opts){
    opts = opts || {};
    var atk = opts.attack == null ? 0.28 : opts.attack;
    var targetCut = clamp((opts.cut == null ? 4200 : opts.cut) * st.filterMul, 320, 5200);
    var lp = bq("lowpass", targetCut, 0.72);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + atk);
    g.gain.setValueAtTime(amp, t + Math.max(atk + 0.1, durSec * 0.76));
    g.gain.exponentialRampToValueAtTime(0.0008, t + durSec);
    lp.connect(g); g.connect(L.strings);
    var dets = [-13, 13], pans = [-0.68, 0.68];
    for(var i = 0; i < notes.length; i++){
      var f = mtof(notes[i]);
      var bank = pickSawBank(f);
      for(var d = 0; d < 2; d++){
        var o = ctx.createOscillator();
        o.setPeriodicWave(bank[(i + d * 2) % PHASE_OFFSETS.length]);
        o.frequency.value = f;
        o.detune.value = dets[d] + (i - 1.5) * 2.5;
        var p = panNode(pans[d]);
        var vg = gainNode(0.46);
        o.connect(vg); vg.connect(p); p.connect(lp);
        o.start(t); o.stop(t + durSec + 0.05);
        st.voiceCount++;
      }
    }
  }

  /* 中低音对位：大提琴/圆号质感的长线条（48–62），填补 Drop 中低音空档 */
  function lowCounterNote(t, midi, durSteps, amp, opts){
    opts = opts || {};
    var dur = Math.max(0.20, durSteps * STEP_DUR);
    var f = mtof(midi);
    var lp = bq("lowpass", clamp(opts.cut == null ? 1350 : opts.cut, 600, 2200), 0.78);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.055);
    g.gain.setValueAtTime(amp * 0.92, t + Math.max(0.08, dur * 0.82));
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.18);
    var pL = panNode(-0.34), pR = panNode(0.34);
    var o1 = sawOsc(t, f, 1), o2 = sawOsc(t, f, 3);
    o1.detune.value = -7; o2.detune.value = 7;
    o1.connect(pL); o2.connect(pR);
    pL.connect(lp); pR.connect(lp);
    o1.start(t); o2.start(t);
    o1.stop(t + dur + 0.2); o2.stop(t + dur + 0.2);
    var tri = ctx.createOscillator();
    tri.type = "triangle"; tri.frequency.value = f;
    var tg = gainNode(0.20);
    tri.connect(tg); tg.connect(lp);
    tri.start(t); tri.stop(t + dur + 0.2);
    st.voiceCount++;
    lp.connect(g); g.connect(L.lowCounter);
  }

  /* Pedal Point：固定的高音 C#6/F#6 脉冲，给 Drop 2 拉出纵向和声色彩 */
  function pedalNote(t, midi, durSteps, amp, opts){
    opts = opts || {};
    var dur = Math.max(0.18, durSteps * STEP_DUR);
    var f = mtof(midi);
    var o = sineOsc(t, f), o2 = sineOsc(t, f * 2);
    var lp = bq("lowpass", 7200, 0.65);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(amp, t + 0.008);
    g.gain.exponentialRampToValueAtTime(amp * 0.40, t + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur + 0.30);
    var hg = gainNode(0.14);
    o.connect(lp); o2.connect(hg); hg.connect(lp);
    var p = panNode(opts.pan == null ? 0.08 : opts.pan);
    lp.connect(g); g.connect(p); p.connect(L.pedal);
    o.start(t); o2.start(t);
    o.stop(t + dur + 0.35); o2.stop(t + dur + 0.35);
    st.voiceCount++;
  }

  /* 合唱：一个共享的 formant 滤波器组，可接 1 条（descant）或 3 条（和弦）振荡器 */
  function choirBank(t, durSec, amp, pan){
    var mix = gainNode(1);
    var f1 = bq("bandpass", 720, 6.5);
    var f2 = bq("bandpass", 1150, 7.5);
    var g1 = gainNode(0.95), g2 = gainNode(0.62);
    var sum = gainNode(1);
    mix.connect(f1); mix.connect(f2);
    f1.connect(g1); f2.connect(g2);
    g1.connect(sum); g2.connect(sum);
    var lp = bq("lowpass", 5200, 0.7);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(amp, t + 0.35);
    g.gain.setValueAtTime(amp, t + Math.max(0.4, durSec - 0.8));
    g.gain.exponentialRampToValueAtTime(0.0005, t + durSec + 0.7);
    var vib = ctx.createOscillator();
    vib.type = "sine"; vib.frequency.value = 4.7;
    var vd = gainNode(5.5);
    vib.connect(vd);
    vib.start(t); vib.stop(t + durSec + 0.8);
    var p = panNode(pan || 0);
    sum.connect(lp); lp.connect(g); g.connect(p); p.connect(L.choir);
    return { input: mix, vib: vd, stopAt: t + durSec + 0.8 };
  }

  function choirVoice(t, midi, durSec, amp, pan){
    var bank = choirBank(t, durSec, amp, pan);
    var src = sawOsc(t, mtof(midi), 1);
    bank.vib.connect(src.detune);
    src.connect(bank.input);
    src.start(t); src.stop(bank.stopAt);
  }

  function choirChord(t, notes, durSec, amp){
    var n = notes.length;
    if(!n) return;
    var bank = choirBank(t, durSec, amp, 0);
    for(var i = 0; i < n; i++){
      var src = sawOsc(t, mtof(notes[i]), (i + 1) % 5);
      bank.vib.connect(src.detune);
      src.connect(bank.input);
      src.start(t); src.stop(bank.stopAt);
    }
  }

  /* ============================================================
     5.11 效果音：Riser / Downlifter / Impact / Reverse Crash
     ============================================================ */
  function riser(t, dur, amp){
    var peak = Math.max(0.001, amp);
    var n = noise(t, dur, 0.37);
    var bp = bq("bandpass", 320, 1.1);
    bp.frequency.setValueAtTime(320, t);
    bp.frequency.exponentialRampToValueAtTime(9200, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.92);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur + 0.06);
    var p = panNode(0);
    n.connect(bp); bp.connect(g); g.connect(p); p.connect(L.fx);
    /* 音高上升锯齿层 */
    var o = sawOsc(t, 110, 0);
    o.frequency.setValueAtTime(90, t);
    o.frequency.exponentialRampToValueAtTime(880, t + dur);
    var olp = bq("lowpass", 1200, 2.5);
    olp.frequency.setValueAtTime(600, t);
    olp.frequency.exponentialRampToValueAtTime(7000, t + dur);
    var og = ctx.createGain();
    og.gain.setValueAtTime(0.0001, t);
    og.gain.exponentialRampToValueAtTime(peak * 0.35, t + dur * 0.9);
    og.gain.exponentialRampToValueAtTime(0.0004, t + dur + 0.05);
    var op = panNode(0);
    o.connect(olp); olp.connect(og); og.connect(op); op.connect(L.fx);
    o.start(t); o.stop(t + dur + 0.08);
  }

  function downlifter(t, dur, amp){
    var peak = Math.max(0.001, amp);
    var n = noise(t, dur, 0.29);
    var bp = bq("bandpass", 8200, 1.0);
    bp.frequency.setValueAtTime(8200, t);
    bp.frequency.exponentialRampToValueAtTime(260, t + dur);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
    var p = panNode(0);
    n.connect(bp); bp.connect(g); g.connect(p); p.connect(L.fx);
  }

  function impact(t, amp){
    var peak = Math.max(0.001, amp);
    var o = sineOsc(t, 96);
    o.frequency.setValueAtTime(108, t);
    o.frequency.exponentialRampToValueAtTime(34, t + 0.55);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0005, t + 0.75);
    o.connect(g); g.connect(L.fx);
    o.start(t); o.stop(t + 0.8);
    var n = noise(t, 0.5, 0.61);
    var lp = bq("lowpass", 1600, 0.8);
    var ng = ctx.createGain();
    ng.gain.setValueAtTime(0.0001, t);
    ng.gain.exponentialRampToValueAtTime(peak * 0.32, t + 0.005);
    ng.gain.exponentialRampToValueAtTime(0.0005, t + 0.5);
    n.connect(lp); lp.connect(ng); ng.connect(L.fx);
  }

  function reverseCrash(t, dur, amp){
    var peak = Math.max(0.001, amp);
    var n = noise(t, dur, 0.83);
    var hp = bq("highpass", 4600, 0.7);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + dur * 0.97);
    g.gain.exponentialRampToValueAtTime(0.0004, t + dur + 0.03);
    var p = panNode(0);
    n.connect(hp); hp.connect(g); g.connect(p); p.connect(L.fx);
  }

  function snareRollHit(t, amp, pitchUp){
    var peak = Math.max(0.001, amp);
    var n = noise(t, 0.06, (t * 3.7) % 1.2);
    var bp = bq("bandpass", 1750 + (pitchUp || 0) * 900, 0.8);
    var g = percEnv(t, peak, 0.0008, 0.06);
    n.connect(bp); bp.connect(g); g.connect(L.snare);
  }

  /* ============================================================
     5.12 曲式 / 层次决策
     ============================================================ */
  function effTier(){ return st.forcedTier >= 0 ? st.forcedTier : st.tier; }
  /* decor：加花等级 0-4。整曲模式按段落设计值；游戏模式由风险等级决定，
     但保证 Drop 至少保留 cfg.decor-2 层，避免低风险时突然“没声音”。 */
  function effDecor(cfg){
    if(st.forcedTier >= 0) return clamp(st.forcedTier, 0, 4);
    if(st.fullSong) return cfg.decor;
    return clamp(Math.max(st.tier, cfg.decor - 2), 0, 4);
  }

  function mapBar(rawBar){
    if(st.forcedSection != null && st.forcedSection >= 0){
      var sec = SECTION_SPECS[st.forcedSection];
      var off = rawBar - sec.from;
      off = ((off % sec.bars) + sec.bars) % sec.bars;
      return sec.from + off;
    }
    if(st.fullSong){
      return rawBar < TOTAL_BARS ? rawBar : -1;
    }
    return rawBar % TOTAL_BARS;
  }

  /* ============================================================
     5.13 每小节处理：换和弦 / 换层次 / 段落过门 / 持续音
     ============================================================ */
  function onBar(rawBar, t){
    var bar = mapBar(rawBar);
    if(bar < 0){ st.outroStopped = true; if(!isOffline) st.endAt = ctx.currentTime + 3.0; return; }
    var info = BAR_INFO[bar];
    if(!info) return;
    var prevSecIdx = st.sectionIdx;
    var prevPhrase = st.phraseIdx;
    st.bar = rawBar;
    st.section = info.section.id;
    st.sectionIdx = info.sectionIdx;
    st.phraseIdx = info.phraseIdx;
    st.barInPhrase = info.barInPhrase;
    st.cfg = info.chord ? info.cfg : null;
    st.chord = info.chord;
    st.decor = effDecor(info.cfg);
    st.info = info;
    var cfg = info.cfg, chord = info.chord, b = info.barInPhrase, sec = st.section;
    var buildBar = (sec === "build1" || sec === "build2") ? (bar - info.section.from) : -1;
    st.buildProg = buildBar >= 0 ? buildBar / Math.max(1, info.section.bars - 1) : 0;
    var tier = effTier();
    var decor = st.decor;
    var isSong = st.fullSong;

    /* 段落级电平 trim：把 Drop 抬高、Break/Outro 压低（真正的段落能量曲线） */
    var trim = cfg.trim == null ? 1 : cfg.trim;
    bus.sum.gain.setTargetAtTime(0.82 * trim, t, 0.035);
    /* 渐强：一条线性 ramp 覆盖整段，避免逐小节改 amp 造成的音量台阶；
       每次跨段先把 strings/choir 的自动化增益归位，防止 seek/离开 Build 2 后卡在 1.3。 */
    if(prevSecIdx !== info.sectionIdx) resetCrescendo(t);
    if(b === 0 && cfg.crescendo) setCrescendo(t, cfg.crescendo);

    /* 段落边界：滤波 / 效果 */
    if(sec === "outro"){
      bus.outroLP.frequency.setTargetAtTime(1500, t, 0.55);
    } else {
      bus.outroLP.frequency.setTargetAtTime(20000, t, 0.10);
    }

    /* Pad：持续和弦 + 16 分 gate + 滤波 */
    if(cfg.pad){
      var padCut;
      if(sec === "build1" || sec === "build2"){
        var pBase = 3000;
        var pTop = sec === "build1" ? 7200 : 7600;
        padCut = (pBase + st.buildProg * (pTop - pBase)) * st.filterMul;
      } else {
        padCut = cfg.pad.cut * st.filterMul * (0.82 + decor * 0.045);
      }
      setPadGateAt(t, cfg.pad.gate * (0.55 + decor * 0.12));
      padChord(t, chord.pad, BAR_DUR * 1.02,
        cfg.pad.amp * (sec === "break" ? 1 : (0.95 + decor * 0.02)),
        padCut,
        { attack: cfg.pad.attack == null ? 0.16 : cfg.pad.attack,
          release: cfg.pad.release == null ? 0.5 : cfg.pad.release,
          upper: (decor >= 3 && !st.lowPower && (sec === "drop1" || sec === "drop2" || sec === "climax")) });
    } else {
      setPadGateAt(t, 0.1);
    }

    /* Sub 长音 */
    if(cfg.sub){
      subNote(t, chord.sub, 15.5, cfg.sub.amp * (0.9 + decor * 0.03));
    }

    /* 弦乐铺底 / 合唱铺底（每小节换和弦） */
    if(cfg.strings){
      var strNotes = chord.pad.slice(-3).map(function(n){ return n + 12; });
      stringsChord(t, strNotes, BAR_DUR * 1.02, cfg.strings.amp, { attack: 0.30 });
    }
    if(cfg.choir){
      var chNotes = [chord.pad[chord.pad.length - 3], chord.pad[chord.pad.length - 2], chord.pad[chord.pad.length - 1]];
      choirChord(t, chNotes, BAR_DUR * 1.02, cfg.choir.amp);
    }

    /* ---------------- 鼓组律动：每小节只用一条噪声源 + 自动增益包络 ----------------
       镲片/开镲/沙锤/ride 不再逐击创建 BufferSource+Filter+Gain（每击 4~5 个节点），
       而是一小节一条连续噪声 + 包络，主线程节点创建量下降一个数量级。 */
    var drB = cfg.drums;
    if(drB){
      if(drB.hat !== "off"){
        var hatScale = drB.hatAmp * (1 + decor * 0.02);
        var hatHits = [], hp2;
        if(drB.hat === "offbeat"){
          /* 反拍 hat：只打每拍的“和”，即 16 分网格的 2/6/10/14 */
          for(hp2 = 2; hp2 < 16; hp2 += 4) hatHits.push([hp2, hatScale * (hp2 === 6 || hp2 === 14 ? 1.12 : 0.95)]);
        } else if(drB.hat === "8"){
          for(hp2 = 0; hp2 < 16; hp2 += 2) hatHits.push([hp2, hatScale * (hp2 % 4 === 0 ? 1.2 : 0.82)]);
          if(decor >= 2 && !st.lowPower){
            for(hp2 = 1; hp2 < 16; hp2 += 2) hatHits.push([hp2, hatScale * 0.30]);
          }
        } else {
          /* Drop 段：奇数小节改用 8 分镲 + 反拍 16 分 ghost，偶数小节保持 16 分，
             避免 32 小节 Drop 里完全机械重复（ChatGPT 建议的 8/16 交替）。 */
          var alt8 = (sec === "drop1" || sec === "drop2") && (b % 2 === 1);
          for(hp2 = 0; hp2 < 16; hp2++){
            if(st.lowPower && (hp2 % 2) === 1) continue;
            if(alt8 && (hp2 % 2) === 1) continue;
            var hA = hp2 % 4 === 0 ? 1.25 : (hp2 % 2 === 0 ? 0.9 : 0.50);
            if(alt8 && hp2 % 4 === 0) hA *= 1.10;
            hatHits.push([hp2, hatScale * hA]);
          }
          if(alt8 && !st.lowPower){
            for(hp2 = 3; hp2 < 16; hp2 += 4) hatHits.push([hp2, hatScale * 0.30]);
          }
        }
        if(hatHits.length){
          percNoiseBar(t, BAR_DUR + 0.04, hatHits, 1, "bandpass", 10800, null, -0.18, L.hat, 0.035);
        }
      }
      if(drB.open && decor >= 1 && !st.lowPower){
        var openHits = [];
        for(hp2 = 2; hp2 < 16; hp2 += 4) openHits.push([hp2, drB.hatAmp * 0.78]);
        percNoiseBar(t, BAR_DUR * 1.12, openHits, 1, "bandpass", 9000, null, 0.26, L.hat, 0.20);
      }
      if(drB.shaker && decor >= 2 && !st.lowPower){
        var shHits = [];
        for(hp2 = 0; hp2 < 16; hp2 += 2){
          shHits.push([hp2, (hp2 % 4 === 0 ? 0.028 : 0.017) * (sec === "drop2" ? 1.15 : 1)]);
        }
        percNoiseBar(t, BAR_DUR + 0.02, shHits, 1, "bandpass", 6200, null, 0.22, L.perc, 0.06);
      }
      if(drB.ride && decor >= 2 && !st.lowPower){
        var rHits = [];
        if(drB.ride === "off"){
          for(hp2 = 2; hp2 < 16; hp2 += 4) rHits.push([hp2, 0.065]);
        } else if(drB.ride === "8"){
          for(hp2 = 0; hp2 < 16; hp2 += 2) rHits.push([hp2, hp2 % 4 === 0 ? 0.062 : 0.036]);
        } else {
          for(hp2 = 0; hp2 < 16; hp2 += 4) rHits.push([hp2, 0.055 * (sec === "drop2" ? 1.12 : 1)]);
        }
        percNoiseBar(t, BAR_DUR + 0.05, rHits, 1, "highpass", 5600, null, 0.22, L.perc, 0.30);
      }
    }

    /* 小节级 instrument 变化：若鼓组/贝斯在同一段内被整小节停掉，用 crash/downlifter 盖住切口，
       避免「鼓突然停掉」的突兀感；跨段切换由下面的段落过门处理。 */
    var prevInfo = bar > 0 ? BAR_INFO[bar - 1] : null;
    var prevCfg = prevInfo ? prevInfo.cfg : null;
    if(prevCfg && prevInfo.sectionIdx === info.sectionIdx){
      var prevK = prevCfg.drums && prevCfg.drums.kick !== "none";
      var curK = cfg.drums && cfg.drums.kick !== "none";
      if(prevK && !curK){ crash(t, 0.18); downlifter(t, BAR_DUR * 0.6, 0.05); }
      if(prevCfg.bass && !cfg.bass){ downlifter(t, BAR_DUR * 0.5, 0.045); }
    }

    /* 段落切换过门 */
    if(prevSecIdx !== info.sectionIdx){
      if(sec === "drop1" || sec === "drop2" || sec === "climax"){
        crash(t, 0.32); impact(t, isSong ? 0.42 : 0.34);
        if(sec === "drop2" || sec === "climax"){ crash(t + STEP_DUR * 0.5, 0.22); }
      } else if(sec === "break"){
        downlifter(t, BAR_DUR * 1.7, 0.11); crash(t, 0.10);
      } else if(sec === "verse" || sec === "verseB"){
        crash(t, 0.12);
      } else if(sec === "build1" || sec === "build2"){
        crash(t, 0.10);
      } else if(sec === "outro"){
        downlifter(t, BAR_DUR * 1.5, 0.07);
      }
    } else if(b === 0 && (sec === "drop1" || sec === "drop2" || sec === "climax" || sec === "verse" || sec === "verseB")){
      /* 每个 8 小节乐句的拍点 */
      crash(t, (sec === "verse" || sec === "verseB") ? 0.10 : 0.16);
    } else if(b === 4 && (sec === "drop1" || sec === "drop2" || sec === "climax")){
      /* 乐句中点的轻 crash：让 8 小节内部也有小节级重音，而不是只有第 1 小节的 crash */
      crash(t, 0.10);
    }

    /* 段落内效果：Build 的 riser / reverse crash，Break 末的再起 */
    if(sec === "build1" || sec === "build2"){
      /* 每段 Build 只放一次 riser：16 小节从第 9 小节起，8 小节从第 1 小节起；最后 1 小节 reverse crash */
      var bLen = info.section.bars;
      if(buildBar === (bLen === 16 ? 8 : 0)){ riser(t, BAR_DUR * 8.02, 0.12); }
      if(buildBar === bLen - 1){ reverseCrash(t, BAR_DUR * 0.92, 0.16); }
    }
    /* Intro 不要 FX：只用 Kick/Hats 起拍，不铺 riser/reverse crash */

    if(sec === "break" && info.phraseIdx >= 1 && b === 6){
      riser(t, BAR_DUR * 2.0, 0.09);
    }
    /* Drop 2 后半的“升华点”：再落一次大 Crash + Impact */
    if(sec === "drop2" && info.phraseIdx === 2 && b === 0){
      impact(t, 0.40); crash(t, 0.30);
    }

    /* C#7sus4 → C#7 半拍解决（每 8 小节循环末小节 step12 起；Outro 第 7 小节同理） */
    var isCadenceBar = (chord.name === "C#7sus4" && (b === 7 || (sec === "outro" && info.phraseIdx === 1 && b === 6)));
    if(isCadenceBar){
      var tRes = t + STEP_DUR * 12;
      padChord(tRes, [49,53,56,59,61], STEP_DUR * 4.4,
        (cfg.pad ? cfg.pad.amp : 0.14) * 0.90, 3400, { attack: 0.03 });
      stabChord(tRes, [49,53,56,59], (cfg.stab ? cfg.stab.amp : 0.08) * 0.95, 4600, 0);
    }

    /* 尾奏终止：C#7sus4 → C#7 → F#m9（GLM 评审建议的完整 V7–i 收束） */
    if(sec === "outro" && info.phraseIdx === 1 && b >= 6){
      if(b === 6){
        /* 127 小节：C#7sus4 悬挂 → step12 解决；钢琴给导音 E#5 → F#5 */
        pianoNote(t + STEP_DUR * 8, n2m("E#5"), 4, 0.13);
        pianoNote(t + STEP_DUR * 12, n2m("C#5"), 4, 0.10);
        stringsChord(t, [61, 65, 68], BAR_DUR * 1.9, 0.055, { attack: 0.4 });
        crash(t, 0.10);
      } else if(b === 7){
        /* 160 小节：F#m9 全音符终止 */
        pianoNote(t, n2m("F#4"), 26, 0.12);
        pianoNote(t, n2m("C#5"), 26, 0.10);
        pianoNote(t, n2m("F#5"), 26, 0.10);
        pianoNote(t + STEP_DUR * 2, n2m("A5"), 20, 0.055);
        subNote(t, CH["F#m9"].sub, 36, 0.07);
        crash(t, 0.12);
      }
    }
  }

  /* ============================================================
     5.14 每个 16 分格的配器调度
     ============================================================ */
  function scheduleStep(step, t){
    var rawBar = Math.floor(step / STEPS_PER_BAR);
    var pos = step - rawBar * STEPS_PER_BAR;
    if(pos === 0) onBar(rawBar, t);
    if(st.outroStopped || !st.cfg) return;
    var cfg = st.cfg, chord = st.chord, sec = st.section;
    var b = st.barInPhrase, decor = st.decor, tier = effTier();
    var info = st.info;
    /* 呼吸感改为「乐句末拍加 fill」，不再中途抽掉 kick/bass（那会让鼓点停得很突兀） */

    /* ---------------- 鼓组 ---------------- */
    var dr = cfg.drums;
    if(dr.kick === "four" && (pos % 4) === 0){
      var kAmp = dr.kickAmp * (pos === 0 ? 1 : 0.94) * (0.94 + decor * 0.015);
      kick(t, kAmp, dr.kickCut, tier / 4);
    } else if(dr.kick === "half" && (pos === 0 || pos === 8)){
      /* Intro 的“心跳”半拍底鼓：只在 1、3 拍出现，给氛围段留呼吸 */
      var kAmpH = dr.kickAmp * (pos === 0 ? 1 : 0.88) * (0.94 + decor * 0.015);
      kick(t, kAmpH, dr.kickCut, tier / 4);
    } else if(dr.kick === "sync" && (pos === 0 || pos === 6 || pos === 10)){
      /* Verse B 的碎拍底鼓：0 / 6 / 10，和第 3 拍的 snare 形成切分 */
      kick(t, dr.kickAmp * (pos === 0 ? 1 : 0.86) * (0.94 + decor * 0.015), dr.kickCut, tier / 4);
    }
    if(dr.rim && (pos === 4 || pos === 12 || (b % 2 === 1 && pos === 14))){
      rim(t, (dr.rimAmp || 0.28) * (decor >= 1 ? 1 : 0.75));
    }
    if(dr.snareMode === "halftime"){
      if(pos === 8) snare(t, dr.snareAmp * (decor >= 2 ? 1 : 0.72), true);
      if(pos === 7 || pos === 14) snare(t, dr.snareAmp * 0.22, false);
    } else {
      if(dr.clap && (pos === 4 || pos === 12)){
        clap(t, dr.clapAmp * (decor >= 1 ? 1 : 0.7));
      }
      if(dr.snare && (pos === 4 || pos === 12)){
        snare(t, dr.snareAmp * (decor >= 2 ? 1 : 0.7), true);
      }
      if(dr.ghost && (pos === 7 || pos === 15)){
        snare(t, dr.snareAmp * 0.25, false);
      }
    }
    /* 镲片/开镲/ride/沙锤已在 onBar 用一条噪声包络排完整小节，这里不再逐击创建节点 */
    if(dr.snareRoll){
      var rollDo = false;
      var rollPitch = (sec === "build1" || sec === "build2") ? st.buildProg : (b / 7);
      if(dr.snareRoll === 1){ if(pos % 4 === 0) rollDo = true; }
      else if(dr.snareRoll === 2){ if(pos % 2 === 0) rollDo = true; }
      else { if(pos % 2 === 0) rollDo = true; if(pos % 4 === 3) rollDo = true; }
      if(rollDo){
        var rAmp = (0.09 + rollPitch * 0.13) * (decor >= 2 ? 1 : 0.75);
        snareRollHit(t, rAmp, rollPitch);
        if(dr.snareRoll === 3 && (pos % 4) === 3){
          snareRollHit(t + STEP_DUR * 0.5, rAmp * 0.72, rollPitch);
        }
      }
    }
    /* 乐句内的小节级 fill：第 4 小节轻 fill、第 8 小节强 fill；kick/bass 保持到最后一拍，
       用军鼓/嗵鼓盖住乐句交界，而不是突然把鼓抽掉。 */
    if(dr.fill && (b === 3 || b === 7)){
      var fStrong = (b === 7);
      var fA = fStrong ? 1 : 0.45;
      if(pos === 12){ snare(t, 0.30 * fA, true); if(fStrong) clap(t, 0.30 * fA); }
      if(pos === 13){ tom(t, 52, 0.26 * fA); }
      if(pos === 14){ snare(t, 0.36 * fA, true); tom(t, 48, 0.30 * fA); }
      if(pos === 15){ clap(t, 0.44 * fA); tom(t, 45, 0.34 * fA); }
    }

    /* ---------------- 贝斯 / Sub ---------------- */
    if(cfg.bass){
      var bm = cfg.bass;
      if(bm.mode === "off"){
        if(pos === 2 || pos === 6 || pos === 10 || pos === 14){
          var bpOff = chord.root + (pos === 14 ? 12 : 0);
          bassNote(t, bpOff, 1.45, bm.amp * (0.9 + decor * 0.02), bm.cut, {});
        }
      } else if(bm.mode === "roll"){
        if((pos % 4) !== 0){
          var bpR = chord.root;
          var accent = (pos % 4) === 2;
          /* 每 4/8 小节末的 Bass Fill：最后一拍八度+五度，制造推进而不是机械循环 */
          var bassFill = ((b === 3 || b === 7) && pos === 15);
          if(bassFill) bpR += 19;
          else if(pos >= 14) bpR += 12;
          var cutR = bm.cut * (accent ? 1.55 : ((pos % 4) === 3 ? 1.18 : 0.88)) * (0.9 + decor * 0.03);
          bassNote(t, bpR, 0.92, bm.amp * (accent ? 1.18 : (bassFill ? 1.0 : 0.9)), cutR * (bassFill ? 1.25 : 1),
            { q: 6.5, bite: accent || pos >= 14 || bassFill });
        }
      } else if(bm.mode === "long"){
        if(pos === 0) bassNote(t, chord.root, 15, bm.amp, bm.cut, { atk: 0.06 });
      }
    }

    /* ---------------- Stab（J-Trance 反拍和弦刺） ---------------- */
    if(cfg.stab && decor >= 1){
      var stabMask = cfg.stab.mask === "dense" ? STAB_DENSE
        : (cfg.stab.mask === "drop" ? STAB_DROP : STAB_SOFT);
      var hitStab = !!stabMask[pos];
      if(!hitStab && decor >= 3 && !st.lowPower && (pos === 3 || pos === 7 || pos === 11 || pos === 15)) hitStab = true;
      if(hitStab){
        stabChord(t, chord.pad, cfg.stab.amp * (decor >= 3 ? 1.08 : 1),
          3000 + decor * 450, 0, ((pos % 4) === 2 ? 0.32 : -0.32));
      }
    }

    /* ---------------- 16 分 Pluck 琶音 ---------------- */
    if(cfg.arp && decor >= 1){
      var ap = cfg.arp;
      var arp = chord.arp;
      var aIdx;
      if(ap.pat === "oct") aIdx = ARP_SEQ_OCT[pos % 16];
      else if(ap.pat === "pulse") aIdx = (pos * 3 + (b % 3)) % arp.length;
      else aIdx = ARP_SEQ[pos % 16];
      var arpMidi = arp[aIdx % arp.length];
      var panA = (pos % 4 === 0 ? -0.38 : (pos % 4 === 2 ? 0.38 : (pos % 2 === 0 ? -0.18 : 0.18)));
      arpNote(t, arpMidi, ap.amp * (0.9 + decor * 0.02), panA, (pos % 4) === 2, ap.cut);
    }

    /* ---------------- 钢琴 ---------------- */
    if(cfg.piano){
      var pn = cfg.piano;
      if(pn.mode === "theme"){
        var pEv = MELODIES[pn.table] && MELODIES[pn.table][b] ? MELODIES[pn.table][b][pos] : null;
        if(pEv) pianoNote(t, pEv.midi, pEv.dur, pn.amp * (pEv.accent ? 1.12 : 1));
      } else if(pn.mode === "arp"){
        if((pos % 2) === 0){
          var pIdx = (pos / 2) % chord.pad.length;
          var pMidi = chord.pad[pIdx] + 12;
          if(pos >= 8) pMidi += 12;
          pianoNote(t, pMidi, 1.9, pn.amp * 0.62);
        }
      } else if(pn.mode === "chords"){
        var chPat = pn.pattern || [0,3,6,10];
        if(chPat.indexOf(pos) >= 0 && !st.lowPower){
          var chDur = (pos === 0 ? 6 : 4);
          for(var pc = 0; pc < chord.pad.length; pc++){
            var pcg = (pc === chord.pad.length - 1) ? 0.55 : 0.40;
            pianoNote(t, chord.pad[pc] + 12, chDur, pn.amp * pcg);
          }
          if(pn.top) pianoNote(t, pn.top, chDur * 1.1, pn.amp * 0.30);
        }
      }
    }

    /* ---------------- M1 主旋律 / M2 对位 / M8 圣咏 / Chiptune ---------------- */
    if(cfg.lead){
      var ld = cfg.lead;
      var fromB = ld.fromBar == null ? 0 : ld.fromBar;
      var toB = ld.toBar == null ? 8 : ld.toBar;
      if(b >= fromB && b < toB){
        var lTbl = MELODIES[ld.table];
        var lEv = lTbl && lTbl[b] ? lTbl[b][pos] : null;
        if(lEv){
          var lAmp = ld.amp * (lEv.accent ? 1.12 : 1);
          var lCut = (ld.cut || 6500) * (0.86 + decor * 0.035) * st.filterMul;
          if(sec === "build1" || sec === "build2"){
            var lBase = 2800;
            var lTop = sec === "build1" ? 8400 : 8600;
            lCut = (lBase + st.buildProg * (lTop - lBase)) * st.filterMul;
          }
          var lMidi = lEv.midi + (ld.oct || 0) * 12;
          if(ld.voice === "bell"){
            bellNote(t, lMidi, lEv.dur, lAmp, { pan: lEv.accent ? -0.18 : 0.18 });
          } else if(ld.voice === "piano"){
            pianoNote(t, lMidi, lEv.dur, lAmp);
          } else if(ld.voice === "chip"){
            chipNote(t, lMidi, lEv.dur, lAmp, 0.1, 0);
          } else if(ld.voice === "wide"){
            var glideFromW = 0, glideTimeW = 0.024;
            if(st.lastLeadEndStep >= 0 && (step - st.lastLeadEndStep) <= 2){
              var prevMidiW = st.lastLeadMidi;
              var dW = Math.abs(prevMidiW - lMidi);
              if(dW <= 14 && dW >= 1){
                glideFromW = mtof(prevMidiW);
                glideTimeW = Math.min(0.075, 0.040 + dW * 0.0032);
              }
            }
            wideLeadNote(t, lMidi, lEv.dur, lAmp, {
              cut: lCut,
              harmony: !!ld.harmony,
              octave: !!(ld.octave && decor >= 3),
              glideFrom: glideFromW,
              glideTime: glideTimeW,
              accent: !!lEv.accent,
              lowPower: st.lowPower
            });
            st.lastLeadMidi = lMidi;
            st.lastLeadEndStep = step + Math.max(1, lEv.dur - 1);
          } else {
            var glideFrom = 0, glideTime = 0.024;
            if(st.lastLeadEndStep >= 0 && (step - st.lastLeadEndStep) <= 2){
              var prevMidi = st.lastLeadMidi;
              var dL = Math.abs(prevMidi - lMidi);
              if(dL <= 14 && dL >= 1){
                glideFrom = mtof(prevMidi);
                glideTime = Math.min(0.075, 0.040 + dL * 0.0032);
              }
            }
            leadNote(t, lMidi, lEv.dur, lAmp, {
              cut: lCut,
              harmony: !!ld.harmony,
              octave: !!(ld.octave && decor >= 3),
              glideFrom: glideFrom,
              glideTime: glideTime,
              accent: !!lEv.accent,
              lowPower: st.lowPower
            });
            st.lastLeadMidi = lMidi;
            st.lastLeadEndStep = step + Math.max(1, lEv.dur - 1);
          }
        }
      } else {
        st.lastLeadEndStep = -99;
      }
    }

    if(cfg.counter && decor >= 2){
      var ct = cfg.counter;
      var cFrom = ct.fromBar == null ? 0 : ct.fromBar;
      if(b >= cFrom){
        var cTbl = MELODIES[ct.table];
        var cEv = cTbl && cTbl[b] ? cTbl[b][pos] : null;
        if(cEv){
          if(ct.voice === "chip"){
            chipNote(t, cEv.midi, cEv.dur, ct.amp, 0.22, ct.oct || 0);
          } else {
            bellNote(t, cEv.midi + (ct.oct || 0) * 12, cEv.dur, ct.amp,
              { pan: (pos % 8 === 0) ? -0.22 : 0.22 });
          }
          /* Drop 2 P3：M2 双音色（钟琴 + 25% 方波低八度叠置） */
          if(ct.dual && !st.lowPower){
            chipNote(t, cEv.midi, cEv.dur, ct.amp * 0.42,
              (pos % 8 === 0) ? 0.30 : -0.30, ct.chipOct == null ? -12 : ct.chipOct);
          }
        }
      }
    }

    /* 中低音对位副旋律（Drop 1 P2+ / Drop 2）：长线条填补 48–62 空档 */
    if(cfg.lowCounter && decor >= 1){
      var lc = cfg.lowCounter;
      var lcFrom = lc.fromBar == null ? 0 : lc.fromBar;
      if(b >= lcFrom){
        var lcTbl = MELODIES[lc.table];
        var lcEv = lcTbl && lcTbl[b] ? lcTbl[b][pos] : null;
        if(lcEv){
          lowCounterNote(t, lcEv.midi, lcEv.dur, lc.amp * (lcEv.accent ? 1.08 : 1),
            { cut: lc.cut || 1350 });
        }
      }
    }

    if(cfg.descant && decor >= 3 && !st.lowPower){
      var de = cfg.descant;
      var dFrom = de.fromBar == null ? 0 : de.fromBar;
      if(b >= dFrom){
        var dTbl = MELODIES[de.table];
        var dEv = dTbl && dTbl[b] ? dTbl[b][pos] : null;
        if(dEv){
          choirVoice(t, dEv.midi, dEv.dur * STEP_DUR, de.amp, (pos % 8 === 0) ? 0.3 : -0.3);
          if(de.third){
            choirVoice(t, diatonicShift(dEv.midi, -2), dEv.dur * STEP_DUR,
              de.amp * 0.62, (pos % 8 === 0) ? -0.3 : 0.3);
          }
        }
      }
    }

    if(cfg.chip && decor >= 3 && !st.lowPower){
      var cpp = cfg.chip;
      var cpFrom = cpp.fromBar == null ? 0 : cpp.fromBar;
      if(b >= cpFrom){
        var cTbl2 = MELODIES[cpp.table];
        var cEv2 = cTbl2 && cTbl2[b] ? cTbl2[b][pos] : null;
        if(cEv2){
          chipNote(t, cEv2.midi, cEv2.dur, cpp.amp, (pos % 4 === 0 ? -0.35 : 0.35), cpp.oct || 12);
        }
      }
    }

    /* Pedal Point：固定 C#6 高音，8 分/反拍脉冲；和弦变化时它会依次成为 5/7/3/6 音 */
    if(cfg.pedal && decor >= 2 && !st.lowPower){
      var pd = cfg.pedal;
      var pdPat = pd.pattern || [2,6,10,14];
      var pdFrom = pd.fromBar == null ? 0 : pd.fromBar;
      if(b >= pdFrom && pdPat.indexOf(pos) >= 0){
        pedalNote(t, pd.midi == null ? 85 : pd.midi, 1.4, (pd.amp || 0.014) * (pos === 6 || pos === 14 ? 1.06 : 0.92), {});
      }
    }

    /* Mid-Bass：原 Acid 的 303 性格下移到 E2–G3，按段落 soft / drive / fill 三种密度
       铺到全曲合适位置；软段落只在 6/14 冒一个根音，Drop 用反拍 8 分推动。 */
    /* Trance Mid-Bass：16 分滚动，但每拍第一个 16 分留空（1/5/9/13），
       与 Bass 同音（高一个八度）；每拍最后一个 16 分（7/15）用原来的高八度音做咬合。 */
    if(cfg.midBass && decor >= 1 && !st.lowPower){
      var mb = cfg.midBass;
      var mbFrom = mb.fromBar == null ? 0 : mb.fromBar;
      if(b >= mbFrom && (pos % 4) !== 0){
        var mbMidi = chord.root + 12;
        if(pos === 7 || pos === 15) mbMidi = chord.root + 24;
        var mbAmp = mb.amp * (pos === 7 || pos === 15 ? 1.10 : 0.82);
        midBassNote(t, mbMidi, 0.55, mbAmp, 0);
      }
    }
  }

  /* ============================================================
     5.15 实时调度 / 生命周期
     ============================================================ */
  var timer = null, nextTime = 0, nextStep = 0, overNodes = [], lastResumeTry = 0, lastGainFix = 0;

  function wallNow(){
    return (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  }

  /* 卡顿恢复：用当前和弦/段落立刻补一个 pad + kick + crash，让声音马上回来，
     而不是等下一个 16 分/小节边界（这是「卡一下就无声」的关键修复）。 */
  function recoverSound(t){
    try{
      if(!st.cfg || !st.chord) return;
      var cfg = st.cfg;
      if(cfg.pad){
        var padCut = cfg.pad.cut * st.filterMul * 0.9;
        setPadGateAt(t, Math.min(0.55, cfg.pad.gate));
        padChord(t, st.chord.pad, BAR_DUR * 0.55, cfg.pad.amp * 0.85, padCut, { attack: 0.02 });
      }
      if(cfg.sub) subNote(t, st.chord.sub, 3.2, cfg.sub.amp * 0.8);
      if(cfg.drums && cfg.drums.kick === "four") kick(t, 0.52, cfg.drums.kickCut, 0.2);
      crash(t + 0.01, 0.07);
    }catch(e){}
  }

  function tick(){
    if(!st.playing) return;
    if(st.endAt && ctx.currentTime >= st.endAt){ st.endAt = 0; stop(2.4); return; }
    if(ctx.state === "closed"){ st.playing = false; if(timer){ clearInterval(timer); timer = null; } return; }
    var now = ctx.currentTime;
    if(ctx.state === "suspended" && Date.now() - lastResumeTry > 2000){
      lastResumeTry = Date.now();
      try{ var pr = ctx.resume(); if(pr && pr.catch) pr.catch(function(){}); }catch(e){}
    }
    if(ctx.state === "running" && Date.now() - lastGainFix > 4000 && bus.outGain.gain.value < 0.0002){
      lastGainFix = Date.now();
      bus.outGain.gain.cancelScheduledValues(now);
      bus.outGain.gain.setValueAtTime(Math.max(0.0002, volumeGain()), now);
    }

    /* 主线程卡顿检测：setInterval 被卡住超过 STALL_MS，就跳过积压的 16 分，
       立刻补声并进入低功耗（减少装饰层）3 秒，避免连续卡顿导致持续断音。 */
    var wn = wallNow();
    var gap = st.lastWall ? (wn - st.lastWall) : 0;
    st.lastWall = wn;
    if(gap > STALL_MS){
      st.stallCount++;
      st.lastStallMs = Math.round(gap);
      st.lowPowerUntil = now + LOW_POWER_SEC;
      var missed = (now > nextTime) ? Math.ceil((now - nextTime) / STEP_DUR) : 0;
      if(missed > 0){ nextStep += missed; nextTime += missed * STEP_DUR; }
      if(nextTime < now + 0.01) nextTime = now + 0.015;
      recoverSound(now + 0.015);
    } else if(nextTime < now - 0.04){
      /* 常规追赶：只补该补的 16 分，不要把整小节吞掉 */
      var catchN = Math.ceil((now - nextTime) / STEP_DUR);
      nextStep += catchN; nextTime += catchN * STEP_DUR;
      st.catchupCount++;
    }
    st.lowPower = now < st.lowPowerUntil;

    var tStart = wallNow();
    while(nextTime < now + LOOKAHEAD){
      scheduleStep(nextStep, Math.max(nextTime, now));
      st.step = nextStep;
      nextStep++;
      nextTime += STEP_DUR;
    }
    var cost = wallNow() - tStart;
    st.tickCost = st.tickCost ? st.tickCost * 0.9 + cost * 0.1 : cost;
    if(cost > st.tickCostMax) st.tickCostMax = cost;
    st.tickCount++;
  }

  function resetSongState(){
    st.bar = -1; st.step = 0; st.sectionIdx = -1; st.phraseIdx = -1; st.barInPhrase = -1;
    st.endAt = 0;
    st.section = "intro"; st.cfg = null; st.chord = null;
    st.outroStopped = false; st.lastLeadEndStep = -99;
    st.decor = 1;
    st.lowPower = false; st.lowPowerUntil = 0; st.lastWall = 0;
    resetCrescendo(ctx.currentTime);
  }

  function start(){
    if(st.playing) return;
    for(var oi = 0; oi < overNodes.length; oi++){ try{ overNodes[oi].stop(0); }catch(e){} }
    overNodes = [];
    st.playing = true;
    resetSongState();
    st.tier = 0; st.risk = 0;
    lastGainFix = Date.now();
    nextStep = st.startBar * STEPS_PER_BAR;
    nextTime = ctx.currentTime + 0.05;
    restartPadGateLfo(nextTime);
    bus.outroLP.frequency.setValueAtTime(20000, ctx.currentTime);
    bus.outGain.gain.cancelScheduledValues(ctx.currentTime);
    bus.outGain.gain.setValueAtTime(0.0001, ctx.currentTime);
    bus.outGain.gain.linearRampToValueAtTime(Math.max(0.0002, volumeGain()), ctx.currentTime + 0.10);
    if(timer) clearInterval(timer);
    timer = setInterval(tick, TICK_MS);
    tick();
  }

  function stop(fade){
    if(!st.playing) return;
    st.playing = false;
    if(timer){ clearInterval(timer); timer = null; }
    var t = ctx.currentTime;
    bus.outGain.gain.cancelScheduledValues(t);
    bus.outGain.gain.setValueAtTime(Math.max(0.0002, bus.outGain.gain.value || volumeGain()), t);
    bus.outGain.gain.exponentialRampToValueAtTime(0.0001, t + (fade == null ? 0.7 : fade));
  }

  function seekBar(barNum){
    var b = clamp(Math.floor(barNum), 0, TOTAL_BARS - 1);
    st.startBar = b;
    resetSongState();
    st.playing = true;
    nextStep = b * STEPS_PER_BAR;
    nextTime = ctx.currentTime + 0.05;
    restartPadGateLfo(nextTime);
    st.step = nextStep;
  }

  function setPaused(on){
    st.paused = !!on;
    var t = ctx.currentTime;
    bus.lp.frequency.setTargetAtTime(st.paused ? 780 : 20000, t, 0.09);
    bus.duck.gain.setTargetAtTime(st.paused ? 0.38 : 1, t, 0.11);
  }

  function setState(s){
    if(!st.dynamic) return;
    var r = riskOfState(s);
    var hard = 0;
    if(s){
      var hh = clamp(s.height, 0, 20), pp = clamp(s.pending, 0, 40);
      if(hh + pp >= 17) hard = 0.78;
      if(hh >= 18) hard = Math.max(hard, 0.86);
    }
    var prev = st.tier;
    st.risk = Math.max(st.risk * 0.55 + r * 0.45, hard);
    var want = 0;
    for(var i = 0; i < TIER_TH.length; i++) if(st.risk >= TIER_TH[i]) want = i + 1;
    if(want > prev) st.tier = want;
    else if(want < prev && st.risk < TIER_TH[prev - 1] - TIER_HYST) st.tier = want;
    if(st.tier - prev >= 2 && st.playing){
      var t = ctx.currentTime + 0.02;
      riser(t, 0.55, 0.075); crash(t + 0.5, 0.12);
    }
  }

  function accent(type, data){
    if(!st.playing) return;
    data = data || {};
    var t = ctx.currentTime + 0.02;
    var chordNow = st.chord || CH["F#m9"];
    if(type === "clear"){
      var n = clamp(data.lines || 1, 1, 4);
      var amp = 0.045 + n * 0.016;
      duckForAccent(t);
      for(var i = 0; i < chordNow.pad.length; i++){
        var o = sawOsc(t, mtof(chordNow.pad[i] + 12 + (data.perfect ? 12 : 0)), i);
        var g = noteEnv(t, 0.22, 0.003, amp, 0.05, 0.03);
        var p = panNode((i - 2) * 0.25);
        o.connect(g); g.connect(p); p.connect(bus.sum);
        g.connect(send.stab);
        o.start(t); o.stop(t + 0.28);
      }
      if(data.b2b || n >= 4) crash(t, 0.09);
    } else if(type === "garbage"){
      var o2 = sineOsc(t, 120);
      o2.frequency.setValueAtTime(130, t);
      o2.frequency.exponentialRampToValueAtTime(44, t + 0.32);
      var g2 = ctx.createGain();
      g2.gain.setValueAtTime(0.0001, t);
      g2.gain.exponentialRampToValueAtTime(0.14, t + 0.012);
      g2.gain.exponentialRampToValueAtTime(0.0006, t + 0.34);
      o2.connect(g2); g2.connect(bus.sum);
      o2.start(t); o2.stop(t + 0.36);
      downlifter(t, 0.5, 0.055);
      duckForAccent(t);
    } else if(type === "levelup"){
      var seq = [chordNow.pad[0] + 12, chordNow.pad[1] + 12, chordNow.pad[2] + 12, chordNow.pad[0] + 24];
      for(var k = 0; k < 4; k++){
        (function(kk){ pianoNote(t + kk * 0.055, seq[kk], 1.8, 0.11); })(k);
      }
    }
  }

  function gameOver(){
    if(!st.playing) return;
    var t = ctx.currentTime + 0.02;
    var chordNow = st.chord || CH["F#m9"];
    for(var i = 0; i < chordNow.pad.length; i++){
      var o = sawOsc(t, mtof(chordNow.pad[i] - 12), i);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.linearRampToValueAtTime(0.09, t + 0.15);
      g.gain.exponentialRampToValueAtTime(0.0006, t + 2.4);
      o.connect(g); g.connect(bus.sum); g.connect(send.pad);
      o.start(t); o.stop(t + 2.5);
      overNodes.push(o);
    }
    downlifter(t, 1.6, 0.08);
    stop(2.6);
  }

  function debug(){
    var i = st.info || BAR_INFO[Math.max(0, st.bar)] || BAR_INFO[0];
    return {
      playing: st.playing, enabled: st.enabled, paused: st.paused, dynamic: st.dynamic,
      fullSong: st.fullSong, gameMode: st.gameMode, volume: st.volume,
      bar: st.bar, step: st.step, barInPhrase: st.barInPhrase,
      section: st.section, sectionCn: i ? i.section.cn : "前奏",
      phrase: st.phraseIdx, totalBars: TOTAL_BARS, barDur: BAR_DUR,
      tier: st.tier, effTier: effTier(), decor: st.decor, risk: Math.round(st.risk * 1000) / 1000,
      chord: st.chord ? st.chord.name : "—",
      melody: st.cfg && st.cfg.lead ? st.cfg.lead.table : (st.cfg && st.cfg.piano ? st.cfg.piano.table : "—"),
      layers: st.cfg ? layerSummary(st.cfg) : {},
      mute: st.mute, voices: st.voiceCount, ctxState: ctx.state, sampleRate: sr,
      lowPower: !!st.lowPower, stalls: st.stallCount, catchups: st.catchupCount,
      lastStallMs: st.lastStallMs, tickCostMs: Math.round(st.tickCost * 100) / 100,
      tickCostMaxMs: Math.round(st.tickCostMax * 100) / 100, lookaheadMs: Math.round(LOOKAHEAD * 1000)
    };
  }

  function layerSummary(cfg){
    var out = {};
    if(cfg.pad) out.pad = 1;
    if(cfg.drums){ if(cfg.drums.kick !== "none") out.kick = 1; if(cfg.drums.hat !== "off") out.hat = 1; }
    if(cfg.bass) out.bass = 1;
    if(cfg.sub) out.sub = 1;
    if(cfg.stab) out.stab = 1;
    if(cfg.arp) out.arp = 1;
    if(cfg.lead) out.lead = 1;
    if(cfg.counter) out.counter = 1;
    if(cfg.piano) out.piano = 1;
    if(cfg.strings) out.strings = 1;
    if(cfg.choir) out.choir = 1;
    if(cfg.descant) out.descant = 1;
    if(cfg.chip) out.chip = 1;
    if(cfg.midBass) out.midBass = 1;
    if(cfg.lowCounter) out.lowCounter = 1;
    if(cfg.pedal) out.pedal = 1;
    return out;
  }

  return {
    start: start, stop: stop, seekBar: seekBar, setPaused: setPaused,
    setState: setState, accent: accent, gameOver: gameOver, debug: debug,
    setEnabled: function(on){
      st.enabled = !!on;
      if(st.enabled && st.playing) applyVolume();
      else if(!st.enabled) stop(0.5);
    },
    setVolume: function(v){ st.volume = clamp(v, 0, 1); applyVolume(); },
    setFilterMacro: function(m){ st.filterMul = clamp(m, 0.3, 1.8); },
    setDynamic: function(on){ st.dynamic = !!on; if(!st.dynamic) st.tier = 2; },
    setFullSongMode: function(on){ st.fullSong = !!on; st.gameMode = !st.fullSong; resetSongState(); },
    setGameMode: function(on){ st.gameMode = on !== false; },
    setForcedTier: function(n){ st.forcedTier = (n == null || n < 0) ? -1 : Math.floor(clamp(n, 0, 4)); },
    setForcedSection: function(id){
      if(!id){ st.forcedSection = null; return; }
      var sec = sectionById(id);
      if(!sec) return;
      st.forcedSection = SECTION_SPECS.indexOf(sec);
      resetSongState();
      seekBar(sec.from);
    },
    setStartBar: function(b){ st.startBar = clamp(Math.floor(b || 0), 0, TOTAL_BARS - 1); },
    setMute: function(m){
      if(!m) return;
      var alias = { clap: "perc", perc: "perc", ride: "perc", roll: "bass" };
      for(var k in m){
        var name = alias[k] || k;
        if(name in L) st.mute[name] = !!m[k];
      }
      applyMutes(ctx.currentTime);
    },
    setDry: function(on){
      revOut.gain.value = on ? 0 : 0.8;
      dlyOut.gain.value = on ? 0 : 0.5;
      chorusWet.gain.value = on ? 0 : 0.34;
    },
    getAnalyser: function(){ return analyser; },
    isPlaying: function(){ return st.playing; },
    scheduleOffline: function(seconds, noFade){
      st.playing = true;
      resetSongState();
      var startStep = st.startBar * STEPS_PER_BAR;
      var total = Math.min(Math.ceil(seconds / STEP_DUR), (TOTAL_BARS - st.startBar) * STEPS_PER_BAR);
      for(var s = 0; s < total; s++){
        scheduleStep(startStep + s, s * STEP_DUR);
      }
      bus.outGain.gain.setValueAtTime(0.0001, 0);
      bus.outGain.gain.linearRampToValueAtTime(volumeGain(), 0.06);
      if(!noFade){
        var endFade = Math.max(0.6, seconds - 2.2);
        bus.outGain.gain.setValueAtTime(volumeGain(), endFade);
        bus.outGain.gain.exponentialRampToValueAtTime(0.0001, Math.max(endFade + 0.1, seconds - 0.04));
      }
    },
    getScore: function(){
      var secs = [];
      for(var i = 0; i < SECTION_SPECS.length; i++){
        var s = SECTION_SPECS[i];
        var p = s.phrases[0];
        secs.push({
          id: s.id, cn: s.cn, from: s.from, bars: s.bars,
          melody: p.lead ? p.lead.table : (p.piano && p.piano.table ? p.piano.table : ""),
          counter: p.counter ? p.counter.table : "",
          voices: p.lead ? p.lead.voice : ""
        });
      }
      return { bpm: BPM, key: "F# minor", totalBars: TOTAL_BARS, barDur: BAR_DUR,
               fullSongSec: FULL_SONG_SEC, sections: secs };
    }
  };
}

/* 风险分级（沿用 v11 的手感，参数不变） */
var TIER_TH = [0.18, 0.36, 0.56, 0.76];
var TIER_HYST = 0.07;
function riskOfState(s){
  var h = clamp(s && s.height, 0, 20);
  var p = clamp(s && s.pending, 0, 40);
  var combo = clamp(s && s.combo, 0, 30);
  var lv = clamp(s && s.level, 1, 40);
  var hn = clamp((h - 4) / 12, 0, 1);
  var pn = clamp(p / 10, 0, 1);
  var cn = clamp(combo / 8, 0, 1);
  var ln = clamp((lv - 1) / 14, 0, 1);
  var r = 0.58 * hn + 0.27 * pn + 0.08 * cn + 0.07 * ln + (s && s.b2b ? 0.04 : 0);
  if(h + p >= 17) r = Math.max(r, 0.78);
  if(h >= 18) r = Math.max(r, 0.86);
  return clamp(r, 0, 1);
}

/* ============================================================
   6. 单例 / 对外 API
   ============================================================ */
var live = null;
var prefs = { volume: 0.68, dynamic: true, filterMul: 1, fullSong: false, gameMode: true };
var unlockInstalled = false;
var lastResumeTry = 0;

function installUnlockHandlers(){
  if(unlockInstalled) return;
  unlockInstalled = true;
  try{
    var kick = function(){ tryResume(false); };
    var evs = ["pointerdown", "mousedown", "touchstart", "touchend", "keydown", "click"];
    for(var i = 0; i < evs.length; i++) window.addEventListener(evs[i], kick, true);
    document.addEventListener("visibilitychange", function(){ if(!document.hidden) tryResume(true); });
  }catch(e){}
}
function tryResume(force){
  var l = ensureLive();
  if(!l) return false;
  if(l.ctx.state === "running") return true;
  var now = Date.now();
  if(!force && now - lastResumeTry < 450) return false;
  lastResumeTry = now;
  try{
    var pr = l.ctx.resume();
    if(pr && pr.then) pr.then(function(){}).catch(function(){});
  }catch(e){}
  return false;
}
function ensureLive(){
  if(live && live.ctx && live.ctx.state === "closed") live = null;
  if(live) return live;
  var AC = window.AudioContext || window.webkitAudioContext;
  if(!AC) return null;
  try{
    /* 显式 44.1kHz + playback 延迟：避免设备默认 96k/192k 时音频线程过载，
       同时更大的输出缓冲能吸收主线程卡顿（「卡一下就无声」的另一半修复）。 */
    var c = null;
    try{ c = new AC({ latencyHint: "playback", sampleRate: 44100 }); }catch(e0){}
    if(!c){
      try{ c = new AC({ latencyHint: "playback" }); }catch(e1){}
    }
    if(!c) c = new AC();
    live = {
      ctx: c,
      eng: makeEngine(c, { offline: false, fullSong: prefs.fullSong, gameMode: prefs.gameMode })
    };
    live.eng.setVolume(prefs.volume);
    live.eng.setDynamic(prefs.dynamic);
    live.eng.setFilterMacro(prefs.filterMul);
    installUnlockHandlers();
    return live;
  }catch(e){ live = null; return null; }
}

API.isSupported = function(){ return !!(window.AudioContext || window.webkitAudioContext); };
API.isPlaying = function(){ return !!(live && live.eng.isPlaying()); };
API.getAnalyser = function(){ return live ? live.eng.getAnalyser() : null; };
API.getFullSongSeconds = function(){ return FULL_SONG_SEC; };
API.getBarDur = function(){ return BAR_DUR; };
API.getTotalBars = function(){ return TOTAL_BARS; };
API.resume = function(){ return tryResume(true); };

API.start = function(){
  var l = ensureLive();
  if(!l) return false;
  tryResume(true);
  l.eng.start();
  return true;
};
API.stop = function(){ if(live) live.eng.stop(0.7); };
API.seekBar = function(bar){ if(live){ tryResume(true); live.eng.seekBar(bar); } };
API.setStartBar = function(bar){ if(live) live.eng.setStartBar(bar); };
API.setFullSongMode = function(on){
  prefs.fullSong = !!on;
  prefs.gameMode = !prefs.fullSong;
  if(live){
    live.eng.setFullSongMode(prefs.fullSong);
    live.eng.setGameMode(prefs.gameMode);
  }
};
API.setGameMode = function(on){
  prefs.gameMode = on !== false;
  if(live){ live.eng.setGameMode(prefs.gameMode); live.eng.setFullSongMode(!prefs.gameMode); }
};
API.setEnabled = function(on){
  if(on){
    var l = ensureLive(); if(!l) return;
    tryResume(true);
    l.eng.setEnabled(true);
    if(!l.eng.isPlaying()) l.eng.start();
    tryResume(false);
  } else if(live){
    live.eng.setEnabled(false);
  }
};
API.setVolume = function(v){ prefs.volume = clamp(v, 0, 1); if(live) live.eng.setVolume(prefs.volume); };
API.setFilterMacro = function(m){ prefs.filterMul = clamp(m, 0.3, 1.8); if(live) live.eng.setFilterMacro(prefs.filterMul); };
API.setPaused = function(on){ if(!on) tryResume(false); if(live) live.eng.setPaused(!!on); };
API.setDynamic = function(on){ prefs.dynamic = !!on; if(live) live.eng.setDynamic(prefs.dynamic); };
API.setState = function(s){ if(live) live.eng.setState(s); };
API.accent = function(type, data){ if(live) live.eng.accent(type, data); };
API.gameOver = function(){ if(live) live.eng.gameOver(); };
API.setForcedSection = function(s){ if(live) live.eng.setForcedSection(s); };
API.setForcedTier = function(n){ if(live) live.eng.setForcedTier(n); };
API.setMute = function(m){ if(live) live.eng.setMute(m); };
API.setDry = function(on){ if(live) live.eng.setDry(on); };

API.debug = function(){
  if(!live) return { playing: false, supported: API.isSupported(), barDur: BAR_DUR, totalBars: TOTAL_BARS, version: 12 };
  var d = live.eng.debug();
  d.supported = true;
  return d;
};

/* 编排数据（试听页 / 文档 / 校验脚本用） */
API.getScore = function(){ return buildPublicScore(); };
API.getSections = function(){ return buildPublicScore().sections; };
API.getMelodyNames = function(){ var a = []; for(var k in MELODIES) a.push(k); return a; };
API.getMelody = function(name){
  var m = MELODIES[name];
  if(!m) return null;
  var out = [];
  for(var b = 0; b < 8; b++){
    var row = [];
    for(var p = 0; p < 16; p++){
      var ev = m[b][p];
      if(ev) row.push([p, ev.midi, ev.dur, ev.accent ? 1 : 0]);
    }
    out.push(row);
  }
  return out;
};
API.getChordBank = function(name){
  var map = { A: BANK_A, A2: BANK_A2, A3: BANK_A3, B: BANK_B, C: BANK_C, INTRO: BANK_INTRO, OUTRO: BANK_OUTRO };
  var bank = map[name];
  if(!bank) return null;
  var out = [];
  for(var i = 0; i < bank.length; i++){
    out.push({ name: bank[i].name, root: bank[i].root, sub: bank[i].sub,
               pad: bank[i].pad, arp: bank[i].arp });
  }
  return out;
};
API.getBarMap = function(){
  var out = [];
  for(var i = 0; i < BAR_INFO.length; i++){
    var bi = BAR_INFO[i];
    var b = bi.barInPhrase, cfg = bi.cfg;
    var ld = cfg.lead, ct = cfg.counter, cp = cfg.chip, de = cfg.descant;
    var leadActive = !!(ld && b >= (ld.fromBar == null ? 0 : ld.fromBar) &&
                        b < (ld.toBar == null ? 8 : ld.toBar));
    var counterActive = !!(ct && b >= (ct.fromBar == null ? 0 : ct.fromBar));
    var chipActive = !!(cp && b >= (cp.fromBar == null ? 0 : cp.fromBar));
    var descantActive = !!(de && b >= (de.fromBar == null ? 0 : de.fromBar));
    out.push({
      bar: i, section: bi.section.id, sectionCn: bi.section.cn,
      phrase: bi.phraseIdx, barInPhrase: b,
      chord: bi.chord.name, chordRoot: bi.chord.root, chordPad: bi.chord.pad,
      bank: bankIdOf(cfg.bank),
      melody: leadActive ? ld.table : "",
      melodyVoice: leadActive ? ld.voice : "",
      counter: counterActive ? ct.table : "",
      piano: cfg.piano ? (cfg.piano.mode === "theme" ? (cfg.piano.table || "theme") : cfg.piano.mode) : "",
      chip: chipActive ? cp.table : "",
      descant: descantActive ? de.table : "",
      lowCounter: cfg.lowCounter ? cfg.lowCounter.table : "",
      pedal: cfg.pedal ? 1 : "",
      decor: cfg.decor
    });
  }
  return out;
};
/* 导出 MIDI 可编辑事件：与调度器使用同一份 BAR_INFO/素材，
   每个乐器一条轨，方便在 DAW 里改鼓组/贝斯/旋律。 */
API.getMidiTracks = function(){
  var TICKS_PER_16 = 120, TICKS_PER_BAR = 1920;
  var tracks = [];
  function track(name, ch, prog){
    var t = { name: name, channel: ch, program: prog, notes: [] };
    tracks.push(t); return t;
  }
  function push(tr, bar, step, midi, durSteps, vel){
    midi = clamp(Math.round(midi), 0, 127);
    if(midi <= 0) return;
    tr.notes.push({ tick: bar * TICKS_PER_BAR + step * TICKS_PER_16,
                    dur: Math.max(1, Math.round(durSteps * TICKS_PER_16)),
                    midi: midi, vel: clamp(Math.round(vel), 1, 127) });
  }
  var drums = track("Drums", 9, 0);
  var bass = track("Bass", 0, 38);
  var midBass = track("MidBass", 1, 87);
  var pad = track("Pad", 2, 89);
  var strings = track("Strings", 3, 48);
  var lead = track("Lead", 4, 81);
  var counter = track("Counter M2", 5, 10);
  var chip = track("Chip", 6, 80);
  var descant = track("Descant M8", 7, 52);
  var piano = track("Piano", 8, 0);
  var arp = track("Arp", 10, 81);

  for(var i = 0; i < TOTAL_BARS; i++){
    var info = BAR_INFO[i], cfg = info.cfg, chord = info.chord, b = info.barInPhrase;
    if(!cfg || !chord) continue;
    var dr = cfg.drums;
    if(dr){
      var kicks = [];
      if(dr.kick === "four") kicks = [0,4,8,12];
      else if(dr.kick === "half") kicks = [0,8];
      else if(dr.kick === "sync") kicks = [0,6,10];
      for(var k = 0; k < kicks.length; k++) push(drums, i, kicks[k], 36, 0.25, 118);
      if(dr.clap && (dr.snareMode !== "halftime")){ push(drums,i,4,39,0.2,104); push(drums,i,12,39,0.2,104); }
      if(dr.snare && (dr.snareMode !== "halftime")){ push(drums,i,4,38,0.2,100); push(drums,i,12,38,0.2,100); }
      if(dr.snareMode === "halftime") push(drums,i,8,38,0.25,105);
      if(dr.rim){ push(drums,i,4,37,0.15,90); push(drums,i,12,37,0.15,90); if(b % 2 === 1) push(drums,i,14,37,0.12,72); }
      var hats = [];
      if(dr.hat === "offbeat") hats = [2,6,10,14];
      else if(dr.hat === "8") hats = [0,2,4,6,8,10,12,14];
      else if(dr.hat === "16") hats = [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15];
      for(var h = 0; h < hats.length; h++) push(drums,i,hats[h],42,0.12,hats[h]%4===0?78:62);
      if(dr.open) for(var o = 2; o < 16; o += 4) push(drums,i,o,46,0.22,70);
      if(dr.ride){
        var rides = dr.ride === "off" ? [2,6,10,14] : (dr.ride === "8" ? [0,2,4,6,8,10,12,14] : [0,4,8,12]);
        for(var r = 0; r < rides.length; r++) push(drums,i,rides[r],51,0.2,66);
      }
      if(dr.shaker) for(var sh = 0; sh < 16; sh += 2) push(drums,i,sh,70,0.1,45);
    }
    if(cfg.bass){
      var bc = cfg.bass;
      if(bc.mode === "long") push(bass,i,0,chord.root,15,88);
      else {
        var bSteps = bc.mode === "roll" ? [1,2,3,5,6,7,9,10,11,13,14,15] : [2,6,10,14];
        for(var bs = 0; bs < bSteps.length; bs++){
          var st = bSteps[bs], bm = chord.root + ((bc.mode === "off" && st === 14) ? 12 : 0);
          push(bass,i,st,bm,1.4,bs % 2 === 0 ? 96 : 82);
        }
      }
    }
    if(cfg.midBass){
      for(var mb = 0; mb < 16; mb++){
        if(mb % 4 === 0) continue;
        push(midBass,i,mb,chord.root + 12 + ((mb === 7 || mb === 15) ? 12 : 0),0.5,mb===7||mb===15?80:64);
      }
    }
    if(cfg.pad) for(var pn = 0; pn < chord.pad.length; pn++) push(pad,i,0,chord.pad[pn],15.5,72);
    if(cfg.strings) for(var sn = 0; sn < chord.pad.length; sn++) push(strings,i,0,chord.pad[sn],15,60);
    if(cfg.choir) for(var cn = 0; cn < chord.pad.length; cn++) push(descant,i,0,chord.pad[cn],15,52);
    function addMelody(cfgObj, tr, extraOct){
      if(!cfgObj) return;
      var fromB = cfgObj.fromBar == null ? 0 : cfgObj.fromBar;
      var toB = cfgObj.toBar == null ? 8 : cfgObj.toBar;
      if(b < fromB || b >= toB) return;
      var tbl = MELODIES[cfgObj.table];
      if(!tbl || !tbl[b]) return;
      for(var st2 = 0; st2 < 16; st2++){
        var ev = tbl[b][st2];
        if(!ev) continue;
        push(tr, i, st2, ev.midi + (cfgObj.oct || 0) * 12 + (extraOct || 0), ev.dur, ev.accent ? 108 : 88);
      }
    }
    addMelody(cfg.lead, lead, 0);
    addMelody(cfg.counter, counter, 0);
    addMelody(cfg.chip, chip, 0);
    addMelody(cfg.descant, descant, 0);
    if(cfg.piano && cfg.piano.mode === "chords"){
      for(var pc = 0; pc < chord.pad.length; pc++) push(piano,i,0,chord.pad[pc],15,55);
    }
    if(cfg.arp) for(var ap = 0; ap < chord.pad.length; ap++) push(arp,i,0,chord.pad[ap],4,45);
  }
  return { bpm: BPM, totalBars: TOTAL_BARS, ppq: 480, tracks: tracks };
};

/* 导出逐小节鼓组 Pattern（0/1 网格），供图案编辑器读取/写回；不含 fill/riser/crash 自动化。 */
API.getDrumPatterns = function(){
  var instruments = ["kick","clap","snare","closedHat","openHat","ride","rim","shaker"];
  var patterns = [];
  function empty(){ var o = {}; for(var i=0;i<instruments.length;i++) o[instruments[i]] = [0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0]; return o; }
  for(var i = 0; i < TOTAL_BARS; i++){
    var info = BAR_INFO[i], cfg = info.cfg, dr = cfg && cfg.drums;
    var steps = empty();
    if(dr){
      var kicks = dr.kick === "four" ? [0,4,8,12] : (dr.kick === "half" ? [0,8] : (dr.kick === "sync" ? [0,6,10] : []));
      for(var k=0;k<kicks.length;k++) steps.kick[kicks[k]] = 1;
      if(dr.snareMode === "halftime"){ steps.snare[8] = 1; }
      else {
        if(dr.clap){ steps.clap[4]=1; steps.clap[12]=1; }
        if(dr.snare){ steps.snare[4]=1; steps.snare[12]=1; }
      }
      if(dr.rim){ steps.rim[4]=1; steps.rim[12]=1; if(info.barInPhrase % 2 === 1) steps.rim[14]=1; }
      var hats = dr.hat === "offbeat" ? [2,6,10,14] : (dr.hat === "8" ? [0,2,4,6,8,10,12,14] : (dr.hat === "16" ? [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15] : []));
      for(var h=0;h<hats.length;h++) steps.closedHat[hats[h]] = 1;
      if(dr.open) for(var o=2;o<16;o+=4) steps.openHat[o] = 1;
      if(dr.ride){ var rides = dr.ride === "off" ? [2,6,10,14] : (dr.ride === "8" ? [0,2,4,6,8,10,12,14] : [0,4,8,12]); for(var r=0;r<rides.length;r++) steps.ride[rides[r]] = 1; }
      if(dr.shaker) for(var sh=0;sh<16;sh+=2) steps.shaker[sh] = 1;
    }
    patterns.push({
      bar: i, section: info.section.id, sectionCn: info.section.cn,
      phrase: info.phraseIdx, barInPhrase: info.barInPhrase,
      steps: steps
    });
  }
  return { bpm: BPM, totalBars: TOTAL_BARS, instruments: instruments, patterns: patterns };
};

/* 导出逐小节“乐音”音符，供 Pattern 编辑器的 Piano Roll 使用。 */
API.getPitchedPatterns = function(){
  var tracks = [
    { id: "bass", label: "Bass", lo: 28, hi: 55 },
    { id: "sub", label: "Sub", lo: 20, hi: 48 },
    { id: "midBass", label: "MidBass", lo: 43, hi: 72 },
    { id: "pad", label: "Pad", lo: 40, hi: 88 },
    { id: "stab", label: "Stab", lo: 40, hi: 88 },
    { id: "arp", label: "Arp", lo: 48, hi: 96 },
    { id: "lead", label: "Lead", lo: 60, hi: 96 },
    { id: "counter", label: "Counter M2", lo: 60, hi: 94 },
    { id: "chip", label: "Chip", lo: 72, hi: 100 },
    { id: "descant", label: "Descant M8", lo: 60, hi: 92 },
    { id: "piano", label: "Piano", lo: 40, hi: 88 },
    { id: "strings", label: "Strings", lo: 45, hi: 90 },
    { id: "choir", label: "Choir", lo: 45, hi: 90 },
    { id: "lowCounter", label: "LowCounter", lo: 40, hi: 70 },
    { id: "pedal", label: "Pedal", lo: 75, hi: 96 }
  ];
  var notes = [];
  function add(bar, track, step, midi, dur, vel){
    midi = Math.round(midi);
    if(midi < 1 || midi > 127) return;
    notes.push({ bar: bar, track: track, step: step, midi: midi, dur: Math.max(0.25, dur), vel: Math.round(vel) });
  }
  function melody(cfgObj, track, b){
    if(!cfgObj) return;
    var fromB = cfgObj.fromBar == null ? 0 : cfgObj.fromBar;
    var toB = cfgObj.toBar == null ? 8 : cfgObj.toBar;
    var tbl = MELODIES[cfgObj.table];
    if(!tbl || b < fromB || b >= toB || !tbl[b]) return;
    for(var st = 0; st < 16; st++){
      var ev = tbl[b][st];
      if(ev) add(currentBar, track, st, ev.midi + (cfgObj.oct || 0) * 12, ev.dur, ev.accent ? 108 : 88);
    }
  }
  var currentBar = 0;
  for(var i = 0; i < TOTAL_BARS; i++){
    currentBar = i;
    var info = BAR_INFO[i], cfg = info.cfg, chord = info.chord, b = info.barInPhrase;
    if(!cfg || !chord) continue;
    if(cfg.bass){
      var bc = cfg.bass;
      if(bc.mode === "long") add(i,"bass",0,chord.root,15,88);
      else {
        var bSteps = bc.mode === "roll" ? [1,2,3,5,6,7,9,10,11,13,14,15] : [2,6,10,14];
        for(var bs = 0; bs < bSteps.length; bs++){
          var st2 = bSteps[bs];
          add(i,"bass",st2,chord.root + ((bc.mode === "off" && st2 === 14) ? 12 : 0),1.4,bs % 2 === 0 ? 96 : 82);
        }
      }
    }
    if(cfg.sub) add(i,"sub",0,chord.sub,15,70);
    if(cfg.midBass){
      for(var mb = 0; mb < 16; mb++){
        if(mb % 4 === 0) continue;
        add(i,"midBass",mb,chord.root + 12 + ((mb === 7 || mb === 15) ? 12 : 0),0.5,mb===7||mb===15?80:64);
      }
    }
    if(cfg.pad) for(var pn = 0; pn < chord.pad.length; pn++) add(i,"pad",0,chord.pad[pn],15,68);
    if(cfg.strings) for(var sn = 0; sn < chord.pad.length; sn++) add(i,"strings",0,chord.pad[sn],15,58);
    if(cfg.choir) for(var cn = 0; cn < chord.pad.length; cn++) add(i,"choir",0,chord.pad[cn],15,52);
    if(cfg.stab){
      var stabSteps = [2,6,10,14];
      for(var ss = 0; ss < chord.pad.length; ss++) for(var sp = 0; sp < stabSteps.length; sp++) add(i,"stab",stabSteps[sp],chord.pad[ss],0.5,62);
    }
    if(cfg.arp){
      for(var as = 0; as < 16; as += 2) add(i,"arp",as,chord.pad[as % chord.pad.length] + 12,1,48);
    }
    if(cfg.lowCounter && cfg.lowCounter.table){
      var lt = MELODIES[cfg.lowCounter.table];
      if(lt && lt[b]) for(var ls = 0; ls < 16; ls++) if(lt[b][ls]) add(i,"lowCounter",ls,lt[b][ls].midi,lt[b][ls].dur,lt[b][ls].accent?96:72);
    }
    if(cfg.pedal){
      var pdSteps = cfg.pedal.pattern || [2,6,10,14];
      for(var ps = 0; ps < pdSteps.length; ps++) add(i,"pedal",pdSteps[ps],cfg.pedal.midi == null ? 85 : cfg.pedal.midi,1.4,62);
    }
    melody(cfg.lead, "lead", b);
    melody(cfg.counter, "counter", b);
    melody(cfg.chip, "chip", b);
    melody(cfg.descant, "descant", b);
    if(cfg.piano){
      if(cfg.piano.mode === "chords"){
        for(var pc = 0; pc < chord.pad.length; pc++) add(i,"piano",0,chord.pad[pc],15,55);
      } else if(cfg.piano.mode === "theme" && cfg.piano.table){
        var pt = MELODIES[cfg.piano.table];
        if(pt && pt[b]) for(var ps = 0; ps < 16; ps++) if(pt[b][ps]) add(i,"piano",ps,pt[b][ps].midi,pt[b][ps].dur,pt[b][ps].accent?100:82);
      }
    }
  }
  return { tracks: tracks, notes: notes };
};

function bankIdOf(bank){
  if(bank === BANK_A) return "A";
  if(bank === BANK_A2) return "A2";
  if(bank === BANK_A3) return "A3";
  if(bank === BANK_B) return "B";
  if(bank === BANK_C) return "C";
  if(bank === BANK_INTRO) return "INTRO";
  if(bank === BANK_OUTRO) return "OUTRO";
  return "?";
}

function chordNames(bank){
  var out = [];
  for(var i = 0; i < bank.length; i++) out.push(bank[i].name);
  return out;
}
function layerNamesOf(cfg){
  var out = [];
  if(cfg.drums && cfg.drums.kick !== "none") out.push("kick");
  if(cfg.drums && cfg.drums.hat !== "off") out.push("hat");
  if(cfg.drums && cfg.drums.clap) out.push("clap");
  if(cfg.drums && cfg.drums.snareRoll) out.push("snare-roll");
  if(cfg.bass) out.push("bass:" + cfg.bass.mode);
  if(cfg.sub) out.push("sub");
  if(cfg.pad) out.push("pad");
  if(cfg.stab) out.push("stab");
  if(cfg.arp) out.push("arp");
  if(cfg.piano) out.push("piano:" + cfg.piano.mode);
  if(cfg.lead) out.push(cfg.lead.voice + ":" + cfg.lead.table);
  if(cfg.counter) out.push("counter:" + cfg.counter.voice + ":" + cfg.counter.table);
  if(cfg.descant) out.push("descant:" + cfg.descant.table);
  if(cfg.chip) out.push("chip:" + cfg.chip.table);
  if(cfg.midBass) out.push("midBass");
  if(cfg.strings) out.push("strings");
  if(cfg.choir) out.push("choir");
  if(cfg.lowCounter) out.push("lowCounter");
  if(cfg.pedal) out.push("pedal");
  return out;
}
function buildPublicScore(){
  var secs = [];
  for(var i = 0; i < SECTION_SPECS.length; i++){
    var s = SECTION_SPECS[i];
    var phrases = [];
    for(var p = 0; p < s.phrases.length; p++){
      var cfg = s.phrases[p];
      phrases.push({
        bars: p * 8 + 1 + "–" + (p * 8 + 8),
        chords: chordNames(cfg.bank),
        decor: cfg.decor,
        layers: layerNamesOf(cfg),
        melody: cfg.lead ? (cfg.lead.voice + " · " + cfg.lead.table) : "",
        counter: cfg.counter ? (cfg.counter.voice + " · " + cfg.counter.table) : "",
        piano: cfg.piano ? (cfg.piano.mode + (cfg.piano.table ? " · " + cfg.piano.table : "")) : ""
      });
    }
    secs.push({
      id: s.id, cn: s.cn, fromBar: s.from + 1, bars: s.bars,
      melody: s.phrases[0].lead ? s.phrases[0].lead.table : (s.phrases[0].piano && s.phrases[0].piano.table ? s.phrases[0].piano.table : "—"),
      phrases: phrases
    });
  }
  return {
    title: "方块狂潮 · J-Trance 完整曲",
    version: 12, bpm: BPM, key: "F# minor", barDur: BAR_DUR,
    totalBars: TOTAL_BARS, fullSongSec: FULL_SONG_SEC,
    structure: "Intro 16 → Verse A 16 → Verse B 16 → Build1 8 → Drop1 32 → Break 16 → Build2 16 → Drop2 32 → Climax 32 → Outro 16",
    sections: secs
  };
}

/* ============================================================
   7. 离线渲染
   ============================================================ */
function resolveSection(name){
  if(!name) return null;
  var map = { drop: "drop1", drive: "drop2", climax: "climax", build: "build1", break: "break", intro: "intro", verse: "verse", verseB: "verseB", outro: "outro", build2: "build2", drop1: "drop1", drop2: "drop2" };
  return sectionById(map[name] || name);
}

API.renderBuffer = function(seconds, opt){
  opt = opt || {};
  var OAC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if(!OAC) return Promise.reject(new Error("no OfflineAudioContext"));
  var sr = opt.sampleRate || 44100;
  var sec = opt.section ? resolveSection(opt.section) : null;
  var startBar = opt.startBar != null ? clamp(Math.floor(opt.startBar), 0, TOTAL_BARS - 1) : (sec ? sec.from : 0);
  var isFull = !!opt.fullSong || !!sec;
  var remainSec = (TOTAL_BARS - startBar) * BAR_DUR + TAIL;
  var target = clamp(seconds || remainSec, 1, 420);
  var dur = Math.min(target, remainSec);
  var c = new OAC(2, Math.ceil(dur * sr), sr);
  var eng = makeEngine(c, {
    volume: opt.volume == null ? 0.85 : opt.volume,
    offline: true,
    fullSong: isFull,
    gameMode: false,
    startBar: startBar
  });
  eng.setEnabled(true);
  if(opt.tier != null && opt.tier >= 0) eng.setForcedTier(opt.tier);
  if(opt.mute) eng.setMute(opt.mute);
  if(opt.dry) eng.setDry(true);
  if(opt.filterMul != null) eng.setFilterMacro(opt.filterMul);
  eng.scheduleOffline(dur, !!opt.noFade);
  return c.startRendering();
};

API.renderOffline = function(seconds, opt){
  opt = opt || {};
  return API.renderBuffer(seconds, opt).then(function(buf){
    var ch0 = buf.getChannelData(0), ch1 = buf.getChannelData(1);
    var peak = 0, sum = 0, n = ch0.length;
    var per = [], segSum = 0, segN = 0, step = Math.floor(buf.sampleRate);
    for(var i = 0; i < n; i++){
      var v = (ch0[i] + ch1[i]) * 0.5;
      var av = v < 0 ? -v : v;
      if(av > peak) peak = av;
      sum += v * v; segSum += v * v; segN++;
      if(i % step === step - 1){ per.push(Math.sqrt(segSum / Math.max(1, segN))); segSum = 0; segN = 0; }
    }
    if(segN > 0) per.push(Math.sqrt(segSum / segN));
    return { duration: buf.duration, rms: Math.sqrt(sum / Math.max(1, n)), peak: peak, perSecond: per };
  });
};

/* 兼容旧试听页的接口别名（不改变 v12 行为） */
API.setLeadVariant = function(){};
API.setLeadTone = function(){};
API.setLeadMode = function(){};
API.setHardness = function(v){ prefs.filterMul = 0.85 + clamp(v == null ? 0.75 : v, 0, 1) * 0.3; if(live) live.eng.setFilterMacro(prefs.filterMul); };
API.getSectionList = function(){ return buildPublicScore().sections; };

window.BlockfallBGM = API;
})();

