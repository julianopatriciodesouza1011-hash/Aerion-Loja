// Loading-only visual adaptation from the user-provided Gilla WebXR reference.
(() => {
  const cvs = document.getElementById('bootCanvas'), g = cvs.getContext('2d');
  const BAYER = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5].map(v => (v + 0.5) / 16);
  const STEP_AT = [0, 0.5, 0.9, 1.3], STEPS = [20, 40, 80, 160];
  const hash = x => { const s = Math.sin(x * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
  const clamp01 = v => Math.max(0, Math.min(1, v));
  // the head picture (the Santa-hat Gilla, drawn as it is)
  const head = document.createElement('canvas'); head.width = head.height = 512;
  let headReady = false;
  const img = new Image();
  img.onload = () => {
    const hg = head.getContext('2d', { willReadFrequently: true });
    hg.drawImage(img, 0, 0, 512, 512);
    headReady = true;
  };
  img.src = 'loading-gilla-yellow.png';
  img.onerror = () => { bootNote='ERRO NA IMAGEM DE ABERTURA'; headReady=true; };
  const small = document.createElement('canvas'), sg = small.getContext('2d', { willReadFrequently: true });
  const words = document.createElement('canvas'); words.width = 256; words.height = 88; const wg = words.getContext('2d');
  function drawHead(cells, gain, levels, reveal, shove, bandX, bandY) {
    small.width = small.height = cells;
    sg.imageSmoothingEnabled = true; sg.imageSmoothingQuality = 'high';
    sg.clearRect(0, 0, cells, cells); sg.drawImage(head, 0, 0, cells, cells);
    const src = sg.getImageData(0, 0, cells, cells), sp = src.data, out = sg.createImageData(cells, cells), op = out.data;
    const steps = Math.max(levels, 2) - 1;
    for (let y = 0; y < cells; y++) {
      const v = 1 - (y + 0.5) / cells, sh = Math.abs(v - bandX) <= bandY ? shove : 0;
      for (let x = 0; x < cells; x++) {
        const sx = Math.min(cells - 1, Math.max(0, x + sh)), si = (y * cells + sx) * 4, di = (y * cells + x) * 4;
        const d = BAYER[(y & 3) * 4 + (x & 3)];
        for (let c = 0; c < 3; c++) op[di + c] = Math.floor(clamp01(sp[si + c] / 255 * gain) * steps + d) / steps * 255;
        const r = Math.hypot((x + 0.5) / cells - 0.5, (y + 0.5) / cells - 0.5) * 2;
        op[di + 3] = r <= reveal + (d - 0.5) * 0.1 ? sp[si + 3] : 0;
      }
    }
    sg.putImageData(out, 0, 0);
    g.imageSmoothingEnabled = false; g.drawImage(small, 32, 0, 512, 512);
  }
  function grad(y0, y1, a, b) { const gr = wg.createLinearGradient(0, y0, 0, y1); gr.addColorStop(0, a); gr.addColorStop(1, b); return gr; }
  function drawWords(label, fill, gain) {
    wg.clearRect(0, 0, 256, 88);
    wg.textAlign = 'center'; wg.textBaseline = 'top';
    wg.font = '700 24px Silkscreen, "Courier New", monospace';
    wg.fillStyle = '#001a33'; wg.fillText('GILLA', 129, 4);
    wg.fillStyle = grad(3, 26, 'rgb(170,240,255)', 'rgb(60,170,255)'); wg.fillText('GILLA', 128, 3);
    wg.font = '400 8px Silkscreen, "Courier New", monospace';
    wg.fillStyle = grad(32, 41, 'rgb(255,255,255)', 'rgb(225,225,235)'); wg.fillText(label, 128, 33);
    const bars = Math.round(fill * 30);
    for (let i = 0; i < 30; i++) for (let r = 47; r < 52; r++) {
      if (i < bars) { const t = (r - 47) / 4; wg.fillStyle = `rgb(${Math.round(170 - 110 * t)},${Math.round(240 - 70 * t)},255)`; }
      else wg.fillStyle = 'rgb(28,36,52)';
      wg.fillRect(23 + i * 7, r, 6, 1);
    }
    wg.fillStyle = bootNote ? 'rgb(255,214,120)' : 'rgb(140,138,145)'; wg.fillText(bootNote || 'GILLA REWORK  v0.52', 128, 70);
    g.globalAlpha = gain; g.imageSmoothingEnabled = false; g.drawImage(words, 0, 528, 576, 198); g.globalAlpha = 1;
  }
  let bootNote = '', t0 = performance.now(), last = t0, prog = 0, shown = 0, done = false, state = 'loading', exitAt = -1, exitCb = null, introPlayed = false, readyCb = null;
  const menu = document.getElementById('menu'), boot = document.getElementById('boot');
  window.gillaBoot = {
    getState: () => ({state,progress:prog,shown,headReady}),
    progress: p => { prog = Math.max(prog, Math.min(1, p)); },
    note: t => { bootNote = String(t || '').toUpperCase().slice(0, 40); },
    done: () => { prog = 1; done = true; },
    onReady: cb => { readyCb = cb; if (state === 'ready') cb(); },
    exit: cb => { if (state === 'exiting') return; state = 'exiting'; exitAt = (performance.now() - t0) / 1000; exitCb = cb; menu.classList.remove('on'); },
    hide: () => { boot.hidden = true; state = 'hidden'; },
    show: () => { boot.hidden = false; boot.classList.remove('out'); t0 = performance.now(); state = 'ready'; exitAt = -1; menu.classList.add('on'); requestAnimationFrame(frame); },
  };
  function frame(now) {
    if (state === 'hidden') return;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const t = (now - t0) / 1000, s = t - 0.6;
    shown = Math.abs(prog - shown) <= dt * 1.5 ? prog : shown + Math.sign(prog - shown) * dt * 1.5;
    // No autoplay sound or network access in the mobile adaptation.
    if (state === 'loading' && done && headReady && t >= 0.45) { state = 'ready'; menu.classList.add('on'); if (readyCb) readyCb(); }
    let idx = s < STEP_AT[1] ? 0 : s < STEP_AT[2] ? 1 : s < STEP_AT[3] ? 2 : 3, levels = idx === 3 ? 6 : 3, gain = 0, reveal = 0;
    if (s > 0) { const up = clamp01(s / 0.8); gain = (1 - (1 - up) * (1 - up)) * 0.7 + 0.3; reveal = Math.min(s * 3 + 0.36, 1.5); }
    if (s < STEP_AT[3]) gain *= (1 - Math.max(s, 0) / STEP_AT[3]) * -0.3 * hash(Math.floor(t * 14)) + 1;
    let wordsGain = bootNote ? 1 : clamp01((s - 0.9) / 0.6);
    if (state === 'exiting') {
      const e = clamp01((t - exitAt) / 0.24);
      idx = Math.min(idx, 3 - Math.floor(e * 3.99)); gain *= 1 - e; levels = 3; wordsGain *= 1 - clamp01(e * 1.6);
      if (e >= 1) {
        boot.classList.add('out');
        setTimeout(() => { boot.hidden = true; boot.classList.remove('out'); }, 300);
        state = 'hidden'; const cb = exitCb; exitCb = null; if (cb) cb(); return;
      }
    }
    let shove = 0, bandX = 0.5, bandY = 0;
    if (state !== 'exiting' && s > 0) {
      const f = Math.floor(t / 0.11);
      if (hash(f * 1.7 + 3) < (s >= STEP_AT[3] ? 0.035 : 0.3)) { bandX = hash(f + 23); bandY = hash(f + 31) * 0.07 + 0.02; shove = Math.round((hash(f + 11) * 2 - 1) * 0.06 * STEPS[idx]); levels = 3; }
    }
    g.fillStyle = '#000'; g.fillRect(0, 0, cvs.width, cvs.height);
    if (s > 0 && headReady) drawHead(STEPS[idx], gain, levels, reveal, shove, bandX, bandY);
    drawWords(state === 'loading' ? 'CARREGANDO ' + Math.round(shown * 100) + '%' : 'PRONTO', state === 'loading' ? shown : 1, wordsGain);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
})();
