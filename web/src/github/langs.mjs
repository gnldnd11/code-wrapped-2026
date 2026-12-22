// 언어 비율: 저장소별 언어 바이트 비율에 그 저장소의 내 커밋 수를 곱해 더한다.
// 바이트만 쓰면 커밋 몇 개 한 거대한 저장소가 전체를 덮고, 커밋 수만 쓰면 언어를 모른다.

const MAX_LANGS = 8;
const NO_COLOR = '#8A8A8A';

/** @typedef {{ name: string, color: string | null, size: number }} LangEdge */
/** @typedef {{ totalSize: number, edges: LangEdge[] }} RepoLangs */
/** @typedef {[string, number, string]} LangRow  [이름, 백분율(소수 한 자리), '#RRGGBB'] */

/**
 * @param {Map<string, RepoLangs>} langsByRepo  저장소 키 → 언어 구성
 * @param {Map<string, number>} commitsByRepo   저장소 키 → 기간 안 내 커밋 수
 * @returns {LangRow[]}
 */
export function weightLangs(langsByRepo, commitsByRepo) {
  /** @type {Map<string, { w: number, color: string }>} */
  const acc = new Map();
  for (const [repo, n] of commitsByRepo) {
    const l = langsByRepo.get(repo);
    if (!l || !(l.totalSize > 0) || n <= 0) continue;
    for (const e of l.edges) {
      const cur = acc.get(e.name) || { w: 0, color: normColor(e.color) };
      cur.w += (e.size / l.totalSize) * n;
      acc.set(e.name, cur);
    }
  }
  const top = [...acc.entries()].filter(([, v]) => v.w > 0).sort((a, b) => b[1].w - a[1].w).slice(0, MAX_LANGS);
  const tenths = roundToTotal(top.map(([, v]) => v.w), 1000);
  return top
    .map(([name, v], k) => /** @type {LangRow} */ ([name, tenths[k] / 10, v.color]))
    .filter((r) => r[1] > 0)
    .sort((a, b) => b[1] - a[1]);
}

/**
 * 가중치를 정수 합 total 로 나눈다(최대 나머지 방식). 반올림 오차로 합이 99.9 가 되는 것을 막는다.
 * @param {number[]} ws
 * @param {number} total
 * @returns {number[]}
 */
export function roundToTotal(ws, total) {
  const sum = ws.reduce((a, b) => a + b, 0);
  if (!(sum > 0)) return ws.map(() => 0);
  const raw = ws.map((w) => (w / sum) * total);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, k) => [r - out[k], k]).sort((a, b) => b[0] - a[0]);
  for (let i = 0; left > 0 && i < order.length; i++, left--) out[order[i][1]] += 1;
  return out;
}

/**
 * GitHub 언어 색을 '#RRGGBB' 대문자로. 없거나 꼴이 다르면 회색.
 * @param {string | null | undefined} c
 */
function normColor(c) {
  return typeof c === 'string' && /^#[0-9a-f]{6}$/i.test(c) ? c.toUpperCase() : NO_COLOR;
}
