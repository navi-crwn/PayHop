<script lang="ts">
  import { onMount, tick, untrack } from 'svelte';
  import { i18n } from '../i18n/index.svelte';
  import en from '../i18n/en.json';
  import { build, splitBill, parseAmount, formatMinor, exponent, formats, cleanText, HopPayError } from '../pay';
  import { FORMAT_BY_ID, emptyValues, defaultCurrency, warnText } from '../formats';
  import { typed } from '../typed';
  import { fileSlug } from '../text.js';
  import { readQrFromFile } from '../scan';
  import { makeQr, qrPng, qrSheetPng } from '../qr';
  import { account, browserStore, recheckWhenShown, signInHref } from '../account.svelte';
  import { saved, loadSaved } from '../saved.svelte';
  import { methodTitle, applyMethod } from '../saved-model.js';
  import { splitSummary } from '../split-share.js';
  import { isSample, sampleValues, dropSampleRest, livePayload, pngText } from '../sample.js';
  import { KEEP_KEY, ACCOUNT_KEY, readKeep, setKeep, saveDraft, loadDraft, clearDraft, maxSeq, accountKept } from '../split-draft.js';
  import Icon from '../Icon.svelte';
  import SigninAgain from '../SigninAgain.svelte';

  const t = (k: string, v?: Record<string, string | number>) => i18n.t(k, v);
  const ERR = new Set(Object.keys(en).filter((k) => k.startsWith('err.')));
  const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'INR', 'IDR', 'THB', 'VND', 'AUD', 'CAD'];
  const METHODS = ['qris', 'paypal', 'cashapp', 'venmo', 'upi', 'epc', 'promptpay', 'vietqr'];
  /** The methods that can ask for this currency (QRIS for rupiah, PromptPay for baht, ...). */
  const methodsFor = (cur: string) => METHODS.filter((m) => formats[m as keyof typeof formats].currencies.includes(cur));

  interface Person { id: string; name: string }
  /** shares: who pays for it, [] = everyone. orphan: everyone it was shared by was removed, so nobody pays for it
      until someone is chosen (an empty list would otherwise quietly mean everyone). */
  interface Item { id: string; name: string; price: string; shares: string[]; orphan?: boolean }

  // what was typed here before, when the person comes back from another page of the app
  const was = typed.split;
  let seq = was?.seq ?? 0;
  const uid = (p: string) => p + ++seq;

  let people = $state<Person[]>(was?.people ?? []);
  let items = $state<Item[]>(was?.items ?? []);
  let newPerson = $state('');
  let newItem = $state('');
  let newPrice = $state('');
  let priceErr = $state('');
  let tax = $state(was?.tax ?? '');
  let tip = $state(was?.tip ?? '');
  // rupiah for Indonesian visitors; the language may load after this page, so follow it until the bill is started
  let currency = $state(was?.currency ?? defaultCurrency(i18n.locale));
  $effect(() => {
    const want = defaultCurrency(i18n.locale);
    if (!people.length && !items.length && currency !== want) currency = want;
  });
  let payerId = $state(was?.payerId ?? '');
  let roundTo = $state(was?.roundTo ?? '0');
  let method = $state(was?.method ?? 'paypal');
  // a currency the chosen method cannot ask for: switch to the first method that can (QRIS for IDR), if there is one
  $effect(() => {
    const ok = methodsFor(currency);
    if (ok.length && !ok.includes(method)) method = ok[0];
  });
  let scanMsg = $state('');
  async function scanInto(key: string, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    scanMsg = '';
    const into = method; // reading takes a moment, and another method may be open by then
    try {
      const text = await readQrFromFile(file);
      if (text) mvals[into][key] = text;
      else scanMsg = t('scan.none');
    } catch {
      scanMsg = t('scan.none');
    }
  }
  let mvals = $state(was?.mvals ?? emptyValues());

  // "Keep this bill on this device": off unless the person turns it on; the bill (never the payment details)
  // is then kept in this browser's localStorage and comes back after a reload (lib/split-draft.js).
  const store = browserStore();
  const here = () => (account.signedIn ? account.mark : ''); // who is at the page: '' for a guest
  // whose bill is in the form: null until the first thing is in it. A guest's bill stays a guest's after signing in, and
  // the account's stays the account's when the sign-in runs out while the page is open.
  let own: string | null = was?.own ?? null;
  let keep = $state(readKeep(store, was?.own ?? here()));
  let restored = $state(was?.restored ?? false);
  function restore() {
    // the account's own bill comes first, for the person it belongs to; without an answer from the server only when it
    // was not hidden before. Otherwise the bill a guest kept here.
    const kept = account.ready ? accountKept(store) : null;
    const who = kept && (kept.own === here() || (account.offline && !kept.hidden)) ? kept.own : '';
    const d = loadDraft(store, { currencies: CURRENCIES, methods: METHODS }, who);
    keep = readKeep(store, who || (d ? '' : here()));
    if (d) {
      own = who;
      seq = maxSeq(d);
      people = d.people;
      items = d.items;
      tax = d.tax;
      tip = d.tip;
      if (d.currency) currency = d.currency;
      payerId = d.payerId;
      roundTo = d.roundTo;
      if (d.method) method = d.method;
      restored = true;
    }
  }
  // with a bill of an account in this browser, wait until it is known who is here
  let waiting = $state(!was && !account.ready && accountKept(store) !== null);
  if (!was && !untrack(() => waiting)) restore();
  $effect(() => {
    if (!waiting || !account.ready || account.stale) return; // stale: the page is on its way to the hub to ask
    waiting = false;
    untrack(() => {
      if (!people.length && !items.length) return restore();
      own = here(); // typed meanwhile: this is another bill, the kept one stays as it is
      keep = false;
    });
  });
  // the switch follows who is here and what other tabs do with it
  let otherTab = $state(0);
  $effect(() => {
    void otherTab;
    const who = here();
    if (!account.ready || account.stale || waiting) return;
    untrack(() => {
      if (own === null) keep = readKeep(store, who);
      else if (!readKeep(store, own)) {
        keep = false;
        if (own !== who) own = who; // signed out, or somebody else signed in: from now on it is a bill of who is here
      }
    });
  });
  function onStorage(e: StorageEvent) {
    if (e.key !== null && e.key !== KEEP_KEY && e.key !== ACCOUNT_KEY) return;
    otherTab++;
    if (e.newValue === null) void recheckWhenShown(); // switched off there, or signed out
  }
  const hiddenBill = $derived.by(() => {
    void otherTab;
    if (!account.ready || account.stale || account.offline || account.signedIn) return false;
    const a = accountKept(store);
    const open = (people.length || items.length) && own === a?.own; // it is still in the form
    return !!a?.hidden && a.bill && !open;
  });
  // the example bill is never kept; once the person changes anything in it, it is their bill (the sample payment
  // details are never part of what is kept)
  let example = was?.example ?? '';
  $effect(() => {
    const bill = { people, items, tax, tip, currency, payerId, roundTo, method };
    if (!account.ready || account.stale || waiting) return;
    if (people.length || items.length) {
      own ??= here();
      if (keep && JSON.stringify(bill) !== example) saveDraft(store, bill, own);
    } else if (own !== null) {
      if (keep) {
        saveDraft(store, bill, own);
        setKeep(store, true, here()); // the switch stays as it is for the next bill
      }
      own = null;
    }
  });
  function toggleKeep(e: Event) {
    keep = (e.currentTarget as HTMLInputElement).checked;
    if (keep) {
      if (own !== null) own = here(); // who turns it on keeps it
      setKeep(store, true, here());
    } else {
      setKeep(store, false, own ?? here());
      restored = false;
    }
  }
  function clearBill() {
    clearDraft(store, own ?? here());
    people = [];
    items = [];
    tax = '';
    tip = '';
    payerId = '';
    roundTo = '0';
    currency = defaultCurrency(i18n.locale);
    mvals = emptyValues();
    restored = false;
  }

  // The example bill: A, B and C share three dishes, A paid, and the method is a sample (lib/sample.js), so the
  // "QR per person" box shows at once. It is marked as a sample there; nothing here is ever saved. Indonesian visitors
  // get it in rupiah with the sample QRIS, everyone else in euros with the SEPA sample.
  const exampleOn = $derived(isSample(method, mvals[method]));
  // typing over the sample's receiver ends it: the rest of the sample (its reference) goes too
  let sampleOf = '';
  $effect(() => {
    if (sampleOf === method && !exampleOn) mvals[method] = dropSampleRest(method, mvals[method]);
    sampleOf = exampleOn ? method : '';
  });
  function loadExample() {
    const idr = defaultCurrency(i18n.locale) === 'IDR';
    people = ['A', 'B', 'C'].map((name) => ({ id: uid('p'), name }));
    payerId = people[0].id;
    const prices = idr ? ['45000', '35000', '20000'] : ['45.00', '35.00', '20.00'];
    items = [t('split.sample_item1'), t('split.sample_item2'), t('split.sample_item3')].map((name, k) => ({ id: uid('i'), name, price: prices[k], shares: [] }));
    tax = '';
    tip = '';
    roundTo = '0';
    currency = idr ? 'IDR' : 'EUR';
    method = idr ? 'qris' : 'epc';
    mvals[method] = { ...mvals[method], ...sampleValues(method) };
    example = JSON.stringify({ people, items, tax, tip, currency, payerId, roundTo, method });
  }
  function clearExample() {
    people = [];
    items = [];
    payerId = '';
    currency = defaultCurrency(i18n.locale);
    mvals[method] = emptyValues()[method];
  }
  onMount(() => {
    const q = new URLSearchParams(location.search);
    if (q.has('sample') && !people.length && !items.length) {
      // after the language is in: the example's currency and dish names follow it
      void i18n.loaded.then(() => { if (!people.length && !items.length) loadExample(); });
      q.delete('sample');
      const rest = q.toString();
      history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    }
    return () => (typed.split = $state.snapshot({ seq, people, items, tax, tip, currency, payerId, roundTo, method, mvals, restored, example, own }));
  });

  const exp = $derived(exponent(currency));
  const payer = $derived(people.find((p) => p.id === payerId) ?? people[0]);
  // the payment details are those of the person who paid: with somebody else there, the old account must not stay under
  // the new name
  let detailsOf = '';
  $effect(() => {
    const id = payer?.id ?? '';
    if (detailsOf && id && id !== detailsOf && !exampleOn) mvals = emptyValues();
    if (id) detailsOf = id;
  });

  // ONE amount parser (lib/pay) for the whole app: the price field and the generator read amounts the same way.
  // Nothing is guessed: a thousands separator or a decimal part the currency does not have is an error shown beside the item.
  interface Parsed { m: number; warns: string[]; err: string }
  function parseItem(price: string): Parsed {
    const warns: string[] = [];
    try {
      const m = parseAmount(price, currency, warns);
      return { m: m == null ? 0 : Number(m), warns, err: m == null ? 'amount_format' : '' };
    } catch (e) {
      if (e instanceof HopPayError) return { m: 0, warns, err: e.code };
      throw e;
    }
  }
  const parsed = $derived(items.map((it) => parseItem(it.price)));
  /** tax / tip: a plain number up to 999 with at most two decimals, to basis points; null when it is not one */
  function pct(v: string): number | null {
    const x = v.trim();
    if (!x) return 0;
    if (!/^\d{1,3}([.,]\d{1,2})?$/.test(x)) return null;
    return Math.round(parseFloat(x.replace(',', '.')) * 100);
  }
  const taxBp = $derived(pct(tax));
  const tipBp = $derived(pct(tip));
  function money(m: number): string {
    try {
      return new Intl.NumberFormat(i18n.locale, { style: 'currency', currency, minimumFractionDigits: exp, maximumFractionDigits: exp }).format(m / 10 ** exp);
    } catch {
      return formatMinor(m, currency) + ' ' + currency;
    }
  }

  const work = $derived.by((): { calc: ReturnType<typeof splitBill> | null; err: string } => {
    if (!people.length || !items.length) return { calc: null, err: '' };
    if (parsed.some((p) => p.err) || taxBp === null || tipBp === null || items.some((i) => i.orphan)) return { calc: null, err: '' };
    try {
      const charges = [
        { label: t('split.charge_tax'), percent: taxBp },
        { label: t('split.charge_tip'), percent: tipBp }
      ].filter((c) => c.percent > 0);
      const calc = splitBill({
        currency,
        people,
        items: items.map((i) => ({ name: i.name, price: parsed[items.indexOf(i)].m, shares: i.shares.length ? i.shares : undefined })),
        charges,
        payerId: payer?.id,
        roundTo: Number(roundTo) * 10 ** exp
      });
      return { calc, err: '' };
    } catch (e) {
      // every field is right by itself, so only the sum can be more than PayHop can count exactly
      if (e instanceof HopPayError) return { calc: null, err: 'amount_too_large' };
      throw e;
    }
  });
  const calc = $derived(work.calc);

  function addPerson() {
    const name = cleanText(newPerson, 'name', []);
    if (!name) return;
    const id = uid('p');
    people.push({ id, name });
    if (!payerId) payerId = id;
    newPerson = '';
  }
  // the pressed button is gone with its row: go on at the next one of the list, or at the button that adds one
  async function focusAfter(list: string, at: number, add: string) {
    await tick();
    const left = document.querySelectorAll<HTMLElement>(list);
    (left[Math.min(at, left.length - 1)] ?? document.getElementById(add))?.focus();
  }
  function removePerson(p: Person) {
    if (people.length < 2) return;
    void focusAfter('.person button', people.findIndex((x) => x.id === p.id), 'addPerson');
    people = people.filter((x) => x.id !== p.id);
    for (const it of items) {
      if (!it.shares.includes(p.id)) continue;
      it.shares = it.shares.filter((s) => s !== p.id);
      if (!it.shares.length) it.orphan = true;
    }
    if (payerId === p.id) payerId = people[0].id;
  }
  function removeItem(it: Item) {
    void focusAfter('.items .del button', items.findIndex((x) => x.id === it.id), 'addItem');
    items = items.filter((x) => x.id !== it.id);
  }
  function addItem() {
    const name = cleanText(newItem, 'name', []);
    if (!name) return;
    const r = parseItem(newPrice);
    if (r.err) {
      priceErr = r.err;
      return;
    }
    items.push({ id: uid('i'), name, price: newPrice.trim(), shares: [] });
    newItem = '';
    newPrice = '';
    priceErr = '';
  }
  function toggleShare(it: Item, id: string) {
    it.shares = it.shares.includes(id) ? it.shares.filter((s) => s !== id) : [...it.shares, id];
    it.orphan = false;
  }

  function errText(code: string): string {
    return t(ERR.has('err.' + code) ? 'err.' + code : 'err.other');
  }
  const issues = $derived(
    parsed.flatMap((p, i) => [
      ...(p.err ? [`${items[i].name}: ${errText(p.err)}`] : []),
      ...p.warns.map((w) => `${items[i].name}: ${warnText(w, method, t)}`),
      ...(items[i].orphan ? [`${items[i].name}: ${t('split.orphan')}`] : [])
    ])
  );
  const pctBad = $derived(taxBp === null || tipBp === null);

  // every person who owes something gets their own code, all shown at once (no picking one at a time)
  type Share = { p: { id: string; name: string; due: number }; error?: string; out?: ReturnType<typeof build>; payload?: string; qr?: ReturnType<typeof makeQr> };
  const shares = $derived.by((): Share[] => {
    if (!calc || !payer) return [];
    const others = calc.people.filter((p: { id: string; due: number }) => p.id !== calc.payerId && p.due > 0);
    const f = formats[method as keyof typeof formats];
    return others.map((p: Share['p']): Share => {
      if (f.currencies && !f.currencies.includes(currency)) return { p, error: t('err.currency_unsupported') };
      try {
        const out = build(method, { ...mvals[method], amount: formatMinor(p.due, currency), currency });
        const payload = livePayload(exampleOn, out.payload);
        return { p, out, payload, qr: makeQr(payload, t('gen.qr_label')) };
      } catch (e) {
        if (e instanceof HopPayError) return { p, error: errText(e.code) };
        throw e;
      }
    });
  });
  const shareErr = $derived(shares.find((x) => x.error)?.error ?? '');
  const ready = $derived(shares.filter((x) => x.out && x.qr));
  // the same payment details are in every code, so what there is to say about them is said once
  const notes = $derived([...new Set(ready.flatMap((x) => x.out!.warnings))]);

  // sharing the result: a chat text, the system share sheet, one picture with every code, or one person's picture
  let copiedWhat = $state('');
  function flash(what: string) {
    copiedWhat = what;
    setTimeout(() => (copiedWhat === what ? (copiedWhat = '') : null), 1600);
  }
  const summary = $derived(
    calc && payer
      ? splitSummary({
          total: money(calc.total),
          payer: payer.name,
          scheme: ready[0]?.out?.display.scheme ?? '',
          sample: exampleOn,
          rows: calc.people.filter((p: Share['p']) => p.id !== calc.payerId && p.due > 0).map((p: Share['p']) => ({ name: p.name, amount: money(p.due), payload: shares.find((x) => x.p.id === p.id)?.payload }))
        }, t)
      : ''
  );
  async function copyText(text: string, what: string) {
    try {
      await navigator.clipboard.writeText(text);
      flash(what);
    } catch {
      /* clipboard blocked: the amounts are on screen */
    }
  }
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';
  async function shareAll() {
    const files: File[] = [];
    try {
      const f = ready.length ? new File([await sheet()], 'payhop-split.png', { type: 'image/png' }) : null;
      if (f && navigator.canShare?.({ files: [f] })) files.push(f);
    } catch {
      /* no picture from this browser: the text with the amounts is still shared */
    }
    try {
      await navigator.share(files.length ? { text: summary, files } : { text: summary });
    } catch {
      /* closed by the person, or not allowed: nothing to do */
    }
  }
  // the picture prints who pays and the receiver name in the code itself, so "check the name" can be checked
  const cardText = (x: Share) => pngText(x.out!.display, money(x.p.due), exampleOn, t);
  function sheet(): Promise<Blob> {
    return qrSheetPng(t('split.sheet_title', { payer: payer?.name ?? '', total: calc ? money(calc.total) : '' }), ready.map((x) => ({ text: x.payload!, t: { ...cardText(x), name: t('split.pays', { name: x.p.name, payer: x.out!.display.receiverName }) } })));
  }
  function saveBlob(b: Blob, name: string) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function downloadAll() {
    if (ready.length) saveBlob(await sheet(), `payhop-split${exampleOn ? '-sample' : ''}.png`);
  }
  async function downloadOne(x: Share) {
    saveBlob(await qrPng(x.payload!, { ...cardText(x), name: t('split.pays', { name: x.p.name, payer: x.out!.display.receiverName }) }), `payhop-split-${fileSlug(x.p.name, 'person')}.png`);
  }

  // a signed-in person can fill "pay the payer with" from a saved method (only those that work with the currency)
  const canUseSaved = $derived(account.ready && account.signedIn);
  $effect(() => {
    if (canUseSaved && !saved.loaded) void loadSaved();
  });
  const savedHere = $derived(saved.methods.filter((m) => methodsFor(currency).includes(m.format)));
  function pickSaved(e: Event) {
    const el = e.currentTarget as HTMLSelectElement;
    const m = saved.methods.find((x) => x.id === Number(el.value));
    el.value = '';
    if (!m || !mvals[m.format]) return;
    method = m.format;
    sampleOf = '';
    mvals[m.format] = applyMethod(mvals[m.format], m, emptyValues()[m.format]);
  }
</script>

<svelte:window onstorage={onStorage} />
<div class="wrap page">
  <div class="page-head"><h1>{t('split.title')}</h1><p>{t('split.sub')}</p>
    {#if !people.length && !items.length}<button type="button" class="btn btn--outline btn--sm" id="exampleBtn" style="margin-top:12px" onclick={loadExample}><Icon name="split" />{t('split.sample_btn')}</button>
    {:else if exampleOn}<button type="button" class="btn btn--ghost btn--sm" id="exampleClear" style="margin-top:12px" onclick={clearExample}>{t('split.sample_clear')}</button>{/if}
  </div>
  <div class="two">
    <div>
      <div class="card">
        <h2>{t('split.people')}</h2>
        <div class="people" id="people">
          {#each people as p (p.id)}
            <!-- the last person cannot be removed (someone paid the bill), so there is no button that would do nothing -->
            <span class="person">{p.name}{#if people.length > 1}<button type="button" aria-label={t('split.remove', { name: p.name })} onclick={() => removePerson(p)}>&times;</button>{/if}</span>
          {/each}
        </div>
        <form class="row" style="margin-top:14px;align-items:flex-end" onsubmit={(e) => { e.preventDefault(); addPerson(); }}>
          <label class="field field--narrow" style="max-width:14rem"><span class="lbl">{t('split.add_person')}</span><input class="input" id="newPerson" bind:value={newPerson} placeholder={t('split.person_ph')} maxlength="40" required></label>
          <button class="btn btn--outline" type="submit" id="addPerson">{t('split.add')}</button>
        </form>
      </div>

      <div class="card">
        <h2>{t('split.items')}</h2>
        {#if items.length}
          <table class="items">
            <thead><tr><th>{t('split.item')}</th><th class="p">{t('split.price')}</th><th>{t('split.shared_by')}</th><td class="del"></td></tr></thead>
            <tbody>
              {#each items as it, idx (it.id)}
                <tr>
                  <td class="nm"><input class="input input--cell" aria-label={t('split.item')} bind:value={it.name} onchange={() => (it.name = cleanText(it.name, 'name', []))} maxlength="40"></td>
                  <td class="p"><input class="input input--cell num" aria-label={t('split.price')} bind:value={it.price} inputmode="decimal" aria-invalid={parsed[idx]?.err ? 'true' : undefined}></td>
                  <td class="by">
                    <div class="who-t" role="group" aria-label={t('split.shared_by')}>
                      <button type="button" class="toggle" aria-pressed={!it.shares.length && !it.orphan} onclick={() => { it.shares = []; it.orphan = false; }}>{t('split.everyone')}</button>
                      {#each people as p (p.id)}
                        <button type="button" class="toggle" aria-pressed={it.shares.includes(p.id)} title={p.name} onclick={() => toggleShare(it, p.id)}>{p.name}</button>
                      {/each}
                    </div>
                  </td>
                  <td class="del"><button type="button" class="btn btn--sm btn--ghost btn--icon" style="width:28px;height:28px" aria-label={t('split.remove', { name: it.name })} onclick={() => removeItem(it)}>&times;</button></td>
                </tr>
              {/each}
            </tbody>
          </table>
        {/if}
        <form class="row" style="margin-top:14px;align-items:flex-end" onsubmit={(e) => { e.preventDefault(); addItem(); }}>
          <label class="field field--narrow" style="max-width:12rem"><span class="lbl">{t('split.item')}</span><input class="input" id="newItem" bind:value={newItem} placeholder={t('split.person_ph')} maxlength="40" required></label>
          <label class="field field--short" style="max-width:8rem"><span class="lbl">{t('split.price')}</span><input class="input num" id="newPrice" bind:value={newPrice} inputmode="decimal" placeholder={exp ? '0.00' : '0'} required aria-invalid={priceErr ? 'true' : undefined}></label>
          <button class="btn btn--outline" type="submit" id="addItem">{t('split.add_item')}</button>
        </form>
        {#if priceErr}<p class="err">{errText(priceErr)}</p>{/if}
        {#if issues.length}<ul class="warns" id="issues">{#each issues as m}<li>{m}</li>{/each}</ul>{/if}
      </div>

      <div class="card">
        <h2>{t('split.extras')}</h2>
        <div class="row">
          <label class="field field--xs"><span class="lbl">{t('split.tax')}</span><input class="input num" id="tax" bind:value={tax} inputmode="decimal" placeholder="0" aria-invalid={taxBp === null ? 'true' : undefined}></label>
          <label class="field field--xs"><span class="lbl">{t('split.tip')}</span><input class="input num" id="tip" bind:value={tip} inputmode="decimal" placeholder="0" aria-invalid={tipBp === null ? 'true' : undefined}></label>
          <label class="field field--short"><span class="lbl">{t('split.currency')}</span>
            <select class="select" id="cur" bind:value={currency}>{#each CURRENCIES as c}<option>{c}</option>{/each}</select></label>
          <label class="field field--short"><span class="lbl">{t('split.payer')}</span>
            <select class="select" id="payer" bind:value={payerId}>{#each people as p (p.id)}<option value={p.id}>{p.name}</option>{/each}</select></label>
          <label class="field field--short"><span class="lbl">{t('split.round')}</span>
            <select class="select" id="round" bind:value={roundTo}>
              <option value="0">{t('split.round_exact')}</option>
              {#each [1, 5, 10, 100, 1000] as r}<option value={String(r)}>{r}</option>{/each}
            </select></label>
        </div>
        {#if pctBad}<p class="err">{errText('percent_format')}</p>{/if}
        <p class="hint">{t('split.round_hint')}</p>
      </div>

      <div class="card" id="draftCard">
        <label class="check"><input type="checkbox" id="keepDraft" checked={keep} disabled={!account.ready} onchange={toggleKeep}><span>{t('split.keep')}</span></label>
        <p class="hint" style="margin:6px 0 0 28px">{t('split.keep_hint')}</p>
        {#if hiddenBill}<p class="note" id="keptHidden" style="margin:10px 0 0">{t('split.keep_hidden')}{' '}<a href={signInHref('/split')}>{t('top.signin')}</a></p>{/if}
        {#if keep && restored && (people.length || items.length)}<p class="note" id="draftRestored" style="margin:10px 0 0">{t('split.keep_restored')}</p>{/if}
        {#if keep && (people.length || items.length)}<button type="button" class="btn btn--ghost btn--sm" id="clearDraft" style="margin-top:10px" onclick={clearBill}>{t('split.keep_clear')}</button>{/if}
      </div>
    </div>

    <div>
      <div class="card" aria-live="polite">
        <h2>{t('split.owes')}</h2>
        {#if !calc}
          <p class="hint" id="result">{work.err ? errText(work.err) : parsed.some((p) => p.err) || pctBad ? t('split.fix_items') : people.length && items.some((i) => i.orphan) ? t('split.fix_shares') : t('split.empty')}</p>
        {:else}
          <div id="result">
            {#each calc.people as p (p.id)}
              {@const isPayer = p.id === calc.payerId}
              <div class="res-row">
                <div>
                  <div class="n">{p.name}{#if isPayer}{' '}<span class="chip chip--brand">{t('split.paid_bill')}</span>{/if}</div>
                  <div class="s num">{p.charges ? t('split.items_amt', { a: money(p.subtotal), b: money(p.charges) }) : t('split.items_only', { a: money(p.subtotal) })}{#if p.roundingDelta}&nbsp;·&nbsp;{t('split.rounding', { a: (p.roundingDelta > 0 ? '+' : '-') + money(Math.abs(p.roundingDelta)) })}{/if}</div>
                </div>
                <div class="amt num">{money(p.due)}</div>
                {#if isPayer || p.due <= 0}<span></span>{:else}<button class="btn btn--sm btn--ghost" aria-label={t('split.copy_amount_for', { name: p.name })} onclick={() => copyText(formatMinor(p.due, currency), 'amt' + p.id)}><Icon name="copy" />{copiedWhat === 'amt' + p.id ? t('gen.copied') : t('split.copy_amount')}</button>{/if}
              </div>
            {/each}
            <div class="kv" style="margin-top:8px"><span>{t('split.subtotal')}</span><b class="num">{money(calc.subtotal)}</b></div>
            {#each calc.charges as c}<div class="kv"><span>{c.label}</span><b class="num">{money(c.amount)}</b></div>{/each}
            <div class="tot"><span>{t('split.total')}</span><span class="num">{money(calc.total)}</span></div>
            {#if calc.warnings.includes('rounding_needs_payer')}<ul class="warns"><li>{t('split.warn_round')}</li></ul>{/if}
            {#if calc.warnings.includes('rounding_exceeds_total')}<ul class="warns"><li>{t('split.warn_round_over')}</li></ul>{/if}
          </div>

          <div class="method-box">
            <h2 style="margin-bottom:8px">{t('split.method_title')}</h2>
            <p class="hint" style="margin:0 0 10px">{t('split.method_hint', { payer: payer?.name ?? '' })}</p>
            {#if canUseSaved && !saved.loaded && saved.error === 'signin'}<SigninAgain />{/if}
            {#if canUseSaved && savedHere.length}
              <div class="field field--narrow" style="margin-bottom:12px">
                <label class="lbl" for="splitSaved">{t('gen.use_saved')}</label>
                <select class="select" id="splitSaved" onchange={pickSaved}>
                  <option value="">{t('gen.use_saved_pick')}</option>
                  {#each savedHere as m (m.id)}<option value={m.id}>{methodTitle(m)}</option>{/each}
                </select>
              </div>
            {/if}
            <div class="opts" style="display:flex;flex-wrap:wrap;gap:8px;margin-bottom:12px" role="radiogroup" aria-label={t('split.method_title')}>
              {#each methodsFor(currency) as m}
                <button type="button" class="toggle" role="radio" aria-checked={m === method} onclick={() => (method = m)}>{FORMAT_BY_ID[m].labelKey ? t(FORMAT_BY_ID[m].labelKey!) : FORMAT_BY_ID[m].label}</button>
              {/each}
            </div>
            {#if !methodsFor(currency).length}<p class="note" id="noMethod">{t('split.no_method', { cur: currency })}</p>{/if}
            <div class="form-grid">
              {#each FORMAT_BY_ID[method].fields.filter((f) => f.key !== 'amount' && f.key !== 'currency' && f.key !== 'note') as fd (method + fd.key)}
                <div class="field {fd.size ? 'field--' + fd.size : ''}">
                  <label class="lbl" for={'m_' + fd.key}>{t(fd.label)}</label>
                  <input class="input" id={'m_' + fd.key} bind:value={mvals[method][fd.key]} placeholder={fd.ph} spellcheck="false" autocapitalize="off">
                  {#if fd.scan}
                    <label class="btn btn--outline btn--sm scan-btn"><Icon name="qr" />{t('scan.btn')}<input type="file" accept="image/*" class="vh" onchange={(e) => scanInto(fd.key, e)}></label>
                    {#if scanMsg}<p class="err">{scanMsg}</p>{/if}
                  {/if}
                  {#if fd.hint && fd.scan}<p class="hint">{t(fd.hint)}</p>{/if}
                </div>
              {/each}
            </div>
          </div>

          <div id="shareQr">
            {#if exampleOn && shares.length}<div class="sample-badge" id="sampleBadge" role="note">{t('sample.badge')}</div><p class="hint" id="sampleUnpayable" style="margin:0 0 8px">{t('sample.unpayable')}</p>{/if}
            {#if shareErr}
              <p class="note">{t('split.no_qr', { reason: shareErr })}</p>
            {:else if ready.length}
              <div class="share-bar" id="shareBar">
                <button class="btn btn--sm btn--primary" id="copySummary" onclick={() => copyText(summary, 'sum')}><Icon name="copy" />{copiedWhat === 'sum' ? t('gen.copied') : t('split.copy_summary')}</button>
                {#if canShare}<button class="btn btn--sm btn--outline" id="shareAll" onclick={shareAll}>{t('split.share')}</button>{/if}
                <button class="btn btn--sm btn--outline" id="downloadAll" onclick={downloadAll}><Icon name="down" />{t('split.download_all')}</button>
              </div>
              {#if notes.length}<ul class="warns" id="codeNotes">{#each notes as w}<li>{warnText(w, method, t)}</li>{/each}</ul>{/if}
              <div class="qr-list" id="qrList">
                {#each ready as x (x.p.id)}
                  <div class="mini-qr" data-person={x.p.name}>
                    <div class="qrcard">{@html x.qr!.svg}</div>
                    <div>
                      <!-- who the code itself pays, as on the picture: that is what the person has to check -->
                      <div class="n">{t('split.pays', { name: x.p.name, payer: x.out!.display.receiverName })}</div>
                      {#if x.out!.display.receiverId !== x.out!.display.receiverName}<div class="hint mono">{x.out!.display.receiverId}</div>{/if}
                      <div class="amt2 num">{money(x.p.due)}</div>
                      <span class="chip">{x.out!.display.scheme}</span> <span class="chip chip--warn">{t('gen.not_tested')}</span>
                      <div class="actions" style="margin-top:8px"><button class="btn btn--sm btn--ghost" onclick={() => downloadOne(x)}><Icon name="down" />{t('split.png_one')}</button></div>
                    </div>
                  </div>
                {/each}
              </div>
            {/if}
          </div>
        {/if}
      </div>
    </div>
  </div>
</div>
