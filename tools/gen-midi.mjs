import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";

const root = process.cwd();
const src = fs.readFileSync("_debug/jtrance-v12/bgm-v12.js", "utf8");
const sandbox = { window: {}, document: {}, console, Math, Date, JSON, Object, Array, Float32Array, isFinite, parseInt, parseFloat, Uint8Array };
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: "bgm-v12.js" });
const API = sandbox.window.BlockfallBGM;
if(!API || !API.getMidiTracks){ console.error("MIDI API 不可用"); process.exit(1); }
const data = API.getMidiTracks();
const PPQ = data.ppq || 480;
const TOTAL_TICKS = data.totalBars * 1920;

function vlq(n){
  n = Math.max(0, Math.floor(n));
  const bytes = [n & 0x7f];
  n >>>= 7;
  while(n > 0){ bytes.unshift((n & 0x7f) | 0x80); n >>>= 7; }
  return bytes;
}
function u32(n){ return [(n>>>24)&255,(n>>>16)&255,(n>>>8)&255,n&255]; }
function u16(n){ return [(n>>>8)&255,n&255]; }
function text(s){ return [...Buffer.from(String(s), "utf8")]; }
function meta(type, payload){
  return [0xff, type, ...vlq(payload.length), ...payload];
}
function trackChunk(events, name, channel, program){
  const bytes = [];
  // name
  bytes.push(...vlq(0), ...meta(0x03, text(name)));
  if(channel != null && channel !== 9){
    bytes.push(...vlq(0), 0xc0 | channel, program & 127);
  }
  const evs = [];
  for(const n of events){
    const off = Math.min(TOTAL_TICKS, n.tick + n.dur);
    evs.push({ tick: n.tick, kind: 0, midi: n.midi, vel: n.vel });
    evs.push({ tick: off, kind: 1, midi: n.midi, vel: 0 });
  }
  evs.sort((a,b) => a.tick - b.tick || b.kind - a.kind || a.midi - b.midi);
  let last = 0;
  for(const e of evs){
    const delta = e.tick - last;
    if(delta < 0) continue;
    bytes.push(...vlq(delta));
    if(e.kind === 0) bytes.push(0x90 | channel, e.midi, e.vel);
    else bytes.push(0x80 | channel, e.midi, 0);
    last = e.tick;
  }
  bytes.push(...vlq(0), ...meta(0x2f, []));
  return Buffer.concat([Buffer.from("MTrk", "ascii"), Buffer.from(u32(bytes.length)), Buffer.from(bytes)]);
}
function writeMidi(selected, file){
  const chunks = [];
  // conductor
  const tempo = Math.round(60000000 / data.bpm);
  const conductor = [];
  conductor.push(...vlq(0), ...meta(0x03, text("Tempo / 4-4")));
  conductor.push(...vlq(0), ...meta(0x51, [(tempo>>>16)&255,(tempo>>>8)&255,tempo&255]));
  conductor.push(...vlq(0), ...meta(0x58, [4,2,24,8]));
  conductor.push(...vlq(0), ...meta(0x2f, []));
  chunks.push(Buffer.concat([Buffer.from("MTrk", "ascii"), Buffer.from(u32(conductor.length)), Buffer.from(conductor)]));
  for(const t of selected){
    if(!t.notes.length) continue;
    chunks.push(trackChunk(t.notes, t.name, t.channel, t.program));
  }
  const ntrks = chunks.length;
  const header = Buffer.concat([Buffer.from("MThd", "ascii"), Buffer.from(u32(6)), Buffer.from(u16(1)), Buffer.from(u16(ntrks)), Buffer.from(u16(PPQ))]);
  const out = Buffer.concat([header, ...chunks]);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, out);
  console.log(`MIDI: ${file} (${(out.length/1024).toFixed(1)} KB, ${ntrks} tracks, ${data.totalBars} bars, ${data.bpm} BPM)`);
}

writeMidi(data.tracks, "demo/J-Trance-v12.mid");
writeMidi(data.tracks.filter(t => t.name === "Drums"), "demo/J-Trance-v12-drums.mid");
console.log("tracks: " + data.tracks.map(t => t.name + "(" + t.notes.length + ")").join(", "));
