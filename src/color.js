// Cores: detecta a cor principal da peça recortada e dá nota para combinações.
// Tudo local, sem IA externa.

export const COLORS = [
  ['Preto', '#161616'], ['Branco', '#f3f3f0'], ['Cinza', '#8c8c8c'], ['Bege', '#d4c2a2'], ['Marrom', '#6e4b33'],
  ['Vermelho', '#c22a2f'], ['Vinho', '#6b1b2b'], ['Laranja', '#df7a2c'], ['Amarelo', '#e6c443'], ['Verde', '#3f8a4c'],
  ['Verde-oliva', '#6a6a3b'], ['Azul', '#3a6fc4'], ['Azul-marinho', '#1f2a48'], ['Jeans', '#5a7799'], ['Roxo', '#6c4a9a'], ['Rosa', '#e08aa8'],
];
const NEUTRAL = new Set(['Preto', 'Branco', 'Cinza', 'Bege', 'Azul-marinho', 'Jeans', 'Marrom']);

const rgb = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
const toHex = c => '#' + c.map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
function hsl(h) {
  const [r, g, b] = rgb(h).map(v => v / 255), mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  if (!d) return [0, 0, l];
  const s = d / (1 - Math.abs(2 * l - 1));
  const hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [(hh * 60 + 360) % 360, s, l];
}
// nome da cor por regras de matiz, saturação e luz (roupa cinza com leve tom azulado continua "Cinza")
export function colorName(hex) {
  if (!/^#[0-9a-f]{6}$/i.test(hex || '')) return '';
  const [r, g, b] = rgb(hex).map(v => v / 255), c = Math.max(r, g, b) - Math.min(r, g, b), [h, , l] = hsl(hex);
  if (c < 0.09) return l < 0.17 ? 'Preto' : l > 0.78 ? 'Branco' : 'Cinza';
  if (l < 0.12) return 'Preto';
  if (h < 15 || h >= 345) return l > 0.68 ? 'Rosa' : l < 0.3 ? 'Vinho' : 'Vermelho';
  if (h < 45) return l > 0.62 && c < 0.4 ? 'Bege' : l < 0.42 ? 'Marrom' : 'Laranja';
  if (h < 70) return c < 0.32 ? (l > 0.6 ? 'Bege' : 'Verde-oliva') : 'Amarelo';
  if (h < 170) return h < 100 && c < 0.3 && l < 0.45 ? 'Verde-oliva' : 'Verde';
  if (h < 260) return l < 0.3 ? 'Azul-marinho' : c < 0.32 ? 'Jeans' : 'Azul';
  return l > 0.6 || (h > 300 && l > 0.5) ? 'Rosa' : 'Roxo';
}
export const colorHex = name => COLORS.find(c => c[0] === name)?.[1] || null;

// cor principal dos pixels visíveis (ignora o fundo transparente)
export async function dominant(src) {
  const im = await new Promise((ok, no) => { const i = new Image; i.onload = () => ok(i); i.onerror = no; i.src = src });
  const S = 64, c = document.createElement('canvas'); c.width = c.height = S;
  const x = c.getContext('2d', { willReadFrequently: true }); x.drawImage(im, 0, 0, S, S);
  const a = x.getImageData(0, 0, S, S).data, bins = new Map();
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] < 200) continue;
    const k = (a[i] >> 5) << 6 | (a[i + 1] >> 5) << 3 | a[i + 2] >> 5, b = bins.get(k) || [0, 0, 0, 0];
    b[0] += a[i]; b[1] += a[i + 1]; b[2] += a[i + 2]; b[3]++; bins.set(k, b);
  }
  if (!bins.size) return null;
  const top = [...bins.values()].sort((p, q) => q[3] - p[3])[0];
  return toHex([top[0] / top[3], top[1] / top[3], top[2] / top[3]]);
}

const neutral = h => { if (!h) return true; if (NEUTRAL.has(colorName(h))) return true; const [, s, l] = hsl(h); return s < 0.18 || l < 0.13 || l > 0.9 };
function pair(a, b) {
  if (neutral(a) || neutral(b)) return 1;
  const d = Math.abs(hsl(a)[0] - hsl(b)[0]), h = Math.min(d, 360 - d);
  return h < 25 ? 0.85 : h > 150 ? 0.8 : h < 60 ? 0.55 : 0.25;
}
// nota de 0 a 1 para um conjunto de cores
export function harmony(colors) {
  const c = colors.filter(Boolean); if (c.length < 2) return 0.8;
  let s = 0, n = 0; for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) { s += pair(c[i], c[j]); n++ }
  const loud = c.filter(h => !neutral(h)).length;
  return Math.max(0, Math.min(1, s / n + (loud <= 1 ? 0.1 : 0) - (loud >= 3 ? 0.25 : 0)));
}

export const PATTERNS = ['Lisa', 'Listrada', 'Xadrez', 'Floral', 'Poá', 'Estampada', 'Animal print'];
// Regras de combinação para um look inteiro: cores e estampas.
// items: [{ color, pattern, acc }] (acc = acessório, pesa menos e não conta como estampa).
// ok=false quando duas cores fortes brigam ou há duas estampas nas roupas; why explica em poucas palavras.
export function rate(items) {
  const clothes = items.filter(i => !i.acc), loud = clothes.map(i => i.color).filter(h => h && !neutral(h));
  const prints = clothes.filter(i => i.pattern && i.pattern !== 'Lisa').length;
  let clash = false;
  for (let i = 0; i < loud.length; i++) for (let j = i + 1; j < loud.length; j++) if (pair(loud[i], loud[j]) <= 0.25) clash = true;
  let score = harmony(items.map(i => i.color));
  if (prints === 1) score += loud.length >= 2 ? -0.15 : 0.03; // estampa pede o resto mais neutro
  if (prints >= 2) score -= 0.45;
  if (clash) score -= 0.3;
  score = Math.max(0, Math.min(1, score));
  const why = prints >= 2 ? 'duas estampas brigam' : clash ? 'cores que brigam' : prints === 1 && loud.length <= 1 ? 'estampa com base neutra' : loud.length === 0 ? 'base neutra' : '';
  return { score, ok: prints < 2 && !clash, why };
}
