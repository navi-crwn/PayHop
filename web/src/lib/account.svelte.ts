/* Who is signed in, if anyone. Making a payment QR and splitting a bill never need
   this: a guest has both. It decides what the account control shows, whether the dashboard opens and whether
   methods and bills can be saved.

   The Go server answers /api/v1/me; the static dev servers (vite, tools/serve.mjs)
   answer with the HTML shell instead, which is read as "sign-in not set up" and
   hides the control, so the standalone build keeps working unchanged. */

import { forgetSaved } from './saved.svelte';
import { dropAccount, settleAccount } from './split-draft.js';

export interface Account {
  ready: boolean;
  sso: boolean;
  signedIn: boolean;
  stale: boolean;
  /** the server gave no answer: no connection, or PayHop is down. Nobody knows then whether somebody is signed in. */
  offline: boolean;
  name: string;
  email: string;
  /** a short mark of the account from the server, for what this browser keeps for it (split-draft.js) */
  mark: string;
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
  offline: false,
  name: '',
  email: '',
  mark: '',
  hubUrl: '',
  version: '',
  logoutUrl: '',
  family: null
});

const nothing = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
/** localStorage, or a stand-in that keeps nothing when it is blocked. */
export function browserStore(): Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> {
  try { return localStorage ?? nothing; } catch { return nothing; }
}

/** Somebody signed out in this browser (the note is a cookie, signedOutCookie in internal/app/sso.go): what is kept for the
 *  account goes, also without a connection. */
function takeSignOut(): boolean {
  if (!/(?:^|; )payhop_signed_out=/.test(document.cookie)) return false;
  document.cookie = 'payhop_signed_out=; path=/; max-age=0; samesite=lax' + (location.protocol === 'https:' ? '; secure' : '');
  dropAccount(browserStore());
  return true;
}

/** GET /api/v1/me: the answer, 'none' where there is no PayHop server behind the page, null when nothing answers. */
async function askWho(ms: number, again = false): Promise<Record<string, any> | 'none' | null> {
  try {
    const res = await fetch('/api/v1/me', { headers: { accept: 'application/json' }, credentials: 'same-origin', cache: 'no-store', signal: AbortSignal.timeout(ms) });
    if (res.status >= 500 || res.status === 429) return null;
    if (!res.ok || !(res.headers.get('content-type') ?? '').includes('application/json')) return 'none';
    const me = await res.json();
    // Another tab may just have got a new session for the same person, which removes the old one: ask once more with the
    // cookie of now, before anything that is kept goes away.
    if (me.signed_out === true && !again) {
      await new Promise((done) => setTimeout(done, 1500));
      return askWho(ms, true);
    }
    if (me.signed_out === true) dropAccount(browserStore()); // signed out at the hub, or the account was blocked
    else if (me.sso === true && me.stale !== true) settleAccount(browserStore(), me.signed_in === true ? String(me.mark ?? '') : '');
    return me;
  } catch {
    return null;
  }
}

/** Read who is signed in. `onlyIfSignedIn`: for a page that is in use, where turning into a guest would throw away what
 *  was typed; it returns whether somebody is signed in. */
export async function loadAccount(onlyIfSignedIn = false): Promise<boolean> {
  takeSignOut();
  const answer = await askWho(6000);
  const me = answer === 'none' || !answer ? {} : answer;
  if (onlyIfSignedIn && me.signed_in !== true) return false;
  account.offline = answer === null;
  account.sso = me.sso === true;
  account.signedIn = me.signed_in === true;
  account.stale = me.stale === true;
  account.name = typeof me.name === 'string' ? me.name : '';
  account.email = typeof me.email === 'string' ? me.email : '';
  account.mark = typeof me.mark === 'string' ? me.mark : '';
  account.hubUrl = typeof me.hub_url === 'string' ? me.hub_url : '';
  account.version = typeof me.version === 'string' ? me.version : '';
  account.logoutUrl = typeof me.logout_url === 'string' ? me.logout_url : '';
  account.family = Array.isArray(me.family) ? me.family.filter((f: any) => typeof f?.slug === 'string' && URL.canParse(f?.url)) : null;
  account.ready = true;
  return account.signedIn;
}

const samePerson = (me: Record<string, any>) => me.signed_in === true && (me.mark ?? '') === account.mark;

/** The browser's Back button can bring a page back as it was, with the name, the saved methods and the history of
 *  somebody who has signed out since. So the page stays out of sight until the server says that this person is still
 *  signed in, and is loaded again when not. Without an answer nobody knows: the dashboard is loaded again and says that
 *  there is no connection, another page keeps its form and loses the name and the saved methods. */
export async function recheckAfterBack(): Promise<void> {
  const out = takeSignOut();
  if (!account.signedIn) {
    await loadAccount();
    return;
  }
  const page = document.documentElement;
  page.style.visibility = 'hidden';
  const now = out ? 'none' : await askWho(4000);
  if (now && (now === 'none' || !samePerson(now))) {
    location.reload();
    return;
  }
  if (!now) {
    if (location.pathname === '/dashboard') {
      location.reload();
      return;
    }
    Object.assign(account, { offline: true, sso: false, signedIn: false, name: '', email: '', mark: '' });
    forgetSaved();
  }
  page.style.visibility = '';
}

let shown = 0;
/** Somebody comes back to this tab. If nobody, or somebody else, is signed in now, the dashboard is loaded again. The
 *  other pages may hold a half-typed form: there only the name and the saved methods go. A sign-in that the hub has not
 *  vouched for lately ("stale") is no reason, nor is a missing answer; the next page load asks again. */
export async function recheckWhenShown(): Promise<void> {
  if (!account.signedIn || Date.now() - shown < 1000) return; // focus and visibilitychange come together
  shown = Date.now();
  const now = takeSignOut() ? 'none' : await askWho(5000);
  if (!now || (now !== 'none' && (now.stale === true || samePerson(now)))) return;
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
