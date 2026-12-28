import test from 'node:test';
import assert from 'node:assert/strict';
import { graphemes, fileSlug } from './text.js';
import { wrapLines } from './qr.ts';

test('graphemes keeps an accent with its letter', () => {
  assert.deepEqual(graphemes('e\u0301a'), ['e\u0301', 'a']);
});

test('a line break never lands inside an emoji, a family of emoji included', () => {
  const fam = '👩‍👩‍👧‍👦';
  const lines = wrapLines('ab' + fam + fam + '😀😀cd', (t) => t.length <= 14); // length counts UTF-16 units, like measuring a string
  assert.equal(lines.join(''), 'ab' + fam + fam + '😀😀cd');
  for (const l of lines) assert.ok(!/[\ud800-\udbff]$|^[\udc00-\udfff]|\u200d$|^\u200d/.test(l), JSON.stringify(l));
});

test('a name in a file name: accents go, other alphabets stay, nothing a file system dislikes', () => {
  assert.equal(fileSlug('Nguyễn Văn Đức', 'code'), 'nguyen-van-duc');
  assert.equal(fileSlug('Café Ana', 'code'), 'cafe-ana');
  assert.equal(fileSlug('Сергей Жуков', 'code'), 'сергей-жуков');
  assert.equal(fileSlug('株式会社ガス', 'code'), '株式会社ガス');
  assert.equal(fileSlug('../../etc/passwd: "x" <y>|*?', 'code'), 'etc-passwd-x-y');
  assert.equal(fileSlug('🍕🍕', 'code'), 'code');
  assert.ok(fileSlug('a '.repeat(40), 'code').length <= 32 && !fileSlug('a '.repeat(40), 'code').endsWith('-'));
});
