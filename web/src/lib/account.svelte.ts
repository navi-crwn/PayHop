/* Who is signed in, if anyone. Making a payment QR and splitting a bill never need
   this: a guest has both. It decides what the account control shows, whether the dashboard opens and whether
   methods and bills can be saved.

   The Go server answers /api/v1/me; the static dev servers (vite, tools/serve.mjs)
   answer with the HTML shell instead, which is read as "sign-in not set up" and
   hides the control, so the standalone build keeps working unchanged. */

import { forgetSaved } from './saved.svelte';
import { forgetOthersDraft, ownerMark } from './split-draft.js';

export interface Account {
  ready: boolean;
  sso: boolean;
  signedIn: boolean;
  stale: boolean;
  name: string;
  email: string;
  hubUrl: string;
  version: string;
  logoutUrl: string;
  /** the apps of this installation's own hub; null on the public family (family.ts has that list) */
  family: { slug: string; url: string }[] | null;
}

export const account: Account = $state({
  ready: false,
  sso: false,
  signedIn: false,
  stale: false,
  name: '',
  email: '',
  hubUrl: '',
  version: '',
  logoutUrl: '',
  family: null
});

/** Read who is signed in. `onlyIfSignedIn`: for a page that is in use, where turning into a guest would throw away what
 *  was typed; it returns whether somebody is signed in. */
export async function loadAccount(onlyIfSignedIn = false): Promise<boolean> {
  try {
    const res = await fetch('/api/v1/me', { headers: { accept: 'application/json' }, credentials: 'same-origin' });
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return false;
    const me = await res.json();
    if (onlyIfSignedIn && me.signed_in !== true) return false;
    if (me.sso === true && me.stale !== true) {
      try { forgetOthersDraft(localStorage, me.signed_in === true ? ownerMark(me.email) : ''); } catch { /* blocked: nothing was kept */ }
    }
    account.sso = me.sso === true;
    account.signedIn = me.signed_in === true;
    account.stale = me.stale === true;
    account.name = typeof me.name === 'string' ? me.name : '';
    account.email = typeof me.email === 'string' ? me.email : '';
    account.hubUrl = typeof me.hub_url === 'string' ? me.hub_url : '';
    account.version = typeof me.version === 'string' ? me.version : '';
    account.logoutUrl = typeof me.logout_url === 'string' ? me.logout_url : '';
    account.family = Array.isArray(me.family) ? me.family.filter((f: any) => typeof f?.slug === 'string' && URL.canParse(f?.url)) : null;
    return account.signedIn;
  } catch {
    /* offline or no server: stay a guest */
    return false;
  } finally {
    account.ready = true;
  }
}

/** The server's answer now, or null when there is none: a lost connection is not a sign-out. */
async function askWho(): Promise<{ signedIn: boolean; stale: boolean; email: string } | null> {
  try {
    const res = await fetch('/api/v1/me', { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(5000) });
    const me = await res.json();
    return res.ok ? { signedIn: me.signed_in === true, stale: me.stale === true, email: me.email ?? '' } : null;
  } catch {
    return null;
  }
}

/** The browser's Back button can bring a page back as it was, with the name, the saved methods and the history of
 *  somebody who has signed out since. So the page stays out of sight until the server says that this person is still
 *  signed in, and is loaded again when not. */
export async function recheckAfterBack(): Promise<void> {
  if (!account.signedIn) {
    await loadAccount();
    return;
  }
  const page = document.documentElement;
  page.style.visibility = 'hidden';
  const now = await askWho();
  if (now && (!now.signedIn || now.email !== account.email)) location.reload();
  else page.style.visibility = '';
}

/** Somebody comes back to this tab. If they signed out meanwhile, in another tab or at the hub, the dashboard is loaded
 *  again. The other pages may hold a half-typed form: there only the name and the saved methods go. A sign-in that the
 *  hub has not vouched for lately ("stale") is not a sign-out; the next page load asks the hub. */
export async function recheckWhenShown(): Promise<void> {
  if (!account.signedIn) return;
  const now = await askWho();
  if (!now || now.stale || (now.signedIn && now.email === account.email)) return;
  if (location.pathname === '/dashboard') location.reload();
  else {
    await loadAccount();
    forgetSaved();
  }
}

/** Two letters for the avatar circle; no remote picture (the content policy allows none). */
export function initials(name: string, email: string): string {
  const src = (name || email.split('@')[0] || '?').trim();
  const parts = src.split(/[\s._-]+/).filter(Boolean);
  const letters = parts.length > 1 ? parts[0][0] + parts[1][0] : src.slice(0, 2);
  return letters.toUpperCase();
}

/** The sign-in error code the server put in ?auth=, removed from the address bar once read. */
export function takeAuthError(): string | null {
  const url = new URL(location.href);
  const code = url.searchParams.get('auth');
  if (!code) return null;
  url.searchParams.delete('auth');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return ['expired', 'invalid', 'suspended', 'failed', 'cookies'].includes(code) ? code : 'failed';
}

/** True when this page load is the return from the hub (?_rc=1); the mark is removed from the address bar. */
export function takeRecheckMark(): boolean {
  const url = new URL(location.href);
  if (!url.searchParams.has('_rc')) return false;
  url.searchParams.delete('_rc');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  return true;
}

/** The Sign in link that returns to the given path (with its #tab) afterwards. Every in-app sign-in link must be built here: the server
 *  (ssoStart in internal/app/sso.go) treats a start with next=/ and no back=1 as the hub launcher and lands on /dashboard. */
export function signInHref(path: string): string {
  return '/auth/sso?back=1&next=' + encodeURIComponent(path);
}

/** One quiet trip through the hub for a session it has not vouched for lately (page load only, never repeated). */
export function recheckQuietly(next: string): void {
  location.replace('/auth/sso?prompt=none&next=' + encodeURIComponent(next));
}
