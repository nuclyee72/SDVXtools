// 사진에서 인식용 이미지를 만들고, 필요하면 곡 정보 영역만 원본 화질로 잘라 다시 읽습니다.
const MAX_SIDE = 1600;

export function toImage(src, x, y, w, h) {
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * k); c.height = Math.round(h * k);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, x, y, w, h, 0, 0, c.width, c.height);
  return g.getImageData(0, 0, c.width, c.height);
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
  const best = (second.found[0]?.score ?? 0) >= (first.found[0]?.score ?? 0) ? second : first;
  return { ...best, ms: first.ms + second.ms, cropped: true };
}
