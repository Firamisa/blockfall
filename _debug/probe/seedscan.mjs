const TYPES = ["I", "J", "L", "O", "S", "T", "Z"];
function mk(seed) {
  let st = seed >>> 0;
  return function () {
    let x = st;
    x ^= x << 13; x >>>= 0;
    x ^= x >>> 17;
    x ^= x << 5; x >>>= 0;
    st = x;
    return x / 4294967296;
  };
}
const target = process.argv[2] || "LJSITOZ";
for (let seed = 0; seed < 200000; seed++) {
  const r = mk(seed);
  const bag = TYPES.slice();
  for (let i = bag.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1));
    const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
  }
  const order = bag.slice().reverse().join("");
  if (order === target) { console.log("seed", seed, "->", order); }
}
