// 자동 인식: 네모 안을 지켜보다가 곡이 확정되면 알려 줍니다.
const W = 48, H = 32;
const FLAT = 10; // 명암 차이가 이보다 작으면 볼 것이 없는 화면
const MOVING = 32; // 직전과 이보다 많이 다르면 크게 움직이는 중(손떨림은 통과)
const MAX_SKIP = 2; // 배경이 계속 움직여도 이만큼 넘긴 뒤에는 읽어 봅니다.
const TICK_MS = 150; // 화면을 살피는 간격
const REST = 0.35; // 읽는 데 걸린 시간 중 이만큼만 쉽니다(발열 조절).
const SAME_MS = 600; // 이미 보여 준 곡이 그대로 있으면 천천히 확인합니다.
const HINT_MS = 10_000, PAUSE_MS = 60_000, FORGET_MS = 8_000;

const canvas = document.createElement('canvas');
canvas.width = W; canvas.height = H;
const g = canvas.getContext('2d', { willReadFrequently: true });

function thumbnail(draw) {
  draw(g, W, H);
  const { data } = g.getImageData(0, 0, W, H);
  const out = new Float32Array(W * H);
  for (let i = 0; i < out.length; i++) out[i] = data[i * 4] * 0.3 + data[i * 4 + 1] * 0.59 + data[i * 4 + 2] * 0.11;
  return out;
}
function contrast(t) {
  const m = t.reduce((a, b) => a + b, 0) / t.length;
  return Math.sqrt(t.reduce((a, b) => a + (b - m) ** 2, 0) / t.length);
}
const diff = (a, b) => (a && b ? a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length : Infinity);

// canRun: 지금 인식해도 되는지, draw: 네모 안을 작은 캔버스에 그리기, read: 인식, onFound: 확정된 곡, onState: 안내 상태
export function createAuto({ canRun, draw, read, onFound, onState }) {
  let on = false, timer, last = null, since = 0;
  let skipped = 0, known = null, knownAt = 0; // 이미 보여 준 곡은 다시 띄우지 않습니다.
  let state = '';
  const setState = (s) => { if (s !== state) onState(state = s); };
  const restart = () => { since = performance.now(); setState(''); };

  async function tick() {
    if (!on || state === 'paused') return;
    let wait = TICK_MS;
    try {
      if (!canRun()) { // 창을 보는 동안은 방금 본 곡을 잊지 않습니다. 닫자마자 또 뜨지 않게.
        restart(); last = null; knownAt = performance.now();
        return;
      }
      const now = performance.now();
      const view = thumbnail(draw);
      const steady = diff(view, last) < MOVING;
      last = view;
      if (known && now - knownAt > FORGET_MS) known = null;
      if (now - since > PAUSE_MS) { setState('paused'); return; }
      if (now - since > HINT_MS) setState('hint');
      if (contrast(view) < FLAT) return;
      if (!steady && skipped++ < MAX_SKIP) return;
      skipped = 0;

      const out = await read();
      wait = Math.max(TICK_MS, (performance.now() - now) * REST);
      if (known && out.found[0]?.id === known) knownAt = performance.now(); // 흐리게라도 같은 곡이 계속 보이는 중
      if (!on || !canRun() || !out.decided) return; // 읽는 사이에 창이 열렸거나 확실하지 않음
      const id = out.found[0].id, same = id === known;
      known = id; knownAt = performance.now();
      restart();
      if (same) wait = Math.max(wait, SAME_MS);
      else onFound(out);
    } catch (e) {
      console.warn(e);
      wait = 2000;
    } finally {
      clearTimeout(timer);
      if (on && state !== 'paused') timer = setTimeout(tick, wait);
    }
  }

  return {
    set(value) {
      on = value; clearTimeout(timer); restart(); last = null; known = null;
      if (on) tick();
    },
    resume() { if (on && state === 'paused') { restart(); tick(); } },
    // 직접 찍어 찾은 곡도 창을 닫자마자 다시 뜨지 않게 합니다.
    seen(id) { known = id; knownAt = performance.now(); },
  };
}
