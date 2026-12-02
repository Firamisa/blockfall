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
for (const seed of [1, 2, 3, 4, 5, 6, 11]) {
  const r = mk(seed);
  const bags = [];
  for (let b = 0; b < 3; b++) {
    const bag = TYPES.slice();
    for (let i = bag.length - 1; i > 0; i--) {
      const j = Math.floor(r() * (i + 1));
      const t = bag[i]; bag[i] = bag[j]; bag[j] = t;
    }
    bags.push(bag.slice().reverse().join("")); // pop order
  }
  console.log(String(seed).padStart(2), bags.join(" | "));
}
