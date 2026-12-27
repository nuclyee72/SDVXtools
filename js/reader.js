// 사진에서 인식용 이미지를 만들고, 필요하면 곡 정보 영역만 원본 화질로 잘라 다시 읽습니다.
import { isClear, isLikely } from './match.js';

const MAX_SIDE = 1600;
const VOTE_MS = 8000;

export function toImage(src, x, y, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
}

const better = (a, b) => ((b.found[0]?.score ?? 0) >= (a.found[0]?.score ?? 0) ? b : a);

// 멀거나 흐리면 한 번에 확정할 만큼 읽히지 않습니다. 같은 곡이 연달아 두 번 그럴듯하면 확정합니다.
let vote = null;
function confirm(out) {
  if (out.decided || isClear(out.found)) {
    vote = null;
    return { ...out, decided: true };
  }
  if (isLikely(out.found)) {
    const { id } = out.found[0], now = performance.now();
    const again = vote?.id === id && now - vote.at < VOTE_MS;
    vote = again ? null : { id, at: now };
    if (again) return { ...out, decided: true };
  }
  return out;
}

// 카메라 화면의 네모 안을 읽습니다. 멀어서 확정하지 못하면 작은 글자가 뭉개지지 않게 좁혀서 한 번 더 읽습니다.
const CENTER = 0.6;
export async function readLive(ask, video, x, y, w, h) {
  // 두 번 읽는 동안 손이 움직여도 같은 장면을 보도록 원본 화질로 멈춰 둡니다.
  const shot = document.createElement('canvas');
  shot.width = Math.round(w); shot.height = Math.round(h);
  shot.getContext('2d').drawImage(video, x, y, w, h, 0, 0, shot.width, shot.height);
  const W = shot.width, H = shot.height;
  const image = toImage(shot, 0, 0, W, H);
  const k = W / image.width;
  const first = confirm(await ask('read', { image }));
  if (first.decided || !first.total) return first;

  const r = first.anchored ? first.region : null;
  const x0 = r ? Math.max(0, r.x0 * k) : W * (1 - CENTER) / 2, x1 = r ? Math.min(W, r.x1 * k) : W - x0;
  const y0 = r ? Math.max(0, r.y0 * k) : H * (1 - CENTER) / 2, y1 = r ? Math.min(H, r.y1 * k) : H - y0;
  if (x1 - x0 > W * 0.8 || x1 - x0 < 32 || y1 - y0 < 32) return first; // 이미 가까이서 찍어 좁힐 것이 없음
  const second = confirm(await ask('read', { image: toImage(shot, x0, y0, x1 - x0, y1 - y0), fine: true }));
  return { ...(second.decided ? second : better(first, second)), ms: first.ms + second.ms, cropped: true };
}

export async function readPhoto(ask, src, w, h) {
  const image = toImage(src, 0, 0, w, h);
  const k = w / image.width;
  const first = await ask('read', { image });
  if (first.decided || !first.region) return first;

  const r = first.region;
  const x0 = Math.max(0, r.x0 * k), y0 = Math.max(0, r.y0 * k);
  const x1 = Math.min(w, r.x1 * k), y1 = Math.min(h, r.y1 * k);
  if (x1 - x0 > w * 0.8 && y1 - y0 > h * 0.8) return first; // 이미 정보 영역만 찍은 사진
  const second = await ask('read', { image: toImage(src, x0, y0, x1 - x0, y1 - y0) });
  return { ...better(first, second), ms: first.ms + second.ms, cropped: true };
}
