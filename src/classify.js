// Sugere a categoria de uma peça já recortada: um classificador de imagens pequeno (EfficientNet-Lite,
// ImageNet) somado ao formato da peça. É uma sugestão: a pessoa confere antes de salvar.
import loader from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.js?url';
import wasm from '@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm?url';

// ~7 MB, baixado só no primeiro uso; sem ele (offline, por exemplo) vale só o formato
const MODEL = 'https://storage.googleapis.com/mediapipe-models/image_classifier/efficientnet_lite2/int8/1/efficientnet_lite2.tflite';
const LABELS = {
  Camiseta: ['jersey'], Regata: ['maillot'], Moletom: ['sweatshirt'], 'Suéter': ['wool'], 'Cardigã': ['cardigan'], Colete: ['bulletproof vest'],
  Casaco: ['fur coat', 'lab coat'], Sobretudo: ['trench coat'], Blazer: ['suit'], Vestido: ['gown', 'hoopskirt', 'overskirt', 'abaya'],
  'Calça': ['jean'], Short: ['swimming trunks'], Saia: ['miniskirt', 'sarong'],
  'Tênis': ['running shoe'], Bota: ['cowboy boot'], Sapato: ['Loafer'], 'Sandália': ['sandal', 'clog'],
  'Boné': ['bathing cap'], 'Chapéu': ['cowboy hat', 'sombrero', 'bonnet'], 'Óculos': ['sunglass', 'sunglasses'],
  'Relógio': ['digital watch', 'stopwatch', 'analog clock'], Cinto: ['buckle'], Bolsa: ['purse', 'mailbag', 'wallet'], Mochila: ['backpack'], Colar: ['necklace', 'chain'],
};
const KIND = { cima: ['Camiseta', 'Regata', 'Moletom', 'Suéter', 'Cardigã', 'Colete', 'Casaco', 'Sobretudo', 'Blazer'], unica: ['Vestido'], baixo: ['Calça', 'Short', 'Saia'], pes: ['Tênis', 'Bota', 'Sapato', 'Sandália'], acess: ['Boné', 'Chapéu', 'Óculos', 'Relógio', 'Cinto', 'Bolsa', 'Mochila', 'Colar'] };

let ready = null;
const load = () => ready ||= import('@mediapipe/tasks-vision')
  .then(({ ImageClassifier }) => ImageClassifier.createFromOptions({ wasmLoaderPath: loader, wasmBinaryPath: wasm }, { baseOptions: { modelAssetPath: MODEL }, maxResults: -1 }))
  .catch(e => { console.warn('classificador', e); ready = null; return null });

// notas por categoria, somando os rótulos que correspondem a ela
async function look(c) {
  const m = await load(); if (!m) return null;
  const S = 260, q = document.createElement('canvas'); q.width = q.height = S; const x = q.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, S, S);
  const k = S * 0.88 / Math.max(c.width, c.height); x.drawImage(c, (S - c.width * k) / 2, (S - c.height * k) / 2, c.width * k, c.height * k);
  try {
    const by = new Map(m.classify(q).classifications[0].categories.map(r => [r.categoryName, r.score]));
    return Object.fromEntries(Object.entries(LABELS).map(([cat, names]) => [cat, names.reduce((s, n) => s + (by.get(n) || 0), 0)]));
  } catch { return null }
}

// medidas da silhueta: proporção, vão entre as pernas e se a parte de cima é mais larga (mangas)
export function shapeOf(w, h, a) {
  const spans = j => { let runs = 0, n = 0, on = false, l = w, r = 0, mid = 0; for (let i = 0; i < w; i++) { const v = a[(j * w + i) * 4 + 3] > 60; if (v) { n++; if (!on) runs++; l = Math.min(l, i); r = i } else if (Math.abs(i - w / 2) < w * 0.25) mid++; on = v } return { n, runs, wide: r - l + 1, mid } };
  const at = f => spans(Math.min(h - 1, Math.round(h * f)));
  const low = [0.8, 0.86, 0.92, 0.95].map(at), legs = low.filter(s => s.runs >= 2 && s.mid > w * 0.015).length >= 2;
  const up = Math.max(...[0.15, 0.22, 0.3, 0.38].map(f => at(f).wide)), down = Math.max(...[0.7, 0.8, 0.9].map(f => at(f).wide));
  return { ratio: h / w, legs, sleeves: up > down * 1.15, flare: down > at(0.06).wide * 1.15 };
}

function byShape({ ratio, legs, sleeves, flare }, { share, first, pair }) {
  const k = { cima: 0.1, unica: 0.03, baixo: 0.1, pes: 0.1, acess: 0.08 };
  if (pair) k.pes += 0.5;
  if (share < 0.12) { k.acess += 0.5; if (ratio < 0.85) k.pes += 0.35; return k } // pequena perto das outras: a silhueta engana
  if (legs && ratio > 0.8) k.baixo += 0.9;
  else if (sleeves && ratio > 0.7) k.cima += 0.6;
  else if (flare && ratio > 0.8) k.baixo += 0.25;
  if (ratio > 1.9 && !sleeves) k.baixo += 0.4;
  if (ratio < 0.85 && share < 0.98) k.pes += 0.35;
  if (first && share > 0.3) k.cima += 0.25;
  return k;
}

// c: canvas da peça, a: pixels RGBA dele. share: área em relação à maior peça; first: a mais alta na imagem; pair: dois recortes parecidos
export async function guess(c, a, ctx) {
  const shape = shapeOf(c.width, c.height, a), prior = byShape(shape, ctx), seen = await look(c) || {};
  const sum = k => KIND[k].reduce((s, n) => s + (seen[n] || 0), 0);
  const kind = Object.keys(prior).sort((p, q) => prior[q] + sum(q) * 1.6 - prior[p] - sum(p) * 1.6)[0];
  const best = KIND[kind].slice().sort((p, q) => (seen[q] || 0) - (seen[p] || 0))[0], sure = (seen[best] || 0) > 0.06;
  if (import.meta.env.DEV) console.debug('categoria', kind, best, seen[best], shape, prior);
  if (kind === 'baixo') return sure && best === 'Saia' && !shape.legs ? 'Saia' : shape.ratio > 1.45 ? 'Calça' : 'Bermuda';
  if (sure) return best;
  return { cima: 'Camiseta', unica: 'Vestido', pes: 'Tênis', acess: 'Outro' }[kind];
}
