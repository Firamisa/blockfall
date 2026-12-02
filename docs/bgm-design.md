# 《方块狂潮》Trance 动态配乐设计规格

- **文档版本**：v1.0（2026-12-01）；实现已迭代到 v4（旋律重写 + 音色重排），以 `src/shared/bgm.js` 与 `docs/bgm.md` 为准
- **角色**：音乐制作 / 游戏音频设计顾问
- **适用范围**：玩家页（`方块狂潮`）的 BGM 子系统；实验室页 / 挖掘挑战页不挂载
- **基线**：`src/shared/bgm.js`（v1 原型，2026-12-01，仍在迭代）+ `src/shared/engine.js` 的 `SECTION: bgm bridge`
- **文档定位**：本文件是 BGM 的**设计规格**（实现与迭代记录见 `docs/bgm.md`）。参数以代码为准；§11 列出「已实现 / 建议 / 待落地」的差异清单，便于下一轮迭代。
- **硬约束**：
  1. 无任何外部音频文件，全部由 Web Audio 节点现场合成；
  2. **现有音效一行不改**（`engine.js` 的 SFX 总线、合成参数、移调规则保持原样）；
  3. 所有 stem 共用**同一条 16 分网格时钟**，由代码在演奏时按层开关，不依赖音频文件对齐；
  4. 旋律必须原创，不得照搬任何商业曲目（原创声明见附录 C）。

---

## 0. 一句话方案

> 140 BPM、A 小调、每小节一个和弦（Am–F–C–G）、8 小节主旋律乐句、16 小节段落循环；
> **段落轴**（intro / build / drop / breakdown）决定「写什么音符」，**风险轴**（0–4 级 + 滞回）决定「每个 16 分格里每层响不响」；
> BGM 走独立总线（侧链 pump + 混响 + 延迟 + 限幅），与既有 C 大调三角波音效靠**同调域选调 + 频段分配 + 时间避让 + 音量差**共存。

---

## 1. 总体架构与时钟

### 1.1 设计原则（PvZ 式分层）

1. **分层而非换曲**：所有 stem 永远在同一个时钟网格上「对准」，开关只改层增益，不重排时间轴；任何一层被静音后重新打开，落点仍在正确的 16 分格上（PvZ 的 stem 同步循环思路）。
2. **两级门控**：`section`（段落）决定编曲骨架，`tier`（风险等级）决定加几层；最终 `gate = sectionGate AND tierGate`（一次性过门层例外，见 §5.5）。
3. **阈值 + 滞回 + 平滑**：风险不是硬切，避免玩家在临界高度微操时乐器抽搐。
4. **危机可打断**：tier 升到 3 以上时跳过 intro / breakdown，直接进 drop；tier 4 出现警报层。
5. **可空转**：BGM 不存在（实验室 / 挖掘页）时所有桥接调用必须安全 no-op。

### 1.2 时间常数表 `[已实现]`

| 量 | 值 | 说明 |
|---|---|---|
| BPM | **140** | 目标风格：uplifting trance |
| 拍（4 分音符） | 428.571 ms | `60 / 140` |
| **16 分网格（step）** | **107.143 ms** | `60 / 140 / 4`，全曲最小时间单位 |
| 小节（bar） | 1714.286 ms | 16 个 step |
| 4 小节和弦循环 | 6.857 s | Am → F → C → G，每小节一个和弦 |
| 8 小节乐句 | 13.714 s | 主旋律长度 |
| 段落循环（drop 12 + breakdown 4） | 27.429 s | 见 §3 |
| 排程提前量 `LOOKAHEAD` | 0.14 s | 预排到 `currentTime + 0.14` |
| 排程轮询 `TICK_MS` | 25 ms | `setInterval`，只做「把未来 0.14s 的 step 排出去」 |
| 开场淡入 | 0.8 s | 避开「开始游戏」点击音 |
| 停止淡出 | 1.2 s | `stop(fade)` 可覆盖；game over 用 2.6 s |

### 1.3 拱形调度器（伪代码）`[已实现]`

```text
// 唯一真值：绝对 16 分序号 step（从 0 起单调递增），时间 t = startTime + step * STEP_DUR
tick():
  if !playing: return
  now = ctx.currentTime
  if nextTime < now - 0.4:            // 主线程卡顿 / 切后台回来，不补几百个音符
      nextStep += ceil((now - nextTime) / STEP_DUR)
      nextTime = now + 0.02
  while nextTime < now + LOOKAHEAD:
      scheduleStep(nextStep, max(nextTime, now))
      nextStep++; nextTime += STEP_DUR

scheduleStep(step, t):
  bar = floor(step / 16); pos = step % 16
  if pos == 0: onBar(bar, t)          // 换和弦、刷 gates、段落过门
  g = currentGates
  ...按 (g, pos, chord, tier) 排各层音符...
```

**不变量（实现时必须守）**：

- 音符起始时间只能来自 `startTime + step × STEP_DUR`，**禁止**用 `setTimeout` 逐音符定时；
- 所有层共享同一个 `step` 计数，不各自维护小节相位；
- 被 gate 关掉的层**不排音符**（省 CPU），但 step 时钟照走，因此重新打开时天然对齐；
- 表格中「触发网格」的 `pos` 一律指 **16 分格序号 0–15**（0 = 小节第一拍）。

### 1.4 后台 / 暂停

- `visibilitychange` → `setPaused(true/false)`：**压低 + 闷掉**而不是停掉（`bus.duck → 0.4`、`bus.lp → 820Hz`），回来时 150ms 恢复；切后台不丢时钟相位。
- 暂停（游戏内 pause）同样走 `setPaused`。
- 若主线程被冻结导致 `nextTime` 落后 > 0.4 s，直接跳到「现在」，宁可有极小的时间跳变也不爆发补音。

---

## 2. 调性、和声、低音

### 2.1 为什么是 A 小调（Aeolian）`[已实现]`

现有消行音效体系**只使用 C 大调 / F 音级**（`SFX_SCALE` = F4–F6 的 C 大调音级、F3、Combo 低音 C3–A5、Perfect Clear 的 F 大三和弦 F4+C5+F5）。
**A 小调是 C 大调的关系小调，两者音级集合完全相同 {A, B, C, D, E, F, G}**。因此：

- BGM 的任何和弦音 / 旋律音都不会与音效形成调外半音冲突；
- 音效按攻击行数/Combo 上行移调（`sfxClearTr`）后仍在同一音级集合内，永远「在调上」；
- **Perfect Clear 的 F 大三和弦正好是 A 小调的 VI 级**，听起来是「解决到 VI」，而不是外来和弦；
- A4 = 440 Hz、十二平均律，与音效的 `etFreq()` 完全一致。

**本曲只允许 A 自然小调音级**：禁止 G♯（和声小调导音）、B♭、E♭、C♯、F♯ 等一切变化音；不写半音经过音。理由：音效里 G 自然音与 B 自然音出现频率高，G♯ 会与 G 打架。

### 2.2 和弦表 `[已实现]`

每小节一个和弦（`bar % 4`），4 小节一轮，8 小节乐句 = 两轮。`root` 为贝斯根音（MIDI），`notes` 为 pad 的四音 voicing（MIDI）。

| # | 和弦 | 功能（A 小调） | root | pad voicing（MIDI） | 频率（Hz） | 低音走向 |
|---|---|---|---|---|---|---|
| 0 | **Am** | i | 45 = A2 | 57, 60, 64, 69 | 220, 261.6, 329.6, 440 | A2 110 Hz |
| 1 | **F** | VI | 41 = F2 | 53, 57, 60, 65 | 174.6, 220, 261.6, 349.2 | F2 87.3 Hz |
| 2 | **C** | III | 48 = C3 | 55, 60, 64, 67 | 196, 261.6, 329.6, 392 | C3 130.8 Hz |
| 3 | **G** | VII | 43 = G2 | 55, 59, 62, 67 | 196, 246.9, 293.7, 392 | G2 98 Hz |

低音/旋律音高换算：`f = 440 × 2^((midi−69)/12)`（与引擎 `etFreq()` 同式）。

**Voicing 设计说明（可执行）**：

- pad 每个音 3 把失谐锯齿（`detune = −11 / 0 / +11` 音分），4 个音 = 12 个振荡器；声像按 `(i − 1.5) × 0.25` 铺开为 −0.375 / −0.125 / +0.125 / +0.375。
- voicing 顶音落在 **C4–G4（261.6–392 Hz）**，低于音效主频段（F4–F6，349–1397 Hz）的大部；与音效最低音 F3（174.6 Hz）只构成八度/纯四度/大二度关系，无小二度。
- F 和弦 voicing 含 F3（174.6 Hz），与「0 行 / 单行消行」音效的 F3 同度；pad 电平低（相对 kick 约 −10 dB）且有底鼓侧链，属可接受的重叠（见 §6.3）。
- 更保守的替代 voicing（如需彻底避开 F3/F4 同度与 E4/F4 半音）：Am `45,52,57,60`（A2 E3 A3 C4）、F `41,48,57,60`（F2 C3 A3 C4）、C `48,55,60,67`（C3 G3 C4 G4）、G `43,50,55,62`（G2 D3 G3 D4）；顶音仍 ≤ G4，且不含 E4/F4/F3，代价是色彩略「空」（少了一个三音叠置）。改动后须重新过 §10 的共存验收。

### 2.3 主旋律（原创，8 小节）`[已实现]`

网格：每行 16 个 16 分格，`0 = 休止`，数字为 MIDI。第 1–4 小节为主题，第 5–8 小节为上行变奏（重复时不呆板）。

| 小节 | 和弦 | pos: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10 | 11 | 12 | 13 | 14 | 15 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Am | 76 | 0 | 0 | 74 | 72 | 0 | 71 | 0 | 69 | 0 | 0 | 0 | 72 | 0 | 0 | 0 |
| 2 | F | 77 | 0 | 0 | 76 | 72 | 0 | 0 | 0 | 69 | 0 | 72 | 0 | 76 | 0 | 0 | 0 |
| 3 | C | 79 | 0 | 0 | 76 | 74 | 0 | 72 | 0 | 76 | 0 | 0 | 0 | 79 | 0 | 0 | 0 |
| 4 | G | 77 | 0 | 0 | 74 | 71 | 0 | 0 | 0 | 74 | 0 | 79 | 0 | 77 | 0 | 76 | 0 |
| 5 | Am | 76 | 0 | 81 | 0 | 79 | 0 | 76 | 0 | 74 | 0 | 72 | 0 | 71 | 0 | 0 | 0 |
| 6 | F | 72 | 0 | 77 | 0 | 76 | 0 | 72 | 0 | 69 | 0 | 0 | 0 | 72 | 0 | 74 | 0 |
| 7 | C | 76 | 0 | 79 | 0 | 76 | 0 | 74 | 0 | 72 | 0 | 0 | 0 | 67 | 0 | 69 | 0 |
| 8 | G | 71 | 0 | 74 | 0 | 79 | 0 | 0 | 0 | 77 | 0 | 76 | 0 | 74 | 0 | 0 | 0 |

**连音规则**：某音时值 = `min(到下一个音头的 16 分数, 6) × STEP_DUR × 0.92`；没有下一个音头则按 6 个 16 分处理。

**乐句与段落的关系**：主旋律按 `bar % 8` 循环，段落按 bar 计数（drop 12 小节），因此乐句会跨段落边界继续（PvZ 式无缝分层，不做段落重启）。如希望乐句完整收尾，可将 drop 改为 8 或 16 小节（见 §11-B）。

### 2.4 低音走向 `[已实现]`

| 层 | 音高 | 节奏 | 说明 |
|---|---|---|---|
| offbeat bass | 和弦 `root`（A2/F2/C3/G2） | 奇数 16 分（pos 1,3,5…15，即 8 分反拍），时值 0.8 step | 主 groove；每小节 8 次 |
| rolling 16th bass | 和弦 `root` | 每个 16 分（drop 且 tier ≥ 3） | 替代 offbeat bass（二者不同时发声） |
| sub | `root − 12`（A1/F1/C2/G1） | 每小节一次，时值 0.94 bar（drop/build 且 tier ≥ 2） | 正弦，只托底，受底鼓侧链 |

### 2.5 禁用与禁区

- **禁止变化音**（见 §2.1）；
- **禁止把旋律/琶音/高音层写进 174–200 Hz**：那是音效 F3 与和声低频区，容易糊；
- pad 顶音不超过 G4（392 Hz）；更高音区只允许短瞬态（镲、危险层琶音）或已被侧链压低的长音；
- 不写 16 分以上的快速音阶跑动（32 分只在 build 末拍军鼓滚奏里短暂出现）。

---

## 3. 曲式、段落与力度曲线

### 3.1 段落定义 `[已实现]`

> 命名对照：本文件与实现沿用 `break`，即任务书里的 **breakdown（间奏 / 抽层段）**；`intro / build / drop / breakdown` 四段式一一对应。

一个关卡的曲式 = **intro(4 小节) + build(4 小节) + [drop(12 小节) + breakdown(4 小节)] × N**；intro/build 只在开局出现，之后 16 小节一段落循环（27.4 s）。**无缝循环，不重启**。

```
小节:   0 1 2 3 | 4 5 6 7 | 8 ………… 19 | 20 21 22 23 | 8 ………… 19 | 20 …
段落:   intro    | build   |    drop 12    |  breakdown  |    drop      | breakdown
```

`sectionForBar(bar, tier)`：

```text
if tier >= 3:  return bar < 2 ? "build" : "drop"      // 危险：跳过 intro/breakdown，2 小节内进 drop
if bar < 4:    return tier >= 2 ? "build" : "intro"  // 有压力：第 2 级起直接进 build，配合前奏
if bar < 8:    return "build"
p = (bar - 8) % 16
return p >= 12 ? "break" : "drop"                    // 代码里的 "break" = 本文的 breakdown
```

**段落 × tier 合成表**：

| 条件 | 0 级 | 1 级 | 2 级 | 3 级 | 4 级 |
|---|---|---|---|---|---|
| bar 0–1 | intro | intro | build | build | build |
| bar 2–3 | intro | intro | build | **drop** | **drop** |
| bar 4–7 | build | build | build | build | build |
| bar 8–19 | drop | drop | drop | drop | drop |
| bar 20–23 | breakdown | breakdown | breakdown | **drop**（跳过 breakdown） | **drop** |

### 3.2 段落状态机与强制切换规则 `[已实现，建议细化]`

**常规切换**（在小节边界＝`pos == 0` 时生效）：

| 切换 | 触发 | 过门音效 |
|---|---|---|
| intro → build | bar 4 | 无 |
| build → drop | bar 8 | `crash(0.18)`（段落进入 drop 的一记镲） |
| drop → break | bar 20（tier ≤ 2） | `downlifter(1.1 bar)` + `crash(0.1)` |
| break → drop | bar 24 后的循环点 | `crash` |
| build 最后一小节 | `bar % 4 == 3` | `riser(1 bar)`（白噪上升） |

**强制规则（危机）**：

| 规则 | 实现 | 当前延迟 |
|---|---|---|
| tier ≥ 3 → 跳过 intro/break，进 drop | `sectionForBar` 直接返回 drop | ≤ 1 小节（开局前 2 小节有 build 保护期，从 bar 2 起 drop） |
| tier 4 → 加 `danger` 层（高音弦乐颤音 + 双镲 + 高音三连音刺） | `gatesFor`：`danger = drop && tier >= 4` | ≤ 1 小节 |
| tier 一次跳 ≥ 2 级 → 插入警报上升音 + 镲 | `setState`：`riser(0.55s)` + `crash` | 立即（setState 调用时） |
| 暂停 / 设置弹窗 → 压低 + 低通 820 Hz | `setPaused` | 立即 |
| 顶出 → 收尾和弦 + 下坠 + 2.6 s 淡出 | `gameOver()` | 立即 |

> `[建议]` 危机层（danger）与段落强制应提前到**下一拍（≤ 4 个 step）**生效，而不是等下一小节（最坏 1.7 s）。实现上在 `scheduleStep` 里对 `pos % 4 === 0` 时重算一次 gates 即可，代价极低。

### 3.3 逐小节力度曲线

力度由「层数 × pad 截止 × 过门 + 侧链深度」共同构成，不额外加一条独立增益自动化（过渡已在小节边界上，硬切反而更像游戏配乐）。下表是**设计目标**（相对 drop 的等效响度，不是绝对 dBFS；绝对校准见 §6.5）：

| 小节 | 段落 | 开启层数（段内最高） | pad 低通截止 | 动态标记 | 等效响度（drop = 0 dB） |
|---|---|---|---|---|---|
| 0–3 | intro（tier ≤ 1；tier ≥ 2 时变 build） | 3（kick/pad/hat） | 760 Hz | 稀疏、留白 | −9 dB |
| 3 | intro | 3 | 760 | 最后 1 小节可加 half-bar fill | −8 dB |
| 4–6 | build | 6–7（kick/bass/pad/hat/clap/arp，tier ≥ 2 再加 sub） | 760（tier 0） | 逐小节 +1 层感 | −7 → −5 dB |
| 7 | build | 6–7 + riser | 760 | riser 贯穿整小节 | −4 → −2 dB |
| 8–11 | drop（前半） | 7–9 | 760 + 520×tier | 主歌全奏，lead 主题 | 0 dB |
| 12–15 | drop（中段） | 7–9 | 同上 | 乐句变奏（第 5–8 小节） | 0 dB |
| 16–19 | drop（尾段） | 7–12 | 同上 | `[建议]` 每 4 小节补一次 crash，加强 build 感 | 0 → +0.5 dB |
| 20–23 | breakdown（实现名 break） | 3（pad/arp/lead） | 760 + 520×tier（可再关小） | downlifter 进入，抽掉鼓/贝斯 | −8 dB |
| 24+ | drop | 同 8–19 | 同上 | 循环 | 0 dB |

pad 低通截止随 tier 打开：`760 + tier × 520` Hz（tier 0…4 → 760 / 1280 / 1800 / 2320 / 2840 Hz），并在每个和弦内 `linearRamp` 到 `×1.22` 制造缓慢 Opening 感。

### 3.4 PvZ 参考结论（用于本规格的动态规则）

| PvZ 的做法 | 结论 | 本作落地 |
|---|---|---|
| 原版 PvZ 由 Laura Shigihara 设计成**动态分层**：随僵尸攻势逐步加入乐器，避免长时间游玩的听觉疲劳 | 分层 ≠ 换曲；层数要随威胁连续起伏 | 风险等级 0–4 控制层数；低风险时抽掉鼓组，回到 pad/arp 稀疏状态 |
| PvZ 社区逆向：打击乐用「Burst」机制，屏幕僵尸数 ≥ 阈值时鼓/镲**淡入**，低于阈值淡出；部分关卡以单流音乐的通道级音量实现 | 打击乐是「能量指示器」，可独立门控；必须用淡入淡出而非硬切 | 所有 stem 用 `setTargetAtTime` 十字淡（开 60 ms / 关 160 ms）；kick/hat/perc 与 melody 层独立开关 |
| PvZ2 用 Wwise `Music_World` 状态机（PreGame / GameStart / HugeWave / HugeWave_2 / **FinalWave** / WinGame / LoseGame），段落切换在 **Next Beat** 上做 Exit Cue + 淡出 | 段落是「状态」而不是循环曲；切换要落在节拍/小节边界 | `sectionForBar()` 状态机 + 小节边界切换 + `crash`/`downlifter` 过门；「最终波次」= tier 4 全开 + danger 层 |
| 最终波次整体更激烈 | 终极状态是「整体加成」，不是只多一层 | tier 4：底鼓满、滚动贝斯、主音高八度、危险层 + 满 16 分镲（见 §5.4） |

参考链接（结论级引用，详见 §12）：
- [Interview: The Terrifying True Story of The Plants vs. Zombies Soundtrack（Gamasutra / Game Developer, 2009）](https://www.gamedeveloper.com/game-platforms/interview-the-terrifying-true-story-of-the-i-plants-vs-zombies-i-soundtrack)
- [PvZ2 BNK 底层原理与分波音乐教程（博客园）](https://www.cnblogs.com/MeteorFlower/p/19822075) — Wwise `Music_World` 状态与「Exit source at Next Beat」+ 淡出的段落切换做法
- [PvZ 社区开源逆向：单流音乐 + 通道级音量（知乎）](https://zhuanlan.zhihu.com/p/2012840462369706532) — 打击乐 Burst 阈值淡入/淡出

---

## 4. Stem 清单与合成配方

### 4.0 Stem 总表 `[已实现]`

`相对 dB` 以 kick 重音（包络峰值 0.62）为 0 dB 参考，**均为总线前的振荡器/包络峰值**；到 master 还要加音乐总线增益（默认音量下约 −10.8 dB，见 §6.5）。

| ID | 层（layer 名） | 触发网格 | 合成要点（详见下方分表） | 峰值（线性） | 相对 dB | 发送（混响 / 延迟） | 声像 |
|---|---|---|---|---|---|---|---|
| K-01 | `kick` | pos % 4 == 0（四踩，小节首重音） | 正弦 168→52→43 Hz + 高频噪声点击 | 0.62 / 0.50 | 0 / −1.9 | 0 / 0 | 0 |
| H-01 | `hat`（闭镲） | pos % 2 == 0（tier ≥ 2 时全部 16 分；tier 4 额外奇数格） | 噪声 HP 7.8k + BP 11k，0.042 s | 0.07 / 0.045 / 0.022 | −18.9 / −22.8 / −29.8 | 0.16 / 0 | 0 |
| H-02 | `hat`（开镲） | pos 2,6,10,14（drop 且 tier ≥ 2） | 噪声 HP 6.2k + BP 9.5k，0.19 s | 0.05 | −21.9 | 0.16 / 0 | 0 |
| P-01 | `perc`（拍手） | pos 4, 12 | 噪声 BP 1.5k + 正弦 185→150 Hz | 0.34 | −5.2 | 0.16 / 0 | 0 |
| B-01 | `bass`（offbeat） | 奇数 16 分（8 分反拍） | 双锯齿 detune −7¢，LP Q5，截止 1100→374 Hz | 0.34 | −5.2 | 0 / 0 | 0 |
| B-02 | `roll`（滚动贝斯） | 每 16 分（drop 且 tier ≥ 3） | 锯齿 + 方波（低八度），LP Q7，2400→520 / 1500→380 | 0.30 / 0.216 | −6.3 / −9.2 | 0 / 0 | 0 |
| B-03 | `sub` | 每小节 pos 0（drop/build 且 tier ≥ 2） | 正弦 `root−12`，0.94 bar | 0.22 | −9.0 | 0 / 0 | 0 |
| A-01 | `pad` | 每小节 pos 0（常开） | 4 音 × 3 锯齿（±11¢），LP Q0.8，`760+520×tier` Hz | 0.20 | −9.8 | 0.30 / 0 | 4 点铺开 ±0.375 |
| M-01 | `arp` | 每 16 分（arp 开时） | 锯齿 + 三角，LP Q2.6，5200→1000 Hz | 0.075 | −18.3 | 0.22 / 0.45 | `(idx−1.5)×0.22` |
| M-02 | `lead` | 主旋律网格 | 3 锯齿（±12¢），LP Q1.1，6200→3600 Hz | 0.13 | −13.6 | 0.34 / 0.45 | +0.08 |
| M-03 | `lead8`（高八度） | 随 `lead`（drop 且 tier ≥ 3） | 同 lead 音色 +12 半音 | 0.05 | −21.9 | 0.34 / 0.45 | +0.08 |
| M-04 | `danger`（危险弦乐） | 每小节 pos 0（drop 且 tier 4） | 每和弦音 2 锯齿 +12，±19¢，BP 2.1k Q1.6，7.5 Hz 颤音 | 0.085 | −17.3 | 0.45 / 0 | 0 |
| M-05 | `danger`（警报刺） | 偶数 16 分（danger 开时） | pluck 音色，和弦音 +24 快速来回 | 0.05 | −21.9 | 0.22 / 0.45 | `((pos%4)−1.5)×0.3` |
| M-06 | `danger`（双镲） | 奇数 16 分（danger 开时） | 同闭镲，0.02 | 0.02 | −29.8 | 0.16 / 0 | 0 |
| FX-01 | `riser` | build 最后一小节 pos 0 | 噪声 BP 320→8800 Hz 扫一整小节 | 0.085 | −17.3 | 0.40 / 0 | 0 |
| FX-02 | `downlifter` | 进入 break 时 | 噪声 BP 7200→260 Hz，1.1 bar | 0.10 | −15.8 | 0.40 / 0 | 0 |
| FX-03 | `crash` | 进入 drop / 该层触发时 | 噪声 HP 4.2k + BP 8.2k，0.95 s | 0.18（段）/ 0.08/0.10 | −10.7 | 0.40 / 0 | 0 |
| EV-01 | `accent:clear` | 事件（见 §7.1） | 当前和弦 4 音 +12 的锯齿刺，0.26 s | 0.068–0.122 | −19.2 ~ −14.1 | 0.34 / 0.45 | 0 |
| EV-02 | `accent:garbage` | 事件（见 §7.2） | 正弦 120→46 Hz，0.3 s + downlifter 0.5 s | 0.16 / 0.05 | −11.8 / −15.8 | 0 / 0.40 | 0 |
| EV-03 | `accent:levelup` | 事件（见 §7.3） | 三角波小三和弦上行 [0,3,7,12]，4 × 55 ms | 0.055 | −21.0 | 0.22 / 0 | 0 |
| EV-04 | `gameOver` | 事件（见 §7.5） | 当前和弦 −12 的锯齿长音 + 下坠 + 淡出 | 0.10 | −15.8 | 0.30 / 0 | 0 |

> 注：`kick / hat / perc` 直接接 master（不参与底鼓侧链泵）；`bass / roll / pad / arp / lead / sub / danger` 全部经过 `bus.pump`。

### 4.1 鼓组配方

| 参数 | K-01 底鼓 | H-01 闭镲 | H-02 开镲 | P-01 拍手 | FX-03 镲/冲击 |
|---|---|---|---|---|---|
| 源 | 正弦振荡器 + 噪声 30 ms | 共享噪声 buffer | 共享噪声 buffer | 噪声 200 ms + 正弦 | 共享噪声 buffer 1.0 s |
| 音高/滤波 | 168 → 52 → 43 Hz（0.075 / 0.28 s） | HP 7800 Q0.8 → BP 11000 Q1.2 | HP 6200 Q0.8 → BP 9500 Q1.2 | BP 1500 Q1.1；正弦 185→150 Hz | HP 4200 Q0.7 → BP 8200 Q0.7 |
| 包络 | 起音 4 ms，衰减至 0.30 s | 1 ms 起音 / 42 ms 衰减 | 1 ms / 190 ms | 2 ms → 20 ms 落 35% → 170 ms | 2 ms 起音，指数衰减 950 ms |
| 电平峰值 | 0.62（小节首）/ 0.50 | 0.07（重音）/ 0.045 / tier4 额外 0.022 | 0.05 | 0.34 | 0.18（段落）/ 0.08（B2B）/ 0.10（break 进入） |
| 发送/声像 | 干声、居中 | 混响 0.16、居中 | 混响 0.16、居中 | 混响 0.16、居中 | 混响 0.40、居中 |
| 网格 | 每拍（pos 0,4,8,12） | 偶数 16 分（8/小节）；tier ≥ 2 时 16 分满铺；tier 4 再叠奇数格 | pos 2,6,10,14 | pos 4,12 | 段落过门 |

**底鼓要点**：尾巴落到 43 Hz（≈ F1），在 F 和弦时与 sub 的 F1 近同度，但 sub 走 `bus.pump` 侧链（被压低到 0.32），故不会互相打架；如需更保险，可把最后一段扫到 48–50 Hz。

### 4.2 低音组配方

| 参数 | B-01 offbeat bass | B-02 rolling 16th bass | B-03 sub |
|---|---|---|---|
| 振荡器 | 2 × sawtooth（detune −7¢） | sawtooth + square（低八度） | sine |
| 音高 | 和弦 `root`（A2/F2/C3/G2） | 和弦 `root` | `root − 12` |
| 滤波 | LP Q5，1100 → 374 Hz（随 note） | LP Q7，重音 2400→520，非重音 1500→380 | 无（正弦） |
| 包络/时值 | 4 ms 起音，0.8 step（≈86 ms） | 3 ms 起音，100 / 85 ms | 60 ms 起音，0.94 bar |
| 电平峰值 | 0.34 | 0.30（重音）/ 0.216 | 0.22 |
| 网格 | 奇数 16 分 | 每 16 分，`pos % 4 == 0` 重音 | 每小节 1 次 |
| 互斥规则 | — | **roll 开启时 offbeat bass 不再排音符** | 与 offbeat/roll 同调域，靠侧链避让 |

### 4.3 和声组：supersaw pad

| 参数 | 值 |
|---|---|
| 每和弦音振荡器 | 3 × sawtooth，`detune = −11 / 0 / +11` 音分 |
| 每小节振荡器总数 | 4 音 × 3 = 12 |
| 滤波 | LP Q0.8，截止 `760 + 520×tier` Hz，段内线性到 ×1.22 |
| 振幅包络 | 0.32 s 线性起音 → 保持到 `max(0.35, dur×0.72)` → 指数收尾到 0.0008 |
| 时值 | 0.99 bar（相邻和弦交叠一点点，避免空隙） |
| 电平峰值 | 0.20（总线前，4 音共用） |
| 混响发送 | 0.30（2.1 s 板式 IR） |
| 声像 | 4 个音分别 −0.375 / −0.125 / +0.125 / +0.375 |
| 侧链 | 经过 `bus.pump`，每个底鼓压低到 0.32，160 ms 回弹 |

> 这是本曲的「底色」。它必须**一直开着**（gate 恒 1），因为它是动荡局势中唯一稳定的和声参照。

### 4.4 旋律组配方

| 参数 | M-01 琶音 pluck | M-02 主音 lead | M-04 危险弦乐 | M-05 警报刺 |
|---|---|---|---|---|
| 振荡器 | saw + triangle（同音） | 3 × saw（±12¢） | 每音 2 × saw（±19¢） 再 +12 半音 | 同 pluck |
| 音高 | 和弦音 + 12，再按 `(pos%12) ≥ 6 ? +12 : 0` 跳八度；型循环 `[0,1,2,3,2,1]`（pos%6） | 主旋律表（§2.3） | 当前和弦 4 音 +12 | 和弦音 +24 的 4 音序列 |
| 滤波 | LP Q2.6，5200 → 1000 Hz（0.09 s） | LP Q1.1，6200 → 3600 Hz | BP 2100 Q1.6（窄带） | LP Q2.6 同 pluck |
| 包络 | 2 ms 起音，115 ms | 12 ms 起音，按连音时值 | 250 ms 起音，整小节 | 115 ms |
| 电平峰值 | 0.075 | 0.13（高八度层 +0.05） | 0.085 | 0.05 |
| 发送/声像 | 混响 0.22、延迟 0.45、`(idx−1.5)×0.22` | 混响 0.34、延迟 0.45、+0.08 | 混响 0.45、居中 | 混响 0.22、`((pos%4)−1.5)×0.3` |
| 网格 | 每 16 分 | 主旋律网格 | 每小节 1 次 | 偶数 16 分 |

**arp 音型可执行定义**：`pool = chord.notes`（4 音）；`pat = [0,1,2,3,2,1]`；`idx = pat[pos % 6]`；`midi = pool[idx] + 12 + ((pos % 12) >= 6 ? 12 : 0)`；`pan = (idx − 1.5) × 0.22`。

### 4.5 瞬态过门层

| 层 | 事件 | 合成 | 时长 | 电平 | 发送 |
|---|---|---|---|---|---|
| FX-01 riser | build 段最后一小节（`section=="build" && bar%4==3`） | 噪声 → BP Q2.2，320 → 8800 Hz 指数扫 | 1 bar | 0.085 | 混响 0.40 |
| FX-02 downlifter | 进入 break 时；garbage 事件 | 噪声 → BP Q1.4，7200 → 260 Hz | 1.1 bar / 0.5 s | 0.10 / 0.05 | 混响 0.40 |
| FX-03 crash | 进入 drop；B2B 或 4 行消行事件 | 噪声 → HP 4.2k + BP 8.2k | 0.95 s | 0.18 / 0.08 | 混响 0.40 |

### 4.6 侧链（pump）`[已实现]`

| 参数 | 值 |
|---|---|
| 插入位置 | `bus.pump`（gain），串在 master 之前 |
| 触发 | 每次 `kick` 落点（pos % 4 == 0） |
| 形状 | `gain.setValueAtTime(0.32, t)` → `linearRampToValueAtTime(1, t + 0.16)` |
| 深度 | −9.9 dB；恢复 160 ms（≈ 1.5 个 16 分） |
| 受影响层 | pad / bass / roll / arp / lead / lead8 / sub / danger |
| 不受影响 | kick / hat / perc（避免打击乐自己抽自己） |

> `[建议]` 按 tier 加深：tier 0–1 用 0.45（−6.9 dB），tier 2–3 用 0.32，tier 4 用 0.26（−11.7 dB）。高级别时 pump 更深 = 更「推」。

### 4.7 总线、发送与共享资源 `[已实现]`

```
  各 stem 层增益 L.*
    ├─ kick / hat / perc ───────────────┐
    ├─ 和声 / 旋律 / 贝斯 / sub（经 bus.pump）──┤
    │     pump ← 底鼓落点自动化           │
    ├─ send.pad/.lead/.arp/.perc/... → 混响（Convolver 2.1s，revOut 0.9）─┤
    └─ pluck / lead / clear-stab → 延迟（3/16 = 321.4ms，反馈 0.34，LP 3.2k，out 0.45，声像 −0.35）
                                        │
                                   bus.master（音量，淡入淡出）
                                        │
                                   bus.duck（暂停时 0.4）
                                        │
                                   bus.lp（暂停时 820Hz）
                                        │
                                   HP 30Hz → 峰值 EQ 2400Hz −1.5dB → 高架 6.5kHz +3.5dB
                                        │
                                   压缩 -14dB / knee16 / ratio3 / 6ms / 180ms
                                        │
                                   限幅 -1.5dB / ratio20 / 2ms / 100ms
                                        │
                                   ctx.destination
```

- 共享噪声源：**1.2 s 单声道白噪 buffer**，所有镲 / 拍手 / riser / downlifter / crash 复用（用 `start(t, offset, dur)` 取不同片段，省内存与分配）。
- 混响 IR：**2.1 s 立体声**，指数衰减生成；移动端见 §9.4。
- 延迟：3 个 16 分（321.4 ms），与 8 分/16 分网格天然同相，不会糊拍。

---

## 5. PvZ 式动态规则

### 5.1 输入量（直接读引擎现有变量）`[已实现]`

| 输入 | 引擎取值 | 说明 |
|---|---|---|
| `height`（地形高度） | `stackHeight(board)` | 从矩阵底算起的占用行数（含顶部缓冲行，实际 0–40；风险计算里 clamp 到 0–20） |
| `pending`（待受垃圾） | `atkTotal(playerAtk) + playerGarbagePending` | **`[待落地]`** 应再加上 `backfirePending`（单人反噬模式回弹到自己头上的行数），否则反噬练习模式下压力被低估 |
| `combo` | `combo > 0 ? combo : 0` | 当前连击链（-1 已重置） |
| `b2b` | `!!b2b` | 连续困难消行状态 |
| `level` | `level` | 等级（重力来源；对战模式不升级，恒为 1） |
| `pieces` | `pieces` | 预留：可用于「开局前 N 块不进入高等级」的软约束 |
| 濒死（显式） | `[待落地]` | 建议加 `maxH + G_next >= 17`（与引擎 `BW_DANGER_ROWS` 的生成位 ❌ 完全同口径）作为硬输入，用于立即切 tier 4 |

采样频率：**160 ms 一次**（`bgmTick` 累加 dt 后采样），传给 `BlockfallBGM.setState()`。

### 5.2 风险评分公式 `[已实现]`

```text
h  = clamp(height, 0, 20)
p  = clamp(pending, 0, 40)
c  = clamp(combo, 0, 30)
lv = clamp(level, 1, 40)

hn = clamp((h − 4) / 12, 0, 1)      // 4 行以下 = 0；16 行 = 1
pn = clamp(p / 10, 0, 1)            // 10 行待受 = 1
cn = clamp(c / 8, 0, 1)
ln = clamp((lv − 1) / 14, 0, 1)

risk_raw = 0.58·hn + 0.27·pn + 0.08·cn + 0.07·ln + (b2b ? 0.04 : 0)
if (h + p >= 17) risk_raw = max(risk_raw, 0.78)   // 下一波就顶出
if (h >= 18)     risk_raw = max(risk_raw, 0.86)   // 已经贴着天花板
risk     = 0.55·risk + 0.45·risk_raw      // 每 160 ms 一次一阶平滑，时间常数 ≈ 0.27 s
risk     = clamp(risk, 0, 1)
```

设计意图：**地形高度占绝对大头**（0.58），待受垃圾次之（0.27），combo/B2B/等级只做「手感微调」（0.08/0.07/0.04）。因此「堆得高」永远比「打得漂亮」更危险，符合方块堆叠对局的真实压力来源。

### 5.3 分级阈值、滞回与防抖

| 等级 | 0 | 1 | 2 | 3 | 4 |
|---|---|---|---|---|---|
| 进入阈值（风险 ≥） | — | 0.18 | 0.36 | 0.56 | 0.76 |
| 回落阈值（风险 <） | — | 0.11 | 0.29 | 0.49 | 0.69 |
| 音乐语义 | 安全 | 常态 | 加压 | 高压 | 濒死/最终波 |

- **滞回带宽 0.07**：上升立即生效（在 160 ms 采样边界），下降要跌破 `阈值 − 0.07` 才回落，避免在临界高度反复微操时层一直抽搐。
- **一阶平滑**（`0.55/0.45`，采样周期 160 ms）提供约 0.27 s 惯性，等效额外防抖。
- 一次跳级 ≥ 2 时（如 0 → 2、2 → 4）插入「警报上升音 + 镲」的听觉提示（`riser 0.55 s` + `crash`）。
- `[建议]` 再加**最小停留时间**：升级后 ≥ 2 小节内不降级；tier 4 离开后 2 小节内不低于 tier 3。代价是 4 行逻辑，收益是危机段不会「一闪而过」。
- `setDynamic(false)`（设置里关掉「动态配乐」）时固定 tier = 2，用于录音 / 排查。

### 5.4 风险等级 × 层门控矩阵 `[已实现，精确表]`

`F` = 满开（gain 1）、`O` = 关（gain 0）；表格为 `gatesFor(section, tier)` 的实际输出（`t` 为段落内有效等级，见 §5.5）。

| 层 | intro | build t=1 | build t≥2 | drop t=0 | drop t=1 | drop t=2 | drop t=3 | drop t=4 | breakdown |
|---|---|---|---|---|---|---|---|---|---|
| `kick` | F | F | F | F | F | F | F | F | O |
| `bass`（offbeat） | O | F | F | F | F | F | F* | F* | O |
| `roll`（16 分滚动） | O | O | O | O | O | O | F | F | O |
| `sub` | O | O | F | O | O | F | F | F | O |
| `pad` | F | F | F | F | F | F | F | F | F |
| `hat`（闭镲） | F | F | F | F | F | F | F | F | O |
| `hat`（开镲） | O | O | O | O | O | F | F | F | O |
| `clap` | O | F | F | F | F | F | F | F | O |
| `arp` | O | F | F | O | F | F | F | F | F |
| `lead` | O | O | O | F | F | F | F | F | F |
| `lead8`（高八度） | O | O | O | O | O | O | F | F | O |
| `danger`（危险弦乐+警报） | O | O | O | O | O | O | O | F | O |

`*` 滚动贝斯开启时 offbeat bass 不再排音符（层门控仍为 F，但调度逻辑优先 roll）。

**读法**：等级只决定「加几层」，段落决定「骨架」。例如 break 段即使 tier 4 也保留 pad/arp/lead（`gatesFor` 对 break 不查 tier），但 §3.1 的 `sectionForBar` 会在 tier ≥ 3 时直接跳过 break，所以实际听到的是 drop。

### 5.5 段落 × 等级合成规则 `[已实现]`

```text
build: t = max(1, tier)      // build 至少按 1 级编曲（有鼓有贝斯）
intro: t = min(tier, 1)      // intro 最多 1 级
break: t = tier
drop : t = tier
gate(层) = sectionGate(层) AND tierGate(层)
```

- **一次性过门层**（riser / downlifter / crash）**只由段落触发**，不受 tier 门控（它们本身就是段落切换信号）；
- **事件层**（EV-01…04）只由游戏事件触发，不受段落门控（但 game over 会先停 BGM）；
- `danger` 层必须 **drop 且 tier 4**（段落与等级双条件），避免在 break 段出现「警报弦乐」破坏留白。

### 5.6 危机强制切换规则

| 条件 | 动作 | 目标延迟 |
|---|---|---|
| tier 升到 ≥ 3（含一次跳 2 级） | 跳过 intro/break，直接 drop；插警报 riser + crash | ≤ 1 小节（开局前 2 小节为 build 保护期；`[目标]` ≤ 1 拍） |
| tier == 4 | 打开 `danger` 层（高音弦乐 + 双镲 + 警报刺） | ≤ 1 小节（`[目标]` ≤ 1 拍） |
| 显式濒死（`maxH + G_next ≥ 17`，与生成位 ❌ 同阈值） | `[待落地]` 立即 tier 4 + 强制 drop | 下一个 16 分 |
| 顶出 / 结算 | `gameOver()`：收尾和弦 + 下坠 + 2.6 s 淡出 | 立即 |
| 暂停 / 弹窗 / 切后台 | 压低 + 低通 820 Hz（不丢相位） | 立即 |

### 5.7 调试与测试钩子 `[已实现]`

| 接口 | 用途 |
|---|---|
| `BlockfallBGM.debug()` | 返回 `{playing, bar, step, section, tier, risk, gates, chord, voices, ctxState, sampleRate}` |
| `setForcedTier(n)` / `setForcedSection(s)` | 强制等级 / 段落（验收用，不参与风险逻辑） |
| `renderOffline(sec, {tier, section, dynamic, sampleRate})` | `OfflineAudioContext` 离线渲染，返回 `{rms, peak, perSecond}`，用于无头回归 |
| `setDynamic(false)` | 固定 tier 2 |
| `isPlaying()` / `setVolume(v)` / `setPaused(on)` | 运行控制 |

### 5.8 风险分级回归向量（可照抄为断言）

| # | 输入 `{height, pending, combo, level, b2b}` | `risk_raw` | 期望等级 |
|---|---|---|---|
| A | `{0, 0, 0, 1, false}` | 0.000 | 0 |
| B | `{8, 0, 0, 5, false}` | 0.178 | 0（临界下侧，验证 0.18 门槛） |
| C | `{8, 1, 0, 5, false}` | 0.205 | 1 |
| D | `{11, 2, 2, 6, false}` | 0.415 | 2 |
| E | `{14, 5, 4, 8, true}` | 0.725 | 3 |
| F | `{16, 7, 6, 10, true}` | 0.914 | 4 |
| G | `{18, 0, 0, 3, false}` | 0.590 | 3（纯高塔、无垃圾） |
| H | `{10, 0, 8, 20, true}` | 0.454 | 2（高连击但塔不高） |

**滞回断言**：当前 tier 4 时，`risk = 0.70 > 0.69` 应保持 4；降到 `risk = 0.68` 才允许回 3。当前 tier 2 时，`risk = 0.35` 保持 2（回落门槛 0.29），`risk = 0.28` 才回 1。

---

## 6. 与既有音效的共存

### 6.1 既有音效事实（不可改动）`[已验证]`

| 事实 | 数值 / 行为 |
|---|---|
| 总线 | `sfxMaster → HP 140Hz Q0.7 → 高架 8.5kHz +3dB → 并联激励（2.5kHz+, 3.5% 湿）→ 压缩（-8dB/ratio3/5ms/180ms）→ 限幅（-2dB/ratio20）→ destination` |
| 波形 | 三角波为主；T-Spin 家族有正弦八度泛音；B2B 镲与硬降/锁定是噪声层 |
| 音高集合 | C 大调音级：F3（174.6 Hz）+ F4–F6（349.2–1396.9 Hz）；Combo 低音 C3–A5（130.8–880 Hz）；Perfect Clear 为 F 大三和弦 F4+C5+F5 |
| 移调 | 攻击行数 / B2B / Combo 附加攻击 → 按音级上行（仍在 C 大调集合内） |
| 单音峰值 | `gain × SOURCE_GAIN(6)`：普通消行 0.6、T-Spin 0.54、硬降底鼓 0.588（压缩前；过主音量 0.8 与压缩后约 −6~−8 dBFS） |
| 时值 | 消行 0.085–0.126 s，T-Spin 音串 0.2–0.5 s，Combo 低音最长 0.46 s，Perfect Clear 0.75 s |
| 低端 | 140Hz 高通会削掉音效基频以下的部分（硬降 55Hz 主体几乎不出现，只剩 140–300Hz 的「啪/咚边」） |
| 独立总线 / 主音量 | `tune.volume` 控制 SFX 主增益；`tune.music` 独立控制 BGM；两者互不影响（明确语义） |

### 6.2 频率地图与频段分配

| 频段 | BGM 占用 | SFX 占用 | 共存规则 |
|---|---|---|---|
| 20–55 Hz | kick 体、sub 根音 | 几乎没有（140Hz 高通后残留极少） | **BGM 独占** |
| 55–140 Hz | kick 尾、bass 基频 | 被 140Hz 高通削掉 | **BGM 独占**（硬降/锁定的低频只以 140–300Hz 出现） |
| 140–300 Hz | kick 点击、bass 二次谐波、pad 根音 | 硬降/锁定/抬升的低频重心 | BGM 由底鼓侧链让出瞬态窗口 |
| 300–350 Hz | pad 内声部 | 音效最低音 F3 的 2 次谐波 | 低电平共存 |
| **349–1400 Hz** | **lead / arp / 危险层 / 清行刺** | **消行音效主能量（基频 + 3 次谐波）** | **最关键：BGM 旋律层必须比音效低 ≥ 10 dB，并在消行瞬间让位（§6.4）** |
| 1.4–2.5 kHz | arp 高次、镲边 | T-Spin 高次分音、激励器 | 低电平共存 |
| 2.5–8.5 kHz | 闭/开镲、riser | 镲 / hiss / AIR 高架 | BGM 轻让位（2400 Hz −1.5 dB）+ 6.5 kHz +3.5 dB 空气感 |
| 8.5 kHz+ | 不开高架 | AIR 提升 + 激励 | BGM 主动让出 |

### 6.3 选调与和声避让

1. **同调域选调**（§2.1）：A 小调与音效的 C 大调/F 音级音级集合一致，**零调外冲突**；Perfect Clear 的 F 大三和弦 = VI 级，落在和声内。
2. **禁止变化音**，尤其 G♯；否则会与音效的 G 自然音形成小二度。
3. **pad voicing 顶音 ≤ G4（392 Hz）**，避开音效主频段下沿（F4 349 Hz 起）；与 F3（174.6 Hz）只允许八度/四度/大二度关系。
4. **F 和弦与 F3 同度**：F voicing 含 F3，与「0 行/单行消行」的 F3 同度——靠电平差（pad −9.8 dB 相对 kick）与侧链解决；若实听仍糊，换 §2.2 的保守 voicing。
5. **C 和弦的 E4 vs 音效 F4**：E4（329.6）与 F4（349.2）是半音，仅当音效奏响 F4（Perfect Clear / 少见的 Combo 高音）时才会轻微拍频；`[建议]` 在 Perfect Clear 事件期间把 pad 的 E4 声部临时 −3 dB（或整体 −2 dB 0.8 s）。

### 6.4 时间避让：事件侧链 `[部分已实现，建议强化]`

| 机制 | 现状 | 建议 |
|---|---|---|
| 消行瞬间 BGM 旋律让位 | 未实现 | 引擎在 `applyScore` 调 `sfxClear` 的同时调 `BlockfallBGM.duck(0.18)`：把 `lead/arp/danger` 的层增益 ×0.45、pad ×0.75，60 ms 内压下、180 ms 恢复。消行音效 0.085–0.5 s，正好盖住最需要清晰度的瞬态 |
| BGM 侧链 | 底鼓 pump（0.32 / 160 ms）已实现 | 保持；tier 越高泵越深（§4.6） |
| 事件加花时序 | 消行加花在 `currentTime + 20 ms` 立即触发（与 SFX 的 `+15 ms` 几乎同时） | 可接受：加花是锯齿、电平低（相对 kick −14~−19 dB），且会与音效错开音色；若察觉掩蔽，把加花量化到**下一个 16 分**（≤ 107 ms 延迟），让音效音头独占 |
| 硬降 / 锁定 | 音效底鼓被 140Hz 高通剪掉低端，只留 140–300Hz 的「实体」 | BGM kick 独占 140Hz 以下，天然不抢；BGM kick 尾不要长于 0.3 s |
| Combo 低音（C3–A5，最长 0.46 s） | 与 BGM bass/lead 同频段 | 靠电平差 + pump；`[建议]` combo 事件也触发 §6.4 的 duck |

### 6.5 电平预算与校准流程 `[可执行]`

**总线增益**：`master = (musicVolume² × 0.95)`。默认 `musicVolume = 0.55` → master ≈ 0.287（约 −10.8 dB）；滑块 0–100 映射 `musicVolume = v/100`，平方曲线让小音量更细腻。

**目标**（`renderOffline` 内部固定以 `volume = 0.8` 渲染，即 master ≈ 0.608；下表按该口径）：

| 对象 | 目标 |
|---|---|
| BGM 峰值（`renderOffline`，volume 0.8） | **≤ 0.90**（限幅器 −1.5 dB 兜底；超了就是 stem 叠太满，先压 lead/arp） |
| BGM 短时 RMS（300 ms） | 以第一次调平后的 `perSecond` 作**回归基线**，之后改动不得比基线高 > 1.5 dB |
| intro vs drop 的 RMS 差 | **≥ 6 dB**（证明分层动态真的存在） |
| 相邻秒 RMS 跳变 | ≤ 6 dB（避免段落硬切） |
| 音效 vs BGM 在 349–1400 Hz 的瞬时能量差 | **≥ 10 dB**（硬指标，手动 A/B 判定） |

**校准步骤（照做即可）**：

1. 用 `BlockfallBGM.renderOffline(8, { tier: 4, section: "drop", sampleRate: 44100 })` 得到 BGM 的 `peak / rms / perSecond`；要求 `peak ≤ 0.90`、`intro` 的 rms 比 `drop` 低 ≥ 6 dB；把数值记为本节「回归基线」。
2. 开局后把 `musicVolume` 拉到 100，连续做「四行消行 + T-Spin + B2B + 高 Combo」15 秒；听感判据：**每一记消行音都要清楚浮在 BGM 之上**，BGM 不能被压成一条没有起伏的墙。
3. 若消行音发闷：先降 lead 0.13 → 0.11、arp 0.075 → 0.065，再考虑在 BGM 总线加 900 Hz 附近 −2.5 dB 的窄让位槽（当前只有 2400 Hz −1.5 dB 轻让位 + 6.5 kHz +3.5 dB 空气感，防的是镲/高次谐波与整体发闷，对 349–1400 Hz 的基频区帮助有限）。
4. 调完写回 `bgm.js` 的常量表，并把 `renderOffline` 的 `peak/rms` 记录到本节下方（作为回归基线）。

### 6.6 禁忌清单

- ❌ 不要把 BGM 接到 `sfxMaster`（会改变音效压缩/限幅的工作点，违反「音效不可改动」）；
- ❌ 不要让 BGM 的 kick 尾巴压过音效硬降的瞬态（kick 尾 ≤ 0.3 s）；
- ❌ 不要再新增第三个 AudioContext（当前每页已有 SFX、BGM 两个，见 §9.3；理想是让 BGM 复用引擎的 `actx`）；
- ❌ 不要在 349–1400 Hz 放持续大音量长音（pad 顶音已限 G4，旋律层靠 duck 让位）；
- ❌ 不要用 G♯/B♭/E♭/C♯/F♯；
- ❌ 不要为了「更激烈」在 tier 4 提速 BPM（会破坏所有层的网格复用与音效节奏感），用加层与加镲代替。

---

## 7. 事件层设计（BGM 侧加花，不改动既有音效）

原则：事件层是**音乐回应**，不是替代音效。所有事件层都落回当前和弦（不跑调）、电平刻意低于音效、并且绝不重排 16 分网格。

### 7.1 消行 clear stab `[已实现]`

| 参数 | 值 |
|---|---|
| 触发 | `applyScore()` 里每有消除（`n > 0`）时，在 `sfxClear()` 之后调用 `bgmAccent("clear", {lines, b2b, perfect})` |
| 声音 | 当前和弦 4 音各 +12 半音的**锯齿和弦刺**（与音效三角波错开音色），经延迟 + 混响 |
| 包络 | 4 ms 起音，0.26 s 指数衰减 |
| 电平 | `0.05 + n × 0.018`（1 行 0.068 → 4 行 0.122，即相对 kick −19.2 → −14.1 dB） |
| 额外 | `b2b` 或 4 行时叠 `crash(0.08)` |
| 时序 | 立即（`currentTime + 20 ms`）；可选量化到下一个 16 分 |
| 设计意图 | 用「上行和弦刺」放大消行的正反馈；因为它是和弦内音，连打时和 Combo 音效（C 大调移调）也协和 |

### 7.2 垃圾行来袭 garbage `[已实现]`

| 参数 | 值 |
|---|---|
| 触发 | `playerTakeGarbage()` 末尾（垃圾行真正抬起后）→ `bgmAccent("garbage", {lines})` |
| 声音 | 低频闷响：正弦 120 → 46 Hz（0.3 s，峰值 0.16）+ `downlifter(0.5 s, 0.05)` |
| 与既有音效关系 | 引擎已有 `beep(150, 0.05, "square", 0.02)`（抬起瞬间）；BGM 闷响更低频（46 Hz 尾），两者一低一高不抢 |
| `[待落地]` 预警层 | 垃圾**排队**时（`resolveAttack` 把攻击压进 `playerAtk`）加「8 分音符低音鼓脉冲」，音量 ∝ `min(pending, 8)/8`，让玩家在抬起前就有听觉压力 |
| 节流 | 同一波只响一次；连续抬升按次数叠加但限 1 次/100 ms |

### 7.3 升级 level up `[已实现]`

| 参数 | 值 |
|---|---|
| 触发 | `applyScore()` 里 `levelNow > level` 时（与 `toast("LEVEL …")` 同点）→ `bgmAccent("levelup")` |
| 声音 | 三角波小三和弦上行琶音：当前和弦根音 +12 起 `[0, 3, 7, 12]`，4 个音 × 55 ms，峰值 0.055 |
| 设计意图 | 升级是玩家正反馈高点；三角波与既有音效同族，但走和弦内音，不抢消行音 |

### 7.4 濒死 / 危机警报 `[已实现（并入 danger 层）]`

| 参数 | 值 |
|---|---|
| 触发 | tier == 4 且段落为 drop → `gatesFor` 打开 `danger` 层 |
| 声音 1 | 危险弦乐：每和弦音 2 把 +12 半音锯齿、±19¢、BP 2.1 kHz Q1.6，7.5 Hz 颤音（每小节铺一次） |
| 声音 2 | 警报刺：和弦音 +24 的 4 音序列在偶数 16 分快速来回（像警笛「顶」上来） |
| 声音 3 | 双镲：奇数 16 分加 0.02 闭镲，制造密集感 |
| 音量 | 相对 kick −17.3 / −21.9 / −29.8 dB，始终低于音效 |
| `[待落地]` | 显式濒死（`maxH + G_next ≥ 17`）→ 立即 tier 4 + 强制 drop，不等小节边界 |

### 7.5 Perfect Clear / B2B `[已实现（借道 crash）]`

- Perfect Clear：现有音效是 F4+C5+F5 长音 0.75 s。BGM 侧`[建议]`额外规则：事件后**下一次和弦变化强制切到 F（VI）**并保留 1 小节，借「解决到 VI」放大完成感；当前实现只用 `crash(0.08)` + clear stab。
- B2B：已有 `sfxCymbal()`；BGM 侧 clear stab 电平不额外提升（避免与镲抢），仅叠 `crash(0.08)`。

### 7.6 结束 / Game Over `[已实现]`

| 参数 | 值 |
|---|---|
| 触发 | `finish()` / `finishVersus()` → `bgmEndMusic()` → `BlockfallBGM.gameOver()` |
| 声音 | 当前和弦各音 −12 的锯齿长音（0.10 峰值，2.2 s 衰减）+ `downlifter(1.6 s)`，随后 `stop(2.6)` 淡出 |
| 与既有音效关系 | 对战结算已有 `beep(880/90, …)`；BGM 收尾和弦起点更低、更长，不抢那一下 |
| 设计意图 | 「音乐先停、余音收尾」，比硬切自然；重开时 `start` 从 0.8 s 淡入，不残留旧相位 |

### 7.7 事件优先级与节流

| 优先级 | 事件 | 规则 |
|---|---|---|
| 1 | gameOver | 立即停排程 + 2.6 s 淡出 |
| 2 | levelup / clear | 立即；同帧多个 clear 只响一次（游戏逻辑每手最多一次） |
| 3 | garbage | 1 次/100 ms；同一波只一次 |
| 4 | crash / riser | 跟随段落，不与事件层叠加超过 2 个同时发声源 |

---

## 8. 工程接入

### 8.1 文件与挂载 `[已实现]`

| 文件 | 职责 |
|---|---|
| `src/shared/bgm.js`（新增） | 配乐引擎：时钟、合成、门控、风险、事件、离线渲染、`window.BlockfallBGM` 接口 |
| `src/shared/engine.js` | `SECTION: bgm bridge`：状态收敛 `syncBgm()` + 事件桥 `bgmAccent/bgmEndMusic/bgmTick`（BGM 不存在时全部 no-op） |
| `src/pages/player/manifest.json` | `scripts` 首位挂 `../../shared/bgm.js`（实验室页 / 挖掘页**不挂**） |
| 设置 UI | `swBgm`（音乐开关）、`swBgmDynamic`（动态配乐）、`inMusicVolume`（音乐音量 0–100） |
| `DEFAULT_TUNE` | 新增 `music: true`、`musicVolume: 0.55`、`bgmDynamic: true`（旧存档缺键按默认显示） |

### 8.2 对外接口契约 `[已实现]`

| 接口 | 语义 | 调用点 |
|---|---|---|
| `start()` | 从 intro 起播，0.8 s 淡入；重复调用幂等 | `start()`（用户手势内，解锁 AudioContext） |
| `stop(fade)` | 淡出停止（默认 1.2 s） | 关闭音乐 / 结束 |
| `setEnabled(on)` | 总开关；关 → `stop(0.5)` | `syncBgm()` |
| `setPaused(on)` | 压低 + 低通 820 Hz（不丢相位） | 暂停、设置弹窗、切后台 |
| `setVolume(v)` | 音乐音量 0–1（平方曲线） | `syncBgm()` 每次 |
| `setDynamic(on)` | 关掉动态 → 固定 tier 2 | 设置 |
| `setState({height,pending,combo,b2b,level})` | 风险输入，160 ms 一次 | `bgmTick(dt)` |
| `accent(type, data)` | 事件加花：`"clear"` / `"garbage"` / `"levelup"` | `applyScore()` / `playerTakeGarbage()` |
| `gameOver()` | 收尾和弦 + 淡出 | `finish()` / `finishVersus()` |
| `debug()` / `setForcedTier()` / `setForcedSection()` / `renderOffline()` / `renderBuffer()` | 调试、离线渲染与自动验收 | 控制台 / 自测 |
| `setMute(m)`（v1.1 新增） | 按层调试静音，`m = {kick:true, lead:false, …}`（仅供试听页/排查，不影响 `setEnabled` 与游戏内门控） | 控制台 / 试听页 |
| 设置偏好记忆（v1.1 新增） | 首次 `ensureLive()` 之前调用的 `setVolume/setDynamic` 先暂存，建好后补应用；任何页面手势顺手唤醒挂起的 AudioContext（避免 `#seed` 自动开局时音乐延迟） | `window.BlockfallBGM` 内部 |

> 接口以 `window.BlockfallBGM` 实际导出为准；本表是 v1 契约，后续只允许**向后兼容**地新增（`renderBuffer`、`setMute`、偏好预存即如此）。

**状态收敛规则（唯一入口）**：`syncBgm()` 在「进行中 → 播；暂停/弹窗 → 压低；结束 → 收尾；关音乐或不在局中 → 停」四态间收敛。`finish()` 里 `running` 已变 false，所以结束音必须走独立的 `bgmEndMusic()`（顺序不能反）。

### 8.3 帮助函数约定

- `envGain(t, dur, atk, peak, hold)`：起音 → 保持 → 指数收尾，**指数曲线终点写 0.0008 而不是 0**（`exponentialRampToValueAtTime(0)` 会抛异常 / 静音）；
- `noise(t, dur, offset)`：所有镲/噪声共享同一个 1.2 s buffer；
- `panNode(p)`：老浏览器无 `StereoPannerNode` 时退化为单声道（不报错）；
- 节点释放：短音源的 `stop()` 之后允许 GC；长音（pad/danger）每和弦重建、旧节点自然结束，不手动 disconnect 到 master 的共享节点。

---

## 9. CPU / 节点预算与移动端风险

### 9.1 预算目标

| 指标 | 桌面目标 | 移动 / 低功耗目标 |
|---|---|---|
| 同时活跃 AudioNode | ≤ 250 | ≤ 120 |
| 新建节点速率（drop + tier 4） | ≤ 300 / s | ≤ 120 / s |
| 新建 AudioBuffer | 稳态 **0**（全部预生成） | 0 |
| 常驻内存（噪声 + IR + 代码） | ≤ 3 MB | ≤ 2 MB |
| 长局 30 分钟后节点数 | 不随局时增长（无泄漏） | 同 |

### 9.2 drop + tier 4 峰值估算（按代码静态估算，非实测）

| 事件 | 每小节触发数 | 每个源/节点数 | 估算节点/小节 |
|---|---|---|---|
| kick | 4 | 5 | 20 |
| 闭镲 | 8 + 8(满铺) + 8(tier4 额外) = 24 | 4 | 96 |
| 开镲 | 4 | 4 | 16 |
| 拍手 | 2 | 5 | 10 |
| 滚动贝斯 | 16 | 4 | 64 |
| pad（每小节换和弦） | 1 | 12 源 + 8 节点 | 20 |
| sub | 1 | 2 | 2 |
| 琶音 pluck | 16 | 5 | 80 |
| 主音（含高八度） | ~7 音 | 6–12 | ~50 |
| 危险弦乐 + 警报刺 + 双镲 | 1 + 8 + 8 | 13 + 5×8 + 4×8 | 85 |
| **合计** | | | **≈ 440 节点 / 小节 ≈ 257 节点/s** |

> 结论：默认实现**在桌面端轻松**，但**移动端已接近上限**。tier 4 的「8 个奇数格闭镲 + 8 个额外双镲」是最大头（128 节点/小节）——`[建议]` tier 4 的额外镲改为**替换**而非叠加（开镲与闭镲互斥），可省下 ~25%。

### 9.3 移动端风险清单

| 风险 | 条件 | 表现 | 对策 |
|---|---|---|---|
| 音频线程过载 | 低端安卓 / tier 4 / 同时多个长音 | 爆音、declick 掉帧 | 低功耗模式（§9.4）；tier 4 镲互斥 |
| 两个 AudioContext | 每页 SFX 一个 + BGM 一个 | 内存翻倍、恢复时序复杂 | `[建议]` 让 `bgm.js` 注入引擎的 `actx`（需要把 `makeEngine(ctx)` 暴露给桥接层） |
| Convolver 2.1 s IR | 移动端 FFT 卷积开销大 | CPU 尖峰、发热 | 低功耗：换 2 抽头反馈延迟（Delay 90/170 ms + LP 3.2k + 反馈 0.3） |
| 后台节流 | 切后台 setInterval 变 1 Hz | 断音（已用「跳步不补音」兜底） | 已实现：落后 > 0.4 s 直接跳；切后台压低而非停 |
| iOS 手势解锁 | 首次页面加载 | AudioContext suspended → 无声 | 只在 `start()`（用户点击）里创建 / resume；已实现 |
| 采样率差异 | 44.1k / 48k / 省电 22.05k | 高频镲变暗、IR 长度变化 | 生成 buffer 一律用 `ctx.sampleRate`；不硬编码 44100 |
| 指数曲线到 0 | 任何包络 | 抛异常 / 静音 | 统一终点 0.0008（§8.3） |
| 自动化事件过多 | 每格都写 gate / 音量 | 主线程卡顿 | gate 只在变化时写（`applyGates` 对比 `gateState`）；64 分音符以上不做逐格自动化 |
| 蓝牙 / 无线延迟 | 全部 | 与画面不同步 | 纯 BGM 无同步要求，可接受 |

### 9.4 低功耗模式（`[待落地]`，设置项 `tune.bgmLowPower`）

| 项 | 常规 | 低功耗 |
|---|---|---|
| pad 振荡器 | 每音 3 把 | 每音 1 把（4 个） |
| 混响 | Convolver 2.1 s | 反馈延迟（替代 IR） |
| 琶音 | 每 16 分 | 每 8 分 |
| tier 4 额外镲 | 叠加 | 不叠加 |
| danger 弦乐 | 每音 2 把 | 每音 1 把 |
| 目标 | ≤ 250 并发节点 | ≤ 120 并发节点 |

检测建议：`navigator.hardwareConcurrency≤4`、`navigator.deviceMemory≤4`、`matchMedia('(prefers-reduced-motion: reduce)')` 任一命中即默认开；同时允许用户手动切换。

---

## 10. 验收清单（可照抄）

**A. 时钟与网格**

- [ ] 连续播放 5 分钟，`debug().bar` 与墙钟偏差 < 1 个 step（107 ms）；
- [ ] 切后台 30 s 再回来，不出现「补音爆发」（一次 tick 内排程音符数 < 5）；
- [ ] 同一时刻所有层落在同一 step（pad 换和弦、kick 落点、arp 落点为同 step 的整数倍）。

**B. 风险与门控**

- [ ] §5.8 回归向量 A–H 全部命中期望等级；
- [ ] 滞回：tier 4 时 risk 0.70 保持 4，0.68 回 3；tier 2 时 risk 0.35 保持 2，0.28 回 1；
- [ ] `setForcedTier(n)` + `debug().gates` 与 §5.4 矩阵完全一致（逐层断言）；
- [ ] `setForcedSection("intro"/"build"/"drop"/"break")` 与 §5.5 一致；
- [ ] tier 0 时无 clap/open/roll/sub/lead8/danger，tier 4 drop 时全开；
- [ ] tier 4 时 `danger` 层每小节有音符；tier 3 时无；
- [ ] 危机：tier 从 0 跳到 4 时，≤ 1 小节内出现 drop（`[目标]` ≤ 1 拍；开局前 2 小节有 build 保护期）。

**C. 离线渲染与峰值**

- [ ] `renderOffline(8, {tier:4, section:"drop"})`：`peak ≤ 0.90`、`perSecond` 无 > 6 dB 的相邻秒跳变，数值记入 §6.5 回归基线；
- [ ] `renderOffline(8, {tier:0, section:"intro"})`：`rms` 比 drop 低 ≥ 6 dB（证明分层动态存在）；
- [ ] 反复 `start()/stop()` 20 次：无爆音，`peak` 不超限。

**D. 共存（人工 A/B，必做）**

- [ ] 在 drop + tier 4 下连续「四行消行 + T-Spin + B2B + 高 Combo」15 秒：每记消行音都清楚浮在 BGM 之上；
- [ ] 关掉 BGM 与开 BGM 各听一遍消行音：音色、音高、移调规则无变化（证明音效未被改动）；
- [ ] Perfect Clear 长音期间 BGM 不出现明显半音拍频（E4/F4）；
- [ ] 硬降 / 锁定 / 移动的短促点击在 BGM 下仍可辨识（tier 4 最差情况）。

**E. 长局与性能**

- [ ] 连续 30 分钟（tier 4 drop 占多数）：`debug().voices` 增长线性、无内存持续上涨；
- [ ] 移动端（或 DevTools 6× CPU 降速）：无连续爆音、帧率不崩；
- [ ] 低功耗模式打开后：`debug().voices` 每小节源数下降 ≥ 40%。

---

## 11. 与当前基线实现的差异清单（供下一轮迭代）

> 基线：`src/shared/bgm.js` v1（2026-12-01，持续迭代）+ `engine.js` `SECTION: bgm bridge`。本节按「已实现 / 建议 / 待落地」分类，完成一项删一项；若代码在本文定稿后又前进，以代码实际导出为准，并把新能力补进 §8.2。

### A. 已实现（本规格已被代码覆盖）

- [x] 140 BPM / 16 分单时钟 / `LOOKAHEAD 0.14` / `TICK 25`；
- [x] A 小调、Am–F–C–G 每小节一和弦、8 小节原创主旋律；
- [x] intro/build/drop/break 段落状态机 + tier≥3 跳 intro/break；
- [x] 4 级风险 + 0.07 滞回 + 一阶平滑；0.18/0.36/0.56/0.76 阈值；
- [x] 层门控矩阵、`applyGates` 只在变化时写自动化；
- [x] 底鼓侧链 pump、混响/延迟发送、总线压缩+限幅、暂停压低+低通；
- [x] 事件层：clear / garbage / levelup / gameOver；
- [x] 离线渲染 `renderOffline` 与调试钩子；
- [x] 设置项 `music / musicVolume / bgmDynamic` 与 UI 开关；
- [x] 设置偏好预存（首次启动前改过音量/动态开关也生效）、页面任意手势唤醒挂起 AudioContext；
- [x] `renderBuffer`（离线渲染出 AudioBuffer，供试听/分析）与 `setMute` 调试接口；
- [x] 桥接层全部 no-op 安全（实验室/挖掘页无 `BlockfallBGM`）。

### B. 建议（低成本、收益明确）

1. `pending` 加上 `backfirePending`（反噬模式压力被低估）；
2. 危机层与段落强制提前到下一拍（现在等小节边界，最坏 1.7 s）；
3. tier 4 的额外镲改为替换而非叠加（省 ~25% 节点）；
4. pump 深度随 tier 加深（0.45 → 0.32 → 0.26）；
5. 消行事件触发 `duck()`（lead/arp/danger ×0.45、pad ×0.75，180 ms 恢复）；
6. BGM 总线加 900 Hz 附近 −2.5 dB 窄让位槽（与现有 2400 Hz −1.5 dB 并存）；
7. 降级路径：`hardwareConcurrency ≤ 4` 时默认开低功耗；
8. 可选：drop 12 → 16 小节，让 8 小节主旋律完整收尾（段落循环随之变 20 小节；代价是 break 更稀）。

### C. 待落地（需要新增少量代码）

1. 显式「濒死」输入：`maxH + G_next >= 17`（复用引擎 `BW_DANGER_ROWS` 同口径）→ 立即 tier 4 + 强制 drop；
2. Perfect Clear 后强制下一和弦切 F（VI）1 小节；
3. 垃圾**排队**预警层（8 分低音脉冲，音量 ∝ pending）；
4. 低功耗模式（§9.4）；
5. 让 BGM 复用引擎的 AudioContext（去掉每页第二个 context）；
6. 最小停留时间（升级后 2 小节不降级；tier 4 离开后 2 小节不低于 3）；
7. `tier 4 + break` 的兜底：`sectionForBar` 已跳过 break，但 `setForcedSection("break")` 调试时仍会出现「tier 4 的 break」，验收时注意区分。

---

## 12. 参考链接

**PvZ 动态配乐**

1. [Interview: The Terrifying True Story of The Plants vs. Zombies Soundtrack](https://www.gamedeveloper.com/game-platforms/interview-the-terrifying-true-story-of-the-i-plants-vs-zombies-i-soundtrack)（Gamasutra / Game Developer, 2009，Laura Shigihara 谈原版配乐的分层与风格混合）
2. [PvZ2 BNK 底层原理与分波音乐教程](https://www.cnblogs.com/MeteorFlower/p/19822075)（Wwise `Music_World` 状态、`Music_FinalWave` 最终波、段落切换在 Next Beat 上淡出）
3. [PvZ 社区开源实现：单流音乐 + 通道级音量控制](https://zhuanlan.zhihu.com/p/2012840462369706532)（打击乐 Burst 阈值淡入/淡出）
4. [PVZ 原版配乐师吐槽重制：精心设计的动态效果没了](https://m.163.com/dy/article/KCDJ4KFO0526K1KN.html)（Shigihara 确认原版设计目标：随僵尸攻势逐步加入乐器，避免听觉疲劳）

**Trance 音色与制作**

5. [Designing a Modern Uplifting Trance Supersaw Lead](https://www.myloops.net/designing-a-modern-uplifting-trance-supersaw-lead)（多锯齿 unison、失谐量以「放在 kick+bass 上还能哼出旋律」为准）
6. [How to make a Trance Drop](https://www.trancefix.nl/threads/how-to-make-a-trance-drop-like-this%E2%80%A6.11840/)（2–3 把失谐锯齿、短 attack/长 release、80–120 Hz 以下保持单声道、pad/lead/bass 侧链）
7. [Syntorial — trance lead 配方标签页](https://www.syntorial.com/fr/tag/trance-lead/)（3 振荡器 unison 9 声部、白噪层、失谐到「刚好开始有点跑调」）

**Web Audio 调度**

8. [MDN — BaseAudioContext.currentTime](https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/currentTime)（`currentTime` 是排程唯一可信时钟，不要用 `setTimeout` 定时音符）

---

## 附录 A：音高 / 频率速查

| MIDI | 音名 | Hz | | MIDI | 音名 | Hz |
|---|---|---|---|---|---|---|
| 29 | F1 | 43.65 | | 60 | C4 | 261.63 |
| 31 | G1 | 49.00 | | 62 | D4 | 293.66 |
| 33 | A1 | 55.00 | | 64 | E4 | 329.63 |
| 36 | C2 | 65.41 | | 65 | F4 | 349.23 |
| 41 | F2 | 87.31 | | 67 | G4 | 392.00 |
| 43 | G2 | 98.00 | | 69 | A4 | 440.00 |
| 45 | A2 | 110.00 | | 71 | B4 | 493.88 |
| 48 | C3 | 130.81 | | 72 | C5 | 523.25 |
| 50 | D3 | 146.83 | | 74 | D5 | 587.33 |
| 52 | E3 | 164.81 | | 76 | E5 | 659.26 |
| 53 | F3 | 174.61 | | 77 | F5 | 698.46 |
| 55 | G3 | 196.00 | | 79 | G5 | 783.99 |
| 57 | A3 | 220.00 | | 81 | A5 | 880.00 |
| 59 | B3 | 246.94 | | 83 | B5 | 987.77 |

## 附录 B：常量速查

```text
BPM=140  STEP=0.107142857s  BAR=1.714285714s  PHRASE(8bars)=13.714s  CYCLE(16bars)=27.429s
CHORDS:  Am{root45, [57,60,64,69]}  F{root41, [53,57,60,65]}  C{root48, [55,60,64,67]}  G{root43, [55,59,62,67]}
TIER   :  [0.18, 0.36, 0.56, 0.76]   HYST=0.07   SMOOTH=0.55/0.45 @160ms
GATES  :  kick=!break  bass=!intro&&!break  roll=drop&&t>=3  open=drop&&t>=2
          clap=!intro&&!break  arp=(break||(!intro&&t>=1))  lead=drop||break
          sub=(drop||build)&&t>=2  lead8=drop&&t>=3  danger=drop&&t>=4  pad=1
SIDECHAIN: pump 0.32 → 1.0 over 0.16s（每个底鼓）
REVERB :  2.1s IR, revOut 0.9, sends pad .30 lead .34 arp .22 perc .16 danger .45 fx .40
DELAY  :  3/16=0.3214s, feedback .34, LP 3.2k, out .45, pan -0.35
BUS    :  HP30 → 2400Hz -1.5dB → 6.5kHz +3.5dB → comp(-14/3/6ms/180ms) → limiter(-1.5/20) → destination
VOLUME :  master = (musicVolume² × 0.95)；默认 musicVolume=0.55 → ≈0.287
```

## 附录 C：原创声明

- 本规格中的和弦进行（Am–F–C–G）属于通用和声套路，不构成版权对象；**主旋律（§2.3 表）为本项目原创**：由 A 自然小调音级构成、以和弦音为骨架、第 5–8 小节做上行变奏，未引用任何商业曲目。
- 全部音色为 Web Audio 现场合成（正弦/锯齿/方波/三角波/生成噪声），**不采样任何商业录音**。
- 与现有音效的共存策略复用游戏既有素材（C 大调/F 音级），属本项目内部素材自洽设计。
- 若后续发现主旋律与既有作品存在实质相似，可整体替换 §2.3 的 8 小节表并保留其余动态框架（段落/门控/混音不受影响）。
