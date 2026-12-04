# J-Trance v12 · MIDI 编辑指南

试听页（`demo/J-Trance完整版.html`）里的 **“MIDI 分轨”** 按钮会下载：

- `demo/J-Trance-v12.mid`：完整 200 小节、140 BPM、4/4、12 条分轨；
- `demo/J-Trance-v12-drums.mid`：只含鼓组，适合只改节奏。

## 轨/通道/音色映射

| MIDI 轨 | 通道 | 内容 | GM 音色/音符 |
|---|---|---|---|
| Conductor | — | 140 BPM / 4/4 / 200 小节 | tempo + time signature |
| Drums | 10 | 鼓组 | 36 kick / 38 snare / 39 clap / 42 closed hat / 46 open hat / 51 ride / 37 rim / 70 shaker |
| Bass | 1 | 反拍 8 分根音（第 4 个反拍接高八度） | Synth Bass 1 |
| MidBass | 2 | 16 分滚动（每拍第一个 16 分留空，7/15 高八度） | 87 |
| Pad | 3 | 每小节和弦长音 | 89 |
| Strings | 4 | 弦乐长音 | 48 |
| Lead | 5 | M1/M1b/M1c/M7/M3T 主旋律 | 81 |
| Counter M2 | 6 | M2 对位 | 10 |
| Chip | 7 | 25% 方波 Chip | 80 |
| Descant M8 | 8 | M8 圣咏长音 | 52 |
| Piano | 9 | 柱式钢琴和弦 | Acoustic Grand |
| Arp | 11 | 琶音根音/和弦 | 81 |

鼓组是标准 Trance 写法：

- Kick：四拍全踩（Intro 第 5 小节起，Verse A/B、Build/Drop/Climax 全段）；
- Clap/Snare：每小节第 2、4 拍；
- Closed Hat：Verse 8 分、Build/Drop/Climax 16 分；
- Open Hat：反拍 2/6/10/14；
- Ride：Drop/Climax 反拍或 8 分双打；
- 段落末的 fill、riser、crash、impact 属于引擎的自动化效果，不全部写进 MIDI，避免把可编辑的主pattern弄乱。

## 用 DAW 编辑

1. 下载 `J-Trance-v12.mid`，拖入 Ableton / FL Studio / Cubase / Logic / Reaper；
2. 先 mute 掉其他轨，只留 **Drums** 改节奏；
3. 鼓组音符直接按 GM 映射替换（kick 36 / clap 39 / snare 38 / closed hat 42 / open hat 46 / ride 51）；
4. 改完可以发回 MIDI；如果需要把修改**落回引擎**，告诉我改动的轨和段落，我可以按同一映射回写 `part1-data.js` / 调度器。

## 从代码侧编辑

MIDI 是快照；要改“引擎里实际播放”的版本，编辑这些文件后重新构建：

- `_debug/jtrance-v12/part1-data.js`：每段的 `drums`、`bass`、`midBass`、旋律表；
- `_debug/jtrance-v12/part3-scheduler.js`：kick/hat/snare/ride/fill 的步进逻辑与段落过门；
- 修改后：

```powershell
node _debug/jtrance-v12/build-v12.mjs
node tools/gen-midi.mjs
node tools/build.mjs --share
```

## 重新生成 MIDI

```powershell
node tools/gen-midi.mjs
```

会重新生成 `demo/J-Trance-v12.mid` 与 `demo/J-Trance-v12-drums.mid`；试听页的按钮始终指向这两个文件。
