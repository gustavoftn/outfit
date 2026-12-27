// De uma imagem com várias roupas para uma lista de peças recortadas, com categoria e cor sugeridas.
// Tudo roda no navegador: a imagem não é enviada para nenhum serviço.
import { draw, removeBg, trim } from './cutout.js';
import { flatMask, splitMask } from './split.js';
import { dominant } from './color.js';
import { guess } from './classify.js';

// b: ImageBitmap. Devolve os grupos de recortes (items), a área de cada um e crop(), que desenha um grupo
async function scan(b, onStatus) {
  onStatus?.('Procurando as peças…'); await new Promise(r => setTimeout(r, 30)); // deixa o aviso aparecer antes da conta
  const c = draw(b, 2000), x = c.getContext('2d', { willReadFrequently: true });
  let d = x.getImageData(0, 0, c.width, c.height), mask = flatMask(d);
  if (!mask) { // foto de verdade: a IA tira o fundo e o que sobra é separado
    await removeBg(c, onStatus);
    d = x.getImageData(0, 0, c.width, c.height); mask = new Uint8Array(c.width * c.height);
    for (let i = 0; i < mask.length; i++) mask[i] = d.data[i * 4 + 3] > 40 ? 1 : 0;
  }
  onStatus?.('Separando as peças…'); await new Promise(r => setTimeout(r, 30));
  const { items, labels, parts } = splitMask(d, mask), w = c.width, h = c.height;
  const crop = ids => {
    const box = ids.map(i => parts[i - 1]), x0 = Math.max(0, Math.min(...box.map(p => p.x0)) - 1), y0 = Math.max(0, Math.min(...box.map(p => p.y0)) - 1);
    const x1 = Math.min(w - 1, Math.max(...box.map(p => p.x1)) + 1), y1 = Math.min(h - 1, Math.max(...box.map(p => p.y1)) + 1);
    const o = document.createElement('canvas'); o.width = x1 - x0 + 1; o.height = y1 - y0 + 1;
    const ox = o.getContext('2d', { willReadFrequently: true }), q = ox.createImageData(o.width, o.height), on = k => ids.includes(labels[k]);
    for (let j = y0; j <= y1; j++) for (let i = x0; i <= x1; i++) {
      const k = j * w + i; if (!on(k)) continue;
      const t = ((j - y0) * o.width + i - x0) * 4; for (let n = 0; n < 4; n++) q.data[t + n] = d.data[k * 4 + n];
      // borda suave, para não ficar serrilhada
      if (!(i && on(k - 1)) || !(i < w - 1 && on(k + 1)) || !(j && on(k - w)) || !(j < h - 1 && on(k + w))) q.data[t + 3] = q.data[t + 3] * 0.55;
    }
    ox.putImageData(q, 0, 0); return { c: o, a: q.data };
  };
  return { items, crop, size: Math.max(0, ...parts?.map(p => p.area) || []), area: ids => ids.reduce((s, i) => s + parts[i - 1].area, 0) };
}

async function piece(s, parts, first, pair) {
  const { c, a } = s.crop(parts), cat = await guess(c, a, { share: s.area(parts) / s.size, first, pair });
  const blob = await trim(c, a), url = URL.createObjectURL(blob);
  return { s, parts, blob, url, category: cat, color: await dominant(url).catch(() => null), on: true };
}

// conferência rápida e sem IA: quantas peças há numa imagem de fundo liso (0 se o fundo não for liso)
export function countFlat(b) {
  const c = draw(b, 900), d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, c.width, c.height), m = flatMask(d);
  return m ? splitMask(d, m).items.length : 0;
}

export async function findPieces(b, onStatus) {
  const s = await scan(b, onStatus), out = [];
  for (const [i, it] of s.items.entries()) { onStatus?.(`Reconhecendo a peça ${i + 1} de ${s.items.length}…`); out.push(await piece(s, it.parts, !i, it.parts.length > 1)) }
  return out;
}
// junta peças da mesma imagem numa só, ou desfaz um par
export const joinPieces = ps => piece(ps[0].s, ps.flatMap(p => p.parts), false);
export const breakPiece = p => Promise.all(p.parts.map(n => piece(p.s, [n], false)));
