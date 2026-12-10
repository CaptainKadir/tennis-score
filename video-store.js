// IndexedDB store for match recordings. localStorage is far too small for video.
// meta:   {id, matchKey, historyId, mime, durationMs, size, entries, stars, trims, status, createdAt}
//         status 'recording' = chunks still being written (or the page died); undefined/'done' = finished blob.
//         Optional, all backward compatible (old metas have none of them):
//         cameraOnly:true + startedAt  a recording made in 'Camera only' mode (no match; startedAt = epoch ms when it began)
//         startedAt                    epoch ms the recording began (older recordings: createdAt is used instead)
//         angles:[{id,label,mime,size,durationMs,hasAudio,startMs,how,baseMs,nudgeMs,offsetMs}]  imported second angles
// blobs:  finished video, one Blob per recording id (kept apart so listing metadata never loads video).
//         A second angle's video is under `${recId}~${angleId}` (see angleKey).
// chunks: `${id}|${seq}` -> Blob, written every ~10 s while recording so a killed page loses almost nothing.
const DB = 'tennis-video-v1';
const pad = n => String(n).padStart(6, '0');

function open(idb = globalThis.indexedDB) {
  return new Promise((resolve, reject) => {
    const r = idb.open(DB, 2);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('blobs')) db.createObjectStore('blobs');
      if (!db.objectStoreNames.contains('chunks')) db.createObjectStore('chunks');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
const wrap = req => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });
const done = tx => new Promise((res, rej) => { tx.oncomplete = () => res(); tx.onerror = () => rej(tx.error); tx.onabort = () => rej(tx.error || new Error('aborted')); });
const range = id => IDBKeyRange.bound(`${id}|`, `${id}|￿`);

export const isDone = m => m.status !== 'recording';
export const angleKey = (recId, angleId) => `${recId}~${angleId}`;
// Every blobs-store key that belongs to a recording: the video and its angles.
export const blobKeysOf = m => [m.id, ...(m.angles ?? []).map(a => angleKey(m.id, a.id))];

export function createVideoStore(idb) {
  let dbp = null;
  const db = () => (dbp ??= open(idb).catch(e => { dbp = null; throw e; }));

  async function listMeta() {
    const d = await db();
    return wrap(d.transaction('meta').objectStore('meta').getAll());
  }
  async function removeWhere(pred) {
    const d = await db();
    const hit = (await listMeta()).filter(pred);
    if (!hit.length) return 0;
    const tx = d.transaction(['meta', 'blobs', 'chunks'], 'readwrite');
    for (const m of hit) { tx.objectStore('meta').delete(m.id); for (const k of blobKeysOf(m)) tx.objectStore('blobs').delete(k); tx.objectStore('chunks').delete(range(m.id)); }
    await done(tx);
    return hit.length;
  }
  const api = {
    listMeta,
    // A recording starts as a meta row with status 'recording'.
    async create(meta) {
      const d = await db();
      const tx = d.transaction('meta', 'readwrite'); tx.objectStore('meta').put(meta); await done(tx);
    },
    // One chunk plus the running totals, in a single transaction. Throws on quota failure.
    async appendChunk(id, seq, blob, fields) {
      const d = await db();
      const tx = d.transaction(['meta', 'chunks'], 'readwrite');
      tx.objectStore('chunks').put(blob, `${id}|${pad(seq)}`);
      const s = tx.objectStore('meta');
      const m = await wrap(s.get(id));
      if (m) s.put({ ...m, ...fields });
      await done(tx);
    },
    // Recording finished: store the whole video, mark it done and drop the chunk rows.
    async finalize(id, blob, fields) {
      const d = await db();
      const tx = d.transaction(['meta', 'blobs', 'chunks'], 'readwrite');
      tx.objectStore('blobs').put(blob, id);
      const s = tx.objectStore('meta');
      const m = await wrap(s.get(id));
      s.put({ ...(m ?? { id }), ...fields, status: 'done' });
      tx.objectStore('chunks').delete(range(id));
      await done(tx);
    },
    async getChunks(id) {
      const d = await db();
      return wrap(d.transaction('chunks').objectStore('chunks').getAll(range(id)));
    },
    // After a crash: rebuild the video from persisted chunks. Returns the meta, or null when nothing usable was saved.
    async recover(meta) {
      const chunks = await api.getChunks(meta.id);
      if (!chunks.length) { await api.remove(meta.id); return null; }
      const blob = new Blob(chunks, { type: meta.mime || chunks[0].type });
      await api.finalize(meta.id, blob, { size: blob.size, recovered: true });
      return { ...meta, size: blob.size, status: 'done' };
    },
    // Chunk rows left behind by a recording that is no longer open (e.g. a late write after finalize).
    async cleanChunks() {
      const d = await db();
      const open = new Set((await listMeta()).filter(m => !isDone(m)).map(m => m.id));
      const keys = await wrap(d.transaction('chunks').objectStore('chunks').getAllKeys());
      const stale = keys.filter(k => !open.has(String(k).split('|')[0]));
      if (!stale.length) return 0;
      const tx = d.transaction('chunks', 'readwrite'); for (const k of stale) tx.objectStore('chunks').delete(k);
      await done(tx); return stale.length;
    },
    async getBlob(id) { const d = await db(); return wrap(d.transaction('blobs').objectStore('blobs').get(id)); },
    async patch(id, fields) {
      const d = await db();
      const tx = d.transaction('meta', 'readwrite');
      const s = tx.objectStore('meta');
      const m = await wrap(s.get(id));
      if (m) s.put({ ...m, ...fields });
      await done(tx);
    },
    // Second angle: the video goes under its own blob key and its description into meta.angles (one transaction).
    // An angle with the same id is replaced. Rejects when storage is full.
    async addAngle(recId, angle, blob) {
      const d = await db();
      const tx = d.transaction(['meta', 'blobs'], 'readwrite');
      const s = tx.objectStore('meta'), m = await wrap(s.get(recId));
      if (!m) { tx.abort(); throw new Error('recording gone'); }
      tx.objectStore('blobs').put(blob, angleKey(recId, angle.id));
      s.put({ ...m, angles: [...(m.angles ?? []).filter(a => a.id !== angle.id), angle] });
      await done(tx);
    },
    async getAngleBlob(recId, angleId) { const d = await db(); return wrap(d.transaction('blobs').objectStore('blobs').get(angleKey(recId, angleId))); },
    async patchAngle(recId, angleId, fields) {
      const d = await db();
      const tx = d.transaction('meta', 'readwrite'), s = tx.objectStore('meta'), m = await wrap(s.get(recId));
      if (m) s.put({ ...m, angles: (m.angles ?? []).map(a => a.id === angleId ? { ...a, ...fields } : a) });
      await done(tx);
    },
    async removeAngle(recId, angleId) {
      const d = await db();
      const tx = d.transaction(['meta', 'blobs'], 'readwrite'), s = tx.objectStore('meta'), m = await wrap(s.get(recId));
      if (m) s.put({ ...m, angles: (m.angles ?? []).filter(a => a.id !== angleId) });
      tx.objectStore('blobs').delete(angleKey(recId, angleId));
      await done(tx);
    },
    async patchWhere(pred, fn) {
      for (const m of (await listMeta()).filter(pred)) await api.patch(m.id, fn(m));
    },
    remove: id => removeWhere(m => m.id === id),
    removeMany: ids => removeWhere(m => ids.includes(m.id)),
    removeByMatch: key => removeWhere(m => m.matchKey === key),
    removeByHistory: hid => removeWhere(m => m.historyId === hid),
    removeAll: () => removeWhere(() => true),
  };
  return api;
}
