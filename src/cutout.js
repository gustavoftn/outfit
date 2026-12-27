// Recorte com IA executado localmente no navegador; as imagens não são enviadas a uma API de terceiros.

// desenha a foto num canvas com no máximo max px no lado maior
export function draw(b, max) {
  const s = Math.min(1, max / Math.max(b.width, b.height)), c = document.createElement('canvas');
  c.width = Math.max(1, b.width * s | 0); c.height = Math.max(1, b.height * s | 0);
  c.getContext('2d', { willReadFrequently: true }).drawImage(b, 0, 0, c.width, c.height);
  return c;
}

// tira o fundo com a IA e deixa o resultado no próprio canvas
export async function removeBg(c, onStatus) {
  onStatus?.('Carregando o modelo de IA no navegador… (primeiro uso pode demorar)');
  const input = await new Promise((resolve, reject) => c.toBlob(v => v ? resolve(v) : reject(Error('não consegui preparar a imagem')), 'image/png'));
  let removeBackground;
  try {
    ({ removeBackground } = await import('@imgly/background-removal'));
  } catch {
    throw Error('Não consegui carregar o módulo de recorte. Confira a instalação das dependências e tente novamente.');
  }

  const config = {
    model: 'isnet_fp16',
    device: globalThis.navigator?.gpu ? 'gpu' : 'cpu',
    output: { format: 'image/png', type: 'foreground' },
    progress: (key, current, total) => {
      if (total > 0) onStatus?.(`Preparando IA: ${Math.round(current / total * 100)}%`);
    }
  };
  let result;
  try {
    onStatus?.('A IA está identificando a peça…');
    result = await removeBackground(input, config);
  } catch (gpuError) {
    if (config.device !== 'gpu') throw gpuError;
    onStatus?.('Acelerador indisponível; tentando processamento compatível…');
    result = await removeBackground(input, { ...config, device: 'cpu' });
  }
  onStatus?.('Refinando as bordas…');
  const transparent = await createImageBitmap(result);
  c.width = transparent.width; c.height = transparent.height;
  c.getContext('2d', { willReadFrequently: true }).drawImage(transparent, 0, 0);
}

// b: ImageBitmap. edge: 0..100 (borda mais justa ↔ mais solta)
export async function cut(b, mode, edge, onStatus) {
  const c = draw(b, 1400), w = c.width, h = c.height, x = c.getContext('2d', { willReadFrequently: true });
  let d = x.getImageData(0, 0, w, h), a = d.data;

  if (mode === 'ia') {
    await removeBg(c, onStatus);
    d = x.getImageData(0, 0, c.width, c.height); a = d.data;
  } else if (mode === 'liso') {
    const tol = 10 + edge * 0.6;
    const ring = []; for (let i = 0; i < w; i += 3) ring.push(i, (h - 1) * w + i); for (let j = 0; j < h; j += 3) ring.push(j * w, j * w + w - 1);
    const med = k => { const v = ring.map(i => a[i * 4 + k]).sort((p, q) => p - q); return v[v.length >> 1] }, bg = [med(0), med(1), med(2)];
    const dist = i => Math.hypot(a[i * 4] - bg[0], a[i * 4 + 1] - bg[1], a[i * 4 + 2] - bg[2]), L = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) L[i] = a[i * 4] * .3 + a[i * 4 + 1] * .59 + a[i * 4 + 2] * .11;
    const rough = i => { const q = i % w, j = i / w | 0; let m = 0; for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const X = q + dx, Y = j + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; m = Math.max(m, Math.abs(L[Y * w + X] - L[i])) } return m };
    const seen = new Uint8Array(w * h), st = [], push = i => { if (!seen[i] && (a[i * 4 + 3] < 10 || (dist(i) < tol && rough(i) < 8))) { seen[i] = 1; st.push(i) } };
    for (let i = 0; i < w; i++) { push(i); push((h - 1) * w + i) } for (let j = 0; j < h; j++) { push(j * w); push(j * w + w - 1) }
    while (st.length) { const i = st.pop(), q = i % w; if (q) push(i - 1); if (q < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < w * (h - 1)) push(i + w) }
    for (let i = 0; i < w * h; i++) if (seen[i]) a[i * 4 + 3] = 0; else { const q = i % w; if ((q && seen[i - 1]) || (q < w - 1 && seen[i + 1]) || (i >= w && seen[i - w]) || (i < w * (h - 1) && seen[i + w])) a[i * 4 + 3] = Math.min(a[i * 4 + 3], Math.round(255 * Math.min(1, dist(i) / (tol * 2.2)))) }
    x.putImageData(d, 0, 0);
  }

  return trim(c, a);
}

// corta rente à peça e limita o tamanho salvo. a: pixels RGBA do canvas
export function trim(c, a) {
  const outW = c.width, outH = c.height;
  let x0 = outW, y0 = outH, x1 = -1, y1 = -1;
  for (let j = 0; j < outH; j++) for (let i = 0; i < outW; i++) if (a[(j * outW + i) * 4 + 3] > 12) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j }
  if (x1 < x0) throw Error('a IA não achou nenhuma peça na foto. Tente outra foto ou “Fundo liso”.');
  const cw = x1 - x0 + 1, ch = y1 - y0 + 1, k = Math.min(1, MAX / Math.max(cw, ch));
  const o = document.createElement('canvas'); o.width = Math.round(cw * k); o.height = Math.round(ch * k);
  const ox = o.getContext('2d'); ox.imageSmoothingQuality = 'high'; ox.drawImage(c, x0, y0, cw, ch, 0, 0, o.width, o.height);
  return compress(o);
}

// Comprime antes de enviar: o guarda-roupa inteiro é baixado ao abrir o app, então cada peça
// fica com no máximo 800 px e ~160 KB. WEBP mantém o fundo transparente; baixa a qualidade
// aos poucos até caber. Sem WEBP (Safari antigo), cai para PNG.
const MAX = 800, TARGET = 160 * 1024;
const blobOf = (c, type, q) => new Promise(r => c.toBlob(r, type, q));
async function compress(c) {
  let q = 0.85, b = await blobOf(c, 'image/webp', q);
  if (b?.type !== 'image/webp') return blobOf(c, 'image/png');
  while (b.size > TARGET && q > 0.5) { q -= 0.1; b = await blobOf(c, 'image/webp', q) }
  if (b.size > TARGET && c.width > 480) {
    const s = document.createElement('canvas'), k = 480 / Math.max(c.width, c.height);
    s.width = Math.round(c.width * k); s.height = Math.round(c.height * k);
    const x = s.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(c, 0, 0, s.width, s.height);
    b = await blobOf(s, 'image/webp', 0.7);
  }
  return b;
}

