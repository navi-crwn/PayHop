/* What "saved" means in the browser, as plain functions with no DOM: which form values make up a
   method, how a method is shown without printing the whole account number, and how a server error
   code becomes a message key. Used by lib/saved.svelte.ts and the pages; tested in saved-model.test.mjs. */

import { isSample, SAMPLE_NAME } from './sample.js';
import { parseTlv } from './pay/index.js';

/** The merchant name (tag 59) of a QRIS text, or '' when it cannot be read. */
export function qrisMerchant(text) {
  try {
    return parseTlv(String(text ?? '').replace(/[\r\n\t]+/g, '').trim()).find((f) => f.tag === '59')?.value.trim() ?? '';
  } catch {
    return '';
  }
}

export const MAX_METHODS = 20;
export const KEEP_BILLS = 200;

/** The brand names are not translated, so they live here. */
export const FORMAT_NAMES = {
  paypal: 'PayPal.me', cashapp: 'Cash App', venmo: 'Venmo', solana: 'Solana Pay', upi: 'UPI', epc: 'EPC SEPA', promptpay: 'PromptPay', vietqr: 'VietQR', qris: 'QRIS'
};

/** The receiver details a method keeps. The amount, note and reference belong to one bill, not to the method. */
export const METHOD_KEYS = {
  paypal: ['user', 'currency'],
  cashapp: ['cashtag'],
  venmo: ['user'],
  solana: ['recipient', 'splToken', 'label'],
  upi: ['vpa', 'name'],
  epc: ['name', 'iban', 'bic'],
  promptpay: ['name', 'phone'],
  vietqr: ['name', 'bin', 'account'],
  qris: ['qris']
};

/** The field that identifies the receiver of each format. */
export const ID_KEY = { paypal: 'user', cashapp: 'cashtag', venmo: 'user', solana: 'recipient', upi: 'vpa', epc: 'iban', promptpay: 'phone', vietqr: 'account', qris: 'qris' };

/** "DE89 3704 0044 0532 0130 00" -> "DE••••000": enough to recognise it, not enough to copy it from the screen. */
export function maskId(value) {
  const v = String(value ?? '').replace(/\s+/g, '');
  if (!v) return '';
  if (v.length <= 6) return v.slice(0, 1) + '••••';
  return v.slice(0, 2) + '••••' + v.slice(-3);
}

/** The request body for "save this method": only the receiver keys, only the non-empty ones. */
export function methodBody(format, values, label, consent) {
  const keys = METHOD_KEYS[format];
  if (!keys) throw new Error('unknown format');
  if (isSample(format, values)) throw new Error('sample'); // sample data is never saved
  const kept = {};
  for (const k of keys) {
    const v = String(values?.[k] ?? '').trim();
    if (v) kept[k] = v;
  }
  return { format, label: String(label ?? '').trim().slice(0, 60), values: kept, consent: consent === true };
}

/** What a saved method is called in a list: its own name, or the format and the masked id. */
export function methodTitle(m) {
  if (m.label) return m.label;
  if (m.format === 'qris') {
    // the merchant name inside the code says more than a masked 150-character string
    const merchant = qrisMerchant(m.values?.qris);
    if (merchant) return 'QRIS · ' + merchant;
  }
  const id = maskId(m.values?.[ID_KEY[m.format]]);
  return FORMAT_NAMES[m.format] + (id ? ' · ' + id : '');
}

const same = (a, b) => String(a ?? '').replace(/\s+/g, '') === String(b ?? '').replace(/\s+/g, '');

/**
 * The form values of one format after picking a saved method. Everything that says who gets paid comes from that
 * method: a field it does not have is emptied, so the name, token or bank code of whoever was in the form before is
 * never shown above, or put into, somebody else's code. The amount and the note belong to one bill to one receiver:
 * they stay when the form named nobody yet, or this same receiver. `empty` is the unfilled form (emptyValues()[format]).
 * @param {Record<string, string>} current
 * @param {{ format: string, values?: Record<string, string> }} m
 * @param {Record<string, string>} [empty]
 * @returns {Record<string, string>}
 */
export function applyMethod(current, m, empty = {}) {
  const keys = METHOD_KEYS[m.format] ?? [];
  const who = keys.filter((k) => k !== 'currency');
  const keepBill = who.every((k) => same(current[k], '')) || who.every((k) => same(current[k], m.values?.[k]));
  /** @type {Record<string, string>} */
  const next = {};
  for (const k of Object.keys(current)) next[k] = !keys.includes(k) && keepBill ? current[k] : (empty[k] ?? '');
  for (const k of keys) if (m.values?.[k] !== undefined) next[k] = m.values[k];
  return next;
}

/* Earlier versions left such fields in the form when another saved method was picked, and saving again stored the mix:
   an address with somebody else's name. The fields a method can lack are the ones it could happen to. */
const OPTIONAL_KEYS = { solana: ['label', 'splToken'], epc: ['bic'] };

/**
 * Saved methods whose name, token or bank code may belong to somebody else: id -> that value, as it can be shown. PayHop cannot know, so it asks
 * the person to look: the same name on two wallet addresses, or an account saved twice, once with a value that another
 * account has as well and once without it.
 * @returns {Map<number, string>}
 */
export function doubtfulMethods(methods) {
  const out = new Map();
  for (const m of methods) for (const k of OPTIONAL_KEYS[m.format] ?? []) {
    const v = m.values?.[k];
    if (!v) continue;
    const id = ID_KEY[m.format];
    const others = methods.filter((o) => o !== m && o.format === m.format);
    const elsewhere = others.some((o) => !same(o.values?.[id], m.values[id]) && same(o.values?.[k], v));
    const without = others.some((o) => same(o.values?.[id], m.values[id]) && !same(o.values?.[k], v));
    if (elsewhere && (without || k === 'label')) out.set(m.id, k === 'splToken' ? maskId(v) : v);
  }
  return out;
}

/** Who a bill in the history really pays, when its receiver is only a label somebody typed (Solana): the masked address. */
export function billAddress(b) {
  const m = b.format === 'solana' ? /^solana:([1-9A-HJ-NP-Za-km-z]+)/.exec(b.payload ?? '') : null;
  return m ? maskId(m[1]) : '';
}

/** The request body for "save this bill to my history", from what the generator shows. */
export function billBody(format, display, payload, consent) {
  if (display?.receiverName === SAMPLE_NAME) throw new Error('sample'); // sample data never reaches the history
  return {
    format,
    receiver: String(display?.receiverName ?? ''),
    amount: String(display?.amount ?? ''),
    currency: String(display?.currency ?? ''),
    payload: String(payload ?? ''),
    note: '',
    consent: consent === true
  };
}

/** Server error code (or a failed request) -> i18n key. */
export function errorKey(code) {
  switch (code) {
    case 'signin': return 'saved.err_signin';
    case 'storage_off': return 'saved.err_off';
    case 'limit_methods': return 'saved.err_limit';
    case 'consent_required': return 'saved.err_consent';
    case 'rate_limited': return 'saved.err_rate';
    default: return 'saved.err_other';
  }
}

/**
 * Why a Save button is greyed out, as a message key ('' when it can be pressed): there is no room for another one,
 * the code is not ready yet, or the box that says yes to storing it is not ticked. Shown under the button, so a grey
 * button always says why.
 */
export function saveBlockedKey({ ready, consent, full = false }) {
  if (full) return 'saved.err_limit';
  if (!ready) return 'gen.why_fix';
  if (!consent) return 'gen.why_consent';
  return '';
}
