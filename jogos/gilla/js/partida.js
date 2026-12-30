// Atalhos de voto. O motor original envia e valida os votos na sala.
(() => {
  const box = document.createElement("div");
  box.id = "voteShortcuts";
  box.hidden = true;
  const buttons = [0,1,2].map(i => {
    const b=document.createElement("button");
    for(const type of ["pointerdown","pointermove","pointerup"])
      b.addEventListener(type,e=>e.stopPropagation());
    b.onclick=()=>{
      const engine=window.__gila.modes.engine;
      if(engine[engine.area]?.phase===0)engine.vote(engine.area,i);
    };
    box.append(b);
    return b;
  });
  document.body.append(box);
  setInterval(()=>{
    const g=window.__gila;
    if(!g)return;
    const engine=g.modes.engine, area=engine.area, round=engine[area];
    const hide=!g.network.connected || !round || round.phase!==0 || g.modes.busy || g.ui.locked || g.computerPanel.locked || g.account.locked;
    if(box.hidden!==hide)box.hidden=hide;
    if(hide)return;
    const maps=g.modes.meta.interactive[area+"Vote"].maps;
    buttons.forEach((b,i)=>{
      const label=(i+1)+" · "+maps[i].label+" ("+round.votes[i]+")";
      if(b.textContent!==label)b.textContent=label;
      const pressed=String(round.votesBy[1]===i);
      if(b.getAttribute("aria-pressed")!==pressed)b.setAttribute("aria-pressed",pressed);
    });
  },250);
})();
// Bloqueia só a entrada física. As pinças são eventos gerados pela ponte.
for(const type of ["touchstart","touchend","touchmove","touchcancel","pointerdown","pointerup","pointermove","mousedown","mouseup","click","contextmenu","wheel","keydown","keyup"]){
  window.addEventListener(type,event=>{
    if(!event.isTrusted)return;
    if(window.AerionBridge?.inAerion || event.pointerType==="touch" || type.startsWith("touch") || event.sourceCapabilities?.firesTouchEvents){
      if(event.cancelable)event.preventDefault();
      event.stopImmediatePropagation();
    }
  },{capture:true,passive:false});
}
