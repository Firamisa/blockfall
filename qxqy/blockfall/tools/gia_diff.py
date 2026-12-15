#!/usr/bin/env python3
"""对比两份 .gia / .gil 导出，定位「连线/参数」的结构性差异（千星导出没有 schema）。

用法：
    python qxqy/blockfall/tools/gia_diff.py a.gia b.gia

输出：逐块差异（equal 之外的 opcode）+ 十六进制片段。
经验：**同一张图只断/连一根线**时，差异会是「某节点块里多/少一条 xx 字节记录」，
其余差异只有：外层长度前缀（因为总长度变了）、导出文件名 / 时间戳字符串。
"""
import difflib
import sys


def main():
    try:
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass
    if len(sys.argv) < 3:
        print(__doc__)
        return 1
    a = open(sys.argv[1], "rb").read()
    b = open(sys.argv[2], "rb").read()
    print("A %s  %d bytes" % (sys.argv[1], len(a)))
    print("B %s  %d bytes" % (sys.argv[2], len(b)))
    sm = difflib.SequenceMatcher(None, a, b, autojunk=False)
    ops = [o for o in sm.get_opcodes() if o[0] != "equal"]
    print("差异块 %d 处" % len(ops))
    for tag, i1, i2, j1, j2 in ops:
        print("  %-8s A[%d:%d](%d)  B[%d:%d](%d)" % (tag, i1, i2, i2 - i1, j1, j2, j2 - j1))
        if 0 < i2 - i1 <= 48:
            print("      A:", " ".join("%02x" % c for c in a[i1:i2]))
        if 0 < j2 - j1 <= 48:
            print("      B:", " ".join("%02x" % c for c in b[j1:j2]))
    return 0


if __name__ == "__main__":
    sys.exit(main())
