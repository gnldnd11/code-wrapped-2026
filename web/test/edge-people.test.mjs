// 빈 값이 정당한 사람들: 수집기 aggregate 가 실제로 내는 출력을 본편 renderVals·템플릿에 그대로 넣어
// 모든 화면 × 모든 장 × 여러 시각에서 던지지 않고, 화면 글자와 값에 NaN·undefined·Infinity 가 없는지 본다.
// 가상 인물이 아니라 aggregate 출력이다(커밋 0 / 머지만 / 언어 없음 / 줄 수 없음).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { DOMParser } from 'linkedom';
import { h } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { splitDc, cutSample, dcModule } from '../build/dc-split.mjs';
import { compileHtml, renderNodes } from '../src/dc/template.js';
import { aggregate, todoLine } from '../src/github/aggregate.mjs';

/** @typedef {import('../src/github/aggregate.mjs').RawCommit} RawCommit */
/** @typedef {import('../src/github/aggregate.mjs').RawRepo} RawRepo */
/** @typedef {import('../src/github/aggregate.mjs').AggregateInput} AggregateInput */

const NOW = new Date(2026, 11, 22, 12);
const SCREENS = ['start', 'auth', 'loading', 'story'];
const TIMES = [0, 800, 1800, 3000, 4500, 6000, 9000, 60000];
const BAD_TEXT = /NaN|undefined|Infinity|\[object /;

/** @type {any} */ let Base;
/** @type {any[]} */ let tree;
const g = /** @type {any} */ (globalThis);
let hadWindow = false;

before(async () => {
  const p = splitDc(fs.readFileSync(new URL('../../root/project/Main.dc.html', import.meta.url), 'utf8'));
  const mod = await import('data:text/javascript;base64,' + Buffer.from(dcModule({ template: p.template, script: cutSample(p.script) })).toString('base64'));
  class DCLogic {
    constructor(/** @type {any} */ props) { this.props = props || {}; this.state = {}; }
    setState(/** @type {any} */ u) { Object.assign(this.state, u); }
    forceUpdate() {}
  }
  Base = mod.defineComponent(DCLogic);
  tree = compileHtml(p.template, new DOMParser());
  hadWindow = 'window' in g;
  if (!hadWindow) g.window = {};
});
after(() => { if (!hadWindow) delete g.window; });

/** @param {string} nwo @param {Partial<RawRepo>} [over] @returns {RawRepo} */
const repo = (nwo, over = {}) => ({ id: 'id-' + nwo, nameWithOwner: nwo, name: nwo.split('/')[1], isPrivate: false, langs: null, ...over });
const GO = { totalSize: 100, edges: [{ name: 'Go', color: '#00ADD8', size: 100 }] };

let seq = 0;
/** 사흘마다 한 번, 시각은 10~17시로 돌린다 @param {number} n @param {Partial<RawCommit>} [over] @returns {RawCommit[]} */
function days(n, over = {}) {
  return Array.from({ length: n }, (_, k) => ({
    oid: String(++seq).padStart(8, '0') + 'deadbeef', message: 'feat: ' + seq, authoredDate: new Date(2026, 0, 1 + k * 3, 10 + (k % 8)).toISOString(),
    additions: 10, deletions: 2, parents: 1, repo: 'me/app', ...over,
  }));
}

/** @param {Partial<AggregateInput>} over */
const person = (over) => aggregate({ login: 'me', name: null, publicRepos: 1, includePrivate: false, repos: [repo('me/app', { langs: GO })], commits: [], partial: false, now: NOW, ...over });

const PEOPLE = {
  '커밋 0': () => person({ repos: [], publicRepos: 0 }),
  '머지만': () => person({ commits: days(20, { parents: 2, message: 'Merge pull request #1 from me/x', additions: 0, deletions: 0 }) }),
  '언어 없음': () => person({ repos: [repo('me/app')], commits: days(30) }),
  '줄 수 없음': () => person({ commits: days(30, { additions: null, deletions: null }) }),
};

/**
 * 값 객체를 훑어 수가 아닌 수와 글자 속 NaN·undefined 를 찾는다. 함수는 건너뛴다
 * @param {unknown} v @param {string} at @param {string[]} out
 */
function scan(v, at, out) {
  if (typeof v === 'number' && !Number.isFinite(v)) out.push(at + '=' + v);
  else if (typeof v === 'string' && BAD_TEXT.test(v)) out.push(at + '="' + v.slice(0, 40) + '"');
  else if (Array.isArray(v)) v.forEach((x, k) => scan(x, at + '[' + k + ']', out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) scan(x, at + '.' + k, out);
}

test('aggregate 가 낸 빈 값 사람들이 실제로 빈 값을 갖는다(시험 전제)', () => {
  const p = Object.fromEntries(Object.entries(PEOPLE).map(([k, f]) => [k, f()]));
  assert.deepEqual(p['커밋 0'].U.repos, []);
  assert.equal(p['커밋 0'].U.big, null);
  assert.equal(p['머지만'].U.big, null);
  assert.ok(p['머지만'].U.Y.some((n) => n > 0), '머지도 커밋 수에는 든다');
  assert.deepEqual(p['언어 없음'].U.langs, []);
  assert.ok(p['언어 없음'].U.big);
  assert.equal(p['줄 수 없음'].U.add, 0);
  assert.equal(p['줄 수 없음'].U.big, null, '줄 수를 모르면 제일 큰 커밋이 없다(화면이 이것으로 숫자를 뺀다)');
});

/** 이야기 i 장 st ms 의 값 @param {any} who @param {number} i @param {number} st */
function storyAt(who, i, st) {
  const c = new Base({});
  c.src = () => who;
  c.state = { screen: 'story', i, st, au: Math.min(st, 9000), pos: 0, boot: 13, mode: 'public', asking: false };
  return c.renderVals();
}

test('10장: 줄 수를 모르면(제일 큰 커밋 없음) 숫자 없이 가장 최근 커밋', () => {
  for (const name of ['커밋 0', '머지만', '줄 수 없음']) {
    const v = storyAt(PEOPLE[/** @type {keyof typeof PEOPLE} */ (name)](), 9, 9000);
    assert.equal(v.bgNums, false, name);
    assert.equal(v.bgT1, '가장 최근', name);
  }
  const v = storyAt(PEOPLE['언어 없음'](), 9, 9000);
  assert.equal(v.bgNums, true);
  assert.equal(v.bgT1, '올해 제일 큰');
});

test('3장: 1분에 몇 줄, 쓴 줄, 지운 줄', () => {
  /** @param {Partial<RawCommit>} over */
  const say = (over) => { const v = storyAt(person({ commits: days(30, over) }), 2, 9000); return [v.t3a, v.t3n, v.t3c, v.t3b]; };
  assert.deepEqual(say({ additions: 1000, deletions: 7 }), ['1분에', '2', '30,000줄 썼고', '210줄 지웠습니다.'], '30,000 ÷ (30일 × 480분)');
  assert.deepEqual(say({ additions: 100 }), ['10분에', '2', '3,000줄 썼고', '60줄 지웠습니다.'], '1분에 한 줄이 안 되면 10분');
  assert.deepEqual(say({}), ['1시간에', '1', '300줄 썼고', '60줄 지웠습니다.'], '10분에 한 줄이 안 되면 1시간');
  assert.deepEqual(say({ additions: 3 }), ['하루에', '3', '90줄 썼고', '60줄 지웠습니다.'], '1시간에 한 줄이 안 되면 하루');
  assert.deepEqual(say({ deletions: 0 }), ['1시간에', '1', '300줄 썼고', '지운 줄은 없습니다.']);
  assert.deepEqual(say({ additions: 0, deletions: 5 }), ['지운 줄은', '150', '', '쓴 줄은 없습니다.'], '쓴 줄 없이 지우기만');
  const known = storyAt(person({ commits: days(30) }), 2, 9000);
  assert.equal(known.t3nums, true);
  assert.equal(known.beatB, true);
  const none = storyAt(PEOPLE['줄 수 없음'](), 2, 9000);
  assert.equal(none.t3nums, false, '줄 수를 모르면 숫자 띠를 뺀다');
  assert.equal(none.beatB, false, '줄 수를 모르면 슬램을 내지 않는다');
  assert.equal(none.fg, '#FFFFFF', '슬램이 없으니 어두운 바탕의 글자색');
});

test('기록이 적거나 고른 사람에게 틀린 말을 하지 않는다', () => {
  const at = (/** @type {RawCommit[]} */ commits, /** @type {number} */ i) => storyAt(person({ commits }), i, 9000);
  const [one] = days(1), flat = days(30);
  assert.equal(at([one], 1).p59, '1', '하루만 해도 0% 로 보이지 않는다');
  assert.equal(at([one], 7).hotSay, '이날 하루뿐.');
  assert.equal(at(flat, 7).hotSay, '커밋한 날마다 1번씩.', '날마다 같으면 평소보다 더라고 하지 않는다');
  assert.equal(at([...flat, ...Array.from({ length: 5 }, () => ({ ...one, oid: 'x' + ++seq + 'deadbeef' }))], 7).hotSay, '평소의 5배.');
  const tie = [0, 1].map((k) => ({ ...one, oid: 'tie' + k + 'deadbeef', authoredDate: new Date(2026, 5, 1 + k, 12).toISOString() }));
  assert.equal(at(tie, 6).r7t2, '사진 판독 중.', '공동 1등이면 한 요일을 뽑지 않는다');
  assert.equal(storyAt(PEOPLE['줄 수 없음'](), 2, 9000).t3none, true, '줄 수를 모르면 모른다고 말한다');
});

test('TODO 규칙: 수집기(todoLine)와 본편(todoRows)이 같은 메시지를 같게 가른다', () => {
  const c = new Base({});
  const msgs = ['TODO: 캐시', 'fix: hotfix 반영', 'Hotfix!', 'chore: 임시 우회', '임시: 로그 추가', '(임시) 막음', 'XXX 확인', 'hack: 우회', 'feat: todo-list',
    'feat: hackathon 준비', 'feat: 임시저장 버튼', 'feat: 할일 목록(todos)', 'fix: my_todo', 'feat: mastodon', '긴급임시 처리', 'hacky fix', '평범한 커밋'];
  for (const m of msgs) {
    const rows = c.todoRows([['abcdef12', m, 1, 0, '']]);
    assert.equal(rows.length === 1, todoLine(m) !== '', m);
  }
  assert.equal(c.todoRows(msgs.map((m, k) => [String(k).padStart(8, '0'), m, 1, 0, ''])).length, 9);
});

for (const [name, make] of Object.entries(PEOPLE)) {
  test(`${name}: 모든 화면·장·시각에서 던지지 않고 NaN·undefined 가 없다`, () => {
    const who = make();
    const c = new Base({});
    c.src = () => who;
    /** @type {string[]} */ const bad = [];
    for (const screen of SCREENS) {
      for (let i = 0; i < 11; i++) {
        for (const st of TIMES) {
          c.state = { screen, i, st, au: Math.min(st, 9000), pos: 0, boot: 13, mode: 'public', asking: false };
          const where = `${screen} ${i + 1}장 ${st}ms`;
          /** @type {any} */ let v;
          assert.doesNotThrow(() => { v = c.renderVals(); }, where);
          scan(v, where, bad);
          const html = renderToString(h('div', null, renderNodes(tree, v)));
          const m = BAD_TEXT.exec(html);
          if (m) bad.push(`${where} 화면 글자: ...${html.slice(Math.max(0, m.index - 30), m.index + 20)}...`);
        }
      }
    }
    assert.deepEqual(bad.slice(0, 10), []);
  });

  test(`${name}: 터미널 대본(head·public·private)도 만들어진다`, () => {
    const c = new Base({});
    const who = make();
    c.src = () => who;
    for (const mode of ['head', 'public', 'private']) {
      /** @type {{ t: string }[]} */ let lines = [];
      assert.doesNotThrow(() => { lines = c.gen(mode); }, mode);
      assert.ok(lines.every((l) => !BAD_TEXT.test(l.t)), mode + ': ' + lines.map((l) => l.t).find((t) => BAD_TEXT.test(t)));
      assert.ok(lines.every((l) => !/^\+0 +-0 /.test(l.t)), '머지 같은 +0 -0 줄은 없다');
    }
  });
}
