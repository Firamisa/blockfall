/* 重开防误触探针（browser-smoke 第 17 项）
   ----------------------------------------------------------------------------
   对局中：单击「重开」不生效（先提示）；双击生效；按住不放 650ms（进度条走满）生效；
   R 键连按两次（2 秒内）生效；不在对局中时单击直接开始。
   用 hardDrop(true) 制造可测量的进度（pieces），不依赖重力。 */
(async function () {
  var w = function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); };
  var o = {};
  var btn = document.getElementById("btnStart");
  function click(){ btn.click(); }
  function keyR(){ document.dispatchEvent(new KeyboardEvent("keydown", { code: "KeyR", key: "r", bubbles: true, cancelable: true })); }
  function pump(n){ for (var i = 0; i < (n || 2); i++) hardDrop(true); }
  async function freshPieces(){ pickMode("marathon"); start(); await w(200); pump(2); await w(200); return pieces; }

  o.hasProg = !!btn.querySelector(".restart-prog");
  await freshPieces();

  var p0 = pieces; click(); await w(120);
  o.singleClick = { pieces: pieces, stayed: pieces === p0, armed: btn.className.indexOf("restart-armed") >= 0 };

  await w(500); await freshPieces();
  var p1 = pieces; click(); await w(90); click(); await w(3400);
  o.doubleClick = { pieces: pieces, restarted: pieces < p1 };

  await w(400); await freshPieces();
  var p2 = pieces;
  btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  await w(260);
  var pr = btn.querySelector(".restart-prog");
  o.holdMid = { prog: pr ? pr.style.width : null, pieces: pieces };
  await w(550);
  btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
  await w(3400);
  o.holdDone = { pieces: pieces, restarted: pieces < p2 };

  await w(300); await freshPieces();
  var p3 = pieces;
  btn.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, button: 0 }));
  await w(220);
  btn.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, button: 0 }));
  await w(250);
  o.holdCancel = { pieces: pieces, stayed: pieces === p3 };

  await w(300); await freshPieces();
  var p4 = pieces;
  keyR(); await w(140);
  o.keyFirst = { pieces: pieces, stayed: pieces === p4 };
  keyR(); await w(3400);
  o.keySecond = { pieces: pieces, restarted: pieces < p4 };

  await w(220);
  over = true; running = false; cur = null; await w(60);
  click(); await w(3400);
  o.notLive = { running: running, pieces: pieces };
  return JSON.stringify(o);
})()
