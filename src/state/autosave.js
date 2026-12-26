// Keeps the project in this browser (IndexedDB). Two are held: `current`, which comes back when the
// page opens, and `previous`, the one before it. Whenever a different project is saved the current one
// moves to previous, so loading a model, starting over or working in a second tab never loses work.
const NAME = 'DreamWave_Studio';

const ids = new WeakMap();   // File -> its key in the database, so a large model is written only once
export const newId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
const idOf = (file) => { if (!ids.has(file)) ids.set(file, newId()); return ids.get(file); };
const got = (req) => new Promise((res, rej) => { req.onsuccess = () => res(req.result); req.onerror = () => rej(req.error); });

let opening = null;
function open() {
  return opening ||= new Promise((res, rej) => {
    const req = indexedDB.open(NAME, 1);
    req.onupgradeneeded = () => { req.result.createObjectStore('projects'); req.result.createObjectStore('files'); };
    req.onsuccess = () => {
      // Let go when asked, or when the browser closes it, and reopen on next use.
      req.result.onversionchange = () => { req.result.close(); opening = null; };
      req.result.onclose = () => { opening = null; };
      res(req.result);
    };
    req.onerror = () => rej(req.error);
    // Some browsers can leave the request hanging; the app must still start.
    setTimeout(() => rej(new Error('The browser’s storage did not answer')), 4000);
  }).catch(err => { opening = null; throw err; });
}

// Runs work(projects, files) in one transaction: either all of it is stored or none of it.
async function run(mode, work) {
  const tx = (await open()).transaction(['projects', 'files'], mode);
  const done = new Promise((res, rej) => { tx.oncomplete = res; tx.onabort = tx.onerror = () => rej(tx.error || new Error('The browser stopped the save')); });
  done.catch(() => {});
  let out;
  try { out = await work(tx.objectStore('projects'), tx.objectStore('files')); }
  catch (err) { try { tx.abort(); } catch {} throw tx.error || err; }
  await done;
  return out;
}

export async function load(slot) {
  return run('readonly', async (projects, files) => {
    const rec = await got(projects.get(slot));
    if (!rec) return null;
    const map = new Map();
    for (const [path, id] of Object.entries(rec.files)) {
      const blob = await got(files.get(id));
      if (!blob) continue;                    // resolve() reports it by name
      const f = new File([blob], path.split('/').pop(), { type: blob.type });
      ids.set(f, id); map.set(path, f);
    }
    return { id: rec.id, at: rec.at, manifest: rec.manifest, files: map };
  });
}

export const nameOf = (slot) => run('readonly', async (projects) => { const r = await got(projects.get(slot)); return r ? r.manifest.name : null; });

export async function save(id, at, { manifest, files }) {
  return run('readwrite', async (projects, store) => {
    const current = await got(projects.get('current'));
    if (current && current.id !== id) projects.put(current, 'previous');
    else {                                     // a reopened project is not also the one before itself
      const previous = await got(projects.get('previous'));
      if (previous && previous.id === id) projects.delete('previous');
    }
    const rec = { id, at, manifest, files: {} };
    for (const [path, file] of files) {
      const key = rec.files[path] = idOf(file);
      if (!(await got(store.getKey(key)))) store.put(new Blob([file], { type: file.type }), key);
    }
    projects.put(rec, 'current');
    await sweep(projects, store);
  });
}

// Sets the current project aside without putting another in its place.
export async function setAside() {
  return run('readwrite', async (projects, store) => {
    const current = await got(projects.get('current'));
    if (!current) return;
    projects.put(current, 'previous'); projects.delete('current');
    await sweep(projects, store);
  });
}

async function sweep(projects, store) {
  const used = new Set((await got(projects.getAll())).flatMap(r => Object.values(r.files)));
  for (const key of await got(store.getAllKeys())) if (!used.has(key)) store.delete(key);
}
