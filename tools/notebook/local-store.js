// 讓「華語教學筆記本」離開 claude.ai 也能用。
// 文字資料存在 localStorage，上傳的檔案存在 IndexedDB，都只留在這台裝置的瀏覽器裡。
// 筆記本原本呼叫 claude.use('db'｜'user'｜'downloads'｜'assets')，這裡提供同樣的介面。
(() => {
  'use strict';
  const PREFIX = 'hynb:';
  const listeners = new Map(); // 集合路徑 → Set<callback>
  const fileURLs = new Map();  // 檔案 id → blob: 網址
  const err = code => Object.assign(new Error(code), { code });
  const newId = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 10);

  /* ---------- 文字資料 ---------- */
  const read = path => {
    const raw = localStorage.getItem(PREFIX + path);
    return raw ? JSON.parse(raw) : {};
  };
  const snapshot = (path, keep = () => true) => ({
    docs: Object.entries(read(path)).filter(([, d]) => keep(d)).map(([id, d]) => ({ id, data: () => d }))
  });
  const notify = path => (listeners.get(path) || []).forEach(fn => queueMicrotask(fn));
  const write = (path, rows) => {
    try {
      if (Object.keys(rows).length) localStorage.setItem(PREFIX + path, JSON.stringify(rows));
      else localStorage.removeItem(PREFIX + path);
    } catch (e) { throw err('quota_exceeded'); }
    notify(path);
  };
  // 同時開兩個分頁時，另一頁改了資料這一頁也跟著更新
  addEventListener('storage', e => { if (e.key && e.key.startsWith(PREFIX)) notify(e.key.slice(PREFIX.length)); });

  const docRef = (path, id) => ({
    id,
    collection: name => colRef(`${path}/${id}/${name}`),
    async set(data) { const rows = read(path); rows[id] = data; write(path, rows); },
    async update(data) {
      const rows = read(path);
      if (!rows[id]) throw err('not_found');
      rows[id] = Object.assign({}, rows[id], data);
      write(path, rows);
    },
    async delete() { const rows = read(path); delete rows[id]; write(path, rows); }
  });
  const colRef = path => ({
    doc: (id = newId()) => docRef(path, id),
    async get() { return snapshot(path); },
    where(field, op, value) {
      if (op !== '==') throw err('invalid_argument');
      return { get: async () => snapshot(path, d => d[field] === value) };
    },
    onSnapshot(next, fail) {
      const fn = () => {
        if (!listeners.get(path).has(fn)) return;
        try { next(snapshot(path)); } catch (e) { if (fail) fail(e); }
      };
      if (!listeners.has(path)) listeners.set(path, new Set());
      listeners.get(path).add(fn);
      queueMicrotask(fn);
      return () => listeners.get(path).delete(fn);
    }
  });

  function openDb() {
    try { localStorage.setItem(PREFIX + 'test', '1'); localStorage.removeItem(PREFIX + 'test'); }
    catch (e) { return null; } // 瀏覽器不允許儲存（例如某些無痕模式）
    if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
    return { doc: () => ({ collection: colRef }) };
  }

  /* ---------- 上傳的檔案 ---------- */
  async function openAssets() {
    const idb = await new Promise((ok, no) => {
      const r = indexedDB.open('hynb-files', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('files');
      r.onsuccess = () => ok(r.result);
      r.onerror = () => no(r.error);
    });
    const tx = (mode, run) => new Promise((ok, no) => {
      const t = idb.transaction('files', mode), q = run(t.objectStore('files'));
      t.oncomplete = () => ok(q.result);
      t.onerror = t.onabort = () => no(err('quota_or_state'));
    });
    const [ids, blobs] = [await tx('readonly', s => s.getAllKeys()), await tx('readonly', s => s.getAll())];
    ids.forEach((id, i) => fileURLs.set(id, URL.createObjectURL(blobs[i])));
    return {
      list: async () => ({}),
      async upload(file, { type }) {
        const id = newId(), blob = new Blob([await file.arrayBuffer()], { type });
        await tx('readwrite', s => s.put(blob, id));
        fileURLs.set(id, URL.createObjectURL(blob));
        return { id, contentType: type, sizeBytes: blob.size };
      },
      async delete(id) {
        await tx('readwrite', s => s.delete(id));
        URL.revokeObjectURL(fileURLs.get(id));
        fileURLs.delete(id);
      }
    };
  }

  const downloads = {
    async save({ filename, data }) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(data instanceof Blob ? data : new Blob([data]));
      a.download = filename;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    }
  };

  /* ---------- 匯入備份 ---------- */
  // 讀「備份全部資料（JSON）」匯出的檔案，claude.ai 版和這個版本的都可以。
  // 相同的學生會以備份為準，其他學生不受影響。備份不含上傳的檔案，所以找不到檔案的項目會略過。
  async function importBackup(file) {
    let b;
    try { b = JSON.parse(await file.text()); } catch (e) { throw err('bad_backup'); }
    if (!b || b.app !== 'huayu-teaching-notebook' || !Array.isArray(b.students)) throw err('bad_backup');
    const merge = (path, items) => {
      const rows = read(path);
      for (const { id, ...data } of items) rows[id] = data;
      write(path, rows);
    };
    let skipped = 0;
    for (const { id, entries = [] } of b.students) {
      const kept = entries.filter(e => e.type !== 'file' || fileURLs.has(e.assetId));
      skipped += entries.length - kept.length;
      merge(`students/${id}/entries`, kept);
    }
    merge('ledger', b.ledger || []);
    merge('students', b.students.map(({ entries, ...student }) => student));
    return { students: b.students.length, skipped };
  }

  window.notebookStore = {
    fileURL: id => fileURLs.get(id) || 'about:invalid',
    pickBackup(toast) {
      const input = Object.assign(document.createElement('input'), { type: 'file', accept: '.json,application/json' });
      input.onchange = async () => {
        if (!input.files.length) return;
        try {
          const r = await importBackup(input.files[0]);
          toast(`已匯入 ${r.students} 位學生${r.skipped ? `，另有 ${r.skipped} 個檔案不在備份裡，需要重新上傳` : ''}`);
        } catch (e) {
          toast(e.code === 'bad_backup' ? '這不是筆記本的備份檔。' : '匯入失敗，瀏覽器的儲存空間可能滿了。');
        }
      };
      input.click();
    },
    importBackup
  };
  window.claude = {
    use: async name => ({
      db: openDb,
      user: () => ({ id: async () => 'local' }),
      downloads: () => downloads,
      assets: () => openAssets().catch(() => null)
    })[name]()
  };
})();
