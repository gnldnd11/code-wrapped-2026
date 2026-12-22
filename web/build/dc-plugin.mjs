// 빌드 때 캔버스 본편을 읽어 웹 모듈로 바꾸는 Vite 플러그인.
//   import { template, defineComponent } from 'virtual:dc-main'
//   index.html 의 <!-- dc:helmet --> 자리에 helmet 의 style 을 넣는다(head 에 한 번만). 글꼴 link 는 빼고 src/fonts.js 가 싣는다.
// 웹으로 나가는 두 조각(모듈·helmet)에 실제 자료가 남았으면 빌드를 멈춘다. 빌드 뒤 scripts/check-leak.mjs 가 출력물 전체를 한 번 더 본다.
import fs from 'node:fs';
import { splitDc, cutSample, dcModule, webHelmet } from './dc-split.mjs';
import { findLeaks } from '../scripts/leak-list.mjs';
import { sampleLiterals, findLiterals } from '../scripts/sample-literals.mjs';

const ID = 'virtual:dc-main';
const RESOLVED = '\0' + ID;
const HELMET_MARK = '<!-- dc:helmet -->';

/**
 * 손 목록과 SAMPLE 리터럴로 본다. 찾은 리터럴 자체는 오류 문구에 적지 않는다(수만 적는다)
 * @param {string} text
 * @param {string[]} literals
 * @returns {string}  비면 깨끗하다
 */
function leakReport(text, literals) {
  const hand = findLeaks(text).map((h) => h.needle);
  const lit = findLiterals(text, literals).length;
  return [hand.length ? hand.join(', ') : '', lit ? `표본 리터럴 ${lit}개` : ''].filter(Boolean).join(' / ');
}

/**
 * @param {{ file: string }} opts  Main.dc.html 절대 경로
 * @returns {import('vite').Plugin}
 */
export function dcPlugin({ file }) {
  const read = () => splitDc(fs.readFileSync(file, 'utf8'));
  return {
    name: 'dc-main',
    resolveId(id) {
      return id === ID ? RESOLVED : null;
    },
    load(id) {
      if (id !== RESOLVED) return null;
      this.addWatchFile(file);
      const part = read();
      const code = dcModule({ template: part.template, script: cutSample(part.script) });
      const leak = leakReport(code, sampleLiterals(part.script));
      if (leak) this.error('실제 자료가 웹 모듈에 남았다: ' + leak);
      return code;
    },
    transformIndexHtml(html) {
      if (!html.includes(HELMET_MARK)) throw new Error('index.html 에 ' + HELMET_MARK + ' 자리가 없다');
      const part = read();
      const helmet = webHelmet(part.helmet);
      const leak = leakReport(helmet, sampleLiterals(part.script));
      if (leak) throw new Error('실제 자료가 helmet 에 남았다: ' + leak);
      return html.replace(HELMET_MARK, () => helmet);
    },
  };
}
