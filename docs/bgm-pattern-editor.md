# J-Trance v12 · Pattern 编辑器使用说明

## 打开

双击 `demo/J-Trance-Pattern-Editor.html`（无需本地服务器）。试听页的 “🎛 打开 Pattern 编辑器” 也会跳到它。

编辑器有两种模式：

- **鼓组 Pattern**：Kick / Clap / Snare / Closed Hat / Open Hat / Ride / Rim / Shaker；
- **乐音 Piano Roll**：Bass / Sub / MidBass / Pad / Stab / Arp / Lead / Counter M2 / Chip / Descant M8 / Piano / Strings / Choir / LowCounter / Pedal（全部 15 条乐音轨）。

## 全曲试听

顶部 **“▶ 试听全曲”** 会从第 1 小节播放到第 200 小节，使用编辑器当前数据（包含所有共享 Pattern 的修改）。

- 播放时显示当前段落 / 乐句 / 小节进度；
- **■ 停止** 可随时停止；
- 全曲试听使用编辑器自带的轻量合成器做“编曲检查”，不是最终音色；最终音色仍以试听页/游戏为准。

## 当前使用的 Pattern

编辑器顶部有 **“使用 Pattern”** 下拉框：

- 列出当前模式/当前乐器的所有 Pattern 及共享小节数；
- 选中另一个 Pattern 会把它**应用/切换到当前小节**；
- 应用后当前小节加入该 Pattern 的共享组，之后编辑会同步到组内所有小节；
- 想保留原小节再新建，可用 **“＋ 新建 Pattern（当前小节）”**。

## Pattern 名与共享

顶部 **“当前 Pattern”** 徽章会显示：

`Pattern 名 · Pattern ID · 共享小节数`

- 编辑器会把内容完全相同的 Pattern 自动归为同一个 Pattern；
- **编辑一处，所有共享该 Pattern 的小节一起改变**；
- 点 **“＋ 新建 Pattern（当前小节）”** 可把当前小节从共享组里拆出来，之后编辑只影响这个新 Pattern；
- 再用“复制到本乐句 / 整段”把新 Pattern 分配给更多小节。

这样改 Drop 的鼓型时，所有使用同一鼓型的小节会同步变化，不会漏改。

## 鼓组编辑

1. 上方选择 **段落** 和 **小节**；
2. 直接点 16 格网格：亮 = 有鼓，暗 = 无；每 4 格一拍；
3. 批量：复制当前 Pattern → 本乐句 / 整段；重置当前 Pattern（按初始数据恢复整个共享组）。

## 乐音编辑（Piano Roll）

1. 点顶部 **“乐音 Piano Roll”**；
2. 选择乐器（15 轨见上）；
3. 左侧是音高，横向是 16 个 16 分步骤；
4. **按住空格子左右拖动** 直接画出音符长度；拖几格 = 音符多长；
5. 点已有音符 = 删除；
6. 支持 **复制当前 Pattern → 本乐句 / 整段**、**重置当前 Pattern**；
7. 与鼓组共享段落/小节选择、Pattern 徽章和试听播控。

## 保存位置

- 初始快照：`demo/J-Trance-patterns.json`（包含 `patterns` 鼓组与 `pitched.notes` 全部乐音）；
- 你的修改：导出为 **`J-Trance-patterns-edited.json`**（独立文件，不覆盖引擎源码）；
- 编辑器内存 / 浏览器 localStorage 只是草稿；**导出 JSON 才是正式保存**。

## 当前鼓组 Pattern（Trance 基线）

| 乐器 | GM | 写法 |
|---|---|---|
| Kick | 36 | 四拍 0/4/8/12 |
| Clap | 39 | 每小节 2、4 拍 |
| Snare | 38 | 每小节 2、4 拍 |
| Closed Hat | 42 | Verse 8 分；Build/Drop/Climax 16 分 |
| Open Hat | 46 | 反拍 2/6/10/14 |
| Ride | 51 | Drop 反拍 / Climax 8 分 |
| Rim | 37 | 主歌/桥段点缀 |
| Shaker | 70 | 8 分底噪 |

固定 Pattern 之外的 **fill、snare roll、riser、crash、impact** 仍由引擎自动生成，不在编辑器格子中。

## 重新生成初始 Pattern

引擎/编曲修改后：

```powershell
node _debug/jtrance-v12/build-v12.mjs
node tools/gen-patterns.mjs
```

`gen-patterns.mjs` 会重写：

- `demo/J-Trance-patterns.json`（鼓组 + 乐音初始数据）；
- `demo/J-Trance-patterns.js`；
- `demo/J-Trance-Pattern-Editor.html`（初始数据嵌入，离线可用）。

## 让修改真正进入游戏/试听页

目前编辑器是“独立草稿 + 试听”模式，不会自动改引擎。把导出的 `J-Trance-patterns-edited.json` 发回来，或告诉我你要应用的段落，我可以按同一份数据生成 override / 回写调度器并重建页面。
