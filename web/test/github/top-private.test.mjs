// 제일 많이 한 저장소가 비공개인지. 공유 그림이 이 값으로 이름을 가린다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aggregate } from '../../src/github/aggregate.mjs';

/** 저장소마다 커밋을 n 개씩 가진 사람. @param {[string, boolean, number][]} list */
function person(list) {
  const repos = list.map(([nwo, isPrivate]) => ({ id: nwo, nameWithOwner: nwo, name: nwo.split('/')[1], isPrivate, langs: null }));
  const commits = list.flatMap(([nwo, , n]) => Array.from({ length: n }, (_, k) => (
    { oid: `${nwo}-${k}-00000000`, message: 'feat: x', authoredDate: new Date(2026, 4, 1 + k).toISOString(), additions: 1, deletions: 0, parents: 1, repo: nwo })));
  return aggregate({ login: 'me', name: 'Me', publicRepos: 1, includePrivate: true, repos, commits, partial: false, now: new Date(2026, 11, 22, 12) }).U;
}

test('제일 많이 한 곳이 비공개면 topPrivate', () => {
  assert.equal(person([['me/open', false, 1], ['me/secret', true, 3]]).topPrivate, true);
  assert.equal(person([['me/open', false, 3], ['me/secret', true, 1]]).topPrivate, false);
  assert.equal(person([]).topPrivate, false);
});

test('짧은 이름이 겹쳐도 커밋이 많은 쪽으로 판정한다', () => {
  const u = person([['me/app', false, 1], ['corp/app', true, 3]]);
  assert.equal(u.repos[0][0], 'corp/app');
  assert.equal(u.topPrivate, true);
});
