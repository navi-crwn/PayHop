// QRIS: the merchant's own static code plus an amount. Fixtures are fake: SAMPLE_QRIS (lib/sample.js)
// has zeros for every merchant number. The CRC is checked against published vectors, not only against itself.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as H from './index.js';
import { SAMPLE_QRIS } from '../sample.js';
import jsQR from 'jsqr';
import qrcode from 'qrcode-generator';

const tags = (p) => H.parseTlv(p).map((f) => f.tag);
const throwsCode = (fn, code) => assert.throws(fn, (e) => e.code === code && e.field === 'qris' || e.code === code, code);
const q = (o) => H.build('qris', { qris: SAMPLE_QRIS, ...o });

test('CRC-16/CCITT-FALSE matches published vectors', () => {
  // the catalogue check value of CRC-16/CCITT-FALSE (poly 0x1021, init 0xFFFF, no reflection, no xor-out)
  assert.equal(H.crc16('123456789'), 0x29b1);
  // the merchant-presented example payload printed in the EMVCo QR Code Specification for Payment Systems
  // (merchant "BEST TRANSPORT", Beijing; UTF-8 alternate-language template 64), whose tag 63 is A13A
  const emvco = '00020101021229300012D156000000000510A93FO3230Q31280012D15600000001030812345678520441115802CN5914BEST TRANSPORT6007BEIJING64200002ZH0104最佳运输0202北京540523.7253031565502016233030412340603***0708A60086670902ME91320016A0112233449988770708123456786304A13A';
  assert.equal(H.crc16(emvco.slice(0, -4)).toString(16).toUpperCase(), 'A13A');
  assert.ok(H.checkCrc(emvco));
});

test('the fake sample is a well-formed static QRIS', () => {
  const e = H.parseEmv(SAMPLE_QRIS);
  assert.equal(e['00'], '01');
  assert.equal(e['01'], '11');
  assert.equal(e['51']['00'], 'ID.CO.QRIS.WWW');
  assert.match(e['51']['02'], /^ID0+$/, 'the NMID is zeros: it belongs to no merchant');
  assert.equal(e['53'], '360');
  assert.equal(e['58'], 'ID');
  assert.deepEqual(tags(SAMPLE_QRIS), ['00', '01', '26', '51', '52', '53', '58', '59', '60', '61', '63']);
});

test('no amount: the static code comes back unchanged', () => {
  const r = q();
  assert.equal(r.payload, SAMPLE_QRIS);
  assert.equal(r.display.scheme, 'QRIS');
  assert.equal(r.display.receiverName, 'DEMO DO NOT PAY');
  assert.equal(r.display.currency, 'IDR');
  assert.equal(r.display.amount, null);
  assert.deepEqual(r.warnings, []);
});

test('an amount makes it dynamic: 01=12, tag 54 in whole rupiah in tag order, new CRC, nothing else changed', () => {
  const r = q({ amount: '25000' });
  const e = H.parseEmv(r.payload);
  assert.equal(e['01'], '12');
  assert.equal(e['54'], '25000');
  assert.deepEqual(tags(r.payload), ['00', '01', '26', '51', '52', '53', '54', '58', '59', '60', '61', '63']);
  assert.ok(H.checkCrc(r.payload));
  const strip = (p) => H.parseTlv(p).filter((f) => !['01', '54', '63'].includes(f.tag));
  assert.deepEqual(strip(r.payload), strip(SAMPLE_QRIS), 'merchant data copied byte for byte');
  assert.equal(r.display.amount, '25000');
  // rupiah has no decimals and no thousands separator is guessed
  throwsCode(() => q({ amount: '25.000' }), 'amount_separator');
  throwsCode(() => q({ amount: '25000,5' }), 'amount_no_decimals');
});

test('an amount already in the code is replaced and the change is reported', () => {
  const dyn = q({ amount: '10000' }).payload;
  const r = H.build('qris', { qris: dyn, amount: '20000' });
  assert.equal(H.parseEmv(r.payload)['54'], '20000');
  assert.equal(tags(r.payload).filter((t) => t === '54').length, 1);
  assert.ok(r.warnings.includes('qris_amount_replaced'));
  const kept = H.build('qris', { qris: dyn });
  assert.equal(kept.display.amount, '10000');
  assert.ok(kept.warnings.includes('qris_dynamic'), 'a one-time code is flagged');
  assert.ok(r.warnings.includes('qris_dynamic'), 'and still is once an amount is typed');
  assert.deepEqual(q({ amount: '20000' }).warnings, [], 'the printed code of a shop is not');
});

test('line breaks and outer spaces from copying are ignored; spaces inside names are kept', () => {
  const messy = '  ' + SAMPLE_QRIS.slice(0, 30) + '\r\n' + SAMPLE_QRIS.slice(30) + '\n';
  assert.equal(H.build('qris', { qris: messy }).payload, SAMPLE_QRIS);
});

test('refused: empty, mistyped (bad CRC), cut short, and EMVCo codes that are not QRIS', () => {
  throwsCode(() => q({ qris: '' }), 'qris_required');
  const typo = SAMPLE_QRIS.replace('JAKARTA', 'JAKARTO');
  throwsCode(() => q({ qris: typo }), 'qris_bad');
  throwsCode(() => q({ qris: SAMPLE_QRIS.slice(0, -1) }), 'qris_bad');
  const promptpay = H.build('promptpay', { name: 'Somchai', phone: '0812345678' }).payload;
  throwsCode(() => q({ qris: promptpay }), 'qris_not_qris');
  const noNational = H.emvFinish(H.parseTlv(SAMPLE_QRIS).filter((f) => f.tag !== '51' && f.tag !== '63').map((f) => H.tlv(f.tag, f.value)));
  throwsCode(() => q({ qris: noNational }), 'qris_not_qris');
  const usd = H.emvFinish(H.parseTlv(SAMPLE_QRIS).filter((f) => f.tag !== '63').map((f) => H.tlv(f.tag, f.tag === '53' ? '840' : f.value)));
  throwsCode(() => q({ qris: usd }), 'qris_not_qris');
  throwsCode(() => q({ qris: 'https://example.com' }), 'qris_bad');
});

test('the code with an amount survives a QR round trip', () => {
  const p = q({ amount: '25000' }).payload;
  const g = qrcode(0, 'M');
  g.addData(p, 'Byte');
  g.make();
  const n = g.getModuleCount(), s = 4, pad = 4, w = (n + pad * 2) * s;
  const px = new Uint8ClampedArray(w * w * 4).fill(255);
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (g.isDark(r, c))
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) { const i = (((r + pad) * s + y) * w + (c + pad) * s + x) * 4; px[i] = px[i + 1] = px[i + 2] = 0; }
  assert.equal(jsQR(px, w, w)?.data, p);
});

test('QRIS is in the format list, takes IDR only, and is the start format for Indonesian', async () => {
  assert.deepEqual(H.formats.qris.currencies, ['IDR']);
  const { defaultFormat, defaultCurrency, FORMAT_BY_ID } = await import('../formats.ts');
  assert.ok(FORMAT_BY_ID.qris);
  assert.equal(defaultFormat('id'), 'qris');
  assert.equal(defaultCurrency('id'), 'IDR');
  assert.equal(defaultFormat('en'), 'paypal');
  assert.equal(defaultCurrency('de'), 'USD');
});

test('a checksum in small letters is the same checksum', () => {
  const small = SAMPLE_QRIS.slice(0, -4) + SAMPLE_QRIS.slice(-4).toLowerCase();
  assert.notEqual(small, SAMPLE_QRIS);
  assert.equal(H.build('qris', { qris: small, amount: '25000' }).payload, q({ amount: '25000' }).payload);
  assert.equal(H.build('qris', { qris: small }).payload, SAMPLE_QRIS);
});
