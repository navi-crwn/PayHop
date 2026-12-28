// Split a bill: the bill can be kept across reloads, only when the person turns it on, only in this browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEEP_KEY, DRAFT_KEY, readKeep, setKeep, saveDraft, loadDraft, clearDraft, maxSeq, isAccountDraft, forgetOthersDraft, ownerMark } from './split-draft.js';

const mem = () => {
  const m = new Map();
  return { m, getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k) };
};
const OPTS = { currencies: ['USD', 'EUR', 'IDR'], methods: ['paypal', 'epc', 'qris'] };
const bill = () => ({
  people: [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Budi' }],
  items: [{ id: 'i3', name: 'Soup', price: '12.50', shares: ['p2'] }, { id: 'i4', name: 'Tea', price: '3', shares: [] }],
  tax: '10', tip: '', currency: 'EUR', payerId: 'p1', roundTo: '5', method: 'epc'
});

test('off by default: nothing is written and nothing comes back', () => {
  const s = mem();
  assert.equal(readKeep(s), false);
  assert.equal(saveDraft(s, bill()), false);
  assert.equal(s.m.size, 0);
  assert.equal(loadDraft(s, OPTS), null);
});

test('turned on, the bill survives a reload, and the payment details are never kept', () => {
  const s = mem();
  setKeep(s, true);
  assert.ok(saveDraft(s, { ...bill(), mvals: { epc: { iban: 'DE89370400440532013000' } } }));
  assert.ok(!s.m.get(DRAFT_KEY).includes('DE89'));
  const d = loadDraft(s, OPTS);
  assert.deepEqual(d, { ...bill(), own: '' }); // a bill without a mark (an earlier version made it) counts as a guest's
  assert.equal(maxSeq(d), 4);
});

test('turning it off forgets the kept bill; clear forgets it but keeps the choice', () => {
  const s = mem();
  setKeep(s, true);
  saveDraft(s, bill());
  clearDraft(s);
  assert.equal(loadDraft(s, OPTS), null);
  assert.equal(readKeep(s), true);
  saveDraft(s, bill());
  setKeep(s, false);
  assert.equal(s.m.has(DRAFT_KEY), false);
  assert.equal(s.m.has(KEEP_KEY), false);
});

test('an empty bill removes the kept copy', () => {
  const s = mem();
  setKeep(s, true);
  saveDraft(s, bill());
  saveDraft(s, { ...bill(), people: [], items: [] });
  assert.equal(s.m.has(DRAFT_KEY), false);
});

test('a broken or tampered copy is checked field by field', () => {
  const s = mem();
  setKeep(s, true);
  s.setItem(DRAFT_KEY, '{not json');
  assert.equal(loadDraft(s, OPTS), null);
  s.setItem(DRAFT_KEY, JSON.stringify({
    v: 1,
    people: [{ id: 'p1', name: 'Ana' }, { id: 'x<script>', name: 'Bad id' }, { id: 'p2', name: 'x'.repeat(500) }],
    items: [{ id: 'i3', name: 'Soup', price: '1', shares: ['p1', 'p9'] }, { id: 'i4', name: '', price: '' }, { id: 'i4<b>', name: '', price: '2' }, { id: 'i5', name: 'Gone', price: '3', shares: [], orphan: true }],
    currency: 'XXX', payerId: 'p9', roundTo: '7', method: 'evil'
  }));
  const d = loadDraft(s, OPTS);
  assert.deepEqual(d.people.map((p) => p.id), ['p1', 'p2']);
  assert.equal(d.people[1].name.length, 40);
  assert.deepEqual(d.items.map((i) => [i.id, i.shares]), [['i3', ['p1']], ['i5', []]]);
  assert.equal(d.items[1].orphan, true);
  assert.equal(d.currency, null);
  assert.equal(d.method, null);
  assert.equal(d.payerId, 'p1');
  assert.equal(d.roundTo, '0');
});

test('storage blocked (private mode): no crash, nothing kept', () => {
  const boom = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
  assert.equal(readKeep(boom), false);
  setKeep(boom, true);
  assert.equal(saveDraft(boom, bill()), false);
  assert.equal(loadDraft(boom, OPTS), null);
});

test('the split page offers the switch and the clear button, and uses this module', () => {
  const split = readFileSync(new URL('./pages/Split.svelte', import.meta.url), 'utf8');
  assert.ok(split.includes("from '../split-draft.js'"));
  assert.ok(split.includes('id="keepDraft"'));
  assert.ok(split.includes('id="clearDraft"'));
});

test('plain wording: no "extras" in a person line, and the tax-and-tip part only when there is some', () => {
  const en = JSON.parse(readFileSync(new URL('./i18n/en.json', import.meta.url), 'utf8'));
  const split = readFileSync(new URL('./pages/Split.svelte', import.meta.url), 'utf8');
  assert.ok(!/extras/i.test(en['split.items_amt']));
  assert.ok(!/Round others up to|Interface style/.test(en['split.round'] + en['ui.style']));
  assert.match(split, /p\.charges \? t\('split\.items_amt'/);
});

test('an item whose name was emptied keeps its price, so the total does not change after a reload', () => {
  const s = mem();
  setKeep(s, true);
  saveDraft(s, { ...bill(), items: [{ id: 'i3', name: '', price: '12.50', shares: ['p2'] }, { id: 'i4', name: ' ', price: ' ', shares: [] }] });
  assert.deepEqual(loadDraft(s, OPTS).items, [{ id: 'i3', name: '', price: '12.50', shares: ['p2'] }]);
});

test('a big bill comes back whole: nobody and nothing is left out after a reload', () => {
  const s = mem();
  setKeep(s, true);
  const people = Array.from({ length: 80 }, (_, i) => ({ id: 'p' + (i + 1), name: 'Person ' + i }));
  const items = Array.from({ length: 300 }, (_, i) => ({ id: 'i' + (i + 100), name: 'Item ' + i, price: '1', shares: [] }));
  saveDraft(s, { ...bill(), people, items });
  const d = loadDraft(s, OPTS);
  assert.equal(d.people.length, 80);
  assert.equal(d.items.length, 300);
});

test('a bill made while signed in goes at sign-out or for another account, with the switch; the bill of a guest stays', () => {
  const s = mem(), me = ownerMark('Me@example.test');
  assert.match(me, /^[0-9a-f]{8}$/);
  assert.equal(me, ownerMark('me@example.test'));
  assert.equal(ownerMark(''), '');
  for (const mark of ['', ownerMark('other@example.test')]) {
    setKeep(s, true);
    saveDraft(s, { ...bill(), own: me });
    assert.ok(!s.m.get(DRAFT_KEY).includes('example.test'));
    assert.equal(isAccountDraft(s), true);
    forgetOthersDraft(s, me); // still the same person
    assert.equal(loadDraft(s, OPTS).own, me);
    forgetOthersDraft(s, mark);
    assert.equal(s.m.size, 0, 'nothing is left in the browser');
  }
  setKeep(s, true);
  saveDraft(s, { ...bill(), own: '' });
  assert.equal(isAccountDraft(s), false);
  forgetOthersDraft(s, '');
  forgetOthersDraft(s, me);
  assert.equal(loadDraft(s, OPTS).people.length, 2);
  s.setItem(DRAFT_KEY, '{broken');
  assert.doesNotThrow(() => forgetOthersDraft(s, ''));
});

test('names from a kept bill come back without hidden characters', () => {
  const s = mem(), b = bill();
  setKeep(s, true);
  b.people[0].name = '\u202Eana\u200B';
  b.items[0].name = 'Te\u2066a';
  saveDraft(s, b);
  const d = loadDraft(s, OPTS);
  assert.equal(d.people[0].name, 'ana');
  assert.equal(d.items[0].name, 'Te a');
});
