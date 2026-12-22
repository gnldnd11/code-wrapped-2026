// 템플릿 해석기: 묶음, sc-if, sc-for, 불리언, 이벤트·ref, 엘리먼트 재사용
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser, parseHTML } from 'linkedom';
import { h, render } from 'preact';
import { renderToString } from 'preact-render-to-string';
import { parseValue, evalValue, compileHtml, renderNodes } from '../src/dc/template.js';
import { makeDCLogic } from '../src/dc/dclogic.js';

const parser = new DOMParser();
const draw = (/** @type {string} */ tpl, /** @type {any} */ vals) => renderToString(h('div', null, renderNodes(compileHtml(tpl, parser), vals)));

test('묶음 값: 단독은 값 그대로, 섞이면 문자열', () => {
  assert.deepEqual(parseValue('{{ a.b }}'), { k: 'path', p: ['a', 'b'] });
  assert.deepEqual(parseValue('{{true}}'), { k: 'lit', v: true });
  assert.deepEqual(parseValue('{{ false }}'), { k: 'lit', v: false });
  assert.deepEqual(parseValue('plain'), { k: 'lit', v: 'plain' });
  const f = () => 1;
  assert.equal(evalValue(parseValue('{{ fn }}'), { fn: f }), f);
  assert.equal(evalValue(parseValue('{{ n }}'), { n: 3 }), 3);
  assert.equal(evalValue(parseValue('w: {{ a.w }}px; c: {{c}}'), { a: { w: 10 }, c: '#000' }), 'w: 10px; c: #000');
  assert.equal(evalValue(parseValue('{{ a.b.c }}'), { a: null }), null);
});

test('sc-if·sc-for·글자 묶음', () => {
  const tpl = '<ul><sc-for list="{{ xs }}" as="x" hint-placeholder-count="3"><li style="color: {{x.c}}">{{x.t}}</li></sc-for></ul>'
    + '<sc-if value="{{ on }}" hint-placeholder-val="{{ true }}"><b>yes</b></sc-if><sc-if value="{{ off }}"><i>no</i></sc-if>';
  const out = draw(tpl, { xs: [{ t: 'a', c: 'red' }, { t: 'b', c: 'blue' }], on: true, off: false });
  assert.equal(out, '<div><ul><li style="color: red">a</li><li style="color: blue">b</li></ul><b>yes</b></div>');
});

test('false·undefined 속성은 생략, 함수 아닌 on*·ref 는 붙이지 않는다, hint-* 무시', () => {
  const tpl = '<div class="{{ cls }}" data-a="{{ no }}" data-b="{{ missing }}" data-t="{{ yes }}" onClick="{{ notFn }}" hint-x="1">t</div>';
  // true 는 view.html 처럼 "true" 문자열로 붙는다(setAttribute 와 같다)
  assert.equal(draw(tpl, { cls: 'k', no: false, yes: true, notFn: 'x' }), '<div><div class="k" data-t="true">t</div></div>');
});

test('SVG 속성과 helmet 건너뛰기', () => {
  const tpl = '<helmet><style>x{}</style></helmet><svg viewBox="0 0 10 10" width="10"><path d="{{ d }}" stroke-width="2"></path></svg>';
  const out = draw(tpl, { d: 'M0 0L1 1' });
  assert.ok(!out.includes('<style>'));
  assert.match(out, /<path d="M0 0L1 1" stroke-width="2"><\/path>/);
});

test('브라우저 DOM 에 그리면 이벤트·ref 가 붙고, 다시 그려도 같은 엘리먼트를 쓴다', async () => {
  const { window } = parseHTML('<!doctype html><html><body><div id="root"></div></body></html>');
  const g = /** @type {any} */ (globalThis);
  const saved = g.document;
  g.document = window.document;
  try {
    const tpl = '<div class="box" style="width: {{ w }}px"><button onClick="{{ hit }}" ref="{{ grab }}">go</button><sc-for list="{{ xs }}" as="x"><span class="{{x}}"></span></sc-for></div>';
    const tree = compileHtml(tpl, parser);
    /** @type {any[]} */ const refs = [];
    let hits = 0;
    const DCLogic = makeDCLogic(tpl, () => tree);
    let inst = /** @type {any} */ (null);
    class C extends DCLogic {
      constructor(/** @type {any} */ p) { super(p); this.state = { w: 10, xs: ['a'] }; inst = this; }
      renderVals() { return { w: this.state.w, xs: this.state.xs, hit: () => { hits++; }, grab: (/** @type {any} */ el) => refs.push(el) }; }
    }
    const root = window.document.getElementById('root');
    render(h(C, {}), root);
    const box = root.querySelector('.box'), btn = root.querySelector('button');
    assert.equal(box.getAttribute('style'), 'width: 10px');
    assert.equal(refs[0], btn);
    btn.dispatchEvent(new window.Event('click'));
    assert.equal(hits, 1);
    inst.setState({ w: 20, xs: ['a', 'b'] });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(root.querySelector('.box'), box, '같은 자리의 엘리먼트를 다시 쓴다');
    assert.equal(box.getAttribute('style'), 'width: 20px');
    assert.equal(root.querySelectorAll('span').length, 2);
  } finally {
    g.document = saved;
  }
});
