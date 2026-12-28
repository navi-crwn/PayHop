import { mount } from 'svelte';
import App from './App.svelte';
import { account, recheckAfterBack } from './lib/account.svelte';

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');

import './app.css';
// The server puts a plain summary of the page in #root for readers without scripts
// (internal/app/pages.go); the app takes its place.
root.replaceChildren();

export default mount(App, { target: root });

window.addEventListener('pageshow', (e) => {
  if (e.persisted) void recheckAfterBack();
});
// Signed out in another tab or at the hub: the dashboard shows it when somebody comes back to this tab. The other pages
// may hold a half-typed form, so they say it when saving (SigninAgain).
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && account.signedIn && location.pathname === '/dashboard') void recheckAfterBack(false);
});

// Offline: the service worker is written by vite.config.ts at build time (dist/sw.js).
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {
      /* no service worker (private mode, old browser): the site works online as before */
    });
  });
}
