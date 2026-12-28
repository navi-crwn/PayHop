import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { maskId, methodBody, methodTitle, applyMethod, doubtfulMethods, billAddress, billBody, errorKey, METHOD_KEYS, ID_KEY, MAX_METHODS, KEEP_BILLS } from './saved-model.js';

// the form fields per format live in formats.ts (TypeScript, not importable here): read the keys out of its source
const src = readFileSync(new URL('./formats.ts', import.meta.url), 'utf8');
const FIELDS = {};
for (const m of src.matchAll(/\{ id: '(\w+)', label: '[^']+',(?: labelKey: '[^']+',)? group: '\w+', fields: \[([\s\S]*?)\] \}/g)) {
  FIELDS[m[1]] = [...m[2].matchAll(/key: '(\w+)'/g)].map((x) => x[1]);
}

test('an account number is masked, never printed whole', () => {
  assert.equal(maskId('DE89 3704 0044 0532 0130 00'), 'DE••••000');
  assert.equal(maskId('abc'), 'a••••');
  assert.equal(maskId(''), '');
  assert.ok(!maskId('DE89370400440532013000').includes('0532'));
});

test('a method keeps only the receiver fields, trimmed, and never the amount or note', () => {
  const b = methodBody('epc', { name: ' Ana ', iban: 'GB82 WEST 1234 5698 7654 32', bic: '', amount: '12.34', reference: 'rent' }, ' Rent ', true);
  assert.deepEqual(b, { format: 'epc', label: 'Rent', values: { name: 'Ana', iban: 'GB82 WEST 1234 5698 7654 32' }, consent: true });
  assert.equal(methodBody('upi', { vpa: 'a@b', note: 'x' }, '', false).consent, false);
  assert.equal(methodBody('paypal', { user: 'ana' }, undefined, undefined).consent, false, 'no consent unless it is exactly true');
  assert.throws(() => methodBody('visa', {}, '', true));
});

test('every saved key is a real form field of that format, and every format has an id field', () => {
  assert.deepEqual(Object.keys(FIELDS).sort(), Object.keys(METHOD_KEYS).sort());
  for (const id of Object.keys(FIELDS)) {
    for (const k of METHOD_KEYS[id]) assert.ok(FIELDS[id].includes(k), `${id}.${k}`);
    assert.ok(METHOD_KEYS[id].includes(ID_KEY[id]), `${id} id key`);
    assert.ok(!METHOD_KEYS[id].includes('amount'), `${id} must not save the amount`);
  }
});

test('a list shows the name, or the format and the masked id', () => {
  assert.equal(methodTitle({ format: 'epc', label: 'Rent', values: {} }), 'Rent');
  assert.equal(methodTitle({ format: 'epc', label: '', values: { iban: 'DE89370400440532013000' } }), 'EPC SEPA · DE••••000');
  assert.equal(methodTitle({ format: 'paypal', label: '', values: {} }), 'PayPal.me');
});

test('picking a saved method fills its fields and leaves the amount alone', () => {
  const cur = { name: '', iban: '', bic: '', amount: '5', reference: 'x' };
  const next = applyMethod(cur, { format: 'epc', values: { name: 'Ana', iban: 'DE89' } });
  assert.deepEqual(next, { name: 'Ana', iban: 'DE89', bic: '', amount: '5', reference: 'x' });
  assert.equal(cur.name, '', 'the old values object is not mutated');
});

test('picking another saved method leaves nothing of the one before it, in every format', () => {
  for (const [format, keys] of Object.entries(METHOD_KEYS)) {
    const fields = FIELDS[format];
    const alice = Object.fromEntries(fields.map((k) => [k, 'alice-' + k]));
    // Bob's method has only the field that identifies him: everything optional was left empty when he was saved
    const next = applyMethod(alice, { format, values: { [ID_KEY[format]]: 'bob' } });
    assert.ok(!JSON.stringify(next).includes('alice'), format + ': ' + JSON.stringify(next));
    assert.deepEqual(Object.keys(next).sort(), [...fields].sort(), format + ' keeps all its fields');
    assert.ok(keys.includes(ID_KEY[format]));
  }
  const empty = { user: '', currency: 'USD', amount: '' };
  assert.equal(applyMethod({ user: 'alice', currency: 'EUR', amount: '5' }, { format: 'paypal', values: { user: 'bob' } }, empty).currency, 'USD', 'a list is never left without a choice');
});

test('the amount and note stay for a receiver picked after them, and for the same receiver again', () => {
  const m = { format: 'solana', values: { recipient: 'BBB', label: 'Bob' } };
  const form = { recipient: '', amount: '1.5', splToken: '', label: '', message: 'pizza' };
  const picked = applyMethod(form, m);
  assert.deepEqual(picked, { recipient: 'BBB', amount: '1.5', splToken: '', label: 'Bob', message: 'pizza' });
  assert.deepEqual(applyMethod(picked, m), picked);
  const other = applyMethod(picked, { format: 'solana', values: { recipient: 'CCC' } });
  assert.deepEqual(other, { recipient: 'CCC', amount: '', splToken: '', label: '', message: '' });
});

test('names an earlier version may have mixed up are pointed out, ordinary lists are not', () => {
  const sol = (id, recipient, label, splToken) => ({ id, format: 'solana', values: { recipient, ...(label ? { label } : {}), ...(splToken ? { splToken } : {}) } });
  const epc = (id, iban, bic) => ({ id, format: 'epc', values: { name: 'Ana', iban, ...(bic ? { bic } : {}) } });
  assert.deepEqual([...doubtfulMethods([sol(1, 'AAA', 'Alice'), sol(2, 'BBB'), sol(3, 'BBB', 'Alice')])], [[1, 'Alice'], [3, 'Alice']]);
  assert.deepEqual([...doubtfulMethods([epc(1, 'DE1', 'BICA'), epc(2, 'DE2'), epc(3, 'DE 2', 'BICA')])], [[3, 'BICA']]);
  assert.equal(doubtfulMethods([sol(1, 'AAA', 'Alice', 'USDCUSDC'), sol(2, 'BBB', 'Bob', 'USDCUSDC')]).size, 0, 'two people with the same token');
  assert.equal(doubtfulMethods([epc(1, 'DE1', 'BICA'), epc(2, 'DE2', 'BICA')]).size, 0, 'two accounts at one bank');
  assert.equal(doubtfulMethods([sol(1, 'AAA', 'Alice'), { id: 2, format: 'epc', values: { name: 'Alice', iban: 'X' } }]).size, 0);
  assert.equal(billAddress({ format: 'solana', payload: 'solana:So11111111111111111111111111111111111111112?label=Alice' }), 'So••••112');
  assert.equal(billAddress({ format: 'epc', payload: 'BCD' }), '');
});

test('a bill body carries what the generator shows and the consent', () => {
  const b = billBody('epc', { receiverName: 'Ana', amount: '12.34', currency: 'EUR' }, 'BCD\n002', true);
  assert.deepEqual(b, { format: 'epc', receiver: 'Ana', amount: '12.34', currency: 'EUR', payload: 'BCD\n002', note: '', consent: true });
  assert.equal(billBody('epc', {}, 'x', undefined).consent, false);
});

test('server errors map to messages that exist in every language file', () => {
  const dir = new URL('./i18n/', import.meta.url);
  for (const loc of ['en', 'zh-CN', 'de', 'id', 'ja', 'pt-BR', 'es', 'fr', 'ru']) {
    const d = JSON.parse(readFileSync(new URL(loc + '.json', dir), 'utf8'));
    for (const c of ['signin', 'storage_off', 'limit_methods', 'consent_required', 'rate_limited', 'server_error', undefined]) assert.ok(d[errorKey(c)], `${loc} ${c}`);
  }
});

test('the limits match the server', () => {
  const go = readFileSync(new URL('../../../internal/app/account.go', import.meta.url), 'utf8');
  assert.equal(Number(/MaxMethods = (\d+)/.exec(go)[1]), MAX_METHODS);
  assert.equal(Number(/KeepBills\s+= (\d+)/.exec(go)[1]), KEEP_BILLS);
});

test('a greyed Save button always says why', async () => {
  const { saveBlockedKey } = await import('./saved-model.js');
  assert.equal(saveBlockedKey({ ready: false, consent: true }), 'gen.why_fix');
  assert.equal(saveBlockedKey({ ready: false, consent: false }), 'gen.why_fix');
  assert.equal(saveBlockedKey({ ready: true, consent: false }), 'gen.why_consent');
  assert.equal(saveBlockedKey({ ready: true, consent: true }), '');
  assert.equal(saveBlockedKey({ ready: true, consent: true, full: true }), 'saved.err_limit', 'no room for another one');
  assert.equal(saveBlockedKey({ ready: false, consent: false, full: true }), 'saved.err_limit', 'before asking to finish a form that cannot be saved');
  const page = (await import('node:fs')).readFileSync(new URL('./pages/Generate.svelte', import.meta.url), 'utf8');
  assert.ok(page.includes('id="saveMethodWhy"') && page.includes('id="saveBillWhy"'), 'both buttons show the reason');
});
