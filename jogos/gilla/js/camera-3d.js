// Câmera de cena. O visor recebe uma cópia da captura limpa, nunca o contrário.
(() => {
 'use strict';
 window.criarCameraGilla=function(api){
  const T=window.__AERthree, A=window.AerionBridge, xr=window.__AER;
  const V=T.Vector3,Q=T.Quaternion, root=new T.Group(), material=new Map();
  const $=id=>document.getElementById(id), settings=api.settings;
  const W=1152,H=720,screen=document.createElement('canvas');
  screen.width=W;screen.height=H;
  const ctx=screen.getContext('2d',{alpha:false}),tex=new T.CanvasTexture(screen);
  tex.colorSpace='srgb';tex.generateMipmaps=false;tex.minFilter=1006;
  const unit=new T.BoxGeometry(), cache=new Map();
  function flat(color){
    if(!material.has(color))material.set(color,new T.MeshBasicMaterial({color,toneMapped:false,fog:false}));
    return material.get(color);
  }
  function mesh(geo,mat,x,y,z){
    const m=new T.Mesh(geo,mat);m.position.set(x,y,z);root.add(m);return m;
  }
  function box(x,y,z,w,h,d,c,top=0x46505d,side=0x202631){
    const m=mesh(unit,[side,side,top,0x080b11,c,side].map(flat),x,y,z);
    m.scale.set(w,h,d);return m;
  }
  function dial(x,y,z,r,d,c,side=0x242932,vertical=false){
    const key=r+'_'+d;
    if(!cache.has(key))cache.set(key,new T.CylinderGeometry(r,r,d,20));
    const m=mesh(cache.get(key),[flat(side),flat(c),flat(c)],x,y,z);
    if(!vertical)m.rotation.x=Math.PI/2;return m;
  }
  // As dimensões do corpo estão em metros. A face +Z é o lado da selfie.
  root.name='Gilla • câmera portátil';root.visible=false;api.scene.add(root);
  box(0,0,-.039,.539,.345,.076,0x121722,0x444954,0x252a34);
  box(0,0,-.011,.525,.331,.025,0x59606c,0x79808d);
  box(0,0,-.005,.519,.325,.018,0x080c12);
  for(const sign of [-1,1]){
    const x=sign*.28;
    box(x,0,-.039,.04,.324,.093,0x292e38,0x59616a,0x171c24);
    box(x+sign*.019,0,-.039,.02,.303,.085,0x151921);
    for(let j=-6;j<=6;j++)box(x,j*.02,-.002,.039,.011,.024,0x10151b,0x323945);
    for(const y of [-.145,.145]){
      dial(x,y,.008,.007,.004,0x8e959e);
      box(x,y,.011,.008,.0017,.001,0x20222c);
    }
    box(sign*.201,-.179,-.034,.088,.014,.055,0x11161c);
  }
  box(0,.18,-.035,.135,.022,.056,0x171b24);
  box(0,.189,-.035,.109,.008,.052,0x383d4b);
  dial(0,.181,-.002,.016,.014,0x050913,0x515b64);
  dial(0,.181,.006,.011,.005,0x18394d);
  dial(.003,.184,.009,.003,.001,0x97e5fe);
  dial(-.196,.178,-.038,.031,.012,0x171a24,0x090c12,true);
  const led=dial(-.196,.187,-.038,.024,.011,0xfe5746,0xb52a36,true);
  const lamp=box(.208,.166,.002,.044,.006,.005,0x51efba);
  box(.137,.177,-.044,.055,.012,.05,0x303744);
  for(let j=-2;j<=2;j++)box(.137+j*.009,.184,-.044,.004,.005,.049,0x707682);
  // Aro da lente externa, vidro e reflexos.
  for(const [r,z,c] of [[.121,-.084,0x181d27],[.111,-.099,0x485262],[.103,-.113,0x111621],
      [.087,-.126,0xe8a74b],[.083,-.138,0x080e16],[.069,-.148,0x172d3f],[.055,-.158,0x111728],
      [.036,-.166,0x263d61],[.029,-.172,0x090f1e]]){
    dial(0,0,z,r,.016,c,c);
  }
  dial(.026,.03,-.177,.013,.004,0x7dbbd6);
  dial(.009,.014,-.181,.005,.003,0xe4faff);
  for(let j=0;j<6;j++)box(-.2,.105-j*.012,-.08,.06,.005,.01,0x0d1016,0x090a0c,0x080b10);
  box(0,-.182,-.036,.132,.022,.08,0x3e4754);
  box(0,-.197,-.036,.08,.013,.053,0x13181f);
  const face=mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:tex,toneMapped:false,fog:false}),0,0,.005);
  face.scale.set(.512,.32,1);
  const panel={kind:'camera',mesh:face,pxW:W,pxH:H};
  let active=false,front=true,follow=false,drag=null,message='',until=0,redraw=true,lastDraw=0,over='';
  const up=new V(0,1,0),axis=new V(),aim=new V(),desired=new V(),rot=new Q(),turn=new Q().setFromAxisAngle(up,Math.PI);
  const origin=new V(),head=new Q(),delta=new V(),offset=new V(),normal=new V();
  const item=$('creatorMode'),opt=document.createElement('option');
  opt.value='object';opt.textContent='Câmera portátil';item.prepend(opt);
  function notify(text,ms=2700){message=text;until=performance.now()+ms;redraw=true}
  const video=document.createElement('video');
  video.playsInline=true;video.muted=true;video.preload='metadata';
  let lastClip=null,url='',playing=false;
  function endPlay(){video.pause();playing=false;redraw=true}
  video.onended=endPlay;
  function remember(blob){
    if(!blob?.size)return;
    endPlay();lastClip=blob;
    if(url)URL.revokeObjectURL(url);
    url=URL.createObjectURL(blob);video.src=url;
    $('creatorExport').hidden=false;
  }
  // Uma cópia local do último clipe ajuda em WebViews que bloqueiam downloads de blobs.
  function database(write){
    if(!window.indexedDB)return;
    const req=indexedDB.open('gilla-camera',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('video');
    req.onsuccess=()=>{
      const db=req.result,tx=db.transaction('video',write?'readwrite':'readonly'),store=tx.objectStore('video');
      if(write)store.put(write,'ultimo');
      else{const get=store.get('ultimo');get.onsuccess=()=>{if(!lastClip&&get.result)remember(get.result)}}
      tx.oncomplete=()=>db.close();
      tx.onabort=()=>{db.close();if(write)notify('Use Baixar em Ajustes')};
    };
  }
  function saved(blob){try{remember(blob);database(blob)}catch{notify('Confira o download em Ajustes')}}
  async function playback(){
    if(playing)return endPlay();
    if(api.recording||api.starting)return notify('Pare a gravação antes');
    if(!lastClip)return notify('Grave seu primeiro vídeo');
    playing=true;redraw=true;video.currentTime=0;
    try{await video.play()}catch{endPlay();notify('Abra o vídeo em Ajustes')}
  }
  const exportBtn=document.createElement('button');
  exportBtn.id='creatorExport';exportBtn.hidden=true;exportBtn.textContent='BAIXAR ÚLTIMO VÍDEO';
  exportBtn.onclick=()=>{if(lastClip&&!api.saving&&!api.recording)api.save(lastClip,lastClip.type.includes('mp4')?'mp4':'webm')};
  $('creatorStatus').after(exportBtn);
  const quality=document.createElement('option');
  quality.value='hd';quality.textContent='HD · 1280 × 720 · até 24 fps';
  $('creatorQuality').append(quality);
  try{database(null)}catch{}
  function getHead(){
    api.eye.getWorldPosition(origin);api.eye.getWorldQuaternion(head);
    if(xr.on&&xr.debug.tmp.lean)origin.add(xr.debug.tmp.lean);
  }
  function ahead(){
    getHead();
    axis.set(0,0,-1).applyQuaternion(head);
    axis.y=Math.max(-.54,Math.min(.54,axis.y));axis.normalize();
    desired.copy(origin).addScaledVector(axis,.94);desired.y-=.042;
    normal.copy(origin).sub(desired).normalize();

    // Mantenha o horizonte quando a pessoa inclinar a cabeça.
    const yaw=Math.atan2(normal.x,normal.z),pitch=-Math.asin(normal.y);
    rot.setFromAxisAngle(up,yaw).multiply(tmpQ.setFromAxisAngle(axis.set(1,0,0),pitch));
  }
  const tmpQ=new Q();
  function show(){
    if(!window.__gila?.getState().started)return;
    const first=!active;
    window.__gila.ui.close();api.close();
    active=true;drag=null;follow=false;root.visible=true;
    if(first)front=true;
    ahead();root.position.copy(desired);root.quaternion.copy(rot);root.updateMatrixWorld(true);
    settings.mode='object';api.setMonitor(false);api.sync();
    $('creatorMonitorDock').hidden=true;
    redraw=true;api.render(performance.now(),true);
  }
  function hide(){
    if(api.recording||api.starting)return notify('Pare o vídeo para guardar');
    active=false;root.visible=false;drag=null;endPlay();api.setMonitor(false);
    if(settings.mode==='object'){settings.mode='selfie';api.sync()}
    $('creatorMonitorDock').hidden=true;
  }
  function detach(){
    active=false;root.visible=false;drag=null;endPlay();
  }
  function shot(cam){
    cam.position.copy(root.position).add(axis.set(0,0,front ? .009 : -.18).applyQuaternion(root.quaternion));
    cam.quaternion.copy(root.quaternion);
    if(front)cam.quaternion.multiply(turn);
    cam.updateMatrixWorld(true);
  }
  function move(now){
    const hideStop=!api.recording;
    if(stop.hidden!==hideStop)stop.hidden=hideStop;
    if(!active)return;
    if(!A.live||A.frame.systemUi||api.opened||window.__gila?.ui.locked){drag=null;root.visible=false;return}
    root.visible=true;
    if(follow&&!drag){
      ahead();const dt=Math.max(.001,Math.min(.08,(now-lastMove)/1000));
      const a=1-Math.exp(-dt*(25-settings.smoothing*.2));
      root.position.lerp(desired,a);root.quaternion.slerp(rot,a);
    }
    lastMove=now;
    root.updateMatrixWorld(true);
  }
  let lastMove=0;
  function canPoint(pos){
    return active&&root.visible&&root.position.distanceToSquared(pos)<9&&
      normal.set(0,0,1).applyQuaternion(root.quaternion).dot(delta.copy(pos).sub(root.position))>.04;
  }
  const regions=[
    ['fixed',14,12,239,90],['follow',262,12,241,90],['settings',512,12,316,90],['hide',837,12,301,90],
    ['move',14,116,800,450],['flip',832,212,306,110],['photo',832,335,306,100],['play',832,448,306,118],
    ['minus',14,588,125,116],['plus',357,588,125,116],['record',500,588,638,116]
  ];
  function hit(c){
    const r=regions.find(([,x,y,w,h])=>c.x>=x&&c.x<x+w&&c.y>=y&&c.y<y+h);
    return r?r[0]:'';
  }
  function press(i,c,pos,dir){
    if(drag)return;
    const key=hit(c);if(!key)return;
    drag={key,i,distance:root.position.distanceTo(pos)};
    if(key==='move'){
      follow=false;offset.copy(root.position).sub(pos).addScaledVector(dir,-drag.distance);
      drag.hand=xr.inputHand(i<2?i:1)?.joints[2];
    }
    redraw=true;
  }
  function hold(i,pos,dir){
    if(drag?.i!==i||drag.key!=='move')return;
    const j=xr.inputHand(i<2?i:1)?.joints;
    const depth=i!==2&&j&&Number.isFinite(drag.hand)?(drag.hand-j[2])*1.6:0;
    const dist=Math.max(.48,Math.min(2.1,drag.distance+depth));
    desired.copy(pos).addScaledVector(dir,dist).add(offset);
    root.position.lerp(desired,.36);
    root.lookAt(pos);root.updateMatrixWorld(true);
  }
  function release(i,cancel,c){
    if(drag?.i!==i)return;
    const key=drag.key;drag=null;redraw=true;
    if(cancel||key==='move'||!c||key!==hit(c))return;
    action(key);
  }
  function action(key){
    if(key==='show')return show();
    if(!active)return;
    if(key==='hide')return hide();
    if(key==='settings'){endPlay();api.open();return}
    if(key==='record'){
      endPlay();
      if(api.recording)api.stop();
      else if(!api.starting&&!api.saving)api.record();
    }else if(key==='play')playback();
    else if(key==='photo'){
      if(api.saving||api.starting)return;
      endPlay();$('creatorPhoto').click();
    }else if(key==='flip'){endPlay();front=!front;api.render(performance.now(),true)}
    else if(key==='fixed'||key==='follow')follow=key==='follow';
    else if(key==='plus'||key==='minus'){
      endPlay();
      settings.fov=Math.max(50,Math.min(100,settings.fov+(key==='plus'?-5:5)));
      $('creatorFov').value=settings.fov;
    }
    A.haptic(false);redraw=true;
  }
  const ink='#131920',light='#eff0ea',amber='#ffb43f',mint='#74f0c8',red='#ff4a42';
  function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h)}
  function circle(x,y,r,color){ctx.fillStyle=color;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill()}
  function label(txt,x,y,px,color,align='center',max=W){
    ctx.fillStyle=color;ctx.textAlign=align;ctx.textBaseline='middle';
    ctx.font='800 '+px+'px Arial, sans-serif';ctx.fillText(txt,x,y,max);
  }
  function key(id,txt,color=light,px=36,icon=''){
    const [,x,y,w,h]=regions.find(r=>r[0]===id),pressed=drag?.key===id;
    const fill=pressed?mint:over===id?'#ffdb88':color;
    rect(x,y,w,h,'#555e68');rect(x,y+(pressed?6:0),w,h-(pressed?6:7),fill);
    const cy=y+h/2+(pressed?3:-3);
    const text=fill===red?'#fff':ink;
    if(icon==='dot')circle(x+w*.22,cy,19,red);
    if(icon==='stop')rect(x+w*.112-16,cy-16,32,32,'white');
    if(icon==='play'){
      ctx.fillStyle=ink;ctx.beginPath();ctx.moveTo(x+39,cy-20);ctx.lineTo(x+39,cy+20);ctx.lineTo(x+69,cy);ctx.fill();
    }
    if(icon==='flip'){
      ctx.strokeStyle=ink;ctx.lineWidth=6;
      for(let j=0;j<2;j++){
        ctx.save();ctx.translate(x+57,cy);ctx.rotate(j*Math.PI);
        ctx.beginPath();ctx.arc(0,0,21,.2,2.75);ctx.stroke();ctx.fillStyle=ink;
        ctx.beginPath();ctx.moveTo(-30,14);ctx.lineTo(-21,-2);ctx.lineTo(-10,14);ctx.fill();ctx.restore();
      }
    }
    if(icon==='photo'){
      rect(x+34,cy-15,48,32,ink);rect(x+44,cy-21,23,9,ink);
      circle(x+58,cy,11,fill);circle(x+58,cy,7,ink);
    }
    label(txt,x+w/2+(icon?icon==='stop'?26:icon==='dot'?34:36:0),cy+1,px,text,'center',w-(icon?110:20));
  }
  function display(now,updated){
    if(!active||!root.visible)return;
    if(!redraw&&!updated&&now-lastDraw<(playing?50:200))return;
    lastDraw=now;redraw=false;
    rect(0,0,W,H,'#0c1017');
    key('fixed','FIXAR',!follow?amber:light);
    key('follow','SEGUIR',follow?amber:light);
    key('settings','AJUSTES');key('hide','GUARDAR');
    const src=playing&&video.readyState>=2?video:api.canvas;
    const w=src.videoWidth||src.width,h=src.videoHeight||src.height;
    const scale=Math.min(800/w,450/h);
    rect(14,116,800,450,'#050606');
    if(w&&h)ctx.drawImage(src,414-w*scale/2,341-h*scale/2,w*scale,h*scale);
    const rec=api.recording,t=rec?Math.floor((now-api.since)/1000):0;
    const time=String(Math.floor(t/60)).padStart(2,'0')+':'+String(t%60).padStart(2,'0');
    rect(30,132,rec?223:188,50,'rgba(7,10,14,.88)');
    circle(53,157,10,rec?red:mint);
    label(rec?'REC '+time:playing?'REPLAY':front?'FRONTAL':'TRASEIRA',74,159,26,'#fff','left',rec?168:135);
    if(drag?.key==='move'||over==='move'||now<until){
      rect(24,499,780,56,'rgba(5,9,13,.89)');
      label(now<until?message:drag?.key==='move'?'SOLTE PARA FIXAR':'SEGURE E ARRASTE PARA MOVER',414,528,28,'#fff','center',748);
    }
    rect(832,116,306,82,'#252c37');
    label('GILLA',852,158,38,light,'left');
    label('CAM',1118,158,35,amber,'right');
    key('flip','VIRAR',light,38,'flip');
    key('photo','FOTO',light,36,'photo');
    key('play',playing?'VOLTAR':'REVER',lastClip?mint:'#aab2bb',34,'play');
    key('minus','−',light,56);key('plus','+',light,56);
    rect(149,588,198,116,'#252c37');
    label(settings.fov+'°',248,641,48,'#fff');
    key('record',rec?'PARAR E SALVAR':api.saving?'SALVANDO…':api.starting?'INICIANDO…':'GRAVAR',rec?red:light,rec?43:52,rec?'stop':'dot');
    lamp.material[4]=flat(rec?0xff382e:0x51efba);
    led.position.y=rec ? .183 : .187;
    tex.needsUpdate=true;
  }
  const summon=document.createElement('button');
  summon.id='gillaCam';summon.type='button';summon.className='menuRow';
  summon.innerHTML='<span><strong>Puxar câmera</strong><small>Frontal ou traseira · segure a prévia para mover</small></span><span aria-hidden="true">›</span>';
  summon.onclick=show;
  const stop=document.createElement('button');
  stop.id='stopPortable';stop.type='button';stop.className='menuRow';stop.hidden=true;
  stop.textContent='Parar e salvar vídeo';stop.onclick=()=>{if(api.recording)api.stop()};
  $('menuPane-play').prepend(summon,stop);
  const portable=document.createElement('button');portable.textContent='PUXAR CÂMERA';portable.onclick=show;
  $('creatorRecordPlay').before(portable);
  const help=document.createElement('p');
  help.textContent='Câmera portátil · arraste a imagem para mover. Use VIRAR para trocar a lente, FIXAR para deixar a câmera na cena e SEGUIR para acompanhar seu personagem. REVER mostra o último vídeo sem som.';
  $('creatorStatus').after(help);
  function state(){
    return {active,front,follow,playing,hasClip:!!lastClip,position:root.position.toArray(),quaternion:root.quaternion.toArray()};
  }
  return {show,hide,detach,move,action,shot,display,notify,saved,press,hold,release,canPoint,panel,root,state,
    get active(){return active},get playing(){return playing},get dragging(){return !!drag},
    hover(c){const k=c?hit(c):'';if(k!==over){over=k;redraw=true}}};
 };
})();
