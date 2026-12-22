// 빌드한 dist/ 전체와 서버 함수 api/ 에 실제 자료가 하나도 없는지 본다. 하나라도 있으면 실패(종료 코드 1).
//   1. 손으로 적은 목록(leak-list.mjs). 대소문자 가리지 않음
//   2. 본편 SAMPLE 구역의 문자열 리터럴(sample-literals.mjs). 빌드 때마다 본편에서 새로 뽑는다
// npm run build 가 vite build 뒤에 이것을 돌린다. 따로: npm run check:leak
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NEEDLES, ALLOWED, findLeaks } from './leak-list.mjs';
import { sampleLiterals, findLiterals, mask } from './sample-literals.mjs';
import { splitDc } from '../build/dc-split.mjs';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAIN = path.join(web, '..', 'root', 'project', 'Main.dc.html');
const ROOTS = ['dist', 'api'];
const TEXT = new Set(['.html', '.js', '.mjs', '.cjs', '.css', '.json', '.txt', '.svg', '.map', '.webmanifest', '.xml']);
// 글꼴은 npm 패키지에서 그대로 복사한 압축 바이너리라 자료가 들어갈 길이 없다. 그 밖의 바이너리가 생기면 멈춰서 정하게 한다
const BINARY = new Set(['.woff2', '.woff']);

/** @param {string} dir @returns {string[]} */
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const p = path.join(dir, d.name);
    return d.isDirectory() ? walk(p) : [p];
  });
}

const missing = ROOTS.filter((r) => !fs.existsSync(path.join(web, r)));
if (missing.length) {
  console.error('없는 폴더: ' + missing.join(', ') + '. 먼저 npm run build 를 돌린다.');
  process.exit(1);
}

const literals = sampleLiterals(splitDc(fs.readFileSync(MAIN, 'utf8')).script);
const files = ROOTS.flatMap((r) => walk(path.join(web, r)));
let bad = 0, skipped = 0;
for (const f of files) {
  const rel = path.relative(web, f), ext = path.extname(f).toLowerCase();
  if (BINARY.has(ext)) { skipped++; continue; }
  if (!TEXT.has(ext)) { bad++; console.error(`모르는 종류의 파일: ${rel}. 검사할 수 있는 꼴인지 정해 TEXT 나 BINARY 에 넣는다`); continue; }
  const text = fs.readFileSync(f, 'utf8');
  for (const h of findLeaks(text)) { bad++; console.error(`새는 자료: ${rel} 에 "${h.needle}"`); }
  for (const l of findLiterals(text, literals)) { bad++; console.error(`새는 표본 문자열: ${rel} 에 ${mask(l)}`); }
}
console.log(`파일 ${files.length}개(글꼴 ${skipped}개는 건너뜀), 손 목록 ${NEEDLES.length}가지, 표본 리터럴 ${literals.length}가지, 허용 ${ALLOWED.join(', ')}`);
// 실제 자료를 표본에 넣었는데 리터럴이 거의 안 잡히면 뽑는 규칙이 구역 모양을 못 따라간 것이다.
// 공개 저장소의 표본은 가상 인물을 부르는 한 줄이라 리터럴이 없는 것이 정상이다
if (literals.length > 0 && literals.length < 100) {
  console.error('표본 리터럴이 너무 적다. 실제 자료를 넣었는데 이렇게 적으면 SAMPLE 구역 모양이 바뀐 것이다. sample-literals.mjs 를 고친다');
  process.exit(1);
}
if (bad) {
  console.error(`실패: ${bad}곳`);
  process.exit(1);
}
console.log('통과: 새는 자료 없음');
