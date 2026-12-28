/* What the signed-in account has saved on the server (payment methods, bill history) and the calls that
   change it. A guest never gets here: nothing is requested or written unless someone is signed in, and
   every write is a button the person pressed after ticking the consent box. Nothing is cached in the browser. */

import { MAX_METHODS, KEEP_BILLS } from './saved-model.js';

export interface SavedMethod {
  id: number;
  format: string;
  label: string;
  values: Record<string, string>;
  created_at: number;
  consent_at: number;
}
export interface SavedBill {
  id: number;
  format: string;
  receiver: string;
  amount: string;
  currency: string;
  payload: string;
  note: string;
  created_at: number;
}

export const saved = $state({
  loaded: false,
  error: '', // why the last read of the list failed (a code for errorKey), '' when it did not
  enabled: false,
  methods: [] as SavedMethod[],
  bills: [] as SavedBill[],
  unreadable: 0,
  // what counts against the limits: rows this server's key cannot open are included
  methodsTotal: 0,
  billsTotal: 0,
  maxMethods: MAX_METHODS,
  keepBills: KEEP_BILLS
});

/** Nobody, or somebody else, is signed in now: what was read for the person before goes from the page. */
export function forgetSaved(): void {
  Object.assign(saved, { loaded: false, error: '', enabled: false, methods: [], bills: [], unreadable: 0, methodsTotal: 0, billsTotal: 0 });
}

/** `wait`: how many seconds to wait, when the code is rate_limited. */
export type Result = { ok: true } | { ok: false; code: string; wait?: number };

async function call(method: string, path: string, body?: unknown, key?: string): Promise<{ status: number; data: any }> {
  // a connection that hangs ends like one that is not there; a second try of a change carries the same key
  const init: RequestInit = { method, credentials: 'same-origin', headers: { accept: 'application/json' }, signal: AbortSignal.timeout(method === 'GET' ? 15000 : 30000) };
  if (method !== 'GET') {
    (init.headers as Record<string, string>)['X-Requested-With'] = 'payhop';
    if (key) (init.headers as Record<string, string>)['Idempotency-Key'] = key;
    if (body !== undefined) {
      (init.headers as Record<string, string>)['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
  }
  const res = await fetch(path, init);
  let data: any = null;
  try { data = await res.json(); } catch { /* an error page, not JSON */ }
  return { status: res.status, data };
}

function fail(r: { status: number; data: any }): Result {
  return { ok: false, code: typeof r.data?.error === 'string' ? r.data.error : 'other', wait: Number(r.data?.retry_after) || undefined };
}

export async function loadSaved(): Promise<Result> {
  try {
    const r = await call('GET', '/api/v1/saved');
    if (r.status !== 200 || !r.data) {
      const f = fail(r);
      saved.error = f.ok ? '' : f.code;
      return f;
    }
    saved.error = '';
    saved.enabled = r.data.enabled === true;
    saved.methods = Array.isArray(r.data.methods) ? r.data.methods : [];
    saved.bills = Array.isArray(r.data.bills) ? r.data.bills : [];
    saved.unreadable = Number(r.data.unreadable) || 0;
    saved.methodsTotal = Number(r.data.methods_total) || saved.methods.length;
    saved.billsTotal = Number(r.data.bills_total) || saved.bills.length;
    saved.maxMethods = Number(r.data.max_methods) || MAX_METHODS;
    saved.keepBills = Number(r.data.keep_bills) || KEEP_BILLS;
    saved.loaded = true;
    return { ok: true };
  } catch {
    saved.error = 'other';
    return { ok: false, code: 'other' };
  }
}

/* A save whose answer never came (a timeout, a dropped connection) may have been stored all the same. Every save
   carries a random key, and pressing Save again for the same thing sends the same key, so the server stores it once.
   Any clear answer ends that: saving the same thing once more is then a new save. */
const unanswered = new Map<string, string>();
// not crypto.randomUUID: that one is missing on plain http, as on a home network
const newKey = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');

async function change(method: string, path: string, body?: unknown): Promise<Result> {
  try {
    const what = method === 'POST' ? path + '\n' + JSON.stringify(body) : '';
    if (what && !unanswered.has(what)) unanswered.set(what, newKey());
    const r = await call(method, path, body, unanswered.get(what));
    if (r.status < 500) unanswered.delete(what);
    // deleting something another tab or device already deleted: it is gone, which is what was asked
    if ((r.status >= 200 && r.status < 300) || (method === 'DELETE' && r.status === 404)) {
      await loadSaved();
      return { ok: true };
    }
    return fail(r);
  } catch {
    return { ok: false, code: 'other' };
  }
}

export const saveMethod = (body: unknown) => change('POST', '/api/v1/methods', body);
export const saveBill = (body: unknown) => change('POST', '/api/v1/bills', body);
export const deleteMethod = (id: number) => change('DELETE', '/api/v1/methods/' + id);
export const deleteBill = (id: number) => change('DELETE', '/api/v1/bills/' + id);

/** Everything this account saved, both lists. */
export async function deleteEverything(): Promise<Result> {
  const a = await change('DELETE', '/api/v1/methods');
  if (!a.ok) return a;
  return change('DELETE', '/api/v1/bills');
}
