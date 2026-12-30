// Joy-Con original (HAC-015/016). WebHID exige autorização do usuário.
// Relatório completo 0x30: 12 bytes de estado e três amostras de IMU.
(() => {
  'use strict';
  const hid=navigator.hid, active=new Map(),filters=[0x2006,0x2007].map(productId=>({vendorId:0x057e,productId}));
  let wanted=false,askUntil=0,status='';
  try{wanted=localStorage.getItem('gilla.joy.imu')==='1'}catch{}
  function store(){try{localStorage.setItem('gilla.joy.imu',wanted?'1':'0')}catch{}}
  function close(d){
    const s=active.get(d);if(!s)return;
    active.delete(d);d.removeEventListener('inputreport',s.report);
    if(s.opened&&d.opened)d.close().catch(()=>{});
  }
  function report(s,e){
    if(e.reportId!==0x30||e.data.byteLength<48||!window.__AERthree)return;
    const b=e.data,now=performance.now(),T=__AERthree;
    if(!s.rot){
      s.rot=new T.Quaternion();s.dq=s.rot.clone();s.g=new T.Vector3();
      s.bias=s.g.clone();s.acc=s.g.clone();s.up=new T.Vector3(0,1,0);s.err=s.g.clone();
    }
    const side=s.side,flip=side?-1:1,keys=b.getUint8(side?2:4),sys=b.getUint8(3);
    const bits=side?[2,3,0,1]:[13,12,15,14];
    s.buttons.fill(0);
    for(let k=0;k<4;k++)s.buttons[bits[k]]=(keys>>k)&1;
    s.buttons[4+side]=(keys>>6)&1;s.buttons[6+side]=keys>>7;
    s.buttons[8+side]=(sys>>side)&1;s.buttons[10+side]=(sys>>(side?2:3))&1;
    const o=side?8:5;
    s.axes[0]=Math.max(-1,Math.min(1,((b.getUint8(o)|((b.getUint8(o+1)&15)<<8))-2048)/1550));
    s.axes[1]=Math.max(-1,Math.min(1,(2048-((b.getUint8(o+1)>>4)|(b.getUint8(o+2)<<4)))/1550));
    // Eixos do sensor -> X droite, Y haut, -Z avant. Pas nominal de 5 ms.
    const scale=.070*Math.PI/180;
    let valid=false;
    for(let j=12;j<=36;j+=12){
      const val=k=>b.getInt16(j+k,true);
      const a=s.acc.set(-flip*val(2),flip*val(4),-val(0)).multiplyScalar(1/4096);
      const w=s.g.set(-flip*val(8),flip*val(10),-val(6)).multiplyScalar(scale);
      if(!a.lengthSq()&&!w.lengthSq())continue;
      valid=true;
      const stable=Math.abs(a.length()-1)<.09;
      if(stable&&w.length()<.09)s.bias.lerp(w,s.samples<90?.04:.001);
      w.sub(s.bias);
      if(stable){
        const expected=s.err.copy(s.up).applyQuaternion(s.dq.copy(s.rot).invert());
        w.addScaledVector(a.normalize().cross(expected),1.8);
      }
      const speed=w.length();
      if(speed>1e-6)s.rot.multiply(s.dq.setFromAxisAngle(w.normalize(),speed*.005)).normalize();
      s.samples++;
    }
    if(valid){s.rot.toArray(s.orientation);s.at=now}
    s.received=now;
  }
  async function connect(d){
    if(!wanted||active.has(d)||!filters.some(f=>d.vendorId===f.vendorId&&d.productId===f.productId))return;
    const side=Number(d.productId===0x2007);
    const s={side,buttons:Array(17).fill(0),axes:[0,0],orientation:[0,0,0,1],
      id:side?'Joy-Con (R) HID':'Joy-Con (L) HID',at:-Infinity,received:-Infinity,samples:0,opened:!d.opened};
    s.report=e=>report(s,e);active.set(d,s);
    try{
      if(!d.opened)await d.open();
      if(!active.has(d)){if(s.opened)await d.close();return}
      d.addEventListener('inputreport',s.report);
      let n=0;
      for(const [cmd,value] of [[0x03,0x30],[0x40,1]]){
        if(!active.has(d))return;
        const bytes=new Uint8Array(48);
        bytes.set([n++,0,1,64,64,0,1,64,64,cmd,value]);
        await d.sendReport(1,bytes);
        await new Promise(resolve=>setTimeout(resolve,90));
      }
      status='Mantenha o Joy-Con parado por um instante.';
    }catch{close(d);status='Sem acesso ao sensor. Use o modo gamepad.'}
  }
  async function request(){
    askUntil=0;
    try{
      const devices=await hid.requestDevice({filters});
      if(!devices.length){status='Autorização cancelada.';return}
      wanted=true;store();await Promise.all(devices.map(connect));
    }catch{status='Sem permissão para acessar o Joy-Con.'}
  }
  function authorize(){
    if(navigator.userActivation?.isActive)return request();
    askUntil=performance.now()+15000;
    status='Toque na tela ou aperte uma tecla em até 15 s para autorizar.';
  }
  // A pinça da ponte é sintética. Somente um gesto físico pode abrir o seletor.
  function confirm(e){
    if(!e.isTrusted||performance.now()>askUntil||!window.__gila?.ui.panelOpen||
       document.getElementById('menuPane-vr')?.hidden)return;
    e.preventDefault();e.stopImmediatePropagation();request();
  }
  function stop(){
    wanted=false;store();askUntil=0;for(const d of active.keys())close(d);
    status='Leitura do sensor desligada.';
  }
  if(hid){
    window.addEventListener('keydown',confirm,true);window.addEventListener('pointerup',confirm,true);
    hid.addEventListener('disconnect',e=>close(e.device));
    hid.addEventListener('connect',e=>connect(e.device));
    if(wanted)hid.getDevices().then(ds=>ds.forEach(connect)).catch(()=>{});
  }
  window.GillaJoy={
    authorize,stop,get enabled(){return wanted},get status(){
      if(askUntil&&performance.now()>askUntil){askUntil=0;status='Tempo esgotado. Tente novamente.'}
      if(askUntil)return status;
      if([...active.values()].some(s=>performance.now()-s.at<180))return 'Sensor ativo · aponte para a frente e centralize.';
      if(active.size)return 'Aguardando dados do sensor…';
      return status;
    },
    add(pads,now){
      for(const s of active.values()){
        if(now-s.received>190)continue;
        const paired=pads.some(p=>p.pair&&p.joy),solo=pads.find(p=>p.joy&&p.side===s.side);
        const pose=now-s.at<175?{orientation:s.orientation,space:'relative'}:null;
        if(solo){if(!solo.pose)solo.pose=pose;continue}
        pads.push({id:s.id,side:s.side,joy:true,hid:true,pose,
          buttons:paired?[]:s.buttons,axes:paired?[]:s.axes,sensorOnly:paired});
      }
    }
  };
})();
