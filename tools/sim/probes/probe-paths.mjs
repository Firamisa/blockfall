import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { ROOT, PLAN_PATH } from "../sandbox.mjs";
const alt = path.join(process.cwd(), "src/shared/bot-planner.js");
for (const p of [PLAN_PATH, alt]) {
  const b = fs.readFileSync(p);
  let real = "?";
  try { real = fs.realpathSync(p); } catch (e) {}
  console.log(p);
  console.log("  realpath=" + real + " len=" + b.length + " sha=" + crypto.createHash("sha1").update(b).digest("hex").slice(0, 12) +
    " mtime=" + fs.statSync(p).mtime.toISOString());
}
console.log("ROOT=" + ROOT + " cwd=" + process.cwd());
