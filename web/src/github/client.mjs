// GitHub API 를 부르는 유일한 곳. api.github.com 말고는 부르지 않는다.
// 토큰은 Authorization 헤더에만 싣는다. 오류 메시지·통계·로그 어디에도 넣지 않는다.

const API = 'https://api.github.com';
const REQ_TIMEOUT_MS = 20000; // GitHub 는 10초에 끊고 502/504 를 준다. 그 위에 망 지연 여유
const TIMEOUT_HINT = /timeout|timed out|couldn't respond|something went wrong/i;

/**
 * 검증 전 응답 본문. 읽는 쪽(discover·history)이 모양을 확인하며 꺼낸다.
 * @typedef {Record<string, unknown>} JsonObject
 * @typedef {{ type?: string, message?: string }} GqlError
 * @typedef {'auth'|'rate'|'secondary'|'transient'|'forbidden'|'http'|'graphql'} ErrKind
 * @typedef {Error & { status: number, kind: ErrKind, retryAfterMs?: number }} GhError
 */
/**
 * @typedef {Object} Stats
 * @property {number} requests        보낸 요청 수(재시도 포함)
 * @property {number} pages           받은 history 쪽 수
 * @property {number} retries
 * @property {number} cost            GraphQL rateLimit.cost 합
 * @property {number | null} rateRemaining
 * @property {number | null} rateLimit     시간당 한도(GraphQL rateLimit.limit). 응답에서 본 값만
 * @property {string | null} rateResetAt
 */
/**
 * @typedef {Object} Ctx
 * @property {string} token
 * @property {(url: string, init: RequestInit) => Promise<Response>} fetch
 * @property {AbortSignal} signal     사용자 취소, 또는 치명 오류로 남은 요청을 끊는 신호
 * @property {(reason: unknown) => void} kill
 * @property {number} deadline        전체 시간 예산이 끝나는 시각(epoch ms)
 * @property {number} budgetMs
 * @property {Stats} stats
 * @property {() => void} dispose
 */
/**
 * @typedef {Object} CtxOptions
 * @property {(url: string, init: RequestInit) => Promise<Response>} [fetch]  시험용 대체 fetch
 * @property {AbortSignal} [signal]
 * @property {number} [budgetMs]
 */

/**
 * @param {ErrKind} kind
 * @param {number} status
 * @param {string} message
 * @returns {GhError}
 */
export function ghError(kind, status, message) {
  return Object.assign(new Error(message), { kind, status });
}

/**
 * @param {string} token
 * @param {CtxOptions} [opts]
 * @returns {Ctx}
 */
export function createContext(token, opts = {}) {
  if (!token) throw ghError('auth', 401, 'GitHub 토큰이 없습니다');
  const ctl = new AbortController();
  const outer = opts.signal;
  const onAbort = () => ctl.abort(outer && outer.reason);
  if (outer && outer.aborted) onAbort();
  else if (outer) outer.addEventListener('abort', onAbort, { once: true });
  const f = opts.fetch;
  const budgetMs = opts.budgetMs ?? 120000;
  return {
    token,
    // 브라우저 fetch 를 다른 객체의 메서드로 부르면 Illegal invocation 이 나므로 감싼다
    fetch: f ? (u, i) => f(u, i) : (u, i) => globalThis.fetch(u, i),
    signal: ctl.signal,
    kill: (reason) => ctl.abort(reason),
    deadline: Date.now() + budgetMs,
    budgetMs,
    stats: { requests: 0, pages: 0, retries: 0, cost: 0, rateRemaining: null, rateLimit: null, rateResetAt: null },
    dispose: () => outer && outer.removeEventListener('abort', onAbort),
  };
}

/** @param {Ctx} ctx */
export function timeLeft(ctx) {
  return ctx.deadline - Date.now();
}

/**
 * 취소 사유. 사용자가 끊었으면 AbortError, 치명 오류로 끊었으면 그 오류.
 * @param {AbortSignal} signal
 */
export function abortReason(signal) {
  return signal.reason ?? new DOMException('취소됨', 'AbortError');
}

/**
 * 끊을 수 있는 잠깐 쉬기
 * @param {Ctx} ctx
 * @param {number} ms
 * @returns {Promise<void>}
 */
export function sleep(ctx, ms) {
  return new Promise((resolve, reject) => {
    if (ctx.signal.aborted) return reject(abortReason(ctx.signal));
    const onAbort = () => { clearTimeout(t); reject(abortReason(ctx.signal)); };
    const t = setTimeout(() => { ctx.signal.removeEventListener('abort', onAbort); resolve(); }, Math.max(0, ms));
    ctx.signal.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * 일시 오류(5xx·시간 초과·망)와 2차 한도(Retry-After)만 몇 번 다시 한다. 나머지 오류는 그대로 던진다.
 * @template T
 * @param {Ctx} ctx
 * @param {() => Promise<T>} fn
 * @param {number} [tries]
 * @returns {Promise<T>}
 */
export async function withRetries(ctx, fn, tries = 3) {
  for (let k = 1; ; k++) {
    try {
      return await fn();
    } catch (e) {
      const wait = retryWait(ctx, e, k);
      if (k >= tries || wait === null) throw e;
      ctx.stats.retries += 1;
      await sleep(ctx, wait);
    }
  }
}

/**
 * 다시 해도 되는 오류면 기다릴 시간, 아니면 null
 * @param {Ctx} ctx
 * @param {unknown} e
 * @param {number} attempt
 * @returns {number | null}
 */
export function retryWait(ctx, e, attempt) {
  const err = /** @type {Partial<GhError>} */ (e || {});
  if (err.kind === 'transient') return 400 * attempt;
  if (err.kind === 'secondary') {
    const ms = err.retryAfterMs ?? 60000;
    return ms < timeLeft(ctx) - 1000 ? ms : null;
  }
  return null;
}

/**
 * GraphQL 한 번. 자료와 함께 온 부분 오류는 errors 로 돌려주고, 자료가 없으면 던진다.
 * @param {Ctx} ctx
 * @param {string} query
 * @param {Record<string, unknown>} [variables]
 * @param {{ timeoutMs?: number }} [opts]
 * @returns {Promise<{ data: JsonObject, errors: GqlError[] }>}
 */
export async function graphql(ctx, query, variables = {}, opts = {}) {
  const init = { method: 'POST', headers: headers(ctx), body: JSON.stringify({ query, variables }) };
  const json = await exchange(ctx, `${API}/graphql`, init, opts.timeoutMs);
  const errors = /** @type {GqlError[]} */ (Array.isArray(json.errors) ? json.errors.filter(Boolean) : []);
  if (errors.some((e) => e.type === 'RATE_LIMITED')) throw ghError('rate', 200, 'GitHub API 한도를 다 썼습니다');
  const data = json.data && typeof json.data === 'object' ? /** @type {JsonObject} */ (json.data) : null;
  if (!data) {
    const msg = String((errors[0] && errors[0].message) || 'GraphQL 오류').slice(0, 160);
    throw ghError(TIMEOUT_HINT.test(msg) ? 'transient' : 'graphql', 200, msg);
  }
  noteRate(ctx, /** @type {{ limit?: number, remaining?: number, resetAt?: string, cost?: number } | undefined} */ (data.rateLimit));
  return { data, errors };
}

/**
 * GraphQL 요청 머리. 토큰은 여기에만 싣는다
 * @param {Ctx} ctx
 * @returns {Record<string, string>}
 */
function headers(ctx) {
  return { authorization: `Bearer ${ctx.token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json' };
}

/**
 * 요청을 보내고 본문을 JSON 으로 읽는다. 상태 코드를 오류 종류로 바꾼다.
 * @param {Ctx} ctx
 * @param {string} url
 * @param {RequestInit} init
 * @param {number} [timeoutMs]
 * @returns {Promise<JsonObject>}
 */
async function exchange(ctx, url, init, timeoutMs) {
  if (ctx.signal.aborted) throw abortReason(ctx.signal);
  const link = linkTimeout(ctx.signal, Math.min(REQ_TIMEOUT_MS, timeoutMs ?? REQ_TIMEOUT_MS));
  ctx.stats.requests += 1;
  try {
    const res = await ctx.fetch(url, { ...init, signal: link.signal });
    const body = await res.json().catch(() => null);
    const json = /** @type {JsonObject} */ (body && typeof body === 'object' ? body : {});
    if (!res.ok) throw httpError(res, json);
    return json;
  } catch (e) {
    if (ctx.signal.aborted) throw abortReason(ctx.signal);
    if (link.timedOut()) throw ghError('transient', 0, '응답 시간 초과');
    if (e && typeof e === 'object' && 'kind' in e) throw e;
    throw ghError('transient', 0, '네트워크 오류');
  } finally {
    link.done();
  }
}

/**
 * @param {Response} res
 * @param {JsonObject} json
 * @returns {GhError}
 */
function httpError(res, json) {
  const s = res.status;
  const msg = String((json && json.message) || `HTTP ${s}`).slice(0, 160);
  if (s === 401) return ghError('auth', 401, 'GitHub 로그인이 만료되었습니다');
  if (s === 403 || s === 429) {
    const after = res.headers.get('retry-after');
    if (after !== null && Number.isFinite(Number(after))) return withRetry(ghError('secondary', s, msg), Number(after) * 1000);
    if (res.headers.get('x-ratelimit-remaining') === '0') return ghError('rate', s, 'GitHub API 한도를 다 썼습니다');
    if (/secondary rate limit|abuse/i.test(msg)) return withRetry(ghError('secondary', s, msg), 60000);
    return ghError('forbidden', s, msg);
  }
  return ghError(s >= 500 ? 'transient' : 'http', s, msg);
}

/**
 * @param {GhError} e
 * @param {number} ms
 */
function withRetry(e, ms) {
  e.retryAfterMs = ms;
  return e;
}

/**
 * @param {Ctx} ctx
 * @param {{ limit?: number, remaining?: number, resetAt?: string, cost?: number } | undefined} rl
 */
function noteRate(ctx, rl) {
  if (!rl || typeof rl.remaining !== 'number') return;
  ctx.stats.rateRemaining = rl.remaining;
  if (typeof rl.limit === 'number' && rl.limit > 0) ctx.stats.rateLimit = rl.limit;
  ctx.stats.rateResetAt = rl.resetAt || null;
  ctx.stats.cost += rl.cost || 0;
}

/**
 * 바깥 신호에 시간 제한을 덧붙인 신호
 * @param {AbortSignal} parent
 * @param {number} ms
 */
function linkTimeout(parent, ms) {
  const c = new AbortController();
  let timedOut = false;
  const onAbort = () => c.abort(parent.reason);
  parent.addEventListener('abort', onAbort, { once: true });
  const t = setTimeout(() => { timedOut = true; c.abort(); }, Math.max(1, ms));
  return {
    signal: c.signal,
    timedOut: () => timedOut,
    done: () => { clearTimeout(t); parent.removeEventListener('abort', onAbort); },
  };
}
