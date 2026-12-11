<script lang="ts">
  import { tick, onDestroy, untrack } from 'svelte'

  import { useAdminStore } from '../stores/admin.svelte'
  import type { SiteSummary, SiteWrite } from '../types'
  import SitePicker from './SitePicker.svelte'
  import SaveBar from './SaveBar.svelte'
  import ListInput from './ListInput.svelte'
  import AdminIcon from './AdminIcon.svelte'
  import SettingsState from './SettingsState.svelte'
  import SettingsNotice from './SettingsNotice.svelte'
  import { normalizeSmojiImageOrigin } from '../smoji'
  import { MAX_SITE_ORIGINS, invalidItemCount, normalizeItems } from '../listInput'
  import { messages, saveFailedText } from '../messages'

  const store = useAdminStore()

  let creating = $state(false)
  let baseline = $state('')
  let errors = $state<Record<string, string>>({})
  // Each allowed origin that needs fixing counts once in the save bar; its message sits under the item.
  let invalidOrigins = $state(0)
  // Changing the key gives the origin list fresh rows whenever a site is loaded or a new one is started.
  let listKey = $state(0)
  let originsInput = $state<{ reveal: () => void; shownIssueCount: () => number } | null>(null)
  // While a save runs, a refreshed site list must not overwrite what is being typed.
  let savingSite = false
  const defaults = (): SiteWrite => ({
    id: '',
    siteUrl: '',
    name: '',
    allowedOrigins: [],
    defaultSort: 'newest',
    emailRequired: true,
    websiteRequired: false,
    placeholder: '写下评论（仅支持纯文本）',
    commentLimit: 1000,
    emptyMessage: '还没有评论\n成为第一个留下评论的人。',
    smojiEnabled: false,
    smojiManifestUrl: '',
    smojiImageOrigin: '',
    i18n: 'zh-CN',
    bloggerNickname: '',
    bloggerEmail: '',
    bloggerBadge: '[博主]',
    bloggerPassphrase: '',
    bloggerPassphraseSet: false,
    revision: 0
  })
  const fields = Object.keys(defaults()) as (keyof SiteWrite)[]
  // The form's value in one fixed shape, so a saved site and the draft compare field by field.
  const serialize = (value: SiteWrite) => JSON.stringify(fields.map((key) => value[key]))
  const fromSite = (site: SiteSummary): SiteWrite => ({
    ...defaults(),
    ...Object.fromEntries(fields.filter((key) => key in site).map((key) => [key, site[key as keyof SiteSummary]])),
    allowedOrigins: [...site.allowedOrigins],
    bloggerPassphrase: ''
  })
  let draft = $state<SiteWrite>(defaults())
  let dirty = $derived.by(() => creating || serialize(draft) !== baseline)
  // The site list is read before the form is shown; a new site needs no list.
  let ready = $derived(creating || store.sites.length > 0 || store.sitesLoaded)
  const clearErrors = () => {
    Object.keys(errors).forEach((key) => delete errors[key])
    invalidOrigins = 0
  }
  function applySite(site: SiteSummary | null) {
    if (!site) {
      if (!store.sitesLoading && store.sitesLoaded) startCreating()
      else baseline = serialize(draft)
      return
    }
    creating = false
    Object.assign(draft, fromSite(site))
    clearErrors()
    listKey++
    baseline = serialize(draft)
  }
  applySite(store.selectedSite)

  // A site read again from the server replaces the form only when it holds no unsaved changes.
  $effect.pre(() => {
    const site = store.selectedSite
    untrack(() => {
      if (!creating && !savingSite && !dirty) applySite(site)
    })
  })

  $effect.pre(() => {
    const loading = store.sitesLoading
    const loaded = store.sitesLoaded
    untrack(() => {
      if (!loading && loaded && !store.selectedSite && !creating && !store.siteMessage) startCreating()
    })
  })

  $effect.pre(() => {
    const request = store.createSiteRequest
    untrack(() => {
      if (request > 0) {
        store.consumeCreateSiteRequest()
        void startCreating(true)
      }
    })
  })

  $effect.pre(() => {
    const changed = dirty
    untrack(() => store.setDirty('sites', changed))
  })
  $effect(() =>
    store.registerForm({
      save: () => void submit(),
      discard: () => discardChanges(false)
    })
  )
  onDestroy(() => store.setDirty('sites', false))

  $effect.pre(() => {
    const count = draft.allowedOrigins.length
    untrack(() => {
      if (count) delete errors.origins
    })
  })
  async function focusHeading() {
    await tick()
    document.getElementById('sites-title')?.focus()
  }
  async function startCreating(focus = false) {
    creating = true
    Object.assign(draft, defaults())
    clearErrors()
    store.siteSaveError = ''
    store.siteConflict = false
    listKey++
    if (focus) {
      await tick()
      document.getElementById('site-id')?.focus()
    }
  }
  // Leaving a new site returns to the site it was started from; with no site at all there is nothing to show here.
  function cancelCreating(navigate = true) {
    const site = store.selectedSite ?? store.sites[0]
    if (site) applySite(site)
    else {
      creating = false
      store.setDirty('sites', false)
      if (navigate) void store.switchView('comments')
    }
  }
  function discardChanges(focus = true) {
    store.siteSaveError = ''
    store.siteConflict = false
    const hadSites = Boolean(store.selectedSite ?? store.sites[0])
    if (creating) cancelCreating(focus)
    else applySite(store.selectedSite)
    // The save bar has gone; focus moves to the page title instead of falling to <body>.
    if (focus && hadSites) void focusHeading()
  }
  async function chooseSite(id: string) {
    creating = false
    store.siteSaveError = ''
    store.siteConflict = false
    await store.selectSite(id)
    applySite(store.selectedSite)
  }
  // Every problem in the form, without changing it. Text fields are judged as they will be saved (trimmed).
  function collectErrors(): Record<string, string> {
    const found: Record<string, string> = {}
    const value = {
      id: draft.id.trim(),
      siteUrl: draft.siteUrl.trim(),
      name: draft.name.trim(),
      placeholder: draft.placeholder.trim(),
      emptyMessage: draft.emptyMessage.trim(),
      smojiManifestUrl: draft.smojiManifestUrl.trim(),
      bloggerNickname: draft.bloggerNickname.trim(),
      bloggerEmail: draft.bloggerEmail.trim(),
      bloggerBadge: draft.bloggerBadge.trim(),
      bloggerPassphrase: (draft.bloggerPassphrase || '').trim()
    }
    if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value.id)) found.id = '站点 ID 格式无效'
    try {
      const url = new URL(value.siteUrl)
      if (
        !['http:', 'https:'].includes(url.protocol) ||
        url.username ||
        url.password ||
        url.href.includes('?') ||
        url.href.includes('#')
      )
        throw new Error()
    } catch {
      found.siteUrl = '站点 URL 格式无效'
    }
    if ([...value.name].length > 120 || /[\r\n]/.test(value.name)) found.name = '站点名称不能超过 120 个字符'
    if (!draft.allowedOrigins.length) found.origins = '至少填写一个允许来源'
    if (!value.placeholder || [...value.placeholder].length > 80 || /[\r\n]/.test(value.placeholder))
      found.placeholder = '评论占位文案需为 1 至 80 个字符'
    if (!Number.isInteger(draft.commentLimit) || draft.commentLimit < 1 || draft.commentLimit > 10000)
      found.commentLimit = '评论长度上限需为 1 至 10000'
    if (!value.emptyMessage || [...value.emptyMessage].length > 240)
      found.emptyMessage = '无评论文案需为 1 至 240 个字符'
    if (value.smojiManifestUrl) {
      try {
        const url = new URL(value.smojiManifestUrl)
        const loopback = ['localhost', '[::1]'].includes(url.hostname) || /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
        if (
          (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback)) ||
          url.username ||
          url.password ||
          url.href.includes('?') ||
          url.href.includes('#')
        )
          throw new Error()
      } catch {
        found.smojiManifestUrl = '清单 URL 无效；生产环境需使用 HTTPS'
      }
    } else if (draft.smojiEnabled) found.smojiManifestUrl = '启用表情包时必须填写清单 URL'
    try {
      normalizeSmojiImageOrigin(draft.smojiImageOrigin)
    } catch {
      found.smojiImageOrigin = '图片来源无效；请填写 HTTPS 来源，不含路径'
    }
    if (Boolean(value.bloggerNickname) !== Boolean(value.bloggerEmail)) {
      found.bloggerIdentity = '博主昵称与邮箱需同时填写'
    } else if (
      value.bloggerNickname &&
      ([...value.bloggerNickname].length > 80 || /[\r\n]/.test(value.bloggerNickname))
    ) {
      found.bloggerNickname = '博主昵称不能超过 80 个字符'
    } else if (
      value.bloggerEmail &&
      (value.bloggerEmail.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.bloggerEmail))
    ) {
      found.bloggerEmail = '博主邮箱格式无效'
    }
    if (!value.bloggerNickname && value.bloggerPassphrase) {
      found.bloggerIdentity = '博主口令需要同时填写昵称和邮箱'
    } else if (value.bloggerNickname && !value.bloggerPassphrase && (creating || !draft.bloggerPassphraseSet)) {
      found.bloggerPassphrase = '启用博主身份时必须设置口令'
    } else if (
      value.bloggerPassphrase &&
      ([...value.bloggerPassphrase].length < 12 ||
        [...value.bloggerPassphrase].length > 80 ||
        new TextEncoder().encode(value.bloggerPassphrase).length > 72 ||
        /[\r\n]/.test(value.bloggerPassphrase))
    ) {
      found.bloggerPassphrase = '博主口令需为 12 至 80 个字符，UTF-8 编码不超过 72 字节'
    }
    if ([...value.bloggerBadge].length > 16 || /[\r\n]/.test(value.bloggerBadge)) {
      found.bloggerBadge = '评论区标志不能超过 16 个字符'
    }
    return found
  }
  function validate() {
    clearErrors()
    draft.id = draft.id.trim()
    draft.siteUrl = draft.siteUrl.trim()
    draft.name = draft.name.trim()
    draft.placeholder = draft.placeholder.trim()
    draft.emptyMessage = draft.emptyMessage.trim()
    draft.smojiManifestUrl = draft.smojiManifestUrl.trim()
    draft.bloggerNickname = draft.bloggerNickname.trim()
    draft.bloggerEmail = draft.bloggerEmail.trim()
    draft.bloggerBadge = draft.bloggerBadge.trim()
    draft.bloggerPassphrase = (draft.bloggerPassphrase || '').trim()
    try {
      draft.smojiImageOrigin = normalizeSmojiImageOrigin(draft.smojiImageOrigin)
    } catch {
      /* reported below */
    }
    Object.assign(errors, collectErrors())
    originsInput?.reveal()
    invalidOrigins = invalidItemCount('origin', draft.allowedOrigins)
    return Object.keys(errors).length === 0 && invalidOrigins === 0
  }
  // Once a field shows an error it is checked again on every change and clears as soon as the value is
  // valid; the save bar's count follows at once.
  function recheck() {
    if (!Object.keys(errors).length && !invalidOrigins) return
    const fresh = collectErrors()
    for (const key of Object.keys(errors)) {
      if (fresh[key]) errors[key] = fresh[key]
      else delete errors[key]
    }
    if (invalidOrigins) invalidOrigins = originsInput?.shownIssueCount() ?? 0
  }
  let siteForm = $state<HTMLFormElement | null>(null)
  let errorCount = $derived.by(() => Object.keys(errors).length + invalidOrigins)
  async function submit() {
    if (store.siteSaving) return
    if (!validate()) {
      await tick()
      siteForm?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
      return
    }
    const sent = serialize(draft)
    const sentPassphrase = draft.bloggerPassphrase
    const wasCreating = creating
    savingSite = true
    let saved: SiteSummary | null = null
    try {
      saved = await store.saveSite({ ...draft, allowedOrigins: normalizeItems('origin', draft.allowedOrigins) }, creating)
    } finally {
      savingSite = false
    }
    if (!saved) return
    if (serialize(draft) === sent) {
      applySite(saved)
      void focusHeading()
      return
    }
    // Edits typed while the save ran stay; the saved version becomes what they are compared with.
    creating = false
    if (wasCreating) draft.id = saved.id
    draft.revision = saved.revision
    draft.bloggerPassphraseSet = saved.bloggerPassphraseSet
    if (draft.bloggerPassphrase === sentPassphrase) draft.bloggerPassphrase = ''
    baseline = serialize(fromSite(saved))
  }
  // 「载入最新版本」 drops local edits after the usual question; 「继续编辑」 keeps them (the next save still
  // meets the newer version until the latest one is loaded).
  function loadLatest() {
    store.requestNavigation(
      async () => {
        store.siteSaveError = ''
        store.siteConflict = false
        await store.loadSites(false)
        if (store.siteMessage) return
        applySite(store.selectedSite)
        store.notify(messages.latestLoaded)
        void focusHeading()
      },
      { copy: messages.loadLatestCopy }
    )
  }
  function keepEditing() {
    store.siteSaveError = ''
    store.siteConflict = false
    void focusHeading()
  }
  let saveErrors = $derived(store.siteSaveError ? [saveFailedText('site', store.siteSaveError)] : [])
</script>

<section aria-labelledby="sites-title" class="view">
  <header class="page-head layout">
    <div class="in-margin head-margin">
      <SitePicker
        {creating}
        onselect={(id) => {
          // The site already shown is not a change.
          if (id !== store.selectedSiteId) store.requestNavigation(() => chooseSite(id))
        }}
      />
    </div>
    <div class="in-main head-main">
      <div class="title-row">
        <h1 id="sites-title" tabindex="-1" class="page-title">{creating ? '新增站点' : '站点设置'}</h1>
        <div class="head-tools">
          {#if !creating && ready}<button
              onclick={() => {
                store.requestNavigation(() => startCreating(true))
              }}
              id="new-site-button"
              type="button"
              class="button button-small"><AdminIcon name="plus" />新增站点</button
            >{/if}
        </div>
      </div>
      <p class="page-lede">每个接入评论区的网站对应一个站点。</p>
    </div>
  </header>
  <SettingsNotice
    conflict={store.siteConflict}
    errors={store.siteSaveError ? saveErrors : ready && store.siteMessage ? [store.siteMessage] : []}
    onlatest={loadLatest}
    onkeep={keepEditing}
  />
  <SettingsState
    heading="sites-title"
    loading={store.sitesLoading}
    message={store.siteMessage}
    {ready}
    onretry={() => store.loadSites(false)}
  />
  {#if ready}<form
    bind:this={siteForm}
    onsubmit={(event) => {
      event.preventDefault()
      submit()
    }}
    id="site-form"
    oninput={recheck}
    onchange={recheck}
    onfocusout={recheck}
    novalidate
    aria-labelledby="sites-title"
    class="doc"
  >
    <fieldset>
      <section aria-labelledby="sec-basic" class="doc-section layout">
        <div class="in-margin section-margin">
          <h2 id="sec-basic">基本信息</h2>
          <p>站点 ID 写在接入代码里，站点 URL 用于拼出文章链接。</p>
        </div>
        <div class="in-main section-body">
          <div class="field">
            <label class="setting"
              ><span class="setting-label">站点 ID</span><input
                id="site-id"
                maxlength="100"
                spellcheck="false"
                autocomplete="off"
                bind:value={draft.id}
                aria-invalid={Boolean(errors.id)}
                readonly={!creating}
                class="input mono"
              /></label
            >
            <p id="site-id-help" class="help">
              对应接入代码中的 <code>data-site-id</code>{#if creating}。字母或数字开头，可含 <code>. _ -</code>{'，最多 100 个字符；创建后不能修改。'}{:else}，创建后不能修改。{/if}
            </p>
            {#if errors.id}<p class="field-error">{errors.id}</p>{/if}
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">站点 URL</span><input
                id="site-url"
                type="url"
                maxlength="2048"
                spellcheck="false"
                placeholder="https://blog.example.com"
                bind:value={draft.siteUrl}
                aria-invalid={Boolean(errors.siteUrl)}
                class="input mono"
              /></label
            >
            <p class="help">「查看原评论」和通知中的文章链接由它加上页面 key 拼成。</p>
            {#if errors.siteUrl}<p class="field-error">{errors.siteUrl}</p>{/if}
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">站点名称</span><input
                id="site-name"
                maxlength="240"
                placeholder="可选"
                bind:value={draft.name}
                aria-invalid={Boolean(errors.name)}
                class="input"
              /></label
            >
            <p class="help">留空时使用站点 URL 的域名。</p>
            {#if errors.name}<p class="field-error">{errors.name}</p>{/if}
          </div>
          <div class="field">
            <div role="group" aria-labelledby="lbl-site-origins" class="setting setting-top">
              <span id="lbl-site-origins" class="setting-label">允许来源</span>{#key listKey}<ListInput
                  id="site-origins"
                  bind:this={originsInput}
                  bind:modelValue={draft.allowedOrigins}
                  kind="origin"
                  label="允许来源"
                  addLabel="添加来源"
                  placeholder="https://blog.example.com"
                  max={MAX_SITE_ORIGINS}
                  mono
                  inputmode="url"
                  requiredError={errors.origins}
                />{/key}
            </div>
            <p class="help">
              放置评论区的网页来源，只含协议、域名和端口，例如 <code>https://blog.example.com</code>{'。按 Enter 添加下一项，可一次粘贴多行。'}
            </p>
            {#if errors.origins}<p class="field-error">{errors.origins}</p>{/if}
          </div>
        </div>
      </section>
      <section aria-labelledby="sec-thread" class="doc-section layout">
        <div class="in-margin section-margin">
          <h2 id="sec-thread">评论区</h2>
          <p>访客在评论区看到的默认行为与文案。</p>
        </div>
        <div class="in-main section-body">
          <div class="field">
            <div role="radiogroup" aria-labelledby="lbl-site-i18n" class="setting">
              <span id="lbl-site-i18n" class="setting-label">评论区语言</span><span translate="no" class="options"
                ><label
                  ><input type="radio" name="site-i18n" value="zh-CN" bind:group={draft.i18n} /><span
                    lang="zh-CN"
                    class="lang">简体中文</span
                  ></label
                ><label
                  ><input type="radio" name="site-i18n" value="zh-Hant" bind:group={draft.i18n} /><span
                    lang="zh-Hant"
                    class="lang">繁體中文</span
                  ></label
                ><label
                  ><input type="radio" name="site-i18n" value="en" bind:group={draft.i18n} /><span
                    lang="en"
                    class="lang">English</span
                  ></label
                ></span
              >
            </div>
            <p class="help">访客评论区的默认语言；接入 SDK 时传入 <code>i18n</code> 可以覆盖此设置。</p>
          </div>
          <div class="field">
            <div role="radiogroup" aria-labelledby="lbl-site-sort" class="setting">
              <span id="lbl-site-sort" class="setting-label">评论排序</span><span class="options"
                ><label
                  ><input type="radio" name="site-sort" value="newest" bind:group={draft.defaultSort} /><span
                    >最新评论</span
                  ></label
                ><label
                  ><input type="radio" name="site-sort" value="oldest" bind:group={draft.defaultSort} /><span
                    >最早评论</span
                  ></label
                ></span
              >
            </div>
            <p class="help">访客可以在评论区临时切换。</p>
          </div>
          <div class="field">
            <div role="radiogroup" aria-labelledby="lbl-email-required" class="setting">
              <span id="lbl-email-required" class="setting-label">访客邮箱</span><span class="options"
                ><label
                  ><input type="radio" name="site-email-required" value={true} bind:group={draft.emailRequired} /><span
                    >必填</span
                  ></label
                ><label
                  ><input type="radio" name="site-email-required" value={false} bind:group={draft.emailRequired} /><span
                    >选填</span
                  ></label
                ></span
              >
            </div>
          </div>
          <div class="field">
            <div role="radiogroup" aria-labelledby="lbl-website-required" class="setting">
              <span id="lbl-website-required" class="setting-label">访客网站</span><span class="options"
                ><label
                  ><input
                    type="radio"
                    name="site-website-required"
                    value={true}
                    bind:group={draft.websiteRequired}
                  /><span>必填</span></label
                ><label
                  ><input
                    type="radio"
                    name="site-website-required"
                    value={false}
                    bind:group={draft.websiteRequired}
                  /><span>选填</span></label
                ></span
              >
            </div>
            <p class="help">昵称始终必填。</p>
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">评论占位文案</span><input
                id="site-placeholder"
                maxlength="160"
                bind:value={draft.placeholder}
                aria-invalid={Boolean(errors.placeholder)}
                class="input"
              /></label
            >{#if errors.placeholder}<p class="field-error">{errors.placeholder}</p>{/if}
          </div>
          <div class="field">
            <label class="setting setting-number"
              ><span class="setting-label">评论长度上限</span><span class="control-line"
                ><input
                  id="site-limit"
                  type="number"
                  min="1"
                  max="10000"
                  inputmode="numeric"
                  bind:value={draft.commentLimit}
                  aria-invalid={Boolean(errors.commentLimit)}
                  class="input mono"
                /><span class="control-suffix">字符</span></span
              ></label
            >
            <p class="help">1–10000。中文、日文、韩文与其他 Unicode 字符均按一个字符计数。</p>
            {#if errors.commentLimit}<p class="field-error">{errors.commentLimit}</p>{/if}
          </div>
          <div class="field">
            <label class="setting setting-top"
              ><span class="setting-label">无评论文案</span><textarea
                id="site-empty"
                rows="2"
                maxlength="480"
                bind:value={draft.emptyMessage}
                aria-invalid={Boolean(errors.emptyMessage)}
                class="input"></textarea></label
            >
            <p class="help">还没有评论时显示，可以换行。</p>
            {#if errors.emptyMessage}<p class="field-error">{errors.emptyMessage}</p>{/if}
          </div>
        </div>
      </section>
      <section aria-labelledby="sec-smoji" class="doc-section layout">
        <div class="in-margin section-margin">
          <h2 id="sec-smoji">表情包</h2>
          <p>清单和图片由资源服务器直接提供，可能向该服务器暴露访客 IP 等请求信息。</p>
        </div>
        <div class="in-main section-body">
          <div class="field">
            <div role="radiogroup" aria-labelledby="lbl-smoji" class="setting">
              <span id="lbl-smoji" class="setting-label">表情包</span><span class="options"
                ><label
                  ><input
                    type="radio"
                    name="smoji-enabled"
                    value={true}
                    bind:group={draft.smojiEnabled}
                    id="smoji-enabled"
                  /><span>启用</span></label
                ><label
                  ><input type="radio" name="smoji-enabled" value={false} bind:group={draft.smojiEnabled} /><span
                    >关闭</span
                  ></label
                ></span
              >
            </div>
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">Smoji 清单</span><input
                id="smoji-manifest-url"
                type="url"
                maxlength="2048"
                spellcheck="false"
                placeholder="https://static.example.com/smoji.json"
                bind:value={draft.smojiManifestUrl}
                aria-invalid={Boolean(errors.smojiManifestUrl)}
                aria-describedby={errors.smojiManifestUrl
                  ? 'smoji-manifest-help smoji-manifest-error'
                  : 'smoji-manifest-help'}
                class="input mono"
              /></label
            >
            <p id="smoji-manifest-help" class="help">
              填写公开的 HTTPS 清单地址。可在 <a href="https://smoji.zsh.moe/" target="_blank" rel="noreferrer"
                >Smoji 工作台</a
              > 挑选表情，导出后自行托管。
            </p>
            {#if errors.smojiManifestUrl}<p id="smoji-manifest-error" class="field-error">
                {errors.smojiManifestUrl}
              </p>{/if}
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">图片来源</span><input
                id="smoji-image-origin"
                type="url"
                maxlength="2048"
                spellcheck="false"
                placeholder="留空时与清单同源"
                bind:value={draft.smojiImageOrigin}
                aria-invalid={Boolean(errors.smojiImageOrigin)}
                aria-describedby={errors.smojiImageOrigin ? 'smoji-image-help smoji-image-error' : 'smoji-image-help'}
                class="input mono"
              /></label
            >
            <p id="smoji-image-help" class="help">
              选填。图片放在其他 CDN 时，填写其来源，如 https://cdn.example.com，不含路径。仅允许这个来源的图片。
            </p>
            {#if errors.smojiImageOrigin}<p id="smoji-image-error" class="field-error">
                {errors.smojiImageOrigin}
              </p>{/if}
          </div>
          <p class="help">关闭表情包时保留这些地址；历史表情会按文字显示。</p>
        </div>
      </section>
      <section aria-labelledby="sec-blogger" class="doc-section layout">
        <div class="in-margin section-margin">
          <h2 id="sec-blogger">博主身份</h2>
          <p>在评论区昵称栏输入口令即可以博主身份发言。昵称与邮箱需同时填写或同时留空。</p>
        </div>
        <div class="in-main section-body">
          <div class="field">
            <label class="setting"
              ><span class="setting-label">博主昵称</span><input
                id="blogger-nickname"
                maxlength="160"
                bind:value={draft.bloggerNickname}
                aria-invalid={Boolean(errors.bloggerNickname || errors.bloggerIdentity)}
                class="input"
              /></label
            >
            <p class="help">公开显示，并链接到站点 URL。</p>
            {#if errors.bloggerNickname}<p class="field-error">{errors.bloggerNickname}</p>{/if}
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">博主邮箱</span><input
                id="blogger-email"
                type="email"
                maxlength="254"
                bind:value={draft.bloggerEmail}
                aria-invalid={Boolean(errors.bloggerEmail || errors.bloggerIdentity)}
                class="input"
              /></label
            >
            <p class="help">仅用于通知去重与历史评论回填，不会公开。</p>
            {#if errors.bloggerEmail}<p class="field-error">{errors.bloggerEmail}</p>{/if}{#if errors.bloggerIdentity}<p
                class="field-error"
              >
                {errors.bloggerIdentity}
              </p>{/if}
          </div>
          <div class="field">
            <label class="setting"
              ><span class="setting-label">博主口令</span><input
                id="blogger-passphrase"
                type="password"
                maxlength="80"
                autocomplete="new-password"
                bind:value={draft.bloggerPassphrase}
                aria-invalid={Boolean(errors.bloggerPassphrase)}
                placeholder={draft.bloggerPassphraseSet ? '已设置，输入新值以更换' : ''}
                class="input"
              /></label
            >
            <p class="help">12–80 个字符，UTF-8 编码不超过 72 字节。保存后不再显示，已设置时留空表示不更改。</p>
            {#if errors.bloggerPassphrase}<p class="field-error">{errors.bloggerPassphrase}</p>{/if}
          </div>
          <div class="field">
            <label class="setting setting-short"
              ><span class="setting-label">评论区标志</span><input
                id="blogger-badge"
                maxlength="32"
                placeholder="可选"
                bind:value={draft.bloggerBadge}
                aria-invalid={Boolean(errors.bloggerBadge)}
                class="input"
              /></label
            >
            <p class="help">显示在博主昵称之后，例如 [博主] 或 [OP]。留空则不显示。</p>
            <p aria-hidden="true" class="specimen">
              <span class="specimen-label">评论区显示为</span><strong
                translate={draft.bloggerNickname ? 'no' : undefined}>{draft.bloggerNickname || '博主'}</strong
              >{#if draft.bloggerBadge}<span translate="no" class="specimen-badge">{draft.bloggerBadge}</span>{/if}
            </p>
            {#if errors.bloggerBadge}<p class="field-error">{errors.bloggerBadge}</p>{/if}
          </div>
        </div>
      </section>
    </fieldset>
  </form>{/if}
  {#if dirty && ready}<SaveBar
      busy={store.siteSaving}
      {errorCount}
      errors={saveErrors}
      status={creating ? '新站点尚未创建' : '有未保存的修改'}
      saveLabel={creating ? '创建站点' : '保存站点'}
      discardLabel={creating ? '取消' : '撤销修改'}
      onsave={submit}
      ondiscard={discardChanges}
    />{/if}
</section>
