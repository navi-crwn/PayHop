/* Split a bill: keep the bill on this device across reloads, only when the person turned it on.
   Everything lives in this browser's localStorage and is never sent anywhere. The payment details
   (account numbers, wallet ids) are left out on purpose: a shared or borrowed device should not keep them.
   Plain functions over a `store` (localStorage or a stand-in); tested in tools/split-draft.test.mjs. */
import { cleanText } from './pay/index.js';
export const KEEP_KEY = 'payhop-split-keep';
export const DRAFT_KEY = 'payhop-split-draft';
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

/** Is "keep this bill" turned on? Off unless the person chose it. */
export function readKeep(store) {
  return get(store, KEEP_KEY) === '1';
}

/** Turn it on or off. Turning it off also forgets the bill that was kept. */
export function setKeep(store, on) {
  if (on) set(store, KEEP_KEY, '1');
  else {
    del(store, KEEP_KEY);
    del(store, DRAFT_KEY);
  }
}

const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const name = (v) => cleanText(str(v, 40), 'name', []);
const id = (v) => (typeof v === 'string' && /^[pi]\d{1,9}$/.test(v) ? v : '');

/** Whose bill it is, for the kept copy: '' for a guest, else a short number made from the e-mail address, which cannot be
 *  read back from it. */
export function ownerMark(email) {
  let h = 0x811c9dc5; // FNV-1a
  for (const ch of String(email ?? '').trim().toLowerCase()) h = Math.imul(h ^ ch.codePointAt(0), 0x01000193) >>> 0;
  return email ? h.toString(16).padStart(8, '0') : '';
}

const owner = (d) => (typeof d?.own === 'string' ? d.own : '');

/** Was the kept bill made by somebody who was signed in? Then it goes when they sign out (forgetOthersDraft). */
export function isAccountDraft(store) {
  try { return owner(JSON.parse(get(store, DRAFT_KEY) || 'null')) !== ''; } catch { return false; }
}

/** It is known who is here (`mark`, '' for nobody): a bill made with another account is removed from this browser, and so
 *  is the switch, so the next person's bill is not kept without being asked. A bill a guest made stays. */
export function forgetOthersDraft(store, mark) {
  let own = '';
  try { own = owner(JSON.parse(get(store, DRAFT_KEY) || 'null')); } catch { /* broken: loadDraft drops it */ }
  if (own && own !== mark) setKeep(store, false);
}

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
    method: s.method,
    ...(s.own ? { own: s.own } : {})
  };
}

/** Write the bill, only while keeping is on. An empty bill removes the kept copy. */
export function saveDraft(store, s) {
  if (!readKeep(store)) return false;
  if (!s.people.length && !s.items.length) {
    del(store, DRAFT_KEY);
    return true;
  }
  return set(store, DRAFT_KEY, JSON.stringify(pickDraft(s)));
}

/** The kept bill, checked field by field (anything odd is dropped), or null when there is none or keeping is off. */
export function loadDraft(store, { currencies, methods }) {
  if (!readKeep(store)) return null;
  let d;
  try {
    d = JSON.parse(get(store, DRAFT_KEY) || 'null');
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
    method: methods.includes(d.method) ? d.method : null,
    own: owner(d)
  };
}

/** Forget the kept bill (keeping stays on). */
export function clearDraft(store) {
  del(store, DRAFT_KEY);
}

/** The highest number in the ids, so new people and items do not reuse one. */
export function maxSeq(d) {
  return [...d.people, ...d.items].reduce((m, x) => Math.max(m, Number(x.id.slice(1)) || 0), 0);
}
