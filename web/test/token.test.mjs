// 토큰 교환 서버 함수: 입력 검사, 출처, GitHub 응답 다루기, 로그 없음
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { createTokenHandler, allowedOrigins } from '../api/token.js';

const ORIGIN = 'http://localhost:5178';
const PROD = 'https://wrapped.saegim.studio';
const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const PROD_ENV = { GITHUB_CLIENT_ID: 'Iv1.testclient', GITHUB_CLIENT_SECRET: 'shh-secret-value' };
const ENV = { ...PROD_ENV, ALLOW_DEV_ORIGIN: '1' }; // 아래 시험 대부분은 dev 출처로 보낸다
const GOOD = { code: 'abc123_-x', code_verifier: VERIFIER, redirect_uri: ORIGIN + '/callback' };

/** @type {{ url: string, init: RequestInit }[]} */
let calls = [];
/** @type {unknown[][]} */
let logged = [];
/** @type {Record<string, (...a: unknown[]) => void>} */
const saved = {};

beforeEach(() => {
  calls = [];
  logged = [];
  for (const k of ['log', 'info', 'warn', 'error', 'debug']) {
    saved[k] = /** @type {any} */ (console)[k];
    /** @type {any} */ (console)[k] = (/** @type {unknown[]} */ ...a) => logged.push(a);
  }
});
afterEach(() => {
  for (const k of Object.keys(saved)) /** @type {any} */ (console)[k] = saved[k];
  assert.deepEqual(logged, [], '서버 함수는 아무것도 로그에 남기지 않는다');
});

/** @param {unknown} body  GitHub 가 돌려줄 JSON */
function github(body, status = 200) {
  return /** @type {typeof fetch} */ (async (url, init) => {
    calls.push({ url: String(url), init: /** @type {RequestInit} */ (init) });
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
}

/** @param {{ method?: string, origin?: string | null, type?: string, body?: unknown, raw?: string, headers?: Record<string, string> }} o */
function req(o = {}) {
  /** @type {Record<string, string>} */
  const headers = { ...(o.headers || {}) };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  headers['content-type'] = o.type ?? 'application/json';
  const method = o.method ?? 'POST';
  const body = method === 'GET' ? undefined : (o.raw ?? JSON.stringify(o.body ?? GOOD));
  return new Request('http://localhost:5178/api/token', { method, headers, body });
}

/** @param {Response} r */
async function read(r) {
  return { status: r.status, body: await r.json(), cache: r.headers.get('cache-control') };
}

test('성공하면 access_token 과 expires_in 만 돌려주고 refresh_token 은 버린다', async () => {
  const h = createTokenHandler({ env: ENV, fetchImpl: github({ access_token: 'ghu_tok', expires_in: 28800, refresh_token: 'ghr_x', refresh_token_expires_in: 1, token_type: 'bearer', scope: '' }) });
  const r = await read(await h(req()));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { access_token: 'ghu_tok', expires_in: 28800 });
  assert.equal(r.cache, 'no-store');
  // GitHub 에는 form 으로, 비밀값을 실어 보낸다
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://github.com/login/oauth/access_token');
  const sent = new URLSearchParams(String(calls[0].init.body));
  assert.equal(sent.get('client_secret'), 'shh-secret-value');
  assert.equal(sent.get('code_verifier'), VERIFIER);
  assert.equal(sent.get('redirect_uri'), ORIGIN + '/callback');
  assert.equal(/** @type {any} */ (calls[0].init.headers)['content-type'], 'application/x-www-form-urlencoded');
});

test('배포 주소도 받는다', async () => {
  const h = createTokenHandler({ env: ENV, fetchImpl: github({ access_token: 't' }) });
  const r = await read(await h(req({ origin: PROD, body: { ...GOOD, redirect_uri: PROD + '/callback' } })));
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { access_token: 't' });
});

test('운영 설정(ALLOW_DEV_ORIGIN 없음)은 운영 주소만 받고 localhost 는 거절한다', async () => {
  assert.deepEqual(allowedOrigins({}), [PROD]);
  assert.deepEqual(allowedOrigins({ ALLOW_DEV_ORIGIN: 'true' }), [PROD], '1 만 켠다');
  assert.deepEqual(allowedOrigins({ ALLOW_DEV_ORIGIN: '1' }), [PROD, ORIGIN]);
  const h = createTokenHandler({ env: PROD_ENV, fetchImpl: github({ access_token: 't' }) });
  const dev = await read(await h(req()));
  assert.equal(dev.status, 403);
  assert.deepEqual(dev.body, { error: 'origin' });
  assert.equal(calls.length, 0);
  const prod = await read(await h(req({ origin: PROD, body: { ...GOOD, redirect_uri: PROD + '/callback' } })));
  assert.equal(prod.status, 200);
});

/** @type {[string, Parameters<typeof req>[0], number, string][]} */
const BAD = [
  ['GET', { method: 'GET' }, 405, 'method_not_allowed'],
  ['Origin 없음', { origin: null }, 403, 'origin'],
  ['다른 Origin', { origin: 'https://evil.example' }, 403, 'origin'],
  ['비슷한 Origin', { origin: PROD + '.evil.example' }, 403, 'origin'],
  ['form 본문', { type: 'application/x-www-form-urlencoded' }, 415, 'content_type'],
  ['깨진 JSON', { raw: '{"code":' }, 400, 'bad_json'],
  ['배열', { raw: '[1,2]' }, 400, 'bad_json'],
  ['null', { raw: 'null' }, 400, 'bad_json'],
  ['code 없음', { body: { ...GOOD, code: undefined } }, 400, 'bad_code'],
  ['code 에 &', { body: { ...GOOD, code: 'a&client_secret=x' } }, 400, 'bad_code'],
  ['code 숫자', { body: { ...GOOD, code: 123 } }, 400, 'bad_code'],
  ['verifier 짧음', { body: { ...GOOD, code_verifier: 'short' } }, 400, 'bad_verifier'],
  ['verifier 129자', { body: { ...GOOD, code_verifier: 'a'.repeat(129) } }, 400, 'bad_verifier'],
  ['redirect 없음', { body: { ...GOOD, redirect_uri: undefined } }, 400, 'bad_redirect_uri'],
  ['redirect 다른 경로', { body: { ...GOOD, redirect_uri: ORIGIN + '/installed' } }, 400, 'bad_redirect_uri'],
  ['redirect 와 Origin 이 다른 출처', { body: { ...GOOD, redirect_uri: PROD + '/callback' } }, 400, 'bad_redirect_uri'],
  ['큰 본문', { raw: JSON.stringify({ ...GOOD, pad: 'x'.repeat(5000) }) }, 413, 'too_large'],
];

for (const [name, o, status, error] of BAD) {
  test('거절: ' + name, async () => {
    const h = createTokenHandler({ env: ENV, fetchImpl: github({ access_token: 'never' }) });
    const r = await read(await h(req(o)));
    assert.equal(r.status, status);
    assert.deepEqual(r.body, { error });
    assert.equal(r.cache, 'no-store');
    assert.equal(calls.length, 0, 'GitHub 에 묻지 않는다');
  });
}

test('405 에는 Allow 가 붙는다', async () => {
  const r = await createTokenHandler({ env: ENV })(req({ method: 'GET' }));
  assert.equal(r.headers.get('allow'), 'POST');
});

test('환경 변수가 없으면 500 not_configured', async () => {
  for (const env of [{}, { GITHUB_CLIENT_ID: 'x' }, { GITHUB_CLIENT_SECRET: 'y' }]) {
    const r = await read(await createTokenHandler({ env: { ...env, ALLOW_DEV_ORIGIN: '1' }, fetchImpl: github({}) })(req()));
    assert.deepEqual([r.status, r.body], [500, { error: 'not_configured' }]);
  }
});

test('GitHub 오류는 코드 이름만 넘긴다', async () => {
  const h = createTokenHandler({ env: ENV, fetchImpl: github({ error: 'bad_verification_code', error_description: 'The code passed is incorrect', error_uri: 'x' }) });
  assert.deepEqual((await read(await h(req()))).body, { error: 'bad_verification_code' });
  const weird = createTokenHandler({ env: ENV, fetchImpl: github({ error: '<script>' }) });
  assert.deepEqual((await read(await weird(req()))).body, { error: 'github_error' });
});

test('GitHub 가 안 닿거나 이상하게 답하면 502', async () => {
  const down = createTokenHandler({ env: ENV, fetchImpl: async () => { throw new Error('ECONNRESET'); } });
  assert.deepEqual(await read(await down(req())), { status: 502, body: { error: 'github_unreachable' }, cache: 'no-store' });
  const html = createTokenHandler({ env: ENV, fetchImpl: async () => new Response('<html>', { status: 200 }) });
  assert.deepEqual((await read(await html(req()))).body, { error: 'github_bad_response' });
  const s500 = createTokenHandler({ env: ENV, fetchImpl: github({ access_token: 'x' }, 500) });
  assert.deepEqual((await read(await s500(req()))).body, { error: 'github_bad_response' });
  const empty = createTokenHandler({ env: ENV, fetchImpl: github({ token_type: 'bearer' }) });
  assert.deepEqual((await read(await empty(req()))).body, { error: 'no_token' });
});

test('응답 어디에도 비밀값·code 가 실리지 않는다', async () => {
  const h = createTokenHandler({ env: ENV, fetchImpl: github({ error: 'incorrect_client_credentials' }) });
  const text = await (await h(req())).text();
  assert.ok(!text.includes('shh-secret-value'));
  assert.ok(!text.includes(GOOD.code));
});
