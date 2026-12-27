// sdvx.in의 곡 목록을 받아 앱에서 쓰는 가벼운 data/songs.json으로 바꿉니다.
// 사용법: node scripts/update-songs.mjs
import { readFile, writeFile } from 'node:fs/promises';

const BASE = 'https://sdvx.in/sdvx/_/';
const OUT = new URL('../data/songs.json', import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(path) {
  const res = await fetch(BASE + path);
  if (!res.ok) throw new Error(`${path}: HTTP ${res.status}`);
  return res.text();
}

// 버전이 늘면 사이트의 FILE_COUNT도 늘어나므로 거기서 읽습니다.
const count = Number((await get('data.js')).match(/FILE_COUNT:\s*(\d+)/)?.[1]);
if (!count) throw new Error('FILE_COUNT를 찾지 못했습니다. 사이트 구조가 바뀐 것 같습니다.');

const songs = new Map();
for (let i = 1; i <= count; i++) {
  await sleep(1000);
  const list = JSON.parse((await get(`json/songs${String(i).padStart(2, '0')}.json`)).replace(/^\uFEFF/, ''));
  for (const s of list) {
    if (!s?.id || !s.title) continue;
    const lv = ['nov', 'adv', 'exh', 'mxm', 'ult'].map((k) => s.levels?.[k] ?? '');
    songs.set(s.id, [s.id, s.title, s.artist ?? '', s.bpm ?? '', lv, s.title_search_hira ?? '', s.title_search_abc ?? '']);
  }
}

const old = await readFile(OUT, 'utf8').then(JSON.parse, () => []);
if (songs.size < old.length * 0.95) throw new Error(`곡 수가 ${old.length} → ${songs.size}로 크게 줄어 저장하지 않았습니다.`);
await writeFile(OUT, '[\n' + [...songs.values()].map((s) => JSON.stringify(s)).join(',\n') + '\n]\n');
console.log(`${old.length} → ${songs.size}곡`);
