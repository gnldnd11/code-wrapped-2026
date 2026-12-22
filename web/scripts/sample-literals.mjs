// 본편 SAMPLE 구역(실제 한 사람의 자료)의 문자열 리터럴을 뽑는다. 빌드한 배포물에는 이 가운데 하나도 없어야 한다.
// 손으로 적은 목록(leak-list.mjs)이 놓친 저장소 이름·커밋 메시지·커밋 해시까지 잡으려는 것이다.
// 이 목록은 빌드 도구(node) 안에서만 쓴다. 파일로 적거나 번들에 넣지 않고, 찾은 것도 가려서만 보인다.
import { SAMPLE_BEGIN, SAMPLE_END } from '../build/dc-split.mjs';

const MIN_LEN = 8;
const LITERAL = /"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'/g;

// 자료가 아니라 흔한 낱말이라 앱 어디에나 나올 수 있는 것. 표본에 든 것을 실제로 보고 골랐다
const COMMON = [
  /^(?:JavaScript|TypeScript|Python|Java|Kotlin|Swift|Shell|HTML|CSS|SCSS|Dockerfile|Makefile|Jupyter Notebook|Objective-C|PowerShell|Batchfile|Vue|Svelte|Astro|MDX|Go|Rust|Ruby|PHP|Dart|C\+\+|C#)$/,
  /^Claude(?: (?:Code|Opus|Sonnet|Haiku|Fable)(?: [\d.]+)?)?(?: \(1M context\))?$/, // AI 모델 이름
  /^\d{4}-\d{2}-\d{2}$/, // 날짜
  /^#[0-9a-f]{3,8}$/i, // 색
  /^[\d.,\s+-]+$/, // 숫자
];

/**
 * @param {string} script  data-dc-script 본문(splitDc 의 script)
 * @returns {string[]}  길이 8 이상, 흔한 낱말을 뺀 리터럴. 중복 없음
 */
export function sampleLiterals(script) {
  const a = script.indexOf(SAMPLE_BEGIN), b = script.indexOf(SAMPLE_END);
  if (a < 0 || b < a) throw new Error('SAMPLE 구역 표시를 찾지 못했다');
  const region = script.slice(a, b);
  const out = new Set();
  for (const m of region.matchAll(LITERAL)) {
    const v = unquote(m[1] ?? m[2], m[1] !== undefined);
    if (v.length >= MIN_LEN && !COMMON.some((re) => re.test(v))) out.add(v);
  }
  return [...out];
}

/**
 * 따옴표 안 그대로를 실제 문자열로. JSON 꼴이 아니면 받은 그대로 둔다.
 * @param {string} raw
 * @param {boolean} double
 */
function unquote(raw, double) {
  if (!raw.includes('\\')) return raw;
  if (!double) return raw.replace(/\\(['\\])/g, '$1');
  try {
    return JSON.parse('"' + raw + '"');
  } catch {
    return raw; // JSON 에 없는 이스케이프(\x 등). 날것으로 찾는다
  }
}

/**
 * 배포물 본문에서 리터럴을 찾는다. 번들러가 한글을 \uXXXX 로, 따옴표를 \" 로 적어도 잡히게 한 벌 풀어서 함께 본다.
 * @param {string} text
 * @param {string[]} literals
 * @returns {string[]}  찾은 리터럴
 */
export function findLiterals(text, literals) {
  const hay = text.includes('\\') ? text + '\n' + text.replace(/\\u([0-9a-fA-F]{4})|\\(["'`\\/])/g, (_, h, c) => (h ? String.fromCharCode(parseInt(h, 16)) : c)) : text;
  return literals.filter((l) => hay.includes(l));
}

/**
 * 찾은 것을 알릴 때 쓰는 가린 꼴. 실제 자료를 로그에 다시 적지 않는다
 * @param {string} s
 */
export function mask(s) {
  return s.slice(0, 2) + '*'.repeat(Math.min(6, s.length - 2)) + ` (${s.length}자)`;
}
