import { buildIndex, isSure, search, chartUrl, levelFilter } from './match.js';
import * as sheet from './sheet.js';
import { readLive, readPhoto } from './reader.js';
import { jacketUrl, readyUrl, preload } from './jackets.js';
import { getFavorites, getRecent, isFavorite, toggleFavorite, addRecent, removeRecent, clearRecent, getSetting, setSetting } from './saved.js';
import { createAuto } from './auto.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), guide = $('guide'), result = $('result'), finder = $('search'), viewer = $('viewer'), status = $('status');

/* ---------- 데이터와 OCR ---------- */
const rowsReady = fetch('data/songs.json').then((r) => {
  if (!r.ok) throw new Error('Could not load the song list.');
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
  for (const j of jobs.values()) j.reject(new Error('Could not start the scanner.'));
  jobs.clear();
};
const ask = (type, { image, rows, fine } = {}) => new Promise((resolve, reject) => {
  jobs.set(++seq, { resolve, reject });
  worker.postMessage({ id: seq, type, image, rows, fine }, image ? [image.data.buffer] : []);
});

/* ---------- 카메라 ---------- */
let stream = null, starting = false;
let cameraOn = getSetting('camera', true); // 사용자가 직접 끈 상태는 다음에 열 때도 유지합니다.
// 허가를 기억하지 않는 브라우저는 카메라를 새로 열 때마다 다시 묻습니다.
// 그런 곳에서는 잠깐 쉴 때 카메라를 닫지 않고 멈춰 두었다가 이어서 씁니다.
const IOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
let remembered = false, paused = false;
async function checkRemembered() {
  try {
    remembered = !IOS && (await navigator.permissions.query({ name: 'camera' })).state === 'granted';
  } catch { remembered = false; }
}
// 다른 창이 떠 있거나 앱이 화면에 없으면 카메라를 끄고, 다시 필요해지면 켭니다.
const needed = () => cameraOn && !document.hidden && !sheet.anyOpen();
const syncCamera = () => (needed() ? startCamera() : pauseCamera());
const GRACE_MS = 5000; // 창을 금방 닫으면 기다림 없이 이어지도록 이만큼은 멈추기만 합니다.
let closing;
function pauseCamera() {
  if (!stream) return;
  if (!paused) {
    paused = true;
    video.pause(); // 마지막 장면을 남겨 둡니다.
    for (const t of stream.getTracks()) t.enabled = false;
    $('shoot').disabled = true;
  }
  clearTimeout(closing);
  if (remembered) closing = setTimeout(stopCamera, document.hidden ? 0 : GRACE_MS);
}
async function resumeCamera() {
  const track = stream.getVideoTracks()[0];
  clearTimeout(closing);
  if (track.readyState !== 'live') { stopCamera(); return startCamera(); } // 쉬는 동안 기기가 카메라를 닫음
  paused = false;
  track.enabled = true;
  await video.play().catch(() => {});
  $('shoot').disabled = !stream || paused;
  // 다른 앱이 카메라를 가져가 화면이 돌아오지 않으면 새로 엽니다.
  setTimeout(() => {
    if (stream?.getVideoTracks()[0] === track && !paused && track.muted) { stopCamera(); startCamera(); }
  }, 1500);
}
async function startCamera() {
  if (!needed() || starting) return;
  if (stream) return paused ? resumeCamera() : undefined;
  if (!navigator.mediaDevices?.getUserMedia) return cameraOff('Live camera is not available in this browser. Use the photo button instead.');
  starting = true;
  try {
    // 멀리서도 작은 글자가 남도록 4K를 요청합니다. 지원하지 않는 기기는 가능한 만큼만 줍니다.
    const open = (width, height) => navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: width }, height: { ideal: height } },
    });
    stream = await open(3840, 2160).catch((e) => {
      if (e.name === 'NotAllowedError' || e.name === 'NotFoundError') throw e;
      return open(1920, 1080);
    });
    await applyZoom();
    video.srcObject = stream;
    await video.play();
    await checkRemembered();
    if (!cameraOn) return stopCamera(); // 여는 사이에 껐음
    document.body.classList.remove('no-camera');
    $('camera').setAttribute('aria-checked', true);
    $('shoot').disabled = false;
    if (!needed()) pauseCamera();
  } catch (e) {
    stopCamera();
    if (cameraOn) cameraOff(e.name === 'NotAllowedError'
      ? 'Camera access is off. Allow it in your browser settings or use the photo button.'
      : 'Could not open the camera. Use the photo button instead.');
  } finally { starting = false; }
}
// 기기가 카메라 줌을 지원하면 그것을 쓰고(화질 손실이 적음), 아니면 보이는 화면만 확대합니다.
let zoom = getSetting('zoom', 1), digital = 1;
async function applyZoom() {
  const track = stream?.getVideoTracks()[0];
  const range = track?.getCapabilities?.().zoom;
  digital = zoom;
  if (range?.min <= 1 && range.max >= 2) {
    try {
      await track.applyConstraints({ advanced: [{ zoom }] });
      if (track.getSettings().zoom === zoom) digital = 1;
    } catch { /* 화면 확대로 대신함 */ }
  }
  video.style.transform = digital === 1 ? '' : `scale(${digital})`;
  $('zoom').textContent = `${zoom}×`;
}
$('zoom').onclick = () => {
  zoom = zoom === 1 ? 2 : 1;
  setSetting('zoom', zoom);
  applyZoom();
};
function stopCamera() {
  clearTimeout(closing);
  stream?.getTracks().forEach((t) => t.stop());
  stream = null;
  paused = false;
  $('shoot').disabled = true;
}
function cameraOff(msg) {
  document.body.classList.add('no-camera');
  $('camera').setAttribute('aria-checked', false);
  $('cameraMsg').textContent = msg;
}
// 열지 못한 상태에서 누르면 다시 시도합니다.
$('camera').onclick = () => {
  cameraOn = $('camera').getAttribute('aria-checked') !== 'true';
  setSetting('camera', cameraOn);
  if (cameraOn) {
    $('camera').setAttribute('aria-checked', true);
    startCamera();
  } else {
    stopCamera();
    cameraOff('');
  }
};
if (!cameraOn) cameraOff('');
document.addEventListener('visibilitychange', syncCamera);
sheet.onChange(syncCamera);

/* ---------- 이미지 준비 ---------- */
// 화면의 가이드 위치를 카메라 원본 좌표로 바꿉니다(object-fit: cover).
function guideArea() {
  const v = video.getBoundingClientRect(), b = guide.getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  const k = Math.max(v.width / vw, v.height / vh);
  const ox = (v.width - vw * k) / 2, oy = (v.height - vh * k) / 2;
  // 화면만 확대했을 때는 읽는 범위를 좁히지 않습니다. 흐린 글자는 넓게 읽어야 더 잘 찾습니다.
  const px = b.width * ((digital - 1) / 2 + 0.05 * digital), py = b.height * (digital - 1) / 2 + b.width * 0.05 * digital;
  const x0 = Math.max(0, (b.left - v.left - px - ox) / k), y0 = Math.max(0, (b.top - v.top - py - oy) / k);
  const x1 = Math.min(vw, (b.right - v.left + px - ox) / k), y1 = Math.min(vh, (b.bottom - v.top + py - oy) / k);
  return [x0, y0, x1 - x0, y1 - y0];
}
const DEBUG = new URLSearchParams(location.search).has('debug'); // 기기별 카메라 화질을 확인할 때 씁니다.
let debugText = '';
async function readGuide() {
  const area = guideArea();
  const out = await readLive(ask, video, ...area);
  if (DEBUG) {
    debugText = `${video.videoWidth}×${video.videoHeight}, ${Math.round(area[2])}px, ${out.lines.length}/${out.total}${out.cropped ? '+' : ''}, ${Math.round(out.ms)}ms`;
    showStatus();
  }
  return out;
}

/* ---------- 인식 ---------- */
let busy = false, loading = '', autoHint = '';
// 인식 중 문구가 우선이고, 평소에는 내려받기 진행 상황을 보여 줍니다.
const showStatus = () => { status.textContent = busy ? 'Scanning…' : debugText || loading || autoHint; };
async function recognize(read) {
  if (busy) return;
  busy = true;
  showStatus();
  document.body.classList.add('busy');
  try {
    const [songs, out] = await Promise.all([byId, read()]);
    console.debug(`${out.lines.length}/${out.total} lines, ${Math.round(out.ms)}ms`, out.lines.map((l) => l.text));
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
  canRun: () => document.body.dataset.ready && stream && !paused && !busy && !document.hidden && !sheet.anyOpen(),
  draw: (g, w, h) => g.drawImage(video, ...guideArea(), 0, 0, w, h),
  read: readGuide,
  onFound: async (out) => {
    navigator.vibrate?.(40);
    showResult(toSongs(out, await byId), out);
  },
  onState: (s) => {
    autoHint = { hint: 'Zoom in or move closer', paused: 'Tap to resume' }[s] ?? '';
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
  await songsReady; // 곡 목록이 워커에 먼저 전달되어야 합니다.
  return readGuide();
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
  b.setAttribute('aria-label', `Favorite ${song.title}`);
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
    b.setAttribute('aria-label', `Open chart: ${song.title} ${c.name} ${c.level}`);
  } else b.title = 'No chart available';
  return b;
}
// 난이도 하나만 오른쪽에 둔 카드(최근 본 채보, 레벨 검색)
function chartCard(song, chart) {
  const card = songCard(song);
  card.querySelector('.charts').remove();
  card.querySelector('.star').before(chartButton(song, chart));
  card.classList.add('one');
  return card;
}
// 최근 본 채보: 즐겨찾기 아래에 삭제 버튼을 둡니다.
function recentCard(song, chart) {
  const card = chartCard(song, chart);
  const del = el('button', 'del');
  del.type = 'button';
  del.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>';
  del.setAttribute('aria-label', `Remove from recent: ${song.title} ${chart.name} ${chart.level}`);
  del.onclick = () => {
    removeRecent(song.id, chart.code);
    const near = card.nextElementSibling ?? card.previousElementSibling;
    card.remove();
    if (near) near.querySelector('.del').focus({ preventScroll: true });
    else renderSearch();
  };
  const acts = el('div', 'acts'), s = card.querySelector('.star');
  s.replaceWith(acts);
  acts.append(s, del);
  return card;
}
function songCard(song, tag = 'li') {
  const card = el(tag, 'song');
  const text = el('div', 'text');
  text.append(el('h3', '', song.title), el('p', 'meta', song.artist));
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
  $('resultTitle').textContent = first ? (sure ? '' : 'Possible match') : out ? 'No match found' : 'Scan failed';
  result.setAttribute('aria-label', first ? `Match: ${first.song.title}` : $('resultTitle').textContent);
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
  $('more').setAttribute('aria-label', on ? 'Hide other matches' : 'Show other matches');
}
$('more').onclick = () => expand(!$('others').classList.contains('open'));

/* ---------- 검색 ---------- */
const PAGE = 30; // 한 번에 그리는 곡 수. 아래로 내리면 이어서 그립니다.
let rest = []; // 아직 그리지 않은 카드를 만드는 함수들
function drawMore() {
  $('searchList').append(...rest.splice(0, PAGE).map((draw) => draw()));
}
finder.querySelector('.body').onscroll = (e) => {
  const b = e.target;
  if (rest.length && b.scrollTop + b.clientHeight > b.scrollHeight - 600) drawMore();
};
function openSearch(from) {
  $('query').value = '';
  openLevels(false);
  renderSearch();
  sheet.open(finder, from);
  // 저장한 곡이 있으면 키보드가 목록을 가리지 않게 둡니다.
  if (from || !(getFavorites().length || getRecent().length)) $('query').focus();
}
async function renderSearch() {
  const q = $('query').value, typing = !!q.trim();
  $('tabs').hidden = typing;
  markLevel();
  try {
    const [songs, all] = await Promise.all([byId, songsReady]);
    if (q !== $('query').value) return;
    let note = '', sortable = false, clearable = false;
    rest = [];
    // 레벨 숫자만 적으면 레벨로 찾습니다. 그런 레벨이 없는 숫자(예: 666)는 제목으로 찾습니다.
    const fits = levelFilter(q);
    const list = fits ? all.flatMap((s) => s.charts.filter((c) => fits(c.level)).map((c) => [s, c])) : [];
    if (list.length) {
      list
        .sort(([, a], [, b]) => (levelDesc ? b.level - a.level : a.level - b.level));
      rest = list.map(([s, c]) => () => chartCard(s, c));
      sortable = list.length > 1;
      note = `${list.length} chart${list.length > 1 ? 's' : ''}`;
    } else if (typing) {
      rest = search(all, q, Infinity).map((h) => () => songCard(h.song));
      if (!rest.length) note = 'No results';
    } else if (tab === 'recent') {
      rest = getRecent().map(([id, code]) => [songs.get(id), songs.get(id)?.charts.find((c) => c.code === code)])
        .filter(([s, c]) => s && c).map(([s, c]) => () => recentCard(s, c));
      clearable = !!rest.length;
      if (!rest.length) note = 'No recent charts';
    } else {
      rest = getFavorites().map((id) => songs.get(id)).filter(Boolean).map((s) => () => songCard(s));
      if (!rest.length) note = 'No favorites';
    }
    $('searchNote').textContent = note;
    $('levelSort').hidden = !sortable;
    $('clearRecent').hidden = !clearable;
    $('searchList').replaceChildren();
    drawMore();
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

// 펼쳐서 고르는 레벨 버튼. 누르면 검색창에 그 레벨을 적습니다.
function openLevels(on) {
  $('levels').hidden = !on;
  $('levelToggle').setAttribute('aria-expanded', on);
}
function markLevel() {
  const q = $('query').value.normalize('NFKC').trim().replace(',', '.');
  for (const b of $('levels').querySelectorAll('button')) b.setAttribute('aria-pressed', b.textContent === q);
}
for (const row of [['16', '17', '17.5'], ...['18', '19', '20'].map((n) => [n, ...Array.from({ length: 10 }, (_, i) => `${n}.${i}`)])]) {
  const box = el('div', row.length > 3 ? 'tens' : '');
  for (const level of row) {
    const b = el('button', '', level);
    b.type = 'button';
    b.setAttribute('aria-label', level.includes('.') ? `Level ${level}` : `Level ${level}, all`);
    b.onclick = () => {
      $('query').value = b.getAttribute('aria-pressed') === 'true' ? '' : level; // 고른 것을 다시 누르면 해제
      openLevels(false);
      $('levelToggle').focus({ preventScroll: true });
      renderSearch();
    };
    box.append(b);
  }
  $('levels').append(box);
}
$('levelToggle').onclick = () => openLevels($('levels').hidden);
let levelDesc;
function setLevelSort(desc) {
  levelDesc = desc;
  setSetting('levelDesc', desc);
  $('levelSort').textContent = desc ? 'High → Low' : 'Low → High';
  $('levelSort').setAttribute('aria-label', `Sort by level: ${desc ? 'high to low' : 'low to high'}`);
}
setLevelSort(getSetting('levelDesc', false));
$('levelSort').onclick = () => { setLevelSort(!levelDesc); renderSearch(); };
$('clearRecent').onclick = () => {
  if (!confirm('Clear all recent charts?')) return;
  clearRecent();
  renderSearch();
};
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
  // 뷰어의 돌아가기 버튼은 이전 사이트(이 앱의 도메인)로 이동합니다. 그때 창을 닫습니다(이 앱의 가이드를 연 경우는 제외).
  f.onload = () => {
    try {
      const at = f.contentWindow.location;
      if (at.origin === location.origin && at.href !== f.src) sheet.close(viewer);
    } catch { /* sdvx.in을 보는 중 */ }
  };
  $('frame').replaceChildren(f);
  sheet.open(viewer);
}

/* ---------- 내 프로필 ---------- */
// SDVX ID는 VADDICT 주소를 만들 때만 쓰고, 이 기기 밖으로 저장하거나 보내지 않습니다.
function showId(digits) {
  $('sdvxId').value = digits && `SV-${digits.slice(0, 4)}${digits.length > 4 ? `-${digits.slice(4)}` : ''}`;
  $('vaddict').href = digits.length === 8 ? `https://vaddict.b35.jp/user.php?player_id=${$('sdvxId').value}` : 'https://vaddict.b35.jp/';
}
showId(getSetting('sdvxId', ''));
$('sdvxId').oninput = () => {
  const digits = $('sdvxId').value.replace(/\D/g, '').slice(0, 8);
  showId(digits);
  if (!digits || digits.length === 8) setSetting('sdvxId', digits);
};
$('me').onclick = () => sheet.open($('profile'));
$('help').onclick = (e) => {
  if (e.ctrlKey || e.metaKey || e.shiftKey) return;
  e.preventDefault();
  openViewer('Update VADDICT', $('help').href);
};

sheet.setup($('profile'));
sheet.setup(result);
sheet.setup(finder);
sheet.setup(viewer, () => {
  $('frame').replaceChildren();
});

/* ---------- 시작 ---------- */
setAuto(getSetting('auto', true));
startCamera();
loading = 'Loading…';
showStatus();
const ready = rowsReady.then((rows) => ask('load', { rows }));
ready
  .then(() => { loading = ''; showStatus(); document.body.dataset.ready = '1'; })
  .catch((e) => { console.error(e); loading = 'Loading failed. Check your connection.'; showStatus(); throw e; })
  // 자켓은 인식 준비가 끝난 뒤에 받습니다. 받는 중에도 앱을 쓸 수 있습니다.
  .then(() => preload((done, total) => {
    loading = done < total ? `Jackets ${Math.round((done / total) * 100)}%` : '';
    showStatus();
  }))
  .catch((e) => { console.warn(e); if (loading.startsWith('Jackets')) { loading = ''; showStatus(); } });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
