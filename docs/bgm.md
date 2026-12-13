# 背景音乐 · J-Trance（v14 现行；v12 细节为历史）

> **2026-12-10 现状：生产已切 v14 混合版**（176 小节 / 9 段 / 5:05，`version 14` / `rev 14.0-hybrid`）。
> 本文以下的 v12 细节保留为历史记录；v14 的差异（Build/Drop 鼓组、尾奏、crystal、游戏循环、无 Choir）见
> [`交接/HANDOFF-20261210-bgm-consolidation.md`](交接/HANDOFF-20261210-bgm-consolidation.md)。
> v12/v13 的编排、MIDI、Pattern 编辑器、设计规格已归档到 `docs/交接/已过时/`。

> **2026-12-02 更新**：玩家页 BGM 已重编为 **J-Trance v12 完整曲**（140 BPM / F# 小调 / **200 小节 ≈ 5:46**）。
> v12 是重新编排的完整作品：8/16/32 小节成句的曲式、12 条旋律表（v7 四套主题改编 + Qwen 对位 + M6 低音对位 + M8/M3END + Drop 终止变体）、
> 19 条合成器轨道（新增中低音对位、Pedal Point）、Drop 逐 8 小节加层，母带峰值预算 < 0.95（不靠推音量换响度）。
> 编排细节（每段用哪些旋律/音色）见 [`交接/已过时/bgm-arrangement-v12.md`](交接/已过时/bgm-arrangement-v12.md)（v12 历史，已归档）；
> 旧 v11（208 小节）已被替换，历史记录见 `_debug/jtrance/report.md`。

> 纯 Web Audio 现场合成，不加载任何音频文件。可在游戏内跟随局势动态加花，
> 也可以在试听页直接从头到尾听完整作品 / 导出 WAV。

## 文件

| 文件 | 作用 |
|---|---|
| `src/shared/bgm.js` | v14 配乐引擎：合成器、16 分时钟排程、曲式/层次调度、风险分级、离线渲染。IIFE，只暴露 `window.BlockfallBGM` |
| `src/shared/engine.js` | 桥接（`syncBgm` / `bgmTick` / `bgmAccent` / `bgmEndMusic`）+ 生命周期钩子 + 设置项持久化 |
| `src/pages/player/index.tpl.html` | 设置里的「背景音乐 / 音乐音量 / 动态配乐」三项 |
| `demo/J-Trance完整版.html` | 单文件试听页：播放完整曲、曲式导航、实时状态、分层试听、导出 WAV |
| `docs/交接/已过时/bgm-arrangement-v12.md` | v12 逐段旋律/音色编排（已归档，仅历史） |

实验室页 / 挖掘挑战页**不加载** `bgm.js`；引擎里的每个调用都经 `bgmApi()` 守卫，
`window.BlockfallBGM` 不存在时全部 no-op，所以这两个页面行为不变。

## 音乐设计（速览）

- **速度 / 调性**：140 BPM，F# 小调（自然小调；V7 处允许 E# 导音）。
- **曲式**：Intro 16 → Verse A 16 → Verse B 16 → Build 1 8 → Drop 1 32 → Break 16 → Build 2 16 → Drop 2 32 → Climax 32 → Outro 16 = **200 小节 ≈ 5:46**。
  所有段落长度为 8 的倍数，乐句固定 8 小节；段落边界都有过门事件（riser / impact / crash / fill）。
  乐句内部：第 4 小节轻 fill + 轻 crash、第 8 小节强 fill；kick/bass 不再在小节中途抽掉。
  Break 的 strings/choir 渐强改为**整段 24 小节的线性 ramp**（不再逐小节改 amp）。
- **和弦**：沿用 **v7 版主段进行** CH_A = `F#m9 · Dmaj9 · Aadd9/C# · E6 · Dmaj7 · Eadd9 · C#m7 · F#m9`；
  Drop 2 前半用 CH_A3（第 7 小节 C#7，给 cyber 的 E# 导音）；Break / Outro 用 v7 Break 进行
  `Dmaj9 · Eadd9 · F#m11 · Aadd9/C# · Bm9 · C#m7 · Dmaj9 · C#7sus4`。
  maj9 / add9 / 7sus4 日系色彩；CH_C/OUTRO 的 C#7sus4 在末拍解决到 C#7（E# 导音）。
- **旋律**（**主旋律改编自 v7 版 4 套主题**，详见编排文档）：
  - **M1 星轨电光**（v7 nhato）：Drop 1 主旋律，切分跃动 + 16 分呼吸，**v7 Electro Tech Lead**；
  - **M1b 异界脉冲**（v7 cyber）：Drop 2 P1–P2 主旋律，Tech-Trance 脉冲 + E# 导音；
  - **M1c 升华**（v7 LEAD_CLIMAX_LIFT）：Drop 2 P3–P4 高音区爆发变奏，**Wide Saw** 主音；
  - **M1END / M1CEND**：Drop 1 最后一小节收到 A、Drop 2 最后一小节收到 C#，去掉原表尾的弱起音；
  - **M2 回声**（Qwen3.8 Omni Flash）：**v7 Crystal FM Lead** 对位，不占强拍、0 长音掩蔽；Build 1/2、Break、Outro P2 参与多旋律融合；
  - **M3 苍穹残响 · Break**（v7 LEAD_BREAK）：Break 钢琴主题 / Outro 钢琴；
  - **M3T 苍穹残响**（v7 taishi）：Outro 钟琴长线条；
  - **M7 黎明跃迁**（v7 otographic）：Verse 16 小节钟琴主题 + 25% 方波 Chip 叠层；
  - **M8 圣咏**：合唱/弦乐长音对位，Drop 2 P2 进入，P4 加三度下方第二声部，Outro P2 再现；
  - **M6 低音对位**：C3–D4 长线条（2 把微失谐锯齿 + 三角波、LP≈1.35k），Drop 1 P2 起与 Drop 2 全段填补中低音空档；
  - **Piano 柱式和弦 / Pedal Point**：Drop 1 P3–P4、Drop 2 P3–P4 的钢琴从 8 分琶音改为切分柱式；Drop 2 P2–P4 加固定 C#6 轻脉冲；
    Mid-Bass 改为 Trance 式 16 分滚动（每拍第一个 16 分留空），与 Bass 同音高一个八度，每拍最后一个 16 分用高八度；Chip 不再重复主音（Drop 2 P4 回到 M2）。
  - **Intro 结构**：前 8 小节**没有任何 FX、也没有乐音**；Kick 从闷到亮逐小节打开（cut 720→1500），Closed Hats 保持原来的反拍律动；Open Hat 第 9 小节才进；第 5 小节暗 pad 以 attack 0.70 渗入，之后 attack 0.06/release 0.16 无缝换和弦；第 9 小节 sub，第 13 小节 bass/arp（arp 低通 1600→4000 渐亮）；第 16 小节 pad 对准 Verse 的 cut 2400/gate 0.28 直接接上，主旋律 M7 到 Verse 才出现。Choir 默认关闭。
  - **M4 齿轮**（16 分 pluck 琶音）与 **M5 脉冲**（反拍贝斯 / Mid-Bass 副线）负责推进织体。
- **音色**：**v7 Electro Tech Lead**（Drop 主音）、**v7 Hybrid Wide Saw**（Build / Drop 2 P3–P4）、**v7 Crystal FM Lead**（钟琴/对位）、**v7 晶莹 Trance 钢琴**、带限 supersaw pad、16 分 Trance Gate pad、
  反拍贝斯（全曲仅反拍）、反拍和弦 stab、25% 方波、合唱 formant、**v7 史诗弦乐 Pad**、riser/downlifter/crash/impact。
- **母带**：分轨总线 → 侧链 pump → 总线 EQ（HP / low shelf / mud cut / presence / air）→
  胶水压缩 → tanh 软削波（小信号增益=1）→ limiter（−1.5 dBFS / 20:1）→ makeup 1.12 → 输出音量。
  软削波只削极峰，不承担响度；游戏默认音乐音量 55% 时峰值约 −10 dBFS，给消行音效留中高频。

## 动态规则（PvZ 式）

`engine.js` 每 160ms 采一次局势交给 `setState()`：

```
风险 = 0.58 × 地形高度(4→16 行) + 0.27 × 待受垃圾(0→10 行)
     + 0.08 × 连击(0→8) + 0.07 × 等级(1→15) + 0.04 × B2B
硬线：高度 + 待受 ≥ 17 → 至少 0.78；高度 ≥ 18 → 至少 0.86
```

- 平滑：`risk = risk×0.55 + 新值×0.45`（约 0.5 秒跟手）；分级阈值 `0.18 / 0.36 / 0.56 / 0.76`，
  下降要再多跌 0.07 才回落（滞回），防止临界高度反复抖。
- **v12 的曲式固定**：游戏内按完整曲式从头播放，风险等级只控制「加花等级」（装饰层），
  **不再跳段**，因此不会出现段落结构破碎的问题。
  - T1 起：clap / open hat
  - T2 起：ride / shaker / 16 分 hat / 额外 stab
  - T3 起：主音高八度加厚 / M8 / Chip / 双音色对位
  - T4：Mid-Bass 副线 / 全部加花
- Drop 段内任何等级都不抽掉 kick / bass / pad / 主旋律；Break 段没有鼓和贝斯（音乐呼吸段）。
- 升级 ≥2 级时立刻插一记上升音 + 镲（“警报”）；消行加花响起的 0.2 秒会把伴奏总线压一下，给音效让路。
- 设置里关掉「动态配乐」→ 固定 2 级加花，曲式仍走完整段落。

## 设置与存档

`DEFAULT_TUNE` 中的三个键不变，`loadJSON` 会自动给旧存档补默认值：

- `music`（默认 `true`）：背景音乐开关；
- `musicVolume`（默认 `0.55`）：音乐独立音量（平方曲线），与音效总音量互不影响；
- `bgmDynamic`（默认 `true`）：局势联动开关。

「恢复全部默认」会一起重置；三项都即时生效，不用重开一局。

## 生命周期

| 事件 | 行为 |
|---|---|
| 点「开始 / 重开 / 换模式」（都汇入 `start()`） | 建 AudioContext（借用户手势解锁）、从 Intro 淡入，按完整曲式播放 |
| 暂停 / 设置弹窗 | 低通压到 820Hz + 音量 ×0.4（不是停掉） |
| 切后台 | 同上压低；回来按当前暂停状态恢复 |
| 顶出 / 分胜负 | 收尾和弦 + 下坠 + 2.6s 淡出 |
| 关音乐 / 不在局中 | 0.5s 淡出并停掉排程 |
| 完整曲播完（试听页 / 全曲模式） | 尾音自然衰减，3 秒后自动淡出停止 |

v12 还修复/保留了 v11 的「偶尔无声」处理：`setEnabled / start / setPaused(false)` 在用户手势的
同步调用栈里 `resume()`；页面安装一次性手势解锁监听；`ctx.state==="closed"` 时自动重建引擎。

## 调试接口

```js
window.BlockfallBGM.debug();                  // {playing,bar,section,sectionCn,phrase,chord,melody,tier,decor,layers,voices,ctxState,...}
window.BlockfallBGM.getScore();               // 曲式 + 每段/每乐句的和弦、旋律、层
window.BlockfallBGM.getSections();            // 段落数组
window.BlockfallBGM.getBarMap();              // 200 小节逐小节：段落/乐句/和弦/旋律/对位/decor
window.BlockfallBGM.getMelody("M1");          // 旋律 MIDI 表（校验/文档用）
window.BlockfallBGM.getMelodyNames();         // ["M1","M1b","M1c","M1END","M1CEND","M2","M3","M3END","M3T","M6","M7","M8"]
window.BlockfallBGM.getChordBank("A");        // 和弦库
window.BlockfallBGM.setForcedTier(4);         // 强制加花等级（-1 取消）
window.BlockfallBGM.setForcedSection("drop1");// 锁定段落循环（null 取消）
window.BlockfallBGM.seekBar(40);              // 跳到第 40 小节（0 起）
window.BlockfallBGM.setStartBar(0);           // 设置下次 start() 的起始小节
window.BlockfallBGM.setMute({ lead: true });  // 关掉某一层（试听页用）
window.BlockfallBGM.renderBuffer(14, { section: "drop1", volume: 0.85 });       // AudioBuffer
window.BlockfallBGM.renderBuffer(14, { fullSong: true, startBar: 32 });        // 从 bar 32 起 14 秒
window.BlockfallBGM.renderBuffer(223, { fullSong: true, volume: 0.85 });       // 完整曲
await window.BlockfallBGM.renderOffline(8, { tier: 4 });                       // 离线渲染 + 响度统计
```

> 旧试听页的接口 `setLeadVariant / setLeadTone / setLeadMode / setHardness` 仍保留为别名（no-op / 映射到滤波），
> 旧脚本不会报错。

## 验证记录

- **乐理/结构自检**（`node _debug/jtrance-v12/validate-score.mjs`）：
  10 段 / **200 小节** / 全部 8 的倍数 / 无空隙；12 条旋律表、全部 F# 小调音级
  （仅 cyber 第 7 小节 / LEAD_BREAK 末小节两处有意的 E# 导音）；
  **653 个强拍音 653/653 落在和弦音或 9/11/13 色彩音上**；M2 与主旋律并行、长音掩蔽 0 处；
  M1b 仅 Drop 2 P1–P2、M1c 仅 Drop 2 P3–P4；Drop 2 逐乐句 `M1b → M1b+M8 → M1c+M8 → M1c+M8`。
- **离线渲染**：10 段分块渲染后拼接为完整 WAV（332.5s），Python 统计整曲与逐小节响度：
  **峰值 0.766（约 −2.3 dBFS）、RMS 0.171、峰均比 4.48、无采样削波**；
  频段分布约 20–120Hz 22.6% / 120–500Hz 17.2% / 500–2k 47.9% / 2k–8k 9.7% / 8–16k 2.1%，频谱质心 1168Hz；
  之后又加入段落 trim（Drop 抬 +1.7dB、Break/Outro 压 −4~5dB）强化段落能量曲线。
  （原始数据：`_debug/jtrance-v12/J-Trance-v12-full-analysis.txt`；分块 WAV 与整曲 WAV 在 `_debug/jtrance-v12/`。）
- **浏览器冒烟**：无头 Chrome 打开试听页，确认引擎加载、10 段曲式导航、播放推进、分层 mute、
  实时状态与电平表、离线导出接口均无异常。
- **游戏回归**：`node tools/build.mjs --share` 三页 0 错误；`node tests/run.mjs` 行为 golden 不变。

## 性能（2026-12-02 卡顿修复后）

- **实时排程**：16 分时钟 + **0.50s lookahead**（原来 0.16s）；Drop 2 全开（含 Wide Saw 7 声部）时约 **160 个声源/秒**
  （修复前约 250–300/秒），单次 tick 平均 **0.1–0.4ms**。
- **节点瘦身**：镲/开镲/ride/沙锤改为「每小节一条连续噪声 + 自动增益包络」（原来每击 4~5 个节点）；
  supersaw 主音改为 4~5 声部 + 2 个分组 panner；Stab/Arp/Pad/Bass/Piano/Strings/Choir 都去掉了逐音符的冗余
  gain/panner，混响/延迟/总线不变。离线渲染同一段 Drop 2 从约 12.1s 降到约 6.2s（约 −49%）。
- **主线程卡顿恢复**（修「卡一下就无声」）：
  1. 音频上下文显式 **44.1kHz + `latencyHint:"playback"`**，避免设备 96k/192k 时音频线程过载，
     同时更大的输出缓冲吸收主线程抖动；
  2. 排程前瞻 0.5s：小于约 0.45–0.5s 的主线程卡顿不会断音；
  3. 卡顿 >0.4s 时自动：跳过积压的 16 分 → 立即补 pad/kick/crash（**当场出声**，不等下一小节）→
     进入 4s「低功耗」减少装饰层（开镲/ride/沙锤/额外 stab/Mid-Bass/Chip/圣咏/和声/高八度），
     稳定后自动恢复；
  4. `debug()` 新增 `lowPower / stalls / catchups / lastStallMs / tickCostMs / tickCostMaxMs / lookaheadMs`
     便于现场诊断。
- **离线渲染**：**比实时慢**（无头 Chrome 软件渲染下约 1.5–2 秒渲染 1 秒音频；普通浏览器更快）。
  试听页「导出完整 WAV」在普通浏览器里可能需要 2–6 分钟，页面会提示；导出的是完整 5:46 立体声 WAV。
- 母带链只用 1 个卷积混响（2.6s IR）+ ping-pong 延迟 + chorus，没有逐音符卷积。

## 已知限制

- 仍是一首循环使用的完整曲（播完后游戏内可重新开始一局）；不是多首曲子轮换。
- 暂停时是压低 + 闷掉，不是完全静音（听感上更像“音乐还在，只是被按住了”）。
- 游戏内按风险加花，不是「风险高就直接跳 Drop」的强反应；换来的是完整曲式不被打断。
- 导出完整 WAV 的离线渲染耗时较长（浏览器/设备性能差异大）。

## 历史

- v11（2026-12-02）：F# 小调 140 BPM / 208 小节，4 套旋律，动态段落映射；记录见 `_debug/jtrance/report.md`。
- v12（2026-12-04）：扩为 **200 小节**完整曲式、19 轨音色、Drop 逐层递进、母带防爆音；新增 v7 Hybrid Wide Saw 主音与中低音对位/Pedal Point，用于 Build 与 Drop 2 升华；
  主旋律按用户反馈改编自 v7 版 4 套主题（nhato/taishi/otographic/cyber + LEAD_CLIMAX_LIFT/LEAD_BREAK），
  Qwen 对位 M2 保留；并完成主线程卡顿/断音修复（44.1kHz、500ms lookahead、节点瘦身、卡顿自动补声）。
  乐理/结构自检 + 离线渲染客观验证 + 浏览器冒烟。
