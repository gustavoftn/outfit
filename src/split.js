// Separa as peças de uma colagem (Pinterest, print de loja, várias roupas na mesma foto).
// Tudo local: acha as manchas soltas, corta as que só se encostam e junta os pares (tênis, chinelos).
// As funções daqui recebem ImageData e não usam a página, para dar para testar isoladas.

const LOW = 320; // lado maior da máscara reduzida, onde as peças são procuradas

// ---------- fundo de cor única ----------
// Colagens têm fundo digital, exatamente da mesma cor: dá para tirar sem IA e sem comer peças parecidas com ele.
// Devolve a máscara (1 = peça) ou null se o fundo não for liso.
export function flatMask({ data: a, width: w, height: h }) {
  const ring = [];
  for (let i = 0; i < w; i += 3) ring.push(i, (h - 1) * w + i);
  for (let j = 0; j < h; j += 3) ring.push(j * w, j * w + w - 1);
  const med = k => { const v = ring.map(i => a[i * 4 + k]).sort((p, q) => p - q); return v[v.length >> 1] };
  const bg = [med(0), med(1), med(2)];
  const off = i => a[i * 4 + 3] < 10 ? 0 : Math.max(Math.abs(a[i * 4] - bg[0]), Math.abs(a[i * 4 + 1] - bg[1]), Math.abs(a[i * 4 + 2] - bg[2]));
  if (ring.filter(i => off(i) <= 8).length < ring.length * 0.9) return null;

  // fundo = pixel da cor do fundo com vizinhança também lisa (tecido da mesma cor tem textura)
  const n = w * h, near = new Uint8Array(n), flat = new Uint8Array(n);
  for (let i = 0; i < n; i++) near[i] = off(i) <= 8 ? 1 : 0;
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    let c = 0, t = 0;
    for (let y = Math.max(0, j - 1); y <= Math.min(h - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(w - 1, i + 1); x++) { t++; c += near[y * w + x] }
    flat[j * w + i] = c === t ? 1 : 0;
  }
  // vale o que está ligado à borda da imagem e também os vãos fechados (entre as pernas, na alça da bolsa)
  const { label, comps } = components(flat, w, h), bgOk = new Uint8Array(comps.length + 1);
  const white = Math.min(...bg) > 245; // no fundo branco, um vão fechado pode ser a própria roupa branca: fica como peça
  for (const c of comps) bgOk[c.id] = c.edge || (!white && c.area > n * 0.0002) ? 1 : 0;
  const m = new Uint8Array(n).fill(1);
  for (let i = 0; i < n; i++) if (bgOk[label[i]]) m[i] = 0;
  // devolve ao fundo a faixa de 1 px que a checagem de vizinhança deixou de fora
  const out = m.slice();
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const k = j * w + i; if (m[k] && near[k] && ((i && !m[k - 1]) || (i < w - 1 && !m[k + 1]) || (j && !m[k - w]) || (j < h - 1 && !m[k + w]))) out[k] = 0 }
  peelHalo(a, out, w, h);
  return out;
}

// O Pinterest deixa um contorno claro em volta de cada recorte. Tira esse contorno, só onde há uma
// linha quase branca na borda e a peça é bem mais escura logo para dentro (roupa branca não muda).
function peelHalo(a, m, w, h) {
  const L = i => a[i * 4] * .3 + a[i * 4 + 1] * .59 + a[i * 4 + 2] * .11, on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x];
  const u = Math.max(1, Math.max(w, h) / 1400), steps = Math.round(9 * u);
  for (let pass = 0; pass < steps; pass++) {
    const kill = [];
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
      const k = j * w + i; if (!m[k] || (on(i - 1, j) && on(i + 1, j) && on(i, j - 1) && on(i, j + 1))) continue;
      // direção para dentro da peça
      let nx = 0, ny = 0; for (let y = -4; y <= 4; y++) for (let x = -4; x <= 4; x++) if (on(i + x, j + y)) { nx += x; ny += y }
      const r = Math.hypot(nx, ny); if (!r) continue;
      let peak = 0; for (let d = 0; d <= 4 * u; d++) { const x = Math.round(i + nx / r * d), y = Math.round(j + ny / r * d); if (on(x, y)) peak = Math.max(peak, L(y * w + x)) }
      if (peak < 130) continue;
      const v = []; for (const d of [9 * u, 12 * u, 15 * u]) { const x = Math.round(i + nx / r * d), y = Math.round(j + ny / r * d); if (on(x, y)) v.push(L(y * w + x)) }
      if (v.length && peak - v.sort((p, q) => p - q)[v.length >> 1] > 45) kill.push(k);
    }
    if (!kill.length) break;
    for (const k of kill) m[k] = 0;
  }
}

// ---------- manchas ----------
function components(m, w, h) {
  const label = new Int32Array(w * h), comps = [], st = [];
  for (let s = 0; s < w * h; s++) {
    if (!m[s] || label[s]) continue;
    const c = { id: comps.length + 1, area: 0, edge: false, x0: w, y0: h, x1: 0, y1: 0 }; label[s] = c.id; st.push(s);
    while (st.length) {
      const k = st.pop(), i = k % w, j = k / w | 0; c.area++;
      if (i < c.x0) c.x0 = i; if (i > c.x1) c.x1 = i; if (j < c.y0) c.y0 = j; if (j > c.y1) c.y1 = j;
      if (!i || !j || i === w - 1 || j === h - 1) c.edge = true;
      if (i && m[k - 1] && !label[k - 1]) { label[k - 1] = c.id; st.push(k - 1) }
      if (i < w - 1 && m[k + 1] && !label[k + 1]) { label[k + 1] = c.id; st.push(k + 1) }
      if (j && m[k - w] && !label[k - w]) { label[k - w] = c.id; st.push(k - w) }
      if (j < h - 1 && m[k + w] && !label[k + w]) { label[k + w] = c.id; st.push(k + w) }
    }
    comps.push(c);
  }
  return { label, comps };
}

// distância aproximada até a borda da mancha
function distance(m, w, h) {
  const d = new Float32Array(w * h), D = 1.414, at = (i, j) => i < 0 || j < 0 || i >= w || j >= h ? 0 : d[j * w + i];
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (m[j * w + i]) d[j * w + i] = Math.min(at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + D, at(i + 1, j - 1) + D);
  for (let j = h - 1; j >= 0; j--) for (let i = w - 1; i >= 0; i--) if (m[j * w + i]) d[j * w + i] = Math.min(d[j * w + i], at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + D, at(i - 1, j + 1) + D);
  return d;
}

// Duas peças que só se encostam formam uma mancha com um "pescoço" estreito. Afina a mancha até ela
// se partir e aceita o corte só se o pescoço for bem menor que as duas partes (manga e perna não são cortadas).
// Com cores diferentes dos dois lados, o pescoço pode ser mais largo.
function cutNeck(m, w, h, area, rgb) {
  const d = distance(m, w, h); let top = 0; for (const v of d) if (v > top) top = v;
  for (let t = 1; t < top; t += 1) {
    const core = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) core[i] = d[i] > t ? 1 : 0;
    const { label, comps } = components(core, w, h), big = comps.filter(c => c.area > area * 0.04);
    if (big.length < 2) continue;
    // cresce as partes de volta, das mais fundas para a borda
    const own = new Uint8Array(w * h), ids = new Map(big.map((c, i) => [c.id, i + 1])), buckets = Array.from({ length: Math.ceil(top) + 2 }, () => []);
    const push = k => { for (const n of [k - 1, k + 1, k - w, k + w]) if (n >= 0 && n < w * h && Math.abs(n % w - k % w) < 2 && m[n] && !own[n]) buckets[Math.min(buckets.length - 1, Math.floor(d[n]))].push([n, own[k]]) };
    for (let i = 0; i < w * h; i++) if (ids.has(label[i])) own[i] = ids.get(label[i]);
    for (let i = 0; i < w * h; i++) if (own[i]) push(i);
    const head = buckets.map(() => 0); // fila, não pilha: a fronteira avança por igual dos dois lados
    for (let b = buckets.length - 1; b >= 0;) { const x = buckets[b][head[b]++]; if (!x) { head[b]--; b--; continue } if (own[x[0]]) continue; own[x[0]] = x[1]; push(x[0]); b = buckets.length - 1 }
    const size = big.map(() => 0), neck = big.map(() => 0), tint = big.map(() => [0, 0, 0]), all = [0, 0, 0];
    for (let i = 0; i < w * h; i++) if (own[i]) {
      size[own[i] - 1]++; for (let q = 0; q < 3; q++) { tint[own[i] - 1][q] += rgb[i * 3 + q]; all[q] += rgb[i * 3 + q] }
      if ([i - 1, i + 1, i - w, i + w].some(n => n >= 0 && n < w * h && own[n] && own[n] !== own[i])) neck[own[i] - 1]++;
    }
    // solta a parte com o pescoço mais estreito; o resto continua sendo examinado
    let best = -1, score = 1;
    size.forEach((s, i) => {
      const rest = area - s, min = Math.min(s, rest); if (min < area * 0.1) return;
      const diff = Math.max(...tint[i].map((v, q) => Math.abs(v / s - (all[q] - v) / rest)));
      const r = neck[i] / Math.sqrt(min) / (diff > 40 ? 0.6 : 0.34); if (r < score) { score = r; best = i }
    });
    if (best < 0) continue;
    const a = new Uint8Array(w * h), b = new Uint8Array(w * h);
    for (let i = 0; i < w * h; i++) if (m[i]) (own[i] === best + 1 ? a : b)[i] = 1;
    return [a, b];
  }
  return null;
}

// Blusa por cima da calça: o encontro é largo demais para ser um pescoço, mas a mancha é comprida e a cor
// muda de repente numa altura. Corta nessa linha.
function cutSeam(m, w, h, area, rgb) {
  let x0 = w, x1 = 0, y0 = h, y1 = 0; for (let i = 0; i < w * h; i++) if (m[i]) { const x = i % w, y = i / w | 0; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y) }
  const H = y1 - y0 + 1; if (H < (x1 - x0 + 1) * 1.45) return null;
  const row = Array.from({ length: H }, (_, j) => { const r = [0, 0, 0, 0]; for (let x = x0; x <= x1; x++) { const k = (y0 + j) * w + x; if (m[k]) { r[3]++; for (let q = 0; q < 3; q++) r[q] += rgb[k * 3 + q] } } return r });
  const mean = (p, q) => { const t = [0, 0, 0, 0]; for (let j = p; j < q; j++) for (let n = 0; n < 4; n++) t[n] += row[j][n]; return t.slice(0, 3).map(v => v / Math.max(1, t[3])) };
  const gap = (p, q) => Math.max(...p.map((v, n) => Math.abs(v - q[n]))), near = Math.max(2, Math.round(H * 0.04));
  let best = 0, at = 0;
  for (let j = Math.round(H * 0.22); j < H * 0.75; j++) { const v = gap(mean(j - near, j), mean(j, j + near)); if (v > best) { best = v; at = j } }
  // a mudança tem que valer para as duas partes inteiras, não só para uma listra ou um cinto
  if (best < 30 || gap(mean(0, at), mean(at, H)) < 30) return null;
  const a = new Uint8Array(w * h), b = new Uint8Array(w * h); for (let i = 0; i < w * h; i++) if (m[i]) ((i / w | 0) < y0 + at ? a : b)[i] = 1;
  const n = a.reduce((s, v) => s + v, 0); return Math.min(n, area - n) > area * 0.15 ? [a, b] : null;
}

// ---------- pares ----------
// tênis, chinelos e lentes de óculos: duas manchas parecidas, lado a lado, são uma peça só
function isPair(p, q, n) {
  const ov = Math.min(p.y1, q.y1) - Math.max(p.y0, q.y0), hp = p.y1 - p.y0 + 1, hq = q.y1 - q.y0 + 1;
  const gap = Math.max(p.x0, q.x0) - Math.min(p.x1, q.x1), wide = Math.max(p.x1 - p.x0, q.x1 - q.x0) + 1;
  return Math.min(p.area, q.area) / Math.max(p.area, q.area) > 0.6 && ov > Math.min(hp, hq) * 0.6 && gap < wide * 0.5
    && p.area + q.area < n * 0.12 && Math.max(...p.rgb.map((v, i) => Math.abs(v - q.rgb[i]))) < 36;
}

// mask: 1 = peça, no tamanho da imagem. Devolve [{ parts: [n…], x0, y0, x1, y1 }] e o mapa de rótulos por pixel.
export function splitMask({ data: a, width: w, height: h }, mask) {
  const k = Math.min(1, LOW / Math.max(w, h)), W = Math.max(1, Math.round(w * k)), H = Math.max(1, Math.round(h * k));
  const sum = new Uint32Array(W * H), cnt = new Uint32Array(W * H), X = i => Math.min(W - 1, i * W / w | 0), Y = j => Math.min(H - 1, j * H / h | 0);
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const c = Y(j) * W + X(i); cnt[c]++; sum[c] += mask[j * w + i] }
  const low = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) low[i] = sum[i] * 2 > cnt[i] ? 1 : 0;

  const rgb = new Float32Array(W * H * 3); // cor média de cada célula
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) if (mask[j * w + i]) { const c = Y(j) * W + X(i); for (let q = 0; q < 3; q++) rgb[c * 3 + q] += a[(j * w + i) * 4 + q] / sum[c] }

  const { label, comps } = components(low, W, H), biggest = Math.max(0, ...comps.map(c => c.area));
  // fora: sujeira, letras e o cabeçalho "Colagem no Pinterest" das imagens em formato de story
  const header = c => H / W > 1.5 && c.y1 < H * 0.07;
  const todo = comps.filter(c => c.area > Math.max(W * H * 0.0025, biggest * 0.015) && !header(c))
    .map(c => { const m = new Uint8Array(W * H); for (let i = 0; i < W * H; i++) if (label[i] === c.id) m[i] = 1; return m });
  const done = [];
  while (todo.length && done.length < 24) {
    const m = todo.pop(), area = m.reduce((s, v) => s + v, 0), cut = area > W * H * 0.01 ? cutNeck(m, W, H, area, rgb) || cutSeam(m, W, H, area, rgb) : null;
    cut ? todo.push(...cut) : done.push(m);
  }
  if (!done.length) return { items: [], labels: new Uint8Array(w * h) };

  // leva os rótulos para o tamanho original: cada pixel da peça fica com a parte mais próxima
  const own = new Uint8Array(W * H); done.forEach((m, n) => { for (let i = 0; i < W * H; i++) if (m[i]) own[i] = n + 1 });
  const grown = own.slice(); // 2 células de folga, para a borda fina não se perder na redução
  for (let r = 0; r < 2; r++) { const p = grown.slice(); for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const c = j * W + i; if (!p[c]) grown[c] = (i && p[c - 1]) || (i < W - 1 && p[c + 1]) || (j && p[c - W]) || (j < H - 1 && p[c + W]) || 0 } }
  const labels = new Uint8Array(w * h), parts = done.map(() => ({ area: 0, x0: w, y0: h, x1: 0, y1: 0, rgb: [0, 0, 0] }));
  for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
    const p = j * w + i, l = mask[p] ? grown[Y(j) * W + X(i)] : 0; if (!l) continue;
    labels[p] = l; const c = parts[l - 1]; c.area++;
    if (i < c.x0) c.x0 = i; if (i > c.x1) c.x1 = i; if (j < c.y0) c.y0 = j; if (j > c.y1) c.y1 = j;
    for (let q = 0; q < 3; q++) c.rgb[q] += a[p * 4 + q];
  }
  parts.forEach(c => c.rgb = c.rgb.map(v => v / Math.max(1, c.area)));

  const items = [];
  parts.forEach((c, i) => {
    const mate = items.find(o => o.parts.length === 1 && isPair(parts[o.parts[0] - 1], c, w * h));
    mate ? mate.parts.push(i + 1) : items.push({ parts: [i + 1] });
  });
  return { labels, parts, items: items.sort((p, q) => parts[p.parts[0] - 1].y0 - parts[q.parts[0] - 1].y0) };
}
