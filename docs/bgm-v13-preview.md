# 《方块狂潮》J-Trance BGM v13 · 多旋律融合版（试听预览 · v13.8）

> **状态：独立试听预览版（v13.8，Gemini 4 Hydrogen 协作版），尚未合并进生产。**
> 生产 `src/shared/bgm.js` 与 `demo/J-Trance完整版.html` 未改动；预览页是 **`demo/J-Trance-v13.html`**。
> 协作报告：`_debug/jtrance-v13/gemini-collab.md` / `gemini-plan.json`；反重复方案：`docs/bgm-v13-anti-repetition-plan.md`。

## 0. v13.8 本次改动

1. **铺垫 1（Build1）8 小节 → 16 小节**（两乐句）：
   - P1（49–56）：低密度铺开。Pad 滤波 2.8k→4.2k、Hat 8→16、SnareRoll 1→2，Lead 从第 3 小节进入、Volume/Cut 逐步抬高；
   - P2（57–64）：高密度收尾。Pad 4.6k→7.2k、Hat 16 分 + Shaker、SnareRoll 2→3，Lead 0.24→0.30 / Cut 5.2k→8.4k，末小节 Fill 推进 Drop1；
   - 后续段落整体后移 8 小节，总长 **208 小节 ≈ 5:59**。
2. **主音音色优化**（Electro Tech Lead / Hybrid Wide Saw）：
   - 总线：presence 1.6→1.2dB，新增 5.2k 齿音 dip −1.4dB，air 从 9k+2.0 上移到 10.5k+2.6；
   - Electro：detune ±12→±15、声场更宽、accent 时滤波多开 700Hz、长音滤波保持更久、基音 0.16→0.18、低八度 sub 0.05→0.04；
   - Wide：外圈 detune 24→21（减少拍频毛刺）、声场略收、滤波保持更久、air 噪声 6.5k→7.2k。
   - A/B 实测：3–5k 能量占比 11.47%→10.58%（齿音收敛），10k+ 15.69%→15.76%（空气感略增），峰值 0.749→0.760。
3. **段落末尾旋律微调**：
   - Drop1 P4 第 6 小节新增 `M1END2` 导句，最后一小节仍 `M1END` 收 A；
   - Drop2 P4 第 6 小节新增 `M1CEND2`，最后一小节仍 `M1CEND`；
   - 终章 P4 换 `M12C`（M12B 变奏，末两小节 G#6→E#6→C#6 下行终止，不再与 Drop1 共用 `M1END`）；
   - 主歌 B P2 最后一小节 `M3B` 收句改为 B→C#→G#→E（Eadd9 更稳定）。


## 0.7 v13.11–v13.12：按 Trance 写法把鼓组做“规整”（Hydrogen v3）

> 协作仍在同一个 `gemini-hydrogen` 上下文里完成（未新开子代理）；报告：`_debug/jtrance-v13/gemini-collab-3.md` / `gemini-plan-3.json`。

上一版的问题是**逐小节换鼓型**（16 小节 Build1 用了 14 条 barPatches）、每拍 ghost、每 4 小节 fill、Drop 奇偶小节 hat 摇摆——听起来碎。现在改成标准 Trance 写法：

- **统一基本型**：Kick 全程 four-on-floor；Clap+Snare 固定在 **2/4 拍**；offbeat Open Hat；
  Build 的 closed hat 8→16 分、Drop 16 分；Drop 的 ride 稳定 8 分。
- **Build1（16 小节）**：P1 只有 b4（Hat 升 16 分 + sub/stab/midBass/counter）和 b7（roll1+fill）两处变化；
  P2 只有 b4（电平/滤波微抬）、b6（roll2）、b7（roll3+fill）；b7 只清空 sub/bass 给 Drop 留超低频空间。
- **Drop1（32 小节）**：P1–P4 统一 four+2/4 Clap/Snare(crack)+offbeat open，P2–P4 ride 8 分；
  P1/P2 无 ghost，P3 ghost="sparse"（仅句末 1 次），P4 ghost=true（2/8 拍各 1 次，0.078 轻音）；
  加花只在每句 b7；bass 从 P3 起统一 roll，不再 P2 gallop/P4 乱跳。
- **引擎**：关闭 Drop 奇数小节 alt8 hat 掉拍；fill 默认只在 8 小节句末 b7；ghost 限 [7,15] 或 sparse(pos15)。
- 实测 Build1 每 2 小节 RMS：**0.093 → 0.098 → 0.113 → 0.122 → 0.133 → 0.133 → 0.139 → 0.139**
  （稳定阶梯，不再每小节跳）；Drop1 P1/P2 RMS **0.191 / 0.195**，峰值 0.761，无削波。


## 0.8 v13.13：修潜在播放卡顿 + Drop 段 FX 减量

- **播放卡顿修复**：引擎为了“硬停”会记录所有调度期创建的音频源；旧写法在长播放里数组无限增长（GC 压力，seek/stop 时还要遍历上万节点）。
  现在改为带时间戳跟踪，tick 中裁剪 3 秒前的旧节点并设 4000 上限。实测 Drop1 连续播放 25 秒：
  stalls=0、tickCost 0.18–0.41ms、lookahead 500ms 稳定。
- **Drop 段 FX 减量**：
  - Drop1 只在 **P4 最后一句**保留一次 fill/roll，P1–P3 不再每句 fill；
  - Drop2/终章的句中 fill 全部取消（保留原有结束 roll/收束）；
  - ghost 统一降为 sparse（每小节最多 1 个轻音），不再每拍塞；
  - 段落入口保留一次 crash+impact，Drop 内部不再额外叠 FX。
- 鼓组仍是标准 Trance 规整型（four-on-floor、2/4 Clap+Snare、offbeat open hat、8/16 分 closed hat、ride 8 分）。

## 0.9 v13.14：Drop 段按你的要求只保留 Kick / Snare / Clap / Hat

- 已确认你说的“每小节都响一次的 Perc 轨道”= Crash/Impact 类打击 FX；
  现在 **Drop1 / Drop2 / 终章** 的鼓组只保留：**Kick、Snare、Clap、Hat**。
- 已移除：段落入口的 crash/impact、Ride、Shaker、Open Hat、Ghost Snare、Fill、SnareRoll、Tom；
  不再有“每小节固定一记 Crash/Impact 类 Perc”。
- Build 段保留原渐进设计（Hat/Clap/Snare/Roll 与句末 Fill），不受影响。
- 实测：Drop1 P1 peak 0.762 / RMS 0.191，P4 peak 0.764 / RMS 0.201，无削波；
  结构/乐理校验 0 失败。

## 0.10 v13.15：旋律回退到 Hydrogen 协作前

按反馈只回退**旋律**，其它（Build1 16 小节、鼓组、主音音色、Drop 核心鼓组）保持不变：
- Drop1 P4 第 6 小节：移除 `M1END2` 导句，回退为原来的 `M1`；最后小节仍 `M1END`；
- Drop2 P4 第 6 小节：移除 `M1CEND2` 导句，回退为原来的 `M1c`；最后小节仍 `M1CEND`；
- 终章 P4：主音从 `M12C` 回退为 `M12B`，最后小节从 `M12C` 回退为 `M1END`；
- 主歌 B P2 最后一小节 `M3B`：回退为协作前的 `B5 8 / G#5 4 / C#6 4`。
- 实测：Drop1 P4 peak 0.764 / RMS 0.201，Drop2 P4 0.761/0.197，终章 P4 0.764/0.200；校验 0 失败。

如果还觉得整体难听，可能是鼓组/音色/结构也要回退，请告诉我回退到哪个版本（v13.5 或更早）。

## 0.11 v13.16：删除「终章」段落

- 结构：`Intro 16 → Verse A 16 → Verse B 16 → Build1 16 → Drop1 32 → Break 16 → Build2 16 → Drop2 32 → Outro 16`；
- 总长 **176 小节 ≈ 5:05**（9 段 / 22 个 8 小节乐句）；
- Drop2 之后直接进入 Outro；试听页的终章快捷按钮与段落卡片已移除；
- Pattern 编辑器数据同步为 176 小节 / 9844 个事件；
- 校验：0 失败（因总长变化，多主旋律并行阈值调整为 ≥80 小节）。
- 实测：Drop2→Outro 边界 peak 0.765，Outro peak 0.444，无削波。

如果还要继续删段或把某段改短，告诉我顺序即可；生产文件仍未动。

## 1. 结构

`Intro 16 → Verse A 16 → Verse B 16 → Build 1 **16** → Drop 1 32 → Break 16 → Build 2 16 → Drop 2 32 → Climax 32 → Outro 16` = **208 小节**。

段落起点：1 / 17 / 33 / **49** / 65 / 97 / 113 / 129 / 161 / 193（1-based）。

## 2. 怎么听

打开 `demo/J-Trance-v13.html`，试听页有 16 个快捷跳转：

- 主歌B P1 33 / P2 41
- **Build1 P1 49 / P2 57（新增两段）**
- Drop1 P1 65 / P2 73 / P3 81 / P4 89
- Drop2 P1 129 / P2 137 / P3 145 / P4 153
- 终章 P1 161 / P2 169 / P3 177 / P4 185

重点：

| 听什么 | 小节 | 内容 |
|---|---|---|
| Build1 16 小节 | 49–64 | P1→P2 的密度/滤波/RMS 递进是否自然 |
| Drop1 末尾 | 93–95 | `M1END2` 导句 → `M1END` 收 A |
| Drop2 末尾 | 157–159 | `M1CEND2` → `M1CEND` 收 C# |
| 终章末尾 | 189–191 | `M12C` 的 G#6→E#6→C#6 终止 |
| 主音音色 | Drop1/Drop2/终章 | 更少 3–5k 刺、更多 10k 空气，检测是否够穿透 |

## 3. 实测数据（v13.8）

| 检查 | 结果 |
|---|---|
| 结构 | 10 段 / 208 小节 / 26 个乐句 / 段落连续 |
| 强拍和弦音 | 全部通过（0 失败 / 0 警告） |
| 多主旋律并行 | 两条以上 104 小节、三条 23 小节、长音掩蔽 0 |
| 相邻乐句签名 | 无完全相同 |
| 旋律表 | 35 条；M1 58 小节、M2 75、M6 48、M11 31、M12 12 / M12B 8 / M12C 8 |
| Build1 P1 | peak 0.670 / RMS 0.131 / 质心 3552Hz |
| Build1 P2 | peak 0.734 / RMS 0.151 / 质心 3993Hz |
| Drop1 P4 | peak 0.759 / RMS 0.186 / 质心 4174Hz |
| 终章 P4 | peak 0.761 / RMS 0.197 / 质心 4104Hz |
| 段落边界 | peak 0.515–0.761，全部 < 0.95、无削波 |
| 主音 A/B | 3–5k −0.9pp、10k+ +0.1pp、peak 0.749→0.760 |

## 4. 反重复方案

见 **`docs/bgm-v13-anti-repetition-plan.md`**。v13.8 已落地：Build1 扩 16 小节、四处段落末尾旋律差异化、主音音色优化；P0/P1/P2 方案（Drop1 4+4 切面、M2/M6 轮换、启用 bass roll / glass pluck / kick sync、终章动机分裂等）待逐项确认。

## 5. 已知风险

1. Build1 增加到 16 小节后，整体进入 Drop 的时间晚约 13.7 秒；如果觉得“铺太久”，可把 P1 的 Pad/Hat 递进再压快，或让 Lead 提前到第 2 小节。
2. 主音 bus 的 5.2k dip 可能让某些高把位旋律稍暗；若觉得不够亮，可把 dip 从 −1.4 调到 −0.8。
3. 段落末尾变奏只动了 Drop1/Drop2/终章/主歌B 的 2–4 小节，其余段落仍用原结尾。
4. M1 连续 30 小节的问题（Drop1）没有靠改编解决（尊重你之前“不要刻意改编 M1”的要求），需要时用编排切面（P0-1）替代。
5. 208 小节后完整渲染约 6 分钟；峰值预算仍 < 0.95，实测 0.76。

## 6. 文件

| 文件 | 说明 |
|---|---|
| `demo/J-Trance-v13.html` | v13.8 试听页（单文件） |
| `demo/J-Trance-v13-Pattern-Editor.html` | Pattern 编辑器（208 小节 / 12121 音事件，真实引擎播放） |
| `_debug/jtrance-v13/part1-data.js` | 曲式/和弦/旋律表/逐句编排（Build1 16、M1END2/M1CEND2/M12C） |
| `_debug/jtrance-v13/part2-engine.js` | 合成器（主音音色 v13.8） |
| `_debug/jtrance-v13/part3-scheduler.js` | 调度 / FX |
| `_debug/jtrance-v13/part4-api.js` | API / MIDI / 离线渲染 |
| `_debug/jtrance-v13/gemini-collab.md` / `gemini-plan.json` | Gemini 4 Hydrogen 协作报告 / 可落地 JSON |
| `docs/bgm-v13-anti-repetition-plan.md` | 反重复方案 |
