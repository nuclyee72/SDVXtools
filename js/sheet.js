// 아래에서 올라오는 시트: 열기, 손잡이로 끌어 내리기, 폰의 뒤로가기로 닫기
const stack = []; // 열려 있는 시트(마지막이 맨 위)
const hooks = new Map();
const CLOSE_MS = 220;

export const isOpen = (el) => stack.includes(el);
export const anyOpen = () => stack.length > 0;
let changed = () => {};
export const onChange = (fn) => { changed = fn; }; // 시트가 열리거나 닫힐 때

export function setup(el, onClose = () => {}) {
  hooks.set(el, onClose);
  el.querySelector('.close').onclick = () => close(el);
  el.addEventListener('click', (e) => { if (e.target === el) close(el); }); // 시트 바깥
  el.addEventListener('cancel', (e) => { if (e.target === el) { e.preventDefault(); close(el); } });
  el.addEventListener('close', () => { if (isOpen(el) && !el.open) close(el); }); // 브라우저가 직접 닫은 경우
  drag(el);
}

// replace가 있으면 그 시트 자리를 이어받습니다(결과 → 검색).
export function open(el, replace) {
  if (isOpen(el)) return;
  clearTimeout(el.closing);
  el.classList.remove('closing');
  el.style.transform = '';
  if (el.open) el.close();
  if (replace && stack.at(-1) === replace) {
    stack.splice(-1, 1, el);
    replace.close();
    hooks.get(replace)();
  } else {
    stack.push(el);
    history.pushState({ depth: stack.length }, '');
  }
  el.showModal();
  changed();
}

export function close(el, fromHistory = false) {
  const i = stack.indexOf(el);
  if (i < 0) return;
  stack.splice(i, 1);
  el.classList.add('closing');
  el.style.transform = 'translateY(100%)';
  el.closing = setTimeout(() => el.close(), CLOSE_MS);
  hooks.get(el)();
  changed();
  if (!fromHistory && (history.state?.depth ?? 0) > stack.length) history.back();
}

if (history.state?.depth) history.replaceState(null, ''); // 시트가 열린 채 새로고침한 경우
window.addEventListener('popstate', () => {
  const depth = history.state?.depth ?? 0;
  while (stack.length > depth) close(stack.at(-1), true);
});

function drag(el) {
  const bar = el.querySelector('.grab');
  let from = null, dy = 0, lastY = 0, lastT = 0, speed = 0;
  bar.onpointerdown = (e) => {
    if (e.button || e.target.closest('button, a, input')) return;
    from = lastY = e.clientY; lastT = e.timeStamp; dy = speed = 0;
    bar.setPointerCapture(e.pointerId);
    el.classList.add('dragging');
  };
  bar.onpointermove = (e) => {
    if (from === null) return;
    dy = Math.max(0, e.clientY - from);
    speed = (e.clientY - lastY) / Math.max(1, e.timeStamp - lastT);
    lastY = e.clientY; lastT = e.timeStamp;
    el.style.transform = `translateY(${dy}px)`;
  };
  const end = (e) => {
    if (from === null) return;
    from = null;
    el.classList.remove('dragging');
    const flick = speed > 0.6 && dy > 24 && e.timeStamp - lastT < 80;
    if (e.type === 'pointerup' && (dy > el.offsetHeight * 0.22 || flick)) close(el);
    else el.style.transform = '';
  };
  bar.onpointerup = end;
  bar.onpointercancel = end;
}
