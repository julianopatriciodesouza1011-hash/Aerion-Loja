// A pose de cada controle é resolvida no mesmo espaço da câmera das mãos do Aerion.
(() => {
  'use strict';
  const A=window.AerionBridge;
  let head,invHead,mat,v,q,yaw,axis,forward;
  const sides=[{},{}], source=['—','—'], capability=['—','—'];
  const valid=(a,n)=>a?.length===n && typeof a.every==="function" && a.every(Number.isFinite);
  function setup(){
    const T=window.__AERthree;
    if(!T)return false;
    if(!head){
      head=new T.Quaternion(); invHead=head.clone(); mat=new T.Matrix4();
      q=head.clone();yaw=head.clone();v=new T.Vector3();axis=new T.Vector3(0,1,0);forward=v.clone();
      for(const s of sides){
        s.pos=v.clone();s.rot=q.clone();s.align=q.clone();
        s.virtual={virtual:true,conf:1,lost:false,joints:new Float32Array(63),
          ray:{o:new Float32Array(3),d:new Float32Array(3)}};
        s.mixed={};s.until=0;
      }
    }
    const b=A.frame.head.basis;
    mat.set(b[0],b[3],b[6],0,b[1],b[4],b[7],0,b[2],b[5],b[8],0,0,0,0,1);
    head.setFromRotationMatrix(mat).normalize();
    invHead.copy(head).invert();
    yaw.setFromAxisAngle(axis,Math.atan2(b[6],b[8]));
    return true;
  }
  function reset(){for(const s of sides){s.id=null;s.until=0;s.last=null}}
  A.on('recenter',reset);
  // Controle com pose absoluta no referencial do visor ou local à câmera.
  // O sensor inercial do Joy-Con fornece rotação relativa. A primeira amostra
  // alinhada à direção do olhar serve de zero, sem integrar posição por aceleração.
  function read(i,devices,now){
    const s=sides[i];
    let best=null,level=0;
    for(const d of devices){
      if(d.side!==i)continue;
      const p=d.pose;
      if(!p||p.lost||p.tracked===false||p.hasOrientation===false||
         !valid(p.orientation,4)||Math.abs(Math.hypot(...p.orientation)-1)>.2)continue;
      let six=p.hasPosition!==false&&!p.emulatedPosition&&valid(p.position,3);
      const space=p.space||'local';
      if(six){
        v.fromArray(p.position);
        if(space!=='camera')v.sub(forward.fromArray(A.frame.head.pos));
        if(v.length()>1.65||v.length()<.045)six=false;
      }
      if(level>=(six?6:3))continue;
      best=d;level=six?6:3;
      if(six)s.pos.copy(v);
    }
    capability[i]=level?level+'DoF':'—';
    if(!best)return 0;
    const p=best.pose;
    s.rot.fromArray(p.orientation).normalize();
    if(p.space==='relative'){
      if(s.id!==best.id||now-s.at>550)s.align.copy(yaw).multiply(q.copy(s.rot).invert());
      s.rot.premultiply(s.align);
    }
    s.id=best.id;s.at=now;
    if(p.space!=='camera'){
      s.rot.premultiply(invHead);
      if(level===6)s.pos.applyQuaternion(invHead);
    }
    if(level===3){
      // Cotovelo abaixo do ombro, antebraço dirigido pelo controle.
      s.pos.set(i ? .182 : -.182,-.24,-.075).applyQuaternion(yaw).applyQuaternion(invHead);
      s.pos.add(v.set(0,.04,-.39).applyQuaternion(s.rot));
    }
    return level;
  }
  function makeHand(i,level,x,y){
    const s=sides[i],h=s.virtual,j=h.joints,sign=i?1:-1;
    if(!level){
      s.pos.set(sign*.185+x*.26,-.175+y*.345,-.445);
      s.rot.setFromUnitVectors(v.set(0,0,-1),forward.set(.49*x,.49*y,-1).normalize());
    }
    h.level=level;h.side=i;
    s.pos.toArray(j);s.pos.toArray(h.ray.o);
    forward.set(0,0,-1).applyQuaternion(s.rot);
    // A interseção dos painéis parte do olho. Projete o raio do pulso até o painel.
    if(level===6)forward.multiplyScalar(.95).add(s.pos).normalize();
    forward.toArray(h.ray.d);
    for(let f=0;f<5;f++)for(let k=0;k<4;k++){
      const a=f?sign*(f-2.5)*.021:-sign*(.033+.009*k);
      v.set(a,f?0:-.014,-(f ? .091+.025*k : .042+.014*k)).applyQuaternion(s.rot).add(s.pos);
      v.toArray(j,(1+4*f+k)*3);
    }
    return h;
  }
  function frame(devices,actions,enabled,tracked,available,now){
    if(!setup())return tracked;
    const result=[];
    for(let i=0;i<2;i++){
      const s=sides[i],level=read(i,devices,now),raw=tracked[i];
      let h=raw;
      const good=raw&&!raw.lost&&(!raw.conf||raw.conf>=.28);
      const grip=actions['grip'+i]||0,pinch=!!actions['pinch'+i];
      if(good){
        source[i]='Câmera';s.until=now+85;
        if(available[i]&&!s.last)s.last={virtual:false,conf:1,lost:false,joints:new Float32Array(63),ray:{o:new Float32Array(3),d:new Float32Array(3)}};
        if(s.last){s.last.joints.set(raw.joints);s.last.ray.o.set(raw.ray.o);s.last.ray.d.set(raw.ray.d);
        s.last.pinch=raw.pinch;s.last.side=i;}
      }else if(enabled&&(level||available[i])){
        if(s.last&&now<s.until){
          h=s.last;
          source[i]='Câmera';
        }else{
          h=makeHand(i,level,actions.aimX,actions.aimY);
          source[i]=level?level+'DoF':'Virtual';
        }
      }else {source[i]='—';s.last=null}
      if(h&&!h.lost&&(h.virtual||grip||pinch)){
        const out=s.mixed;
        out.joints=h.joints;out.ray=h.ray;out.conf=h.conf;out.side=i;
        out.virtual=!!h.virtual;out.level=h.virtual?h.level:null;
        out.grip=grip;out.pinch=pinch||(!grip&&!!h.pinch);out.buttonPinch=pinch;
        h=out;
      }
      result.push(h);
    }
    return result;
  }
  window.GillaPose={frame,reset,source,capability};
})();
