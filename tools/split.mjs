/* 一次性拆分：把单文件 HTML 拆成 src/ 下的模板 + 样式 + 脚本分块
   用法: node tools/split.mjs
   产物:
     src/pages/<name>/index.tpl.html   模板（含 {{STYLE}} / {{SCRIPT1}} 占位）
     src/pages/<name>/style.css        样式
     src/pages/<name>/script-1.js ...  每个 <script> 块
   说明: 模板里只替换「块内容」，其余文字原样保留，所以 build 能逐字节还原。 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const PAGES = [
  { name: "player", file: "方块狂潮.html" },
  { name: "lab", file: "AI对打实验室.html" },
];

for (const page of PAGES) {
  const src = fs.readFileSync(path.join(ROOT, page.file), "utf8");
  const outDir = path.join(ROOT, "src", "pages", page.name);
  fs.mkdirSync(outDir, { recursive: true });

  let tpl = src;
  let styleCount = 0;
  let scriptCount = 0;

  // 样式块
  tpl = tpl.replace(/<style>([\s\S]*?)<\/style>/g, (m, content) => {
    styleCount++;
    const fname = styleCount === 1 ? "style.css" : `style-${styleCount}.css`;
    fs.writeFileSync(path.join(outDir, fname), content, "utf8");
    return `<style>{{STYLE${styleCount === 1 ? "" : styleCount}}}</style>`;
  });

  // 脚本块
  tpl = tpl.replace(/<script>([\s\S]*?)<\/script>/g, (m, content) => {
    scriptCount++;
    const fname = `script-${scriptCount}.js`;
    fs.writeFileSync(path.join(outDir, fname), content, "utf8");
    return `<script>{{SCRIPT${scriptCount}}}</script>`;
  });

  fs.writeFileSync(path.join(outDir, "index.tpl.html"), tpl, "utf8");

  // 清单：build 用它来知道要拼哪些文件、顺序如何
  const files = [];
  for (let i = 1; i <= styleCount; i++) files.push(i === 1 ? "style.css" : `style-${i}.css`);
  const scripts = [];
  for (let i = 1; i <= scriptCount; i++) scripts.push(`script-${i}.js`);
  fs.writeFileSync(
    path.join(outDir, "manifest.json"),
    JSON.stringify({ name: page.name, source: page.file, styles: files, scripts }, null, 2),
    "utf8"
  );

  console.log(`${page.name}: ${styleCount} 个样式块, ${scriptCount} 个脚本块 -> src/pages/${page.name}/`);
}
