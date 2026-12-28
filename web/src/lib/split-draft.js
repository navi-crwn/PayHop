/* Split a bill: keep the bill on this device across reloads, only when the person turned it on.
   Everything lives in this browser's localStorage and is never sent anywhere. The payment details
   (account numbers, wallet ids) are left out on purpose: a shared or borrowed device should not keep them.
   There are two places: one for a guest, and one for the person who was signed in, with a mark of whose it is. The
   account's bill is hidden while nobody is signed in, comes back for the same person, and goes at a sign-out or when
   somebody else signs in (settleAccount, dropAccount: called by account.svelte.ts).
   Plain functions over a `store` (localStorage or a stand-in); tested in split-draft.test.mjs. */
import { cleanText } from './pay/index.js';
export const KEEP_KEY = 'payhop-split-keep';
export const DRAFT_KEY = 'payhop-split-draft';
export const ACCOUNT_KEY = 'payhop-split-account'; // { own, hidden, bill }: there only while keeping is on
// Only against a broken or foreign entry. A bill the page can hold must come back whole: a person left out changes what
// everybody else pays.
const MAX_PEOPLE = 1000;
const MAX_ITEMS = 5000;

const get = (store, key) => {
  try { return store.getItem(key); } catch { return null; }
};
const set = (store, key, value) => {
  try { store.setItem(key, value); return true; } catch { return false; }
};
const del = (store, key) => {
  try { store.removeItem(key); } catch { /* blocked */ }
};

/** The account's place, or null when there is none (or something broken). */
function account(store) {
  try {
    const a = JSON.parse(get(store, ACCOUNT_KEY) || 'null');
    return a && typeof a.own === 'string' && a.own ? { own: a.own, hidden: a.hidden === true, bill: a.bill ?? null } : null;
  } catch {
    return null;
  }
}
const setAccount = (store, a) => set(store, ACCOUNT_KEY, JSON.stringify(a));

/** Is "keep this bill" turned on? Off unless the person chose it. `who`: '' for a guest, else the account's mark (account.mark). */
export function readKeep(store, who = '') {
  return who ? account(store)?.own === who : get(store, KEEP_KEY) === '1';
}

/** Turn it on or off. Turning it off also forgets the bill that was kept. */
export function setKeep(store, on, who = '') {
  if (who) {
    if (!on) del(store, ACCOUNT_KEY);
    else if (!readKeep(store, who)) setAccount(store, { own: who, hidden: false, bill: null });
  } else if (on) set(store, KEEP_KEY, '1');
  else {
    del(store, KEEP_KEY);
    del(store, DRAFT_KEY);
  }
}

/** What there is of an account in this browser: whose, whether it is hidden, and whether it has a bill. */
export function accountKept(store) {
  const a = account(store);
  return a && { own: a.own, hidden: a.hidden, bill: a.bill !== null };
}

/** The server has said who is here ('' for nobody): the same person gets the bill back, nobody sees it, and somebody
 *  else's sign-in removes it. */
export function settleAccount(store, who) {
  const a = account(store);
  if (!a) del(store, ACCOUNT_KEY); // nothing, or something broken
  else if (who && a.own !== who) del(store, ACCOUNT_KEY);
  else if (a.hidden !== !who) setAccount(store, { ...a, hidden: !who });
}

/** Somebody signed out: nothing of the account stays. */
export function dropAccount(store) {
  del(store, ACCOUNT_KEY);
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const name = (v) => cleanText(str(v, 40), 'name', []);
const id = (v) => (typeof v === 'string' && /^[pi]\d{1,9}$/.test(v) ? v : '');

/** The parts of the form that are kept: who, what, tax, tip, currency, who paid, rounding and the method name. */
export function pickDraft(s) {
  return {
    v: 1,
    people: s.people.map((p) => ({ id: p.id, name: p.name })),
    items: s.items.map((i) => ({ id: i.id, name: i.name, price: i.price, shares: [...i.shares], ...(i.orphan ? { orphan: true } : {}) })),
    tax: s.tax,
    tip: s.tip,
    currency: s.currency,
    payerId: s.payerId,
    roundTo: s.roundTo,
    method: s.method
  };
}

/** Write the bill, only while keeping is on. An empty bill removes the kept copy. */
export function saveDraft(store, s, who = '') {
  if (!readKeep(store, who)) return false;
  const empty = !s.people.length && !s.items.length;
  if (who) return setAccount(store, { ...account(store), bill: empty ? null : pickDraft(s) });
  if (empty) {
    del(store, DRAFT_KEY);
    return true;
  }
  return set(store, DRAFT_KEY, JSON.stringify(pickDraft(s)));
}

/** The kept bill, checked field by field (anything odd is dropped), or null when there is none or keeping is off. */
export function loadDraft(store, { currencies, methods }, who = '') {
  if (!readKeep(store, who)) return null;
  let d;
  try {
    d = who ? account(store).bill : JSON.parse(get(store, DRAFT_KEY) || 'null');
  } catch {
    return null;
  }
  if (!d || typeof d !== 'object' || d.v !== 1 || !Array.isArray(d.people) || !Array.isArray(d.items)) return null;
  const people = d.people.slice(0, MAX_PEOPLE).map((p) => ({ id: id(p?.id), name: name(p?.name) })).filter((p) => p.id && p.name);
  const known = new Set(people.map((p) => p.id));
  const items = d.items.slice(0, MAX_ITEMS).map((i) => {
    const shares = Array.isArray(i?.shares) ? i.shares.filter((x) => known.has(x)) : [];
    return { id: id(i?.id), name: name(i?.name), price: str(i?.price, 24), shares, ...(i?.orphan === true && !shares.length ? { orphan: true } : {}) };
  }).filter((i) => i.id && (i.name || i.price.trim())); // an item without a name still costs something
  if (!people.length && !items.length) return null;
  return {
    people,
    items,
    tax: str(d.tax, 8),
    tip: str(d.tip, 8),
    currency: currencies.includes(d.currency) ? d.currency : null,
    payerId: known.has(d.payerId) ? d.payerId : (people[0]?.id ?? ''),
    roundTo: ['0', '1', '5', '10', '100', '1000'].includes(d.roundTo) ? d.roundTo : '0',
    method: methods.includes(d.method) ? d.method : null
  };
}

/** Forget the kept bill (keeping stays on). */
export function clearDraft(store, who = '') {
  if (!who) del(store, DRAFT_KEY);
  else if (readKeep(store, who)) setAccount(store, { ...account(store), bill: null });
}

/** The highest number in the ids, so new people and items do not reuse one. */
export function maxSeq(d) {
  return [...d.people, ...d.items].reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0);
}
