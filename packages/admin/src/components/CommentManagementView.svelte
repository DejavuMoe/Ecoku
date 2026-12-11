<script lang="ts">
  import { tick, onMount, onDestroy, untrack } from 'svelte'
  import { SvelteSet } from 'svelte/reactivity'

  import { useAdminStore } from '../stores/admin.svelte'
  import { formatDate, previousDayKey, safeWebsite } from '../ui'
  import { adminTimeZone } from '../timezone.svelte'
  import { smojiPlainText } from '../smoji'
  import { COMMENT_SEARCH_MAX, commentSearchTerms } from '../search'
  import { menuMove } from '../menu'
  import type { CommentReview, CommentStatus } from '../types'
  import AdminIcon from './AdminIcon.svelte'
  import HitText from './HitText.svelte'
  import SitePicker from './SitePicker.svelte'
  import SmojiContent from './SmojiContent.svelte'
  import { adminLocale, commentCountNoun, translateAdminText } from '../i18n.svelte'

  const store = useAdminStore()
  const statuses: CommentStatus[] = ['published', 'deleted']
  const sortOrders = ['newest', 'oldest'] as const

  let feed = $state<HTMLElement | null>(null)
  let heading = $state<HTMLElement | null>(null)
  let sortPicker = $state<HTMLElement | null>(null)
  let sortTrigger = $state<HTMLButtonElement | null>(null)
  let sortMenu = $state<HTMLElement | null>(null)
  let sortOpen = $state(false)
  let sortActive = $state(0)
  let pressInSortMenu = false
  let confirmation = $state<{ id: number; kind: 'tombstone' | 'permanent' } | null>(null)
  let actionErrorId = $state<number | null>(null)
  let flashId = $state<number | null>(null)
  let leavingId = $state<number | null>(null)
  let flashTimer: ReturnType<typeof setTimeout> | undefined
  let searchInput = $state<HTMLInputElement | null>(null)
  let searchDraft = $state('')
  let searchAnnouncement = $state('')
  let searchTimer: ReturnType<typeof setTimeout> | undefined
  // Day names (今天, 昨天) are worked out again when the tab comes back into view.
  let clock = $state(Date.now())
  // A load that takes longer than a moment shows it: the refresh icon turns, and with no list yet the
  // skeleton appears. A quick answer shows neither.
  let slow = $state(false)
  let loading = $derived(store.queueBusy || store.sitesLoading)
  let pending = $derived(store.queueBusy && store.listShown)
  let busy = $derived(store.queueBusy || store.actionBusy)
  // Long bodies are cut at about twelve lines with 「展开全文」.
  const expanded = new SvelteSet<number>()
  const fits = new SvelteSet<number>()
  const LONG_CHARS = 240
  const LONG_LINES = 10
  const isLong = (comment: CommentReview) =>
    comment.content.length > LONG_CHARS || comment.content.split('\n').length > LONG_LINES
  // While searching every body is shown whole, so a find is never hidden below the cut.
  const clamped = (comment: CommentReview) =>
    !comment.deleted && !store.resultQuery && isLong(comment) && !fits.has(comment.id)
  // Finds are marked for the search the shown page answers; the quoted parent is context, not a find.
  let found = $derived(commentSearchTerms(store.resultQuery))
  let rows = $derived.by(() =>
    store.comments.map((c) => (store.selectedComment?.id === c.id ? (store.selectedComment ?? c) : c))
  )
  // A day is written out in full, year included, without the weekday. Today and yesterday are named,
  // with the full date beneath; any other day is named by its date alone.
  let groups = $derived.by(() => {
    const result: { key: string; name: string; sub: string; comments: CommentReview[] }[] = []
    const locale = adminLocale.value
    const timeZone = adminTimeZone.value
    const today = formatDate(new Date(clock).toISOString(), timeZone).slice(0, 10)
    const yesterday = previousDayKey(today)
    for (const comment of rows) {
      const key = formatDate(comment.createdAt, timeZone).slice(0, 10)
      let group = result.at(-1)
      if (!group || group.key !== key) {
        const [year, month, day] = key.split('/')
        const date = new Date(comment.createdAt)
        const valid = !Number.isNaN(date.getTime())
        const full = !valid
          ? '时间未知'
          : locale === 'en'
            ? new Intl.DateTimeFormat(locale, { timeZone, dateStyle: 'long' }).format(date)
            : `${Number(year)} 年 ${Number(month)} 月 ${Number(day)} 日`
        const relative = valid && (key === today || key === yesterday)
        group = {
          key,
          name: relative ? (key === today ? '今天' : '昨天') : full,
          sub: relative ? full : '',
          comments: []
        }
        result.push(group)
      }
      group.comments.push(comment)
    }
    return result
  })
  let parents = $derived.by(() => new Map(rows.map((c) => [c.id, c])))
  const quoteText = (comment?: CommentReview) =>
    comment
      ? smojiPlainText(
          comment.content,
          store.selectedSite?.smojiEnabled === true,
          store.selectedSite?.smojiManifestUrl || '',
          store.selectedSite?.smojiImageOrigin
        ).replace(/\s+/g, ' ')
      : ''
  const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
  const motion = (): ScrollBehavior => (reducedMotion() ? 'auto' : 'smooth')
  function sourceURL(comment: CommentReview): string {
    if (!store.selectedSite) return ''
    try {
      const base = new URL(`${store.selectedSite.siteUrl.replace(/\/+$/, '')}/`)
      const url = new URL(comment.mark.replace(/^\/+/, ''), base)
      if (!['https:', 'http:'].includes(url.protocol) || url.origin !== base.origin) return ''
      url.hash = `ecoku-comment-${comment.id}`
      return url.href
    } catch {
      return ''
    }
  }
  function entry(id: number) {
    return feed?.querySelector<HTMLElement>(`#c-${id}`)
  }
  function select(comment: CommentReview, focus = false) {
    if (store.selectedComment?.id !== comment.id) store.selectComment(comment.id)
    if (focus) {
      entry(comment.id)?.focus({ preventScroll: true })
      entry(comment.id)?.scrollIntoView?.({ block: 'nearest', behavior: motion() })
    }
  }
  // A click on a comment makes it the current one; links, buttons and selecting text are left alone.
  function entryClick(comment: CommentReview, event: MouseEvent) {
    if ((event.target as Element | null)?.closest?.('a, button')) return
    if (window.getSelection?.()?.toString()) return
    select(comment)
  }
  async function jump(id: number) {
    const comment = rows.find((c) => c.id === id)
    if (!comment) return
    select(comment, true)
    // Briefly mark the parent so the eye finds where the jump landed.
    flashId = null
    await tick()
    void entry(id)?.offsetWidth
    flashId = id
    if (flashTimer !== undefined) clearTimeout(flashTimer)
    flashTimer = setTimeout(() => {
      flashId = null
    }, 1500)
  }
  // A deleted comment fades out where it stands before the page closes over it.
  function leave(id: number): Promise<void> {
    if (!entry(id)) return Promise.resolve()
    leavingId = id
    return reducedMotion()
      ? Promise.resolve()
      : new Promise((resolve) => {
          setTimeout(resolve, 220)
        })
  }
  // After a deletion the next comment takes the deleted one's place, so focus it without scrolling.
  function focusEntry(id: number) {
    if (!rows.some((c) => c.id === id)) return
    if (store.selectedComment?.id !== id) store.selectComment(id)
    entry(id)?.focus({ preventScroll: true })
  }
  async function openConfirm(comment: CommentReview) {
    if (busy || (comment.deleted && comment.hasChildren)) return
    select(comment)
    actionErrorId = null
    store.actionMessage = ''
    confirmation = { id: comment.id, kind: comment.deleted ? 'permanent' : 'tombstone' }
    await tick()
    entry(comment.id)?.querySelector<HTMLButtonElement>('.entry-confirm button')?.focus()
  }
  async function closeConfirm() {
    const id = confirmation?.id
    confirmation = null
    actionErrorId = null
    await tick()
    if (id) entry(id)?.querySelector<HTMLButtonElement>('.is-danger')?.focus()
  }
  // Escape anywhere inside a comment backs out of its confirmation (not while the request runs).
  function entryKeydown(comment: CommentReview, event: KeyboardEvent) {
    if (event.key !== 'Escape' || confirmation?.id !== comment.id || store.actionBusy) return
    event.preventDefault()
    void closeConfirm()
  }
  async function confirmAction() {
    const target = confirmation
    if (!target || store.actionBusy) return
    const index = rows.findIndex((c) => c.id === target.id)
    const nextId = rows[index + 1]?.id ?? rows[index - 1]?.id
    actionErrorId = target.id
    const succeeded = await store.mutateCurrent(target.kind, target.id, leave)
    leavingId = null
    if (succeeded) {
      confirmation = null
      actionErrorId = null
      if (nextId) focusEntry(nextId)
      return
    }
    if (!store.authenticated) return
    const current = rows.find((c) => c.id === target.id)
    await tick()
    if (!current) {
      // The comment is gone: the page was read again and the message was shown.
      confirmation = null
      actionErrorId = null
      heading?.focus()
      return
    }
    if (target.kind === 'permanent' && current.hasChildren) {
      // It gained replies; it cannot be removed any more.
      confirmation = null
      await tick()
      entry(target.id)?.focus()
      return
    }
    // The confirmation stays open with the reason; its button is ready to try again.
    confirmation = target
    await tick()
    entry(target.id)?.querySelector<HTMLButtonElement>('.entry-confirm .button-danger')?.focus()
  }
  async function chooseStatus(next: CommentStatus, focusTab = false) {
    if (next === store.status || store.queueBusy) return
    confirmation = null
    actionErrorId = null
    const loaded = store.selectStatus(next)
    if (focusTab) {
      await tick()
      document.getElementById(`tab-${next}`)?.focus()
    }
    await loaded
  }
  // Status tabs follow the tabs pattern: one tab stop; Left/Right (wrapping), Home and End move and select.
  // While the list is loading the keys do nothing, so focus stays put.
  function tabKeydown(event: KeyboardEvent) {
    const index = statuses.indexOf(store.status)
    const moves: Record<string, number> = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: statuses.length - 1 }
    if (!(event.key in moves)) return
    event.preventDefault()
    if (busy) return
    const next = statuses[(moves[event.key]! + statuses.length) % statuses.length]!
    document.getElementById(`tab-${next}`)?.focus()
    void chooseStatus(next)
  }
  async function chooseSort(next: 'newest' | 'oldest') {
    sortOpen = false
    sortTrigger?.focus()
    if (next !== store.sort) await store.setSort(next)
  }
  async function openSortMenu() {
    sortOpen = true
    sortActive = Math.max(0, sortOrders.indexOf(store.sort))
    await tick()
    sortMenu?.querySelectorAll<HTMLButtonElement>('[role="option"]')[sortActive]?.focus()
  }
  function toggleSortMenu() {
    if (busy) return
    if (sortOpen) {
      sortOpen = false
      sortTrigger?.focus()
    } else void openSortMenu()
  }
  function sortKeydown(event: KeyboardEvent) {
    if (event.key === 'Escape' && sortOpen) {
      event.preventDefault()
      sortOpen = false
      sortTrigger?.focus()
      return
    }
    if (event.target === sortTrigger) {
      if (!sortOpen && (event.key === 'ArrowDown' || event.key === 'ArrowUp') && !busy) {
        event.preventDefault()
        void openSortMenu()
      }
      return
    }
    const options = [...(sortMenu?.querySelectorAll<HTMLButtonElement>('[role="option"]') ?? [])]
    const index = options.indexOf((event.target as HTMLElement).closest?.('[role="option"]') as HTMLButtonElement)
    if (!sortOpen || index < 0) return
    const next = menuMove(event.key, index, options.length)
    if (next === null) return
    event.preventDefault()
    sortActive = next
    options[next]?.focus()
  }
  // Focus leaving the open menu closes it.
  function sortFocusout() {
    setTimeout(() => {
      if (pressInSortMenu || !sortOpen || sortMenu?.contains(document.activeElement)) return
      sortOpen = false
    }, 0)
  }
  function release() {
    setTimeout(() => {
      pressInSortMenu = false
    }, 0)
  }
  // Typing searches after a short pause and Enter searches at once; an input method finishes
  // its word first. The current page stays, dimmed, until the results arrive.
  async function applySearch(raw: string) {
    clearTimeout(searchTimer)
    searchTimer = undefined
    if (!(await store.searchComments(raw))) return
    searchAnnouncement = ''
    await tick()
    searchAnnouncement = store.resultQuery ? `找到 ${store.total} 条匹配的评论` : '已清除搜索'
  }
  function scheduleSearch() {
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void applySearch(searchDraft)
    }, 300)
  }
  function searchInputChanged(event: Event) {
    if ((event as InputEvent).isComposing) {
      clearTimeout(searchTimer)
      return
    }
    scheduleSearch()
  }
  function clearSearch() {
    searchDraft = ''
    void applySearch('')
    searchInput?.focus()
  }
  function searchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || event.isComposing || !searchDraft) return
    event.preventDefault()
    clearSearch()
  }
  function outside(event: PointerEvent) {
    if (!sortPicker?.contains(event.target as Node)) sortOpen = false
  }
  // Long bodies are measured once shown: a body that fits within the cut needs no 「展开全文」.
  function measureClamps() {
    if (!feed) return
    for (const copy of feed.querySelectorAll<HTMLElement>('.entry-copy[data-clamp]')) {
      const id = Number(copy.dataset.clamp)
      if (expanded.has(id) || !copy.classList.contains('is-clamped')) continue
      if (copy.clientHeight > 0 && copy.scrollHeight <= copy.clientHeight + 2) fits.add(id)
    }
  }
  let resizeTimer: ReturnType<typeof setTimeout> | undefined
  function resized() {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      fits.clear()
      void tick().then(measureClamps)
    }, 150)
  }
  $effect(() => {
    rows
    store.resultQuery
    untrack(() => {
      void tick().then(() => requestAnimationFrame(measureClamps))
    })
  })
  async function toggleCopy(id: number, button: HTMLElement) {
    const open = !expanded.has(id)
    if (open) expanded.add(id)
    else expanded.delete(id)
    // Folding a long body back up keeps the button where the reader can see it.
    if (!open) {
      await tick()
      button.scrollIntoView?.({ block: 'nearest', behavior: motion() })
    }
  }
  // A page change brings the start of the list back under the masthead when it has scrolled away. If the
  // pager that held focus scrolls out of view, reading continues from the heading.
  let listScroll = untrack(() => store.listScroll)
  $effect(() => {
    const serial = store.listScroll
    if (serial === listScroll) return
    listScroll = serial
    untrack(() => void scrollToList())
  })
  async function scrollToList() {
    await tick()
    if (!feed) return
    const masthead = document.querySelector('.masthead')?.getBoundingClientRect().height ?? 0
    if (feed.getBoundingClientRect().top >= masthead) return
    feed.scrollIntoView({ block: 'start', behavior: motion() })
    if (document.activeElement?.classList.contains('pager-button')) heading?.focus({ preventScroll: true })
  }
  $effect(() => {
    if (!loading) {
      slow = false
      return
    }
    const timer = setTimeout(() => {
      slow = true
    }, 300)
    return () => clearTimeout(timer)
  })
  $effect.pre(() => {
    store.selectedSiteId
    store.status
    store.sort
    store.page
    untrack(() => {
      confirmation = null
      actionErrorId = null
    })
  })

  $effect.pre(() => {
    const queueBusy = store.queueBusy
    untrack(() => {
      if (queueBusy && !store.actionBusy) {
        confirmation = null
        actionErrorId = null
      }
    })
  })
  // A search belongs to one site: switching site drops what was typed.
  $effect.pre(() => {
    store.selectedSiteId
    untrack(() => {
      clearTimeout(searchTimer)
      searchDraft = store.query
      expanded.clear()
    })
  })
  // Never rewrite what is being typed.
  $effect.pre(() => {
    const query = store.query
    untrack(() => {
      if (document.activeElement !== searchInput) searchDraft = query
    })
  })
  // Coming back to the tab: day names are worked out again.
  function visibilityChanged() {
    if (document.visibilityState === 'visible') clock = Date.now()
  }
  // After a load error, the connection coming back retries once by itself.
  let onlineRetried = false
  $effect(() => {
    if (store.listShown) onlineRetried = false
  })
  function online() {
    if (onlineRetried || loading) return
    if (store.siteMessage) {
      onlineRetried = true
      void store.loadSites(true)
    } else if (store.queueMessage) {
      onlineRetried = true
      void store.loadComments()
    }
  }
  onMount(() => {
    document.addEventListener('pointerdown', outside)
    document.addEventListener('pointerup', release)
    document.addEventListener('pointercancel', release)
    document.addEventListener('visibilitychange', visibilityChanged)
    window.addEventListener('online', online)
    window.addEventListener('resize', resized)
  })
  onDestroy(() => {
    document.removeEventListener('pointerdown', outside)
    document.removeEventListener('pointerup', release)
    document.removeEventListener('pointercancel', release)
    document.removeEventListener('visibilitychange', visibilityChanged)
    window.removeEventListener('online', online)
    window.removeEventListener('resize', resized)
    if (flashTimer !== undefined) clearTimeout(flashTimer)
    clearTimeout(searchTimer)
    clearTimeout(resizeTimer)
  })
</script>

<section aria-labelledby="comments-title" class="view">
  <header class="page-head layout">
    <div class="in-margin head-margin"><SitePicker onselect={store.selectSite} /></div>
    <div class="in-main head-main">
      <div class="title-row">
        <h1 bind:this={heading} id="comments-title" tabindex="-1" class="page-title">
          <span class="visually-hidden">评论管理：</span><span class="num">{store.total}</span>
          <span>{commentCountNoun(store.total, store.status === 'deleted', Boolean(store.resultQuery))}</span>
        </h1>
      </div>
      {#if store.selectedSite}<div class="filter-row">
          <div role="tablist" aria-label="评论状态" onkeydown={tabKeydown} tabindex="-1" class="tabs">
          <button
            id="tab-published"
            type="button"
            role="tab"
            aria-selected={store.status === 'published'}
            aria-controls="comment-feed"
            tabindex={store.status === 'published' ? 0 : -1}
            aria-disabled={busy ? 'true' : undefined}
            onclick={() => {
              if (!busy) chooseStatus('published')
            }}
            class="tab"
            ><span data-label={translateAdminText('已发布')} class="tab-label">已发布</span>
            <span class="count">{store.counts.published}</span></button
          ><span aria-hidden="true" class="tab-sep"></span><button
            id="tab-deleted"
            type="button"
            role="tab"
            aria-selected={store.status === 'deleted'}
            aria-controls="comment-feed"
            tabindex={store.status === 'deleted' ? 0 : -1}
            aria-disabled={busy ? 'true' : undefined}
            onclick={() => {
              if (!busy) chooseStatus('deleted')
            }}
            class="tab"
            ><span data-label={translateAdminText('已删除')} class="tab-label">已删除</span>
            <span class="count">{store.counts.deleted}</span></button
            >
          </div>
          <div class="list-tools">
            <form
              role="search"
              aria-label="搜索评论"
              onsubmit={(event) => {
                event.preventDefault()
                void applySearch(searchDraft)
              }}
              class={['search', { 'is-active': Boolean(store.resultQuery) }]}
            >
              <AdminIcon name="search" class="search-icon" /><input
                bind:this={searchInput}
                bind:value={searchDraft}
                type="search"
                name="q"
                maxlength={COMMENT_SEARCH_MAX}
                autocomplete="off"
                spellcheck="false"
                enterkeyhint="search"
                aria-label="搜索评论"
                placeholder={store.status === 'deleted' ? '按文章标题、页面 key 或 #编号搜索' : '搜索昵称、邮箱、正文或页面'}
                oninput={searchInputChanged}
                oncompositionend={scheduleSearch}
                onkeydown={searchKeydown}
                class="input search-input"
              />{#if searchDraft}<button
                  type="button"
                  aria-label="清除搜索"
                  title="清除搜索"
                  onclick={clearSearch}
                  class="search-clear"><AdminIcon name="close" /></button
                >{/if}
            </form>
            <div class="head-tools">
              <div
                bind:this={sortPicker}
                onkeydown={sortKeydown}
                onfocusout={sortFocusout}
                onpointerdown={(event) => {
                  if (sortMenu?.contains(event.target as Node)) pressInSortMenu = true
                }}
                role="presentation"
                class="menu-anchor"
              >
                <button
                  bind:this={sortTrigger}
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={sortOpen}
                  aria-label={`评论排序：${store.sort === 'newest' ? '最新在前' : '最早在前'}`}
                  aria-disabled={busy ? 'true' : undefined}
                  onclick={toggleSortMenu}
                  class="quiet-trigger"
                  >{store.sort === 'newest' ? '最新在前' : '最早在前'}<AdminIcon name="chevron" class="chevron" /></button
                >{#if sortOpen}<div bind:this={sortMenu} role="listbox" tabindex="-1" aria-label="评论排序" class="menu menu-end">
                    {#each sortOrders as order, index (order)}<button
                        type="button"
                        role="option"
                        aria-selected={store.sort === order}
                        tabindex={index === sortActive ? 0 : -1}
                        onclick={() => {
                          chooseSort(order)
                        }}
                        class="menu-option">{order === 'newest' ? '最新在前' : '最早在前'}</button
                      >{/each}
                  </div>{/if}
              </div>
              <button
                type="button"
                aria-label="刷新评论"
                title="刷新评论"
                aria-disabled={busy ? 'true' : undefined}
                onclick={() => {
                  if (!busy) store.loadComments(true)
                }}
                class={['icon-button', { 'is-spinning': store.queueBusy && slow }]}
                ><AdminIcon name="refresh" /></button
              >
            </div>
          </div>
        </div>{/if}
    </div>
  </header>
  <p aria-live="polite" class="visually-hidden">{searchAnnouncement}</p>
  <div
    bind:this={feed}
    id="comment-feed"
    role={store.selectedSite ? 'tabpanel' : undefined}
    aria-labelledby={store.selectedSite ? `tab-${store.status}` : undefined}
    aria-busy={loading}
    class={['feed', { 'is-pending': pending }]}
  >
    {#if store.siteMessage || store.queueMessage}<div class="layout feed-state">
        <section role="alert" class="in-main service-error">
          <h3>评论列表没有加载出来</h3>
          <p>{store.siteMessage || store.queueMessage}</p>
          <button
            type="button"
            aria-disabled={loading ? 'true' : undefined}
            onclick={() => {
              if (loading) return
              if (store.siteMessage) store.loadSites(true)
              else store.loadComments()
            }}
            class="button">重试</button
          >
        </section>
      </div>{:else if loading && !store.listShown}{#if slow}<div class="layout day">
          <div class="in-main">
            {#each Array.from({ length: 5 }, (_, i) => i + 1) as index (index)}<div
                aria-hidden="true"
                class="skeleton-entry"
              >
                <span></span><span></span><span></span>
              </div>{/each}<span class="visually-hidden">正在加载评论…</span>
          </div>
        </div>{/if}{:else if !store.selectedSite}<div class="layout feed-state">
        <p class="in-main feed-empty">
          当前实例还没有站点。<button
            type="button"
            onclick={() => {
              store.requestCreateSite()
            }}
            class="quiet-link">新增站点</button
          >
        </p>
      </div>{:else if store.comments.length}{#each groups as group (group.key)}<section
          aria-label={group.name}
          class="day layout"
        >
          <header class="in-margin day-label">
            <p class="day-name">{group.name}</p>
            {#if group.sub}<p class="day-date">{group.sub}</p>{/if}
            <p class="day-count">{group.comments.length} 条</p>
          </header>
          <div class="in-main day-entries">
            {#each group.comments as comment (comment.id)}<!-- A press selects the comment; Escape inside it backs out of its confirmation. Its own buttons and links stay the keyboard way in. --><!-- svelte-ignore a11y_no_noninteractive_element_interactions --><article
                id={`c-${comment.id}`}
                tabindex="-1"
                aria-current={store.selectedComment?.id === comment.id ? 'true' : undefined}
                aria-label={`#${comment.id} ${comment.deleted ? '已删除' : comment.username}`}
                onclick={(event) => {
                  entryClick(comment, event)
                }}
                onkeydown={(event) => {
                  entryKeydown(comment, event)
                }}
                class={[
                  'entry',
                  {
                    'is-tombstone': comment.deleted,
                    'is-flash': flashId === comment.id,
                    'is-leaving': leavingId === comment.id
                  }
                ]}
              >
                <header class="entry-head">
                  <div class="entry-who">
                    <span class="entry-author"
                      >{#if comment.deleted}已删除{:else}<HitText text={comment.username} words={found.words} />{/if}</span
                    >{#if !comment.deleted && comment.email}<span title="私有邮箱" class="entry-mail"
                        ><span class="visually-hidden">私有邮箱 </span><span translate="no"
                          ><HitText text={comment.email} words={found.words} /></span
                        ></span
                      >{/if}{#if !comment.deleted && safeWebsite(comment.url)}<a
                        href={safeWebsite(comment.url)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`访客网站 ${comment.url}`}
                        class="entry-site"
                        ><span class="visually-hidden">访客网站 </span><span translate="no"
                          ><HitText
                            text={comment.url?.replace(/^https?:\/\//, '').replace(/\/$/, '') ?? ''}
                            words={found.words}
                          /></span
                        ></a
                      >{/if}
                  </div>
                  <time datetime={comment.createdAt} title={formatDate(comment.createdAt)} class="entry-time"
                    >{formatDate(comment.createdAt).slice(11) || '时间未知'}</time
                  >
                </header>
                {#if comment.parent && parents.get(comment.parent) && !comment.deleted}<a
                    href={`#c-${comment.parent}`}
                    onclick={(event) => {
                      event.preventDefault()
                      jump(comment.parent)
                    }}
                    class="entry-quote"
                    ><span class="quote-ref"
                      >回复 <span translate="no">{parents.get(comment.parent)?.username}</span></span
                    ><span translate="no" class="quote-text">{quoteText(parents.get(comment.parent))}</span></a
                  >{:else if comment.parent}<p class="entry-quote">
                    <span class="quote-ref"><span class="visually-hidden">父评论 </span>回复 #{comment.parent}</span
                    >{#if !comment.deleted}<span class="quote-text">不在当前页</span>{/if}
                  </p>{/if}
                <p
                  id={`copy-${comment.id}`}
                  data-clamp={clamped(comment) ? comment.id : undefined}
                  class={['entry-copy', { 'is-clamped': clamped(comment) && !expanded.has(comment.id) }]}
                >
                  {#if comment.deleted}该评论已删除{:else}<SmojiContent
                      content={comment.content}
                      enabled={store.selectedSite?.smojiEnabled === true}
                      manifestUrl={store.selectedSite?.smojiManifestUrl || ''}
                      imageOrigin={store.selectedSite?.smojiImageOrigin}
                      words={found.words}
                    />{/if}
                </p>
                {#if clamped(comment)}<button
                    type="button"
                    aria-expanded={expanded.has(comment.id)}
                    aria-controls={`copy-${comment.id}`}
                    onclick={(event) => {
                      toggleCopy(comment.id, event.currentTarget)
                    }}
                    class="quiet-link entry-more">{expanded.has(comment.id) ? '收起' : '展开全文'}</button
                  >{/if}
                <footer class="entry-foot">
                  <span
                    title={`${comment.pageTitle ? `${comment.pageTitle} · ` : ''}${comment.mark}`}
                    class="entry-page"
                    >{#if comment.pageTitle}<span class="entry-title"
                        ><span class="visually-hidden">文章标题 </span><span translate="no"
                          >《<HitText text={comment.pageTitle} words={found.words} />》</span
                        ></span
                      >{/if}<span class="entry-key"
                      ><span class="visually-hidden">页面 key </span><span translate="no"
                        ><HitText text={comment.mark} words={found.words} /></span
                      ></span
                    ></span
                  ><span class="entry-actions"
                    ><span class="entry-id"
                      >{#if found.ids.has(comment.id)}<mark class="hit">#{comment.id}</mark>{:else}#{comment.id}{/if}</span
                    >{#if sourceURL(comment)}<a
                        href={sourceURL(comment)}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`查看原评论 #${comment.id}`}
                        class="quiet-link">查看原评论</a
                      >{/if}{#if !comment.deleted || !comment.hasChildren}<button
                        type="button"
                        aria-disabled={busy ? 'true' : undefined}
                        onclick={() => {
                          openConfirm(comment)
                        }}
                        aria-expanded={confirmation?.id === comment.id}
                        aria-controls={`confirm-${comment.id}`}
                        class="quiet-link is-danger">{comment.deleted ? '彻底删除' : '墓碑删除'}</button
                      >{:else}<span class="entry-hint">仍有回复，不能彻底删除</span>{/if}</span
                  >
                </footer>
                {#if actionErrorId === comment.id && store.actionMessage && confirmation?.id !== comment.id}<p
                    role="alert"
                    class="notice notice-error"
                  >
                    {store.actionMessage}
                  </p>{/if}{#if confirmation?.id === comment.id}<div
                    id={`confirm-${comment.id}`}
                    role="alertdialog"
                    aria-labelledby={`confirm-${comment.id}-title`}
                    aria-describedby={`confirm-${comment.id}-copy`}
                    aria-busy={store.actionBusy}
                    class="entry-confirm"
                  >
                    {#if actionErrorId === comment.id && store.actionMessage && !store.actionBusy}<p
                        role="alert"
                        class="notice notice-error confirm-error"
                      >
                        {store.actionMessage}
                      </p>{/if}
                    <div class="confirm-copy">
                      <p id={`confirm-${comment.id}-title`} class="confirm-title">
                        {confirmation.kind === 'tombstone' ? '墓碑删除这条评论？' : '彻底删除这条墓碑？'}
                      </p>
                      <p id={`confirm-${comment.id}-copy`} class="confirm-text">
                        {confirmation.kind === 'tombstone'
                          ? '昵称、私有邮箱、网站和正文会被清除，公开页面显示“已删除”，回复保留不变。无法撤销。'
                          : '这条墓碑会从数据库中移除。无法撤销。'}
                      </p>
                    </div>
                    <div class="confirm-actions">
                      <button
                        type="button"
                        aria-disabled={store.actionBusy ? 'true' : undefined}
                        onclick={() => {
                          if (!store.actionBusy) void closeConfirm()
                        }}
                        class="button button-quiet">取消</button
                      ><button
                        type="button"
                        aria-disabled={store.actionBusy ? 'true' : undefined}
                        onclick={confirmAction}
                        class="button button-danger"
                        >{store.actionBusy
                          ? '正在删除…'
                          : confirmation.kind === 'tombstone'
                            ? '墓碑删除'
                            : '彻底删除'}</button
                      >
                    </div>
                  </div>{/if}
              </article>{/each}
          </div>
        </section>{/each}{:else if store.resultQuery}<div class="layout feed-state">
        <div class="in-main search-empty">
          <p class="feed-empty">没有与「{store.resultQuery}」匹配的{store.status === 'published' ? '已发布' : '已删除'}评论</p>
          {#if store.status === 'deleted'}<p class="feed-hint">
              已删除的评论只保留文章标题、页面 key 和编号，只能按这几项搜索。
            </p>{/if}
          <!-- Zero here but matches under the other status: one press goes there and keeps the search. -->
          <div class="search-empty-actions">
            {#each statuses.filter((other) => other !== store.status && store.counts[other] > 0) as other (other)}<button
                type="button"
                onclick={() => {
                  if (!busy) chooseStatus(other, true)
                }}
                aria-disabled={busy ? 'true' : undefined}
                class="button button-small"
                >{`${other === 'deleted' ? '已删除' : '已发布'}中有 ${store.counts[other]} 条匹配`}</button
              >{/each}<button type="button" onclick={clearSearch} class="quiet-link">清除搜索</button>
          </div>
        </div>
      </div>{:else}<div class="layout feed-state">
        <p class="in-main feed-empty">当前没有{store.status === 'published' ? '已发布' : '已删除'}评论</p>
      </div>{/if}
  </div>
  {#if store.selectedSite}<footer class="feed-foot layout">
      <nav aria-label="评论列表分页" class="in-main pager">
        <button
          type="button"
          aria-disabled={store.page <= 1 || busy ? 'true' : undefined}
          onclick={() => {
            if (store.page > 1 && !busy) store.selectPage(store.page - 1)
          }}
          class="pager-button">‹ 上一页</button
        ><span aria-hidden="true" class="pager-sep"></span><span aria-live="polite" class="pager-status"
          >{store.page}/{Math.max(store.pageCount, 1)}</span
        ><span aria-hidden="true" class="pager-sep"></span><button
          type="button"
          aria-disabled={store.page >= store.pageCount || busy ? 'true' : undefined}
          onclick={() => {
            if (store.page < store.pageCount && !busy) store.selectPage(store.page + 1)
          }}
          class="pager-button">下一页 ›</button
        >
      </nav>
    </footer>{/if}
</section>
