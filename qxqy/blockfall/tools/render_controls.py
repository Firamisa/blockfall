#!/usr/bin/env python3
"""把 tests/_warn_shot.lua 导出的控件画成一张**示意图**（没有千星模拟器时的视觉自检）。

只画三样东西，其它控件（菜单 / HOLD / NEXT / 结算遮罩）一律不画，避免互相盖住：
  1. 场地底板 + 棋盘格子（控件尺寸 ≈ 一格）
  2. 垃圾行抬升预览的阶梯虚线（灰 128,132,140 / 红 235,70,90）
  3. 方块阻挡预警：红 255,64,86 的红框（矩形）+ ❌（两条 ±45° 的细矩形，按旋转画成线）

用法（仓库根目录）：
    <node> <luanode> qxqy/blockfall/tests/_warn_shot.lua > _debug/warn_shot.txt
    python qxqy/blockfall/tools/render_controls.py _debug/warn_shot.txt out.png

⚠ 这只是**位置示意图**：千星的九宫格描边 / 字体度量 / 图片资源都没有，不能当像素验收。
"""
import math
import sys
from PIL import Image, ImageDraw

W, H = 1920, 1080
BOARD = (720.0, 76.5, 480.0, 984.0)      # x, y, w, h（设计坐标，和 _real_view.lua 一致）
BG = (10, 14, 26)
CROP = (690, 0, 1240, 1075)

LINE_COLORS = {(128, 132, 140), (235, 70, 90)}
WARN_COLOR = (255, 64, 86)
CROSS_ASSET = 110052


def main():
    src, dst = sys.argv[1], sys.argv[2]
    draw_all = (len(sys.argv) > 3 and sys.argv[3] == "all")
    cells, lines, warns, crosses, misc_bg, misc_fg = [], [], [], [], [], []
    for ln in open(src, encoding="utf-8", errors="replace"):
        ln = ln.rstrip("\n")
        if not ln.startswith("CTL "):
            continue
        parts = ln[4:].split("|", 4)
        geom, color, asset, _text = parts[0], parts[1], parts[2], parts[3]
        rot = float(parts[4]) if len(parts) > 4 and parts[4] else 0.0
        x, y, w, h = (float(v) for v in geom.split())
        r, g, b, a = (int(v) for v in color.split())
        asset = int(asset or 0)
        col = (r, g, b)
        cellish = 40 <= w <= 56 and 40 <= h <= 56
        if rot != 0 or asset == CROSS_ASSET:
            crosses.append((x, y, w, h, col, a, rot))
        elif col == WARN_COLOR:
            warns.append((x, y, w, h, col, a))
        elif col in LINE_COLORS:
            lines.append((x, y, w, h, col, a))
        elif cellish:
            cells.append((x, y, w, h, col, a))
        elif draw_all:
            # 文本框（有文字的）不参与：dump 里没有给文本控件设 imageColor，会画成白块
            if _text == "" and a >= 10:
                # 大块（面板/背景）先画，细控件（描边/亮线）最后画在格子上面
                # ⚠ 判据是「两个方向都大」：描边段可能很长（96×2），不能当成背景
                if w > 60 and h > 60:
                    misc_bg.append((x, y, w, h, col, a))
                else:
                    misc_fg.append((x, y, w, h, col, a))

    img = Image.new("RGB", (W, H), BG)
    d = ImageDraw.Draw(img, "RGBA")
    bx, by, bw, bh = BOARD
    d.rectangle([bx, by, bx + bw - 1, by + bh - 1], fill=(8, 11, 24))
    d.rectangle([bx - 1, by - 1, bx + bw, by + bh], outline=(36, 44, 77))
    for x, y, w, h, col, a in misc_bg:                       # 面板/背景
        if by - 1 <= y and y + h <= by + bh + 2:
            d.rectangle([x, y, x + w - 1, y + h - 1], fill=col + (min(255, a),))
    for x, y, w, h, col, a in cells:                       # 棋盘格子
        if by - 1 <= y and y + h <= by + bh + 1:
            d.rectangle([x, y, x + w - 1, y + h - 1], fill=col)
    for x, y, w, h, col, a in lines:                        # 阶梯虚线
        d.rectangle([x, y, x + w, y + h], fill=col + (min(255, a),))
    for x, y, w, h, col, a in misc_fg:                       # 其它细控件（描边/亮线等）
        if by - 1 <= y and y + h <= by + bh + 2:
            d.rectangle([x, y, x + w - 1, y + h - 1], fill=col + (a,))
    for x, y, w, h, col, a in warns:                        # 红框（3 层描边）
        d.rectangle([x, y, x + w - 1, y + h - 1], fill=col + (a,))
    for x, y, w, h, col, a, rot in crosses:                 # ❌：两条 ±45° 的细矩形
        cx, cy = x + w / 2, y + h / 2
        dx = math.cos(math.radians(rot)) * w / 2
        dy = math.sin(math.radians(rot)) * w / 2
        d.line([cx - dx, cy - dy, cx + dx, cy + dy], fill=col + (a,),
               width=max(1, int(round(h))))

    img.crop(CROP).save(dst)
    print(f"wrote {dst}: cells={len(cells)} lines={len(lines)} "
          f"frames={len(warns)} crossBars={len(crosses)}")


if __name__ == "__main__":
    main()
