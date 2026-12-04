import fs from "node:fs";
import vm from "node:vm";
const src = fs.readFileSync("_debug/jtrance-v12/bgm-v12.js", "utf8");
const sandbox = { window:{}, document:{}, console, Math, Date, JSON, Object, Array, Float32Array, isFinite, parseInt, parseFloat };
sandbox.globalThis = sandbox;
vm.createContext(sandbox); vm.runInContext(src,sandbox,{filename:"bgm-v12.js"});
const API = sandbox.window.BlockfallBGM;
if(!API || !API.getDrumPatterns){ console.error("pattern API 不可用"); process.exit(1); }
const data = API.getDrumPatterns();
if(API.getPitchedPatterns) data.pitched = API.getPitchedPatterns();
data.version = 12; data.generatedAt = new Date().toISOString(); data.title = "J-Trance v12 鼓组 Pattern";
fs.writeFileSync("demo/J-Trance-patterns.json", JSON.stringify(data));
fs.writeFileSync("demo/J-Trance-patterns.js", "window.JTrancePatterns = " + JSON.stringify(data) + ";\n");
const template = fs.readFileSync("_debug/jtrance-v12/pattern-editor.template.html", "utf8");
const editor = template.replace("__PATTERN_DATA__", JSON.stringify(data));
fs.writeFileSync("demo/J-Trance-Pattern-Editor.html", editor);
console.log("patterns: demo/J-Trance-patterns.json / .js, bars=" + data.totalBars + ", instruments=" + data.instruments.length);
console.log("editor: demo/J-Trance-Pattern-Editor.html (" + Math.round(editor.length/1024) + " KB)");
