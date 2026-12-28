<script lang="ts">
  import { onMount } from 'svelte';
  import { i18n } from '../i18n/index.svelte';
  import en from '../i18n/en.json';
  import { build, HopPayError } from '../pay';
  import { FORMAT_DEFS, FORMAT_BY_ID, emptyValues, isPristine, showFieldError, defaultFormat, warnText } from '../formats';
  import { typed } from '../typed';
  import { fileSlug } from '../text.js';
  import { readQrFromFile } from '../scan';
  import { makeQr, qrPng } from '../qr';
  import { account, signInHref } from '../account.svelte';
  import { saved, loadSaved, saveMethod, saveBill } from '../saved.svelte';
  import { METHOD_KEYS, methodBody, methodTitle, applyMethod, billBody, errorKey, saveBlockedKey } from '../saved-model.js';
  import { isSample, hasSample, sampleValues, dropSampleRest, livePayload, pngText } from '../sample.js';
  import Icon from '../Icon.svelte';
  import SigninAgain from '../SigninAgain.svelte';

  const t = (k: string, v?: Record<string, string | number>) => i18n.t(k, v);
  const ERR = new Set(Object.keys(en).filter((k) => k.startsWith('err.')));

  // Indonesian visitors start on QRIS, everyone else on PayPal.me. The language may load after this page; until the
  // person picks a format themselves, the start format follows it.
  let fmt = $state(typed.generate?.fmt ?? defaultFormat(i18n.locale));
  let fmtChosen = typed.generate?.fmtChosen ?? false;
  const pickFmt = (id: string) => {
    if (id !== fmt) otherReceiver();
    fmt = id;
    fmtChosen = true;
  };
  $effect(() => {
    const want = defaultFormat(i18n.locale);
    if (!fmtChosen && want !== fmt && isPristine(def, vals[fmt])) fmt = want;
  });
  let vals = $state(typed.generate?.vals ?? emptyValues());
  let touched = $state<Record<string, boolean>>({});
  let confirmed = $state(false);
  let copied = $state(false);

  // saving: only for a signed-in account, one item at a time, after its own ticked box
  let consentMethod = $state(false);
  let consentBill = $state(false);
  let saveLabel = $state('');
  let saveMsg = $state<{ ok: boolean; text: string; signin?: boolean } | null>(null);
  let saving = $state(false);
  // the name for the method, the two ticks and the "saved" line are about the code on the screen, not the next one
  function otherReceiver() {
    saveLabel = '';
    consentMethod = consentBill = false;
    saveMsg = null;
  }
  // on a phone or tablet the "save" card is folded so the code comes right after the form; on a wide screen it is open and stays open
  const narrowMq = typeof matchMedia === 'function' ? matchMedia('(max-width: 1024px)') : null;
  let saveOpen = $state(!narrowMq?.matches);
  const foldSave = (e: MouseEvent) => { if (!narrowMq?.matches) e.preventDefault(); };
  const canSave = $derived(account.ready && account.signedIn);
  $effect(() => {
    if (canSave && !saved.loaded) void loadSaved();
  });

  const def = $derived(FORMAT_BY_ID[fmt]);

  // Sample mode: on while the form holds a documented example value that says who gets paid (lib/sample.js).
  // Nothing about it is stored: a reload starts empty, and a sample can be neither saved nor added to the history.
  const sample = $derived(isSample(fmt, vals[fmt]));
  // typing over the sample's receiver ends sample mode: the rest of the sample goes too
  let sampleOf = '';
  $effect(() => {
    if (sampleOf === fmt && !sample) vals[fmt] = dropSampleRest(fmt, vals[fmt]);
    sampleOf = sample ? fmt : '';
  });
  // the sample fills the format you picked: every format has one (lib/sample.js)
  function loadSample() {
    if (!hasSample(fmt)) return;
    vals[fmt] = { ...vals[fmt], ...sampleValues(fmt) };
    touched = {};
    confirmed = false;
    otherReceiver();
  }
  function clearSample() {
    vals[fmt] = emptyValues()[fmt];
    touched = {};
    confirmed = false;
  }
  onMount(() => {
    // the link under the home hero: /generate?sample=1 comes up with the sample filled in
    const q = new URLSearchParams(location.search);
    if (q.has('sample')) {
      // after the language is in, so an Indonesian visitor gets the QRIS sample
      void i18n.loaded.then(() => {
        if (!fmtChosen) fmt = defaultFormat(i18n.locale);
        if (sample || isPristine(def, vals[fmt])) loadSample(); // never over something the person typed
      });
      q.delete('sample');
      const rest = q.toString();
      history.replaceState(null, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    }
    return () => (typed.generate = { fmt, fmtChosen, vals: $state.snapshot(vals) });
  });

  type Built = ReturnType<typeof build>;
  const result = $derived.by((): { ok: true; out: Built; payload: string; qr: ReturnType<typeof makeQr> } | { ok: false; code: string; field: string | null } => {
    try {
      const out = build(fmt, vals[fmt]);
      // the text box, the copy button and the PNG carry what is in the code; in sample mode it is not payable
      const payload = livePayload(sample, out.payload);
      return { ok: true, out, payload, qr: makeQr(payload, t('gen.qr_label')) };
    } catch (e) {
      if (e instanceof HopPayError) return { ok: false, code: e.code, field: e.field };
      throw e;
    }
  });

  const payload = $derived(result.ok ? result.payload : '');
  const qr = $derived(result.ok ? result.qr : null);

  // a new payload means a new thing to confirm
  let lastPayload = '';
  $effect(() => {
    const p = result.ok ? result.out.payload : '';
    if (p !== lastPayload) {
      lastPayload = p;
      confirmed = false;
      consentBill = false;
      saveMsg = null;
    }
  });

  // the tick "store this account number" is for the receiver it was given for
  const receiver = $derived(JSON.stringify((METHOD_KEYS as Record<string, string[]>)[fmt].map((k) => vals[fmt][k])));
  let lastReceiver = '';
  $effect(() => {
    if (receiver !== lastReceiver) consentMethod = false;
    lastReceiver = receiver;
  });

  function errText(code: string): string {
    return t(ERR.has('err.' + code) ? 'err.' + code : 'err.other');
  }
  // nothing typed yet: no red fields, and the code panel asks to fill the form in
  const pristine = $derived(isPristine(def, vals[fmt]));
  function fieldError(key: string): string {
    if (result.ok || !showFieldError(key, result.field, pristine)) return '';
    return errText(result.code);
  }
  /** The label of the field the error is about, for "check this field" in the code panel ('' when it is no field of the form). */
  const errLabel = $derived.by(() => {
    if (result.ok) return '';
    const fd = def.fields.find((f) => f.key === result.field);
    return fd ? t(fd.label) : '';
  });
  const methodWhy = $derived(saveBlockedKey({ ready: result.ok, consent: consentMethod, full: saved.methodsTotal >= saved.maxMethods }));
  const billWhy = $derived(saveBlockedKey({ ready: result.ok, consent: consentBill }));
  function amountText(d: Built['display']): string {
    return d.amount ? `${d.amount} ${d.currency}${d.token ? ' (' + d.token + ')' : ''}` : '';
  }

  // "Read from a picture": the QR text of a photo or screenshot, read in this tab
  let scanMsg = $state('');
  async function scanInto(key: string, e: Event) {
    const input = e.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    scanMsg = '';
    const into = fmt; // reading takes a moment, and another format may be open by then
    try {
      const text = await readQrFromFile(file);
      if (!text) { scanMsg = t('scan.none'); return; }
      vals[into][key] = text;
      touched[into + key] = true;
    } catch {
      scanMsg = t('scan.none');
    }
  }

  function pickSaved(e: Event) {
    const id = Number((e.currentTarget as HTMLSelectElement).value);
    const m = saved.methods.find((x) => x.id === id);
    if (!m || !vals[m.format]) return;
    pickFmt(m.format);
    otherReceiver();
    sampleOf = '';
    vals[m.format] = applyMethod(vals[m.format], m, emptyValues()[m.format]);
    touched = {};
    (e.currentTarget as HTMLSelectElement).value = '';
  }

  async function keep(kind: 'method' | 'bill') {
    if (!result.ok || saving || sample) return;
    saving = true;
    saveMsg = null;
    const about = result.out.payload;
    const r =
      kind === 'method'
        ? await saveMethod(methodBody(fmt, vals[fmt], saveLabel, consentMethod))
        : await saveBill(billBody(fmt, result.out.display, result.out.payload, consentBill));
    saving = false;
    if (!result.ok || result.out.payload !== about) return; // the form is about something else by now
    if (r.ok) {
      saveMsg = { ok: true, text: t('gen.saved_ok') };
      if (kind === 'method') { consentMethod = false; saveLabel = ''; } else consentBill = false;
    } else {
      saveMsg = { ok: false, signin: r.code === 'signin', text: t(errorKey(r.code), { n: r.wait ?? saved.maxMethods }) };
    }
  }

  async function download() {
    if (!result.ok || (!confirmed && !sample)) return;
    const d = result.out.display;
    const blob = await qrPng(payload, pngText(d, amountText(d), sample, t));
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `payhop-${sample ? 'sample-' : ''}${fmt}-${fileSlug(d.receiverName, 'code')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function copy() {
    if (!result.ok) return;
    try {
      await navigator.clipboard.writeText(payload);
      copied = true;
      setTimeout(() => (copied = false), 1600);
    } catch {
      /* clipboard blocked: the text is on screen anyway */
    }
  }
</script>

{#snippet picker()}
  <div class="field field--narrow" style="margin-bottom:14px">
    <label class="lbl" for="useSaved">{t('gen.use_saved')}</label>
    <select class="select" id="useSaved" onchange={pickSaved}>
      <option value="">{t('gen.use_saved_pick')}</option>
      {#each saved.methods as m (m.id)}<option value={m.id}>{methodTitle(m)}</option>{/each}
    </select>
  </div>
{/snippet}

<div class="wrap page">
  <div class="page-head"><h1>{t('gen.title')}</h1><p>{t('gen.sub')}</p></div>
  <div class="two">
    <div class="col-a">
      <div class="card" id="formCard">
        <div class="sample-row">
          <button type="button" class="btn btn--outline btn--sm" id="sampleBtn" onclick={loadSample}><Icon name="qr" />{t('gen.sample_btn')}</button>
          {#if sample}<button type="button" class="btn btn--ghost btn--sm" id="sampleClear" onclick={clearSample}>{t('sample.clear')}</button>{/if}
        </div>
        <div class="fmt-groups">
          {#each ['links', 'bank'] as g}
            <div class="g">
              <b>{t('fmt.' + g)}</b>
              <div class="opts" role="radiogroup" aria-label={t('fmt.' + g)}>
                {#each FORMAT_DEFS.filter((f) => f.group === g) as f}
                  <button type="button" class="toggle" role="radio" aria-checked={f.id === fmt} data-fmt={f.id} onclick={() => pickFmt(f.id)}>{f.labelKey ? t(f.labelKey) : f.label}</button>
                {/each}
              </div>
            </div>
          {/each}
        </div>
        <form class="form-grid" autocomplete="off" onsubmit={(e) => e.preventDefault()}>
          {#each def.fields as fd (fmt + fd.key)}
            {@const err = fieldError(fd.key)}
            <div class="field {fd.size ? 'field--' + fd.size : ''}">
              <label class="lbl" for={'f_' + fd.key}>{t(fd.label)}{#if fd.req}<span class="req" aria-hidden="true"> *</span><span class="vh"> ({t('f.required')})</span>{/if}</label>
              {#if fd.select}
                <select class="select" id={'f_' + fd.key} bind:value={vals[fmt][fd.key]}>
                  {#each fd.select as o}<option>{o}</option>{/each}
                </select>
              {:else}
                <input class="input" class:num={fd.num} id={'f_' + fd.key} required={fd.req || undefined} bind:value={vals[fmt][fd.key]} placeholder={fd.ph} spellcheck="false" autocapitalize="off"
                  inputmode={fd.num ? 'decimal' : undefined} aria-invalid={err ? 'true' : undefined} onblur={() => (touched[fmt + fd.key] = true)}>
              {/if}
              {#if fd.scan}
                <label class="btn btn--outline btn--sm scan-btn"><Icon name="qr" />{t('scan.btn')}<input type="file" accept="image/*" class="vh" id={'scan_' + fd.key} onchange={(e) => scanInto(fd.key, e)}></label>
                {#if scanMsg}<p class="err" id="scanMsg">{scanMsg}</p>{/if}
              {/if}
              {#if fd.hint}<p class="hint">{t(fd.hint)}</p>{/if}
              {#if err}<p class="err">{err}</p>{/if}
            </div>
          {/each}
        </form>
        {#if def.fields.some((f) => f.req)}<p class="hint" id="reqNote"><span class="req" aria-hidden="true">*</span> {t('f.required_note')}</p>{/if}
      </div>
      <details class="card fold" id="saveCard" bind:open={saveOpen}>
        <summary onclick={foldSave}><h2>{t('gen.save_title')}</h2></summary>
        {#if sample}
          {#if canSave && saved.loaded && saved.enabled && saved.methods.length}
            {@render picker()}
          {/if}
          <p class="hint" style="margin:0" id="sampleNoSave">{t('sample.nosave')}</p>
        {:else if canSave && saved.loaded && saved.enabled}
          {#if saved.methods.length}
            {@render picker()}
          {/if}
          <div class="field field--narrow" style="margin-bottom:12px">
            <label class="lbl" for="saveLabel">{t('gen.save_label')}</label>
            <input class="input" id="saveLabel" maxlength="60" bind:value={saveLabel} autocomplete="off">
          </div>
          <label class="check"><input type="checkbox" id="consentMethod" bind:checked={consentMethod}><span>{t('gen.save_consent')}</span></label>
          <div class="actions"><button class="btn btn--outline" id="saveMethod" disabled={!!methodWhy || saving} aria-describedby={methodWhy ? 'saveMethodWhy' : undefined} onclick={() => keep('method')}>{t('gen.save_btn')}</button></div>
          {#if methodWhy}<p class="hint" id="saveMethodWhy">{t(methodWhy, { n: saved.maxMethods })}</p>{/if}
          <hr class="sep">
          <label class="check"><input type="checkbox" id="consentBill" bind:checked={consentBill}><span>{t('gen.hist_consent')}</span></label>
          {#if saved.billsTotal >= saved.keepBills}<p class="hint" id="historyFull">{t('saved.bills_full', { n: saved.keepBills })}</p>{/if}
          <div class="actions"><button class="btn btn--outline" id="saveBill" disabled={!!billWhy || saving} aria-describedby={billWhy ? 'saveBillWhy' : undefined} onclick={() => keep('bill')}>{t('gen.hist_btn')}</button></div>
          {#if billWhy}<p class="hint" id="saveBillWhy">{t(billWhy)}</p>{/if}
          {#if saveMsg?.signin}<SigninAgain id="saveMsg" onback={() => (saveMsg = null)} />{:else if saveMsg}<p class={saveMsg.ok ? 'hint' : 'err'} role="status" id="saveMsg">{saveMsg.text}</p>{/if}
          <p class="hint">{t('saved.encrypted')}</p>
        {:else if canSave && saved.loaded}
          <p class="hint" style="margin:0">{t('saved.off')}</p>
        {:else if canSave}
          {#if saved.error === 'signin'}<SigninAgain id="savedErr" />{:else if saved.error}<p class="err" id="savedErr" role="alert">{t('dash.err_load')}</p>{:else}<p class="hint" style="margin:0">…</p>{/if}
        {:else}
          <p class="hint" style="margin:0 0 12px">{t('gen.save_hint')}</p>
          {#if account.ready && account.sso}<a class="btn btn--outline" id="saveSignin" href={signInHref('/generate')}>{t('top.signin')}</a>{/if}
        {/if}
      </details>
    </div>

    <div class="col-b">
      <div class="card" aria-live="polite">
        {#if result.ok && qr}
          {@const d = result.out.display}
          <div class="qrcard" id="qrBox">
            {#if sample}<div class="sample-badge" id="sampleBadge" role="note">{t('sample.badge')}</div>{/if}
            {@html qr.svg}
            <div class="cap">{d.receiverName}</div>
            {#if d.amount}<div class="cap2 num">{amountText(d)}</div>{:else}<div class="cap2">{t('gen.any_amount')}</div>{/if}
          </div>
          <div class="who" id="who">
            <span class="k">{t('gen.pays')}</span>
            <span class="v">{d.receiverName}</span>
            <span class="k mono">{d.receiverId}</span>
            <div class="m">
              <span class="chip chip--brand">{d.scheme}</span>
              {#if d.amount}<span class="chip num">{amountText(d)}</span>{:else}<span class="chip">{t('gen.no_amount')}</span>{/if}
              <span class="chip chip--warn">{t('gen.not_tested')}</span>
            </div>
            {#if sample}<p class="hint" id="sampleUnpayable">{t('sample.unpayable')}</p>{/if}
          </div>
          {#if result.out.warnings.length}
            <ul class="warns">{#each result.out.warnings as w}<li>{warnText(w, fmt, t)}</li>{/each}</ul>
          {/if}
          {#if !sample}<label class="check consent"><input type="checkbox" id="confirm" bind:checked={confirmed}><span>{t('gen.confirm')}</span></label>{/if}
          <div class="actions">
            <button class="btn btn--primary" id="dl" disabled={!confirmed && !sample} onclick={download}><Icon name="down" />{t('gen.download')}</button>
            <button class="btn btn--outline" id="cp" onclick={copy}><Icon name="copy" />{copied ? t('gen.copied') : t('gen.copy')}</button>
          </div>
          <div class="payload mono" id="payload">{payload}</div>
          <p class="note">{t('gen.png_note')}</p>
        {:else}
          <div class="qrcard off" id="qrBox">{pristine ? t('gen.fill') : errLabel ? t('gen.fix_field', { field: errLabel }) : !result.ok && result.code === 'too_long' ? errText('too_long') : t('gen.fix')}</div>
        {/if}
      </div>
    </div>
  </div>
</div>
