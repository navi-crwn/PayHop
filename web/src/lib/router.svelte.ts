/* A tiny History API router: a path, and a click handler that keeps same-origin links in the app.
   The Go server answers every extension-less path with the shell, so deep links work. */

export const ROUTES = ['/', '/generate', '/split', '/dashboard', '/account', '/changelog', '/terms', '/privacy'] as const;

/** Old addresses that still work and show the page under its new address: the dashboard used to live at /account. */
export const ALIASES: Record<string, string> = { '/account': '/dashboard' };

export function normalize(p: string): string {
  const clean = p.replace(/\/+$/, '') || '/';
  return ALIASES[clean] ?? clean;
}

// an old bookmark (or the sign-in, which still lands on /account) shows /dashboard in the address bar
if (ALIASES[location.pathname.replace(/\/+$/, '')]) history.replaceState(history.state, '', normalize(location.pathname) + location.search + location.hash);

export const route = $state({ path: normalize(location.pathname) });

export function known(p: string): boolean {
  return (ROUTES as readonly string[]).includes(p);
}

export function go(path: string): void {
  const url = new URL(path, location.origin);
  history.pushState(null, '', normalize(url.pathname) + url.search + url.hash);
  route.path = normalize(url.pathname);
  window.scrollTo(0, 0);
}

export function startRouter(): () => void {
  const onPop = () => (route.path = normalize(location.pathname));
  const onClick = (e: MouseEvent) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as Element | null)?.closest?.('a');
    if (!a || a.target || a.hasAttribute('download') || a.origin !== location.origin) return;
    if (/^\/(auth|api|hop)\//.test(a.pathname)) return;
    if (!known(normalize(a.pathname))) return;
    e.preventDefault();
    go(a.pathname + a.search + a.hash);
  };
  window.addEventListener('popstate', onPop);
  document.addEventListener('click', onClick);
  return () => {
    window.removeEventListener('popstate', onPop);
    document.removeEventListener('click', onClick);
  };
}
