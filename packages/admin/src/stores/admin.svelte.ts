import { getContext } from 'svelte'
import { adminApi, ApiError, cancelAdminRequests } from '../api'
import { messages } from '../messages'
import { type AdminRoute, parseRoute, routeHash, writeRoute } from '../route'
import { normalizeCommentSearch } from '../search'
import type { CaptchaSettings, CommentReview, CommentStatus, EmailNotificationSettings, MainView, NotificationSettings, SiteSummary, SiteWrite, TelegramNotificationSettings } from '../types'

function failureMessage(error: unknown, login = false): string {
  if (!(error instanceof ApiError)) return messages.genericError
  if (error.status === 0) return messages.networkError
  if (error.status === 401) return login ? messages.loginFailed : messages.sessionExpired
  if (error.status === 400) {
    if (login && error.message) return error.message
    return messages.invalidRequest
  }
  if (error.status === 403) return messages.forbidden
  if (error.status === 404) return messages.notFound
  if (error.status === 409) return messages.conflict
  if (error.status === 413) return messages.tooLarge
  if (error.status === 429) return messages.rateLimited
  if (error.status >= 500) return login ? messages.loginUnavailable : messages.serverError
  return messages.genericError
}

function testFailureMessage(error: unknown, channel: 'email' | 'telegram'): string {
  if (!(error instanceof ApiError)) return '发送失败：未知错误'
  if (error.status === 0) return '发送失败：网络不可用'
  if (error.status === 400) return '发送失败：配置无效'
  if (error.status === 429) return '发送失败：操作过于频繁'
  if (error.errorCode === 'timeout') return channel === 'email' ? '发送失败：连接 SMTP 服务器超时' : '发送失败：连接 Telegram 超时'
  if (error.errorCode === 'authentication_failed') return channel === 'email' ? '发送失败：SMTP 认证未通过' : '发送失败：Telegram 认证未通过'
  if (error.errorCode === 'tls_failed') return channel === 'email' ? '发送失败：SMTP TLS 连接失败' : '发送失败：Telegram TLS 连接失败'
  if (error.errorCode === 'delivery_failed') return channel === 'email' ? '发送失败：SMTP 连接或投递失败' : '发送失败：Telegram 消息投递失败'
  return '发送失败：服务暂时不可用'
}

const emptyCounts = (): Record<CommentStatus, number> => ({ published: 0, deleted: 0 })
const isAbort = (error: unknown) => error instanceof DOMException && error.name === 'AbortError'
// The server lists sites by id; the picker keeps that order and never re-sorts them by name.
const byId = (a: SiteSummary, b: SiteSummary) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)

type TestState = 'idle' | 'pending' | 'success' | 'failure'
/** The open settings form: the session warning's 「现在保存」 and a confirmed discard reach it through these. */
export interface FormHandlers { save: () => void; discard: () => void }
export interface NavigationOptions { onCancel?: () => void; copy?: string }

/**
 * Which top-level screen the admin shows. Derived from `sessionReady`, `authenticated`
 * and `passwordSetupRequired`; read this instead of combining those flags.
 * restoring → signedOut | setupRequired | active; setupRequired → active; any → signedOut on clearSession.
 */
export type SessionPhase = 'restoring' | 'signedOut' | 'setupRequired' | 'active'

export function createAdminStore() {
  const state = $state({
    authenticated: false,
    sessionReady: false,
    logoutBusy: false,
    logoutMessage: '',
    expiresAt: '',
    // Release tag shown in the footer; only known after sign-in.
    serverVersion: '',
    loginBusy: false,
    loginMessage: '',
    passwordSetupRequired: false,
    // A reset account may already have a different name.
    setupUsername: '',
    passwordSetupBusy: false,
    passwordSetupMessage: '',
    view: 'comments' as MainView,
    dirtyView: null as MainView | null,
    discardRequested: false,
    // The discard dialog's explanation when it differs from the default (loading the latest version).
    discardCopy: '',
    // Set once the address has been read after sign-in; from then on the view state is written back to it.
    routeReady: false,
    sites: [] as SiteSummary[],
    selectedSiteId: '',
    createSiteRequest: 0,
    sitesLoading: false,
    // The site list has been read at least once in this session.
    sitesLoaded: false,
    siteSaving: false,
    // Why the site list could not be read.
    siteMessage: '',
    // Why the last site save failed, and whether it met a newer version.
    siteSaveError: '',
    siteConflict: false,
    status: 'published' as CommentStatus,
    sort: 'newest' as 'oldest' | 'newest',
    page: 1,
    pageSize: 20,
    pageCount: 0,
    total: 0,
    counts: emptyCounts(),
    comments: [] as CommentReview[],
    selectedComment: null as CommentReview | null,
    queueBusy: false,
    // A list answer is on screen: later loads keep it, dimmed, until their answer arrives.
    listShown: false,
    // Counts page changes whose list has arrived, so the view can bring the list start back into sight.
    listScroll: 0,
    // The search being asked for, and the one the shown page answers.
    query: '',
    resultQuery: '',
    actionBusy: false,
    queueMessage: '',
    actionMessage: '',
    toastMessage: '',
    // Identical messages must still be announced again.
    toastSerial: 0,
    notificationSettings: null as NotificationSettings | null,
    notificationLoading: false,
    notificationSaving: false,
    // Why the notification settings could not be read.
    notificationMessage: '',
    emailSaveError: '',
    telegramSaveError: '',
    notificationConflict: false,
    emailTestState: 'idle' as TestState,
    emailTestMessage: '',
    telegramTestState: 'idle' as TestState,
    telegramTestMessage: '',
    captchaSettings: null as CaptchaSettings | null,
    captchaLoading: false,
    captchaSaving: false,
    // Why the verification settings could not be read.
    captchaMessage: '',
    captchaSaveError: '',
    captchaConflict: false,
    get sessionPhase(): SessionPhase {
      if (!state.sessionReady) return 'restoring'
      if (!state.authenticated) return 'signedOut'
      return state.passwordSetupRequired ? 'setupRequired' : 'active'
    },
    get selectedSite(): SiteSummary | null { return state.sites.find(site => site.id === state.selectedSiteId) ?? null },
    get siteBusy(): boolean { return state.sitesLoading || state.siteSaving },
    get emailTesting(): boolean { return state.emailTestState === 'pending' },
    get telegramTesting(): boolean { return state.telegramTestState === 'pending' },
    get notificationBusy(): boolean { return state.notificationLoading || state.notificationSaving || state.emailTestState === 'pending' || state.telegramTestState === 'pending' },
    get captchaBusy(): boolean { return state.captchaLoading || state.captchaSaving },
  })
  let pendingNavigation: (() => void | Promise<unknown>) | null = null
  let pendingCancel: (() => void) | null = null
  let formHandlers: FormHandlers | null = null
  let expiryTimer: ReturnType<typeof setTimeout> | undefined
  let queueController: AbortController | undefined
  let queueGeneration = 0
  let routerAttached = false
  // A site named by the address before the site list has arrived.
  let pendingRouteSite: string | null = null

  function toast(message: string) { state.toastMessage = message; state.toastSerial += 1 }
  // Writes the current view state to the address once the router owns it.
  function commitRoute(mode: 'push' | 'replace') {
    if (routerAttached && state.routeReady && state.authenticated && !state.passwordSetupRequired) writeRoute(routeHash(state), mode)
  }
  function resetTests() {
    state.emailTestState = 'idle'; state.emailTestMessage = ''; state.telegramTestState = 'idle'; state.telegramTestMessage = ''
  }
  function clearSaveErrors() {
    state.siteSaveError = ''; state.siteConflict = false
    state.emailSaveError = ''; state.telegramSaveError = ''; state.notificationConflict = false
    state.captchaSaveError = ''; state.captchaConflict = false
  }
  function clearSession(reason = '') {
    if (expiryTimer) clearTimeout(expiryTimer)
    queueController?.abort()
    ++queueGeneration
    state.queueBusy = false; state.listShown = false
    cancelAdminRequests()
    state.authenticated = false; state.expiresAt = ''; state.serverVersion = ''; state.sites = []; state.selectedSiteId = ''; state.sitesLoaded = false
    state.passwordSetupRequired = false; state.setupUsername = ''; state.passwordSetupMessage = ''
    state.comments = []; state.selectedComment = null; state.counts = emptyCounts(); state.query = ''; state.resultQuery = ''
    state.notificationSettings = null; state.captchaSettings = null
    state.sitesLoading = false; state.siteSaving = false; state.notificationLoading = false; state.notificationSaving = false
    state.captchaLoading = false; state.captchaSaving = false; state.actionBusy = false
    resetTests(); clearSaveErrors()
    state.view = 'comments'; state.dirtyView = null; state.discardRequested = false; state.discardCopy = ''; pendingNavigation = null; pendingCancel = null
    state.routeReady = false; pendingRouteSite = null
    state.loginMessage = reason
  }
  function armExpiry(value: string) {
    if (expiryTimer) clearTimeout(expiryTimer)
    const delay = Date.parse(value) - Date.now()
    if (!Number.isFinite(delay) || delay <= 0) return clearSession(messages.sessionExpired)
    expiryTimer = setTimeout(() => clearSession(messages.sessionExpired), Math.min(delay, 2_147_000_000))
  }
  function fail(error: unknown, destination: 'queue' | 'action' | 'site' | 'notification' | 'security') {
    if (error instanceof ApiError && error.status === 401) return clearSession(messages.sessionExpired)
    const message = failureMessage(error)
    if (destination === 'queue') state.queueMessage = message
    else if (destination === 'action') state.actionMessage = message
    else if (destination === 'site') state.siteMessage = message
    else if (destination === 'security') state.captchaMessage = message
    else state.notificationMessage = message
  }
  // A failed save: the session may have ended; otherwise the reason, and whether it met a newer version (409).
  function saveFailure(error: unknown, versionConflict: boolean): { reason: string; conflict: boolean } | null {
    if (error instanceof ApiError && error.status === 401) { clearSession(messages.sessionExpired); return null }
    if (versionConflict) return { reason: messages.settingsConflict, conflict: true }
    return { reason: failureMessage(error), conflict: false }
  }
  const isConflict = (error: unknown) => error instanceof ApiError && error.status === 409

  async function login(username: string, password: string, captchaToken = '') {
    if (state.loginBusy) return false
    state.loginBusy = true; state.loginMessage = ''
    try {
      const session = await adminApi.login(username, password, captchaToken)
      state.authenticated = true; state.expiresAt = session.expiresAt; state.serverVersion = session.version ?? ''; state.passwordSetupRequired = session.requiresPasswordChange; armExpiry(session.expiresAt)
      state.setupUsername = session.requiresPasswordChange ? session.username ?? username.trim() : ''
      if (!state.passwordSetupRequired) await enterApp()
      return state.authenticated
    } catch (error) { clearSession(failureMessage(error, true)); return false }
    finally { state.loginBusy = false }
  }
  async function restoreSession() {
    if (state.authenticated) { state.sessionReady = true; return }
    try {
      const session = await adminApi.getSession()
      state.authenticated = true; state.expiresAt = session.expiresAt; state.serverVersion = session.version ?? ''; state.passwordSetupRequired = session.requiresPasswordChange; armExpiry(session.expiresAt)
      state.setupUsername = session.requiresPasswordChange ? session.username ?? '' : ''
      state.sessionReady = true
      if (state.authenticated && !state.passwordSetupRequired) await enterApp()
    } catch (error) {
      clearSession(error instanceof ApiError && error.status === 401 ? '' : messages.loginUnavailable)
    } finally { state.sessionReady = true }
  }
  // After sign-in the address decides where to start: a reload or a bookmark comes back to the same view.
  async function enterApp() {
    const route = routerAttached ? parseRoute(location.hash) : null
    pendingRouteSite = route?.site ?? null
    if (route) applyRouteState(route)
    await loadSites(false)
    if (!state.authenticated) return
    state.routeReady = true
    await loadView(state.view)
  }
  async function completeInitialSetup(username: string, password: string) {
    if (state.passwordSetupBusy) return false
    state.passwordSetupBusy = true; state.passwordSetupMessage = ''
    try {
      const session = await adminApi.initialSetup(username, password)
      state.passwordSetupRequired = false; state.setupUsername = ''; state.expiresAt = session.expiresAt; state.serverVersion = session.version ?? state.serverVersion; armExpiry(session.expiresAt)
      state.view = 'sites'; state.createSiteRequest += 1
      await loadSites(false)
      if (state.authenticated) state.routeReady = true
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) clearSession(messages.sessionExpired)
      else state.passwordSetupMessage = failureMessage(error)
      return false
    } finally { state.passwordSetupBusy = false }
  }
  function consumeCreateSiteRequest() { state.createSiteRequest = 0 }
  // The comment list's empty state opens site creation directly.
  async function requestCreateSite() {
    state.createSiteRequest += 1
    if (state.view !== 'sites') await switchView('sites')
  }
  async function logout() {
    if (state.logoutBusy) return false
    state.logoutBusy = true; state.logoutMessage = ''
    try { await adminApi.logout(); clearSession(); return true }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) { clearSession(); return true }
      state.logoutMessage = messages.logoutFailed; return false
    } finally { state.logoutBusy = false }
  }

  // ---------- views and the address ----------
  function applyRouteState(route: AdminRoute) {
    state.view = route.view
    // A search belongs to one site; arriving at another site starts without one.
    if (route.site && route.site !== state.selectedSiteId && state.sites.some((site) => site.id === route.site)) {
      state.selectedSiteId = route.site; state.query = ''; state.resultQuery = ''; state.selectedComment = null
    }
    if (route.view === 'comments') { state.status = route.status; state.sort = route.sort; state.page = route.page }
  }
  function loadView(view: MainView): Promise<unknown> {
    if (view === 'comments') return loadComments()
    if (view === 'notifications') return loadNotifications()
    if (view === 'security') return loadCaptcha()
    return Promise.resolve()
  }
  // Shows a view; settings are read again on every visit and test results belong to one visit.
  function enterView(next: MainView): Promise<unknown> {
    state.view = next
    clearSaveErrors()
    if (next === 'notifications') resetTests()
    return next === 'sites' ? loadSites(false) : loadView(next)
  }
  async function switchView(next: MainView) {
    if (next === state.view) return
    const entering = enterView(next)
    commitRoute('push')
    await entering
  }
  // Back and Forward: the address names the state to show.
  async function applyRoute(route: AdminRoute) {
    const before = { site: state.selectedSiteId, status: state.status, page: state.page, sort: state.sort }
    const viewChanged = route.view !== state.view
    applyRouteState(route)
    if (viewChanged) { await enterView(route.view); return }
    if (route.view !== 'comments') return
    const pageChanged = state.page !== before.page
    if (state.selectedSiteId !== before.site || state.status !== before.status || state.sort !== before.sort || pageChanged) {
      if (await loadComments() && pageChanged) state.listScroll += 1
    }
  }
  function attachRouter() {
    routerAttached = true
    return () => { routerAttached = false }
  }

  // ---------- unsaved changes ----------
  function setDirty(owner: MainView, dirty: boolean) {
    if (dirty) state.dirtyView = owner
    else if (state.dirtyView === owner) state.dirtyView = null
  }
  function registerForm(handlers: FormHandlers) {
    formHandlers = handlers
    return () => { if (formHandlers === handlers) formHandlers = null }
  }
  function saveNow() { formHandlers?.save() }
  function requestNavigation(action: () => void | Promise<unknown>, options: NavigationOptions = {}) {
    if (!state.dirtyView) { void action(); return }
    pendingNavigation = action; pendingCancel = options.onCancel ?? null
    state.discardCopy = options.copy ?? ''
    state.discardRequested = true
  }
  function resolveNavigation(discard: boolean) {
    const action = pendingNavigation
    const cancel = pendingCancel
    pendingNavigation = null; pendingCancel = null; state.discardRequested = false
    if (discard && action) {
      formHandlers?.discard()
      void action()
    } else if (!discard && action) cancel?.()
  }

  // ---------- sites ----------
  async function loadSites(loadCommentsAfter = false) {
    if (!state.authenticated || state.sitesLoading) return
    state.sitesLoading = true; state.siteMessage = ''
    try {
      const sites = await adminApi.listSites()
      if (!state.authenticated) return
      state.sites = sites; state.sitesLoaded = true
      const wanted = pendingRouteSite && sites.some((site) => site.id === pendingRouteSite) ? pendingRouteSite : null
      pendingRouteSite = null
      if (wanted) state.selectedSiteId = wanted
      else if (!state.sites.some((site) => site.id === state.selectedSiteId)) state.selectedSiteId = state.sites[0]?.id ?? ''
      if (loadCommentsAfter && state.selectedSiteId) await loadComments()
    } catch (error) { fail(error, 'site') }
    finally { state.sitesLoading = false }
  }
  async function saveSite(input: SiteWrite, creating: boolean) {
    if (!state.authenticated || state.siteSaving) return null
    state.siteSaving = true; state.siteSaveError = ''; state.siteConflict = false
    try {
      const saved = creating ? await adminApi.createSite(input) : await adminApi.updateSite(input)
      const index = state.sites.findIndex((site) => site.id === saved.id)
      if (index >= 0) state.sites[index] = saved
      else state.sites = [...state.sites, saved].sort(byId)
      state.selectedSiteId = saved.id; toast(creating ? messages.siteCreated : messages.siteUpdated)
      commitRoute('replace')
      return saved
    } catch (error) {
      // A site update answers 409 for a newer version; other 409s (a taken ID, a reserved origin) are plain failures.
      const versionConflict = !creating && isConflict(error) && (error as ApiError).message.includes('其他会话')
      const failure = saveFailure(error, versionConflict)
      if (failure) { state.siteSaveError = failure.reason; state.siteConflict = failure.conflict }
      return null
    } finally { state.siteSaving = false }
  }

  // ---------- comments ----------
  // Resolves true once this load's answer is on screen.
  async function loadComments(announce = false): Promise<boolean> {
    if (!state.authenticated || !state.selectedSiteId) return false
    queueController?.abort(); queueController = new AbortController(); const generation = ++queueGeneration
    state.queueBusy = true; state.queueMessage = ''; state.actionMessage = ''
    const query = state.query
    try {
      const result = await adminApi.listComments(state.selectedSiteId, state.status, state.page, state.pageSize, state.sort, query, queueController.signal)
      if (generation !== queueGeneration) return false
      if (!result.data.length && result.page > 1 && result.pageCount > 0 && result.page > result.pageCount) {
        // The last comment of the last page is gone: show the new last page rather than an empty one.
        state.page = result.pageCount
        return await loadComments(announce)
      }
      state.comments = result.data; state.counts = result.counts; state.total = result.total; state.resultQuery = query
      state.page = result.pageCount === 0 ? 1 : result.page; state.pageSize = result.pageSize; state.pageCount = result.pageCount
      state.listShown = true
      state.selectedComment = state.comments.find((item) => item.id === state.selectedComment?.id) ?? null
      if (announce) toast(messages.refreshed)
      return true
    } catch (error) {
      if (generation === queueGeneration && !isAbort(error)) { fail(error, 'queue'); state.listShown = false }
      return false
    } finally { if (generation === queueGeneration) state.queueBusy = false }
  }
  // Switching site starts over: the first page of published comments, without a search.
  async function selectSite(id: string) {
    if (id === state.selectedSiteId) return
    state.selectedSiteId = id; state.page = 1; state.selectedComment = null; state.query = ''; state.resultQuery = ''
    if (state.view === 'comments') state.status = 'published'
    commitRoute('push')
    if (state.view === 'comments') await loadComments()
  }
  // Switching status keeps the search.
  async function selectStatus(next: CommentStatus) {
    if (next === state.status) return
    state.status = next; state.page = 1; state.selectedComment = null
    commitRoute('push')
    await loadComments()
  }
  async function setSort(next: 'oldest' | 'newest') {
    if (next === state.sort) return
    state.sort = next; state.page = 1
    commitRoute('push')
    await loadComments()
  }
  async function toggleSort() { await setSort(state.sort === 'oldest' ? 'newest' : 'oldest') }
  // Searching starts again from page 1 and keeps the current page, dimmed, until the results arrive.
  // Resolves true once the results for this search are on screen. The search is never written to the address.
  async function searchComments(raw: string): Promise<boolean> {
    const next = normalizeCommentSearch(raw)
    if (next === state.query) return false
    state.query = next; state.page = 1; state.selectedComment = null
    commitRoute('replace')
    await loadComments()
    return state.resultQuery === next && !state.queueMessage && !state.queueBusy
  }
  async function selectPage(next: number) {
    if (next < 1 || next > state.pageCount || next === state.page) return
    state.page = next
    commitRoute('push')
    if (await loadComments()) state.listScroll += 1
  }
  function selectComment(id: number) {
    const value = state.comments.find((item) => item.id === id)
    if (value) state.selectedComment = value
  }
  async function mutateCurrent(kind: 'tombstone' | 'permanent', id = state.selectedComment?.id, leave?: (id: number) => Promise<void>) {
    const target = state.selectedComment?.id === id ? state.selectedComment : state.comments.find((item) => item.id === id)
    if (!target || state.actionBusy) return false
    if (kind === 'permanent' && (!target.deleted || target.hasChildren)) {
      state.actionMessage = target.hasChildren ? '仍有回复，不能彻底删除' : messages.invalidRequest
      return false
    }
    const siteId = state.selectedSiteId
    state.actionBusy = true; state.actionMessage = ''
    try {
      if (kind === 'tombstone') await adminApi.tombstone(siteId, target.id)
      else await adminApi.permanentlyDelete(siteId, target.id)
      await leave?.(target.id)
      toast(kind === 'tombstone' ? messages.tombstoned : messages.permanentlyDeleted)
      if (state.selectedComment?.id === target.id) state.selectedComment = null
      // The faded comment keeps its place until the quiet reload swaps in the whole page at once,
      // so the page keeps its height and scroll position when the next page's comment moves up.
      await loadComments(); return true
    } catch (error) {
      fail(error, 'action')
      // The comment is gone or changed (it may have gained replies): read the page again so it shows the truth.
      if (state.authenticated && error instanceof ApiError && (error.status === 404 || error.status === 409)) {
        const message = state.actionMessage
        await loadComments()
        state.actionMessage = message
        if (!state.comments.some((item) => item.id === target.id)) toast(message)
      }
      return false
    } finally { state.actionBusy = false }
  }

  // ---------- notifications ----------
  async function loadNotifications() {
    if (state.notificationLoading) return
    state.notificationLoading = true; state.notificationMessage = ''
    try { state.notificationSettings = await adminApi.getNotifications() }
    catch (error) { fail(error, 'notification') }
    finally { state.notificationLoading = false }
  }
  async function saveEmail(settings: EmailNotificationSettings) {
    state.notificationSaving = true; state.emailSaveError = ''
    try {
      const saved = await adminApi.saveEmail(settings)
      if (state.notificationSettings) state.notificationSettings.email = saved
      return saved
    } catch (error) {
      const failure = saveFailure(error, isConflict(error))
      if (failure) { state.emailSaveError = failure.reason; if (failure.conflict) state.notificationConflict = true }
      return null
    } finally { state.notificationSaving = false }
  }
  async function saveTelegram(settings: TelegramNotificationSettings) {
    state.notificationSaving = true; state.telegramSaveError = ''
    try {
      const saved = await adminApi.saveTelegram(settings)
      if (state.notificationSettings) state.notificationSettings.telegram = saved
      return saved
    } catch (error) {
      const failure = saveFailure(error, isConflict(error))
      if (failure) { state.telegramSaveError = failure.reason; if (failure.conflict) state.notificationConflict = true }
      return null
    } finally { state.notificationSaving = false }
  }
  async function testEmail(settings: EmailNotificationSettings) {
    if (state.emailTestState === 'pending') return
    state.emailTestState = 'pending'; state.emailTestMessage = '正在发送…'
    try { await adminApi.testEmail(settings); state.emailTestState = 'success'; state.emailTestMessage = '测试邮件已发送' }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) return clearSession(messages.sessionExpired)
      state.emailTestState = 'failure'; state.emailTestMessage = testFailureMessage(error, 'email')
    }
  }
  async function testTelegram(settings: TelegramNotificationSettings) {
    if (state.telegramTestState === 'pending') return
    state.telegramTestState = 'pending'; state.telegramTestMessage = '正在发送…'
    try { await adminApi.testTelegram(settings); state.telegramTestState = 'success'; state.telegramTestMessage = '测试消息已发送' }
    catch (error) {
      if (error instanceof ApiError && error.status === 401) return clearSession(messages.sessionExpired)
      state.telegramTestState = 'failure'; state.telegramTestMessage = testFailureMessage(error, 'telegram')
    }
  }

  // ---------- security ----------
  async function loadCaptcha() {
    if (state.captchaLoading) return
    state.captchaLoading = true; state.captchaMessage = ''
    try { state.captchaSettings = await adminApi.getCaptcha() }
    catch (error) { fail(error, 'security') }
    finally { state.captchaLoading = false }
  }
  async function saveCaptcha(settings: CaptchaSettings) {
    if (state.captchaSaving) return null
    state.captchaSaving = true; state.captchaSaveError = ''; state.captchaConflict = false
    try {
      const saved = await adminApi.saveCaptcha(settings)
      state.captchaSettings = saved
      toast(messages.captchaSaved)
      return saved
    } catch (error) {
      const failure = saveFailure(error, isConflict(error))
      if (failure) { state.captchaSaveError = failure.reason; state.captchaConflict = failure.conflict }
      return null
    } finally { state.captchaSaving = false }
  }
  return Object.assign(state, { login, completeInitialSetup, consumeCreateSiteRequest, requestCreateSite, logout, restoreSession, switchView, applyRoute, attachRouter, loadSites, saveSite, loadComments, selectSite, selectStatus, searchComments, setSort, toggleSort, selectPage, selectComment, mutateCurrent, loadNotifications, saveEmail, saveTelegram, testEmail, testTelegram, loadCaptcha, saveCaptcha, setDirty, registerForm, saveNow, requestNavigation, resolveNavigation, notify: toast })
}

export type AdminStore = ReturnType<typeof createAdminStore>
export function useAdminStore(): AdminStore { return getContext<AdminStore>('admin') }
