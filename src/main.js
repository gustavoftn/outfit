import { createClient } from '@neon/neon-js';
import { cut } from './cutout.js';
import { findPieces, joinPieces, breakPiece, countFlat } from './collage.js';
import { COLORS, PATTERNS, colorName, colorHex, dominant, rate } from './color.js';
import { getLoc, setLoc, locate, findCity, forecast, climOf, wx } from './weather.js';
import { snap } from './offline.js';

// ---------- dados ----------
// Neon: login (Managed Better Auth) + Data API. Cada pessoa só vê as próprias linhas (RLS).
// ?demo em localhost usa dados na memória, só para testar a interface.
const DEMO = location.hostname === 'localhost' && new URLSearchParams(location.search).has('demo');
const client = DEMO ? null : createClient({
  auth: { url: 'https://ep-still-hall-b6th5dta.neonauth.c-2.sa-east-1.aws.neon.tech/neondb/auth' },
  dataApi: { url: 'https://ep-still-hall-b6th5dta.apirest.c-2.sa-east-1.aws.neon.tech/neondb/rest/v1' },
});
// Sem internet, a sessão não pode ser conferida no servidor. Se a última pessoa que entrou neste
// aparelho ainda não saiu da conta, o app abre a cópia local (só leitura) em vez da tela de login.
// Nenhum dado do servidor é liberado: o banco continua exigindo o token de verdade (RLS).
if (client) {
  const auth = client.auth, getSession = (...a) => auth.getSession(...a);
  const offlineSession = async (...a) => {
    const r = await getSession(...a).catch(error => ({ data: null, error }));
    const u = r?.data?.user;
    if (r?.data?.session && u) { ls.set('of-last-user', { id: u.id, name: u.name, email: u.email }); return r }
    const last = ls.get('of-last-user', null), down = !navigator.onLine || (r?.error && !r.error.status);
    return last?.id && down ? { data: { session: { offline: true }, user: last }, error: null } : r;
  };
  // client.auth é um Proxy do Better Auth: em vez de mudar ele, embrulha só o getSession
  client.auth = new Proxy(auth, { get: (t, k) => k === 'getSession' ? offlineSession : t[k] });
}
// PWA: guarda o app para abrir offline (só no site publicado, não no `npm run dev`)
if ('serviceWorker' in navigator && import.meta.env.PROD) addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => { }));
let offline = false, loadErr = ''; // loadErr: por que o guarda-roupa ainda não abriu
const COLS = {
  pieces: 'id,name,kind,category,color,pattern,fate,clim,occasions,favorite,created_at', // sem img: as fotos vêm depois, em lotes
  looks: 'id,name,items,occasion,favorite,created_at',
  wears: 'id,day,items,look_id,created_at',
  plans: 'id,day,items,look_id',
};
const ORDER = { pieces: 'created_at', looks: 'created_at', wears: 'day', plans: 'day' };
// img_rev é o hash da foto (db/2026-12-22-img-rev.sql): com ele, só baixa de novo a foto que mudou.
// Se a coluna ainda não existe no banco, o app funciona sem ela e baixa as fotos a cada abertura.
let hasRev = true;
const cols = t => COLS[t] + (t === 'pieces' && hasRev ? ',img_rev' : '');
const api = DEMO ? memApi() : {
  async list(t) {
    const { data, error } = await client.from(t).select(cols(t)).order(ORDER[t], { ascending: false });
    if (error?.code === '42703' && t === 'pieces' && hasRev) { hasRev = false; return api.list(t) }
    if (error) throw error; return data;
  },
  async photos(ids) { const { data, error } = await client.from('pieces').select('id,img').in('id', ids); if (error) throw error; return data },
  async wipe() { for (const t of ['plans', 'wears', 'looks', 'pieces', 'profiles']) { const { error } = await client.from(t).delete().eq('user_id', me.id); if (error) throw error } },
  async insert(t, row) { const { data, error } = await client.from(t).insert(row).select(cols(t)).single(); if (error) throw error; return data },
  async update(t, id, row) { const { data, error } = await client.from(t).update(row).eq('id', id).select(cols(t)).single(); if (error) throw error; return data },
  async remove(t, id) { const { error } = await client.from(t).delete().eq('id', id); if (error) throw error },
  async profile() { const { data, error } = await client.from('profiles').select('username,avatar').eq('user_id', me.id).maybeSingle(); if (error) throw error; return data },
  async saveProfile(row) { const { data, error } = await client.from('profiles').upsert({ user_id: me.id, ...row }, { onConflict: 'user_id' }).select('username,avatar').single(); if (error) throw error; return data },
};
function memApi() {
  const db = { pieces: [], looks: [], wears: [], plans: [] }, base = { favorite: false, occasions: [], category: '', color: null, pattern: 'Lisa', fate: null, clim: 'Qualquer', occasion: 'Casual', look_id: null };
  const lite = ({ img, ...r }) => structuredClone(r); // como no banco: a foto não vem junto
  return {
    async list(t) { return db[t].map(lite) },
    async photos(ids) { return db.pieces.filter(p => ids.includes(p.id)).map(({ id, img }) => ({ id, img })) },
    async wipe() { for (const t of Object.keys(db)) db[t] = []; delete db.profile },
    async insert(t, row) { const r = { ...base, id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; db[t].unshift(r); return lite(r) },
    async update(t, id, row) { const r = db[t].find(x => x.id === id); Object.assign(r, row); return lite(r) },
    async remove(t, id) { db[t] = db[t].filter(x => x.id !== id) },
    async profile() { return db.profile ? { ...db.profile } : null },
    async saveProfile(row) { db.profile = { username: null, avatar: null, ...db.profile, ...row }; return { ...db.profile } },
  };
}

// ---------- catálogo ----------
const OCC = ['Casual', 'Trabalho', 'Festa', 'Encontro', 'Esporte', 'Viagem'];
const CATS = { cima: ['Camiseta', 'Camisa', 'Regata', 'Polo', 'Moletom', 'Suéter'], camada: ['Casaco', 'Jaqueta', 'Blazer', 'Cardigã', 'Colete', 'Sobretudo'], unica: ['Vestido', 'Macacão'], baixo: ['Calça', 'Bermuda', 'Short', 'Saia'], pes: ['Tênis', 'Bota', 'Sapato', 'Sandália'], acess: ['Boné', 'Chapéu', 'Gorro', 'Óculos', 'Relógio', 'Pulseira', 'Cinto', 'Bolsa', 'Mochila', 'Colar', 'Outro'] };
const GROUP = { cima: 'Parte de cima', camada: 'Casacos e camadas', unica: 'Peça única', baixo: 'Parte de baixo', pes: 'Calçados', acess: 'Acessórios' };
const ROWS = [['cima', 'Parte de cima'], ['baixo', 'Parte de baixo'], ['pes', 'Calçado']];
// camadas e acessórios ficam ao lado do look, cada um no seu lugar (um casaco, um boné, um relógio, um cinto...)
const EXTRAS = [['camada', 'Casaco'], ['cabeca', 'Cabeça'], ['rosto', 'Óculos'], ['pulso', 'Pulso'], ['cintura', 'Cinto'], ['acess', 'Acessório']];
const SLOTS = [...ROWS.map(r => r[0]), ...EXTRAS.map(e => e[0])];
const ACC_SLOT = { 'Boné': 'cabeca', 'Chapéu': 'cabeca', 'Gorro': 'cabeca', 'Óculos': 'rosto', 'Relógio': 'pulso', 'Pulseira': 'pulso', 'Cinto': 'cintura' };
const kindOf = c => Object.keys(CATS).find(k => CATS[k].includes(c)) || 'cima';
// o banco aceita cima/unica/baixo/pes/acess: camadas são gravadas como 'cima' e reconhecidas pela categoria
const dbKind = c => kindOf(c) === 'camada' ? 'cima' : kindOf(c);
const catOf = p => p.category || { cima: 'Camiseta', unica: 'Vestido', baixo: 'Calça', pes: 'Tênis', acess: 'Outro' }[p.kind];
const groupOf = p => p.kind === 'acess' ? 'acess' : CATS.camada.includes(catOf(p)) ? 'camada' : p.kind;
const slotOf = p => { if (!p) return undefined; const g = groupOf(p); return g === 'unica' ? 'cima' : g === 'acess' ? ACC_SLOT[catOf(p)] || 'acess' : g };
const part = slotOf;
const isDress = p => p?.kind === 'unica';
const EMPTY = () => Object.fromEntries(SLOTS.map(s => [s, null]));
// looks antigos guardavam o relógio em "acess": cada peça volta para o lugar da sua categoria
const normItems = items => { const n = {}; for (const id of Object.values(items || {})) { const s = slotOf(find(id)); if (s && !(s in n)) n[s] = id } return n };
const sameItems = (a, b) => { const x = normItems(a), y = normItems(b); return SLOTS.every(k => (x[k] ?? null) === (y[k] ?? null)) };
const loadItems = items => ({ ...EMPTY(), ...normItems(items) });

// ---------- utilidades ----------
const $ = i => document.getElementById(i), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const HEX = /^#[0-9a-f]{6}$/, IMG = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;
// texto alternativo: nome + categoria e cor quando o nome não diz
const altOf = p => { const n = p.name || '', extra = [catOf(p), colorName(p.color)].filter(x => x && !n.toLowerCase().includes(x.toLowerCase())); return [n, extra.join(', ').toLowerCase()].filter(Boolean).join(', ') };
// foto que ainda não chegou: loadPhotos() preenche pelo data-ph
const pic = p => `<img ${p.img === undefined ? `data-ph="${p.id}"` : `src="${IMG.test(p.img) ? p.img : ''}"`} alt="${esc(altOf(p))}" loading="lazy" decoding="async" draggable="false">`;
const dot = h => HEX.test(h || '') ? `<i class="dot" style="background:${h}"></i>` : '';
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } } };
const msg = e => e?.message || String(e || 'erro');
const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n, d = new Date()) => { const x = new Date(d); x.setDate(x.getDate() + n); return x };
const fmt = n => new Intl.NumberFormat('pt-BR').format(n);
const pl = (n, one, many) => `${fmt(n)} ${n === 1 ? one : many}`;
const dayOf = s => { const [y, m, d] = String(s).slice(0, 10).split('-').map(Number); return new Date(y, m - 1, d) };
const shortDate = s => new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'short' }).format(typeof s === 'string' && s.length > 10 ? new Date(s) : dayOf(s)).replace('.', '');
function ago(day) {
  const n = Math.round((dayOf(iso()) - dayOf(day)) / 864e5);
  return n <= 0 ? 'hoje' : n === 1 ? 'ontem' : n < 30 ? `há ${n} dias` : shortDate(day);
}
const hasPhoto = p => !!p && (p.img === undefined || IMG.test(p.img));
let tm; const toast = (t, ms = 3800) => {
  const el = $('toast'); el.textContent = t; el.classList.remove('out'); el.hidden = false; el.style.animation = 'none'; el.offsetWidth; el.style.animation = '';
  clearTimeout(tm); tm = setTimeout(() => { el.classList.add('out'); tm = setTimeout(() => el.hidden = true, 220) }, ms);
};
// animações: repete uma classe de animação num elemento
const bump = (el, c = 'pop') => { if (!el) return; el.classList.remove(c); el.offsetWidth; el.classList.add(c); el.addEventListener('animationend', () => el.classList.remove(c), { once: true }) };
const sure = (b, onEnd) => { if (b.dataset.ok) return true; b.dataset.ok = 1; const t = b.textContent; b.textContent = 'Apagar mesmo?'; setTimeout(() => { delete b.dataset.ok; b.textContent = t; if (onEnd) onEnd() }, onEnd ? 8000 : 3000); return false };
const opts = (list, sel) => list.map(v => `<option${v === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

// ---------- estado ----------
const D = { pieces: [], looks: [], wears: [], plans: [] };
let ready = false, cur = ls.get('of-sel', {}), hist = [], fut = [], locks = {}, dir = {}, row = 0, editing = null, view = 'montar';
const F = { clim: 'Qualquer', occ: '' };
const RF = { q: '', cat: '', col: '', clim: '', occ: '', fav: false, never: false, nophoto: false };
let LF = { occ: '', fav: false, sort: 'fav' };
const find = id => D.pieces.find(p => p.id === id);
const fits = (p, clim, occ) => (clim === 'Qualquer' || p.clim === 'Qualquer' || p.clim === clim) && (!occ || !p.occasions?.length || p.occasions.includes(occ));
const eligible = p => fits(p, F.clim, F.occ);
const active = () => D.pieces.filter(p => !p.fate);
const list = r => active().filter(p => slotOf(p) === r);
const rowList = r => list(r).filter(p => eligible(p) || p.id === cur[r]);
function uses() { const m = new Map(); for (const w of D.wears) for (const id of Object.values(w.items || {})) m.set(id, (m.get(id) || 0) + 1); return m }
function lastWorn() { const m = new Map(); for (const w of D.wears) for (const id of Object.values(w.items || {})) if (!m.has(id) || m.get(id) < w.day) m.set(id, w.day); return m }
function recentIds(days) { const lim = iso(addDays(-days)), s = new Set(); for (const w of D.wears) if (w.day >= lim) for (const id of Object.values(w.items || {})) s.add(id); return s }

function now() {
  const o = {};
  for (const [r] of ROWS) { const c = find(cur[r]); o[r] = c && part(c) === r ? c : (cur[r] === null ? null : rowList(r)[0] || null) }
  if (isDress(o.cima)) o.baixo = null;
  for (const [s] of EXTRAS) { const a = find(cur[s]); o[s] = a && !a.fate && slotOf(a) === s ? a : null }
  return o;
}
const itemsOf = o => Object.fromEntries(Object.entries(o).filter(x => x[1]).map(([k, p]) => [k, p.id]));
const currentItems = () => itemsOf(now());
const look2o = items => { const n = normItems(items), o = {}; for (const s of SLOTS) o[s] = find(n[s]); return o };
const scoreLabel = s => s >= .85 ? 'ótima' : s >= .65 ? 'boa' : s >= .45 ? 'ok' : 'ousada';
function setCur(n, dirs) { hist.push({ ...cur }); if (hist.length > 60) hist.shift(); fut = []; cur = n; dir = dirs || {}; renderMontar() }
function undo() { if (!hist.length) return; fut.push({ ...cur }); cur = hist.pop(); for (const [r] of ROWS) dir[r] = 'in-l'; renderMontar() }
function redo() { if (!fut.length) return; hist.push({ ...cur }); cur = fut.pop(); for (const [r] of ROWS) dir[r] = 'in-r'; renderMontar() }

// ---------- guia para quem está começando ----------
// Com 3 partes de cima, 2 de baixo e 1 calçado o sorteio já tem 6 combinações para variar.
const GOALS = [['cima', 3, 'peças de cima', 'camisetas, camisas, moletons'], ['baixo', 2, 'peças de baixo', 'calças, bermudas, saias'], ['pes', 1, 'calçado', 'tênis, bota, sapato']];
function combos() {
  const n = k => active().filter(p => groupOf(p) === k).length, outfits = n('cima') * n('baixo') + n('unica');
  return outfits * Math.max(n('pes'), 1) * (outfits ? 1 : 0);
}
const guideLeft = () => GOALS.map(([r, goal, label, ex]) => ({ r, goal, label, ex, have: list(r).length })).filter(g => g.have < g.goal);
const guideOn = () => ready && guideLeft().length > 0 && !ls.get('of-guide-off', false);
function guideHtml(compact) {
  const all = GOALS.map(([r, goal, label, ex]) => ({ r, goal, label, ex, have: Math.min(list(r).length, goal) }));
  const done = all.reduce((a, g) => a + g.have, 0), total = all.reduce((a, g) => a + g.goal, 0), left = guideLeft();
  if (compact) {
    const miss = left.map(g => `${g.goal - g.have} ${g.goal - g.have === 1 ? g.label.replace('peças', 'peça') : g.label}`).join(', ').replace(/, ([^,]*)$/, ' e $1');
    return `<span>Falta${left.length === 1 && left[0].goal - left[0].have === 1 ? '' : 'm'} ${miss} para o sorteio variar de verdade.</span><span class="acts"><button class="solid" data-a="addp" data-r="${left[0].r}">+ Adicionar</button><button data-a="guide">Ver guia</button></span>`;
  }
  return `<div class="gtop"><div><h3>Monte seu guarda-roupa básico</h3><p class="mute">Adicione pelo menos 3 peças de cima, 2 de baixo e 1 calçado. Com isso o app já monta ${fmt(6)} looks diferentes${combos() ? ` (hoje: ${pl(combos(), 'combinação', 'combinações')})` : ''}.</p></div>` +
    `<button class="quiet" data-a="guideoff">Esconder</button></div>` +
    `<div class="gbar" role="progressbar" aria-label="Progresso do guarda-roupa básico" aria-valuemin="0" aria-valuemax="${total}" aria-valuenow="${done}"><i style="width:${done / total * 100}%"></i></div>` +
    `<ol class="gsteps">${all.map(g => `<li class="${g.have >= g.goal ? 'ok' : ''}"><span class="gck" aria-hidden="true">${g.have >= g.goal ? '✓' : ''}</span><span><b>${g.goal} ${g.label}</b><small>${g.ex}</small></span><em>${g.have}/${g.goal}</em>` +
      (g.have >= g.goal ? '' : `<button data-a="addp" data-r="${g.r}">+ Adicionar</button>`) + '</li>').join('')}</ol>` +
    `<p class="mute gtip">Dica: em “Galeria” você pode escolher várias fotos de uma vez. Cada foto vira uma peça.</p>`;
}

// ---------- sugestões (regras de cor e estampa, clima, ocasião e uso recente) ----------
// opt.clim/opt.occ trocam os filtros da tela (a semana usa o clima previsto de cada dia);
// opt.avoid são peças que já apareceram em outros dias e devem se repetir pouco.
function suggest(rng = Math.random, keep = {}, opt = {}) {
  const clim = opt.clim || F.clim, occ = opt.occ ?? F.occ, avoid = opt.avoid || new Set();
  const pool = r => list(r).filter(p => fits(p, clim, occ)), tops = pool('cima'), bottoms = pool('baixo'), shoes = pool('pes');
  const recent = recentIds(2), pick = a => a.length ? a[rng() * a.length | 0] : null;
  const chance = { camada: clim === 'Frio' ? .85 : clim === 'Calor' ? 0 : .25, cabeca: .3, rosto: clim === 'Calor' ? .4 : .2, pulso: .45, cintura: .35, acess: .25 };
  let best = null, bestAny = null;
  for (let i = 0; i < 120; i++) {
    const o = {};
    o.cima = 'cima' in keep ? keep.cima : pick(bottoms.length && rng() < .85 ? tops.filter(p => !isDress(p)) : tops) || pick(tops);
    o.baixo = isDress(o.cima) ? null : 'baixo' in keep ? keep.baixo : pick(bottoms);
    o.pes = 'pes' in keep ? keep.pes : pick(shoes);
    let nAcc = 0;
    for (const [s] of EXTRAS) {
      if (s in keep) { o[s] = keep[s]; continue }
      const l = pool(s); o[s] = l.length && (s === 'camada' || nAcc < 3) && rng() < chance[s] ? pick(l) : null;
      if (o[s] && s !== 'camada') nAcc++;
    }
    const set = Object.values(o).filter(Boolean); if (!set.length) return null;
    const r = rate(Object.entries(o).filter(x => x[1]).map(([k, p]) => ({ color: p.color, pattern: p.pattern, acc: !['cima', 'baixo', 'pes', 'camada'].includes(k) })));
    const score = r.score - set.filter(p => recent.has(p.id)).length * .12 - set.filter(p => avoid.has(p.id)).length * .2 + set.filter(p => p.favorite).length * .03 + (clim === 'Frio' && o.camada ? .15 : 0) + rng() * .12;
    const res = { o, score, h: r.score, why: r.why };
    if (!bestAny || score > bestAny.score) bestAny = res;
    // regra dura: nada de cores que brigam nem duas estampas juntas, a não ser que as peças travadas obriguem
    if (r.ok && (!best || score > best.score)) best = res;
  }
  return best || bestAny;
}
function apply(res, label) {
  if (!res) return toast('Nenhuma peça combina com esses filtros.');
  const n = {}; for (const k of SLOTS) n[k] = res.o[k]?.id ?? null;
  const d = {}; for (const [r] of ROWS) if (n[r] !== now()[r]?.id) d[r] = 'in-s';
  setCur(n, d); toast(`${label} · combinação ${scoreLabel(res.h)}${res.why ? ' · ' + res.why : ''}`);
}
const kept = () => { const o = now(), k = {}; for (const r of SLOTS) if (locks[r]) k[r] = o[r]; return k };
const shuffle = () => (bump($('shuffle'), 'go'), apply(suggest(Math.random, kept()), 'Sorteado'));
function lookOfDay() {
  const plan = D.plans.find(p => p.day === iso());
  if (plan) { setCur(loadItems(plan.items), { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); return toast('Look do dia: o que você planejou para hoje') }
  const w = todayWx(), clim = F.clim === 'Qualquer' && w ? climOf(w) : F.clim;
  apply(suggest(mulberry(hash(iso())), kept(), { clim }), w ? `Look do dia · ${wx(w.code).icon} ${Math.round(w.max)}°` : 'Look do dia');
}
function matchWith(p) {
  const r = part(p); locks = { [r]: true }; go('montar');
  const res = suggest(Math.random, { [r]: p }); apply(res, `Combina com ${p.name}`);
  setTimeout(() => toast(`${p.name} ficou travada. Toque em Sortear para outras combinações.`), 2400);
}

// ---------- montador ----------
const chev = d => `<svg viewBox="0 0 30 46" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="${d ? 'M4 4L26 23 4 42' : 'M26 4L4 23 26 42'}"/></svg>`;
const lockSvg = on => `<svg viewBox="0 0 24 24"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="${on ? 'M8 11V7a4 4 0 0 1 8 0v4' : 'M8 11V7a4 4 0 0 1 7.5-2'}"/></svg>`;
const lockBtn = (r, label) => `<button class="lock" data-a="lock" data-r="${r}" aria-pressed="${!!locks[r]}" aria-label="${locks[r] ? 'Destravar' : 'Travar'} ${label} no sorteio">${lockSvg(locks[r])}</button>`;
// altura relativa de cada linha do montador; linhas novas (casaco, boné…) entram com o peso padrão
const WEIGHT = { cima: 31, baixo: 45, pes: 16 };
// bermuda/short/saia são curtos: sem isso ocupam a linha alta pensada pra calça e ficam gigantes
const SHORT = ['Bermuda', 'Short', 'Saia'];
const isShort = p => p && (SHORT.includes(catOf(p)) || /bermuda|short|saia/i.test(p.name || ''));
const weightOf = (o, r) => r === 'baixo' && isShort(o.baixo) ? 24 : r === 'cima' && isShort(o.baixo) ? 36 : WEIGHT[r] || 24;
function renderMontar() {
  const o = now(), st = $('stage'), dress = isDress(o.cima); st.querySelectorAll('.row,.acc').forEach(e => e.remove());
  st.insertAdjacentHTML('beforeend', ROWS.map(([r, label]) => {
    const p = o[r], l = rowList(r), n = l.length, hide = r === 'baixo' && dress;
    const [act, empty] = !ready ? ['', waiting()] : n ? ['step" data-d="1', 'Escolher ' + label.toLowerCase()] : list(r).length ? ['clearf', 'Nenhuma peça para esse filtro · limpar filtros'] : ['addp', 'Adicionar ' + label.toLowerCase()];
    const off = n < (p ? 2 : 1) ? ' disabled' : '';
    return `<div class="row ${r}" data-r="${r}"${hide ? ' hidden' : ''}>` +
      `<button class="ar" data-a="step" data-r="${r}" data-d="-1" aria-label="${label}: anterior"${off}>${chev(0)}</button>` +
      `<div class="pic" data-r="${r}">${p ? `<div class="fit ${dir[r] || ''}">${pic(p)}</div>${lockBtn(r, label.toLowerCase())}<span class="tag" title="${esc(p.name)}"><span>${esc(p.name)}</span>${n > 1 ? `<em>${l.indexOf(p) + 1}/${n}</em>` : ''}</span>` : `<button class="ghost" data-a="${act}" data-r="${r}"${ready ? '' : ' disabled'}>${empty}</button>`}</div>` +
      `<button class="ar" data-a="step" data-r="${r}" data-d="1" aria-label="${label}: próxima"${off}>${chev(1)}</button></div>`;
  }).join(''));
  const ex = EXTRAS.filter(([s]) => list(s).length);
  if (ex.length) st.insertAdjacentHTML('beforeend', `<div class="acc${ex.length > 3 ? ' many' : ''}">${ex.map(([s, label]) => `<div class="sl"><button class="slot${o[s] ? ' on' : ''}" data-a="acc" data-r="${s}" title="${label}" aria-label="${label}: ${o[s] ? esc(o[s].name) : 'nenhum'}. Toque para trocar">${o[s] ? pic(o[s]) : '+ ' + label.toLowerCase()}</button>${o[s] ? lockBtn(s, label.toLowerCase()) : ''}</div>`).join('')}</div>`);
  // as linhas dividem a altura disponível: com mais peças, cada uma encolhe em vez de vazar da tela
  st.style.gridTemplateRows = ROWS.filter(([r]) => !(r === 'baixo' && dress)).map(([r]) => `minmax(0,${weightOf(o, r) + (r === 'cima' && dress ? WEIGHT.baixo : 0)}fr)`).join(' ');
  fitStage();
  dir = {}; ls.set('of-sel', cur); renderToday(); renderRack(o); renderMLooks();
  const any = D.pieces.length;
  for (const id of ['shuffle', 'daily', 'savebtn', 'wore', 'share']) $(id).disabled = !any;
  $('undo').disabled = !hist.length; $('redo').disabled = !fut.length; $('add').disabled = !ready;
  $('guide-m').hidden = !(guideOn() && !editing);
  if (!$('guide-m').hidden) $('guide-m').innerHTML = guideHtml(true);
  $('editing').hidden = !editing;
  if (editing) $('editing').innerHTML = `<span>Editando “${esc(editing.name)}”</span><span class="acts"><button class="solid" data-a="updlook">Atualizar look</button><button data-a="endedit">Sair da edição</button></span>`;
}
// ---------- montador no computador: arara com as peças à esquerda e looks salvos à direita ----------
const WIDE = matchMedia('(min-width:1100px)');
WIDE.addEventListener('change', () => { renderMontar(); movePill() });
let racked = null; // peças que já estão na arara: só redesenha quando elas mudam, para as fotos não piscarem
function renderRack(o) {
  const el = $('rack');
  if (!WIDE.matches || !ready) { el.innerHTML = ''; racked = null; return }
  const groups = [...ROWS, ...EXTRAS].map(([s, label]) => [s, label, rowList(s)]).filter(([s, , l]) => l.length || ROWS.some(r => r[0] === s));
  const flat = groups.flatMap(g => [g[0], ...g[2]]);
  if (!racked || racked.length !== flat.length || flat.some((x, i) => x !== racked[i])) {
    racked = flat;
    el.innerHTML = groups.map(([s, label, l]) => `<h3>${label}<small>${l.length || ''}</small></h3>` + (l.length ? `<div class="rk">${l.map(p => `<button data-a="pick" data-id="${p.id}" title="${esc(p.name)}">${hasPhoto(p) ? pic(p) : `<span>${esc(p.name)}</span>`}</button>`).join('')}</div>`
      : list(s).length ? '<p class="mute small">Nenhuma peça para esse filtro.</p>' : `<button class="rkadd" data-a="addp" data-r="${s}">+ Adicionar ${label.toLowerCase()}</button>`)).join('');
  }
  const on = new Set(Object.values(o).filter(Boolean).map(p => p.id));
  el.querySelectorAll('[data-a=pick]').forEach(b => b.setAttribute('aria-pressed', on.has(b.dataset.id)));
}
function renderMLooks() {
  const el = $('mlooks'), l = WIDE.matches ? [...D.looks].sort((a, b) => b.favorite - a.favorite).slice(0, 3) : [];
  el.hidden = !l.length;
  el.innerHTML = l.length ? `<div class="mlh"><h3>Looks salvos</h3><a href="#looks">Ver todos</a></div><div class="mlg">${l.map(x => `<button data-a="load" data-id="${x.id}">${miniOf(x.items)}<span>${esc(x.name)}</span></button>`).join('')}</div>` : '';
}
function wearPiece(p) { const s = slotOf(p), n = { ...cur, [s]: p.id }; if (s === 'baixo' && isDress(now().cima)) n.cima = null; setCur(n, { [s]: 'in-r' }) }
function step(r, d) {
  const l = rowList(r), i = l.indexOf(now()[r]); if (!l.length || (i >= 0 && l.length < 2)) return;
  const n = i < 0 ? l[0] : l[(i + d + l.length) % l.length];
  setCur({ ...cur, [r]: n.id }, { [r]: d > 0 ? 'in-r' : 'in-l' }); $('stage').querySelector(`.ar[data-r="${r}"][data-d="${d}"]`)?.focus();
}
// o palco ocupa a altura que sobra entre o topo e os botões, para o look inteiro caber na tela sem rolar
function fitStage() {
  const st = $('stage'), dock = document.querySelector('#v-montar .dock'); if (view !== 'montar' || !st.offsetParent) return;
  if (WIDE.matches) { st.style.height = Math.round(Math.max(460, Math.min(1000, innerHeight - (st.getBoundingClientRect().top + scrollY) - 28))) + 'px'; return }
  const m = getComputedStyle(dock), hint = document.querySelector('#v-montar .hint'), nav = parseFloat(getComputedStyle(document.querySelector('.app')).paddingBottom) || 0;
  const below = dock.offsetHeight + parseFloat(m.marginTop) + parseFloat(m.marginBottom) + (hint.offsetParent ? hint.offsetHeight + 10 : 0) + nav + 28;
  st.style.height = Math.round(Math.max(260, Math.min(820, innerHeight - (st.getBoundingClientRect().top + scrollY) - below))) + 'px';
}
addEventListener('resize', fitStage);
function setFilter(k, v) {
  F[k] = v; document.querySelectorAll('#fclim [data-c]').forEach(b => b.setAttribute('aria-pressed', b.dataset.c === F.clim)); $('focc').value = F.occ; renderMontar();
}

// ---------- telas ----------
const VIEWS = ['montar', 'roupas', 'looks', 'semana', 'perfil'];
function go(v) { if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v); show(v) }
function show(v) {
  view = VIEWS.includes(v) ? v : 'montar';
  for (const x of VIEWS) $('v-' + x).hidden = x !== view;
  document.querySelectorAll('#nav [data-v]').forEach(b => b.dataset.v === view ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'));
  renderView(); scrollTo({ top: 0 }); movePill();
  const sec = $('v-' + view); sec.classList.remove('enter'); sec.offsetWidth; sec.classList.add('enter');
  sec.querySelectorAll('.card,.lk,.day,.kpi,.panel,.sec').forEach((e, i) => e.style.setProperty('--n', Math.min(i, 14)));
  clearTimeout(show.t); show.t = setTimeout(() => sec.classList.remove('enter'), 1300);
}
function movePill() {
  const b = document.querySelector('#nav [aria-current=page]'), p = $('navpill'); if (!b || !b.offsetWidth) return p.classList.remove('on');
  p.style.transform = `translate(${b.offsetLeft}px,${b.offsetTop}px)`; p.style.width = b.offsetWidth + 'px'; p.style.height = b.offsetHeight + 'px';
  requestAnimationFrame(() => p.classList.add('on'));
}
addEventListener('resize', movePill);
addEventListener('hashchange', () => show(location.hash.slice(1)));
function renderView() { renderMontar(); ({ roupas: renderRoupas, looks: renderLooks, semana: renderSemana, perfil: renderStats })[view]?.() }

const miniOf = items => { const o = look2o(items); return `<div class="mini" style="grid-template-rows:${ROWS.map(([r]) => `minmax(0,${weightOf(o, r)}fr)`).join(' ')}">${ROWS.map(([r]) => o[r] ? `<div>${pic(o[r])}</div>` : '<div></div>').join('')}${EXTRAS.some(([s]) => o[s]) ? `<div class="ma">${EXTRAS.filter(([s]) => o[s]).slice(0, 4).map(([s]) => `<div>${pic(o[s])}</div>`).join('')}</div>` : ''}</div>` };

function renderRoupas() {
  const u = uses(), q = RF.q.trim().toLowerCase();
  const ps = D.pieces.filter(p => (!q || p.name.toLowerCase().includes(q)) && (!RF.cat || catOf(p) === RF.cat) && (!RF.col || colorName(p.color) === RF.col) && (!RF.clim || p.clim === RF.clim) && (!RF.occ || p.occasions?.includes(RF.occ)) && (!RF.fav || p.favorite) && (!RF.never || !u.get(p.id)) && (!RF.nophoto || !hasPhoto(p)));
  $('rcount').textContent = D.pieces.length ? `${pl(D.pieces.length, 'peça', 'peças')}${ps.length !== D.pieces.length ? ` · ${fmt(ps.length)} no filtro` : ''}` : '';
  const never = D.pieces.filter(p => !u.get(p.id)).length, nophoto = D.pieces.filter(p => !hasPhoto(p)).length;
  $('fnever').innerHTML = `Nunca usadas${D.pieces.length ? ` <small>${fmt(never)}</small>` : ''}`; $('fnophoto').innerHTML = `Sem foto${D.pieces.length ? ` <small>${fmt(nophoto)}</small>` : ''}`;
  $('fnever').setAttribute('aria-pressed', RF.never); $('fnophoto').setAttribute('aria-pressed', RF.nophoto);
  $('guide').hidden = !guideOn(); if (guideOn()) $('guide').innerHTML = guideHtml(false);
  const card = p => { const n = u.get(p.id) || 0; return `<div class="card"><button class="fav" data-a="pfav" data-id="${p.id}" aria-pressed="${p.favorite}" aria-label="${p.favorite ? 'Tirar dos favoritos' : 'Favoritar'} ${esc(p.name)}">★</button>` +
    (hasPhoto(p) ? `<button class="th" data-a="wear" data-id="${p.id}" aria-label="Vestir ${esc(p.name)}">${pic(p)}</button>` : `<button class="th nophoto" data-a="edit" data-id="${p.id}" aria-label="Adicionar foto de ${esc(p.name)}"><span>Sem foto<br><u>Adicionar</u></span></button>`) +
    `<div class="meta"><b>${esc(p.name)}</b><span>${dot(p.color)}${esc(colorName(p.color) || '—')} · ${esc(catOf(p))}${n ? ` · ${n}×` : ''}</span>${p.fate ? `<span class="fate">Separada para ${p.fate}</span>` : ''}</div>` +
    `<div class="row2"><button data-a="match" data-id="${p.id}">Combinar</button><button data-a="edit" data-id="${p.id}">Editar</button></div></div>` };
  $('rgrid').innerHTML = !ready ? `<p class="empty">${waiting()}</p>` : !D.pieces.length ? '<p class="empty">Nenhuma peça ainda. Toque em “+ Peça” e fotografe suas roupas em qualquer lugar: a IA recorta o fundo.</p>' :
    !ps.length ? `<p class="empty">${RF.never && !never ? 'Todas as peças já foram usadas.' : RF.nophoto && !nophoto ? 'Todas as peças têm foto.' : 'Nenhuma peça com esses filtros.'}</p>` :
    Object.keys(GROUP).map(k => { const l = ps.filter(p => groupOf(p) === k); return l.length ? `<div class="rg" style="--c:${l.length}"><p class="sec">${GROUP[k]} · ${l.length}</p><div class="grid">${l.map(card).join('')}</div></div>` : '' }).join('');
}

// onde a peça ainda é usada: apagar deixa esses looks e dias incompletos
function usedIn(id) {
  const has = x => Object.values(x.items || {}).includes(id), l = D.looks.filter(has).length, d = D.plans.filter(p => p.day >= iso() && has(p)).length;
  return [l && pl(l, 'look salvo', 'looks salvos'), d && pl(d, 'dia planejado', 'dias planejados')].filter(Boolean).join(' e ');
}
const missing = items => Object.values(items || {}).filter(id => id && !find(id)).length;
// quantas vezes e quando cada look foi usado (pelo look_id ou pelas mesmas peças)
function lookUses() {
  const m = new Map();
  for (const l of D.looks) {
    const ws = D.wears.filter(w => w.look_id === l.id || (!w.look_id && sameItems(w.items, l.items)));
    m.set(l.id, { n: ws.length, last: ws.reduce((a, w) => w.day > a ? w.day : a, '') });
  }
  return m;
}
const LSORT = { fav: (a, b, u) => b.favorite - a.favorite || (b.created_at || '').localeCompare(a.created_at || ''), novo: (a, b) => (b.created_at || '').localeCompare(a.created_at || ''), usado: (a, b, u) => u.get(b.id).n - u.get(a.id).n, parado: (a, b, u) => (u.get(a.id).last || '').localeCompare(u.get(b.id).last || '') };
function renderLooks() {
  const lu = lookUses();
  $('locc').innerHTML = ['', ...OCC].map(o => `<button data-a="locc" data-o="${o}" aria-pressed="${LF.occ === o}">${o || 'Todos'}</button>`).join('');
  $('lfav').setAttribute('aria-pressed', LF.fav); $('lsort').value = LF.sort;
  const ls2 = D.looks.filter(l => (!LF.occ || l.occasion === LF.occ) && (!LF.fav || l.favorite)).sort((a, b) => LSORT[LF.sort](a, b, lu));
  $('lcount').textContent = D.looks.length ? pl(D.looks.length, 'look', 'looks') : '';
  const used = l => { const u = lu.get(l.id); return u.n ? `Usado ${u.n === 1 ? '1 vez' : `${u.n} vezes`} · última ${ago(u.last)}` : 'Ainda não usado' };
  $('lgrid').innerHTML = !ready ? `<p class="empty">${waiting()}</p>` : !D.looks.length ? '<p class="empty">Nenhum look salvo. Monte um e toque em “Salvar look”.</p>' : !ls2.length ? '<p class="empty">Nenhum look com esse filtro.</p>' :
    ls2.map(l => `<div class="lk"><button class="fav" data-a="lfav" data-id="${l.id}" aria-pressed="${l.favorite}" aria-label="${l.favorite ? 'Tirar dos favoritos' : 'Favoritar'} ${esc(l.name)}">★</button>${miniOf(l.items)}` +
      `<div class="info"><h3>${esc(l.name)}</h3><p><span>${esc(l.occasion)}</span>${l.created_at ? `<span>Criado em ${shortDate(l.created_at)}</span>` : ''}</p><p class="used-when${lu.get(l.id).n ? '' : ' never'}">${used(l)}</p>${missing(l.items) ? `<p class="gap">${missing(l.items) === 1 ? 'Falta 1 peça, que foi apagada' : `Faltam ${missing(l.items)} peças, que foram apagadas`}</p>` : ''}` +
      `<div class="acts"><button class="solid" data-a="load" data-id="${l.id}">Vestir</button><button data-a="editlook" data-id="${l.id}">Editar</button><button data-a="sharelook" data-id="${l.id}">Compartilhar</button><button data-a="dellook" data-id="${l.id}" class="danger">Apagar</button></div></div></div>`).join('') + '<a class="lknew" href="#montar">+ Montar outro look</a>';
}

// ---------- semana: previsão do tempo e sugestão por dia ----------
let WX = null, wxEdit = false;
const salt = {};
const todayWx = () => WX?.[iso()] || null;
async function loadWx() {
  const loc = getLoc(); if (!loc) { WX = null; return }
  try { WX = await forecast(loc) } catch { WX = null }
  if (view === 'semana') renderSemana(); renderToday();
}
// sugestões estáveis (mesma semente por dia), com o clima previsto e sem repetir peças entre os dias
function weekSuggestions() {
  const avoid = new Set(), out = {};
  for (let i = 0; i < 7; i++) {
    const day = iso(addDays(i)), plan = D.plans.find(p => p.day === day);
    if (plan) { Object.values(plan.items || {}).forEach(id => avoid.add(id)); continue }
    const res = suggest(mulberry(hash(day + ':' + (salt[day] || 0))), {}, { clim: climOf(WX?.[day]), occ: '', avoid });
    if (res) { out[day] = res; Object.values(res.o).filter(Boolean).forEach(p => avoid.add(p.id)) }
  }
  return out;
}
function renderSemana() {
  const wd = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }), dm = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  const loc = getLoc(), sug = active().length ? weekSuggestions() : {};
  $('wloc').innerHTML = loc ? `Previsão para ${esc(loc.name)} <button type="button" class="link" data-a="wxedit">trocar</button>` : 'Veja a previsão de cada dia e receba sugestões para o clima:';
  $('wgeo').hidden = $('wcity').hidden = !!loc && !wxEdit;
  $('wfill').disabled = !Object.keys(sug).length;
  $('week').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(i), day = iso(d), plan = D.plans.find(p => p.day === day), lk = plan?.look_id && D.looks.find(l => l.id === plan.look_id);
    const w = WX?.[day], c = climOf(w), sg = !plan && sug[day];
    const wxt = w ? `<p class="wx" title="${wx(w.code).text}"><span aria-hidden="true">${wx(w.code).icon}</span> <b>${Math.round(w.max)}°</b> <span class="mute">${Math.round(w.min)}°</span><small>${c === 'Qualquer' ? 'Ameno' : c}${w.rain >= 60 ? ' · leve guarda-chuva' : ''}</small></p>` : '';
    return `<div class="day${i ? '' : ' today'}"><h3>${i ? wd.format(d).replace('.', '') : 'Hoje'}<small>${dm.format(d)}</small></h3>${wxt}` +
      (plan ? miniOf(plan.items) : sg ? `<div class="sug">${miniOf(itemsOf(sg.o))}<span>Sugestão</span></div>` : '<div class="none">Sem plano</div>') + (lk ? `<p class="mute" style="font-size:12px">${esc(lk.name)}</p>` : '') +
      '<div class="acts">' + (sg ? `<button class="solid" data-a="plansug" data-day="${day}">Usar sugestão</button><button data-a="plannext" data-day="${day}">Outra sugestão</button>` : '') +
      `<button data-a="plancur" data-day="${day}">Usar look atual</button><button data-a="planpick" data-day="${day}"${D.looks.length ? '' : ' disabled'}>Escolher look salvo</button>` +
      (plan ? `<button class="solid" data-a="planwear" data-day="${day}">Vestir</button><button class="quiet" data-a="planclear" data-day="${day}">Limpar</button>` : '') + '</div></div>';
  }).join('');
  renderHist();
}
// o que foi usado, de hoje para trás: dá para registrar um dia esquecido, trocar ou apagar
let histDays = 7;
function renderHist() {
  const wd = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' });
  $('hist').innerHTML = !ready ? '' : Array.from({ length: histDays }, (_, i) => {
    const d = addDays(-i), day = iso(d), w = wornOn(day), lk = w?.look_id && D.looks.find(l => l.id === w.look_id);
    return `<div class="day${i ? '' : ' today'}"><h3>${i ? wd.format(d).replace('.', '') : 'Hoje'}<small>${shortDate(day)}</small></h3>${w ? miniOf(w.items) : '<div class="none">Nada registrado</div>'}${lk ? `<p class="mute small">${esc(lk.name)}</p>` : ''}` +
      `<div class="acts"><button data-a="histcur" data-day="${day}">${w ? 'Trocar pelo look atual' : 'Usei o look atual'}</button><button data-a="histpick" data-day="${day}"${D.looks.length ? '' : ' disabled'}>Escolher look salvo</button>${w ? `<button class="quiet" data-a="unwear" data-day="${day}">Apagar registro</button>` : ''}</div></div>`;
  }).join('');
  $('histmore').hidden = !ready;
}
$('wfill').onclick = async () => {
  const sug = weekSuggestions(), days = Object.keys(sug); if (!days.length) return toast('A semana já está planejada. Limpe um dia para sortear de novo.');
  const b = $('wfill'); b.disabled = true; let n = 0;
  for (const day of days) if (await save('plans', { day, items: itemsOf(sug[day].o), look_id: null }, D.plans.find(p => p.day === day)?.id)) n++;
  b.disabled = false; toast(n === 1 ? '1 dia planejado' : `${n} dias planejados`);
};
const useLoc = async get => { try { setLoc(await get()); wxEdit = false; WX = null; renderSemana(); await loadWx() } catch (e) { toast('Previsão: ' + msg(e)) } };
$('wgeo').onclick = () => useLoc(locate);
$('wcity').onsubmit = e => { e.preventDefault(); const q = $('wcityq').value.trim(); if (q) useLoc(() => findCity(q)) };

// ---------- atalho “Usei hoje” no montador ----------
function renderToday() {
  const el = $('today'); if (!ready || !active().length) { el.hidden = true; return }
  const w = todayWx(), wt = w ? `<span aria-hidden="true">${wx(w.code).icon}</span> ${Math.round(w.max)}° · ` : '', worn = wornOn(iso()), plan = D.plans.find(p => p.day === iso()), items = currentItems();
  el.innerHTML = worn ? `<span>${wt}✓ Look de hoje registrado</span><span class="acts">${sameItems(worn.items, items) ? '' : '<button data-a="wearnow">Trocar pelo look atual</button>'}<button class="quiet" data-a="unwear" data-day="${iso()}">Desfazer</button></span>`
    : plan && !sameItems(plan.items, items) ? `<span>${wt}Você planejou um look para hoje</span><span class="acts"><button class="solid" data-a="wearplan">Vestir e registrar</button><button data-a="wearnow">Usei o atual</button></span>`
    : `<span>${wt}O que você está vestindo hoje?</span><span class="acts"><button class="solid" data-a="wearnow">Usei este look hoje</button></span>`;
  el.classList.toggle('done', !!worn); el.hidden = false;
}

// ---------- lembrete diário ----------
// Sem servidor de push: o aviso sai com o Outfit aberto (mesmo em outra aba) e, sem permissão, vira um aviso dentro do app.
const remindCfg = () => ls.get('of-remind', { on: false, at: '08:00' });
let rTimer;
async function notify(body) {
  try {
    if (!('Notification' in window) || Notification.permission !== 'granted') return false;
    const reg = await navigator.serviceWorker?.getRegistration?.();
    if (reg) await reg.showNotification('Outfit', { body, tag: 'outfit-hoje' });
    else { const n = new Notification('Outfit', { body, tag: 'outfit-hoje' }); n.onclick = () => { focus(); go('montar'); n.close() } }
    return true;
  } catch { return false }
}
function scheduleReminder() {
  clearTimeout(rTimer); const c = remindCfg(); if (!c.on || !ready || !me) return;
  const [h, m] = c.at.split(':').map(Number), t = new Date(); t.setHours(h, m, 0, 0);
  const fire = () => {
    if (wornOn(iso()) || ls.get('of-remind-last', '') === iso()) return;
    ls.set('of-remind-last', iso()); notify('O que você está vestindo hoje? Registre o look para alimentar as estatísticas.');
    toast('Lembrete: registre o look de hoje'); if (view === 'montar') renderToday();
  };
  if (t <= Date.now()) { fire(); t.setDate(t.getDate() + 1) }
  rTimer = setTimeout(scheduleReminder, Math.min(t - Date.now() + 1000, 2 ** 31 - 1));
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) { scheduleReminder(); if (ready && WX && !WX[iso()]) loadWx() } });
document.addEventListener('change', async e => {
  if (e.target.id !== 'rem-on' && e.target.id !== 'rem-at') return;
  const c = { on: $('rem-on').checked, at: $('rem-at').value || '08:00' };
  if (c.on && e.target.id === 'rem-on' && 'Notification' in window && Notification.permission === 'default') await Notification.requestPermission().catch(() => { });
  ls.set('of-remind', c); scheduleReminder();
  toast(c.on ? `Lembrete todo dia às ${c.at}` : 'Lembrete desligado');
});

function renderStats() {
  const u = uses(), last = lastWorn(), P = active(), out = D.pieces.filter(p => p.fate), n = k => P.filter(p => groupOf(p) === k).length;
  const combos2 = combos();
  const days = new Set(D.wears.map(w => w.day)).size;
  const bars = (rows, color) => { const mx = Math.max(1, ...rows.map(r => r[1])); return rows.map(([k, v, h]) => `<div class="barrow"><span>${h ? dot(h) : ''}${esc(k)}</span><i style="width:${v / mx * 100}%;${color && HEX.test(h || '') ? `background:${h}` : ''}"></i><em>${v}</em></div>`).join('') };
  const byColor = {}; for (const p of P) { const c = colorName(p.color) || 'Sem cor'; byColor[c] = (byColor[c] || 0) + 1 }
  const byCat = {}; for (const p of P) byCat[catOf(p)] = (byCat[catOf(p)] || 0) + 1;
  const top = P.filter(p => u.get(p.id)).sort((a, b) => u.get(b.id) - u.get(a.id)).slice(0, 6), never = P.filter(p => !u.get(p.id));
  // sem uso há 60 dias: o último uso (ou o cadastro, se nunca foi usada) ficou para trás
  const lim = iso(addDays(-60)), since = p => last.get(p.id) || p.created_at?.slice(0, 10) || '';
  const idle = P.filter(p => since(p) && since(p) <= lim).sort((a, b) => since(a) < since(b) ? -1 : 1);
  const dm = d => d.split('-').reverse().slice(0, 2).join('/') + '/' + d.slice(2, 4);
  const fateBtns = p => `<span class="acts"><button class="quiet" data-a="fate" data-f="doar" data-id="${p.id}" aria-label="Separar ${esc(p.name)} para doar">Doar</button><button class="quiet" data-a="fate" data-f="vender" data-id="${p.id}" aria-label="Separar ${esc(p.name)} para vender">Vender</button></span>`;
  const rc = remindCfg();
  const byOcc = {}; for (const l of D.looks) byOcc[l.occasion] = (byOcc[l.occasion] || 0) + 1;
  renderAvatar();
  $('kpis').innerHTML = `<div class="kpis"><div class="kpi"><b>${P.length}</b><span>${P.length === 1 ? 'peça' : 'peças'}</span></div><div class="kpi"><b>${fmt(combos2)}</b><span>${combos2 === 1 ? 'combinação possível' : 'combinações possíveis'}</span></div><div class="kpi"><b>${D.looks.length}</b><span>${D.looks.length === 1 ? 'look salvo' : 'looks salvos'}</span></div><div class="kpi"><b>${days}</b><span>${days === 1 ? 'dia com look registrado' : 'dias com look registrado'}</span></div></div>`;
  $('stats').innerHTML = !ready ? `<p class="empty">${waiting()}</p>` : !P.length ? '<p class="empty">Adicione peças para ver os números do seu guarda-roupa.</p>' :
    `<div class="panels"><div class="panel"><h3>Cores predominantes</h3>${bars(Object.entries(byColor).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, colorHex(k)]), true)}</div>` +
    `<div class="panel"><h3>Por categoria</h3>${bars(Object.entries(byCat).sort((a, b) => b[1] - a[1]))}</div>` +
    `<div class="panel"><h3>Mais usadas</h3>${top.length ? top.map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}</span><em class="mute">${u.get(p.id)}×</em></div>`).join('') : '<p class="mute">Registre o que você vestiu pelo atalho no topo do montador ou ligue o lembrete diário aqui embaixo.</p>'}</div>` +
    `<div class="panel"><h3>Nunca usadas · ${never.length}</h3>${never.slice(0, 6).map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}</span><button class="quiet" data-a="match" data-id="${p.id}">Combinar</button></div>`).join('') || '<p class="mute">Todas as peças já foram usadas.</p>'}</div>` +
    `<div class="panel"><h3>Sem uso há 60 dias · ${idle.length}</h3>${idle.slice(0, 8).map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}<small>${last.get(p.id) ? 'usada pela última vez em ' + dm(last.get(p.id)) : 'nunca usada desde ' + dm(since(p))}</small></span>${fateBtns(p)}</div>`).join('') || '<p class="mute">Nenhuma peça parada há mais de 60 dias.</p>'}</div>` +
    (out.length ? `<div class="panel"><h3>Separadas para doar ou vender · ${out.length}</h3>${out.map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}<small>para ${p.fate}</small></span><span class="acts"><button class="quiet" data-a="fate" data-f="" data-id="${p.id}">Voltar</button><button class="quiet" data-a="gone" data-id="${p.id}">Já saiu</button></span></div>`).join('')}<p class="mute small">Peças separadas não entram nos sorteios. “Já saiu” apaga a peça.</p></div>` : '') +
    `<div class="panel"><h3>Lembrete diário</h3><label class="ck"><input type="checkbox" id="rem-on"${rc.on ? ' checked' : ''}>Me lembrar de registrar o look</label><label>Horário<input type="time" id="rem-at" value="${esc(rc.at)}"></label><p class="mute small">O aviso aparece com o Outfit aberto, mesmo em outra aba. Sem permissão de notificação, ele aparece dentro do app.</p></div>` +
    (D.looks.length ? `<div class="panel"><h3>Looks por ocasião</h3>${bars(Object.entries(byOcc).sort((a, b) => b[1] - a[1]))}</div>` : '') + '</div>';
}

// ---------- ações ----------
// guarda a última cópia neste aparelho (para abrir sem internet), sem travar a tela
let pt; const persist = () => { if (DEMO || offline || !me?.id) return; clearTimeout(pt); pt = setTimeout(() => snap.set(me.id, { ...D, pieces: D.pieces.map(({ img, ...p }) => p) }), 800) };
const offlineMsg = 'Sem internet: dá para ver tudo, mas mudanças só quando a conexão voltar.';
async function save(t, row, id) {
  if (offline) { toast(offlineMsg); return null }
  try { const r = id ? await api.update(t, id, row) : await api.insert(t, row);
    if (t === 'pieces') { r.img = row.img ?? find(id)?.img; if (row.img && !DEMO) snap.putPhotos([{ id: r.id, rev: r.img_rev, img: r.img }]) }
    D[t] = [r, ...D[t].filter(x => x.id !== r.id)]; renderView(); persist(); return r }
  catch (e) { toast('Não foi possível salvar: ' + msg(e)); return null }
}
async function del(t, id) {
  if (offline) { toast(offlineMsg); return false }
  try { await api.remove(t, id); D[t] = D[t].filter(x => x.id !== id); renderView(); persist(); return true }
  catch (e) { toast('Não foi possível apagar: ' + msg(e)); return false }
}
async function setPlan(day, items, look_id = null) {
  const p = D.plans.find(x => x.day === day);
  if (await save('plans', { day, items, look_id }, p?.id)) toast('Dia planejado');
}
let pickDay = null, pickWear = false; // pickWear: o look escolhido vai para o histórico, não para o plano
const A = {
  retry() { enter() },
  step(b) { step(b.dataset.r, +b.dataset.d) },
  addp(b) { openP(null, b.dataset.r) },
  guide() { go('roupas'); $('guide').scrollIntoView({ block: 'start' }) },
  guideoff() { ls.set('of-guide-off', true); renderView(); toast('Guia escondido. Ele não volta a aparecer neste aparelho.') },
  clearf() { setFilter('clim', 'Qualquer'); setFilter('occ', '') },
  lock(b) { const r = b.dataset.r; locks[r] = !locks[r]; renderMontar(); bump($('stage').querySelector(`.lock[data-r="${r}"]`)); toast(locks[r] ? 'Peça travada: o sorteio não troca ela' : 'Peça destravada') },
  acc(b) { const s = b.dataset.r, l = [null, ...list(s).filter(p => eligible(p) || p.id === cur[s])], i = l.findIndex(p => (p?.id ?? null) === (cur[s] ?? null)); setCur({ ...cur, [s]: l[(i + 1) % l.length]?.id ?? null }) },
  edit(b) { openP(find(b.dataset.id)) },
  wear(b) { const p = find(b.dataset.id); wearPiece(p); go('montar'); toast(p.name + ' no look') },
  // na arara: veste a peça; tocar de novo num casaco ou acessório tira ele do look
  pick(b) { const p = find(b.dataset.id), s = slotOf(p); if (now()[s]?.id !== p.id) wearPiece(p); else if (EXTRAS.some(e => e[0] === s)) setCur({ ...cur, [s]: null }) },
  press(b) { $(b.dataset.t).click() },
  match(b) { matchWith(find(b.dataset.id)) },
  async pfav(b) { const p = find(b.dataset.id); if (await save('pieces', { favorite: !p.favorite }, p.id)) bump(document.querySelector(`[data-a=pfav][data-id="${p.id}"]`)) },
  async lfav(b) { const l = D.looks.find(x => x.id === b.dataset.id); if (await save('looks', { favorite: !l.favorite }, l.id)) bump(document.querySelector(`[data-a=lfav][data-id="${l.id}"]`)) },
  locc(b) { LF.occ = b.dataset.o; renderLooks() },
  load(b) { const l = D.looks.find(x => x.id === b.dataset.id); editing = null; setCur(loadItems(l.items), { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); go('montar') },
  editlook(b) { A.load(b); editing = D.looks.find(x => x.id === b.dataset.id); renderMontar(); toast('Troque as peças e toque em “Atualizar look”') },
  async updlook() { if (!editing) return; const r = await save('looks', { items: currentItems() }, editing.id); if (r) { toast('Look atualizado: ' + r.name); editing = null; renderMontar() } },
  endedit() { editing = null; renderMontar() },
  sharelook(b) { const l = D.looks.find(x => x.id === b.dataset.id); shareImage(l.items, b, l) },
  async dellook(b) { if (sure(b)) await del('looks', b.dataset.id) },
  plancur(b) { setPlan(b.dataset.day, currentItems()) },
  histcur(b) { registerWear(currentItems(), b.dataset.day) },
  histpick(b) { A.planpick(b); pickWear = true },
  histmore() { histDays += 14; renderHist() },
  async unwear(b) { if (sure(b)) await unwear(b.dataset.day) },
  planpick(b) {
    pickDay = b.dataset.day; pickWear = false;
    $('picklist').innerHTML = D.looks.map(l => `<button data-a="pickone" data-id="${l.id}">${miniOf(l.items)}<span>${esc(l.name)}</span></button>`).join('');
    $('pickd').showModal();
  },
  async pickone(b) { const l = D.looks.find(x => x.id === b.dataset.id); $('pickd').close(); await (pickWear ? registerWear(l.items, pickDay, l.id) : setPlan(pickDay, l.items, l.id)) },
  planwear(b) { const p = D.plans.find(x => x.day === b.dataset.day); setCur(loadItems(p.items), { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); go('montar') },
  async plansug(b) { const r = weekSuggestions()[b.dataset.day]; if (r) await setPlan(b.dataset.day, itemsOf(r.o)) },
  plannext(b) { const d = b.dataset.day; salt[d] = (salt[d] || 0) + 1; renderSemana() },
  wxedit() { wxEdit = true; renderSemana(); $('wcityq').focus() },
  wearnow() { registerWear(currentItems()) },
  wearplan() { const p = D.plans.find(x => x.day === iso()); if (!p) return; setCur(loadItems(p.items), { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); registerWear(normItems(p.items)) },
  async fate(b) { const p = find(b.dataset.id), f = b.dataset.f || null; if (await save('pieces', { fate: f }, p.id)) toast(f ? `${p.name} separada para ${f}. Ela não entra mais nos sorteios.` : `${p.name} voltou para o guarda-roupa`) },
  async gone(b) { const w = usedIn(b.dataset.id); if (sure(b, w && (() => { }))) await del('pieces', b.dataset.id); else if (w) toast(`Esta peça está em ${w}. Se apagar, ela some de lá.`, 8000) },
  async planclear(b) { const p = D.plans.find(x => x.day === b.dataset.day); if (p) await del('plans', p.id) },
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) A[b.dataset.a]?.(b) });
document.querySelectorAll('#nav [data-v]').forEach(b => b.onclick = () => go(b.dataset.v));
$('shuffle').onclick = shuffle; $('daily').onclick = lookOfDay; $('undo').onclick = undo; $('redo').onclick = redo;
document.querySelectorAll('#fclim [data-c]').forEach(b => b.onclick = () => setFilter('clim', b.dataset.c));
$('focc').innerHTML += opts(OCC); $('focc').onchange = e => setFilter('occ', e.target.value);
document.addEventListener('keydown', e => {
  if (document.querySelector('dialog[open]') || !$('auth').hidden || view !== 'montar' || e.target.closest('input,select,textarea')) return;
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); return e.shiftKey ? redo() : undo() }
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); return redo() }
  const r = ROWS.map(x => x[0]).filter(r => !(r === 'baixo' && isDress(now().cima)));
  if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); row = Math.max(0, Math.min(r.length - 1, row + (e.key === 'ArrowUp' ? -1 : 1))); $('stage').querySelector(`.ar[data-r="${r[row]}"][data-d="1"]`)?.focus() }
  else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') { const f = document.activeElement?.dataset?.r || r[row]; if (!ROWS.some(x => x[0] === f)) return; e.preventDefault(); row = Math.max(0, r.indexOf(f)); step(f, e.key === 'ArrowLeft' ? -1 : 1) }
});
// arrastar para o lado troca a peça (celular)
let sw = null; $('stage').addEventListener('pointerdown', e => { const p = e.target.closest('.pic'); if (p && !e.target.closest('.lock')) sw = { r: p.dataset.r, x: e.clientX, y: e.clientY } });
addEventListener('pointerup', e => { if (!sw) return; const dx = e.clientX - sw.x, dy = e.clientY - sw.y; if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) step(sw.r, dx < 0 ? 1 : -1); sw = null });
addEventListener('pointercancel', () => sw = null);

// filtros do guarda-roupa e dos looks
$('fcat').innerHTML += Object.keys(CATS).map(k => `<optgroup label="${GROUP[k]}">${opts(CATS[k])}</optgroup>`).join('');
$('fcol').innerHTML += opts(COLORS.map(c => c[0])); $('frocc').innerHTML += opts(OCC);
$('q').oninput = e => { RF.q = e.target.value; renderRoupas() };
for (const [id, k] of [['fcat', 'cat'], ['fcol', 'col'], ['frclim', 'clim'], ['frocc', 'occ']]) $(id).onchange = e => { RF[k] = e.target.value; renderRoupas() };
$('ffav').onclick = () => { RF.fav = !RF.fav; $('ffav').setAttribute('aria-pressed', RF.fav); renderRoupas() };
$('fnever').onclick = () => { RF.never = !RF.never; renderRoupas() };
$('fnophoto').onclick = () => { RF.nophoto = !RF.nophoto; renderRoupas() };
$('addmany').onclick = () => { openP(); $('photo').click() };
$('lfav').onclick = () => { LF.fav = !LF.fav; renderLooks() };
$('lsort').onchange = e => { LF.sort = e.target.value; renderLooks() };

// salvar look, usei hoje, compartilhar
$('savebtn').onclick = () => { $('lookname').value = editing?.name || ''; $('lookocc').value = F.occ || editing?.occasion || 'Casual'; $('lookfav').checked = !!editing?.favorite; $('sd').showModal(); $('lookname').focus() };
$('lookocc').innerHTML = opts(OCC); $('scancel').onclick = () => $('sd').close();
$('sf').onsubmit = async e => {
  e.preventDefault(); const b = $('lsave'); b.disabled = true;
  const r = await save('looks', { name: $('lookname').value.trim() || 'Look ' + (D.looks.length + 1), occasion: $('lookocc').value, favorite: $('lookfav').checked, items: currentItems() });
  b.disabled = false; if (r) { $('sd').close(); editing = null; renderMontar(); bump($('stage'), 'saved'); toast('Look salvo: ' + r.name) }
};
// um registro por dia: tocar de novo troca o look registrado em vez de duplicar
const wornOn = day => D.wears.find(w => w.day === day);
const dayText = day => day === iso() ? 'hoje' : shortDate(day);
async function registerWear(items, day = iso(), look_id) {
  const look = editing && sameItems(editing.items, items) ? editing : D.looks.find(l => sameItems(l.items, items)), prev = wornOn(day);
  const r = await save('wears', { day, items, look_id: look_id || look?.id || null }, prev?.id);
  if (r) { bump($('stage'), 'saved'); toast(`${prev ? 'Registro atualizado' : 'Look registrado'}: ${dayText(day)}`) }
  return r;
}
async function unwear(day) {
  for (const w of D.wears.filter(w => w.day === day)) if (!await del('wears', w.id)) return;
  toast(`Registro apagado: ${dayText(day)}`);
}
$('wore').onclick = () => registerWear(currentItems());
// ---------- compartilhar: imagem para stories (1080×1920) com a marca ----------
$('share').onclick = () => { const items = currentItems(); shareImage(items, $('share'), editing || D.looks.find(l => sameItems(l.items, items))) };
const loadImg = s => new Promise((ok, no) => { const i = new Image; i.onload = () => ok(i); i.onerror = no; i.src = s });
// logo da marca (public/brand/outfit-logo.svg); se o arquivo não existir, escreve o nome em Instrument Serif
let logoP = null;
const brandLogo = () => logoP ||= fetch('/brand/outfit-logo.svg')
  .then(r => r.ok && /svg/.test(r.headers.get('content-type') || '') ? r.text() : null)
  .then(t => t ? loadImg('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(t)) : null).catch(() => null);
function fitText(x, text, size, max, weight = '400', fam = '"Instrument Serif", Georgia, serif', min = 56) {
  for (; size > min; size -= 4) { x.font = `${weight} ${size}px ${fam}`; if (x.measureText(text).width <= max) return text }
  x.font = `${weight} ${min}px ${fam}`; let t = text; while (t.length > 1 && x.measureText(t + '…').width > max) t = t.slice(0, -1); return t === text ? t : t.trimEnd() + '…';
}
async function storyCanvas(items, look) {
  await Promise.all(['400 96px "Instrument Serif"', 'italic 400 88px "Instrument Serif"', '400 32px Inter', '500 30px Inter'].map(f => document.fonts?.load(f).catch(() => { })));
  const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d');
  const INK = '#f4f1ec', MUTE = '#aaa59d', GOLD = '#d8c3a0';
  x.fillStyle = '#0a0a0a'; x.fillRect(0, 0, W, H);
  let g = x.createRadialGradient(W / 2, -200, 0, W / 2, -200, 1300); g.addColorStop(0, '#d8c3a024'); g.addColorStop(1, '#d8c3a000'); x.fillStyle = g; x.fillRect(0, 0, W, H);
  x.strokeStyle = '#d8c3a038'; x.lineWidth = 2; x.beginPath(); x.roundRect(40, 40, W - 80, H - 80, 48); x.stroke();
  // marca
  const logo = await brandLogo();
  x.textAlign = 'center'; x.textBaseline = 'alphabetic';
  if (logo) { const h = 92, w = h * 822.3 / 330; x.drawImage(logo, (W - w) / 2, 100, w, h) }
  else { x.fillStyle = INK; x.font = 'italic 400 88px "Instrument Serif", Georgia, serif'; x.fillText('outfit', W / 2, 172) }
  // título
  const o = look2o(items), name = look?.name || 'Look do dia';
  const date = new Intl.DateTimeFormat('pt-BR', { day: 'numeric', month: 'long' }).format(new Date());
  x.fillStyle = INK; x.fillText(fitText(x, name, 104, 880), W / 2, 330);
  x.fillStyle = MUTE; x.font = '400 32px Inter, system-ui, sans-serif'; x.fillText([look?.occasion || F.occ, date].filter(Boolean).join(' · '), W / 2, 386);
  // peças, em escala pela altura disponível
  const ex = EXTRAS.map(([k]) => o[k]).filter(p => p && hasPhoto(p)).slice(0, 4), acc = ex.length > 0, rows = (isDress(o.cima) ? [['cima', 76], ['pes', 16]] : ROWS.map(([r]) => [r, weightOf(o, r)])).filter(([r]) => hasPhoto(o[r]));
  const top = 450, bottom = 1470, gap = 22, sum = rows.reduce((a, r) => a + r[1], 0), avail = bottom - top - gap * Math.max(rows.length - 1, 0);
  const bx = acc ? 110 : 150, bw = acc ? 720 : 780;
  let y = top, floorY = bottom;
  for (const [r, wgt] of rows) {
    const bh = avail * wgt / sum, im = await loadImg(o[r].img).catch(() => null);
    if (im) { const mw = r === 'pes' ? bw * .46 : bw, k = Math.min(mw / im.naturalWidth, bh / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k;
      if (r === 'pes') { floorY = y + (bh + h) / 2; drawFloor(x, W / 2 - (acc ? 60 : 0), floorY) }
      x.save(); x.shadowColor = '#000a'; x.shadowBlur = 40; x.shadowOffsetY = 22; x.drawImage(im, bx + (bw - w) / 2, y + (bh - h) / 2, w, h); x.restore() }
    y += bh + gap;
  }
  // casaco e acessórios numa coluna à direita, centrada na altura das peças
  for (const [i, p] of ex.entries()) { const im = await loadImg(p.img).catch(() => null), by = (top + bottom) / 2 - ex.length * 120 + i * 240; if (im) { const k = Math.min(180 / im.naturalWidth, 220 / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k; x.save(); x.shadowColor = '#000a'; x.shadowBlur = 24; x.shadowOffsetY = 12; x.drawImage(im, 850 + (180 - w) / 2, by + (220 - h) / 2, w, h); x.restore() } }
  // lista das peças com a cor de cada uma
  const ps = SLOTS.map(r => o[r]).filter(Boolean).slice(0, 4);
  x.textAlign = 'left'; x.font = '400 32px Inter, system-ui, sans-serif';
  ps.forEach((p, i) => {
    const t = fitText(x, p.name, 32, 760, '400', 'Inter, system-ui, sans-serif', 24), w = x.measureText(t).width + 40, lx = (W - w) / 2, ly = 1560 + i * 54;
    x.beginPath(); x.arc(lx + 12, ly - 11, 12, 0, 7); x.fillStyle = HEX.test(p.color || '') ? p.color : '#555'; x.fill(); x.strokeStyle = '#ffffff40'; x.lineWidth = 2; x.stroke();
    x.fillStyle = INK; x.fillText(t, lx + 40, ly);
  });
  x.textAlign = 'center'; x.fillStyle = GOLD; x.font = '500 30px Inter, system-ui, sans-serif'; x.fillText('Montado no Outfit · outfit-xi-amber.vercel.app', W / 2, 1832);
  return c;
}
function drawFloor(x, cx, cy) {
  const g = x.createRadialGradient(cx, cy, 10, cx, cy, 340); g.addColorStop(0, '#ffffff66'); g.addColorStop(.45, '#ffffff22'); g.addColorStop(1, '#ffffff00');
  x.save(); x.translate(0, cy); x.scale(1, .16); x.translate(0, -cy); x.fillStyle = g; x.fillRect(0, cy - 340, 1080, 680); x.restore();
}
let shared = null;
async function shareImage(items, btn, look) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    await needPhotos(Object.values(items));
    const c = await storyCanvas(items, look), bl = await new Promise(r => c.toBlob(r, 'image/png'));
    const slug = (look?.name || 'look-do-dia').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'look';
    if (shared) URL.revokeObjectURL(shared.url);
    shared = { file: new File([bl], `outfit-${slug}.png`, { type: 'image/png' }), url: URL.createObjectURL(bl), name: look?.name || 'Look do dia' };
    $('shimg').src = shared.url; $('shimg').alt = `Imagem do look ${shared.name} para stories`;
    $('shgo').hidden = !navigator.canShare?.({ files: [shared.file] }); $('shdl').classList.toggle('solid', $('shgo').hidden);
    $('shd').showModal();
  } catch { toast('Não consegui gerar a imagem.') }
  btn.disabled = false; btn.textContent = label;
}
$('shgo').onclick = () => navigator.share({ files: [shared.file], title: shared.name }).then(() => $('shd').close()).catch(() => { });
$('shdl').onclick = () => { const a = document.createElement('a'); a.href = shared.url; a.download = shared.file.name; a.click(); toast('Imagem baixada (1080×1920)') };
$('shclose').onclick = () => $('shd').close();

// ---------- cadastro de peças com recorte e cor ----------
let thumbs = [], ed = null, files = [], bmp = null, blob = null, url = '', mode = 'ia', busy = '', gen = 0, detected = null, numFrom = 0, whole = false; // numFrom: fotos do lote já numeradas; whole: a pessoa disse que a imagem é uma peça só
// aviso dentro do diálogo (o toast fica atrás dele)
const note = t => { $('pnote').textContent = t || ''; $('pnote').hidden = !t };
$('pcat').innerHTML = Object.keys(CATS).map(k => `<optgroup label="${GROUP[k]}">${opts(CATS[k])}</optgroup>`).join('');
$('pcol').innerHTML = '<option value="">Automática</option>' + opts(COLORS.map(c => c[0]));
$('ppat').innerHTML = opts(PATTERNS);
$('pocc').innerHTML = OCC.map(o => `<button type="button" data-o="${o}" aria-pressed="false">${o}</button>`).join('');
$('pocc').onclick = e => { const b = e.target.closest('[data-o]'); if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true') };
const swatch = () => { const h = $('pcol').value ? colorHex($('pcol').value) : detected || ed?.color; $('pswatch').style.background = HEX.test(h || '') ? h : 'transparent'; $('pcol').options[0].textContent = 'Automática' + (detected || ed?.color ? ` (${colorName(detected || ed?.color)})` : '') };
$('pcol').onchange = swatch;
const preview = () => {
  $('prev').innerHTML = (blob ? `<img src="${url}" alt="Prévia da peça recortada">` : ed ? pic(ed) : '<p class="mute">Tire uma foto da peça em qualquer lugar.<br>A IA tira o fundo e acha a cor.<br><small>No computador, dá para arrastar várias fotos para cá.</small></p>') + (busy ? `<div class="busy"><div class="spin">${hanger}</div>${esc(busy)}</div>` : '');
  $('bgrow').hidden = !bmp; $('tolrow').hidden = mode !== 'liso';
  document.querySelectorAll('#cutmode [data-m]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode));
  $('many').hidden = files.length < 2;
  if (files.length > 1) $('many').innerHTML = `<span class="thumbs">${thumbs.map((u, i) => `<img src="${u}" alt="Foto ${i + 1}">`).join('')}</span><span>${files.length} fotos: cada uma vira uma peça com a mesma categoria e o recorte escolhido. A cor é detectada em cada uma. Os nomes ficam “${esc(($('pname').value.trim() || $('pcat').value))} ${numFrom + 1}”, “… ${numFrom + 2}” e assim por diante.</span>`;
  $('psave').disabled = !!busy;
};
const status = t => { busy = t; preview() };
const hanger = '<svg viewBox="-190 -290 380 540" aria-hidden="true"><g class="sw"><use href="#lg-str"/><use href="#lg-tag"/></g></svg>';
function openP(p, r) {
  ed = p || null; files = []; thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs = []; bmp = blob = null; detected = null; $('photo').value = $('cam').value = ''; $('dt').textContent = p ? 'Editar peça' : 'Nova peça';
  $('pname').value = p?.name || ''; $('pcat').value = p ? catOf(p) : (CATS[r] || CATS.cima)[0]; $('ppat').value = p?.pattern || 'Lisa'; $('pclim').value = p?.clim || 'Qualquer'; $('pfav').checked = !!p?.favorite;
  $('pcol').value = ''; document.querySelectorAll('#pocc [data-o]').forEach(b => b.setAttribute('aria-pressed', !!p?.occasions?.includes(b.dataset.o)));
  $('pdel').hidden = !p; delete $('pdel').dataset.ok; $('pdel').textContent = 'Apagar peça'; note(''); numFrom = 0; whole = false; busy = ''; preview(); swatch();
  if (!$('dlg').open) $('dlg').showModal();
}
$('add').onclick = () => openP(); $('pcancel').onclick = () => $('dlg').close();
async function refresh() {
  if (!bmp) return; const g = ++gen;
  try { const b = await cut(bmp, mode, +$('tol').value, status); if (g !== gen) return; blob = b; URL.revokeObjectURL(url); url = URL.createObjectURL(blob); detected = await dominant(url).catch(() => null) }
  catch (e) { if (g === gen) { blob = null; toast('Recorte: ' + msg(e)) } }
  if (g === gen) { status(''); swatch() }
}
async function useFiles(list, input) {
  files = [...list].filter(f => /^image\//.test(f.type)); if (!files.length) return;
  thumbs.forEach(u => URL.revokeObjectURL(u)); thumbs = files.length > 1 ? files.slice(0, 12).map(f => URL.createObjectURL(f)) : [];
  try {
    bmp = await createImageBitmap(files[0]);
    // uma colagem escolhida em "Nova peça" vai direto para a separação
    if (!ed && files.length === 1 && !whole && countFlat(bmp) > 1) { const f = files; $('dlg').close(); openCollage(f); return }
    await refresh();
  }
  catch { files = []; bmp = null; if (input) input.value = ''; toast('Não consegui abrir essa imagem. Tente JPG, PNG ou WEBP.') }
}
const pick = e => useFiles(e.target.files, e.target);
$('photo').onchange = pick; $('cam').onchange = pick;
// arrastar fotos do computador para o diálogo
$('dlg').addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) { e.preventDefault(); $('prev').classList.add('drop') } });
$('dlg').addEventListener('dragleave', e => { if (!$('dlg').contains(e.relatedTarget)) $('prev').classList.remove('drop') });
$('dlg').addEventListener('drop', e => { e.preventDefault(); $('prev').classList.remove('drop'); useFiles(ed ? [...e.dataTransfer.files].slice(0, 1) : e.dataTransfer.files) });
$('pname').addEventListener('input', () => files.length > 1 && preview()); $('pcat').addEventListener('change', () => files.length > 1 && preview());
document.querySelectorAll('#cutmode [data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; refresh() });
$('tol').onchange = refresh;
const dataUrl = bl => new Promise((r, j) => { const f = new FileReader; f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(bl) });
$('pf').onsubmit = async e => {
  e.preventDefault(); const b = $('psave'); if (busy) return; b.disabled = true;
  const category = $('pcat').value, kind = dbKind(category), pattern = $('ppat').value, base = $('pname').value.trim() || category, clim = $('pclim').value, favorite = $('pfav').checked;
  const occasions = [...document.querySelectorAll('#pocc [aria-pressed=true]')].map(x => x.dataset.o), chosen = $('pcol').value ? colorHex($('pcol').value) : null;
  try {
    if (files.length > 1) {
      const all = files, left = []; let ok = 0, bad = 0, i = 0; note('');
      for (; i < all.length; i++) {
        b.textContent = `Salvando ${i + 1} de ${all.length}…`;
        let img, color, photo;
        try { photo = await createImageBitmap(all[i]) } catch { bad++; continue }
        try { img = await dataUrl(await cut(photo, mode, +$('tol').value, status)); color = chosen || await dominant(img).catch(() => null) } catch { left.push(all[i]); continue }
        if (!await save('pieces', { name: `${base} ${numFrom + 1}`, kind, category, pattern, clim, favorite, occasions, color, img })) break;
        ok++; numFrom++;
      }
      // o banco recusou ou a internet caiu: esta foto e as seguintes ficam para tentar de novo
      left.push(...all.slice(i)); status('');
      const count = `${ok} de ${all.length} ${all.length === 1 ? 'peça salva' : 'peças salvas'}.`, unread = bad ? ` ${pl(bad, 'foto não abriu', 'fotos não abriram')} (use JPG, PNG ou WEBP).` : '';
      if (!left.length) { $('dlg').close(); toast(bad ? count + unread : `${ok} peças adicionadas`, bad ? 8000 : undefined) }
      else {
        note(`${count}${unread} ${left.length === 1 ? 'A que falta continua' : `As ${left.length} que faltam continuam`} aqui: toque em Salvar para tentar de novo.`);
        if (left.length === 1) $('pname').value = `${base} ${numFrom + 1}`;
        b.textContent = 'Salvar'; await useFiles(left);
      }
    } else {
      if (!blob && !ed) { toast('Escolha ou tire uma foto da peça.'); b.disabled = false; return }
      const row = { name: base, kind, category, pattern, clim, favorite, occasions, color: chosen || detected || ed?.color || null };
      if (blob) row.img = await dataUrl(blob);
      const o = await save('pieces', row, ed?.id);
      if (o) { if (!ed && !o.fate) setCur({ ...cur, [slotOf(o)]: o.id }); $('dlg').close(); toast('Peça salva: ' + o.name) }
    }
  } catch (x) { status(''); toast('A foto não foi salva: ' + msg(x)) }
  b.disabled = false; b.textContent = 'Salvar';
};
$('pdel').onclick = async e => {
  const w = usedIn(ed.id);
  if (!sure(e.target, w && (() => note('')))) return note(w && `Esta peça está em ${w}. Se apagar, ela some de lá.`);
  note(''); 
  if (await del('pieces', ed.id)) $('dlg').close();
};
// ---------- separar uma colagem ----------
let col = [], colFiles = [], colGen = 0, joinFrom = null, colSaving = false;
const FEM = new Set(['Camiseta', 'Camisa', 'Regata', 'Polo', 'Jaqueta', 'Calça', 'Bermuda', 'Saia', 'Bota', 'Sandália', 'Pulseira', 'Bolsa', 'Mochila']);
const FEMCOL = { Preto: 'preta', Branco: 'branca', Vermelho: 'vermelha', Amarelo: 'amarela', Roxo: 'roxa' };
const autoName = p => { const c = colorName(p.color); return [p.category, (FEM.has(p.category) && FEMCOL[c]) || c.toLowerCase()].filter(Boolean).join(' ') };
const colNote = t => { $('colnote').textContent = t || ''; $('colnote').hidden = !t };
const colStatus = t => { $('colbusy').hidden = !t; $('colbusy').innerHTML = t ? `<span class="spin">${hanger}</span><span>${esc(t)}</span>` : ''; $('colsave').disabled = !!t };
const freeCol = ps => ps.forEach(p => URL.revokeObjectURL(p.url));
function renderCol() {
  const n = col.filter(p => p.on).length;
  $('collist').classList.toggle('joining', !!joinFrom);
  $('collist').innerHTML = col.map((p, i) => { const name = esc(p.name ?? autoName(p)), mates = col.some(q => q !== p && q.s === p.s);
    return `<div class="colit${p.on ? '' : ' off'}${p === joinFrom ? ' from' : ''}" data-i="${i}"><button type="button" class="cth" data-c="pic" aria-label="${joinFrom && p !== joinFrom ? 'Juntar com' : p.on ? 'Não salvar' : 'Salvar'} ${name}"><img src="${p.url}" alt=""></button>` +
      `<div class="cin"><input data-c="name" maxlength="60" value="${name}" aria-label="Nome da peça ${i + 1}"><select data-c="cat" aria-label="Categoria da peça ${i + 1}">${Object.keys(CATS).map(k => `<optgroup label="${GROUP[k]}">${opts(CATS[k], p.category)}</optgroup>`).join('')}</select>` +
      `<div class="cfoot"><label class="ck"><input type="checkbox" data-c="on"${p.on ? ' checked' : ''}>Salvar</label><span class="ccol">${dot(p.color)}${esc(colorName(p.color))}</span>` +
      (p === joinFrom ? '<button type="button" class="link" data-c="nojoin">Cancelar</button>' : (p.parts.length > 1 ? '<button type="button" class="link" data-c="break">Separar</button>' : '') + (mates && !joinFrom ? '<button type="button" class="link" data-c="join">Juntar com outra</button>' : '')) + '</div></div></div>' }).join('');
  $('colsave').hidden = !col.length; $('colsave').textContent = n === 1 ? 'Salvar 1 peça' : `Salvar ${n} peças`; $('colsave').disabled = !n;
  $('colone').hidden = colFiles.length !== 1 || !col.length;
}
function openCollage(list) {
  colGen++; freeCol(col); col = []; colFiles = []; joinFrom = null; $('colfile').value = ''; colNote(''); colStatus(''); renderCol();
  if (!$('cold').open) $('cold').showModal();
  if (list) readCollage(list);
}
async function readCollage(list) {
  const fs = [...list].filter(f => /^image\//.test(f.type)); if (!fs.length) return;
  const g = ++colGen, bad = [], none = []; freeCol(col); col = []; colFiles = fs; joinFrom = null; colNote(''); renderCol();
  for (const [i, f] of fs.entries()) {
    const at = fs.length > 1 ? `Imagem ${i + 1} de ${fs.length}: ` : ''; let b, ps;
    colStatus(at + 'abrindo…');
    try { b = await createImageBitmap(f) } catch { bad.push(i + 1); continue }
    try { ps = await findPieces(b, t => g === colGen && colStatus(at + t)) } catch (e) { console.error(e); ps = [] }
    if (g !== colGen) return freeCol(ps);
    if (!ps.length) none.push(i + 1);
    col.push(...ps); renderCol();
  }
  colStatus(''); renderCol();
  const which = l => fs.length === 1 ? 'nesta imagem' : (l.length === 1 ? 'na imagem ' : 'nas imagens ') + l.join(', ');
  colNote([bad.length && `Não consegui abrir ${fs.length === 1 ? 'essa imagem' : (bad.length === 1 ? 'a imagem ' : 'as imagens ') + bad.join(', ')}. Use JPG, PNG ou WEBP.`, none.length && `Não achei peças ${which(none)}.`].filter(Boolean).join(' '));
}
$('addcol').onclick = () => openCollage(); $('colcancel').onclick = () => $('cold').close();
$('cold').addEventListener('close', () => { colGen++; freeCol(col); col = []; joinFrom = null });
$('colfile').onchange = e => readCollage(e.target.files);
$('cold').addEventListener('dragover', e => { if (e.dataTransfer?.types?.includes('Files')) e.preventDefault() });
$('cold').addEventListener('drop', e => { e.preventDefault(); if (!colSaving) readCollage(e.dataTransfer.files) });
$('colone').onclick = () => { const f = colFiles; $('cold').close(); openP(); whole = true; useFiles(f) };
$('collist').addEventListener('input', e => { const p = col[e.target.closest('.colit')?.dataset.i]; if (p && e.target.dataset.c === 'name') p.name = e.target.value });
$('collist').addEventListener('change', e => {
  const p = col[e.target.closest('.colit')?.dataset.i], c = e.target.dataset.c; if (!p) return;
  if (c === 'cat') { p.category = e.target.value; renderCol() } else if (c === 'on') { p.on = e.target.checked; renderCol() }
});
$('collist').addEventListener('click', async e => {
  const b = e.target.closest('button[data-c]'), p = b && col[b.closest('.colit').dataset.i]; if (!p || colSaving || !$('colbusy').hidden) return;
  const c = b.dataset.c, swap = async (old, make) => {
    const g = colGen; colStatus('Refazendo o recorte…'); let neu = [];
    try { neu = [].concat(await make()) } catch (x) { colNote('Não deu certo: ' + msg(x)) }
    if (g !== colGen) return freeCol(neu);
    if (neu.length) { const i = col.indexOf(old[0]); col.splice(i, 0, ...neu); col = col.filter(q => !old.includes(q)); freeCol(old) }
    colStatus(''); renderCol();
  };
  if (c === 'join') { joinFrom = p; renderCol(); colNote('Toque na foto da peça que faz parte desta.') }
  else if (c === 'nojoin') { joinFrom = null; colNote(''); renderCol() }
  else if (c === 'break') swap([p], () => breakPiece(p));
  else if (joinFrom) { if (p === joinFrom) return; if (p.s !== joinFrom.s) return colNote('Só dá para juntar peças da mesma imagem.'); const from = joinFrom; joinFrom = null; colNote(''); swap([from, p], () => joinPieces([from, p])) }
  else { p.on = !p.on; renderCol() }
});
$('colf').onsubmit = async e => {
  e.preventDefault(); if (colSaving || !$('colbusy').hidden) return;
  if (offline) return colNote(offlineMsg);
  const all = col.filter(p => p.on), saved = []; if (!all.length) return;
  colSaving = true; colNote(''); joinFrom = null; $('colcancel').disabled = true;
  try {
    for (const p of all) {
      colStatus(`Salvando ${saved.length + 1} de ${all.length}…`);
      const r = await save('pieces', { name: (p.name ?? '').trim() || autoName(p), category: p.category, kind: dbKind(p.category), pattern: 'Lisa', clim: 'Qualquer', favorite: false, occasions: [], color: p.color, img: await dataUrl(p.blob) });
      if (!r) break;
      saved.push(r); col = col.filter(q => q !== p); freeCol([p]);
    }
  } catch (x) { console.error(x) }
  colSaving = false; $('colcancel').disabled = false; colStatus('');
  if (saved.length) setCur({ ...cur, ...Object.fromEntries(saved.map(r => [slotOf(r), r.id])) });
  if (saved.length === all.length) { $('cold').close(); toast(saved.length === 1 ? 'Peça salva: ' + saved[0].name : `${saved.length} peças adicionadas ao guarda-roupa`) }
  else { renderCol(); colNote(`${saved.length} de ${all.length} salvas. As que faltam continuam aqui: toque em Salvar para tentar de novo.`) }
};
$('cold').addEventListener('cancel', e => { if (colSaving) e.preventDefault() });
$('pickclose').onclick = () => $('pickd').close();

// ---------- carregar ----------
let loadGen = 0;
// ---------- fotos ----------
// A lista de peças chega sem as fotos, para o app abrir logo. Depois elas vêm em lotes, começando pelo
// look na tela, e ficam guardadas no aparelho.
const PH_BATCH = 8;
function attach(pieces, list) { const m = new Map(list.map(k => [k.id, k.img])); for (const p of pieces) if (p.img === undefined && m.has(p.id)) p.img = m.get(p.id) }
async function fetchPhotos(ids) {
  const got = await api.photos(ids), keep = [];
  for (const { id, img } of got) {
    const p = find(id); if (!p || p.img !== undefined) continue;
    p.img = img || ''; keep.push({ id, rev: p.img_rev, img: p.img });
    if (IMG.test(p.img)) document.querySelectorAll(`img[data-ph="${id}"]`).forEach(i => { i.src = p.img; i.removeAttribute('data-ph') });
  }
  if (!DEMO && keep.length) snap.putPhotos(keep);
}
const noPhotoYet = () => D.pieces.filter(p => p.img === undefined);
async function loadPhotos(g) {
  const first = new Set(Object.values(currentItems())); let tries = 0;
  for (let todo; g === loadGen && (todo = noPhotoYet()).length;) {
    const ids = todo.sort((a, b) => first.has(b.id) - first.has(a.id)).slice(0, PH_BATCH).map(p => p.id);
    try { await fetchPhotos(ids); tries = 0; for (const id of ids) { const p = find(id); if (p && p.img === undefined) p.img = '' } }
    catch { if (++tries > 2) { if (g === loadGen) toast('Algumas fotos não carregaram. Feche e abra o app para tentar de novo.', 6000); return } await new Promise(r => setTimeout(r, 2000 * tries)) }
  }
  if (g !== loadGen) return;
  if (!DEMO) snap.prune(D.pieces.map(p => p.id));
  if (view === 'roupas' && D.pieces.some(p => !hasPhoto(p))) renderRoupas(); // peças que não têm foto mesmo
}
// para compartilhar ou baixar os dados, espera as fotos que faltam
async function needPhotos(ids) {
  const miss = noPhotoYet().map(p => p.id).filter(id => ids.includes(id));
  for (let i = 0; i < miss.length; i += PH_BATCH) await fetchPhotos(miss.slice(i, i + PH_BATCH));
}
const SLOW = 15000;
const waiting = () => loadErr ? 'Guarda-roupa não carregado' : 'Carregando…';
function setLoadErr(t) {
  loadErr = t; let b = $('loaderr');
  if (!t) return b?.remove();
  if (!b) { document.querySelector('main').insertAdjacentHTML('afterbegin', '<div id="loaderr" class="banner" role="alert"></div>'); b = $('loaderr') }
  b.innerHTML = `<span>${esc(t)}</span><span class="acts"><button class="solid" data-a="retry">Tentar de novo</button></span>`;
}
async function loadAll() {
  const g = ++loadGen; ready = false; setLoadErr(''); renderView();
  // conexão lenta: oferece tentar de novo, mas continua esperando a resposta
  const slow = setTimeout(() => { if (g === loadGen) { setLoadErr('Seu guarda-roupa está demorando para abrir.'); renderView() } }, SLOW);
  try {
    const r = await Promise.all(['pieces', 'looks', 'wears', 'plans'].map(t => api.list(t)));
    const kept = DEMO ? [] : await snap.photos();
    if (g !== loadGen) return;
    if (hasRev) attach(r[0], kept.filter(k => k.rev && k.rev === r[0].find(p => p.id === k.id)?.img_rev));
    [D.pieces, D.looks, D.wears, D.plans] = r; ready = true; setLoadErr(''); setOffline(false); persist();
    const n = normItems(cur); for (const [s] of EXTRAS) if (slotOf(find(cur[s])) !== s) cur[s] = n[s] ?? null;
  } catch (e) {
    const s = !DEMO && me?.id ? await snap.get(me.id) : null;
    if (g !== loadGen) return;
    if (s?.data) { attach(s.data.pieces, await snap.photos()); for (const p of s.data.pieces) p.img ??= ''; Object.assign(D, s.data); ready = true; setLoadErr(''); setOffline(true, s.at) }
    else { console.error(e); setLoadErr(navigator.onLine ? 'Não consegui abrir seu guarda-roupa. Suas peças não foram apagadas.' : 'Sem internet, e este aparelho ainda não tem uma cópia do seu guarda-roupa.') }
  } finally { clearTimeout(slow) }
  renderView(); if (ready && !offline) { loadPhotos(g).then(() => g === loadGen && fillColors()); loadWx() } scheduleReminder();
}
function setOffline(on, at) {
  offline = on; let b = $('offline');
  if (!on) return b?.remove();
  if (!b) { document.querySelector('main').insertAdjacentHTML('afterbegin', '<p id="offline" role="status"></p>'); b = $('offline') }
  b.textContent = `Sem internet · cópia salva neste aparelho em ${new Date(at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. Mudanças voltam quando a conexão voltar.`;
}
// conexão voltou: recarrega do banco
addEventListener('online', () => { if ((offline || loadErr) && $('auth').hidden) enter() });

// peças antigas sem cor: detecta e salva aos poucos
async function fillColors() {
  for (const p of D.pieces.filter(p => !p.color && IMG.test(p.img))) {
    const color = await dominant(p.img).catch(() => null); if (!color) continue;
    try { const r = await api.update('pieces', p.id, { color }); Object.assign(p, r) } catch { break }
  }
  if (view === 'roupas' || view === 'perfil') renderView();
}

// ---------- login ----------
let signUp = false;
const authMode = () => {
  $('af').classList.toggle('is-signup', signUp);
  document.querySelectorAll('#af .signup').forEach(e => e.hidden = !signUp);
  $('aforgot').hidden = signUp; $('aok').textContent = '';
  $('ago').textContent = signUp ? 'Criar Conta' : 'Entrar'; $('asub').textContent = signUp ? 'Crie seu guarda-roupa.' : 'Entre para ver seu guarda-roupa.';
  $('aswap').textContent = signUp ? 'Já tenho conta' : 'Criar conta'; $('apass').autocomplete = signUp ? 'new-password' : 'current-password'; $('aerr').textContent = '';
};
$('aswap').onclick = () => { signUp = !signUp; authMode(); (signUp ? $('afirst') : $('aemail')).focus() };
$('af').onsubmit = async e => {
  e.preventDefault(); const email = $('aemail').value.trim(), password = $('apass').value, b = $('ago'), err = t => $('aerr').textContent = t;
  const first = $('afirst').value.trim(), last = $('alast').value.trim(), user = cleanUser($('auser').value);
  if (signUp && !first) return err('Digite seu nome.');
  if (signUp && !USER.test(user)) return err(USER_RULE);
  if (!/^\S+@\S+\.\S+$/.test(email)) return err('Digite um e-mail válido.');
  if (password.length < 8) return err('A senha precisa ter pelo menos 8 caracteres.');
  if (signUp && password !== $('apass2').value) return err('As senhas não são iguais.');
  b.disabled = true; err('');
  try {
    const r = signUp ? await client.auth.signUp.email({ email, password, name: [first, last].filter(Boolean).join(' ') }) : await client.auth.signIn.email({ email, password });
    if (r?.error) throw r.error;
    // o nome de usuário só pode ser gravado com a sessão aberta: loadProfile() salva este pendente
    if (signUp) ls.set('of-new-user', { email: email.toLowerCase(), username: user });
    $('apass').value = $('apass2').value = ''; await enter();
  } catch (x) {
    const c = x?.code || '';
    err(/invalid_(credentials|email_or_password)/i.test(c) ? 'E-mail ou senha errados.' : /exist/i.test(c + msg(x)) ? 'Já existe uma conta com esse e-mail. Toque em “Já tenho conta”.' : 'Não deu certo: ' + msg(x));
  }
  b.disabled = false;
};
// Google: sai do site e volta para cá com a sessão pronta (a abertura do app lê com getSession)
$('agoogle').onclick = async () => {
  const b = $('agoogle'), err = t => $('aerr').textContent = t; err('');
  if (DEMO) return err('Indisponível na demonstração.');
  b.disabled = true;
  try {
    const back = location.origin + '/', r = await client.auth.signIn.social({ provider: 'google', callbackURL: back, errorCallbackURL: back + '?login=google' });
    if (r?.error) throw r.error;
  } catch (x) { err('Não consegui abrir o login do Google: ' + msg(x)); b.disabled = false }
};
addEventListener('pageshow', () => $('agoogle').disabled = false);
// ---------- recuperar senha ----------
// 1) "Esqueci minha senha" manda um e-mail (Neon Auth) com um link de volta para este site.
// 2) O link abre o app com ?token=…; o formulário #rf grava a senha nova.
$('aforgot').onclick = async () => {
  const email = $('aemail').value.trim(), b = $('aforgot'), err = t => $('aerr').textContent = t;
  $('aok').textContent = '';
  if (!/^\S+@\S+\.\S+$/.test(email)) { err('Digite seu e-mail no campo acima e toque de novo em “Esqueci minha senha”.'); return $('aemail').focus() }
  if (DEMO) return err('Indisponível na demonstração.');
  b.disabled = true; err('');
  try {
    const r = await client.auth.requestPasswordReset({ email, redirectTo: location.origin + '/' });
    if (r?.error) throw r.error;
    $('aok').textContent = 'Se existir uma conta com esse e-mail, enviamos um link para criar uma senha nova. Confira também o spam.';
  } catch (x) { err(/rate|too many/i.test(msg(x)) ? 'Muitas tentativas. Espere um pouco e tente de novo.' : 'Não consegui enviar o e-mail: ' + msg(x)) }
  b.disabled = false;
};
const resetQ = new URLSearchParams(location.search), resetToken = resetQ.get('token');
const showReset = on => { $('rf').hidden = !on; $('af').hidden = on; if (on) $('rpass').focus() };
const clearQuery = () => history.replaceState(null, '', location.pathname + location.hash);
if (resetQ.get('error') === 'INVALID_TOKEN') { clearQuery(); setTimeout(() => { $('aerr').textContent = 'Esse link de nova senha expirou ou já foi usado. Peça outro em “Esqueci minha senha”.' }) }
if (resetQ.get('login') === 'google') {
  const c = resetQ.get('error') || ''; clearQuery();
  setTimeout(() => { $('aerr').textContent = /not_linked/i.test(c) ? 'Já existe uma conta com esse e-mail. Entre com e-mail e senha.' : /denied|cancel/i.test(c) ? 'O login com Google foi cancelado.' : 'O login com Google não deu certo. Tente de novo.' });
}
if (resetToken) showReset(true);
$('rback').onclick = () => { clearQuery(); showReset(false); $('aemail').focus() };
$('rf').onsubmit = async e => {
  e.preventDefault(); const p1 = $('rpass').value, b = $('rgo'), err = t => $('rerr').textContent = t;
  if (p1.length < 8) return err('A senha precisa ter pelo menos 8 caracteres.');
  if (p1 !== $('rpass2').value) return err('As senhas não são iguais.');
  b.disabled = true; err('');
  try {
    const r = await client.auth.resetPassword({ newPassword: p1, token: resetToken });
    if (r?.error) throw r.error;
    $('rpass').value = $('rpass2').value = ''; clearQuery(); showReset(false);
    $('aok').textContent = 'Senha nova salva. Entre com ela.'; $('aemail').focus();
  } catch (x) { err(/invalid|expired/i.test((x?.code || '') + msg(x)) ? 'Esse link expirou ou já foi usado. Volte e peça outro.' : 'Não deu certo: ' + msg(x)) }
  b.disabled = false;
};

const logout = async () => {
  if (!DEMO) try { await client.auth.signOut() } catch { }
  // apaga a cópia offline, a foto (se já está no banco) e a última conta deste aparelho
  if (profile.synced) try { localStorage.removeItem(avKey()) } catch { }
  profile = noProfile();
  await snap.clear(); try { localStorage.removeItem('of-last-user') } catch { } setOffline(false);
  loadGen++; ready = false; setLoadErr(''); for (const k in D) D[k] = []; cur = {}; hist = []; fut = []; locks = {}; editing = null; ls.set('of-sel', {}); me = null; $('auth').hidden = false; renderView();
};
$('logout').onclick = logout; $('logout2').onclick = logout;
async function enter() {
  $('auth').hidden = true;
  if (DEMO) me = { id: 'demo', name: 'Demonstração' };
  else try { const { data } = await client.auth.getSession(); me = data?.user || null } catch { me = null }
  profile = noProfile(); renderAvatar();
  await Promise.all([loadAll(), loadProfile()]);
}

// ---------- perfil (nome de usuário e foto) ----------
// Ficam na tabela profiles, uma linha por conta. A cópia no aparelho (localStorage) serve para abrir
// rápido e sem internet, e guarda as fotos escolhidas antes de o perfil ir para o banco.
let me = null;
const USER = /^[a-z0-9._]{3,30}$/, USER_RULE = 'Nome de usuário: 3 a 30 letras sem acento, números, ponto ou _.', USER_TAKEN = 'Esse nome de usuário já está em uso. Escolha outro.';
const cleanUser = v => v.trim().replace(/^@/, '').toLowerCase();
const isTaken = e => e?.code === '23505';
const noProfile = () => ({ username: '', synced: false });
let profile = noProfile();
const avKey = () => 'of-avatar:' + (me?.id || 'anon');
const avatarSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="4.2"/><path d="M3.8 21.5c0-4.6 3.7-7.6 8.2-7.6s8.2 3 8.2 7.6z"/></svg>';
const useProfile = p => { profile = { username: p?.username || '', synced: true }; if (p?.avatar) ls.set(avKey(), p.avatar); renderAvatar() };
async function loadProfile() {
  const id = me?.id; if (!id) return;
  try {
    let p = await api.profile(); if (me?.id !== id) return;
    // foto que só existia neste aparelho: sobe para o banco
    const local = ls.get(avKey(), null);
    if (!p?.avatar && typeof local === 'string' && IMG.test(local)) p = await api.saveProfile({ avatar: local });
    if (me?.id !== id) return;
    // nome de usuário escolhido no cadastro
    const novo = ls.get('of-new-user', null);
    if (novo && novo.email === me.email?.toLowerCase()) {
      if (!p?.username) try { p = await api.saveProfile({ username: novo.username }) } catch (e) { if (!isTaken(e)) throw e; toast(`@${novo.username} já está em uso. Escolha outro no Perfil.`) }
      try { localStorage.removeItem('of-new-user') } catch { }
    }
    if (me?.id === id) useProfile(p);
  } catch { /* sem conexão: segue com a cópia do aparelho e tenta de novo na próxima abertura */ }
}
function renderAvatar() {
  const src = ls.get(avKey(), null);
  $('avatar').innerHTML = typeof src === 'string' && IMG.test(src) ? `<img src="${src}" alt="Sua foto de perfil">` : avatarSvg;
  const name = me?.name || me?.email?.split('@')[0] || 'Você';
  $('pname2').textContent = name; $('pmail').textContent = me?.email || ''; $('pmail').hidden = !me?.email;
  $('puser').textContent = '@' + profile.username; $('puser').hidden = !profile.username;
  $('uedit').textContent = profile.username ? 'Trocar nome de usuário' : 'Criar nome de usuário'; $('uedit').hidden = !profile.synced;
}
const onAvatar = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  if (offline) return toast(offlineMsg);
  let avatar;
  try {
    const b = await createImageBitmap(f), n = 320, k = Math.min(b.width, b.height), c = document.createElement('canvas'); c.width = c.height = n;
    c.getContext('2d').drawImage(b, (b.width - k) / 2, (b.height - k) / 2, k, k, 0, 0, n, n);
    avatar = c.toDataURL('image/jpeg', .85);
  } catch { return toast('Não consegui abrir essa imagem. Tente JPG, PNG ou WEBP.') }
  try { useProfile(await api.saveProfile({ avatar })); toast('Foto de perfil atualizada') }
  catch (x) { toast('A foto não foi salva: ' + msg(x)) }
};
$('avfile').onchange = onAvatar; document.querySelector('[data-av]').onchange = onAvatar;
$('uedit').onclick = () => { $('uname').value = profile.username; $('uerr').textContent = ''; $('ud').showModal(); $('uname').focus() };
$('ucancel').onclick = () => $('ud').close();
$('uf').onsubmit = async e => {
  e.preventDefault(); const username = cleanUser($('uname').value), b = $('usave'), err = t => $('uerr').textContent = t;
  if (!USER.test(username)) return err(USER_RULE);
  if (offline) return err(offlineMsg);
  b.disabled = true; err('');
  try { useProfile(await api.saveProfile({ username })); $('ud').close(); toast('Nome de usuário salvo: @' + username) }
  catch (x) { err(isTaken(x) ? USER_TAKEN : 'Não deu certo: ' + msg(x)) }
  b.disabled = false;
};

// ---------- conta: trocar senha, baixar dados, excluir ----------
const wrongPass = e => /invalid.?(credentials|password)|invalid email or password/i.test((e?.code || '') + ' ' + msg(e));
$('cpass').onclick = () => { $('cpf').reset(); $('cperr').textContent = ''; $('cpd').showModal() };
$('cpcancel').onclick = () => $('cpd').close();
$('cpf').onsubmit = async e => {
  e.preventDefault(); const cur = $('cpold').value, p1 = $('cpnew').value, b = $('cpsave'), err = t => $('cperr').textContent = t;
  if (DEMO) return err('Indisponível na demonstração.');
  if (offline) return err(offlineMsg);
  if (!cur) return err('Digite sua senha atual.');
  if (p1.length < 8) return err('A senha nova precisa ter pelo menos 8 caracteres.');
  if (p1 !== $('cpnew2').value) return err('As senhas novas não são iguais.');
  b.disabled = true; err('');
  try {
    const r = await client.auth.changePassword({ currentPassword: cur, newPassword: p1, revokeOtherSessions: true }); if (r?.error) throw r.error;
    $('cpf').reset(); $('cpd').close(); toast('Senha trocada. Os outros aparelhos saíram da conta.');
  } catch (x) {
    const c = (x?.code || '') + msg(x);
    err(/credential.account|identity_not_found/i.test(c) ? 'Esta conta entra com o Google e não tem senha. Para criar uma, saia e use “Esqueci minha senha”.' : wrongPass(x) ? 'A senha atual está errada.' : 'Não deu certo: ' + msg(x));
  }
  b.disabled = false;
};
$('cdata').onclick = async () => {
  if (!ready) return toast(waiting());
  const b = $('cdata'); b.disabled = true; b.textContent = 'Preparando…';
  try {
    if (!offline) await needPhotos(D.pieces.map(p => p.id));
    const data = { exportado_em: new Date().toISOString(), conta: { nome: me?.name, email: me?.email, usuario: profile.username || null, foto: ls.get(avKey(), null) }, pecas: D.pieces.map(({ img_rev, ...p }) => p), looks: D.looks, usados: D.wears, planejados: D.plans };
    const a = document.createElement('a'), u = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.href = u; a.download = `outfit-dados-${iso()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(u), 10000); toast('Dados baixados');
  } catch (x) { toast('Não consegui baixar os dados: ' + msg(x)) }
  b.disabled = false; b.textContent = 'Baixar meus dados';
};
let needPass = true; // conta só do Google não tem senha para confirmar
$('cdel').onclick = async () => {
  $('delf').reset(); $('delerr').textContent = ''; needPass = !DEMO; $('deld').showModal();
  if (!DEMO) try { const { data } = await client.auth.listAccounts(); if (data?.length && !data.some(a => (a.providerId || a.provider) === 'credential')) needPass = false } catch { }
  $('delpassl').hidden = !needPass;
};
$('delcancel').onclick = () => $('deld').close();
$('delf').onsubmit = async e => {
  e.preventDefault(); const b = $('delgo'), password = $('delpass').value, err = t => $('delerr').textContent = t;
  if (offline) return err(offlineMsg);
  if ($('delword').value.trim().toUpperCase() !== 'EXCLUIR') return err('Digite EXCLUIR para confirmar.');
  if (needPass && !password) return err('Digite sua senha.');
  b.disabled = true; b.textContent = 'Excluindo…'; err('');
  try {
    if (needPass) try { const r = await client.auth.signIn.email({ email: me.email, password }); if (r?.error) throw r.error } catch (x) { throw wrongPass(x) ? Error('senha errada. Nada foi apagado.') : x }
    loadGen++; await api.wipe();
    // os dados já saíram; se o servidor recusar excluir o login, avisa em vez de dizer que deu tudo certo
    let left = '';
    if (!DEMO) try { const r = await client.auth.deleteUser(needPass ? { password } : {}); if (r?.error) throw r.error; if (r?.data?.success === false) throw Error('recusado') } catch (x) { console.error(x); left = 'Seus dados foram apagados, mas o servidor não excluiu o seu login (nome e e-mail).' }
    profile.synced = true; $('deld').close(); await logout(); $('aok').textContent = left || 'Conta excluída. Seus dados foram apagados.';
  } catch (x) { err('Não deu certo: ' + msg(x)) }
  b.disabled = false; b.textContent = 'Excluir para sempre';
};

// ---------- abertura ----------
// A animação completa roda uma vez por sessão; nas outras vezes a tela de abertura só cobre o carregamento.
const t0 = performance.now(), first = !sessionStorage.getItem('of-splash');
try { sessionStorage.setItem('of-splash', 1) } catch { }
if (!first || matchMedia('(prefers-reduced-motion: reduce)').matches) $('splash').classList.add('quick');
const splashOff = async () => {
  const wait = first ? 1500 - (performance.now() - t0) : 0; if (wait > 0) await new Promise(r => setTimeout(r, wait));
  $('splash').classList.add('done'); movePill();
};

show(location.hash.slice(1)); authMode();
(async () => {
  if (DEMO) { $('auth').hidden = true; me = { id: 'demo', name: 'Demonstração' }; await (await import('./demo.js')).seed(api); await Promise.all([loadAll(), loadProfile()]); return splashOff() }
  try { const { data } = await client.auth.getSession(); if (data?.session) { $('auth').hidden = true; await Promise.race([enter(), new Promise(r => setTimeout(r, 3500))]); return splashOff() } } catch { }
  await splashOff(); $('auth').hidden = false; $('aemail').focus();
})();
