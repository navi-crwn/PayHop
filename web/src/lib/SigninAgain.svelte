<script lang="ts">
  /* The hub has to vouch for a sign-in every few minutes, and only a page load asks it. On a page that is in use a
     reload would lose what was typed, so this refreshes the sign-in in another tab; coming back here goes on. */
  import { i18n } from './i18n/index.svelte';
  import { account, loadAccount, signInHref } from './account.svelte';
  import { loadSaved } from './saved.svelte';

  let { id, onback }: { id?: string; onback?: () => void } = $props();
  let asked = false;
  async function back() {
    if (!asked || document.visibilityState === 'hidden') return;
    if (!(await loadAccount(true)) || !(await loadSaved()).ok) return; // not signed in yet: the line stays
    asked = false;
    onback?.();
  }
</script>

<svelte:window onfocus={back} />
<svelte:document onvisibilitychange={back} />
<p class="err signin-again" role="alert" {id}>{i18n.t('saved.err_signin')}{#if account.sso}{' '}<a href={signInHref('/dashboard')} target="_blank" rel="noopener" onclick={() => (asked = true)}>{i18n.t('saved.signin_tab')}</a>{/if}</p>
