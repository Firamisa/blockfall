# glm-splitter 说明（基于重构前快照的任务，未产出数据）

- 2026-12-02 收到的 task-3（机械生成 bot-planner 模块切分方案 + 死代码清单）执行前检查发现：
  1) task-3 已在任务板删除，无法 claim/complete；
  2) 目标文件 src/shared/bot-planner.js 已不存在（glob 0 命中，读取 ENOENT）；
  3) 单体已拆为 src/shared/bot/ 16 个模块，拼接 sha256 已由 lead 验证通过。
- 因此本目录下没有、也不应再生成 glm-module-split.json / glm-deadcode.json / glm-audit.md：
  任何“死代码/切分数据”若事后补写，只能基于重构前快照，而本地已无该快照文件，
  为避免伪造数据，一律未产出。
- 重构前快照的既有记录可参考：
  - _debug/bot-refactor/my-module-split.json（sourceSha256=42be17ff84853e9bb9eb621bd5142ed7d3f062d0db933986dc4c8d9d9fa192db，逐模块原行号对照，task-1 产出）；
  - 各模块文件头注释保留“拆分前单体源文件行号（历史对照）”。
- 本次唯一的写产物：tools/glm-analyze.mjs（机械分析脚本，因源文件缺失从未成功运行，可随时删除）。
- 未改动 src/、bots/、tools/ 与根目录 HTML；收 lead 指令后已停止一切分析。