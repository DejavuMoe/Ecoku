<script lang="ts">
  let {
    busy,
    errorCount = 0,
    errors = [],
    status = '有未保存的修改',
    saveLabel = '保存',
    discardLabel = '撤销修改',
    onsave,
    ondiscard
  }: {
    busy: boolean
    errorCount?: number
    // Why the last save failed, one line per channel.
    errors?: string[]
    status?: string
    saveLabel?: string
    discardLabel?: string
    onsave: () => void
    ondiscard: () => void
  } = $props()
</script>

<div class="savebar-dock layout">
  <div role="region" aria-label="保存修改" class={['savebar in-main', { 'is-error': !busy && (errorCount || errors.length) }]}>
    <p aria-live="polite" class="savebar-status">
      <span aria-hidden="true" class="savebar-dot"></span>{#if busy}<span>正在保存…</span>{:else if errorCount}<span
          >{`有 ${errorCount} 处需要修改`}</span
        >{:else if errors.length}{#each errors as error, index (index)}<span class="savebar-error">{error}</span
          >{/each}{:else}<span>{status}</span>{/if}
    </p>
    <span class="savebar-actions"
      ><button
        type="button"
        aria-disabled={busy ? 'true' : undefined}
        onclick={() => {
          if (!busy) ondiscard()
        }}
        class="button button-quiet">{discardLabel}</button
      ><button
        type="button"
        aria-disabled={busy ? 'true' : undefined}
        onclick={() => {
          if (!busy) onsave()
        }}
        class="button button-primary save-button">{busy ? '保存中…' : saveLabel}</button
      ></span
    >
  </div>
</div>
