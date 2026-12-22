// 집계 기간과 로컬 날짜 계산.
// "로컬" 은 실행 환경(브라우저)의 시간대다. Date 의 getFullYear/getMonth/getDate/getHours 만 쓴다.
// 기간은 로컬 2026-01-01 00:00 부터 오늘 끝(내일 00:00 직전)까지. 해를 넘기면 12-31 까지로 자른다.

export const YEAR = 2026;
const DAY_MS = 86400000;

/** 기간 시작: 로컬 1월 1일 0시 */
export function periodStart() {
  return new Date(YEAR, 0, 1);
}

/**
 * 기간 끝(배타): 오늘 다음 날 0시. 단 이듬해 1월 1일을 넘지 않는다.
 * @param {Date} now
 */
export function periodEnd(now) {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const cap = new Date(YEAR + 1, 0, 1);
  return next < cap ? next : cap;
}

/**
 * 1월 1일을 0 으로 한 로컬 날짜 번호.
 * 날짜 성분만 UTC 로 옮겨 빼므로 서머타임으로 하루가 23·25시간인 날에도 어긋나지 않는다.
 * @param {Date} d
 */
export function dayIndex(d) {
  const utc = Date.UTC(d.getFullYear(), d.getMonth(), d.getDate());
  return Math.round((utc - Date.UTC(YEAR, 0, 1)) / DAY_MS);
}

/**
 * 기간의 날 수(오늘 포함). 화면의 Y 배열 길이다.
 * @param {Date} now
 */
export function dayCount(now) {
  const lastMoment = new Date(periodEnd(now).getTime() - 1);
  return Math.max(0, dayIndex(lastMoment) + 1);
}

/**
 * 로컬 날짜 'YYYY-MM-DD'
 * @param {Date} d
 */
export function localYMD(d) {
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/**
 * 기간의 마지막 날 'YYYY-MM-DD'
 * @param {Date} now
 */
export function lastDayYMD(now) {
  return localYMD(new Date(periodEnd(now).getTime() - 1));
}

/**
 * 로컬 달 경계 목록. 1월 1일부터 기간 끝이 든 달까지, 각 달의 [시작, 다음 달 시작).
 * history 를 달별로 나눠 셀 때 쓴다.
 * @param {Date} now
 * @returns {{ from: Date, to: Date }[]}
 */
export function monthRanges(now) {
  const end = periodEnd(now);
  /** @type {{ from: Date, to: Date }[]} */
  const out = [];
  for (let m = 0; m < 12; m++) {
    const from = new Date(YEAR, m, 1);
    if (from >= end) break;
    out.push({ from, to: new Date(YEAR, m + 1, 1) });
  }
  return out;
}
