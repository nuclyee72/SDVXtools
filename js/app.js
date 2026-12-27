import { buildIndex, match, isSure, search, chartUrl } from './match.js';

const $ = (id) => document.getElementById(id);
const video = $('video'), guide = $('guide'), sheet = $('sheet'), viewer = $('viewer'), list = $('list'), status = $('status');
const MAX_SIDE = 1600;

/* ---------- 데이터와 OCR ---------- */
const songsReady = fetch('data/songs.json').then((r) => {
  if (!r.ok) throw new Error('곡 목록을 불러오지 못했습니다.');
  return r.json();
}).then(buildIndex);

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
const ask = (type, image) => new Promise((resolve, reject) => {
  jobs.set(++seq, { resolve, reject });
  worker.postMessage({ id: seq, type, image }, image ? [image.data.buffer] : []);
});

/* ---------- 카메라 ---------- */
let stream = null, starting = false;
async function startCamera() {
  if (stream || starting || viewer.open) return;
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
    if (document.hidden || viewer.open) stopCamera();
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
function toImage(src, sx, sy, sw, sh) {
  const k = Math.min(1, MAX_SIDE / Math.max(sw, sh));
  const c = document.createElement('canvas');
  c.width = Math.round(sw * k); c.height = Math.round(sh * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, sx, sy, sw, sh, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}

// 화면의 가이드 위치를 카메라 원본 좌표로 바꿉니다(object-fit: cover).
function guideImage() {
  const v = video.getBoundingClientRect(), b = guide.getBoundingClientRect();
  const vw = video.videoWidth, vh = video.videoHeight;
  const k = Math.max(v.width / vw, v.height / vh);
  const ox = (v.width - vw * k) / 2, oy = (v.height - vh * k) / 2;
  const pad = b.width * 0.05;
  const x0 = Math.max(0, (b.left - v.left - pad - ox) / k), y0 = Math.max(0, (b.top - v.top - pad - oy) / k);
  const x1 = Math.min(vw, (b.right - v.left + pad - ox) / k), y1 = Math.min(vh, (b.bottom - v.top + pad - oy) / k);
  return toImage(video, x0, y0, x1 - x0, y1 - y0);
}

/* ---------- 인식 ---------- */
let busy = false;
async function recognize(getImage) {
  if (busy) return;
  busy = true;
  document.body.classList.add('busy');
  try {
    const image = await getImage();
    status.textContent = '곡을 찾는 중…';
    const [index, lines] = await Promise.all([songsReady, ask('read', image)]);
    const found = match(index, lines);
    showResults(found, lines);
  } catch (e) {
    console.error(e);
    openSheet('인식하지 못했습니다', '인터넷 연결을 확인하고 다시 시도하거나, 곡명으로 검색해 주세요.');
  } finally {
    busy = false;
    status.textContent = '';
    document.body.classList.remove('busy');
  }
}

$('shoot').onclick = () => recognize(guideImage);
$('file').onchange = (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  recognize(async () => {
    const img = new Image();
    img.src = URL.createObjectURL(f);
    try {
      await img.decode();
      return toImage(img, 0, 0, img.naturalWidth, img.naturalHeight);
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
function songCard(song, best) {
  const li = el('li', best ? 'song best' : 'song');
  li.append(el('h3', '', song.title), el('p', 'meta', `${song.artist}${song.bpm ? ` · BPM ${song.bpm}` : ''}`));
  const row = el('div', 'charts');
  for (const c of song.charts) {
    const b = el(c.open ? 'a' : 'span', `chart ${c.code}`);
    b.append(el('small', '', c.name), el('b', '', c.level));
    if (c.open) {
      b.href = chartUrl(song.id, c.code);
      b.target = '_blank'; b.rel = 'noopener';
      b.onclick = (e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return; // PC에서 새 탭으로 열기
        e.preventDefault();
        openViewer(`${song.title} ${c.name} ${c.level}`, b.href);
      };
      b.setAttribute('aria-label', `${song.title} ${c.name} ${c.level} 채보 열기`);
    } else b.title = '사이트에 채보가 없습니다';
    row.append(b);
  }
  li.append(row);
  return li;
}
function openSheet(title, note = '') {
  $('sheetTitle').textContent = title;
  $('note').textContent = note;
  $('raw').hidden = true;
  list.replaceChildren();
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
function showResults(found, lines) {
  const sure = isSure(found);
  if (!found.length) openSheet('곡을 찾지 못했습니다', '곡명과 작곡가가 가이드 안에 크게 들어오도록 다시 찍거나, 곡명으로 검색해 주세요.');
  else openSheet(sure ? '이 곡인가요?' : '비슷한 곡', sure ? '' : '확실하지 않습니다. 맞는 곡이 없으면 다시 찍거나 검색해 주세요.');
  found.forEach((f, i) => list.append(songCard(f.song, sure && i === 0)));
  $('raw').hidden = false;
  $('rawText').textContent = lines.map((l) => l.text).join('\n') || '(읽은 글자 없음)';
}

let timer;
$('query').oninput = () => {
  clearTimeout(timer);
  timer = setTimeout(async () => {
    const q = $('query').value;
    try {
      const hits = search(await songsReady, q);
      if (q !== $('query').value) return;
      $('sheetTitle').textContent = '곡 검색';
      $('note').textContent = q.trim() ? (hits.length ? '' : '검색 결과가 없습니다.') : '';
      $('raw').hidden = true;
      list.replaceChildren(...hits.map((h) => songCard(h.song)));
    } catch (e) { $('note').textContent = e.message; }
  }, 120);
};
$('find').onclick = () => { $('query').value = ''; openSheet('곡 검색'); $('query').focus(); };
$('close').onclick = () => sheet.close();
sheet.onclick = (e) => { if (e.target === sheet) sheet.close(); };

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
    try { if (f.contentWindow.location.origin === location.origin) closeViewer(); } catch { /* sdvx.in을 보는 중 */ }
  };
  $('frame').replaceChildren(f);
  viewer.showModal();
  stopCamera();
  history.pushState({ viewer: true }, ''); // 폰의 뒤로가기로 닫을 수 있게
}
function closeViewer() {
  if (!viewer.open) return;
  viewer.close();
  $('frame').replaceChildren();
  if (history.state?.viewer) history.back();
  if (!document.hidden) startCamera();
}
$('viewerClose').onclick = closeViewer;
viewer.oncancel = (e) => { e.preventDefault(); closeViewer(); };
window.addEventListener('popstate', () => { if (!history.state?.viewer) closeViewer(); });

/* ---------- 시작 ---------- */
if (history.state?.viewer) history.replaceState(null, '');
startCamera();
status.textContent = '인식 준비 중… (처음 한 번만 약 17MB)';
Promise.all([ask('load'), songsReady])
  .then(() => { if (!busy) status.textContent = ''; document.body.dataset.ready = '1'; })
  .catch((e) => { console.error(e); status.textContent = '준비에 실패했습니다. 인터넷 연결을 확인해 주세요.'; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(console.error);
