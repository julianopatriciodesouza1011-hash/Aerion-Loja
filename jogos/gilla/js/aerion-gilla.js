/*
 * aerion-gilla.js — o Gilla dentro do visor do Aerion XR.
 *
 * Carregado ANTES do jogo (gilla.js). Precisa de aerion-bridge.js. Jogabilidade em VR pelo launcher.
 *
 * O que muda dentro do Aerion:
 *  - visor: a cena é desenhada nos olhos que o launcher indica, com as matrizes dele (ou, no launcher 4.21.3, com as
 *    constantes do LensLayout — modo de compatibilidade). Um só estado de simulação para os dois olhos.
 *  - cabeça: a orientação (e o 6DoF, como inclinação limitada) vem do launcher; sem giroscópio próprio.
 *  - mãos: os 21 pontos do launcher, já em 3D, viram os alvos das mãos do Gilla no pipeline do próprio jogo (IK, colisão,
 *    contato com chão e paredes, empurrão). Sem câmera, MediaPipe, worker ou DeviceOrientation do jogo.
 *  - interface: cada painel DOM do jogo (nome, salas, cores, menu, voz, cosméticos...) aparece como um painel no espaço,
 *    desenhado a partir do próprio DOM. A pinça clica, arrasta sliders e rola. O teclado fica no espaço e aceita pinças.
 *    Botões soltos do HUD viram uma barra de ações à frente do corpo. Objetos do cenário: pinça com o raio da mão.
 *  - voz: modo, gesto do dedão no mindinho e silêncio vêm do launcher; o efeito de voz do jogo (Gilla agudo, monstro
 *    grave) continua o dele.
 *
 * O jogo chama este módulo em 4 pontos (patches em gilla.js): window.__AERthree (classes do three.js do próprio bundle),
 * window.__AERtap (o toque no cenário), __AER.head / __AER.hand (loop principal) e __AER.render (callback de desenho).
 */
(function () {
  'use strict';
  var A = window.AerionBridge, controls=window.GillaControls;
  if (!A) { window.__AER = { on: false }; return; }

  // Valores de ajuste. Nenhum foi calibrado num aparelho: são o ponto de partida.
  var TUNING = {
    armGain: 1.38,          // distância cabeça→mão no jogo / real (alcance do Gilla, que é baixo: olhos a ~0,9 m)
    armMax: 1.20,           // m, distância máxima cabeça→mão no jogo
    armLength: 1.14,        // alonga os dois segmentos sem ampliar a mão
    // A óptica pertence ao launcher, inclusive o centro de cada lente.
    leanMax: 0.35,          // m, quanto o 6DoF pode deslocar a cabeça em relação ao corpo
    maxPush: 4.0,           // m/s, teto do empurrão de uma mão (o modo VR antigo do jogo usava 2,8)
    jumpGuard: 0.32,        // m, salto de uma mão num quadro que é tratado como falha do rastreio
    settleMs: 110,          // ms antes de uma mão que reapareceu poder empurrar
    renderScaleMin: 0.78,   // fração mínima da resolução nativa quando o aparelho não acompanha
    anisotropy: 4,          // filtragem das texturas vistas de lado (chão, paredes); até o limite da GPU
    convergence: 1.6,       // m, distância em que os dois olhos se cruzam no perfil leve (um desenho só do mundo)
    runSpeed: 3.4,          // m/s, velocidade do assistente de corrida (abaixo do limite de 4,1 m/s que derruba o Gilla)
    runAccel: 12,           // m/s², quanto o assistente acelera por segundo
    runStroke: 0.39,        // m/s para baixo que conta como uma passada
    runHold: 0.32,          // s que a corrida dura depois da última passada
    forceRatio: null,       // testes: fixa a resolução (null = nativa do aparelho)
    panelRefPx: 760,        // px CSS do painel mais largo do jogo (menu, salas): ocupa `panelFill` da largura do olho
    panelFill: 0.8,
    panelDistance: 0.95,
    clickDriftRad: 0.07,
    clickMaxMs: 900
  };

  var VIRTUAL_WIDTH = 1280;

  // ---------------------------------------------------------------- perfil de desempenho
  // "leve" (padrão no Aerion): a edição leve do próprio autor (mediump, menos decorações/partículas/manchas, texturas até
  // 1024), estéreo nativo quando solicitado pelo launcher, distância de visão curta com neblina, resolução
  // adaptativa. "completo": estéreo de verdade (dois desenhos), visão longe, edição normal. Escolha no menu do jogo.
  var PROFILES = {
    leve: { mono: true, start: 1.0, max: 1.0, far: 29, fogNear: 13, aniso: 4, faces: true, ui: 2 },
    completo: { mono: false, start: 1.0, max: 1.0, far: 0, fogNear: 0, aniso: 4, faces: false, ui: 1 }
  };
  var fixedResolution = false;
  try { fixedResolution = localStorage.getItem('gilla.aerion.native') === '1'; } catch {}
  var profileName = 'leve';
  try { if (localStorage.getItem('gilla.aerion.graphics') === 'completo') profileName = 'completo'; } catch (e) { }
  var PROFILE = PROFILES[profileName];
  if (A.uaVersion > 0 && profileName === 'leve') { window.__AERlite = true; window.__AERtexMax = 1024; }
  var runLevelSaved = 1.5;
  try { var rs = localStorage.getItem('gilla.aerion.run'); if (rs !== null && [0,1,1.5].indexOf(+rs)>=0) runLevelSaved = +rs; } catch (e) { }
  /** A imagem tem pixels transparentes? (amostra de 64×64; JPEG nunca tem) Usado para não reduzir essas imagens por canvas. */
  window.__AERhasAlpha = function (img, url) {
    if (/\.jpe?g(\?|#|$)/i.test(url || '')) return false;
    try {
      var c = document.createElement('canvas'); c.width = 64; c.height = 64;
      var g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, 64, 64);
      var d = g.getImageData(0, 0, 64, 64).data;
      for (var i = 3; i < d.length; i += 4) if (d[i] < 250) return true;
      return false;
    } catch (e) { return true; }                      // na dúvida, não reduz
  };
  var AER = window.__AER = { on: false, tuning: TUNING, render: render, head: head, hand: hand, assist: assist, slowFaces: false, profile: profileName, debug: {} };
  var aerion = false;            // modo Aerion ativo (classe html.aerion, guardas, interface espacial)
  var now = function () { return performance.now(); };
  var T = function () { return window.__AERthree; };
  var G = function () { return window.__gila; };

  // ---------------------------------------------------------------- entrada no modo Aerion
  function enterAerion() {
    if (aerion) return;
    aerion = true;
    document.documentElement.classList.add('aerion');
    if (A.launcher === 1 || (A.uaVersion === 0 && A.launcher === 0)) document.documentElement.classList.add('aerion-compat');
    // launcher novo: tela virtual de 1280 px CSS de largura (o launcher liga useWideViewPort). Os painéis do jogo, feitos
    // para o celular deitado, cabem sem rolar e ficam do mesmo tamanho no espaço (o tamanho em metros sai dos px CSS).
    if (A.uaVersion >= 2 || A.launcher>=2) {
      var vp = document.querySelector('meta[name=viewport]');
      if (vp) vp.setAttribute('content', 'width=' + VIRTUAL_WIDTH + ',user-scalable=no,viewport-fit=cover');
    }
    guard();
  }

  /** Nada de câmera, detector de mãos, giroscópio ou teclado do sistema do próprio jogo dentro do Aerion. */
  function guard() {
    var md = navigator.mediaDevices;
    if (md && md.getUserMedia && !md.__aerion) {
      var gum = md.getUserMedia.bind(md);
      md.getUserMedia = function (c) {
        if (c && c.video) return Promise.reject(new DOMException('A câmera e as mãos são do launcher Aerion.', 'NotAllowedError'));
        return gum(c);
      };
      md.__aerion = true;
    }
    var W = window.Worker;
    if (W && !W.__aerion) {
      var Wrapped = function (url, o) {
        if (/hand-worker/.test(String(url))) throw new Error('Rastreamento de mãos do jogo desativado: o Aerion fornece as mãos.');
        return new W(url, o);
      };
      Wrapped.prototype = W.prototype; Wrapped.__aerion = true;
      window.Worker = Wrapped;
    }
  }

  // o launcher novo se anuncia no user agent: tudo já começa no modo certo
  A.lightPacket = true;                 // o Gilla usa só os pontos em 3D, o raio e a pinça
  if (A.uaVersion > 0) enterAerion();
  var addEL = window.addEventListener;
  window.addEventListener = function (type, fn, o) {
    // o jogo registra 'deviceorientation' ao montar o modo VR dele; dentro do Aerion a cabeça é do launcher
    if (aerion && (type === 'deviceorientation' || type === 'deviceorientationabsolute')) return;
    return addEL.call(this, type, fn, o);
  };
  // ids de ponteiro sintéticos: setPointerCapture com eles não pode quebrar os handlers do jogo
  var spc = Element.prototype.setPointerCapture, rpc = Element.prototype.releasePointerCapture;
  Element.prototype.setPointerCapture = function (id) { if (id >= 9000) return; return spc.call(this, id); };
  Element.prototype.releasePointerCapture = function (id) { if (id >= 9000) return; return rpc.call(this, id); };

  // ---------------------------------------------------------------- estado por quadro
  var lastFrameAt = 0;
  var meter = {start:0, frames:0, packets:0, hands:0};
  AER.rates = {game:0, bridge:0, withHands:0};
  A.on('frame', function (F) {
    meter.packets++;
    if ((F.hands[0] && !F.hands[0].lost) || (F.hands[1] && !F.hands[1].lost)) meter.hands++;
    if (!aerion) enterAerion();
    lastFrameAt = now();
    AER.on = true;
    voiceSync(F);
  });
  setInterval(function () {
    // o launcher parou de mandar quadros (app em segundo plano, página fora do visor): o jogo volta a desenhar sozinho
    if (AER.on && now() - lastFrameAt > 600) { AER.on = false; A.presenting = false; controls.clear(); }
  }, 200);

  // ---------------------------------------------------------------- cabeça
  var tmp = {};
  function mats() {
    var t = T();
    if (!t || tmp.ready) return t;
    tmp.q = new t.Quaternion(); tmp.q2 = new t.Quaternion(); tmp.qy = new t.Quaternion();
    tmp.m = new t.Matrix4(); tmp.m2 = new t.Matrix4(); tmp.v = new t.Vector3(); tmp.v2 = new t.Vector3(); tmp.v3 = new t.Vector3();
    tmp.headM = new t.Matrix4(); tmp.headQ = new t.Quaternion(); tmp.headP = new t.Vector3();
    tmp.yAxis = new t.Vector3(0, 1, 0); tmp.out = new t.Quaternion(); tmp.lean = new t.Vector3();
    tmp.ready = true;
    return t;
  }
  var yawOffset = null, leanZero = [0, 0, 0], generation = 1;

  function trackingQuat(out) {
    var b = A.frame.head.basis;
    tmp.m.set(b[0], b[3], b[6], 0, b[1], b[4], b[7], 0, b[2], b[5], b[8], 0, 0, 0, 0, 1);
    return out.setFromRotationMatrix(tmp.m);
  }
  function yawOf(q) {
    tmp.v2.set(0, 0, -1).applyQuaternion(q);
    return Math.hypot(tmp.v2.x, tmp.v2.z) > 1e-3 ? Math.atan2(-tmp.v2.x, -tmp.v2.z) : 0;
  }
  /** A frente da cabeça agora vira a frente do Gilla (a mesma ideia do Recentralizar do launcher). */
  function recenter(bodyYaw) {
    if (!mats()) return;
    trackingQuat(tmp.q);
    yawOffset = (Math.PI + (bodyYaw || 0)) - yawOf(tmp.q);
    var p = A.frame.head.pos; leanZero = [p[0], p[1], p[2]];
    generation++;
    releaseAll();
  }
  A.on('recenter', function () {
    var c = G() && G().camera;
    recenter(c ? yawOf(c.quaternion) - Math.PI : 0);
  });

  /** Chamado pelo loop do jogo no lugar do giroscópio. Devolve a orientação da câmera no mundo do jogo. */
  function head(camera, bodyYaw) {
    if (!mats() || !A.live) return null;
    if (yawOffset === null) recenter(bodyYaw);
    trackingQuat(tmp.q);
    tmp.qy.setFromAxisAngle(tmp.yAxis, yawOffset);
    tmp.out.copy(tmp.qy).multiply(tmp.q).normalize();
    // 6DoF: o deslocamento desde o centro vira uma inclinação limitada da cabeça em relação ao corpo
    var p = A.frame.head.pos;
    tmp.lean.set(p[0] - leanZero[0], p[1] - leanZero[1], p[2] - leanZero[2]).applyQuaternion(tmp.qy);
    if (tmp.lean.length() > TUNING.leanMax) tmp.lean.setLength(TUNING.leanMax);
    if (!A.frame.head.sixDof) tmp.lean.set(0, 0, 0);
    return tmp.out;
  }

  /** Pose da cabeça (com a inclinação do 6DoF) no mundo do jogo, a partir da câmera que o jogo posicionou. */
  function headWorld(camera) {
    camera.updateMatrixWorld();
    tmp.headM.copy(camera.matrixWorld);
    if (tmp.lean) tmp.headM.elements[12] += tmp.lean.x, tmp.headM.elements[13] += tmp.lean.y, tmp.headM.elements[14] += tmp.lean.z;
    tmp.headM.decompose(tmp.headP, tmp.headQ, tmp.v3);
    return tmp.headM;
  }

  // ---------------------------------------------------------------- mãos
  function handState() { return { seenAt: -1, firstAt: -1, gen: -1, last: null, out: null, guardUntil: 0 }; }
  var hands = [handState(), handState()];
  var NEUTRAL = null;
  var H = null;      // vetores e quatérnios reaproveitados (nada é alocado por quadro)

  function handTemps(t) {
    if (H) return H;
    H = { w: new t.Vector3(), a: new t.Vector3(), o: new t.Vector3(), s: new t.Vector3(),
      z: new t.Vector3(), p: new t.Vector3(), q: new t.Vector3(), r: new t.Vector3(), d1: new t.Vector3(), d2: new t.Vector3(),
      observed: new t.Quaternion(), local: new t.Vector3(), mat: new t.Matrix4() };
    NEUTRAL = new t.Quaternion().setFromRotationMatrix(new t.Matrix4().makeBasis(new t.Vector3(-1, 0, 0), new t.Vector3(0, 0, -1), new t.Vector3(0, -1, 0)));

    return H;
  }
  function jointV(h, k, v) { return v.set(h.joints[k * 3], h.joints[k * 3 + 1], h.joints[k * 3 + 2]); }

  // No esqueleto do Gilla o eixo Y segue os dedos e +Z aponta para a palma.
  // O eixo X vai do indicador ao mindinho na mão esquerda e ao contrário na direita.
  // A rotação do pulso deve ser independente da posição inicial do cotovelo.
  // Centro das quatro bases dos dedos e duas linhas transversais.
  // A segunda linha estabiliza o plano quando a mão aparece de perfil.
  function handOrientation(h, side, out) {
    var wrist=jointV(h,0,H.w), index=jointV(h,5,H.a), small=jointV(h,17,H.s);
    var mid=jointV(h,9,H.p), ring=jointV(h,13,H.r);
    var y=H.o.copy(index).add(small).addScaledVector(mid,2).addScaledVector(ring,2)
      .multiplyScalar(1/6).sub(wrist);
    var x=H.q.copy(small).sub(index).addScaledVector(H.d1.copy(ring).sub(mid),0.45);
    if ((side===1)!==invertPalm) x.negate();
    if (x.lengthSq()<0.0001 || y.lengthSq()<0.000225) return null;
    y.normalize();x.normalize();
    var z=H.z.crossVectors(x,y);
    if (z.lengthSq()<0.034) return null;
    z.normalize();x.crossVectors(y,z).normalize();
    return out.setFromRotationMatrix(H.mat.makeBasis(x,y,z)).normalize();
  }

  // Separar a torção sobre o eixo cotovelo-pulso da flexão da mão.
  // Girar o antebraço em torno do próprio eixo não desloca o pulso.
  AER.orientArm=function(arm,orientation) {
    var q=arm.hand.quaternion, t=T(), c=arm.twistCache;
    if(!c) c=arm.twistCache={
      parent:new t.Quaternion(), delta:new t.Quaternion(), twist:new t.Quaternion(),
      invRest:arm.handRest.clone().invert(),axis:arm.hand.position.clone().normalize()
    };
    q.copy(arm.lower.getWorldQuaternion(c.parent).invert()).multiply(orientation).normalize();
    var d=c.delta.copy(q).multiply(c.invRest), axis=c.axis;
    var v=axis.x*d.x+axis.y*d.y+axis.z*d.z;
    if(v*v+d.w*d.w>0.001){
      var tw=c.twist.set(axis.x*v,axis.y*v,axis.z*v,d.w).normalize();
      arm.lower.quaternion.multiply(tw).normalize();
      q.premultiply(tw.invert()).normalize();
    }
    arm.lower.updateWorldMatrix(false,true);
  };

  // Amostras orientadas na palma, na borda e nos dedos. Usa o piso real do mapa.
  AER.floorGap=function(arm,point,floor,scale) {
    var pose=arm.trackedPose, q=pose.orientation, v=H.local;
    var gap=point.y-floor(point.x,point.z)-0.038*scale;
    for(var k=-1;k<=1;k++){
      var amount=k===0?0.094:0.105+0.094*Math.max(0,Math.cos(k===arm.sign?pose.curls.pinkie:pose.curls.index));
      v.set(k*0.046,amount,0.012).multiplyScalar(scale).applyQuaternion(q).add(point);
      gap=Math.min(gap,v.y-floor(v.x,v.z)-(k===0?0.047:0.028)*scale);
    }
    return gap;
  };
  function curl(h, d) {
    var l = 0;
    for (var i = 0; i < 2; i++) {
      jointV(h, d + i, H.p); jointV(h, d + i + 1, H.q); jointV(h, d + i + 2, H.r);
      var m = H.d1.copy(H.q).sub(H.p), g = H.d2.copy(H.r).sub(H.q);
      if (m.lengthSq() > 1e-8 && g.lengthSq() > 1e-8) l += Math.acos(Math.max(-1, Math.min(1, m.normalize().dot(g.normalize()))));
    }
    return Math.max(0, Math.min(1.5, l * 0.7));
  }

  /**
   * Chamado pelo loop do jogo para cada braço (0 = esquerdo). Devolve o alvo da mão no espaço do jogador e a orientação,
   * no formato que o próprio jogo usa para mãos rastreadas, ou null (o braço volta ao repouso, sem empurrão).
   */
  // Detecta o lado uma única vez com as duas mãos afastadas. Cruzá-las depois não troca os braços.
  var singleSet=false,swapSides=false, autoSides=true, sideVotes=0, invertPalm=false;
  try {
    var savedSides=localStorage.getItem('gilla.swapSides');
    autoSides=savedSides===null; swapSides=savedSides==='1';
    invertPalm=localStorage.getItem('gilla.inversePalm')==='1';
  }catch(_){}
  function resetTracking(){
    releaseAll();generation++;
    for(var i=0;i<2;i++)hands[i]=handState();
  }
  A.on('frame',function(F){
    if(!autoSides||Math.abs(sideVotes)>=7)return;
    if(!F.hands[0] || !F.hands[1]){
      var single=F.hands[0]||F.hands[1];
      if(single && !single.pinch && !single.lost && Math.abs(single.joints[0])>.13){
        var rev=single.side===0?single.joints[0]>0:single.joints[0]<0;
        if(!singleSet){singleSet=true;if(rev!==swapSides){swapSides=rev;resetTracking()}}
      }
      return;
    }
    var a=F.hands[0],b=F.hands[1];
    if(!a||!b||a.lost||b.lost||a.pinch||b.pinch)return;
    var x=a.joints[0], y=b.joints[0];
    if(Math.abs(x-y)<0.18 || x*y>0)return;
    sideVotes+=x>y?1:-1;
    if(Math.abs(sideVotes)>=7 && swapSides!==(sideVotes>0)){
      swapSides=sideVotes>0;resetTracking();
    }
  });
  AER.inputHand=inputHand;
  function inputHand(i) { return controls.hands[i]; }
  A.on('frame',function(F){
    controls.tick(swapSides?[F.hands[1],F.hands[0]]:F.hands,ui,function(){barUntil=now()+4800});
  });
  function filmingInput(i){
    const hit=p=>p?.hit?.panel.kind==='camera'||(p?.down&&p.panel?.kind==='camera');
    return hit(pointers[i])||(hit(pointers[2])&&(controls.actions['grip'+i]||controls.actions['pinch'+i]||pointers[2].down));
  }
  function hand(i, dt, player, camera) {
    var t = mats();
    var F = A.frame, h = inputHand(i), st = hands[i];
    if (!t || !A.live || !player || !camera || F.systemUi || ui.blocksHands()) { st.firstAt = -1; st.grip=null; return null; }
    handTemps(t);
    var tNow = now();
    if (tNow-lastFrameAt>145 || !h || h.lost || (h.conf>0 && h.conf<0.20)) {
      if(tNow-st.seenAt>180)st.grip=null;
      st.missing=true;
      // uma piscada curta do rastreio: o braço fica onde estava, sem empurrar
      if (st.out && tNow - st.seenAt < 180) { st.out.drive = false; return st.out; }
      st.firstAt = -1;
      return null;
    }
    if(st.missing){
      st.missing=false;st.guardUntil=tNow+75;
      if(tNow-st.seenAt>180)st.grip=null;
      if(st.grip)st.relock=true;
    }
    if(st.firstAt<0 || tNow-st.seenAt>205){st.firstAt=tNow;st.grip=null;}
    st.seenAt = tNow;
    headWorld(camera);
    // pulso no mundo: a cabeça do jogo + o ponto medido pelo launcher, com o alcance do Gilla
    var w = jointV(h, 0, H.w);
    w.setLength(Math.min(w.length() * TUNING.armGain, TUNING.armMax));
    w.applyMatrix4(tmp.headM);
    var local = H.local.copy(w);
    player.worldToLocal(local);
    if (!st.out) st.out = { floorContact: false, target: new t.Vector3(), orientation: new t.Quaternion(), curls: {}, stamp: 0, generation: 0, drive: false, pinch: false, cameraOnly: true, aerionPose: true };
    if (!st.last) st.last = new t.Vector3().copy(local);
    var o = st.out;
    var source=h.virtual?'pad'+h.level:'camera';
    if(st.source!==source){
      if(st.source){st.transition=tNow+160;st.guardUntil=tNow+185;st.relock=!!st.grip;}
      st.source=source;
    }
    var blending=tNow<st.transition;
    var jump = !blending && st.last.distanceTo(local) > TUNING.jumpGuard;
    if (jump) {st.guardUntil=tNow+140;st.grip=null;}
    st.last.copy(local);
    if (jump || st.firstAt === tNow) o.target.copy(local);
    else if(blending)o.target.lerp(local,1-Math.exp(-dt*19));
    else o.target.lerp(local, 1-Math.exp(-dt*(o.target.distanceToSquared(local) > 0.0025 ? 65 : 34)));
    // Filtre no espaço da câmera. Ao girar a cabeça a palma acompanha sem atraso.
    var measured=handOrientation(h,i,H.observed);
    if (!st.rotation) st.rotation=NEUTRAL.clone();
    // Rejeite uma inversão isolada de 180 graus, sem limitar voltas contínuas.
    if (measured && !blending && st.gen===generation && st.rotation.angleTo(measured)>2.28) {
      if (st.badSince==null)st.badSince=tNow;
      if(tNow-st.badSince<65)measured=null;
    }else st.badSince=null;
    if (measured) {
      if (st.firstAt===tNow || st.gen!==generation) st.rotation.copy(measured);
      else {
        var speed=blending?18:st.rotation.angleTo(measured)>0.28?65:34;
        st.rotation.slerp(measured,1-Math.exp(-speed*dt));
      }
      st.gen=generation;
    }
    o.orientation.copy(tmp.headQ).multiply(st.rotation);
    o.generation=generation;
    o.stamp = tNow;
    var c = o.curls;
    c.thumb = curl(h, 1); c.index = curl(h, 5); c.middle = curl(h, 9); c.ring = curl(h, 13); c.pinkie = curl(h, 17);
    if(h.virtual)c.thumb=c.index=c.middle=c.ring=c.pinkie=0;
    if(h.grip){
      c.index=c.middle=c.ring=c.pinkie=h.grip*1.46;
      c.thumb=h.grip*1.2;
    }else if(h.buttonPinch)c.thumb=c.index=1.18;
    o.pinch = h.pinch;
    o.drive = tNow - st.firstAt > TUNING.settleMs && tNow > st.guardUntil && !jump && !ui.handBusy(i) && !filmingInput(i) && !h.lost;
    return o;
  }

  // Reserve 15 posições na entrada para que a câmera não nasça dentro de outro avatar.
  AER.resetMotion=releaseAll;
  AER.spawnSlot=function(pos,world){
    var net=G()&&G().network;
    if(!net||!net.connected)return pos;
    var i=(net.getState().id-1)%15;
    if(i<=0)return pos;
    var x=pos[0]+[0,1,-1,2,-2][i%5]*0.79,z=pos[2]+Math.floor(i/5)*0.87;
    var floor=world.floor(x,z,pos[1]+0.55);
    return Number.isFinite(floor)&&Math.abs(floor-pos[1])<0.55?[x,pos[1],z]:pos;
  };
  AER.sandboxSpawn = function (spawn, net) {
    if (!net.connected) return spawn;
    var slot = Math.max(0,(net.getState().id|0)-1) % 15;
    var pos = spawn.clone();
    pos.x += [0,1,-1,2,-2][slot%5]*0.85;
    pos.z += Math.floor(slot/5)*0.85;
    return pos;
  };

  // Alongue os ossos que ligam cotovelo e pulso e mantenha os comprimentos do IK em sincronia.
  AER.prepareArms = function (arms) {
    var factor = AER.on ? TUNING.armLength : 1;
    for (var i=0; i<arms.length; i++) {
      var arm=arms[i], st=hands[i];
      arm.wallPoint=null; arm.wallContact=false;
      st.grabbing=false;
      if (!AER.on || !A.live || A.frame.systemUi || ui.blocksHands()) st.grip=null;
      if ((arm.aerionScale || 1) === factor) continue;
      var k = factor / (arm.aerionScale || 1);
      arm.aerionScale=factor;
      arm.lower.position.multiplyScalar(k); arm.hand.position.multiplyScalar(k);
      arm.a*=k; arm.b*=k;
      arm.upper.updateWorldMatrix(true,true);
      if (arm.poseCache) arm.poseCache.clear();
    }
  };

  // Teste o segmento inteiro para o pulso e a ponta da mão, mesmo sem pinça.
  // Parta de dentro do corpo para não iniciar o raio além de uma parede fina.
  function wallHit(world,w,end,extra) {
    var ray=w.ray, dir=ray.direction.copy(end).sub(ray.origin), len=dir.length();
    if (len<0.015) return false;
    dir.divideScalar(len);
    var limit=len+extra;
    var hit=world.bvh.raycastFirst(ray,2,0.001,limit);
    var found=!!(hit && Math.abs(hit.face.normal.y)<0.68);
    w.door=null;
    if (found) {
      w.point.copy(hit.point); w.normal.copy(hit.face.normal);
      if (w.normal.dot(dir)>0) w.normal.negate();
      limit=hit.distance;
    }
    var doors=world.doors;
    if (doors) for (var j=0; j<doors.length; j++) {
      var door=doors[j], box=door.box;
      if (door.debris || !box || !ray.intersectBox(box,w.temp)) continue;
      var d=w.temp.distanceTo(ray.origin);
      if (d>limit || d<0.001) continue;
      var x=w.temp.x, z=w.temp.z;
      var dx=Math.min(Math.abs(x-box.min.x),Math.abs(x-box.max.x));
      var dz=Math.min(Math.abs(z-box.min.z),Math.abs(z-box.max.z));
      if (Math.min(dx,dz)>0.0001) continue;
      if (dx<dz) w.normal.set(dir.x>0?-1:1,0,0);
      else w.normal.set(0,0,dir.z>0?-1:1);
      limit=d; w.point.copy(w.temp); w.door=door; found=true;
    }
    return found;
  }
  function palmClearance(w,n,length) {
    return 0.012+0.061*Math.abs(n.dot(w.across))+0.047*Math.abs(n.dot(w.palm))+
      length*Math.max(0,-n.dot(w.forward));
  }
  AER.wall = function(i,arm,pose,world,player,allowed) {
    var st=hands[i], p=pointers[i], h=inputHand(i);
    if (!allowed || !world || !world.bvh || !A.live || ui.blocksHands() || filmingInput(i) || A.frame.systemUi) {
      st.grip=null; return;
    }
    var t=T(), V=t.Vector3, w=st.wall || (st.wall={
      ray:new t.Ray(), anchor:new V(), delta:new V(), shoulder:new V(),
      wrist:new V(), offset:new V(), point:new V(), normal:new V(), temp:new V(),
      planeNormal:new V(), planePoint:new V(),
      tip:new V(), palm:new V(), across:new V(), forward:new V(), corrected:new V()
    });
    var shoulder=arm.upper.getWorldPosition(w.shoulder);
    w.ray.origin.setFromMatrixPosition(player.matrixWorld);
    w.ray.origin.y=shoulder.y;
    var wrist=w.wrist.copy(pose.target).applyMatrix4(player.matrixWorld);
    var reach=arm.a+arm.b-0.006;
    var closed=(h?.grip?controls.actions['closed'+i]:AER.gestures.hands[i].closed) && !AER.gestures.holding && !G()?.sandbox.active && !G()?.modes.playerMonster;
    var pinch=h && !h.lost && ((pose.pinch && h.pinch)||closed) && !(p && (p.hit || (p.down && p.panel))) &&
      st.firstAt>=0 && now()-st.firstAt>=TUNING.settleMs && now()>=st.guardUntil;
    if(st.missing && !st.grip)return;
    var paused=st.missing && st.grip===world && now()-st.seenAt<180;
    if(st.grip===world && h && (h.pinch||closed) && !h.lost && !st.missing && st.relock && now()>=st.guardUntil){
      w.offset.copy(w.anchor).sub(wrist);st.relock=false;
    }
    if(st.grip===world && h && (h.pinch||closed) && !h.lost && !st.missing && now()<st.guardUntil)paused=true;
    if ((!pinch && !paused) || st.grip!==world || (w.heldDoor && (w.heldDoor.debris || w.heldDoor.box.min.y!==w.doorY))) st.grip=null;
    if (st.grip) {
      w.delta.copy(w.anchor).sub(wrist).sub(w.offset);
      if(paused)w.delta.set(0,0,0);
      if (w.delta.lengthSq()>0.5*0.5 || shoulder.distanceTo(w.anchor)>reach+0.12) st.grip=null;
    }
    w.forward.set(0,1,0).applyQuaternion(pose.orientation);
    w.across.set(1,0,0).applyQuaternion(pose.orientation);
    w.palm.set(0,0,1).applyQuaternion(pose.orientation);
    var length=0.11+0.10*Math.max(0,Math.cos(pose.curls.index));
    if (!st.grip) {
      w.corrected.copy(wrist).sub(shoulder).clampLength(0,reach).add(shoulder);
      var touched=false;
      for (var k=0;k<2;k++) {
        var end=k===0 ? w.corrected : w.tip.copy(w.corrected).addScaledVector(w.forward,length);
        if (!wallHit(world,w,end,pinch?0.235:0.115)) continue;
        var n=w.normal;
        var pad=palmClearance(w,n,length);
        var gap=w.temp.copy(w.corrected).sub(w.point).dot(n)-pad;
        if (gap>(pinch?0.13:0.001)) continue;
        w.corrected.addScaledVector(n,-gap);
        touched=true;
        w.planeNormal.copy(n); w.planePoint.copy(w.point);
        w.heldDoor=w.door;
        if (w.door) w.doorY=w.door.box.min.y;
      }
      if (!touched) return;
      if (pinch) {
        w.anchor.copy(w.corrected);
        w.offset.copy(w.anchor).sub(wrist);
        w.delta.set(0,0,0);
        st.grip=world;st.relock=false;A.haptic(false);
      }
    }
    st.grabbing=!!st.grip;
    arm.wallContact=true;
    if (st.grabbing) {
      // Mantenha a âncora na parede e recue apenas o pulso se os dedos girarem contra ela.
      var clearance=palmClearance(w,w.planeNormal,length);
      var depth=w.temp.copy(w.anchor).sub(w.planePoint).dot(w.planeNormal);
      w.corrected.copy(w.anchor).addScaledVector(w.planeNormal,Math.max(0,clearance-depth));
    }
    arm.wallPoint=w.corrected;
    arm.target.copy(arm.wallPoint);
    player.worldToLocal(arm.target);
    if (st.grabbing) arm.previous.copy(arm.target);
  };

  function holdWall(arms,vel) {
    var n=0;
    for (var i=0; i<arms.length; i++) {
      var st=hands[i];
      if (!st.grabbing || !arms[i].wallPoint) { st.grip=null; continue; }
      if (!n) vel.set(0,0,0);
      n++;
      vel.add(st.wall.delta);
    }
    if (!n) return false;
    // Puxar a mão para baixo ergue o corpo. A colisão do mundo continua ativa.
    if (vel.lengthSq()<0.000064*n*n) vel.set(0,0,0);
    else {
      vel.multiplyScalar(17/n);
      if(vel.y>0)vel.y*=1.3;
      vel.clampLength(0,2.65);
    }
    return true;
  };

  // ---------------------------------------------------------------- assistente de corrida
  // A passada é uma excursão curta no espaço estabilizado da cabeça.
  // Não use a diferença de quadros como velocidade sem tempo de amostragem.
  var RUN={level:runLevelSaved,prev:[null,null],run:0,lastMs:-1e9,groundMs:-1e9,active:false,strokes:0};
  function resetRun(){
    RUN.run=0;RUN.active=false;RUN.prev[0]=RUN.prev[1]=null;RUN.lastMs=-1e9;
  }
  function lookPitch(){return Math.asin(Math.max(-1,Math.min(1,-A.frame.head.basis[7])));}
  function stroke(i,time,down){
    var pv=RUN.prev[i], other=RUN.prev[1-i];
    if(time-pv.strokeAt<165)return;
    pv.strokeAt=time;pv.ax=pv.x;pv.ay=pv.y;pv.az=pv.z;pv.ox=pv.cx;pv.oy=pv.cy;pv.oz=pv.cz;pv.at=time;
    var both=other && time-other.strokeAt<310;
    RUN.run=Math.min(1,RUN.run+(both?0.60:down?0.37:0.52));
    if(!RUN.active){RUN.active=true;A.haptic(false)}
    RUN.lastMs=time; RUN.strokes++;
  }
  function trackStrokes(F){
    var game=G(), time=now();
    if(!RUN.level || !game || F.systemUi || ui.blocksHands() || document.hidden ||
      game.modes.freeze || game.network.held || game.ragdoll.active || game.ui.locked ||
      game.account.locked || game.computerPanel.locked || AER.gestures.holding || hands[0].grip || hands[1].grip){
      resetRun();return;
    }
    var pitch=lookPitch(),down=pitch < -0.42, b=F.head.basis;
    for(var i=0;i<2;i++){
      var h=inputHand(i),p=RUN.prev[i];
      if(h?.virtual||h?.grip||AER.gestures.busy(i)||pitch>0.62 || (i===0 && h && h.joints[1]>-.07 && h.joints[28]>h.joints[1]+.045) || (h && (h.pinch || h.lost || (h.conf>0&&h.conf<0.25))) || (pointers[i]&&pointers[i].down)){
        RUN.prev[i]=null;continue;
      }
      if(!h){
        if(p && !down && time-p.t<110 && p.vy<-0.32 && p.y-p.ay<-.023)stroke(i,time,false);
        RUN.prev[i]=null;continue;
      }
      var j=h.joints, x=j[0]*b[0]+j[1]*b[3]+j[2]*b[6],
        y=j[0]*b[1]+j[1]*b[4]+j[2]*b[7],z=j[0]*b[2]+j[1]*b[5]+j[2]*b[8];
      if(!p || time-p.t>210 || Math.hypot(x-p.x,y-p.y,z-p.z)>.18){
        RUN.prev[i]={x:x,y:y,z:z,ax:x,ay:y,az:z,cx:j[0],cy:j[1],cz:j[2],ox:j[0],oy:j[1],oz:j[2],t:time,at:time,strokeAt:-1e9,vy:0};continue;
      }
      var dt=(time-p.t)*0.001;
      if(dt<.003)continue;
      p.vy=.45*p.vy+.55*(y-p.y)/dt;
      p.x=x;p.y=y;p.z=z;p.t=time;p.cx=j[0];p.cy=j[1];p.cz=j[2];
      var travel=Math.hypot(x-p.ax,y-p.ay,z-p.az);
      var realMotion=Math.hypot(j[0]-p.ox,j[1]-p.oy,j[2]-p.oz)>.008;
      if(realMotion && down && travel>=(RUN.level>1?.013:.022) && time-p.at>=28)stroke(i,time,true);
      else if(realMotion && !down && y-p.ay<-.025 && p.vy < -TUNING.runStroke/RUN.level)stroke(i,time,false);
      if(time-p.at>260 || (!down && y>p.ay)){p.ax=x;p.ay=y;p.az=z;p.ox=j[0];p.oy=j[1];p.oz=j[2];p.at=time;}
    }
  }
  A.on('frame',trackStrokes);
  function assist(dt,vel,grounded,yaw,arms){
    if(arms && holdWall(arms,vel)){resetRun();return}
    var time=now();
    if(vel&&!A.frame.systemUi&&!ui.blocksHands()&&time-lastFrameAt<180&&!G()?.climber.active&&controls.move(dt,vel,grounded,yaw)){resetRun();return}
    if(!RUN.level || !vel || A.frame.systemUi || ui.blocksHands() || !tmp.ready ||
       time-lastFrameAt>180 || (RUN.active && time-RUN.lastMs>650) || (G() && G().climber.active)){resetRun();return}
    if(grounded)RUN.groundMs=time;
    if(time-RUN.groundMs>115)return;
    RUN.run*=Math.exp(-dt/((time-RUN.lastMs)>TUNING.runHold*1000?.091:1.05));
    if(RUN.run<.035){RUN.active=false;RUN.run=0;return}
    var fx=Math.sin(yaw),fz=Math.cos(yaw);
    var desired=Math.min(3.8,TUNING.runSpeed*(RUN.level>1?1.12:1)*RUN.run*1.28);
    var along=vel.x*fx+vel.z*fz;
    if(along<desired){
      var inc=Math.min(desired-along,TUNING.runAccel*RUN.level*dt);
      vel.x+=fx*inc;vel.z+=fz*inc;
    }
    var speed=Math.hypot(vel.x,vel.z);
    if(speed>3.85 && grounded && G()?.modes.tractionGain<=1){
      vel.x*=3.85/speed;vel.z*=3.85/speed;
    }
  }

  // ---------------------------------------------------------------- opções do Aerion no menu do jogo
  function addMenuRows() {
    // a aba Geral é criada pelo jogo quando o mapa termina de carregar: até lá, espera
    var pane = document.getElementById('menuPane-general');
    if (!pane || document.getElementById('aerionRun')) return;
    var row = function (id, title, onClick) {
      var b = document.createElement('button');
      b.id = id; b.className = 'menuRow'; b.type = 'button';
      b.innerHTML = '<span><strong></strong><small></small></span><span aria-hidden="true">›</span>';
      b.querySelector('strong').textContent = title;
      b.onclick = onClick;
      pane.prepend(b);
      return b;
    };
    var visor = row('aerionVisor','Lente do visor · ',function(){
      A.cycleVisor();
      visorLabel();
      mirror.dirty = true;
    });
    function visorLabel(){
      visor.querySelector('strong').textContent='Lente do visor · '+A.visorName();
      visor.querySelector('small').textContent = A.frame.visorAuto ? ' · automático' : ' · ajuste manual neste jogo';
    }
    visorLabel();
    var lastVisor=A.frame.visor, lastAuto=A.frame.visorAuto;
    A.on('frame',function(F){
      if(lastVisor!==F.visor || lastAuto!==F.visorAuto){
        lastVisor=F.visor; lastAuto=F.visorAuto; visorLabel(); mirror.dirty=true;
      }
    });
    var sides = row('aerionSides','Lado das mãos',function(){
      swapSides=!swapSides;autoSides=false;resetTracking();
      try {localStorage.setItem('gilla.swapSides',swapSides?'1':'0');}catch(_){}
      sideLabel();
    });
    function sideLabel(){sides.querySelector('small').textContent=autoSides?'Automático · faça pinça para trocar':swapSides?'Trocados · faça pinça para inverter':'Originais · faça pinça para inverter';}
    sideLabel();
    var palm=row('aerionPalm','Orientação da palma',function(){
      invertPalm=!invertPalm;resetTracking();
      try{localStorage.setItem('gilla.inversePalm',invertPalm?'1':'0')}catch(_){}
      palmLabel();
    });
    function palmLabel(){palm.querySelector('small').textContent=(invertPalm?'Invertida':'Natural')+' · inverta se estiver vendo o dorso no lugar da palma';}
    palmLabel();
    var resolution = row('aerionResolution','Resolução do visor',function() {
      fixedResolution = !fixedResolution;
      try { localStorage.setItem('gilla.aerion.native',fixedResolution?'1':'0'); } catch {}
      R.nat = 0;
      labelResolution();
    });
    function labelResolution(){
      resolution.querySelector('small').textContent = fixedResolution ?
        'Nativa · 100% fixos' : 'Automática · 78% a 100%';
    }
    labelResolution();
    var runNames = { 0: 'Desligado', 1: 'Normal', 1.5: 'Forte' };
    var gfx = row('aerionGraphics', 'Gráficos no Aerion', function () {
      var next = profileName === 'leve' ? 'completo' : 'leve';
      try { localStorage.setItem('gilla.aerion.graphics', next); } catch (e) { }
      gfx.querySelector('small').textContent = 'Reabrindo o jogo…';
      setTimeout(function () { location.reload(); }, 400);
    });
    gfx.querySelector('small').textContent = (profileName === 'leve' ? 'Leve' : 'Completo') + ' · visor do launcher · trocar reabre o jogo';
    var run = row('aerionRun', 'Assistente de corrida', function () {
      RUN.level = RUN.level === 1 ? 1.5 : RUN.level === 1.5 ? 0 : 1;
      try { localStorage.setItem('gilla.aerion.run', String(RUN.level)); } catch (e) { }
      setRun();
    });
    var rooms = row('aerionRooms','Criar ou entrar em sala',function(){
      var g=G();
      if (!g || !g.computerPanel) return;
      g.ui.close();
      requestAnimationFrame(function(){
        g.computerPanel.open('aerion-menu');
        if(!g.computerPanel.locked) {
          rooms.querySelector('small').textContent='Indisponível aqui · volte ao lobby';
          g.ui.openPanel();
        }
      });
    });
    (document.getElementById('menuPane-play') || pane).prepend(rooms);
    rooms.querySelector('small').textContent='Servidores públicos e salas por código';
    var setRun = function () { run.querySelector('small').textContent = runNames[RUN.level] + ' · olhe para baixo e mova a mão de leve para andar'; };
    setRun();
    pane.prepend(visor);
    var movement=document.getElementById('menuPane-move');if(movement)movement.prepend(run,sides,palm);
  }
  A.on('frame', function () { if (aerion && !document.getElementById('aerionRun')) addMenuRows(); });

  function releaseAll() { resetRun();pointerRelease(2,true); for (var i = 0; i < 2; i++) { hands[i].firstAt = -1; hands[i].grip=null;hands[i].seenAt=-1e9; pointers[i] && pointerRelease(i, true); } }

  // ---------------------------------------------------------------- desenho nos olhos do launcher
  var R = { eyes: null, ui: null, ratio: 1, ratioAt: 0, lastT: 0, ema: 16.7, mask: null, started: false, frame: 0,
    rt: null, rtKey: '', mono: null, comp: null, fogApplied: null, worldFrames: 0, compFrames: 0 };

  function ensureRender(renderer) {
    var t = T();
    if (R.eyes) return true;
    if (!t) return false;
    R.eyes = [0, 1].map(function () { var c = new t.PerspectiveCamera(); c.matrixAutoUpdate = false; c.matrixWorldAutoUpdate = false; return c; });
    R.mono = new t.PerspectiveCamera(); R.mono.matrixAutoUpdate = false; R.mono.matrixWorldAutoUpdate = false;

    R.ratio = nativeRatio() * PROFILE.start;
    renderer.setPixelRatio(R.ratio);
    AER.slowFaces = PROFILE.faces;
    ui.init(t);
    initComposite(t);
    hookAdd(t);
    return true;
  }

  /**
   * Pixels físicos da tela por px CSS da página: com a tela virtual de 1280 px não é o devicePixelRatio. Vem dos pontos e da
   * densidade que o launcher manda; sem isso (ponte 1), o devicePixelRatio.
   */
  function nativeRatio() {
    if (TUNING.forceRatio) return TUNING.forceRatio;          // só para testes (WebGL por software)
    var F = A.frame, r = F.version >= 2 ? F.screen.w * F.screen.density / Math.max(1, innerWidth) : (devicePixelRatio || 1);
    return Math.max(0.5, Math.min(3, r || 1));
  }

  /** Resolução adaptativa entre `renderScaleMin` e o teto do perfil; troca devagar e com folga (cada troca realoca o buffer). */
  // Ao girar a cabeça, picos isolados não devem provocar realocações.
  function adapt(renderer, tNow) {
    var dt = tNow - R.lastT;
    R.lastT = tNow;
    var nat = nativeRatio();
    if (!R.started && G()?.getState().started) {
      R.started = true;
      R.ratioAt = tNow;
    }
    if (!R.nat || Math.abs(nat-R.nat) > 0.025 || dt > 500 || !R.started || fixedResolution) {
      R.nat = nat;
      R.windowAt = tNow;
      R.count = R.late = R.slow = R.good = 0;
      R.ratioAt = tNow;
      const want = nat*PROFILE.start;
      if (Math.abs(R.ratio-want)>.01) renderer.setPixelRatio(R.ratio=want);
      return;
    }
    if (dt>0 && dt<250) {
      R.count++;
      if (dt>22) R.late++;
    }
    if (tNow-R.windowAt < 1400) return;
    const late = R.late / Math.max(1,R.count);
    R.slow = late>.35 ? R.slow+1 : 0;
    // Um pico de CPU não deve manter a resolução reduzida para sempre.
    const hz = 1000*R.count/(tNow-R.windowAt);
    R.good = late<.17 && hz>55 ? R.good+1 : 0;
    R.count = R.late = 0;
    R.windowAt = tNow;
    var next = R.ratio;
    if (R.slow>=2) next = Math.max(nat*TUNING.renderScaleMin,next-nat*.11);
    else if (R.good>=5) next = Math.min(nat*PROFILE.max,next+nat*.11);
    if (Math.abs(next-R.ratio)>.01) {
      renderer.setPixelRatio(R.ratio=next);
      R.ratioAt = tNow;
      R.slow = R.good = 0;
    }
  }

  /** Anisotropia nas texturas da cena (o jogo deixa 1): uma vez por textura, conferido a cada 2 s para as que chegarem depois. */
  var sharpened = new WeakSet(), sharpAt = 0;
  var MAPS_KEYS = ['map', 'lightMap', 'aoMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'bumpMap'];
  function sharpen(renderer, scene, tNow) {
    if (tNow - sharpAt < 2000) return;
    sharpAt = tNow;
    var max = Math.min(PROFILE.aniso, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
    if (max <= 1) return;
    var fix = function (m) {
      if (!m) return;
      for (var k = 0; k < MAPS_KEYS.length; k++) {
        var t = m[MAPS_KEYS[k]];
        if (t && t.isTexture && !sharpened.has(t)) { sharpened.add(t); if (t.anisotropy < max && t.generateMipmaps !== false) { t.anisotropy = max; t.needsUpdate = true; } }
      }
    };
    scene.traverseVisible(function (o) { if (o.material) { if (Array.isArray(o.material)) o.material.forEach(fix); else fix(o.material); } });
  }

  /**
   * Distância de visão do perfil leve: o que está além some na neblina da cor do céu (menos triângulos e chamadas de desenho;
   * no lobby, de 1,15 milhão de triângulos até 80 m para ~260 mil até 20 m). Neblina própria do jogo (cavernas) fica, só
   * encurtada.
   */
  function applyFog(scene) {
    if (!PROFILE.far) return;
    var t = T(), f = scene.fog;
    if (f && f.isFog && (!Number.isFinite(f.near) || !Number.isFinite(f.far) || f.far <= f.near)) {
      f.near = PROFILE.fogNear; f.far = PROFILE.far;
    }
    if (G() && G().sandbox && G().sandbox.active) return;
    if (f && f !== R.fogApplied) {
      if (f.isFogExp2) {
        // neblina exponencial do jogo (lobby: 0,032): engrossada só o bastante para cobrir 95% no fim da visão, sem estalo
        var dMin = 1.75 / PROFILE.far;
        if (f.density < dMin) f.density = dMin;
      } else if (f.far > PROFILE.far) { f.far = PROFILE.far; f.near = Math.min(f.near, PROFILE.fogNear); }
      return;
    }
    if (!f) {
      var bg = scene.background && scene.background.isColor ? scene.background : new t.Color('#9abfc0');
      R.fogApplied = scene.fog = new t.Fog(bg.getHex(), PROFILE.fogNear, PROFILE.far);
    } else if (scene.background && scene.background.isColor) f.color.copy(scene.background);
  }

  // -------- objetos parados: a matriz não é recalculada a cada quadro (3473 objetos no lobby, 3167 com atualização automática)
  // Só congela o que está parado há 2 s, com toda a linha de pais parada, fora do Gilla e da câmera. Os congelados são
  // conferidos a cada quadro (antes da atualização da cena) com uma conta barata; o que mexer volta a atualizar no mesmo
  // quadro, junto com tudo que está pendurado nele, e não é mais congelado.
  var FZ = { at: 0, st: new WeakMap(), list: [], frozen: 0, thawed: 0 };
  function sig(o) {
    var p = o.position, q = o.quaternion, s = o.scale;
    return p.x + p.y * 3.1 + p.z * 7.3 + q.x * 11 + q.y * 13 + q.z * 17 + q.w * 19 + s.x * 23 + s.y * 29 + s.z * 31;
  }
  function freezeVisit(o, keep, parentOk) {
    if (keep(o) || (!o.visible && o.userData.gillaMap)) return;                                         // o Gilla e a câmera: nem eles nem nada pendurado neles
    var st = FZ.st.get(o);
    if (!st) { st = { sig: sig(o), still: 0, dyn: false, frozen: false }; FZ.st.set(o, st); }
    if (st.frozen) FZ.next.push(o);
    if (!st.frozen) {
      var v = sig(o);
      if (v !== st.sig) { st.sig = v; if (st.still > 0 || st.seen) st.dyn = true; st.still = 0; } else st.still++;
      st.seen = true;
    }
    var selfOk = parentOk && !st.dyn && st.still >= 4 && o.matrixAutoUpdate && !o.isSkinnedMesh && !o.isBone && !o.isCamera && !o.isLight;
    if (selfOk && !st.frozen) {
      o.updateMatrix(); o.updateWorldMatrix(true, false);
      o.matrixAutoUpdate = false; o.matrixWorldAutoUpdate = false; st.frozen = true; FZ.frozen++; FZ.next.push(o);
    }
    var ch = o.children;
    for (var i = 0; i < ch.length; i++) freezeVisit(ch[i], keep, selfOk || st.frozen);
  }
  function thaw(o, moved) {
    var st = FZ.st.get(o);
    if (st && st.frozen) { st.frozen = false; o.matrixAutoUpdate = true; o.matrixWorldAutoUpdate = true; FZ.frozen--; FZ.thawed++; }
    if (st && moved) { st.dyn = true; st.still = 0; st.sig = sig(o); }
    var ch = o.children;
    for (var i = 0; i < ch.length; i++) thaw(ch[i], false);
  }
  /** Cada quadro, antes de atualizar a cena: devolve à atualização normal o que mexeu. */
  function checkFrozen() {
    var L = FZ.list, w = 0;
    for (var i = 0; i < L.length; i++) {
      var o = L[i], st = FZ.st.get(o);
      if (!st || !st.frozen) continue;
      if (sig(o) !== st.sig || !o.parent) { thaw(o, true); continue; }
      L[w++] = o;
    }
    L.length = w;
  }
  function freezeStatic(scene, tNow) {
    if (!R.started || TUNING.freeze === false) return;
    checkFrozen();
    if (tNow - FZ.at < 500) return;
    FZ.at = tNow;
    var g = G(), player = g && g.player, cam = g && g.camera;
    var keep = function (o) { return o === player || o === cam || o === g?.creatorCamera?.portable?.root; };
    // Reconstrua a lista só com descendentes da cena ativa. Remover um
    // grupo não zera o parent dos filhos e a lista antiga os retinha.
    FZ.next = FZ.next || [];
    FZ.next.length = 0;
    var ch = scene.children;
    for (var i = 0; i < ch.length; i++) freezeVisit(ch[i], keep, true);
    var old = FZ.list;
    FZ.list = FZ.next;
    FZ.frozen = FZ.list.length;
    old.length = 0;
    FZ.next = old;
  }
  /** Algo novo pendurado numa parte congelada: solta na hora (senão apareceria na origem até a próxima conferência). */
  function hookAdd(t) {
    var O3 = Object.getPrototypeOf(t.Mesh.prototype);
    while (O3 && !Object.prototype.hasOwnProperty.call(O3, 'add')) O3 = Object.getPrototypeOf(O3);
    if (!O3 || O3.add.__aerion) return;
    var add = O3.add, attach = O3.attach;
    // o que chegou herda a atualização normal (não fica preso a uma matriz de mundo velha); o pai congelado continua
    var fresh = function (args) { for (var i = 0; i < args.length; i++) { var c = args[i]; if (c && FZ.st.has(c) && FZ.st.get(c).frozen) thaw(c, true); } };
    O3.add = function () { var r = add.apply(this, arguments); if (FZ.frozen) { fresh(arguments); for (var i = 0; i < arguments.length; i++) if (arguments[i] && arguments[i].updateMatrixWorld) arguments[i].updateMatrixWorld(true); } return r; };
    O3.add.__aerion = true;
    if (attach) O3.attach = function (c) { var r = attach.apply(this, arguments); if (FZ.frozen) fresh(arguments); return r; };
  }

  // -------- um desenho do mundo por quadro, composto nos dois olhos
  var COMP_VS = 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.,1.);}';
  var COMP_FS = [
    'uniform sampler2D tex;uniform vec2 fe;uniform vec2 fr;uniform float off;uniform float d0;varying vec2 vUv;',
    'void main(){',
    // Mesma pose nos dois passes. Aplique a convergência no plano da imagem.
    ' vec2 uv=((vUv*2.-1.)/fe+vec2(off/d0,0.))*fr*.5+.5;',
    ' if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){gl_FragColor=vec4(0.,0.,0.,1.);return;}',
    ' gl_FragColor=texture2D(tex,uv);',
    ' #include <tonemapping_fragment>',
    ' #include <colorspace_fragment>',
    '}'].join('\n');
  function initComposite(t) {
    if (!t.ShaderMaterial || !t.WebGLRenderTarget || !t.OrthographicCamera) { PROFILE = PROFILES.completo; return; }
    var mat = new t.ShaderMaterial({ vertexShader: COMP_VS, fragmentShader: COMP_FS, depthTest: false, depthWrite: false,
      uniforms: { tex: { value: null }, fe: { value: new t.Vector2(1, 1) }, fr: { value: new t.Vector2(1, 1) }, off: { value: 0 }, d0: { value: 1.6 } } });
    var quad = new t.Mesh(new t.PlaneGeometry(2, 2), mat);
    quad.frustumCulled = false;
    var sc = new t.Scene(); sc.add(quad);
    R.comp = { mat: mat, scene: sc, cam: new t.OrthographicCamera(-1, 1, 1, -1, 0, 1) };
  }
  /** Margem do buffer além do olho (o deslocamento de cada olho cabe nela). */
  var RT_MARGIN = 0.04;

  /** O callback de desenho do jogo, dentro do Aerion. Desenha nos olhos que o launcher indicou; o jogo não desenha a imagem dele. */
  function visibleObject(item) { return item.visible; }
  function render(renderer, scene, camera) {
    var F = A.frame;
    if(!F.eyeCount)return false;
    if (!ensureRender(renderer)) return renderer.render(scene, camera);
    var tNow = now();
    R.frame++;
    var elapsed = tNow-meter.start;
    if (elapsed >= 2000) {
      var hz = 1000/elapsed;
      AER.rates.game = Math.round(meter.frames*hz);
      AER.rates.bridge = Math.round(meter.packets*hz);
      AER.rates.withHands = Math.round(meter.hands*hz);
      meter.start=tNow; meter.frames=meter.packets=meter.hands=0;
    }
    meter.frames++;
    adapt(renderer, tNow);
    var s = renderer.getSize(tmp.size || (tmp.size = new (T().Vector2)()));
    if (Math.abs(s.x - innerWidth) > 1 || Math.abs(s.y - innerHeight) > 1) renderer.setSize(innerWidth, innerHeight);
    if (!mats()) return;
    for (var j=0;j<F.eyeCount;j++)F.eyes[j].viewFocal=F.eyes[j].focal;
    var left=F.eyes[0],right=F.eyes[1];
    // Somente reutilize um desenho se o launcher pedir visão plana e idêntica.
    var mono=PROFILE.mono && !F.stereo && F.eyeCount===2 && R.comp &&
      !left.offset && !right.offset && left.w===right.w && left.h===right.h &&
      left.focal===right.focal && !left.proj[8] && !left.proj[9] && !right.proj[8] && !right.proj[9] &&
      Math.abs(left.proj[5]*left.h-right.proj[5]*right.h)<0.01 &&
      Math.abs(left.proj[5]*left.h-left.focal*2)<0.01;
    sharpen(renderer, scene, tNow);
    applyFog(scene);
    freezeStatic(scene, tNow);
    scene.updateMatrixWorld();
    headWorld(camera);
    ui.update(tNow, camera);
    ui.visibleThisFrame = ui.scene.children.some(visibleObject);
    var keepScene = scene.matrixWorldAutoUpdate, keepClear = renderer.autoClear, keepScissor = renderer.getScissorTest();
    var cc = renderer.getClearColor(tmp.clear || (tmp.clear = new (T().Color)())), ca = renderer.getClearAlpha();
    var near = camera.near || 0.05, far = PROFILE.far ? Math.min(camera.far || 1000, PROFILE.far + 2) : (camera.far || 1000);
    if (G() && G().sandbox && G().sandbox.active) far = Math.min(camera.far || 1000,87);
    try {
      scene.matrixWorldAutoUpdate = false;          // a cena já foi atualizada uma vez para os dois olhos
      if (mono) {
        var e0 = F.eyes[0];
        RT_MARGIN = Math.max(0.04, Math.abs(e0.offset)*e0.viewFocal/(e0.w*TUNING.convergence)+0.01);
        var wv = e0.w * (1 + 2 * RT_MARGIN), hv = e0.h * (1 + 2 * RT_MARGIN);
        var pw = Math.max(16, Math.round(wv * R.ratio)), ph = Math.max(16, Math.round(hv * R.ratio)), key = pw + 'x' + ph;
        if (R.rtKey !== key) {
          if (R.rt) R.rt.dispose();
          R.rt = new (T().WebGLRenderTarget)(pw, ph, { depthBuffer: true, stencilBuffer: false });
          R.rtKey = key;
        }
        var mc = R.mono;
        mc.matrixWorld.copy(tmp.headM);
        mc.matrixWorldInverse.copy(mc.matrixWorld).invert();
        A.projection(e0.viewFocal, wv, hv, near, far, mc.projectionMatrix.elements);
        mc.projectionMatrixInverse.copy(mc.projectionMatrix).invert();
        mc.layers.mask = camera.layers.mask;
        renderer.setRenderTarget(R.rt);
        renderer.setScissorTest(false);
        renderer.autoClear = true;
        renderer.render(scene, mc);

        R.worldFrames++;
      }
      // fora dos olhos, preto (o launcher desenha a máscara das lentes por cima)
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 1);
      renderer.setViewport(0, 0, innerWidth, innerHeight);
      renderer.clear(true, true, true);
      renderer.setClearColor(cc, ca);
      if (mono) {
        var cp = R.comp, u = cp.mat.uniforms;
        u.tex.value = R.rt.texture;
        u.d0.value = TUNING.convergence;
        R.compFrames++;
      }
      for (var i = 0; i < F.eyeCount; i++) {
        var e = F.eyes[i], ec = R.eyes[i];
        ec.matrixWorld.copy(tmp.headM).multiply(tmp.m2.makeTranslation(e.offset, 0, 0));
        ec.matrixWorldInverse.copy(ec.matrixWorld).invert();
        ec.projectionMatrix.fromArray(e.proj);
        var pm=ec.projectionMatrix.elements;
        pm[10]=-(far+near)/(far-near);pm[14]=-2*far*near/(far-near);
        ec.near=near;ec.far=far;
        ec.projectionMatrixInverse.copy(ec.projectionMatrix).invert();
        ec.layers.mask = camera.layers.mask;
        var y = innerHeight - e.y - e.h;
        renderer.setViewport(e.x, y, e.w, e.h);
        renderer.setScissor(e.x, y, e.w, e.h);
        renderer.setScissorTest(true);
        renderer.autoClear = !mono;
        if (mono) {
          var uu = R.comp.mat.uniforms;
          uu.fe.value.set(2 * e.viewFocal / e.w, 2 * e.viewFocal / e.h);
          uu.fr.value.set(2 * e.viewFocal / (e.w * (1 + 2 * RT_MARGIN)), 2 * e.viewFocal / (e.h * (1 + 2 * RT_MARGIN)));
          uu.off.value = e.offset;
          renderer.render(R.comp.scene, R.comp.cam);
        } else renderer.render(scene, ec);
        if (ui.visibleThisFrame) {
          renderer.autoClear = false;
          if (!mono) renderer.clearDepth();
          renderer.render(ui.scene, ec);
        }
      }
      A.presenting = true;
    } finally {
      scene.matrixWorldAutoUpdate = keepScene;
      renderer.autoClear = keepClear;
      renderer.setScissorTest(keepScissor);
      renderer.setViewport(0, 0, innerWidth, innerHeight);
    }
    if (F.compat) lensMask(); else if (R.mask && !R.mask.hidden) R.mask.hidden = true;
    return true;
  }

  /** Só na ponte 1: a máscara das lentes do LensLayout (a ponte 2 recebe a do launcher por cima). */
  function lensMask() {
    var F = A.frame, c = R.mask;
    if (!c) {
      c = R.mask = document.createElement('canvas');
      c.className = 'aerion-keep'; c.id = 'aerionLensMask';
      c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:2147483646';
      document.body.append(c);
    }
    if (c.hidden) c.hidden = false;
    var key = [innerWidth,innerHeight,F.visor,F.eyes[0].x,F.eyes[0].y,F.eyes[0].w,F.lens.k].join('/');
    if (c.dataset.key === key) return;
    c.dataset.key = key;
    var k = devicePixelRatio || 1; c.width = innerWidth * k; c.height = innerHeight * k;
    var g = c.getContext('2d'); g.setTransform(k, 0, 0, k, 0, 0);
    g.fillStyle = '#000'; g.beginPath(); g.rect(0, 0, innerWidth, innerHeight);
    for (var i = 0; i < F.eyeCount; i++) {
      var e = F.eyes[i], n = 24, first = true;
      var map = function (u, v) { var f = F.lens.s * (1 - F.lens.k * (u * u + v * v)); var x = e.x + e.w / 2 + u * f * e.w / 2, y = e.y + e.h / 2 + v * f * e.h / 2; if (first) { g.moveTo(x, y); first = false; } else g.lineTo(x, y); };
      for (var a = 0; a < n; a++) map(-1 + 2 * a / n, -1);
      for (a = 0; a < n; a++) map(1, -1 + 2 * a / n);
      for (a = 0; a < n; a++) map(1 - 2 * a / n, 1);
      for (a = 0; a < n; a++) map(-1, 1 - 2 * a / n);
      g.closePath();
    }
    g.fill('evenodd');
  }

  // ---------------------------------------------------------------- interface espacial
  var ui = {
    scene: null, panels: [], ready: false,
    blocksHands: function () { return !!(this.modal && this.modal.visible) || !!(kb && kb.open) || !!(chooser && chooser.open); },
    handBusy: function (i) { var p = pointers[i]; return !!(p && (p.hit || (p.down&&p.panel))); }
  };
  var pointers = [null, null, null];
  var kb = null, chooser = null, bar = null, hint = null, hintState = { until: 0, done: false };

  /** Dica das primeiras partidas: como correr com o assistente e onde fica o menu. */
  function drawHint() {
    var W = 900, Hh = 250, g = hint.ctx;
    hint.canvas.width = W; hint.canvas.height = Hh; hint.tex.dispose();
    var t = T(); hint.tex = new t.CanvasTexture(hint.canvas); hint.tex.colorSpace = 'srgb'; hint.mesh.material.map = hint.tex; hint.mesh.material.needsUpdate = true;
    g.fillStyle = 'rgba(12,22,16,0.9)'; roundRect(g, 0, 0, W, Hh, 22); g.fill();
    g.strokeStyle = '#a3bc83'; g.lineWidth = 4; roundRect(g, 2, 2, W - 4, Hh - 4, 22); g.stroke();
    g.textAlign = 'center'; g.textBaseline = 'middle';
    var line = function (txt, size, color, y) {
      for (var px = size; px > 12; px--) { g.font = px + 'px GillaPixel, Silkscreen, monospace'; if (g.measureText(txt).width <= W - 56) break; }
      g.fillStyle = color; g.fillText(txt, W / 2, y);
    };
    if(controls.active){
      line('MENU  /  CONTROLES',34,'#f2e7a3',50);
      line('Aperte o gatilho para fechar a mão.',26,'#e7edcb',108);
      line('No menu, mire e solte o gatilho para escolher.',24,'#e7edcb',148);
      line('Ajuste os botões e o rastreamento em Controles.',22,'#b9caa8',204);
    }else{
    line('LEVANTE A PALMA PARA VER O MENU', 34, '#f2e7a3', 50);
    line('Olhe para baixo e mova uma mão para andar.', 26, '#e7edcb', 108);
    line('Alterne as mãos para correr. Faça pinça para escalar.', 26, '#e7edcb', 148);
    line('Aponte e faça pinça para abrir Salas ou Menu.', 23, '#b9caa8', 204);
    }
    hint.tex.needsUpdate = true; hint.pxW = W; hint.pxH = Hh;
  }

  ui.init = function (t) {
    if (this.ready) return;
    this.ready = true;
    this.scene = new t.Scene();
    this.modal = makePanel(t, 'modal');
    this.bar = bar = makePanel(t, 'bar');
    kb = makePanel(t, 'keyboard'); kb.open = false;
    chooser = makePanel(t, 'chooser'); chooser.open = false;
    hint = makePanel(t, 'hint');
    this.clock=makePanel(t,'clock');
    this.clock.canvas.width=256;this.clock.canvas.height=44;
    for (var i = 0; i < 3; i++) pointers[i] = makePointer(t, i);
    ui.frame = makeFrame(t);
    var dirty = function () { mirror.dirty = true; barState.dirty = true; };
    new MutationObserver(dirty).observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
    document.addEventListener('scroll', dirty, true);
    document.addEventListener('input', dirty, true);
    document.addEventListener('change', dirty, true);
  };

  function material(t, map) {
    return new t.MeshBasicMaterial({ map: map || null, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, side: 2, fog: false });
  }

  function makePanel(t, kind) {
    var canvas = document.createElement('canvas');
    canvas.width = 16; canvas.height = 16;
    var tex = new t.CanvasTexture(canvas);
    tex.colorSpace = 'srgb'; tex.generateMipmaps = true;
    var mesh = new t.Mesh(new t.PlaneGeometry(1, 1), material(t, tex));
    mesh.renderOrder = kind === 'bar' ? 9000 : kind === 'modal' ? 9100 : 9200;
    mesh.frustumCulled = false;
    mesh.visible = false;
    mesh.layers.enableAll();
    ui.scene.add(mesh);
    var p = { kind: kind, canvas: canvas, ctx: canvas.getContext('2d'), tex: tex, mesh: mesh, visible: false, wM: 1, hM: 1, yaw: null, root: null, crop: null, scale: 2 };
    ui.panels.push(p);
    return p;
  }

  function makeFrame(t) {
    var g = new t.Group(), m = new t.MeshBasicMaterial({ color: 0xf2e7a3, transparent: true, opacity: 0.95, depthTest: false, depthWrite: false, toneMapped: false, side: 2, fog: false });
    var bars = [];
    for (var i = 0; i < 4; i++) { var b = new t.Mesh(new t.PlaneGeometry(1, 1), m); b.renderOrder = 9150; b.frustumCulled = false; b.layers.enableAll(); g.add(b); bars.push(b); }
    g.visible = false; ui.scene.add(g);
    return { group: g, bars: bars };
  }

  function makePointer(t, i) {
    var laserM = new t.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, depthTest: false, depthWrite: false, toneMapped: false, side: 2, fog: false });
    var laser = new t.Mesh(new t.PlaneGeometry(1, 1), laserM);
    var dot = new t.Mesh(new t.CircleGeometry(1, 20), material(t));
    dot.material.color.set(0xffffff);
    for (var o of [laser, dot]) { o.renderOrder = 9300; o.frustumCulled = false; o.visible = false; o.layers.enableAll(); ui.scene.add(o); }
    return { i: i, laser: laser, dot: dot, hit: null, down: false, downAt: 0, downDir: null, el: null, panel: null, uvStart: null, scroll: null, range: null, lastClick: 0, hoverEl: null };
  }

  // -------- leitura dos painéis DOM do jogo
  var MODALS = ['#boot', '#graphicsCompatibilityError', '#nameScreen', '#roomInvitation', '#appUpdateModal', '#computerPanel', '#sandboxOnline', '#appearancePanel',
    '#monsterChooser', '#cover', '#tagsPanel', '#textChatPanel', '#sandboxToolsPanel', '#caveInventory', '#creatorCamera', '#sandboxHelp',
    '#accessoryHelp', '#tutorial', '[role=dialog]', '[aria-modal=true]'];
  var CONTAINERS = MODALS.slice(0,-2).join(',');
  var NEVER = '#shiftMonsterBtn,#revealMonsterBtn,#sandboxShiftBtn,#vrSetup,#vrLaunchPanel,#handSetup,#handDock,#homeVRButton,#vrStereoHUD,#touch-surface,#mobileControls,#aerionLensMask,#grabBtn,#onlinePartTargets,#partTargets,#releaseGillaBtn,#ripBtn,#throwBtn,#smashBtn,#crushStrike,#testRelease,#sandboxProp,#rotBladeControls,#swimUp,#swimDown';
  var BAR_SKIP = NEVER + ',#actions,#voiceIndicator,#voiceTalk,#orbitMenu,#menuToggle';
  var STATUS = ['#matchHUD', '#caveStatus', '#protectionBadge', '#interactionHint p', '#testMessage', '#onlinePullHint', '#gillaReveals'];

  function shown(el) {
    if (!el || !el.isConnected || el.hidden) return false;
    if (el.closest(NEVER)) return false;
    var cs = getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    var r = el.getBoundingClientRect();
    return r.width > 4 && r.height > 4 && el.getClientRects().length > 0;
  }

  /** O painel do jogo que está por cima agora (o de maior z-index entre os visíveis). */
  function topModal() {
    var best = null, bestZ = -Infinity;
    for (var s = 0; s < MODALS.length; s++) {
      var list = document.querySelectorAll(MODALS[s]);
      for (var k = 0; k < list.length; k++) {
        var el = list[k];
        if (el.parentElement && el.parentElement.closest && el.parentElement.closest(CONTAINERS)) continue;
        if (!shown(el)) continue;
        var z = zOf(el);
        if (z > bestZ) { best = el; bestZ = z; }
      }
    }
    return best;
  }
  function zOf(el) { var z = 0; for (var e = el; e && e !== document.body; e = e.parentElement) { var v = parseInt(getComputedStyle(e).zIndex, 10); if (isFinite(v)) z = Math.max(z, v); } return z; }

  /** Recorte do painel: a união dos filhos visíveis (o fundo de tela cheia de `#cover`, `#nameScreen`... não entra). */
  function cropOf(root) {
    var r = root.getBoundingClientRect();
    var x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, n = 0;
    var bg = getComputedStyle(root).backgroundColor, full = r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9;
    if (full) for (var c = root.firstElementChild; c; c = c.nextElementSibling) {
      if (!shown(c)) continue;
      var q = c.getBoundingClientRect();
      x0 = Math.min(x0, q.left); y0 = Math.min(y0, q.top); x1 = Math.max(x1, q.right); y1 = Math.max(y1, q.bottom); n++;
    }
    if (!n) { x0 = r.left; y0 = r.top; x1 = r.right; y1 = r.bottom; }
    var pad = n ? 10 : 0;
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad); x1 = Math.min(innerWidth, x1 + pad); y1 = Math.min(innerHeight, y1 + pad);
    // o que rola: a seta de "tem mais" aparece embaixo do painel
    var sc = null;
    for (var e = root; e; e = e.firstElementChild && shown(e.firstElementChild) ? e.firstElementChild : null) {
      if (e.scrollHeight > e.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(e).overflowY)) { sc = e; break; }
      if (e !== root && e.parentElement !== root) break;
    }
    return { x: x0, y: y0, w: Math.max(8, x1 - x0), h: Math.max(8, y1 - y0), scroller: sc };
  }

  // -------- rasterizador DOM → canvas (só o que os painéis do jogo usam: caixas, bordas, texto, campos, imagens, canvas, svg)
  var range = document.createRange();
  var svgCache = new Map();
  var mirror = { dirty: true, at: 0, root: null };

  function parsePx(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function firstColor(img) { var m = /(rgba?\([^)]*\)|#[0-9a-f]{3,8})/i.exec(img || ''); return m ? m[1] : null; }
  function roundRect(g, x, y, w, h, r) { r = Math.max(0, Math.min(r, w / 2, h / 2)); g.beginPath(); if (g.roundRect) g.roundRect(x, y, w, h, r); else g.rect(x, y, w, h); }
  function transparent(c) { return !c || c === 'transparent' || /rgba\([^)]*,\s*0\)$/.test(c); }

  function rasterize(p, root, crop) {
    var scale = Math.min(2.2, 2048 / Math.max(crop.w, crop.h));
    var W = Math.ceil(crop.w * scale), H = Math.ceil(crop.h * scale);
    if (p.canvas.width !== W || p.canvas.height !== H) {
      p.canvas.width = W; p.canvas.height = H;
      p.tex.dispose();                                   // tamanho novo: a textura antiga sai da GPU
      var t = T(); p.tex = new t.CanvasTexture(p.canvas); p.tex.colorSpace = 'srgb'; p.tex.anisotropy = TUNING.anisotropy; p.mesh.material.map = p.tex; p.mesh.material.needsUpdate = true;
    }
    var g = p.ctx;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, W, H);
    g.setTransform(scale, 0, 0, scale, -crop.x * scale, -crop.y * scale);
    g.fillStyle = 'rgba(8,14,10,0.92)'; roundRect(g, crop.x, crop.y, crop.w, crop.h, 6); g.fill();
    paint(g, root, 1, true);
    var sc = crop.scroller;
    if (sc && sc.scrollTop + sc.clientHeight < sc.scrollHeight - 4) {
      // mais conteúdo abaixo: pinça e arraste para cima
      var cx = crop.x + crop.w / 2, by = crop.y + crop.h - 14;
      g.globalAlpha = 0.9; g.fillStyle = '#f2e7a3';
      g.beginPath(); g.moveTo(cx - 14, by - 8); g.lineTo(cx + 14, by - 8); g.lineTo(cx, by + 6); g.closePath(); g.fill();
      g.globalAlpha = 1;
    }
    p.tex.needsUpdate = true;
    p.scale = scale;
  }

  function paint(g, el, alpha, isRoot) {
    if (el.nodeType !== 1 || el.hidden || el.id === 'aerionLensMask') return;
    var cs = getComputedStyle(el);
    if (cs.display === 'none') return;
    var a = isRoot ? alpha : alpha * parseFloat(cs.opacity || '1');
    if (a <= 0.01) return;
    var r = el.getBoundingClientRect();
    var visible = cs.visibility !== 'hidden';
    var tag = el.tagName;
    g.globalAlpha = a;
    if (visible && r.width > 0 && r.height > 0) box(g, el, cs, r);
    if (visible && (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'IMG' || tag === 'CANVAS' || tag === 'svg' || tag === 'VIDEO')) { replaced(g, el, cs, r, tag); return; }
    var clip = cs.overflowX !== 'visible' || cs.overflowY !== 'visible';
    if (clip) { g.save(); g.beginPath(); g.rect(r.left, r.top, r.width, r.height); g.clip(); }
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) { if (visible) text(g, n, cs, a); }
      else if (n.nodeType === 1) paint(g, n, a, false);
    }
    if (clip) g.restore();
  }

  function box(g, el, cs, r) {
    var rad = parsePx(cs.borderTopLeftRadius);
    var bg = cs.backgroundColor;
    if (transparent(bg) && /gradient/.test(cs.backgroundImage)) bg = firstColor(cs.backgroundImage);
    if (!transparent(bg)) { g.fillStyle = bg; roundRect(g, r.left, r.top, r.width, r.height, rad); g.fill(); }
    var bw = parsePx(cs.borderTopWidth) || parsePx(cs.borderLeftWidth);
    if (bw > 0 && cs.borderTopStyle !== 'none' && !transparent(cs.borderTopColor)) {
      g.strokeStyle = cs.borderTopColor; g.lineWidth = bw;
      roundRect(g, r.left + bw / 2, r.top + bw / 2, r.width - bw, r.height - bw, Math.max(0, rad - bw / 2)); g.stroke();
    }
  }

  function font(cs) { return (cs.fontStyle === 'italic' ? 'italic ' : '') + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily; }
  function transform(t, cs) {
    var tt = cs.textTransform;
    return tt === 'uppercase' ? t.toUpperCase() : tt === 'lowercase' ? t.toLowerCase() : tt === 'capitalize' ? t.replace(/\b\w/g, function (c) { return c.toUpperCase(); }) : t;
  }
  function setFont(g, cs) {
    g.font = font(cs); g.textBaseline = 'alphabetic';
    try { g.letterSpacing = cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing; } catch (e) { }
  }
  function drawLine(g, s, x, rect) {
    var m = g.measureText('Mg'), asc = m.fontBoundingBoxAscent || m.actualBoundingBoxAscent || 8, desc = m.fontBoundingBoxDescent || 2;
    g.fillText(s, x, rect.top + (rect.height - asc - desc) / 2 + asc);
  }

  function text(g, node, cs, a) {
    var raw = node.nodeValue;
    if (!raw || !/\S/.test(raw)) return;
    var pre = /^pre/.test(cs.whiteSpace);
    var s = transform(pre ? raw : raw.replace(/\s+/g, ' '), cs);
    range.selectNodeContents(node);
    var rects = range.getClientRects();
    if (!rects.length) return;
    setFont(g, cs);
    g.fillStyle = cs.color; g.globalAlpha = a;
    if (rects.length === 1) { drawLine(g, s.trim(), rects[0].left, rects[0]); return; }
    // várias linhas: as palavras vão enchendo cada retângulo de linha, na ordem
    var words = s.trim().split(' '), wi = 0;
    for (var k = 0; k < rects.length && wi < words.length; k++) {
      var rc = rects[k], line = words[wi++];
      while (wi < words.length && g.measureText(line + ' ' + words[wi]).width <= rc.width + 2) line += ' ' + words[wi++];
      drawLine(g, line, rc.left, rc);
    }
  }

  function replaced(g, el, cs, r, tag) {
    if (tag === 'IMG') { if (el.complete && el.naturalWidth) try { g.drawImage(el, r.left, r.top, r.width, r.height); } catch (e) { } return; }
    if (tag === 'CANVAS') { if (el.width && el.height && el !== (G() && G().renderer && G().renderer.domElement)) try { g.drawImage(el, r.left, r.top, r.width, r.height); } catch (e) { } return; }
    if (tag === 'svg') { svg(g, el, cs, r); return; }
    if (tag === 'VIDEO') return;
    var type = (el.type || '').toLowerCase();
    var pl = parsePx(cs.paddingLeft);
    setFont(g, cs);
    if (tag === 'INPUT' && (type === 'checkbox' || type === 'radio')) {
      var sz = Math.min(r.width, r.height), cx = r.left + r.width / 2, cy = r.top + r.height / 2;
      g.strokeStyle = cs.accentColor && cs.accentColor !== 'auto' ? cs.accentColor : '#cfe698'; g.lineWidth = 2;
      roundRect(g, cx - sz / 2 + 1, cy - sz / 2 + 1, sz - 2, sz - 2, type === 'radio' ? sz / 2 : 3); g.stroke();
      if (el.checked) { g.fillStyle = g.strokeStyle; roundRect(g, cx - sz / 4, cy - sz / 4, sz / 2, sz / 2, type === 'radio' ? sz / 4 : 2); g.fill(); }
      return;
    }
    if (tag === 'INPUT' && type === 'range') {
      var min = +el.min || 0, max = +el.max || 100, v = (+el.value - min) / Math.max(1e-6, max - min);
      var ty = r.top + r.height / 2;
      g.fillStyle = 'rgba(255,255,255,0.25)'; roundRect(g, r.left, ty - 3, r.width, 6, 3); g.fill();
      g.fillStyle = cs.accentColor && cs.accentColor !== 'auto' ? cs.accentColor : '#c5dda4'; roundRect(g, r.left, ty - 3, r.width * v, 6, 3); g.fill();
      g.beginPath(); g.arc(r.left + r.width * v, ty, Math.min(10, r.height / 2), 0, Math.PI * 2); g.fill();
      return;
    }
    var value = tag === 'SELECT' ? ((el.options[el.selectedIndex] || {}).text || '') + '  ▾'
      : (type === 'password' ? '•'.repeat(el.value.length) : el.value);
    if (tag === 'INPUT' && (type === 'button' || type === 'submit')) { g.fillStyle = cs.color; g.textAlign = 'center'; drawLine(g, transform(value, cs), r.left + r.width / 2, r); g.textAlign = 'left'; return; }
    var placeholder = !value && el.placeholder;
    g.fillStyle = placeholder ? 'rgba(200,210,190,0.55)' : cs.color;
    g.save(); g.beginPath(); g.rect(r.left, r.top, r.width, r.height); g.clip();
    drawLine(g, placeholder ? el.placeholder : transform(value, cs), r.left + pl, { top: r.top, height: tag === 'TEXTAREA' ? Math.min(r.height, parsePx(cs.lineHeight) || 20) + parsePx(cs.paddingTop) * 2 : r.height });
    g.restore();
  }

  function svg(g, el, cs, r) {
    var key = el.outerHTML + '|' + cs.color;
    var hit = svgCache.get(key);
    if (!hit) {
      if (svgCache.size > 80) svgCache.clear();
      var clone = el.cloneNode(true);
      clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
      clone.setAttribute('width', Math.ceil(r.width)); clone.setAttribute('height', Math.ceil(r.height));
      var src = new XMLSerializer().serializeToString(clone).replace(/currentColor/g, cs.color);
      var img = new Image();
      hit = { img: img, ok: false };
      img.onload = function () { hit.ok = true; mirror.dirty = true; barState.dirty = true; };
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(src);
      svgCache.set(key, hit);
    }
    if (hit.ok) try { g.drawImage(hit.img, r.left, r.top, r.width, r.height); } catch (e) { }
  }

  // -------- colocação no espaço
  /** Largura (m) que ocupa a fração `frac` da abertura horizontal do olho, a `dist` metros. */
  function fitWidth(dist, frac) {
    var fov=Math.PI;
    for(var j=0;j<A.frame.eyeCount;j++){
      var e=A.frame.eyes[j], m=e.proj;
      fov=Math.min(fov,2*Math.atan(Math.max(.1,(1-Math.abs(m[8]))/m[0]-Math.abs(e.offset)/dist)));
    }
    return 2 * dist * Math.tan(Math.min(1.2, frac * fov) / 2);
  }
  function fitHeight(dist, frac) {
    var fov=Math.PI;
    for(var j=0;j<A.frame.eyeCount;j++){
      var e=A.frame.eyes[j],m=e.proj;
      fov=Math.min(fov,2*Math.atan(Math.max(.1,(1-Math.abs(m[9]))/m[5])));
    }
    return 2 * dist * Math.tan(Math.min(1.2, frac * fov) / 2);
  }
  function cameraYaw() { tmp.v.set(0, 0, -1).applyQuaternion(tmp.headQ); return Math.atan2(-tmp.v.x, -tmp.v.z); }
  function angleDiff(a, b) { var d = a - b; while (d > Math.PI) d -= 2 * Math.PI; while (d < -Math.PI) d += 2 * Math.PI; return d; }

  /** Painel à frente da cabeça; a direção só acompanha quando a pessoa se vira bem para o lado. */
  function place(p, wM, hM, dist, drop, pitch, follow) {
    var yaw = cameraYaw();
    if (p.yaw === null) p.yaw = yaw;
    var d = angleDiff(yaw, p.yaw);
    if (Math.abs(d) > follow) p.yaw += d * 0.08;
    var m = p.mesh;
    m.scale.set(wM, hM, 1);
    m.position.set(-Math.sin(p.yaw) * dist, drop, -Math.cos(p.yaw) * dist).add(tmp.headP);
    m.rotation.set(pitch, p.yaw, 0, 'YXZ');
    m.updateMatrixWorld(true);
    p.wM = wM; p.hM = hM;
  }

  // -------- barra de ações (botões soltos do HUD do jogo) e linha de status
  var barUntil=0, palmAt=0;
  var barState = { dirty: true, at: 0, items: [], key: '' };
  function collectBar(modalRoot) {
    var items = [], list = document.querySelectorAll('body button, body [role=button]');
    var priority=document.querySelectorAll('#voteShortcuts button');
    for(var h=0;h<priority.length;h++)if(shown(priority[h])&&!priority[h].disabled)
      items.push({el:priority[h],label:priority[h].innerText.slice(0,24),button:true});
    // O launcher 4.21.3 não envia a ação de abrir o menu do jogo.
    var pull=document.getElementById('gillaCam');
    if(pull&&R.started)items.push({el:pull,label:'Câmera',button:true});
    const stop=document.getElementById('stopPortable');
    if(stop&&!stop.hidden&&R.started)items.push({el:stop,label:'Parar e salvar',button:true});
    var menu = document.getElementById('menuToggle');
    if (menu && !menu.disabled && R.started && items.length<8)
      items.push({el:menu,label:'Menu',button:true});
    for (var k = 0; k < list.length && items.length < 14; k++) {
      var el = list[k];
      if (el.closest('#mobileActions,#voteShortcuts,#onlinePartTargets') || el.disabled || (modalRoot && modalRoot.contains(el)) || el.closest(BAR_SKIP)) continue;
      if (el.closest(CONTAINERS)) continue;
      if (!shown(el)) continue;
      var label = el.id==='computerEnter' ? 'Salas' : (el.innerText || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
      if (!label) continue;
      items.push({ el: el, label: label.slice(0, 26), button: true });
    }
    for (var s = 0; s < STATUS.length; s++) {
      var e2 = document.querySelector(STATUS[s]);
      if (e2 && shown(e2) && (!modalRoot || !modalRoot.contains(e2))) {
        var tx = (e2.innerText || '').replace(/\s+/g, ' ').trim();
        if (tx) items.push({ el: e2, label: tx.slice(0, 60), button: false });
      }
    }
    return items;
  }
  function drawBar(items) {
    var W = 1024, chipH = 76, gap = 12, rows = [], row = [], x = 0, g = bar.ctx;
    g.font = '24px GillaPixel, Silkscreen, monospace';
    for (var i = 0; i < items.length; i++) {
      var w = Math.min(W, g.measureText(items[i].label).width + 48);
      if (x + w > W && row.length) { rows.push(row); row = []; x = 0; }
      row.push({ item: items[i], w: w }); x += w + gap;
    }
    if (row.length) rows.push(row);
    var H = Math.max(1, rows.length) * (chipH + gap);
    if (bar.canvas.width !== W || bar.canvas.height !== H) { bar.canvas.width = W; bar.canvas.height = H; bar.tex.dispose(); var t = T(); bar.tex = new t.CanvasTexture(bar.canvas); bar.tex.colorSpace = 'srgb'; bar.mesh.material.map = bar.tex; bar.mesh.material.needsUpdate = true; }
    g = bar.ctx; g.clearRect(0, 0, W, H); g.font = '24px GillaPixel, Silkscreen, monospace'; g.textBaseline = 'middle';
    bar.hits = [];
    for (var r = 0; r < rows.length; r++) {
      var tw = rows[r].reduce(function (s, c) { return s + c.w + gap; }, -gap), cx = (W - tw) / 2, y = r * (chipH + gap);
      for (var c = 0; c < rows[r].length; c++) {
        var ch = rows[r][c], it = ch.item;
        g.fillStyle = it.button ? 'rgba(25,44,32,0.94)' : 'rgba(10,18,14,0.82)'; roundRect(g, cx, y, ch.w, chipH, 10); g.fill();
        g.strokeStyle = it.button ? '#a3bc83' : '#55704a'; g.lineWidth = 3; roundRect(g, cx + 1.5, y + 1.5, ch.w - 3, chipH - 3, 10); g.stroke();
        g.fillStyle = it.button ? '#e7edcb' : '#b9caa8'; g.textAlign = 'center'; g.fillText(it.label, cx + ch.w / 2, y + chipH / 2 + 1);
        if (it.button) bar.hits.push({ x: cx, y: y, w: ch.w, h: chipH, el: it.el });
        cx += ch.w + gap;
      }
    }
    bar.tex.needsUpdate = true;
    bar.pxW = W; bar.pxH = H;
  }

  // -------- teclado do próprio jogo (só na ponte 1; na ponte 2 também usamos o teclado espacial)
  var KEYS = ['1234567890', 'QWERTYUIOP', 'ASDFGHJKL', 'ZXCVBNM-_', ['⌫', 'ESPAÇO', 'CANCELAR', 'OK']];
  function drawKeyboard() {
    var W = 1100, H = 560, g = kb.ctx;
    if (kb.canvas.width !== W) { kb.canvas.width = W; kb.canvas.height = H; kb.tex.dispose(); var t = T(); kb.tex = new t.CanvasTexture(kb.canvas); kb.tex.colorSpace = 'srgb'; kb.mesh.material.map = kb.tex; kb.mesh.material.needsUpdate = true; }
    g.clearRect(0, 0, W, H);
    g.fillStyle = 'rgba(12,22,16,0.95)'; roundRect(g, 0, 0, W, H, 18); g.fill();
    g.strokeStyle = '#a3bc83'; g.lineWidth = 4; roundRect(g, 2, 2, W - 4, H - 4, 18); g.stroke();
    g.textBaseline = 'middle'; g.textAlign = 'left'; g.fillStyle = '#b9caa8'; g.font = '24px GillaPixel, Silkscreen, monospace';
    g.fillText(kb.title || 'Digite', 30, 34);
    g.fillStyle = '#0b180f'; roundRect(g, 26, 58, W - 52, 66, 10); g.fill();
    g.fillStyle = '#eef7e8'; g.font = '34px GillaPixel, Silkscreen, monospace'; g.fillText(kb.value + '|', 44, 92);
    kb.hits = [];
    g.textAlign = 'center'; g.font = '28px GillaPixel, Silkscreen, monospace';
    for (var r = 0; r < KEYS.length; r++) {
      var row = typeof KEYS[r] === 'string' ? KEYS[r].split('') : KEYS[r];
      var kw = r === 4 ? 248 : 96, gap = 10, tw = row.length * kw + (row.length - 1) * gap, x = (W - tw) / 2, y = 142 + r * 82;
      for (var c = 0; c < row.length; c++) {
        var key = row[c];
        var hov = kb.hover === key;
        g.fillStyle = hov ? '#3d5b35' : key === 'OK' ? '#c5dea5' : 'rgba(35,60,41,0.96)'; roundRect(g, x, y, kw, 70, 10); g.fill();
        g.fillStyle = key === 'OK' ? '#142314' : '#e7edcb'; g.fillText(key, x + kw / 2, y + 36);
        kb.hits.push({ x: x, y: y, w: kw, h: 70, key: key });
        x += kw + gap;
      }
    }
    kb.tex.needsUpdate = true; kb.pxW = W; kb.pxH = H;
  }
  function openKeyboard(opt) {
    return new Promise(function (resolve) {
      kb.open = true; kb.title = opt.title; kb.value = String(opt.value || '').slice(0, opt.max); kb.max = opt.max; kb.code = opt.kind === 'code';
      kb.resolve = resolve; kb.yaw = null; drawKeyboard();
    });
  }
  function keyboardKey(key) {
    if (key === 'OK' || key === 'CANCELAR') { kb.open = false; var r = kb.resolve; kb.resolve = null; r && r(key === 'OK' ? kb.value : null); return; }
    if (key === '⌫') kb.value = kb.value.slice(0, -1);
    else if (key === 'ESPAÇO') { if (!kb.code && kb.value.length < kb.max) kb.value += ' '; }
    else if (kb.value.length < kb.max) kb.value += kb.code ? key : key.toLowerCase();
    drawKeyboard();
  }

  // -------- lista de opções para <select>
  function openChooser(sel) {
    chooser.open = true; chooser.sel = sel; chooser.yaw = null;
    var opts = Array.prototype.filter.call(sel.options, function (o) { return !o.disabled; }).slice(0, 12);
    var W = 900, rowH = 74, H = 90 + opts.length * (rowH + 8), g = chooser.ctx;
    chooser.canvas.width = W; chooser.canvas.height = H; chooser.tex.dispose();
    var t = T(); chooser.tex = new t.CanvasTexture(chooser.canvas); chooser.tex.colorSpace = 'srgb'; chooser.mesh.material.map = chooser.tex; chooser.mesh.material.needsUpdate = true;
    g.fillStyle = 'rgba(12,22,16,0.96)'; roundRect(g, 0, 0, W, H, 18); g.fill();
    g.strokeStyle = '#a3bc83'; g.lineWidth = 4; roundRect(g, 2, 2, W - 4, H - 4, 18); g.stroke();
    g.font = '24px GillaPixel, Silkscreen, monospace'; g.textBaseline = 'middle'; g.fillStyle = '#b9caa8'; g.textAlign = 'center';
    g.fillText(labelOf(sel) || 'Escolha', W / 2, 44);
    chooser.hits = [];
    for (var i = 0; i < opts.length; i++) {
      var y = 84 + i * (rowH + 8), on = opts[i].selected;
      g.fillStyle = on ? '#c5dea5' : 'rgba(35,60,41,0.96)'; roundRect(g, 30, y, W - 60, rowH, 10); g.fill();
      g.fillStyle = on ? '#142314' : '#e7edcb'; g.fillText(opts[i].text.slice(0, 48), W / 2, y + rowH / 2 + 1);
      chooser.hits.push({ x: 30, y: y, w: W - 60, h: rowH, opt: opts[i] });
    }
    chooser.tex.needsUpdate = true; chooser.pxW = W; chooser.pxH = H;
  }

  // -------- ponteiros (raio do launcher → painel → elemento do DOM)
  function intersect(p, origin, dir) {
    if (!p.mesh.visible) return null;
    var m = p.mesh, inv = tmp.inv || (tmp.inv = new (T().Matrix4)());
    if (!tmp.io) { tmp.io = new (T().Vector3)(); tmp.id = new (T().Vector3)(); }
    inv.copy(m.matrixWorld).invert();
    var o = tmp.io.copy(origin).applyMatrix4(inv), d = tmp.id.copy(origin).add(dir).applyMatrix4(inv).sub(o);
    if (Math.abs(d.z) < 1e-6) return null;
    var s = -o.z / d.z;
    if (s <= 0) return null;
    var x = o.x + d.x * s, y = o.y + d.y * s;
    if (x < -0.5 || x > 0.5 || y < -0.5 || y > 0.5) return null;
    var hit = p.hitObj || (p.hitObj = {});
    hit.panel = p; hit.u = x + 0.5; hit.v = 0.5 - y; hit.dist = s;
    return hit;
  }

  function clientOf(hit, out) {
    var p = hit.panel;
    out = out || {};
    if (p.kind === 'modal') { out.x = p.crop.x + hit.u * p.crop.w; out.y = p.crop.y + hit.v * p.crop.h; }
    else { out.x = hit.u * p.pxW; out.y = hit.v * p.pxH; }
    return out;
  }

  var INTERACTIVE = { BUTTON: 1, A: 1, INPUT: 1, SELECT: 1, TEXTAREA: 1, LABEL: 1, SUMMARY: 1 };
  function interactiveOf(el, root) {
    for (var e = el; e && e !== root && e !== document.body; e = e.parentElement) {
      if (INTERACTIVE[e.tagName] || e.onclick || e.getAttribute('role') === 'button' || e.onpointerdown) return e;
    }
    return null;
  }
  /** Elemento do painel em (x, y) da página; se outra camada do HUD estiver por cima, procura dentro do painel. */
  function pick(root, x, y) {
    var el = document.elementFromPoint(x, y);
    if (el && root.contains(el)) return el;
    var best = null, all = root.querySelectorAll('*');
    for (var k = 0; k < all.length; k++) {
      var r = all[k].getBoundingClientRect();
      if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom && r.width > 0) best = all[k];
    }
    return best;
  }
  function scrollerOf(el, root) {
    for (var e = el; e && e !== document.body; e = e.parentElement) {
      var cs = getComputedStyle(e);
      if ((cs.overflowY === 'auto' || cs.overflowY === 'scroll') && e.scrollHeight > e.clientHeight + 2) return e;
      if (e === root) break;
    }
    return null;
  }
  function labelOf(el) {
    if (el.id) { var l = document.querySelector('label[for="' + el.id + '"]'); if (l) return l.innerText.trim(); }
    var p = el.closest('label'); if (p) return p.innerText.trim();
    return el.getAttribute('aria-label') || el.placeholder || el.title || '';
  }

  function fire(el, type, x, y, i) {
    var o = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, pointerId: 9000 + i, pointerType: 'touch', isPrimary: i === 0, button: 0, buttons: type === 'pointerup' || type === 'mouseup' ? 0 : 1 };
    try { el.dispatchEvent(/^pointer/.test(type) ? new PointerEvent(type, o) : new MouseEvent(type, o)); } catch (e) { console.error('[aerion] evento', type, e); }
  }

  var TEXT_TYPES = { text: 1, search: 1, email: 1, url: 1, tel: 1, number: 1, password: 1, '': 1 };
  AER.editCode=editText;
  async function editText(el) {
    var kind = el.type === 'number' ? 'number' : /code|codigo|room/i.test(el.id + el.name) ? 'code' : /name|nick|nome/i.test(el.id + el.name + el.autocomplete) ? 'name' : 'text';
    var max = el.maxLength > 0 ? Math.min(el.maxLength, 200) : 64;
    var opt = { id: (el.id || 'campo').replace(/[^A-Za-z0-9_-]/g, ''), title: labelOf(el) || 'Digite', value: el.value, max: max, kind: kind };
    if(el.id==='cpCode')opt.title='Código da sala';
    var value = await openKeyboard(opt);
    if (value === null || value === undefined || !el.isConnected) return;
    if (getComputedStyle(el).textTransform === 'uppercase') value = value.toUpperCase();
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value.slice(0, max));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    if(el.id==='cpCode'&&value.trim())document.getElementById('cpJoin').click();
    mirror.dirty = true;
  }

  function setRange(el, u, final) {
    var r = el.getBoundingClientRect(), min = +el.min || 0, max = +el.max || 100, step = +el.step || 1;
    var x = Math.max(0, Math.min(1, (u - r.left) / Math.max(1, r.width)));
    var v = Math.round((min + x * (max - min)) / step) * step;
    if (String(v) !== el.value) { el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }
    if (final) el.dispatchEvent(new Event('change', { bubbles: true }));
    mirror.dirty = true;
  }

  function activate(el, x, y) {
    var tag = el.tagName, type = (el.type || '').toLowerCase();
    if ((tag === 'INPUT' && TEXT_TYPES[type] && !el.readOnly && !el.disabled) || tag === 'TEXTAREA') { editText(el); return; }
    if (tag === 'SELECT') { if (!el.disabled) openChooser(el); return; }
    if (tag === 'INPUT' && type === 'range') return;
    if (el.disabled) { A.sfx('error'); return; }
    el.click();
  }

  function worldTap(dirWorld) {
    // o raio do launcher sai do centro da cabeça: projetado na câmera do jogo, é o ponto da tela que um toque teria
    var cam = G() && G().camera;
    if (!cam || !window.__AERtap) return false;
    var p = tmp.headP.clone().addScaledVector(dirWorld, 8).project(cam);
    if (!(p.z < 1) || Math.abs(p.x) > 1.05 || Math.abs(p.y) > 1.05) return false;
    window.__AERtap((p.x + 1) / 2 * innerWidth, (1 - p.y) / 2 * innerHeight);
    return true;
  }

  function pointerRelease(i, cancel) {
    var P = pointers[i];
    if (!P || !P.down) return;
    if(P.panel?.kind==='camera')G()?.creatorCamera.portable.release(i,cancel,P.hit?.panel===P.panel?clientOf(P.hit):null);
    if (P.el && P.fired) { fire(P.el, cancel ? 'pointercancel' : 'pointerup', P.cx, P.cy, i); if (!cancel) fire(P.el, 'mouseup', P.cx, P.cy, i); }
    if (P.range && !cancel) setRange(P.range, P.cx, true);
    P.down = false; P.el = null; P.fired = false; P.scroll = null; P.range = null;
  }

  function updatePointer(i, hand, panels, tNow) {
    var P = pointers[i], t = T();
    if (hands[i]?.grabbing) {
      pointerRelease(i,true); P.hit = null; P.laser.visible = P.dot.visible = false;
      return;
    }
    if (!P.v) P.v = { dir: new t.Vector3(), from: new t.Vector3(), to: new t.Vector3(), seg: new t.Vector3(), x: new t.Vector3(), z: new t.Vector3(), m: new t.Matrix4(), c: { x: 0, y: 0 } };
    var V = P.v;
    var dirW = V.dir.set(hand.ray.d[0], hand.ray.d[1], hand.ray.d[2]).applyQuaternion(tmp.headQ).normalize();
    var best = null;
    for (var k = 0; k < panels.length; k++) { var h = intersect(panels[k], tmp.headP, dirW); if (h && (!best || h.dist < best.dist)) best = h; }
    if (best) { var bh = P.best || (P.best = {}); bh.panel = best.panel; bh.u = best.u; bh.v = best.v; bh.dist = best.dist; best = bh; }
    P.hit = best;
    var pinch = hand.pinch && (i===2 || !AER.gestures.hands[i].closed);
    // laser: do começo visível do ponteiro até o painel
    var from = V.from.set(hand.ray.o[0], hand.ray.o[1], hand.ray.o[2]).applyMatrix4(tmp.headM);
    if (best) {
      var to = best.panel.mesh.localToWorld(V.to.set(best.u - 0.5, 0.5 - best.v, 0));
      var len = from.distanceTo(to);
      P.laser.visible = len > 0.03;
      P.laser.position.copy(from).add(to).multiplyScalar(0.5);
      P.laser.scale.set(0.004, len, 1);
      // a faixa do laser fica de frente para a cabeça (senão some quando vista de lado)
      var yv = V.seg.copy(to).sub(from).normalize();
      var zv = V.z.copy(tmp.headP).sub(P.laser.position);
      var xv = V.x.crossVectors(yv, zv);
      if (xv.lengthSq() > 1e-10) { xv.normalize(); zv.crossVectors(xv, yv); P.laser.quaternion.setFromRotationMatrix(V.m.makeBasis(xv, yv, zv)); }
      else P.laser.quaternion.setFromUnitVectors(tmp.yAxis, yv);
      P.laser.updateMatrixWorld(true);
      P.dot.visible = true;
      P.dot.position.copy(to);
      P.dot.quaternion.copy(best.panel.mesh.quaternion);
      P.dot.scale.setScalar(pinch ? 0.006 : 0.009);
      P.dot.material.color.set(pinch ? 0xf2e7a3 : 0xffffff);
      P.dot.updateMatrixWorld(true);
    } else { P.laser.visible = false; P.dot.visible = false; }

    var c = best ? clientOf(best, V.c) : null;
    // pinça começando
    if (pinch && !P.down) {
      P.wallPinch=false;
      if (tNow - P.lastClick < 160) return;                 // nada de clique duplo sem querer
      P.down = true; P.downAt = tNow; P.downDir = dirW.clone(); P.panel = best && best.panel; P.fired = false;
      if(P.panel?.kind==='camera'){
        G().creatorCamera.portable.press(i,c,tmp.headP,dirW);
        return;
      }
      P.cx = c ? c.x : 0; P.cy = c ? c.y : 0; P.startY = P.cy;
      // a barra se reorganiza quando o HUD muda: o botão é o que estava embaixo da pinça quando ela começou
      var bh0 = best && best.panel.kind === 'bar' ? hitIn(bar.hits, c) : null;
      P.barEl = bh0 ? bh0.el : null;
      P.dragPart=!!(P.barEl && (P.barEl.dataset.part || P.barEl.closest('#onlinePartTargets')));
      if(P.dragPart){
        P.el=P.barEl;P.fired=true;P.startX=c.x;P.startY=c.y;
        P.jx=hand.joints[0];P.jy=hand.joints[1];
        fire(P.el,'pointerdown',c.x,c.y,i);
      }
      if (best && best.panel.kind === 'modal') {
        var raw = pick(mirror.root, c.x, c.y);
        var el = raw && (interactiveOf(raw, mirror.root) || raw);
        P.el = el; P.raw = raw;
        if (el) {
          fire(el, 'pointerdown', c.x, c.y, i); fire(el, 'mousedown', c.x, c.y, i); P.fired = true;
          if (el.tagName === 'INPUT' && el.type === 'range') { P.range = el; setRange(el, c.x, false); }
          P.scrollEl = scrollerOf(raw, mirror.root);
        }
      }
      return;
    }
    if (pinch && P.down) {
      if(P.panel?.kind==='camera'){G().creatorCamera.portable.hold(i,tmp.headP,dirW);return}
      if(hands[i]?.grip)P.wallPinch=true;
      if(P.dragPart && P.el){
        P.cx=P.startX+(hand.joints[0]-P.jx)*1450;
        P.cy=P.startY-(hand.joints[1]-P.jy)*1450;
        fire(P.el,'pointermove',P.cx,P.cy,i);return;
      }
      if (c && P.panel && best && best.panel === P.panel) {
        P.cx = c.x; P.cy = c.y;
        if (P.range) setRange(P.range, c.x, false);
        else if (P.panel.kind === 'modal') {
          var dy = c.y - P.startY;
          if (!P.scroll && P.scrollEl && Math.abs(dy) > 14) { P.scroll = { el: P.scrollEl, y: c.y }; if (P.el && P.fired) { fire(P.el, 'pointercancel', c.x, c.y, i); P.fired = false; } }
          if (P.scroll) { P.scroll.el.scrollTop -= c.y - P.scroll.y; P.scroll.y = c.y; mirror.dirty = true; }
        }
      }
      return;
    }
    if (!pinch && P.down) {
      var quick = tNow - P.downAt < TUNING.clickMaxMs && P.downDir && P.downDir.angleTo(dirW) < TUNING.clickDriftRad * 3;
      var panel = P.panel, el2 = P.el, scrolled = !!P.scroll, ranged = !!P.range, barEl = P.barEl;
      P.barEl = null;
      var cx = P.cx, cy = P.cy;
      pointerRelease(i, false);
      P.lastClick = tNow;
      if(panel?.kind==='camera')return;
      if (P.dragPart || scrolled || ranged || !quick) return;
      if (panel && panel.kind === 'modal' && el2) { A.sfx('tap'); activate(el2, cx, cy); return; }
      if (panel && panel.kind === 'bar') {
        if (barEl && barEl.id === 'menuToggle' && G() && G().ui) { G().ui.openPanel(); return; }
        if (barEl && barEl.isConnected && !barEl.disabled) { A.sfx('tap'); fire(barEl, 'pointerdown', 0, 0, i); fire(barEl, 'pointerup', 0, 0, i); barEl.click(); }
        return;
      }
      if (panel && panel.kind === 'keyboard' && best && best.panel === panel) { var kh = hitIn(kb.hits, c); if (kh) { A.sfx('key'); keyboardKey(kh.key); } return; }
      if (panel && panel.kind === 'chooser' && best && best.panel === panel) {
        var ch = hitIn(chooser.hits, c);
        if (ch) { A.sfx('tap'); var s = chooser.sel; s.value = ch.opt.value; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); chooser.open = false; mirror.dirty = true; }
        return;
      }
      if (i!==2&&!AER.gestures.busy(i)&&!hands[i].grip&&!P.wallPinch && !panel && !ui.modal.visible && !kb.open && !chooser.open && !A.frame.systemUi) { if (worldTap(dirW)) A.haptic(false); }
      return;
    }
    // só passando por cima: destaque e som baixo
    var hover = null;
    if (best && best.panel.kind === 'modal') {
      if ((R.frame + i) % 3 === 0) { var hr = pick(mirror.root, c.x, c.y); hover = hr && interactiveOf(hr, mirror.root); } else hover = P.hoverEl;
    }
    if (best && best.panel.kind === 'keyboard') { var kk = hitIn(kb.hits, c); var key = kk ? kk.key : null; if (key !== kb.hover) { kb.hover = key; drawKeyboard(); } }
    if (hover !== P.hoverEl) { P.hoverEl = hover; if (hover) A.sfx('hover'); }
  }
  function hitIn(list, c) { if (!list || !c) return null; for (var k = 0; k < list.length; k++) { var h = list[k]; if (c.x >= h.x && c.x <= h.x + h.w && c.y >= h.y && c.y <= h.y + h.h) return h; } return null; }

  function highlight() {
    var f = ui.frame, el = pointers[2]?.hoverEl || (pointers[0] && pointers[0].hoverEl) || (pointers[1] && pointers[1].hoverEl);
    var p = ui.modal;
    if (!el || !p.visible || !el.isConnected) { f.group.visible = false; return; }
    var r = el.getBoundingClientRect(), c = p.crop;
    var u0 = (r.left - c.x) / c.w - 0.5, u1 = (r.right - c.x) / c.w - 0.5, v0 = 0.5 - (r.top - c.y) / c.h, v1 = 0.5 - (r.bottom - c.y) / c.h;
    var th = 0.006 / p.hM, tw = 0.006 / p.wM;
    var set = function (b, x, y, w, h) { b.position.set(x, y, 0.002); b.scale.set(w, h, 1); };
    set(f.bars[0], (u0 + u1) / 2, v0, u1 - u0, th); set(f.bars[1], (u0 + u1) / 2, v1, u1 - u0, th);
    set(f.bars[2], u0, (v0 + v1) / 2, tw, v0 - v1); set(f.bars[3], u1, (v0 + v1) / 2, tw, v0 - v1);
    f.group.position.copy(p.mesh.position); f.group.quaternion.copy(p.mesh.quaternion); f.group.scale.copy(p.mesh.scale);
    f.group.visible = true; f.group.updateMatrixWorld(true);
  }

  /** Por quadro, antes de desenhar os olhos. */
  ui.update = function (tNow) {
    if (!this.ready) return;
    var modal = this.modal;
    // painel do jogo por cima
    if (tNow - mirror.at > (mirror.dirty ? 78 : 320) * PROFILE.ui) {
      var root = topModal();
      mirror.at = tNow;
      if (root !== mirror.root) { mirror.root = root; modal.yaw = null; mirror.dirty = true; for (var i = 0; i < 3; i++) pointerRelease(i, true); }
      var live = root && root.querySelector && root.querySelector('canvas');        // tela de carregamento animada
      if (root && (mirror.dirty || live)) { modal.crop = cropOf(root); rasterize(modal, root, modal.crop); mirror.dirty = false; }
      modal.root = root;
    }
    modal.visible = !!mirror.root && !kb.open && !chooser.open;
    modal.mesh.visible = modal.visible;
    if (modal.visible) {
      var d = TUNING.panelDistance, full = fitWidth(d, TUNING.panelFill);
      var wM = full * Math.min(1, modal.crop.w / TUNING.panelRefPx), hM = wM * modal.crop.h / modal.crop.w;
      var hMax = fitHeight(d, 0.92);
      if (hM > hMax) { wM *= hMax / hM; hM = hMax; }
      place(modal, wM, hM, d, -0.03, 0, 0.9);
    }
    var hud=document.getElementById('matchHUD'), clock=this.clock;
    var liveTitle=hud?.getAttribute('aria-label')||'';
    var match=liveTitle.match(/(\d+):(\d\d)/);
    clock.mesh.visible=!!(hud && !hud.hidden && !ui.blocksHands() &&
      (tNow<barUntil || (!match || (+match[1]===0 && +match[2]<=15))));
    if(clock.mesh.visible){
      var title=hud.getAttribute('aria-label');
      if(clock.last!==title){
        clock.ctx.fillStyle='#132421';clock.ctx.fillRect(0,0,256,44);
        clock.ctx.drawImage(hud,0,0,256,44);
        clock.tex.needsUpdate=true;clock.last=title;
      }
      var cw=fitWidth(1.35,.245);
      place(clock,cw,cw*44/256,1.35,fitHeight(1.35,.74)*.45,0,.32);
    }
    // barra do HUD
    if ((tNow<barUntil || inputHand(0) || G()?.network?.connected && G()?.modes?.engine.area !== "base") &&
        tNow - barState.at > (barState.dirty ? 150 : 530) * PROFILE.ui) {
      barState.at = tNow;
      var items = modal.visible ? [] : collectBar(mirror.root);
      var key = items.map(function (it) { return it.label + (it.button ? '1' : '0'); }).join('|');
      if (key !== barState.key) { barState.key = key; barState.items = items; if (items.length) drawBar(items); }
      barState.dirty = false;
    }
    var hLeft=inputHand(0), game=G(), showActions=false;
    if(!AER.gestures.busy(0)&&!AER.gestures.holding&&hLeft && !hLeft.lost && !hLeft.pinch && hLeft.joints[1]>-.07 && hLeft.joints[28]>hLeft.joints[1]+.045){
      if(!palmAt)palmAt=tNow;
      if(tNow-palmAt>160)barUntil=tNow+4100;
    }else palmAt=0;
    if(game){
      var engine=game.modes.engine;
      showActions=
        (game.network.connected && engine[engine.area]?.phase===0);
    }
    for(var bi=0;bi<3;bi++)if(pointers[bi].hit?.panel===bar || (pointers[bi].down && pointers[bi].panel===bar))barUntil=tNow+1800;
    bar.visible=(showActions || tNow<barUntil) && !modal.visible && !kb.open && !chooser.open && barState.items.length>0;
    bar.mesh.visible=bar.visible;
    if(bar.visible){
      var bw=Math.min(fitWidth(.82,.82),fitHeight(.82,.32)*bar.pxW/bar.pxH);
      place(bar,bw,bw*bar.pxH/bar.pxW,.82,-fitHeight(.82,.61)*.46,-.26,.6);
    }
    kb.mesh.visible = kb.open; if (kb.open) { var kw = fitWidth(0.75, 0.9); place(kb, kw, kw * kb.pxH / kb.pxW, 0.75, -0.06, -0.15, 0.9); }
    chooser.mesh.visible = chooser.open;
    if (chooser.open) { var cw = fitWidth(0.9, 0.6), ch = cw * chooser.pxH / chooser.pxW, chm = fitHeight(0.9, 0.9); if (ch > chm) { cw *= chm / ch; ch = chm; } place(chooser, cw, ch, 0.9, -0.03, 0, 0.9); }
    // dica das 3 primeiras partidas, 8 s depois de começar
    if (!hintState.done && R.started && !modal.visible) {
      hintState.done = true;
      var n = 0;
      try { n = +(localStorage.getItem('gilla.aerion.hints') || 0); localStorage.setItem('gilla.aerion.hints', String(n + 1)); } catch (e) { }
      if (n < 1) { drawHint(); hintState.until = tNow + 5200; hint.yaw = null; }
    }
    hint.mesh.visible = tNow < hintState.until && !modal.visible && !kb.open && !chooser.open;
    if (hint.mesh.visible) { var hw = fitWidth(1.1, 0.55); place(hint, hw, hw * hint.pxH / hint.pxW, 1.1, 0.12, 0, 0.8); }
    // ponteiros: só com algo da interface à vista (no resto da partida a visão fica limpa)
    var panels = [kb, chooser, modal, bar].filter(function (p) { return p.mesh.visible; });
    var device=game?.creatorCamera?.portable;
    var camActive=device?.canPoint(tmp.headP)&&!ui.blocksHands()&&!bar.visible;
    if(camActive)panels.push(device.panel);
    var pad=controls.pointing(ui.blocksHands(),bar.visible||camActive);
    for (var h = 0; h < 3; h++) {
      var hand = h===2?pad:inputHand(h), P = pointers[h];
      if(h!==2&&panels.length&&(hand?.virtual||hand?.buttonPinch)&&
         (!camActive||pointers[2].hit||pointers[2].down||!hand?.buttonPinch))hand=null;
      if (!hand || hand.lost || A.frame.systemUi) { pointerRelease(h, true); P.laser.visible = P.dot.visible = false; P.hit = null; P.hoverEl = null; continue; }
      updatePointer(h, hand, panels, tNow);
    }
    if(camActive){
      var hover=pointers.find(p=>p.hit?.panel===device.panel);
      device.hover(hover?clientOf(hover.hit):null);
    }
    highlight();
  };

  // ---------------------------------------------------------------- voz
  var voice = { lastCheck: -100, mode: -1, muted: null, talk: false, tryAt: 0, denied: false };
  A.on('mic', function (e) { if (!e.granted) voice.denied = true; });
  function voiceSync(F) {
    var g = G(), v = g && g.voice, net = g && g.network;
    if (!v) return;
    var mode = F.voice.mode, muted = F.voice.muted;
    if (mode !== voice.mode || muted !== voice.muted) {
      if (mode !== voice.mode) v.setPTT(mode === 0);
      if (muted !== voice.muted) v.setMute(muted);
      if (voice.mode !== -1) voice.denied = false;        // a pessoa mexeu no microfone pelo menu: pode tentar de novo
      voice.mode = mode; voice.muted = muted;
    }
    var talk = mode === 0 && !muted && (F.voice.sending || F.voice.held);
    if (talk !== voice.talk) { voice.talk = talk; v.talk(talk); }
    // O gesto é imediato. A indicação de voz acompanha a análise de áudio.
    var time=now();
    if(time-voice.lastCheck<80) return;
    voice.lastCheck=time;
    var s = v.getState();
    // na sala com mais alguém e sem estar mudo, a voz liga sozinha (a primeira vez o launcher pergunta pelo microfone)
    if (!muted && !voice.denied && net?.connected && net.playerCount > 1 && !s.enabled && !s.busy && now() > voice.tryAt) {
      voice.tryAt = now() + 20000;
      try { v.enable(); } catch (e) { }
    }
    A.company = !!(s.enabled && !s.muted && s.peers && s.peers.length);
    A.pushToTalk = !!s.ptt;
    A.transmitting = !!s.transmitting;
  }

  // ---------------------------------------------------------------- menu do sistema → jogo
  A.on('action', function (e) {
    var $ = function (id) { return document.getElementById(id); };
    var g = G();
    var openMenu = function () { if (g && g.ui && g.ui.openPanel) g.ui.openPanel(); else { var b = $('menuToggle'); if (b && !b.disabled) b.click(); } };
    if (e.name === 'settings') { openMenu(); return; }
    if (e.name === 'lobby') {
      if (g && g.sandbox && g.sandbox.active) { var s = $('sandboxLaunch'); if (s && !s.disabled) s.click(); return; }
      if (g && g.modes && g.modes.getState && g.modes.getState().region !== 'base' && g.modes.enter) { g.modes.enter('base'); return; }
      // já no lobby: "Reposicionar" do menu do jogo (volta ao ponto de entrada sem sair da sala)
      var r = $('reset'), c = $('confirmReset');
      if (r && c) { openMenu(); r.click(); setTimeout(function () { c.click(); if (g && g.ui && g.ui.close) g.ui.close(); }, 60); }
    }
  });

  // Ponte 1 só aceita a saída por toque nativo. Ponte 2 aceita um pedido de saída.
  var exitButton=null, exitHint=false;
  function wireExit() {
    var g=G(), panel=!!(g && g.ui && g.ui.panelOpen);
    A.showExit=A.frame.compat && panel;
    if (!panel) { exitHint=false; return; }
    if (!exitButton) {
      var footer=document.querySelector('#gameMenu .menuFooter');
      var b=document.getElementById('exitGame');
      if (!footer || !b) return;
      footer.insertBefore(b,document.getElementById('play'));
      b.className=''; b.type='button'; b.hidden=false;
      b.style.cssText='color:#ffdad0;border:1px solid #d88876;background:#492d29;padding:8px 12px;max-width:58%;line-height:1.25;white-space:normal';
      b.addEventListener('click',function(e) {
        e.stopImmediatePropagation();
        if (A.frame.compat) { exitHint=true; A.showExit=true; mirror.dirty=true; }
        else A.exit();
      },true);
      exitButton=b;
    }
    var label=exitHint?'Use a saída do launcher':'Sair para o Aerion';
    if (exitButton.textContent!==label) { exitButton.textContent=label; mirror.dirty=true; }
  }
  A.on('frame',wireExit);

  AER.debug = { RUN: RUN, FZ: FZ, PROFILE: function () { return PROFILE; }, handOrientation: function (h, side, q) { handTemps(T()); return handOrientation(h, side, q); }, ui: ui, mirror: mirror, pointers: pointers, hands: hands, R: R, recenter: recenter, voice: voice, topModal: topModal, tmp: tmp, kb: function () { return kb; }, bar: function () { return bar; } };
})();
