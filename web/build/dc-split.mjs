// 캔버스 본편(Main.dc.html)을 웹이 쓸 세 조각으로 나눈다.
//   helmet   head 에 넣을 글꼴 link 와 style(웹은 webHelmet 으로 글꼴 link 를 뺀다)
//   template <x-dc> 안의 템플릿(helmet 뺌)
//   script   class Component extends DCLogic { ... }
// 스크립트의 SAMPLE 구역(실제 한 사람의 자료)은 cutSample 로 잘라 낸다.

export const SAMPLE_BEGIN = '/* SAMPLE:BEGIN */';
export const SAMPLE_END = '/* SAMPLE:END */';
const SAMPLE_STUB = 'sample() { return null; }';

/**
 * @param {string} text
 * @param {string} open
 * @param {string} close
 * @returns {string} open 과 close 사이. 둘 중 하나라도 없으면 던진다
 */
function between(text, open, close) {
  const a = text.indexOf(open);
  const b = text.indexOf(close, a + open.length);
  if (a < 0 || b < 0) throw new Error(`본편에서 ${open} ... ${close} 를 찾지 못했다`);
  return text.slice(a + open.length, b);
}

/**
 * @param {string} html  Main.dc.html 전체
 * @returns {{ helmet: string, template: string, script: string }}
 */
export function splitDc(html) {
  const xdc = between(html, '<x-dc>', '</x-dc>');
  const helmet = between(xdc, '<helmet>', '</helmet>').trim();
  const template = xdc.replace(/<helmet>[\s\S]*?<\/helmet>/, '').trim();
  const m = html.match(/<script type="text\/x-dc" data-dc-script[^>]*>([\s\S]*?)<\/script>/);
  if (!m) throw new Error('본편에서 data-dc-script 를 찾지 못했다');
  const script = m[1].trim();
  if (!/^class Component extends DCLogic \{/.test(script)) throw new Error('컴포넌트 스크립트가 class Component extends DCLogic 로 시작하지 않는다');
  return { helmet, template, script };
}

// 캔버스 원본 helmet 의 Google Fonts link. 웹은 같은 글꼴을 직접 싣는다(src/fonts.js)
const GOOGLE_FONT_LINK = /<link\b[^>]*\bhref="https:\/\/fonts\.(?:googleapis|gstatic)\.com[^"]*"[^>]*>\s*/g;

/**
 * 웹 head 에 넣을 helmet. Google Fonts link 를 뺀다. 빼고도 Google 주소가 남으면 던진다(CSP 가 막는다)
 * @param {string} helmet
 * @returns {string}
 */
export function webHelmet(helmet) {
  const out = helmet.replace(GOOGLE_FONT_LINK, '');
  if (/fonts\.(?:googleapis|gstatic)\.com/.test(out)) throw new Error('helmet 에 Google Fonts 주소가 남았다');
  return out;
}

/**
 * SAMPLE 구역을 sample() { return null; } 로 바꾼다. 구역이 없거나 둘 이상이면 던진다(조용히 넘어가면 실제 자료가 샌다).
 * @param {string} script
 * @returns {string}
 */
export function cutSample(script) {
  const a = script.indexOf(SAMPLE_BEGIN);
  const b = script.indexOf(SAMPLE_END);
  if (a < 0 || b < a) throw new Error('SAMPLE 구역 표시를 찾지 못했다');
  if (script.indexOf(SAMPLE_BEGIN, a + 1) >= 0 || script.indexOf(SAMPLE_END, b + 1) >= 0) throw new Error('SAMPLE 구역이 둘 이상이다');
  return script.slice(0, a) + SAMPLE_STUB + script.slice(b + SAMPLE_END.length);
}

/**
 * 브라우저에서 import 할 모듈 본문. 런타임 eval 없이 컴포넌트 클래스를 만들 수 있게 함수로 감싼다.
 * @param {{ template: string, script: string }} part  script 는 이미 SAMPLE 을 자른 것
 * @returns {string}
 */
export function dcModule({ template, script }) {
  return `export const template = ${JSON.stringify(template)};\n`
    + `export function defineComponent(DCLogic) {\n${script}\nreturn Component;\n}\n`;
}
