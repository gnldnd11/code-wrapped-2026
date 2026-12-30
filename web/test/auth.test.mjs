// 로그인(PKCE)·콜백·토큰 보관
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { b64url, randomToken, challengeOf, authorizeUrl, beginLogin, takeCallback, exchange, getToken, clearToken } from '../src/auth.js';

/** sessionStorage 대역 */
function memStore() {
  const m = new Map();
  return /** @type {Storage & { m: Map<string, string> }} */ ({
    m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
    clear: () => m.clear(),
    key: () => null,
    get length() { return m.size; },
  });
}

/** @param {string} href */
function fakeWin(href) {
  const u = new URL(href);
  const store = memStore();
  /** @type {string[]} */ const went = [];
  /** @type {string[]} */ const replaced = [];
  const win = {
    sessionStorage: store,
    location: { origin: u.origin, pathname: u.pathname, search: u.search, assign: (/** @type {string} */ to) => went.push(to) },
    history: { replaceState: (/** @type {unknown} */ _s, /** @type {string} */ _t, /** @type {string} */ to) => { replaced.push(to); } },
  };
  return { win: /** @type {Window} */ (/** @type {unknown} */ (win)), store, went, replaced };
}

test('RFC 7636 부록 B 의 S256 시험값', async () => {
  assert.equal(await challengeOf('dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk'), 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
});

test('b64url 은 +/= 를 쓰지 않고, verifier 는 RFC 7636 길이 안이다', () => {
  assert.equal(b64url(new Uint8Array([251, 255, 254])), '-__-');
  const v = randomToken(32);
  assert.match(v, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(randomToken(32), v);
});

test('authorizeUrl 에 PKCE 값이 다 실린다', () => {
  const u = new URL(authorizeUrl({ clientId: 'Iv1.x', redirectUri: 'http://localhost:5178/callback', state: 's1', challenge: 'c1' }));
  assert.equal(u.origin + u.pathname, 'https://github.com/login/oauth/authorize');
  assert.deepEqual(Object.fromEntries(u.searchParams), {
    client_id: 'Iv1.x', redirect_uri: 'http://localhost:5178/callback', state: 's1', code_challenge: 'c1', code_challenge_method: 'S256', prompt: 'select_account',
  });
});

test('beginLogin 은 state·verifier 를 sessionStorage 에 두고 GitHub 로 보낸다', async () => {
  const { win, store, went } = fakeWin('http://localhost:5178/');
  await beginLogin({ clientId: 'Iv1.x', win });
  const u = new URL(went[0]);
  assert.equal(u.searchParams.get('state'), store.getItem('cw.oauth.state'));
  assert.equal(u.searchParams.get('code_challenge'), await challengeOf(/** @type {string} */ (store.getItem('cw.oauth.verifier'))));
  assert.equal(u.searchParams.get('redirect_uri'), 'http://localhost:5178/callback');
});

test('앱 등록 전(client id 없음)에는 login 오류', async () => {
  const { win } = fakeWin('http://localhost:5178/');
  await assert.rejects(beginLogin({ clientId: '', win }), (e) => /** @type {any} */ (e).kind === 'login' && /** @type {Error} */ (e).message === 'app_not_registered');
});

test('콜백: code 를 주소창에서 바로 지우고 state 를 맞춘다', () => {
  const { win, store, replaced } = fakeWin('http://localhost:5178/callback?code=abc&state=s1');
  store.setItem('cw.oauth.state', 's1');
  store.setItem('cw.oauth.verifier', 'v'.repeat(43));
  assert.deepEqual(takeCallback(win), { code: 'abc', verifier: 'v'.repeat(43), redirectUri: 'http://localhost:5178/callback' });
  assert.deepEqual(replaced, ['/']);
  assert.equal(store.length, 0, '한 번 쓴 state·verifier 는 지운다');
});

test('콜백: state 가 다르거나 없으면 state 오류, 거절은 코드 이름만', () => {
  const a = fakeWin('http://localhost:5178/callback?code=abc&state=zzz');
  a.store.setItem('cw.oauth.state', 's1');
  a.store.setItem('cw.oauth.verifier', 'v'.repeat(43));
  assert.deepEqual(takeCallback(a.win), { error: 'state' });
  assert.deepEqual(takeCallback(fakeWin('http://localhost:5178/callback?code=abc&state=s1').win), { error: 'state' });
  assert.deepEqual(takeCallback(fakeWin('http://localhost:5178/callback?error=access_denied').win), { error: 'access_denied' });
  assert.deepEqual(takeCallback(fakeWin('http://localhost:5178/callback?error=%3Cb%3E').win), { error: 'denied' });
  assert.equal(takeCallback(fakeWin('http://localhost:5178/?code=abc').win), null, '콜백 경로가 아니면 손대지 않는다');
});

test('exchange: 토큰과 만료 시각을 sessionStorage 에 두고, getToken 은 만료 1분 전부터 없다고 본다', async () => {
  const store = memStore();
  /** @type {any} */ let sent = null;
  const fetchImpl = /** @type {typeof fetch} */ (async (url, init) => {
    sent = { url, body: JSON.parse(String(init?.body)) };
    return Response.json({ access_token: 'ghu_t', expires_in: 3600 });
  });
  const t = await exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }, { fetchImpl, store, now: () => 1000 });
  assert.equal(t, 'ghu_t');
  assert.deepEqual(sent, { url: '/api/token', body: { code: 'c', code_verifier: 'v', redirect_uri: 'r' } });
  assert.equal(getToken({ store, now: () => 1000 + 3600e3 - 60001 }), 'ghu_t');
  assert.equal(getToken({ store, now: () => 1000 + 3600e3 - 59999 }), null);
  assert.equal(store.length, 0, '만료된 토큰은 지운다');
});

test('exchange: 만료가 없으면 계속 쓴다, 실패는 login 오류로', async () => {
  const store = memStore();
  await exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }, { fetchImpl: async () => Response.json({ access_token: 'x' }), store });
  assert.equal(getToken({ store, now: () => 9e15 }), 'x');
  clearToken({ store });
  assert.equal(getToken({ store }), null);
  const bad = async () => Response.json({ error: 'bad_verification_code' }, { status: 400 });
  await assert.rejects(exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }, { fetchImpl: bad, store }), { message: 'bad_verification_code' });
  const html = async () => new Response('<html>', { status: 502 });
  await assert.rejects(exchange({ code: 'c', verifier: 'v', redirectUri: 'r' }, { fetchImpl: html, store }), { message: 'http_502' });
});

test('exchange: 요청이 오가지 못하면 망 오류(transient, status 0)로, 원래 메시지는 버린다', async () => {
  const down = async () => { throw new TypeError('Failed to fetch secret-code'); };
  await assert.rejects(exchange({ code: 'secret-code', verifier: 'v', redirectUri: 'r' }, { fetchImpl: down, store: memStore() }), (e) => {
    const x = /** @type {any} */ (e);
    return x.kind === 'transient' && x.status === 0 && !String(x.message).includes('secret');
  });
});
