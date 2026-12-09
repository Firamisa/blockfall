import fs from "node:fs";
const data = JSON.parse(fs.readFileSync("_debug/quiz/questions.json","utf8"));
const app = fs.readFileSync("tools/sim/cc/quiz-app.js","utf8");
let html = fs.readFileSync("tools/sim/cc/quiz-shell.html","utf8");
html = html.replace("__QUIZ_DATA__", () => JSON.stringify(data)).replace("__QUIZ_APP__", () => app);
fs.writeFileSync("_debug/cc-quiz/cc-quiz.html", html);
console.log("wrote _debug/cc-quiz/cc-quiz.html", html.length, "questions", data.questions.length);
