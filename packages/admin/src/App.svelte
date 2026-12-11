<script lang="ts">
  import { tick, onMount, onDestroy, untrack } from 'svelte'

  import AdminIcon from './components/AdminIcon.svelte'
  import CommentManagementView from './components/CommentManagementView.svelte'
  import NotificationSettingsView from './components/NotificationSettingsView.svelte'
  import SecurityView from './components/SecurityView.svelte'
  import SiteManagementView from './components/SiteManagementView.svelte'
  import FirstLoginSetupView from './components/FirstLoginSetupView.svelte'
  import { useAdminStore } from './stores/admin.svelte'
  import { adminApi } from './api'
  import { setAdminTimeZone } from './timezone.svelte'
  import type { CaptchaPublicConfig, LoginConfig, MainView } from './types'
  import { mountChallenge, type ChallengeWidget } from './captcha'
  import { messages } from './messages'
  import { parseRoute, routeHash, writeRoute } from './route'
  import {
    adminLocale,
    adminText,
    installAdminTranslations,
    refreshAdminTranslations,
    setAdminLocale
  } from './i18n.svelte'

  const store = useAdminStore()

  let views = $derived.by(() => [
    { id: 'comments' as const, label: adminText('comments') },
    { id: 'sites' as const, label: adminText('sites') },
    { id: 'notifications' as const, label: adminText('notifications') },
    { id: 'security' as const, label: adminText('security') }
  ])

  // The footer links to the documentation in the admin language.
  let docsHome = $derived(
    adminLocale.value === 'en'
      ? 'https://ecoku.zsh.moe/en/'
      : adminLocale.value === 'zh-Hant'
        ? 'https://ecoku.zsh.moe/zh-hant/'
        : 'https://ecoku.zsh.moe/'
  )

  let username = $state('')
  let password = $state('')
  let usernameInput = $state<HTMLInputElement | null>(null)
  let loginSlot = $state<HTMLElement | null>(null)
  let loginCaptcha = $state<CaptchaPublicConfig>({ provider: 'off', sitekey: '', instanceUrl: '' })
  let loginLoadState = $state<'loading' | 'ready' | 'error'>('loading')
  const loginController = new AbortController()
  let loginWidget: ChallengeWidget | null = null
  let discardDialog = $state<HTMLDialogElement | null>(null)
  let navigationBusy = $derived.by(
    () => Boolean(store.dirtyView) && (store.siteSaving || store.notificationSaving || store.captchaSaving)
  )
  // Sign-in is single-flight: waiting for the verification token, then for the server.
  let loginPhase = $state<'idle' | 'captcha' | 'auth'>('idle')
  let loginWaiting = $derived(loginPhase !== 'idle' || store.loginBusy)
  let passwordInput = $state<HTMLInputElement | null>(null)
  // After a failed sign-in the password field is marked and linked to the error.
  let passwordRejected = $state(false)
  let returnFocus: HTMLElement | null = null
  let discardChosen = false
  let visibleToast = $state('')
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  let stopAdminTranslations: (() => void) | undefined
  // The login configuration carries the admin locale and display time zone, which a restored
  // session needs too. If it cannot be read, it is retried in the background with backoff until it
  // arrives, so a failed request does not leave times shown in the fallback zone.
  let startupLoginConfig: Promise<LoginConfig> | null = null
  let displayConfigTimer: ReturnType<typeof setTimeout> | undefined
  let displayConfigDelay = 1000
  let displayConfigLoaded = false

  function applyDisplayConfig(config: LoginConfig) {
    if (loginController.signal.aborted) return
    displayConfigLoaded = true
    if (displayConfigTimer !== undefined) clearTimeout(displayConfigTimer)
    displayConfigTimer = undefined
    setAdminLocale(config.locale)
    setAdminTimeZone(config.timeZone)
  }

  function retryDisplayConfig() {
    if (loginController.signal.aborted || displayConfigLoaded || displayConfigTimer !== undefined) return
    const delay = displayConfigDelay
    displayConfigDelay = Math.min(delay * 2, 60000)
    displayConfigTimer = setTimeout(() => {
      displayConfigTimer = undefined
      adminApi.getLoginConfig(loginController.signal).then(applyDisplayConfig, retryDisplayConfig)
    }, delay)
  }
  // Focus moves to the page heading only after a sign-in the user just submitted; a restored
  // session leaves focus alone, so the browser draws no focus ring on page load.
  let focusAfterSignIn = false

  // The session ends 8 hours after sign-in and is never extended. From 10 minutes before, a calm line under
  // the masthead says so, with 「现在保存」 only when there is something to save.
  const expiryWarning = 10 * 60 * 1000
  let now = $state(Date.now())
  let clockTimer: ReturnType<typeof setInterval> | undefined
  let expiryMinutes = $derived.by(() => {
    if (store.sessionPhase !== 'active' || !store.expiresAt) return 0
    const left = Date.parse(store.expiresAt) - now
    if (!Number.isFinite(left) || left <= 0 || left > expiryWarning) return 0
    return Math.max(1, Math.ceil(left / 60000))
  })
  let expiryText = $derived(expiryMinutes ? `登录将在 ${expiryMinutes} 分钟后过期。有未保存的修改时请先保存。` : '')
  let expiryAnnouncement = $state('')
  let warnedExpiry = ''
  $effect(() => {
    const text = expiryText
    const expiresAt = store.expiresAt
    if (!text || warnedExpiry === expiresAt) return
    warnedExpiry = expiresAt
    expiryAnnouncement = text
  })
  let settingsSaving = $derived(store.siteSaving || store.notificationSaving || store.captchaSaving)
  function tickClock() {
    if (document.visibilityState === 'visible') now = Date.now()
  }

  // Non-secret view state lives in the address (#/comments?site=…&page=2), so Back, Forward and reload
  // come back to it. The search is never written there.
  $effect(() => {
    if (store.sessionPhase !== 'active' || !store.routeReady || store.discardRequested) return
    const hash = routeHash(store)
    untrack(() => writeRoute(hash, 'replace'))
  })
  function onLocation() {
    if (store.sessionPhase !== 'active' || !store.routeReady || store.discardRequested) return
    const current = routeHash(store)
    if (location.hash === current) return
    const route = parseRoute(location.hash)
    if (!route) {
      writeRoute(current, 'replace')
      return
    }
    // Staying with unsaved changes puts the address back.
    store.requestNavigation(() => store.applyRoute(route), {
      onCancel: () => writeRoute(routeHash(store), 'replace')
    })
  }

  $effect(() => {
    adminLocale.value
    queueMicrotask(refreshAdminTranslations)
  })

  let previousToast = untrack(() => store.toastSerial)
  $effect.pre(() => {
    const toastSerial = store.toastSerial
    if (toastSerial === previousToast) return
    previousToast = toastSerial
    void untrack(async () => {
      const value = store.toastMessage
      if (!value) return
      // Clear first so that a repeated message is shown and announced again.
      visibleToast = ''
      await tick()
      if (loginController.signal.aborted) return
      if (toastTimer !== undefined) clearTimeout(toastTimer)
      visibleToast = value
      toastTimer = setTimeout(() => {
        visibleToast = ''
      }, 3200)
    })
  })

  // Ending a session reloads the page so that the login form gets a CSP matching the current
  // CAPTCHA provider. The history entry carries the expiry notice across that reload.
  const sessionNoticeKey = 'ecokuAdminNotice'
  function reloadAfterSessionEnd() {
    if (store.loginMessage === messages.sessionExpired) {
      try {
        history.replaceState({ [sessionNoticeKey]: 'session-expired' }, '')
      } catch {
        /* the notice is optional */
      }
    }
    window.location.reload()
  }
  function takeSessionNotice(): boolean {
    const state: unknown = history.state
    if (
      !state ||
      typeof state !== 'object' ||
      (state as Record<string, unknown>)[sessionNoticeKey] !== 'session-expired'
    )
      return false
    try {
      history.replaceState(null, '')
    } catch {
      /* ignore */
    }
    return true
  }

  let previousAuthenticated = untrack(() => store.authenticated)
  $effect.pre(() => {
    const authenticated = store.authenticated
    if (authenticated === previousAuthenticated) return
    const value = authenticated
    const previous = previousAuthenticated
    previousAuthenticated = authenticated
    void untrack(async () => {
      await tick()
      if (loginController.signal.aborted) return
      if (value) {
        loginWidget?.remove()
        loginWidget = null
        loginCaptcha = { provider: 'off', sitekey: '', instanceUrl: '' }
        if (focusAfterSignIn) {
          focusAfterSignIn = false
          document.querySelector<HTMLElement>('#main-content h1, #setup-title')?.focus({ preventScroll: true })
        }
      } else {
        if (previous) {
          reloadAfterSessionEnd()
          return
        }
        usernameInput?.focus()
        await mountLoginChallenge()
      }
    })
  })

  // A new view starts at the top with its heading focused, unless the view already placed focus inside
  // itself (「新增站点」 focuses the site ID field). The view shown first after sign-in leaves focus alone.
  let previousView = untrack(() => store.view)
  $effect.pre(() => {
    const view = store.view
    if (view === previousView) return
    previousView = view
    if (!untrack(() => store.routeReady)) return
    void untrack(async () => {
      await tick()
      if (loginController.signal.aborted) return
      window.scrollTo({ top: 0 })
      const main = document.getElementById('main-content')
      const active = document.activeElement
      if (main && active && active !== main && main.contains(active)) return
      document.querySelector<HTMLElement>('#main-content h1')?.focus({ preventScroll: true })
    })
  })
  let previousDiscard = untrack(() => store.discardRequested)
  $effect.pre(() => {
    const discard = store.discardRequested
    if (discard === previousDiscard) return
    const open = discard
    previousDiscard = discard
    void untrack(async () => {
      if (open) {
        returnFocus = document.activeElement as HTMLElement
        discardChosen = false
      }
      await tick()
      if (loginController.signal.aborted) return
      if (open && !discardDialog?.open) {
        // The page behind stays put while the question is open.
        document.documentElement.classList.add('is-scroll-locked')
        discardDialog?.showModal()
      }
      if (!open) {
        if (discardDialog?.open) discardDialog.close()
        document.documentElement.classList.remove('is-scroll-locked')
        const opener = returnFocus
        returnFocus = null
        // Staying returns focus to the control that asked; leaving lets the next view place it.
        const active = document.activeElement
        const lost = !active || active === document.body || active === discardDialog || discardDialog?.contains(active)
        if ((!discardChosen || lost) && opener && opener !== document.body && opener.isConnected) opener.focus()
      }
    })
  })
  function beforeUnload(event: BeforeUnloadEvent) {
    if (store.dirtyView) {
      event.preventDefault()
      event.returnValue = ''
    }
  }

  let detachRouter: (() => void) | undefined
  onMount(async () => {
    stopAdminTranslations = installAdminTranslations(document.body)
    startupLoginConfig = adminApi.getLoginConfig(loginController.signal)
    startupLoginConfig.then(applyDisplayConfig, retryDisplayConfig)
    const expired = takeSessionNotice()
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('popstate', onLocation)
    window.addEventListener('hashchange', onLocation)
    document.addEventListener('visibilitychange', tickClock)
    clockTimer = setInterval(tickClock, 15000)
    detachRouter = store.attachRouter()
    await store.restoreSession()
    if (!store.authenticated && !loginController.signal.aborted) {
      if (expired && !store.loginMessage) store.loginMessage = messages.sessionExpired
      await tick()
      usernameInput?.focus()
      await mountLoginChallenge()
    }
  })
  onDestroy(() => {
    loginController.abort()
    window.removeEventListener('beforeunload', beforeUnload)
    window.removeEventListener('popstate', onLocation)
    window.removeEventListener('hashchange', onLocation)
    document.removeEventListener('visibilitychange', tickClock)
    if (clockTimer !== undefined) clearInterval(clockTimer)
    detachRouter?.()
    document.documentElement.classList.remove('is-scroll-locked')
    if (toastTimer !== undefined) clearTimeout(toastTimer)
    if (displayConfigTimer !== undefined) clearTimeout(displayConfigTimer)
    loginWidget?.remove()
    loginWidget = null
    stopAdminTranslations?.()
  })

  async function mountLoginChallenge() {
    loginLoadState = 'loading'
    if (store.loginMessage === messages.loginChallengeUnavailable) store.loginMessage = ''
    loginWidget?.remove()
    loginWidget = null
    loginCaptcha = { provider: 'off', sitekey: '', instanceUrl: '' }
    try {
      const pending = startupLoginConfig ?? adminApi.getLoginConfig(loginController.signal)
      startupLoginConfig = null
      const config = await pending
      if (loginController.signal.aborted) return
      applyDisplayConfig(config)
      loginCaptcha = config.captcha
      await tick()
      if (loginCaptcha.provider !== 'off') {
        if (!loginSlot) throw new Error('Login challenge container missing')
        const widget = await mountChallenge(loginSlot, loginCaptcha)
        if (loginController.signal.aborted) {
          widget?.remove()
          return
        }
        if (!widget) throw new Error('Login challenge unavailable')
        loginWidget = widget
      }
      loginLoadState = 'ready'
    } catch {
      loginWidget = null
      if (loginController.signal.aborted) return
      loginLoadState = 'error'
      store.loginMessage = messages.loginChallengeUnavailable
    }
  }

  async function submitLogin() {
    if (loginLoadState === 'loading' || loginWaiting) return
    if (loginLoadState === 'error') {
      await mountLoginChallenge()
      return
    }
    if (!username.trim() || !password) return
    focusAfterSignIn = true
    passwordRejected = false
    let succeeded = false
    try {
      if (loginCaptcha.provider !== 'off') {
        loginPhase = 'captcha'
        let token = ''
        try {
          token = (await loginWidget?.waitForToken()) ?? ''
        } catch {
          token = ''
        }
        if (!token) {
          store.loginMessage = messages.loginChallengeRequired
          return
        }
        loginPhase = 'auth'
        succeeded = await store.login(username.trim(), password, token)
        password = ''
        loginWidget?.reset()
      } else {
        loginPhase = 'auth'
        succeeded = await store.login(username.trim(), password)
        password = ''
      }
    } finally {
      loginPhase = 'idle'
    }
    if (succeeded) {
      username = ''
      return
    }
    if (store.loginMessage === messages.loginFailed && !loginController.signal.aborted) {
      passwordRejected = true
      await tick()
      passwordInput?.focus()
    }
  }

  function logout() {
    username = ''
    password = ''
    store.requestNavigation(() => store.logout())
  }

  async function switchView(next: MainView) {
    if (!navigationBusy && next !== store.view) store.requestNavigation(() => store.switchView(next))
  }
</script>

<a href="#main-content" class="skip-link">{adminText('skip')}</a><svg
  width="0"
  height="0"
  aria-hidden="true"
  class="brand-symbols"
  ><symbol id="ecoku-seal" viewBox="0 0 64 64"
    ><path
      style="fill: var(--seal)"
      d="M13.4 4.3C25.8 3.8 38.6 3.8 50.7 4.3c5.3.2 8.9 3.7 9.1 9 .4 12.5.4 25 0 37.5-.2 5.4-3.8 8.9-9.1 9.1-12.4.4-25 .4-37.4 0-5.3-.2-8.8-3.7-9-9-.4-12.5-.4-25.1 0-37.6.2-5.3 3.8-8.8 9.1-9Z"
    ></path><path
      style="stroke: var(--seal-cut)"
      d="M53.5 12.6H12.6v38.8h40.9"
      fill="none"
      stroke-width="4.2"
      stroke-linejoin="round"
    ></path><g style="stroke: var(--seal-cut)" fill="none" stroke-width="3.6" stroke-linejoin="round"
      ><rect x="30.55" y="19.7" width="10.3" height="8.9"></rect><rect x="19.7" y="35.4" width="12.6" height="8.9"
      ></rect><rect x="39.1" y="35.4" width="12.6" height="8.9"></rect></g
    ></symbol
  ></svg
>{#if store.sessionPhase === 'signedOut'}<main id="main-content" class="auth">
    <section aria-labelledby="login-title" class="auth-sheet">
      <div aria-hidden="true" class="auth-brand">
        <svg class="seal"><use href="#ecoku-seal"></use></svg><span class="wordmark">Ecoku</span>
      </div>
      <form
        novalidate
        onsubmit={(event) => {
          event.preventDefault()
          submitLogin()
        }}
        class="auth-form"
      >
        <h1 id="login-title">{adminText('loginTitle')}</h1>
        {#if store.loginMessage}<p id="login-error" role="alert" class="notice notice-error">{store.loginMessage}</p>{/if}<label
          class="rule"
          ><span class="rule-label">{adminText('username')}</span><input
            id="login-username"
            bind:this={usernameInput}
            bind:value={username}
            name="username"
            type="text"
            autocomplete="username"
            maxlength="80"
            required
          /></label
        ><label class="rule"
          ><span class="rule-label">{adminText('password')}</span><input
            id="login-password"
            bind:this={passwordInput}
            bind:value={password}
            oninput={() => {
              passwordRejected = false
            }}
            aria-invalid={passwordRejected && store.loginMessage ? 'true' : undefined}
            aria-describedby={passwordRejected && store.loginMessage ? 'login-error' : undefined}
            name="password"
            type="password"
            autocomplete="current-password"
            required
          /></label
        >{#if loginCaptcha.provider !== 'off'}<div bind:this={loginSlot} class="captcha-slot"></div>{/if}<button
          type="submit"
          disabled={!loginWaiting &&
            (loginLoadState === 'loading' || (loginLoadState === 'ready' && (!username.trim() || !password)))}
          aria-disabled={loginWaiting ? 'true' : undefined}
          class="button button-primary button-block"
          >{loginLoadState === 'loading'
            ? adminText('loading')
            : loginLoadState === 'error'
              ? adminText('retry')
              : loginPhase === 'captcha'
                ? '验证中…'
                : loginWaiting
                  ? adminText('loggingIn')
                  : adminText('login')}</button
        >
      </form>
    </section>
  </main>{:else if store.sessionPhase === 'setupRequired'}<FirstLoginSetupView
  />{:else if store.sessionPhase === 'active'}<div class="app">
    <header class="masthead">
      <div class="masthead-inner">
        <div class="masthead-brand">
          <button
            type="button"
            aria-label="Ecoku 评论管理首页"
            disabled={navigationBusy}
            onclick={() => {
              switchView('comments')
            }}
            class="brand"
            ><svg aria-hidden="true" class="seal"><use href="#ecoku-seal"></use></svg><span
              aria-hidden="true"
              class="wordmark">Ecoku</span
            ></button
          >
        </div>
        <nav aria-label="主导航" class="nav">
          {#each views as item (item.id)}<button
              type="button"
              aria-current={store.view === item.id ? 'page' : undefined}
              disabled={navigationBusy}
              onclick={() => {
                switchView(item.id)
              }}
              data-label={item.label}
              class="nav-link">{item.label}</button
            >{/each}
        </nav>
        <div class="masthead-actions">
          {#if store.logoutMessage}<p role="alert" class="inline-error">{store.logoutMessage}</p>{/if}<button
            type="button"
            disabled={store.logoutBusy || navigationBusy}
            onclick={logout}
            class="quiet-link logout">{adminText('logout')}</button
          >
        </div>
      </div>
    </header>
    {#if expiryText}<div class="layout session-banner">
        <p class="in-main notice notice-warn">
          <span>{expiryText}</span>{#if store.dirtyView}<button
              type="button"
              aria-disabled={settingsSaving ? 'true' : undefined}
              onclick={() => {
                if (!settingsSaving) store.saveNow()
              }}
              class="button">现在保存</button
            >{/if}
        </p>
      </div>{/if}
    <main id="main-content" class="main">
      {#if store.view === 'comments'}<CommentManagementView />{:else if store.view === 'sites'}<SiteManagementView
        />{:else if store.view === 'notifications'}<NotificationSettingsView />{:else}<SecurityView />{/if}
    </main>
    <footer aria-label={adminText('versionInfo')} class="app-foot layout">
      <p class="app-foot-text">
        <span class="app-foot-line"
          >Powered by <a href={docsHome} target="_blank" rel="noopener">Ecoku</a></span
        >{#if store.serverVersion}<span class="app-foot-line"
            >{#if store.serverVersion === 'dev'}<span class="mono">dev</span>{:else}<a
                class="mono"
                href={`https://github.com/DejavuMoe/Ecoku/releases/tag/${store.serverVersion}`}
                target="_blank"
                rel="noopener">{store.serverVersion}</a
              >{/if}</span
          >{/if}
      </p>
    </footer>
    <nav aria-label="主导航（底部）" class="tabbar">
      {#each views as item (item.id)}<button
          type="button"
          aria-current={store.view === item.id ? 'page' : undefined}
          disabled={navigationBusy}
          onclick={() => {
            switchView(item.id)
          }}
          class="tabbar-item"><AdminIcon name={item.id} class="tabbar-icon" /><span>{item.label}</span></button
        >{/each}
    </nav>
  </div>{/if}
<dialog
  bind:this={discardDialog}
  aria-labelledby="discard-title"
  aria-describedby="discard-copy"
  onclick={(event) => {
    // A press on the backdrop cancels.
    if (event.target === discardDialog) store.resolveNavigation(false)
  }}
  oncancel={(event) => {
    event.preventDefault()
    store.resolveNavigation(false)
  }}
  onclose={() => {
    store.resolveNavigation(false)
  }}
>
  <div class="dialog-body">
    <h2 id="discard-title">{adminText('discardTitle')}</h2>
    <p id="discard-copy">{store.discardCopy || adminText('discardCopy')}</p>
  </div>
  <div class="dialog-actions">
    <button
      type="button"
      onclick={() => {
        store.resolveNavigation(false)
      }}
      class="button button-quiet">{adminText('continue')}</button
    ><button
      type="button"
      onclick={() => {
        discardChosen = true
        store.resolveNavigation(true)
      }}
      class="button button-danger">{adminText('discard')}</button
    >
  </div>
</dialog>
<div aria-live="polite" class="visually-hidden">{visibleToast}</div>
<div aria-live="polite" class="visually-hidden">{expiryAnnouncement}</div>
{#if visibleToast}<div aria-hidden="true" class="toast"><AdminIcon name="check" /><span>{visibleToast}</span></div>{/if}
