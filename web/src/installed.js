// /installed: GitHub App 설치를 마친 뒤 GitHub 이 보내 주는 페이지.
// 원래 창에 끝났다고 알리고(같은 출처의 BroadcastChannel), 이 창을 닫아 본다(스크립트로 연 창만 닫힌다).
import { INSTALL_CHANNEL } from './install.js';

/** @param {HTMLElement} root @param {Window} [win] */
export function showInstalled(root, win = window) {
  const box = win.document.createElement('div');
  box.style.cssText = "position:absolute;inset:0;background:#0A0A0A;color:#FFFFFF;display:flex;flex-direction:column;justify-content:center;gap:14px;padding:0 28px;font-family:'JetBrains Mono','Noto Sans KR',monospace";
  const ok = win.document.createElement('div');
  ok.style.cssText = 'font-size:13px;font-weight:700;color:#2EE66B';
  ok.textContent = '[  OK  ] github app installed';
  const msg = win.document.createElement('div');
  msg.style.cssText = "font-family:'Noto Sans KR',sans-serif;font-size:20px;font-weight:700;line-height:1.5;word-break:keep-all";
  msg.textContent = '설치를 마쳤습니다. 이 창을 닫고 원래 화면으로 돌아가 주세요.';
  box.append(ok, msg);
  root.replaceChildren(box);
  if (typeof win.BroadcastChannel === 'function') {
    const ch = new win.BroadcastChannel(INSTALL_CHANNEL);
    ch.postMessage('installed');
    ch.close();
  }
  win.setTimeout(() => win.close(), 800);
}
