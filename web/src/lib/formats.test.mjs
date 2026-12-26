import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { FORMAT_DEFS, FORMAT_BY_ID, emptyValues, isPristine, showFieldError } from './formats.ts';
import { build, HopPayError } from './pay/index.js';

const errField = (fmt, vals) => {
  try { build(fmt, vals); return null; } catch (e) { if (e instanceof HopPayError) return e.field; throw e; }
};

test('"fix the highlighted field" always has a highlighted field once something is typed (PH2-02)', () => {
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
