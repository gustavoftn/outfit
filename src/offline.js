// Última cópia do guarda-roupa neste aparelho (IndexedDB), por conta.
// Serve para abrir o app sem internet. É apagada ao sair da conta.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('outfit', 2);
  r.onupgradeneeded = () => { for (const [s, o] of [['snap'], ['photos', { keyPath: 'id' }]]) if (!r.result.objectStoreNames.contains(s)) r.result.createObjectStore(s, o) };
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn, store = 'snap') {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction(store, mode), req = fn(t.objectStore(store));
    t.oncomplete = () => { db.close(); ok(req?.result) };
    t.onerror = t.onabort = () => { db.close(); no(t.error) };
  });
}
export const snap = {
  get: id => run('readonly', s => s.get(id)).catch(() => null),
  set: (id, data) => run('readwrite', s => s.put({ at: Date.now(), data }, id)).catch(() => { }),
  // fotos: { id, rev, img }, separadas para não regravar tudo a cada mudança
  photos: () => run('readonly', s => s.getAll(), 'photos').catch(() => []),
  putPhotos: list => run('readwrite', s => { for (const p of list) s.put(p) }, 'photos').catch(() => { }),
  prune: ids => run('readwrite', s => { const q = s.getAllKeys(), ok = new Set(ids); q.onsuccess = () => { for (const k of q.result) if (!ok.has(k)) s.delete(k) } }, 'photos').catch(() => { }),
  clear: async () => { for (const st of ['snap', 'photos']) await run('readwrite', s => s.clear(), st).catch(() => { }) },
};
