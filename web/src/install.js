// 비공개 저장소를 보려고 GitHub App 설치 창을 열었을 때, 설치가 끝났는지 원래 창에서 지켜본다.
// 끝나는 때는 둘이다: 확인해 보니 설치됐다('installed') / 5분이 넘었다('timeout', 공개만으로).
// 탭으로 돌아옴·창 초점·설치 창 닫힘·설치 끝 페이지(/installed)의 알림은 감시를 끝내지 않고 곧바로 한 번 확인하게만 한다.
// 설치 창이 어디에 닿든(배포 전이면 /installed 가 없다) 원래 창이 스스로 알아채야 하므로 확인(폴링)이 정본이다.
// 확인으로 못 알아채는 경우(조직에만 설치해 둔 사람, 확인 API 실패)는 대기 화면의 "설치했어요" 로 사람이 넘어간다.
export const INSTALL_CHANNEL = 'cw-install';
const API = 'https://api.github.com/user/installations?per_page=100';
const REQ_MS = 8000; // 한 번 확인이 이보다 오래 걸리면 이번 판은 모르는 것으로 둔다
const PEEK_MS = 500; // 설치 창이 닫혔는지 보는 간격. 망을 쓰지 않는다. 확인 간격보다 늦게 보지는 않는다

/** @typedef {{ count: number, mine: boolean }} Installs  설치 수와 본인 계정 설치 여부. web.js 도 이 정의를 쓴다 */
/** @typedef {'installed' | 'timeout'} InstallEnd */

/** @param {unknown} slug  GitHub App 이름 꼴인가 */
export function isAppSlug(slug) {
  return typeof slug === 'string' && /^[a-z0-9][a-z0-9-]{0,99}$/.test(slug);
}

/** @param {string} slug */
export function installUrl(slug) {
  if (!isAppSlug(slug)) throw new Error('bad app slug');
  return 'https://github.com/apps/' + slug + '/installations/new';
}

/**
 * 이 앱의 설치 수와, 그중 본인 계정에 한 설치가 있는지. 앱 사용자 토큰으로 부른다.
 * 실패(망·시간 초과·HTTP 오류·끊김)와 형식 오류는 null. 요청마다 시간 제한(REQ_MS)이 있다.
 * @param {{ token: string, login: string, fetchImpl?: typeof fetch, signal?: AbortSignal }} a
 *   signal  감시가 멈출 때 진행 중인 요청을 끊는 데 쓴다
 * @returns {Promise<Installs | null>}
 */
export async function checkInstalls({ token, login, fetchImpl = fetch, signal }) {
  const lim = limitSignal(signal, REQ_MS);
  try {
    const r = await fetchImpl(API, {
      headers: { authorization: 'Bearer ' + token, accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      signal: lim.signal,
    });
    return r.ok ? readInstalls(await r.json(), login) : null;
  } catch {
    return null; // 확인 한 번이 안 된 것은 오류가 아니다. 부르는 쪽이 다음에 다시 본다
  } finally {
    lim.free();
  }
}

/**
 * @param {any} j  응답 본문
 * @param {string} login
 * @returns {Installs | null}
 */
function readInstalls(j, login) {
  if (!j || typeof j.total_count !== 'number' || !Array.isArray(j.installations)) return null;
  const me = login.toLowerCase();
  const mine = j.installations.some((/** @type {any} */ x) => typeof x?.account?.login === 'string' && x.account.login.toLowerCase() === me);
  return { count: j.total_count, mine };
}

/**
 * 바깥 신호와 시간 제한을 하나로. AbortSignal.any 가 없는 브라우저(사파리 17.4 전)가 있어 손으로 잇는다.
 * 감시 하나가 5분 동안 확인을 백 번 넘게 하므로, 요청이 끝나면 free 로 바깥 신호에 단 처리기를 뗀다.
 * @param {AbortSignal | undefined} outer
 * @param {number} ms
 * @returns {{ signal: AbortSignal, free: () => void }}
 */
function limitSignal(outer, ms) {
  const t = AbortSignal.timeout(ms);
  if (!outer) return { signal: t, free() {} };
  const ac = new AbortController();
  const stop = () => ac.abort();
  if (outer.aborted) stop();
  else outer.addEventListener('abort', stop, { once: true });
  t.addEventListener('abort', stop, { once: true });
  return { signal: ac.signal, free: () => outer.removeEventListener('abort', stop) };
}

/**
 * @param {{ token: string, login: string, onDone: (why: InstallEnd) => void,
 *   win?: Window | null, base?: number, fetchImpl?: typeof fetch, doc?: Document, every?: number, limit?: number,
 *   channel?: { onmessage: ((e: MessageEvent) => void) | null, close(): void } | null }} a
 *   win   연 설치 창. 앱 안 브라우저는 창을 띄우고도 null 을 주므로 없어도 된다
 *   base  미리 받아 둔 설치 수. 없으면 첫 성공 확인값을 기준으로 잡는다
 * @returns {() => void}  그만 지켜보기. 진행 중인 확인 요청도 끊는다
 */
export function watchInstall({ token, login, onDone, win = null, base, fetchImpl = fetch, doc = document, every = 2000, limit = 300000, channel = openChannel() }) {
  const ac = new AbortController();
  const view = doc.defaultView || null;
  let done = false, start = typeof base === 'number' ? base : null;
  /** @param {Installs | null} r */
  const judge = (r) => {
    if (done || !r) return;
    if (r.mine || (start !== null && r.count > start)) finish('installed');
    else start = start === null ? r.count : Math.min(start, r.count); // 줄었으면(다른 설치를 지움) 줄어든 수에서 다시 센다
  };
  const probe = prober(() => checkInstalls({ token, login, fetchImpl, signal: ac.signal }), judge, () => done);
  const onVis = () => { if (!doc.hidden) probe.nudge(); };
  const poll = setInterval(probe.check, every);
  // COOP 로 창 참조가 끊기면 closed 가 일찍 참이 된다. 확인만 한 번 더 하므로 일찍 와도 해가 없다
  const peek = win ? setInterval(() => { if (win.closed) { clearInterval(peek); probe.nudge(); } }, Math.min(PEEK_MS, every)) : undefined;
  // 시간이 다 되면 확인 한 번(진행 중이면 그 답)을 보고 끝낸다. 확인마다 요청 시간 제한이 있어 끝없이 기다리지 않는다
  const timer = setTimeout(() => probe.check().then(() => finish('timeout')), limit);
  doc.addEventListener('visibilitychange', onVis);
  if (view) view.addEventListener('focus', probe.nudge);
  if (channel) channel.onmessage = (e) => { if (e.data === 'installed') probe.nudge(); };
  probe.check();
  /** @param {InstallEnd} why */
  function finish(why) {
    if (done) return;
    stop();
    onDone(why);
  }
  function stop() {
    done = true;
    ac.abort();
    clearInterval(poll);
    clearInterval(peek);
    clearTimeout(timer);
    doc.removeEventListener('visibilitychange', onVis);
    if (view) view.removeEventListener('focus', probe.nudge);
    if (channel) channel.close();
  }
  return stop;
}

/**
 * 확인을 한 번에 하나만 돌린다. 겹치면 늦게 온 첫 값이 기준을 덮을 수 있다.
 *   check  진행 중이면 그 판을 돌려준다(폴링·시간 초과용)
 *   nudge  진행 중이면 그 판이 끝난 뒤 한 번 더 한다(돌아옴·초점·닫힘·알림용). 진행 중인 판은 그 일보다 먼저 보낸 것이라 낡았을 수 있다
 * @param {() => Promise<Installs | null>} ask
 * @param {(r: Installs | null) => void} judge
 * @param {() => boolean} isDone
 */
function prober(ask, judge, isDone) {
  /** @type {Promise<void> | null} */ let pending = null;
  let again = false;
  const check = () => {
    if (isDone()) return Promise.resolve();
    if (!pending) pending = ask().then((r) => { pending = null; judge(r); if (again) { again = false; check(); } });
    return pending;
  };
  const nudge = () => { if (pending) again = true; else check(); };
  return { check, nudge };
}

function openChannel() {
  return typeof BroadcastChannel === 'function' ? new BroadcastChannel(INSTALL_CHANNEL) : null;
}
