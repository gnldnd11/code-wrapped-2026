// 브라우저 안에서 도는 GitHub 자료 수집기의 입구.
// 사용자 토큰으로 api.github.com 만 부르고, 모은 것을 서버로 보내지 않는다.
// 순서: 저장소 찾기 → 커밋 훑기 → 언어 → 집계(순수 함수). TODO 는 받은 커밋 메시지에서 집계가 고른다.
import { createContext, graphql, withRetries, timeLeft, abortReason } from './client.mjs';
import { VIEWER_HEAD, LANGUAGES } from './queries.mjs';
import { discoverRepos } from './discover.mjs';
import { scanHistory } from './history.mjs';
import { aggregate, reposWithPeriodCommits } from './aggregate.mjs';

/** @typedef {import('./aggregate.mjs').Person} Person */
/** @typedef {import('./discover.mjs').OnProgress} OnProgress */
/** @typedef {import('./discover.mjs').Repo} Repo */
/** @typedef {import('./langs.mjs').RepoLangs} RepoLangs */
/**
 * @typedef {Object} CollectOptions
 * @property {boolean} includePrivate  false 면 비공개 저장소의 history·언어를 묻지 않는다.
 *   단 기여 저장소 목록(contributionsCollection)은 토큰이 볼 수 있는 비공개까지 받아 온 뒤 discover 에서 거른다
 * @property {OnProgress} [onProgress]
 * @property {AbortSignal} [signal]
 * @property {number} [budgetMs]       전체 시간 예산(기본 120초). 넘으면 그때까지로 partial
 * @property {number} [concurrency]    커밋 훑기 일꾼 수(기본 6)
 * @property {Date} [now]              시험용
 * @property {(url: string, init: RequestInit) => Promise<Response>} [fetch]  시험용
 */
/**
 * @typedef {import('./client.mjs').Stats & { ms: number, repos: number, failedRepos: number, stop: 'rate' | 'time' | null }} CollectStats
 */

const LANG_CHUNK = 50;

/**
 * 로그인 직후 가벼운 확인 한 번
 * @param {string} token
 * @param {{ signal?: AbortSignal, fetch?: CollectOptions['fetch'] }} [opts]
 * @returns {Promise<{ login: string, id: string, publicRepos: number }>}
 */
export async function viewerHead(token, opts = {}) {
  const ctx = createContext(token, { ...opts, budgetMs: 30000 });
  try {
    const { data } = await withRetries(ctx, () => graphql(ctx, VIEWER_HEAD));
    const v = /** @type {{ login: string, id: string, repositories?: { totalCount?: number } }} */ (data.viewer);
    return { login: String(v.login), id: String(v.id), publicRepos: Number(v.repositories?.totalCount) || 0 };
  } finally {
    ctx.dispose();
  }
}

/**
 * @param {string} token
 * @param {CollectOptions} opts
 * @returns {Promise<Person>}
 */
export async function collect(token, opts) {
  return (await collectDetailed(token, opts)).person;
}

/**
 * collect 와 같고, 걸린 시간·쪽 수·한도 같은 통계를 함께 돌려준다(시험·진단용)
 * @param {string} token
 * @param {CollectOptions} opts
 * @returns {Promise<{ person: Person, stats: CollectStats }>}
 */
export async function collectDetailed(token, opts) {
  const t0 = Date.now();
  const ctx = createContext(token, opts);
  const now = opts.now ?? new Date();
  const includePrivate = !!opts.includePrivate;
  const onProgress = opts.onProgress || (() => {});
  try {
    const { viewer, repos } = await discoverRepos(ctx, { includePrivate, now, onProgress });
    const reserve = Math.min(10000, ctx.budgetMs * 0.15); // 언어 몫
    const scan = await scanHistory(ctx, repos, {
      authorId: viewer.id, now, deadline: ctx.deadline - reserve, concurrency: opts.concurrency,
      onProgress: (done, total, frac) => onProgress({ phase: 'history', done, total, frac }),
    });
    const active = reposWithPeriodCommits(scan.commits, now);
    const langs = await fetchLangs(ctx, repos.filter((r) => active.has(r.nameWithOwner)), onProgress);
    if (ctx.signal.aborted) throw abortReason(ctx.signal);
    const person = aggregate({
      login: viewer.login, name: viewer.name, publicRepos: viewer.publicRepos, includePrivate,
      repos: repos.map((r) => ({ id: r.id, nameWithOwner: r.nameWithOwner, name: r.name, isPrivate: r.isPrivate, langs: langs.map.get(r.id) || null })),
      commits: scan.commits, partial: scan.partial || !langs.ok, stop: scan.stop, rateLimit: ctx.stats.rateLimit, now,
    });
    const stats = { ...ctx.stats, ms: Date.now() - t0, repos: repos.length, failedRepos: scan.failed, stop: scan.stop };
    return { person, stats };
  } finally {
    ctx.dispose();
  }
}

/**
 * 커밋이 있는 저장소의 언어 구성. 50개씩 nodes(ids:) 한 번.
 * 실패하면 ok:false 로 돌려주고(전체를 실패시키지 않는다) partial 로 표시한다.
 * @param {import('./client.mjs').Ctx} ctx
 * @param {Repo[]} repos
 * @param {OnProgress} onProgress
 * @returns {Promise<{ map: Map<string, RepoLangs>, ok: boolean }>}
 */
async function fetchLangs(ctx, repos, onProgress) {
  /** @type {Map<string, RepoLangs>} */
  const map = new Map();
  const ids = repos.map((r) => r.id);
  const chunks = Math.ceil(ids.length / LANG_CHUNK);
  const total = Math.max(1, chunks); // 진행 표시가 0/0 이 되지 않게
  let ok = true;
  onProgress({ phase: 'langs', done: 0, total });
  for (let k = 0; k < chunks; k++) {
    if (timeLeft(ctx) < 1000) { ok = false; break; }
    try {
      const vars = { ids: ids.slice(k * LANG_CHUNK, (k + 1) * LANG_CHUNK) };
      const { data } = await withRetries(ctx, () => graphql(ctx, LANGUAGES, vars, { timeoutMs: Math.min(10000, timeLeft(ctx)) }), 2);
      readLangs(data.nodes, map);
    } catch (e) {
      if (ctx.signal.aborted) throw abortReason(ctx.signal);
      if (/** @type {{ kind?: string }} */ (e).kind === 'auth') throw e;
      ok = false; // 언어 없이 계속한다. partial 로 알린다
    }
    onProgress({ phase: 'langs', done: k + 1, total });
  }
  if (!chunks) onProgress({ phase: 'langs', done: 1, total });
  return { map, ok };
}

/**
 * @param {unknown} nodes
 * @param {Map<string, RepoLangs>} map
 */
function readLangs(nodes, map) {
  /** @typedef {{ id?: string, languages?: { totalSize?: number, edges?: ({ size?: number, node?: { name?: string, color?: string | null } } | null)[] } }} GqlLangNode */
  for (const n of /** @type {(GqlLangNode | null)[]} */ (Array.isArray(nodes) ? nodes : [])) {
    if (!n || !n.id || !n.languages) continue;
    const edges = (n.languages.edges || [])
      .filter((e) => e && e.node && e.node.name)
      .map((e) => ({ name: String(e?.node?.name), color: e?.node?.color ?? null, size: Number(e?.size) || 0 }));
    map.set(n.id, { totalSize: Number(n.languages.totalSize) || 0, edges });
  }
}
