// 집계 순수 함수: 커밋 목록·저장소 정보 → Person. 고정 자료는 모두 가짜다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate, todoLine } from '../../src/github/aggregate.mjs';

/** @typedef {import('../../src/github/aggregate.mjs').AggregateInput} AggregateInput */
/** @typedef {import('../../src/github/aggregate.mjs').RawCommit} RawCommit */
/** @typedef {import('../../src/github/aggregate.mjs').RawRepo} RawRepo */

const CLAUDE = 'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>';

/**
 * @template T
 * @param {string} tz
 * @param {() => T} fn
 * @returns {T}
 */
function withTZ(tz, fn) {
  const prev = process.env.TZ;
  process.env.TZ = tz;
  try {
    return fn();
  } finally {
    if (prev === undefined) delete process.env.TZ;
    else process.env.TZ = prev;
  }
}

/**
 * @param {string} nwo
 * @param {Partial<RawRepo>} [over]
 * @returns {RawRepo}
 */
function repo(nwo, over = {}) {
  return { id: `id-${nwo}`, nameWithOwner: nwo, name: nwo.split('/')[1], isPrivate: false, langs: null, ...over };
}

let seq = 0;
/**
 * @param {string | Date} when
 * @param {Partial<RawCommit>} [over]
 * @returns {RawCommit}
 */
function commit(when, over = {}) {
  seq += 1;
  const iso = typeof when === 'string' ? when : when.toISOString();
  return { oid: `${String(seq).padStart(8, '0')}deadbeef`, message: `feat: 커밋 ${seq}`, authoredDate: iso, additions: 10, deletions: 2, parents: 1, repo: 'me/app', ...over };
}

/**
 * @param {Partial<AggregateInput>} [over]
 * @returns {AggregateInput}
 */
function input(over = {}) {
  return { login: 'me', name: 'Me Kim', publicRepos: 3, includePrivate: true, repos: [repo('me/app')], commits: [], partial: false, now: new Date(2026, 11, 22, 12), ...over };
}

test('커밋 0 인 사람: 오류 없이 빈 모양', () => {
  const { U, T } = aggregate(input());
  assert.equal(U.Y.length, 356);
  assert.ok(U.Y.every((v) => v === 0));
  assert.deepEqual(U.H, new Array(24).fill(0));
  assert.deepEqual(U.repos, []);
  assert.equal(U.repoN, 0);
  assert.equal(U.add, 0);
  assert.equal(U.del, 0);
  assert.equal(U.big, null);
  assert.equal(U.ai, null);
  assert.deepEqual(U.langs, []);
  assert.equal(T.total, 0);
  assert.deepEqual(T.commits, []);
  assert.deepEqual(T.co, {});
  assert.deepEqual(T.todo, []);
  assert.equal(T.today, '2026-12-22');
  assert.deepEqual(T.repos, [['me/app', 'PUBLIC']]);
  assert.equal(T.partial, false);
  assert.equal(T.stop, null);
});

test('1년에 3번', () => {
  const p = aggregate(input({ commits: [
    commit(new Date(2026, 0, 1, 9)), commit(new Date(2026, 5, 15, 14)), commit(new Date(2026, 11, 22, 11)),
  ] }));
  assert.equal(p.T.total, 3);
  assert.equal(p.U.Y.reduce((a, b) => a + b, 0), 3);
  assert.equal(p.U.Y[0], 1);
  assert.equal(p.U.Y[165], 1); // 6월 15일
  assert.equal(p.U.Y[355], 1); // 12월 22일 = 마지막 칸
  assert.equal(p.U.H[9] + p.U.H[14] + p.U.H[11], 3);
  assert.deepEqual(p.U.repos, [['app', 3]]);
  assert.equal(p.U.add, 30);
  assert.deepEqual(p.T.commits.map((c) => c[1]), ['feat: 커밋 ' + seq, 'feat: 커밋 ' + (seq - 1), 'feat: 커밋 ' + (seq - 2)]);
});

test('기간 밖(작년·내일 이후)은 버린다', () => {
  const p = aggregate(input({ commits: [commit(new Date(2025, 11, 31, 23, 59)), commit(new Date(2026, 11, 23, 0, 1)), commit(new Date(2026, 11, 22, 23, 59))] }));
  assert.equal(p.T.total, 1);
});

test('머지 커밋은 날짜·시간·개수에는 넣고 줄 수와 제일 큰 커밋에서는 뺀다', () => {
  const p = aggregate(input({ commits: [
    commit(new Date(2026, 2, 1, 10), { parents: 2, additions: 50000, deletions: 9000, message: 'Merge branch x' }),
    commit(new Date(2026, 2, 1, 11), { additions: 300, deletions: 20, message: 'feat: 진짜 큰 것\n\n본문' }),
  ] }));
  assert.equal(p.T.total, 2);
  assert.equal(p.U.Y[59], 2);
  assert.equal(p.U.add, 300);
  assert.equal(p.U.del, 20);
  assert.equal(p.U.big?.[1], 'feat: 진짜 큰 것');
  assert.deepEqual(p.U.big?.slice(2), [300, 20]);
  const mergeRow = p.T.commits.find((c) => c[1] === 'Merge branch x');
  assert.deepEqual(mergeRow?.slice(2, 4), [0, 0]);
  assert.deepEqual(p.U.repos, [['app', 2]]);
});

test('줄 수가 null 이면 0, 머지만 있으면 big 은 null', () => {
  const p = aggregate(input({ commits: [commit(new Date(2026, 3, 1), { additions: null, deletions: null }), commit(new Date(2026, 3, 2), { parents: 3 })] }));
  assert.equal(p.U.add, 0);
  assert.equal(p.U.big, null);
});

test('짧은 이름이 겹치는 저장소만 owner/name', () => {
  const repos = [repo('alice/app'), repo('team/app'), repo('alice/tool'), repo('alice/quiet')];
  const commits = [
    commit(new Date(2026, 1, 1), { repo: 'alice/app' }), commit(new Date(2026, 1, 2), { repo: 'alice/app' }),
    commit(new Date(2026, 1, 3), { repo: 'team/app' }),
    commit(new Date(2026, 1, 4), { repo: 'alice/tool' }), commit(new Date(2026, 1, 5), { repo: 'alice/tool' }), commit(new Date(2026, 1, 6), { repo: 'alice/tool' }),
  ];
  const p = aggregate(input({ login: 'alice', repos, commits }));
  assert.deepEqual(p.U.repos, [['tool', 3], ['alice/app', 2], ['team/app', 1]]);
  assert.equal(p.U.repoN, 3);
  assert.equal(p.T.repos.length, 4, '훑은 저장소는 커밋 0 도 포함');
});

test('같은 oid 가 두 저장소에 있으면 한 번만 세고, 받은 순서와 상관없이 커밋이 적은 저장소에 둔다', () => {
  const repos = [repo('me/mono'), repo('me/lib')];
  const shared = [commit(new Date(2026, 4, 1)), commit(new Date(2026, 4, 2))];
  const monoOnly = [commit(new Date(2026, 4, 3), { repo: 'me/mono' }), commit(new Date(2026, 4, 4), { repo: 'me/mono' })];
  const inMono = shared.map((c) => ({ ...c, repo: 'me/mono' }));
  const inLib = shared.map((c) => ({ ...c, repo: 'me/lib' }));
  for (const commits of [[...inMono, ...monoOnly, ...inLib], [...inLib, ...monoOnly, ...inMono]]) {
    const p = aggregate(input({ repos, commits }));
    assert.equal(p.T.total, 4);
    assert.deepEqual(p.U.repos, [['lib', 2], ['mono', 2]]);
  }
});

test('AI 공저: 이름·비율·날 수·밤, 사람과 봇과 본인 구분', () => {
  const m = (/** @type {string[]} */ ...tr) => `feat: x\n\n${tr.join('\n')}`;
  const commits = [
    commit(new Date(2026, 6, 1, 23), { message: m(CLAUDE) }),
    commit(new Date(2026, 6, 1, 2), { message: m('Co-authored-by: Jane Doe <jane@example.com>', CLAUDE) }),
    commit(new Date(2026, 6, 2, 14), { message: m('Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>') }),
    commit(new Date(2026, 6, 3, 5), { message: m('Co-authored-by: Cursor Agent <cursoragent@cursor.com>', CLAUDE) }),
    commit(new Date(2026, 6, 4, 12), { message: m('Co-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>') }),
    commit(new Date(2026, 6, 5, 12), { message: m('Co-authored-by: Me Kim <me@work.example>') }),
    commit(new Date(2026, 6, 6, 12), { message: m('Co-authored-by: Jane Doe <jane@example.com>') }),
    commit(new Date(2026, 6, 7, 12)),
  ];
  const { U, T } = aggregate(input({ commits }));
  assert.deepEqual(U.ai, { name: 'Claude', pct: 50, days: 3, night: 3 });
  assert.deepEqual(T.co, { 'Claude Opus 5.5': 3, 'Jane Doe': 2, Copilot: 1, 'Cursor Agent': 1 });
  // 목록의 공저 칸: 사람이 먼저 적혀도 AI 를, AI 가 둘이면 먼저 적힌 AI 를 보인다
  const shown = T.commits.map((c) => c[4]).reverse();
  assert.deepEqual(shown, ['Claude Opus 5.5', 'Claude Opus 5.5', 'Copilot', 'Cursor Agent', '', '', 'Jane Doe', '']);
});

test('AI 공저가 아주 적어도 pct 는 1 이상, 없으면 null', () => {
  const commits = Array.from({ length: 300 }, (_, k) => commit(new Date(2026, 7, 1 + (k % 28), 10)));
  commits[0] = { ...commits[0], message: `feat: x\n\n${CLAUDE}` };
  assert.equal(aggregate(input({ commits })).U.ai?.pct, 1);
  assert.equal(aggregate(input({ commits: commits.slice(1) })).U.ai, null);
});

test('자정·연초 경계: 서울', () => {
  withTZ('Asia/Seoul', () => {
    const now = new Date(2026, 11, 22, 12);
    const p = aggregate(input({ now, commits: [
      commit('2025-12-31T14:59:59Z'), // 서울 2025-12-31 23:59:59 → 버림
      commit('2025-12-31T15:00:00Z'), // 서울 2026-01-01 00:00 → 0번 칸, 0시
      commit('2026-02-28T14:59:59Z'), // 서울 2월 28일 23:59:59 → 58번 칸
      commit('2026-02-28T15:00:00Z'), // 서울 3월 1일 0시 → 59번 칸
    ] }));
    assert.equal(p.T.total, 3);
    assert.equal(p.U.Y[0], 1);
    assert.equal(p.U.Y[58], 1);
    assert.equal(p.U.Y[59], 1);
    assert.equal(p.U.H[0], 2);
    assert.equal(p.U.H[23], 1);
    assert.equal(p.U.Y.length, 356);
  });
});

test('자정·연초 경계: 로스앤젤레스(같은 커밋이 다른 날로)', () => {
  withTZ('America/Los_Angeles', () => {
    const now = new Date(2026, 11, 22, 12);
    const p = aggregate(input({ now, commits: [
      commit('2025-12-31T15:00:00Z'), // LA 2025-12-31 07:00 → 버림
      commit('2026-01-01T07:59:00Z'), // LA 2025-12-31 23:59 → 버림
      commit('2026-01-01T08:00:00Z'), // LA 2026-01-01 00:00 → 0번 칸
      commit('2026-03-08T10:30:00Z'), // LA 서머타임 시작 날 03:30 → 66번 칸
      commit('2026-12-23T07:59:00Z'), // LA 12월 22일 23:59 → 마지막 칸
    ] }));
    assert.equal(p.T.total, 3);
    assert.equal(p.U.Y[0], 1);
    assert.equal(p.U.Y[66], 1);
    assert.equal(p.U.Y[355], 1);
    assert.equal(p.U.H[0], 1);
    assert.equal(p.U.H[3], 1);
    assert.equal(p.U.H[23], 1);
    assert.equal(p.T.today, '2026-12-22');
  });
});

test('Y 길이는 오늘까지, 해가 바뀐 뒤에는 365', () => {
  assert.equal(aggregate(input({ now: new Date(2026, 0, 1, 0, 5) })).U.Y.length, 1);
  assert.equal(aggregate(input({ now: new Date(2026, 6, 4, 18) })).U.Y.length, 185);
  const late = aggregate(input({ now: new Date(2027, 0, 3), commits: [commit(new Date(2026, 11, 31, 22)), commit(new Date(2027, 0, 1, 1))] }));
  assert.equal(late.U.Y.length, 365);
  assert.equal(late.U.Y[364], 1);
  assert.equal(late.T.total, 1);
  assert.equal(late.T.today, '2026-12-31');
});

test('언어: 커밋 수로 가중, 합 100', () => {
  const repos = [
    repo('me/web', { langs: { totalSize: 100, edges: [{ name: 'TypeScript', color: '#3178c6', size: 70 }, { name: 'CSS', color: '#663399', size: 30 }] } }),
    repo('me/py', { langs: { totalSize: 50, edges: [{ name: 'Python', color: '#3572A5', size: 50 }] } }),
    repo('me/none'),
  ];
  const commits = [
    ...Array.from({ length: 3 }, (_, k) => commit(new Date(2026, 1, k + 1), { repo: 'me/web' })),
    commit(new Date(2026, 1, 9), { repo: 'me/py' }),
    commit(new Date(2026, 1, 10), { repo: 'me/none' }),
  ];
  const { U } = aggregate(input({ repos, commits }));
  assert.deepEqual(U.langs, [['TypeScript', 52.5, '#3178C6'], ['Python', 25, '#3572A5'], ['CSS', 22.5, '#663399']]);
});

test('includePrivate:false 면 비공개 저장소는 넘겨받아도 어디에도 안 남는다', () => {
  const repos = [repo('me/open'), repo('me/secret', { isPrivate: true })];
  const commits = [commit(new Date(2026, 4, 1), { repo: 'me/open' }), commit(new Date(2026, 4, 2), { repo: 'me/secret', message: 'feat: 비밀' })];
  const p = aggregate(input({ includePrivate: false, repos, commits }));
  assert.deepEqual(p.T.repos, [['me/open', 'PUBLIC']]);
  assert.equal(p.T.total, 1);
  assert.deepEqual(p.U.repos, [['open', 1]]);
  assert.ok(!JSON.stringify(p).includes('secret') && !JSON.stringify(p).includes('비밀'));
  const all = aggregate(input({ includePrivate: true, repos, commits }));
  assert.deepEqual(all.T.repos, [['me/open', 'PUBLIC'], ['me/secret', 'PRIVATE']]);
  assert.equal(all.T.total, 2);
});

test('로그는 최신순 160, partial 은 그대로', () => {
  const commits = Array.from({ length: 200 }, (_, k) => commit(new Date(2026, 8, 1, 0, k)));
  const p = aggregate(input({ commits, partial: true, stop: 'time' }));
  assert.equal(p.T.commits.length, 160);
  assert.equal(p.T.commits[0][0], commits[199].oid.slice(0, 8));
  assert.equal(p.T.commits[0][0].length, 8);
  assert.equal(p.T.partial, true);
  assert.equal(p.T.stop, 'time', '멈춘 까닭도 그대로');
  assert.equal(p.T.total, 200);
});

test('TODO 는 커밋 메시지에서 찾고, 최신순 12 까지, 머지는 뺀다', () => {
  const words = ['TODO', 'fixme', 'XXX', 'Hack', 'hotfix', '임시'];
  const hits = Array.from({ length: 20 }, (_, k) => commit(new Date(2026, 8, 1, 0, k), { message: `feat: ${words[k % words.length]} 자리 ${k}` }));
  const plain = commit(new Date(2026, 8, 2), { message: 'feat: 평범한 커밋' });
  const merge = commit(new Date(2026, 8, 3), { message: 'Merge branch todo-list', parents: 2, additions: 0, deletions: 0 });
  const T = aggregate(input({ commits: [...hits, plain, merge] })).T;
  assert.equal(T.todo.length, 12);
  assert.equal(T.todo[0], `${hits[19].oid.slice(0, 7)}  feat: ${words[19 % words.length]} 자리 19`);
  for (const line of T.todo) assert.match(line, /^[0-9a-f]{7}  feat: /);
  assert.ok(T.todo.every((l) => !l.includes('평범한') && !l.includes('Merge')));
});

test('TODO 줄: 첫 해당 줄, 트레일러는 안 보고, 공백은 하나로, 낱말 단위(grep -w)', () => {
  assert.equal(todoLine('fix: 고침\n\n  남은 일:   TODO   캐시\n'), '남은 일: TODO 캐시');
  assert.equal(todoLine(`feat: x\n\n${CLAUDE}`), '');
  assert.equal(todoLine('Co-authored-by: Todo Kim <t@example.com>'), '');
  assert.equal(todoLine('feat: 할일 목록(todos) 화면'), '', 'todos 는 todo 가 아니다');
  assert.equal(todoLine('feat: mastodon 연동'), '');
  assert.equal(todoLine('feat: hackathon 준비'), '');
  assert.equal(todoLine('feat: 임시저장 버튼'), '');
  assert.equal(todoLine('fix: my_todo 변수'), '');
  assert.equal(todoLine('chore: 임시 우회'), 'chore: 임시 우회');
  assert.equal(todoLine('chore: (임시) 로그'), 'chore: (임시) 로그');
  assert.equal(todoLine('Hotfix: 결제'), 'Hotfix: 결제');
  assert.equal(todoLine('feat: todo-list 화면'), 'feat: todo-list 화면', '붙임표는 낱말을 끊는다');
  assert.equal(todoLine(`fix: ${'가'.repeat(200)} TODO`).length, 120);
});

test('호출 한도는 받은 값 그대로, 없으면 null', () => {
  assert.equal(aggregate(input()).T.rate, null);
  assert.equal(aggregate(input({ rateLimit: 5000 })).T.rate, 5000);
});

test('공저 이름은 많은 순 8 개까지', () => {
  const commits = Array.from({ length: 10 }, (_, k) => Array.from({ length: k + 1 }, () => commit(new Date(2026, 9, 1 + k), { message: `fix\n\nCo-authored-by: Person ${k} <p${k}@example.com>` }))).flat();
  const co = aggregate(input({ commits })).T.co;
  assert.deepEqual(Object.keys(co), ['Person 9', 'Person 8', 'Person 7', 'Person 6', 'Person 5', 'Person 4', 'Person 3', 'Person 2']);
  assert.equal(co['Person 9'], 10);
});
