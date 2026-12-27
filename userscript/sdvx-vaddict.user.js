// ==UserScript==
// @name         SDVX Charts: Update VADDICT
// @namespace    https://nuclyee72.github.io/SDVXtools/
// @version      1.0.0
// @description  Runs the official VADDICT update after you tap "Update VADDICT" in SDVX Charts. Continues by itself after login.
// @match        https://p.eagate.573.jp/game/sdvx/*
// @run-at       document-idle
// @noframes
// @grant        none
// @downloadURL  https://nuclyee72.github.io/SDVXtools/userscript/sdvx-vaddict.user.js
// @updateURL    https://nuclyee72.github.io/SDVXtools/userscript/sdvx-vaddict.user.js
// ==/UserScript==

// 앱의 'Update VADDICT'로 들어왔을 때만 VADDICT 공식 갱신 코드를 실행합니다.
// 아이디·비밀번호·쿠키는 읽거나 저장하지 않습니다. 저장하는 것은 버튼을 누른 시각뿐입니다.
(() => {
  const PROFILE = '/game/sdvx/vii/playdata/profile/index.html';
  const UPDATER = 'https://vaddict.b35.jp/regist_nabla.js'; // VADDICT 공식 북마클릿이 부르는 파일
  const KEY = 'sdvx-charts-vaddict';
  const LIMIT = 10 * 60 * 1000; // 버튼을 누른 뒤 이 시간 안에 로그인하면 이어서 실행

  const clear = () => localStorage.removeItem(KEY);
  if (new URLSearchParams(location.search).get('vaddict') === '1') {
    localStorage.setItem(KEY, JSON.stringify({ at: Date.now(), asked: false }));
    history.replaceState(null, '', location.pathname); // 새로고침으로 다시 실행되지 않게
  }

  let job;
  try { job = JSON.parse(localStorage.getItem(KEY)); } catch { /* 아래에서 정리 */ }
  if (!job) return;
  if (!(Date.now() - job.at < LIMIT)) return clear();

  const loggedOut = document.body.textContent.includes('ログインが必要です');
  if (loggedOut) {
    if (job.asked) return; // 로그인하지 않고 돌아왔으면 다시 보내지 않음
    localStorage.setItem(KEY, JSON.stringify({ ...job, asked: true }));
    const link = document.querySelector('#error a[href*="/gate/p/login.html"]');
    location.href = link ? link.href : `/gate/p/login.html?path=${PROFILE}`;
    return;
  }
  if (location.pathname !== PROFILE) { // 로그인 뒤 다른 SDVX 페이지로 돌아온 경우
    location.replace(PROFILE);
    return;
  }

  clear();
  const s = document.createElement('script');
  s.src = UPDATER;
  s.onerror = () => alert('Could not load the VADDICT updater. Please try again later.');
  document.head.append(s);
})();
