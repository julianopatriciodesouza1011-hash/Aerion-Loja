// Interação direta no mundo. Os pontos chegam no espaço da câmera, em metros.
// O jogo faz IK e colisões, e esta camada lê os ossos resolvidos para contato.
(() => {
  'use strict';
  const xr=window.__AER, A=window.AerionBridge;
  const names=['L','R'];
  const fingers=['thumb','index','pinkie'];
  const hands=[0,1].map(i=>({
    i, armed:false, closed:false, since:0, last:-1e9, edge:-1e9,
    cooldown:0, valid:false, openSince:0, used:false, swipe:0
  }));
  let g,V,ray,tmp,tmp2,axis,local,holding=null,pull=null,blocked=false;
  let crossAt=0,latched=false,lastRig=null,bones=[],swimUntil=0,swimDirection=0;
  function ready(){
    if(g)return true;
    g=window.__gila;
    if(!g)return false;
    V=window.__AERthree.Vector3;ray=new __AERthree.Ray();
    tmp=new V();tmp2=new V();axis=new V();local=new V();
    for(const h of hands){
      h.point=new V();h.speed=new V();h.previous=new V();h.lastPalm=new V();h.tip=new V();
    }
    return true;
  }
  const tick=()=>performance.now();
  function clear(h){
    h.fromButton=false;h.armed=false;h.closed=false;h.since=h.openSince=0;h.valid=false;h.used=false;
    h.edge=-1e9;h.last=-1e9;h.swipe=0;h.speed?.set(0,0,0);
  }
  function sample(i,p,tracked,device){
    if(!ready())return;
    const h=hands[i],now=tick();
    h.valid=!!(p&&tracked&&device&&!device.lost&&(!device.conf||device.conf>=.28)&&!blocked);
    if(!h.valid){if(now-h.last>210)clear(h);return}
    const dt=(now-h.last)/1000;
    if(dt>.21)clear(h);
    h.valid=true;
    const c=p.curls;
    // Índice e polegar sozinhos são uma pinça, não um punho.
    const strength=(Math.min(c.middle,1.4)+Math.min(c.ring,1.4)+Math.min(c.pinkie,1.4))/3;
    h.strength=strength;
    if(device.grip || h.fromButton){
      const down=!!GillaControls.actions['closed'+i];
      if(down&&!h.closed){h.edge=now;h.used=false}
      h.closed=down;h.fromButton=!!device.grip;h.armed=!down;h.since=h.openSince=0;
      if(!down)h.used=false;
    }else if(strength<.48){
      h.since=0;
      if(!h.openSince)h.openSince=now;
      if(now-h.openSince>=45){
        if(h.closed)h.cooldown=now+135;
        h.closed=false;h.armed=true;h.used=false;
      }
    } else if(strength>.93){
      h.openSince=0;
      if(!h.since)h.since=now;
      if(h.armed && !h.closed && now-h.since>=48 && now>=h.cooldown){
        h.closed=true;h.armed=false;h.edge=now;h.used=false;
      }
    } else h.since=h.openSince=0;
    if(h.virtual!==!!device.virtual){h.last=-1e9;h.virtual=!!device.virtual;h.previous.fromArray(device.joints)}
    local.fromArray(device.joints);
    if(dt>.002 && dt<.10 && h.previous.distanceToSquared(local)<.0225){
      tmp.copy(local).sub(h.previous).multiplyScalar(1/dt).applyQuaternion(g.camera.quaternion);
      h.speed.lerp(tmp,1-Math.exp(-21*dt));
    }else h.speed.set(0,0,0);
    h.previous.copy(local);h.last=now;
  }
  function fresh(i){const h=hands[i];return h.valid&&h.closed&&!h.used&&tick()-h.edge<350}
  function consume(i){hands[i].used=true;A.haptic(false)}
  function samplePoints(rig){
    if(lastRig!==rig){lastRig=rig;bones=names.map(s=>rig?.root.getObjectByName('hand_'+s))}
    for(const h of hands){
      if(!h.valid)continue;
      const arm=g.arms[h.i],bone=bones[h.i]||arm.hand;
      bone.getWorldPosition(h.point);
      const pose=arm.trackedPose;
      if(!pose){h.valid=false;continue}
      h.tip.set(0,.105,0).applyQuaternion(pose.orientation).add(h.point);
    }
  }
  function clearPath(a,b,world){
    if(!world?.bvh)return true;
    ray.origin.copy(a);ray.direction.subVectors(b,a);
    const len=ray.direction.length();
    if(len<.06)return true;
    ray.direction.divideScalar(len);
    if(world.bvh.raycastFirst(ray,2,.02,len-.035))return false;
    if(world.doors)for(const d of world.doors){
      if(d.box&&!d.debris&&ray.intersectBox(d.box,tmp2)&&tmp2.distanceTo(a)<len-.035)return false;
    }
    return true;
  }
  function nearest(h,map,parts,skip,limit=.30){
    let best=null;
    for(const part of parts){
      if(skip?.(part))continue;
      const bone=map[part.bone];if(!bone)continue;
      bone.getWorldPosition(tmp);
      if(part.id==='head')tmp.y+=.04;
      else if(map[part.end]){
        map[part.end].getWorldPosition(tmp2);
        axis.subVectors(tmp2,tmp);
        const t=Math.min(1,Math.max(0,local.subVectors(h.point,tmp).dot(axis)/Math.max(.0001,axis.lengthSq())));
        tmp.addScaledVector(axis,t);
      }
      const d=Math.min(h.point.distanceTo(tmp),h.tip.distanceTo(tmp))-part.radius;
      if(d<limit){best=part;limit=d}
    }
    return best?{...best,distance:limit}:null;
  }
  function cancelPull(){
    if(!pull)return;
    if(pull.kind==='net')g.network.send({t:'bodyAction',op:'cancel'});
    if(pull.kind==='npc')g.sandbox.cancelPull();
    pull=null;
  }
  function release(throwing=false){
    cancelPull();
    if(!holding)return;
    const old=holding;holding=null;
    if(old.online){
      if(g.network.connected)g.network.send({t:'action',action:throwing?'throw':'release',target:old.id});
    }else g.modes.action(throwing?'throw':'release');
    A.haptic(false);
  }
  function reset(){
    if(g){release();if(g.sandbox.active&&hands.some(h=>g.sandbox.gripHand(h.i)))g.sandbox.release()}
    for(const h of hands)clear(h);
    crossAt=0;swimUntil=0;
  }
  function anchor(){
    if(!holding)return null;
    const h=hands[holding.i];
    return h.point.clone().add(holding.delta);
  }
  function trackPull(kind,base,map,parts,skip){
    const off=hands[1-base],primary=hands[base];
    if(!off.closed || !primary.closed){cancelPull();return}
    if(!off.valid||!primary.valid)return;
    if(!pull && fresh(off.i)){
      const part=nearest(off,map,parts,skip,.145);
      if(!part)return;
      if(kind==='npc'&&!g.sandbox.beginPull(part))return;
      if(kind==='net')g.network.send({t:'bodyAction',op:'start',part:part.id});
      pull={kind,part:part.id,start:off.point.clone().sub(primary.point),at:tick(),sent:0};
      consume(off.i);
    }
    if(!pull)return;
    const now=tick();
    const delta=tmp.subVectors(off.point,primary.point).sub(pull.start);
    const distance=delta.length();
    delta.applyQuaternion(__AER.debug.tmp.q2.copy(g.camera.quaternion).invert());
    const x=Math.max(-1.7,Math.min(1.7,(delta.x+(off.i?1:-1)*Math.abs(delta.z))/.155));
    const y=Math.max(-1.7,Math.min(1.7,-delta.y/.155));
    if(kind==='net'&&now-pull.sent>62){
      pull.sent=now;g.network.send({t:'bodyAction',op:'move',part:pull.part,x,y});
    }else if(kind==='npc')g.sandbox.movePull(x,y);
    else if(kind==='bot'&&distance>.16&&now-pull.at>160){g.modes.action('tear');cancelPull()}
  }
  function monster(now,parts,rig){
    const net=g.network, online=net.connected;
    if(!g.modes.playerMonster||!rig){release();return}
    if(holding){
      const h=hands[holding.i];
      if(online!==holding.online){release();return}
      if(!h.closed){
        const forward=tmp.set(0,0,-1).applyQuaternion(g.camera.quaternion);
        release(h.valid && h.speed.dot(forward)>1.12 && now-h.edge>220);return
      }
      if(online){
        const id=net.heldId;
        if(id===holding.id)holding.ack=true;
        if((id && id!==holding.id) || (!id && (holding.ack || now-holding.at>1400))){
          cancelPull();holding=null;return
        }
        const target=net.avatars.get(id);
        if(target)trackPull('net',holding.i,target.cosmetic.bones,parts);
      }else if(g.modes.heldActor){
        trackPull('bot',holding.i,g.modes.heldActor.vrBones||{},parts);
      }else holding=null;
      return;
    }
    for(const h of hands){
      if(!fresh(h.i)||!bones[h.i]||(g.modes.selectedMonster==='crush'&&h.i===1)||
        (g.modes.selectedMonster==='rot'&&rig.getBlades?.()[h.i]))continue;
      const world=g.modes.debug().world;
      let id=0,best=.19,root=null;
      const consider=(key,target,map)=>{
        if(!target||!map||target.position.distanceToSquared(g.pos)>4.84)return;
        if(!online&&!target.visible)return;
        const part=nearest(h,map,parts,null,best);if(!part)return;
        const chest=local.copy(target.position);chest.y+=.45;
        const origin=axis.copy(g.pos);origin.y+=.55;
        if(!clearPath(origin,chest,world))return;
        best=part.distance;
        id=key;root=target;
      };
      if(online){
        for(const [key,item] of net.avatars)if(now-item.at<550&&item.pose?.region===g.modes.getState().region)
          consider(key,item.root,item.cosmetic.bones);
      }else for(const actor of g.modes.debug().actors)if(actor.alive&&!actor.monster){
        if(!actor.vrBones){
          actor.vrBones={};actor.root.traverse(b=>{if(b.isBone)actor.vrBones[b.name]=b})
        }
        consider(actor.id,actor.root,actor.vrBones);
      }
      if(!id)continue;
      const delta=root.position.clone().sub(h.point);
      if(online)delta.y-=net.avatars.get(id).pose.bo||0;
      delta.clampLength(0,1.14);
      if(online)net.send({t:'action',action:'grab',target:id,hand:h.i,point:h.point.toArray()});
      else if(!g.modes.takeActor(id))continue;
      holding={online,id,i:h.i,at:now,delta,ack:false};consume(h.i);return;
    }
  }
  function update(parts){
    if(!ready())return;
    const now=tick(), s=g.sandbox;
    blocked=!xr.on||!A.live||document.hidden||A.frame.systemUi||xr.debug.ui.blocksHands()||
      g.account.locked||g.ui.locked||g.computerPanel.locked||g.modes.freeze||g.network.held||
      g.ragdoll.active||s.locked||g.cave.locked||g.roam.caught;
    if(blocked){reset();return}
    const rig=s.active?(s.monster?s.debug().rig:null):g.modes.getMonsterRig();
    samplePoints(rig);
    const role=s.active?s.getState().character:g.modes.selectedMonster;
    if(!s.active){if(holding||rig)monster(now,parts,rig)}
    else {
      if(holding)release();
      const obj=s.debug().held;
      if(obj){
        if(!hands[obj.hand].closed){cancelPull();s.release()}
        else trackPull('npc',obj.hand,obj.npc.bones,parts,part=>!obj.npc.parts.has(part.id));
      }else cancelPull();
    }
    const right=hands[1];
    if(rig && role==='crush'&&right.valid&&now>right.swipe){
      if(right.speed.y<-.76 && right.closed){
        if(s.active)s.strike();else g.modes.action('smash');
        right.swipe=now+900;A.haptic(false)
      }
    }
    if(g.cave.inWater)for(const h of hands){
      if(h.valid&&!h.closed&&Math.abs(h.speed.y)>.25){
        swimDirection=h.speed.y<0?1:-1;swimUntil=now+220
      }
    }
    if(!holding&&!pull&&rig&&role==='rot'){
      for(const h of hands)if(h.valid&&h.closed&&!h.used&&now-h.edge>480&&h.previous.y>-.13){
        g.rotControls.flip(h.i);consume(h.i);
      }
    }
    const canChange=s.active ? role==="rot" : g.modes.engine.area==="monster" &&
      g.modes.engine.monster.phase===1 && g.modes.engine.monster.monster===1 &&
      (role==="rot"||g.modes.engine.monster.disguised);
    if(canChange&&!holding&&hands.every(h=>h.valid&&!h.closed&&!g.arms[h.i].trackedPose?.pinch)
      &&hands[0].previous.x-hands[1].previous.x>.044
      &&hands[0].previous.distanceToSquared(hands[1].previous)<.065){
      if(!crossAt)crossAt=now;
      if(!latched&&now-crossAt>360){
        if(s.active)s.toggleDisguise();else g.modes.action(role==="rot"?"toggleDisguise":"reveal");
        latched=true;A.haptic(false);
      }
    }else {
      crossAt=0;
      if(hands[0].previous.x<hands[1].previous.x-.08)latched=false;
    }
  }
  function prop(list,current,allowed,world){
    if(!ready())return null;
    if(current){
      const h=hands[current.vrSide];
      if(!h||blocked||!allowed||!h.closed){
        current.velocity.copy(h?.speed||tmp.set(0,0,0)).multiplyScalar(2.2).clampLength(0,5.6);
        current.vrSide=null;return null;
      }
      if(h.valid){
        tmp.copy(h.tip);world.collideHand(tmp,Math.min(.18,current.radius));
        if(clearPath(current.obj.position,tmp,world))current.obj.position.copy(tmp);
        current.obj.quaternion.copy(g.arms[h.i].trackedPose.orientation).multiply(current.gripQ);
      }
      return current;
    }
    if(!allowed||blocked||g.sandbox.debug().held)return null;
    for(const h of hands)if(fresh(h.i)){
      let nearest=null,best=.125;
      for(const item of list){
        const d=item.obj.position.distanceTo(h.tip)-Math.min(item.radius,.48);
        if(d<best&&clearPath(h.point,item.obj.position,world)){best=d;nearest=item}
      }
      if(nearest){
        nearest.vrSide=h.i;nearest.velocity.set(0,0,0);
        nearest.gripQ=g.arms[h.i].trackedPose.orientation.clone().invert().multiply(nearest.obj.quaternion);
        consume(h.i);return nearest;
      }
    }
    return null;
  }
  // Bases dos dedos no espaço de repouso de cada rig. A origem do pulso
  // continua a ser definida pela cinemática inversa do personagem.
  function bind(rig){
    if(rig.vrArms)return;
    const {Vector3:Vec,Matrix4,Quaternion:Q}=window.__AERthree;
    rig.root.updateWorldMatrix(true,true);
    rig.vrArms=names.map((side,i)=>{
      const get=n=>rig.root.getObjectByName(n+'_'+side);
      const hand=get('hand'),lower=get('lowerarm'),a=get('index1'),b=get('pinkie1');
      if(!hand||!lower||!a||!b)return null;
      const inHand=bone=>hand.worldToLocal(bone.getWorldPosition(new Vec()));
      const ia=inHand(a),ib=inHand(b);
      const y=ia.clone().add(ib).normalize(),x=ib.clone().sub(ia).multiplyScalar(i?-1:1);
      const z=x.clone().cross(y);
      if(z.lengthSq()<1e-9)return null;
      z.normalize();x.crossVectors(y,z).normalize();
      const offset=new Q().setFromRotationMatrix(new Matrix4().makeBasis(x,y,z)).invert();
      const bends=[];
      const across=x.clone().applyQuaternion(hand.getWorldQuaternion(new Q()));
      for(const f of fingers)for(let j=1;j<=3;j++){
        const bone=get(f+j);if(!bone)continue;
        bends.push({bone,f,rest:bone.quaternion.clone(),q:new Q(),
          axis:across.clone().applyQuaternion(bone.getWorldQuaternion(new Q()).invert()).normalize()});
      }
      return {hand,lower,handRest:hand.quaternion.clone(),bends,offset,q:new Q()};
    });
  }
  function poseRig(rig,arms,role){
    if(!xr.on||!rig.vrArms||role==='pickaxe')return;
    for(let i=0;i<2;i++){
      const a=rig.vrArms[i],p=arms[i].trackedPose;
      if(!a||!p||(role==='crush'&&i===1))continue;
      for(const b of a.bends)b.bone.quaternion.copy(b.rest).multiply(b.q.setFromAxisAngle(b.axis,p.curls[b.f]*(b.f==='thumb'?.55:.84)));
      xr.orientArm(a,a.q.copy(p.orientation).multiply(a.offset));
    }
  }
  xr.gestures={bind,poseRig,sample,update,reset,hands,fresh,consume,anchor,prop,
    get holding(){return holding},get pull(){return pull},
    get swim(){return tick()<swimUntil?swimDirection:0},
    busy(i){return hands[i].closed||holding?.i===i},
    // Limitar apenas o componente da velocidade em direção ao outro corpo.
    // Não aplicar correção brusca da posição do visor quando chega um pacote.
    separate(pos,velocity,dt){
      if(!g||g.network.held||dt<=0||velocity.x**2+velocity.z**2<1e-6)return;
      const now=tick();
      for(const [id,other] of g.network.avatars){
        if(!other.pose||now-other.at>480||id===g.network.heldId||
           !(other.root.visible||other.grinner?.root.visible))continue;
        const dx=other.target.x-pos.x,dz=other.target.z-pos.z;
        const dist2=dx*dx+dz*dz;
        if(dist2<1e-7||dist2>1.44||Math.abs(other.target.y-pos.y)>.76)continue;
        const radius=other.grinner?.root.visible||g.modes.playerMonster? .52:.38;
        const d=Math.sqrt(dist2),along=(velocity.x*dx+velocity.z*dz)/d;
        const max=Math.max(0,(d-radius)/dt);
        if(along>max){velocity.x-=(along-max)*dx/d;velocity.z-=(along-max)*dz/d}
      }
    },
    canPush(i,velocity){
      const h=hands[i];
      if(h.virtual||!h.valid||h.closed||holding||h.speed.lengthSq()<.009||h.speed.dot(velocity)>=0)return false;
      velocity.clampLength(0,h.speed.length()*2.15);
      return true;
    },
    remote(avatar,pose,dt){
      if(!pose.fc)return;
      if(!avatar.bends){
        avatar.bends=[];
        const map=avatar.cosmetic.bones;
        for(let i=0;i<6;i++)for(let j=1;j<=3;j++){
          const bone=map[fingers[i%3]+j+'_'+names[i<3?0:1]];
          if(bone)avatar.bends.push({bone,i,rest:bone.quaternion.clone(),q:bone.quaternion.clone(),a:new V(1,0,0)});
        }
      }
      for(const b of avatar.bends){
        b.q.setFromAxisAngle(b.a,Math.max(0,pose.fc[b.i]*.01)).premultiply(b.rest);
        b.bone.quaternion.slerp(b.q,1-Math.exp(-dt*25));
      }
    },
    fingers(){
      if(!g)return;
      const result=[];
      for(const a of g.arms){
        const c=a.trackedPose?.curls;
        for(const f of fingers)result.push(Math.round((c?c[f]:a.curl||0)*100));
      }
      return result;
    }
  };
  window.addEventListener('blur',reset);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)reset()});
})();
