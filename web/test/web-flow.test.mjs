// 웹 흐름: 로그인 → head → [y/n] → 수집 → 결과. 실제 본편(SAMPLE 자른 것)에 가짜 DCLogic 을 얹어 node 에서 돈다.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitDc, cutSample, dcModule } from '../build/dc-split.mjs';
import { createWeb, blankPerson, describeError, fraction } from '../src/web.js';

/** @type {any} */ let Base;
const g = /** @type {any} */ (globalThis);
let hadWindow = false;

before(async () => {
  const html = fs.readFileSync(new URL('../../root/project/Main.dc.html', import.meta.url), 'utf8');
  const p = splitDc(html);
  const code = dcModule({ template: p.template, script: cutSample(p.script) });
  const mod = await import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
  // setState 를 곧바로 반영하는 대역. 화면은 그리지 않고 값만 본다
  class DCLogic {
    constructor(/** @type {any} */ props) { this.props = props || {}; this.state = {}; }
    setState(/** @type {any} */ u) { Object.assign(this.state, typeof u === 'function' ? u(this.state) : u); }
    forceUpdate() {}
  }
  Base = mod.defineComponent(DCLogic);
  hadWindow = 'window' in g;
  if (!hadWindow) g.window = {}; // reduced() 가 window.matchMedia 를 본다
});
after(() => { if (!hadWindow) delete g.window; });

const flush = () => new Promise((r) => setImmediate(r));

function deferred() {
  /** @type {(v: any) => void} */ let resolve = () => {};
  /** @type {(e: any) => void} */ let reject = () => {};
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
}

/** 가상 인물 하나를 수집 결과처럼 쓴다 */
function personOf(/** @type {string} */ who) {
  return new Base({ who }).src();
}

const HREF = 'https://github.com/apps/code-wrapped/installations/new';

/**
 * @param {{ callback?: any, popup?: boolean, head?: any, token?: string | null, installReady?: boolean,
 *   inst?: Promise<any> | { count: number, mine: boolean } | null }} [o]  inst: 로그인 직후 설치 확인의 답
 */
function setup(o = {}) {
  /** @type {{ includePrivate: boolean, d: ReturnType<typeof deferred>, onProgress: (p: any) => void, signal: AbortSignal }[]} */
  const jobs = [];
  /** @type {{ onDone: (why: string) => void, stopped: boolean, login: string, base: number | undefined, win: any }[]} */
  const watches = [];
  /** @type {[string, string][]} */
  const checks = [];
  const log = { cleared: 0, logins: 0, opened: 0 };
  const deps = {
    viewerHead: async () => o.head || { login: 'alice', id: 'U_1', publicRepos: 3 },
    collect: (/** @type {string} */ _t, /** @type {any} */ opt) => { const d = deferred(); jobs.push({ ...opt, d }); return d.promise; },
    auth: {
      getToken: () => (o.token === undefined ? 'tok' : o.token),
      clearToken: () => { log.cleared++; },
      beginLogin: async () => { log.logins++; },
      exchange: async (/** @type {any} */ cb) => { if (cb.code === 'bad') throw Object.assign(new Error('bad_verification_code'), { kind: 'login' }); return 'tok2'; },
    },
    callback: o.callback || null,
    installReady: o.installReady !== false,
    installHref: HREF,
    openInstall: () => { log.opened++; return o.popup === false ? null : /** @type {any} */ ({ closed: false }); },
    checkInstalls: async (/** @type {string} */ t, /** @type {string} */ login) => { checks.push([t, login]); return o.inst === undefined ? null : o.inst; },
    watchInstall: (/** @type {any} */ a) => { const w = { onDone: a.onDone, stopped: false, login: a.login, base: a.base, win: a.win }; watches.push(w); return () => { w.stopped = true; }; },
  };
  const Web = createWeb(Base, deps);
  const web = new Web({});
  return { web, jobs, watches, checks, log };
}

/** @param {any} web */
const lines = (web) => web.script.map((/** @type {any} */ l) => l.t);
/** @param {any} web */
const last = (web) => web.script[web.script.length - 1].t;

test('빈 사람으로도 모든 화면 값이 계산된다', () => {
  const { web } = setup();
  for (const screen of ['start', 'auth', 'loading', 'story']) {
    for (let i = 0; i < 11; i++) {
      web.state = { ...web.state, screen, i, st: 9000, au: 9000 };
      assert.doesNotThrow(() => web.renderVals(), screen + ' ' + i);
    }
  }
  assert.equal(blankPerson(null).U.login, '');
});

test('로그인 → head 줄 → 공개 수집을 뒤에서 시작', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  assert.equal(web.state.screen, 'loading');
  assert.ok(lines(web).some((/** @type {string} */ t) => t.startsWith('github authorized') && t.endsWith(' @alice')));
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0].includePrivate, false);
});

test('토큰이 없으면 GitHub 로그인으로 보낸다', async () => {
  const { web, log } = setup({ token: null });
  web.beginAuth();
  await flush();
  assert.equal(log.logins, 1);
  assert.equal(web.state.screen, 'auth');
});

test('n: 수집이 안 끝났으면 진행 줄로 기다리고, 끝나면 터미널을 이어 쓴다', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  jobs[0].onProgress({ phase: 'discover', done: 1, total: 4 }); // 묻기 전 진행은 보이지 않는다
  assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('discover repos')));
  web.answer(false);
  assert.equal(lines(web).at(-2), '> n');
  assert.match(last(web), /^discover repos \.+ 1\/4$/);
  jobs[0].onProgress({ phase: 'discover', done: 4, total: 4 });
  jobs[0].onProgress({ phase: 'history', done: 2, total: 10 });
  assert.equal(lines(web).filter((/** @type {string} */ t) => t.startsWith('discover repos')).length, 1, '같은 단계는 한 줄');
  let v = web.renderVals();
  assert.equal(v.loadDone, false);
  assert.equal(v.phaseLabel, 'FETCH');
  assert.equal(v.loadPct, 26); // discover 몫 10 + history 몫 80 의 2/10
  const person = personOf('회사원');
  jobs[0].d.resolve(person);
  await flush();
  const total = person.U.Y.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0);
  assert.ok(lines(web).includes('→ ' + total.toLocaleString() + ' commits'));
  assert.equal(lines(web).filter((/** @type {string} */ t) => /^> [yn]$/.test(t)).length, 1, '답 줄은 한 번만');
  web.state.pos = web.script.length;
  v = web.renderVals();
  assert.equal(v.loadDone, true);
  assert.equal(v.loadFail, false);
  assert.equal(web.src(), person);
});

test('진행 막대는 뒤로 가지 않는다', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  web.answer(false);
  /** @type {number[]} */
  const seen = [];
  const send = (/** @type {any} */ p) => { jobs[0].onProgress(p); seen.push(web.renderVals().loadPct); };
  send({ phase: 'discover', done: 1, total: 1 });
  send({ phase: 'history', done: 120, total: 0, frac: 0.3 });
  send({ phase: 'history', done: 229, total: 304, frac: 0.75 });
  send({ phase: 'history', done: 200, total: 305, frac: 0.6 }); // 늦게 온 작은 값
  send({ phase: 'langs', done: 0, total: 1 });
  send({ phase: 'langs', done: 1, total: 1 });
  assert.deepEqual(seen, [10, 34, 70, 70, 90, 100]);
  assert.equal(lines(web).filter((/** @type {string} */ t) => t.startsWith('read history')).length, 1);
  assert.match(lines(web).find((/** @type {string} */ t) => t.startsWith('read history')) || '', / 200\/305$/, '숫자는 받은 그대로');
});

test('fraction: 단계 몫과 frac 우선', () => {
  assert.equal(fraction({ phase: 'discover', done: 0, total: 0 }), 0);
  assert.equal(fraction({ phase: 'history', done: 5, total: 10 }), 0.5);
  assert.equal(fraction({ phase: 'history', done: 5, total: 10, frac: 1 }), 0.9);
  assert.equal(fraction({ phase: 'langs', done: 9, total: 3 }), 1);
  assert.equal(fraction({ phase: 'todo', done: 1, total: 1 }), 0);
});

test('수집이 끝나면 토큰을 지우고, 처음으로는 다시 로그인부터', async () => {
  const { web, jobs, log } = setup();
  web.beginAuth();
  await flush();
  web.answer(false);
  assert.equal(log.cleared, 0, '수집 중에는 지우지 않는다');
  jobs[0].d.resolve(personOf('회사원'));
  await flush();
  assert.equal(log.cleared, 1);
  assert.equal(web.token, '');
  web.renderVals().restart();
  assert.equal(log.cleared, 2);
});

test('올해 커밋이 0 이면 결과 보기를 내지 않는다', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  web.answer(false);
  const p = personOf('회사원');
  jobs[0].d.resolve({ U: { ...p.U, Y: p.U.Y.map(() => 0) }, T: p.T });
  await flush();
  assert.equal(last(web), '→ 0 commits in 2026');
  assert.equal(web.person, null, '0 인 사람은 화면 자료로 넣지 않는다');
  web.state.pos = web.script.length;
  const v = web.renderVals();
  assert.equal(v.loadDone, false);
  assert.equal(v.phaseLabel, 'DONE');
});

test('다 못 받았는데 0 이면 0 이라고 하지 않고, 멈춘 까닭별로 알린다', async () => {
  for (const [stop, want] of /** @type {const} */ ([
    ['rate', '✗ rate limit · 잠시 뒤 다시 해 주세요'],
    ['time', '✗ timeout · 시간 안에 다 못 받았습니다'],
    [null, '✗ partial · 다 못 받았습니다'],
  ])) {
    const { web, jobs } = setup();
    web.beginAuth();
    await flush();
    web.answer(false);
    const p = personOf('회사원');
    jobs[0].d.resolve({ U: { ...p.U, Y: p.U.Y.map(() => 0) }, T: { ...p.T, partial: true, stop } });
    await flush();
    assert.equal(last(web), want, String(stop));
    assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('→ 0 commits')));
    assert.equal(web.renderVals().phaseLabel, 'FAIL');
  }
});

test('401 이면 토큰을 지우고 한 줄로 알리고, 처음으로 돌아갈 수 있다', async () => {
  const { web, jobs, log } = setup();
  web.beginAuth();
  await flush();
  web.answer(false);
  jobs[0].d.reject({ kind: 'auth', status: 401 });
  await flush();
  assert.equal(log.cleared, 1);
  assert.equal(last(web), '✗ 401 · 다시 로그인해 주세요');
  const v = web.renderVals();
  assert.equal(v.loadFail, true);
  assert.equal(v.phaseLabel, 'FAIL');
  v.restart();
  assert.equal(web.state.screen, 'start');
  assert.equal(web.failed, '');
});

test('묻기 전에 수집이 실패해도 터미널에 남고 [y/n] 을 다시 묻지 않는다', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  jobs[0].d.reject({ kind: 'rate', status: 403 });
  await flush();
  assert.equal(web.state.screen, 'loading', '아직 묻지 않았으면 결과를 기다리지 않는다');
  web.answer(false);
  await flush();
  assert.equal(last(web), '✗ rate limit · 잠시 뒤 다시 해 주세요');
  assert.equal(web.answered, true);
});

test('y: 설치 창을 열고, 설치가 끝나면 공개 작업을 끊고 비공개까지 수집', async () => {
  const { web, jobs, watches, checks, log } = setup({ inst: { count: 1, mine: false } });
  web.beginAuth();
  await flush();
  assert.deepEqual(checks, [['tok', 'alice']], '로그인 직후 설치 상태를 미리 본다');
  web.answer(true);
  assert.equal(log.opened, 1);
  assert.equal(watches[0].login, 'alice');
  assert.equal(watches[0].base, 1, '미리 본 설치 수를 기준으로 넘긴다');
  assert.ok(watches[0].win);
  assert.equal(web.state.screen, 'auth');
  assert.equal(web.state.authMsg, 'GitHub 앱 설치 중');
  assert.equal(lines(web).at(-1), 'uninstall .. github.com/settings/installations', '> y 바로 다음 줄');
  assert.equal(lines(web).at(-2), '> y');
  assert.ok(web.renderVals().canSkip, '설치 대기 화면에서 건너뛸 수 있다');
  watches[0].onDone('installed');
  assert.equal(web.renderVals().canSkip, false);
  assert.ok(jobs[0].signal.aborted);
  assert.equal(jobs[1].includePrivate, true);
  assert.equal(web.state.screen, 'loading');
  jobs[0].d.reject(new DOMException('aborted', 'AbortError')); // 끊긴 작업의 거절은 무시된다
  jobs[1].d.resolve(personOf('회사원'));
  await flush();
  assert.ok(lines(web).some((/** @type {string} */ t) => t.startsWith('scope repo (read)')), '비공개 모드 줄');
  assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('✗')));
});

test('y 인데 5분이 넘으면 공개만으로', async () => {
  const { web, jobs, watches } = setup();
  web.beginAuth();
  await flush();
  web.answer(true);
  watches[0].onDone('timeout');
  assert.equal(jobs.length, 1);
  assert.equal(web.state.mode, 'public');
  assert.match(last(web), /^install \.+ timeout$/);
  jobs[0].d.resolve(personOf('회사원'));
  await flush();
  // head 의 "private repos ... locked" 는 늘 있다. 비공개 모드에서만 나오는 줄을 본다
  assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('scope repo (read)')));
  assert.ok(lines(web).includes('→ ' + personOf('회사원').T.repos.filter((/** @type {any} */ r) => r[1] === 'PUBLIC').length + ' repositories'));
});

test('설치 대기에서 공개만 보기를 누르면 감시를 끊고 공개 수집으로', async () => {
  const { web, jobs, watches } = setup();
  web.beginAuth();
  await flush();
  web.answer(true);
  web.renderVals().skipInstall();
  assert.equal(watches[0].stopped, true);
  assert.equal(web.state.screen, 'loading');
  assert.equal(web.state.mode, 'public');
  assert.match(last(web), /^install \.+ skipped$/);
  assert.equal(web.renderVals().canSkip, false);
  watches[0].onDone('installed'); // 끊긴 감시가 늦게 알려도 비공개 수집을 시작하지 않는다
  assert.equal(jobs.length, 1);
  jobs[0].d.resolve(personOf('회사원'));
  await flush();
  assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('scope repo (read)')));
});

test('앱 이름 설정이 틀리면 y 도 창을 열지 않고 공개만으로', async () => {
  const { web, jobs, watches, log } = setup({ installReady: false });
  web.beginAuth();
  await flush();
  web.answer(true);
  assert.equal(log.opened, 0);
  assert.equal(watches.length, 0);
  assert.equal(last(web), 'install ... unavailable');
  assert.equal(web.state.mode, 'public');
  jobs[0].d.resolve(personOf('회사원'));
  await flush();
  assert.equal(web.person.U.login, 'office-dev');
});

test('창이 null 이어도(앱 안 브라우저) 공개로 빠지지 않고 대기 화면에서 설치 화면을 다시 열 수 있다', async () => {
  const { web, jobs, watches } = setup({ popup: false });
  web.beginAuth();
  await flush();
  web.answer(true);
  assert.equal(watches.length, 1, '창이 없어도 감시한다');
  assert.equal(watches[0].win, null);
  assert.equal(watches[0].base, undefined, '미리 본 값이 없으면 기준을 넘기지 않는다');
  assert.equal(web.state.screen, 'auth');
  assert.equal(web.state.mode, 'private');
  assert.equal(web.state.authMsg, '설치 화면을 열어 주세요', '창이 떴는지 모르니 열어 달라고 한다');
  const v = web.renderVals();
  assert.equal(v.canSkip, true);
  assert.equal(v.installHref, HREF, '설치 화면 열기 링크');
  watches[0].onDone('installed');
  assert.equal(jobs[1].includePrivate, true);
});

test('설치 대기에서 설치했어요를 누르면 감시를 끊고 바로 비공개 수집으로', async () => {
  const { web, jobs, watches } = setup();
  web.beginAuth();
  await flush();
  web.answer(true);
  web.renderVals().confirmInstall();
  assert.equal(watches[0].stopped, true);
  assert.equal(web.state.screen, 'loading');
  assert.equal(web.state.mode, 'private');
  assert.ok(jobs[0].signal.aborted, '공개 작업은 끊는다');
  assert.equal(jobs[1].includePrivate, true);
  assert.match(last(web), /^install \.+ confirmed by user$/, '넘어간 까닭 한 줄');
  assert.equal(web.renderVals().canSkip, false);
  watches[0].onDone('installed'); // 끊긴 감시가 늦게 알려도 수집을 또 시작하지 않는다
  web.renderVals().confirmInstall(); // 두 번 눌러도
  assert.equal(jobs.length, 2);
  jobs[1].d.resolve(personOf('회사원'));
  await flush();
  assert.ok(lines(web).some((/** @type {string} */ t) => t.startsWith('scope repo (read)')));
});

test('이미 설치한 사람의 y: 창을 열지 않고 바로 비공개 수집', async () => {
  const { web, jobs, watches, log } = setup({ inst: { count: 2, mine: true } });
  web.beginAuth();
  await flush();
  web.answer(true);
  assert.equal(log.opened, 0, '설치 창을 열지 않는다');
  assert.equal(watches.length, 0, '감시하지 않는다');
  assert.equal(web.state.screen, 'loading');
  assert.equal(web.state.mode, 'private');
  assert.ok(jobs[0].signal.aborted, '공개 작업은 끊는다');
  assert.equal(jobs[1].includePrivate, true);
  assert.ok(lines(web).some((/** @type {string} */ t) => /^github app \.+ installed$/.test(t)), '설치돼 있다는 줄');
  jobs[1].d.resolve(personOf('회사원'));
  await flush();
  assert.ok(lines(web).some((/** @type {string} */ t) => t.startsWith('scope repo (read)')));
  assert.ok(!lines(web).some((/** @type {string} */ t) => t.startsWith('✗')));
});

test('설치 확인이 늦게 오면 y 는 창을 열고, 처음으로 돌아간 뒤 온 답은 버린다', async () => {
  const late = deferred();
  const a = setup({ inst: late.promise });
  a.web.beginAuth();
  await flush();
  a.web.answer(true);
  assert.equal(a.log.opened, 1, '답이 오기 전이면 창을 연다');
  a.web.renderVals().restart();
  late.resolve({ count: 1, mine: true });
  await flush();
  assert.equal(a.web.inst, null, '다른 흐름의 답');

  const fail = setup({ inst: Promise.reject(new Error('x')) });
  fail.web.beginAuth();
  await flush();
  assert.equal(fail.web.inst, null, '실패는 null');
  fail.web.answer(true);
  assert.equal(fail.log.opened, 1);
});

test('처음으로 돌아간 뒤 늦게 끝난 수집은 화면을 바꾸지 않는다', async () => {
  const { web, jobs } = setup();
  web.beginAuth();
  await flush();
  web.answer(false);
  web.renderVals().restart();
  const before = lines(web).length;
  jobs[0].d.resolve(personOf('회사원'));
  await flush();
  assert.equal(lines(web).length, before);
  assert.equal(web.person, null);
  assert.ok(jobs[0].signal.aborted);
});

test('콜백: code 를 교환해 들어가고, 실패는 login 줄로', async () => {
  const ok = setup({ callback: { code: 'c', verifier: 'v', redirectUri: 'r' } });
  ok.web.componentDidMount();
  await flush(); await flush();
  assert.equal(ok.web.token, 'tok2');
  assert.equal(ok.web.state.screen, 'loading');
  ok.web.componentWillUnmount();

  const bad = setup({ callback: { code: 'bad', verifier: 'v', redirectUri: 'r' } });
  bad.web.componentDidMount();
  await flush();
  assert.equal(last(bad.web), '✗ login · bad_verification_code');
  bad.web.componentWillUnmount();

  const denied = setup({ callback: { error: 'access_denied' } });
  denied.web.componentDidMount();
  assert.equal(last(denied.web), '✗ login · access_denied');
  denied.web.componentWillUnmount();
});

test('데모는 캔버스 흐름 그대로, 가상 인물 자료로', () => {
  const Web = createWeb(Base, /** @type {any} */ ({ callback: { code: 'x' } }));
  const web = new Web({ who: '회사원' });
  assert.equal(web.src().U.login, 'office-dev');
  web.start();
  web.answer(false);
  assert.ok(lines(web).some((/** @type {string} */ t) => t.endsWith(' @office-dev')));
  assert.ok(web.renderVals().restart === web.restart || typeof web.renderVals().restart === 'function');
});

test('불러오기 재생: 탭이 숨어 타이머가 늦게 와도 흐른 시간만큼 따라잡는다', (t) => {
  let now = 10000;
  t.mock.method(Date, 'now', () => now);
  /** @type {(() => void)[]} */ const cbs = [];
  t.mock.method(globalThis, 'setInterval', (/** @type {() => void} */ f) => cbs.push(f));
  t.mock.method(globalThis, 'clearInterval', () => {});
  const c = new Base({});
  c.componentDidMount();
  const load = cbs[c.timer - 1]; // setInterval 대역은 1 부터 센 번호를 돌려준다
  c.script = Array.from({ length: 300 }, (_, k) => ({ t: 'l' + k, k: 'cmd', ph: 1, tag: '', hold: 0 }));
  c.calcRng();
  c.answered = true;
  c.wait = 0;
  c.state = { ...c.state, screen: 'loading', boot: 13, pos: 0, asking: false };
  load();
  assert.equal(c.state.pos, 1, '첫 틱은 한 걸음');
  for (let k = 0; k < 5; k++) { now += 55 + (k % 2 ? 3 : -3); load(); }
  assert.equal(c.state.pos, 6, '보일 때는 틱마다 한 걸음(시각이 조금 흔들려도)');
  now += 3000; load();
  assert.equal(c.state.pos, 6 + Math.floor(3000 / 55), '3초 숨김 뒤 한 틱에 54 걸음');
  c.state.screen = 'auth'; load();
  now += 60000;
  c.state.screen = 'loading'; load();
  assert.equal(c.state.pos, 61, '다른 화면에 있던 시간은 몰아서 가지 않는다');
  now += 10 * 60000; load();
  assert.equal(c.state.pos, 300, '끝에 닿으면 멈춘다(상한 안에서)');
  c.script = Array.from({ length: 3000 }, (_, k) => ({ t: 'm' + k, k: 'cmd', ph: 1, tag: '', hold: 0 }));
  c.calcRng();
  c.state.pos = 0;
  now += 10 * 60000; load();
  assert.equal(c.state.pos, 1200, '한 틱에 1200 걸음(66초)까지만');
  now += 55; load();
  assert.equal(c.state.pos, 1201, '그다음 틱은 다시 한 걸음');
});

test('불러오기 재생: 기다림(hold)과 묻기도 몰아서 간 걸음 안에서 처리한다', (t) => {
  let now = 0;
  t.mock.method(Date, 'now', () => now);
  /** @type {(() => void)[]} */ const cbs = [];
  t.mock.method(globalThis, 'setInterval', (/** @type {() => void} */ f) => cbs.push(f));
  t.mock.method(globalThis, 'clearInterval', () => {});
  const c = new Base({});
  c.componentDidMount();
  const load = cbs[c.timer - 1];
  c.script = [{ t: 'a', k: 'cmd', ph: 0, tag: '', hold: 10 }, { t: 'b', k: 'cmd', ph: 0, tag: '', hold: 0 }];
  c.calcRng();
  c.answered = false;
  c.wait = 0;
  c.state = { ...c.state, screen: 'loading', boot: 0, pos: 0, asking: false };
  now = 1; load();
  assert.equal(c.state.boot, 1);
  now += 55 * 12; load(); // 부팅 12 걸음
  assert.deepEqual([c.state.boot, c.state.pos], [13, 0]);
  now += 55 * 6; load(); // a 를 찍고 기다림 10 중 5
  assert.deepEqual([c.state.pos, c.wait], [1, 5]);
  now += 55 * 20; load(); // 남은 기다림 5, b, 끝에 닿아 묻기
  assert.deepEqual([c.state.pos, c.wait, c.state.asking], [2, 0, true]);
});

test('오류 문구', () => {
  assert.equal(describeError({ kind: 'secondary', status: 403 }).kind, 'rate');
  assert.equal(describeError({ kind: 'transient', status: 0, message: '네트워크 오류' }).text, 'network · 연결을 확인해 주세요');
  assert.equal(describeError({ kind: 'transient', status: 502, message: 'HTTP 502' }).text, 'error · HTTP 502');
  assert.equal(describeError(new TypeError("Cannot read properties of null (reading 'x')")).kind, 'error', '코드 오류는 망 탓이 아니다');
  assert.equal(describeError(Object.assign(new Error('t'), { name: 'TimeoutError' })).kind, 'error');
  assert.equal(describeError({ kind: 'forbidden', status: 403, message: 'x' }).text, 'error · x');
  assert.equal(describeError(null).kind, 'error');
});

/** 마지막 장까지 간 웹앱. 그림과 공유는 가짜다. @param {'shared' | 'cancel' | 'saved'} how @param {boolean} topPrivate */
function atLast(how, topPrivate) {
  /** @type {any[]} */ const cards = [];
  const Web = createWeb(Base, /** @type {any} */ ({ callback: null, drawCard: async (/** @type {any} */ c) => { cards.push(c); return 'png'; }, shareCard: async () => how }));
  const web = new Web({ who: '회사원' });
  const p = web.src();
  p.U.topPrivate = topPrivate;
  web.setState = (/** @type {any} */ s) => { web.state = { ...web.state, ...s }; };
  web.state = { ...web.state, screen: 'story', i: 10, st: 9000, au: 9000 };
  web.renderVals();
  web.componentDidUpdate();
  return { web, cards };
}

test('공유하기: 마지막 장에서 그림을 한 번만 그리고, 저장으로 끝났을 때만 버튼에 알린다', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const [how, label] of /** @type {const} */ ([['shared', '공유하기'], ['cancel', '공유하기'], ['saved', '그림으로 저장했습니다']])) {
    const { web, cards } = atLast(how, false);
    web.componentDidUpdate();
    await web.renderVals().share();
    assert.equal(cards.length, 1, how);
    assert.equal(web.renderVals().shareLabel, label, how);
    t.mock.timers.tick(3000);
    assert.equal(web.renderVals().shareLabel, '공유하기', how);
  }
});

test('공유 그림: 제일 많이 한 곳이 비공개 저장소면 이름을 가린다', () => {
  const top = (/** @type {boolean} */ pri) => atLast('shared', pri).cards[0].rows.find((/** @type {string[]} */ r) => r[0] === '제일 많이 한 곳');
  assert.deepEqual(top(false), ['제일 많이 한 곳', 'api-server']);
  assert.deepEqual(top(true), ['제일 많이 한 곳', '비공개 저장소']);
});
