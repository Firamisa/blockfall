(function(){
  var out = {};
  try{
    out.mst = TYPE_MAP.mst ? { name: TYPE_MAP.mst.name, en: TYPE_MAP.mst.en, family: TYPE_MAP.mst.family,
      n: TYPE_MAP.mst.n, attack: TYPE_MAP.mst.attack, b2b: TYPE_MAP.mst.b2b } : null;
    out.mtsdAttack = TYPE_MAP.mtsd ? TYPE_MAP.mtsd.attack : null;
    out.cardCount = document.querySelectorAll("#grid .card").length;
    out.hasMstCard = !!document.querySelector('[data-card="mst"]');
    out.hasMtsdCard = !!document.querySelector('[data-card="mtsd"]');
    out.mstCardText = (document.querySelector('[data-card="mst"]') || {}).innerText || "";
    out.mtsdCardText = (document.querySelector('[data-card="mtsd"]') || {}).innerText || "";
    var tableText = (document.getElementById("paramRows") || {}).innerText || "";
    out.tableHasMst = tableText.indexOf("Mini Spin Triple") >= 0;
    var mtsdRow = Array.prototype.find.call(document.querySelectorAll("#paramRows tr"), function(tr){
      return tr.cells && tr.cells[0] && tr.cells[0].textContent === "Mini T-Spin Double";
    });
    out.tableHasMtsdAttack2 = !!mtsdRow && mtsdRow.cells[1].textContent.indexOf("2 → 3") >= 0;
    out.layerHasMst = Array.prototype.some.call(document.querySelectorAll("#layerBase option"), function(o){ return o.value === "mst"; });

    /* 真实 Web Audio 合成：普通 / B2B 的时长、起手音、攻击行数 */
    var p0 = lab.play(TYPE_MAP.mst, false, 0);
    out.play0 = { duration: p0.duration, attack: p0.attack, note: p0.note, b2b: p0.b2b, shift: p0.shift };
    var p1 = lab.play(TYPE_MAP.mst, true, 0);
    out.playB2B = { duration: p1.duration, attack: p1.attack, note: p1.note, b2b: p1.b2b, shift: p1.shift };
    var p2 = lab.play(TYPE_MAP.mtsd, false, 0);
    out.playDouble = { duration: p2.duration, attack: p2.attack, note: p2.note };
    var btn = document.querySelector('[data-card="mst"] button[data-b2b="0"]');
    out.hasButton = !!btn;
    btn.click();
    out.status = document.getElementById("status").textContent;
    out.ok = true;
    return JSON.stringify(out);
  }catch(e){
    out.ok = false;
    out.error = String((e && e.stack) || e);
    return JSON.stringify(out);
  }
})()
