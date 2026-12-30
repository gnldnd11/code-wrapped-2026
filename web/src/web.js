// 웹 하위 클래스. 캔버스 본편(Component)을 그대로 쓰고 자료(src)와 로그인·수집 흐름만 덮는다.
//   로그인 → viewerHead 로 head 줄 → 뒤에서 공개 저장소 수집 시작 → [y/n]
//   n: 공개 수집 결과로 / y: 이미 설치했으면 창 없이 비공개까지 수집.
//      아니면 설치 창을 열고 설치를 지켜보다가 비공개까지 수집(5분 넘거나 건너뛰면 공개만).
//      확인으로 못 알아채면 대기 화면의 "설치했어요" 로 사람이 넘어간다
//   대본이 끝에 닿았는데 수집이 안 끝났으면 진행 줄을 보이며 기다린다.
//   올해 커밋이 0 이면 "→ 0 commits in 2026" 만 보이고 결과 보기를 내지 않는다.
//   오류(네트워크·한도·401)는 터미널에 한 줄로 보이고 "처음으로" 를 낸다.
//   수집이 끝나면 토큰을 지운다. 더 쓸 일이 없고, "처음으로" 는 다시 로그인부터다.

export const DEMO_PEOPLE = ['주말 개발자', '회사원', '한 우물'];
const YEAR = 2026;
const LAST = 10; // 마지막 장(요약 카드)
const TOP_REPO = '제일 많이 한 곳'; // 요약 카드에서 저장소 이름이 나오는 줄(본편 cdR 의 이름과 같아야 한다)
const PHASES = /** @type {const} */ (['discover', 'history', 'langs']);
const PHASE_LABEL = { discover: 'discover repos', history: 'read history', langs: 'count languages' };
// 단계별 막대 몫. 시간 대부분은 history 가 쓴다(실연결 15초 중 대부분)
const PHASE_SHARE = { discover: 0.1, history: 0.8, langs: 0.1 };

/**
 * @typedef {{ phase: string, done: number, total: number, frac?: number }} Progress
 * @typedef {import('./install.js').Installs} Installs
 * @typedef {{ U: any, T: any }} Person
 * @typedef {{
 *   viewerHead: (token: string) => Promise<{ login: string, id: string, publicRepos: number }>,
 *   collect: (token: string, o: { includePrivate: boolean, onProgress?: (p: Progress) => void, signal?: AbortSignal }) => Promise<Person>,
 *   auth: { getToken: () => string | null, clearToken: () => void, beginLogin: () => Promise<void>, exchange: (cb: any) => Promise<string> },
 *   callback: null | { error: string } | { code: string, verifier: string, redirectUri: string },
 *   installReady: boolean,
 *   installHref: string,
 *   openInstall: () => Window | null,
 *   checkInstalls: (token: string, login: string) => Promise<Installs | null>,
 *   watchInstall: (a: { token: string, login: string, win: Window | null, base?: number, onDone: (why: 'installed' | 'timeout') => void }) => () => void,
 *   drawCard: (card: import('./share.js').Card) => Promise<Blob>,
 *   shareCard: (blob: Blob) => Promise<'shared' | 'cancel' | 'saved'>,
 * }} WebDeps
 * @typedef {{ ac: AbortController, last: Progress | null, frac: number, result: Promise<{ ok: true, v: Person } | { ok: false, e: any }> }} Job
 */

/**
 * 오류를 터미널 한 줄로. 토큰이나 code 는 메시지에 들어 있지 않다(수집기·교환 함수가 넣지 않는다).
 * @param {any} e
 * @returns {{ kind: 'login' | 'auth' | 'rate' | 'time' | 'partial' | 'net' | 'error', text: string }}
 */
export function describeError(e) {
  const kind = e && e.kind, status = e && e.status, msg = String((e && e.message) || '').slice(0, 40);
  if (kind === 'login') return { kind: 'login', text: 'login · ' + msg };
  if (kind === 'auth' || status === 401) return { kind: 'auth', text: '401 · 다시 로그인해 주세요' };
  if (kind === 'rate' || kind === 'secondary' || status === 429) return { kind: 'rate', text: 'rate limit · 잠시 뒤 다시 해 주세요' };
  // 수집기가 다 못 받고 멈춘 것. 시간 예산(time)이면 다시 해도 같을 수 있어 다시 하라고 하지 않는다
  if (kind === 'time') return { kind: 'time', text: 'timeout · 시간 안에 다 못 받았습니다' };
  if (kind === 'partial') return { kind: 'partial', text: 'partial · 다 못 받았습니다' };
  // 요청이 아예 오가지 못한 것(fetch 실패·시간 초과)만 망 탓으로 본다. 5xx 나 코드 오류는 아래 일반 오류로
  if (kind === 'transient' && !status) return { kind: 'net', text: 'network · 연결을 확인해 주세요' };
  return { kind: 'error', text: 'error · ' + msg };
}

/**
 * 자료가 오기 전에 화면 계산이 멈추지 않게 하는 빈 사람. 장(story)에는 나오지 않는다.
 * @param {{ login: string, publicRepos: number } | null} head
 * @returns {Person}
 */
export function blankPerson(head) {
  const login = head ? head.login : '';
  return {
    U: { login, Y: [0], H: Array(24).fill(0), repos: [['', 0]], repoN: 0, add: 0, del: 0, langs: [['', 100, '#1C1C1C']], ai: null, big: ['0000000', '', 0, 0] },
    T: { login, publicRepos: head ? head.publicRepos : 0, repos: [], commits: [], today: YEAR + '-01-01', total: 0, todo: [], co: {}, partial: false, stop: null },
  };
}

/**
 * 0~1. 앞 단계 몫을 다 더하고 지금 단계 안의 비율만큼 더한다.
 * 수집기가 frac 을 주면(history) 그것을, 아니면 done/total 을 쓴다.
 * @param {Progress} p
 */
export function fraction(p) {
  const i = PHASES.indexOf(/** @type {any} */ (p.phase));
  if (i < 0) return 0;
  const before = PHASES.slice(0, i).reduce((a, k) => a + PHASE_SHARE[k], 0);
  const inner = typeof p.frac === 'number' ? p.frac : p.total ? p.done / p.total : 0;
  return Math.min(1, before + PHASE_SHARE[PHASES[i]] * Math.min(1, Math.max(0, inner)));
}

/**
 * @param {any} Base  캔버스 컴포넌트 클래스(defineComponent 결과)
 * @param {WebDeps} deps
 */
export function createWeb(Base, deps) {
  return class Web extends Base {
    /** @param {any} p */
    constructor(p) {
      super(p);
      this.demo = DEMO_PEOPLE.includes(p && p.who) ? p.who : '';
      this.flowId = 0;
      this.resetFlow();
    }

    resetFlow() {
      /** @type {Promise<Blob> | null} */ this.card = null;
      /** @type {Person | null} */ this.person = null;
      /** @type {{ login: string, publicRepos: number } | null} */ this.head = null;
      this.token = '';
      this.waiting = false;
      this.failed = '';
      this.mode = 'public';
      /** @type {Record<string, Job>} */ this.jobs = {};
      /** @type {Job | null} */ this.waitJob = null;
      /** @type {any} */ this.prog = null;
      /** @type {(() => void) | null} */ this.stopWatch = null;
      /** @type {Installs | null} */ this.inst = null; // 로그인 직후 미리 본 설치 상태. 모르면 null
    }

    // 진행 중인 수집·설치 감시를 끊고, 늦게 끝난 비동기 결과가 화면을 바꾸지 못하게 한다
    cancelFlow() {
      this.flowId++;
      for (const j of Object.values(this.jobs)) j.ac.abort();
      if (this.stopWatch) this.stopWatch();
      this.stopWatch = null;
    }

    src() {
      if (this.demo) return super.src();
      return this.person || blankPerson(this.head);
    }

    componentDidMount() {
      super.componentDidMount();
      if (!this.demo && deps.callback) this.handleCallback(deps.callback);
    }

    componentDidUpdate() {
      super.componentDidUpdate();
      // 마지막 장에 오면 그림을 미리 그려 둔다. 누른 뒤에 그리면 그사이 브라우저가 공유 창을 막을 수 있다
      if (this.state.screen === 'story' && this.state.i === LAST && !this.card) this.prepareCard();
    }

    prepareCard() {
      const v = this.vals, hide = this.src().U.topPrivate;
      const rows = v.cdR.map((/** @type {{ a: string, b: string }} */ r) => [r.a, hide && r.a === TOP_REPO ? '비공개 저장소' : r.b]);
      this.card = deps.drawCard({ login: v.cdL, cells: v.cdG.map((/** @type {{ c: string }} */ g) => g.c), rows });
      this.card.catch(() => { this.card = null; }); // 다음에 누를 때 다시 그린다
    }

    async share() {
      if (!this.card) this.prepareCard();
      let label = '';
      try {
        if (await deps.shareCard(await this.card) === 'saved') label = '그림으로 저장했습니다';
      } catch {
        label = '다시 눌러 주세요';
      }
      if (!label) return;
      this.setState({ shareLabel: label });
      setTimeout(() => this.setState({ shareLabel: '' }), 2500);
    }

    componentWillUnmount() {
      this.cancelFlow();
      super.componentWillUnmount();
    }

    beginAuth() {
      if (this.demo) { super.beginAuth(); return; }
      const token = deps.auth.getToken();
      if (token) { this.enter(token); return; }
      this.setState({ screen: 'auth', authMsg: 'GitHub 로그인 중' });
      deps.auth.beginLogin().catch((e) => this.fail(e));
    }

    /** @param {NonNullable<WebDeps['callback']>} cb */
    async handleCallback(cb) {
      this.setState({ screen: 'auth', authMsg: 'GitHub 로그인 중' });
      if ('error' in cb) { this.fail({ kind: 'login', message: cb.error }); return; }
      const id = this.flowId;
      let token;
      try {
        token = await deps.auth.exchange(cb);
      } catch (e) {
        if (id === this.flowId) this.fail(e);
        return;
      }
      if (id === this.flowId) this.enter(token);
    }

    /** @param {string} token */
    async enter(token) {
      this.cancelFlow();
      this.resetFlow();
      this.token = token;
      const id = this.flowId;
      this.setState({ screen: 'auth', authMsg: 'GitHub 로그인 중' });
      let head;
      try {
        head = await deps.viewerHead(token);
      } catch (e) {
        if (id === this.flowId) this.fail(e);
        return;
      }
      if (id !== this.flowId) return;
      this.head = head;
      this.peekInstalls(id, token, head.login);
      this.start();
      this.jobs.public = this.runCollect(false);
    }

    // 설치 상태를 기다리지 않고 미리 본다. [y/n] 전에 오면 이미 설치한 사람은 y 에서 창 없이 간다
    /** @param {number} id @param {string} token @param {string} login */
    peekInstalls(id, token, login) {
      const keep = (/** @type {Installs | null} */ r) => { if (id === this.flowId) this.inst = r; };
      deps.checkInstalls(token, login).then(keep, () => keep(null));
    }

    /** @param {boolean} includePrivate @returns {Job} */
    runCollect(includePrivate) {
      const ac = new AbortController();
      /** @type {Job} */
      const job = { ac, last: null, frac: 0, result: Promise.resolve({ ok: false, e: null }) };
      // 거절을 값으로 바꿔 둔다. 기다리는 쪽(awaitJob)이 ok 를 보고 처리하고, 버린 작업은 아무도 안 본다
      job.result = deps.collect(this.token, { includePrivate, signal: ac.signal, onProgress: (p) => this.progress(job, p) })
        .then((v) => ({ ok: /** @type {const} */ (true), v }), (e) => ({ ok: /** @type {const} */ (false), e }));
      return job;
    }

    /** @param {boolean} yes */
    answer(yes) {
      if (this.demo) { super.answer(yes); return; }
      if (this.answered) return;
      this.answered = true;
      this.waiting = true;
      this.pushLine('> ' + (yes ? 'y' : 'n'), 'ok', '', 3);
      if (!yes) { this.usePublic(''); return; }
      if (this.inst && this.inst.mine) { this.installedAlready(); return; }
      if (!deps.installReady) { this.usePublic('install ... unavailable'); return; } // 앱 이름 설정 오류
      // 클릭 처리기 안이라야 팝업이 막히지 않는다. 앱 안 브라우저는 창을 띄우고도 null 을 주므로
      // null 이어도 공개로 빠지지 않는다. 대기 화면의 "설치 화면 열기" 로 다시 열 수 있다
      const win = deps.openInstall();
      this.pushLine(this.dots('uninstall', 'github.com/settings/installations'), 'boot', '', 0);
      this.mode = 'private';
      // 창 참조가 없으면 창이 떴는지 모른다. 대기 화면의 "설치 화면 열기" 를 누르게 한다
      this.setState({ asking: false, mode: 'private', screen: 'auth', authMsg: win ? 'GitHub 앱 설치 중' : '설치 화면을 열어 주세요' });
      const base = this.inst ? this.inst.count : undefined, login = this.head ? this.head.login : '';
      this.stopWatch = deps.watchInstall({ token: this.token, login, win, base, onDone: (why) => this.afterInstall(why) });
    }

    // 이 계정에 앱이 이미 설치돼 있다. 설치 창 없이 비공개까지 수집한다
    installedAlready() {
      this.pushLine(this.dots('github app', 'installed'), 'boot', 'ok', 0);
      this.pushLine(this.dots('uninstall', 'github.com/settings/installations'), 'boot', '', 0);
      this.usePrivate();
    }

    /** @param {string} note  비우면 줄을 더하지 않는다 */
    usePublic(note) {
      if (note) this.pushLine(note, 'boot', 'info', 0);
      this.mode = 'public';
      this.setState({ asking: false, mode: 'public', screen: 'loading' });
      this.awaitJob(this.jobs.public);
    }

    // 설치 대기 화면의 "공개만 보기". 감시를 끊고 이미 돌고 있는 공개 수집으로 간다
    skipInstall() {
      if (!this.stopWatch) return;
      this.stopWatch();
      this.stopWatch = null;
      this.usePublic('install ... skipped');
    }

    // 설치 대기 화면의 "설치했어요". 확인으로 못 알아채는 경우(조직에만 설치해 둔 사람이 다시 와서 설치 수가 안 는다,
    // 확인 API 가 실패한다)에 사람이 넘어가는 길이다. 설치 없이 눌러도 비공개가 0개로 나올 뿐이다
    confirmInstall() {
      if (!this.stopWatch) return;
      this.stopWatch();
      this.stopWatch = null;
      this.pushLine(this.dots('install', 'confirmed by user'), 'boot', 'info', 0);
      this.usePrivate();
    }

    /** @param {'installed' | 'timeout'} why */
    afterInstall(why) {
      if (!this.stopWatch) return; // 건너뛰었거나 처음으로 돌아간 뒤 늦게 온 알림
      this.stopWatch = null;
      if (why === 'timeout') { this.usePublic('install ... timeout'); return; }
      this.usePrivate();
    }

    // 돌고 있던 공개 작업을 끊고 비공개까지 수집해 기다린다
    usePrivate() {
      this.mode = 'private';
      this.setState({ asking: false, mode: 'private', screen: 'loading' });
      this.jobs.public.ac.abort();
      this.jobs.private = this.runCollect(true);
      this.awaitJob(this.jobs.private);
    }

    /** @param {Job} job */
    async awaitJob(job) {
      this.waitJob = job;
      if (job.last) this.showProgress(job);
      const id = this.flowId, r = await job.result;
      if (id !== this.flowId || this.waitJob !== job) return;
      if (r.ok) this.finish(r.v);
      else this.fail(r.e);
    }

    /** @param {Job} job @param {Progress} p  막대는 작업마다 앞으로만 간다 */
    progress(job, p) {
      job.last = p;
      job.frac = Math.max(job.frac, fraction(p));
      if (this.waiting && this.waitJob === job) this.showProgress(job);
    }

    /** @param {Job} job  단계마다 한 줄. 같은 단계면 그 줄의 숫자만 바꾼다 */
    showProgress(job) {
      const p = /** @type {Progress} */ (job.last);
      const t = this.dots(PHASE_LABEL[/** @type {keyof typeof PHASE_LABEL} */ (p.phase)] || String(p.phase), p.total ? p.done + '/' + p.total : String(p.done));
      if (this.prog && this.prog.phase === p.phase) this.prog.t = t;
      else { this.prog = { t, k: 'boot', ph: 0, tag: 'info', hold: 0, phase: p.phase }; this.script = this.script.concat([this.prog]); this.calcRng(); }
      this.prog.frac = job.frac;
      this.follow = true;
      this.forceUpdate();
    }

    /** @param {Person} person */
    finish(person) {
      this.waiting = false;
      this.dropToken();
      // 0 판정을 person 보다 먼저 한다. 0 인 사람을 넣으면 본편이 빈 자료로 장을 계산한다
      if (!person.U.Y.reduce((/** @type {number} */ a, /** @type {number} */ b) => a + b, 0)) {
        // 다 못 받았는데 0 이면 0 이라고 단정할 수 없다. 멈춘 까닭(한도·시간)을 알면 그것으로, 모르면 중립으로 알린다
        if (person.T.partial) { this.fail({ kind: person.T.stop || 'partial' }); return; }
        this.failed = 'zero';
        this.pushLine('→ 0 commits in ' + YEAR, 'ok', '', 0);
        return;
      }
      this.person = person;
      const g = this.gen(this.mode);
      // gen(mode) 의 첫 줄은 "> y/n" 답이다. 답은 이미 찍었으니 뺀다
      this.script = this.script.concat(g.length && /^> [yn]$/.test(g[0].t) ? g.slice(1) : g);
      this.calcRng();
      this.follow = true;
      this.forceUpdate();
    }

    /** @param {any} e */
    fail(e) {
      const f = describeError(e);
      if (f.kind === 'auth') this.dropToken();
      this.cancelFlow();
      this.waiting = false;
      this.failed = f.kind;
      this.answered = true; // 대본이 끝에 닿아도 [y/n] 을 다시 묻지 않게
      const onTerm = this.state.screen === 'loading' && this.script.length > 0;
      if (!onTerm) this.script = [];
      this.script = this.script.concat([{ t: '✗ ' + f.text, k: 'hot', ph: 0, tag: '', hold: 0 }]);
      this.calcRng();
      this.follow = true;
      this.setState(onTerm ? { asking: false } : { screen: 'loading', asking: false, boot: 0, pos: 0, mode: 'public' });
    }

    // 토큰은 수집에만 쓴다. 끝났거나 처음으로 돌아가면 브라우저에서도 지운다
    dropToken() {
      deps.auth.clearToken();
      this.token = '';
    }

    /** @param {string} t @param {string} k @param {string} tag @param {number} hold */
    pushLine(t, k, tag, hold) {
      this.script = this.script.concat([{ t, k, ph: 0, tag, hold }]);
      this.calcRng();
      this.follow = true;
      this.forceUpdate();
    }

    renderVals() {
      const v = super.renderVals();
      this.vals = v;
      v.share = () => this.share();
      if (this.state.shareLabel) v.shareLabel = this.state.shareLabel;
      if (this.demo) return v;
      const toStart = v.restart;
      v.restart = () => { this.cancelFlow(); this.resetFlow(); this.dropToken(); this.answered = false; toStart(); };
      v.canSkip = !!this.stopWatch && this.state.screen === 'auth';
      v.skipInstall = () => this.skipInstall();
      v.confirmInstall = () => this.confirmInstall();
      v.installHref = deps.installHref;
      if (this.waiting) {
        const f = this.prog ? this.prog.frac : 0, n = Math.round(f * 12);
        Object.assign(v, { loadDone: false, showCursor: true, phaseLabel: 'FETCH', bar: '▓'.repeat(n) + '░'.repeat(12 - n), loadPct: Math.round(f * 100) });
      }
      if (this.failed) Object.assign(v, { loadDone: false, showCursor: false, phaseLabel: this.failed === 'zero' ? 'DONE' : 'FAIL' });
      v.loadFail = !!this.failed;
      return v;
    }
  };
}
