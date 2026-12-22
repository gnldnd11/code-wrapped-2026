// 커밋 메시지의 공저 트레일러(Co-authored-by)를 읽고 AI 와 사람으로 가른다.

/** @typedef {'Claude'|'GPT'|'DeepSeek'|'Gemini'|'Copilot'|'Cursor'} AiName */
/** @typedef {{ name: string, email: string }} Trailer */
/** @typedef {{ kind: 'ai', ai: AiName } | { kind: 'human' } | { kind: 'skip' }} CoKind */

// Claude 는 사람 이름이기도 하다(Claude Monet). 메일이 Claude 공저 트레일러 주소(noreply@anthropic.com)이거나
// Claude 앱 봇 계정일 때, 또는 이름이 모델·도구 꼴(Claude Code, Claude Opus 5.5, Claude 3.5 Sonnet, claude[bot])일 때만 AI 로 본다.
// 다른 @anthropic.com 주소는 그 회사 사람이다. 사람으로 센다
const CLAUDE_MAIL = /^noreply@anthropic\.com$|\+claude\[bot\]@users\.noreply\.github\.com$/i;
const CLAUDE_NAME = /^claude(?:\s+(?:code|opus|sonnet|haiku|fable|instant)\b|\s*\d|\[bot\]$)/i;

// Claude 다음에 위에서부터 먼저 맞는 것을 고른다. 이름과 메일을 합친 소문자 문자열에 건다.
// jules 는 사람 이름이기도 해서 구글 봇 계정 꼴일 때만 Gemini 로 본다.
/** @type {[AiName, RegExp][]} */
const AI_RULES = [
  ['Copilot', /copilot/],
  ['Cursor', /cursor/],
  ['Gemini', /gemini|google-labs-jules|jules\[bot\]/],
  ['DeepSeek', /deepseek/],
  ['GPT', /openai|chatgpt|codex|\bgpt/],
];

// 사람도 AI 도 아닌 자동화 계정
const BOT = /\[bot\]|dependabot|renovate|github-actions|pre-commit-ci|greenkeeper|allcontributors|snyk-bot/;

const TRAILER = /^\s*co-authored-by:\s*(.*?)\s*(?:<([^>]*)>)?\s*$/i;

/**
 * 메시지에서 공저 트레일러를 모두 읽는다. 같은 사람이 두 번 적혀도 한 번만.
 * @param {string} message
 * @returns {Trailer[]}
 */
export function parseCoAuthors(message) {
  /** @type {Map<string, Trailer>} */
  const seen = new Map();
  for (const line of message.split('\n')) {
    const m = TRAILER.exec(line);
    if (!m) continue;
    const name = m[1].trim(), email = (m[2] || '').trim();
    if (!name && !email) continue;
    const key = (name || email).toLowerCase();
    if (!seen.has(key)) seen.set(key, { name: name || email, email });
  }
  return [...seen.values()];
}

/**
 * 본인 판별기. 로그인·표시 이름이 같거나 GitHub noreply 메일이 본인 것이면 본인.
 * @param {string} login
 * @param {string | null | undefined} displayName
 * @returns {(t: Trailer) => boolean}
 */
export function selfMatcher(login, displayName) {
  const names = new Set([login, displayName || ''].map((s) => s.trim().toLowerCase()).filter(Boolean));
  const lower = login.toLowerCase();
  return (t) => {
    if (names.has(t.name.trim().toLowerCase())) return true;
    const e = t.email.toLowerCase();
    return e === `${lower}@users.noreply.github.com` || e.endsWith(`+${lower}@users.noreply.github.com`);
  };
}

/**
 * 공저 한 명을 AI·사람·제외(본인·봇)로 가른다.
 * @param {Trailer} t
 * @param {(t: Trailer) => boolean} isSelf
 * @returns {CoKind}
 */
export function classifyCoAuthor(t, isSelf) {
  if (isSelf(t)) return { kind: 'skip' };
  if (CLAUDE_MAIL.test(t.email) || CLAUDE_NAME.test(t.name.trim())) return { kind: 'ai', ai: 'Claude' };
  const hay = `${t.name} ${t.email}`.toLowerCase();
  for (const [ai, re] of AI_RULES) if (re.test(hay)) return { kind: 'ai', ai };
  if (BOT.test(hay)) return { kind: 'skip' };
  return { kind: 'human' };
}
