// 수집기 전체를 가짜 GitHub(fetch 대체)로 돌린다. 재시도·partial·401·취소·비공개 제외.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, collectDetailed, viewerHead } from '../../src/github/collect.mjs';

const TOKEN = 'ghu_FAKE_TOKEN_never_print_me';
const NOW = new Date(2026, 11, 22, 12);

/**
 * @typedef {Object} FakeCommit
 * @property {string} oid
 * @property {string} message
 * @property {string} authoredDate
 * @property {number} additions
 * @property {number} deletions
 * @property {number} parents
 */
/**
 * @typedef {Object} FakeRepo
 * @property {string} id
 * @property {string} name
 * @property {string} nameWithOwner
 * @property {boolean} isPrivate
 * @property {FakeCommit[]} commits
 * @property {{ totalSize: number, edges: { size: number, node: { name: string, color: string } }[] }} languages
 */
/**
 * 수집기가 보낸 GraphQL 변수(가짜 서버가 읽는 만큼만 적는다)
 * @typedef {{ privacy?: string | null, ids?: string[], id?: string, since?: string, until?: string | null,
 *   first?: number, after?: string | null, count?: boolean, stats?: boolean, [k: string]: unknown }} Vars
 */
/** @typedef {{ op: string, variables: Vars, url: string }} Call */
/** @typedef {(op: string, v: Vars, calls: Call[]) => Response | undefined} Hook */

/**
 * @param {number} status
 * @param {unknown} body
 * @param {Record<string, string>} [headers]
 */
function json(status, body, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
}

/**
 * @param {number} ms
 * @param {AbortSignal | null | undefined} signal
 */
function delay(ms, signal) {
  return new Promise((resolve, reject) => {
    const why = () => signal?.reason ?? new DOMException('aborted', 'AbortError');
    if (signal?.aborted) return reject(why());
    const t = setTimeout(resolve, ms);
    signal?.addEventListener('abort', () => { clearTimeout(t); reject(why()); }, { once: true });
  });
}

/**
 * 기간 안에 고르게 흩은 커밋 n 개
 * @param {string} tag
 * @param {number} n
 * @param {{ from?: Date, to?: Date, message?: string }} [o]
 * @returns {FakeCommit[]}
 */
function spread(tag, n, o = {}) {
  const a = (o.from || new Date(2026, 0, 1, 9)).getTime(), b = (o.to || new Date(2026, 11, 22, 9)).getTime();
  return Array.from({ length: n }, (_, k) => ({
    oid: `${k.toString(16).padStart(8, '0')}${tag}`, message: o.message || `feat: ${tag} ${k}`,
    authoredDate: new Date(a + ((b - a) * k) / Math.max(1, n - 1)).toISOString(), additions: 3, deletions: 1, parents: 1,
  }));
}

/**
 * @param {string} name
 * @param {FakeCommit[]} commits
 * @param {boolean} [isPrivate]
 * @returns {FakeRepo}
 */
function repo(name, commits, isPrivate = false) {
  const color = isPrivate ? '#3572a5' : '#f1e05a';
  return { id: `R_${name}`, name, nameWithOwner: `me/${name}`, isPrivate, commits, languages: { totalSize: 100, edges: [{ size: 100, node: { name: isPrivate ? 'Python' : 'JavaScript', color } }] } };
}

/**
 * 가짜 GitHub. 질의 이름으로 길을 가르고, history 는 since·until(포함)·커서를 실제처럼 따른다.
 * @param {{ repos: FakeRepo[], rate?: number, delayMs?: number, hook?: Hook }} o
 */
function fakeGitHub(o) {
  /** @type {Call[]} */
  const calls = [];
  const byId = new Map(o.repos.map((r) => [r.id, r]));
  /** @param {string} url @param {RequestInit} init */
  const fetch = async (url, init) => {
    await delay(o.delayMs || 0, init.signal);
    const auth = /** @type {Record<string, string>} */ (init.headers).authorization;
    if (auth !== `Bearer ${TOKEN}`) return json(401, { message: 'Bad credentials' });
    const { query, variables } = JSON.parse(String(init.body));
    const op = /query (\w+)/.exec(query)?.[1] || '?';
    calls.push({ op, variables, url });
    const hooked = o.hook && o.hook(op, variables, calls);
    if (hooked) return hooked;
    return json(200, { data: { rateLimit: { limit: 5000, remaining: o.rate ?? 4000, resetAt: '2026-12-22T13:00:00Z', cost: 1 }, ...answer(op, variables, o.repos, byId) } });
  };
  return { fetch, calls };
}

/**
 * @param {string} op
 * @param {Vars} v
 * @param {FakeRepo[]} repos
 * @param {Map<string, FakeRepo>} byId
 */
function answer(op, v, repos, byId) {
  const node = (/** @type {FakeRepo} */ r) => ({ id: r.id, name: r.name, nameWithOwner: r.nameWithOwner, isPrivate: r.isPrivate, isFork: false, isEmpty: false, pushedAt: '2026-12-01T00:00:00Z', defaultBranchRef: { name: 'main' } });
  const pub = repos.filter((r) => !r.isPrivate).length;
  if (op === 'ViewerHead') return { viewer: { login: 'me', id: 'U_me', repositories: { totalCount: pub } } };
  if (op === 'Discover') {
    const own = repos.filter((r) => v.privacy !== 'PUBLIC' || !r.isPrivate).map(node);
    const conn = (/** @type {unknown[]} */ nodes) => ({ pageInfo: { hasNextPage: false, endCursor: null }, nodes });
    // 기여 목록은 실제처럼 privacy 인자를 받지 않는다. 비공개가 섞여 오므로 수집기가 걸러야 한다
    const contrib = repos.map((r) => ({ repository: node(r) }));
    return { viewer: { login: 'me', id: 'U_me', name: 'Me', publicRepos: { totalCount: pub }, contributionsCollection: { commitContributionsByRepository: contrib }, own: conn(own), other: conn([]) } };
  }
  if (op === 'Languages') return { nodes: (v.ids || []).map((id) => { const r = byId.get(id); return r ? { id, languages: r.languages } : null; }) };
  const r = byId.get(String(v.id));
  if (!r) return { node: null };
  const inRange = (/** @type {FakeCommit} */ c, /** @type {string} */ s, /** @type {string | null} */ u) => c.authoredDate >= new Date(s).toISOString() && (!u || c.authoredDate <= new Date(u).toISOString());
  const target = op === 'HistoryCounts' ? counts(r, v, inRange) : { history: page(r, v, inRange) };
  return { node: { defaultBranchRef: { target } } };
}

/**
 * @param {FakeRepo} r
 * @param {Vars} v
 * @param {(c: FakeCommit, s: string, u: string | null) => boolean} inRange
 */
function page(r, v, inRange) {
  const all = r.commits.filter((c) => inRange(c, String(v.since), v.until ?? null)).sort((a, b) => (a.authoredDate < b.authoredDate ? 1 : -1));
  const off = v.after ? Number(v.after) : 0;
  const nodes = all.slice(off, off + Number(v.first)).map((c) => {
    const n = { oid: c.oid, message: c.message, authoredDate: c.authoredDate, parents: { totalCount: c.parents } };
    return v.stats ? { ...n, additions: c.additions, deletions: c.deletions } : n;
  });
  const end = off + nodes.length;
  return { ...(v.count ? { totalCount: all.length } : {}), pageInfo: { hasNextPage: end < all.length, endCursor: String(end) }, nodes };
}

/**
 * @param {FakeRepo} r
 * @param {Vars} v
 * @param {(c: FakeCommit, s: string, u: string | null) => boolean} inRange
 */
function counts(r, v, inRange) {
  /** @type {Record<string, { totalCount: number }>} */
  const out = {};
  for (let k = 0; `s${k}` in v; k++) out[`m${k}`] = { totalCount: r.commits.filter((c) => inRange(c, String(v[`s${k}`]), /** @type {string | null} */ (v[`u${k}`] ?? null))).length };
  return out;
}

test('viewerHead: 로그인·id·공개 저장소 수', async () => {
  const gh = fakeGitHub({ repos: [repo('open', []), repo('secret', [], true)] });
  assert.deepEqual(await viewerHead(TOKEN, { fetch: gh.fetch }), { login: 'me', id: 'U_me', publicRepos: 1 });
});

test('공개만: 비공개 저장소는 history·언어를 묻지도 않고 TODO 에서도 빠진다', async () => {
  const gh = fakeGitHub({ repos: [repo('open', spread('o', 5, { message: 'fix: TODO   고치기' })), repo('secret', spread('s', 3, { message: 'feat: TODO 비밀 계획' }), true)] });
  /** @type {string[]} */
  const phases = [];
  const p = await collect(TOKEN, { includePrivate: false, fetch: gh.fetch, now: NOW, onProgress: (x) => { if (phases.at(-1) !== x.phase) phases.push(x.phase); } });
  assert.equal(gh.calls.find((c) => c.op === 'Discover')?.variables.privacy, 'PUBLIC');
  assert.ok(gh.calls.every((c) => c.variables.id !== 'R_secret' && !(/** @type {string[]} */ (c.variables.ids || [])).includes('R_secret')));
  assert.ok(gh.calls.every((c) => c.url.endsWith('/graphql')), '코드 검색 같은 REST 호출은 없다');
  assert.deepEqual(p.T.repos, [['me/open', 'PUBLIC']]);
  assert.equal(p.T.total, 5);
  assert.equal(p.T.todo.length, 5);
  for (const line of p.T.todo) assert.match(line, /^[0-9a-f]{7}  fix: TODO 고치기$/);
  assert.deepEqual(p.U.langs, [['JavaScript', 100, '#F1E05A']]);
  assert.equal(p.T.partial, false);
  assert.equal(p.T.rate, 5000);
  assert.deepEqual(phases, ['discover', 'history', 'langs']);
  assert.ok(!JSON.stringify(p).includes('secret') && !JSON.stringify(p).includes('비밀'));
});

test('비공개 포함이면 둘 다', async () => {
  const gh = fakeGitHub({ repos: [repo('open', spread('o', 5)), repo('secret', spread('s', 3), true)] });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.total, 8);
  assert.deepEqual(p.T.repos.map((r) => r[1]).sort(), ['PRIVATE', 'PUBLIC']);
  assert.equal(p.U.Y.length, 356);
});

test('큰 저장소는 달별로 세어 구간을 나눠 받고, 겹친 경계는 한 번만 센다', async () => {
  const commits = spread('big', 950);
  commits.push({ ...commits[10], oid: 'edge0001big', authoredDate: new Date(2026, 3, 1).toISOString() }); // 4월 1일 0시 정각: 3월·4월 구간 둘 다에 걸린다
  const gh = fakeGitHub({ repos: [repo('mono', commits), repo('small', spread('sm', 7))] });
  const { person, stats } = await collectDetailed(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(gh.calls.filter((c) => c.op === 'HistoryCounts').length, 1);
  assert.ok(gh.calls.filter((c) => c.op === 'HistoryPage' && c.variables.until).length >= 4, '구간 질의가 여럿');
  assert.equal(person.T.total, 958);
  assert.equal(person.U.Y.reduce((a, b) => a + b, 0), 958);
  assert.deepEqual(person.U.repos, [['mono', 951], ['small', 7]]);
  assert.equal(person.T.partial, false);
  assert.ok(stats.pages >= 11);
});

test('쪽이 502 면 50 개로 줄여 다시 받는다', async () => {
  let failed = false;
  /** @type {Hook} */
  const hook = (op) => { if (op === 'HistoryPage' && !failed) { failed = true; return json(502, { message: 'Bad Gateway' }); } return undefined; };
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 120))], hook });
  const { person, stats } = await collectDetailed(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  const firsts = gh.calls.filter((c) => c.op === 'HistoryPage').map((c) => c.variables.first);
  assert.deepEqual(firsts.slice(0, 2), [100, 50]);
  assert.equal(person.T.total, 120);
  assert.equal(person.T.partial, false);
  assert.equal(stats.retries, 1);
});

test('GraphQL 이 시간 초과를 200 으로 알려도 다시 받는다', async () => {
  let n = 0;
  /** @type {Hook} */
  const hook = (op) => (op === 'HistoryPage' && n++ === 0 ? json(200, { data: null, errors: [{ message: 'Something went wrong while executing your query. This may be the result of a timeout.' }] }) : undefined);
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 30))], hook });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.total, 30);
  assert.equal(p.T.partial, false);
});

test('2차 한도(403 + Retry-After)는 쉬었다가 같은 쪽을 다시', async () => {
  let n = 0;
  /** @type {Hook} */
  const hook = (op) => (op === 'HistoryPage' && n++ === 0 ? json(403, { message: 'You have exceeded a secondary rate limit.' }, { 'retry-after': '0' }) : undefined);
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 30))], hook });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.total, 30);
  assert.deepEqual(gh.calls.filter((c) => c.op === 'HistoryPage').map((c) => c.variables.first), [100, 100]);
});

test('한 커밋의 줄 수 계산이 깨지면 줄 수 없이 다시 받아 채운다', async () => {
  const commits = spread('a', 4);
  /** @type {Hook} */
  const hook = (op, v) => {
    if (op !== 'HistoryPage' || !v.stats) return undefined;
    const nodes = [...commits].reverse().map((c, k) => (k === 1 ? null : { oid: c.oid, message: c.message, authoredDate: c.authoredDate, additions: 3, deletions: 1, parents: { totalCount: 1 } }));
    return json(200, { data: { rateLimit: { remaining: 4000, cost: 1 }, node: { defaultBranchRef: { target: { history: { totalCount: 4, pageInfo: { hasNextPage: false }, nodes } } } } }, errors: [{ message: 'diff too large' }] });
  };
  const gh = fakeGitHub({ repos: [repo('app', commits)], hook });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.total, 4);
  assert.equal(p.U.add, 9);
});

test('한도가 바닥이면 멈추고 partial', async () => {
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 250))], rate: 10 });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.partial, true);
  assert.equal(p.T.stop, 'rate');
  assert.ok(p.T.total < 250);
});

test('시간 예산을 넘기면 그때까지로 partial', async () => {
  const gh = fakeGitHub({ repos: [repo('mono', spread('m', 3000))], delayMs: 120 });
  const t0 = Date.now();
  const { person, stats } = await collectDetailed(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW, budgetMs: 900 });
  assert.equal(person.T.partial, true);
  assert.equal(stats.stop, 'time');
  assert.equal(person.T.stop, 'time', '화면이 까닭을 알 수 있게 T 에도 싣는다');
  assert.ok(person.T.total > 0 && person.T.total < 3000);
  assert.ok(Date.now() - t0 < 2500, `예산을 크게 넘기지 않는다: ${Date.now() - t0}ms`);
});

test('401 은 status:401 로 던지고 토큰을 메시지에 넣지 않는다', async () => {
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 3))] });
  await assert.rejects(collect('ghu_wrong', { includePrivate: true, fetch: gh.fetch, now: NOW }), (e) => {
    const err = /** @type {Error & { status?: number }} */ (e);
    return err.status === 401 && !err.message.includes('ghu_') && !String(err.stack).includes('ghu_wrong');
  });
  await assert.rejects(viewerHead('ghu_wrong', { fetch: gh.fetch }), { status: 401 });
});

test('history 도중 401 이면 남은 요청을 끊고 401', async () => {
  /** @type {Hook} */
  const hook = (op, v) => (op === 'HistoryPage' && v.id === 'R_b' ? json(401, { message: 'Bad credentials' }) : undefined);
  const gh = fakeGitHub({ repos: ['a', 'b', 'c'].map((n) => repo(n, spread(n, 400))), hook, delayMs: 5 });
  await assert.rejects(collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW }), { status: 401 });
  const after = gh.calls.length;
  await delay(60, null);
  assert.equal(gh.calls.length, after, '던진 뒤로 새 요청이 없다');
});

test('5xx 가 계속되면 그 저장소만 포기하고 partial', async () => {
  /** @type {Hook} */
  const hook = (op, v) => (op === 'HistoryPage' && v.id === 'R_bad' ? json(500, { message: 'boom' }) : undefined);
  const gh = fakeGitHub({ repos: [repo('good', spread('g', 5)), repo('bad', spread('b', 5))], hook });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.equal(p.T.total, 5);
  assert.equal(p.T.partial, true);
  assert.equal(p.T.stop, null, '저장소를 포기한 것은 한도·시간 탓이 아니다');
});

test('signal 로 취소하면 AbortError', async () => {
  const gh = fakeGitHub({ repos: [repo('app', spread('a', 500))], delayMs: 40 });
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 60);
  await assert.rejects(collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW, signal: ac.signal }), { name: 'AbortError' });
});

test('결과 모양이 자료 계약과 같다(키·타입)', async () => {
  const gh = fakeGitHub({ repos: [repo('open', spread('o', 40, { message: 'fix: x\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>' }))] });
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW });
  assert.deepEqual(Object.keys(p).sort(), ['T', 'U']);
  assert.deepEqual(Object.keys(p.U).sort(), ['H', 'Y', 'add', 'ai', 'big', 'del', 'langs', 'login', 'repoN', 'repos', 'topPrivate']);
  assert.deepEqual(Object.keys(p.T).sort(), ['co', 'commits', 'login', 'partial', 'publicRepos', 'rate', 'repos', 'stop', 'today', 'todo', 'total']);
  assert.equal(p.U.login, 'me');
  assert.equal(p.T.publicRepos, 1);
  assert.equal(p.U.H.length, 24);
  assert.deepEqual(Object.keys(p.U.ai || {}).sort(), ['days', 'name', 'night', 'pct']);
  assert.ok(Number.isInteger(p.U.ai?.pct));
  assert.equal(p.U.big?.length, 4);
  assert.equal(p.T.commits[0].length, 5);
  assert.match(p.T.today, /^\d{4}-\d{2}-\d{2}$/);
});

test('커밋 0 인 사람도 오류 없이, 진행은 단계마다 끝까지 찬다', async () => {
  const gh = fakeGitHub({ repos: [repo('empty', [])] });
  /** @type {Map<string, { done: number, total: number }>} */
  const last = new Map();
  const p = await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW, onProgress: (x) => last.set(x.phase, x) });
  assert.equal(p.T.total, 0);
  assert.equal(p.U.big, null);
  assert.deepEqual([...last.keys()], ['discover', 'history', 'langs']);
  for (const x of last.values()) assert.ok(x.total >= 1 && x.done === x.total, JSON.stringify(x));
});

test('history 진행은 비율이 뒤로 가지 않고, 총계는 한 번 정해지면 그대로다', async () => {
  const repos = Array.from({ length: 12 }, (_, k) => repo(`r${k}`, spread(`r${k}`, 5 + k * 23)));
  const gh = fakeGitHub({ repos, delayMs: 2 });
  /** @type {{ done: number, total: number, frac?: number }[]} */
  const seen = [];
  await collect(TOKEN, { includePrivate: true, fetch: gh.fetch, now: NOW, onProgress: (x) => { if (x.phase === 'history') seen.push(x); } });
  assert.ok(seen.length > 12, `알림 ${seen.length} 번`);
  const fracs = seen.map((x) => /** @type {number} */ (x.frac));
  for (let k = 1; k < fracs.length; k += 1) assert.ok(fracs[k] >= fracs[k - 1], `${k}: ${fracs[k - 1]} -> ${fracs[k]}`);
  assert.equal(fracs.at(-1), 1);
  const known = seen.filter((x) => x.total > 0);
  const sum = repos.reduce((n, r) => n + r.commits.length, 0);
  assert.ok(known.every((x) => x.total === sum && x.done <= x.total), JSON.stringify(known.find((x) => x.total !== sum || x.done > x.total)));
});

test('토큰이 없으면 401', async () => {
  await assert.rejects(collect('', { includePrivate: true, now: NOW }), { status: 401 });
});
