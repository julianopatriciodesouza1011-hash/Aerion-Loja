/*
 * aerion-gilla.js — o Gilla dentro do visor do Aerion XR.
 *
 * Carregado ANTES do jogo (gilla.js). Precisa de aerion-bridge.js. Fora do Aerion não faz nada e o jogo fica igual.
 *
 * O que muda dentro do Aerion:
 *  - visor: a cena é desenhada nos olhos que o launcher indica, com as matrizes dele (ou, no launcher 4.21.3, com as
 *    constantes do LensLayout — modo de compatibilidade). Um só estado de simulação para os dois olhos.
 *  - cabeça: a orientação (e o 6DoF, como inclinação limitada) vem do launcher; sem giroscópio próprio.
 *  - mãos: os 21 pontos do launcher, já em 3D, viram os alvos das mãos do Gilla no pipeline do próprio jogo (IK, colisão,
 *    contato com chão e paredes, empurrão). Sem câmera, MediaPipe, worker ou DeviceOrientation do jogo.
 *  - interface: cada painel DOM do jogo (nome, salas, cores, menu, voz, cosméticos...) aparece como um painel no espaço,
 *    desenhado a partir do próprio DOM. A pinça clica, arrasta sliders e rola. Campos de texto usam o teclado do launcher.
 *    Botões soltos do HUD viram uma barra de ações à frente do corpo. Objetos do cenário: pinça com o raio da mão.
 *  - voz: modo, gesto do dedão no mindinho e silêncio vêm do launcher; o efeito de voz do jogo (Gilla agudo, monstro
 *    grave) continua o dele.
 *
 * O jogo chama este módulo em 4 pontos (patches em gilla.js): window.__AERthree (classes do three.js do próprio bundle),
 * window.__AERtap (o toque no cenário), __AER.head / __AER.hand (loop principal) e __AER.render (callback de desenho).
 */
(function () {
  'use strict';
  var A = window.AerionBridge;
  if (!A) { window.__AER = { on: false }; return; }

  // Valores de ajuste. Nenhum foi calibrado num aparelho: são o ponto de partida.
  var TUNING = {
    armGain: 1.18,          // distância cabeça→mão no jogo / real (alcance do Gilla, que é baixo: olhos a ~0,9 m)
    armMax: 1.05,           // m, distância máxima cabeça→mão no jogo
    leanMax: 0.35,          // m, quanto o 6DoF pode deslocar a cabeça em relação ao corpo
    maxPush: 4.0,           // m/s, teto do empurrão de uma mão (o modo VR antigo do jogo usava 2,8)
    jumpGuard: 0.32,        // m, salto de uma mão num quadro que é tratado como falha do rastreio
    settleMs: 110,          // ms antes de uma mão que reapareceu poder empurrar
    renderScaleMin: 0.6,    // fração mínima da resolução nativa quando o aparelho não acompanha 60 quadros/s
    anisotropy: 4,          // filtragem das texturas vistas de lado (chão, paredes)
    forceRatio: null,       // testes: fixa a resolução (null = nativa do aparelho)
    panelRefPx: 760,        // px CSS do painel mais largo do jogo (menu, salas): ocupa `panelFill` da largura do olho
    panelFill: 0.8,
    panelDistance: 0.95,
    clickDriftRad: 0.07,
    clickMaxMs: 900
  };

  var VIRTUAL_WIDTH = 1280;
  var AER = window.__AER = { on: false, tuning: TUNING, render: render, head: head, hand: hand, debug: {} };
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
    if (A.uaVersion >= 2) {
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
  A.on('frame', function (F) {
    if (!aerion) enterAerion();
    lastFrameAt = now();
    AER.on = true;
    voiceSync(F);
  });
  setInterval(function () {
    // o launcher parou de mandar quadros (app em segundo plano, página fora do visor): o jogo volta a desenhar sozinho
    if (AER.on && now() - lastFrameAt > 600) { AER.on = false; A.presenting = false; releaseAll(); }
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
  function handState() { return { seenAt: -1, firstAt: -1, gen: -1, target: null, last: null, out: null, guardUntil: 0, neutral: true, curls: {} }; }
  var hands = [handState(), handState()];
  var NEUTRAL = null;

  function jointV(h, k, v) { return v.set(h.joints[k * 3], h.joints[k * 3 + 1], h.joints[k * 3 + 2]); }

  /** Orientação da mão no espaço da câmera, com a mesma base do pipeline de mãos do jogo (j2: base do médio, índice→mindinho). */
  function handBasis(h, side, out) {
    var t = T(), o = jointV(h, 9, tmp.v).sub(jointV(h, 0, tmp.v2)).normalize();
    var s = jointV(h, 17, new t.Vector3()).sub(jointV(h, 5, tmp.v2)).multiplyScalar(side === 0 ? 1 : -1).normalize();
    var a = new t.Vector3().crossVectors(s, o).normalize();
    s.crossVectors(o, a).normalize();
    if (a.lengthSq() < 0.5) return out.identity();
    tmp.m2.makeBasis(s, o, a);
    return out.setFromRotationMatrix(tmp.m2);
  }
  function curl(h, d) {
    var l = 0, t = T(), p = new t.Vector3(), q = new t.Vector3(), r = new t.Vector3();
    for (var i = 0; i < 2; i++) {
      jointV(h, d + i, p); jointV(h, d + i + 1, q); jointV(h, d + i + 2, r);
      var m = q.clone().sub(p), g = r.sub(q);
      if (m.lengthSq() > 1e-8 && g.lengthSq() > 1e-8) l += Math.acos(Math.max(-1, Math.min(1, m.normalize().dot(g.normalize()))));
    }
    return Math.max(0, Math.min(1.5, l * 0.7));
  }

  /**
   * Chamado pelo loop do jogo para cada braço (0 = esquerdo). Devolve o alvo da mão no espaço do jogador e a orientação,
   * no formato que o próprio jogo usa para mãos rastreadas, ou null (o braço volta ao repouso, sem empurrão).
   */
  function hand(i, dt, player, camera) {
    var t = mats();
    var F = A.frame, h = F.hands[i], st = hands[i];
    if (!t || !A.live || !player || !camera || F.systemUi || ui.blocksHands()) { st.firstAt = -1; return null; }
    var tNow = now();
    if (!h) {
      // uma piscada curta do rastreio: o braço fica onde estava, sem empurrar
      if (st.out && tNow - st.seenAt < 150) { st.out.drive = false; return st.out; }
      st.firstAt = -1;
      return null;
    }
    if (st.firstAt < 0) { st.firstAt = tNow; st.neutral = true; }
    st.seenAt = tNow;
    headWorld(camera);
    // pulso no mundo: a cabeça do jogo + o ponto medido pelo launcher, com o alcance do Gilla
    var w = jointV(h, 0, new t.Vector3());
    var dist = w.length() * TUNING.armGain;
    w.setLength(Math.min(dist, TUNING.armMax));
    w.applyMatrix4(tmp.headM);
    var local = player.worldToLocal(w);
    if (!st.out) st.out = { floorContact: false, target: new t.Vector3(), orientation: new t.Quaternion(), curls: {}, stamp: 0, generation: 0, drive: false, pinch: false, cameraOnly: true };
    var o = st.out;
    var jump = st.last && st.last.distanceTo(local) > TUNING.jumpGuard;
    if (jump) st.guardUntil = tNow + 140;
    st.last = (st.last || new t.Vector3()).copy(local);
    o.target.copy(local);
    // orientação: no primeiro quadro de cada geração vai a pose neutra (palma para baixo, dedos para frente) para o jogo
    // tirar a referência dela; depois, a rotação medida em relação a ela
    if (!NEUTRAL) NEUTRAL = new t.Quaternion().setFromRotationMatrix(new t.Matrix4().makeBasis(new t.Vector3(-1, 0, 0), new t.Vector3(0, 0, -1), new t.Vector3(0, -1, 0)));
    var g = generation * 64 + (st.firstAt | 0) % 64;
    if (st.gen !== g) { st.gen = g; o.orientation.copy(tmp.headQ).multiply(NEUTRAL); }
    else handBasis(h, i, o.orientation).premultiply(tmp.headQ);
    o.generation = g;
    o.stamp = tNow;
    var c = o.curls;
    c.thumb = curl(h, 1); c.index = curl(h, 5); c.middle = curl(h, 9); c.ring = curl(h, 13); c.pinkie = curl(h, 17);
    o.pinch = h.pinch;
    o.drive = tNow - st.firstAt > TUNING.settleMs && tNow > st.guardUntil && !jump && !ui.handBusy(i) && !h.lost;
    return o;
  }

  function releaseAll() { for (var i = 0; i < 2; i++) { hands[i].firstAt = -1; pointers[i] && pointerRelease(i, true); } }

  // ---------------------------------------------------------------- desenho nos olhos do launcher
  var R = { eyes: null, ui: null, ratio: 1, ratioAt: 0, slow: 0, fast: 0, lastT: 0, ema: 16.7, mask: null };

  function ensureRender(renderer) {
    var t = T();
    if (R.eyes) return true;
    if (!t) return false;
    R.eyes = [0, 1].map(function () { var c = new t.PerspectiveCamera(); c.matrixAutoUpdate = false; c.matrixWorldAutoUpdate = false; return c; });
    R.ratio = nativeRatio();
    renderer.setPixelRatio(R.ratio);
    ui.init(t);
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

  /** Resolução adaptativa: começa na nativa, desce só se o aparelho não acompanhar, devagar e com folga (cada troca realoca o buffer). */
  function adapt(renderer, tNow) {
    if (R.lastT) { var dt = tNow - R.lastT; if (dt > 0 && dt < 250) R.ema += (dt - R.ema) * 0.05; }
    R.lastT = tNow;
    var max = nativeRatio(), min = max * TUNING.renderScaleMin;
    // carregando (tela de abertura, nome), os quadros são lentos por causa do download, não da cena: fica na nativa
    var started = !!(G() && G().getState && G().getState().started);
    if (!started || !R.started) {
      if (started) { R.started = true; R.ema = 16.7; R.ratioAt = tNow; }
      if (Math.abs(R.ratio - max) > 0.01) { R.ratio = max; renderer.setPixelRatio(max); renderer.setSize(innerWidth, innerHeight); }
      return;
    }
    if (tNow - R.ratioAt < 3000) return;
    var next = Math.min(R.ratio, max);
    if (R.ema > 19.5 && next > min) next = Math.max(min, next - max * 0.1);
    else if (R.ema < 15.5 && next < max) next = Math.min(max, next + max * 0.08);
    if (Math.abs(next - R.ratio) > 0.01) { R.ratio = next; R.ratioAt = tNow; renderer.setPixelRatio(next); renderer.setSize(innerWidth, innerHeight); }
  }

  /** Anisotropia nas texturas da cena (o jogo deixa 1): uma vez por textura, conferido a cada 2 s para as que chegarem depois. */
  var sharpened = new WeakSet(), sharpAt = 0;
  var MAPS_KEYS = ['map', 'lightMap', 'aoMap', 'emissiveMap', 'normalMap', 'roughnessMap', 'metalnessMap', 'alphaMap', 'bumpMap'];
  function sharpen(renderer, scene, tNow) {
    if (tNow - sharpAt < 2000) return;
    sharpAt = tNow;
    var max = Math.min(TUNING.anisotropy, renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1);
    if (max <= 1) return;
    var fix = function (m) {
      if (!m) return;
      for (var k = 0; k < MAPS_KEYS.length; k++) {
        var t = m[MAPS_KEYS[k]];
        if (t && t.isTexture && !sharpened.has(t)) { sharpened.add(t); if (t.anisotropy < max && t.generateMipmaps !== false) { t.anisotropy = max; t.needsUpdate = true; } }
      }
    };
    scene.traverse(function (o) { if (o.material) { if (Array.isArray(o.material)) o.material.forEach(fix); else fix(o.material); } });
  }

  /** O callback de desenho do jogo, dentro do Aerion. Devolve true: o jogo não desenha a imagem única dele. */
  function render(renderer, scene, camera) {
    var F = A.frame;
    if (!ensureRender(renderer)) return renderer.render(scene, camera);
    var tNow = now();
    adapt(renderer, tNow);
    sharpen(renderer, scene, tNow);
    var s = renderer.getSize(tmp.size || (tmp.size = new (T().Vector2)()));
    if (Math.abs(s.x - innerWidth) > 1 || Math.abs(s.y - innerHeight) > 1) renderer.setSize(innerWidth, innerHeight);
    if (!mats()) return;
    scene.updateMatrixWorld();
    headWorld(camera);
    ui.update(tNow, camera);
    var keepScene = scene.matrixWorldAutoUpdate, keepClear = renderer.autoClear, keepScissor = renderer.getScissorTest();
    var cc = renderer.getClearColor(tmp.clear || (tmp.clear = new (T().Color)())), ca = renderer.getClearAlpha();
    try {
      // fora dos olhos, preto (o launcher desenha a máscara das lentes por cima)
      renderer.setRenderTarget(null);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 1);
      renderer.setViewport(0, 0, innerWidth, innerHeight);
      renderer.clear(true, true, true);
      renderer.setClearColor(cc, ca);
      scene.matrixWorldAutoUpdate = false;          // a cena já foi atualizada uma vez para os dois olhos
      var near = camera.near || 0.05, far = camera.far || 1000;
      for (var i = 0; i < F.eyeCount; i++) {
        var e = F.eyes[i], ec = R.eyes[i];
        ec.matrixWorld.copy(tmp.headM).multiply(tmp.m2.makeTranslation(e.offset, 0, 0));
        ec.matrixWorldInverse.copy(ec.matrixWorld).invert();
        A.projection(e.focal, e.w, e.h, near, far, ec.projectionMatrix.elements);
        ec.projectionMatrixInverse.copy(ec.projectionMatrix).invert();
        ec.layers.mask = camera.layers.mask;
        var y = innerHeight - e.y - e.h;
        renderer.setViewport(e.x, y, e.w, e.h);
        renderer.setScissor(e.x, y, e.w, e.h);
        renderer.setScissorTest(true);
        renderer.autoClear = true;
        renderer.render(scene, ec);
        if (ui.scene.children.length) {
          renderer.autoClear = false;
          renderer.clearDepth();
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
    if (F.compat) lensMask(); else if (R.mask) R.mask.hidden = true;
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
    c.hidden = false;
    var key = innerWidth + 'x' + innerHeight;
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
    handBusy: function (i) { var p = pointers[i]; return !!(p && (p.hit || p.down)); }
  };
  var pointers = [null, null];
  var kb = null, chooser = null, bar = null;

  ui.init = function (t) {
    if (this.ready) return;
    this.ready = true;
    this.scene = new t.Scene();
    this.modal = makePanel(t, 'modal');
    this.bar = bar = makePanel(t, 'bar');
    kb = makePanel(t, 'keyboard'); kb.open = false;
    chooser = makePanel(t, 'chooser'); chooser.open = false;
    for (var i = 0; i < 2; i++) pointers[i] = makePointer(t, i);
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
  var MODALS = ['#boot', '#graphicsCompatibilityError', '#nameScreen', '#roomInvitation', '#appUpdateModal', '#computerPanel', '#appearancePanel',
    '#monsterChooser', '#cover', '#tagsPanel', '#textChatPanel', '#sandboxToolsPanel', '#caveInventory', '#creatorCamera', '#sandboxHelp',
    '#accessoryHelp', '#tutorial', '[role=dialog]', '[aria-modal=true]'];
  var NEVER = '#vrSetup,#vrLaunchPanel,#handSetup,#handDock,#homeVRButton,#vrStereoHUD,#touch-surface,#mobileControls,#aerionLensMask';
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
        if (el.parentElement && el.parentElement.closest && el.parentElement.closest(MODALS.slice(0, 17).join(','))) continue;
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
    var e = A.frame.eyes[0], fov = 2 * Math.atan(e.w / 2 / Math.max(1, e.focal));
    return 2 * dist * Math.tan(Math.min(1.2, frac * fov) / 2);
  }
  function fitHeight(dist, frac) {
    var e = A.frame.eyes[0], fov = 2 * Math.atan(e.h / 2 / Math.max(1, e.focal));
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
  var barState = { dirty: true, at: 0, items: [], key: '' };
  function collectBar(modalRoot) {
    var items = [], list = document.querySelectorAll('body button, body [role=button]');
    for (var k = 0; k < list.length && items.length < 9; k++) {
      var el = list[k];
      if (el.disabled || (modalRoot && modalRoot.contains(el)) || el.closest(BAR_SKIP)) continue;
      if (el.closest(MODALS.slice(0, 17).join(','))) continue;
      if (!shown(el)) continue;
      var label = (el.innerText || el.getAttribute('aria-label') || el.title || '').replace(/\s+/g, ' ').trim();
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

  // -------- teclado do próprio jogo (só na ponte 1; na ponte 2 o teclado é o do launcher)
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
    inv.copy(m.matrixWorld).invert();
    var o = origin.clone().applyMatrix4(inv), d = origin.clone().add(dir).applyMatrix4(inv).sub(o);
    if (Math.abs(d.z) < 1e-6) return null;
    var s = -o.z / d.z;
    if (s <= 0) return null;
    var x = o.x + d.x * s, y = o.y + d.y * s;
    if (x < -0.5 || x > 0.5 || y < -0.5 || y > 0.5) return null;
    return { panel: p, u: x + 0.5, v: 0.5 - y, dist: s };
  }

  function clientOf(hit) {
    var p = hit.panel;
    if (p.kind === 'modal') return { x: p.crop.x + hit.u * p.crop.w, y: p.crop.y + hit.v * p.crop.h };
    return { x: hit.u * p.pxW, y: hit.v * p.pxH };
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
  async function editText(el) {
    var kind = el.type === 'number' ? 'number' : /code|codigo|room/i.test(el.id + el.name) ? 'code' : /name|nick|nome/i.test(el.id + el.name + el.autocomplete) ? 'name' : 'text';
    var max = el.maxLength > 0 ? Math.min(el.maxLength, 200) : 64;
    var opt = { id: (el.id || 'campo').replace(/[^A-Za-z0-9_-]/g, ''), title: labelOf(el) || 'Digite', value: el.value, max: max, kind: kind };
    var value = A.canTypeNatively ? await A.requestText(opt) : await openKeyboard(opt);
    if (value === null || value === undefined || !el.isConnected) return;
    if (getComputedStyle(el).textTransform === 'uppercase') value = value.toUpperCase();
    var proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value.slice(0, max));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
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
    if (P.el && P.fired) { fire(P.el, cancel ? 'pointercancel' : 'pointerup', P.cx, P.cy, i); if (!cancel) fire(P.el, 'mouseup', P.cx, P.cy, i); }
    if (P.range && !cancel) setRange(P.range, P.cx, true);
    P.down = false; P.el = null; P.fired = false; P.scroll = null; P.range = null;
  }

  function updatePointer(i, hand, panels, tNow) {
    var P = pointers[i], t = T();
    var dirW = new t.Vector3(hand.ray.d[0], hand.ray.d[1], hand.ray.d[2]).applyQuaternion(tmp.headQ).normalize();
    var best = null;
    for (var k = 0; k < panels.length; k++) { var h = intersect(panels[k], tmp.headP, dirW); if (h && (!best || h.dist < best.dist)) best = h; }
    P.hit = best;
    var pinch = hand.pinch;
    // laser: do começo visível do ponteiro até o painel
    var from = new t.Vector3(hand.ray.o[0], hand.ray.o[1], hand.ray.o[2]).applyMatrix4(tmp.headM);
    if (best) {
      var to = tmp.headP.clone().addScaledVector(dirW, best.dist / dirW.dot(dirW));
      to = best.panel.mesh.localToWorld(new t.Vector3(best.u - 0.5, 0.5 - best.v, 0));
      var len = from.distanceTo(to);
      P.laser.visible = len > 0.03;
      P.laser.position.copy(from).add(to).multiplyScalar(0.5);
      P.laser.scale.set(0.004, len, 1);
      P.laser.quaternion.setFromUnitVectors(tmp.yAxis, to.clone().sub(from).normalize());
      P.laser.updateMatrixWorld(true);
      P.dot.visible = true;
      P.dot.position.copy(to);
      P.dot.quaternion.copy(best.panel.mesh.quaternion);
      P.dot.scale.setScalar(pinch ? 0.006 : 0.009);
      P.dot.material.color.set(pinch ? 0xf2e7a3 : 0xffffff);
      P.dot.updateMatrixWorld(true);
    } else { P.laser.visible = false; P.dot.visible = false; }

    var c = best ? clientOf(best) : null;
    // pinça começando
    if (pinch && !P.down) {
      if (tNow - P.lastClick < 220) return;                 // nada de clique duplo sem querer
      P.down = true; P.downAt = tNow; P.downDir = dirW.clone(); P.panel = best && best.panel; P.fired = false;
      P.cx = c ? c.x : 0; P.cy = c ? c.y : 0; P.startY = P.cy;
      // a barra se reorganiza quando o HUD muda: o botão é o que estava embaixo da pinça quando ela começou
      var bh0 = best && best.panel.kind === 'bar' ? hitIn(bar.hits, c) : null;
      P.barEl = bh0 ? bh0.el : null;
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
      if (scrolled || ranged || !quick) return;
      if (panel && panel.kind === 'modal' && el2) { A.sfx('tap'); activate(el2, cx, cy); return; }
      if (panel && panel.kind === 'bar') {
        if (barEl && barEl.isConnected && !barEl.disabled) { A.sfx('tap'); fire(barEl, 'pointerdown', 0, 0, i); fire(barEl, 'pointerup', 0, 0, i); barEl.click(); }
        return;
      }
      if (panel && panel.kind === 'keyboard' && best && best.panel === panel) { var kh = hitIn(kb.hits, c); if (kh) { A.sfx('key'); keyboardKey(kh.key); } return; }
      if (panel && panel.kind === 'chooser' && best && best.panel === panel) {
        var ch = hitIn(chooser.hits, c);
        if (ch) { A.sfx('tap'); var s = chooser.sel; s.value = ch.opt.value; s.dispatchEvent(new Event('input', { bubbles: true })); s.dispatchEvent(new Event('change', { bubbles: true })); chooser.open = false; mirror.dirty = true; }
        return;
      }
      if (!panel && !ui.modal.visible && !kb.open && !chooser.open && !A.frame.systemUi) { if (worldTap(dirW)) A.haptic(false); }
      return;
    }
    // só passando por cima: destaque e som baixo
    var hover = null;
    if (best && best.panel.kind === 'modal') { var hr = pick(mirror.root, c.x, c.y); hover = hr && interactiveOf(hr, mirror.root); }
    if (best && best.panel.kind === 'keyboard') { var kk = hitIn(kb.hits, c); var key = kk ? kk.key : null; if (key !== kb.hover) { kb.hover = key; drawKeyboard(); } }
    if (hover !== P.hoverEl) { P.hoverEl = hover; if (hover) A.sfx('hover'); }
  }
  function hitIn(list, c) { if (!list || !c) return null; for (var k = 0; k < list.length; k++) { var h = list[k]; if (c.x >= h.x && c.x <= h.x + h.w && c.y >= h.y && c.y <= h.y + h.h) return h; } return null; }

  function highlight() {
    var f = ui.frame, el = (pointers[0] && pointers[0].hoverEl) || (pointers[1] && pointers[1].hoverEl);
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
    if (tNow - mirror.at > (mirror.dirty ? 110 : 400)) {
      var root = topModal();
      mirror.at = tNow;
      if (root !== mirror.root) { mirror.root = root; modal.yaw = null; mirror.dirty = true; for (var i = 0; i < 2; i++) pointerRelease(i, true); }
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
    // barra do HUD
    if (tNow - barState.at > (barState.dirty ? 200 : 600)) {
      barState.at = tNow;
      var items = modal.visible ? [] : collectBar(mirror.root);
      var key = items.map(function (it) { return it.label + (it.button ? '1' : '0'); }).join('|');
      if (key !== barState.key) { barState.key = key; barState.items = items; if (items.length) drawBar(items); }
      barState.dirty = false;
    }
    bar.visible = !modal.visible && !kb.open && !chooser.open && barState.items.length > 0;
    bar.mesh.visible = bar.visible;
    // a barra fica embaixo do olhar: aparece inclinando um pouco a cabeça, sem tapar a partida
    if (bar.visible) { var bw = fitWidth(0.62, 0.7); place(bar, bw, bw * bar.pxH / bar.pxW, 0.62, -0.30, -0.5, 0.6); }
    kb.mesh.visible = kb.open; if (kb.open) { var kw = fitWidth(0.75, 0.9); place(kb, kw, kw * kb.pxH / kb.pxW, 0.75, -0.06, -0.15, 0.9); }
    chooser.mesh.visible = chooser.open;
    if (chooser.open) { var cw = fitWidth(0.9, 0.6), ch = cw * chooser.pxH / chooser.pxW, chm = fitHeight(0.9, 0.9); if (ch > chm) { cw *= chm / ch; ch = chm; } place(chooser, cw, ch, 0.9, -0.03, 0, 0.9); }
    // ponteiros: só com algo da interface à vista (no resto da partida a visão fica limpa)
    var panels = [kb, chooser, modal, bar].filter(function (p) { return p.mesh.visible; });
    for (var h = 0; h < 2; h++) {
      var hand = A.frame.hands[h], P = pointers[h];
      if (!hand || A.frame.systemUi) { pointerRelease(h, true); P.laser.visible = P.dot.visible = false; P.hit = null; P.hoverEl = null; continue; }
      updatePointer(h, hand, panels, tNow);
    }
    highlight();
  };

  // ---------------------------------------------------------------- voz
  var voice = { mode: -1, muted: null, talk: false, tryAt: 0, denied: false };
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
    var s = v.getState(), ns = net && net.getState ? net.getState() : {};
    // na sala com mais alguém e sem estar mudo, a voz liga sozinha (a primeira vez o launcher pergunta pelo microfone)
    if (!muted && !voice.denied && ns.connected && (ns.players || 0) > 1 && !s.enabled && !s.busy && now() > voice.tryAt) {
      voice.tryAt = now() + 20000;
      try { v.enable(); } catch (e) { }
    }
    var talk = mode === 0 && !muted && (F.voice.sending || F.voice.held);
    if (talk !== voice.talk) { voice.talk = talk; v.talk(talk); }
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

  // botão "Sair do jogo" do menu do jogo: volta ao launcher (ponte 2)
  function wireExit() {
    var b = document.getElementById('exitGame');
    if (!b || b.__aerion) return;
    b.__aerion = true;
    b.hidden = false;
    b.textContent = 'Sair para o Aerion';
    b.addEventListener('click', function (e) { e.stopImmediatePropagation(); A.exit(); }, true);
  }
  A.on('frame', function () { if (A.launcher >= 2) wireExit(); });

  AER.debug = { ui: ui, mirror: mirror, pointers: pointers, hands: hands, R: R, recenter: recenter, voice: voice, topModal: topModal, tmp: tmp, kb: function () { return kb; }, bar: function () { return bar; } };
})();
