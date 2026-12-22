// GitHub App 로그인 코드를 토큰으로 바꾸는 서버 함수(Vercel, Node 런타임). 서버가 하는 일은 이것 하나다.
// 받는 것: POST JSON { code, code_verifier, redirect_uri }
// 주는 것: { access_token, expires_in? }. refresh_token 은 버린다.
// 비밀값·code·토큰은 어떤 로그에도 남기지 않는다. 모든 응답에 Cache-Control: no-store.

export const PROD_ORIGIN = 'https://wrapped.saegim.studio';
export const DEV_ORIGIN = 'http://localhost:5178';
const GITHUB_TOKEN_URL = 'https://github.com/login/oauth/access_token';
const MAX_BODY = 4096;
const CODE_RE = /^[A-Za-z0-9_-]{1,100}$/;
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/; // RFC 7636 4.1
const ERROR_CODE_RE = /^[a-z_]{1,64}$/;

/**
 * 받는 출처. 운영 주소는 늘, 로컬 dev 주소는 ALLOW_DEV_ORIGIN=1 일 때만(로컬 dev 미들웨어가 켠다).
 * 운영 함수에는 이 변수를 넣지 않는다. 넣으면 남의 PC 의 localhost:5178 에서 온 교환도 받는다
 * @param {Record<string, string | undefined>} env
 * @returns {string[]}
 */
export function allowedOrigins(env) {
  return env.ALLOW_DEV_ORIGIN === '1' ? [PROD_ORIGIN, DEV_ORIGIN] : [PROD_ORIGIN];
}

/**
 * @param {number} status
 * @param {Record<string, unknown>} body
 * @param {Record<string, string>} [extra]
 */
function reply(status, body, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...extra },
  });
}

/**
 * 본문을 읽어 세 값을 검사한다.
 * @param {Request} request
 * @returns {Promise<{ error: string, status: number } | { code: string, verifier: string, redirectUri: string }>}
 */
export async function readInput(request) {
  const declared = Number(request.headers.get('content-length') || 0);
  if (declared > MAX_BODY) return { error: 'too_large', status: 413 };
  const text = await request.text();
  if (text.length > MAX_BODY) return { error: 'too_large', status: 413 };
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    return { error: 'bad_json', status: 400 };
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'bad_json', status: 400 };
  const { code, code_verifier: verifier, redirect_uri: redirectUri } = body;
  if (typeof code !== 'string' || !CODE_RE.test(code)) return { error: 'bad_code', status: 400 };
  if (typeof verifier !== 'string' || !VERIFIER_RE.test(verifier)) return { error: 'bad_verifier', status: 400 };
  if (typeof redirectUri !== 'string') return { error: 'bad_redirect_uri', status: 400 };
  return { code, verifier, redirectUri };
}

/**
 * @param {{ env?: Record<string, string | undefined>, fetchImpl?: typeof fetch, timeoutMs?: number }} [deps]
 * @returns {(request: Request) => Promise<Response>}
 */
export function createTokenHandler({ env = process.env, fetchImpl = fetch, timeoutMs = 10000 } = {}) {
  const origins = allowedOrigins(env);
  return async function handle(request) {
    if (request.method !== 'POST') return reply(405, { error: 'method_not_allowed' }, { allow: 'POST' });
    const origin = request.headers.get('origin') || '';
    if (!origins.includes(origin)) return reply(403, { error: 'origin' });
    if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return reply(415, { error: 'content_type' });
    const input = await readInput(request);
    if ('error' in input) return reply(input.status, { error: input.error });
    // 허용 출처 가운데 하나이고, 요청을 보낸 곳과 같은 출처여야 한다
    if (input.redirectUri !== origin + '/callback') return reply(400, { error: 'bad_redirect_uri' });
    const clientId = env.GITHUB_CLIENT_ID, secret = env.GITHUB_CLIENT_SECRET;
    if (!clientId || !secret) return reply(500, { error: 'not_configured' });
    return exchange({ clientId, secret, ...input }, fetchImpl, timeoutMs);
  };
}

/**
 * @param {{ clientId: string, secret: string, code: string, verifier: string, redirectUri: string }} a
 * @param {typeof fetch} fetchImpl
 * @param {number} timeoutMs
 */
async function exchange(a, fetchImpl, timeoutMs) {
  const form = new URLSearchParams({ client_id: a.clientId, client_secret: a.secret, code: a.code, code_verifier: a.verifier, redirect_uri: a.redirectUri });
  let res;
  try {
    res = await fetchImpl(GITHUB_TOKEN_URL, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/x-www-form-urlencoded', 'user-agent': 'code-wrapped' },
      body: form.toString(),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return reply(502, { error: 'github_unreachable' });
  }
  /** @type {any} */
  let j = null;
  try {
    j = await res.json();
  } catch {
    return reply(502, { error: 'github_bad_response' });
  }
  if (!res.ok || !j || typeof j !== 'object') return reply(502, { error: 'github_bad_response' });
  // GitHub 는 실패해도 200 에 error 를 실어 준다(bad_verification_code 등). 코드 이름만 돌려준다
  if (typeof j.error === 'string') return reply(400, { error: ERROR_CODE_RE.test(j.error) ? j.error : 'github_error' });
  if (typeof j.access_token !== 'string' || !j.access_token) return reply(502, { error: 'no_token' });
  /** @type {{ access_token: string, expires_in?: number }} */
  const out = { access_token: j.access_token };
  if (Number.isFinite(j.expires_in) && j.expires_in > 0) out.expires_in = j.expires_in;
  return reply(200, out);
}

const handle = createTokenHandler();
export default { fetch: handle };
