/* The Feedback link: it opens the HOP ID form in a new tab, nothing else. The address is built from the hub
   address this app already uses for the family announcement (hub_url of /api/v1/me), the screen name (never the
   real address) and the running version. Without a hub address there is no link at all.
   The contract is F-1 of the family feedback checklist: app, from (A-Za-z0-9._:/{}- up to 80), v (A-Za-z0-9.+- up to 24). */

export const FEEDBACK_APP = 'payhop';

// Screen names are fixed per route, so what the person is looking at never reaches the hub: no ids, queries or fragments.
const SCREENS = { '/': 'home', '/generate': 'generate', '/split': 'split', '/dashboard': 'dashboard', '/account': 'dashboard', '/changelog': 'changelog', '/terms': 'terms', '/privacy': 'privacy' };

export function screenName(path) {
  const p = String(path ?? '').split(/[?#]/)[0].replace(/\/+$/, '') || '/';
  return Object.prototype.hasOwnProperty.call(SCREENS, p) ? SCREENS[p] : 'other';
}

/** The hub address without a trailing slash, or '' when it is empty or not an http(s) address. */
export function hubBase(hubUrl) {
  try {
    const u = new URL(String(hubUrl ?? ''));
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
    return u.origin + u.pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

/** Where the hub's Help, Announcements, Contact, Status and Security pages are, or '' (no links) without a hub. Every hub
 *  answers them at its own address; the public family's have their home on hel.ink, next to its hub.hel.ink. `host` is the
 *  address this page is on: the public site keeps its links also while /api/v1/me has not answered (or cannot). */
export function hubPages(hubUrl, host = '') {
  const base = hubBase(hubUrl) || (host === 'pay.hel.ink' ? 'https://hub.hel.ink' : '');
  return base === 'https://hub.hel.ink' ? 'https://hel.ink' : base;
}

/** {hub}/feedback?app=payhop&from=<screen>&v=<version>, or '' (no link) without a usable hub address. */
export function feedbackUrl(hubUrl, path, version) {
  const base = hubBase(hubUrl);
  if (!base) return '';
  const from = screenName(path).replace(/[^A-Za-z0-9._:/{}-]/g, '').slice(0, 80);
  const v = String(version ?? '').replace(/[^A-Za-z0-9.+-]/g, '').slice(0, 24);
  const q = new URLSearchParams({ app: FEEDBACK_APP });
  if (from) q.set('from', from);
  if (v) q.set('v', v);
  return base + '/feedback?' + q.toString();
}
