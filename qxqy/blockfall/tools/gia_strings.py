#!/usr/bin/env python3
"""把 .gia / .gil 里能读到的字符串按偏移打出来（千星导出的关卡/节点图是二进制，没有 schema）。

用途：快速确认「信号名 / 参数名 / 自定义变量名 / 资产路径」这类**文本**信息是否在导出里，
例如检查 `BF_Settle` 是否真的带着 6 个整数参数、变量名是不是 `BF_Wins`。

用法：
    python qxqy/blockfall/tools/gia_strings.py D:\\Downloads\\test.gia

⚠ 连线的「哪根线接到哪个针」在导出里是节点/引脚 id 组成的二进制边表，**没有官方 .proto**，
   这个脚本读不出来；要验证连线请用实机（顶出看结算面板）或直接截图节点图。
"""
import re
import sys


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if len(sys.argv) < 2:
        print(__doc__)
        return 1
    path = sys.argv[1]
    b = open(path, "rb").read()
    print("file=%s size=%d" % (path, len(b)))
    out = []
    i = 0
    while i < len(b):
        j = i
        while j < len(b) and (32 <= b[j] < 127 or b[j] >= 0x80):
            j += 1
        if j - i >= 3:
            t = b[i:j].decode("utf-8", "replace")
            if re.search(r"[\w\u4e00-\u9fff]", t):
                out.append((i, t))
        i = max(j, i + 1)
    for off, t in out:
        print("%6d  %s" % (off, t))
    return 0


if __name__ == "__main__":
    sys.exit(main())
