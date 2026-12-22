// 실제 GitHub API 로 수집기를 한 번 돌려 요약만 찍는다. 결과를 파일로 남기지 않는다.
// 실행: GH_TOKEN=$(gh auth token) node web/scripts/try-collect.mjs [public|private|both]
// 토큰은 환경변수에서만 읽고 어디에도 찍지 않는다.
// gh 토큰은 OAuth 토큰이라 GitHub App 사용자 토큰과 볼 수 있는 범위가 다를 수 있다.
import { viewerHead, collectDetailed } from '../src/github/collect.mjs';

const token = process.env.GH_TOKEN || '';
if (!token) {
  console.error('GH_TOKEN 이 없습니다. GH_TOKEN=$(gh auth token) node web/scripts/try-collect.mjs');
  process.exit(1);
}
const which = process.argv[2] || 'both';
const budgetMs = Number(process.env.BUDGET_MS) || undefined;

/**
 * @param {boolean} includePrivate
 */
async function run(includePrivate) {
  const phases = new Map();
  const { person, stats } = await collectDetailed(token, {
    includePrivate, budgetMs,
    onProgress: (p) => phases.set(p.phase, `${p.done}/${p.total}`),
  });
  const { U, T } = person;
  const hMax = U.H.indexOf(Math.max(...U.H));
  console.log(`\n[includePrivate=${includePrivate}]`);
  console.log(`  저장소       훑음 ${T.repos.length}, 커밋 있음 ${U.repoN} (최다 ${U.repos.slice(0, 3).map(([n, c]) => `${n} ${c}`).join(', ')})`);
  console.log(`  총 커밋      ${T.total} (Y 합 ${U.Y.reduce((a, b) => a + b, 0)}, Y 길이 ${U.Y.length}, today ${T.today})`);
  console.log(`  partial      ${T.partial} (멈춤 ${stats.stop}, 못 훑은 저장소 ${stats.failedRepos})`);
  console.log(`  시간         ${(stats.ms / 1000).toFixed(1)}초, 요청 ${stats.requests}, history 쪽 ${stats.pages}, 재시도 ${stats.retries}`);
  console.log(`  한도         남음 ${stats.rateRemaining} (이번 비용 합 ${stats.cost}, 초기화 ${stats.rateResetAt})`);
  console.log(`  H 최대       ${hMax}시 ${U.H[hMax]}개`);
  console.log(`  줄           +${U.add} -${U.del}`);
  console.log(`  AI           ${JSON.stringify(U.ai)}`);
  console.log(`  big          ${U.big ? `${U.big[1]} (+${U.big[2]} -${U.big[3]})` : null}`);
  console.log(`  langs 상위3  ${U.langs.slice(0, 3).map(([n, p]) => `${n} ${p}%`).join(', ')} (개수 ${U.langs.length}, 합 ${U.langs.reduce((a, r) => a + r[1], 0).toFixed(1)})`);
  console.log(`  공저 이름 수 ${Object.keys(T.co).length}, TODO ${T.todo.length}줄, 로그 ${T.commits.length}줄`);
  console.log(`  진행 마지막  ${[...phases].map(([k, v]) => `${k} ${v}`).join(', ')}`);
}

const head = await viewerHead(token);
console.log(`viewerHead: @${head.login}, 공개 저장소 ${head.publicRepos}`);
if (which !== 'private') await run(false);
if (which !== 'public') await run(true);
