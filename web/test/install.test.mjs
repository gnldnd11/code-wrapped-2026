// 설치 확인과 설치 감시.
// 감시는 둘로만 끝난다: 확인해 보니 설치됨(본인 계정 설치·설치 수 증가) / 시간 초과(끝나기 전 마지막 확인 한 번).
// 탭으로 돌아옴·창 초점·설치 창 닫힘·설치 끝 페이지 알림은 끝내지 않고 곧바로 한 번 확인하게만 한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isAppSlug, installUrl, checkInstalls, watchInstall } from '../src/install.js';

const tick = (ms = 0) => new Promise((r) => setTimeout(r, ms));

/** 처리기를 모았다가 fire 로 부르는 이벤트 대상 대역 */
function target() {
  /** @type {Set<() => void>} */ const fns = new Set();
  return {
    addEventListener: (/** @type {string} */ _t, /** @type {() => void} */ f) => fns.add(f),
    removeEventListener: (/** @type {string} */ _t, /** @type {() => void} */ f) => fns.delete(f),
    fire() { for (const f of fns) f(); },
    get listeners() { return fns.size; },
  };
}

/** document 대역. defaultView 는 창 초점(focus)을 받는 window 대역 */
function fakeDoc() {
  return { ...target(), hidden: false, defaultView: target() };
}

/**
 * 부를 때마다 차례로 답하는 설치 API 대역. 수는 설치 수, mine 은 본인 계정 설치, 'fail' 은 망 오류
 * @param {(number | 'fail' | { count: number, mine: boolean })[]} answers
 */
function installs(answers) {
  /** @type {{ url: string, headers: any, signal: AbortSignal | undefined }[]} */ const seen = [];
  let i = 0;
  const fetchImpl = /** @type {typeof fetch} */ (async (url, init) => {
    seen.push({ url: String(url), headers: init?.headers, signal: init?.signal ?? undefined });
    const a = answers[Math.min(i++, answers.length - 1)];
    if (a === 'fail') throw new TypeError('network');
    const { count, mine } = typeof a === 'number' ? { count: a, mine: false } : a;
    const others = Array.from({ length: Math.max(0, count - (mine ? 1 : 0)) }, (_, k) => ({ account: { login: 'org-' + k } }));
    return Response.json({ total_count: count, installations: mine ? [...others, { account: { login: 'Alice' } }] : others });
  });
  return { fetchImpl, seen, get calls() { return seen.length; } };
}

/** @param {Partial<Parameters<typeof watchInstall>[0]>} o */
function watch(o) {
  /** @type {string[]} */ const ends = [];
  const doc = /** @type {any} */ (o.doc || fakeDoc());
  const stop = watchInstall({
    token: 'tok', login: 'alice', win: null, every: 5, limit: 1000, channel: null,
    fetchImpl: installs([0]).fetchImpl, ...o, doc, onDone: (why) => ends.push(why),
  });
  return { ends, stop, doc };
}

test('installUrl 은 앱 이름을 검사한다', () => {
  assert.equal(installUrl('code-wrapped'), 'https://github.com/apps/code-wrapped/installations/new');
  assert.throws(() => installUrl('../evil'));
  assert.throws(() => installUrl(''));
  assert.equal(isAppSlug('code-wrapped'), true);
  assert.equal(isAppSlug(''), false);
  assert.equal(isAppSlug('Code Wrapped'), false);
  assert.equal(isAppSlug(undefined), false);
});

test('checkInstalls: 설치 수와 본인 계정 설치를 대소문자 없이 본다', async () => {
  const api = installs([{ count: 2, mine: true }]);
  assert.deepEqual(await checkInstalls({ token: 'tok', login: 'ALICE', fetchImpl: api.fetchImpl }), { count: 2, mine: true });
  assert.equal(api.seen[0].url, 'https://api.github.com/user/installations?per_page=100');
  assert.equal(api.seen[0].headers.authorization, 'Bearer tok');
  assert.equal(api.seen[0].headers.accept, 'application/vnd.github+json');
  assert.ok(api.seen[0].signal instanceof AbortSignal && !api.seen[0].signal.aborted, '요청마다 시간 제한 신호');
  assert.deepEqual(await checkInstalls({ token: 'tok', login: 'alice', fetchImpl: installs([3]).fetchImpl }), { count: 3, mine: false }, '조직 설치만 있으면 mine 아님');
  assert.deepEqual(await checkInstalls({ token: 'tok', login: 'alice', fetchImpl: installs([0]).fetchImpl }), { count: 0, mine: false });
});

test('checkInstalls: 실패·형식 오류는 null', async () => {
  /** @param {() => Promise<Response>} f */
  const run = (f) => checkInstalls({ token: 'tok', login: 'alice', fetchImpl: /** @type {typeof fetch} */ (f) });
  assert.equal(await run(async () => { throw new TypeError('network'); }), null);
  assert.equal(await run(async () => Response.json({ message: 'Bad credentials' }, { status: 401 })), null);
  assert.equal(await run(async () => Response.json({ installations: [] })), null, 'total_count 없음');
  assert.equal(await run(async () => Response.json({ total_count: 1 })), null, 'installations 없음');
  assert.equal(await run(async () => new Response('<html>', { status: 200 })), null, 'JSON 아님');
  assert.deepEqual(await run(async () => Response.json({ total_count: 1, installations: [null, { account: null }] })), { count: 1, mine: false }, '빈 칸은 건너뛴다');
});

test('checkInstalls: 바깥 신호로 끊으면 null', async () => {
  const ac = new AbortController();
  ac.abort();
  /** @type {AbortSignal | undefined} */ let got;
  const f = /** @type {typeof fetch} */ (async (_u, init) => { got = init?.signal ?? undefined; if (got?.aborted) throw new DOMException('aborted', 'AbortError'); return Response.json({ total_count: 0, installations: [] }); });
  assert.equal(await checkInstalls({ token: 'tok', login: 'alice', fetchImpl: f, signal: ac.signal }), null);
  assert.ok(got && got.aborted);
});

test('앞 판이 안 끝났으면 새 판을 시작하지 않고, 요청마다 시간 제한 신호를 단다', async () => {
  let inFlight = 0, most = 0, calls = 0;
  /** @type {{ s: AbortSignal | undefined, live: boolean }[]} */ const signals = [];
  const slow = /** @type {typeof fetch} */ (async (_u, init) => {
    calls += 1; inFlight += 1; most = Math.max(most, inFlight);
    const s = init?.signal ?? undefined;
    signals.push({ s, live: !!s && !s.aborted });
    await tick(40);
    inFlight -= 1;
    return Response.json({ total_count: 0, installations: [] });
  });
  const w = watch({ fetchImpl: slow, every: 5 });
  await tick(130);
  const flying = inFlight;
  w.stop();
  assert.equal(most, 1, '겹친 요청 없음');
  assert.ok(calls >= 2 && calls <= 4, `${calls} 번`);
  assert.equal(signals.length, calls);
  assert.ok(signals.every((x) => x.s instanceof AbortSignal && x.live), '보낼 때는 살아 있는 신호');
  if (flying) assert.equal(signals[signals.length - 1].s?.aborted, true, 'stop 이 진행 중인 마지막 요청을 끊었다');
});

test('기준이 없으면 첫 성공값을 기준으로, 설치 수가 늘면 installed. 실패한 판은 건너뛴다', async () => {
  const api = installs([1, 'fail', 1, 2]);
  const w = watch({ fetchImpl: api.fetchImpl });
  await tick(60);
  assert.deepEqual(w.ends, ['installed']);
  assert.equal(w.doc.listeners, 0, '끝나면 처리기를 뗀다');
  assert.equal(w.doc.defaultView.listeners, 0);
});

test('미리 받은 기준(base)이 있으면 첫 확인에서 늘었어도 installed', async () => {
  const w = watch({ fetchImpl: installs([2]).fetchImpl, base: 1 });
  await tick(20);
  assert.deepEqual(w.ends, ['installed']);
  const same = watch({ fetchImpl: installs([1]).fetchImpl, base: 1 });
  await tick(30);
  assert.deepEqual(same.ends, [], '기준과 같으면 기다린다');
  same.stop();
});

test('설치 수가 줄면 installed 가 아니고, 줄어든 수에서 다시 센다', async () => {
  const down = watch({ fetchImpl: installs([2, 1, 1]).fetchImpl });
  await tick(40);
  assert.deepEqual(down.ends, [], '2 에서 1 로 준 것은 설치가 아니다');
  down.stop();
  const based = watch({ fetchImpl: installs([0]).fetchImpl, base: 1 });
  await tick(30);
  assert.deepEqual(based.ends, [], '미리 받은 기준보다 적어도 설치가 아니다');
  based.stop();
  const back = watch({ fetchImpl: installs([2, 1, 2]).fetchImpl });
  await tick(40);
  assert.deepEqual(back.ends, ['installed'], '줄었다가 다시 늘면 설치');
});

test('본인 계정 설치가 보이면 설치 수와 상관없이 installed', async () => {
  const w = watch({ fetchImpl: installs([{ count: 1, mine: true }]).fetchImpl, base: 5 });
  await tick(20);
  assert.deepEqual(w.ends, ['installed']);
});

test('설치 끝 페이지의 알림은 끝내지 않고 확인을 부른다. 확인이 0 이면 계속 기다린다', async () => {
  const ch = { onmessage: /** @type {any} */ (null), closed: false, close() { this.closed = true; } };
  const api = installs([0, 0, 1]);
  const w = watch({ channel: ch, every: 1000, fetchImpl: api.fetchImpl });
  await tick(10);
  assert.equal(api.calls, 1);
  ch.onmessage({ data: 'other' });
  await tick(10);
  assert.equal(api.calls, 1, '다른 알림은 무시');
  ch.onmessage({ data: 'installed' });
  await tick(10);
  assert.equal(api.calls, 2, '알림이 확인을 부른다');
  assert.deepEqual(w.ends, [], '확인이 0 이면 계속 기다린다');
  ch.onmessage({ data: 'installed' });
  await tick(10);
  assert.deepEqual(w.ends, ['installed']);
  assert.ok(ch.closed);
});

test('확인 중에 돌아오면 그 판이 끝난 뒤 한 번 더 본다(진행 중인 판은 낡았을 수 있다)', async () => {
  let calls = 0;
  const slow = /** @type {typeof fetch} */ (async () => { calls += 1; await tick(30); return Response.json({ total_count: calls >= 2 ? 1 : 0, installations: [] }); });
  const w = watch({ fetchImpl: slow, every: 1000, base: 0 });
  await tick(5);
  w.doc.hidden = false; w.doc.fire();
  await tick(5);
  assert.equal(calls, 1, '겹치지 않는다');
  await tick(80);
  assert.equal(calls, 2, '앞 판이 끝난 뒤 한 번 더');
  assert.deepEqual(w.ends, ['installed']);
});

test('stop 은 진행 중인 확인 요청을 끊는다', async () => {
  /** @type {AbortSignal | undefined} */ let got;
  const hang = /** @type {typeof fetch} */ ((_u, init) => new Promise((_res, rej) => {
    got = init?.signal ?? undefined;
    got?.addEventListener('abort', () => rej(new DOMException('aborted', 'AbortError')));
  }));
  const w = watch({ fetchImpl: hang, every: 1000 });
  await tick(5);
  assert.ok(got && !got.aborted);
  w.stop();
  assert.equal(got.aborted, true);
  await tick(10);
  assert.deepEqual(w.ends, [], '끊긴 판은 아무것도 알리지 않는다');
});

test('탭으로 돌아옴·창 초점은 끝내지 않고 곧바로 한 번 확인한다', async () => {
  const api = installs([0]);
  const w = watch({ fetchImpl: api.fetchImpl, every: 1000 });
  await tick(10);
  assert.equal(api.calls, 1, '시작할 때 한 번');
  w.doc.hidden = true; w.doc.fire();
  await tick(10);
  assert.equal(api.calls, 1, '숨을 때는 확인하지 않는다');
  w.doc.hidden = false; w.doc.fire();
  await tick(10);
  assert.equal(api.calls, 2, '돌아오면 확인');
  w.doc.defaultView.fire();
  await tick(10);
  assert.equal(api.calls, 3, '초점이 오면 확인');
  assert.deepEqual(w.ends, [], '돌아옴·초점으로는 끝나지 않는다');
  w.stop();
});

test('설치 창이 닫히면 끝내지 않고 딱 한 번 확인한다. 창이 없어도(null) 감시한다', async () => {
  const api = installs([0]);
  const win = /** @type {any} */ ({ closed: false });
  // 확인 간격 1.5초. 닫힘 엿보기는 0.5초마다라 1.2초 안에 두 번 돈다. 스스로 멈추지 않으면 확인이 셋이 된다
  const w = watch({ fetchImpl: api.fetchImpl, win, every: 1500, limit: 5000 });
  await tick(10);
  assert.equal(api.calls, 1);
  win.closed = true;
  await tick(1200);
  assert.equal(api.calls, 2, '닫힘을 보면 확인 한 번, 그 뒤로는 엿보지 않는다');
  assert.deepEqual(w.ends, []);
  w.stop();

  const none = installs([0, 1]);
  const n = watch({ fetchImpl: none.fetchImpl, win: null });
  await tick(40);
  assert.deepEqual(n.ends, ['installed'], '창 없이도 확인으로 알아챈다');
});

test('시간이 다 되면 마지막 확인 한 번을 보고 끝낸다: 설치가 보이면 installed', async () => {
  const api = installs([0, 1]);
  const w = watch({ fetchImpl: api.fetchImpl, limit: 20, every: 1000 });
  await tick(50);
  assert.equal(api.calls, 2, '시작 한 번, 끝나기 전 한 번');
  assert.deepEqual(w.ends, ['installed']);
});

test('시간이 다 될 때 확인이 진행 중이면 그 답을 기다린다', async () => {
  let calls = 0;
  const slow = /** @type {typeof fetch} */ (async () => { calls += 1; await tick(40); return Response.json({ total_count: 1, installations: [{ account: { login: 'alice' } }] }); });
  const w = watch({ fetchImpl: slow, limit: 10, every: 1000 });
  await tick(25);
  assert.deepEqual(w.ends, [], '시간은 지났지만 진행 중인 답을 기다린다');
  await tick(40);
  assert.equal(calls, 1, '새로 묻지 않고 진행 중인 판을 쓴다');
  assert.deepEqual(w.ends, ['installed']);
});

test('시간이 넘으면 timeout, stop 뒤에는 아무것도 안 부른다', async () => {
  const w = watch({ limit: 20, every: 1000 });
  await tick(50);
  assert.deepEqual(w.ends, ['timeout']);
  const w2 = watch({ limit: 20, every: 5, fetchImpl: installs([0, 1]).fetchImpl });
  w2.stop();
  await tick(50);
  assert.deepEqual(w2.ends, []);
});
