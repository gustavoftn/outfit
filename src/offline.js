// Última cópia do guarda-roupa neste aparelho (IndexedDB), por conta.
// Serve para abrir o app sem internet. É apagada ao sair da conta.
const open = () => new Promise((ok, no) => {
  const r = indexedDB.open('outfit', 1);
  r.onupgradeneeded = () => r.result.createObjectStore('snap');
  r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
});
async function run(mode, fn) {
  const db = await open();
  return new Promise((ok, no) => {
    const t = db.transaction('snap', mode), req = fn(t.objectStore('snap'));
    t.oncomplete = () => { db.close(); ok(req.result) };
    t.onerror = t.onabort = () => { db.close(); no(t.error) };
  });
}
export const snap = {
  get: id => run('readonly', s => s.get(id)).catch(() => null),
  set: (id, data) => run('readwrite', s => s.put({ at: Date.now(), data }, id)).catch(() => { }),
  clear: () => run('readwrite', s => s.clear()).catch(() => { }),
};
