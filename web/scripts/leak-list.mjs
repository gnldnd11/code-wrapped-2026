// 웹 배포본에 절대 들어가면 안 되는 문자열(시험값으로 쓴 실제 자료).
// 대소문자를 가리지 않고 찾는다.
import fs from 'node:fs';

// 목록은 저장소에 두지 않는다(적힌 것 자체가 자료다). scripts/leak-list.local.json 에 문자열 배열로 적으면 읽는다.
// 파일이 없으면 빈 목록이다. SAMPLE 구역 리터럴 검사(sample-literals.mjs)는 목록과 상관없이 돈다.
const LOCAL = new URL('./leak-list.local.json', import.meta.url);
/** @type {string[]} */
export const NEEDLES = fs.existsSync(LOCAL) ? JSON.parse(fs.readFileSync(LOCAL, 'utf8')) : [];

// 자료가 아니라 서비스 자기 주소라서 들어가야 하는 것. 이 문자열 그대로만 빼고 본다.
// (토큰 교환 함수가 허용하는 redirect_uri·Origin 이 이 주소다)
export const ALLOWED = ['wrapped.saegim.studio'];

/**
 * @param {string} text
 * @returns {{ needle: string, at: number }[]}  찾은 자리
 */
export function findLeaks(text) {
  let t = text.toLowerCase();
  for (const a of ALLOWED) t = t.split(a.toLowerCase()).join(' '.repeat(a.length));
  const hits = [];
  for (const n of NEEDLES) {
    const k = t.indexOf(n.toLowerCase());
    if (k >= 0) hits.push({ needle: n, at: k });
  }
  return hits;
}
