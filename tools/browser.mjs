// Browser checks of the signed-in screens, in a real browser against the built app (web/dist) served by
// `vite preview`. The server is not needed: /api/v1/me, /api/v1/saved and the family announcement are
// answered by this script, so the same checks run in CI and on a laptop.
//
// Usage: npm run build && node tools/browser.mjs      (SMOKE_CHANNEL=msedge uses an installed Edge/Chrome)
import { chromium } from 'playwright';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { extname, join } from 'node:path';
import { SAMPLE_QRIS } from '../web/src/lib/sample.js';
import { build } from '../web/src/lib/pay/index.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const PORT = 4190;
const BASE = `http://127.0.0.1:${PORT}`;
const LANGS = ['en', 'zh-CN', 'de', 'id', 'ja', 'pt-BR', 'es', 'fr', 'ru'];

if (!existsSync(join(root, 'web', 'dist', 'index.html'))) {
  console.error('browser: web/dist is missing, run `npm run build` first');
  process.exit(1);
}
const preview = spawn(process.execPath, [join(root, 'node_modules', 'vite', 'bin', 'vite.js'), 'preview', '--host', '127.0.0.1', '--port', String(PORT), '--strictPort'], { cwd: join(root, 'web'), stdio: 'ignore' });
for (let i = 0; i < 60; i++) {
  try { if ((await fetch(BASE)).ok) break; } catch { /* not listening yet */ }
  await new Promise((r) => setTimeout(r, 500));
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push(ok);
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || !detail ? '' : ' :: ' + detail}`);
};

const ME = { sso: true, signed_in: true, name: 'Helena', email: 'helena@example.test', mark: '00aa11bb22cc33dd', hub_url: 'https://hub.example.test', logout_url: 'https://hub.example.test/logout', version: '0.0.7' };
const EN = JSON.parse(readFileSync(new URL('../web/src/lib/i18n/en.json', import.meta.url), 'utf8'));
const GUEST = { sso: true, signed_in: false, hub_url: 'https://hub.example.test', version: '0.0.7' };
const FB = (from) => `https://hub.example.test/feedback?app=payhop&from=${from}&v=0.0.7`;
// a QRIS as a cashier app makes it for one payment: dynamic, with an amount, of the made-up shop of the sample
const ONE_TIME = build('qris', { qris: SAMPLE_QRIS, amount: '15000' }).payload;
const SAVED = { enabled: true, max_methods: 20, keep_bills: 200, unreadable: 0, bills: [],
  methods: [{ id: 1, format: 'paypal', label: 'PayPal personal', values: { user: 'helena' }, created_at: 1760000000, consent_at: 1760000000 }] };

const browser = await chromium.launch(process.env.SMOKE_CHANNEL ? { channel: process.env.SMOKE_CHANNEL } : {});
async function open({ width, height = 900, lang = 'en', scheme = 'light', path = '/dashboard', cookies = [], member = true, announcement = null, me = null, worker = true }) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, serviceWorkers: worker ? 'allow' : 'block' });
  await ctx.addCookies([{ name: 'hop_lang', value: lang, url: BASE }, { name: 'hop_theme', value: scheme, url: BASE }, ...cookies.map((c) => ({ ...c, url: BASE }))]);
  const page = await ctx.newPage();
  await page.route('**/api/v1/me', (r) => r.fulfill({ json: me ?? (member ? ME : GUEST) }));
  await page.route('**/api/v1/saved', (r) => r.fulfill({ json: SAVED }));
  await page.route('**/api/v1/announcement', (r) => r.fulfill({ json: { item: announcement } }));
  await page.goto(BASE + path, { waitUntil: 'load' });
  await page.waitForSelector(member ? '.shell-side' : 'header.top', { state: 'attached', timeout: 15000 });
  await page.waitForTimeout(250);
  return { ctx, page };
}
const overflowX = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const rect = (page, sel) => page.evaluate((s) => { const e = document.querySelector(s); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height, r: r.right, b: r.bottom }; }, sel);
const overlaps = (a, b) => a && b && a.x < b.r - 0.5 && b.x < a.r - 0.5 && a.y < b.b - 0.5 && b.y < a.b - 0.5;

try {
  // ---- the dashboard frame: sidebar card + floating bar, no overlap, no sideways scroll ----
  {
    const { ctx, page } = await open({ width: 1440 });
    const side = await rect(page, '.shell-side'), top = await rect(page, '.shell-top'), main = await rect(page, '.shell-main');
    check('frame 1440: sidebar is a floating card (12px from the edges, 252px wide)', side && side.x === 12 && side.y === 12 && Math.round(side.w) === 252, JSON.stringify(side));
    check('frame 1440: the bar sits to the right of the sidebar and does not overlap it', top && top.x >= side.r && !overlaps(side, top), JSON.stringify({ side, top }));
    check('frame 1440: the page content starts below the bar and right of the sidebar', main && main.x >= side.r && main.y >= top.b - 1, JSON.stringify(main));
    check('frame 1440: the app name is in the sidebar, not in the bar', await page.evaluate(() => !!document.querySelector('.shell-side .shell-brand') && !document.querySelector('.shell-top .brand')));
    check('frame 1440: the bar holds action, language, theme, account and no app grid', await page.evaluate(() => { const t = document.querySelector('.shell-top'); return !!t.querySelector('a.btn--primary') && !!t.querySelector('#langBtn') && !!t.querySelector('#themeBtn') && !!t.querySelector('#acct') && !t.querySelector('.family-switcher'); }));
    check('frame 1440: the family list omits PayHop and starts with HOP ID', await page.evaluate(() => { const l = [...document.querySelectorAll('.shell-side .shell-nav')[1].querySelectorAll('a')].map((a) => a.textContent.trim()); return l[0] === 'HOP ID' && !l.includes('PayHop') && l.length === 6; }));
    check('frame 1440: no sideways scroll', (await overflowX(page)) <= 0);
    await ctx.close();
  }
  for (const w of [1024, 390, 375, 360]) {
    const { ctx, page } = await open({ width: w, height: 800 });
    const hidden = await page.evaluate(() => getComputedStyle(document.querySelector('.shell-side')).visibility);
    check(`frame ${w}: the sidebar is a closed drawer, the bar spans the screen`, hidden === 'hidden' && (await rect(page, '.shell-top')).w > w - 30, hidden);
    check(`frame ${w}: no sideways scroll`, (await overflowX(page)) <= 0, String(await overflowX(page)));
    await page.click('.shell-burger');
    await page.waitForTimeout(450);
    const s = await rect(page, '.shell-side');
    check(`frame ${w}: the burger opens the drawer fully on screen, with a scrim`, s && s.x >= 0 && s.r <= w && s.b <= 800 && (await page.locator('.shell-scrim').count()) === 1, JSON.stringify(s));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(450);
    check(`frame ${w}: Escape closes the drawer`, (await page.evaluate(() => getComputedStyle(document.querySelector('.shell-side')).visibility)) === 'hidden');
    await ctx.close();
  }
  for (const lang of LANGS) for (const p of ['/account', '/generate', '/split', '/changelog', '/terms']) {
    const { ctx, page } = await open({ width: 360, lang, path: p });
    const ov = await overflowX(page);
    const bar = await page.evaluate(() => [...document.querySelector('.shell-top').children].filter((c) => getComputedStyle(c).display !== 'none' && c.getBoundingClientRect().width > 0).map((c) => { const r = c.getBoundingClientRect(); return { x: r.x, right: r.right }; }));
    let clash = false;
    for (let i = 0; i < bar.length; i++) for (let j = i + 1; j < bar.length; j++) if (bar[i].x < bar[j].right - 0.5 && bar[j].x < bar[i].right - 0.5) clash = true;
    check(`frame 360 ${lang} ${p}: no sideways scroll, bar items do not overlap`, ov <= 0 && !clash, `overflow ${ov}`);
    await ctx.close();
  }
  // ---- /generate: the code right after the form, the save card folded (phones and tablets); two columns on a wide screen ----
  for (const w of [390, 768, 1024]) {
    const { ctx, page } = await open({ width: w, height: 844, path: '/generate' });
    await page.waitForSelector('#qrBox');
    const form = await rect(page, '#formCard'), qr = await rect(page, '#qrBox'), save = await rect(page, '#saveCard');
    check(`generate ${w}: the code sits under the form and above the save card`, form && qr && save && qr.y > form.b - 1 && save.y > qr.b - 1, JSON.stringify({ form, qr, save }));
    check(`generate ${w}: the save card is folded`, await page.evaluate(() => !document.querySelector('#saveCard').open));
    if (w === 390) check('generate 390: the code starts within the first 1200px of the page', qr.y < 1200, String(qr.y));
    check(`generate ${w}: no sideways scroll`, (await overflowX(page)) <= 0);
    await page.click('#saveCard > summary');
    await page.waitForTimeout(150);
    const isOpen = await page.evaluate(() => document.querySelector('#saveCard').open);
    const consent = await rect(page, '#consentMethod');
    check(`generate ${w}: tapping the title opens the card and its fields are on screen`, isOpen && consent && consent.w > 0 && consent.r <= w, JSON.stringify(consent));
    check(`generate ${w}: the open card does not overlap the code or the form`, !overlaps(await rect(page, '#saveCard'), await rect(page, '#qrBox')) && !overlaps(await rect(page, '#saveCard'), await rect(page, '#formCard')));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ width: 1440, path: '/generate' });
    await page.waitForSelector('#qrBox');
    const form = await rect(page, '#formCard'), qr = await rect(page, '#qrBox'), save = await rect(page, '#saveCard');
    check('generate 1440: the code is in the right column, the save card under the form', qr.x >= form.r && Math.abs(save.x - form.x) < 1 && save.y >= form.b, JSON.stringify({ form, qr, save }));
    await page.click('#saveCard > summary');
    check('generate 1440: the save card is open and stays open', await page.evaluate(() => document.querySelector('#saveCard').open));
    await ctx.close();
  }
  // ---- the family announcement card (the item comes from this app's server; here the script plays the server) ----
  {
    const item = { id: '12', level: 'info', title: 'Planned maintenance', body: 'Sunday <b>02:00</b> UTC.', url: 'https://hel.ink/announcements/12' };
    for (const w of [1440, 390]) {
      const { ctx, page } = await open({ width: w, announcement: item });
      await page.waitForSelector('#announce');
      const card = await rect(page, '#announce'), head = await rect(page, '.page-head');
      check(`announcement ${w}: the card shows above the page heading, inside the screen`, card && head && card.b <= head.y + 1 && card.r <= w && (await overflowX(page)) <= 0, JSON.stringify({ card, head }));
      check(`announcement ${w}: the title links to the hub, the body is plain text (a tag is shown as letters)`, await page.evaluate(() => document.querySelector('#announce a')?.getAttribute('href') === 'https://hel.ink/announcements/12' && document.querySelector('#announce p').textContent === 'Sunday <b>02:00</b> UTC.' && !document.querySelector('#announce p b')));
      await ctx.close();
    }
    const { ctx, page } = await open({ width: 1440, announcement: item });
    await page.waitForSelector('#announce');
    await page.click('#announce button');
    await page.waitForTimeout(100);
    check('announcement: closing hides the card and writes ann-12', (await page.locator('#announce').count()) === 0 && (await page.evaluate(() => !!localStorage.getItem('ann-12'))));
    await page.reload();
    await page.waitForSelector('.shell-side', { state: 'attached' });
    await page.waitForTimeout(500);
    check('announcement: after a reload it stays closed', (await page.locator('#announce').count()) === 0);
    await page.evaluate(() => localStorage.setItem('ann-12', String(Date.now() - 8 * 86400000)));
    await page.reload();
    await page.waitForSelector('#announce', { timeout: 5000 }).catch(() => {});
    check('announcement: after 7 days it comes back', (await page.locator('#announce').count()) === 1);
    await ctx.close();
    const crit = await open({ width: 1440, announcement: { ...item, id: '7', level: 'critical' } });
    await crit.page.waitForSelector('#announce');
    await crit.page.evaluate(() => localStorage.setItem('ann-7', String(Date.now())));
    await crit.page.reload();
    await crit.page.waitForSelector('#announce');
    check('announcement: a critical notice has no close button and shows even with a stored close', (await crit.page.locator('#announce button').count()) === 0);
    await crit.ctx.close();
    const none = await open({ width: 1440, announcement: null });
    await none.page.waitForTimeout(500);
    const h1 = await rect(none.page, '.page-head');
    check('announcement: no item means no card and no gap above the heading', (await none.page.locator('#announce').count()) === 0 && h1.y < 120, JSON.stringify(h1));
    await none.ctx.close();
    const gen = await open({ width: 1440, path: '/generate', announcement: item });
    await gen.page.waitForTimeout(600);
    check('announcement: only the dashboard shows it, not the Payment QR page', (await gen.page.locator('#announce').count()) === 0);
    await gen.ctx.close();
    // a server that answers an error, or the hub being gone: the dashboard is unharmed
    const broke = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const bp = await broke.newPage();
    await bp.route('**/api/v1/me', (r) => r.fulfill({ json: ME }));
    await bp.route('**/api/v1/saved', (r) => r.fulfill({ json: SAVED }));
    await bp.route('**/api/v1/announcement', (r) => r.fulfill({ status: 502, body: '<html>bad gateway</html>', contentType: 'text/html' }));
    const errs = [];
    bp.on('pageerror', (e) => errs.push(e.message));
    await bp.goto(BASE + '/account');
    await bp.waitForSelector('.page-head');
    await bp.waitForTimeout(400);
    check('announcement: a failing server means no card and no page error', errs.length === 0 && (await bp.locator('#announce').count()) === 0);
    await broke.close();
  }
  // ---- one address per language: ?lang= in the address picks the language, the canonical follows, the menu keeps them in step ----
  {
    const canonical = (page) => page.evaluate(() => document.querySelector('link[rel="canonical"]')?.getAttribute('href'));
    const { ctx, page } = await open({ width: 1024, path: '/generate?lang=de', member: false });
    await page.waitForTimeout(400);
    check('lang: /generate?lang=de shows German, sets <html lang> and the hop_lang cookie', await page.evaluate(() => document.documentElement.lang) === 'de' && (await ctx.cookies()).some((c) => c.name === 'hop_lang' && c.value === 'de'));
    check('lang: its canonical is the German address', (await canonical(page)) === 'https://pay.hel.ink/generate?lang=de', String(await canonical(page)));
    await page.click('#langBtn');
    await page.click('#langPop [role="option"]:has(.code:text-is("es"))');
    await page.waitForTimeout(300);
    check('lang: picking Spanish in the menu moves the address and the canonical to ?lang=es', page.url().endsWith('/generate?lang=es') && (await canonical(page)) === 'https://pay.hel.ink/generate?lang=es', page.url() + ' ' + (await canonical(page)));
    await page.click('header.top nav a[href="/split"]');
    await page.waitForTimeout(300);
    check('lang: following a link inside the app keeps Spanish (the cookie) and gives the bare split address as canonical', (await page.evaluate(() => document.documentElement.lang)) === 'es' && (await canonical(page)) === 'https://pay.hel.ink/split', String(await canonical(page)));
    await ctx.close();
    for (const [q, want] of [['?lang=en', 'https://pay.hel.ink/split'], ['?lang=xx', 'https://pay.hel.ink/split'], ['?lang=pt', 'https://pay.hel.ink/split?lang=pt-BR']]) {
      const c = await open({ width: 1024, path: '/split' + q, member: false });
      await c.page.waitForTimeout(300);
      check('lang: /split' + q + ' has the canonical ' + want, (await canonical(c.page)) === want, String(await canonical(c.page)));
      await c.ctx.close();
    }
    // another installation: the server gave the page its own address, or no canonical when it has no public one
    for (const own of ['https://pay.example.test', '']) {
      const c = await open({ width: 1024, path: '/', member: false, worker: false }); // the offline worker would fetch the page itself
      await c.page.route('**/generate*', async (r) => {
        const res = await r.fetch();
        const html = await res.text();
        await r.fulfill({ response: res, body: own ? html.replace('rel="canonical" href="https://pay.hel.ink/', 'rel="canonical" href="' + own + '/') : html.replace(/<link rel="canonical"[^>]*>/, '') });
      });
      await c.page.goto(BASE + '/generate?lang=de', { waitUntil: 'load' });
      await c.page.waitForSelector('header.top nav a[href="/split"]');
      await c.page.waitForTimeout(300);
      const first = await canonical(c.page);
      await c.page.click('header.top nav a[href="/split"]');
      await c.page.waitForTimeout(300);
      const then = await canonical(c.page);
      check('canonical: ' + (own ? 'an installation at ' + own + ' keeps its own address on every page' : 'without a public address none is added'), own ? first === own + '/generate?lang=de' && then === own + '/split' : first === undefined && then === undefined, first + ' ' + then);
      await c.ctx.close();
    }
  }
  // ---- the uniform sidebar footer (family contract L-9, seven items since the Feedback link): Help, Feedback, Terms, Privacy, Changelog, GitHub, Announcement, then "Part of" ----
  for (const [w, h] of [[1440, 900], [390, 560]]) {
    for (const lang of ['en', 'de', 'ja', 'ru']) {
      const { ctx, page } = await open({ width: w, height: h, lang });
      if (w < 1024) { await page.click('.shell-burger'); await page.waitForTimeout(450); }
      const foot = await page.evaluate(() => {
        const a = [...document.querySelectorAll('.shell-side-foot a')].map((e) => { const r = e.getBoundingClientRect(); return { text: e.textContent.trim(), href: e.getAttribute('href'), target: e.getAttribute('target'), rel: e.getAttribute('rel'), top: r.top, left: r.left, h: r.height }; });
        const part = document.querySelector('.shell-side .ft-part');
        return { a, part: part ? { top: part.getBoundingClientRect().top, text: part.textContent.trim(), href: part.querySelector('a')?.getAttribute('href') } : null };
      });
      check(`footer ${w} ${lang}: seven items in the family order, Feedback right after Help`, foot.a.length === 7 && foot.a[5].text === 'GitHub' && foot.a[0].href === 'https://hub.example.test/help' && foot.a[1].href === FB('dashboard') && foot.a[2].href === '/terms' && foot.a[3].href === '/privacy' && foot.a[4].href === '/changelog' && foot.a[5].href === 'https://github.com/navi-crwn/PayHop' && foot.a[6].href === 'https://hub.example.test/announcements', JSON.stringify(foot.a.map((x) => x.text + ' ' + x.href)));
      check(`footer ${w} ${lang}: the Feedback link opens in a new tab and has the label of the language`, foot.a[1].target === '_blank' && foot.a[1].rel === 'noopener' && foot.a[1].text === { en: 'Feedback', de: 'Feedback', ja: 'フィードバック', ru: 'Отзыв' }[lang], JSON.stringify(foot.a[1]));
      check(`footer ${w} ${lang}: stacked downward in one column, rows 28 to 32px, "Part of HEL.ink" (linked to the hub) under them`, foot.a.every((x, i) => (i === 0 || x.top > foot.a[i - 1].top) && x.left === foot.a[0].left && x.h >= 28 && x.h <= 32) && foot.part && foot.part.top > foot.a[6].top && foot.part.href === 'https://hub.example.test' && foot.part.text.includes('HEL.ink') && !foot.part.text.includes('Hop Easy Link'), JSON.stringify(foot));
      if (w < 1024) {
        const reach = await page.evaluate(() => { const s = document.querySelector('.shell-side'); s.scrollTop = s.scrollHeight; const p = document.querySelector('.shell-side .ft-part').getBoundingClientRect(); const sr = s.getBoundingClientRect(); return { top: p.top, bottom: p.bottom, sideBottom: sr.bottom, vh: innerHeight, scrolls: s.scrollHeight > s.clientHeight }; });
        check(`footer ${w} ${lang}: the drawer scrolls with the footer inside it, down to "Part of" on screen`, reach.scrolls && reach.bottom <= reach.vh + 1 && reach.bottom <= reach.sideBottom + 1 && reach.top >= 0, JSON.stringify(reach));
        check(`footer ${w} ${lang}: no sideways scroll`, (await overflowX(page)) <= 0);
      }
      await ctx.close();
    }
  }
  // ---- the Feedback link: a click opens the HOP ID form in a new tab with the right app, the screen name and the version; this page stays ----
  for (const w of [1440, 390]) {
    const { ctx, page } = await open({ width: w, height: 900 });
    await ctx.route('https://hub.example.test/**', (r) => r.fulfill({ contentType: 'text/html', body: '<title>form</title>' }));
    if (w < 1024) { await page.click('.shell-burger'); await page.waitForTimeout(450); }
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('.shell-side-foot a[href*="/feedback?"]')]);
    check(`feedback ${w}: the click opens a new tab on the hub form for payhop, from=dashboard`, tab.url() === FB('dashboard'), tab.url());
    check(`feedback ${w}: the dashboard tab stays where it was`, new URL(page.url()).pathname === '/dashboard');
    await ctx.close();
  }
  // ---- the screen name never carries an address, a query or an id: a deep link with ids still sends only the name ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/account?bill=991&token=SECRET#note-7' });
    const href = await page.getAttribute('.shell-side-foot a[href*="/feedback?"]', 'href');
    check('feedback: an address with ids, a query and a fragment sends only the screen name', href === FB('dashboard') && !/991|SECRET|note-7/.test(href), href);
    await page.click('.shell-side a[href="/split"]');
    await page.waitForTimeout(200);
    check('feedback: the name follows the screen (split) without a reload', (await page.getAttribute('.shell-side-foot a[href*="/feedback?"]', 'href')) === FB('split'));
    await ctx.close();
  }
  // ---- no hub address: none of the hub's pages is linked: Terms, Privacy, Changelog and GitHub stay ----
  {
    const { ctx, page } = await open({ width: 1440, me: { ...ME, hub_url: '' } });
    const n = await page.evaluate(() => ({ foot: document.querySelectorAll('.shell-side-foot a').length, fb: document.querySelectorAll('a[href*="/feedback"]').length }));
    check('without a hub address: four items, no Help, Feedback or Announcement link', n.foot === 4 && n.fb === 0, JSON.stringify(n));
    await ctx.close();
    const g = await open({ width: 1440, member: false, path: '/generate', me: { sso: false, signed_in: false } });
    check('feedback without a hub address: no Feedback link in the public footer', (await g.page.locator('a[href*="/feedback"]').count()) === 0);
    await g.ctx.close();
  }
  // ---- the guest: one Feedback link in the public footer, next to Help, opening in a new tab ----
  for (const [w, lang] of [[1440, 'en'], [390, 'en'], [390, 'ru'], [390, 'de']]) {
    const { ctx, page } = await open({ width: w, member: false, path: '/generate', lang });
    const f = await page.evaluate(() => {
      const all = [...document.querySelectorAll('footer.ft a[href*="/feedback"]')];
      const help = document.querySelector('footer.ft a[href$="/help"]');
      const a = all[0];
      return { n: all.length, href: a?.getAttribute('href'), target: a?.getAttribute('target'), rel: a?.getAttribute('rel'), text: a?.textContent.trim(), sameList: !!a && a.closest('ul') === help?.closest('ul'), right: a?.getBoundingClientRect().right, vw: innerWidth };
    });
    check(`guest footer ${w} ${lang}: one Feedback link in the Help group, new tab, from=generate`, f.n === 1 && f.href === FB('generate') && f.target === '_blank' && f.rel === 'noopener' && f.sameList && f.right <= f.vw, JSON.stringify(f));
    check(`guest footer ${w} ${lang}: no sideways scroll`, (await overflowX(page)) <= 0);
    await ctx.close();
  }
  // ---- Privacy: one sentence after the existing ones, in the language, linking to the hub's privacy page ----
  for (const [lang, w] of [['en', 1440], ['ru', 390], ['ja', 390]]) {
    const { ctx, page } = await open({ width: w, path: '/privacy', lang });
    const n = await page.evaluate(() => { const p = document.querySelector('#feedbackNote'); return p ? { text: p.textContent, href: p.querySelector('a')?.getAttribute('href'), last: p.parentElement.lastElementChild === p } : null; });
    check(`privacy ${w} ${lang}: the Feedback sentence is the last paragraph and links to the hub privacy page`, !!n && n.last && n.href === 'https://hub.example.test/privacy' && !n.text.includes('{link}'), JSON.stringify(n));
    check(`privacy ${w} ${lang}: no sideways scroll`, (await overflowX(page)) <= 0);
    await ctx.close();
  }
  // ---- the family colour set picker (cookie hop_palette, attribute data-palette) and its contrast ----
  {
    const ann = { id: '12', level: 'info', title: 'Planned maintenance', body: 'Sunday 02:00 UTC.', url: 'https://hel.ink/announcements/12' };
    const attrs = (page) => page.evaluate(() => ({ pal: document.documentElement.dataset.palette ?? null, theme: document.documentElement.dataset.theme }));
    const cookie = async (ctx, name) => (await ctx.cookies()).find((c) => c.name === name)?.value ?? null;
    let { ctx, page } = await open({ width: 1440, announcement: ann });
    check('palette: classic is the default: no attribute, three choices, Classic ticked', (await attrs(page)).pal === null && await page.evaluate(() => [...document.querySelectorAll('.pal-opt')].map((b) => b.dataset.pal + ':' + b.getAttribute('aria-checked')).join() === 'classic:true,mist:false,sand:false'));
    const before = await page.evaluate(() => getComputedStyle(document.querySelector('.shell-top a.btn--primary')).backgroundColor);
    await page.click('.pal-opt[data-pal="mist"]');
    const a1 = await attrs(page);
    check('palette: choosing Mist writes hop_palette=mist and data-palette="mist", and leaves data-theme alone', (await cookie(ctx, 'hop_palette')) === 'mist' && a1.pal === 'mist' && a1.theme === 'light', JSON.stringify(a1));
    await page.waitForTimeout(350);
    check('palette: the colour really changes', await page.evaluate((b) => getComputedStyle(document.querySelector('.shell-top a.btn--primary')).backgroundColor !== b, before));
    await page.reload();
    await page.waitForSelector('.shell-side', { state: 'attached' });
    check('palette: after a reload it stays (the first-paint script sets the attribute) and Mist is ticked', (await attrs(page)).pal === 'mist' && (await page.evaluate(() => document.querySelector('.pal-opt[aria-checked="true"]').dataset.pal)) === 'mist');
    await page.focus('.pal-opt[aria-checked="true"]');
    await page.keyboard.press('ArrowRight');
    await page.waitForTimeout(100);
    check('palette: the arrow keys move the choice and the focus (Mist to Sand)', (await attrs(page)).pal === 'sand' && (await page.evaluate(() => document.activeElement?.dataset?.pal)) === 'sand' && (await cookie(ctx, 'hop_palette')) === 'sand');
    await page.keyboard.press('Home');
    await page.waitForTimeout(100);
    check('palette: Home returns to Classic (the attribute is removed, the cookie says classic)', (await attrs(page)).pal === null && (await cookie(ctx, 'hop_palette')) === 'classic');
    check('palette: the picker is at the foot of the sidebar, above the links', await page.evaluate(() => { const p = document.querySelector('.pal').getBoundingClientRect(), f = document.querySelector('.shell-side-foot').getBoundingClientRect(), n = document.querySelectorAll('.shell-side .shell-nav')[1].getBoundingClientRect(); return p.top >= n.bottom - 1 && p.bottom <= f.top + 1; }));
    await ctx.close();
    for (const junk of ['purple', 'MIST', '']) {
      const c = await open({ width: 1440, cookies: [{ name: 'hop_palette', value: junk }] });
      check(`palette: a cookie of "${junk}" is classic`, (await attrs(c.page)).pal === null);
      await c.ctx.close();
    }
    // public pages stay classic (the colour set is for the dashboard in this stage)
    const pub = await open({ width: 1440, path: '/generate', member: false, cookies: [{ name: 'hop_palette', value: 'sand' }] });
    const pubBg = await pub.page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.btn--primary, .card')).backgroundColor].join());
    const pubRef = await open({ width: 1440, path: '/generate', member: false });
    check('palette: a guest page looks the same with a cookie of sand and the surface trial as without', pubBg === (await pubRef.page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.btn--primary, .card')).backgroundColor].join())), pubBg);
    await pub.ctx.close(); await pubRef.ctx.close();

    // contrast: text and the primary button, every set, light and dark
    const lum = (rgb) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]); };
    const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
    const PAIRS = [
      ['primary button', '.shell-top a.btn--primary', 'self'],
      ['heading on the page', '.page-head h1', 'body'],
      ['muted text on the page', '.page-head p', 'body'],
      ['heading on a card', '.cards .card h2', '.cards .card'],
      ['muted text on a card', '.cards .card p', '.cards .card'],
      ['current menu item', '.shell-nav a[aria-current="page"]', 'self'],
      ['menu item', '.shell-nav a:not([aria-current])', '.shell-side'],
      ['footer link', '.shell-side-foot a', '.shell-side'],
      ['link in the announcement', '#announce a', '#announce'],
      ['chip on a card', '.chip--brand', 'self'],
      ['ticked colour choice', '.pal-opt[aria-checked="true"]', 'self'],
      ['colour choice', '.pal-opt[aria-checked="false"]', '.shell-side']
    ];
    for (const [pal, scheme, bg, panel] of [['mist','light','rgb(244, 246, 252)','rgb(255, 255, 255)'],['mist','dark','rgb(13, 17, 32)','rgb(20, 26, 46)'],['sand','light','rgb(250, 246, 241)','rgb(255, 255, 255)'],['sand','dark','rgb(23, 17, 13)','rgb(31, 24, 20)']]) {
      const c = await open({ width: 1440, scheme, cookies: [{ name: 'hop_palette', value: pal }] });
      const got = await c.page.evaluate(() => [getComputedStyle(document.body).backgroundColor, getComputedStyle(document.querySelector('.cards .card')).backgroundColor]);
      check(`palette ${pal}/${scheme}: the page and card surfaces take the set's colours (no trial cookie needed)`, got[0] === bg && got[1] === panel, JSON.stringify(got));
      await c.ctx.close();
    }
    const worst = [];
    for (const pal of ['classic', 'mist', 'sand']) for (const scheme of ['light', 'dark']) {
      const depth = 'surfaces';
      const ck = [{ name: 'hop_palette', value: pal }];
      const c = await open({ width: 1440, scheme, cookies: ck, announcement: ann });
      await c.page.waitForSelector('#announce');
      const got = await c.page.evaluate((pairs) => {
        const cv = document.createElement('canvas'); cv.width = cv.height = 1;
        const g = cv.getContext('2d', { willReadFrequently: true });
        const px = (css) => { g.clearRect(0, 0, 1, 1); g.fillStyle = '#000'; g.fillStyle = css; g.fillRect(0, 0, 1, 1); return [...g.getImageData(0, 0, 1, 1).data].slice(0, 3); };
        const bgOf = (el) => { for (let e = el; e; e = e.parentElement) { const b = getComputedStyle(e).backgroundColor; if (b && !/rgba\(\s*0,\s*0,\s*0,\s*0\)|transparent/.test(b)) return b; } return getComputedStyle(document.body).backgroundColor; };
        return pairs.map(([name, sel, bgSel]) => {
          const el = document.querySelector(sel);
          if (!el) return [name, null, null];
          const bg = bgSel === 'self' ? bgOf(el) : bgSel === 'body' ? getComputedStyle(document.body).backgroundColor : bgOf(document.querySelector(bgSel));
          return [name, px(getComputedStyle(el).color), px(bg)];
        });
      }, PAIRS);
      for (const [name, fg, bg] of got) {
        if (!fg) { check(`contrast ${pal}/${depth}/${scheme}: ${name} exists`, false); continue; }
        const r = ratio(fg, bg);
        worst.push([r, `${pal}/${depth}/${scheme} ${name}`]);
        check(`contrast ${pal}/${depth}/${scheme}: ${name} ${r.toFixed(2)}:1 (at least 4.5)`, r >= 4.5);
      }
      await c.ctx.close();
    }
    worst.sort((a, b) => a[0] - b[0]);
    console.log('lowest contrast ratios: ' + worst.slice(0, 5).map(([r, n]) => `${r.toFixed(2)} ${n}`).join(' | '));
  }
  // ---- short desktop screens: the whole sidebar can be reached (it scrolls by itself when it does not fit) ----
  for (const [w, h] of [[1440, 900], [1280, 720], [1280, 600]]) {
    const { ctx, page } = await open({ width: w, height: h });
    const r = await page.evaluate(() => {
      const s = document.querySelector('.shell-side');
      const fits = s.scrollHeight <= s.clientHeight;
      s.scrollTop = s.scrollHeight;
      const p = document.querySelector('.shell-side .ft-part').getBoundingClientRect(), sr = s.getBoundingClientRect();
      const a = document.querySelector('.shell-side-foot a:last-child, .shell-side-foot li:last-child a').getBoundingClientRect();
      return { fits, scrolls: getComputedStyle(s).overflowY, partBottom: p.bottom, sideBottom: sr.bottom, partTop: p.top, sideTop: sr.top, vh: innerHeight, annBottom: a.bottom };
    });
    check(`short screen ${w}x${h}: the sidebar scrolls by itself if needed and "Part of" ends inside it and on screen`, (r.fits || r.scrolls === 'auto') && r.partBottom <= r.sideBottom + 1 && r.partBottom <= r.vh && r.partTop >= r.sideTop && r.annBottom <= r.partTop + 1, JSON.stringify(r));
    await ctx.close();
  }
  // ---- dashboard: deleting a method another tab already deleted removes the row; a lost sign-in says so ----
  {
    const { ctx, page } = await open({ width: 1440 });
    await page.waitForSelector('#methods .srows li');
    await page.route('**/api/v1/saved', (r) => r.fulfill({ json: { ...SAVED, methods: [] } }));
    await page.route('**/api/v1/methods/1', (r) => r.fulfill({ status: 404, json: { error: 'not_found' } }));
    await page.click('#methods .srows li button');
    await page.click('#confirmDelete');
    await page.waitForTimeout(300);
    const rows = await page.locator('#methods .srows li').count(), alerts = await page.locator('#dashErr').count();
    check('dashboard: a method already deleted elsewhere disappears without an error', rows === 0 && alerts === 0, JSON.stringify({ rows, alerts }));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ width: 1440 });
    await page.waitForSelector('#methods .srows li');
    await page.route('**/api/v1/methods/1', (r) => r.fulfill({ status: 401, json: { error: 'signin' } }));
    await page.click('#methods .srows li button');
    await page.click('#confirmDelete');
    const txt = await page.locator('#dashErr').textContent({ timeout: 3000 }).catch(() => '');
    check('dashboard: a delete after the sign-in ran out asks to refresh it, and never says "Could not save"', txt.includes('sign-in needs refreshing') && !txt.includes('save'), txt);
    await ctx.close();
  }
  // ---- split a bill: an item nobody shares any more asks to choose who shares it ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/split', member: false });
    for (const n of ['Ana', 'Budi']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.fill('#newItem', 'Pizza'); await page.fill('#newPrice', '10.00'); await page.click('#addItem');
    await page.locator('.who-t button', { hasText: 'Ana' }).click();
    await page.locator('.person', { hasText: 'Ana' }).locator('button').click();
    const txt = await page.textContent('#result');
    check('split: an item nobody shares says to choose who shares it, not to add people and items', txt.includes('Choose who shares each item'), txt);
    await ctx.close();
  }
  // ---- split a bill: the only person has no remove button that would do nothing ----
  {
    const { ctx, page } = await open({ width: 390, path: '/split', member: false });
    await page.fill('#newPerson', 'Ana'); await page.click('#addPerson');
    const one = await page.locator('#people .person button').count();
    await page.fill('#newPerson', 'Budi'); await page.click('#addPerson');
    const two = await page.locator('#people .person button').count();
    check('split: one person has no remove button, two people have one each', one === 0 && two === 2, JSON.stringify({ one, two }));
    await ctx.close();
  }
  // ---- split a bill: the example bill is never kept on the device, even with keeping on ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/split', member: false });
    await page.check('#keepDraft');
    await page.click('#exampleBtn');
    await page.waitForSelector('#exampleClear');
    const kept = await page.evaluate(() => localStorage.getItem('payhop-split-draft'));
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#keepDraft');
    const people = await page.locator('#people .person').count();
    check('split: the example bill is not written to the device and does not come back after a reload', kept === null && people === 0, JSON.stringify({ kept, people }));
    await ctx.close();
  }
  // ---- a hub of your own: every hub page and the family list point there, nothing at hel.ink ----
  for (const member of [true, false]) {
    const own = { ...(member ? ME : GUEST), family: [{ slug: 'hub', url: 'https://hub.example.test' }, { slug: 'linkhop', url: 'https://go.example.test' }] };
    const { ctx, page } = await open({ width: 1440, path: member ? '/dashboard' : '/', member, me: own });
    const all = await page.evaluate(() => [...document.querySelectorAll('a')].map((a) => a.href));
    const want = member ? ['help', 'announcements'] : ['help', 'contact', 'status', 'security'];
    check(`own hub, ${member ? 'dashboard' : 'public pages'}: hub pages at the hub, no link to hel.ink`, want.every((p) => all.includes('https://hub.example.test/' + p)) && !all.some((h) => /(^|\.)hel\.ink$/.test(new URL(h).hostname)), JSON.stringify(all.filter((h) => h.includes('hel.ink'))));
    check(`own hub, ${member ? 'dashboard' : 'public pages'}: only the apps this hub has`, (member
      ? all.includes('https://hub.example.test/apps/linkhop') && !all.some((h) => h.endsWith('/apps/pixelhop'))
      : all.includes('https://go.example.test/') && (await page.locator('.fam .tile').count()) === 1));
    await ctx.close();
  }
  { // the public family is as it was
    const { ctx, page } = await open({ width: 1440, path: '/', member: false, me: { ...GUEST, hub_url: 'https://hub.hel.ink' } });
    const all = await page.evaluate(() => [...document.querySelectorAll('a')].map((a) => a.href));
    check('public family: the five links stay on hel.ink and all apps are listed', ['help', 'contact', 'status', 'security'].every((p) => all.includes('https://hel.ink/' + p)) && (await page.locator('.fam .tile').count()) === 5);
    await ctx.close();
  }
  { // two tiles on a phone sit side by side; the fifth of five still fills its row
    for (const [family, want] of [[[{ slug: 'linkhop', url: 'https://go.example.test' }, { slug: 'filehop', url: 'https://file.example.test' }], 'side by side'], [undefined, 'last one wide']]) {
      const { ctx, page } = await open({ width: 390, path: '/', member: false, me: { ...GUEST, family } });
      const b = await page.evaluate(() => [...document.querySelectorAll('.fam .tile')].map((e) => { const r = e.getBoundingClientRect(); return { y: Math.round(r.y), w: Math.round(r.width) }; }));
      check(`home family 390: ${want}`, family ? b.length === 2 && b[0].y === b[1].y : b.length === 5 && b[4].w > b[0].w * 1.8, JSON.stringify(b));
      await ctx.close();
    }
  }
  // ---- the dashboard tab follows the address, and signing in comes back to it ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/account#history' });
    check('tab: /account#history opens the history', (await page.getAttribute('#tab-history', 'aria-selected')) === 'true' && page.url().endsWith('/dashboard#history'), page.url());
    await page.click('.shell-side a[href="/dashboard"][aria-current]');
    check('tab: "Dashboard" in the sidebar goes back to the first tab, with the address', (await page.getAttribute('#tab-methods', 'aria-selected')) === 'true' && !page.url().includes('#history'), page.url());
    await ctx.close();
    for (const p of ['/dashboard#history', '/account#history']) {
      const g = await open({ width: 390, path: p, member: false });
      const links = await g.page.evaluate(() => [...document.querySelectorAll('#signin, #guestSignin')].map((a) => a.getAttribute('href')));
      check(`tab: Sign in on ${p} returns to it`, links.length === 2 && links.every((h) => h.includes(encodeURIComponent('/dashboard#history'))), JSON.stringify(links));
      await g.ctx.close();
    }
    const st = await browser.newContext(); const sp = await st.newPage(); let asked = '';
    await sp.route('**/api/v1/me', (r) => r.fulfill({ json: { ...GUEST, stale: true } }));
    await sp.route('**/auth/sso?**', (r) => { asked = r.request().url(); return r.fulfill({ body: 'hub' }); });
    await sp.goto(BASE + '/dashboard#history'); await sp.waitForURL('**/auth/sso?**');
    check('tab: the quiet sign-in check keeps it too', new URL(asked).searchParams.get('next') === '/dashboard#history', asked);
    await st.close();
  }
  // ---- full lists and long history ----
  for (const width of [1440, 390]) {
    const bills = Array.from({ length: 45 }, (_, i) => ({ id: 45 - i, format: 'epc', receiver: 'Bill ' + (45 - i), amount: '10.00', currency: 'EUR', payload: 'x', note: '', created_at: 1760000000 }));
    const { ctx, page } = await open({ width, path: '/dashboard#history' });
    await page.unroute('**/api/v1/saved');
    let del = 0;
    await page.route('**/api/v1/saved', (r) => r.fulfill({ json: { ...SAVED, bills, methods_total: 20, bills_total: 200 } }));
    await page.route('**/api/v1/bills/*', (r) => { del++; return r.fulfill({ status: 429, headers: { 'Retry-After': '42' }, json: { error: 'rate_limited', retry_after: 42 } }); });
    await page.reload(); await page.waitForSelector('#moreBills');
    const rows = () => page.locator('#history .srows > li').count();
    const a = await rows(); await page.click('#moreBills'); const b = await rows();
    const focus = await page.evaluate(() => document.activeElement?.textContent.includes('Bill 25'));
    await page.click('#moreBills'); const c = await rows();
    check(`history ${width}: 20 bills, then 20 more, then the rest; the focus moves to the first new one`, a === 20 && b === 40 && c === 45 && focus && (await page.locator('#moreBills').count()) === 0, JSON.stringify({ a, b, c, focus }));
    check(`history ${width}: a full history says what happens next`, (await page.textContent('#billsFull')).includes('200') && (await overflowX(page)) <= 0);
    page.on('dialog', (d) => d.accept());
    await page.locator('#history .srows > li button').last().click();
    const yes = page.locator('dialog[open] .btn').last(); if (await yes.count()) await yes.click();
    await page.waitForSelector('#dashErr');
    check(`history ${width}: too many changes says how long to wait and keeps the row`, del === 1 && (await page.textContent('#dashErr')).includes('42') && (await rows()) === 45, await page.textContent('#dashErr'));
    await page.click('#tab-methods');
    check(`methods ${width}: a full list says so`, (await page.textContent('#methodsFull')).includes('20'));
    await ctx.close();
  }
  // ---- a save whose answer got lost: pressing Save again sends the same key, a later save a new one ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/generate' });
    const keys = [];
    await page.route('**/api/v1/bills', (r) => {
      keys.push(r.request().headers()['idempotency-key']);
      if (keys.length === 1) return r.abort('timedout');
      if (keys.length === 2) return r.fulfill({ status: 504, body: 'gateway timeout' });
      return r.fulfill({ status: 201, json: { id: 1 } });
    });
    await page.locator('button', { hasText: 'EU bank transfer' }).first().click();
    await page.fill('#f_name', 'Ana'); await page.fill('#f_iban', 'GB82WEST12345698765432');
    await page.waitForSelector('#consentBill', { state: 'attached' });
    await page.evaluate(() => { document.querySelector('#consentBill').closest('details').open = true; });
    for (let i = 0; i < 4; i++) {
      await page.check('#consentBill');
      await page.click('#saveBill');
      await page.waitForTimeout(200);
    }
    check('save: the same key until there is an answer, then a new one', keys.length === 4 && /^[0-9a-f]{32}$/.test(keys[0]) && keys[0] === keys[1] && keys[1] === keys[2] && keys[3] !== keys[0], JSON.stringify(keys));
    await ctx.close();
  }
  // ---- what is shown above a code belongs to that code: nothing of the receiver before it ----
  for (const width of [1440, 390]) {
    const A = 'So11111111111111111111111111111111111111112', B = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v', TOKEN = 'Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB';
    const methods = [
      { id: 1, format: 'solana', label: '', values: { recipient: A, label: 'Alice', splToken: TOKEN }, created_at: 1, consent_at: 1 },
      { id: 2, format: 'solana', label: 'Bob wallet', values: { recipient: B }, created_at: 1, consent_at: 1 },
      { id: 3, format: 'epc', label: 'Ana bank', values: { name: 'Ana Maria', iban: 'GB82WEST12345698765432', bic: 'WESTGB22' }, created_at: 1, consent_at: 1 },
      { id: 4, format: 'epc', label: 'Bo bank', values: { name: 'Bo Li', iban: 'FR1420041010050500013M02606' }, created_at: 1, consent_at: 1 },
      { id: 5, format: 'solana', label: 'Mixed up', values: { recipient: B, label: 'Alice' }, created_at: 1, consent_at: 1 }];
    const { ctx, page } = await open({ width, path: '/generate' });
    await page.unroute('**/api/v1/saved');
    await page.route('**/api/v1/saved', (r) => r.fulfill({ json: { ...SAVED, methods } }));
    await page.reload(); await page.waitForSelector('#useSaved', { state: 'attached' });
    await page.evaluate(() => { document.querySelector('#saveCard').open = true; });
    await page.selectOption('#useSaved', '1');
    await page.fill('#f_amount', '1.5'); await page.fill('#f_message', 'rent for Alice'); await page.fill('#saveLabel', 'Alice again');
    await page.check('#consentMethod'); await page.check('#consentBill'); await page.check('#confirm');
    await page.selectOption('#useSaved', '2');
    const card = await page.textContent('#qrBox') + await page.textContent('#who'), code = await page.textContent('#payload');
    const left = await page.evaluate(() => ['saveLabel', 'f_label', 'f_splToken', 'f_amount', 'f_message'].map((i) => document.getElementById(i).value).join('') + ['consentMethod', 'consentBill', 'confirm'].filter((i) => document.getElementById(i).checked).join());
    check(`receiver ${width}: Bob's code says nothing of Alice`, code === 'solana:' + B && !/Alice|1\.5/.test(card) && left === '', JSON.stringify({ code, card, left }));
    // more than a QR code holds: say so, and never leave the code from before on the screen
    await page.fill('#f_label', '\u{1F355}'.repeat(80)); await page.fill('#f_message', '\u{1F355}'.repeat(140)); await page.waitForTimeout(100);
    check(`receiver ${width}: a text too long for a code says so and shows no code`, (await page.locator('#payload').count()) === 0 && /too long/.test(await page.textContent('main')));
    // the sample's phone number does not become the account behind a real name
    await page.click('[data-fmt=promptpay]'); await page.click('#sampleBtn'); await page.fill('#f_name', 'Somchai');
    check(`receiver ${width}: a name typed over the sample does not keep the sample's phone number`, (await page.inputValue('#f_phone')) === '' && (await page.inputValue('#f_amount')) === '' && (await page.inputValue('#f_name')) === 'Somchai' && (await page.locator('#payload').count()) === 0);
    await page.goto(BASE + '/dashboard'); await page.waitForSelector('#methods .srows li');
    check(`receiver ${width}: the dashboard asks to check a name that is on two addresses`, (await page.locator('#methods .doubt').count()) === 2 && (await overflowX(page)) <= 0);
    // split: the card names the receiver in the code, and another payer starts with an empty form
    await page.goto(BASE + '/split'); await page.waitForSelector('#newPerson');
    for (const n of ['Ana', 'Budi', 'Citra']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.selectOption('#cur', 'EUR');
    await page.fill('#newItem', 'Pizza'); await page.fill('#newPrice', '30'); await page.click('#addItem');
    await page.waitForSelector('#splitSaved'); await page.selectOption('#splitSaved', '3');
    const one = await page.textContent('#qrList');
    await page.selectOption('#splitSaved', '4');
    const two = await page.textContent('#qrList'), bic = await page.inputValue('#m_bic');
    check(`split ${width}: every card names who the code pays, and changes with the method`, one.includes('Ana Maria') && two.includes('Bo Li') && !two.includes('Ana Maria') && bic === '', JSON.stringify({ one, two, bic }));
    await page.selectOption('#payer', { label: 'Budi' }); await page.waitForTimeout(100);
    check(`split ${width}: with another payer the account of the first one is gone`, (await page.inputValue('#m_iban')) === '' && (await page.locator('#qrList').count()) === 0);
    await ctx.close();
  }
  // ---- the sign-in ran out while the page was open: refresh it in another tab, nothing typed is lost ----
  for (const width of [1440, 390]) {
    const { ctx, page } = await open({ width, path: '/generate' });
    let live = false, saves = 0;
    await page.route('**/api/v1/bills', (r) => (live ? (saves++, r.fulfill({ status: 201, json: { id: 1 } })) : r.fulfill({ status: 401, json: { error: 'signin' } })));
    await page.click('[data-fmt=epc]'); await page.fill('#f_name', 'Ana'); await page.fill('#f_iban', 'GB82WEST12345698765432'); await page.fill('#f_amount', '12');
    await page.evaluate(() => { document.querySelector('#saveCard').open = true; });
    await page.check('#consentBill'); await page.click('#saveBill'); await page.waitForSelector('.signin-again a');
    const a = await page.evaluate(() => { const e = document.querySelector('.signin-again a'); return { href: e.getAttribute('href'), target: e.target }; });
    await ctx.route('**/auth/sso?**', (r) => r.fulfill({ body: 'hub', contentType: 'text/html' }));
    // back too early (still a guest): the page stays as it is
    await page.unroute('**/api/v1/me'); await page.route('**/api/v1/me', (r) => r.fulfill({ json: live ? ME : { ...GUEST, stale: true } }));
    const [tab] = await Promise.all([ctx.waitForEvent('page'), page.click('.signin-again a')]); await tab.close();
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForTimeout(200);
    const early = (await page.locator('.signin-again').count()) === 1 && (await page.inputValue('#f_amount')) === '12' && (await page.locator('.shell-side').count()) === 1;
    live = true;
    await page.evaluate(() => window.dispatchEvent(new Event('focus'))); await page.waitForFunction(() => !document.querySelector('.signin-again'));
    await page.click('#saveBill'); await page.waitForSelector('#saveMsg.hint');
    check(`open page ${width}: the sign-in is refreshed in a new tab and the form is still there`, a.target === '_blank' && a.href.startsWith('/auth/sso?back=1') && early && saves === 1 && (await page.inputValue('#f_iban')) === 'GB82WEST12345698765432', JSON.stringify({ a, early, saves }));
    // moving to the page inside the app with a session that ran out: the save card says so, not three dots for ever
    await page.goto(BASE + '/split'); await page.waitForSelector('#newPerson');
    await ctx.close();
    const o = await open({ width, path: '/changelog' });
    await o.page.unroute('**/api/v1/saved'); await o.page.route('**/api/v1/saved', (r) => r.fulfill({ status: 401, json: { error: 'signin' } }));
    await o.page.evaluate(() => document.querySelector('a[href="/generate"]').click()); await o.page.waitForSelector('#savedErr', { state: 'attached' });
    check(`open page ${width}: a list that cannot be read says why`, (await o.page.textContent('#savedErr')).includes('sign-in needs refreshing'));
    await o.ctx.close();
  }
  // ---- split a bill: the example with your own people is your bill, and is kept ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/split', member: false });
    await page.check('#keepDraft'); await page.click('#exampleBtn'); await page.waitForSelector('#exampleClear');
    await page.fill('#newPerson', 'Dewi'); await page.click('#addPerson');
    await page.reload({ waitUntil: 'load' }); await page.waitForSelector('#people .person');
    check('split: a changed example is kept like any bill, without the sample account', (await page.locator('#people .person').count()) === 4 && !(await page.evaluate(() => localStorage.getItem('payhop-split-draft'))).includes('DE89'));
    await ctx.close();
  }
  // ---- the privacy page sends people to the hub this PayHop is connected to ----
  for (const [name, me, link] of [
    ['own hub', GUEST, 'https://hub.example.test/contact'],
    ['public hub', { ...GUEST, hub_url: 'https://hub.hel.ink' }, 'https://hel.ink/contact'],
    ['no hub', { sso: false, signed_in: false, version: '0.0.7' }, null]]) {
    const { ctx, page } = await open({ width: 390, path: '/privacy', member: false, me });
    await page.waitForSelector('#dataContact');
    const got = await page.evaluate(() => { const e = document.querySelector('#dataContact'), a = e.querySelector('a'); return { text: e.textContent, href: a?.getAttribute('href') ?? null }; });
    check(`privacy, ${name}: names that hub`, got.href === link && !got.text.includes('{') && (link ? got.text.includes(new URL(link).host) : got.text.includes('whoever runs this site')) && (name === 'public hub' || !/hel\.ink/.test(got.text)) && (await overflowX(page)) <= 0, JSON.stringify(got));
    await ctx.close();
  }
  for (const lang of LANGS) {
    const { ctx, page } = await open({ width: 390, lang, path: '/', member: false });
    await page.waitForFunction((l) => document.documentElement.lang === l, lang);
    const cap = await page.textContent('.sc-honest .cap');
    check(`home ${lang}: the wallet count is out of nine`, /9/.test(cap) && !/[6{]/.test(cap) && (await overflowX(page)) <= 0, cap);
    await ctx.close();
  }
  // ---- the picture people send: every line under the code is on it whole, with the real fonts ----
  const RECORD = () => {
    window.__drawn = [];
    const put = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (s, x, y) {
      const w = this.measureText(s).width;
      window.__drawn.push({ s, fits: x - w / 2 >= 0 && x + w / 2 <= this.canvas.width && y + 6 <= this.canvas.height, w: Math.round(w), W: this.canvas.width });
      return put.apply(this, arguments);
    };
  };
  for (const lang of LANGS) {
    const { ctx, page } = await open({ width: 1024, lang, path: '/terms', member: false });
    await page.addInitScript(RECORD);
    await page.goto(BASE + '/generate', { waitUntil: 'load' });
    await page.waitForSelector('[data-fmt=paypal]');
    const seen = [];
    for (const [fmt, fields, amount] of [
      ['paypal', { user: 'ana', amount: '12500' }, '12500.00 USD'],
      ['paypal', { user: 'Wwwwwwwwwwwwwwwwwwww', amount: '99999999999.99' }, '99999999999.99 USD'],
      ['promptpay', { name: 'สมชาย ใจดีมากที่สุดในโลกและนามสกุลยาวมาก', phone: '0812345678', amount: '12500' }, '12500.00 THB'],
      ['upi', { vpa: 'ana@bank', name: 'محمد عبد الرحمن بن عبد العزيز آل سعود', amount: '99999999999.99' }, '99999999999.99 INR']]) {
      await page.click(`[data-fmt=${fmt}]`);
      for (const [k, v] of Object.entries(fields)) await page.fill('#f_' + k, v);
      await page.check('#confirm');
      await page.evaluate(() => { window.__drawn = []; });
      await Promise.all([page.waitForEvent('download'), page.click('#dl')]);
      const drawn = await page.evaluate(() => window.__drawn);
      const flat = (s) => s.replace(/\s+/g, ''), all = flat(drawn.map((d) => d.s).join(''));
      if (!drawn.every((d) => d.fits) || !drawn.some((d) => d.s.includes(amount)) || !all.includes(flat(fields.name ?? fields.user))) seen.push(fmt + ' ' + JSON.stringify(drawn));
    }
    check(`picture ${lang}: the name, the amount and every line under the code are on it whole`, seen.length === 0, seen.join(' | '));
    // the picture with every code of a split bill
    await page.evaluate(() => document.querySelector('a[href="/split"]').click()); await page.waitForSelector('#newPerson');
    for (const n of ['Wolfeschlegelsteinhausenbergerdorff Karl', 'Александра Константинопольская-Ильина']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.selectOption('#cur', 'USD'); await page.fill('#newItem', 'x'); await page.fill('#newPrice', '9999999999.99'); await page.click('#addItem');
    await page.locator('.method-box [role=radio]', { hasText: 'PayPal' }).click(); await page.fill('#m_user', 'ana');
    await page.evaluate(() => { window.__drawn = []; });
    await Promise.all([page.waitForEvent('download'), page.click('#downloadAll')]);
    const sheet = await page.evaluate(() => window.__drawn), due = await page.textContent('#qrList .amt2'), total = await page.textContent('.tot .num');
    const has = (s) => sheet.some((d) => d.s.includes(s)) || sheet.map((d) => d.s).join(' ').replace(/\s+/g, ' ').includes(s.replace(/\s+/g, ' '));
    check(`picture ${lang}: the one with every code has the total and each amount whole`, sheet.every((d) => d.fits) && has(due) && has(total), JSON.stringify({ due, total, sheet }));
    await ctx.close();
  }
  // ---- what is typed before the server has said who is signed in stays, and so does the cursor ----
  for (const width of [1440, 390]) {
    const { ctx, page } = await open({ width, path: '/terms' });
    let answer;
    await page.unroute('**/api/v1/me');
    await page.route('**/api/v1/me', async (r) => { await new Promise((go) => { answer = go; }); await r.fulfill({ json: ME }); });
    await page.goto(BASE + '/generate', { waitUntil: 'load' }); await page.waitForSelector('#f_user');
    await page.click('#f_user'); await page.keyboard.type('anas'); answer(); await page.waitForSelector('.shell-side', { state: 'attached' });
    await page.keyboard.type('ouza');
    const user = await page.inputValue('#f_user');
    await page.goto(BASE + '/split', { waitUntil: 'load' }); await page.waitForSelector('#newPerson');
    await page.fill('#newPerson', 'Ana'); await page.click('#addPerson'); await page.fill('#newPerson', 'Bu'); answer(); await page.waitForSelector('.shell-side', { state: 'attached' });
    await page.keyboard.type('di');
    const next = await page.inputValue('#newPerson'), people = await page.locator('#people .person').count();
    check(`slow sign-in ${width}: the form and the cursor stay when the dashboard frame appears`, user === 'anasouza' && next === 'Budi' && people === 1, JSON.stringify({ user, next, people }));
    await ctx.close();
  }
  // ---- leaving a page of the app and coming back: the form is as it was; a reload starts empty ----
  for (const member of [true, false]) {
    const { ctx, page } = await open({ width: 1024, path: '/generate', member });
    const to = async (p, sel) => { await page.evaluate((h) => document.querySelector(`a[href="${h}"]`).click(), p); await page.waitForSelector(sel, { state: 'attached' }); };
    await page.click('[data-fmt=epc]'); await page.fill('#f_name', 'Ana'); await page.fill('#f_iban', 'RS35260005601001611379'); await page.fill('#f_amount', '12');
    await page.check('#confirm');
    await to('/split', '#newPerson');
    for (const n of ['Ana', 'Budi']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.fill('#newItem', 'Pizza'); await page.fill('#newPrice', '30'); await page.click('#addItem'); await page.fill('#m_user', 'ana');
    await to('/privacy', '#dataContact');
    await page.goBack(); await page.waitForSelector('#newPerson');
    const split = { people: await page.locator('#people .person').count(), user: await page.inputValue('#m_user'), codes: await page.locator('#qrList .mini-qr').count() };
    await page.fill('#newPerson', 'Citra'); await page.click('#addPerson'); // a new id, not one that is there already
    split.after = await page.locator('#people .person').count();
    await to('/generate', '#f_iban');
    const gen = { iban: await page.inputValue('#f_iban'), amount: await page.inputValue('#f_amount'), confirmed: await page.isChecked('#confirm') };
    await page.reload(); await page.waitForSelector('#formCard');
    const fresh = (await page.locator('#f_iban').count()) === 0;
    check(`back to the form, ${member ? 'signed in' : 'guest'}: nothing typed is lost inside the app, and a reload forgets it`, split.people === 2 && split.user === 'ana' && split.codes === 1 && split.after === 3 && gen.iban === 'RS35260005601001611379' && gen.amount === '12' && !gen.confirmed && fresh, JSON.stringify({ split, gen, fresh }));
    await ctx.close();
  }
  { // "Try a sample" on the home page does not write over a form somebody filled in
    const { ctx, page } = await open({ width: 1024, path: '/generate', member: false });
    await page.fill('#f_user', 'anasouza');
    await page.evaluate(() => document.querySelector('a.brand').click()); await page.waitForSelector('#sampleLine a'); await page.click('#sampleLine a'); await page.waitForSelector('#f_user');
    await page.waitForTimeout(200);
    const own = await page.inputValue('#f_user');
    await page.fill('#f_user', ''); await page.evaluate(() => document.querySelector('a.brand').click()); await page.waitForSelector('#sampleLine a'); await page.click('#sampleLine a');
    const sample = await page.waitForSelector('#sampleBadge', { timeout: 3000 }).then(() => true, () => false);
    check('home sample: leaves a filled form alone and fills an empty one', own === 'anasouza' && sample, JSON.stringify({ own, sample }));
    await ctx.close();
  }
  // ---- a one-time QRIS: the warning stays with an amount, and Split a bill says it too ----
  for (const width of [1440, 390]) {
    const { ctx, page } = await open({ width, path: '/generate', member: false });
    await page.click('[data-fmt=qris]'); await page.fill('#f_qris', ONE_TIME);
    const before = await page.textContent('.warns');
    await page.fill('#f_amount', '20000');
    const typed = await page.textContent('.warns');
    await page.goto(BASE + '/split'); await page.waitForSelector('#newPerson');
    for (const n of ['Ana', 'Budi', 'Citra']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.selectOption('#cur', 'IDR'); await page.fill('#newItem', 'Sate'); await page.fill('#newPrice', '60000'); await page.click('#addItem');
    await page.fill('#m_qris', ONE_TIME); await page.waitForSelector('#qrList');
    const notes = await page.locator('#codeNotes li').allTextContents();
    check(`one-time QRIS ${width}: said without an amount, with one, and once in Split a bill`, [before, typed, notes[1] ?? ''].every((s) => s.includes('one-time QRIS')) && typed.includes('already had an amount') && notes.length === 2 && (await overflowX(page)) <= 0, JSON.stringify({ before, typed, notes }));
    // more than can be counted: the page says that, not "add a person"
    await page.fill('#tax', '9999999999999999');
    const tax = await page.textContent('#result');
    await page.evaluate(() => {
      const people = [{ id: 'p1', name: 'Ana' }, { id: 'p2', name: 'Budi' }], items = Array.from({ length: 200 }, (_, i) => ({ id: 'i' + (i + 3), name: 'x', price: '9999999999999', shares: [] }));
      localStorage.setItem('payhop-split-keep', '1'); localStorage.setItem('payhop-split-draft', JSON.stringify({ v: 1, people, items, tax: '999', tip: '', currency: 'IDR', payerId: 'p1', roundTo: '0', method: 'qris' }));
    });
    await page.reload(); await page.waitForSelector('#result');
    const sum = await page.textContent('#result');
    check(`split ${width}: a tax or a total that is too large says so`, /highlighted/.test(tax) && /too large/.test(sum), JSON.stringify({ tax, sum }));
    await ctx.close();
  }
  // ---- offline: after one visit every page opens without a connection, and a code can still be made ----
  {
    const { ctx, page } = await open({ width: 390, path: '/', lang: 'id', member: false });
    const active = await page.evaluate(() => Promise.race([navigator.serviceWorker.ready.then((r) => r.active?.state ?? 'none'), new Promise((r) => setTimeout(() => r('no worker'), 10000))]));
    check('offline: the service worker is installed', active === 'activated' || active === 'activating', active);
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 5000 }).catch(() => {});
    await ctx.setOffline(true);
    const opened = [];
    for (const p of ['/split', '/dashboard', '/terms', '/generate']) opened.push(await page.goto(BASE + p).then(() => page.waitForSelector('main h1', { timeout: 5000 })).then((h) => h.textContent()).catch((e) => 'FAILED ' + e.message.slice(0, 60)));
    check('offline: pages open, in the language of the person', opened.every((h) => h && !h.startsWith('FAILED')) && opened[0] === JSON.parse(readFileSync(new URL('../web/src/lib/i18n/id.json', import.meta.url), 'utf8'))['split.title'], JSON.stringify(opened));
    if (!opened[3].startsWith('FAILED')) {
      await page.click('[data-fmt=paypal]'); await page.fill('#f_user', 'ana'); await page.fill('#f_amount', '12'); await page.check('#confirm');
      const file = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('#dl')]).then(([d]) => d.suggestedFilename()).catch((e) => e.message);
      check('offline: a code can be made and downloaded', /\.png$/.test(file), file);
    }
    await ctx.close();
  }
  // ---- a new release: it shows at the first visit, also while the worker of the old one is still there, and nothing about an account is kept ----
  {
    const TYPES = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.txt': 'text/plain' };
    const dist = join(root, 'web', 'dist');
    let release = 'A', hang = false;
    const old = new Set();
    const server = createServer((q, res) => { // web/dist as the Go server gives it; release B has another page, another theme.js and another file name
      if (hang) return; // the connection stands and nothing comes back
      const path = new URL(q.url, 'http://x').pathname;
      const say = (type, body, cache = 'no-cache') => res.writeHead(200, { 'content-type': type, 'cache-control': cache }).end(body);
      if (path === '/api/v1/me') return say('application/json', JSON.stringify(ME), 'no-store');
      if (path === '/api/v1/saved') return say('application/json', JSON.stringify(SAVED), 'no-store');
      if (path.startsWith('/api/')) return say('application/json', '{"item":null}', 'no-store');
      const main = readFileSync(join(dist, 'index.html'), 'utf8').match(/\/assets\/index-[\w-]+\.js/)[0], renamed = main.replace('.js', 'B.js');
      const b = release === 'B', file = b && path === renamed ? main : path;
      if (b && path === main) { old.add(path); return res.writeHead(404).end(); } // the old build is gone from the server
      if (path === '/theme.js') return say(TYPES['.js'], readFileSync(join(dist, path), 'utf8') + `;window.__theme='${release}';`);
      if (path === '/sw.js') { const w = readFileSync(join(dist, path), 'utf8'); return say(TYPES['.js'], b ? w.replace(/payhop-\w+/, 'payhop-releaseB').replace(main, renamed) : w); }
      if (extname(file) && existsSync(join(dist, file))) return say(TYPES[extname(file)] ?? 'application/octet-stream', readFileSync(join(dist, file)), /^\/(assets|hop-assets)\//.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache');
      if (extname(path)) return res.writeHead(404).end();
      const html = readFileSync(join(dist, 'index.html'), 'utf8');
      return say('text/html', (b ? html.replace(main, renamed) : html).replace('<head>', `<head><meta name="release" content="${release}">`));
    });
    await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
    const url = `http://127.0.0.1:${server.address().port}`;
    const ctx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const seen = (p) => p.evaluate(async () => ({ page: document.querySelector('meta[name=release]')?.content, theme: window.__theme, h1: !!document.querySelector('main h1'), caches: (await caches.keys()).filter((k) => k.startsWith('payhop-')) }));
    let page = await ctx.newPage();
    await page.goto(url + '/dashboard'); await page.waitForSelector('#methods .srows li');
    await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 10000 }).catch(() => {});
    await page.goto(url + '/dashboard'); await page.waitForSelector('#methods .srows li');
    const a = await seen(page);
    const kept = await page.evaluate(async () => { const out = []; for (const k of await caches.keys()) { const c = await caches.open(k); for (const r of await c.keys()) { const body = await (await c.match(r)).text(); if (/^\/(api|auth|hop)\//.test(new URL(r.url).pathname) || body.includes('helena@example.test')) out.push(r.url); } } return out; });
    check('offline worker: the cache holds files of the app and nothing about the account', a.caches.length === 1 && kept.length === 0, JSON.stringify({ a, kept }));
    hang = true;
    const slow = await ctx.newPage(), from = Date.now();
    await slow.goto(url + '/split', { timeout: 12000 }).catch(() => {});
    const form = await slow.waitForSelector('#newPerson', { timeout: 3000 }).then(() => Date.now() - from).catch(() => 0);
    check('a connection that hangs: Split a bill opens from the stored copy in about 4 seconds', form > 0 && form < 7000 && (await slow.evaluate(() => window.__theme).catch(() => '')) === 'A', String(form));
    await slow.goto(url + '/dashboard', { timeout: 12000 }).catch(() => {});
    check('a connection that hangs: the dashboard says that PayHop does not answer', await slow.waitForSelector('#offlineDash', { timeout: 9000 }).then(() => true).catch(() => false));
    await slow.close();
    hang = false; server.closeAllConnections();
    release = 'B';
    await page.goto(url + '/dashboard'); await page.waitForSelector('main h1', { timeout: 5000 }).catch(() => {});
    const first = await seen(page);
    check('new release: the first visit shows its page and its scripts', first.page === 'B' && first.theme === 'B' && first.h1, JSON.stringify(first));
    for (let i = 0; i < 60 && !(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration())?.waiting)); i++) await page.waitForTimeout(250); // the browser looks for a new worker by itself
    await page.close();
    page = await ctx.newPage();
    await page.goto(url + '/split'); await page.waitForTimeout(500); await page.goto(url + '/split'); await page.waitForSelector('main h1');
    let after = await seen(page);
    for (let i = 0; i < 20 && after.caches.length !== 1; i++) { await page.waitForTimeout(250); after = await seen(page); }
    check('new release: when the old pages are closed, its worker takes over and the old files go', JSON.stringify(after.caches) === '["payhop-releaseB"]', JSON.stringify(after));
    await ctx.setOffline(true);
    server.closeAllConnections(); server.close();
    await page.goto(url + '/generate'); const off = await page.waitForSelector('main h1', { timeout: 5000 }).then(() => seen(page)).catch((e) => ({ err: e.message.slice(0, 80) }));
    check('new release: offline shows the new one too', off.page === 'B' && off.h1, JSON.stringify(off));
    await ctx.close();
  }
  // ---- signed out in the meantime: a page the Back button restores must not show the account again ----
  {
    const { ctx, page } = await open({ width: 1100 });
    await page.waitForSelector('#methods .srows li');
    const back = () => page.evaluate(() => { window.__same = true; dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await back(); await page.waitForTimeout(400);
    check('back, still signed in: the page stays as it was', await page.evaluate(() => window.__same === true && getComputedStyle(document.documentElement).visibility === 'visible' && !!document.querySelector('#methods .srows li')));
    await page.route('**/api/v1/me', async (r) => { await new Promise((f) => setTimeout(f, 300)); return r.fulfill({ json: GUEST }); });
    await back();
    const during = await page.evaluate(() => getComputedStyle(document.documentElement).visibility);
    await page.waitForFunction(() => !window.__same && document.querySelector('main h1'), null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(500);
    const text = await page.evaluate(() => document.body.innerText);
    check('back after signing out: hidden at once, then the page of a guest', during === 'hidden' && !text.includes(ME.name) && !(await page.locator('#methods .srows li').count()), during + ' ' + text.slice(0, 80));
    await ctx.close();
  }
  // ---- signing out: a kept bill of an account is hidden when the sign-in runs out and goes at a sign-out ----
  {
    const { ctx, page } = await open({ width: 1100, path: '/split' });
    const OTHER = { ...ME, name: 'Budi', email: 'budi@example.test', mark: 'ffee11bb22cc33dd' };
    const KEY = 'payhop-split-account';
    let me = ME, slow = 0;
    const answer = async (p) => { await p.route('**/api/v1/me', async (r) => { await new Promise((f) => setTimeout(f, slow)); return me ? r.fulfill({ json: me }) : r.abort(); }); await p.route('**/api/v1/saved', (r) => r.fulfill({ json: SAVED })); await p.route('**/api/v1/announcement', (r) => r.fulfill({ json: { item: null } })); };
    await answer(page);
    const load = async (p, who) => { me = who; await p.goto(BASE + '/split', { waitUntil: 'load' }); await p.waitForSelector('#newPerson'); await p.waitForTimeout(350); };
    const fill = async (p, n) => { await p.fill('#newPerson', n); await p.click('#addPerson'); await p.check('#keepDraft'); await p.waitForTimeout(150); };
    const people = async (p) => (await p.locator('.person').allTextContents()).join('|');
    const kept = (p) => p.evaluate((k) => localStorage.getItem(k), KEY);
    const signOut = () => ctx.addCookies([{ name: 'payhop_signed_out', value: '1', url: BASE }]);
    const note = async () => (await ctx.cookies(BASE)).some((c) => c.name === 'payhop_signed_out');
    const look = (p) => p.evaluate(() => { window.dispatchEvent(new Event('focus')); });
    await fill(page, 'Helena friend');
    await load(page, ME);
    check('kept bill, signed in: back after a reload, without the address of the account', (await people(page)).includes('Helena friend') && (await kept(page)).includes(ME.mark) && !(await kept(page)).includes(ME.email) && (await page.isChecked('#keepDraft')), await people(page));

    const dash = await ctx.newPage(), gen = await ctx.newPage(); // the dashboard and Payment QR in other tabs
    for (const p of [dash, gen]) await answer(p);
    await dash.goto(BASE + '/dashboard'); await dash.waitForSelector('#methods .srows li');
    await gen.goto(BASE + '/generate'); await gen.waitForSelector('#useSaved');
    await gen.fill('#f_user', 'halftyped');
    await dash.waitForTimeout(1100);
    me = { ...GUEST, stale: true }; // the hub has not vouched for a while: not a sign-out
    await look(dash); await look(gen); await dash.waitForTimeout(400);
    const still = [await dash.locator('#methods .srows li').count(), await gen.locator('#useSaved').count()];
    await page.route('**/auth/sso**', (r) => r.fulfill({ contentType: 'text/html', body: 'the hub' }));
    await page.goto(BASE + '/split'); await page.waitForURL('**/auth/sso**');
    const asked = await gen.evaluate((k) => localStorage.getItem(k), KEY);
    check('stale sign-in: nothing goes, the kept bill stays while the hub is asked', still[0] > 0 && still[1] === 1 && !!asked?.includes('Helena friend') && asked.includes('"hidden":false'), JSON.stringify({ still, asked }));

    slow = 600; me = GUEST; // the sign-in ran out
    await page.goto(BASE + '/split'); await page.waitForSelector('#newPerson');
    const early = await people(page);
    await page.waitForTimeout(900);
    slow = 0;
    const word = await page.locator('#keptHidden').textContent({ timeout: 1000 }).catch(() => '');
    check('sign-in ran out: the kept bill is never shown, stays in the browser, and the page says so with a way to sign in', early === '' && (await people(page)) === '' && !!(await kept(page))?.includes('Helena friend') && word.includes(EN['split.keep_hidden']) && (await page.getAttribute('#keptHidden a', 'href', { timeout: 1000 }).catch(() => ''))?.startsWith('/auth/sso') && !(await page.isChecked('#keepDraft')), JSON.stringify({ early, word, left: await kept(page) }));
    await dash.waitForTimeout(800);
    await look(dash);
    await dash.waitForFunction(() => !document.querySelector('#methods .srows li'), null, { timeout: 5000 }).catch(() => {});
    await dash.waitForTimeout(300);
    check('dashboard in another tab: back in it after signing out, the account is gone', !(await dash.locator('#methods .srows li').count()) && !(await dash.evaluate(() => document.body.innerText)).includes(ME.name));
    await look(gen); await gen.waitForFunction(() => !document.querySelector('#useSaved'), null, { timeout: 5000 }).catch(() => {});
    check('Payment QR in another tab: the saved methods go, what was typed stays', !(await gen.locator('#useSaved').count()) && (await gen.inputValue('#f_user')) === 'halftyped' && !(await gen.evaluate(() => document.body.innerText)).includes(ME.name));
    await gen.close(); await dash.close();

    await load(page, ME);
    check('the same person signs in again: the bill and the switch are back', (await people(page)).includes('Helena friend') && (await page.isChecked('#keepDraft')) && !(await page.locator('#keptHidden').count()), await people(page));
    await page.waitForTimeout(1100);
    me = GUEST; await look(page); await page.waitForTimeout(400); // it runs out while the page is open
    const open1 = [await people(page), await page.isChecked('#keepDraft'), await page.locator('#keptHidden').count()];
    await page.fill('#newPerson', 'Late friend'); await page.click('#addPerson'); await page.waitForTimeout(200);
    await load(page, GUEST);
    const away = await people(page);
    await load(page, ME);
    check('it runs out while the page is open: the form stays, what is added is kept for the same person', open1[0].includes('Helena friend') && open1[1] && open1[2] === 0 && away === '' && (await people(page)).includes('Late friend'), JSON.stringify({ open1, away, back: await people(page) }));

    await load(page, GUEST); await load(page, OTHER);
    check('somebody else signs in: the kept bill is not shown and is removed', (await people(page)) === '' && (await kept(page)) === null && !(await page.isChecked('#keepDraft')), JSON.stringify({ left: await kept(page) }));
    for (const [how, who, before] of [['here', GUEST, signOut], ['at the hub', { ...GUEST, signed_out: true }, async () => {}], ['here, and the same person signs in again', ME, signOut], ['here, and the network goes away', null, signOut]]) {
      await load(page, ME); await fill(page, 'Goes away');
      await before(); await load(page, who);
      if (who?.signed_out) await page.waitForTimeout(2000); // it asks once more before anything kept goes away
      check(`signed out ${how}: the kept bill and the switch are gone, without a notice`, (await people(page)) === '' && (await kept(page)) === null && !(await page.locator('#keptHidden').count()) && !(await page.isChecked('#keepDraft')) && !(await note()), JSON.stringify({ people: await people(page), left: await kept(page), note: await note() }));
    }

    const tab = await ctx.newPage(); await answer(tab);
    for (const [who, next] of [['signed out', GUEST], ['somebody else signed in', OTHER]]) {
      await page.evaluate(() => localStorage.clear());
      await load(page, ME); await fill(page, 'Two tabs');
      await page.waitForTimeout(1100);
      await signOut(); await load(tab, next);
      await page.waitForTimeout(700); await look(page); await page.waitForTimeout(500);
      const off = [await people(page), await page.isChecked('#keepDraft'), await kept(page)];
      await page.check('#keepDraft'); await page.waitForTimeout(200);
      await load(page, next);
      check(`${who} in another tab: the form stays, the switch is off, and turned on again it keeps the bill`, off[0].includes('Two tabs') && off[1] === false && off[2] === null && (await people(page)).includes('Two tabs') && (await page.isChecked('#keepDraft')), JSON.stringify({ off, after: await people(page) }));
    }
    await tab.close();

    await page.evaluate(() => localStorage.clear());
    await load(page, GUEST); await fill(page, 'Guest friend');
    await load(page, ME); await signOut(); await load(page, GUEST);
    check('kept bill of a guest: stays after somebody signed in and out', (await people(page)).includes('Guest friend'), await people(page));
    await ctx.close();
  }
  // ---- no answer from the server: the dashboard says so, and Back after a sign-out shows no name ----
  {
    const { ctx, page } = await open({ width: 390, path: '/dashboard', me: ME });
    let me = null;
    await page.route('**/api/v1/me', (r) => (me ? r.fulfill({ json: me }) : r.abort()));
    const back = () => page.evaluate(() => { window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true })); });
    await page.waitForSelector('#methods .srows li');
    await back();
    await page.waitForSelector('#offlineDash', { timeout: 6000 }).catch(() => {});
    const text = await page.evaluate(() => document.body.innerText);
    check('dashboard, Back without a network: the name and the methods are gone, and it says why', text.includes(EN['dash.offline_title']) && !text.includes(ME.name) && !(await page.locator('#methods .srows li').count()) && !(await page.locator('#guestDash').count()) && !(await page.locator('#signin').count()), text.slice(0, 200));
    check('dashboard without a network: visible, no sideways scroll', (await page.evaluate(() => getComputedStyle(document.documentElement).visibility)) === 'visible' && (await overflowX(page)) <= 0);
    me = ME;
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForSelector('#methods .srows li', { timeout: 5000 }).catch(() => {});
    check('the network is back: the dashboard opens by itself', (await page.locator('#methods .srows li').count()) > 0);
    await page.goto(BASE + '/generate'); await page.waitForSelector('#useSaved', { state: 'attached' });
    await page.fill('#f_user', 'halftyped');
    me = null; await back();
    await page.waitForFunction(() => !document.querySelector('#useSaved'), null, { timeout: 5000 }).catch(() => {});
    check('Payment QR, Back without a network: the form stays, the saved methods and the name go', (await page.inputValue('#f_user')) === 'halftyped' && !(await page.locator('#useSaved').count()) && !(await page.evaluate(() => document.body.innerText)).includes(ME.name));
    await ctx.close();
  }
  // ---- keyboard focus: every control shows a solid line of 3 : 1 or more against what is around it ----
  {
    const measure = () => {
      const e = document.activeElement;
      if (!e || e === document.body) return null;
      const at = e.matches('input.vh') ? e.closest('.btn') : e, cs = getComputedStyle(at);
      const cv = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
      const rgba = (c) => { cv.clearRect(0, 0, 1, 1); cv.fillStyle = c; cv.fillRect(0, 0, 1, 1); return [...cv.getImageData(0, 0, 1, 1).data]; };
      const lum = (c) => c.slice(0, 3).map((v) => v / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
      const inside = parseFloat(cs.outlineOffset) < 0; // drawn on the control itself, else on what is behind it
      let b = inside ? at : at.parentElement, bg = null;
      for (; b && !bg; b = b.parentElement) { const c = rgba(getComputedStyle(b).backgroundColor); if (c[3] > 250) bg = c; }
      const line = rgba(cs.outlineColor), [x, y] = [lum(line), lum(bg ?? rgba(getComputedStyle(document.body).backgroundColor))].sort((p, q) => q - p);
      const r = at.getBoundingClientRect();
      return { who: at.tagName + '#' + at.id + '.' + String(at.className).slice(0, 30) + ' ' + (at.textContent || '').trim().slice(0, 20), ok: cs.outlineStyle === 'solid' && parseFloat(cs.outlineWidth) >= 2 && line[3] > 250 && r.width > 1, ratio: Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100 };
    };
    let n = 0, low = 99;
    const bad = new Set();
    for (const scheme of ['light', 'dark']) for (const [member, palette, path] of [[false, 'classic', '/'], [false, 'classic', '/generate'], [false, 'classic', '/split'], [false, 'classic', '/changelog'], ...['classic', 'mist', 'sand'].flatMap((c) => [[true, c, '/dashboard'], [true, c, '/generate'], [true, c, '/split']])]) {
      const { ctx, page } = await open({ width: 1280, scheme, path, member, cookies: [{ name: 'hop_palette', value: palette }] });
      if (path === '/split') await page.click('#exampleBtn');
      if (path === '/generate') await page.click('[data-fmt=qris]');
      await page.evaluate(() => { document.activeElement?.blur(); scrollTo(0, 0); });
      const first = new Set();
      for (let i = 0; i < 110; i++) {
        await page.keyboard.press('Tab');
        const m = await page.evaluate(measure);
        if (!m) break;
        first.add(m.who); n++; low = Math.min(low, m.ratio);
        if (!m.ok || m.ratio < 3) bad.add(`${scheme} ${palette} ${path} ${m.who} ${m.ratio}`);
      }
      if (path === '/dashboard') { // the menus and the dialog
        for (const [btn, key] of [['#acct', 'ArrowDown'], ['#langBtn', 'ArrowDown']]) if (await page.locator(btn).count()) { await page.focus(btn); await page.keyboard.press('Enter'); await page.keyboard.press(key); await page.keyboard.press('Tab'); const m = await page.evaluate(measure); if (m && (!m.ok || m.ratio < 3)) bad.add(`${scheme} ${palette} menu ${m.who} ${m.ratio}`); await page.keyboard.press('Escape'); }
        await page.focus('#methods .srows li button'); await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open]');
        for (let i = 0; i < 2; i++) { const m = await page.evaluate(measure); if (!m || !m.ok || m.ratio < 3) bad.add(`${scheme} ${palette} dialog ${JSON.stringify(m)}`); await page.keyboard.press('Tab'); }
      }
      await ctx.close();
    }
    check(`focus: ${n} stops on 13 pages in light and dark, every line solid and at least 3 : 1`, n > 500 && bad.size === 0, `lowest ${low}; ${[...bad].slice(0, 6).join(' | ')} (${bad.size})`);
    const { ctx, page } = await open({ width: 1280, path: '/generate', member: false });
    await page.emulateMedia({ forcedColors: 'active' });
    const gone = [];
    for (let i = 0; i < 25; i++) { await page.keyboard.press('Tab'); const m = await page.evaluate(() => { const e = document.activeElement, c = getComputedStyle(e); return { who: e.tagName + '#' + e.id, ok: c.outlineStyle === 'solid' && parseFloat(c.outlineWidth) >= 2 }; }); if (!m.ok) gone.push(m.who); }
    check('focus: visible in the forced colours of the system too', gone.length === 0, gone.join());
    await ctx.close();
  }
  // ---- names on a split bill: hidden and right-to-left characters go, as in the receiver's name ----
  {
    const { ctx, page } = await open({ width: 1100, path: '/split', member: false });
    await page.waitForSelector('#newPerson');
    for (const n of ['\u202EanaA\u202C', '\u200B\u2060', 'Bo']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.fill('#newItem', 'Te\u200Ba'); await page.fill('#newPrice', '4'); await page.click('#addItem');
    await page.locator('.items .nm input').first().fill('\u2067Tea'); await page.keyboard.press('Tab');
    const people = (await page.locator('.person').allTextContents()).map((x) => x.replace('×', ''));
    const item = await page.locator('.items .nm input').first().inputValue();
    check('split: names have no hidden characters, and a name of nothing else is not added', JSON.stringify(people) === '["anaA","Bo"]' && item === 'Tea', JSON.stringify({ people, item }));
    await ctx.close();
  }
  // ---- the item table on a computer: name and price on one line, no loose line in the heading ----
  {
    const { ctx, page } = await open({ width: 1440, path: '/split', member: false });
    await page.click('#exampleBtn'); await page.waitForSelector('.items .nm input');
    const m = await page.evaluate(() => ({ off: [...document.querySelectorAll('.items tbody tr')].map((r) => { const [a, b] = [...r.querySelectorAll('input')].map((i) => i.getBoundingClientRect().top); return Math.abs(a - b); }), line: getComputedStyle(document.querySelector('.items thead tr').lastElementChild).borderTopWidth }));
    check('split 1440: item name and price stand on one line, the heading has no loose line', m.off.length === 3 && Math.max(...m.off) < 0.6 && m.line === '0px', JSON.stringify(m));
    await ctx.close();
  }
  // ---- a removed row takes its button along: the keyboard goes on at the next one, never at the top of the page ----
  {
    const { ctx, page } = await open({ width: 390 });
    const name = await page.evaluate(() => { const a = document.querySelector('.shell-top a.btn--primary'); return a.getAttribute('aria-label') || (a.offsetParent && [...a.querySelectorAll('span')].filter((s) => s.offsetParent).map((s) => s.textContent).join('')); });
    check('phone: the Payment QR button in the bar has a name', name === 'Payment QR', String(name));
    let methods = [1, 2, 3].map((id) => ({ id, format: 'paypal', label: 'M' + id, values: { user: 'm' + id }, created_at: 1760000000, consent_at: 1 }));
    await page.route('**/api/v1/saved', (r) => r.fulfill({ json: { ...SAVED, methods, methods_total: methods.length } }));
    await page.route('**/api/v1/methods/*', (r) => { methods = methods.filter((m) => m.id !== Number(r.request().url().split('/').pop())); return r.fulfill({ json: { ok: true } }); });
    await page.reload({ waitUntil: 'load' });
    await page.waitForSelector('#methods .srows li');
    const at = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || document.activeElement?.tagName);
    const del = async (n) => { await page.locator('#methods .srows li').nth(n).locator('button').focus(); await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open] #confirmDelete'); await page.focus('#confirmDelete'); await page.keyboard.press('Enter'); await page.waitForSelector('dialog[open]', { state: 'detached' }); await page.waitForTimeout(150); return at(); };
    const seen = [await del(1), await del(1), await del(0)];
    check('dashboard: after deleting, the focus is on the next row, then the last one, then the tab', JSON.stringify(seen) === JSON.stringify(['Delete: M3', 'Delete: M1', 'tab-methods']), JSON.stringify(seen));
    await ctx.close();
  }
  {
    const { ctx, page } = await open({ width: 1100, path: '/split', member: false });
    for (const n of ['A', 'B', 'C']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    for (const n of ['x', 'y']) { await page.fill('#newItem', n); await page.fill('#newPrice', '1'); await page.click('#addItem'); }
    const at = () => page.evaluate(() => document.activeElement?.getAttribute('aria-label') || document.activeElement?.id || document.activeElement?.tagName);
    const press = async (sel) => { await page.focus(sel); await page.keyboard.press('Enter'); await page.waitForTimeout(100); return at(); };
    const seen = [await press('.person:nth-child(2) button'), await press('.person:nth-child(2) button'), await press('.items .del button'), await press('.items .del button')];
    check('split: after removing a person or an item, the focus stays in that list', JSON.stringify(seen) === JSON.stringify(['Remove C', 'addPerson', 'Remove y', 'addItem']), JSON.stringify(seen));
    await ctx.close();
  }
  // ---- split a bill on a phone: long names and amounts stay inside the card, a price can be read whole ----
  for (const width of [360, 390, 768, 1280]) for (const lang of LANGS) {
    const { ctx, page } = await open({ width, lang, path: '/split', member: false });
    for (const n of ['Siti Rahmawati', 'Budi', 'Bartholomäus-Maximilian', 'W'.repeat(40)]) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.selectOption('#cur', 'EUR');
    for (const v of ['125.50', '1234567.89']) { await page.fill('#newItem', 'Pizza Quattro Stagioni'); await page.fill('#newPrice', v); await page.click('#addItem'); }
    await page.fill('#tax', '11'); await page.locator('.method-box [role=radio]', { hasText: 'SEPA' }).click(); await page.fill('#m_name', 'Bartholomäus-Maximilian von Hohenlohe'); await page.fill('#m_iban', 'GB82WEST12345698765432');
    const bad = await page.evaluate(() => {
      const out = [], one = (e) => e.textContent.trim().slice(0, 30);
      for (const e of document.querySelectorAll('.card *')) {
        if (e.closest('svg') || e.closest('.vh') || e.closest('thead')) continue;
        const r = e.getBoundingClientRect(), c = e.closest('.card').getBoundingClientRect();
        if (r.width && (r.right > c.right + 0.5 || r.left < c.left - 0.5)) out.push('outside: ' + e.className + ' ' + one(e));
      }
      for (const i of document.querySelectorAll('.items .p input')) if (i.scrollWidth > i.clientWidth) out.push('price cut: ' + i.value);
      for (const n of document.querySelectorAll('.res-row .n')) if (n.getBoundingClientRect().width < 150) out.push('name squeezed: ' + one(n));
      return out.slice(0, 5);
    });
    check(`split layout ${width} ${lang}`, bad.length === 0 && (await overflowX(page)) <= 0, JSON.stringify(bad));
    await ctx.close();
  }
  // ---- the longest receivers, names and amounts on small phones: nothing leaves its card, and no page scrolls sideways ----
  for (const lang of LANGS) {
    const W = 'W'.repeat(40), bad = [];
    const LONG = {
      paypal: { user: 'mwmwmwmwmwmwmwmwmwmw' }, cashapp: { cashtag: 'mwmwmwmwmwmwmwmwmwmw' }, venmo: { user: 'mwmwmwmwmwmwmwmwmwmwmwmwmwmwmw' },
      upi: { vpa: 'bartholomaeus.maximilian.von.hohenlohe.schillingsfuerst.1234567890@averylongbankhandle', name: W },
      epc: { name: 'W'.repeat(70), iban: 'MT84MALT011000012345MTLCAST001S' }, vietqr: { name: W, bin: '970436', account: '1234567890123456789' }
    };
    const look = async (page, what) => {
      for (const width of [320, 360, 375, 390]) {
        await page.setViewportSize({ width, height: 844 });
        await page.waitForTimeout(60);
        const out = await page.evaluate(() => {
          const list = [], W = document.documentElement.clientWidth;
          if (document.documentElement.scrollWidth > W) list.push('the page is ' + document.documentElement.scrollWidth + ' wide');
          for (const e of document.querySelectorAll('.card *, .srows *')) {
            if (e.closest('svg, .vh, thead, .tbl-wrap, .copybox')) continue;
            const r = e.getBoundingClientRect(), c = (e.closest('.card') ?? document.documentElement).getBoundingClientRect();
            if (r.width && r.right > Math.min(c.right, W) + 0.5) list.push('outside: ' + e.tagName + '.' + e.className + ' ' + e.textContent.trim().slice(0, 24));
          }
          return list.slice(0, 3);
        });
        if (out.length) bad.push(what + ' ' + width + ': ' + out.join(', '));
      }
    };
    const { ctx, page } = await open({ width: 390, height: 844, lang, path: '/split', member: false });
    for (const n of [W, 'Budi']) { await page.fill('#newPerson', n); await page.click('#addPerson'); }
    await page.selectOption('#cur', 'USD');
    await page.fill('#newItem', W); await page.fill('#newPrice', '999999.99'); await page.click('#addItem');
    for (const [m, v] of Object.entries(LONG)) {
      await page.selectOption('#cur', { paypal: 'USD', cashapp: 'USD', venmo: 'USD', upi: 'INR', epc: 'EUR', vietqr: 'VND' }[m]);
      await page.fill('.items .p input', m === 'vietqr' ? '9999999999' : m === 'cashapp' || m === 'venmo' ? '4999.99' : '999999.99');
      await page.locator('.method-box [role=radio]', { hasText: { paypal: 'PayPal', cashapp: 'Cash App', venmo: 'Venmo', upi: 'UPI', epc: 'SEPA', vietqr: 'VietQR' }[m] }).click();
      for (const [k, x] of Object.entries(v)) await page.fill('#m_' + k, x);
      await page.waitForSelector('#qrList .mini-qr', { timeout: 3000 }).catch(() => bad.push('split ' + m + ': no code'));
      await look(page, 'split ' + m);
    }
    await page.goto(BASE + '/generate'); await page.waitForSelector('[data-fmt=paypal]');
    for (const [m, v] of Object.entries(LONG)) {
      await page.click(`[data-fmt=${m}]`);
      for (const [k, x] of Object.entries(v)) await page.fill('#f_' + k, x);
      await page.fill('#f_amount', m === 'vietqr' ? '9999999999' : m === 'cashapp' || m === 'venmo' ? '4999.99' : '999999.99');
      await page.waitForSelector('.qrcard svg', { timeout: 3000 }).catch(() => bad.push('generate ' + m + ': no code'));
      await look(page, 'generate ' + m);
    }
    await ctx.close();
    const d = await open({ width: 390, height: 844, lang });
    await d.page.route('**/api/v1/saved', (r) => r.fulfill({ json: { ...SAVED, methods: Object.entries(LONG).map(([format, values], i) => ({ id: i + 1, format, label: i % 2 ? 'W'.repeat(60) : '', values, created_at: 1760000000, consent_at: 1760000000 })),
      bills: Object.entries(LONG).map(([format, v], i) => ({ id: i + 1, format, receiver: v.name ?? v.user ?? v.cashtag, amount: '999999999999.99', currency: 'EUR', payload: 'x', note: W + W, created_at: 1760000000 })) } }));
    await d.page.reload(); await d.page.waitForSelector('#methods .srows li'); await look(d.page, 'dashboard');
    await d.page.goto(BASE + '/dashboard#history'); await d.page.waitForSelector('#history .srows li, #history tr'); await look(d.page, 'history');
    await d.ctx.close();
    check(`long receivers, names and amounts ${lang}: nothing leaves its card at 320 to 390 px`, !bad.length, bad.length + ' ' + JSON.stringify(bad.slice(0, 6)));
  }
  for (const lang of LANGS) { // both tabs of the dashboard can be read on a small phone
    const { ctx, page } = await open({ width: 360, lang });
    const w = await page.evaluate(() => { const t = document.querySelector('.dash-tabs'); return Math.max(t.scrollWidth - t.clientWidth, ...[...t.children].map((b) => b.scrollWidth - b.clientWidth)); });
    check(`dashboard tabs 360 ${lang}: both are on the screen`, w <= 0, String(w));
    await ctx.close();
  }
} catch (e) {
  results.push(false);
  console.error('browser: ' + (e?.stack ?? e));
} finally {
  await browser.close();
  preview.kill();
}
const bad = results.filter((r) => !r).length;
console.log(`\nbrowser: ${results.length - bad} passed, ${bad} failed`);
process.exit(bad ? 1 : 0);
