/*
 * aerion-bridge.js — ponte genérica entre os jogos web da loja e o launcher Aerion XR.
 *
 * O launcher é a autoridade do visor. A cada quadro da tela ele chama
 *     window.aerionFrame(pacoteV1, voiceMode, falando, pacoteV2)
 * e este módulo transforma isso num estado único, sempre no mesmo formato, em `AerionBridge.frame`:
 *
 *   frame.eyes[i]   { x, y, w, h }  retângulo do olho em px CSS (origem no canto de cima à esquerda da página)
 *                   offset          deslocamento do olho ao longo da direita da cabeça (m)
 *                   proj            Float32Array(16), projeção OpenGL coluna-maior (near 0,05 / far 1000)
 *                   focal           foco em px CSS (para refazer a projeção com outros near/far: AerionBridge.projection)
 *   frame.head      basis Float32Array(9) (colunas: direita, cima, trás), pos [x,y,z] (m); y para cima
 *   frame.hands[0|1] mão esquerda / direita ou null: joints Float32Array(63) no espaço da câmera GL (x direita, y cima,
 *                   -z frente; m), image (0…1), pinch, talk, palm, conf, depth, ray { o, d } (raio do ponteiro do launcher)
 *   frame.voice     { mode: 0 premir / 1 aberto, muted, held, sending, mic }
 *   frame.systemUi  true enquanto uma janela do sistema (menu, teclado) está aberta por cima do jogo
 *
 * Eventos: AerionBridge.on('frame' | 'text' | 'textCancel' | 'recenter' | 'menu' | 'action' | 'mic', fn)
 * Pedidos ao launcher (vão na resposta do quadro seguinte): requestText, exit, openMenu, haptic, sfx, notice, recenter.
 *
 * Ponte 2 (launcher com GameBridge.kt): olhos, matrizes, mãos em 3D, pinça e teclado vêm do launcher.
 * Ponte 1 (launcher 4.21.3, só o pacote antigo): MODO DE COMPATIBILIDADE. Os olhos são refeitos com as mesmas constantes do
 * `LensLayout` do launcher e o foco/IPD com os valores padrão dele (o ajuste de profundidade do usuário não chega nesse
 * modo). A máscara das lentes, a pinça e o teclado ficam por conta do jogo. Não existe sem o launcher.
 */
(function () {
  'use strict';
  if (window.AerionBridge) return;

  var UA = navigator.userAgent || '';
  var uaVersion = +((/AerionXR\/(\d+)/.exec(UA) || [])[1] || 0);
  var now = function () { return performance.now(); };
  var listeners = {};
  var requests = [];
  var textWaits = {};

  // Constantes do LensLayout.kt (launcher 4.21.x) — só para a compatibilidade com a ponte 1.
  var LENS = { separation: 0.31, sizeOfHeight: 0.68, fillOfSeparation: 0.98, bottomMargin: 0.039, barrelK: 0.0988, barrelS: 1.1096 };
  // Valores padrão do launcher (XrScene.fovLongDeg = 65, depth 0,5 × 0,032 m) — só ponte 1.
  var V1 = { fovLongDeg: 65, halfIpd: 0.016, realPalmM: 0.095, pointerReach: 3.0, pinchPress: 0.32, pinchRelease: 0.5 };

  function hand() {
    return { side: 0, present: false, conf: 0, pinch: false, talk: false, palm: 0, depth: 0, lost: false,
      joints: new Float32Array(63), image: new Float32Array(63), ray: { o: new Float32Array(3), d: new Float32Array(3) } };
  }
  function eye() { return { x: 0, y: 0, w: 1, h: 1, offset: 0, focal: 1, fovY: 60, proj: new Float32Array(16) }; }

  var frame = {
    version: 0, t: 0, stereo: true, focal: 1, halfIpd: 0.016, compat: false, mirrored: false,
    screen: { w: 1, h: 1, density: 1 },
    eyes: [eye(), eye()], eyeCount: 2,
    head: { basis: new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]), pos: new Float32Array(3), sixDof: false },
    hands: [null, null], slots: [hand(), hand()],
    voice: { mode: 0, muted: false, held: false, sending: false, mic: false },
    systemUi: false, lens: { k: LENS.barrelK, s: LENS.barrelS }
  };

  function emit(type, data) {
    var l = listeners[type];
    if (!l) return;
    for (var i = 0; i < l.length; i++) { try { l[i](data); } catch (e) { console.error('[aerion-bridge]', type, e); } }
  }

  function projection(focal, w, h, near, far, out) {
    out = out || new Float32Array(16);
    out.fill(0);
    out[0] = 2 * focal / Math.max(w, 1); out[5] = 2 * focal / Math.max(h, 1);
    out[10] = -(far + near) / (far - near); out[11] = -1; out[14] = -2 * far * near / (far - near);
    return out;
  }

  var finite = function (v, d) { return typeof v === 'number' && isFinite(v) ? v : d; };

  // ---------------- ponte 2 ----------------
  function readV2(p) {
    var pads=p.gamepads || p.controllers;
    frame.gamepads=Array.isArray(pads)?pads.slice(0,8):[];
    frame.version = 2; frame.compat = false;
    frame.visorAuto = true;
    frame.visor = known(p.visor) ? p.visor : null;
    frame.t = finite(p.t, 0);
    var sw = finite(p.screen && p.screen[0], innerWidth), sh = finite(p.screen && p.screen[1], innerHeight);
    frame.screen.w = sw; frame.screen.h = sh; frame.screen.density = finite(p.screen && p.screen[2], 1);
    // pontos do launcher → px CSS desta página (iguais com viewport=device-width; a conta cobre o resto)
    var kx = innerWidth / Math.max(1, sw), ky = innerHeight / Math.max(1, sh);
    frame.stereo = p.stereo!==false;
    frame.focal = finite(p.focal, 300) * kx;
    frame.halfIpd = finite(p.halfIpd, 0.016);
    frame.mirrored = !!p.mirrored;
    if (p.lens) { frame.lens.k = finite(p.lens.k, LENS.barrelK); frame.lens.s = finite(p.lens.s, LENS.barrelS); }
    var es = Array.isArray(p.eyes) ? p.eyes : [];
    // O pacote novo pode fornecer projeções assimétricas para cada lente.
    frame.eyeCount = Math.min(2, es.length);
    for (var i = 0; i < frame.eyeCount; i++) {
      var e = es[i], o = frame.eyes[i], vp = e.vp || [0, 0, 1, 1];
      o.x = finite(vp[0], 0) * kx; o.y = finite(vp[1], 0) * ky; o.w = Math.max(1, finite(vp[2], 1) * kx); o.h = Math.max(1, finite(vp[3], 1) * ky);
      o.offset = finite(e.offset,frame.eyeCount===2 && frame.stereo ? (i?1:-1)*frame.halfIpd : 0);
      var m=e.proj || e.projection || e.projectionMatrix;
      var valid=m && m.length===16 && m[0]>0 && m[5]>0 && Math.abs(m[11]+1)<.001 && Math.abs(m[15])<.001;
      if(valid)for(var a=0;a<16;a++)if(!Number.isFinite(m[a])){valid=false;break;}
      if(valid){
        o.proj.set(m);o.focal=m[0]*o.w/2;
      }else{
        var fy=finite(e.fovY,finite(p.fovY,0));
        var focal=finite(e.focal,finite(p.focal,0));
        o.focal=focal>0 ? focal*kx : fy>1 && fy<179 ? o.h*.5/Math.tan(fy*Math.PI/360) : frame.focal;
        projection(o.focal,o.w,o.h,0.05,1000,o.proj);
      }
      o.fovY=2*Math.atan(1/o.proj[5])*180/Math.PI;
    }
    var h = p.head || {}, b = frame.head.basis;
    var r = h.r || [1, 0, 0], u = h.u || [0, 1, 0], bk = h.b || [0, 0, 1], ps = h.p || [0, 0, 0];
    for (var k = 0; k < 3; k++) { b[k] = finite(r[k], k === 0 ? 1 : 0); b[3 + k] = finite(u[k], k === 1 ? 1 : 0); b[6 + k] = finite(bk[k], k === 2 ? 1 : 0); frame.head.pos[k] = finite(ps[k], 0); }
    frame.head.sixDof = !!h.sixDof;
    frame.hands[0] = frame.hands[1] = null;
    var hs = Array.isArray(p.hands) ? p.hands : [];
    for (var j = 0; j < hs.length && j < 2; j++) {
      var src = hs[j], side = src.side === 0 ? 0 : 1;
      if (frame.hands[side] || !Array.isArray(src.joints) || src.joints.length !== 63) continue;
      var d = frame.slots[side];
      d.side = side; d.present = true; d.conf = finite(src.conf, 0); d.pinch = !!src.pinch; d.talk = !!src.talk;
      d.palm = finite(src.palm, 0); d.depth = finite(src.depth, 0); d.lost = !!src.lost;
      var ok = true;
      for (var q = 0; q < 63; q++) { var v = src.joints[q]; if (typeof v !== 'number' || !isFinite(v) || Math.abs(v) > 5) { ok = false; break; } d.joints[q] = v; }
      if (!ok) continue;
      if (Array.isArray(src.image) && src.image.length === 63) for (q = 0; q < 63; q++) d.image[q] = finite(src.image[q], 0);
      var ray = src.ray || {}, ro = ray.o || [0, 0, 0], rd = ray.d || [0, 0, -1];
      for (q = 0; q < 3; q++) { d.ray.o[q] = finite(ro[q], 0); d.ray.d[q] = finite(rd[q], q === 2 ? -1 : 0); }
      frame.hands[side] = d;
    }
    var vo = p.voice || {};
    frame.voice.mode = vo.mode === 1 ? 1 : 0; frame.voice.muted = !!vo.muted; frame.voice.held = !!vo.held;
    frame.voice.sending = !!vo.sending; frame.voice.mic = !!vo.mic;
    frame.systemUi = !!p.systemUi;
    var ev = Array.isArray(p.ev) ? p.ev : [];
    for (var n = 0; n < ev.length && n < 32; n++) event(ev[n]);
  }

  function event(e) {
    if (!e || typeof e.k !== 'string') return;
    if (e.k === 'text' || e.k === 'textCancel') {
      var w = textWaits[e.id];
      if (w) { delete textWaits[e.id]; w(e.k === 'text' ? String(e.value) : null); }
    }
    emit(e.k, e);
  }

  // ---------------- ponte 1 (compatibilidade) ----------------
  var v1Pinch = [false, false];
  // Perfis de Visor.kt e VisorWindow.swift. O pacote antigo não contém o visor.
  var visors = {
    shinecon: { name: 'Shinecon', barrel: LENS.barrelK },
    vrbox: { name: 'VR Box', sep: 65, side: 60, bottom: 0, barrel: 0.1525 },
    cardboard: { name: 'Google Cardboard', sep: 63.9, side: 52.4, bottom: 32, barrel: 0.122 }
  };
  var chosen = 'shinecon';
  function known(id) { return typeof id === 'string' && Object.prototype.hasOwnProperty.call(visors, id); }
  try {
    var saved = localStorage.getItem('gilla.aerion.visor');
    if (known(saved)) chosen = saved;
  } catch (_) {}
  function pointsPerMm(h) {
    var d = devicePixelRatio || 1;
    if (/iPhone|iPod/.test(UA)) {
      var px = Math.round(Math.min(screen.width, screen.height) * d);
      var ppi = d < 2.5 ? 326 : px === 1080 ? (Math.round(Math.max(screen.width, screen.height)*d) === 1920 ? 401 : 476) : 460;
      return ppi / (25.4*d);
    }
    // Android não expõe o dpi físico ao WebView. Use a densidade nominal ou o fallback do launcher.
    return /Android/.test(UA) && h >= 300 && h <= 540 ? 160/25.4 : h/68;
  }
  function readV1(pk, mode, talking, optical) {
    frame.gamepads=[];
    frame.version = 1; frame.compat = true;
    frame.t = now() / 1000;
    var w = innerWidth, h = innerHeight;
    frame.screen.w = w; frame.screen.h = h; frame.screen.density = devicePixelRatio || 1;
    // olhos do LensLayout.eyeFrames
    var sep = w * LENS.separation, side = Math.max(1, Math.floor(Math.min(h * LENS.sizeOfHeight, sep * LENS.fillOfSeparation)));
    var cy = h * (1 - LENS.bottomMargin) - side / 2, top = Math.max(0, Math.round(cy - side / 2));
    var lx = Math.round(w / 2 - sep / 2 - side / 2), rx = Math.round(w / 2 + sep / 2 - side / 2);
    var automatic = !!(optical && known(optical.visor));
    frame.visorAuto = automatic;
    frame.visor = automatic ? optical.visor : chosen;
    var model = visors[frame.visor];
    frame.lens.k = model.barrel;
    frame.lens.s = model.sep ? 1/(1-model.barrel) : LENS.barrelS;
    if (model.sep) {
      var mm = automatic ? finite(optical.perMm,0) : 0;
      if (!(mm > 0)) mm = pointsPerMm(h);
      mm = Math.min(mm, w/(model.sep+model.side), h*0.98/model.side);
      sep = model.sep * mm;
      side = Math.max(1, Math.floor(Math.min(model.side*mm, sep*LENS.fillOfSeparation)));
      cy = model.bottom ? h-model.bottom*mm : h/2;
      top = Math.round(Math.max(0,Math.min(h-side,cy-side/2)));
      lx = Math.max(0,Math.round((w-sep-side)/2));
      rx = Math.min(w-side,Math.round((w+sep-side)/2));
    }
    var aspect = Math.max(0.1,finite(pk[4], 4 / 3));
    var imgAspect = Math.max(aspect, 1 / Math.max(aspect, 1e-3));      // lado maior / menor da imagem
    // XrScene: focal = 0,5·lado maior em pontos / tan(fov/2), com a imagem cobrindo o olho quadrado
    var focal = finite(optical && optical.focal,0.5 * side * imgAspect / Math.tan(V1.fovLongDeg * Math.PI / 360));
    frame.stereo = true; frame.focal = focal; frame.halfIpd = finite(optical && optical.halfIpd,V1.halfIpd); frame.eyeCount = 2;
    frame.mirrored = !!pk[3];
    for (var i = 0; i < 2; i++) {
      var o = frame.eyes[i];
      o.x = i ? rx : lx; o.y = top; o.w = side; o.h = side; o.offset = i ? frame.halfIpd : -frame.halfIpd; o.focal = focal;
      o.fovY = 2 * Math.atan(side / 2 / focal) * 180 / Math.PI;
      projection(focal, side, side, 0.05, 1000, o.proj);
    }
    // cabeça: right/up/fwd do mundo do launcher (x leste, y norte, z cima) → y para cima
    var gl = function (v, k, out, at) { out[at] = finite(v[0], 0) * k; out[at + 1] = finite(v[2], 0) * k; out[at + 2] = -finite(v[1], 0) * k; };
    var b = frame.head.basis;
    gl(pk[0] || [1, 0, 0], 1, b, 0); gl(pk[1] || [0, 0, 1], 1, b, 3); gl(pk[2] || [0, 1, 0], -1, b, 6);
    frame.head.pos.fill(0); frame.head.sixDof = false;
    // mãos: o mesmo cálculo do lobby do launcher, com a imagem cobrindo o olho (CoverTransform, fill)
    frame.hands[0] = frame.hands[1] = null;
    var iw = aspect >= 1 ? 1 : aspect, ih = aspect >= 1 ? 1 / aspect : 1;     // proporção da imagem (largura 1 ou altura 1)
    var scale = side / Math.min(iw, ih);                                       // pontos por unidade normalizada da imagem
    var offX = (side - iw * scale) / 2, offY = (side - ih * scale) / 2;
    var mapX = function (nx) { return nx * iw * scale + offX; }, mapY = function (ny) { return ny * ih * scale + offY; };
    for (var r = 5; r < pk.length; r++) {
      var row = pk[r];
      if (!Array.isArray(row) || !Array.isArray(row[1]) || row[1].length !== 63) continue;
      var s = row[0] === 0 ? 0 : 1, xyz = row[1];
      if (!xyz.every(Number.isFinite)) continue;
      if (frame.hands[s]) continue;
      var d = frame.slots[s];
      for (var q = 0; q < 63; q++) d.image[q] = finite(xyz[q], 0);
      var px = (xyz[27] - xyz[0]) * iw * scale, py = (xyz[28] - xyz[1]) * ih * scale;
      var palmPx = Math.max(8, Math.hypot(px, py));
      var depth = V1.realPalmM * focal / palmPx, mpp = V1.realPalmM / palmPx, zw = xyz[2];
      for (var k = 0; k < 21; k++) {
        var nx = frame.mirrored ? 1 - xyz[k * 3] : xyz[k * 3];
        var u = mapX(nx), v = mapY(xyz[k * 3 + 1]);
        var dd = Math.max(0.05, depth + (xyz[k * 3 + 2] - zw) * iw * scale * mpp);
        d.joints[k * 3] = (u - side / 2) / focal * dd;
        d.joints[k * 3 + 1] = -(v - side / 2) / focal * dd;
        d.joints[k * 3 + 2] = -dd;
      }
      // pinça com a mesma histerese do PinchGesture
      var tx = xyz[12] - xyz[24], ty = (xyz[13] - xyz[25]) * ih / iw, tz = (xyz[14] - xyz[26]) * 0.6;
      var ratio = Math.hypot(tx, ty, tz) / Math.max(1e-4, palmPx / (iw * scale));
      v1Pinch[s] = v1Pinch[s] ? ratio < V1.pinchRelease : ratio < V1.pinchPress;
      d.pinch = v1Pinch[s];
      d.talk = false; d.palm = 0; d.conf = 1; d.depth = depth; d.side = s; d.present = true; d.lost = false;
      // ponteiro: pulso → base do médio, 3 palmas à frente, raio saindo do centro da cabeça
      var wx = mapX(frame.mirrored ? 1 - xyz[0] : xyz[0]), wy = mapY(xyz[1]);
      var mx = mapX(frame.mirrored ? 1 - xyz[27] : xyz[27]), my = mapY(xyz[28]);
      var sx = wx + (mx - wx) * V1.pointerReach, sy = wy + (my - wy) * V1.pointerReach;
      var dx = (sx - side / 2) / focal, dy = -(sy - side / 2) / focal, l = Math.hypot(dx, dy, 1);
      d.ray.d[0] = dx / l; d.ray.d[1] = dy / l; d.ray.d[2] = -1 / l;
      d.ray.o[0] = d.joints[27]; d.ray.o[1] = d.joints[28]; d.ray.o[2] = d.joints[29];
      frame.hands[s] = d;
    }
    for (var z = 0; z < 2; z++) if (!frame.hands[z]) v1Pinch[z] = false;
    frame.voice.mode = mode === 1 ? 1 : 0; frame.voice.muted = false; frame.voice.held = !!talking && mode !== 1;
    frame.voice.sending = !!talking; frame.voice.mic = true;
    frame.systemUi = false;
  }

  // ---------------- entrada do launcher ----------------
  var B = {
    uaVersion: uaVersion,
    visorName: function () { return frame.visor ? visors[frame.visor].name : 'Launcher'; },
    cycleVisor: function () {
      if (frame.visorAuto) return;
      chosen = chosen === 'shinecon' ? 'vrbox' : chosen === 'vrbox' ? 'cardboard' : 'shinecon';
      frame.visor = chosen;
      try { localStorage.setItem('gilla.aerion.visor',chosen); } catch (_) {}
    },
    /** 0 = nenhum quadro ainda; 1 = só a ponte antiga; 2 = ponte nova. */
    launcher: 0,
    lastAt: -Infinity,
    frames: 0,
    frame: frame,
    /** O jogo desenha os dois olhos com estas matrizes (bit 16 da resposta). */
    presenting: false, showExit: false,
    /** O jogo não usa os pontos na imagem: o launcher manda um pacote menor (bit 32). */
    lightPacket: false,
    /** Bits da sala de voz do jogo (bits 2, 4 e 8 da resposta). */
    company: false, pushToTalk: false, transmitting: false,
    get live() { return now() - this.lastAt < 450; },
    get inAerion() { return uaVersion > 0 || this.launcher > 0; },
    get canTypeNatively() { return this.launcher >= 2; },
    on: function (type, fn) { (listeners[type] = listeners[type] || []).push(fn); return function () { B.off(type, fn); }; },
    off: function (type, fn) { var l = listeners[type]; if (l) { var i = l.indexOf(fn); if (i >= 0) l.splice(i, 1); } },
    projection: projection,
    request: function (r) { if (requests.length < 8) requests.push(r); },
    /** Teclado do launcher (ponte 2). Resolve com o texto ou null (cancelado / sem launcher novo). */
    requestText: function (opt) {
      opt = opt || {};
      var id = String(opt.id || 'txt').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 40) || 'txt';
      if (this.launcher < 2) return Promise.resolve(null);
      if (textWaits[id]) textWaits[id](null);
      return new Promise(function (resolve) {
        textWaits[id] = resolve;
        B.request({ k: 'text', id: id, title: String(opt.title || '').slice(0, 60), value: String(opt.value || '').slice(0, 200), max: opt.max | 0 || 64, kind: opt.kind || 'text' });
      });
    },
    exit: function () { this.request({ k: 'exit' }); },
    openMenu: function (open) { this.request({ k: 'menu', open: open !== false }); },
    haptic: function (strong) { this.request({ k: 'haptic', strong: !!strong }); },
    sfx: function (name) { this.request({ k: 'sfx', n: String(name) }); },
    notice: function (text) { this.request({ k: 'notice', text: String(text).slice(0, 120) }); },
    recenter: function () { this.request({ k: 'recenter' }); },
    emit: emit
  };

  window.aerionFrame = function (pk, mode, talking, v2) {
    try {
      if (v2 && typeof v2 === 'object' && v2.v >= 2) { readV2(v2); B.launcher = 2; }
      else if (Array.isArray(pk)) { readV1(pk, mode, talking, v2); B.launcher = Math.max(B.launcher, 1); }
      else return 1;
      B.lastAt = now(); B.frames++;
      emit('frame', frame);
    } catch (e) { console.error('[aerion-bridge]', e); }
    var f = (B.company ? 2 : 0) | (B.pushToTalk ? 4 : 0) | (B.transmitting ? 8 : 0) | (B.presenting ? 16 : 0) | (B.lightPacket ? 32 : 0);
    // Na ponte 1 o retorno precisa ser um inteiro. O bit 0 mostra o botão
    // nativo que fecha a WebView, e os outros bits mantêm a voz funcionando.
    if (frame.compat) {
      requests.length = 0;
      return f | (B.showExit ? 1 : 0);
    }
    if (!requests.length) return f;
    var out = { f: f, r: requests.slice(0, 8) };
    requests.length = 0;
    return out;
  };

  window.AerionBridge = B;
})();
