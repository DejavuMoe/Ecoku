<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte'

  // Until a settings page has been read it shows no form at all, never default values. After a short wait one
  // quiet line says the settings are being read; a failed read offers 「重新读取」, which keeps its place (busy)
  // while it runs, so focus stays on it.
  let {
    loading,
    message,
    ready,
    heading,
    onretry
  }: { loading: boolean; message: string; ready: boolean; heading: string; onretry: () => unknown } = $props()

  let slow = $state(false)
  let retrying = $state(false)
  let shownMessage = $state('')
  $effect(() => {
    if (message) shownMessage = message
  })
  $effect(() => {
    if (ready || !loading || retrying) {
      slow = false
      return
    }
    const timer = setTimeout(() => {
      slow = true
    }, 300)
    return () => clearTimeout(timer)
  })
  $effect(() => {
    if (!ready || !retrying) return
    retrying = false
    // The form replaces the retry button; reading continues from the page title.
    void tick().then(() => document.getElementById(heading)?.focus())
  })
  $effect(() => {
    if (!loading && message) retrying = false
  })
  function retry() {
    if (loading) return
    retrying = true
    void onretry()
  }
  // After a failed read, the connection coming back retries once by itself.
  let onlineRetried = false
  function online() {
    if (!message || loading || onlineRetried) return
    onlineRetried = true
    retry()
  }
  onMount(() => window.addEventListener('online', online))
  onDestroy(() => window.removeEventListener('online', online))
</script>

{#if !ready}<div class="layout settings-state" aria-busy={loading ? 'true' : undefined}>
    {#if message || retrying}<section role="alert" class="in-main service-error">
        <h3>设置没有读取出来</h3>
        <p>{message || shownMessage}</p>
        <button type="button" aria-disabled={loading ? 'true' : undefined} onclick={retry} class="button"
          >{loading ? '正在读取…' : '重新读取'}</button
        >
      </section>{:else if slow}<p role="status" class="in-main settings-wait">正在读取设置…</p>{/if}
  </div>{/if}
