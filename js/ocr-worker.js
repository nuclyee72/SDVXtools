// 글자 인식 워커: 이미지에서 글자 줄을 찾고(det) 읽습니다(rec).
import * as ort from '../vendor/ort.wasm.min.mjs';
import { buildIndex, createMatcher, isBelow, isDecided } from './match.js';

ort.env.wasm.wasmPaths = new URL('../vendor/', import.meta.url).href;
ort.env.wasm.numThreads = 1; // GitHub Pages에서는 멀티스레드에 필요한 헤더를 줄 수 없음
ort.env.logLevel = 'error';

const DET_LONG = 960;
const REC_H = 48;
const REC_MAX_W = 960;
const MAX_LINES = 45;

let ready;
function load() {
  ready ??= (async () => {
    const url = (p) => new URL(`../models/${p}`, import.meta.url).href;
    const opt = { executionProviders: ['wasm'], logSeverityLevel: 3 };
    const [chars, det, rec] = await Promise.all([
      fetch(url('chars.json')).then((r) => { if (!r.ok) throw new Error('chars.json'); return r.json(); }),
      ort.InferenceSession.create(url('det.onnx'), opt),
      ort.InferenceSession.create(url('rec.onnx'), opt),
    ]);
    return { chars, det, rec };
  })();
  ready.catch(() => { ready = undefined; }); // 실패하면 다음에 다시 시도
  return ready;
}

// 원본의 기울어진 사각형(원점 o, 가로축 u, 세로축 v)을 w×h 크기 BGR 텐서로 옮깁니다.
function sample(img, o, u, v, w, h, mean, std) {
  const { data, width: W, height: H } = img;
  const out = new Float32Array(3 * w * h);
  const n = w * h;
  const sx = Math.min(4, Math.max(1, Math.round(Math.hypot(...u) / w)));
  const sy = Math.min(4, Math.max(1, Math.round(Math.hypot(...v) / h)));
  const k = 1 / (sx * sy * 255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let r = 0, g = 0, b = 0;
    for (let j = 0; j < sy; j++) for (let i = 0; i < sx; i++) {
      const s = (x + (i + 0.5) / sx) / w, t = (y + (j + 0.5) / sy) / h;
      const px = Math.min(W - 1.001, Math.max(0, o[0] + u[0] * s + v[0] * t - 0.5));
      const py = Math.min(H - 1.001, Math.max(0, o[1] + u[1] * s + v[1] * t - 0.5));
      const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0;
      const a = (y0 * W + x0) * 4, c = a + W * 4;
      const wa = (1 - fx) * (1 - fy), wb = fx * (1 - fy), wc = (1 - fx) * fy, wd = fx * fy;
      r += data[a] * wa + data[a + 4] * wb + data[c] * wc + data[c + 4] * wd;
      g += data[a + 1] * wa + data[a + 5] * wb + data[c + 1] * wc + data[c + 5] * wd;
      b += data[a + 2] * wa + data[a + 6] * wb + data[c + 2] * wc + data[c + 6] * wd;
    }
    const p = y * w + x;
    out[p] = (b * k - mean[0]) / std[0];
    out[n + p] = (g * k - mean[1]) / std[1];
    out[2 * n + p] = (r * k - mean[2]) / std[2];
  }
  return new ort.Tensor('float32', out, [1, 3, h, w]);
}

async function detect(det, img) {
  const scale = DET_LONG / Math.max(img.width, img.height);
  const w = Math.max(32, Math.round((img.width * scale) / 32) * 32);
  const h = Math.max(32, Math.round((img.height * scale) / 32) * 32);
  const x = sample(img, [0, 0], [img.width, 0], [0, img.height], w, h, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
  const prob = Object.values(await det.run({ [det.inputNames[0]]: x }))[0].data;

  const seen = new Uint8Array(w * h);
  const stack = [];
  const boxes = [];
  const kx = img.width / w, ky = img.height / h;
  for (let s = 0; s < w * h; s++) {
    if (seen[s] || prob[s] <= 0.3) continue;
    const pts = [];
    let sum = 0, mx = 0, my = 0;
    seen[s] = 1; stack.push(s);
    while (stack.length) {
      const p = stack.pop(), px = p % w, py = (p / w) | 0;
      pts.push(px, py); sum += prob[p]; mx += px; my += py;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const qx = px + dx, qy = py + dy, q = qy * w + qx;
        if (qx < 0 || qy < 0 || qx >= w || qy >= h || seen[q] || prob[q] <= 0.3) continue;
        seen[q] = 1; stack.push(q);
      }
    }
    const n = pts.length / 2;
    if (n < 12 || sum / n < 0.55) continue;
    mx /= n; my /= n;
    let xx = 0, yy = 0, xy = 0;
    for (let i = 0; i < pts.length; i += 2) {
      const a = pts[i] - mx, b = pts[i + 1] - my;
      xx += a * a; yy += b * b; xy += a * b;
    }
    // 긴 줄만 기울기를 따라가고, 짧은 글자 덩어리는 수평으로 봅니다.
    let ang = 0.5 * Math.atan2(2 * xy, xx - yy);
    if (xx < yy * 4 || Math.abs(ang) > 0.6) ang = 0;
    const c = Math.cos(ang), d = Math.sin(ang);
    let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
    for (let i = 0; i < pts.length; i += 2) {
      const a = pts[i] - mx, b = pts[i + 1] - my, uu = a * c + b * d, vv = b * c - a * d;
      if (uu < u0) u0 = uu; if (uu > u1) u1 = uu; if (vv < v0) v0 = vv; if (vv > v1) v1 = vv;
    }
    u1++; v1++;
    const bw = u1 - u0, bh = v1 - v0, e = (bw * bh * 1.5) / (2 * (bw + bh));
    u0 -= e; u1 += e; v0 -= e; v1 += e;
    const at = (uu, vv) => [(mx + uu * c - vv * d) * kx, (my + uu * d + vv * c) * ky];
    const o = at(u0, v0), r = at(u1, v0), b = at(u0, v1);
    const u = [r[0] - o[0], r[1] - o[1]], v = [b[0] - o[0], b[1] - o[1]];
    boxes.push({ o, u, v, w: Math.hypot(...u), h: Math.hypot(...v) });
  }
  return boxes;
}

async function recognize(rec, chars, img, box) {
  const w = Math.min(REC_MAX_W, Math.max(48, Math.ceil((REC_H * box.w) / box.h / 8) * 8));
  const x = sample(img, box.o, box.u, box.v, w, REC_H, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5]);
  const out = Object.values(await rec.run({ [rec.inputNames[0]]: x }))[0];
  const [, T, C] = out.dims;
  let text = '', conf = 0, cnt = 0, prev = 0;
  for (let t = 0; t < T; t++) {
    let best = 0, bv = -1;
    for (let c = 0, p = t * C; c < C; c++, p++) if (out.data[p] > bv) { bv = out.data[p]; best = c; }
    if (best && best !== prev) { text += chars[best]; conf += bv; cnt++; }
    prev = best;
  }
  return { text: text.trim(), conf: cnt ? conf / cnt : 0 };
}

let index = [];

async function read(img) {
  const start = performance.now();
  const { chars, det, rec } = await load();
  // 곡명·작곡가는 가로로 긴 줄이므로 긴 줄을 큰 것부터 읽고, 레벨 같은 짧은 덩어리는 나중에 읽습니다.
  const long = (b) => (b.w >= b.h * 2 ? 1 : 0);
  const todo = (await detect(det, img))
    .map((b) => ({ ...b, x: b.o[0], y: b.o[1] + b.v[1] / 2 }))
    .sort((a, b) => b.w * b.h - a.w * a.h).slice(0, MAX_LINES)
    .sort((a, b) => long(b) - long(a) || b.w * b.h - a.w * a.h);
  const total = todo.length;
  const matcher = createMatcher(index);
  const lines = [];
  let found = [];
  while (todo.length) {
    const b = todo.shift();
    const r = await recognize(rec, chars, img, b);
    if (!r.text || r.conf <= 0.4) continue;
    const line = { ...r, x: b.x, y: b.y, w: b.w, h: b.h };
    lines.push(line);
    const title = matcher.add(line);
    // 곡명으로 보이면 바로 아래 줄(작곡가)을 다음에 읽습니다.
    if (title >= 0.7) {
      const below = todo.filter((t) => isBelow(t, line));
      if (below.length) {
        const next = below.reduce((p, q) => (q.y < p.y ? q : p));
        todo.splice(todo.indexOf(next), 1);
        todo.unshift(next);
      }
    }
    found = matcher.result();
    if (isDecided(found)) break;
  }
  return {
    lines: lines.sort((a, b) => a.y - b.y),
    found: found.map((f) => ({ id: f.song.id, score: f.score })),
    total,
    ms: performance.now() - start,
  };
}

self.onmessage = async ({ data: { id, type, image, rows } }) => {
  try {
    if (rows) index = buildIndex(rows);
    self.postMessage({ id, result: type === 'load' ? (await load(), true) : await read(image) });
  } catch (e) {
    self.postMessage({ id, error: String(e?.message ?? e) });
  }
};
