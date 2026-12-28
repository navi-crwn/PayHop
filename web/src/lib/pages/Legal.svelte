<script lang="ts">
  import { i18n } from '../i18n/index.svelte';
  import { account } from '../account.svelte';
  import { hubBase, hubPages } from '../feedback.js';

  let { kind }: { kind: 'terms' | 'priv' } = $props();
  const t = (k: string, v?: Record<string, string>) => i18n.t(k, v);
  // the text changed on this date; bump it whenever the terms or the privacy text change
  const UPDATED = '2026-12-28';
  // the Feedback sentence is shown only where the Feedback link is: with a hub address
  const hub = $derived(kind === 'priv' ? hubBase(account.hubUrl) : '');
  const parts = $derived(t('priv.p6').split('{link}'));
  // whom to ask is the hub this PayHop is connected to, wherever that is; until its address is known the line waits
  const site = $derived(hubPages(account.hubUrl, typeof location === 'undefined' ? '' : location.hostname));
  const ask = $derived(t('priv.p4').split('{hub}'));
</script>

<div class="wrap page legal">
  <div class="page-head"><h1>{t(kind + '.t')}</h1><p>{t('legal.updated', { date: UPDATED })}</p></div>
  <div class="card">
    {#each kind === 'priv' ? [1, 2, 5, 3, 4] : [1, 2, 3, 5, 4] as n}
      {#if kind === 'priv' && n === 4}{#if site || account.ready}<p id="dataContact">{#if site}{ask[0]}<a href="{site}/contact" rel="noopener">{site.replace(/^https?:\/\//, '')}</a>{ask[1] ?? ''}{:else}{t('priv.p4_none')}{/if}</p>{/if}
      {:else}<p>{t(kind + '.p' + n)}</p>{/if}
    {/each}
    {#if hub}<p id="feedbackNote">{parts[0]}<a href="{hub}/privacy" rel="noopener">{t('priv.p6_link')}</a>{parts[1] ?? ''}</p>{/if}
  </div>
</div>
