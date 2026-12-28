// H-22: every public page has a canonical address and is in the sitemap the server writes; the signed-in page is not.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';

const rd = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8');
const router = rd('web/src/lib/router.svelte.ts');
const PRIVATE = ['/dashboard', '/account'];
const routes = [...router.match(/ROUTES = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);

test('index.html carries the canonical address of the home page', () => {
  assert.match(rd('web/index.html'), /<link rel="canonical" href="https:\/\/pay\.hel\.ink\/">/);
});

test('sitemap.xml is written by the server (pages.go) from the public pages, which are exactly the routes but the dashboard', () => {
  assert.ok(!existsSync(new URL('../web/public/sitemap.xml', import.meta.url)), 'a static sitemap.xml would hide the one with the language alternates');
  const go = rd('internal/app/pages.go');
  const pages = [...go.slice(go.indexOf('var publicPages'), go.indexOf('var privatePrefixes')).matchAll(/Path: "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual([...pages].sort(), routes.filter((r) => !PRIVATE.includes(r)).sort());
  // pages.go answers every other extension-less address with a real 404; only ROUTES stays 200
  for (const p of PRIVATE) assert.ok(routes.includes(p), p + ' stays a route of the app: pages.go serves it the bare shell with a 200');
});

test('robots.txt points at the sitemap and keeps crawlers out of private paths', () => {
  const r = rd('web/public/robots.txt');
  assert.match(r, /^Sitemap: https:\/\/pay\.hel\.ink\/sitemap\.xml$/m);
  for (const p of ['/account', '/dashboard', '/api/', '/auth/', '/hop/']) assert.match(r, new RegExp('^Disallow: ' + p + '$', 'm'));
});

// ---- the page the server writes (internal/app/pages.go) and the app (App.svelte, Home, Legal, brand.ts) must not drift apart
const goSrc = rd('internal/app/pages.go');
const table = goSrc.slice(goSrc.indexOf('var publicPages = []publicPage{'), goSrc.indexOf('// privatePrefixes'));
// per route: the dictionary keys the Go table uses for the title and the description
const goHead = {};
for (const chunk of table.split(/\bPath:\s*"/).slice(1)) {
  const path = chunk.slice(0, chunk.indexOf('"'));
  goHead[path] = { title: /\bTitle:\s*"([^"]+)"/.exec(chunk)?.[1], desc: /\bDesc:\s*"([^"]*)"/.exec(chunk)?.[1] ?? '' };
}
const appHead = {};
for (const m of rd('web/src/App.svelte').match(/const PAGE_HEAD[^{]*\{([\s\S]*?)\n  \};/)[1].matchAll(/'([^']+)':\s*\['([^']+)',\s*'([^']+)'\]/g)) appHead[m[1]] = { title: m[2], desc: m[3] };

test('the title table in App.svelte and the one in pages.go name the same keys for every public route', () => {
  assert.deepEqual(Object.keys(goHead).sort(), routes.filter((r) => !PRIVATE.includes(r)).sort(), 'pages.go writes every public route');
  for (const [path, g] of Object.entries(goHead)) {
    if (path === '/') {
      // the home page: the app sets app.title and app.desc, and the server keeps what index.html says, which must be the same words
      const en = JSON.parse(rd('web/src/lib/i18n/en.json'));
      assert.equal(g.title, 'app.title');
      assert.match(rd('web/src/App.svelte'), /t\('app\.title'\)/);
      assert.match(rd('web/src/App.svelte'), /t\(head \? head\[1\] : 'app\.desc'\)/);
      assert.ok(rd('web/index.html').includes('<title>' + en['app.title'] + '</title>'));
      assert.ok(rd('web/index.html').includes('<meta name="description" content="' + en['app.desc'] + '">'));
      continue;
    }
    assert.ok(appHead[path], path + ' has a title in App.svelte');
    assert.equal(appHead[path].title, g.title, path + ' title key');
    assert.equal(appHead[path].desc, g.desc, path + ' description key');
  }
  assert.deepEqual(Object.keys(appHead).sort(), Object.keys(goHead).filter((p) => p !== '/').sort(), 'App.svelte has no title for a route the server does not write');
  assert.match(rd('web/src/App.svelte'), /' — ' \+ BRAND\.name/);
  assert.match(goSrc, /" — " \+ string\(site\[1\]\)/);
});

test('what pages.go copies from the app is what the app says', () => {
  const brand = rd('web/src/lib/brand.ts');
  for (const name of ['brandMark', 'brandStillLight', 'brandStillDark']) {
    const v = new RegExp(name + String.raw`\s*=\s*"([^"]+)"`).exec(goSrc)[1];
    assert.ok(brand.includes("'" + v + "'"), name + ' ' + v + ' is in brand.ts');
  }
  assert.equal(/legalUpdated\s*=\s*"([^"]+)"/.exec(goSrc)[1], /UPDATED = '([^']+)'/.exec(rd('web/src/lib/pages/Legal.svelte'))[1]);
  const home = rd('web/src/lib/pages/Home.svelte');
  assert.match(home, /t\('hero\.h1_pre'\)\} <em>\{t\('hero\.h1_accent'\)\}<\/em>/, 'the hero heading the server writes (h1_pre <em>h1_accent</em>)');
});

test('the dark tokens for readers without scripts equal the dark theme tokens', () => {
  const css = rd('web/src/app.css');
  const tokens = (s) => [...s.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => m[1] + ':' + m[2].trim()).sort();
  const dark = /:root\[data-theme="dark"\] \{([^}]*)\}/.exec(css)[1];
  const media = /:root:not\(\[data-theme\]\) \{([^}]*)\}/.exec(css)[1];
  assert.deepEqual(tokens(media), tokens(dark));
});

test('the dashboard lives at /dashboard, like the other HOP apps; /account is an alias', () => {
  assert.match(router, /ALIASES[^=]*= \{ '\/account': '\/dashboard' \}/);
  assert.match(router, /history\.replaceState\(history\.state, '', normalize\(location\.pathname\)/, 'an old /account address shows /dashboard');
  const app = rd('web/src/App.svelte');
  assert.ok(!app.includes("'/account'") && !app.includes('"/account"'), 'App.svelte links only to /dashboard');
  assert.ok(app.includes('href="/dashboard" aria-current'), 'the sidebar "Dashboard" opens /dashboard');
  assert.ok(app.includes('id="guestDash"') && app.includes("t('dash.guest_p')"), 'a guest gets an explanation, not a bare "Sign in" heading');
});

test('split offers QRIS for rupiah, PromptPay for baht and VietQR for dong', async () => {
  const split = rd('web/src/lib/pages/Split.svelte');
  const methods = [...split.match(/const METHODS = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const curs = [...split.match(/const CURRENCIES = \[([^\]]+)\]/)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const { formats } = await import('../web/src/lib/pay/index.js');
  for (const c of curs) assert.ok(methods.some((m) => formats[m].currencies.includes(c)), c + ' has at least one QR method in Split');
  assert.ok(methods.includes('qris') && curs.includes('IDR'));
});

test('the Docker image has every language file, not only the English one', () => {
  assert.match(rd('Dockerfile'), /^COPY web\/src\/lib\/i18n\/\*\.json web\/src\/lib\/i18n\/$/m);
  assert.match(rd('install.sh'), /user: "\$RUN_AS"/, 'and it may write into the data folder');
});

test('the texts name every payment format, in every language', () => {
  const src = rd('web/src/lib/formats.ts').split('export const FORMAT_DEFS')[1];
  const labels = [...src.matchAll(/\{ id: '\w+', label: '([^']+)'/g)].map((m) => m[1]);
  assert.equal(labels.length, 9, 'the texts say nine: README, home.b1_t');
  const nine = { en: 'Nine', de: 'Neun', es: 'Nueve', fr: 'Neuf', id: 'Sembilan', ja: '9', 'pt-BR': 'Nove', ru: 'Девять', 'zh-CN': '九' };
  for (const [l, word] of Object.entries(nine)) {
    const readme = rd(l === 'en' ? 'README.md' : `README.${l}.md`), dict = JSON.parse(rd(`web/src/lib/i18n/${l}.json`));
    const intro = readme.split('\n').find((x) => x.includes('<br>PayHop') || x.includes('<br>O PayHop'));
    for (const f of labels) assert.ok(intro.includes(f), `${l}: the README introduction names ${f}`);
    assert.ok(readme.includes('/PayHop/main/install.sh | bash') && readme.includes('./update.sh') && readme.includes('./uninstall.sh'), `${l}: install, update, remove`);
    assert.ok(dict['home.b1_t'].includes(word), `${l}: ${dict['home.b1_t']}`);
    assert.ok(dict['home.b6_cap'].includes('{n}'), `${l}: the number of formats is filled in`);
    assert.deepEqual(Object.entries(dict).filter(([, v]) => /hel\.ink/.test(v)).map(([k]) => k), [], `${l}: no text names the public site, a self-hosted PayHop has its own hub`);
  }
});

// One way to address the reader, from the first page to the last button. Only the legal pages may be formal, and then all of them.
test('Indonesian says kamu everywhere except on the legal pages, German says du', () => {
  const legal = (k) => /^(terms|priv)\./.test(k);
  const id = Object.entries(JSON.parse(rd('web/src/lib/i18n/id.json')));
  const formal = /\bAnda\b/i, informal = /\bkamu\b|\b(akun|perangkat|browser|dompet|kode|riwayat|tagihan|data|kunci|bank)mu\b/i;
  assert.deepEqual(id.filter(([k, v]) => !legal(k) && formal.test(v)).map(([k]) => k), [], 'app texts that say Anda');
  assert.deepEqual(id.filter(([k, v]) => legal(k) && informal.test(v)).map(([k]) => k), [], 'legal texts that say kamu');
  assert.doesNotMatch(rd('README.id.md'), formal);
  const de = Object.entries(JSON.parse(rd('web/src/lib/i18n/de.json')));
  assert.deepEqual(de.filter(([, v]) => /\b(Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihnen)\b|[a-zäöüß,] Sie\b/.test(v)).map(([k]) => k), [], 'German texts that say Sie');
});

// Saved methods and bills are stored on the server, so "nothing is uploaded" is only true with the exception next to it.
test('the promise that nothing is uploaded names what is saved to the account: README, home page and QR page, in every language', () => {
  const saved = { en: 'unless you save it to your account', de: 'nur, was du in deinem Konto speicherst', es: 'Solo se sube lo que guardas en tu cuenta', fr: 'sauf ce que vous enregistrez dans votre compte', id: 'kecuali yang kamu simpan ke akun', ja: 'アカウントに保存しない限り', 'pt-BR': 'a não ser o que você salva na sua conta', ru: 'только то, что вы сохраняете в аккаунте', 'zh-CN': '除非你保存到账户' };
  const has = (text, words) => text.includes(words);
  for (const [lang, words] of Object.entries(saved)) {
    const dict = JSON.parse(rd('web/src/lib/i18n/' + lang + '.json'));
    for (const key of ['hero.proof', 'gen.sub']) assert.ok(has(dict[key], words), lang + ' ' + key + ': ' + dict[key]);
    const intro = rd(lang === 'en' ? 'README.md' : 'README.' + lang + '.md').split('\n')[6];
    assert.ok(has(intro, words), lang + ' README: ' + intro.slice(-160));
  }
});
