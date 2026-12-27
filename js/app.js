import { buildIndex, isSure, search, chartUrl } from './match.js';
import * as sheet from './sheet.js';
import { toImage, readPhoto } from './reader.js';
import { jacketUrl, readyUrl, preload } from './jackets.js';
import { getFavorites, getRecent, isFavorite, toggleFavorite, addRecent, getSetting, setSetting } from './saved.js';
import { createAuto } from './auto.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), guide = $('guide'), result = $('result'), finder = $('search'), viewer = $('viewer'), status = $('status');

/* ---------- 데이터와 OCR ---------- */
const rowsReady = fetch('data/songs.json').then((r) => {
  if (!r.ok) throw new Error('곡 목록을 불러오지 못했습니다.');
  return r.json();
});
const songsReady = rowsReady.then(buildIndex);
const byId = songsReady.then((index) => new Map(index.map((s) => [s.id, s])));
byId.catch(() => {}); // 실패는 쓰는 곳에서 안내합니다.

const worker = new Worker('js/ocr-worker.js', { type: 'module' });
const jobs = new Map();
let seq = 0;
worker.onmessage = ({ data }) => {
  const job = jobs.get(data.id);
  jobs.delete(data.id);
  data.error ? job?.reject(new Error(data.error)) : job?.resolve(data.result);
};
worker.onerror = () => {
  for (const j of jobs.values()) j.reject(new Error('인식 모듈을 시작하지 못했습니다.'));
  jobs.clear();
};
const ask = (type, { image, rows } = {}) => new Promise((resolve, reject) => {
  jobs.set(++seq, { resolve, reject });
  worker.postMessage({ id: seq, type, image, rows }, image ? [image.data.buffer] : []);
});

/* ---------- 카메라 ---------- */
let stream = null, starting = false;
async function startCamera() {
  if (stream || starting || sheet.isOpen(viewer)) return;
  if (!navigator.mediaDevices?.getUserMedia) return cameraOff('이 브라우저에서는 실시간 카메라를 쓸 수 없습니다. 아래 사진 버튼을 눌러 주세요.');
  starting = true;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 } },
    });
    video.srcObject = stream;
    await video.play();
    document.body.classList.remove('no-camera');
    $('shoot').disabled = false;
    if (document.hidden || sheet.isOpen(viewer)) stopCamera();
  } catch (e) {
    stopCamera();
    cameraOff(e.name === 'NotAllowedError'
      ? '카메라 권한이 꺼져 있습니다. 브라우저 설정에서 허용하거나 사진 버튼을 눌러 주세요.'
      : '카메라를 열지 못했습니다. 사진 버튼을 눌러 주세요.');
  } finally { starting = false; }
}
function stopCamera() {
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  $('shoot').disabled = true;
}
function cameraOff(msg) {
  document.body.classList.add('no-camera');
  $('cameraMsg').textContent = msg;
}
document.addEventListener('visibilitychange', () => (document.hidden ? stopCamera() : startCamera()));

/* ---------- 이미지 준비 ---------- */
// 화면의 가이드 위치를 카메라 원본 좌표로 바꿉니다(object-fit: cover).
function guideArea() {
  const v = video.getBoundingClientRect(), b = guide.getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  const k = Math.max(v.width / vw, v.height / vh);
  const ox = (v.width - vw * k) / 2, oy = (v.height - vh * k) / 2;
  const pad = b.width * 0.05;
  const x0 = Math.max(0, (b.left - v.left - pad - ox) / k), y0 = Math.max(0, (b.top - v.top - pad - oy) / k);
  const x1 = Math.min(vw, (b.right - v.left + pad - ox) / k), y1 = Math.min(vh, (b.bottom - v.top + pad - oy) / k);
  return [x0, y0, x1 - x0, y1 - y0];
}
const guideImage = () => toImage(video, ...guideArea());

/* ---------- 인식 ---------- */
let busy = false, loading = '', autoHint = '';
// 인식 중 문구가 우선이고, 평소에는 내려받기 진행 상황을 보여 줍니다.
const showStatus = () => { status.textContent = busy ? '곡을 찾는 중…' : loading || autoHint; };
async function recognize(read) {
  if (busy) return;
  busy = true;
  showStatus();
  document.body.classList.add('busy');
  try {
    const [songs, out] = await Promise.all([byId, read()]);
    console.debug(`${out.lines.length}/${out.total}줄, ${Math.round(out.ms)}ms`, out.lines.map((l) => l.text));
    if (out.found[0]) auto.seen(out.found[0].id);
    showResult(toSongs(out, songs), out);
  } catch (e) {
    console.error(e);
    showResult([], null);
  } finally {
    busy = false;
    showStatus();
    document.body.classList.remove('busy');
  }
}

const toSongs = (out, songs) => out.found.map((f) => ({ song: songs.get(f.id), score: f.score }));

/* ---------- 자동 인식 ---------- */
const auto = createAuto({
  canRun: () => document.body.dataset.ready && stream && !busy && !document.hidden && !sheet.anyOpen(),
  draw: (g, w, h) => g.drawImage(video, ...guideArea(), 0, 0, w, h),
  read: () => ask('read', { image: guideImage() }),
  onFound: async (out) => {
    navigator.vibrate?.(40);
    showResult(toSongs(out, await byId), out);
  },
  onState: (s) => {
    autoHint = { hint: '조금 더 가까이, 네모에 꽉 차게 맞춰 주세요', paused: '자동 인식을 멈췄습니다. 화면을 누르면 다시 찾습니다' }[s] ?? '';
    showStatus();
  },
});
function setAuto(on) {
  $('auto').setAttribute('aria-checked', on);
  setSetting('auto', on);
  auto.set(on);
}
$('auto').onclick = () => setAuto($('auto').getAttribute('aria-checked') !== 'true');
document.querySelector('main').addEventListener('click', () => auto.resume());

$('shoot').onclick = () => recognize(async () => {
  const image = guideImage();
  await songsReady; // 곡 목록이 워커에 먼저 전달되어야 합니다.
  return ask('read', { image });
});
$('file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  recognize(async () => {
    const img = new Image();
    img.src = URL.createObjectURL(f);
    try {
      await img.decode();
      await songsReady;
      return await readPhoto(ask, img, img.naturalWidth, img.naturalHeight);
    } finally { URL.revokeObjectURL(img.src); }
  });
};

/* ---------- 결과 ---------- */
function el(tag, cls, text) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text != null) n.textContent = text;
  return n;
}
function jacket(id) {
  const box = el('div', 'jacket');
  const show = (url) => {
    const img = el('img');
    img.alt = '';
    img.src = url;
    box.append(img);
  };
  const now = readyUrl(id);
  if (now) show(now);
  else jacketUrl(id).then((url) => { if (url) show(url); });
  return box;
}
function star(song) {
  const b = el('button', 'star');
  b.type = 'button';
  b.dataset.id = song.id;
  b.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2l2.7 5.6 6.1.8-4.5 4.2 1.1 6.1L12 17l-5.4 2.9 1.1-6.1-4.5-4.2 6.1-.8z"/></svg>';
  b.setAttribute('aria-label', `${song.title} 즐겨찾기`);
  b.setAttribute('aria-pressed', isFavorite(song.id));
  b.onclick = () => {
    const on = toggleFavorite(song.id);
    for (const s of document.querySelectorAll('.star')) if (s.dataset.id === song.id) s.setAttribute('aria-pressed', on);
  };
  return b;
}
function chartButton(song, c) {
  const b = el(c.open ? 'a' : 'span', `chart ${c.code}`);
  b.append(el('small', '', c.name), el('b', '', c.level));
  if (c.open) {
    b.href = chartUrl(song.id, c.code);
    b.target = '_blank'; b.rel = 'noopener';
    b.onclick = (e) => {
      addRecent(song.id, c.code);
      if (e.ctrlKey || e.metaKey || e.shiftKey) return; // PC에서 새 탭으로 열기
      e.preventDefault();
      openViewer(`${song.title} ${c.name} ${c.level}`, b.href);
    };
    b.setAttribute('aria-label', `${song.title} ${c.name} ${c.level} 채보 열기`);
  } else b.title = '사이트에 채보가 없습니다';
  return b;
}
// 최근 본 채보: 그 난이도 하나만 오른쪽에 둡니다.
function recentCard(song, chart) {
  const card = songCard(song);
  card.querySelector('.charts').remove();
  card.querySelector('.star').replaceWith(chartButton(song, chart));
  card.classList.add('recent');
  return card;
}
function songCard(song, tag = 'li') {
  const card = el(tag, 'song');
  const text = el('div', 'text');
  text.append(el('h3', '', song.title), el('p', 'meta', `${song.artist}${song.bpm ? ` · BPM ${song.bpm}` : ''}`));
  const top = el('div', 'top');
  top.append(jacket(song.id), text, star(song));
  card.append(top);
  const row = el('div', 'charts');
  row.append(...song.charts.map((c) => chartButton(song, c)));
  card.append(row);
  return card;
}

// 가장 확률 높은 곡 하나만 크게 보여 주고, 나머지는 '더 보기'로 펼칩니다.
function showResult(found, out) {
  const sure = isSure(found);
  const [first, ...others] = found;
  $('resultTitle').textContent = first ? (sure ? '이 곡인가요?' : '이 곡일 수 있어요') : out ? '곡을 찾지 못했습니다' : '인식하지 못했습니다';
  $('resultNote').textContent = first
    ? (sure ? '' : '확실하지 않습니다. 다르면 다시 찍거나 검색해 주세요.')
    : out ? '곡명과 작곡가가 네모 안에 크게 들어오도록 다시 찍거나, 곡명으로 검색해 주세요.'
      : '인터넷 연결을 확인하고 다시 시도하거나, 곡명으로 검색해 주세요.';
  $('hero').className = sure ? 'sure' : '';
  $('hero').replaceChildren(...(first ? [songCard(first.song, 'div')] : []));
  $('othersList').replaceChildren(...others.map((f) => songCard(f.song)));
  $('moreWrap').hidden = !others.length;
  expand(false);
  sheet.open(result);
  result.querySelector('.body').scrollTop = 0;
}
function expand(on) {
  $('others').classList.toggle('open', on);
  $('others').inert = !on;
  $('more').setAttribute('aria-expanded', on);
  $('more').textContent = on ? '접기' : `더 보기 (${$('othersList').children.length})`;
}
$('more').onclick = () => expand(!$('others').classList.contains('open'));

/* ---------- 검색 ---------- */
const MAX_HITS = 30;
function openSearch(from) {
  $('query').value = '';
  renderSearch();
  sheet.open(finder, from);
  // 저장한 곡이 있으면 키보드가 목록을 가리지 않게 둡니다.
  if (from || !(getFavorites().length || getRecent().length)) $('query').focus();
}
async function renderSearch() {
  const q = $('query').value;
  const typing = !!q.trim();
  $('tabs').hidden = typing;
  try {
    const [songs, all] = await Promise.all([byId, songsReady]);
    if (q !== $('query').value) return;
    let cards, note = '';
    if (typing) {
      const hits = search(all, q, MAX_HITS);
      cards = hits.map((h) => songCard(h.song));
      note = !hits.length ? '검색 결과가 없습니다.' : hits.length === MAX_HITS ? `앞의 ${MAX_HITS}곡만 표시합니다. 더 입력해 좁혀 주세요.` : '';
    } else if (tab === 'recent') {
      cards = getRecent().map(([id, code]) => [songs.get(id), songs.get(id)?.charts.find((c) => c.code === code)])
        .filter(([s, c]) => s && c).map(([s, c]) => recentCard(s, c));
      if (!cards.length) note = '채보를 열면 여기에 남습니다.';
    } else {
      cards = getFavorites().map((id) => songs.get(id)).filter(Boolean).map((s) => songCard(s));
      if (!cards.length) note = '곡의 별을 누르면 여기에 모입니다.';
    }
    $('searchNote').textContent = note;
    $('searchList').replaceChildren(...cards);
    finder.querySelector('.body').scrollTop = 0;
  } catch (e) { $('searchNote').textContent = e.message; }
}
let tab;
function setTab(name) {
  tab = name;
  setSetting('tab', name);
  for (const b of $('tabs').children) b.setAttribute('aria-pressed', b.dataset.tab === name);
}
setTab(getSetting('tab', 'favorites'));
for (const b of $('tabs').children) b.onclick = () => { setTab(b.dataset.tab); renderSearch(); };
$('query').oninput = renderSearch;
$('find').onclick = () => openSearch();
$('toSearch').onclick = () => openSearch(result);

/* ---------- 채보 창 ---------- */
function openViewer(title, url) {
  $('viewerTitle').textContent = title;
  $('viewerOut').href = url;
  const f = document.createElement('iframe');
  f.title = title;
  f.referrerPolicy = 'origin';
  f.src = url;
  // 뷰어의 돌아가기 버튼은 이전 사이트(이 앱의 도메인)로 이동합니다. 그때 창을 닫습니다.
  f.onload = () => {
    try { if (f.contentWindow.location.origin === location.origin) sheet.close(viewer); } catch { /* sdvx.in을 보는 중 */ }
  };
  $('frame').replaceChildren(f);
  sheet.open(viewer);
  stopCamera();
}

sheet.setup(result);
sheet.setup(finder);
sheet.setup(viewer, () => {
  $('frame').replaceChildren();
  if (!document.hidden) startCamera();
});

/* ---------- 시작 ---------- */
setAuto(getSetting('auto', true));
startCamera();
loading = '인식 준비 중… (처음 한 번만 약 17MB)';
showStatus();
const ready = rowsReady.then((rows) => ask('load', { rows }));
ready
  .then(() => { loading = ''; showStatus(); document.body.dataset.ready = '1'; })
  .catch((e) => { console.error(e); loading = '준비에 실패했습니다. 인터넷 연결을 확인해 주세요.'; showStatus(); throw e; })
  // 자켓은 인식 준비가 끝난 뒤에 받습니다. 받는 중에도 앱을 쓸 수 있습니다.
  .then(() => preload((done, total) => {
    loading = done < total ? `자켓 받는 중… ${Math.round((done / total) * 100)}% (처음 한 번만, ${Math.ceil(total / 1e6)}MB)` : '';
    showStatus();
  }))
  .catch((e) => { console.warn(e); if (loading.startsWith('자켓')) { loading = ''; showStatus(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
