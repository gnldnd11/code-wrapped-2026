// 공저 트레일러 읽기와 AI·사람·제외 가르기
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseCoAuthors, classifyCoAuthor, selfMatcher } from '../../src/github/coauthors.mjs';

const self = selfMatcher('me-dev', 'Me Kim');

/** @param {string} trailerLine */
function kindOf(trailerLine) {
  const [t] = parseCoAuthors(`feat: x\n\n${trailerLine}`);
  const k = classifyCoAuthor(t, self);
  return k.kind === 'ai' ? k.ai : k.kind;
}

test('트레일러를 대소문자 상관없이 모두 읽고 같은 사람은 한 번만', () => {
  const msg = [
    'feat: 무엇', '', '본문 줄 Co-authored-by: 가운데 글은 아님',
    'Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>',
    'co-authored-by: Jane Doe <jane@example.com>',
    'CO-AUTHORED-BY: claude opus 5.5 <noreply@anthropic.com>',
    'Co-authored-by: 이름만',
  ].join('\n');
  assert.deepEqual(parseCoAuthors(msg), [
    { name: 'Claude Opus 5.5', email: 'noreply@anthropic.com' },
    { name: 'Jane Doe', email: 'jane@example.com' },
    { name: '이름만', email: '' },
  ]);
});

test('Claude Code 가 실제로 다는 트레일러는 Claude', () => {
  assert.equal(kindOf('Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>'), 'Claude');
  assert.equal(kindOf('Co-Authored-By: Claude Fable 5.1 (1M context) <noreply@anthropic.com>'), 'Claude');
});

test('사람 이름 Claude 는 사람, Claude 트레일러 메일이나 모델 꼴 이름만 Claude', () => {
  assert.equal(kindOf('Co-authored-by: Claude Monet <claude@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Claude <claude.kim@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Claudette Park <cp@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Claude Opusman <co@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Claude <noreply@anthropic.com>'), 'Claude');
  assert.equal(kindOf('Co-authored-by: Someone <someone@anthropic.com>'), 'human', 'Claude 트레일러 주소가 아닌 회사 메일은 사람');
  assert.equal(kindOf('Co-authored-by: Claude <claude@anthropic.com>'), 'human', '이름만 Claude 인 회사 사람');
  assert.equal(kindOf('Co-authored-by: Someone <NOREPLY@anthropic.com>'), 'Claude', '트레일러 주소는 대소문자 무시');
  assert.equal(kindOf('Co-authored-by: Claude Code <cc@example.com>'), 'Claude');
  assert.equal(kindOf('Co-authored-by: Claude Sonnet 4 <x@example.com>'), 'Claude');
  assert.equal(kindOf('Co-authored-by: Claude 3.5 Sonnet'), 'Claude');
  assert.equal(kindOf('Co-authored-by: claude[bot] <209825114+claude[bot]@users.noreply.github.com>'), 'Claude');
});

test('다른 AI 들', () => {
  assert.equal(kindOf('Co-authored-by: Copilot <198982749+Copilot@users.noreply.github.com>'), 'Copilot');
  assert.equal(kindOf('Co-authored-by: Cursor Agent <cursoragent@cursor.com>'), 'Cursor');
  assert.equal(kindOf('Co-authored-by: google-labs-jules[bot] <161369871+google-labs-jules[bot]@users.noreply.github.com>'), 'Gemini');
  assert.equal(kindOf('Co-authored-by: Gemini CLI <gemini@google.com>'), 'Gemini');
  assert.equal(kindOf('Co-authored-by: Codex <codex@openai.com>'), 'GPT');
  assert.equal(kindOf('Co-authored-by: ChatGPT <noreply@chatgpt.com>'), 'GPT');
  assert.equal(kindOf('Co-authored-by: DeepSeek Coder <bot@deepseek.com>'), 'DeepSeek');
});

test('사람 공저는 human, 이름이 Jules 인 사람도 사람', () => {
  assert.equal(kindOf('Co-authored-by: Jane Doe <jane@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Jules Verne <jules@example.com>'), 'human');
  assert.equal(kindOf('Co-authored-by: Egypt Lee <egypt@example.com>'), 'human'); // gpt 가 낱말 가운데에 든 경우
});

test('봇과 본인은 뺀다', () => {
  assert.equal(kindOf('Co-authored-by: dependabot[bot] <49699333+dependabot[bot]@users.noreply.github.com>'), 'skip');
  assert.equal(kindOf('Co-authored-by: renovate[bot] <29139614+renovate[bot]@users.noreply.github.com>'), 'skip');
  assert.equal(kindOf('Co-authored-by: github-actions <41898282+github-actions[bot]@users.noreply.github.com>'), 'skip');
  assert.equal(kindOf('Co-authored-by: me-dev <me-dev@users.noreply.github.com>'), 'skip');
  assert.equal(kindOf('Co-authored-by: Someone <12345+me-dev@users.noreply.github.com>'), 'skip');
  assert.equal(kindOf('Co-authored-by: Me Kim <me@company.example>'), 'skip');
});
