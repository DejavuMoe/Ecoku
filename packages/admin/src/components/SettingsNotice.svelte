<script lang="ts">
  // The line under the page head: why the last save failed (naming the settings), or a version conflict
  // with two ways on.
  let {
    conflict = false,
    errors = [],
    onlatest,
    onkeep
  }: { conflict?: boolean; errors?: string[]; onlatest: () => void; onkeep: () => void } = $props()
</script>

<div class="layout page-note">
  {#if conflict}<p role="alert" class="in-main notice notice-warn">
      <span>设置已在别处被修改。</span><span class="notice-actions"
        ><button type="button" onclick={onlatest} class="button">载入最新版本</button><button
          type="button"
          onclick={onkeep}
          class="button button-quiet">继续编辑</button
        ></span
      >
    </p>{:else if errors.length}<p role="alert" class="in-main notice notice-error">
      {#each errors as error, index (index)}{#if index}{' '}{/if}<span>{error}</span>{/each}
    </p>{/if}
</div>
