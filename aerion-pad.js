/* AerionPad v1. Carregado apenas em jogos que habilitam controle. */
(() => {
  'use strict';
  if (window.AerionPad) return;
  const names = 'LX LY RX RY LT RT A B X Y LB RB L3 R3 Up Down Left Right Start Select'.split(' ');
  const defaults = {move:'L',look:'R',shoot:'RT',aim:'LT',jump:'A',reload:'X',interact:'Y',crouch:'B',sprint:'L3',pause:'Start'};
  const labels = {move:'Movimento',look:'Câmera',shoot:'Atirar',aim:'Mirar',jump:'Pular',reload:'Recarregar',interact:'Interagir',crouch:'Agachar',sprint:'Correr',pause:'Pausa'};
  const key = 'aerion.pad.v1.'+location.pathname;
  let custom = {}, panel = null, last = 0, nativeAt = -Infinity, buffer = null, locked = false;
  const axes = ['L','R','DPad','Off'];
  const options = k => k==='move'||k==='look' ? axes : [...names.slice(4),'Off'];
  const valid = (k,v) => /^[a-z][a-zA-Z0-9_]{0,31}$/.test(k) && !['constructor','prototype'].includes(k) && options(k).includes(v);
  function load() {
    let saved = {};
    try {saved = JSON.parse(localStorage.getItem(key)) || {}} catch {}
    custom = Object.fromEntries(Object.entries(saved).filter(([k,v])=>valid(k,v)));
  }
  load();
  const binding = () => ({...defaults,...custom});
  function save(obj) {
    custom = obj;
    try {localStorage.setItem(key, JSON.stringify(custom))} catch {}
  }
  let mapping = binding();
  const zeros = Array(20).fill(0);
  function stick(type,a) {
    if(type==='Off') return [0,0];
    const [x,y] = type==='DPad' ? [a[17]-a[16],a[15]-a[14]] : type==='R' ? [a[2],a[3]] : [a[0],a[1]];
    const mag = Math.hypot(x,y);
    if(mag<=.15) return [0,0];
    const scale = Math.min(1,(mag-.15)/.85)/mag;
    return [x*scale,y*scale];
  }
  let current;
  function send(raw) {
    const a = raw && !panel && !document.hidden && !locked ? raw : zeros;
    const [moveX,moveY] = stick(mapping.move,a);
    const [lookX,lookY] = stick(mapping.look,a);
    const actions = {};
    for(const [action,button] of Object.entries(mapping)) {
      if(action!=='move' && action!=='look') actions[action]=a[names.indexOf(button)]||0;
    }
    current = {connected:!!raw,moveX,moveY,lookX,lookY,actions,buttons:Object.fromEntries(names.map((k,i)=>[k,a[i]]))};
    if(typeof window.onAerionPad==='function') {
      try {window.onAerionPad(current)} catch(e){console.error(e)}
    }
  }
  window.aerionPadFrame = packet => {
    nativeAt=performance.now();
    buffer=Array.isArray(packet)&&packet.length===20&&packet.every(Number.isFinite)?packet:null;
    last=nativeAt;
    send(buffer);
  };
  function clear(){buffer=null;send(null)}
  addEventListener('blur',()=>{locked=true;clear()});
  addEventListener('focus',()=>{locked=false});
  document.addEventListener('visibilitychange',()=>{locked=document.hidden;clear()});
  addEventListener('pagehide',clear);
  setInterval(()=>{if(buffer && performance.now()-last>300)clear()},100);
  // Navegador ou launcher anterior com Gamepad API padrão.
  function poll(){
    requestAnimationFrame(poll);
    if(document.hidden || locked || performance.now()-nativeAt<350 || !navigator.getGamepads)return;
    let p;
    try {p=Array.from(navigator.getGamepads()).find(g=>g?.connected && g.mapping==='standard')} catch {return}
    if(!p){if(buffer)clear();return}
    buffer=[0,1,2,3].map(i=>p.axes[i]||0).concat([6,7,0,1,2,3,4,5,10,11,12,13,14,15,9,8].map(i=>p.buttons[i]?.value||0));
    last=performance.now();send(buffer);
  }
  function close(){if(panel){panel.remove();panel=null;clear()}}
  function open(){
    if(panel || !document.body)return;
    panel=document.createElement('div');
    panel.style.cssText='position:fixed;inset:0;background:#050a14ed;color:white;z-index:2147483647;overflow:auto;touch-action:pan-y;font:16px system-ui;padding:24px;box-sizing:border-box';
    panel.setAttribute('role','dialog'); panel.setAttribute('aria-label','Configurar controle');
    for(const e of ['pointerdown','pointerup','click','keydown'])panel.addEventListener(e,ev=>ev.stopPropagation());
    const box=document.createElement('div');box.style.cssText='max-width:450px;margin:auto';
    panel.append(box);
    const title=document.createElement('h2');title.textContent='Controle';box.append(title);
    const fields={};
    for(const [action,button] of Object.entries(mapping)){
      const row=document.createElement('label');row.style.cssText='display:flex;align-items:center;justify-content:space-between;margin-bottom:8px';
      row.append(labels[action]||action);
      const select=document.createElement('select');fields[action]=select;
      select.style.cssText='font:inherit;padding:8px;width:48%;background:#243149;color:white;border-radius:8px';
      for(const id of options(action))select.add(new Option(({L:'Analógico esquerdo',R:'Analógico direito',DPad:'Direcional',Off:'Desativado'})[id]||id,id));
      select.value=button;row.append(select);box.append(row);
    }
    function btn(label,fn){
      const b=document.createElement('button');b.textContent=label;b.onclick=fn;
      b.style.cssText='font:inherit;margin:8px 8px 12px 0;padding:12px;border:0;border-radius:10px;background:#c3eaff;color:#0c1830';
      box.append(b);
    }
    btn('Salvar',()=>{save(Object.fromEntries(Object.entries(fields).map(([k,v])=>[k,v.value])));mapping=binding();close()});
    btn('Restaurar',()=>{save({});mapping=binding();close()});
    btn('Cancelar',close);
    document.body.append(panel);send(null);
  }
  let timer;
  function cancel(){clearTimeout(timer)}
  addEventListener('pointerdown',e=>{
    cancel();
    if(e.clientX>=innerWidth-65 && e.clientY<=65)timer=setTimeout(open,850);
  },true);
  for(const e of ['pointerup','pointercancel','blur'])addEventListener(e,cancel,true);
  window.AerionPad={
    get state(){return current},get mapping(){return {...mapping}},
    configure(map){for(const [k,v] of Object.entries(map))if(valid(k,v))defaults[k]=v;mapping=binding();send(buffer)},
    open,close
  };
  send(null);requestAnimationFrame(poll);
})();
