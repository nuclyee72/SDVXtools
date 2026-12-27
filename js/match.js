// 읽은 글자 줄을 곡 목록과 비교해 후보를 고릅니다.

// OCR이 자주 헷갈리는 모양을 한 글자로 통일합니다.
const LOOKALIKE = { 口: 'ロ', 二: 'ニ', 力: 'カ', 夕: 'タ', 工: 'エ', 八: 'ハ', 卜: 'ト', 一: 'ー', へ: 'ヘ', べ: 'ベ', ぺ: 'ペ', り: 'リ', 0: 'o', 1: 'l', i: 'l', '|': 'l', '!': 'l' };
const SMALL = 'ぁぃぅぇぉっゃゅょゎァィゥェォッャュョヮ';
const BIG = 'あいうえおつやゆよわアイウエオツヤユヨワ';

// 특수문자는 건너뛰고 영문·숫자·가나·한자만 비교합니다.
const READABLE = /[a-z0-9ぁ-ゖァ-ヺー々\p{Script=Han}]/u;
const LATIN = { ø: 'o', æ: 'ae', œ: 'oe', đ: 'd', ł: 'l', ß: 'ss' };

export function norm(s) {
  const base = s.normalize('NFKC').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').normalize('NFC');
  let out = '';
  for (let c of base.replace(/[øæœđłß]/g, (x) => LATIN[x])) {
    const i = SMALL.indexOf(c);
    if (i >= 0) c = BIG[i];
    c = LOOKALIKE[c] ?? c;
    if (READABLE.test(c)) out += c;
  }
  return out || base.replace(/\s/g, ''); // 기호로만 된 제목
}

const plain = (s) => s.normalize('NFKC').toLowerCase().replace(/[\s\p{P}\p{S}]/gu, '');

function grams(s) {
  const m = new Map();
  const p = `^${s}$`;
  for (let i = 0; i < p.length - 1; i++) { const g = p.slice(i, i + 2); m.set(g, (m.get(g) ?? 0) + 1); }
  return m;
}

function dice(a, b, na, nb) {
  let hit = 0;
  for (const [g, n] of a) { const k = b.get(g); if (k) hit += Math.min(n, k); }
  return (2 * hit) / (na + nb + 2);
}

function edit(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const t = row[j];
      row[j] = Math.min(t + 1, row[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = t;
    }
  }
  return row[b.length];
}

// 순서대로 맞는 글자 수(최장 공통 부분열)
function inOrder(a, b) {
  let row = new Array(b.length + 1).fill(0);
  for (const x of a) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const t = row[j];
      row[j] = x === b[j - 1] ? diag + 1 : Math.max(t, row[j - 1]);
      diag = t;
    }
  }
  return row[b.length];
}

function similar(line, key) {
  if (!line.n || !key.n) return 0;
  if (line.n === key.n) return 1;
  const d = dice(line.g, key.g, line.n.length, key.n.length);
  if (d < 0.15) return 0;
  let s = 1 - edit(line.n, key.n) / Math.max(line.n.length, key.n.length);
  // 특수문자가 엉뚱한 글자로 읽히거나 빠져도, 나머지가 순서대로 맞으면 인정합니다.
  if (key.n.length >= 4) s = Math.max(s, (1.9 * inOrder(line.n, key.n)) / (line.n.length + key.n.length));
  // 긴 제목의 일부만 읽힌 경우
  if (line.n.length >= 5 && key.n.includes(line.n)) s = Math.max(s, 0.6 + (0.35 * line.n.length) / key.n.length);
  return s;
}

const makeKey = (s) => { const n = norm(s); return { n, g: grams(n) }; };

export const DIFFS = ['n', 'a', 'e', 'm', 'u'];
const TOP = { i: 'INF', g: 'GRV', h: 'HVN', v: 'VVD', x: 'XCD', n: 'NBL', u: 'ULT' };

export function parseLevel(raw, i) {
  const digits = raw.replace(/\D/g, '');
  if (!digits) return null;
  const letter = raw.replace(/^_/, '').match(/^[a-z]/i)?.[0].toLowerCase();
  return {
    code: DIFFS[i],
    name: TOP[letter] ?? ['NOV', 'ADV', 'EXH', 'MXM', 'ULT'][i],
    level: digits.length === 3 ? `${digits.slice(0, 2)}.${digits[2]}` : digits,
    open: !raw.startsWith('_'), // _가 붙은 난이도는 사이트에 채보가 없음
  };
}

export const chartUrl = (id, code) => `https://sdvx.in/sdvx/_/viewer/?id=${id}${code}`;

export function buildIndex(rows) {
  return rows.map(([id, title, artist, bpm, lv, hira, abc]) => ({
    id, title, artist, bpm,
    charts: lv.map(parseLevel).filter(Boolean),
    t: makeKey(title), a: makeKey(artist),
    s: [title, artist, hira, abc].map(plain),
  }));
}

const MIN_SCORE = 0.45; // 이보다 낮으면 엉뚱한 곡을 보여 주느니 다시 찍게 합니다.

export function match(index, lines, top = 3) {
  const L = lines.map((l) => ({ ...l, ...makeKey(l.text) }));
  const nums = new Set(lines.flatMap((l) => l.text.match(/\d+(?:\.\d)?/g) ?? []).map((n) => String(Number(n))));
  const bpms = new Set(lines.flatMap((l) => l.text.match(/\d{2,3}(?:\s*[-~]\s*\d{2,3})?/g) ?? []).map((n) => n.replace(/\s/g, '').replace('~', '-')));

  const out = [];
  for (const song of index) {
    let best = 0;
    for (const l of L) {
      const t = similar(l, song.t);
      if (t < 0.35) continue;
      // 작곡가는 제목 바로 아래, 왼쪽이 맞춰진 줄입니다. 오른쪽 곡 목록에는 작곡가가 없어 구분됩니다.
      let a = 0;
      for (const m of L) {
        const dy = m.y - l.y;
        if (m === l || dy < l.h * 0.4 || dy > l.h * 3 || Math.abs(m.x - l.x) > l.h * 3) continue;
        a = Math.max(a, similar(m, song.a));
      }
      // 한두 글자 제목은 레벨 숫자 등과 우연히 맞기 쉬워 작곡가까지 맞아야 인정합니다.
      const w = song.t.n.length <= 2 && a < 0.5 ? 0.3 : 0.6;
      best = Math.max(best, t * w + a * 0.4);
    }
    // 제목을 못 읽어도 작곡가가 맞으면 BPM·레벨로 좁힐 수 있게 남겨 둡니다.
    if (best < 0.36) for (const l of L) best = Math.max(best, similar(l, song.a) >= 0.8 ? 0.36 : 0);
    if (!best) continue;
    if (song.bpm && bpms.has(song.bpm)) best += 0.12;
    if (song.charts.length) best += (0.12 * song.charts.filter((c) => nums.has(c.level) || (c.level.includes('.') && nums.has(c.level.replace('.', '')))).length) / song.charts.length;
    if (best >= MIN_SCORE) out.push({ song, score: best });
  }
  return out.sort((p, q) => q.score - p.score).slice(0, top);
}

// 확신도: 1위 점수가 충분하고 2위와 벌어졌는지
export function isSure(c) {
  return !!c[0] && c[0].score >= 0.75 && (!c[1] || c[0].score - c[1].score >= 0.12);
}

export function search(index, query, top = 30) {
  const q = plain(query);
  if (!q) return [];
  const hits = [];
  for (const song of index) {
    const i = song.s.findIndex((f) => f.includes(q));
    if (i < 0) continue;
    const f = song.s[i];
    hits.push({ song, rank: (f === q ? 0 : f.startsWith(q) ? 1 : 2) + (i === 1 || i === 3 && !song.s[3].includes(q) ? 1 : 0) });
  }
  return hits.sort((a, b) => a.rank - b.rank).slice(0, top);
}
