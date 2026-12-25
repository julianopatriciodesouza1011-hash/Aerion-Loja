/*
 * paths.js — o código do jogo pede os arquivos pelos caminhos de sempre ("lobby/tex/x.jpg", "gilla.fbx"...); no pacote
 * eles ficam separados por tipo (maps/, textures/, audio/, models/, assets/, js/). Esta é a mesma regra que o build usou
 * para colocar cada arquivo; aqui ela é aplicada a fetch, XHR, imagens, áudio e módulos de áudio. Caminhos que não são do
 * jogo (outros domínios, data:, blob:) passam direto.
 */
(function () {
  'use strict';
  var MAPS = /^(lobby|sandbox|modes|roam|cave)\//;
  var TOP_TEX = /^(Gilla_Albedo\.png|Gilla_Eye\.png|loading-gilla-yellow\.png|app-icon\.png)$/;
  var TOP_JS = /^(voice-pitch-worklet\.js|native-mic-worklet\.js)$/;

  // arquivos idênticos guardados uma vez só (o build preenche; caminho lógico → caminho lógico do arquivo guardado)
  var DEDUPE = {"cave/Gilla_Item_OreEmeraldL.pack": "cave/Gilla_Item_OreCyaniteL.pack", "cave/Gilla_Item_OreEmeraldM.pack": "cave/Gilla_Item_OreCyaniteM.pack", "cave/Gilla_Item_OreEmeraldS.pack": "cave/Gilla_Item_OreCyaniteS.pack", "cave/Gilla_Item_OreGoldL.pack": "cave/Gilla_Item_OreCopperL.pack", "cave/Gilla_Item_OreGoldM.pack": "cave/Gilla_Item_OreCopperM.pack", "cave/Gilla_Item_OreGoldS.pack": "cave/Gilla_Item_OreCopperS.pack", "cave/Gilla_Item_OreSilverL.pack": "cave/Gilla_Item_OreCopperL.pack", "cave/Gilla_Item_OreSilverM.pack": "cave/Gilla_Item_OreCopperM.pack", "cave/Gilla_Item_OreSilverS.pack": "cave/Gilla_Item_OreCopperS.pack", "cosmetics/models/Cos_ModBadge.pack": "cosmetics/models/Cos_KaosBadge.pack", "cosmetics/models/Cos_ReaperSkin.pack": "cosmetics/models/Cos_DragonSkin.pack", "cosmetics/models/Cos_VoidWalkerSkin.pack": "cosmetics/models/Cos_DragonSkin.pack", "roam/audio/Grinner_Step_1.ogg": "modes/audio/Grinner_Step_1.ogg", "roam/tex/mon_Grinner.jpg": "modes/tex/mon_Grinner.jpg", "sandbox/models/Gilla_SandboxDrumRed.pack": "sandbox/models/Gilla_SandboxDrum.pack", "sandbox/tex/Crush_Albedo.png": "lobby/tex/Crush_Albedo.png", "sandbox/tex/Gilla_ApeLime_Albedo.jpg": "lobby/tex/Gilla_ApeLime_Albedo.jpg", "sandbox/tex/Pickaxe_Albedo.png": "lobby/tex/Pickaxe_Albedo.png", "sandbox/tex/Robot_Albedo.png": "lobby/tex/Robot_Albedo.png", "sandbox/tex/Rot_Albedo.png": "lobby/tex/Rot_Albedo.png"};

  function remapPath(p) {
    if (Object.prototype.hasOwnProperty.call(DEDUPE, p)) p = DEDUPE[p];
    if (MAPS.test(p)) {
      if (/\/tex\/|\/lm\//.test(p)) return 'textures/' + p;
      if (/\/audio\//.test(p)) return 'audio/' + p;
      if (/\/models\//.test(p)) return 'models/' + p;
      return 'maps/' + p;
    }
    if (/^cosmetics\//.test(p)) {
      if (/^cosmetics\/tex\//.test(p)) return 'textures/' + p;
      if (/^cosmetics\/models\//.test(p)) return 'models/' + p;
      if (/\.ogg$/.test(p)) return 'audio/' + p;
      return 'assets/' + p;
    }
    if (p === 'gilla.fbx') return 'models/gilla.fbx';
    if (TOP_TEX.test(p)) return 'textures/' + p;
    if (TOP_JS.test(p)) return 'js/' + p;
    if (p === 'services.json') return 'assets/services.json';
    if (/^fonts\//.test(p)) return 'assets/' + p;
    if (/^[^/]+\.txt$/.test(p)) return 'assets/licenses/' + p;
    return null;
  }

  var base = new URL('./', document.baseURI || location.href);
  function remap(input) {
    try {
      var raw = String(input);
      if (/^(data|blob|about|javascript):/i.test(raw)) return input;
      var u = new URL(raw, document.baseURI);
      if (u.origin !== base.origin || u.pathname.indexOf(base.pathname) !== 0) return input;
      var rel = decodeURIComponent(u.pathname.slice(base.pathname.length));
      var to = remapPath(rel);
      if (!to) return input;
      return new URL(to.split('/').map(encodeURIComponent).join('/') + u.search + u.hash, base).href;
    } catch (e) { return input; }
  }
  window.__gillaPath = { remap: remap, remapPath: remapPath };

  var nativeFetch = window.fetch.bind(window);
  window.fetch = function (input, init) {
    if (input instanceof Request) { var r = remap(input.url); return nativeFetch(r === input.url ? input : new Request(r, input), init); }
    return nativeFetch(remap(input), init);
  };
  var open = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function (m, url) { var a = Array.prototype.slice.call(arguments); a[1] = remap(url); return open.apply(this, a); };
  function hookSrc(proto) {
    var d = Object.getOwnPropertyDescriptor(proto, 'src');
    if (!d || !d.set) return;
    Object.defineProperty(proto, 'src', { configurable: true, enumerable: d.enumerable, get: d.get, set: function (v) { d.set.call(this, remap(v)); } });
  }
  hookSrc(HTMLImageElement.prototype);
  hookSrc(HTMLMediaElement.prototype);
  var NativeAudio = window.Audio;
  var AudioWrap = function (src) { return src === undefined ? new NativeAudio() : new NativeAudio(remap(src)); };
  AudioWrap.prototype = NativeAudio.prototype;
  window.Audio = AudioWrap;
  if (window.AudioWorklet && AudioWorklet.prototype.addModule) {
    var add = AudioWorklet.prototype.addModule;
    AudioWorklet.prototype.addModule = function (url, o) { return add.call(this, remap(url), o); };
  }
})();
