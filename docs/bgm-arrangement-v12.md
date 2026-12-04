# 《方块狂潮》J-Trance BGM v12 · 编排规格

> 版本：v12（2026-12-02）· 引擎：`src/shared/bgm.js` · 试听页：`demo/J-Trance完整版.html`
> 定位：把游戏 BGM 重新编排为**可以直接当一首完整作品播放**的 J-Trance（日系 Trance）曲目，
> 同时保留游戏内「局势风险 → 加花层次」的动态配乐能力。
> 本文回答两件事：**每一段用哪些旋律、每一层用什么音色**，以及**为什么这样编排**。

---

## 0. 一句话方案

> 140 BPM / F# 小调 / 4-4 / **200 小节（≈5:46）**的完整曲式；
> 用 **Electro / Wide Saw 双主音 + Crystal FM 钟琴对位 + 晶莹 Trance 钢琴 + 合唱圣咏** 四条旋律线，
> 在 Drop 里按「每 8 小节只进一层」的方式叠到全奏；
> 音色按日系 Trance 的配方现场合成（Electro Tech Lead / **v7 Hybrid Wide Saw** / Crystal FM / 16 分 gate pad /
> 反拍 8 分贝斯（全曲仅反拍） / 反拍 stab / 25% 方波 Chiptune / **v7 史诗弦乐 Pad** / 合唱 formant / riser / impact）；
> 母带链留足余量，整曲峰值 **< 0.95**，不靠推音量换响度。

---

## 1. 曲式与小节数

原则：**所有段落长度都是 8 的整数倍，乐句固定 8 小节；200 小节 = 5:46。**
从 160 小节扩到 200：新增 **Verse B 16** 与 **Climax 32**，Build 1 收紧到 8 小节、**Build 2 扩到 16 小节**，**Break 保持 16 小节**（约 27 秒的呼吸刚好）。
**全曲不转调，Climax 仍在 F# 小调**：靠低能量四拍假撤退、M1c+M8+M2 总融合、Ride 反拍/8 分切换做出终局升华。

| # | 段落 | 小节（1 起） | 小节数 | 和弦库 | 功能 |
|---|---|---|---|---|---|
| 1 | Intro 前奏 | 1–16 | 16 | CH_A ×2 | 前 8 无 FX/乐音，Kick/Hat 渐亮；9 小节 Open Hat/Perc/Sub；13 小节 bass/arp |
| 2 | Verse A 主歌 A | 17–32 | 16 | CH_A ×2 | M7 钟琴 + Chip，稳定律动 |
| 3 | Verse B 桥段 | 33–48 | 16 | **CH_B** ×2 | 四拍 kick + 2/4 clap/snare + 反拍 open hat，钢琴 M3 主题、M2 对位，和声切 CH_B |
| 4 | Build 1 铺垫 1 | 49–56 | 8 | CH_A | 紧凑 8 小节高密度爬升，第 9 小节直接进 Drop 1 |
| 5 | Drop 1 高潮 1 | 57–88 | 32 | CH_A ×4 | 4 个 8 小节乐句逐层递进 |
| 6 | Break 间奏 | 89–104 | 16 | CH_C ×2 | 鼓停：钢琴 M3 + strings/choir 渐强（16 小节黄金长度） |
| 7 | Build 2 铺垫 2 | 105–120 | 16 | CH_A ×2 | P1 前半铺开，P2 高密度收尾，直接进 Drop 2 |
| 8 | Drop 2 终局 | 121–152 | 32 | CH_A3 ×2 + CH_A2 ×2 | 全轨叠加 + M1c 升华 |
| 9 | Climax 终极高潮 | 153–184 | 32 | CH_A2 ×4 | P1 低能量四拍假撤退；P2–P4 M1c+M8+M2 总融合，Ride 反拍→8 分 |
| 10 | Outro 尾奏 | 185–200 | 16 | CH_OUTRO ×2 | M3T/M2/M8 融合；199/200 收束 |

**合计 200 小节 = 342.86 s + 尾音 ≈ 346.1 s ≈ 5:46。**

段落边界事件（1 起小节）：

| 边界 | 事件 |
|---|---|
| Intro→Verse A | 16 末拍轻过渡 + crash；进 Verse 只留轻 crash |
| Verse A→Verse B | 32 末拍 fill + crash；和声切 CH_B，鼓组仍保持四拍 Trance 律动 |
| Verse B→Build 1 | 48 末拍 fill + crash；Build 1 第 1 小节即 high-density |
| Build 1→Drop 1 | 56 末拍 fill + reverse crash；57 小节 impact + crash |
| Drop 1→Break | 88 末拍 fill 收尾；89 小节 downlifter + 弱 crash，鼓/贝斯在小节边界停止 |
| Break→Build 2 | 104 末拍 riser；105 小节 crash；Build 2 直接 kick 进场 |
| Build 2→Drop 2 | 120 末拍 fill + reverse crash；121 小节 impact + crash |
| Drop 2→Climax | 152 末拍 riser；153 小节 impact + crash；Climax P1 低能量四拍 |
| Climax→Outro | 184 末拍 downlifter；185 小节弱 impact + crash；outroLP 逐步关闭 |
| 曲末 | 199 小节 C#7sus4→C#7（E# 导音解决）→ 200 小节 F#m9 长音 + sub 下潜 |

---

## 2. 和弦库（F# 小调，日系色彩）

采用 **v7 版已验证的日系进行**（同项目历史版本）：主段 5–8 小节改为
`Dmaj7 · Eadd9 · C#m7 · F#m9`，比原来更有「抬起来再落回去」的张力；
Drop 2 前半（cyber 主旋律）第 7 小节单独用 `C#7`，给 E# 导音提供和声。

| 库 | 用途 | 8 小节和弦 |
|---|---|---|
| **CH_A** | Intro / Verse / Build / Drop 1 / Drop 2 P3–P4 | `F#m9 · Dmaj9 · Aadd9/C# · E6 · Dmaj7 · Eadd9 · C#m7 · F#m9` |
| **CH_A3** | Drop 2 P1–P2（cyber） | `F#m9 · Dmaj9 · Aadd9/C# · E6 · Dmaj7 · Eadd9 · C#7 · F#m9` |
| **CH_A2** | Drop 2 P3–P4 | 同 CH_A（靠旋律/编曲升华，不再改和声） |
| **CH_C** | Break / Outro | `Dmaj9 · Eadd9 · F#m11 · Aadd9/C# · Bm9 · C#m7 · Dmaj9 · C#7sus4` |
| **CH_OUTRO** | Outro | `F#m9 · Dmaj9 · Aadd9/C# · E6 · Dmaj7 · Eadd9 · C#7sus4 · F#m9` |
| **CH_B** | 兼容保留（当前编排不使用） | v12 旧「王道進行」循环 |

Voicing（MIDI；bass 根音另给；pad 顶音 68–69，C#5 以上让给旋律）：

| 和弦 | bass | pad voicing | 和弦音（用于旋律/校验） |
|---|---|---|---|
| F#m9 | 42 | 54,61,64,68,69 | F# A C# E G# |
| Dmaj9 | 38 | 50,57,61,64,66 | D F# A C# E |
| Aadd9/C# | 37 | 52,57,59,64,69 | C# E A B |
| E6 | 40 | 52,59,61,64,68 | E G# B C# |
| Dmaj7 | 38 | 50,57,61,66 | D F# A C# |
| Eadd9 | 40 | 52,59,64,66,68 | E F# G# B |
| C#m7 | 37 | 49,56,59,64,68 | C# E G# B |
| C#7 | 37 | 49,56,59,65 | C# E# G# B |
| F#m11 | 42 | 54,59,61,64,69 | F# A C# E B |
| Bm9 | 47 | 54,57,61,62 | B D F# A C# |
| C#7sus4 | 37 | 49,54,56,59,65 | C# F# G# B |

`CH_C` / `CH_OUTRO` 末尾的 C#7sus4 仍在最后一拍解决到 C#7（E# 导音）；
Drop 段现在收在 F#m9（v7 的循环方式），不再每轮都在 C#7sus4 上悬置。

---

## 3. 旋律主题（主旋律改编自 v7 版 4 套主题）

> 本版主旋律**不再使用 Qwen 提案**，而是直接改编自 v7 版（同项目历史版本）的 4 套主题：
> `nhato` 星轨电光 / `taishi` 苍穹残响 / `otographic` 黎明跃迁 / `cyber` 异界脉冲，
> 外加 v7 自带的 `LEAD_CLIMAX_LIFT`（Drop 2 升华变奏）与 `LEAD_BREAK`（Break 主题）。
> 所有音高、时值均来自 v7 的 8 小节表，按 v12 的和弦库（v7 主段进行）重新做段落编排与音色分配。
> M2 回声保留 Qwen3.8 Omni Flash 的对位提案；M3END 终止句在 Qwen 版本基础上由 Lead 改写。

| 主题 | 来源 | 角色 | 音域 | 特征 | 使用段落 | 音色 |
|---|---|---|---|---|---|---|
| **M1 星轨电光** | v7 `nhato` | Drop 1 主旋律（记忆点） | A4–C#6（69–85） | 切分跃动 + 16 分呼吸留白；第 5 小节 C#6 高点；第 8 小节 A5 长音收束 | Drop 1 P1–P4、Build 1/2 预告 | Electro Tech Lead（Drop 1）/ v7 Hybrid Wide Saw（Build 预告） |
| **M1b 异界脉冲** | v7 `cyber` | Drop 2 P1–P2 主旋律 | C#5–D6（73–86） | Tech-Trance 16 分脉冲；第 7 小节 E#5 导音拉扯；第 8 小节回到 F#5 | **仅 Drop 2 P1–P2**（配 C#7 和声） | Electro Tech Lead + 高八度层 |
| **M1c 升华** | v7 `LEAD_CLIMAX_LIFT` | Drop 2 P3–P4 / Climax 主旋律 | E5–F#6（76–90） | 高音区爆发，第 7–8 小节 F#6/E6 连续冲击；全曲最高音 | **Drop 2 P3–P4 + Climax P2–P4** | v7 Hybrid Wide Saw + 高八度 + 三度和声 |
| **M2 回声** | Qwen3.8 Omni Flash | Crystal FM 对位旋律 | G#4–C#6（68–85） | 恒不占强拍；与 v7 主旋律有 167 次同格**短音**起音、0 次长音掩蔽 | Build 1/2、Verse B、Drop 1 P2–P4、Drop 2 P1–P4、Break、Climax、Outro P2 | Crystal FM Lead；Drop 2 P3 起叠 25% 方波 |
| **M3 苍穹残响 · Break** | v7 `LEAD_BREAK` | Verse B / Break 钢琴主题 / Outro 钢琴 | E5–C#6（76–85） | 长音叙事，第 8 小节 E#5 导音解决（配 C#7sus4→C#7） | Verse B P1–P2、Break P1–P2、Outro P1/P2 | 晶莹 Trance 钢琴 / Crystal FM / 弦乐 |
| **M3T 苍穹残响** | v7 `taishi` | Outro 钟琴主旋律 | B4–C#6（71–85） | 宏大长线条，高音区情绪倾泻 | Outro P1/P2 | Crystal FM Lead |
| **M7 黎明跃迁** | v7 `otographic` | Verse A 主旋律 | C#5–E6（73–88） | 王道疾走 + 附点驱动，4+4 抑扬 | Verse A 16 小节 | 钟琴 + Chip 叠层 |
| **M6 低音对位** | Lead 编写 | Drop / Climax 中低音副旋律（C3–D4） | 52–62（E3–D4） | 每句 2 个长音，大跳后级进；fills MIDI 45–64 空档 | Drop 1 P2–P4、Drop 2 P1–P4、Climax P1–P4 | 2×微失谐锯齿 + 三角波，LP 1.35k |
| **M8 圣咏** | Lead 编写 | 合唱/弦乐长音对位 | E5–C#6（76–85） | 每小节一个全音符，全部为和弦音；P4 加三度下方第二声部 | Drop 1 P4 前兆、Drop 2 P2–P4、Climax P2–P4、Outro P2 | 合唱 formant / 弦乐 |
| **M1END 终止** | Lead 改写 | Drop 1 第 88 小节收束 | A5（81） | 第 8 小节直接 A5 并延长到小节末，后面不再加音符 | Drop 1 最后一小节 | Electro Tech Lead |
| **M1CEND 终止** | Lead 改写 | Drop 2 第 152 小节收束 | F#6/E6/C#6（85–90） | 第 8 小节 F#6 → E6 → C#6，并把 C# 延长到小节末，后面不再加音符 | Drop 2 最后一小节 | Wide Saw |
| **M3END 终止** | Qwen 提案 + Lead 改写 | Outro 199–200 小节收束 | C#5–C#6（73–85） | C#7sus4 挂起 → F#m9 落地；强拍全部和弦音 | Outro 最后 2 小节 | 晶莹 Trance 钢琴 + 弦乐/合唱 |
| **M4 齿轮** | Lead 编写 | 16 分 pluck 琶音（织体） | 和弦 arp 音区 | 16 分序列 + 反拍重音 | 全曲 | 锯齿 pluck |
| **M5 脉冲** | Lead 编写 | 贝斯 riff（节奏旋律） | F#1–C#4 | Bass 只打反拍 8 分；Mid-Bass 16 分滚动（每拍第一个 16 分留空，与 Bass 同音高八度） | 全曲 | 双锯齿 + sub + drive；Mid-Bass 303 |

旋律写作规则（已写进数据并用脚本校验）：

- 强拍（step 0/4/8/12）落在当前和弦音或 9/11/13 色彩音上（v12 校验：**653/653 通过**）；
- 全部旋律音在 F# 自然小调内；仅两处有意的半音解决：cyber 第 7 小节 E#5、LEAD_BREAK 末小节 E#5（导音到 F#）；
- M2 与 v7 主旋律允许同格短音起音，但**不允许两条长音同格叠放**（0 处长音掩蔽）；
- pad 顶音 68–69、M2 主区 G4–A5、M1 主区 A4–C#6、M8 高音长音，四层音区互不重叠。

---

## 4. 逐段指定旋律与音色（核心表）

> 记号：`M1(electro)` = Electro Tech Lead；`M1(wide)` = v7 Hybrid Wide Saw；
> `M2(bell)` = Crystal FM 对位；`M3(piano)` = 晶莹 Trance 钢琴。
> 每段 8 小节为一个乐句；Drop 1 / Drop 2 / Climax 的 4 个乐句逐层递进。

| 小节 | 段落 | 主旋律（音色） | 对位（音色） | 其他旋律 / 织体 | 新增层次 | 鼓组 / 贝斯 / Pad / FX |
|---|---|---|---|---|---|---|
| 1–8 | Intro P1 | — | — | 无乐音、无 FX、无 Perc | Kick/Hat 由闷到亮 | 1–7 四拍 kick（cut 720→1500）+ 反拍 closed hat；5 暗 pad；7–8 轻 clap；Open Hat 不进 |
| 9–16 | Intro P2 | — | — | 无乐音、无 FX；9 小节 Open Hat/Perc + sub；13 小节 bass/arp | 低频/律动进入 | closed hat 8 分；13 小节 snare；末小节 snareRoll 1；pad 对齐 Verse |
| 17–24 | Verse A P1 | **M7(bell) otographic** | — | M4(arp)、钢琴分解、M7(chip) 第 21 小节起 | 律动 | 4/4 kick、反拍 bass、8 分 hat、open hat、clap、stab |
| 25–32 | Verse A P2 | M7(bell) | — | M7(chip) 全程、M4(arp) | 方波/律动加密 | 16 分 hat、open hat、shaker；midBass 16 分 |
| 33–40 | Verse B P1 | — | **M2(bell) 第 35 小节起** | **M3(piano) 主题**、M4(arp) | CH_B 质变 | kick 四拍、2/4 clap/snare、16 分 hat、反拍 open hat、shaker |
| 41–48 | Verse B P2 | — | M2(bell) | M3(piano) 加厚、M4(arp) | CH_B 和声 | kick 四拍、2/4 clap/snare、16 分 hat、反拍 open hat、shaker |
| 49–56 | Build 1 | **M1(wide)** | M2(bell) 第 51 小节起 | M4(arp)、钢琴、strings | 8 小节高密度 | kick 四拍 + 16 分 hat/open/shaker/clap，snareRoll 2→3；末小节 fill |
| 57–64 | Drop 1 P1 | **M1(electro) nhato** | — | M4(arp)、钢琴分解、反拍 stab | 基础律动 | kick + 反拍 bass + sub + gate pad + closed hat + clap |
| 65–72 | Drop 1 P2 | M1(electro) | **+M2(bell)** | M4(arp)、钢琴 | 对位 + 反拍层 | + open hat + snare |
| 73–80 | Drop 1 P3 | M1(electro)+高八度/三度 | M2(bell) | M4(arp)、柱式钢琴 | 主音加厚 | + ride + shaker；stab dense |
| 81–88 | Drop 1 P4 | M1(electro)+高八度；**最后一小节 M1END 收 A** | M2(bell) | M8(choir) 前兆、柱式钢琴、Mid-Bass 预告 | 圣咏前兆 | 末小节 fill 收尾，进 Break |
| 89–96 | Break P1 | — | M2(bell) 第 93 小节起 | **M3(piano) LEAD_BREAK**、strings、choir | 鼓组停止 | 无 kick/hat；反拍 bass + sub；pad 暖滤波 |
| 97–104 | Break P2 | — | M2(bell) 全程 | M3(piano)、strings、choir；16 小节 crescendo | 情绪推进 | 无鼓；103–104 riser 进 Build 2 |
| 105–112 | Build 2 P1 | M1(wide) 第 107 小节起 | M2(bell) 第 109 小节起 | M4(arp)、钢琴、strings/choir | 前半铺开 | kick 四拍、8→16 分 hat、clap、snareRoll 1→3；P1 末保持 full |
| 113–120 | Build 2 P2 | **M1(wide)** | M2(bell) | M4(arp)、钢琴、strings/choir | 高密度收尾 | 16 分 hat、kick .74、snareRoll 3；末小节 fill |
| 121–128 | Drop 2 P1 | **M1b(electro) cyber** + 高八度 | M2(bell) | M4(arp)、钢琴、chip(M2)、Mid-Bass、strings、choir | 全轨回归（CH_A3） | 满配鼓 + shaker + crash；M8 不进入 |
| 129–136 | Drop 2 P2 | M1b(electro) + 高八度 | M2(bell) | **+M8(choir)**、chip、Mid-Bass | 圣咏进场 | 不变 |
| 137–144 | Drop 2 P3 | **M1c(wide) LEAD_CLIMAX_LIFT** | M2(bell + chip) 双音色 | **M8(choir)**、Mid-Bass、strings、柱式钢琴 | Wide Saw 升华 | 不变；CH_A2 |
| 145–152 | Drop 2 P4 | M1c(wide) + 高八度；**最后一小节 M1CEND 收 C#** | M2(bell) | M8(choir) + 三度下方第二声部、chip(M2)、Mid-Bass、strings、choir | 合而不堆 | 151–152 riser；末小节 fill |
| 153–160 | Climax P1 | M1c(wide) 第 157 小节起 | M2(bell) 第 157 小节起 | M8(choir)、钢琴 chords、strings、M6 lowCounter、pedal | **低能量四拍假撤退** | kick 四拍（滤波）、2/4 clap/snare、16 分 hat、反拍 open hat、Ride 反拍 |
| 161–168 | Climax P2 | **M1c(wide) + harmony + octave** | M2(bell) | M8(choir) 第 165 小节起、钢琴 chords、strings、M6、pedal | 全速释放 | kick 四拍、16 分 hat、clap+snare+ghost、Ride 反拍 |
| 169–176 | Climax P3 | M1c(wide) 全开 | M2(bell) | M8(choir) 全程、钢琴 chords、strings、M6、pedal | Ride 升级 | Ride 8 分双打，hat/clap/snare 满配 |
| 177–184 | Climax P4 | M1c(wide) 全开 | M2(bell) | M8(choir) 第二声部、钢琴 chords、strings、M6、pedal | 终局全开 | Ride 8 分；末小节 fill 收尾进 Outro |
| 185–192 | Outro P1 | **M3T(bell) taishi** | — | M3(piano) LEAD_BREAK、M4(arp)、strings/choir | 收束 | kick 4 小节渐隐；无终止，接 P2 |
| 193–200 | Outro P2 | **M3T(bell) + M3(piano) M3END** | **M2(bell)** | M8(choir)、strings/choir；199–200 C#7sus4→C#7→F#m9 | 多旋律融合③ | kick 渐隐 → 199/200 终止 |

**段落和弦库分配**：Intro / Verse A / Build1 / Drop1 / Build2 用 **CH_A**；
Verse B 用 **CH_B**（Dmaj9–E7–C#m7–F#m7…）；Drop2 P1–P2 用 **CH_A3**；
Drop2 P3–P4 与 **Climax 全段**用 **CH_A2**（同 CH_A，不转调，靠编曲/旋律升华）；
Break 用 **CH_C**；Outro 用 **CH_OUTRO**。

**Drop / Climax 层次递进一览**：

```
Drop 1:  P1 M1(electro)+律动 → P2 +M2/open hat → P3 +ride/shaker/高八度 → P4 +M8 前兆 +Mid-Bass 预告
Break :  P1 鼓停 → 钢琴 M3 + strings → P2 M2/choir + 16 小节渐强
Drop 2:  P1 M1b(electro)+M2+Mid-Bass+Chip → P2 +M8 圣咏 → P3 M1c(Wide Saw)+M2 双音色 → P4 M8 双声部收束
Climax:  P1 低能量四拍假撤退+M1c 预告 → P2 全速释放 → P3 Ride 8 分 → P4 终局全开（仍 F# 小调）
```

---

## 5. 轨道与音色配方（19 条轨道）

| 轨道 | 合成方式 | 关键参数 | 发送 / 效果 |
|---|---|---|---|
| **Kick** | sine 205→54→43Hz 扫频 + 中频 punch + 3.4–5.2kHz click | 峰起音 2.5ms、0.30s 衰减；tanh 1.5 软削波 | 直通总线，触发全曲侧链 |
| **Snare** | 白噪 BP 1.85k + 190Hz body + 5.2k snap | 0.155s 衰减 | 短混响 |
| **Clap** | 3 段白噪 burst（0/8.5/18ms）+ 150ms 尾巴 | BP 1.35k / Q1.15 | 短混响 |
| **Hats** | 白噪 HP 8.4k + BP 11.6k；open 6.4k/9.8k | closed 38ms / open 240ms | 直通 |
| **Ride/Crash/Shaker/Tom** | 白噪 + 金属 click / 正弦扫频 | ride 0.3s、crash 2.4s、shaker 65ms | crash 混响 |
| **Bass（offbeat / roll）** | 2 把锯齿 + sine 基频，tanh 2.1 drive | 低通包络 2.8×cut → cut → 0.4×cut；Q 5.5–6.5 | 走侧链 pump |
| **Sub** | sine 根音 −12 | 整小节长音，缓起 | 走侧链 pump |
| **Lead（Electro Tech）** | v7 Electro Tech Lead：Pulse+Saw 交替 **5 声部**（±12 / ±7 / 0 cents）+ 少量 sine 基音；低八度 sine 已从 0.34 降到 0.08；滑音阈值放宽到 **14 半音 / 40–75ms** | LP **1.75×cut、Q1.9**，55ms 内落到 0.48×cut（Pluck 咬合）；3ms 起音 | 3.2k presence +8.8k air；音符触发时混响/延迟湿声自动让路（0.38/0.45 → 1.0，80–100ms 恢复） |
| **Lead（Wide Saw · v7 Hybrid）** | 7 声部**非均匀 Hyper-Saw**：中心 [-5,0,+5]、外侧 [-24,-14,+14,+24]，窄中心锁音准、宽两翼铺声场；+ sine 锚定 + Pulse Bite + 25–34ms White-Air 噪声瞬态；颤音 6.0Hz | LP Q1.25，1.14×open→0.60×open（0.09s 内）；4ms 起音 | 3.2k presence +8.8k air；湿声让路同 Electro；用于 Build 1/2 与 Drop 2 P3–P4 |
| **Bell（Crystal FM）** | v7 Crystal FM Lead：3 声部带限锯齿（±13/0 cents）+ FM 玻璃瞬态（ratio 3.0，指数 1.35f→0.05f / 75ms）；高频已收紧 | LP 6.4k→0.9k / 0.17s + 额外 5.8k 低通 + 总线 high shelf −3.5dB@4.2k | 混响 0.40 / 延迟 0.30 |
| **Piano（Trance）** | v7 晶莹 Trance 钢琴：FM 锤击（car/mod ratio 2，指数 2.1f→0.04f / 0.12s）+ triangle 泛音 | LP 8.2k→1450Hz（0.65s）；2.2ms 起音、0.26s 尾音 | 混响 0.52 / 延迟 0.16 |
| **Pluck Arp** | 2 把锯齿 + LP 包络 5.2k→1.5k | 2ms 起音 / 140ms 衰减 | 延迟 0.28 |
| **Stab** | 3 个和弦顶音 × 2 锯齿，LP 扫频 | 4ms 起音 / 200ms 衰减 | 混响 0.16 |
| **Gated Pad** | 每和弦音 2 把 ±7 cents 锯齿 + cos LFO 16 分 gate | 深度 0.1–0.98 随段落；LP 1.7–6k | 立体声 chorus + 混响 0.34 |
| **Chiptune** | 25% duty 带限脉冲（5 相位） | 2ms 起音、短衰减 | 轻延迟 |
| **Mid-Bass** | 锯齿 + 共振低通 + sine sub（303 性格） | 16 分滚动（每拍空第 1 个）；基础音 = Bass 根音 + 八度，7/15 用高八度；截止约 900Hz | 走侧链 |
| **Choir** | 锯齿+三角 → 3 个 formant 带通（720/1150/2750Hz） | 350ms 起音、4.7Hz 颤音；**默认静音**，可在试听页打开 | 混响 0.50 |
| **LowCounter（M6）** | 2 把微失谐锯齿（±7 cents，左右 ±0.34）+ 三角波基音；LP 1.35k | 55ms 慢起音、长音 sustain；每句 2 个音 | 混响走 strings send；Drop 1 P2 起 |
| **PedalPoint** | 固定音高 C#6 的正弦 + 八度泛音，8 分/反拍轻脉冲 | 8ms 起音、0.14s 衰减、0.3s 尾音；BAL 2.0 | 走 bell delay；Drop 2 P2–P4 |
| **Strings（v7 Pad）** | v7 史诗弦乐 Pad：每音 2 把带限锯齿（±13 cents + 音高错位），左右 ±0.68；每把 0.46 增益 | LP 4.2k（320–5200）、280ms 慢起音 | 混响 0.48 |

编曲细节：pad 只保留 8–10 个振荡器的和弦层（顶音 ≤ G#4），高频段留给主音/钟琴/镲片；
stab 只在反拍出现；所有长音层（pad/bass/arp/stab/choir）走侧链 pump，主音与钟琴直通，
保证 drop 里「低频泵动、主音不被压」。

---

## 6. 混音 / 母带 / 防爆音

```
分轨 → [drums 直通] [tonal 层 → pump 侧链] [wet 返回 → wetPump]   → sum(0.82)
  → clearDuck（消行让路）→ duck（暂停）→ LP → outroLP
  → HP 28Hz → low shelf 92Hz +1.4dB → 255Hz −2.2dB → 2.9kHz +0.9dB → 9.8kHz +1.5dB
  → glue comp（−15dB / 2.2:1 / 10ms / 170ms）
  → tanh 软削波（小信号增益=1，只压极峰）→ limiter（−1.5dBFS / 20:1）
  → makeup 1.12 → 输出音量（50% 平方曲线）→ destination
```

防爆音策略：

1. **不做「响度优先」**：软削波器的小信号增益为 1（`tanh(0.55x)/0.55`），只削掉极峰；
2. 限幅器阈值 −1.5 dBFS、ratio 20，母带输出理论峰值 < 0.88；makeup 1.12 后 < 0.95；
3. 音量走全局输出增益（游戏 55% ≈ ×0.30），不靠改内部电平；
4. 侧链用 tap 式增益泵（dry 0.35 / wet 0.62，τ≈52ms），kick 不直接压主音；
5. 全曲离线渲染实测：**整曲峰值 0.766（约 −2.3 dBFS）、RMS 0.171、峰均比 4.48、无采样削波**；
   随后加入段落 trim（Drop +1.7dB / Break、Outro −4~5dB）后，Drop 段实测峰值约 0.71–0.75；峰值预算仍有 10% 以上余量。

---

## 7. 游戏内动态分层

曲式固定（不会跳段导致结构破碎），局势风险等级 `tier 0–4` 只控制「加花等级」：

| 加花层 | T0 | T1 | T2 | T3 | T4 |
|---|---|---|---|---|---|
| kick / bass / pad / sub / arp / 主旋律 / 对位（按段落编排） | ✅ | ✅ | ✅ | ✅ | ✅ |
| clap / open hat | — | ✅ | ✅ | ✅ | ✅ |
| ride / shaker / 16 分 hat | — | — | ✅ | ✅ | ✅ |
| 额外 stab / 主音高八度加厚 / M8 / Chip | — | — | — | ✅ | ✅ |
| Mid-Bass 副线 / 双音色 M2 / 全加花 | — | — | — | — | ✅ |

风险公式与阈值沿用 v11：`risk = 0.58·高度 + 0.27·待受 + 0.08·连击 + 0.07·等级 + 0.04·B2B`，
阈值 `0.18 / 0.36 / 0.56 / 0.76`（滞回 0.07）；Drop 段内任何 tier 都不抽 kick/bass/pad。

事件加花：消行 = 和弦锯齿刺（行数越多越亮 + crash）；垃圾落地 = 低频闷响 + downlifter；
升级 = 和弦内钢琴上行四音；结束 = 低八度和弦 + downlifter + 2.6s 淡出。

---

## 8. 验证

1. **乐理/结构自检**：`node _debug/jtrance-v12/validate-score.mjs` —— **200 小节**连续、全部 8 的倍数、
   10 段；12 条旋律表；**653/653 强拍音落在和弦音或 9/11/13 色彩音上**；
   全曲只在两处使用调外 E# 导音（cyber 第 7 小节、LEAD_BREAK 末小节），均为有意的半音解决；
   M2 与主旋律长音掩蔽 0 处；M1b 只在 Drop 2 P1–P2；M1c 在 Drop 2 P3–P4 与 Climax P2–P4。
2. **短段离线渲染**（5s，44.1kHz，音量 0.85，峰值/RMS）：
   Intro 0.275/0.063、Verse A 0.646/0.141、Verse B 0.579/0.140、Build 1 0.638/0.139、
   Drop 1 0.700/0.173、Break 0.457/0.107、Build 2 P1 0.542/0.125 / P2 0.578/0.148、Drop 2 0.758/0.190、
   Climax P1 0.746/0.169、P2 0.751/0.199、P3 0.761/0.202、P4 0.758/0.204、Outro 0.423/0.103。
   峰值均 < 0.95、无采样削波；Climax P2–P4 RMS 高于 Drop 2，终局能量成立。
   Build 1 逐小节 RMS 0.136→0.149、Build 2 0.144→0.156；8 小节 buildProg 同样驱动 snareRoll，
   riser 每段只放一次，reverse crash 只在最后小节。
3. **新增层实测**：Drop 2 P3 的 midBass RMS≈0.030、lowCounter≈0.044、pedal≈0.009、piano≈0.048；
   lead 新版 RMS≈0.067/0.066、频谱质心 **1845/2096Hz**（旧版 1297/1359Hz），更亮更靠前；
   峰值 leadOnly 0.436/0.447，全曲峰值 0.761，无削波；Break 的 strings 渐强为整段 16 小节线性 ramp。
4. **实时/卡顿**：44.1kHz + playback 延迟、0.50s 排程前瞻、卡顿 >0.4s 自动补声 + 4s 低功耗；
   Drop 2 / Climax Wide Saw 段实时约 **160 声源/秒**、tick 平均 0.31ms。
5. **浏览器冒烟**：试听页与玩家页确认 **200 小节 / 5:46** 总长、播放、段落/和弦/Melody 状态、无 JS 异常。
6. **游戏回归**：`node tools/build.mjs --share` 三页 0 错误；`node tests/run.mjs` 全部通过。

> 完整曲时长 200 小节 ≈ 342.86s + 尾音 ≈ 346.1s（5:46）；混音/母带链峰值预算 <0.95，
> 最终听感以试听页实时播放为准。

---

## 9. 与 v11 / 上一版 v12 的差异

| 维度 | v11 | v12（当前） |
|---|---|---|
| 结构 | 208 小节、段落长度混杂，游戏内动态跳段 | **200 小节**：Intro16 / Verse A16 / **Verse B16** / Build1 8 / Drop1 32 / **Break16** / Build2 16 / Drop2 32 / **Climax32** / Outro16；游戏内不跳段 |
| 旋律 | 4 套可切换旋律，Drop 基本只有一条 | **v7 主题改编**：Drop1 nhato；Drop2 cyber→LEAD_CLIMAX_LIFT；Verse A otographic；Verse B 钢琴 M3；Break LEAD_BREAK；Climax M1c+M8+M2 总融合；Outro taishi |
| 和声 | v7 主段进行（Dmaj7/Eadd9/C#m7/F#m9） | 沿用 v7 主段；**Verse B 用 CH_B**；Drop2 前半 A3；**Climax 用 A2，不转调**（仍 F# 小调，靠编曲/旋律升华） |
| Drop 层次 | 主要靠 tier 开关加层 | **每 8 小节只进一层**；Drop2 后新增 32 小节 Climax：低能量四拍→全速→Ride 8 分 |
| 音色 | 24/48 谐波波表 + 3 种主音模式 | v7 Electro Tech / Hybrid Wide Saw / Crystal FM / 晶莹钢琴 / 史诗弦乐 / formant 合唱 / 方波 / Mid-Bass |
| 律动 | offbeat bass 为主 | 反拍 bass + 八度咬合；Verse B 四拍 Trance 律动；Climax ride 反拍/8 分 |
| 母带 | limiter −0.8dB / makeup 1.08，峰值逼近 1.0 | limiter −1.5dB / 软削波 / makeup 1.12，峰值留 10% 余量 |
| 完整性 | 8 小节循环为主的游戏 BGM | **完整作品曲式**，200 小节 5:46，可直接从头播到尾 |

### 协作说明

| 角色 | 贡献 |
|---|---|
| **Lead（本会话主 Agent）** | 曲式、和弦库改编（v7 进行落进 200 小节结构）、段落/音色编排、M8/M4/M5、全部合成器与调度实现、母带、试听页、性能修复、文档与验证 |
| **v7 版本（同项目历史版本）** | 4 套主旋律（nhato / taishi / otographic / cyber）与 LEAD_CLIMAX_LIFT、LEAD_BREAK 素材；本版按用户反馈直接改编 |
| **Qwen3.8 Omni Flash** | M2 对位旋律提案；M3END 收束句基础（Lead 改写） |
| **GLM-5.3 Flash** | 编排/音色/母带评审（曲式、Drop 递进、C#7sus4→C#7、防爆音参数）；「抽 kick/bass 真空」建议在试听后改为末拍 fill |

> 所有旋律均经过 `validate-score.mjs` 乐理校验与短段离线渲染验证后才进入最终曲。
> 上一版 Qwen 主旋律已被 v7 改编版替换（用户听感反馈：v7 主旋律更好）；Qwen 的对位 M2 保留。

---

## 10. 文件与重建

| 文件 | 说明 |
|---|---|
| `src/shared/bgm.js` | v12 引擎（纯 Web Audio，IIFE，暴露 `window.BlockfallBGM`） |
| `demo/J-Trance完整版.html` | 单文件完整试听页：曲式导航 / 实时状态 / 分层试听 / 导出 WAV |
| `docs/bgm.md` | 引擎接口、生命周期、调试接口、验证记录 |
| `docs/bgm-arrangement-v12.md` | 本文件：编排规格 |
| `_debug/jtrance-v12/` | 分片源码、构建脚本、校验脚本、渲染与测试产物 |

重建：

```powershell
node tools/build.mjs --share                        # 重建三页开发版 + dist 单文件版
node _debug/jtrance-v12/build-demo.mjs              # 重建试听页（内联引擎）
node _debug/jtrance-v12/validate-score.mjs           # 乐理/结构自检
node tests/run.mjs                                   # 游戏行为回归
```
