// 본편 나누기와 SAMPLE 자르기. 실제 Main.dc.html 로 시험한다.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { splitDc, cutSample, dcModule, webHelmet, SAMPLE_BEGIN, SAMPLE_END } from '../build/dc-split.mjs';
import { woff2Only } from '../build/fonts.mjs';
import { sampleLiterals, findLiterals, mask } from '../scripts/sample-literals.mjs';
import { findLeaks } from '../scripts/leak-list.mjs';

const MAIN = new URL('../../root/project/Main.dc.html', import.meta.url);
const html = fs.readFileSync(MAIN, 'utf8');

test('본편을 helmet·템플릿·스크립트로 나눈다', () => {
  const p = splitDc(html);
  assert.match(p.helmet, /^<link rel="stylesheet" href="https:\/\/fonts\.googleapis\.com/);
  assert.match(p.helmet, /<\/style>$/);
  assert.ok(!p.template.includes('<helmet>'));
  assert.ok(p.template.startsWith('<div style="width: 390px; height: 844px;'));
  assert.ok(p.script.startsWith('class Component extends DCLogic {'));
});

// 공개 저장소의 SAMPLE 은 가상 인물이다. 실제 자료가 든 표본을 흉내 내려고 알아볼 수 있는 가짜 값을 구역에 넣어 시험한다
const FAKE = ['fake-private-repo-name', 'fix: 가짜 비공개 커밋 메시지', 'f00dbabe1234'];
/** @param {string} script */
const withFakeSample = (script) => {
  const a = script.indexOf(SAMPLE_BEGIN), b = script.indexOf(SAMPLE_END);
  return script.slice(0, a) + SAMPLE_BEGIN + `\n  sample() { return ${JSON.stringify(FAKE)}; }\n  ` + script.slice(b);
};

test('SAMPLE 을 자르면 실제 자료가 하나도 남지 않는다', () => {
  const p = splitDc(html);
  const fake = withFakeSample(p.script);
  assert.ok(FAKE.every((v) => fake.includes(v)), '자르기 전에는 있어야 검사가 의미 있다');
  assert.ok(FAKE.every((v) => !cutSample(fake).includes(v)));
  const cut = cutSample(p.script);
  assert.deepEqual(findLeaks(cut), []);
  assert.deepEqual(findLeaks(p.template), []);
  assert.deepEqual(findLeaks(p.helmet), []);
  assert.ok(cut.includes('sample() { return null; }'));
});

test('웹 helmet 은 Google Fonts link 만 빼고 style 은 그대로', () => {
  const p = splitDc(html);
  const web = webHelmet(p.helmet);
  assert.ok(!/fonts\.(googleapis|gstatic)\.com/.test(web));
  assert.ok(web.startsWith('<style>'));
  assert.equal(web, p.helmet.slice(p.helmet.indexOf('<style>')));
  assert.equal(webHelmet('<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n<style>a{}</style>'), '<style>a{}</style>');
  assert.throws(() => webHelmet('<style>@import url(https://fonts.googleapis.com/css2?family=X);</style>'), /Google Fonts/);
});

test('@fontsource CSS 에서 woff 대체 항목만 뺀다', () => {
  const css = "src: url(./files/a-0-400-normal.woff2) format('woff2'), url(./files/a-0-400-normal.woff) format('woff');\n  unicode-range: U+0-ff;";
  assert.equal(woff2Only(css), "src: url(./files/a-0-400-normal.woff2) format('woff2');\n  unicode-range: U+0-ff;");
  const real = fs.readFileSync(new URL('../node_modules/@fontsource/noto-sans-kr/400.css', import.meta.url), 'utf8');
  const out = woff2Only(real);
  assert.equal((out.match(/\.woff\)/g) || []).length, 0);
  assert.equal((out.match(/\.woff2\)/g) || []).length, (real.match(/@font-face/g) || []).length);
});

test('SAMPLE 리터럴: 길고 흔하지 않은 것만, 자르면 하나도 안 남는다', () => {
  const p = splitDc(html);
  const script = withFakeSample(p.script).replace('sample() {', 'sample() { const x = ["TypeScript", "Claude Opus 5.5", "2026-12-18", "short"];');
  const lits = sampleLiterals(script);
  assert.deepEqual(lits.sort(), [...FAKE].sort(), `${lits.length}개`);
  assert.ok(lits.every((l) => l.length >= 8));
  assert.ok(findLiterals(script, lits).length === lits.length, '자르기 전에는 다 잡힌다');
  const cut = dcModule({ template: p.template, script: cutSample(script) });
  assert.deepEqual(findLiterals(cut, lits), []);
  assert.deepEqual(findLiterals(webHelmet(p.helmet), lits), []);
});

test('리터럴 찾기는 \\uXXXX 로 적힌 한글도 잡고, 알릴 때는 가린다', () => {
  assert.deepEqual(findLiterals('x="\\ud55c\\uae00 \\ud14c\\uc2a4\\ud2b8 \\ubb38\\uc7a5"', ['한글 테스트 문장']), ['한글 테스트 문장']);
  assert.deepEqual(findLiterals('nothing here', ['한글 테스트 문장']), []);
  assert.equal(mask('abcdefghij'), 'ab****** (10자)');
});

test('SAMPLE 표시가 없거나 둘이면 던진다', () => {
  assert.throws(() => cutSample('class A { x() {} }'), /SAMPLE 구역 표시/);
  const twice = `${SAMPLE_BEGIN} a ${SAMPLE_END} ${SAMPLE_BEGIN} b ${SAMPLE_END}`;
  assert.throws(() => cutSample(twice), /둘 이상/);
});

test('웹 모듈은 eval 없이 컴포넌트를 만든다', async () => {
  const p = splitDc(html);
  const code = dcModule({ template: p.template, script: cutSample(p.script) });
  const url = 'data:text/javascript;base64,' + Buffer.from(code).toString('base64');
  const mod = await import(url);
  assert.equal(typeof mod.template, 'string');
  class DCLogic { constructor(/** @type {any} */ props) { this.props = props || {}; } }
  const C = mod.defineComponent(DCLogic);
  const c = new C({});
  assert.equal(c.sample(), null);
  assert.equal(new C({ who: '회사원' }).src().U.login, 'office-dev');
});
