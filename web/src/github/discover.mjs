// 훑을 저장소 찾기.
// (a) 올해 커밋 기여가 잡힌 저장소: 남의 공개 저장소에 들어간 커밋까지 잡는다.
//     이 목록에는 공개·비공개를 가르는 인자가 없다. 공개만 볼 때도 토큰이 볼 수 있는 비공개 저장소가
//     함께 내려오고, 아래 usable 에서 isPrivate 로 거른다(이름은 화면·집계에 넘기지 않는다).
//     비공개 기여 중 일부는 토큰 권한에 따라 아예 안 보인다.
// (b) 내 저장소 중 올해 push 된 것, (c) 협업·조직 저장소 중 올해 push 된 것: (a) 에서 안 보인 비공개를 메운다.
//     (b)(c) 는 공개만 볼 때 privacy: PUBLIC 으로 묻는다.
// 포크는 (b)(c) 에서 뺀다. 프로필 잔디도 포크의 커밋은 세지 않는다.
import { graphql, withRetries, timeLeft, ghError } from './client.mjs';
import { DISCOVER, DISCOVER_MORE } from './queries.mjs';
import { periodStart, periodEnd } from './period.mjs';

const MAX_REPOS = 100;
const MAX_MORE_PAGES = 3; // 갈래마다 더 넘겨 볼 쪽 수

/**
 * @typedef {Object} Repo
 * @property {string} id
 * @property {string} name
 * @property {string} nameWithOwner
 * @property {boolean} isPrivate
 * @property {boolean} isFork
 * @property {boolean} isEmpty
 * @property {string | null} pushedAt
 * @property {{ name: string } | null} defaultBranchRef
 */
/** @typedef {{ pageInfo?: { hasNextPage?: boolean, endCursor?: string | null }, nodes?: (Repo | null)[] }} RepoConn */
/** @typedef {{ login: string, id: string, name: string | null, publicRepos: number }} Viewer */
/**
 * 응답의 viewer 모양(검증 전). 읽을 때 빈 값을 거른다.
 * @typedef {Object} GqlViewer
 * @property {string} login
 * @property {string} id
 * @property {string | null} [name]
 * @property {{ totalCount?: number } | null} [publicRepos]
 * @property {{ commitContributionsByRepository?: ({ repository: Repo | null } | null)[] } | null} [contributionsCollection]
 * @property {RepoConn | null} [own]
 * @property {RepoConn | null} [other]
 */
/** @typedef {(p: { phase: 'discover'|'history'|'langs', done: number, total: number, frac?: number }) => void} OnProgress  history 는 total 0(아직 모름)과 frac(0~1, 줄지 않음)를 준다 */

/**
 * @param {import('./client.mjs').Ctx} ctx
 * @param {{ includePrivate: boolean, now: Date, onProgress: OnProgress }} opts
 * @returns {Promise<{ viewer: Viewer, repos: Repo[] }>}
 */
export async function discoverRepos(ctx, { includePrivate, now, onProgress }) {
  const start = periodStart();
  const privacy = includePrivate ? null : 'PUBLIC';
  const prog = { done: 0, total: 1 };
  const tick = () => onProgress({ phase: 'discover', ...prog });
  tick();
  const to = new Date(Math.min(now.getTime(), periodEnd(now).getTime()));
  const vars = { from: start.toISOString(), to: to.toISOString(), privacy };
  const { data } = await withRetries(ctx, () => graphql(ctx, DISCOVER, vars, { timeoutMs: timeLeft(ctx) }));
  prog.done += 1;
  tick();
  const v = /** @type {GqlViewer | undefined} */ (data.viewer);
  if (!v || typeof v.id !== 'string') throw ghError('graphql', 200, '사용자 정보를 받지 못했습니다');
  const usable = (/** @type {Repo | null} */ r) => !!r && !!r.id && !r.isEmpty && !!r.defaultBranchRef && (includePrivate || !r.isPrivate);
  const recent = (/** @type {Repo} */ r) => !r.isFork && !!r.pushedAt && new Date(r.pushedAt) >= start;
  const more = { ctx, privacy, start, prog, tick };
  const contrib = (v.contributionsCollection?.commitContributionsByRepository || []).map((x) => x && x.repository);
  const own = await pushedThisYear(v.own, ['OWNER'], more);
  const other = await pushedThisYear(v.other, ['COLLABORATOR', 'ORGANIZATION_MEMBER'], more);
  return { viewer: toViewer(v), repos: uniqueById([...contrib.filter(usable), ...[...own, ...other].filter((r) => usable(r) && recent(r))]) };
}

/**
 * push 최근순 목록에서 올해 push 된 것을 모은다. 마지막 칸이 올해면 다음 쪽을 더 본다.
 * @param {RepoConn | null | undefined} first
 * @param {string[]} aff
 * @param {{ ctx: import('./client.mjs').Ctx, privacy: string | null, start: Date, prog: { done: number, total: number }, tick: () => void }} m
 * @returns {Promise<Repo[]>}
 */
async function pushedThisYear(first, aff, m) {
  /** @type {Repo[]} */
  const out = [];
  let conn = first;
  for (let page = 0; conn; page++) {
    const nodes = /** @type {Repo[]} */ ((conn.nodes || []).filter(Boolean));
    out.push(...nodes);
    const last = nodes[nodes.length - 1];
    const goOn = conn.pageInfo?.hasNextPage && last && last.pushedAt && new Date(last.pushedAt) >= m.start;
    if (!goOn || page >= MAX_MORE_PAGES || out.length >= MAX_REPOS) break;
    m.prog.total += 1;
    const vars = { aff, privacy: m.privacy, after: conn.pageInfo?.endCursor ?? null };
    const { data } = await withRetries(m.ctx, () => graphql(m.ctx, DISCOVER_MORE, vars, { timeoutMs: timeLeft(m.ctx) }));
    m.prog.done += 1;
    m.tick();
    conn = /** @type {{ repositories?: RepoConn } | undefined} */ (data.viewer)?.repositories;
  }
  return out;
}

/**
 * @param {Repo[]} repos
 * @returns {Repo[]}
 */
function uniqueById(repos) {
  const seen = new Set();
  return repos.filter((r) => !seen.has(r.id) && seen.add(r.id)).slice(0, MAX_REPOS);
}

/**
 * @param {GqlViewer} v
 * @returns {Viewer}
 */
function toViewer(v) {
  return { login: String(v.login), id: String(v.id), name: v.name ? String(v.name) : null, publicRepos: Number(v.publicRepos?.totalCount) || 0 };
}
