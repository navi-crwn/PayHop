// The split result: every code at once, shareable as chat text and as one PNG; items editable; saved methods usable.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { splitSummary, isTappable } from './split-share.js';
import { qrSheetPng } from './qr.ts';

const en = JSON.parse(readFileSync(new URL('./i18n/en.json', import.meta.url), 'utf8'));
const t = (k, v = {}) => en[k].replace(/\{(\w+)\}/g, (_, n) => v[n]);
const split = readFileSync(new URL('./pages/Split.svelte', import.meta.url), 'utf8');

test('chat text: one line per person, the payer, and the tap-to-pay link for link formats', () => {
  const s = splitSummary({ total: '$100.00', payer: 'A', scheme: 'PayPal.me', rows: [
    { name: 'B', amount: '$33.33', payload: 'https://paypal.me/ana/33.33USD' },
    { name: 'C', amount: '$33.33', payload: 'https://paypal.me/ana/33.33USD' }
  ] }, t);
  assert.equal(s, 'Bill split, total $100.00:\n- B pays A $33.33\n  https://paypal.me/ana/33.33USD\n- C pays A $33.33\n  https://paypal.me/ana/33.33USD\nA paid the bill.');
});

test('chat text: bank QR codes cannot travel as text, so it points to the picture instead of pasting raw EMVCo strings', () => {
  const s = splitSummary({ total: 'Rp100.000', payer: 'A', scheme: 'QRIS', rows: [{ name: 'B', amount: 'Rp45.000', payload: '000201010212…6304ABCD' }] }, t);
  assert.ok(!s.includes('000201'));
  assert.ok(s.endsWith('To pay, scan your QRIS code in the picture.'));
});

test('chat text of the example bill: no links and the sample warning', () => {
  const s = splitSummary({ total: '€100.00', payer: 'A', scheme: 'EPC SEPA', sample: true, rows: [{ name: 'B', amount: '€35.00', payload: 'https://paypal.me/x' }] }, t);
  assert.ok(!s.includes('https://'));
  assert.ok(s.includes(en['sample.badge']));
});

test('tappable payloads: web and UPI links only', () => {
  assert.equal(isTappable('https://paypal.me/a'), true);
  assert.equal(isTappable('upi://pay?pa=a@b'), true);
  assert.equal(isTappable('BCD\n002'), false);
  assert.equal(isTappable('00020101021'), false);
  assert.equal(isTappable('SAMPLE-NOT-PAYABLE\nhttps://paypal.me/a'), false);
  assert.equal(isTappable('javascript:alert(1)'), false);
});

test('one PNG with every code: a title, then one card per person', async () => {
  const drawn = [];
  const fake = () => {
    const g = { textAlign: '', fillStyle: '', font: '', fillRect() {}, measureText: (s) => ({ width: s.length * 9 }), fillText: (s) => drawn.push(s), drawImage: (c, x, y) => drawn.push('card@' + y) };
    return { width: 0, height: 0, getContext: () => g, toBlob: (cb) => cb(new Blob(['png'])) };
  };
  globalThis.document = { createElement: fake };
  const card = (name) => ({ text: 'https://paypal.me/a/' + name, t: { name, amount: '$1', scheme: 'PayPal.me', made: 'm', check: 'c' } });
  const b = await qrSheetPng('Pay A back · total $3', [card('B'), card('C')]);
  delete globalThis.document;
  assert.ok(b instanceof Blob);
  assert.ok(drawn.includes('Pay A back · total $3'));
  assert.equal(drawn.filter((d) => String(d).startsWith('card@')).length, 2, 'two cards stacked');
});

test('the title of the picture with every code keeps the total, however long the name is', async () => {
  const drawn = [];
  globalThis.document = { createElement: () => {
    const g = { font: '', fillRect() {}, measureText: (s) => ({ width: s.length * 13 }), fillText: (s) => drawn.push(s), drawImage() {} };
    return { width: 0, height: 0, getContext: () => g, toBlob: (cb) => cb(new Blob(['png'])) };
  } };
  await qrSheetPng('Pay Wolfeschlegelsteinhausenbergerdorff back · total $12,345,678.90', [{ text: 'x', t: { name: 'B', amount: '$1', scheme: 'PayPal.me', made: 'm', check: 'c' } }]);
  delete globalThis.document;
  assert.ok(drawn.some((s) => s.includes('$12,345,678.90')), JSON.stringify(drawn));
});

test('Split shows every person\'s code at once and offers copy, share and download', () => {
  assert.ok(split.includes('{#each ready as x (x.p.id)}'), 'one card per person in a list');
  assert.ok(!split.includes('pick = p.id'), 'no more one-at-a-time "QR" buttons');
  for (const id of ['copySummary', 'downloadAll', 'qrList']) assert.ok(split.includes(`id="${id}"`), id);
  assert.ok(split.includes('navigator.share('), 'the system share sheet where there is one');
});

test('item rows are edited in place, and a saved method can fill "pay the payer with"', () => {
  assert.ok(split.includes('bind:value={it.name}') && split.includes('bind:value={it.price}'));
  assert.ok(split.includes('id="splitSaved"') && split.includes('applyMethod(mvals[m.format], m, emptyValues()[m.format])'));
  assert.ok(split.includes('methodsFor(currency).includes(m.format)'), 'only saved methods that work with the currency');
});
