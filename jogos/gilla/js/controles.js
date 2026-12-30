// Entradas normalizadas por dispositivo. Uma ligação associa um botão, tecla
// ou direção de eixo a uma ação. Perfis separados por modelo e lado.
(() => {
  'use strict';
  const A=window.AerionBridge,pose=window.GillaPose,joy=window.GillaJoy;
  const labels={grip0:'Fechar esquerda',grip1:'Fechar direita',pinch0:'Pinça esquerda',pinch1:'Pinça direita',
    menu:'Menu',bar:'Atalhos',center:'Centralizar mira',run:'Correr',forward:'Avançar',back:'Recuar',
    left:'Ir à esquerda',right:'Ir à direita',aimUp:'Mira acima',aimDown:'Mira abaixo',aimLeft:'Mira à esquerda',aimRight:'Mira à direita',camShow:'Puxar câmera',camRec:'Gravar ou parar',camFlip:'Virar lente',camPin:'Fixar ou seguir'};
  const groups=['Mãos','Jogo','Andar','Mira','Câmera'];
  const names=Object.keys(labels),storeKey='gilla.controles.1';
  let auto=true,aimSensor=true,maps=Object.create(null),saved=true;
  try{
    const pref=JSON.parse(localStorage.getItem(storeKey));
    if(pref){auto=pref.auto!==false;aimSensor=pref.aimSensor!==false;
      for(const [key,m] of Object.entries(pref.maps||{})){
        if(!m||typeof m!=='object')continue;
        maps[key]=Object.fromEntries(Object.entries(m).filter(([k,v])=>/^(B\d+|A\d+[+-]|K[\w-]+|M\d+)$/.test(k)&&names.includes(v)));
      }
    }
  }catch{}
  function persist(){try{localStorage.setItem(storeKey,JSON.stringify({auto,aimSensor,maps}));saved=true}catch{saved=false}}
  const keyPad={id:'Teclado / mouse',key:'keys',keys:true,buttons:[],axes:[],side:-1};
  const held=new Map(),taps=new Set(),configs=new Map();
  let pads=[],chosen='',actions={},hands=[null,null],enabled=[false,false],last=0,api=true;
  let listening=null,muted=false,paused=false,trigger=[false,false],lastInput='',latest=0;
  const vec=(index,aim=false)=>({['A'+index+'-']:aim?'aimLeft':'left',['A'+index+'+']:aim?'aimRight':'right',
    ['A'+(index+1)+'-']:aim?'aimUp':'forward',['A'+(index+1)+'+']:aim?'aimDown':'back'});
  function defaults(d){
    if(d.keys)return {KArrowUp:'forward',KArrowDown:'back',KArrowLeft:'left',KArrowRight:'right',
      KKeyW:'forward',KKeyS:'back',KKeyA:'left',KKeyD:'right',KEnter:'grip1',KNumpadEnter:'grip1',
      KSpace:'pinch1',KKeyQ:'grip0',KKeyE:'pinch0',KEscape:'menu',KKeyM:'menu',KKeyR:'center',
      KKeyC:'camShow',KKeyV:'camRec',KKeyX:'camFlip',KKeyP:'camPin',KMediaPlayPause:'grip1',KShiftLeft:'run',KKeyF:'bar',M0:'grip1',M2:'pinch1',M1:'menu'};
    const n=d.buttons.length,side=d.side===0?0:1;
    let m={...vec(0),B0:'pinch1',B1:'bar',B2:'pinch0',B3:'center',B4:'pinch0',B5:'pinch1',
      B6:'grip0',B7:'grip1',B8:'bar',B9:'menu',B10:'run',B11:'center',
      B12:'forward',B13:'back',B14:'left',B15:'right',...vec(2,true)};
    if(d.joy&&!d.pair){
      m={...vec(0),B0:'pinch'+side,B1:'bar',B2:'grip'+(1-side),B3:'center',B4:'pinch'+side,
        B5:'grip'+side,B6:'grip'+side,B7:'grip'+side,B8:'menu',B9:'menu',B10:'run',B11:'run'};
      if(d.hid&&side===0)Object.assign(m,{B12:'center',B13:'bar',B14:'grip1',B15:'pinch0'});

    }else if(d.xr||d.side>=0||d.small){
      m={...vec(d.xr&&d.axes.length>=4?2:0),B0:'grip'+side,B1:'pinch'+side,B2:'menu',B3:'bar',
        B4:'pinch'+side,B5:'center',B6:'grip'+side,B7:'grip'+side,B8:'menu',B9:'menu'};
      if(d.xr&&side===1&&d.axes.length>=4)Object.assign(m,vec(2,true));
    }
    for(const k in m)if(k[0]==='B'?+k.slice(1)>=n:+k.slice(1,-1)>=d.axes.length)delete m[k];
    if(d.axes.length===1&&d.buttons.length===0)m={'A0+':'grip'+side,'A0-':'grip'+side};
    return m;
  }
  function normalize(g){
    const id=String(g.id||g.name||'Controle').slice(0,150),buttons=g.buttons||[],axes=g.axes||[];
    const joy=/joy[ -]?con|057e.*200[67e]/i.test(id);
    const pair=joy&&/l\s*\+\s*r|pair|200e|combined|grip/i.test(id);
    const hand=g.handedness||g.hand||g.side;
    let side=hand==='left'||hand===0?0:hand==='right'||hand===1?1:-1;
    if(joy&&!pair&&side<0)side=/2006|left|joy[ -]?con\s*\(?l\b/i.test(id)?0:1;
    const xr=g.mapping==='xr-standard'||/oculus|vive|touch controller|daydream|gear vr|pico/i.test(id);
    if(side<0&&(xr||g.pose))side=/left/i.test(id)?0:1;
    return {id,side,buttons,axes,joy,pair,xr,pose:g.pose||null,mapping:g.mapping,
      ps:/dualshock|054c|wireless controller|playstation/i.test(id),
      small:/vr[ -]?box|vr[ -]?remote|vr[ -]?park|vr[ -]?shinecon|mocute/i.test(id)||buttons.length<8};
  }
  function identify(d){
    if(!d.key)d.key=[d.id,d.side,d.mapping||'',d.buttons.length,d.axes.length].join('|');
    if(!configs.has(d.key))configs.set(d.key,defaults(d));
    d.map=maps[d.key]||configs.get(d.key);
    return d;
  }
  identify(keyPad);
  const down=(e,on)=>{
    const mouse=e.type.startsWith('mouse')||e.type.startsWith('pointer');
    if(e.type.startsWith('pointer')&&e.pointerType!=='mouse')return;
    if(mouse&&(!e.isTrusted||e.sourceCapabilities?.firesTouchEvents))return;

    const code=mouse?'M'+e.button:'K'+(e.code&&e.code!=='Unidentified'?e.code:e.key===' '?'Space':e.key);
    if(!/^(K[\w-]+|M\d+)$/.test(code))return;
    if(!on){held.delete(code);return}
    if(!A.live||paused||A.frame.systemUi||document.hidden||e.isComposing||e.ctrlKey||e.metaKey||e.altKey)return;
    if(!mouse&&e.target?.matches?.('input,textarea,select,[contenteditable=true]')&&!listening)return;
    if(e.repeat||(!listening&&!keyPad.map[code]))return;
    held.set(code,1);taps.add(code);keyPad.used=true;
  };
  for(const type of ['keydown','keyup','pointerdown','pointerup','mousedown','mouseup'])window.addEventListener(type,e=>down(e,type.endsWith('down')),true);
  window.addEventListener('pointercancel',e=>{
    if(e.isTrusted&&e.pointerType==='mouse')for(const code of held.keys())if(code[0]==='M')held.delete(code);
  },true);
  function clear(){
    nativePad=null;held.clear();taps.clear();actions={};trigger=[false,false];listening=null;
    hands=[null,null];enabled=[false,false];muted=true;pose.reset();
    window.__AER?.resetMotion?.();window.__AER?.gestures?.reset();
  }
  window.addEventListener('blur',()=>{paused=true;clear()});
  window.addEventListener('focus',()=>{paused=false});
  document.addEventListener('visibilitychange',()=>{paused=document.hidden;clear()});
  window.addEventListener('gamepaddisconnected',clear);
  const clamp=v=>Math.max(0,Math.min(1,v||0));
  const button=b=>typeof b==='number'?clamp(b):b===true?1:clamp(b?.value||(b?.pressed?1:0));
  function values(d){
    const v=Object.create(null);
    if(d.keys){
      for(const k of held.keys())v[k]=1;
      for(const k of taps)v[k]=1;
      taps.clear();
    }else{
      for(let k=0;k<d.buttons.length;k++){
        const x=button(d.buttons[k]);if(x>.06)v['B'+k]=x;
      }
      for(let k=0;k<d.axes.length;k++){
        const x=d.axes[k];if(!Number.isFinite(x))continue;
        const key='A'+k,rest=d.rest?.[k]||0;
        const dist=(x-rest)/(rest?2:1);
        if(Math.abs(dist)>.18)v[key+(dist<0?'-':'+')]=clamp((Math.abs(dist)-.18)/.82);
      }
    }
    return v;
  }
  // Formato AerionPad v1 do launcher. Use a entrada nativa quando o
  // WebView não expuser controles individuais pela Gamepad API.
  let nativePad=null,nativeAt=-Infinity;
  window.aerionPadFrame=packet=>{
    nativePad=null;
    if(!Array.isArray(packet)||packet.length!==20||!packet.every(Number.isFinite))return;
    nativeAt=performance.now();
    nativePad={id:'Aerion',mapping:'standard',axes:packet.slice(0,4),
      buttons:[6,7,8,9,10,11,4,5,19,18,12,13,14,15,16,17].map(i=>packet[i])};
  };
  const resting=new Map();
  function read(){
    let raw=[];
    try{api=typeof navigator.getGamepads==='function';if(api)raw=Array.from(navigator.getGamepads()||[])}catch{api=false}
    const forwarded=A.frame.gamepads||[];
    // Um pacote nativo completo substitui a enumeração do navegador para evitar duplicação.
    if(forwarded.length)raw=forwarded;
    else if(nativePad&&performance.now()-nativeAt<300&&!raw.some(g=>g&&g.connected!==false))raw=[nativePad];
    pads=raw.filter(g=>g&&g.connected!==false).map(normalize);
    joy.add(pads,performance.now());
    for(const d of pads){
      identify(d);
      if(!resting.has(d.key)){
        const neutral=Array.from(d.axes,(x,k)=>d.mapping!=='standard'&&(k>=2||d.axes.length===1)&&Math.abs(x)>.94?Math.sign(x):0);
        resting.set(d.key,neutral);
      }
      d.rest=resting.get(d.key);
    }
    pads.push(identify(keyPad));
  }
  function move(dt,vel,grounded,yaw){
    const a=actions;
    if(!grounded||!a.x&&!a.y)return false;
    const speed=(a.run?3.65:2.55)/Math.max(1,Math.hypot(a.x,a.y));
    const x=(a.y*Math.sin(yaw)-a.x*Math.cos(yaw))*speed;
    const z=(a.y*Math.cos(yaw)+a.x*Math.sin(yaw))*speed;
    const k=Math.min(1,15*dt/Math.max(.001,Math.hypot(x-vel.x,z-vel.z)));
    vel.x+=(x-vel.x)*k;vel.z+=(z-vel.z)*k;
    return true;
  }
  function tick(tracked,ui,shortcuts){
    const now=performance.now(),game=window.__gila;
    if(now-last>500&&last)clear();
    last=now;
    if(paused||document.hidden||A.frame.systemUi){if(!muted||listening)clear();return}
    read();
    const next={},available=[false,false];
    let any=false,select=false,hasMenu=false;
    for(const d of pads){
      const v=values(d);
      if(d.joy&&d.side===1&&pads.some(p=>p.joy&&p.side===0)&&!maps[d.key]){
        d.map={...d.map,...vec(0,true)};
      }
      if(!d.keys||d.used){
        if(d.side>=0)available[d.side]=true;
        else available[0]=available[1]=true;
        for(const action of Object.values(d.map)){
          if(action==='menu'&&!d.keys)hasMenu=true;
          if(/^(grip|pinch)/.test(action))available[+action.slice(-1)]=true;
        }
      }
      for(const key in v){
        const strength=v[key],action=d.map[key];
        if(strength>.32)any=true;
        if(strength>.5){
          lastInput=format(d,key);latest=now;
          if(listening&&listening.ready&&d.key===listening.device&&strength>.58){
            bind(d,key);muted=true;
          }
        }
        if(action)next[action]=Math.max(next[action]||0,strength);
        if(strength>.5&&(key==='B0'||key==='KEnter'||key==='M0')&&action!=='menu')select=true;
      }
    }
    if(listening){
      if(now>listening.until||!game?.ui.panelOpen||pane?.hidden||!pads.some(d=>d.key===listening.device)){
        listening=null;muted=true;refresh();
      }else if(!any)listening.ready=true;
    }
    if(muted&&!any)muted=false;
    if(listening||muted){for(const k in next)delete next[k];select=false}
    const edge=k=>next[k]>.45&&!(actions[k]>.45);
    if(edge('menu')&&game&&!window.__AER.debug.kb()?.open){
      if(game.computerPanel.locked)game.computerPanel.close();
      else if(game.ui.panelOpen)game.ui.close();
      else if(!ui.blocksHands()&&!game.account.locked&&game.getState().started)game.ui.openPanel();
    }
    if(edge('bar')||(!hasMenu&&available.some(Boolean)&&A.frame.head.basis[7]>.48&&!next.grip0&&!next.grip1))shortcuts();
    if(edge('center'))pose.reset();
    const device=game?.creatorCamera?.portable;
    if(device&&!ui.blocksHands()&&!game.ui.locked&&!game.computerPanel.locked){
      if(edge('camShow'))device.show();
      if(edge('camFlip'))device.action('flip');
      if(edge('camPin'))device.action(device.state().follow?'fixed':'follow');
      if(edge('camRec'))device.action('record');
    }
    const modal=ui.blocksHands()||game?.ui.panelOpen;
    next.x=(next.right||0)-(next.left||0);next.y=(next.forward||0)-(next.back||0);
    next.aimX=(next.aimRight||0)-(next.aimLeft||0);next.aimY=(next.aimUp||0)-(next.aimDown||0);
    for(let i=0;i<2;i++){
      const f=next['grip'+i]||0;
      trigger[i]=f>(trigger[i] ? .33 : .56);
      next['closed'+i]=trigger[i];next['pinch'+i]=next['pinch'+i]>.42;
    }
    next.click=!!(modal&&(select||trigger[0]||trigger[1]||next.pinch0||next.pinch1));
    if(modal){
      next.x=next.y=0;
      next.pinch0=next.pinch1=false;
    }
    if(actions.click&&!modal){muted=any;next.grip0=next.grip1=0;next.pinch0=next.pinch1=false}
    actions=next;enabled=available;
    hands=pose.frame(pads,next,auto,tracked,available,now);
    if(pane&&!pane.hidden&&game?.ui.panelOpen)update(now);
    else if(!pane&&document.getElementById('menuPane-vr'))install();
  }
  function format(d,key){
    if(key.startsWith('A'))return 'Eixo '+key.slice(1);
    if(key.startsWith('M'))return ['Clique','Roda','Clique dir.'][+key[1]]||key;
    if(key.startsWith('K'))return key.slice(1).replace(/^Key/,'').replace('Arrow','Seta ').replace('Space','Espaço');
    const k=+key.slice(1);
    if(d.joy&&k===6)return 'ZL';
    if(d.joy&&k===7)return 'ZR';
    if(d.ps&&d.mapping==='standard')return ['X','Círculo','Quadrado','Triângulo','L1','R1','L2','R2','Share','Options','L3','R3'][k]||key;
    if(d.xr&&k===0)return 'Gatilho';
    if(!d.small&&!d.joy&&d.mapping==='standard')return ['A','B','X','Y','LB','RB','LT','RT','Voltar','Start','L3','R3'][k]||key;
    return key;
  }
  let pane,page=0,deviceList='',displayAt=0,remove=false,notice='',until=0,confirmReset=false;
  const $=id=>document.getElementById('pad'+id);
  const set=(id,str)=>{if($(id).textContent!==str)$(id).textContent=str};
  const choices=()=>pads.filter(d=>!d.sensorOnly);
  function current(){const list=choices();return list.find(d=>d.key===chosen)||list[0]||keyPad}
  function note(s){notice=s;until=performance.now()+2600}
  function bind(d,key){
    const a=listening.action,old=d.map[key];
    const map=Object.fromEntries(Object.entries(d.map).filter(([,v])=>v!==a));
    map[key]=a;maps[d.key]=d.map=map;
    note(format(d,key)+' → '+labels[a]+(old&&old!==a?' · saiu de '+labels[old]:''));
    listening=null;persist();refresh();
  }
  function capture(j){
    const d=current(),action=names[page*4+j];
    if(listening){listening=null;refresh();return}
    if(remove){
      maps[d.key]=d.map=Object.fromEntries(Object.entries(d.map).filter(([,v])=>v!==action));
      persist();remove=false;note('Ação sem botão · '+labels[action]);
    }else listening={action,device:d.key,ready:false,until:performance.now()+10000};
    refresh();
  }
  function refresh(){
    if(!pane)return;
    const d=current(),list=choices();
    chosen=d.key;
    set('Device',(list.indexOf(d)+1)+'/'+list.length+' · '+d.id.split(' (Vendor:')[0].slice(0,32)+'  ›');
    set('Aim','Mira · '+(aimSensor?'Automática':'Cabeça'));
    set('Auto','Fora da câmera · '+(auto?'Ligado':'Desligado'));
    $('Auto').setAttribute('aria-pressed',String(auto));
    for(let j=0;j<groups.length;j++){
      $('Page'+j).setAttribute('aria-pressed',String(page===j));
      if(j>=4)continue;
      const a=names[page*4+j],keys=Object.keys(d.map).filter(k=>d.map[k]===a);
      set('Name'+j,labels[a]);
      set('Value'+j,listening?.action===a?'Aperte agora…':keys.map(k=>format(d,k)).join(' / ')||'Sem botão');
      $('Bind'+j).setAttribute('aria-pressed',String(listening?.action===a));
    }
    set('Clear',listening?'Cancelar':remove?'Cancelar':'Desvincular');
    set('Reset',confirmReset?'Confirmar padrão':'Restaurar padrão');
    $('Off').hidden=!joy.enabled;
    displayAt=0;
  }
  function update(now){
    if(now<displayAt)return;
    const key=choices().map(d=>d.key).join('\n');
    if(key!==deviceList){deviceList=key;if(!listening&&chosen==='keys'&&choices().length>1)chosen='';refresh()}
    displayAt=now+135;
    const sides=pose.source.map((s,i)=>s==='Câmera'&&pose.capability[i]!=='—'?s+' + '+pose.capability[i]:s);
    set('Source','E · '+sides[0]+'     D · '+sides[1]);
    set('Hint',listening?'Solte os botões e pressione a nova entrada · '+Math.ceil((listening.until-now)/1000)+' s':
      remove?'Selecione a ação que vai ficar sem botão.':!saved?'Sem armazenamento. Ajustes só nesta sessão.':
      now<until?notice:now-latest<1500&&lastInput?'Entrada · '+lastInput:
      choices().length===1&&!keyPad.used?(api?'Pareie no Bluetooth e pressione um botão.':'Gamepad indisponível. Tente modo teclado.'):
      'Escolha a ação e aperte o botão ou mova o analógico.');
    set('Sensor',navigator.hid?joy.status:'WebHID indisponível. Sensores dependem do launcher.');
    if($('Off').hidden===joy.enabled)$('Off').hidden=!joy.enabled;
  }
  function install(){
    pane=document.getElementById('menuPane-vr');
    const tab=document.getElementById('menuTab-vr');
    tab.textContent='Controles';
    pane.innerHTML=`<div class="padTools"><button id="padDevice"></button><button id="padAuto"></button></div>
      <div id="padSource"></div>
      <div class="padPages">${groups.map((g,j)=>'<button id="padPage'+j+'">'+g+'</button>').join('')}</div>
      <div id="padHint" role="status"></div>
      <div class="padBindings">${groups.slice(0,4).map((g,j)=>'<button id="padBind'+j+'"><span id="padName'+j+'"></span><strong id="padValue'+j+'"></strong></button>').join('')}</div>
      <div class="padTools"><button id="padClear"></button><button id="padReset"></button><button id="padCenter">Centralizar</button></div>
      <div class="padTools"><button id="padAim"></button></div>
      <p>Com a mão visível, a câmera tem prioridade. Fora de vista, o jogo usa posição e rotação (6DoF), só rotação (3DoF) ou mão virtual. Desligue a troca para usar só a posição da câmera.</p>
      <p>Nos painéis, mire com o controle rastreado ou com a cabeça. Solte o gatilho para escolher. Segure e arraste para rolar. A nova entrada substitui as anteriores da ação e sai da função antiga.</p>
      <div class="padTools"><button id="padHid">Autorizar Joy-Con</button><button id="padOff">Desligar sensor</button></div>
      <p id="padSensor"></p>`;
    $('Device').onclick=()=>{const list=choices();chosen=list[(list.indexOf(current())+1)%list.length].key;listening=null;confirmReset=false;remove=false;refresh()};
    $('Auto').onclick=()=>{auto=!auto;persist();pose.reset();refresh()};
    for(let j=0;j<groups.length;j++){
      $('Page'+j).onclick=()=>{page=j;listening=null;remove=false;confirmReset=false;refresh()};
      if(j<4)$('Bind'+j).onclick=()=>capture(j);
    }
    $('Clear').onclick=()=>{if(listening)listening=null;else remove=!remove;confirmReset=false;refresh()};
    $('Reset').onclick=()=>{
      if(confirmReset){
        const d=current();delete maps[d.key];identify(d);persist();note('Padrão restaurado.');
      }
      confirmReset=!confirmReset;remove=false;listening=null;refresh();
    };
    $('Aim').onclick=()=>{aimSensor=!aimSensor;persist();refresh()};
    $('Center').onclick=()=>{pose.reset();note('Mira centralizada.')};
    $('Hid').hidden=!navigator.hid;
    $('Hid').onclick=()=>joy.authorize();$('Off').onclick=()=>joy.stop();
    refresh();
  }
  const origin=[.14,-.12,-.23];
  const pointer={virtual:true,padPointer:true,ray:{o:origin,d:[0,0,-1]},joints:new Float32Array(3)};
  function pointing(modal,bar){
    if(!enabled.some(Boolean)||listening||muted||(!modal&&!bar))return null;
    pointer.pinch=modal?actions.click:actions.closed0||actions.closed1||actions.pinch1||actions.pinch0;
    const sensor=aimSensor&&(hands[1]?.level?hands[1]:hands[0]?.level?hands[0]:null);
    const dir=sensor?.ray.d;
    pointer.ray.d[0]=(dir?.[0]||0)+.46*(actions.aimX||0);
    pointer.ray.d[1]=(dir?.[1]||0)+.46*(actions.aimY||0);
    pointer.ray.d[2]=dir?dir[2]:-1;
    pointer.ray.o=sensor?sensor.ray.o:origin;
    pointer.joints[0]=pointer.ray.d[0];pointer.joints[1]=pointer.ray.d[1];
    return pointer;
  }
  window.GillaControls={tick,clear,move,pointing,get active(){return enabled.some(Boolean)},
    get hands(){return hands},get actions(){return actions},get auto(){return auto},get pads(){return pads}};
})();
