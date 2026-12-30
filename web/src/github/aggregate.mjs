// 모은 자료(저장소·커밋)를 화면이 쓰는 Person 으로 접는다. 네트워크를 모르는 순수 함수다.
import { periodStart, periodEnd, dayIndex, dayCount, lastDayYMD } from './period.mjs';
import { parseCoAuthors, classifyCoAuthor, selfMatcher } from './coauthors.mjs';
import { weightLangs } from './langs.mjs';

/** @typedef {import('./coauthors.mjs').AiName} AiName */
/** @typedef {import('./langs.mjs').RepoLangs} RepoLangs */
/** @typedef {import('./langs.mjs').LangRow} LangRow */

/**
 * @typedef {Object} RawRepo
 * @property {string} id
 * @property {string} nameWithOwner
 * @property {string} name
 * @property {boolean} isPrivate
 * @property {RepoLangs | null} [langs]
 */
/**
 * @typedef {Object} RawCommit
 * @property {string} oid
 * @property {string} message         메시지 전문(공저 트레일러를 읽으려고)
 * @property {string} authoredDate    ISO 8601
 * @property {number | null} additions
 * @property {number | null} deletions
 * @property {number} parents         부모 수. 2 이상이면 머지
 * @property {string} repo            nameWithOwner
 */
/**
 * @typedef {Object} AggregateInput
 * @property {string} login
 * @property {string | null} [name]   표시 이름. 본인 공저를 거르는 데만 쓴다
 * @property {number} publicRepos
 * @property {boolean} includePrivate
 * @property {RawRepo[]} repos        이번에 훑은 저장소
 * @property {RawCommit[]} commits
 * @property {boolean} partial
 * @property {'rate' | 'time' | null} [stop]  수집이 멈춘 까닭(한도·시간 예산). 모르거나 멈추지 않았으면 null
 * @property {number | null} [rateLimit]  응답에서 본 시간당 한도. 모르면 null
 * @property {Date} now
 */
/**
 * @typedef {Object} PersonU
 * @property {string} login
 * @property {number[]} Y
 * @property {number[]} H
 * @property {[string, number][]} repos
 * @property {number} repoN
 * @property {number} add
 * @property {number} del
 * @property {LangRow[]} langs
 * @property {null | { name: AiName, pct: number, days: number, night: number }} ai
 * @property {null | [string, string, number, number]} big
 * @property {boolean} [topPrivate]  제일 많이 한 저장소가 비공개인가. 남에게 보일 그림에서 이름을 가린다
 */
/**
 * @typedef {Object} PersonT
 * @property {string} login
 * @property {number} publicRepos
 * @property {[string, 'PUBLIC' | 'PRIVATE'][]} repos
 * @property {[string, string, number, number, string][]} commits
 * @property {string} today
 * @property {number} total
 * @property {string[]} todo   메시지에 TODO 류가 든 커밋 'oid 7자  그 줄', 최신순 최대 12
 * @property {Record<string, number>} co
 * @property {boolean} partial
 * @property {'rate' | 'time' | null} stop  다 못 받았을 때 멈춘 까닭. 모르면 null. 캔버스 표본은 늘 null
 * @property {number | null} rate  시간당 API 한도. 모르면 null(터미널이 그 줄을 뺀다)
 */
/** @typedef {{ U: PersonU, T: PersonT }} Person */

/**
 * @typedef {Object} Row  기간 안의 커밋 한 개를 화면 계산에 맞게 편 것
 * @property {string} oid
 * @property {string} repo
 * @property {string} line
 * @property {Date} at
 * @property {number} day
 * @property {number} hour
 * @property {boolean} merge
 * @property {number} add   머지는 0
 * @property {number} del   머지는 0
 * @property {AiName[]} ais
 * @property {string[]} coNames  본인·봇을 뺀 공저 이름
 * @property {string} shownCo    목록에 보일 공저 하나(AI 우선)
 * @property {string} todo       메시지에서 TODO 류가 든 첫 줄. 없으면 ''
 */

const MAX_LOG = 160;
const MAX_TODO = 12;
const MAX_CO = 8;
const NIGHT = new Set([22, 23, 0, 1, 2, 3, 4, 5]);
// TODO 류 낱말. 코드 검색(/search/code)은 브라우저에서 CORS 로 막혀 커밋 메시지에서 찾는다.
// 낱말 단위로만 찾는다(grep -w 와 같다. 앞뒤가 글자·숫자·밑줄이 아니어야 한다). hackathon·임시저장·todos 는 안 잡힌다.
// 본편 Main.dc.html 의 todoRows·터미널 grep 줄과 같은 규칙이다. 앞 경계를 뒤돌아보기로 쓰지 않는 것은 옛 사파리가 못 읽어서다
const TODO_WORD = /(?:^|[^\p{L}\p{N}_])(?:todo|fixme|xxx|hack|임시|hotfix)(?![\p{L}\p{N}_])/iu;
const TRAILER_LINE = /^\s*[\w-]+-by:/i;

/**
 * @param {AggregateInput} input
 * @returns {Person}
 */
export function aggregate(input) {
  const repos = input.repos.filter((r) => input.includePrivate || !r.isPrivate);
  const rows = toRows(input, new Set(repos.map((r) => r.nameWithOwner)));
  return { U: buildU(input, rows, repos), T: buildT(input, rows, repos) };
}

/**
 * 기간 안, 보이는 저장소의 커밋만 남겨 최신순 Row 로.
 * @param {AggregateInput} input
 * @param {Set<string>} repoKeys
 * @returns {Row[]}
 */
function toRows(input, repoKeys) {
  const start = periodStart(), end = periodEnd(input.now);
  const isSelf = selfMatcher(input.login, input.name);
  /** @type {Row[]} */
  const rows = [];
  for (const c of pickHome(input.commits.filter((x) => repoKeys.has(x.repo)))) {
    const at = new Date(c.authoredDate);
    if (at >= start && at < end) rows.push(toRow(c, at, isSelf));
  }
  return rows.sort((a, b) => b.at.getTime() - a.at.getTime());
}

/**
 * 같은 oid 가 여러 저장소에 있으면(서브트리로 합친 저장소, 미러) 한 번만 세고 한 저장소에 둔다.
 * 커밋이 적은 저장소 쪽에 둔다. 작은 저장소를 큰 저장소에 합친 경우 그 커밋의 본래 자리는 작은 쪽이다.
 * 같으면 이름순. 어느 저장소를 먼저 받았는지(네트워크 순서)로 결과가 바뀌지 않게 한다.
 * 한 저장소 안의 중복(구간 경계에서 두 번 받은 것)도 여기서 사라진다.
 * @param {RawCommit[]} commits
 * @returns {RawCommit[]}
 */
function pickHome(commits) {
  /** @type {Map<string, Set<string>>} */
  const oidsOf = new Map();
  for (const c of commits) {
    const s = oidsOf.get(c.repo) || new Set();
    oidsOf.set(c.repo, s.add(c.oid));
  }
  const size = (/** @type {string} */ r) => (oidsOf.get(r) || new Set()).size;
  const before = (/** @type {string} */ a, /** @type {string} */ b) => size(a) < size(b) || (size(a) === size(b) && a < b);
  /** @type {Map<string, RawCommit>} */
  const home = new Map();
  for (const c of commits) {
    const cur = home.get(c.oid);
    if (!cur || before(c.repo, cur.repo)) home.set(c.oid, c);
  }
  return [...home.values()];
}

/**
 * @param {RawCommit} c
 * @param {Date} at
 * @param {(t: import('./coauthors.mjs').Trailer) => boolean} isSelf
 * @returns {Row}
 */
function toRow(c, at, isSelf) {
  const merge = c.parents > 1;
  const co = parseCoAuthors(c.message).map((t) => ({ t, k: classifyCoAuthor(t, isSelf) })).filter((x) => x.k.kind !== 'skip');
  /** @type {AiName[]} */
  const ais = [];
  for (const x of co) if (x.k.kind === 'ai' && !ais.includes(x.k.ai)) ais.push(x.k.ai);
  const shown = co.find((x) => x.k.kind === 'ai') || co[0];
  return {
    oid: c.oid, repo: c.repo, line: c.message.split('\n')[0].trim(), at,
    day: dayIndex(at), hour: at.getHours(), merge,
    add: merge ? 0 : c.additions || 0, del: merge ? 0 : c.deletions || 0,
    ais, coNames: co.map((x) => x.t.name), shownCo: shown ? shown.t.name : '',
    todo: merge ? '' : todoLine(c.message),
  };
}

/**
 * 메시지에서 TODO 류 낱말이 든 첫 줄. 트레일러 줄(Co-authored-by 등)은 보지 않는다.
 * @param {string} message
 * @returns {string}
 */
export function todoLine(message) {
  const hit = message.split('\n').find((l) => !TRAILER_LINE.test(l) && TODO_WORD.test(l));
  return hit ? hit.replace(/\s+/g, ' ').trim().slice(0, 120) : '';
}

/**
 * @param {AggregateInput} input
 * @param {Row[]} rows
 * @param {RawRepo[]} repos
 * @returns {PersonU}
 */
function buildU(input, rows, repos) {
  const Y = new Array(dayCount(input.now)).fill(0), H = new Array(24).fill(0);
  let add = 0, del = 0;
  /** @type {Row | null} */
  let big = null;
  for (const r of rows) {
    Y[r.day] += 1;
    H[r.hour] += 1;
    add += r.add;
    del += r.del;
    if (!r.merge && r.add + r.del > (big ? big.add + big.del : 0)) big = r;
  }
  const counts = countByRepo(rows);
  const named = repoRows(counts, repos);
  const top = repos.find((r) => named[0] && [r.name, r.nameWithOwner].includes(named[0][0]) && counts.get(r.nameWithOwner) === named[0][1]);
  const langsByRepo = new Map(repos.filter((r) => r.langs).map((r) => [r.nameWithOwner, /** @type {RepoLangs} */ (r.langs)]));
  return {
    login: input.login, Y, H, repos: named, repoN: named.length, add, del,
    langs: weightLangs(langsByRepo, counts), ai: aiSummary(rows),
    big: big ? [big.oid.slice(0, 8), big.line, big.add, big.del] : null,
    topPrivate: !!top && top.isPrivate,
  };
}

/**
 * @param {AggregateInput} input
 * @param {Row[]} rows
 * @param {RawRepo[]} repos
 * @returns {PersonT}
 */
function buildT(input, rows, repos) {
  return {
    login: input.login,
    publicRepos: input.publicRepos,
    repos: repos.map((r) => [r.nameWithOwner, r.isPrivate ? 'PRIVATE' : 'PUBLIC']),
    commits: rows.slice(0, MAX_LOG).map((r) => [r.oid.slice(0, 8), r.line, r.add, r.del, r.shownCo]),
    today: lastDayYMD(input.now),
    total: rows.length,
    todo: rows.filter((r) => r.todo).slice(0, MAX_TODO).map((r) => `${r.oid.slice(0, 7)}  ${r.todo}`),
    co: topCo(rows),
    partial: input.partial,
    stop: input.stop ?? null,
    rate: input.rateLimit ?? null,
  };
}

/**
 * @param {Row[]} rows
 * @returns {Map<string, number>}
 */
function countByRepo(rows) {
  const m = new Map();
  for (const r of rows) m.set(r.repo, (m.get(r.repo) || 0) + 1);
  return m;
}

/**
 * [이름, 커밋 수] 많은 순. 짧은 이름이 겹치는 것만 owner/name 으로.
 * @param {Map<string, number>} counts
 * @param {RawRepo[]} repos
 * @returns {[string, number][]}
 */
function repoRows(counts, repos) {
  const byKey = new Map(repos.map((r) => [r.nameWithOwner, r]));
  const keys = [...counts.keys()].filter((k) => byKey.has(k));
  const short = (/** @type {string} */ k) => /** @type {RawRepo} */ (byKey.get(k)).name;
  const dup = new Map();
  for (const k of keys) dup.set(short(k).toLowerCase(), (dup.get(short(k).toLowerCase()) || 0) + 1);
  return keys
    .map((k) => /** @type {[string, number]} */ ([dup.get(short(k).toLowerCase()) > 1 ? k : short(k), counts.get(k) || 0]))
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
}

/**
 * AI 공저 요약. AI 공저 커밋이 없으면 null.
 * pct 는 반올림이 0 이 되어도 1 로 둔다(AI 이름이 나오는데 0% 로 보이지 않게).
 * @param {Row[]} rows
 */
function aiSummary(rows) {
  /** @type {Map<AiName, number>} */
  const per = new Map();
  const days = new Set();
  let n = 0, night = 0;
  for (const r of rows) {
    if (!r.ais.length) continue;
    n += 1;
    days.add(r.day);
    if (NIGHT.has(r.hour)) night += 1;
    for (const a of r.ais) per.set(a, (per.get(a) || 0) + 1);
  }
  if (!n) return null;
  const name = [...per.entries()].sort((a, b) => b[1] - a[1])[0][0];
  return { name, pct: Math.min(100, Math.max(1, Math.round((n * 100) / rows.length))), days: days.size, night };
}

/**
 * 공저 이름별 커밋 수, 많은 순 최대 8.
 * @param {Row[]} rows
 * @returns {Record<string, number>}
 */
function topCo(rows) {
  /** @type {Map<string, number>} */
  const m = new Map();
  for (const r of rows) for (const n of r.coNames) m.set(n, (m.get(n) || 0) + 1);
  /** @type {Record<string, number>} */
  const out = {};
  for (const [n, v] of [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, MAX_CO)) out[n] = v;
  return out;
}

/**
 * 기간 안에 든 커밋이 하나라도 있는 저장소 키. 언어를 물을 저장소를 고를 때 쓴다.
 * @param {RawCommit[]} commits
 * @param {Date} now
 * @returns {Set<string>}
 */
export function reposWithPeriodCommits(commits, now) {
  const start = periodStart(), end = periodEnd(now);
  const out = new Set();
  for (const c of commits) {
    const at = new Date(c.authoredDate);
    if (at >= start && at < end) out.add(c.repo);
  }
  return out;
}
