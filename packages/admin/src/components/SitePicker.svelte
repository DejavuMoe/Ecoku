<script lang="ts">
  import { tick, onMount, onDestroy } from 'svelte'

  import { useAdminStore } from '../stores/admin.svelte'
  import type { SiteSummary } from '../types'
  import { createTypeAhead, isTypeAhead, menuMove } from '../menu'
  import AdminIcon from './AdminIcon.svelte'

  let { creating = false, onselect }: { creating?: boolean; onselect: (id: string) => void } = $props()
  const store = useAdminStore()
  let open = $state(false)
  let picker = $state<HTMLElement | null>(null)
  let trigger = $state<HTMLButtonElement | null>(null)
  let menu = $state<HTMLElement | null>(null)
  // One tab stop: the option that holds focus is the only one in the tab order.
  let activeIndex = $state(0)
  let busy = $derived(store.siteBusy || store.actionBusy)
  // Some browsers move focus away on a press; the press is left to its click.
  let pressInMenu = false
  const typeAhead = createTypeAhead()
  function label(site: SiteSummary | null): string {
    if (!site) return '没有可用站点'
    if (site.name) return site.name
    try {
      return new URL(site.siteUrl).hostname
    } catch {
      return site.id
    }
  }
  const options = () => [...(menu?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])]
  async function openMenu() {
    open = true
    activeIndex = Math.max(
      0,
      store.sites.findIndex((site) => site.id === store.selectedSiteId)
    )
    await tick()
    options()[activeIndex]?.focus()
  }
  function closeMenu(focusTrigger = true) {
    open = false
    if (focusTrigger) trigger?.focus()
  }
  function toggle() {
    if (busy) return
    if (open) closeMenu()
    else void openMenu()
  }
  function select(id: string) {
    // Focus is back on the trigger before the choice runs, so a discard question returns there.
    closeMenu()
    onselect(id)
  }
  function outside(event: PointerEvent) {
    if (!picker?.contains(event.target as Node)) open = false
  }
  function release() {
    setTimeout(() => {
      pressInMenu = false
    }, 0)
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && open) {
      event.preventDefault()
      closeMenu()
      return
    }
    if (event.target === trigger) {
      if (!open && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && !busy) {
        event.preventDefault()
        void openMenu()
      }
      return
    }
    const list = options()
    const index = list.indexOf((event.target as HTMLElement).closest?.('[role="option"]') as HTMLButtonElement)
    if (!open || index < 0) return
    let next = menuMove(event.key, index, list.length)
    if (next === null && isTypeAhead(event))
      next = typeAhead(
        store.sites.map((site) => [label(site), site.id]),
        index,
        event.key
      )
    if (next === null) return
    event.preventDefault()
    activeIndex = next
    list[next]?.focus()
  }
  // Focus leaving the open menu closes it; Shift+Tab lands on the trigger.
  function focusout() {
    setTimeout(() => {
      if (pressInMenu || !open || menu?.contains(document.activeElement)) return
      closeMenu(false)
    }, 0)
  }
  onMount(() => {
    document.addEventListener('pointerdown', outside)
    document.addEventListener('pointerup', release)
    document.addEventListener('pointercancel', release)
  })
  onDestroy(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('pointerup', release)
    document.removeEventListener('pointercancel', release)
  })
</script>

<div
  bind:this={picker}
  onkeydown={keydown}
  onfocusout={focusout}
  onpointerdown={(event) => {
    if (menu?.contains(event.target as Node)) pressInMenu = true
  }}
  role="presentation"
  class="site-switch"
>
  {#if creating}<div class="site-static is-draft">
      <span class="site-name">新站点</span><span class="site-id">尚未保存</span>
    </div>{:else if store.sites.length > 1}<button
      bind:this={trigger}
      type="button"
      aria-haspopup="listbox"
      aria-expanded={open}
      aria-label={`切换站点，当前 ${label(store.selectedSite)}`}
      aria-disabled={busy ? 'true' : undefined}
      onclick={toggle}
      class="site-trigger"
      ><span class="site-name"
        ><span translate="no">{label(store.selectedSite)}</span><AdminIcon name="chevron" class="chevron" /></span
      ><span translate="no" class="site-id">{store.selectedSite?.id}</span></button
    >{:else}<div class="site-static">
      <span class="site-name"
        ><span translate={store.selectedSite ? 'no' : undefined}>{label(store.selectedSite)}</span></span
      >{#if store.selectedSite}<span translate="no" class="site-id">{store.selectedSite.id}</span>{/if}
    </div>{/if}{#if open}<div bind:this={menu} role="listbox" tabindex="-1" aria-label="选择站点" class="site-menu">
      {#each store.sites as site, index (site.id)}<button
          type="button"
          role="option"
          aria-selected={store.selectedSiteId === site.id}
          tabindex={index === activeIndex ? 0 : -1}
          onclick={() => {
            select(site.id)
          }}
          class="site-option"
          ><strong translate="no">{label(site)}</strong><small translate="no">{site.id}</small><AdminIcon
            name="check"
            class="check"
          /></button
        >{/each}
    </div>{/if}
</div>
