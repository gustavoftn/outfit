import { createClient } from '@neon/neon-js';
import { cut } from './cutout.js';
import { COLORS, colorName, colorHex, dominant, harmony } from './color.js';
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
let offline = false;
const COLS = {
  pieces: 'id,name,kind,category,color,clim,occasions,favorite,img,created_at',
  looks: 'id,name,items,occasion,favorite,created_at',
  wears: 'id,day,items,look_id,created_at',
  plans: 'id,day,items,look_id',
};
const ORDER = { pieces: 'created_at', looks: 'created_at', wears: 'day', plans: 'day' };
const api = DEMO ? memApi() : {
  async list(t) { const { data, error } = await client.from(t).select(COLS[t]).order(ORDER[t], { ascending: false }); if (error) throw error; return data },
  async insert(t, row) { const { data, error } = await client.from(t).insert(row).select(COLS[t]).single(); if (error) throw error; return data },
  async update(t, id, row) { const { data, error } = await client.from(t).update(row).eq('id', id).select(COLS[t]).single(); if (error) throw error; return data },
  async remove(t, id) { const { error } = await client.from(t).delete().eq('id', id); if (error) throw error },
};
function memApi() {
  const db = { pieces: [], looks: [], wears: [], plans: [] }, base = { favorite: false, occasions: [], category: '', color: null, clim: 'Qualquer', occasion: 'Casual', look_id: null };
  return {
    async list(t) { return structuredClone(db[t]) },
    async insert(t, row) { const r = { ...base, id: crypto.randomUUID(), created_at: new Date().toISOString(), ...row }; db[t].unshift(r); return structuredClone(r) },
    async update(t, id, row) { const r = db[t].find(x => x.id === id); Object.assign(r, row); return structuredClone(r) },
    async remove(t, id) { db[t] = db[t].filter(x => x.id !== id) },
  };
}

// ---------- catálogo ----------
const OCC = ['Casual', 'Trabalho', 'Festa', 'Encontro', 'Esporte', 'Viagem'];
const CATS = { cima: ['Camiseta', 'Camisa', 'Regata', 'Polo', 'Moletom', 'Suéter', 'Jaqueta'], unica: ['Vestido', 'Macacão'], baixo: ['Calça', 'Bermuda', 'Short', 'Saia'], pes: ['Tênis', 'Bota', 'Sapato', 'Sandália'], acess: ['Relógio', 'Boné', 'Óculos', 'Bolsa', 'Colar', 'Cinto', 'Outro'] };
const GROUP = { cima: 'Parte de cima', unica: 'Peça única', baixo: 'Parte de baixo', pes: 'Calçados', acess: 'Acessórios' };
const ROWS = [['cima', 'Parte de cima'], ['baixo', 'Parte de baixo'], ['pes', 'Calçado']];
const kindOf = c => Object.keys(CATS).find(k => CATS[k].includes(c)) || 'cima';
const catOf = p => p.category || { cima: 'Camiseta', unica: 'Vestido', baixo: 'Calça', pes: 'Tênis', acess: 'Outro' }[p.kind];
const part = p => p?.kind === 'unica' ? 'cima' : p?.kind;
const isDress = p => p?.kind === 'unica';

// ---------- utilidades ----------
const $ = i => document.getElementById(i), esc = s => String(s ?? '').replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';');
const HEX = /^#[0-9a-f]{6}$/, IMG = /^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/;
// texto alternativo: nome + categoria e cor quando o nome não diz
const altOf = p => { const n = p.name || '', extra = [catOf(p), colorName(p.color)].filter(x => x && !n.toLowerCase().includes(x.toLowerCase())); return [n, extra.join(', ').toLowerCase()].filter(Boolean).join(', ') };
const pic = p => `<img src="${IMG.test(p.img) ? p.img : ''}" alt="${esc(altOf(p))}" loading="lazy" decoding="async" draggable="false">`;
const dot = h => HEX.test(h || '') ? `<i class="dot" style="background:${h}"></i>` : '';
const ls = { get(k, d) { try { return JSON.parse(localStorage.getItem(k)) ?? d } catch { return d } }, set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)) } catch { } } };
const msg = e => e?.message || String(e || 'erro');
const iso = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (n, d = new Date()) => { const x = new Date(d); x.setDate(x.getDate() + n); return x };
const fmt = n => new Intl.NumberFormat('pt-BR').format(n);
let tm; const toast = t => {
  const el = $('toast'); el.textContent = t; el.classList.remove('out'); el.hidden = false; el.style.animation = 'none'; el.offsetWidth; el.style.animation = '';
  clearTimeout(tm); tm = setTimeout(() => { el.classList.add('out'); tm = setTimeout(() => el.hidden = true, 220) }, 3800);
};
// animações: repete uma classe de animação num elemento
const bump = (el, c = 'pop') => { if (!el) return; el.classList.remove(c); el.offsetWidth; el.classList.add(c); el.addEventListener('animationend', () => el.classList.remove(c), { once: true }) };
const sure = b => { if (b.dataset.ok) return true; b.dataset.ok = 1; const t = b.textContent; b.textContent = 'Apagar mesmo?'; setTimeout(() => { delete b.dataset.ok; b.textContent = t }, 3000); return false };
const opts = (list, sel) => list.map(v => `<option${v === sel ? ' selected' : ''}>${esc(v)}</option>`).join('');
const mulberry = a => () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296 };
const hash = s => [...s].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 16777619), 2166136261);

// ---------- estado ----------
const D = { pieces: [], looks: [], wears: [], plans: [] };
let ready = false, cur = ls.get('of-sel', {}), hist = [], fut = [], locks = {}, dir = {}, row = 0, editing = null, view = 'montar';
const F = { clim: 'Qualquer', occ: '' };
const RF = { q: '', cat: '', col: '', clim: '', occ: '', fav: false };
let LF = { occ: '', fav: false };
const find = id => D.pieces.find(p => p.id === id);
const eligible = p => (F.clim === 'Qualquer' || p.clim === 'Qualquer' || p.clim === F.clim) && (!F.occ || !p.occasions?.length || p.occasions.includes(F.occ));
const list = r => D.pieces.filter(p => part(p) === r);
const rowList = r => list(r).filter(p => eligible(p) || p.id === cur[r]);
const accs = () => D.pieces.filter(p => p.kind === 'acess');
function uses() { const m = new Map(); for (const w of D.wears) for (const id of Object.values(w.items || {})) m.set(id, (m.get(id) || 0) + 1); return m }
function recentIds(days) { const lim = iso(addDays(-days)), s = new Set(); for (const w of D.wears) if (w.day >= lim) for (const id of Object.values(w.items || {})) s.add(id); return s }

function now() {
  const o = {};
  for (const [r] of ROWS) { const c = find(cur[r]); o[r] = c && part(c) === r ? c : (cur[r] === null ? null : rowList(r)[0] || null) }
  if (isDress(o.cima)) o.baixo = null;
  const a = find(cur.acess); o.acess = a?.kind === 'acess' ? a : null;
  return o;
}
const itemsOf = o => Object.fromEntries(Object.entries(o).filter(x => x[1]).map(([k, p]) => [k, p.id]));
const currentItems = () => itemsOf(now());
const look2o = items => ({ cima: find(items?.cima), baixo: find(items?.baixo), pes: find(items?.pes), acess: find(items?.acess) });
const scoreLabel = s => s >= .85 ? 'ótima' : s >= .65 ? 'boa' : s >= .45 ? 'ok' : 'ousada';
function setCur(n, dirs) { hist.push({ ...cur }); if (hist.length > 60) hist.shift(); fut = []; cur = n; dir = dirs || {}; renderMontar() }
function undo() { if (!hist.length) return; fut.push({ ...cur }); cur = hist.pop(); for (const [r] of ROWS) dir[r] = 'in-l'; renderMontar() }
function redo() { if (!fut.length) return; hist.push({ ...cur }); cur = fut.pop(); for (const [r] of ROWS) dir[r] = 'in-r'; renderMontar() }

// ---------- sugestões (regras de cor, clima, ocasião e uso recente) ----------
function suggest(rng = Math.random, keep = {}) {
  const pool = r => list(r).filter(eligible), tops = pool('cima'), bottoms = pool('baixo'), shoes = pool('pes'), as = accs().filter(eligible);
  const recent = recentIds(2), pick = a => a.length ? a[rng() * a.length | 0] : null;
  let best = null;
  for (let i = 0; i < 80; i++) {
    let c = 'cima' in keep ? keep.cima : pick(bottoms.length && rng() < .85 ? tops.filter(p => !isDress(p)) : tops) || pick(tops);
    const b = isDress(c) ? null : 'baixo' in keep ? keep.baixo : pick(bottoms);
    const s = 'pes' in keep ? keep.pes : pick(shoes);
    const a = 'acess' in keep ? keep.acess : as.length && rng() < .45 ? pick(as) : null;
    const set = [c, b, s, a].filter(Boolean); if (!set.length) return null;
    const h = harmony(set.map(p => p.color));
    const score = h - set.filter(p => recent.has(p.id)).length * .12 + set.filter(p => p.favorite).length * .03 + rng() * .12;
    if (!best || score > best.score) best = { o: { cima: c, baixo: b, pes: s, acess: a }, score, h };
  }
  return best;
}
function apply(res, label) {
  if (!res) return toast('Nenhuma peça combina com esses filtros.');
  const n = {}; for (const k of ['cima', 'baixo', 'pes', 'acess']) n[k] = res.o[k]?.id ?? null;
  const d = {}; for (const [r] of ROWS) if (n[r] !== now()[r]?.id) d[r] = 'in-s';
  setCur(n, d); toast(`${label} · combinação de cores ${scoreLabel(res.h)}`);
}
const kept = () => { const o = now(), k = {}; for (const r of ['cima', 'baixo', 'pes', 'acess']) if (locks[r]) k[r] = o[r]; return k };
const shuffle = () => (bump($('shuffle'), 'go'), apply(suggest(Math.random, kept()), 'Sorteado'));
function lookOfDay() {
  const plan = D.plans.find(p => p.day === iso());
  if (plan) { setCur({ cima: null, baixo: null, pes: null, acess: null, ...plan.items }, { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); return toast('Look do dia: o que você planejou para hoje') }
  apply(suggest(mulberry(hash(iso())), kept()), 'Look do dia');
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
function renderMontar() {
  const o = now(), st = $('stage'), dress = isDress(o.cima); st.querySelectorAll('.row,.acc').forEach(e => e.remove());
  st.insertAdjacentHTML('beforeend', ROWS.map(([r, label]) => {
    const p = o[r], l = rowList(r), n = l.length, hide = r === 'baixo' && dress;
    const [act, empty] = !ready ? ['', 'Carregando…'] : n ? ['step" data-d="1', 'Escolher ' + label.toLowerCase()] : list(r).length ? ['clearf', 'Nenhuma peça para esse filtro · limpar filtros'] : ['addp', 'Adicionar ' + label.toLowerCase()];
    const off = n < (p ? 2 : 1) ? ' disabled' : '';
    return `<div class="row ${r}" data-r="${r}"${hide ? ' hidden' : ''}>` +
      `<button class="ar" data-a="step" data-r="${r}" data-d="-1" aria-label="${label}: anterior"${off}>${chev(0)}</button>` +
      `<div class="pic" data-r="${r}">${p ? `<div class="fit ${dir[r] || ''}">${pic(p)}</div>${lockBtn(r, label.toLowerCase())}<span class="tag" title="${esc(p.name)}"><span>${esc(p.name)}</span>${n > 1 ? `<em>${l.indexOf(p) + 1}/${n}</em>` : ''}</span>` : `<button class="ghost" data-a="${act}" data-r="${r}"${ready ? '' : ' disabled'}>${empty}</button>`}</div>` +
      `<button class="ar" data-a="step" data-r="${r}" data-d="1" aria-label="${label}: próxima"${off}>${chev(1)}</button></div>`;
  }).join(''));
  if (accs().length) st.insertAdjacentHTML('beforeend', `<div class="acc"><button class="slot${o.acess ? ' on' : ''}" data-a="acc" aria-label="Acessório: ${o.acess ? esc(o.acess.name) : 'nenhum'}. Toque para trocar">${o.acess ? pic(o.acess) : '+ acessório'}</button>${o.acess ? lockBtn('acess', 'acessório') : ''}</div>`);
  // as linhas dividem a altura disponível: com mais peças, cada uma encolhe em vez de vazar da tela
  st.style.gridTemplateRows = ROWS.filter(([r]) => !(r === 'baixo' && dress)).map(([r]) => `minmax(0,${(WEIGHT[r] || 24) + (r === 'cima' && dress ? WEIGHT.baixo : 0)}fr)`).join(' ');
  fitStage();
  dir = {}; ls.set('of-sel', cur);
  const any = D.pieces.length;
  for (const id of ['shuffle', 'daily', 'savebtn', 'wore', 'share']) $(id).disabled = !any;
  $('undo').disabled = !hist.length; $('redo').disabled = !fut.length; $('add').disabled = !ready;
  $('editing').hidden = !editing;
  if (editing) $('editing').innerHTML = `<span>Editando “${esc(editing.name)}”</span><span class="acts"><button class="solid" data-a="updlook">Atualizar look</button><button data-a="endedit">Sair da edição</button></span>`;
}
function step(r, d) {
  const l = rowList(r), i = l.indexOf(now()[r]); if (!l.length || (i >= 0 && l.length < 2)) return;
  const n = i < 0 ? l[0] : l[(i + d + l.length) % l.length];
  setCur({ ...cur, [r]: n.id }, { [r]: d > 0 ? 'in-r' : 'in-l' }); $('stage').querySelector(`.ar[data-r="${r}"][data-d="${d}"]`)?.focus();
}
// o palco ocupa a altura que sobra entre o topo e os botões, para o look inteiro caber na tela sem rolar
function fitStage() {
  const st = $('stage'), dock = document.querySelector('#v-montar .dock'); if (view !== 'montar' || !st.offsetParent) return;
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

const miniOf = items => { const o = look2o(items); return `<div class="mini">${ROWS.map(([r]) => o[r] ? `<div>${pic(o[r])}</div>` : '<div></div>').join('')}${o.acess ? `<div class="ma">${pic(o.acess)}</div>` : ''}</div>` };

function renderRoupas() {
  const u = uses(), q = RF.q.trim().toLowerCase();
  const ps = D.pieces.filter(p => (!q || p.name.toLowerCase().includes(q)) && (!RF.cat || catOf(p) === RF.cat) && (!RF.col || colorName(p.color) === RF.col) && (!RF.clim || p.clim === RF.clim) && (!RF.occ || p.occasions?.includes(RF.occ)) && (!RF.fav || p.favorite));
  $('rcount').textContent = D.pieces.length ? `${D.pieces.length} peças${ps.length !== D.pieces.length ? ` · ${ps.length} no filtro` : ''}` : '';
  const card = p => { const n = u.get(p.id) || 0; return `<div class="card"><button class="fav" data-a="pfav" data-id="${p.id}" aria-pressed="${p.favorite}" aria-label="${p.favorite ? 'Tirar dos favoritos' : 'Favoritar'} ${esc(p.name)}">★</button>` +
    `<button class="th" data-a="wear" data-id="${p.id}" aria-label="Vestir ${esc(p.name)}">${pic(p)}</button>` +
    `<div class="meta"><b>${esc(p.name)}</b><span>${dot(p.color)}${esc(colorName(p.color) || '—')} · ${esc(catOf(p))}${n ? ` · ${n}×` : ''}</span></div>` +
    `<div class="row2"><button data-a="match" data-id="${p.id}">Combinar</button><button data-a="edit" data-id="${p.id}">Editar</button></div></div>` };
  $('rgrid').innerHTML = !D.pieces.length ? '<p class="empty">Nenhuma peça ainda. Toque em “+ Peça” e fotografe suas roupas em qualquer lugar: a IA recorta o fundo.</p>' :
    !ps.length ? '<p class="empty">Nenhuma peça com esses filtros.</p>' :
    // uma grade só, na ordem das categorias: assim as linhas enchem a largura mesmo com poucas peças por grupo
    `<div class="grid">${Object.keys(GROUP).flatMap(k => ps.filter(p => p.kind === k)).map(card).join('')}</div>`;
}

function renderLooks() {
  const lu = new Map(); for (const w of D.wears) if (w.look_id) lu.set(w.look_id, (lu.get(w.look_id) || 0) + 1);
  $('locc').innerHTML = ['', ...OCC].map(o => `<button data-a="locc" data-o="${o}" aria-pressed="${LF.occ === o}">${o || 'Todos'}</button>`).join('');
  $('lfav').setAttribute('aria-pressed', LF.fav);
  const ls2 = D.looks.filter(l => (!LF.occ || l.occasion === LF.occ) && (!LF.fav || l.favorite)).sort((a, b) => b.favorite - a.favorite);
  $('lcount').textContent = D.looks.length ? `${D.looks.length} looks` : '';
  $('lgrid').innerHTML = !D.looks.length ? '<p class="empty">Nenhum look salvo. Monte um e toque em “Salvar look”.</p>' : !ls2.length ? '<p class="empty">Nenhum look com esse filtro.</p>' :
    ls2.map(l => `<div class="lk"><button class="fav" data-a="lfav" data-id="${l.id}" aria-pressed="${l.favorite}" aria-label="${l.favorite ? 'Tirar dos favoritos' : 'Favoritar'} ${esc(l.name)}">★</button>${miniOf(l.items)}` +
      `<div class="info"><h3>${esc(l.name)}</h3><p><span>${esc(l.occasion)}</span><span>${lu.get(l.id) ? `usado ${lu.get(l.id)}×` : 'ainda não usado'}</span></p>` +
      `<div class="acts"><button class="solid" data-a="load" data-id="${l.id}">Vestir</button><button data-a="editlook" data-id="${l.id}">Editar</button><button data-a="sharelook" data-id="${l.id}">Compartilhar</button><button data-a="dellook" data-id="${l.id}" class="danger">Apagar</button></div></div></div>`).join('');
}

function renderSemana() {
  const wd = new Intl.DateTimeFormat('pt-BR', { weekday: 'short' }), dm = new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: '2-digit' });
  $('week').innerHTML = Array.from({ length: 7 }, (_, i) => {
    const d = addDays(i), day = iso(d), plan = D.plans.find(p => p.day === day), lk = plan?.look_id && D.looks.find(l => l.id === plan.look_id);
    return `<div class="day${i ? '' : ' today'}"><h3>${i ? wd.format(d).replace('.', '') : 'Hoje'}<small>${dm.format(d)}</small></h3>` +
      (plan ? miniOf(plan.items) : '<div class="none">Sem plano</div>') + (lk ? `<p class="mute" style="font-size:12px">${esc(lk.name)}</p>` : '') +
      `<div class="acts"><button data-a="plancur" data-day="${day}">Usar look atual</button><button data-a="planpick" data-day="${day}"${D.looks.length ? '' : ' disabled'}>Escolher look salvo</button>` +
      (plan ? `<button class="solid" data-a="planwear" data-day="${day}">Vestir</button><button class="quiet" data-a="planclear" data-day="${day}">Limpar</button>` : '') + '</div></div>';
  }).join('');
}

function renderStats() {
  const u = uses(), P = D.pieces, n = k => P.filter(p => p.kind === k).length;
  const tops = n('cima'), dress = n('unica'), bot = n('baixo'), sh = n('pes');
  const combos = (tops * bot + dress) * Math.max(sh, 1) * (tops * bot + dress ? 1 : 0);
  const days = new Set(D.wears.map(w => w.day)).size;
  const bars = (rows, color) => { const mx = Math.max(1, ...rows.map(r => r[1])); return rows.map(([k, v, h]) => `<div class="barrow"><span>${h ? dot(h) : ''}${esc(k)}</span><i style="width:${v / mx * 100}%;${color && HEX.test(h || '') ? `background:${h}` : ''}"></i><em>${v}</em></div>`).join('') };
  const byColor = {}; for (const p of P) { const c = colorName(p.color) || 'Sem cor'; byColor[c] = (byColor[c] || 0) + 1 }
  const byCat = {}; for (const p of P) byCat[catOf(p)] = (byCat[catOf(p)] || 0) + 1;
  const top = P.filter(p => u.get(p.id)).sort((a, b) => u.get(b.id) - u.get(a.id)).slice(0, 6), never = P.filter(p => !u.get(p.id));
  const byOcc = {}; for (const l of D.looks) byOcc[l.occasion] = (byOcc[l.occasion] || 0) + 1;
  renderAvatar();
  $('kpis').innerHTML = `<div class="kpis"><div class="kpi"><b>${P.length}</b><span>peças</span></div><div class="kpi"><b>${fmt(combos)}</b><span>combinações possíveis</span></div><div class="kpi"><b>${D.looks.length}</b><span>looks salvos</span></div><div class="kpi"><b>${days}</b><span>dias com look registrado</span></div></div>`;
  $('stats').innerHTML = !P.length ? '<p class="empty">Adicione peças para ver os números do seu guarda-roupa.</p>' :
    `<div class="panels"><div class="panel"><h3>Cores predominantes</h3>${bars(Object.entries(byColor).sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, v, colorHex(k)]), true)}</div>` +
    `<div class="panel"><h3>Por categoria</h3>${bars(Object.entries(byCat).sort((a, b) => b[1] - a[1]))}</div>` +
    `<div class="panel"><h3>Mais usadas</h3>${top.length ? top.map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}</span><em class="mute">${u.get(p.id)}×</em></div>`).join('') : '<p class="mute">Toque em “Usei hoje” no montador para registrar o que você vestiu.</p>'}</div>` +
    `<div class="panel"><h3>Nunca usadas · ${never.length}</h3>${never.slice(0, 6).map(p => `<div class="used">${pic(p)}<span>${esc(p.name)}</span><button class="quiet" data-a="match" data-id="${p.id}">Combinar</button></div>`).join('') || '<p class="mute">Todas as peças já foram usadas.</p>'}</div>` +
    (D.looks.length ? `<div class="panel"><h3>Looks por ocasião</h3>${bars(Object.entries(byOcc).sort((a, b) => b[1] - a[1]))}</div>` : '') + '</div>';
}

// ---------- ações ----------
// guarda a última cópia neste aparelho (para abrir sem internet), sem travar a tela
let pt; const persist = () => { if (DEMO || offline || !me?.id) return; clearTimeout(pt); pt = setTimeout(() => snap.set(me.id, D), 800) };
const offlineMsg = 'Sem internet: dá para ver tudo, mas mudanças só quando a conexão voltar.';
async function save(t, row, id) {
  if (offline) { toast(offlineMsg); return null }
  try { const r = id ? await api.update(t, id, row) : await api.insert(t, row); D[t] = [r, ...D[t].filter(x => x.id !== r.id)]; renderView(); persist(); return r }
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
let pickDay = null;
const A = {
  step(b) { step(b.dataset.r, +b.dataset.d) },
  addp(b) { openP(null, b.dataset.r) },
  clearf() { setFilter('clim', 'Qualquer'); setFilter('occ', '') },
  lock(b) { const r = b.dataset.r; locks[r] = !locks[r]; renderMontar(); bump($('stage').querySelector(`.lock[data-r="${r}"]`)); toast(locks[r] ? 'Peça travada: o sorteio não troca ela' : 'Peça destravada') },
  acc() { const l = [null, ...accs().filter(p => eligible(p) || p.id === cur.acess)], i = l.findIndex(p => (p?.id ?? null) === (cur.acess ?? null)); setCur({ ...cur, acess: l[(i + 1) % l.length]?.id ?? null }) },
  edit(b) { openP(find(b.dataset.id)) },
  wear(b) { const p = find(b.dataset.id); if (p.kind === 'acess') setCur({ ...cur, acess: p.id }); else { const n = { ...cur, [part(p)]: p.id }; if (part(p) === 'baixo' && isDress(now().cima)) n.cima = null; setCur(n, { [part(p)]: 'in-r' }) } go('montar'); toast(p.name + ' no look') },
  match(b) { matchWith(find(b.dataset.id)) },
  async pfav(b) { const p = find(b.dataset.id); if (await save('pieces', { favorite: !p.favorite }, p.id)) bump(document.querySelector(`[data-a=pfav][data-id="${p.id}"]`)) },
  async lfav(b) { const l = D.looks.find(x => x.id === b.dataset.id); if (await save('looks', { favorite: !l.favorite }, l.id)) bump(document.querySelector(`[data-a=lfav][data-id="${l.id}"]`)) },
  locc(b) { LF.occ = b.dataset.o; renderLooks() },
  load(b) { const l = D.looks.find(x => x.id === b.dataset.id); editing = null; setCur({ cima: null, baixo: null, pes: null, acess: null, ...l.items }, { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); go('montar') },
  editlook(b) { A.load(b); editing = D.looks.find(x => x.id === b.dataset.id); renderMontar(); toast('Troque as peças e toque em “Atualizar look”') },
  async updlook() { if (!editing) return; const r = await save('looks', { items: currentItems() }, editing.id); if (r) { toast('Look atualizado: ' + r.name); editing = null; renderMontar() } },
  endedit() { editing = null; renderMontar() },
  sharelook(b) { shareImage(D.looks.find(x => x.id === b.dataset.id).items, b) },
  async dellook(b) { if (sure(b)) await del('looks', b.dataset.id) },
  plancur(b) { setPlan(b.dataset.day, currentItems()) },
  planpick(b) {
    pickDay = b.dataset.day;
    $('picklist').innerHTML = D.looks.map(l => `<button data-a="pickone" data-id="${l.id}">${miniOf(l.items)}<span>${esc(l.name)}</span></button>`).join('');
    $('pickd').showModal();
  },
  async pickone(b) { const l = D.looks.find(x => x.id === b.dataset.id); $('pickd').close(); await setPlan(pickDay, l.items, l.id) },
  planwear(b) { const p = D.plans.find(x => x.day === b.dataset.day); setCur({ cima: null, baixo: null, pes: null, acess: null, ...p.items }, { cima: 'in-r', baixo: 'in-r', pes: 'in-r' }); go('montar') },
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
$('lfav').onclick = () => { LF.fav = !LF.fav; renderLooks() };

// salvar look, usei hoje, compartilhar
$('savebtn').onclick = () => { $('lookname').value = editing?.name || ''; $('lookocc').value = F.occ || editing?.occasion || 'Casual'; $('lookfav').checked = !!editing?.favorite; $('sd').showModal(); $('lookname').focus() };
$('lookocc').innerHTML = opts(OCC); $('scancel').onclick = () => $('sd').close();
$('sf').onsubmit = async e => {
  e.preventDefault(); const b = $('lsave'); b.disabled = true;
  const r = await save('looks', { name: $('lookname').value.trim() || 'Look ' + (D.looks.length + 1), occasion: $('lookocc').value, favorite: $('lookfav').checked, items: currentItems() });
  b.disabled = false; if (r) { $('sd').close(); editing = null; renderMontar(); bump($('stage'), 'saved'); toast('Look salvo: ' + r.name) }
};
$('wore').onclick = async () => {
  const items = currentItems(), same = l => ['cima', 'baixo', 'pes', 'acess'].every(k => (l.items?.[k] ?? null) === (items[k] ?? null));
  const look = editing || D.looks.find(same);
  if (await save('wears', { day: iso(), items, look_id: look?.id || null })) { bump($('stage'), 'saved'); toast('Registrado: você usou esse look hoje') }
};
$('share').onclick = () => shareImage(currentItems(), $('share'));
const loadImg = s => new Promise((ok, no) => { const i = new Image; i.onload = () => ok(i); i.onerror = no; i.src = s });
async function shareImage(items, btn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = 'Gerando…';
  try {
    const W = 1080, H = 1920, c = document.createElement('canvas'); c.width = W; c.height = H; const x = c.getContext('2d'); x.fillStyle = '#0a0a0a'; x.fillRect(0, 0, W, H);
    const o = look2o(items), box = { cima: [140, 200, 800, 608], baixo: [140, 790, 800, 760], pes: [140, 1580, 800, 250], acess: [830, 860, 210, 230] };
    if (isDress(o.cima)) { box.cima = [140, 200, 800, 1340]; o.baixo = null }
    const g = x.createRadialGradient(W / 2, 1800, 10, W / 2, 1800, 420); g.addColorStop(0, '#ffffffb0'); g.addColorStop(.45, '#ffffff40'); g.addColorStop(1, '#ffffff00');
    x.save(); x.translate(0, 1800); x.scale(1, .28); x.translate(0, -1800); x.fillStyle = g; x.fillRect(0, 1300, W, 1000); x.restore();
    for (const r of ['cima', 'baixo', 'pes', 'acess']) { const p = o[r]; if (!p || !IMG.test(p.img)) continue; const im = await loadImg(p.img); const [bx, by, bw, bh] = box[r], k = Math.min(bw / im.naturalWidth, bh / im.naturalHeight), w = im.naturalWidth * k, h = im.naturalHeight * k; x.drawImage(im, bx + (bw - w) / 2, by + (bh - h) / 2, w, h) }
    const bl = await new Promise(r => c.toBlob(r, 'image/png')), f = new File([bl], 'outfit.png', { type: 'image/png' });
    if (navigator.canShare?.({ files: [f] }) && matchMedia('(pointer:coarse)').matches) await navigator.share({ files: [f] }).catch(() => { });
    else { const a = document.createElement('a'); a.href = URL.createObjectURL(bl); a.download = 'outfit.png'; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast('Imagem baixada (1080×1920)') }
  } catch { toast('Não consegui gerar a imagem.') }
  btn.disabled = false; btn.textContent = label;
}

// ---------- cadastro de peças com recorte e cor ----------
let ed = null, files = [], bmp = null, blob = null, url = '', mode = 'ia', busy = '', gen = 0, detected = null;
$('pcat').innerHTML = Object.keys(CATS).map(k => `<optgroup label="${GROUP[k]}">${opts(CATS[k])}</optgroup>`).join('');
$('pcol').innerHTML = '<option value="">Automática</option>' + opts(COLORS.map(c => c[0]));
$('pocc').innerHTML = OCC.map(o => `<button type="button" data-o="${o}" aria-pressed="false">${o}</button>`).join('');
$('pocc').onclick = e => { const b = e.target.closest('[data-o]'); if (b) b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true') };
const swatch = () => { const h = $('pcol').value ? colorHex($('pcol').value) : detected || ed?.color; $('pswatch').style.background = HEX.test(h || '') ? h : 'transparent'; $('pcol').options[0].textContent = 'Automática' + (detected || ed?.color ? ` (${colorName(detected || ed?.color)})` : '') };
$('pcol').onchange = swatch;
const preview = () => {
  $('prev').innerHTML = (blob ? `<img src="${url}" alt="Prévia da peça recortada">` : ed ? pic(ed) : '<p class="mute">Tire uma foto da peça em qualquer lugar.<br>A IA tira o fundo e acha a cor.</p>') + (busy ? `<div class="busy"><div class="spin">${hanger}</div>${esc(busy)}</div>` : '');
  $('bgrow').hidden = !bmp; $('tolrow').hidden = mode !== 'liso';
  document.querySelectorAll('#cutmode [data-m]').forEach(b => b.setAttribute('aria-pressed', b.dataset.m === mode));
  $('many').hidden = files.length < 2; $('many').textContent = `${files.length} fotos: cada uma vira uma peça com a mesma categoria e o recorte escolhido. A cor é detectada em cada uma.`;
  $('psave').disabled = !!busy;
};
const status = t => { busy = t; preview() };
const hanger = '<svg viewBox="-190 -290 380 540" aria-hidden="true"><g class="sw"><use href="#lg-str"/><use href="#lg-tag"/></g></svg>';
function openP(p, r) {
  ed = p || null; files = []; bmp = blob = null; detected = null; $('photo').value = $('cam').value = ''; $('dt').textContent = p ? 'Editar peça' : 'Nova peça';
  $('pname').value = p?.name || ''; $('pcat').value = p ? catOf(p) : CATS[r || 'cima'][0]; $('pclim').value = p?.clim || 'Qualquer'; $('pfav').checked = !!p?.favorite;
  $('pcol').value = ''; document.querySelectorAll('#pocc [data-o]').forEach(b => b.setAttribute('aria-pressed', !!p?.occasions?.includes(b.dataset.o)));
  $('pdel').hidden = !p; busy = ''; preview(); swatch();
  if (!$('dlg').open) $('dlg').showModal();
}
$('add').onclick = () => openP(); $('pcancel').onclick = () => $('dlg').close();
async function refresh() {
  if (!bmp) return; const g = ++gen;
  try { const b = await cut(bmp, mode, +$('tol').value, status); if (g !== gen) return; blob = b; URL.revokeObjectURL(url); url = URL.createObjectURL(blob); detected = await dominant(url).catch(() => null) }
  catch (e) { if (g === gen) { blob = null; toast('Recorte: ' + msg(e)) } }
  if (g === gen) { status(''); swatch() }
}
async function pick(e) {
  files = [...e.target.files]; if (!files.length) return;
  try { bmp = await createImageBitmap(files[0]); await refresh() }
  catch { files = []; bmp = null; e.target.value = ''; toast('Não consegui abrir essa imagem. Tente JPG, PNG ou WEBP.') }
}
$('photo').onchange = pick; $('cam').onchange = pick;
document.querySelectorAll('#cutmode [data-m]').forEach(b => b.onclick = () => { mode = b.dataset.m; refresh() });
$('tol').onchange = refresh;
const dataUrl = bl => new Promise((r, j) => { const f = new FileReader; f.onload = () => r(f.result); f.onerror = j; f.readAsDataURL(bl) });
$('pf').onsubmit = async e => {
  e.preventDefault(); const b = $('psave'); if (busy) return; b.disabled = true;
  const category = $('pcat').value, kind = kindOf(category), base = $('pname').value.trim() || category, clim = $('pclim').value, favorite = $('pfav').checked;
  const occasions = [...document.querySelectorAll('#pocc [aria-pressed=true]')].map(x => x.dataset.o), chosen = $('pcol').value ? colorHex($('pcol').value) : null;
  try {
    if (files.length > 1) {
      let n = 0;
      for (const f of files) {
        b.textContent = `Salvando ${++n} de ${files.length}…`;
        const img = await dataUrl(await cut(await createImageBitmap(f), mode, +$('tol').value, status)), color = chosen || await dominant(img).catch(() => null);
        if (!await save('pieces', { name: base + ' ' + n, kind, category, clim, favorite, occasions, color, img })) break;
      }
      status(''); $('dlg').close(); toast(files.length + ' peças adicionadas');
    } else {
      if (!blob && !ed) { toast('Escolha ou tire uma foto da peça.'); b.disabled = false; return }
      const row = { name: base, kind, category, clim, favorite, occasions, color: chosen || detected || ed?.color || null };
      if (blob) row.img = await dataUrl(blob);
      const o = await save('pieces', row, ed?.id);
      if (o) { if (!ed) setCur(o.kind === 'acess' ? { ...cur, acess: o.id } : { ...cur, [part(o)]: o.id }); $('dlg').close(); toast('Peça salva: ' + o.name) }
    }
  } catch (x) { status(''); toast('A foto não foi salva: ' + msg(x)) }
  b.disabled = false; b.textContent = 'Salvar';
};
$('pdel').onclick = async e => { if (!sure(e.target)) return; if (await del('pieces', ed.id)) $('dlg').close() };
$('pickclose').onclick = () => $('pickd').close();

// ---------- carregar ----------
async function loadAll() {
  ready = false; renderView();
  try {
    const r = await Promise.all(['pieces', 'looks', 'wears', 'plans'].map(t => api.list(t)));
    [D.pieces, D.looks, D.wears, D.plans] = r; ready = true; setOffline(false); persist();
  } catch (e) {
    const s = !DEMO && me?.id ? await snap.get(me.id) : null;
    if (s?.data) { Object.assign(D, s.data); ready = true; setOffline(true, s.at) }
    else toast('Erro ao abrir: ' + msg(e));
  }
  renderView(); if (!offline) fillColors();
}
function setOffline(on, at) {
  offline = on; let b = $('offline');
  if (!on) return b?.remove();
  if (!b) { document.querySelector('main').insertAdjacentHTML('afterbegin', '<p id="offline" role="status"></p>'); b = $('offline') }
  b.textContent = `Sem internet · cópia salva neste aparelho em ${new Date(at).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}. Mudanças voltam quando a conexão voltar.`;
}
// conexão voltou: recarrega do banco
addEventListener('online', () => { if (offline && me) enter() });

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
  const first = $('afirst').value.trim(), last = $('alast').value.trim(), user = $('auser').value.trim().replace(/^@/, '');
  if (signUp && !first) return err('Digite seu nome.');
  if (signUp && !/^[a-z0-9._]{3,30}$/i.test(user)) return err('Nome de usuário: 3 a 30 letras, números, ponto ou _.');
  if (!/^\S+@\S+\.\S+$/.test(email)) return err('Digite um e-mail válido.');
  if (password.length < 8) return err('A senha precisa ter pelo menos 8 caracteres.');
  if (signUp && password !== $('apass2').value) return err('As senhas não são iguais.');
  b.disabled = true; err('');
  try {
    // nome de usuário ainda não é salvo no banco: só o nome completo vai para a conta
    const r = signUp ? await client.auth.signUp.email({ email, password, name: [first, last].filter(Boolean).join(' ') }) : await client.auth.signIn.email({ email, password });
    if (r?.error) throw r.error;
    $('apass').value = $('apass2').value = ''; await enter();
  } catch (x) {
    const c = x?.code || '';
    err(/invalid_(credentials|email_or_password)/i.test(c) ? 'E-mail ou senha errados.' : /exist/i.test(c + msg(x)) ? 'Já existe uma conta com esse e-mail. Toque em “Já tenho conta”.' : 'Não deu certo: ' + msg(x));
  }
  b.disabled = false;
};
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
  // apaga a cópia offline e a última conta deste aparelho
  await snap.clear(); try { localStorage.removeItem('of-last-user') } catch { } setOffline(false);
  for (const k in D) D[k] = []; cur = {}; hist = []; fut = []; locks = {}; editing = null; ls.set('of-sel', {}); me = null; $('auth').hidden = false; renderView();
};
$('logout').onclick = logout; $('logout2').onclick = logout;
async function enter() {
  $('auth').hidden = true;
  if (DEMO) me = { id: 'demo', name: 'Demonstração' };
  else try { const { data } = await client.auth.getSession(); me = data?.user || null } catch { me = null }
  await loadAll();
}

// ---------- foto de perfil ----------
// Guardada só neste aparelho (localStorage), por conta. Ainda não vai para o banco.
let me = null;
const avKey = () => 'of-avatar:' + (me?.id || 'anon');
const avatarSvg = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="4.2"/><path d="M3.8 21.5c0-4.6 3.7-7.6 8.2-7.6s8.2 3 8.2 7.6z"/></svg>';
function renderAvatar() {
  const src = ls.get(avKey(), null);
  $('avatar').innerHTML = typeof src === 'string' && IMG.test(src) ? `<img src="${src}" alt="Sua foto de perfil">` : avatarSvg;
  const name = me?.name || me?.email?.split('@')[0] || 'Você';
  $('pname2').textContent = name; $('pmail').textContent = me?.email || ''; $('pmail').hidden = !me?.email;
}
const onAvatar = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f) return;
  try {
    const b = await createImageBitmap(f), n = 320, k = Math.min(b.width, b.height), c = document.createElement('canvas'); c.width = c.height = n;
    c.getContext('2d').drawImage(b, (b.width - k) / 2, (b.height - k) / 2, k, k, 0, 0, n, n);
    ls.set(avKey(), c.toDataURL('image/jpeg', .85)); renderAvatar(); toast('Foto de perfil atualizada');
  } catch { toast('Não consegui abrir essa imagem. Tente JPG, PNG ou WEBP.') }
};
$('avfile').onchange = onAvatar; document.querySelector('[data-av]').onchange = onAvatar;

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
  if (DEMO) { $('auth').hidden = true; me = { id: 'demo', name: 'Demonstração' }; await (await import('./demo.js')).seed(api); await loadAll(); return splashOff() }
  try { const { data } = await client.auth.getSession(); if (data?.session) { $('auth').hidden = true; await Promise.race([enter(), new Promise(r => setTimeout(r, 3500))]); return splashOff() } } catch { }
  await splashOff(); $('auth').hidden = false; $('aemail').focus();
})();
