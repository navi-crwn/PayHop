<script lang="ts">
  import { onMount, tick } from 'svelte';
  import { i18n } from '../i18n/index.svelte';
  import { account } from '../account.svelte';
  import { saved, loadSaved, deleteMethod, deleteBill, deleteEverything, type Result } from '../saved.svelte';
  import { methodTitle, FORMAT_NAMES, maskId, ID_KEY, errorKey, doubtfulMethods, billAddress } from '../saved-model.js';
  import { route, setHash } from '../router.svelte';
  import Icon from '../Icon.svelte';
  import SigninAgain from '../SigninAgain.svelte';
  import Announcement from '../Announcement.svelte';

  const t = (k: string, v?: Record<string, string | number>) => i18n.t(k, v);

  type Target = { kind: 'method' | 'bill' | 'all'; id?: number; name?: string };
  let target = $state<Target | null>(null);
  let dlg = $state<HTMLDialogElement>();
  // the last thing that went wrong (null when nothing did): its message key and how long to wait
  let err = $state<{ key: string; n: number } | null>(null);
  const failure = (r: Result, other: string) => (r.ok ? null : { key: r.code === 'signin' || r.code === 'rate_limited' ? errorKey(r.code) : other, n: r.wait ?? 60 });
  let busy = $state(false);

  // The saved methods and the bill history are two tabs, so a long history no longer makes the page
  // several screens tall. The tab is in the address (#methods, #history): a link or a reload opens the same one.
  type Tab = 'methods' | 'history';
  const tab = $derived<Tab>(route.hash === '#history' ? 'history' : 'methods');
  const pick = (next: Tab) => setHash('#' + next);
  // arrow keys move between the tabs, as in any tab list
  function tabKey(e: KeyboardEvent) {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    pick(tab === 'methods' ? 'history' : 'methods');
    document.getElementById('tab-' + tab)?.focus();
  }

  onMount(() => {
    void loadSaved().then((r) => (err = failure(r, 'dash.err_load')));
  });

  // a long history opens twenty bills at a time
  const STEP = 20;
  let shown = $state(STEP);
  let billList = $state<HTMLElement>();
  async function showMore() {
    const from = shown;
    shown += STEP;
    await tick();
    (billList?.children[from] as HTMLElement | undefined)?.focus(); // the button may be gone: go on where the new ones start
  }

  const date = (s: number) => new Date(s * 1000).toLocaleDateString(i18n.locale, { year: 'numeric', month: 'short', day: 'numeric' });
  const doubtful = $derived(doubtfulMethods(saved.methods));
  const hasAny = $derived(saved.methods.length + saved.bills.length + saved.unreadable > 0);
  const fmtName = (f: string) => (FORMAT_NAMES as Record<string, string>)[f] ?? f;

  function ask(tg: Target) {
    target = tg;
    queueMicrotask(() => dlg?.showModal());
  }
  function close() {
    dlg?.close();
    target = null;
  }
  async function confirmDelete() {
    if (!target || busy) return;
    busy = true;
    const tg = target;
    const list = tg.kind === 'bill' ? saved.bills : saved.methods;
    const at = list.findIndex((x) => x.id === tg.id);
    const r = tg.kind === 'all' ? await deleteEverything() : tg.kind === 'method' ? await deleteMethod(tg.id!) : await deleteBill(tg.id!);
    busy = false;
    err = failure(r, 'dash.err_delete');
    close();
    // the row went, and its button with it: go on at the next row, or at the tab when nothing is left
    await tick();
    if (!r.ok || document.activeElement !== document.body) return;
    const rows = tg.kind === 'all' ? [] : [...document.querySelectorAll<HTMLElement>((tg.kind === 'bill' ? '#history' : '#methods') + ' .srows li > button')];
    (rows[Math.min(at, rows.length - 1)] ?? document.getElementById('tab-' + tab))?.focus();
  }
</script>

<div class="wrap page">
  <Announcement />
  <div class="page-head"><h1>{t('dash.welcome', { name: account.name || account.email })}</h1><p>{t('dash.sub')}</p></div>
  <div class="qa">
    <a href="/generate"><Icon name="qr" /><b>{t('nav.generate')}</b><span>{t('gen.sub')}</span></a>
    <a href="/split"><Icon name="split" /><b>{t('nav.split')}</b><span>{t('split.sub')}</span></a>
  </div>

  {#if saved.loaded && !saved.enabled}
    <p class="note" role="status" id="savedOff">{t('saved.off')}</p>
  {:else if err?.key === 'saved.err_signin'}
    <SigninAgain id="dashErr" onback={() => (err = null)} />
  {:else if err}
    <p class="note" role="alert" id="dashErr">{t(err.key, { n: err.n })}</p>
  {/if}
  {#if saved.unreadable > 0}<p class="note" role="status">{t('saved.unreadable', { n: saved.unreadable })}</p>{/if}

  <div class="dash-tabs" role="tablist" aria-label={t('dash.tabs')}>
    <button type="button" role="tab" id="tab-methods" aria-controls="methods" aria-selected={tab === 'methods'} tabindex={tab === 'methods' ? 0 : -1} onclick={() => pick('methods')} onkeydown={tabKey}>{t('dash.methods_t')}{#if saved.enabled}<span class="chip">{saved.methods.length}</span>{/if}</button>
    <button type="button" role="tab" id="tab-history" aria-controls="history" aria-selected={tab === 'history'} tabindex={tab === 'history' ? 0 : -1} onclick={() => pick('history')} onkeydown={tabKey}>{t('dash.history_t')}{#if saved.enabled}<span class="chip">{saved.bills.length}</span>{/if}</button>
  </div>

  <div class="cards dash-panels">
    <div class="card" id="methods" role="tabpanel" aria-labelledby="tab-methods" hidden={tab !== 'methods'}>
      <div class="card-h"><h2 id="methodsT">{t('dash.methods_t')}</h2>{#if saved.enabled}<span class="chip">{t('dash.count', { n: saved.methods.length, max: saved.maxMethods })}</span>{/if}</div>
      <p class="hint" style="margin:0 0 12px">{t('dash.methods_p')}</p>
      {#if saved.enabled && saved.methodsTotal >= saved.maxMethods}<p class="note" id="methodsFull" style="margin:0 0 12px">{t('saved.err_limit', { n: saved.maxMethods })}</p>{/if}
      {#if saved.enabled && saved.methods.length}
        <ul class="srows">
          {#each saved.methods as m (m.id)}
            <li>
              <div class="s-main">
                <b>{methodTitle(m)}</b>
                <span class="s-sub"><span class="chip chip--brand">{fmtName(m.format)}</span>{#if m.label}<span class="mono">{maskId(m.values[(ID_KEY as Record<string, string>)[m.format]])}</span>{/if}<span>{t('dash.saved_on', { date: date(m.created_at) })}</span></span>
                {#if doubtful.has(m.id)}<span class="hint doubt">{t('dash.check_name', { name: doubtful.get(m.id)! })}</span>{/if}
              </div>
              <button class="btn btn--sm btn--outline" type="button" aria-label={`${t('dash.delete')}: ${methodTitle(m)}`} onclick={() => ask({ kind: 'method', id: m.id, name: methodTitle(m) })}>{t('dash.delete')}</button>
            </li>
          {/each}
        </ul>
      {:else if saved.enabled && saved.loaded}
        <p class="empty">{t('dash.methods_empty')}</p>
      {/if}
    </div>

    <div class="card" id="history" role="tabpanel" aria-labelledby="tab-history" hidden={tab !== 'history'}>
      <div class="card-h"><h2 id="historyT">{t('dash.history_t')}</h2>{#if saved.enabled}<span class="chip">{t('dash.count', { n: saved.bills.length, max: saved.keepBills })}</span>{/if}</div>
      <p class="hint" style="margin:0 0 12px">{t('dash.history_p', { n: saved.keepBills })}</p>
      {#if saved.enabled && saved.billsTotal >= saved.keepBills}<p class="note" id="billsFull" style="margin:0 0 12px">{t('saved.bills_full', { n: saved.keepBills })}</p>{/if}
      {#if saved.enabled && saved.bills.length}
        <ul class="srows" bind:this={billList}>
          {#each saved.bills.slice(0, shown) as b (b.id)}
            <li tabindex="-1">
              <div class="s-main">
                <b>{b.receiver || fmtName(b.format)}</b>
                <span class="s-sub"><span class="chip chip--brand">{fmtName(b.format)}</span><span class="num">{b.amount ? `${b.amount} ${b.currency}` : t('gen.no_amount')}</span>{#if billAddress(b)}<span class="mono">{billAddress(b)}</span>{/if}<span>{t('dash.saved_on', { date: date(b.created_at) })}</span></span>
              </div>
              <button class="btn btn--sm btn--outline" type="button" aria-label={`${t('dash.delete')}: ${b.receiver || fmtName(b.format)}`} onclick={() => ask({ kind: 'bill', id: b.id, name: b.receiver || fmtName(b.format) })}>{t('dash.delete')}</button>
            </li>
          {/each}
        </ul>
        {#if saved.bills.length > shown}<div class="actions more"><button class="btn btn--outline" type="button" id="moreBills" onclick={showMore}>{t('dash.show_more')}</button><span class="hint num">{t('dash.count', { n: shown, max: saved.bills.length })}</span></div>{/if}
      {:else if saved.enabled && saved.loaded}
        <p class="empty">{t('dash.history_empty')}</p>
      {/if}
    </div>
  </div>

  {#if saved.enabled}
    <p class="hint">{t('saved.encrypted')}</p>
    {#if hasAny}<div class="actions"><button class="btn btn--outline" type="button" id="deleteAll" onclick={() => ask({ kind: 'all' })}>{t('dash.delete_all')}</button></div>{/if}
  {/if}
</div>

<dialog class="confirm" bind:this={dlg} aria-labelledby="delT" onclose={() => (target = null)}>
  {#if target}
    <h2 id="delT">{target.kind === 'all' ? t('dash.del_title_all') : t('dash.del_title_one')}</h2>
    <p>{target.kind === 'all' ? t('dash.del_body_all') : t('dash.del_body_one', { name: target.name ?? '' })}</p>
    <div class="actions">
      <button class="btn btn--outline" type="button" onclick={close}>{t('dash.cancel')}</button>
      <button class="btn btn--danger" type="button" id="confirmDelete" disabled={busy} onclick={confirmDelete}>{t('dash.delete')}</button>
    </div>
  {/if}
</dialog>
