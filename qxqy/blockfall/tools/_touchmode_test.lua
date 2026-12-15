-- 触屏模式下：全套 UI 里不应再有键盘按键提示（顶栏 / 菜单 / 设置）
-- 模拟器里 game.GetDevice 返回 KeyboardAndMouse，所以这里直接强制 K.TOUCH_FORCE 后重跑一遍 OnStart
K_TOUCH_FORCE_PLACEHOLDER
