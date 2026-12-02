# glm-audit — bot 规划器死代码/可达性审计（glm-auditor）
> 快照 2026-12-02 ~10:20。分析目标 = 当前 src/shared/bot/ 16 模块拼接束（=dist 注入源，逐字节验证一致，sha f7b219109b01…，367938B/6495行）。
> 原单体 src/shared/bot-planner.js 已删除（09:44 快照 6616 行/368154B，manifest sha 42be17ff…），仅作对照；审计期间模块仍被队友持续修改，数字以本快照为准。
> ⏱ 完整逐函数可达性/常量折叠被叫停未跑完，相关结论标【未完成】。

## a. 顶层声明统计
- 550 个顶层语句 = 108 函数 + 442 var/const；BOT_* 旗标 328 个全部有声明、0 处未声明引用。
- build 自动同步名单 botFlagList = 302 个数值/布尔旗标（旧引擎硬编码 134 → 曾漏同步 ~185 个，重构后已修复）。

## b. 可达性 / 死函数
- 入口 10：botPlanActions / botPlanCached / botTSpinOptions / botBackfirePlan2 / botVsPlan + CC/Deep/Sequence/Beam/Portfolio 五模式入口。
- 运行时外部引用 51 个符号（engine.js + 页面）全部解析成功，无悬空。
- 遗留井段（USE_PROFILE_WELL=false 门控，原 ≈6446–6616：botWell/botWellPick/botWellStep）拆分时整段移除 → 0 引用、0 悬空（"botWellPick@5291"实为 botWellPickRaw 局部量；botSurfaceRows 定义@438、~20 处使用，健在）。
- 【未完成】108 函数的逐个 strict/folded 死亡分类。

## c. 死 / 半死开关
- 已消失：USE_PROFILE_WELL；旧 134 名单中 3 个不存在于新代码：BOT_TS_KICK_ONLY / BOT_WELL_WIDE_W / BOT_IONLY_DIG_MIN。
- seed.js 101 键中 2 键失效（BOT_TS_KICK_ONLY、BOT_WELL_WIDE_W）→ Worker 静默丢弃，建议清理 seed。
- 页面可改 8 旗标（BOT_TS_WAIVE_W/MIN、BOT_WELL_W/BONUS/MAXH/MAXHOLES/MAXG、BOT_WELL）经自动名单均可同步 ✅（BOT_COLORS 是页面局部量，非规划器旗标）。
- engine 只写 BOT_FLAG_NAMES / BOT_GENE_VER / BOT_GENE_DEFAULT（正常）。

## d. 常量折叠分支
- USE_PROFILE_WELL=false 段已物理删除，无需再折叠。
- BOT_SEARCH_MODE（seed 可切，非编译期常量）、BOT_CC_EVAL 等逐 if 折叠判定【未完成】——不作断言。

## e. 重复 / 冲突逻辑
- botBoardScore / botCCScore / botBFScore2、botHoleState / botShallowHoles、botTSDTargetPick / botTSpinOptions 三对仍并存于代码。
- 各对调用方与 liveness 判定【未完成】，删除前必须先跑 caller 清单。

## f. 模块切分验证（现状审计）
- 16 模块 + manifest；拼接束与 dist 注入源逐字节一致 → 构建链健康（横幅仅注释、未剥离，共 ~160 行）。
- manifest sourceLines 覆盖"原 1–6445"，但当前模块正文合计 6366 行 → 拆分后模块又被改动（净 −79：35-ts-exec −50、20-tspin −42、85-inner −5、41-flags −4、10-geometry +12 等）→ sourceLines 字段已过期，建议更新或删除。
- 模块边界粗检通过（每文件横幅+顶层声明起头）；语句级精确边界校验【未完成】。

## g. 清理收益预估
- 已落袋：USE_PROFILE_WELL 遗留井段 ≈171 行 + 拆分后队友再删净 79 行。
- 安全删：seed.js 2 个失效键（纯数据，零风险）。
- 需确认：26 个非字面量初始化旗标（对象/数组/表达式）；三对重复逻辑待 caller 清单。
- 保留：全部 108 函数——reachability 完成前不建议删任何函数。
