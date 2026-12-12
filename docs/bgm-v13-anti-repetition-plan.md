# J-Trance v13.8 · 减少重复感方案（反重复 Plan）

> 协作来源：Gemini 4 Hydrogen（`_debug/jtrance-v13/gemini-collab.md` + `gemini-plan.json`）+ 当前引擎实测数据。
> 本文分「已落地 / 建议 P0 / P1 / P2」四档，标注实现位置、收益与风险；生产 `src/shared/bgm.js` 仍未合并。

## 0. 当前基线（v13.8，208 小节 ≈ 5:59）

| 指标 | v12 | v13.8 | 说明 |
|---|---|---|---|
| 总小节 / 乐句 | 200 / 25 | **208 / 26** | Build1 8→16，后续 +8 |
| 旋律表数量 | 12 | **35** | 含 M1D/M1E/M9B/M9C/M10/M11/M12B/M12C 等 |
| 乐音轨 | 15 | **17** | 新增 lead2 / pianoLead |
| 两条以上主旋律并行 | 103 小节 | **104 小节** | |
| 三条主旋律并行 | 0 | **23 小节** | |
| M1 字面出现 | 53 小节 (26.5%) | **58 小节 (27.9%)** | 用户要求 Drop1 保持 M1，暂不改编 |
| M2 钟琴对位 | 130 小节 (65%) | **75 小节 (36.1%)** | |
| M6 低音对位 | 88 小节 | **48 小节** | |
| M11 低音旋律 | 0 | **31 小节** | Drop1 P4 / Climax |
| 最长单表连续 lead | Drop1 31 / Climax 28 | **Drop1 30 / Build1 14 / Climax 12** | 仍需处理 Drop1 P1–P4 |
| M12 终章主题 | — | M12 12 + M12B 8 + **M12C 8** | v13.8 新增终章 P4 变奏 |
| 相邻乐句签名重复 | 有 | **0** | 校验断言 |
| 母带峰值 | ≤0.95 | **0.67–0.76（实测）** | 无削波 |

## 1. 已落地（v13.8）

1. **结构反重复**：Build1 从 8 小节扩成 16 小节（P1 铺开 / P2 高密度），多了 8 小节新内容，且 Build2 仍保持 16，结构更对称。
2. **段落末尾旋律差异化**：
   - Drop1 P4 bar6 新增 `M1END2` 导句（C#m7 上 G#/E/B），最后一小节仍 `M1END` 收 A；
   - Drop2 P4 bar6 新增 `M1CEND2`，最后一小节仍 `M1CEND`；
   - 终章 P4 换成 **M12C**（M12B 变奏，末两小节 G#6→E#6→C#6→A5 的终止，不再和 Drop1 共用 `M1END`）；
   - 主歌 B P2 最后一小节 `M3B` 收句改为 B→C#→G#→E（Eadd9 上更稳定）。
3. **主音音色**：lead 总线 presence 回收、5.2k 齿音 dip、air 上移；Electro 主音 detune/声场加宽，Wide 主音外圈 detune 收敛减少拍频毛刺；A/B 渲染 3–5k 能量 −0.9pp、10k+ +0.1pp，峰值 0.76 无削波。
4. **Build1 的 16 小节编排**：P1 低密度铺开（Pad 2.8k→4.2k、Hat 8→16、M1 从第 3 小节进入），P2 高密度收尾（4.6k→7.2k、SnareRoll 2→3、Fill 进 Drop1）；实测 P1→P2 RMS 0.131→0.151、质心 3552→3993Hz。

## 2. 建议 P0（低风险、收益直接，下一步优先）

| # | 方案 | 实现位置 | 收益 | 风险 |
|---|---|---|---|---|
| P0-1 | **Drop1 不改编 M1 的前提下做“4+4 切面”**：P2/P4 的 bar4 起切换鼓/Arp/Stab mask、低八度 chip 只在后半句进入 | `part1` Drop1 P2/P4 的 `barPatches[4]` + `part3` 现有 `fill/ride/ghost` 字段 | 降低 30 小节同表连续感，不动主旋律 | 低 |
| P0-2 | **M2 钟琴对位按段落换型**：Drop1 P3/P4 用 `M2D`、Drop2 P1/P2 用 `M2`、P3/P4 用 `M2C`（已写好但部分闲置） | `part1` 各 ph 的 counter.table | M2 从 75 小节降到 ~55，且不再一段一型到底 | 低 |
| P0-3 | **M6/M11 低音线轮换**：Drop1 P2–P4 用 M6；Drop2 前 16 小节 M6、后 16 小节 M11；Climax 只用 M11 | `lowCounter.table` + `barPatches` | 48 小节同表降到 ~24 | 低 |
| P0-4 | **段落末 4 小节齐奏差异**：Drop1/Drop2/Climax P4 的 bar4–7 依次减少一层（Drop1 去 chip、Drop2 去 descant、Climax 去 pedal），用“减法”而不是加新线 | 各 P4 `barPatches[4..7]` | 结束句听感差异 + 呼吸感 | 低 |

## 3. 建议 P1（中等改动，收益更大）

1. **启用引擎里已实现但全曲闲置的机制**（Gemini 复核过实现存在）：
   - Drop2 P3/P4 `bass.mode = "roll"`（`part3` 已有分支）——让 Drop2 后半低音从反拍变成滚动 16 分；
   - Drop2 P1/P2 `lead2` 用 `glassPluckVoice`（`part2` 已实现）——与终章钢琴 B 不同族，减少 lead2 全程 Piano；
   - VerseB P1 恢复 `kick:"sync"` + `rim`、`arp.pat:"pulse"`——主歌 B 的碎拍更明显，和 Verse A 拉开。
2. **每段落内“8 小节表最多字面重复 1 次”**：Drop1 P1–P4 当前 M1 连续 30 小节；可在 P3/P4 使用 `M1D`（已存在、未挂载）或只让 P4 的 bar4–7 换 `M1E`，但**需用户确认**（之前明确要求 Drop1 不改编 M1，此项默认不做）。
3. **终章 M12 动机分裂**：P1/P2 用 M12 前半句，P3 用 M12B，P4 用 M12C；再把 M12 的 bar4–5 做成“留白 + 只留 M9C 钢琴”的呼吸点，减少 32 小节全奏疲劳。

## 4. 建议 P2（实验性/需更多 A/B）

1. **和声层**：在 BANK_A 的每段第 7 小节插入一次 secondary dominant（如 `D#dim7`/`G#7` 替代部分 C#7sus4），但需重验强拍与旋律表；风险中。
2. **音色层**：给 lead2 加玻璃 Pluck 时同步压 `L.pianoLead` 的 2.8k −2.5dB / LP 4.8k / pan +0.24（Gemini OPT-3），把钢琴 B 让到侧后方；需重新测 B/A 平衡。
3. **节奏层**：Drop2 后半加 1–2 次“半小节停鼓”（bar4/bar6 的 beat 4 空白），用 gap 制造反差；需确认不破坏游戏 loop 感。
4. **FX 层**：只在 Drop2→Climax 的边界保留一次 riser+impact，其余段落边界用 reverse cymbal 替代 crash，减少“每段都一样”的 FX 记忆。

## 5. 验证指标（建议加进 validate-score / 渲染检查）

- `maxLeadRun ≤ 16`（当前 Drop1 30，P0-1 后应降到 ~16，但不改编 M1 只能靠编排切面）；
- `M1 出现 ≤ 44 小节`（当前 58，需用户同意改编 Drop1 才能达成；否则以“编排差异率”替代）；
- `M2 ≤ 55 小节`（P0-2 可达成）、`M6 ≤ 24 小节`（P0-3）；
- 每段末 4 小节与前句差异率 100%（音符集合/鼓型/层次三者至少两项不同）；
- 离线渲染峰值 < 0.85（当前 0.67–0.76，预算 0.95）、`clipped === 0`；
- 相邻乐句签名重复 = 0（当前已达成）。

## 6. Gemini 原始产出

- 分析报告：`_debug/jtrance-v13/gemini-collab.md`
- 可直接落地的 JSON：`_debug/jtrance-v13/gemini-plan.json`（含 16 小节 Build1 编排、4 处段落末尾旋律事件、OPT-1..4 音色参数、六层反重复方案）
