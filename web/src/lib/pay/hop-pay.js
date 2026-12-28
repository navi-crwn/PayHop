/*
 * hop-pay: payment QR payloads, pure functions, no DOM.
 *
 *   HopPay.build(format, params) -> { payload, display, warnings, confidence }
 *   HopPay.splitBill(spec)       -> per-person amounts in minor units, exact sum
 *   HopPay.crc16(text)           -> CRC-16/CCITT-FALSE (anchor: crc16("123456789") === 0x29B1)
 *
 * Formats here: paypal, cashapp, venmo, solana, upi, epc, the EMVCo pair promptpay and vietqr (tag layout from
 * secondary sources, built from typed identifiers only), and qris, which never invents a merchant: it takes the
 * merchant's own static QRIS and only sets the amount (see FORMATS.qris). No other EMVCo scheme (Pix, ...) yet.
 * Every format is untested in a real wallet: `display.tested` is always false.
 */

class HopPayError extends Error {
  constructor(code, message, field) {
    super(message || code);
    this.name = 'HopPayError';
    this.code = code;
    this.field = field || null;
  }
}
const fail = (code, field, message) => { throw new HopPayError(code, message || code, field); };

// ---------------------------------------------------------------- CRC-16/CCITT-FALSE
function crc16(input) {
  const bytes = typeof input === 'string' ? utf8(input) : input;
  let crc = 0xffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let b = 0; b < 8; b++) crc = (crc & 0x8000) ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc;
}
function utf8(s) { return Array.from(new TextEncoder().encode(s)); }
const byteLength = (s) => new TextEncoder().encode(s).length;

// ---------------------------------------------------------------- text hygiene
// What never belongs in a payee name: control (Cc) and format (Cf: zero-width, bidi marks and overrides, soft hyphen,
// tag characters, ...) characters, the Hangul fillers (U+115F, U+1160, U+3164, U+FFA0), the combining grapheme joiner
// and the variation selectors. ZWNJ and ZWJ are kept only BETWEEN letters (they are part of Persian, Devanagari and
// other scripts) and removed at the start, at the end and next to each other.
const HIDDEN = /(?![‌‍])[\p{Cc}\p{Cf}]|[͏ᅟᅠㅤﾠ︀-️\u{E0100}-\u{E01EF}]|(?<![\p{L}\p{M}])[‌‍]|[‌‍](?![\p{L}\p{M}])/gu;
const HIDDEN_TEST = new RegExp(HIDDEN.source, 'u');
function cleanText(value, field, warnings, max) {
  let s = String(value == null ? '' : value).normalize('NFC');
  if (HIDDEN_TEST.test(s)) warnings.push('hidden_characters_removed:' + field);
  s = s.replace(HIDDEN, ' ').replace(/\s+/g, ' ').trim();
  if (max && [...s].length > max) fail('too_long', field, field + ' is longer than ' + max + ' characters');
  return s;
}
function mixedScripts(s) {
  let n = 0;
  if (/\p{Script=Latin}/u.test(s)) n++;
  if (/\p{Script=Cyrillic}/u.test(s)) n++;
  if (/\p{Script=Greek}/u.test(s)) n++;
  return n > 1;
}
function needName(name, field) { if (!name) fail('receiver_name_required', field || 'name'); return name; }

// ---------------------------------------------------------------- amounts (integer minor units)
// Exponent by ISO 4217 (0 and 3 digits listed; everything else 2). IDR: ISO says 2, payments use whole rupiah.
const EXP0 = new Set(['JPY', 'KRW', 'VND', 'CLP', 'ISK', 'UGX', 'XAF', 'XOF', 'XPF', 'PYG', 'RWF', 'KMF', 'DJF', 'GNF', 'VUV', 'IDR']);
const EXP3 = new Set(['BHD', 'KWD', 'OMR', 'JOD', 'TND', 'IQD', 'LYD']);
const exponent = (cur) => EXP0.has(cur) ? 0 : EXP3.has(cur) ? 3 : 2;
const MAX_DIGITS = 13;
/** "1.000", "50,000": one separator that may just as well split thousands. Never when the integer part starts with 0. */
const looksGrouped = (int, frac) => frac.length === 3 && int.length <= 3 && !int.startsWith('0');

function parseCurrency(cur, field) {
  const c = String(cur || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(c)) fail('bad_currency', field || 'currency');
  return c;
}

/**
 * One amount parser for the whole app (the generator and the split-bill screen).
 * Accepted: digits with, for currencies that have minor units, ONE decimal separator ("12.5", "12,5").
 * A thousands separator is never guessed at: "50.000", "50,000" and "1,000.50" are refused with
 * `amount_separator`; a currency without minor units (IDR, JPY, ...) refuses any decimal part
 * (`amount_no_decimals`). More decimals than the currency has are rounded half up and reported in `warnings`
 * (`amount_rounded`); a three-digit tail after a short integer ("1.005") is the thousands look-alike and is refused.
 * "0.125" is no look-alike (no thousands group starts with 0), so it is rounded like "12.3456"; an amount that rounds
 * to nothing ("0.004") is `amount_too_small`, not "must be more than zero".
 * Returns BigInt minor units, or null for an empty field.
 */
function parseAmount(raw, cur, warnings) {
  if (raw === '' || raw == null) return null;
  const s = String(raw).trim();
  if (/[eE]/.test(s) || !/^[\d.,]+$/.test(s)) fail('amount_format', 'amount');
  const exp = exponent(cur);
  const seps = (s.match(/[.,]/g) || []).length;
  if (seps > 1) fail('amount_separator', 'amount'); // "1,000.50", "1.000.000"
  if (seps === 1) {
    const [a, b] = s.split(/[.,]/);
    if (a === '' || b === '') fail('amount_format', 'amount'); // ".5", "5."
    if (exp === 0) fail(looksGrouped(a, b) ? 'amount_separator' : 'amount_no_decimals', 'amount'); // "50.000", "50,5"
    if (exp < 3 && looksGrouped(a, b)) fail('amount_separator', 'amount'); // "1.000", "1,005"
  }
  const [int, frac = ''] = s.split(/[.,]/);
  let minor;
  if (frac.length > exp) {
    // Round half up to the smallest unit and say so.
    const keep = frac.slice(0, exp), rest = frac.slice(exp);
    minor = BigInt(int + keep.padEnd(exp, '0'));
    if (rest.charCodeAt(0) >= 53) minor += 1n;
    warnings.push('amount_rounded');
  } else {
    minor = BigInt(int + frac.padEnd(exp, '0'));
  }
  if (minor <= 0n) fail(/[1-9]/.test(s) ? 'amount_too_small' : 'amount_not_positive', 'amount');
  if (minor.toString().length > MAX_DIGITS) fail('amount_too_large', 'amount');
  return minor;
}
function formatMinor(minor, cur) {
  const exp = exponent(cur), s = BigInt(minor).toString().padStart(exp + 1, '0');
  return exp ? s.slice(0, -exp) + '.' + s.slice(-exp) : s;
}
const mask = (id) => id.length <= 8 ? id : id.slice(0, 4) + '…' + id.slice(-4);
const enc = encodeURIComponent;

function display(scheme, o) {
  return Object.assign({ scheme, receiverName: '', receiverNameKind: 'handle', receiverId: '', amount: null, currency: '', token: '', country: '', tested: false }, o);
}

// ---------------------------------------------------------------- format builders
/** A name typed as such or pasted as the link of its page: without what comes before the name, a question mark or a slash after it. */
const fromLink = (v, before) => String(v || '').trim().replace(before, '').replace(/[?#].*$/, '').replace(/\/+$/, '');
// Currencies PayPal.me accepts in a link (recalled from PayPal's list, see docs/WALLET-MATRIX.md: unverified).
const PAYPAL_CUR = ['AUD', 'BRL', 'CAD', 'CHF', 'CNY', 'CZK', 'DKK', 'EUR', 'GBP', 'HKD', 'HUF', 'ILS', 'JPY', 'MXN', 'MYR', 'NOK', 'NZD', 'PHP', 'PLN', 'SEK', 'SGD', 'THB', 'TWD', 'USD'];
const FORMATS = {};

FORMATS.paypal = {
  group: 1, confidence: 'high', country: '', currencies: PAYPAL_CUR,
  build(p, w) {
    const user = fromLink(p.user, /^.*paypal\.(me|com\/paypalme)\//i).replace(/^@/, '');
    if (!/^[A-Za-z0-9]{1,20}$/.test(user)) fail('bad_handle', 'user', 'PayPal.me names are 1-20 letters or digits');
    const cur = p.currency ? parseCurrency(p.currency) : '';
    if (cur && !PAYPAL_CUR.includes(cur)) fail('currency_unsupported', 'currency');
    const minor = parseAmount(p.amount, cur || 'USD', w);
    if (minor && !cur) fail('currency_required', 'currency');
    const amount = minor ? formatMinor(minor, cur) : null;
    return {
      payload: 'https://paypal.me/' + user + (amount ? '/' + amount + cur : ''),
      display: display('PayPal.me', { receiverName: user, receiverId: 'paypal.me/' + user, amount, currency: cur }),
    };
  },
};

FORMATS.cashapp = {
  group: 1, confidence: 'medium', country: 'US', currencies: ['USD'],
  build(p, w) {
    const tag = fromLink(p.cashtag, /^.*cash\.app\//i).replace(/^\$/, '');
    if (!/^[A-Za-z0-9_]{1,20}$/.test(tag) || !/[A-Za-z]/.test(tag)) fail('bad_handle', 'cashtag');
    const minor = parseAmount(p.amount, 'USD', w);
    const amount = minor ? formatMinor(minor, 'USD') : null;
    return {
      payload: 'https://cash.app/$' + tag + (amount ? '/' + amount : ''),
      display: display('Cash App', { receiverName: '$' + tag, receiverId: '$' + tag, amount, currency: 'USD', country: 'US' }),
    };
  },
};

FORMATS.venmo = {
  group: 1, confidence: 'medium-low', country: 'US', currencies: ['USD'],
  build(p, w) {
    const user = fromLink(p.user, /^.*venmo\.com\/(u\/)?/i).replace(/^@/, '');
    if (!/^[A-Za-z0-9_-]{5,30}$/.test(user)) fail('bad_handle', 'user');
    const note = cleanText(p.note, 'note', w, 200);
    const minor = parseAmount(p.amount, 'USD', w);
    const amount = minor ? formatMinor(minor, 'USD') : null;
    const q = ['txn=pay'];
    if (amount) q.push('amount=' + amount);
    if (note) q.push('note=' + enc(note));
    const payload = p.scheme === 'app'
      ? 'venmo://paycharge?txn=pay&recipients=' + enc(user) + (amount ? '&amount=' + amount : '') + (note ? '&note=' + enc(note) : '')
      : 'https://venmo.com/' + enc(user) + '?' + q.join('&');
    return { payload, display: display('Venmo', { receiverName: '@' + user, receiverId: '@' + user, amount, currency: 'USD', country: 'US' }) };
  },
};

const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function base58Length(s) {
  if (!s || [...s].some((ch) => !B58.includes(ch))) return -1;
  let n = 0n;
  for (const ch of s) n = n * 58n + BigInt(B58.indexOf(ch));
  let len = 0;
  while (n > 0n) { len++; n >>= 8n; }
  let zeros = 0;
  for (const ch of s) { if (ch === '1') zeros++; else break; }
  return len + zeros;
}

/**
 * Solana Pay: a plain decimal in whole units, sent as typed (no minor units, no rounding), with at most 9 decimals.
 * A decimal comma is read like everywhere else in the app. Every refusal has its own code, so the form can say why.
 */
const SOL_DECIMALS = 9, U64 = 2n ** 64n - 1n; // the chain counts in a 64-bit number of smallest units
function solAmount(raw, token) {
  if (raw === '' || raw == null) return null;
  const s = String(raw).trim();
  if (!/^[\d.,]+$/.test(s)) fail('amount_format', 'amount'); // also "1e3"
  if ((s.match(/[.,]/g) || []).length > 1) fail('amount_separator', 'amount'); // "1,000.50"
  const m = /^(\d+)(?:([.,])(\d+))?$/.exec(s);
  if (!m) fail('amount_format', 'amount'); // ".5", "5."
  const [, a, sep, frac = ''] = m;
  if (sep === ',' && looksGrouped(a, frac)) fail('amount_separator', 'amount'); // "1,500": 1500 or 1.5?
  if (!/[1-9]/.test(s)) fail('amount_not_positive', 'amount');
  if (frac.length > SOL_DECIMALS) fail('sol_decimals', 'amount', 'at most 9 decimals');
  const int = a.replace(/^0+(?=\d)/, '');
  // SOL has 9 decimals. A token may have none, so only its whole units are known to be too many.
  if (int.length > 20 || (token ? BigInt(int) : BigInt(int + frac.padEnd(SOL_DECIMALS, '0'))) > U64) fail('amount_too_large', 'amount');
  return int + (frac ? '.' + frac : '');
}

FORMATS.solana = {
  group: 1, confidence: 'medium', country: '', currencies: ['SOL'],
  build(p, w) {
    const recipient = String(p.recipient || '').trim();
    if (base58Length(recipient) !== 32) fail('bad_address', 'recipient', 'a Solana address is 32 bytes in base58');
    const mint = String(p.splToken || '').trim();
    if (mint && base58Length(mint) !== 32) fail('bad_address', 'splToken');
    const amount = solAmount(p.amount, !!mint);
    const label = cleanText(p.label, 'label', w, 80), message = cleanText(p.message, 'message', w, 140), memo = cleanText(p.memo, 'memo', w, 80);
    const q = [];
    if (amount) q.push('amount=' + amount);
    if (mint) q.push('spl-token=' + mint);
    if (label) q.push('label=' + enc(label));
    if (message) q.push('message=' + enc(message));
    if (memo) q.push('memo=' + enc(memo));
    if (!label) w.push('no_label');
    if (mint && amount) w.push('spl_decimals_unchecked');
    return {
      payload: 'solana:' + recipient + (q.length ? '?' + q.join('&') : ''),
      display: display('Solana Pay', { receiverName: label || mask(recipient), receiverNameKind: label ? 'label' : 'address', receiverId: mask(recipient), amount, currency: mint ? 'SPL' : 'SOL', token: mint ? mask(mint) : '' }),
    };
  },
};

FORMATS.upi = {
  group: 1, confidence: 'medium', country: 'IN', currencies: ['INR'],
  build(p, w) {
    const vpa = String(p.vpa || '').trim();
    // name@bank, also with digits in the bank's part, and the long form for an account number (…@HDFC0000001.ifsc.npci).
    // Another part with a dot is an e-mail address, not a UPI ID.
    if (!/^[A-Za-z0-9._-]{2,256}@([A-Za-z][A-Za-z0-9]{1,63}|[A-Za-z0-9]+(\.[A-Za-z0-9]+)?\.npci)$/i.test(vpa)) fail('bad_handle', 'vpa', 'a UPI ID looks like name@bank');
    const name = needName(cleanText(p.name, 'name', w, 99), 'name');
    const note = cleanText(p.note, 'note', w, 80);
    const minor = parseAmount(p.amount, 'INR', w);
    const amount = minor ? formatMinor(minor, 'INR') : null;
    const q = ['pa=' + vpa, 'pn=' + enc(name)]; // literal @, as in NPCI's examples (unverified, see WALLET-MATRIX)
    if (amount) q.push('am=' + amount);
    q.push('cu=INR');
    if (note) q.push('tn=' + enc(note));
    if (mixedScripts(name)) w.push('mixed_scripts');
    return {
      payload: 'upi://pay?' + q.join('&'),
      display: display('UPI', { receiverName: name, receiverNameKind: 'legal', receiverId: vpa, amount, currency: 'INR', country: 'IN' }),
    };
  },
};

// IBAN length by country: the countries and territories of the SEPA schemes (EPC409-09).
const IBAN_LEN = { AD: 24, AL: 28, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20, ES: 24, FI: 18, FR: 27, GB: 22, GI: 23, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27, LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MD: 24, ME: 22, MK: 19, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25, RO: 24, RS: 22, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22 };
// Those outside the European Economic Area: for a transfer to them a bank may ask for the BIC as well (EPC069-12).
const NON_EEA = new Set(['AD', 'AL', 'CH', 'GB', 'GI', 'MC', 'MD', 'ME', 'MK', 'RS', 'SM', 'VA']);

function ibanValid(raw) {
  const iban = String(raw || '').replace(/\s+/g, '').toUpperCase();
  return IBAN_LEN[iban.slice(0, 2)] === iban.length && ibanChecksum(iban);
}
function ibanChecksum(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  const moved = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of moved) {
    const v = ch >= 'A' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

// The SEPA character set is Latin letters, digits and a few signs; accents are allowed by UTF-8 (charset 1) but banks may reject them.
FORMATS.epc = {
  group: 2, confidence: 'medium', country: 'EU', currencies: ['EUR'],
  build(p, w) {
    const name = needName(cleanText(p.name, 'name', w, 70), 'name');
    const iban = String(p.iban || '').replace(/\s+/g, '').toUpperCase();
    if (!ibanValid(iban)) {
      if (!IBAN_LEN[iban.slice(0, 2)] && ibanChecksum(iban)) fail('iban_not_sepa', 'iban', 'a complete IBAN of a country outside SEPA');
      fail('bad_iban', 'iban', 'IBAN checksum or length is wrong');
    }
    const bic = String(p.bic || '').replace(/\s+/g, '').toUpperCase();
    if (bic && !/^[A-Z]{4}[A-Z]{2}[A-Z0-9]{2}([A-Z0-9]{3})?$/.test(bic)) fail('bad_bic', 'bic');
    const minor = parseAmount(p.amount, 'EUR', w);
    if (minor && minor > 99999999999n) fail('amount_too_large', 'amount');
    const amount = minor ? formatMinor(minor, 'EUR') : null;
    const ref = cleanText(p.reference, 'reference', w, 140);
    const info = cleanText(p.info, 'info', w, 70);
    const purpose = String(p.purpose || '').trim().toUpperCase();
    if (purpose && !/^[A-Z]{4}$/.test(purpose)) fail('bad_purpose', 'purpose');
    // BCD / version / charset (1 = UTF-8) / SCT / BIC / name / IBAN / amount / purpose / structured ref / free-text ref / info
    const lines = ['BCD', '002', '1', 'SCT', bic, name, iban, amount ? 'EUR' + amount : '', purpose, '', ref, info];
    while (lines.length > 7 && lines[lines.length - 1] === '') lines.pop();
    const payload = lines.join('\n');
    if (byteLength(payload) > 331) fail('too_long', 'payload', 'an EPC QR holds at most 331 bytes');
    if (!/^[\x20-\x7e]*$/.test(name + ref + info)) w.push('non_sepa_characters');
    if (!bic && NON_EEA.has(iban.slice(0, 2))) w.push('bic_needed');
    return {
      payload,
      display: display('EPC SEPA', { receiverName: name, receiverNameKind: 'legal', receiverId: mask(iban), amount, currency: 'EUR', country: iban.slice(0, 2) }),
    };
  },
};

// ---------------------------------------------------------------- EMVCo merchant-presented QR (small, no scanner, no viewer)
// A payload is a string of TLV fields: 2-digit tag, 2-digit decimal length, value. The last field is tag 63,
// the CRC-16/CCITT-FALSE of everything before its value, as four uppercase hex digits. The tag layout used by
// PromptPay and VietQR below comes from secondary sources (open-source libraries); see docs/WALLET-MATRIX.md.
function tlv(tag, value) {
  const v = String(value);
  if (!/^\d{2}$/.test(tag)) throw new Error('tlv: bad tag');
  if (v.length > 99) fail('too_long', 'name', 'a TLV value is at most 99 characters');
  return tag + String(v.length).padStart(2, '0') + v;
}
/** Close a list of fields (strings made by tlv) with the CRC field. */
function emvFinish(fields) {
  const body = fields.join('') + '6304';
  return body + crc16(body).toString(16).toUpperCase().padStart(4, '0');
}
/** Split a TLV string into [{ tag, value }]. Throws on a bad length, a short value or trailing bytes. */
function parseTlv(text) {
  const out = [];
  let i = 0;
  while (i < text.length) {
    const tag = text.slice(i, i + 2), len = text.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(tag) || !/^\d{2}$/.test(len)) throw new Error('tlv: bad header at ' + i);
    const n = Number(len), value = text.slice(i + 4, i + 4 + n);
    if (value.length !== n) throw new Error('tlv: value of tag ' + tag + ' is shorter than its length');
    out.push({ tag, value });
    i += 4 + n;
  }
  return out;
}
/** True when the payload ends in a tag 63 whose CRC matches everything before it. */
function checkCrc(payload) {
  const m = /^([\s\S]*6304)([0-9A-Fa-f]{4})$/.exec(String(payload));
  return !!m && crc16(m[1]).toString(16).toUpperCase().padStart(4, '0') === m[2].toUpperCase();
}
/** A payload as { tag: value }, with the two account templates (26-51) opened one level. Throws if the CRC is wrong. */
function parseEmv(payload) {
  if (!checkCrc(payload)) throw new Error('emv: CRC mismatch');
  const root = {};
  for (const { tag, value } of parseTlv(payload)) {
    const n = Number(tag);
    root[tag] = n >= 26 && n <= 51 ? Object.fromEntries(parseTlv(value).map((f) => [f.tag, f.value])) : value;
  }
  return root;
}

// ASCII only, no diacritics (Vietnamese đ included): the merchant-name field of an EMVCo code is plain ASCII.
function asciiName(s) {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\u0111/g, 'd').replace(/\u0110/g, 'D').replace(/[^\x20-\x7e]/g, '').replace(/\s+/g, ' ').trim();
}
const emvAmount = (minor, cur) => formatMinor(minor, cur);

// PromptPay (Thailand), mobile number. Tags from thai-qr-payment.js.org/reference/spec (secondary source).
FORMATS.promptpay = {
  group: 2, confidence: 'medium-low', country: 'TH', currencies: ['THB'],
  build(p, w) {
    const name = needName(cleanText(p.name, 'name', w, 99), 'name');
    let digits = String(p.phone || '').replace(/[\s().-]/g, '');
    if (digits.startsWith('+66')) digits = digits.slice(3);
    else if (digits.startsWith('0066')) digits = digits.slice(4);
    else if (digits.startsWith('66') && digits.length === 11) digits = digits.slice(2);
    else if (digits.startsWith('0')) digits = digits.slice(1);
    if (!/^[689]\d{8}$/.test(digits)) fail('bad_handle', 'phone', 'a Thai mobile number has 10 digits, 06, 08 or 09 first');
    const minor = parseAmount(p.amount, 'THB', w);
    const amount = minor ? emvAmount(minor, 'THB') : null;
    const fields = [tlv('00', '01'), tlv('01', amount ? '12' : '11'),
      tlv('29', tlv('00', 'A000000677010111') + tlv('01', '0066' + digits)), tlv('53', '764')];
    if (amount) fields.push(tlv('54', amount));
    fields.push(tlv('58', 'TH'));
    w.push('name_not_in_code'); // the code holds only the number: the wallet shows the name the bank has on file
    if (mixedScripts(name)) w.push('mixed_scripts');
    return {
      payload: emvFinish(fields),
      display: display('PromptPay', { receiverName: name, receiverNameKind: 'legal', receiverId: '0' + digits.slice(0, 2) + '…' + digits.slice(-3), amount, currency: 'THB', country: 'TH' }),
    };
  },
};

// VietQR (Vietnam), to a bank account (service QRIBFTTA). Tags from open-source libraries (secondary source).
FORMATS.vietqr = {
  group: 2, confidence: 'medium-low', country: 'VN', currencies: ['VND'],
  build(p, w) {
    const name = needName(cleanText(p.name, 'name', w, 99), 'name');
    const bin = String(p.bin || '').trim();
    if (!/^\d{6}$/.test(bin)) fail('bad_bin', 'bin', 'a bank BIN has 6 digits');
    const account = String(p.account || '').replace(/[\s-]/g, '');
    // virtual accounts, which shops get from their bank, have letters too; letters alone are a name in the wrong field
    if (!/^(?=.*\d)[A-Za-z0-9]{1,19}$/.test(account)) fail('bad_account', 'account', 'an account number is 1 to 19 digits, or letters and digits');
    const plain = asciiName(name), ascii = plain.slice(0, 25).trim(); // field 59 holds 25 characters
    if (!ascii) fail('bad_name', 'name');
    if (plain !== name) w.push('name_ascii');
    if (ascii !== plain) w.push('name_cut');
    const minor = parseAmount(p.amount, 'VND', w);
    const amount = minor ? emvAmount(minor, 'VND') : null;
    const fields = [tlv('00', '01'), tlv('01', amount ? '12' : '11'),
      tlv('38', tlv('00', 'A000000727') + tlv('01', tlv('00', bin) + tlv('01', account)) + tlv('02', 'QRIBFTTA')), tlv('53', '704')];
    if (amount) fields.push(tlv('54', amount));
    fields.push(tlv('58', 'VN'), tlv('59', ascii));
    if (mixedScripts(name)) w.push('mixed_scripts');
    return {
      payload: emvFinish(fields),
      display: display('VietQR', { receiverName: name, receiverNameKind: 'legal', receiverId: bin + ' ' + mask(account), amount, currency: 'VND', country: 'VN' }),
    };
  },
};

// QRIS (Indonesia), merchant-presented, EMVCo TLV. A QRIS cannot be made from typed details: its merchant IDs (the
// NMID in tag 51 and the acquirer's template in 26-45) are issued by the merchant's bank or wallet. So PayHop takes the
// merchant's own STATIC code (the text inside the printed QRIS) and only adds an amount, the way the "QRIS with amount"
// of Indonesian cashier apps does: tag 01 becomes 12 (dynamic), tag 54 holds the amount in whole rupiah, placed in tag
// order, and tag 63 is computed again. Everything else is copied unchanged. With no amount the code is returned as it
// was. Checked before use: the CRC (so a mistyped code is refused), version 01, country ID, currency 360, a tag 51
// template with the national identifier ID.CO.QRIS.WWW, and a merchant name (59).
const QRIS_GUI = 'ID.CO.QRIS.WWW';
FORMATS.qris = {
  group: 2, confidence: 'medium', country: 'ID', currencies: ['IDR'],
  build(p, w) {
    const raw = String(p.qris || '').replace(/[\r\n\t]+/g, '').trim(); // line breaks from copying; spaces are part of names
    if (!raw) fail('qris_required', 'qris');
    if (!checkCrc(raw)) fail('qris_bad', 'qris', 'not a complete QRIS code (the checksum does not match)');
    let list;
    try { list = parseTlv(raw); } catch { fail('qris_bad', 'qris'); }
    const get = (tag) => list.find((f) => f.tag === tag)?.value;
    let t51 = null;
    try { t51 = get('51') != null ? Object.fromEntries(parseTlv(get('51')).map((f) => [f.tag, f.value])) : null; } catch { t51 = null; }
    if (get('00') !== '01' || get('58') !== 'ID' || get('53') !== '360' || !t51 || t51['00'] !== QRIS_GUI) fail('qris_not_qris', 'qris');
    const merchant = cleanText(get('59'), 'name', w, 99);
    if (!merchant) fail('qris_not_qris', 'qris');
    const minor = parseAmount(p.amount, 'IDR', w);
    const had = get('54');
    let fields = list.filter((f) => f.tag !== '63');
    let amount = had ?? null;
    if (minor) {
      amount = formatMinor(minor, 'IDR');
      if (had != null) w.push('qris_amount_replaced');
      fields = fields.filter((f) => f.tag !== '54').map((f) => (f.tag === '01' ? { tag: '01', value: '12' } : f));
      const at = fields.findIndex((f) => Number(f.tag) > 54);
      fields.splice(at < 0 ? fields.length : at, 0, { tag: '54', value: amount });
    }
    // a one-time code from a cashier app, with or without another amount: ask the merchant for the printed static one
    if (get('01') === '12') w.push('qris_dynamic');
    const nmid = String(t51['02'] || '');
    return {
      payload: emvFinish(fields.map((f) => tlv(f.tag, f.value))),
      display: display('QRIS', { receiverName: merchant, receiverNameKind: 'legal', receiverId: nmid ? mask(nmid) : '', amount, currency: 'IDR', country: 'ID' }),
    };
  },
};

/** Build a payload. Throws HopPayError. The result's display.receiverName is never empty. */
function build(format, params) {
  const f = FORMATS[format];
  if (!f) fail('unknown_format', 'format');
  const warnings = [];
  const out = f.build(params || {}, warnings);
  if (!out.display.receiverName) fail('receiver_name_required', 'name');
  if (HIDDEN_TEST.test(out.display.receiverName)) fail('hidden_characters', 'name');
  return { payload: out.payload, display: out.display, warnings, confidence: f.confidence, group: f.group };
}

// ---------------------------------------------------------------- split bill
/**
 * Largest-remainder allocation of an integer `total` over integer `weights`. The parts always sum to total.
 * Ties go to the lower index; with all weights zero the total is split equally.
 */
function allocate(total, weights) {
  const n = weights.length;
  if (!n) return [];
  const T = BigInt(total), sign = T < 0n ? -1n : 1n, A = T * sign;
  let W = 0n;
  for (const w of weights) W += BigInt(w);
  const ws = W === 0n ? weights.map(() => 1n) : weights.map((w) => BigInt(w));
  if (W === 0n) W = BigInt(n);
  const parts = ws.map((w) => (A * w) / W);
  let left = A - parts.reduce((a, b) => a + b, 0n);
  const order = ws.map((w, i) => ({ i, r: (A * w) % W })).sort((a, b) => (a.r === b.r ? a.i - b.i : a.r > b.r ? -1 : 1));
  for (let k = 0; left > 0n; k = (k + 1) % n, left--) parts[order[k].i] += 1n;
  return parts.map((p) => Number(p * sign));
}

/** basis points of an integer, rounded half up, exact for any size. */
const bps = (amount, bp) => Number((BigInt(amount) * BigInt(bp) * 2n + 10000n) / 20000n);

/**
 * spec = {
 *   currency: 'IDR',
 *   people: [{ id, name }],
 *   items: [{ name, price, shares?: [ids] }],           // price in minor units; no shares = everyone
 *   charges?: [{ label, percent? (basis points), fixed? (minor), kind?: 'charge'|'discount' }],
 *   payerId?: id, roundTo?: minor-unit step (needs payerId)
 * }
 * Charges apply to the item subtotal and are shared in proportion to what each person ordered.
 * Rounding: everyone except the payer is rounded UP to the step; the payer pays the exact rest, so the sum
 * of all amounts is always the bill total.
 */
function splitBill(spec) {
  const warnings = [];
  const people = spec.people || [];
  if (!people.length) fail('no_people', 'people');
  const ids = people.map((p) => p.id);
  if (new Set(ids).size !== ids.length) fail('duplicate_person', 'people');
  const idx = new Map(ids.map((id, i) => [id, i]));
  const sub = people.map(() => 0);

  (spec.items || []).forEach((it, k) => {
    if (!Number.isSafeInteger(it.price) || it.price < 0) fail('bad_price', 'items');
    const who = (it.shares && it.shares.length ? it.shares : ids).map((id) => {
      if (!idx.has(id)) fail('unknown_person', 'items');
      return idx.get(id);
    });
    const uniq = [...new Set(who)];
    // equal shares; the leftover units rotate with the item number so nobody always gets the extra unit
    const base = Math.floor(it.price / uniq.length), extra = it.price - base * uniq.length;
    uniq.forEach((pi, j) => { sub[pi] += base + (((j - k) % uniq.length + uniq.length) % uniq.length < extra ? 1 : 0); });
  });
  const subtotal = sub.reduce((a, b) => a + b, 0);

  const per = people.map((p, i) => ({ id: p.id, name: p.name, subtotal: sub[i], charges: 0, exact: sub[i], due: 0, roundingDelta: 0 }));
  const charges = [];
  for (const c of spec.charges || []) {
    let amount = c.percent != null ? bps(subtotal, c.percent) : c.fixed || 0;
    if (!Number.isSafeInteger(amount) || amount < 0) fail('bad_charge', 'charges');
    if (c.kind === 'discount') {
      if (amount > subtotal) fail('discount_too_large', 'charges');
      amount = -amount;
    }
    const shares = allocate(amount, sub);
    shares.forEach((s, i) => { per[i].charges += s; });
    charges.push({ label: c.label || '', amount });
  }
  per.forEach((p) => { p.exact = p.subtotal + p.charges; p.due = p.exact; });
  const total = per.reduce((a, p) => a + p.exact, 0);

  let payerId = spec.payerId == null ? null : spec.payerId;
  if (payerId != null && !idx.has(payerId)) fail('unknown_person', 'payerId');
  if (spec.roundTo && spec.roundTo > 1) {
    if (payerId == null) { warnings.push('rounding_needs_payer'); }
    else {
      const step = spec.roundTo;
      let others = 0;
      per.forEach((p) => { if (p.id !== payerId) { p.due = Math.ceil(p.exact / step) * step; others += p.due; } });
      const payer = per[idx.get(payerId)];
      payer.due = total - others;
      if (payer.due < 0) {
        warnings.push('rounding_exceeds_total');
        per.forEach((p) => { p.due = p.exact; });
      }
    }
  }
  per.forEach((p) => { p.roundingDelta = p.due - p.exact; });
  const dueSum = per.reduce((a, p) => a + p.due, 0);
  if (dueSum !== total) throw new HopPayError('internal_sum_mismatch', 'amounts do not add up to the total');
  return { currency: spec.currency || '', subtotal, charges, total, people: per, payerId, warnings };
}

export {
  HopPayError, build, splitBill, allocate, crc16, tlv, emvFinish, parseTlv, parseEmv, checkCrc, parseAmount, formatMinor, exponent, ibanValid, base58Length, cleanText, mixedScripts,
};
export const formats = Object.fromEntries(Object.entries(FORMATS).map(([k, v]) => [k, { group: v.group, confidence: v.confidence, country: v.country, currencies: v.currencies }]));
