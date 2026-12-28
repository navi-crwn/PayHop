// Split a bill: the bill can be kept across reloads, only when the person turns it on, only in this browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KEEP_KEY, DRAFT_KEY, ACCOUNT_KEY, readKeep, setKeep, saveDraft, loadDraft, clearDraft, maxSeq, accountKept, settleAccount, dropAccount } from './split-draft.js';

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
  assert.deepEqual(d, bill());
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

const ME = '00aa11bb22cc33dd', OTHER = 'ffee11bb22cc33dd';
const kept = () => {
  const s = mem();
  setKeep(s, true, ME);
  assert.ok(saveDraft(s, bill(), ME));
  return s;
};

test('a bill of an account: hidden when nobody is signed in, back for the same person', () => {
  const s = kept();
  assert.deepEqual(accountKept(s), { own: ME, hidden: false, bill: true });
  settleAccount(s, ''); // the sign-in ran out
  settleAccount(s, '');
  assert.deepEqual(accountKept(s), { own: ME, hidden: true, bill: true });
  assert.equal(readKeep(s), false, 'the switch of a guest is another one');
  assert.equal(loadDraft(s, OPTS), null);
  assert.ok(saveDraft(s, { ...bill(), tax: '7' }, ME)); // a page that was open goes on: it stays hidden for the others
  assert.equal(accountKept(s).hidden, true);
  settleAccount(s, ME);
  assert.deepEqual(accountKept(s), { own: ME, hidden: false, bill: true });
  assert.deepEqual(loadDraft(s, OPTS, ME), { ...bill(), tax: '7' });
});

test('a bill of an account goes at a sign-out and when somebody else signs in, and an open page cannot bring it back', () => {
  for (const end of [(s) => dropAccount(s), (s) => settleAccount(s, OTHER), (s) => { settleAccount(s, ''); settleAccount(s, OTHER); }]) {
    const s = kept();
    end(s);
    assert.equal(s.m.size, 0, 'nothing is left in the browser');
    assert.equal(saveDraft(s, bill(), ME), false);
    assert.equal(readKeep(s, ME), false);
    assert.equal(s.m.size, 0);
  }
});

test('the bill of a guest and the bill of an account do not touch each other', () => {
  const s = kept();
  setKeep(s, true);
  saveDraft(s, { ...bill(), tip: '3' });
  settleAccount(s, '');
  assert.equal(loadDraft(s, OPTS).tip, '3');
  clearDraft(s, ME);
  assert.deepEqual(accountKept(s), { own: ME, hidden: true, bill: false });
  assert.equal(readKeep(s, ME), true, 'clearing the bill keeps the choice');
  setKeep(s, false, ME);
  assert.equal(accountKept(s), null);
  settleAccount(s, OTHER);
  dropAccount(s);
  assert.equal(loadDraft(s, OPTS).tip, '3');
});

test('a broken entry of an account counts as none and is removed', () => {
  for (const v of ['{not json', '5', 'null', '{"own":""}', '{"own":7,"bill":{}}']) {
    const s = mem();
    s.setItem(ACCOUNT_KEY, v);
    assert.equal(accountKept(s), null, v);
    settleAccount(s, ME);
    assert.equal(s.m.size, 0, v);
  }
  const s = mem();
  s.setItem(ACCOUNT_KEY, JSON.stringify({ own: ME, bill: { v: 1, people: 'x' } }));
  assert.equal(loadDraft(s, OPTS, ME), null);
});
