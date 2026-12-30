// GitHub App 웹 로그인 + PKCE(S256). state·verifier·토큰은 sessionStorage 에만 둔다(탭을 닫으면 사라진다).
const AUTHORIZE = 'https://github.com/login/oauth/authorize';
const KEY = { state: 'cw.oauth.state', verifier: 'cw.oauth.verifier', token: 'cw.token', exp: 'cw.token.exp' };

/** @param {Uint8Array} bytes */
export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** @param {number} n  바이트 수 */
export function randomToken(n) {
  return b64url(crypto.getRandomValues(new Uint8Array(n)));
}

/** @param {string} verifier */
export async function challengeOf(verifier) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return b64url(new Uint8Array(d));
}

/**
 * prompt=select_account 가 없으면 GitHub 가 전에 허용한 계정으로 묻지 않고 돌려보내, 한 기기에서 다른 사람 것을 볼 수 없다.
 * @param {{ clientId: string, redirectUri: string, state: string, challenge: string }} a
 */
export function authorizeUrl({ clientId, redirectUri, state, challenge }) {
  const q = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, state, code_challenge: challenge, code_challenge_method: 'S256', prompt: 'select_account' });
  return AUTHORIZE + '?' + q.toString();
}

/** @param {string} message */
const loginError = (message) => Object.assign(new Error(message), { kind: 'login' });

/**
 * GitHub 로그인 화면으로 보낸다.
 * @param {{ clientId: string, win?: Window }} a
 */
export async function beginLogin({ clientId, win = window }) {
  if (!clientId) throw loginError('app_not_registered');
  const state = randomToken(16), verifier = randomToken(32);
  win.sessionStorage.setItem(KEY.state, state);
  win.sessionStorage.setItem(KEY.verifier, verifier);
  const redirectUri = win.location.origin + '/callback';
  win.location.assign(authorizeUrl({ clientId, redirectUri, state, challenge: await challengeOf(verifier) }));
}

/**
 * /callback 으로 돌아왔으면 주소창의 code 를 바로 지우고, 교환에 쓸 값을 돌려준다.
 * @param {Window} [win]
 * @returns {null | { error: string } | { code: string, verifier: string, redirectUri: string }}
 */
export function takeCallback(win = window) {
  if (win.location.pathname !== '/callback') return null;
  const q = new URLSearchParams(win.location.search), ss = win.sessionStorage;
  win.history.replaceState(null, '', '/');
  const state = ss.getItem(KEY.state), verifier = ss.getItem(KEY.verifier);
  ss.removeItem(KEY.state);
  ss.removeItem(KEY.verifier);
  const denied = q.get('error');
  if (denied) return { error: /^[a-z_]{1,40}$/.test(denied) ? denied : 'denied' };
  const code = q.get('code');
  if (!code || !state || !verifier || q.get('state') !== state) return { error: 'state' };
  return { code, verifier, redirectUri: win.location.origin + '/callback' };
}

/**
 * 서버 함수로 code 를 토큰으로 바꾸고 sessionStorage 에 둔다.
 * @param {{ code: string, verifier: string, redirectUri: string }} cb
 * @param {{ fetchImpl?: typeof fetch, store?: Storage, now?: () => number }} [deps]
 */
export async function exchange(cb, { fetchImpl = fetch, store = sessionStorage, now = Date.now } = {}) {
  const res = await fetchImpl('/api/token', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: cb.code, code_verifier: cb.verifier, redirect_uri: cb.redirectUri }),
  }).catch(() => {
    // 요청이 오가지 못했다. 원래 오류는 버린다(본문에 code 가 실렸던 요청이다)
    throw Object.assign(new Error('network'), { kind: 'transient', status: 0 });
  });
  /** @type {any} */
  const j = await res.json().catch(() => ({})); // JSON 이 아니면 빈 값으로 보고 바로 아래에서 실패로 처리한다
  if (!res.ok || typeof j.access_token !== 'string') throw loginError(typeof j.error === 'string' ? j.error : 'http_' + res.status);
  store.setItem(KEY.token, j.access_token);
  if (Number.isFinite(j.expires_in)) store.setItem(KEY.exp, String(now() + j.expires_in * 1000));
  else store.removeItem(KEY.exp);
  return j.access_token;
}

/**
 * @param {{ store?: Storage, now?: () => number }} [deps]
 * @returns {string | null}  만료 1분 전부터는 없는 것으로 본다
 */
export function getToken({ store = sessionStorage, now = Date.now } = {}) {
  const t = store.getItem(KEY.token), exp = Number(store.getItem(KEY.exp) || 0);
  if (!t) return null;
  if (exp && now() > exp - 60000) { clearToken({ store }); return null; }
  return t;
}

/** @param {{ store?: Storage }} [deps] */
export function clearToken({ store = sessionStorage } = {}) {
  store.removeItem(KEY.token);
  store.removeItem(KEY.exp);
}
