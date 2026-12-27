// 자켓 묶음(jackets/*.pack)을 받아 기기에 저장하고, 곡 ID로 이미지를 꺼냅니다.
const STORE = 'jackets-1';
let index; // { 묶음 이름: [버전, 크기] }
const packs = new Map();
const urls = new Map();

function loadIndex() {
  index ??= fetch('jackets/index.json').then((r) => {
    if (!r.ok) throw new Error('jackets/index.json');
    return r.json();
  });
  index.catch(() => { index = undefined; });
  return index;
}

function loadPack(key) {
  if (!packs.has(key)) {
    const job = (async () => {
      const info = (await loadIndex())[key];
      if (!info) return null;
      const url = `jackets/${key}.pack?v=${info[0]}`;
      const store = await caches.open(STORE);
      let res = await store.match(url);
      if (!res) {
        res = await fetch(url);
        if (!res.ok) throw new Error(url);
        await store.put(url, res.clone()).catch(() => {}); // 저장 공간이 모자라도 이번에는 보여 줍니다.
      }
      const blob = await res.blob();
      const size = new DataView(await blob.slice(0, 4).arrayBuffer()).getUint32(0, true);
      return { blob, base: 4 + size, head: JSON.parse(await blob.slice(4, 4 + size).text()) };
    })();
    job.catch(() => packs.delete(key)); // 다음에 다시 시도
    packs.set(key, job);
  }
  return packs.get(key);
}

// 자켓이 없거나 못 받으면 null
export async function jacketUrl(id) {
  if (urls.has(id)) return urls.get(id);
  try {
    const pack = await loadPack(id.slice(0, 3));
    const at = pack?.head[id];
    if (!at) return null;
    if (!urls.has(id)) urls.set(id, URL.createObjectURL(pack.blob.slice(pack.base + at[0], pack.base + at[0] + at[1], 'image/webp')));
    return urls.get(id);
  } catch { return null; }
}
export const readyUrl = (id) => urls.get(id);

// 없는 묶음만 미리 받습니다. 최신 곡이 든 묶음부터 받고, 바뀐 옛 묶음은 지웁니다.
export async function preload(onProgress) {
  const list = await loadIndex();
  const store = await caches.open(STORE);
  const want = new Map(Object.entries(list).map(([k, [v, size]]) => [new URL(`jackets/${k}.pack?v=${v}`, document.baseURI).href, { k, size }]));
  for (const req of await store.keys()) {
    if (want.has(req.url)) want.delete(req.url);
    else await store.delete(req);
  }
  const todo = [...want.values()].reverse();
  const total = todo.reduce((n, t) => n + t.size, 0);
  if (!total) return;
  navigator.storage?.persist?.().catch(() => {});
  let done = 0, failed = 0;
  onProgress(0, total);
  await Promise.all([0, 1, 2].map(async () => {
    for (let t; (t = todo.shift());) {
      try { await loadPack(t.k); } catch { failed++; }
      onProgress(done += t.size, total);
    }
  }));
  if (failed) throw new Error(`${failed} jacket packs failed to download.`);
}
