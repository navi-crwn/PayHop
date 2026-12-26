/* What "share the split" sends: a plain text for a chat (WhatsApp, Telegram, SMS) with each person's share, and, for
   payment links, the link each person can tap. Bank QR formats (EPC, QRIS, PromptPay, VietQR) cannot travel as text,
   so the text points to the picture with all the codes. Plain functions, no DOM; tested in split-share.test.mjs. */

/** A payload a person can tap in a chat to pay: a web link or a UPI link. Bank QR strings are not links. */
export const isTappable = (payload) => /^(https:\/\/|upi:\/\/)/.test(String(payload ?? ''));

/**
 * The chat text. `rows` are the people who owe something: { name, amount (formatted), payload? }. `sample` marks the
 * example bill: no link is included and the text says it cannot be paid. `t` is the translator.
 */
export function splitSummary({ total, payer, rows, scheme, sample }, t) {
  const out = [t('split.sum_head', { total })];
  let needPicture = false;
  for (const r of rows) {
    out.push(t('split.sum_line', { name: r.name, amount: r.amount, payer }));
    if (!sample && r.payload && isTappable(r.payload)) out.push('  ' + r.payload);
    else if (r.payload) needPicture = true;
  }
  out.push(t('split.sum_paid', { payer }));
  if (sample) out.push(t('sample.badge'));
  else if (needPicture && scheme) out.push(t('split.sum_qr', { scheme }));
  return out.join('\n');
}
