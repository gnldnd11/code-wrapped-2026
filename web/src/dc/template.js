// 캔버스 템플릿 해석기. 규칙은 gen/view.html 과 같다.
//   {{ 경로 }}            값 묶음(속성·글자). 단독 묶음은 값을 그대로(함수·숫자·불리언), 섞이면 문자열로 잇는다
//   {{true}} {{false}}    단독이면 불리언
//   <sc-if value>         참일 때만 자식을 그린다
//   <sc-for list as>      목록마다 자식을 그린다. as 이름으로 항목을 본다
//   <helmet>              여기서는 건너뛴다(빌드 때 head 에 넣었다)
//   on*, ref              값 객체의 함수를 이벤트·ref 콜백으로. 함수가 아니면 붙이지 않는다
//   hint-*                무시
// 템플릿은 한 번만 파싱해 묶음을 미리 나눈 나무로 바꾸고, 그릴 때마다 그 나무를 Preact 엘리먼트로 옮긴다.
// 같은 자리의 엘리먼트를 다시 쓰므로 50ms 마다 값이 바뀌어도 CSS 애니메이션이 다시 시작되지 않는다.
import { h, Fragment } from 'preact';

const ONE = /^\{\{([^}]+)\}\}$/;
const ANY = /\{\{([^}]+)\}\}/g;

/**
 * @typedef {{ k: 'lit', v: unknown } | { k: 'path', p: string[] } | { k: 'mix', parts: (string | string[])[] }} Val
 * @typedef {{ k: 'text', v: Val }
 *   | { k: 'if', id: string, test: Val, kids: TNode[] }
 *   | { k: 'for', id: string, list: Val, as: string, kids: TNode[] }
 *   | { k: 'el', tag: string, attrs: [string, Val][], kids: TNode[] }} TNode
 */

/**
 * @param {string} s  속성값이나 글자
 * @returns {Val}
 */
export function parseValue(s) {
  const one = s.match(ONE);
  if (one) {
    const t = one[1].trim();
    if (t === 'true' || t === 'false') return { k: 'lit', v: t === 'true' };
    return { k: 'path', p: t.split('.') };
  }
  if (!s.includes('{{')) return { k: 'lit', v: s };
  /** @type {(string | string[])[]} */
  const parts = [];
  let last = 0;
  for (const m of s.matchAll(ANY)) {
    if (m.index > last) parts.push(s.slice(last, m.index));
    parts.push(m[1].trim().split('.'));
    last = m.index + m[0].length;
  }
  if (last < s.length) parts.push(s.slice(last));
  return { k: 'mix', parts };
}

/**
 * @param {string[]} path
 * @param {Record<string, unknown>} ctx
 */
function lookup(path, ctx) {
  /** @type {any} */
  let v = ctx;
  for (const key of path) {
    if (v == null) return v;
    v = v[key];
  }
  return v;
}

/**
 * @param {Val} val
 * @param {Record<string, unknown>} ctx
 */
export function evalValue(val, ctx) {
  if (val.k === 'lit') return val.v;
  if (val.k === 'path') return lookup(val.p, ctx);
  return val.parts.map((p) => (typeof p === 'string' ? p : String(lookup(p, ctx)))).join('');
}

/**
 * 파싱한 DOM(<x-dc> 엘리먼트)을 나무로 바꾼다. DOM 구현은 브라우저든 linkedom 이든 상관없다.
 * @param {ParentNode} root
 * @returns {TNode[]}
 */
export function compile(root) {
  let seq = 0;
  /** @param {ParentNode} n @returns {TNode[]} */
  const kids = (n) => [...n.childNodes].map(one).filter((x) => x !== null);
  /** @param {ChildNode} n @returns {TNode | null} */
  const one = (n) => {
    if (n.nodeType === 3) return { k: 'text', v: parseValue(/** @type {Text} */ (n).data) };
    if (n.nodeType !== 1) return null;
    const el = /** @type {Element} */ (n), tag = el.localName;
    if (tag === 'helmet') return null;
    if (tag === 'sc-if') return { k: 'if', id: 'if' + seq++, test: parseValue(el.getAttribute('value') || ''), kids: kids(el) };
    if (tag === 'sc-for') return { k: 'for', id: 'for' + seq++, list: parseValue(el.getAttribute('list') || ''), as: el.getAttribute('as') || 'item', kids: kids(el) };
    /** @type {[string, Val][]} */
    const attrs = [...el.attributes].filter((a) => !a.name.startsWith('hint-')).map((a) => [a.name, parseValue(a.value)]);
    return { k: 'el', tag, attrs, kids: kids(el) };
  };
  return kids(root);
}

/**
 * 템플릿 문자열을 파싱해 나무로. 기본은 브라우저의 DOMParser.
 * @param {string} html
 * @param {{ parseFromString(s: string, type: string): Document }} [parser]
 */
export function compileHtml(html, parser = new DOMParser()) {
  const doc = parser.parseFromString('<!doctype html><html><body><x-dc>' + html + '</x-dc></body></html>', 'text/html');
  const root = doc.querySelector('x-dc');
  if (!root) throw new Error('템플릿 파싱 실패');
  return compile(root);
}

/**
 * @param {[string, Val][]} attrs
 * @param {Record<string, unknown>} ctx
 */
function props(attrs, ctx) {
  /** @type {Record<string, unknown>} */
  const p = {};
  for (const [name, val] of attrs) {
    const v = evalValue(val, ctx);
    if (name === 'ref' || name.startsWith('on')) {
      if (typeof v === 'function') p[name] = v;
      continue;
    }
    if (v === false || v == null) continue;
    p[name] = v;
  }
  return p;
}

/**
 * @param {TNode[]} nodes
 * @param {Record<string, unknown>} ctx  renderVals() 가 돌려준 값 객체
 * @returns {import('preact').ComponentChildren[]}
 */
export function renderNodes(nodes, ctx) {
  return nodes.map((n) => renderNode(n, ctx));
}

/**
 * @param {TNode} n
 * @param {Record<string, unknown>} ctx
 * @returns {import('preact').ComponentChildren}
 */
function renderNode(n, ctx) {
  if (n.k === 'text') {
    const v = evalValue(n.v, ctx);
    return v == null ? '' : String(v);
  }
  // sc-if·sc-for 는 자리마다 고유 key 를 단 Fragment 로 그린다. 거짓이면 null 로 자리만 남겨
  // 형제의 위치가 밀리지 않게 하고, 다른 장의 엘리먼트를 잘못 다시 쓰지 않게 한다.
  if (n.k === 'if') return evalValue(n.test, ctx) ? h(Fragment, { key: n.id }, renderNodes(n.kids, ctx)) : null;
  if (n.k === 'for') {
    const list = /** @type {unknown[]} */ (evalValue(n.list, ctx)) || [];
    return h(Fragment, { key: n.id }, list.map((item, i) => h(Fragment, { key: i }, renderNodes(n.kids, scope(ctx, n.as, item)))));
  }
  return h(n.tag, props(n.attrs, ctx), renderNodes(n.kids, ctx));
}

/**
 * @param {Record<string, unknown>} ctx
 * @param {string} name
 * @param {unknown} item
 */
function scope(ctx, name, item) {
  const c = Object.create(ctx);
  c[name] = item;
  return c;
}
