// 즐겨찾기(곡)와 최근 본 채보를 이 기기에 저장합니다.
const MAX_RECENT = 30;

function load(key, fallback) {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* 저장 공간을 못 쓰면 이번 실행에서만 유지 */ }
}

let favorites = load('favorites', []); // 곡 ID, 최근에 추가한 순서
let recent = load('recent', []); // [곡 ID, 난이도 문자], 최근에 본 순서

export const getFavorites = () => favorites;
export const getRecent = () => recent;
export const isFavorite = (id) => favorites.includes(id);

export function toggleFavorite(id) {
  const on = !isFavorite(id);
  favorites = favorites.filter((f) => f !== id);
  if (on) favorites.unshift(id);
  save('favorites', favorites);
  return on;
}
export function addRecent(id, code) {
  recent = [[id, code], ...recent.filter(([i, c]) => i !== id || c !== code)].slice(0, MAX_RECENT);
  save('recent', recent);
}
export function removeRecent(id, code) {
  recent = recent.filter(([i, c]) => i !== id || c !== code);
  save('recent', recent);
}
export function clearRecent() {
  recent = [];
  save('recent', recent);
}
export const getSetting = (key, fallback) => load(key, fallback);
export const setSetting = save;
