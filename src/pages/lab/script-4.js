
(function(){
  function bind(id, key){
    var sel = document.getElementById(id);
    if(!sel) return;
    var cur = tune[key];
    sel.value = (cur === "off" || cur === "hold") ? cur : "click";
    sel.addEventListener("change", function(){ tune[key] = sel.value; try{ saveTune(); }catch(e){} });
  }
  bind("inPreRot", "preRotMode");
  bind("inPreHold", "preHoldMode");
})();
