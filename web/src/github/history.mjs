// 커밋 훑기. 저장소마다 "기본 가지" 의 history 를 작성자(나)로 걸러 받는다.
// 기본 가지만 세는 것은 GitHub 프로필 잔디와 같은 기준이다. 잔디도 기본 가지(와 gh-pages)에
// 들어간 커밋만 센다. 그래서 다른 가지에만 있는 커밋은 빠지고, 머지된 뒤에야 잡힌다.
//
// 한 쪽(100개)이 2~3초 걸린다. 커밋 4천 개 저장소를 차례로 넘기면 그것만 2분이다.
// 그래서 300개가 넘는 저장소는 달별 개수를 먼저 세고, 구간으로 나눠 여러 일꾼이 동시에 받는다.
// 구간 경계(since·until 모두 포함)에서 겹친 커밋은 집계에서 oid 로 한 번만 센다.
import { graphql, timeLeft, sleep, retryWait, abortReason, ghError } from './client.mjs';
import { HISTORY_PAGE, historyCountsQuery } from './queries.mjs';
import { monthRanges, periodStart, periodEnd } from './period.mjs';

const PAGE = 100;
const MIN_PAGE = 25;
const SPLIT_AT = 300; // 이보다 많으면 구간으로 나눈다. 구간 하나도 이만큼을 넘지 않게 자른다
const RATE_FLOOR = 50; // GraphQL 한도가 이만큼 남으면 새 쪽을 받지 않는다
const MAX_TRIES = 3;
const DAY_MS = 86400000;
// 일꾼 수. 커밋 7.5천 개 계정에서 4명 55초, 6명 37초였고 2차 한도에는 한 번도 안 걸렸다(2026-12-22).
// 걸리면 Retry-After 만큼 쉬고, 예산 안에 못 쉬면 거기까지로 partial.
const CONCURRENCY = 6;
// 진행 막대에서 첫 쪽들이 차지하는 몫. 총 커밋 수는 저장소마다 첫 쪽이 와야 알 수 있어서,
// 첫 쪽이 다 올 때까지는 받은 저장소 비율로 이 몫만큼 채우고, 그 뒤로는 받은 커밋 ÷ 총계로 채운다.
// 총계를 모를 때 받은 커밋 ÷ 지금까지 안 총계를 쓰면 막대가 찼다가 뒤로 간다(32/32 → 229/304).
const ROOT_SHARE = 0.6;

/** @typedef {import('./discover.mjs').Repo} Repo */
/** @typedef {import('./aggregate.mjs').RawCommit} RawCommit */
/** @typedef {import('./client.mjs').Ctx} Ctx */
/**
 * @typedef {Object} Task
 * @property {'page'|'counts'} kind
 * @property {Repo} repo
 * @property {string} since
 * @property {string | null} until
 * @property {string | null} after
 * @property {number} first
 * @property {boolean} root    저장소 전체 범위의 첫 쪽. totalCount 를 같이 묻고, 나눌지 여기서 정한다
 * @property {boolean} stats   더한·지운 줄을 묻는가
 * @property {number} tries
 */
/**
 * @typedef {Object} GqlCommit
 * @property {string} oid
 * @property {string} [message]
 * @property {string} authoredDate
 * @property {number | null} [additions]
 * @property {number | null} [deletions]
 * @property {{ totalCount?: number }} [parents]
 */
/** @typedef {{ totalCount?: number, pageInfo?: { hasNextPage?: boolean, endCursor?: string | null }, nodes?: (GqlCommit | null)[] }} GqlHistory */
/**
 * @typedef {Object} Env
 * @property {Ctx} ctx
 * @property {string} authorId
 * @property {Date} now
 * @property {number} deadline  이 시각 뒤로는 새 쪽을 받지 않는다(언어·TODO 몫을 남긴다)
 * @property {(done: number, total: number, frac: number) => void} progress  total 0 은 아직 모른다는 뜻. frac 는 0~1, 줄지 않는다
 * @property {Task[]} queue
 * @property {RawCommit[]} commits
 * @property {Set<string>} failed  끝까지 못 훑은 저장소 id
 * @property {'rate' | 'time' | null} stop
 * @property {number} done   받은 커밋 수
 * @property {number} total  첫 쪽들이 알려 준 예상 커밋 수의 합
 * @property {number} roots      저장소 수(첫 쪽 수)
 * @property {number} rootsLeft  아직 결과(받음·없음·포기)가 안 난 첫 쪽 수
 */

/**
 * @param {Ctx} ctx
 * @param {Repo[]} repos
 * @param {{ authorId: string, now: Date, deadline: number, concurrency?: number, onProgress: (done: number, total: number, frac: number) => void }} opts
 * @returns {Promise<{ commits: RawCommit[], partial: boolean, failed: number, stop: 'rate' | 'time' | null }>}
 */
export async function scanHistory(ctx, repos, opts) {
  const since = new Date(periodStart().getTime() - DAY_MS).toISOString(); // 시계 어긋남 여유 하루. 작성 시각으로 다시 거른다
  /** @type {Env} */
  const env = {
    ctx, authorId: opts.authorId, now: opts.now, deadline: opts.deadline, progress: opts.onProgress,
    queue: repos.map((repo) => pageTask(repo, since, null, true)),
    commits: [], failed: new Set(), stop: null, done: 0, total: 0, roots: repos.length, rootsLeft: repos.length,
  };
  await runPool(env, opts.concurrency ?? CONCURRENCY);
  if (ctx.signal.aborted) throw abortReason(ctx.signal);
  // 멈춤 신호가 섰어도 줄이 비었으면 빠진 것은 없다
  const partial = env.queue.length > 0 || env.failed.size > 0;
  const total = Math.max(1, env.total);
  env.progress(partial ? Math.min(env.done, total) : total, total, 1); // 진행 막대가 끝까지 차게
  return { commits: env.commits, partial, failed: env.failed.size, stop: env.stop };
}

/**
 * @param {Repo} repo
 * @param {string} since
 * @param {string | null} until
 * @param {boolean} root
 * @returns {Task}
 */
function pageTask(repo, since, until, root) {
  return { kind: 'page', repo, since, until, after: null, first: PAGE, root, stats: true, tries: 0 };
}

/**
 * 일꾼 n 명이 줄을 비울 때까지 돈다. 일이 끝나며 줄에 새 일을 넣을 수 있다.
 * 멈춤 조건(한도·시간)이 서면 새 일을 꺼내지 않고, 하던 일만 마치고 끝낸다.
 * @param {Env} env
 * @param {number} n
 * @returns {Promise<void>}
 */
function runPool(env, n) {
  return new Promise((resolve, reject) => {
    let active = 0, dead = false;
    const pump = () => {
      if (dead) return;
      while (active < n && env.queue.length && canStart(env)) {
        const t = /** @type {Task} */ (env.queue.shift());
        active += 1;
        runTask(env, t).then(() => { active -= 1; pump(); }, (e) => { dead = true; reject(e); });
      }
      if (active === 0) resolve();
    };
    pump();
  });
}

/**
 * 새 일을 꺼내도 되는가. 한도 바닥·시간 끝이면 멈춤 사유를 남긴다.
 * @param {Env} env
 */
function canStart(env) {
  if (env.ctx.signal.aborted) return false;
  if (!env.stop) watchRate(env);
  if (!env.stop && Date.now() >= env.deadline) env.stop = 'time';
  return !env.stop;
}

/**
 * @param {Env} env
 * @param {Task} t
 */
async function runTask(env, t) {
  try {
    if (t.kind === 'counts') await runCounts(env, t);
    else await runPage(env, t);
  } catch (e) {
    await onFail(env, t, e);
  }
}

/**
 * history 한 쪽
 * @param {Env} env
 * @param {Task} t
 */
async function runPage(env, t) {
  const got = await fetchHistory(env, t, t.stats);
  if (got === 'gone') { env.failed.add(t.repo.id); settleRoot(env, t); report(env); return; }
  if (got === 'empty') { settleRoot(env, t); report(env); return; }
  let nodes = got.nodes || [];
  if (t.stats && nodes.some((x) => !x)) nodes = await refetchWithoutStats(env, t, nodes);
  takeCommits(env, t.repo, nodes);
  if (t.root) env.total += got.totalCount || 0;
  settleRoot(env, t);
  report(env);
  const info = got.pageInfo || {};
  if (!info.hasNextPage) return;
  const next = { ...t, after: info.endCursor ?? null, root: false, stats: true, tries: 0 };
  if (t.root && (got.totalCount || 0) > SPLIT_AT) env.queue.push({ ...next, kind: 'counts' });
  else env.queue.push(next);
}

/**
 * 첫 쪽 하나의 결과가 났다(받음·없음·포기). 다시 하려고 줄에 되돌린 것은 아직이다.
 * @param {Env} env
 * @param {Task} t
 */
function settleRoot(env, t) {
  if (!t.root) return;
  env.rootsLeft = Math.max(0, env.rootsLeft - 1);
}

/**
 * 진행 알림. 총계를 모르는 동안은 total 0, 알고 나면 고정된 총계와 그 안으로 자른 받은 수.
 * @param {Env} env
 */
function report(env) {
  if (env.rootsLeft > 0) {
    env.progress(env.done, 0, ROOT_SHARE * (env.roots - env.rootsLeft) / Math.max(1, env.roots));
    return;
  }
  const total = Math.max(1, env.total), done = Math.min(env.done, total);
  env.progress(done, total, Math.max(ROOT_SHARE, done / total));
}

/**
 * @param {Env} env
 * @param {Task} t
 * @param {boolean} stats
 * @returns {Promise<GqlHistory | 'gone' | 'empty'>}
 */
async function fetchHistory(env, t, stats) {
  const vars = { id: t.repo.id, author: env.authorId, since: t.since, until: t.until, first: t.first, after: t.after, count: t.root, stats };
  const { data } = await graphql(env.ctx, HISTORY_PAGE, vars, { timeoutMs: timeLeft(env.ctx) });
  watchRate(env);
  env.ctx.stats.pages += 1;
  const node = /** @type {{ defaultBranchRef?: { target?: { history?: GqlHistory } } | null } | null} */ (data.node);
  if (!node) return 'gone';
  if (!node.defaultBranchRef) return 'empty';
  return node.defaultBranchRef.target?.history || 'gone';
}

/**
 * 한 쪽 안의 어떤 커밋에서 더한·지운 줄 계산이 실패하면 그 커밋만 null 로 온다.
 * 줄 수 없이 다시 받아 빠진 커밋을 채우고(줄 수 0), 받아 둔 커밋은 줄 수를 그대로 쓴다.
 * @param {Env} env
 * @param {Task} t
 * @param {(GqlCommit | null)[]} first
 * @returns {Promise<(GqlCommit | null)[]>}
 */
async function refetchWithoutStats(env, t, first) {
  const known = new Map(first.filter((x) => x !== null).map((x) => [x.oid, x]));
  const got = await fetchHistory(env, t, false);
  if (typeof got === 'string') return first;
  return (got.nodes || []).map((x) => (x ? known.get(x.oid) || { ...x, additions: null, deletions: null } : null));
}

/**
 * @param {Env} env
 * @param {Repo} repo
 * @param {(GqlCommit | null)[]} nodes
 */
function takeCommits(env, repo, nodes) {
  for (const x of nodes) {
    if (!x || typeof x.oid !== 'string') continue;
    env.commits.push({
      oid: x.oid, message: x.message || '', authoredDate: x.authoredDate,
      additions: x.additions ?? null, deletions: x.deletions ?? null,
      parents: x.parents?.totalCount ?? 1, repo: repo.nameWithOwner,
    });
    env.done += 1;
  }
}

/**
 * 큰 저장소: 달별 개수를 한 질의로 세고, 구간마다 300개 안쪽이 되게 잘라 줄에 넣는다.
 * @param {Env} env
 * @param {Task} t  첫 쪽 다음 커서를 들고 온다(세기에 실패하면 그 커서로 차례로 넘긴다)
 */
async function runCounts(env, t) {
  const ranges = monthRanges(env.now);
  /** @type {Record<string, string | null>} */
  const vars = { id: t.repo.id, author: env.authorId };
  ranges.forEach((r, k) => {
    vars[`s${k}`] = k === 0 ? t.since : r.from.toISOString();
    vars[`u${k}`] = k === ranges.length - 1 ? null : r.to.toISOString();
  });
  const { data } = await graphql(env.ctx, historyCountsQuery(ranges.length), vars, { timeoutMs: timeLeft(env.ctx) });
  watchRate(env);
  const target = /** @type {{ defaultBranchRef?: { target?: Record<string, { totalCount?: number } | undefined> } | null } | null} */ (data.node)?.defaultBranchRef?.target;
  if (!target) throw ghError('graphql', 200, '구간별 개수를 받지 못했습니다');
  ranges.forEach((r, k) => {
    const n = target[`m${k}`]?.totalCount || 0;
    const from = k === 0 ? new Date(t.since) : r.from;
    const to = k === ranges.length - 1 ? periodEnd(env.now) : r.to;
    if (n > 0) slices(from, to, Math.ceil(n / SPLIT_AT)).forEach(([a, b], i, all) => {
      const open = k === ranges.length - 1 && i === all.length - 1; // 마지막 구간은 끝을 열어 둔다
      env.queue.push(pageTask(t.repo, a.toISOString(), open ? null : b.toISOString(), false));
    });
  });
}

/**
 * [from, to) 를 같은 길이 k 조각으로
 * @param {Date} from
 * @param {Date} to
 * @param {number} k
 * @returns {[Date, Date][]}
 */
function slices(from, to, k) {
  const a = from.getTime(), step = (to.getTime() - a) / k;
  return Array.from({ length: k }, (_, i) => [new Date(a + step * i), new Date(i === k - 1 ? to.getTime() : a + step * (i + 1))]);
}

/** @param {Env} env */
function watchRate(env) {
  const left = env.ctx.stats.rateRemaining;
  if (left !== null && left < RATE_FLOOR) env.stop = 'rate';
}

/**
 * 실패한 일 처리: 취소·인증은 전체를 멈추고, 한도는 멈춤(남은 일은 줄에 둔다),
 * 2차 한도는 Retry-After 만큼 쉬고 같은 일을, 일시 오류는 쪽을 줄여 다시. 나머지는 그 저장소를 포기한다.
 * @param {Env} env
 * @param {Task} t
 * @param {unknown} e
 */
async function onFail(env, t, e) {
  const { ctx } = env;
  if (ctx.signal.aborted) throw abortReason(ctx.signal);
  const err = /** @type {Partial<import('./client.mjs').GhError>} */ (e || {});
  if (err.kind === 'auth') { ctx.kill(e); throw e; }
  if (t.kind === 'counts' && err.kind !== 'rate' && err.kind !== 'secondary') {
    env.queue.unshift({ ...t, kind: 'page' }); // 지도 없이 첫 쪽 커서로 차례로
    return;
  }
  const wait = retryWait(ctx, e, t.tries + 1);
  if (err.kind === 'rate' || (err.kind === 'secondary' && (wait === null || Date.now() + wait > env.deadline))) {
    env.stop = 'rate';
    env.queue.unshift(t);
    return;
  }
  const retry = err.kind === 'secondary' ? t : wait === null ? null : shrink(t);
  if (!retry || wait === null) { env.failed.add(t.repo.id); settleRoot(env, t); report(env); return; }
  ctx.stats.retries += 1;
  await sleep(ctx, wait);
  env.queue.unshift(retry);
}

/**
 * 다시 할 일. 쪽 크기를 100 → 50 → 25 로 줄이고, 그래도 안 되면 줄 수를 빼고, 그다음은 몇 번만 더.
 * @param {Task} t
 * @returns {Task | null}
 */
function shrink(t) {
  if (t.first > MIN_PAGE) return { ...t, first: Math.max(MIN_PAGE, Math.floor(t.first / 2)) };
  if (t.stats) return { ...t, stats: false };
  return t.tries + 1 < MAX_TRIES ? { ...t, tries: t.tries + 1 } : null;
}
