import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORMAT_DEFS, FORMAT_BY_ID, emptyValues, isPristine, showFieldError, warnText } from './formats.ts';
import { build, HopPayError } from './pay/index.js';

const errField = (fmt, vals) => {
  try { build(fmt, vals); return null; } catch (e) { if (e instanceof HopPayError) return e.field; throw e; }
};

test('"fix the highlighted field" always has a highlighted field once something is typed', () => {
  // PromptPay with only the phone and the amount: the receiver name is missing and must be the red field at once,
  // without first leaving it
  const vals = { ...emptyValues().promptpay, phone: '081 234 5678', amount: '150' };
  const def = FORMAT_BY_ID.promptpay;
  assert.equal(isPristine(def, vals), false);
  const f = errField('promptpay', vals);
  assert.equal(f, 'name');
  assert.equal(showFieldError('name', f, false), true);
  assert.ok(def.fields.some((x) => x.key === f), 'the error names a field of the form');
});

test('an untouched form shows no red field (the code panel asks to fill it in)', () => {
  for (const def of FORMAT_DEFS) {
    const vals = emptyValues()[def.id];
    assert.equal(isPristine(def, vals), true, def.id);
    assert.equal(showFieldError(errField(def.id, vals) ?? '', errField(def.id, vals), true), false, def.id);
  }
  const page = readFileSync(new URL('./pages/Generate.svelte', import.meta.url), 'utf8');
  assert.ok(page.includes("pristine ? t('gen.fill')"), 'the empty panel says "fill in the fields"');
});

test('every format marks its required fields, and an empty required field is what build() complains about', () => {
  for (const def of FORMAT_DEFS) {
    const req = def.fields.filter((f) => f.req).map((f) => f.key);
    assert.ok(req.length, def.id + ' has a required field');
    const f = errField(def.id, emptyValues()[def.id]);
    assert.ok(req.includes(f), def.id + ': empty form fails on a required field, got ' + f);
  }
});

test('fields and errors use plain names: no bare IBAN/BIC/VPA/BIN/mint/base58 for people who do not know them', () => {
  const dir = new URL('./i18n/', import.meta.url);
  const en = JSON.parse(readFileSync(new URL('en.json', dir), 'utf8'));
  assert.equal(en['f.iban'], 'Account number (IBAN)');
  assert.match(en['f.bic'], /^Bank code/);
  assert.match(en['f.bin'], /^Bank code/);
  assert.match(en['f.vpa'], /name@bank/);
  for (const k of ['f.spl', 'f.recipient_hint', 'err.bad_address']) assert.ok(!/mint|base58|32 bytes/i.test(en[k]), k + ': ' + en[k]);
  assert.equal(FORMAT_BY_ID.epc.labelKey, 'fmt.epc', 'the EPC SEPA button says "EU bank transfer (SEPA)"');
  for (const loc of ['en', 'zh-CN', 'de', 'id', 'ja', 'pt-BR', 'es', 'fr', 'ru']) {
    const d = JSON.parse(readFileSync(new URL(loc + '.json', dir), 'utf8'));
    assert.ok(d['fmt.epc'] && d['f.iban'] !== 'IBAN', loc);
  }
});

test('?sample=1 waits for the language, so an Indonesian visitor gets the rupiah/QRIS sample, not the English one', () => {
  for (const f of ['Generate', 'Split']) {
    const src = readFileSync(new URL('./pages/' + f + '.svelte', import.meta.url), 'utf8');
    assert.ok(src.includes('i18n.loaded.then('), f);
  }
  const i18n = readFileSync(new URL('./i18n/index.svelte.ts', import.meta.url), 'utf8');
  assert.ok(i18n.includes('this.markLoaded();'), 'load() settles i18n.loaded');
});

test('a warning about a field names it as the form does, in the language of the page', () => {
  for (const [loc, want] of [['en', 'Note'], ['de', 'Notiz'], ['ja', 'メモ'], ['zh-CN', '备注']]) {
    const d = JSON.parse(readFileSync(new URL('./i18n/' + loc + '.json', import.meta.url), 'utf8'));
    const t = (k, v = {}) => d[k].replace(/\{(\w+)\}/g, (_, n) => v[n]);
    const [w] = build('venmo', { user: 'ana-ana', note: 'a\u202eb' }).warnings;
    const text = warnText(w, 'venmo', t);
    assert.ok(text.includes(want) && !/note\b|[(（{]/.test(text), text);
    assert.equal(warnText('hidden_characters_removed:name', 'qris', t), t('warn.hidden', { field: d['f.name'] }));
    assert.equal(warnText('qris_dynamic', 'qris', t), d['warn.qris_dynamic']);
  }
});
