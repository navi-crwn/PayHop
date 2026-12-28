/* Sample data: values for trying the app without a payment method of your own.

   Every format has a sample, so "Try with sample data" fills the format you picked instead of jumping to another one.
   A sample must never be able to send money to anyone, which is guaranteed by the code, not by the values: in sample
   mode the QR, the text box, the copy button and the PNG carry samplePayload(), which replaces the first line of the
   payload (the EPC service tag "BCD") or, for a one-line payload (a link, an EMVCo string), puts a first line in
   front of it. No banking or wallet app reads either as a payment. The values themselves are visibly fake:

     epc        IBAN DE89 3704 0044 0532 0130 00, the example the SWIFT IBAN Registry prints for Germany (valid checksum,
                not an account). No BIC: the field is optional.
     others     handles and names that say "demo, do not pay", the Solana System Program address (owned by no one),
                the placeholder numbers already shown in the empty fields, and a static QRIS made
                of zeros (merchant "DEMO DO NOT PAY", NMID ID0000000000000, an acquirer "ID.CO.DEMO.WWW" that does not exist).

   The receiver name, where a format has one, is "DEMO: do not pay". Everything here is plain data and plain functions
   with no DOM; tested in sample.test.mjs. */

import { tlv, emvFinish } from './pay/index.js';

export const SAMPLE_NAME = 'DEMO: do not pay';

/** A static QRIS that belongs to no one: every merchant number is zeros. Also the fixture of the QRIS tests. */
export const SAMPLE_QRIS = emvFinish([
  tlv('00', '01'), tlv('01', '11'),
  tlv('26', tlv('00', 'ID.CO.DEMO.WWW') + tlv('01', '9360000000000000000') + tlv('02', '000000000000000') + tlv('03', 'UMI')),
  tlv('51', tlv('00', 'ID.CO.QRIS.WWW') + tlv('02', 'ID0000000000000') + tlv('03', 'UMI')),
  tlv('52', '5812'), tlv('53', '360'), tlv('58', 'ID'), tlv('59', 'DEMO DO NOT PAY'), tlv('60', 'JAKARTA'), tlv('61', '10110')
]);

export const SAMPLES = {
  paypal: { user: 'DemoDoNotPay', currency: 'USD', amount: '10.00' },
  cashapp: { cashtag: 'DemoDoNotPay', amount: '10.00' },
  venmo: { user: 'Demo-Do-Not-Pay', amount: '10.00', note: 'SAMPLE' },
  solana: { recipient: '11111111111111111111111111111111', amount: '0.1', splToken: '', label: SAMPLE_NAME, message: '' },
  upi: { vpa: 'demo.donotpay@demo', name: SAMPLE_NAME, amount: '250', note: '' },
  epc: { name: SAMPLE_NAME, iban: 'DE89 3704 0044 0532 0130 00', bic: '', amount: '10.00', reference: 'SAMPLE' },
  promptpay: { name: SAMPLE_NAME, phone: '081 234 5678', amount: '250' },
  vietqr: { name: SAMPLE_NAME, bin: '970436', account: '0000000000', amount: '50000' },
  qris: { qris: SAMPLE_QRIS, amount: '25000' }
};

/** The fields that say who gets paid. The amount and the reference do not, so typing them does not leave sample mode. */
export const SAMPLE_ID_KEYS = {
  paypal: ['user'],
  cashapp: ['cashtag'],
  venmo: ['user'],
  solana: ['recipient', 'label'],
  upi: ['vpa', 'name'],
  epc: ['name', 'iban'],
  // the number and account are placeholders people may really have, so only the DEMO name marks a sample
  promptpay: ['name'],
  vietqr: ['name'],
  qris: ['qris']
};

export const hasSample = (format) => Object.prototype.hasOwnProperty.call(SAMPLES, format);

/** A copy of the sample values of a format (empty when it has none). */
export const sampleValues = (format) => ({ ...(SAMPLES[format] ?? {}) });

const norm = (v) => String(v ?? '').replace(/\s+/g, '').toLowerCase();

/**
 * True while the form still holds any sample value that says who gets paid. It stays true for a half-edited form
 * (a real IBAN under the sample name, or the other way round), so a mixed code is never shown as a real one; it
 * ends only when every one of those values has been replaced or cleared.
 */
export function isSample(format, values) {
  const ids = SAMPLE_ID_KEYS[format];
  if (!ids || !values) return false;
  return ids.some((k) => norm(values[k]) !== '' && norm(values[k]) === norm(SAMPLES[format][k]));
}

/**
 * The form once somebody has typed over the sample's receiver: whatever is left of the sample is emptied. Otherwise its
 * phone or account number, amount or reference would end up in a real code under the new name.
 */
export function dropSampleRest(format, values) {
  const next = { ...values };
  for (const [k, v] of Object.entries(SAMPLES[format] ?? {})) if (k !== 'currency' && v !== '' && norm(next[k]) === norm(v)) next[k] = '';
  return next;
}

/**
 * A sample code must be refused by banking and wallet apps. The sample values pass build(), so the screen shows a
 * realistic example; the code itself, the raw text and the PNG carry this payload instead: the first line (the EPC
 * service tag "BCD") is replaced, and a one-line payload (a link or an EMVCo string) gets this line in front of it,
 * which breaks the link and the EMVCo checksum.
 */
export const SAMPLE_TAG = 'SAMPLE-NOT-PAYABLE';

export function samplePayload(payload) {
  const i = String(payload).indexOf('\n');
  return SAMPLE_TAG + (i < 0 ? '\n' + payload : payload.slice(i));
}

/** What is encoded, shown as text, copied and printed: the real payload, or the non-payable one in sample mode. */
export const livePayload = (sample, payload) => (sample ? samplePayload(payload) : payload);

/** What the page hands to the PNG writer (qrPng): the receiver, the amount, and in sample mode the marker. `t` is the translator. */
export function pngText(display, amount, sample, t) {
  return {
    name: display.receiverName,
    amount,
    scheme: display.scheme,
    made: t('gen.png_made'),
    check: t('gen.png_check'),
    sample: sample ? t('sample.badge') : undefined
  };
}
