/* The form for each payment format: which fields, their labels (i18n keys), placeholders and
   widths. The payloads themselves are built by lib/pay (pure, no DOM). */

export interface Field {
  key: string;
  label: string; // i18n key
  hint?: string; // i18n key
  ph?: string;
  select?: string[];
  size?: 'narrow' | 'short' | '';
  num?: boolean;
  req?: boolean; // required: marked with * in the form
  scan?: boolean; // can be read from a picture of a QR code ("Read from a picture")
}

export interface FormatDef {
  id: string;
  label: string;
  labelKey?: string; // i18n key of a plain name for the button, when the brand name says little ("EPC SEPA")
  group: 'links' | 'bank';
  fields: Field[];
}

const CUR = ['USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD'];

/** The format and currency a new visitor starts with: QRIS and rupiah for Indonesian, PayPal.me and US dollars otherwise. */
export function defaultFormat(locale: string): string {
  return /^id\b/i.test(locale) ? 'qris' : 'paypal';
}
export function defaultCurrency(locale: string): string {
  return /^id\b/i.test(locale) ? 'IDR' : 'USD';
}

export const FORMAT_DEFS: FormatDef[] = [
  { id: 'paypal', label: 'PayPal.me', group: 'links', fields: [
    { key: 'user', label: 'f.paypal_user', hint: 'f.paypal_user_hint', ph: 'yourname', size: 'narrow', req: true },
    { key: 'currency', label: 'f.currency', select: CUR, size: 'short' },
    { key: 'amount', label: 'f.amount', ph: '12.50', size: 'short', num: true }
  ] },
  { id: 'cashapp', label: 'Cash App', group: 'links', fields: [
    { key: 'cashtag', label: 'f.cashtag', ph: '$yourname', size: 'narrow', req: true },
    { key: 'amount', label: 'f.amount_usd', ph: '12.50', size: 'short', num: true }
  ] },
  { id: 'venmo', label: 'Venmo', group: 'links', fields: [
    { key: 'user', label: 'f.venmo_user', ph: 'your-name', size: 'narrow', req: true },
    { key: 'amount', label: 'f.amount_usd', ph: '12.50', size: 'short', num: true },
    { key: 'note', label: 'f.note', ph: '', size: '' }
  ] },
  { id: 'solana', label: 'Solana Pay', group: 'links', fields: [
    { key: 'recipient', label: 'f.recipient', hint: 'f.recipient_hint', ph: '', size: '', req: true },
    { key: 'amount', label: 'f.amount', ph: '1.5', size: 'short', num: true },
    { key: 'splToken', label: 'f.spl', ph: '', size: '' },
    { key: 'label', label: 'f.label', ph: '', size: 'narrow' },
    { key: 'message', label: 'f.message', ph: '', size: '' }
  ] },
  { id: 'upi', label: 'UPI', group: 'links', fields: [
    { key: 'vpa', label: 'f.vpa', ph: 'name@bank', size: 'narrow', req: true },
    { key: 'name', label: 'f.name', hint: 'f.name_hint', ph: '', size: 'narrow', req: true },
    { key: 'amount', label: 'f.amount_inr', ph: '250', size: 'short', num: true },
    { key: 'note', label: 'f.note', ph: '', size: '' }
  ] },
  { id: 'epc', label: 'EPC SEPA', labelKey: 'fmt.epc', group: 'bank', fields: [
    { key: 'name', label: 'f.name', hint: 'f.name_hint', ph: '', size: '', req: true },
    { key: 'iban', label: 'f.iban', ph: 'DE89 3704 0044 0532 0130 00', size: '', req: true },
    { key: 'bic', label: 'f.bic', ph: '', size: 'short' },
    { key: 'amount', label: 'f.amount_eur', ph: '12.34', size: 'short', num: true },
    { key: 'reference', label: 'f.reference', ph: '', size: '' }
  ] },
  { id: 'promptpay', label: 'PromptPay', group: 'bank', fields: [
    { key: 'name', label: 'f.name', hint: 'f.name_hint', ph: '', size: '', req: true },
    { key: 'phone', label: 'f.phone_th', hint: 'f.phone_th_hint', ph: '081 234 5678', size: 'narrow', req: true },
    { key: 'amount', label: 'f.amount_thb', ph: '250', size: 'short', num: true }
  ] },
  { id: 'vietqr', label: 'VietQR', group: 'bank', fields: [
    { key: 'name', label: 'f.name', hint: 'f.name_hint', ph: '', size: '', req: true },
    { key: 'bin', label: 'f.bin', hint: 'f.bin_hint', ph: '970436', size: 'short', req: true },
    { key: 'account', label: 'f.account', ph: '', size: 'narrow', req: true },
    { key: 'amount', label: 'f.amount_vnd', ph: '50000', size: 'short', num: true }
  ] },
  { id: 'qris', label: 'QRIS', group: 'bank', fields: [
    { key: 'qris', label: 'f.qris', hint: 'f.qris_hint', ph: '000201010211…', size: '', req: true, scan: true },
    { key: 'amount', label: 'f.amount_idr', ph: '25000', size: 'short', num: true }
  ] }
];

export const FORMAT_BY_ID = Object.fromEntries(FORMAT_DEFS.map((f) => [f.id, f]));

export function emptyValues(): Record<string, Record<string, string>> {
  const v: Record<string, Record<string, string>> = {};
  for (const f of FORMAT_DEFS) {
    v[f.id] = {};
    for (const fd of f.fields) v[f.id][fd.key] = fd.select ? fd.select[0] : '';
  }
  return v;
}

/** The message for an error code from lib/pay, in the current language. */
export function errKey(code: string, known: (k: string) => boolean): string {
  return known('err.' + code) ? 'err.' + code : 'err.other';
}

/** A warning of lib/pay in the reader's language. One about a field ("hidden_characters_removed:name") names it as the form does. */
export function warnText(w: string, format: string, t: (k: string, v?: Record<string, string>) => string): string {
  const [k, key] = w.split(':');
  if (k !== 'hidden_characters_removed') return t('warn.' + k);
  const label = FORMAT_BY_ID[format]?.fields.find((f) => f.key === key)?.label ?? 'f.name'; // the merchant name inside a QRIS has no field
  return t('warn.hidden', { field: t(label).replace(/\s*[(（].*[)）]$/, '') }); // without "(optional)"
}

/** True while no field the person types into has a value yet: the form has not been started. */
export function isPristine(def: FormatDef, values: Record<string, string>): boolean {
  return def.fields.every((f) => f.select || !String(values?.[f.key] ?? '').trim());
}

/**
 * Whether the error of lib/pay belongs under this field right now. An untouched, empty form shows no error at all
 * (the code panel then says "fill in the fields"); once anything has been typed, the field the error names is
 * highlighted at once, so "fix the highlighted field" always has a highlighted field.
 */
export function showFieldError(key: string, errField: string | null, pristine: boolean): boolean {
  return !pristine && errField === key;
}
