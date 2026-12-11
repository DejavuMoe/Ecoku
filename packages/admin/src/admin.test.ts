import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { tick as nextTick, type Component } from 'svelte'
import { cleanup, flushPromises, render } from './test/render.svelte'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App.svelte'
import CommentManagementView from './components/CommentManagementView.svelte'
import FirstLoginSetupView from './components/FirstLoginSetupView.svelte'
import ListInput from './components/ListInput.svelte'
import NotificationSettingsView from './components/NotificationSettingsView.svelte'
import SecurityView from './components/SecurityView.svelte'
import SiteManagementView from './components/SiteManagementView.svelte'
import SmojiContent from './components/SmojiContent.svelte'
import { adminApi, ApiError } from './api'
import * as captcha from './captcha'
import { messages, saveFailedText } from './messages'
import { createAdminStore } from './stores/admin.svelte'
import { formatDate, previousDayKey } from './ui'
import { setAdminTimeZone } from './timezone.svelte'
import type { CaptchaSettings, CommentPage, CommentReview, NotificationSettings, SiteSummary } from './types'
import { smojiPlainText, tokenizeAdminSmoji } from './smoji'
import { commentSearchTerms, highlightSegments, normalizeCommentSearch } from './search'
import { installAdminTranslations, setAdminLocale, translateAdminText } from './i18n.svelte'
import { parseRoute, routeHash } from './route'
import { normalizeItems, rowIssue } from './listInput'

let testStore = createAdminStore()
const useAdminStore = () => testStore
function mount<Props extends Record<string, unknown>, Exports extends Record<string, unknown>>(component: Component<Props, Exports>, options: { props?: Props; attachTo?: HTMLElement } = {}) {
  return render(component, { ...options, context: new Map([['admin', testStore]]) })
}

function site(overrides: Partial<SiteSummary> = {}): SiteSummary {
  return {
    id: 'site-a', siteUrl: 'https://blog.example.test', name: "Dejavu's Blog",
    allowedOrigins: ['https://blog.example.test'], defaultSort: 'newest',
    emailRequired: true, websiteRequired: false,
    placeholder: '写下评论（仅支持纯文本）', commentLimit: 1000,
    emptyMessage: '还没有评论\n成为第一个留下评论的人。', revision: 1,
    smojiEnabled: false, smojiManifestUrl: '', smojiImageOrigin: '',
    bloggerNickname: 'Dejavu Moe', bloggerEmail: 'admin@example.test',
    bloggerBadge: '[博主]', bloggerPassphraseSet: true,
    createdAt: '2026-08-13T01:00:00Z', updatedAt: '2026-08-13T01:00:00Z',
    ...overrides,
  }
}

function comment(overrides: Partial<CommentReview> = {}): CommentReview {
  return {
    id: 7, siteId: 'site-a', mark: '/article/test', pageTitle: '文章标题',
    parent: 0, status: 'published', deleted: false, hasChildren: false,
    username: '访客', email: 'private@example.com', url: 'https://author.example/profile',
    content: '<script>alert("xss")</script> 正文',
    createdAt: '2026-08-13T01:02:03Z', updatedAt: '2026-08-13T01:02:03Z',
    ...overrides,
  }
}

function page(data: CommentReview[]): CommentPage {
  return { data, counts: { published: data.filter((item) => !item.deleted).length, deleted: data.filter((item) => item.deleted).length }, total: data.length, page: 1, pageSize: 20, pageCount: data.length ? 1 : 0 }
}

function notifications(): NotificationSettings {
  return {
    email: { enabled: true, host: 'smtp.example.test', port: 465, encryption: 'tls', username: 'mailer', password: '', passwordSet: true, fromAddress: 'notice@example.test', recipients: ['owner@example.test'], revision: 2 },
    telegram: { enabled: true, token: '', tokenSet: true, targets: ['123456789', '-1001234567890'], revision: 2 },
  }
}

function response(status: number, data: unknown): Response {
  return new Response(JSON.stringify({ code: status, message: 'ok', data }), { status, headers: { 'Content-Type': 'application/json' } })
}

beforeEach(() => { testStore = createAdminStore() })
afterEach(() => {
  cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); setAdminTimeZone(undefined); document.body.innerHTML = ''
  // The signed-in views write their state to the address; each test starts without it.
  history.replaceState(null, '', location.pathname + location.search)
  document.documentElement.classList.remove('is-scroll-locked')
})

it('keeps each mounted admin context independent when replacing the Pinia store', () => {
  const first = createAdminStore()
  const second = createAdminStore()
  first.authenticated = true
  first.sites = [site()]
  first.selectedSiteId = 'site-a'
  first.setDirty('sites', true)
  expect(first.selectedSite?.id).toBe('site-a')
  expect(second.authenticated).toBe(false)
  expect(second.selectedSite).toBeNull()
  expect(second.dirtyView).toBeNull()
})

describe('verified admin regressions', () => {
  it.each(['setup', 'email', 'telegram'] as const)('EC-15 clears a revoked session and reloads after %s returns 401', async (operation) => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true
    store.expiresAt = new Date(Date.now() + 3600000).toISOString()
    store.passwordSetupRequired = operation === 'setup'; store.setupUsername = operation === 'setup' ? 'owner' : ''
    store.notificationSettings = notifications()
    store.view = operation === 'setup' ? 'comments' : 'notifications'
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' } })
    const wrapper = mount(App, {})
    await flushPromises()
    try {
      if (operation === 'setup') {
        vi.spyOn(adminApi, 'initialSetup').mockRejectedValue(new ApiError(401, 'revoked'))
        expect(await store.completeInitialSetup('owner', 'new-password-for-owner')).toBe(false)
      } else if (operation === 'email') {
        vi.spyOn(adminApi, 'testEmail').mockRejectedValue(new ApiError(401, 'revoked'))
        await store.testEmail(notifications().email)
      } else {
        vi.spyOn(adminApi, 'testTelegram').mockRejectedValue(new ApiError(401, 'revoked'))
        await store.testTelegram(notifications().telegram)
      }
      await flushPromises()
      expect(store.authenticated).toBe(false)
      expect(store.passwordSetupRequired).toBe(false)
      expect(store.setupUsername).toBe('')
      expect(store.expiresAt).toBe('')
      expect(store.notificationSettings).toBeNull()
      expect(store.loginMessage).toBe(messages.sessionExpired)
      expect(store.passwordSetupBusy || store.notificationBusy).toBe(false)
      expect(reload).toHaveBeenCalledTimes(1)
      expect(history.state).toEqual({ ecokuAdminNotice: 'session-expired' })
      expect(wrapper.find('#setup-title').exists()).toBe(false)
      expect(wrapper.find('#notifications-title').exists()).toBe(false)
    } finally { wrapper.unmount(); history.replaceState(null, '') }
  })

  it('EC-15 retains setup validation and notification delivery errors without ending the session', async () => {
    const store = useAdminStore(); store.authenticated = true; store.passwordSetupRequired = true
    vi.spyOn(adminApi, 'initialSetup').mockRejectedValue(new ApiError(400, 'invalid'))
    expect(await store.completeInitialSetup('owner', 'new-password-for-owner')).toBe(false)
    expect(store.passwordSetupMessage).toBe(messages.invalidRequest)
    expect(store.passwordSetupRequired).toBe(true)
    vi.spyOn(adminApi, 'testEmail').mockRejectedValue(new ApiError(502, 'private detail', 'authentication_failed'))
    vi.spyOn(adminApi, 'testTelegram').mockRejectedValue(new ApiError(502, 'private detail', 'delivery_failed'))
    await store.testEmail(notifications().email)
    await store.testTelegram(notifications().telegram)
    expect(store.emailTestState).toBe('failure')
    expect(store.emailTestMessage).toBe('发送失败：SMTP 认证未通过')
    expect(store.telegramTestState).toBe('failure')
    expect(store.telegramTestMessage).toBe('发送失败：Telegram 消息投递失败')
    expect(store.authenticated).toBe(true)
    expect(store.passwordSetupBusy || store.notificationBusy).toBe(false)
  })

  it.each([false, true])('EC-16 clamps an empty page to 1, including after creating a site: %s', async (createSite) => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    store.page = 2; store.pageCount = 2; store.total = 21; store.comments = [comment()]
    if (createSite) {
      vi.spyOn(adminApi, 'listSites').mockResolvedValue([site()])
      await store.switchView('sites')
      const created = site({ id: 'site-b', name: 'Empty site' })
      vi.spyOn(adminApi, 'createSite').mockResolvedValue(created)
      await store.saveSite(created, true)
      expect(store.selectedSiteId).toBe('site-b')
    }
    const list = vi.spyOn(adminApi, 'listComments').mockImplementation(async (_site, _status, requestedPage) => ({ ...page([]), page: requestedPage }))
    if (createSite) await store.switchView('comments')
    else await store.loadComments()
    const wrapper = mount(CommentManagementView, {})
    expect(store.page).toBe(1)
    expect(store.pageCount).toBe(0)
    expect(wrapper.get('.pager-status').text()).toBe('1/1')
    expect(wrapper.findAll('.pager-button')).toHaveLength(2)
    for (const button of wrapper.findAll('.pager-button')) expect(button.attributes('aria-disabled')).toBe('true')
    expect(list).toHaveBeenCalledTimes(1)
    await store.loadComments(true)
    expect(list.mock.calls.map(call => call[2])).toEqual([2, 1])
    expect(store.page).toBe(1)
    wrapper.unmount()
  })

  it.each(['email', 'telegram'] as const)('EC-17 removes the previous %s save error after a successful retry', async (channel) => {
    const store = useAdminStore(); store.authenticated = true; store.notificationSettings = notifications()
    const saveEmail = vi.spyOn(adminApi, 'saveEmail').mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockImplementation(async settings => ({ ...settings, revision: 3 }))
    const saveTelegram = vi.spyOn(adminApi, 'saveTelegram').mockRejectedValueOnce(new ApiError(503, 'unavailable'))
      .mockImplementation(async settings => ({ ...settings, token: '', revision: 3 }))
    const wrapper = mount(NotificationSettingsView, {})
    const selector = channel === 'email' ? '#email-user' : '#telegram-token'
    await wrapper.get(selector).setValue('changed-draft')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    // The failure names its channel, under the page head and in the save bar.
    const failed = saveFailedText(channel, messages.serverError)
    expect(wrapper.get('.notice-error').text()).toBe(failed)
    expect(wrapper.get('.savebar-status').text()).toBe(failed)
    expect(store.dirtyView).toBe('notifications')
    expect((wrapper.get(selector).element as HTMLInputElement).value).toBe('changed-draft')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(channel === 'email' ? saveEmail : saveTelegram).toHaveBeenCalledTimes(2)
    expect(channel === 'email' ? saveTelegram : saveEmail).not.toHaveBeenCalled()
    expect(store.notificationSettings?.[channel].revision).toBe(3)
    expect(store.dirtyView).toBeNull()
    expect(wrapper.find('.savebar').exists()).toBe(false)
    expect(store.toastMessage).toBe(channel === 'email' ? messages.emailSaved : messages.telegramSaved)
    expect(store.emailSaveError).toBe('')
    expect(store.telegramSaveError).toBe('')
    expect(wrapper.find('.notice-error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('EC-17 preserves an email failure and its draft when Telegram succeeds in the same save', async () => {
    const store = useAdminStore(); store.authenticated = true; store.notificationSettings = notifications()
    const saveEmail = vi.spyOn(adminApi, 'saveEmail').mockRejectedValue(new ApiError(503, 'unavailable'))
    const saveTelegram = vi.spyOn(adminApi, 'saveTelegram').mockImplementation(async settings => ({ ...settings, token: '', revision: 3 }))
    const wrapper = mount(NotificationSettingsView, {})
    await wrapper.get('#email-user').setValue('changed-mailer')
    await wrapper.get('#email-password').setValue('unsaved-secret')
    await wrapper.get('#telegram-token').setValue('dummy-new-token')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(saveEmail).toHaveBeenCalledTimes(1)
    expect(saveTelegram).toHaveBeenCalledTimes(1)
    expect(store.emailSaveError).toBe(messages.serverError)
    expect(store.telegramSaveError).toBe('')
    expect(wrapper.get('.notice-error').text()).toBe(saveFailedText('email', messages.serverError))
    // Only the channel that saved is announced.
    expect(store.toastMessage).toBe(messages.telegramSaved)
    expect(store.notificationSettings?.email.revision).toBe(2)
    expect(store.notificationSettings?.telegram.revision).toBe(3)
    expect((wrapper.get('#email-user').element as HTMLInputElement).value).toBe('changed-mailer')
    expect((wrapper.get('#email-password').element as HTMLInputElement).value).toBe('unsaved-secret')
    expect((wrapper.get('#telegram-token').element as HTMLInputElement).value).toBe('')
    expect(store.dirtyView).toBe('notifications')
    expect(wrapper.find('.savebar').exists()).toBe(true)
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(saveEmail).toHaveBeenCalledTimes(2)
    expect(saveTelegram).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.notice-error').text()).toBe(saveFailedText('email', messages.serverError))
    wrapper.unmount()
  })
})

describe('administrator API contract', () => {
  it('maps only the direct-publish site and comment fields and uses the HttpOnly session without a bearer header', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(200, { data: [{
        id: 'site-a', site_url: 'https://blog.example.test', name: "Dejavu's Blog",
        allowed_origins: ['https://blog.example.test'], default_sort: 'newest',
        email_required: true, website_required: false, placeholder: '写下评论',
        comment_limit: 2048, empty_message: '暂无评论', smoji_enabled: true, smoji_manifest_url: 'https://static.example.test/smoji.json', blogger_nickname: 'Dejavu Moe',
        blogger_email: 'admin@example.test', blogger_badge: '[OP]', blogger_passphrase_set: true, revision: 2,
        created_at: '2026-08-13T00:00:00Z', updated_at: '2026-08-13T00:00:00Z',
        domain: 'MUST_NOT_MAP', default_status: 'MUST_NOT_MAP', management_key_env: 'MUST_NOT_MAP',
      }] }))
      .mockResolvedValueOnce(response(200, { data: [{
        id: 9, site_id: 'site-a', mark: '/post', page_title: '标题', parent: 0,
        status: 'published', deleted: false, has_children: false, username: '访客',
        email: 'private@example.com', content: '正文', created_at: '2026-08-13T00:00:00Z', updated_at: '2026-08-13T00:00:00Z',
      }], counts: { published: 1, deleted: 0 }, total: 1, page: 1, pageSize: 20, pageCount: 1 }))
    vi.stubGlobal('fetch', fetchMock)
    const sites = await adminApi.listSites()
    const comments = await adminApi.listComments('site-a', 'published', 1, 20, 'newest')
    expect(sites[0]).toMatchObject({ name: "Dejavu's Blog", commentLimit: 2048, emptyMessage: '暂无评论', smojiEnabled: true, smojiManifestUrl: 'https://static.example.test/smoji.json', bloggerNickname: 'Dejavu Moe', bloggerEmail: 'admin@example.test', bloggerBadge: '[OP]', bloggerPassphraseSet: true })
    expect(sites[0]).not.toHaveProperty('bloggerPassphrase')
    expect(sites[0]).not.toHaveProperty('blogger_passphrase')
    expect(sites[0]).not.toHaveProperty('domain')
    expect(sites[0]).not.toHaveProperty('defaultStatus')
    expect(comments.data[0]).toMatchObject({ pageTitle: '标题', status: 'published', email: 'private@example.com' })
    const [, init] = fetchMock.mock.calls[0]!
    const headers = new Headers(init?.headers)
    expect(headers.has('Authorization')).toBe(false)
    expect(init?.credentials).toBe('same-origin')
    expect(String(fetchMock.mock.calls[0]?.[0])).not.toContain('private-token')
  })

  it('sends the approved site write fields without derived domain or review mode', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(response(201, { site: {
      id: 'site-a', site_url: 'https://blog.example.test', name: '博客', allowed_origins: ['https://blog.example.test'], default_sort: 'oldest', email_required: false, website_required: true, placeholder: '评论', comment_limit: 500, empty_message: '暂无', revision: 1,
    } }))
    vi.stubGlobal('fetch', fetchMock)
    const { createdAt: _createdAt, updatedAt: _updatedAt, ...write } = site()
    await adminApi.createSite({ ...write, name: '博客', defaultSort: 'oldest', emailRequired: false, websiteRequired: true, placeholder: '评论', commentLimit: 500, emptyMessage: '暂无', bloggerPassphrase: 'correct-horse-battery' })
    const payload = JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body)) as Record<string, unknown>
    expect(payload).toMatchObject({ name: '博客', default_sort: 'oldest', comment_limit: 500, empty_message: '暂无', smoji_enabled: false, smoji_manifest_url: '', blogger_nickname: 'Dejavu Moe', blogger_email: 'admin@example.test', blogger_badge: '[博主]', blogger_passphrase: 'correct-horse-battery' })
    expect(payload).not.toHaveProperty('blogger_passphrase_set')
    expect(payload).not.toHaveProperty('domain')
    expect(payload).not.toHaveProperty('default_status')
    expect(payload).not.toHaveProperty('review_mode')
  })

  it('maps provider-neutral CAPTCHA settings and sends only the generic login token', async () => {
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response(200, {
        provider: 'cap',
        turnstile: { sitekey: 'turnstile-public', secret_set: true },
        cap: { instance_url: 'https://cap.example.test', sitekey: 'cap-public', secret_set: true },
        revision: 4,
      }))
      .mockResolvedValueOnce(response(200, {
        expires_at: '2026-08-18T00:00:00Z', expires_in: 3600,
      }))
    vi.stubGlobal('fetch', fetchMock)
    const settings = await adminApi.getCaptcha()
    expect(settings).toEqual({
      provider: 'cap',
      turnstile: { sitekey: 'turnstile-public', secret: '', secretSet: true },
      cap: { instanceUrl: 'https://cap.example.test', sitekey: 'cap-public', secret: '', secretSet: true },
      revision: 4,
    })
    await adminApi.login('admin', 'password', 'cap-token')
    const loginPayload = JSON.parse(String(fetchMock.mock.calls[1]?.[1]?.body)) as Record<string, unknown>
    expect(loginPayload).toMatchObject({ username: 'admin', password: 'password', captchaToken: 'cap-token' })
    expect(loginPayload).not.toHaveProperty('turnstileToken')
  })
})

describe('administrator Smoji rendering', () => {
  it('uses the configured CDN for bodies and quoted text and rejects unsafe origins', () => {
    const manifestUrl = 'https://blog.example/smoji.json'
    const marker = '![smoji:挠脸](https://cdn.example/face.webp)'
    expect(smojiPlainText(marker, true, manifestUrl, 'https://cdn.example')).toBe('[表情：挠脸]')
    const wrapper = mount(SmojiContent, { props: { content: marker, enabled: true, manifestUrl, imageOrigin: 'https://cdn.example' } })
    expect(wrapper.get('img').attributes('src')).toBe('https://cdn.example/face.webp')
    for (const origin of ['', 'https://cdn.example/path', 'https://user@cdn.example', 'https://cdn.example?', 'https://cdn.example#', 'http://cdn.example', 'https://*.example']) {
      expect(tokenizeAdminSmoji(marker, true, manifestUrl, origin)).toEqual([{ type: 'text', value: marker }])
    }
  })
  it('renders only configured-origin markers as images without HTML injection', () => {
    const manifestUrl = 'https://static.example.test/smoji.json'
    const marker = '正文 ![smoji:挥手](https://static.example.test/wave.webp)'
    expect(tokenizeAdminSmoji(marker, true, manifestUrl)).toHaveLength(2)
    expect(tokenizeAdminSmoji('![smoji:坏](https://tracker.example/bad.webp)', true, manifestUrl)[0]).toMatchObject({ type: 'text' })
    for (const src of ['https://user:pass@static.example.test/a.webp', 'https://static.example.test/a.webp?q=1', 'https://static.example.test/a.webp#frag']) {
      const unsafe = `![smoji:表情](${src})`
      expect(tokenizeAdminSmoji(unsafe, true, manifestUrl)).toEqual([{ type: 'text', value: unsafe }])
    }
    const wrapper = mount(SmojiContent, { props: { content: marker, enabled: true, manifestUrl } })
    expect(wrapper.get('img').attributes('alt')).toBe('[表情：挥手]')
    expect(wrapper.get('img').attributes('src')).toBe('https://static.example.test/wave.webp')
    expect(wrapper.html()).not.toContain('<script')
  })

  it('reads a quoted parent the way its body renders: shown emoji as labels, other markers as written', () => {
    const manifestUrl = 'https://static.example.test/smoji.json'
    const marker = '![smoji:挥手](https://static.example.test/wave.webp)'
    expect(smojiPlainText(`你好 ${marker}`, true, manifestUrl)).toBe('你好 [表情：挥手]')
    expect(smojiPlainText(`你好 ${marker}`, false, manifestUrl)).toBe(`你好 ${marker}`)
    expect(smojiPlainText('![smoji:坏](https://tracker.example/bad.webp)', true, manifestUrl)).toBe('![smoji:坏](https://tracker.example/bad.webp)')
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site({ smojiEnabled: true, smojiManifestUrl: manifestUrl })]; store.selectedSiteId = 'site-a'
    store.comments = [comment({ id: 8, parent: 7, content: '子评论' }), comment({ content: `你好\n${marker}` })]
    const view = mount(CommentManagementView, {})
    expect(view.get('#c-8 .quote-text').text()).toBe('你好 [表情：挥手]')
    expect(view.get('#c-7 .entry-copy img').attributes('alt')).toBe('[表情：挥手]')
    view.unmount()
  })
})

describe('administrator state', () => {
  it('keeps a pending navigation behind the discard confirmation and preserves dirty state when cancelled', () => {
    const store = useAdminStore()
    const next = vi.fn()
    store.setDirty('sites', true)
    store.requestNavigation(next)
    expect(store.discardRequested).toBe(true)
    expect(next).not.toHaveBeenCalled()
    store.resolveNavigation(false)
    expect(store.dirtyView).toBe('sites')
    expect(next).not.toHaveBeenCalled()
    store.requestNavigation(next)
    store.resolveNavigation(true)
    expect(next).toHaveBeenCalledTimes(1)
    store.resolveNavigation(true)
    expect(next).toHaveBeenCalledTimes(1)
  })

  it('deletes the confirmed ID even if the selected comment changes', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.selectedSiteId = 'site-a'
    store.comments = [comment(), comment({ id: 8 })]; store.selectedComment = comment({ id: 8 })
    const tombstone = vi.spyOn(adminApi, 'tombstone').mockResolvedValue({ comment: comment({ deleted: true, status: 'deleted' }), unchanged: false })
    vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([]))
    await store.mutateCurrent('tombstone', 7)
    expect(tombstone).toHaveBeenCalledWith('site-a', 7)
    store.comments = [comment({ deleted: true, status: 'deleted', hasChildren: false })]
    store.selectedComment = comment({ deleted: true, status: 'deleted', hasChildren: true })
    const permanent = vi.spyOn(adminApi, 'permanentlyDelete')
    expect(await store.mutateCurrent('permanent', 7)).toBe(false)
    expect(permanent).not.toHaveBeenCalled()
    expect(store.actionMessage).toBe('仍有回复，不能彻底删除')
  })
  it('suppresses duplicate destructive actions and reloads after the first succeeds', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.selectedComment = comment(); store.comments = [comment()]
    let release: (() => void) | undefined
    const tombstone = vi.spyOn(adminApi, 'tombstone').mockImplementation(() => new Promise((resolve) => { release = () => resolve({ comment: comment({ status: 'deleted', deleted: true }), unchanged: false }) }))
    vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([]))
    const first = store.mutateCurrent('tombstone')
    const second = await store.mutateCurrent('tombstone')
    expect(second).toBe(false)
    expect(tombstone).toHaveBeenCalledTimes(1)
    release?.(); expect(await first).toBe(true)
    expect(store.toastMessage).toBe(messages.tombstoned)
  })

  it('shows the new last page after deleting the only comment on the last page', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.selectedSiteId = 'site-a'; store.page = 2; store.pageCount = 2; store.total = 21
    store.comments = [comment({ id: 30 })]; store.counts = { published: 21, deleted: 0 }
    vi.spyOn(adminApi, 'tombstone').mockResolvedValue({ comment: comment({ id: 30, deleted: true, status: 'deleted' }), unchanged: false })
    const firstPage = Array.from({ length: 20 }, (_, index) => comment({ id: index + 1 }))
    const list = vi.spyOn(adminApi, 'listComments')
      .mockResolvedValueOnce({ data: [], counts: { published: 20, deleted: 1 }, total: 20, page: 2, pageSize: 20, pageCount: 1 })
      .mockResolvedValueOnce({ data: firstPage, counts: { published: 20, deleted: 1 }, total: 20, page: 1, pageSize: 20, pageCount: 1 })
    expect(await store.mutateCurrent('tombstone', 30)).toBe(true)
    expect(list.mock.calls.map((call) => call[2])).toEqual([2, 1])
    expect(store.page).toBe(1)
    expect(store.comments).toHaveLength(20)
    expect(store.queueBusy).toBe(false)
  })

  it('maps SMTP failure categories to actionable inline feedback', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true
    vi.spyOn(adminApi, 'testEmail').mockRejectedValue(new ApiError(502, 'private upstream detail', 'authentication_failed'))
    await store.testEmail(notifications().email)
    expect(store.emailTestMessage).toBe('发送失败：SMTP 认证未通过')
    expect(store.emailTestMessage).not.toContain('private upstream detail')
  })
})

describe('approved production surface', () => {
  it('shows every comment and its parent context without opening a detail pane, and cancels inline deletion', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    store.comments = [comment({ id: 8, parent: 7, content: '子评论' }), comment()]
    vi.spyOn(adminApi, 'getComment').mockResolvedValue(comment({ id: 8, parent: 7, content: '子评论' }))
    const remove = vi.spyOn(adminApi, 'tombstone')
    const wrapper = mount(CommentManagementView, {})
    expect(wrapper.findAll('.entry')).toHaveLength(2)
    expect(wrapper.get('#c-8 .entry-copy').text()).toBe('子评论')
    expect(wrapper.get('#c-7 .entry-copy').text()).toContain('<script>')
    expect(wrapper.get('#c-8 .entry-quote').attributes('href')).toBe('#c-7')
    await wrapper.get('#c-8 .is-danger').trigger('click')
    expect(wrapper.get('#c-8 [role="alertdialog"]').text()).toContain('回复保留不变')
    expect(wrapper.get('#c-8 .is-danger').attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('#c-8 .is-danger').attributes('aria-controls')).toBe('confirm-8')
    expect(wrapper.get('#c-8 .entry-confirm').attributes('id')).toBe('confirm-8')
    await wrapper.get('#c-8 .entry-confirm .button-quiet').trigger('click')
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(wrapper.get('#c-8 .is-danger').attributes('aria-expanded')).toBe('false')
    // Escape on either button backs out the same way.
    await wrapper.get('#c-8 .is-danger').trigger('click')
    await wrapper.get('#c-8 .entry-confirm .button-danger').trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('[role="alertdialog"]').exists()).toBe(false)
    expect(remove).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('lets a deleted comment leave in place and syncs the page without the loading skeleton', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    store.comments = [comment({ id: 9 }), comment({ id: 8 }), comment()]
    store.counts = { published: 3, deleted: 0 }; store.total = 3; store.pageCount = 1; store.listShown = true
    let release: ((value: CommentPage) => void) | undefined
    vi.spyOn(adminApi, 'tombstone').mockResolvedValue({ comment: comment({ id: 8, deleted: true, status: 'deleted' }), unchanged: false })
    const list = vi.spyOn(adminApi, 'listComments').mockImplementation(() => new Promise((resolve) => { release = resolve }))
    vi.spyOn(adminApi, 'getComment').mockImplementation(async (_siteId, id) => comment({ id }))
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    await wrapper.get('#c-8 .is-danger').trigger('click')
    await wrapper.get('#c-8 .entry-confirm .button-danger').trigger('click')
    await vi.waitFor(() => expect(wrapper.get('#c-8').classes()).toContain('is-leaving'))
    await vi.waitFor(() => expect(list).toHaveBeenCalledTimes(1))
    await nextTick()
    // While the page syncs with the server, the faded comment keeps its place and nothing else moves.
    expect(wrapper.findAll('.entry').map((entry) => entry.attributes('id'))).toEqual(['c-9', 'c-8', 'c-7'])
    expect(wrapper.find('.skeleton-entry').exists()).toBe(false)
    expect(wrapper.get('.icon-button').classes()).not.toContain('is-spinning')
    expect(store.toastMessage).toBe(messages.tombstoned)
    release?.({ ...page([comment({ id: 9 }), comment()]), counts: { published: 2, deleted: 1 } })
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('c-7'))
    expect(wrapper.findAll('.entry').map((entry) => entry.attributes('id'))).toEqual(['c-9', 'c-7'])
    expect(wrapper.get('#comments-title .num').text()).toBe('2')
    expect(store.actionBusy).toBe(false)
    wrapper.unmount()
  })

  it('flashes the parent after jumping to it from a quoted reply', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const store = useAdminStore()
      store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
      store.comments = [comment({ id: 8, parent: 7, content: '子评论' }), comment()]
      vi.spyOn(adminApi, 'getComment').mockImplementation(async (_siteId, id) => comment({ id }))
      const wrapper = mount(CommentManagementView, { attachTo: document.body })
      await wrapper.get('#c-8 .entry-quote').trigger('click')
      await flushPromises()
      expect(wrapper.get('#c-7').classes()).toContain('is-flash')
      expect(document.activeElement?.id).toBe('c-7')
      vi.advanceTimersByTime(1500)
      await nextTick()
      expect(wrapper.get('#c-7').classes()).not.toContain('is-flash')
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })

  it('shows the save bar only after editing and restores the persisted site on discard', async () => {
    const store = useAdminStore(); store.sites = [site()]; store.selectedSiteId = 'site-a'
    const wrapper = mount(SiteManagementView, {})
    expect(wrapper.find('.savebar').exists()).toBe(false)
    await wrapper.get('#site-name').setValue('新名称')
    expect(wrapper.find('.savebar').exists()).toBe(true)
    expect(store.dirtyView).toBe('sites')
    await wrapper.get('.savebar .button-quiet').trigger('click')
    expect((wrapper.get('#site-name').element as HTMLInputElement).value).toBe("Dejavu's Blog")
    expect(wrapper.find('.savebar').exists()).toBe(false)
    expect(store.dirtyView).toBeNull()
    wrapper.unmount()
  })

  it('validates, normalizes and clears the approved image-origin field without losing drafts', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const save = vi.spyOn(adminApi, 'updateSite').mockImplementation(async input => site({ ...input }))
    const wrapper = mount(SiteManagementView, { attachTo: document.body })
    await wrapper.get('#smoji-image-origin').setValue('https://cdn.example/path')
    await wrapper.get('.save-button').trigger('click')
    expect(save).not.toHaveBeenCalled()
    expect(wrapper.get('#smoji-image-origin').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement?.id).toBe('smoji-image-origin')
    await wrapper.get('#smoji-image-origin').setValue(' https://CDN.example:443/ ')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ smojiImageOrigin: 'https://cdn.example' }))
    await wrapper.get('#smoji-image-origin').setValue('')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ smojiImageOrigin: '' }))
    wrapper.unmount()
  })

  it('stops at an allowed origin that needs fixing and saves the normalized, merged list', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const save = vi.spyOn(adminApi, 'updateSite').mockImplementation(async input => site({ ...input }))
    const wrapper = mount(SiteManagementView, { attachTo: document.body })
    await wrapper.get('#site-origins .list-add').trigger('click')
    await flushPromises()
    expect(wrapper.find('.savebar').exists()).toBe(false)
    await wrapper.get('#site-origins-1').setValue('notes.example.test/post')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
    expect(document.activeElement?.id).toBe('site-origins-1')
    expect(wrapper.get('.savebar').text()).toContain('有 1 处需要修改')
    expect(wrapper.find('#site-form .field-error').exists()).toBe(false)
    await wrapper.get('#site-origins-1-note .row-fix').trigger('click')
    await wrapper.get('#site-origins .list-add').trigger('click')
    await flushPromises()
    await wrapper.get('#site-origins-2').setValue(' https://BLOG.example.test:443/ ')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ allowedOrigins: ['https://blog.example.test', 'https://notes.example.test'] }))
    wrapper.unmount()
  })

  it('preserves the edited site and write-only passphrase when saving fails', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    vi.spyOn(adminApi, 'updateSite').mockRejectedValue(new ApiError(409, 'conflict'))
    const wrapper = mount(SiteManagementView, {})
    await wrapper.get('#site-name').setValue('尚未保存的名称')
    await wrapper.get('#blogger-passphrase').setValue('new-private-passphrase')
    await wrapper.get('.save-button').trigger('click')
    await vi.waitFor(() => expect(store.siteBusy).toBe(false))
    await nextTick()
    // A 409 that is not a newer version (no 「其他会话」 in the answer) is a plain failure, named in the save bar.
    expect(store.siteSaveError).toBe(messages.conflict)
    expect(store.siteConflict).toBe(false)
    expect(wrapper.get('.savebar-status').text()).toBe(saveFailedText('site', messages.conflict))
    expect(wrapper.get('.notice-error').text()).toBe(saveFailedText('site', messages.conflict))
    expect((wrapper.get('#site-name').element as HTMLInputElement).value).toBe('尚未保存的名称')
    expect((wrapper.get('#blogger-passphrase').element as HTMLInputElement).value).toBe('new-private-passphrase')
    expect(wrapper.find('.savebar').exists()).toBe(true)
    expect(store.dirtyView).toBe('sites')
    wrapper.unmount()
  })

  it('shows no instance settings form until it is read and offers 重新读取 after a failed read', async () => {
    const store = useAdminStore()
    store.notificationMessage = messages.serverError; store.captchaMessage = messages.serverError
    const notificationsRetry = vi.spyOn(store, 'loadNotifications').mockResolvedValue()
    const captchaRetry = vi.spyOn(store, 'loadCaptcha').mockResolvedValue()
    const notificationView = mount(NotificationSettingsView, {})
    const securityView = mount(SecurityView, {})
    for (const [view, forms] of [[notificationView, ['#email-form', '#telegram-form']], [securityView, ['#captcha-form']]] as const) {
      for (const form of forms) expect(view.find(form).exists()).toBe(false)
      expect(view.get('.service-error h3').text()).toBe('设置没有读取出来')
      expect(view.get('.service-error p').text()).toBe(messages.serverError)
      expect(view.get('.service-error button').text()).toBe('重新读取')
      expect(view.find('.savebar').exists()).toBe(false)
    }
    await notificationView.get('.service-error button').trigger('click')
    await securityView.get('.service-error button').trigger('click')
    expect(notificationsRetry).toHaveBeenCalledTimes(1)
    expect(captchaRetry).toHaveBeenCalledTimes(1)
    notificationView.unmount(); securityView.unmount()
  })

  it('reads instance settings before showing them, with a quiet line only when reading is slow', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const store = useAdminStore(); store.authenticated = true
      let finish: ((value: NotificationSettings) => void) | undefined
      vi.spyOn(adminApi, 'getNotifications').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
      const loading = store.loadNotifications()
      const view = mount(NotificationSettingsView, {})
      await nextTick()
      // No default values are ever shown, and a quick answer shows nothing at all.
      expect(view.find('#email-form').exists()).toBe(false)
      expect(view.find('.settings-wait').exists()).toBe(false)
      vi.advanceTimersByTime(300)
      await nextTick()
      expect(view.get('.settings-wait').text()).toBe('正在读取设置…')
      expect(view.get('.settings-wait').attributes('role')).toBe('status')
      finish?.(notifications())
      await loading
      await nextTick()
      expect(view.find('.settings-wait').exists()).toBe(false)
      expect((view.get('#email-server').element as HTMLInputElement).value).toBe('smtp.example.test')
      view.unmount()
    } finally { vi.useRealTimers() }
  })

  it('keeps 重新读取 in place and busy while a failed read is retried, then shows the form', async () => {
    const store = useAdminStore(); store.authenticated = true
    vi.spyOn(adminApi, 'getCaptcha').mockRejectedValueOnce(new ApiError(503, 'unavailable'))
    await store.loadCaptcha()
    let finish: ((value: CaptchaSettings) => void) | undefined
    vi.spyOn(adminApi, 'getCaptcha').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const view = mount(SecurityView, { attachTo: document.body })
    const retry = view.get('.service-error button')
    ;(retry.element as HTMLElement).focus()
    await retry.trigger('click')
    await nextTick()
    expect(view.get('.service-error button').element).toBe(retry.element)
    expect(retry.attributes('aria-disabled')).toBe('true')
    expect(retry.text()).toBe('正在读取…')
    expect(document.activeElement).toBe(retry.element)
    await retry.trigger('click')
    // The failed read and one retry; the second press on the busy button is ignored.
    expect(adminApi.getCaptcha).toHaveBeenCalledTimes(2)
    finish?.({ provider: 'off', turnstile: { sitekey: '', secret: '', secretSet: false }, cap: { instanceUrl: '', sitekey: '', secret: '', secretSet: false }, revision: 1 })
    await flushPromises()
    expect(view.find('#captcha-form').exists()).toBe(true)
    await vi.waitFor(() => expect(document.activeElement?.id).toBe('security-title'))
    view.unmount()
  })

  it('saves a valid notification channel while retaining the other channel draft and secret', async () => {
    const store = useAdminStore(); store.authenticated = true; store.notificationSettings = notifications()
    const saveEmail = vi.spyOn(store, 'saveEmail').mockResolvedValue({ ...notifications().email, username: 'changed', revision: 3 })
    const saveTelegram = vi.spyOn(store, 'saveTelegram')
    const wrapper = mount(NotificationSettingsView, {})
    expect(wrapper.find('.savebar').exists()).toBe(false)
    await wrapper.get('#email-user').setValue('changed')
    await wrapper.get('#telegram-token').setValue('new-private-token')
    await wrapper.get('#telegram-targets-0').setValue('@invalid')
    await wrapper.get('#telegram-targets-0').trigger('blur')
    await wrapper.get('.save-button').trigger('click')
    await vi.waitFor(() => expect(saveEmail).toHaveBeenCalledTimes(1))
    expect(saveTelegram).not.toHaveBeenCalled()
    expect((wrapper.get('#telegram-token').element as HTMLInputElement).value).toBe('new-private-token')
    expect(wrapper.text()).toContain('不支持 @用户名，请填写数字 ID')
    expect(store.dirtyView).toBe('notifications')
    wrapper.unmount()
  })

  it('treats a blank item as no change, a typed one as a change, and restores the saved items on discard', async () => {
    const store = useAdminStore(); store.notificationSettings = notifications()
    const wrapper = mount(NotificationSettingsView, { attachTo: document.body })
    await wrapper.get('#email-recipients .list-add').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('#email-recipients .list-row')).toHaveLength(2)
    expect(document.activeElement?.id).toBe('email-recipients-1')
    expect(wrapper.find('.savebar').exists()).toBe(false)
    await wrapper.get('#email-recipients-1').setValue('draft@example.test')
    expect(store.dirtyView).toBe('notifications')
    expect(wrapper.find('.savebar').exists()).toBe(true)
    await wrapper.get('.savebar .button-quiet').trigger('click')
    await flushPromises()
    expect(wrapper.findAll('#email-recipients .list-row input').map((input) => (input.element as HTMLInputElement).value)).toEqual(['owner@example.test'])
    expect(store.dirtyView).toBeNull()
    wrapper.unmount()
  })

  it('marks an empty recipient list invalid on its first item without sending the settings', async () => {
    const store = useAdminStore(); store.authenticated = true; store.notificationSettings = notifications()
    const save = vi.spyOn(store, 'saveEmail')
    const wrapper = mount(NotificationSettingsView, { attachTo: document.body })
    await wrapper.get('#email-recipients .row-remove').trigger('click')
    expect(wrapper.findAll('#email-recipients .list-row')).toHaveLength(1)
    expect(wrapper.get('#email-recipients .row-remove').classes()).toContain('is-idle')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(save).not.toHaveBeenCalled()
    expect(wrapper.get('#email-recipients-0').attributes('aria-invalid')).toBe('true')
    expect(document.activeElement?.id).toBe('email-recipients-0')
    const error = wrapper.get('#email-form .field-error')
    expect(error.text()).toBe('至少填写一个收件人')
    expect(error.element.previousElementSibling?.classList.contains('help')).toBe(true)
    await wrapper.get('#email-recipients-0').setValue('owner@example.test')
    expect(wrapper.find('#email-form .field-error').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows an item problem under that item and links it to the input', async () => {
    const store = useAdminStore(); store.notificationSettings = notifications()
    const wrapper = mount(NotificationSettingsView, {})
    expect(wrapper.find('.row-note').exists()).toBe(false)
    await wrapper.get('#telegram-targets-1').setValue('@channel')
    await wrapper.get('#telegram-targets-1').trigger('blur')
    await nextTick()
    const note = wrapper.get('#telegram-targets-1-note')
    expect(note.text()).toBe('不支持 @用户名，请填写数字 ID')
    expect(note.element.closest('.list-row')?.querySelector('input')?.id).toBe('telegram-targets-1')
    expect(wrapper.get('#telegram-targets-1').attributes('aria-describedby')).toBe('telegram-targets-1-note')
    expect(wrapper.get('#telegram-targets-1').attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('#telegram-form .field-error').exists()).toBe(false)
    wrapper.unmount()
  })
  it('formats administrator timestamps as UTC+8 with a four-digit year and 24-hour time', () => {
    expect(formatDate('2026-08-13T01:02:03Z')).toBe('2026/08/13 09:02')
    expect(formatDate('not-a-date')).toBe('时间未知')
  })

  it('formats administrator timestamps in the instance time zone from the login configuration', async () => {
    const timestamp = '2026-11-11T20:30:00Z'
    vi.stubGlobal('fetch', vi.fn(async () => response(200, { captcha: { provider: 'off' }, locale: 'zh-CN', timeZone: 'UTC' })))
    const config = await adminApi.getLoginConfig()
    expect(config.timeZone).toBe('UTC')
    setAdminTimeZone(config.timeZone)
    expect(formatDate(timestamp)).toBe('2026/11/11 20:30')
    setAdminTimeZone('America/New_York')
    expect(formatDate('2026-03-08T06:59:00Z')).toBe('2026/03/08 01:59')
    expect(formatDate('2026-03-08T07:00:00Z')).toBe('2026/03/08 03:00')
    expect(previousDayKey('2026/03/08')).toBe('2026/03/07')
    expect(previousDayKey('2026/03/01')).toBe('2026/02/28')
    expect(previousDayKey('2026/01/01')).toBe('2025/12/31')
    setAdminTimeZone('Not/AZone')
    expect(formatDate(timestamp)).toBe('2026/11/12 04:30')
    vi.stubGlobal('fetch', vi.fn(async () => response(200, { captcha: { provider: 'off' }, locale: 'zh-CN' })))
    expect((await adminApi.getLoginConfig()).timeZone).toBe('Asia/Shanghai')
  })

  it('groups comments by the calendar day of the instance time zone', () => {
    setAdminTimeZone('UTC')
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    // In UTC+8 these two would fall on different days.
    store.comments = [comment({ id: 9, createdAt: '2026-08-12T20:30:00Z' }), comment({ id: 8, createdAt: '2026-08-12T15:00:00Z' })]
    const wrapper = mount(CommentManagementView, {})
    const days = wrapper.findAll('.day-label')
    expect(days).toHaveLength(1)
    expect(days[0]!.get('.day-name').text()).toBe('2026 年 8 月 12 日')
    expect(wrapper.get('#c-9 .entry-time').text()).toBe('20:30')
    wrapper.unmount()
  })

  it('renders published/deleted management only, escapes comments, and links to the original page', () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment(), comment({ id: 8, createdAt: 'not-a-date' })]; store.selectedComment = comment(); store.counts = { published: 2, deleted: 0 }; store.total = 2; store.pageCount = 1
    const wrapper = mount(CommentManagementView, {})
    expect(wrapper.text()).toContain('评论管理')
    expect(wrapper.text()).toContain('已发布 2')
    expect(wrapper.text()).toContain('已删除 0')
    expect(wrapper.text()).not.toContain('待审核')
    expect(wrapper.text()).not.toContain('批准')
    expect(wrapper.find('script').exists()).toBe(false)
    expect(wrapper.find('.entry-copy').text()).toContain('<script>alert("xss")</script>')
    expect(wrapper.find<HTMLAnchorElement>('a[href="https://blog.example.test/article/test#ecoku-comment-7"]').exists()).toBe(true)
    expect(wrapper.find('.entry-actions .is-danger').text()).toBe('墓碑删除')
    expect(wrapper.find('.tabs').exists()).toBe(true)
    expect(wrapper.find('.entry').exists()).toBe(true)
    expect(wrapper.find('.pager').exists()).toBe(true)
    expect(wrapper.get('.entry-who').text()).toContain('private@example.com')
    expect(wrapper.get('.entry-page').text()).toContain('文章标题')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.find('.entry-time').text()).toBe('09:02')
    expect(wrapper.find('.entry-time').attributes('title')).toBe('2026/08/13 09:02')
    expect(wrapper.get('#c-8 .entry-time').text()).toBe('时间未知')
    // Days are written out in full, year included and without a weekday; only today and yesterday get a second line.
    const days = wrapper.findAll('.day-label')
    expect(days[0]!.get('.day-name').text()).toBe('2026 年 8 月 13 日')
    expect(days[0]!.find('.day-date').exists()).toBe(false)
    expect(days[1]!.get('.day-name').text()).toBe('时间未知')
    expect(wrapper.get('.tab-sep').text()).toBe('')
  })

  it('names today and yesterday above their full date', () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const now = new Date().toISOString()
    store.comments = [comment({ id: 9, createdAt: now }), comment({ id: 8, createdAt: new Date(Date.now() - 86400000).toISOString() })]
    const wrapper = mount(CommentManagementView, {})
    const [today, yesterday] = wrapper.findAll('.day-label')
    expect(today!.get('.day-name').text()).toBe('今天')
    const [year, month, day] = formatDate(now).slice(0, 10).split('/')
    expect(today!.get('.day-date').text()).toBe(`${Number(year)} 年 ${Number(month)} 月 ${Number(day)} 日`)
    expect(yesterday!.get('.day-name').text()).toBe('昨天')
    expect(yesterday!.get('.day-date').text()).toMatch(/^\d{4} 年 \d{1,2} 月 \d{1,2} 日$/)
    wrapper.unmount()
  })

  it('renders the approved off/Turnstile/Cap selector without operational copy or plaintext secrets', () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true
    store.captchaSettings = {
      provider: 'cap',
      turnstile: { sitekey: '0x4AAAAAAA00000000000000', secret: '', secretSet: true },
      cap: { instanceUrl: 'https://cap.example.test', sitekey: 'cap-public', secret: '', secretSet: true },
      revision: 2,
    }
    const wrapper = mount(SecurityView, {})
    expect(wrapper.text()).toContain('安全')
    expect(wrapper.findAll('input[type="radio"]')).toHaveLength(3)
    expect(wrapper.text()).toContain('关闭')
    expect(wrapper.text()).toContain('Cloudflare Turnstile')
    expect(wrapper.text()).toContain('Cap')
    expect(wrapper.text()).toContain('实例地址')
    expect(wrapper.text()).toContain('Site key')
    expect(wrapper.text()).toContain('Secret key')
    expect(wrapper.text()).toContain('访客评论和管理员登录')
    expect((wrapper.get('input[value="cap"]').element as HTMLInputElement).checked).toBe(true)
    expect((wrapper.get('#cap-instance-url').element as HTMLInputElement).value).toBe('https://cap.example.test')
    expect((wrapper.get('#cap-sitekey').element as HTMLInputElement).value).toBe('cap-public')
    expect(wrapper.get('#cap-secret').attributes('placeholder')).toBe('已设置，输入新值以更换')
    expect((wrapper.get('#cap-secret').element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).not.toContain('公开标识')
    expect(wrapper.text()).not.toContain('Cloudflare 控制台')
    expect(wrapper.text()).not.toContain('Siteverify')
    expect(wrapper.text()).not.toContain('Pre-clearance')
    expect(wrapper.text()).not.toContain('captcha disable')
    expect(wrapper.text()).not.toContain('服务器恢复说明')
    expect(wrapper.find('h2').text()).toBe('人机验证')
  })

  it('submits newly entered Cap credentials without clearing the write-only secret', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true
    store.captchaSettings = {
      provider: 'cap',
      turnstile: { sitekey: '', secret: '', secretSet: false },
      cap: { instanceUrl: '', sitekey: '', secret: '', secretSet: false },
      revision: 1,
    }
    const save = vi.spyOn(store, 'saveCaptcha').mockResolvedValue({
      provider: 'cap',
      turnstile: { sitekey: '', secret: '', secretSet: false },
      cap: { instanceUrl: 'https://cap.example.test', sitekey: 'cap-public', secret: '', secretSet: true },
      revision: 2,
    })
    const wrapper = mount(SecurityView, {})
    await wrapper.get('#cap-instance-url').setValue('https://cap.example.test/')
    await wrapper.get('#cap-sitekey').setValue('cap-public')
    await wrapper.get('#cap-secret').setValue('cap-private')
    await wrapper.get('.save-button').trigger('click')
    await vi.waitFor(() => {
      expect(save).toHaveBeenCalledWith(expect.objectContaining({
        provider: 'cap',
        cap: expect.objectContaining({ instanceUrl: 'https://cap.example.test', sitekey: 'cap-public', secret: 'cap-private' }),
      }))
    })
  })

  it('shows only approved site fields and explains how to add origins one per item', () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const wrapper = mount(SiteManagementView, {})
    expect(wrapper.text()).toContain('站点名称')
    expect(wrapper.text()).toContain('评论排序')
    expect(wrapper.text()).toContain('评论长度上限')
    expect(wrapper.text()).toContain('中文、日文、韩文与其他 Unicode 字符均按一个字符计数')
    expect(wrapper.text()).toContain('只含协议、域名和端口')
    expect(wrapper.text()).toContain('按 Enter 添加下一项，可一次粘贴多行')
    expect(wrapper.findAll('#site-origins .list-row input').map((input) => (input.element as HTMLInputElement).value)).toEqual(['https://blog.example.test'])
    expect(wrapper.get('#site-origins .list-count').text()).toBe('1/32')
    expect(wrapper.text()).toContain('博主身份')
    expect(wrapper.text()).toContain('仅用于通知去重与历史评论回填，不会公开')
    expect(wrapper.text()).toContain('博主口令')
    expect(wrapper.get('#blogger-passphrase').attributes('type')).toBe('password')
    expect((wrapper.get('#blogger-passphrase').element as HTMLInputElement).value).toBe('')
    expect(wrapper.text()).toContain('评论区标志')
    expect(wrapper.text()).toContain('留空则不显示')
    expect(wrapper.text()).toContain('表情包')
    expect(wrapper.get('#smoji-enabled').attributes('type')).toBe('radio')
    expect(wrapper.get('#smoji-manifest-url').attributes('type')).toBe('url')
    expect(wrapper.get('#smoji-image-origin').attributes('type')).toBe('url')
    expect(wrapper.text()).toContain('可能向该服务器暴露访客 IP')
    expect(wrapper.text()).not.toContain('通知判定预览')
    expect(wrapper.text()).not.toContain('站点域名')
    expect(wrapper.text()).not.toContain('审核方式')
  })

  it.each([
    ['en', 'Press Enter to add the next one, or paste several lines at once.', 'up to 100 characters; it cannot be changed later.'],
    ['zh-Hant', '按 Enter 新增下一項，可一次貼上多行。', '最多 100 個字元；建立後不能修改。'],
  ] as const)('translates site creation hints without template formatting changing the source text: %s', async (locale, originHint, idHint) => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const wrapper = mount(SiteManagementView, {})
    await wrapper.get('#new-site-button').trigger('click')
    setAdminLocale(locale)
    const stop = installAdminTranslations(wrapper.element)
    try {
      expect(wrapper.text()).toContain(originHint)
      expect(wrapper.get('#site-id-help').text()).toContain(idHint)
    } finally { stop(); setAdminLocale('zh-CN') }
  })

  it('switches sites from the comment list and shows a static label when only one site exists', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site(), site({ id: 'site-b', name: '', siteUrl: 'https://notes.example.test' })]; store.selectedSiteId = 'site-a'
    const select = vi.spyOn(store, 'selectSite').mockResolvedValue()
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    const trigger = wrapper.get('.site-trigger')
    expect(trigger.text()).toContain("Dejavu's Blog")
    await trigger.trigger('click')
    const options = wrapper.findAll('.site-option')
    expect(options.map((option) => option.find('strong').text())).toEqual(["Dejavu's Blog", 'notes.example.test'])
    await options[1]!.trigger('click')
    expect(select).toHaveBeenCalledWith('site-b')
    store.sites = [site()]
    await nextTick()
    expect(wrapper.find('.site-trigger').exists()).toBe(false)
    expect(wrapper.get('.site-static').text()).toContain("Dejavu's Blog")
    wrapper.unmount()
  })

  it('explains why a tombstone with replies cannot be permanently deleted and names the confirm action', async () => {
    const store = useAdminStore()
    const tombstone = comment({ status: 'deleted', deleted: true, hasChildren: true, username: '', content: '' })
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.status = 'deleted'; store.comments = [tombstone]; store.selectedComment = tombstone
    const wrapper = mount(CommentManagementView, {})
    expect(wrapper.find('.entry-actions .is-danger').exists()).toBe(false)
    expect(wrapper.text()).toContain('仍有回复，不能彻底删除')
    store.selectedComment = { ...tombstone, hasChildren: false }; store.comments = [store.selectedComment]
    await nextTick()
    expect(wrapper.get('.entry-actions .is-danger').text()).toBe('彻底删除')
  })

  it('collapses a disabled channel and asks to save only after turning a saved channel off', async () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true; store.notificationSettings = notifications()
    const wrapper = mount(NotificationSettingsView, {})
    expect(wrapper.text()).toContain('发送测试邮件')
    expect(wrapper.find('input[type="checkbox"][disabled][checked]').exists()).toBe(false)
    await wrapper.get('input[name="email-enabled"][value="false"]').setValue(true)
    expect(wrapper.text()).not.toContain('发送测试邮件')
    expect(wrapper.text()).toContain('未开启，不会发送任何邮件，包括访客回复通知。')
    expect(wrapper.text()).toContain('关闭后需保存才会生效')
    const save = wrapper.findAll('.save-button')[0]!
    expect(save.attributes('disabled')).toBeUndefined()
    expect(wrapper.findAll('input[name="email-encryption"]').map((input) => input.attributes('value'))).toEqual(['tls', 'starttls'])
  })

  it('renders redacted secret placeholders and one input per destination without public template previews', () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true; store.notificationSettings = notifications()
    const wrapper = mount(NotificationSettingsView, {})
    expect(wrapper.find<HTMLInputElement>('#email-password').element.placeholder).toBe('已设置，输入新值以更换')
    expect(wrapper.find<HTMLInputElement>('#telegram-token').element.placeholder).toBe('已设置，输入新值以更换')
    expect(wrapper.text()).toContain('每项一个邮箱。按 Enter 添加下一项')
    expect(wrapper.text()).toContain('用户、群组或频道的数字 ID')
    expect(wrapper.findAll('#telegram-targets .list-row input').map((input) => (input.element as HTMLInputElement).value)).toEqual(['123456789', '-1001234567890'])
    expect(wrapper.get('#email-server').element.closest('.host-pair')?.querySelector('#email-port')).not.toBeNull()
    expect(wrapper.find('.template-panel').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('/admin/templates/')
    expect(wrapper.html()).not.toContain('不加密')
    expect(wrapper.find('#email-encryption').html()).not.toContain('value="none"')
  })

  it('edits one item per input: Enter starts the next item and Backspace removes an empty one', async () => {
    const onupdate = vi.fn()
    const wrapper = mount(ListInput, { attachTo: document.body, props: { id: 'list', modelValue: [], kind: 'email', label: '通知收件人', addLabel: '添加收件人' } })
    expect(wrapper.findAll('.list-row')).toHaveLength(1)
    await wrapper.get('#list-0').setValue('a@example.com')
    expect(wrapper.props.modelValue).toEqual(['a@example.com'])
    await wrapper.get('#list-0').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.findAll('.list-row')).toHaveLength(2)
    expect(document.activeElement?.id).toBe('list-1')
    expect(wrapper.get('#list-1').attributes('aria-label')).toBe('通知收件人，第 2 项')
    // Enter on an empty last item stays put instead of piling up blank rows.
    await wrapper.get('#list-1').trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(wrapper.findAll('.list-row')).toHaveLength(2)
    await wrapper.get('#list-1').trigger('keydown', { key: 'Backspace' })
    await flushPromises()
    expect(wrapper.findAll('.list-row')).toHaveLength(1)
    expect(document.activeElement?.id).toBe('list-0')
    expect(wrapper.props.modelValue).toEqual(['a@example.com'])
    wrapper.unmount()
  })

  it('splits a pasted block into items up to the limit, flags each item and applies a suggested fix', async () => {
    const onupdate = vi.fn()
    const wrapper = mount(ListInput, { attachTo: document.body, props: { id: 'list', modelValue: [], kind: 'origin', label: '允许来源', addLabel: '添加来源', max: 3 } })
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'https://a.example\nnotes.example.com/post, https://A.example:443/\nhttps://d.example' } })
    wrapper.get('#list-0').element.dispatchEvent(paste)
    await flushPromises()
    expect(paste.defaultPrevented).toBe(true)
    expect(wrapper.props.modelValue).toEqual(['https://a.example', 'notes.example.com/post', 'https://A.example:443/'])
    expect(wrapper.get('.visually-hidden').text()).toBe('已添加 3 项；最多 3 项，其余 1 项未添加')
    expect(wrapper.get('.list-add').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.list-add').text()).toBe('已达上限 3 项')
    expect(wrapper.get('.list-count').text()).toBe('3/3')
    expect(wrapper.get('#list-1-note').text()).toContain('缺少协议，且不能含路径')
    expect(wrapper.get('#list-1').attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('#list-2-note').text()).toBe('与第 1 项重复，保存时合并')
    expect(wrapper.get('#list-2-note').classes()).toContain('is-soft')
    expect(wrapper.get('#list-2').attributes('aria-invalid')).toBeUndefined()
    await wrapper.get('#list-1-note .row-fix').trigger('click')
    await flushPromises()
    expect(wrapper.props.modelValue).toEqual(['https://a.example', 'https://notes.example.com', 'https://A.example:443/'])
    expect(wrapper.find('#list-1-note').exists()).toBe(false)
    expect(document.activeElement?.id).toBe('list-1')
    wrapper.unmount()
  })

  it('holds back the problem of an item being typed until the cursor leaves it or the form is saved', async () => {
    const onupdate = vi.fn()
    const wrapper = mount(ListInput, { props: { id: 'list', modelValue: [], kind: 'telegram', label: '接收目标 ID', addLabel: '添加接收目标' } })
    await wrapper.get('#list-0').setValue('12a')
    expect(wrapper.find('.row-note').exists()).toBe(false)
    ;wrapper.instance.reveal()
    await nextTick()
    expect(wrapper.get('#list-0-note').text()).toBe('只能填写数字 ID，可带负号')
    await wrapper.setProps({ modelValue: [], requiredError: '至少填写一个接收目标' })
    expect(wrapper.findAll('.list-row')).toHaveLength(1)
    expect(wrapper.get('#list-0').attributes('aria-invalid')).toBe('true')
  })

  it('contains no ordinary-user, Count, management-key, or review workflow surface', () => {
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = []; store.counts = { published: 0, deleted: 0 }
    const wrapper = mount(App, {})
    const text = wrapper.text()
    for (const forbidden of ['用户注册', 'Count', 'management key', '站点管理密钥', '待审核', '批准所选', '拒绝所选', '配色预览']) expect(text).not.toContain(forbidden)
    expect(text).toContain('评论管理')
    expect(text).toContain('站点')
    expect(text).toContain('通知')
    expect(text).toContain('安全')
  })

  it('uses auto color scheme with comment-aligned dark tokens and no persisted theme switcher', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const html = fs.readFileSync(path.join(here, '../index.html'), 'utf8')
    const css = fs.readFileSync(path.join(here, 'style.css'), 'utf8')
    expect(html).toContain('data-theme="auto"')
    expect(html).toContain('content="light dark"')
    expect(css).toContain('@media (prefers-color-scheme: dark)')
    expect(css).toMatch(/html\[data-theme="auto"\][\s\S]*--paper: #1a1816;/)
    const clientCss = fs.readFileSync(path.join(here, '../../client/src/style.css'), 'utf8')
    for (const [admin, client] of [
      ['--paper: #f7f4ee', '--ecoku-theme: #f7f4ee'], ['--surface: #fbf9f5', '--ecoku-entry: #fbf9f5'], ['--ink: #1e1c19', '--ecoku-primary: #1e1c19'],
      ['--paper: #1a1816', '--ecoku-theme: #1a1816'], ['--surface: #211f1c', '--ecoku-entry: #211f1c'], ['--ink: #eee8dd', '--ecoku-primary: #eee8dd'],
    ]) {
      expect(css).toContain(admin)
      expect(clientCss).toContain(client)
    }
    expect(css).toContain('--accent: color-mix(in oklab, #c8553a 75%, var(--ink))')
    expect(css).toContain('--sans: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", "Noto Sans CJK SC"')
    expect(css).not.toMatch(/"Songti SC"|"STSong"|"Noto Serif SC"|@font-face|@import/)
    expect(css).toContain('.choice-cards')
    // v17: the masthead centres its navigation, notices and the delete sheet carry no left rule, dates are not monospace.
    expect(css).toMatch(/\.masthead-inner \{[^}]*grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\)/)
    expect(css).not.toMatch(/\.(notice|entry-confirm) \{[^}]*border-left/)
    expect(css).not.toMatch(/\.day-date \{[^}]*font-family: var\(--mono\)/)
    expect(css).not.toMatch(/\.options input:checked \+ span \{[^}]*font-weight/)
    expect(css).toContain('.admin-cap-widget')
    expect(css).toContain('--cap-widget-width: 260px')
    expect(css).toContain('--cap-widget-height: 58px')
    expect(css).not.toContain('OPPO Serif SC')
    expect(html).not.toMatch(/localStorage|sessionStorage/)
    expect(css).not.toMatch(/localStorage|sessionStorage/)
  })

  it('ships the tab icon and keeps read-only rows, busy forms and toasts apart', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const html = fs.readFileSync(path.join(here, '../index.html'), 'utf8')
    const css = fs.readFileSync(path.join(here, 'style.css'), 'utf8')
    expect(html).toContain('<link rel="icon" href="/admin/favicon.svg" type="image/svg+xml" />')
    expect(fs.existsSync(path.join(here, '../public/favicon.svg'))).toBe(true)
    // A busy (disabled) fieldset makes every input :read-only, so only the readonly attribute marks a read-only row.
    expect(css).not.toMatch(/:has\([^{]*:read-only/)
    expect(css).toMatch(/^\.input\[readonly\] \{[^}]*border-color: transparent;/m)
    expect(css).not.toMatch(/\.chip|\.ruled-paper|\.rule-choice/)
    expect(css).toContain('.doc > fieldset:disabled { opacity: 0.7; }')
    expect(css).not.toMatch(/^fieldset:disabled/m)
    expect(css).toMatch(/body:has\(\.savebar-dock\) \.toast \{ bottom: calc\(var\(--savebar-bottom\) \+ \d+px\); \}/)
  })

  it('shows and announces a repeated toast again instead of letting the first one expire it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const store = useAdminStore()
      store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
      vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([comment()]))
      const wrapper = mount(App, {})
      // Each time the message is inserted into the live region again, it is announced again.
      const heard: string[] = []
      const liveRegion = wrapper.get('div.visually-hidden[aria-live="polite"]').element
      const hear = (records: MutationRecord[]) => { if (records.length && liveRegion.textContent) heard.push(liveRegion.textContent) }
      const observer = new MutationObserver(hear)
      observer.observe(liveRegion, { childList: true, characterData: true, subtree: true })
      await store.loadComments(true)
      await flushPromises()
      expect(wrapper.get('.toast').text()).toBe(messages.refreshed)
      vi.advanceTimersByTime(2000)
      await store.loadComments(true)
      await flushPromises()
      vi.advanceTimersByTime(2000)
      await nextTick()
      expect(wrapper.get('.toast').text()).toBe(messages.refreshed)
      vi.advanceTimersByTime(1300)
      await nextTick()
      expect(wrapper.find('.toast').exists()).toBe(false)
      hear(observer.takeRecords()); observer.disconnect()
      expect(heard.filter((text) => text === messages.refreshed)).toHaveLength(2)
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })
})

describe('request cancellation isolation', () => {
  it.each(['listSites', 'getLoginConfig'] as const)('preserves caller abort for %s', async (method) => {
    vi.stubGlobal('fetch', vi.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })
    })))
    const controller = new AbortController()
    const result = adminApi[method](controller.signal)
    controller.abort()
    await expect(result).rejects.toMatchObject({ name: 'AbortError' })
  })

  it('does not let a stale failure overwrite a newer queue', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.selectedSiteId = 'site-a'
    let rejectOld!: (error: unknown) => void
    vi.spyOn(adminApi, 'listComments').mockImplementationOnce(() => new Promise((_resolve, reject) => { rejectOld = reject }))
      .mockResolvedValueOnce(page([comment({ id: 99 })]))
    vi.spyOn(adminApi, 'getComment').mockResolvedValue(comment({ id: 99 }))
    const old = store.loadComments()
    await store.loadComments()
    rejectOld(new ApiError(500, 'late'))
    await old
    expect(store.comments[0]?.id).toBe(99)
    expect(store.queueMessage).toBe('')
  })
})

it.each(['listSites', 'getLoginConfig'] as const)('times out while reading the %s response body', async (method) => {
  vi.useFakeTimers()
  try {
    vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: RequestInit) => ({
      ok: true, status: 200,
      json: () => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason), { once: true })),
    })))
    const result = adminApi[method]()
    const assertion = expect(result).rejects.toMatchObject({ status: 0, errorCode: 'timeout' })
    await vi.advanceTimersByTimeAsync(30000)
    await assertion
  } finally { vi.useRealTimers() }
})

describe('display configuration for a restored session', () => {
  it('retries the instance time zone after a failed startup request and re-renders the times', async () => {
    const store = createAdminStore()
    const config = vi.spyOn(adminApi, 'getLoginConfig')
      .mockRejectedValueOnce(new ApiError(503, 'temporary failure'))
      .mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' }, turnstileSitekey: '', locale: 'zh-CN', timeZone: 'UTC' })
    vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt: new Date(Date.now() + 3600000).toISOString(), expiresIn: 3600, requiresPasswordChange: false })
    vi.spyOn(adminApi, 'listSites').mockResolvedValue([site()])
    vi.spyOn(adminApi, 'listComments').mockResolvedValue({
      data: [comment({ id: 7, createdAt: '2026-08-12T20:30:00Z', updatedAt: '2026-08-12T20:30:00Z' })],
      counts: { published: 1, deleted: 0 }, total: 1, page: 1, pageSize: 20, pageCount: 1,
    })
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(wrapper.findAll('.entry-time')).toHaveLength(1))
    expect(store.authenticated).toBe(true)
    await vi.waitFor(() => expect(config).toHaveBeenCalledTimes(2), { timeout: 3000 })
    await vi.waitFor(() => expect(wrapper.get('.entry-time').text()).toBe('20:30'))
    expect(wrapper.get('.day-name').text()).toBe('2026 年 8 月 12 日')
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(config).toHaveBeenCalledTimes(2)
  })
})

describe('version footer', () => {
  const signedIn = (version?: string) => {
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' }, turnstileSitekey: '', locale: 'en', timeZone: 'UTC' })
    vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt: new Date(Date.now() + 3600000).toISOString(), expiresIn: 3600, requiresPasswordChange: false, version })
    vi.spyOn(adminApi, 'listSites').mockResolvedValue([site()])
    vi.spyOn(adminApi, 'listComments').mockResolvedValue({ data: [], counts: { published: 0, deleted: 0 }, total: 0, page: 1, pageSize: 20, pageCount: 0 })
  }

  it('links the project and the running release tag under the signed-in views', async () => {
    signedIn('v0.6.2')
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(wrapper.findAll('.app-foot a')).toHaveLength(2))
    const [project, release] = wrapper.findAll('.app-foot a')
    expect(wrapper.get('.app-foot-text').text()).toMatch(/^Powered by Ecoku\s*v0\.6\.2$/)
    await vi.waitFor(() => expect(project.attributes('href')).toBe('https://ecoku.zsh.moe/en/'))
    expect(release.text()).toBe('v0.6.2')
    expect(release.attributes('href')).toBe('https://github.com/DejavuMoe/Ecoku/releases/tag/v0.6.2')
    for (const link of [project, release]) {
      expect(link.attributes('target')).toBe('_blank')
      expect(link.attributes('rel')).toBe('noopener')
    }
  })

  it('shows an untagged build as dev without a release link', async () => {
    signedIn('dev')
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(wrapper.find('.app-foot').exists()).toBe(true))
    await vi.waitFor(() => expect(wrapper.get('.app-foot-text').text()).toMatch(/dev$/))
    expect(wrapper.findAll('.app-foot a')).toHaveLength(1)
  })

  it('keeps the version off the sign-in page', async () => {
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' }, turnstileSitekey: '', locale: 'zh-CN', timeZone: 'UTC' })
    vi.spyOn(adminApi, 'getSession').mockRejectedValue(new ApiError(401, 'unauthorized'))
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(store.sessionReady).toBe(true))
    await flushPromises()
    expect(wrapper.find('.app-foot').exists()).toBe(false)
    expect(store.serverVersion).toBe('')
  })
})

describe('login verification startup', () => {
  const capConfig = { provider: 'cap', sitekey: 'cap-public', instanceUrl: 'https://cap.example.test' }
  const widget = () => ({ waitForToken: vi.fn().mockResolvedValue('verified-token'), reset: vi.fn(), remove: vi.fn() })

  it.each(['session-first', 'config-first'])('keeps verification usable with %s responses', async (order) => {
    let finishConfig!: (value: Response) => void
    let finishSession!: (value: Response) => void
    let configSignal: AbortSignal | undefined
    vi.stubGlobal('fetch', vi.fn((url: string, init: RequestInit) => {
      if (url === '/api/admin/session') return new Promise<Response>(resolve => { finishSession = resolve })
      if (url === '/api/admin/login-config') return new Promise<Response>((resolve, reject) => {
        finishConfig = resolve
        configSignal = init.signal!
        configSignal.addEventListener('abort', () => reject(configSignal!.reason), { once: true })
      })
      throw new Error(`Unexpected request: ${url}`)
    }))
    let finishWidget!: (value: captcha.ChallengeWidget) => void
    const mountChallenge = vi.spyOn(captcha, 'mountChallenge').mockImplementation(() => new Promise(resolve => { finishWidget = resolve }))
    const login = vi.spyOn(useAdminStore(), 'login').mockResolvedValue(false)
    const wrapper = mount(App, {})
    try {
      if (order === 'config-first') {
        finishConfig(response(200, { captcha: capConfig, locale: 'zh-CN' }))
        await flushPromises()
      }
      finishSession(response(401, undefined))
      await flushPromises()
      await wrapper.get('#login-username').setValue('admin')
      await wrapper.get('#login-password').setValue('example-password')
      expect(configSignal?.aborted).toBe(false)
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      await wrapper.get('form').trigger('submit')
      expect(login).not.toHaveBeenCalled()
      if (order === 'session-first') {
        finishConfig(response(200, { captcha: capConfig, locale: 'zh-CN' }))
        await flushPromises()
      }
      expect(mountChallenge).toHaveBeenCalledTimes(1)
      expect(wrapper.find('.captcha-slot').exists()).toBe(true)
      // A successful config response is insufficient while the widget is still loading.
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      await wrapper.get('form').trigger('submit')
      expect(login).not.toHaveBeenCalled()
      const challenge = widget()
      finishWidget(challenge)
      await flushPromises()
      expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(login).toHaveBeenCalledExactlyOnceWith('admin', 'example-password', 'verified-token')
    } finally { wrapper.unmount() }
  })

  it.each(['config', 'widget'])('retries a failed %s load without submitting credentials', async (failure) => {
    let configRequests = 0
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url === '/api/admin/session') return response(401, undefined)
      if (url === '/api/admin/login-config') {
        if (++configRequests === 1 && failure === 'config') return response(503, undefined)
        return response(200, { captcha: failure === 'config' ? { provider: 'off' } : capConfig, locale: 'zh-CN' })
      }
      throw new Error(`Unexpected request: ${url}`)
    }))
    const mountChallenge = vi.spyOn(captcha, 'mountChallenge').mockResolvedValue(widget())
    if (failure === 'widget') mountChallenge.mockRejectedValueOnce(new Error('Script failed'))
    const login = vi.spyOn(useAdminStore(), 'login').mockResolvedValue(false)
    const wrapper = mount(App, {})
    try {
      await flushPromises()
      expect(wrapper.get('[role="alert"]').text()).toBe(messages.loginChallengeUnavailable)
      const button = wrapper.get('button[type="submit"]')
      expect(button.text()).toBe('重试')
      expect(button.attributes('disabled')).toBeUndefined()
      await wrapper.get('#login-username').setValue('admin')
      await wrapper.get('#login-password').setValue('example-password')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(configRequests).toBe(2)
      expect(login).not.toHaveBeenCalled()
      expect(wrapper.find('[role="alert"]').exists()).toBe(false)
      expect(button.text()).toBe('登录')
      expect((wrapper.get('#login-password').element as HTMLInputElement).value).toBe('example-password')
      await wrapper.get('form').trigger('submit')
      await flushPromises()
      expect(login).toHaveBeenCalledTimes(1)
      if (failure === 'config') {
        expect(mountChallenge).not.toHaveBeenCalled()
        expect(login).toHaveBeenCalledWith('admin', 'example-password')
      } else {
        expect(login).toHaveBeenCalledWith('admin', 'example-password', 'verified-token')
      }
    } finally { wrapper.unmount() }
  })

  it.each([undefined, null, {}, { provider: 'unknown' }, { provider: 'turnstile' }, { provider: 'cap', sitekey: 'key' }])('rejects incomplete verification configuration: %j', async (config) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response(200, { captcha: config })))
    await expect(adminApi.getLoginConfig()).rejects.toMatchObject({ status: 500, message: 'invalid-login-config' })
  })
})

describe('persistent administrator session', () => {
  it('keeps a temporary login out of management views and opens site creation after setup', async () => {
    const store = useAdminStore()
    vi.spyOn(adminApi, 'login').mockResolvedValue({ expiresAt: new Date(Date.now() + 3600000).toISOString(), expiresIn: 3600, requiresPasswordChange: true })
    vi.spyOn(adminApi, 'initialSetup').mockResolvedValue({ expiresAt: new Date(Date.now() + 3600000).toISOString(), expiresIn: 3600, requiresPasswordChange: false })
    vi.spyOn(adminApi, 'listSites').mockResolvedValue([])
    await store.login('admin', 'temporary-password')
    expect(store.passwordSetupRequired).toBe(true)
    expect(adminApi.listSites).not.toHaveBeenCalled()
    await store.completeInitialSetup('owner', 'new-password-for-admin')
    expect(store.passwordSetupRequired).toBe(false)
    expect(store.view).toBe('sites')
    expect(store.createSiteRequest).toBe(1)
  })

  it('keeps a renamed account name in the setup form after a password reset', async () => {
    const store = useAdminStore()
    const expiresAt = new Date(Date.now() + 3600000).toISOString()
    vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt, expiresIn: 3600, requiresPasswordChange: true, username: 'owner' })
    const initialSetup = vi.spyOn(adminApi, 'initialSetup').mockResolvedValue({ expiresAt, expiresIn: 3600, requiresPasswordChange: false })
    vi.spyOn(adminApi, 'listSites').mockResolvedValue([])
    await store.restoreSession()
    expect(store.setupUsername).toBe('owner')
    const view = mount(FirstLoginSetupView, {})
    expect((view.get('input[autocomplete="username"]').element as HTMLInputElement).value).toBe('owner')
    expect(view.get('.first-login-intro').text()).toBe('更换临时密码后，即可进入管理后台。用户名可以保留为 owner。')
    const [, password, confirm] = view.findAll('input:not([type="checkbox"])')
    await password!.setValue('new-password-for-owner')
    await confirm!.setValue('new-password-for-owner')
    await view.get('form').trigger('submit')
    await flushPromises()
    expect(initialSetup).toHaveBeenCalledWith('owner', 'new-password-for-owner')
    expect(store.setupUsername).toBe('')
    view.unmount()
  })

  it('restores the server expiry without storing a credential and keeps a failed logout active', async () => {
    vi.useFakeTimers()
    try {
      const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString()
      vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt, expiresIn: 28800 })
      vi.spyOn(adminApi, 'listSites').mockResolvedValue([])
      const store = useAdminStore()
      await store.restoreSession()
      expect(store.authenticated).toBe(true)
      expect(store.expiresAt).toBe(expiresAt)
      expect(store).not.toHaveProperty('token')
      const logout = vi.spyOn(adminApi, 'logout').mockRejectedValueOnce(new ApiError(503, 'unavailable')).mockResolvedValueOnce(undefined)
      expect(await store.logout()).toBe(false)
      expect(store.authenticated).toBe(true)
      expect(store.logoutMessage).toBe('退出失败，请重试。')
      expect(await store.logout()).toBe(true)
      expect(store.authenticated).toBe(false)
      expect(logout).toHaveBeenCalledTimes(2)
    } finally { vi.useRealTimers() }
  })

  it('expires at the original deadline and ignores a private response arriving after logout', async () => {
    vi.useFakeTimers()
    try {
      const store = useAdminStore()
      vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt: new Date(Date.now() + 1000).toISOString(), expiresIn: 1 })
      vi.spyOn(adminApi, 'listSites').mockResolvedValue([])
      await store.restoreSession()
      vi.advanceTimersByTime(1000)
      expect(store.authenticated).toBe(false)
      expect(store.loginMessage).toBe(messages.sessionExpired)
    } finally { vi.useRealTimers() }
    let release: ((value: Response) => void) | undefined
    let privateSignal: AbortSignal | undefined
    vi.restoreAllMocks()
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockImplementation((_url, init) => new Promise((resolve) => { release = resolve; privateSignal = init?.signal ?? undefined })))
    const store = useAdminStore(); store.authenticated = true
    const pending = store.loadSites()
    vi.spyOn(adminApi, 'logout').mockResolvedValue(undefined)
    await store.logout()
    expect(privateSignal?.aborted).toBe(true)
    release?.(response(200, { data: [{ id: 'private-site' }] }))
    await pending
    expect(store.sites).toEqual([])
  })

  it('carries the expiry notice across the reload that resets the login page, once', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' } })
    vi.spyOn(adminApi, 'getSession').mockRejectedValue(new ApiError(401, 'unauthorized'))
    vi.spyOn(adminApi, 'listComments').mockRejectedValue(new ApiError(401, 'expired'))
    const store = useAdminStore()
    store.authenticated = true; store.sessionReady = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const signedIn = mount(App, {})
    await store.loadComments()
    await flushPromises()
    expect(reload).toHaveBeenCalledTimes(1)
    signedIn.unmount()

    // The reloaded page starts with a fresh store and no session.
    testStore = createAdminStore()
    const reloaded = mount(App, {})
    await flushPromises()
    expect(reloaded.get('.auth-form [role="alert"]').text()).toBe(messages.sessionExpired)
    reloaded.unmount()

    testStore = createAdminStore()
    const later = mount(App, {})
    await flushPromises()
    expect(later.find('.auth-form [role="alert"]').exists()).toBe(false)
    later.unmount()
  })

  it('reloads after a deliberate logout without leaving a notice behind', async () => {
    const reload = vi.spyOn(window.location, 'reload').mockImplementation(() => {})
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' } })
    vi.spyOn(adminApi, 'logout').mockResolvedValue(undefined)
    const store = useAdminStore(); store.authenticated = true; store.sessionReady = true
    const wrapper = mount(App, {})
    await flushPromises()
    await store.logout()
    await flushPromises()
    expect(reload).toHaveBeenCalledTimes(1)
    expect(history.state).toBeNull()
    wrapper.unmount()
  })
})

describe('comment search', () => {
  it('reads a search the way the server does', () => {
    expect(normalizeCommentSearch('  上海　 工作\n')).toBe('上海 工作')
    expect(Array.from(normalizeCommentSearch('评'.repeat(120)))).toHaveLength(100)
    // Repeats differing only in ASCII case count once; other letters keep their case, as in SQLite.
    expect(commentSearchTerms('Alice alice #12 Ü ü a b c d e')).toEqual({ words: ['alice', 'Ü', 'ü', 'a', 'b', 'c', 'd'], ids: new Set([12]) })
    expect(highlightSegments('Hello hello WORLD', ['hello', 'lo w'])).toEqual([
      { text: 'Hello', hit: true }, { text: ' ', hit: false }, { text: 'hello W', hit: true }, { text: 'ORLD', hit: false },
    ])
    expect(highlightSegments('ÜBER über', ['über'])).toEqual([{ text: 'ÜBER ', hit: false }, { text: 'über', hit: true }])
    expect(highlightSegments('', ['a'])).toEqual([])
  })

  it('sends the search only when there is one', async () => {
    const fetchMock = vi.fn(async () => response(200, { data: [], counts: { published: 0, deleted: 0 }, total: 0, page: 1, pageSize: 20, pageCount: 0 }))
    vi.stubGlobal('fetch', fetchMock)
    await adminApi.listComments('site-a', 'deleted', 1, 20, 'oldest', '上海 #12')
    await adminApi.listComments('site-a', 'published', 1, 20, 'newest')
    const searched = new URL(String((fetchMock.mock.calls[0] as unknown[])[0]), 'https://admin.example.test')
    expect(searched.searchParams.get('q')).toBe('上海 #12')
    expect(searched.searchParams.get('status')).toBe('deleted')
    expect(String((fetchMock.mock.calls[1] as unknown[])[0])).not.toContain('q=')
  })

  it('searches from page 1, keeps the page dimmed until results arrive and keeps the search until the site changes', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site(), site({ id: 'site-b' })]; store.selectedSiteId = 'site-a'
    store.page = 3; store.pageCount = 3; store.comments = [comment()]; store.listShown = true
    let release: ((value: CommentPage) => void) | undefined
    const list = vi.spyOn(adminApi, 'listComments')
      .mockImplementationOnce(() => new Promise((resolve) => { release = resolve }))
      .mockResolvedValue(page([comment()]))
    const searching = store.searchComments('  Alice 　 上海 ')
    expect(list).toHaveBeenLastCalledWith('site-a', 'published', 1, 20, 'newest', 'Alice 上海', expect.any(AbortSignal))
    // The shown page stays (dimmed by the view) while the search is on its way.
    expect([store.queueBusy, store.listShown]).toEqual([true, true])
    expect(store.comments).toHaveLength(1)
    expect(store.resultQuery).toBe('')
    release?.(page([comment({ id: 9 })]))
    expect(await searching).toBe(true)
    expect(store.resultQuery).toBe('Alice 上海')
    expect(store.comments.map((item) => item.id)).toEqual([9])
    expect(store.queueBusy).toBe(false)
    expect(await store.searchComments('Alice  上海')).toBe(false)
    expect(list).toHaveBeenCalledTimes(1)
    await store.selectStatus('deleted')
    await store.toggleSort()
    expect(list.mock.calls.slice(1).map((call) => call[5])).toEqual(['Alice 上海', 'Alice 上海'])
    await store.selectSite('site-b')
    expect([store.query, store.resultQuery]).toEqual(['', ''])
    // Another site starts over on its published comments; the sort order stays.
    expect(list).toHaveBeenLastCalledWith('site-b', 'published', 1, 20, 'oldest', '', expect.any(AbortSignal))
  })

  it('searches after a pause, waits for the input method, searches at once on Enter and clears on Escape', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const store = useAdminStore()
      store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]
      const list = vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([comment()]))
      vi.spyOn(adminApi, 'getComment').mockResolvedValue(comment())
      const wrapper = mount(CommentManagementView, { attachTo: document.body })
      const input = wrapper.get<HTMLInputElement>('.search-input').element
      const type = async (value: string, composing = false) => {
        input.value = value
        input.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: composing }))
        await nextTick()
      }
      input.focus()
      await type('shang', true)
      await vi.advanceTimersByTimeAsync(400)
      expect(list).not.toHaveBeenCalled()
      await type('上海', true)
      input.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '上海' }))
      await vi.advanceTimersByTimeAsync(299)
      expect(list).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      expect(list).toHaveBeenLastCalledWith('site-a', 'published', 1, 20, 'newest', '上海', expect.any(AbortSignal))
      await flushPromises()
      expect(wrapper.get('p[aria-live="polite"]').text()).toBe('找到 1 条匹配的评论')
      expect(wrapper.get('#comments-title').text()).toContain('条匹配的评论')
      expect(wrapper.get('.search').classes()).toContain('is-active')
      // Enter does not wait for the pause.
      await type('上海 Alice')
      await wrapper.get('form[role="search"]').trigger('submit')
      expect(list).toHaveBeenCalledTimes(2)
      expect(list.mock.calls[1]?.[5]).toBe('上海 Alice')
      await vi.advanceTimersByTimeAsync(400)
      expect(list).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.search-clear').exists()).toBe(true)
      await wrapper.get('.search-input').trigger('keydown', { key: 'Escape' })
      expect(input.value).toBe('')
      expect(document.activeElement).toBe(input)
      expect(list.mock.calls[2]?.[5]).toBe('')
      await flushPromises()
      expect(wrapper.find('.search-clear').exists()).toBe(false)
      expect(wrapper.get('p[aria-live="polite"]').text()).toBe('已清除搜索')
      expect(wrapper.get('#comments-title').text()).not.toContain('匹配')
      // A search belongs to one site: what was typed is dropped with it.
      await type('Bob')
      input.blur()
      store.sites = [site(), site({ id: 'site-b' })]
      await store.selectSite('site-b')
      await nextTick()
      expect(input.value).toBe('')
      await vi.advanceTimersByTimeAsync(400)
      expect(list.mock.calls.map((call) => call[5])).toEqual(['上海', '上海 Alice', '', ''])
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })

  it('keeps the current page on screen, dimmed, while a search is on its way', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]; store.total = 1; store.listShown = true
    let release: ((value: CommentPage) => void) | undefined
    vi.spyOn(adminApi, 'listComments').mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const wrapper = mount(CommentManagementView, {})
    await wrapper.get('.search-input').setValue('访客')
    await wrapper.get('form[role="search"]').trigger('submit')
    expect(wrapper.get('.feed').classes()).toContain('is-pending')
    expect(wrapper.find('#c-7').exists()).toBe(true)
    expect(wrapper.find('.skeleton-entry').exists()).toBe(false)
    expect(wrapper.get('.icon-button').classes()).not.toContain('is-spinning')
    release?.(page([comment({ id: 8 })]))
    await flushPromises()
    expect(wrapper.get('.feed').classes()).not.toContain('is-pending')
    expect(wrapper.find('#c-8').exists()).toBe(true)
    wrapper.unmount()
  })

  it('marks each find in the comment itself but never in the quoted parent', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const parent = comment({ username: 'Alice', email: 'alice@example.com', url: 'https://alice.example/', content: 'Hello <b>alice</b>, aliCE!', pageTitle: 'Alice 的文章', mark: '/alice/' })
    const reply = comment({ id: 8, parent: 7, username: 'Bob', email: 'bob@example.com', url: '', content: 'alice 说得对', pageTitle: '', mark: '/alice/' })
    vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([reply, parent]))
    await store.searchComments('ALICE #8 $&')
    const wrapper = mount(CommentManagementView, {})
    const marks = (selector: string) => wrapper.findAll(`${selector} mark.hit`).map((mark) => mark.text())
    expect(marks('#c-7 .entry-author')).toEqual(['Alice'])
    expect(marks('#c-7 .entry-mail')).toEqual(['alice'])
    expect(marks('#c-7 .entry-site')).toEqual(['alice'])
    expect(marks('#c-7 .entry-copy')).toEqual(['alice', 'aliCE'])
    expect(wrapper.find('#c-7 .entry-copy b').exists()).toBe(false)
    expect(wrapper.get('#c-7 .entry-copy').text()).toBe('Hello <b>alice</b>, aliCE!')
    expect(marks('#c-7 .entry-title')).toEqual(['Alice'])
    expect(marks('#c-7 .entry-key')).toEqual(['alice'])
    expect(marks('#c-7 .entry-id')).toEqual([])
    expect(marks('#c-8 .entry-id')).toEqual(['#8'])
    expect(marks('#c-8 .entry-copy')).toEqual(['alice'])
    expect(marks('#c-8 .entry-quote')).toEqual([])
    expect(wrapper.get('#c-8 .quote-text').text()).toBe('Hello <b>alice</b>, aliCE!')
    wrapper.unmount()
  })

  it('marks finds in text but not in stickers', () => {
    const manifestUrl = 'https://static.example.test/smoji.json'
    const wrapper = mount(SmojiContent, { props: { content: '上海 ![smoji:上海](https://static.example.test/sh.webp) 上海', enabled: true, manifestUrl, words: ['上海'] } })
    expect(wrapper.findAll('mark.hit').map((mark) => mark.text())).toEqual(['上海', '上海'])
    expect(wrapper.get('img').attributes('alt')).toBe('[表情：上海]')
  })

  it('says when nothing matches, explains what a deleted comment can be found by and offers a way out', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const list = vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([]))
    await store.searchComments('<script>$&</script>')
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    expect(wrapper.get('.search-empty .feed-empty').text()).toBe('没有与「<script>$&</script>」匹配的已发布评论')
    expect(wrapper.find('.search-empty script').exists()).toBe(false)
    expect(wrapper.find('.feed-hint').exists()).toBe(false)
    expect(wrapper.get<HTMLInputElement>('.search-input').element.value).toBe('<script>$&</script>')
    await store.selectStatus('deleted')
    await nextTick()
    expect(wrapper.get('.search-empty .feed-empty').text()).toBe('没有与「<script>$&</script>」匹配的已删除评论')
    expect(wrapper.get('.feed-hint').text()).toBe('已删除的评论只保留文章标题、页面 key 和编号，只能按这几项搜索。')
    await wrapper.get('.search-empty .quiet-link').trigger('click')
    expect(list).toHaveBeenLastCalledWith('site-a', 'deleted', 1, 20, 'newest', '', expect.any(AbortSignal))
    expect(document.activeElement).toBe(wrapper.get('.search-input').element)
    await flushPromises()
    expect(wrapper.get('.feed-empty').text()).toBe('当前没有已删除评论')
    wrapper.unmount()
  })
})

describe('admin v20', () => {
  const longText = Array.from({ length: 14 }, (_, index) => `第 ${index + 1} 行`).join('\n')
  const signedIn = (sites: SiteSummary[] = [site()], expiresIn = 3600000) => {
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'off', sitekey: '', instanceUrl: '' }, locale: 'zh-CN', timeZone: 'UTC' })
    vi.spyOn(adminApi, 'getSession').mockResolvedValue({ expiresAt: new Date(Date.now() + expiresIn).toISOString(), expiresIn: expiresIn / 1000, requiresPasswordChange: false })
    vi.spyOn(adminApi, 'listSites').mockResolvedValue(sites)
    return vi.spyOn(adminApi, 'listComments').mockImplementation(async (_site, _status, requested) => ({ ...page([comment()]), page: requested, pageCount: 3, total: 41 }))
  }

  it('writes only non-secret view state to the address and reads it back with safe defaults', () => {
    const state = { view: 'comments' as const, selectedSiteId: 'notes', status: 'deleted' as const, page: 2, sort: 'oldest' as const }
    expect(routeHash(state)).toBe('#/comments?site=notes&status=deleted&page=2&sort=oldest')
    expect(routeHash({ ...state, status: 'published', page: 1, sort: 'newest' })).toBe('#/comments?site=notes')
    expect(routeHash({ ...state, view: 'sites' })).toBe('#/sites?site=notes')
    expect(routeHash({ ...state, view: 'security' })).toBe('#/security')
    expect(parseRoute('#/comments?site=notes&status=deleted&page=2&sort=oldest')).toEqual({ view: 'comments', site: 'notes', status: 'deleted', page: 2, sort: 'oldest' })
    expect(parseRoute('#/comments?status=spam&page=-3&sort=random&q=secret')).toEqual({ view: 'comments', site: null, status: 'published', page: 1, sort: 'newest' })
    expect(parseRoute('#/unknown')).toBeNull()
    expect(parseRoute('')).toBeNull()
  })

  it('restores the view from the address after sign-in, keeps it current and never writes the search', async () => {
    const list = signedIn([site(), site({ id: 'site-b', name: 'B' })])
    history.replaceState(null, '', '#/comments?site=site-b&status=deleted&page=2&sort=oldest')
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(list).toHaveBeenCalled())
    expect(list).toHaveBeenLastCalledWith('site-b', 'deleted', 2, 20, 'oldest', '', expect.any(AbortSignal))
    await vi.waitFor(() => expect(location.hash).toBe('#/comments?site=site-b&status=deleted&page=2&sort=oldest'))
    await store.searchComments('private words')
    await flushPromises()
    expect(location.hash).toBe('#/comments?site=site-b&status=deleted&sort=oldest')
    expect(location.href).not.toContain('private')
    await store.selectPage(3)
    await flushPromises()
    expect(location.hash).toBe('#/comments?site=site-b&status=deleted&page=3&sort=oldest')
    wrapper.unmount()
  })

  it('moves Back between views and asks first when the page has unsaved changes', async () => {
    signedIn()
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(location.hash).toBe('#/comments?site=site-a'))
    await store.switchView('sites')
    await flushPromises()
    expect(location.hash).toBe('#/sites?site=site-a')
    await wrapper.get('#site-name').setValue('未保存的名称')
    expect(store.dirtyView).toBe('sites')
    const back = async () => {
      history.replaceState(null, '', '#/comments?site=site-a')
      window.dispatchEvent(new PopStateEvent('popstate'))
      await flushPromises()
    }
    await back()
    expect(store.discardRequested).toBe(true)
    expect(document.documentElement.classList.contains('is-scroll-locked')).toBe(true)
    // Staying puts the address back.
    await wrapper.get('dialog .button-quiet').trigger('click')
    await flushPromises()
    expect(store.view).toBe('sites')
    expect(location.hash).toBe('#/sites?site=site-a')
    expect(document.documentElement.classList.contains('is-scroll-locked')).toBe(false)
    await back()
    // A press on the backdrop also stays.
    wrapper.get('dialog').element.dispatchEvent(new MouseEvent('click', { bubbles: true }))
    await flushPromises()
    expect(store.discardRequested).toBe(false)
    expect(store.view).toBe('sites')
    await back()
    await wrapper.get('dialog .button-danger').trigger('click')
    await flushPromises()
    expect(store.view).toBe('comments')
    expect(store.dirtyView).toBeNull()
    wrapper.unmount()
  })

  it('warns calmly before the session ends and offers 现在保存 only with unsaved changes', async () => {
    signedIn([site()], 5 * 60 * 1000 - 1000)
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]) })
    await vi.waitFor(() => expect(wrapper.find('.session-banner').exists()).toBe(true))
    expect(wrapper.get('.session-banner .notice').text()).toBe('登录将在 5 分钟后过期。有未保存的修改时请先保存。')
    expect(wrapper.find('.session-banner button').exists()).toBe(false)
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    await store.switchView('sites')
    await flushPromises()
    await wrapper.get('#site-name').setValue('未保存的名称')
    const update = vi.spyOn(adminApi, 'updateSite').mockImplementation(async (input) => site({ ...input, revision: 2 }))
    expect(wrapper.get('.session-banner button').text()).toBe('现在保存')
    await wrapper.get('.session-banner button').trigger('click')
    await flushPromises()
    expect(update).toHaveBeenCalledTimes(1)
    expect(wrapper.find('.session-banner button').exists()).toBe(false)
    wrapper.unmount()
  })

  it('keeps sign-in single-flight, says 验证中… then 登录中…, and marks the password after a failure', async () => {
    let token!: (value: string) => void
    const challenge = { waitForToken: vi.fn(() => new Promise<string>((resolve) => { token = resolve })), reset: vi.fn(), remove: vi.fn() }
    vi.spyOn(adminApi, 'getLoginConfig').mockResolvedValue({ captcha: { provider: 'cap', sitekey: 'cap-public', instanceUrl: 'https://cap.example.test' }, locale: 'zh-CN' })
    vi.spyOn(adminApi, 'getSession').mockRejectedValue(new ApiError(401, 'unauthorized'))
    vi.spyOn(captcha, 'mountChallenge').mockResolvedValue(challenge)
    let answer!: (reason: unknown) => void
    const login = vi.spyOn(adminApi, 'login').mockImplementation(() => new Promise((_resolve, reject) => { answer = reject }))
    const store = createAdminStore()
    const wrapper = render(App, { context: new Map([['admin', store]]), attachTo: document.body })
    await vi.waitFor(() => expect(wrapper.find('.captcha-slot').exists()).toBe(true))
    await flushPromises()
    await wrapper.get('#login-username').setValue('admin')
    await wrapper.get('#login-password').setValue('wrong-password')
    const button = wrapper.get('button[type="submit"]')
    ;(button.element as HTMLElement).focus()
    await wrapper.get('form').trigger('submit')
    expect(button.text()).toBe('验证中…')
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.attributes('disabled')).toBeUndefined()
    expect(document.activeElement).toBe(button.element)
    await wrapper.get('form').trigger('submit')
    expect(challenge.waitForToken).toHaveBeenCalledTimes(1)
    token('verified-token')
    await flushPromises()
    expect(button.text()).toBe('登录中…')
    await wrapper.get('form').trigger('submit')
    expect(login).toHaveBeenCalledTimes(1)
    answer(new ApiError(401, 'unauthorized'))
    await flushPromises()
    await nextTick()
    const password = wrapper.get('#login-password')
    expect(wrapper.get('#login-error').text()).toBe(messages.loginFailed)
    expect(password.attributes('aria-invalid')).toBe('true')
    expect(password.attributes('aria-describedby')).toBe('login-error')
    expect(document.activeElement).toBe(password.element)
    await password.setValue('another-try')
    expect(password.attributes('aria-invalid')).toBeUndefined()
    wrapper.unmount()
  })

  it('links a first-login error to its field and moves focus there', async () => {
    const store = useAdminStore(); store.authenticated = true; store.passwordSetupRequired = true
    const view = mount(FirstLoginSetupView, { attachTo: document.body })
    await view.get('#setup-password').setValue('short')
    await view.get('form').trigger('submit')
    await nextTick()
    expect(view.get('#setup-error').text()).toBe('新密码至少 12 个字符，且不能超过 72 个 UTF-8 字节。')
    expect(view.get('#setup-password').attributes('aria-invalid')).toBe('true')
    expect(view.get('#setup-password').attributes('aria-describedby')).toBe('setup-error')
    expect(view.get('#setup-username').attributes('aria-invalid')).toBeUndefined()
    expect(document.activeElement?.id).toBe('setup-password')
    await view.get('#setup-password').setValue('long-enough-password')
    await view.get('#setup-confirm').setValue('different-password')
    await view.get('form').trigger('submit')
    await nextTick()
    expect(document.activeElement?.id).toBe('setup-confirm')
    expect(view.get('#setup-confirm').attributes('aria-describedby')).toBe('setup-error')
    view.unmount()
  })

  it('follows the tabs pattern for comment status and ignores the keys while loading', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]; store.listShown = true
    let release: ((value: CommentPage) => void) | undefined
    const list = vi.spyOn(adminApi, 'listComments').mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    const published = wrapper.get('#tab-published')
    const deleted = wrapper.get('#tab-deleted')
    expect([published.attributes('tabindex'), deleted.attributes('tabindex')]).toEqual(['0', '-1'])
    expect(published.attributes('aria-controls')).toBe('comment-feed')
    expect(wrapper.get('#comment-feed').attributes('role')).toBe('tabpanel')
    expect(wrapper.get('#comment-feed').attributes('aria-labelledby')).toBe('tab-published')
    ;(published.element as HTMLElement).focus()
    await published.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(deleted.element)
    expect(list).toHaveBeenLastCalledWith('site-a', 'deleted', 1, 20, 'newest', '', expect.any(AbortSignal))
    expect([published.attributes('tabindex'), deleted.attributes('tabindex')]).toEqual(['-1', '0'])
    // Loading: the list stays, dimmed; the tabs are busy but keep focus, and the keys do nothing.
    expect(wrapper.get('.feed').classes()).toContain('is-pending')
    expect(deleted.attributes('aria-disabled')).toBe('true')
    await deleted.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(deleted.element)
    expect(list).toHaveBeenCalledTimes(1)
    release?.(page([]))
    await flushPromises()
    await deleted.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(published.element)
    expect(list).toHaveBeenCalledTimes(2)
    wrapper.unmount()
  })

  it('keeps focus on busy controls: refresh, pager and the sort trigger', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]
    store.listShown = true; store.pageCount = 2; store.total = 21
    let release: ((value: CommentPage) => void) | undefined
    const list = vi.spyOn(adminApi, 'listComments').mockImplementation(() => new Promise((resolve) => { release = resolve }))
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    const next = wrapper.findAll('.pager-button')[1]!
    ;(next.element as HTMLElement).focus()
    await next.trigger('click')
    expect(list).toHaveBeenLastCalledWith('site-a', 'published', 2, 20, 'newest', '', expect.any(AbortSignal))
    for (const control of [next, wrapper.get('.icon-button'), wrapper.get('.quiet-trigger')]) {
      expect(control.attributes('aria-disabled')).toBe('true')
      expect(control.attributes('disabled')).toBeUndefined()
    }
    expect(document.activeElement).toBe(next.element)
    await next.trigger('click')
    await wrapper.get('.icon-button').trigger('click')
    await wrapper.get('.quiet-trigger').trigger('click')
    expect(list).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[role="listbox"]').exists()).toBe(false)
    release?.({ ...page([comment({ id: 30 })]), page: 2, pageCount: 2, total: 21 })
    await flushPromises()
    expect(store.page).toBe(2)
    expect(store.listScroll).toBe(1)
    wrapper.unmount()
  })

  it('shows the skeleton only when there is no list and the load is slow, and turns the refresh icon late', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const store = useAdminStore()
      store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
      let release: ((value: CommentPage) => void) | undefined
      vi.spyOn(adminApi, 'listComments').mockImplementation(() => new Promise((resolve) => { release = resolve }))
      const wrapper = mount(CommentManagementView, {})
      const first = store.loadComments()
      await nextTick()
      expect(wrapper.find('.skeleton-entry').exists()).toBe(false)
      expect(wrapper.get('.icon-button').classes()).not.toContain('is-spinning')
      vi.advanceTimersByTime(300)
      await nextTick()
      expect(wrapper.find('.skeleton-entry').exists()).toBe(true)
      expect(wrapper.get('.icon-button').classes()).toContain('is-spinning')
      release?.(page([comment()]))
      await first
      await nextTick()
      expect(wrapper.find('.skeleton-entry').exists()).toBe(false)
      expect(wrapper.find('#c-7').exists()).toBe(true)
      // A refresh keeps the list on screen, dimmed.
      const second = store.loadComments(true)
      await nextTick()
      expect(wrapper.get('.feed').classes()).toContain('is-pending')
      vi.advanceTimersByTime(300)
      await nextTick()
      expect(wrapper.find('.skeleton-entry').exists()).toBe(false)
      expect(wrapper.find('#c-7').exists()).toBe(true)
      release?.(page([comment()]))
      await second
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })

  it('keeps a failed delete open with its reason and focuses its button to try again', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]; store.listShown = true
    vi.spyOn(adminApi, 'tombstone').mockRejectedValue(new ApiError(503, 'unavailable'))
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    await wrapper.get('#c-7 .is-danger').trigger('click')
    await wrapper.get('#c-7 .entry-confirm .button-danger').trigger('click')
    await flushPromises()
    await nextTick()
    expect(wrapper.get('#c-7 .entry-confirm .confirm-error').text()).toBe(messages.serverError)
    expect(document.activeElement).toBe(wrapper.get('#c-7 .entry-confirm .button-danger').element)
    // Escape anywhere inside the comment backs out.
    await wrapper.get('#c-7 .entry-copy').trigger('keydown', { key: 'Escape' })
    await nextTick()
    expect(wrapper.find('#c-7 .entry-confirm').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('#c-7 .is-danger').element)
    wrapper.unmount()
  })

  it('reads the page again after a delete meets a comment that is already gone', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    store.comments = [comment({ id: 8 }), comment()]; store.listShown = true
    vi.spyOn(adminApi, 'tombstone').mockRejectedValue(new ApiError(404, 'not found'))
    const list = vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([comment({ id: 8 })]))
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    await wrapper.get('#c-7 .is-danger').trigger('click')
    await wrapper.get('#c-7 .entry-confirm .button-danger').trigger('click')
    await flushPromises()
    await nextTick()
    expect(list).toHaveBeenCalledTimes(1)
    expect(wrapper.find('#c-7').exists()).toBe(false)
    expect(store.toastMessage).toBe(messages.notFound)
    expect(document.activeElement?.id).toBe('comments-title')
    wrapper.unmount()
  })

  it('selects a comment on click, but not from its links or while text is selected, without a detail request', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment({ id: 8 }), comment()]
    const detail = vi.spyOn(adminApi, 'getComment')
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    await wrapper.get('#c-7 .entry-copy').trigger('click')
    expect(wrapper.get('#c-7').attributes('aria-current')).toBe('true')
    const selection = vi.spyOn(window, 'getSelection').mockReturnValue({ toString: () => '正文' } as Selection)
    await wrapper.get('#c-8 .entry-copy').trigger('click')
    expect(wrapper.get('#c-8').attributes('aria-current')).toBeUndefined()
    selection.mockRestore()
    wrapper.get('#c-8 .entry-site').element.addEventListener('click', (event) => event.preventDefault())
    await wrapper.get('#c-8 .entry-site').trigger('click')
    expect(wrapper.get('#c-8').attributes('aria-current')).toBeUndefined()
    expect(detail).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('offers the other status when only it has matches, and changes the placeholder for deleted comments', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const list = vi.spyOn(adminApi, 'listComments').mockResolvedValue({ ...page([]), counts: { published: 0, deleted: 2 } })
    await store.searchComments('#486')
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    expect(wrapper.get('.search-input').attributes('placeholder')).toBe('搜索昵称、邮箱、正文或页面')
    const rescue = wrapper.get('.search-empty-actions .button')
    expect(rescue.text()).toBe('已删除中有 2 条匹配')
    expect(wrapper.get('.search-empty-actions .quiet-link').text()).toBe('清除搜索')
    await rescue.trigger('click')
    await flushPromises()
    expect(list).toHaveBeenLastCalledWith('site-a', 'deleted', 1, 20, 'newest', '#486', expect.any(AbortSignal))
    expect(document.activeElement?.id).toBe('tab-deleted')
    expect(wrapper.get('.search-input').attributes('placeholder')).toBe('按文章标题、页面 key 或 #编号搜索')
    wrapper.unmount()
  })

  it('cuts a long body with 展开全文 and shows every body whole while searching', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    store.comments = [comment({ content: longText }), comment({ id: 8, content: '短评' })]
    const wrapper = mount(CommentManagementView, {})
    const copy = wrapper.get('#copy-7')
    const more = wrapper.get('#c-7 .entry-more')
    expect(copy.classes()).toContain('is-clamped')
    expect([more.text(), more.attributes('aria-expanded'), more.attributes('aria-controls')]).toEqual(['展开全文', 'false', 'copy-7'])
    expect(wrapper.find('#c-8 .entry-more').exists()).toBe(false)
    await more.trigger('click')
    expect(copy.classes()).not.toContain('is-clamped')
    expect([more.text(), more.attributes('aria-expanded')]).toEqual(['收起', 'true'])
    vi.spyOn(adminApi, 'listComments').mockResolvedValue(page([comment({ content: longText })]))
    await store.searchComments('第')
    await nextTick()
    expect(wrapper.find('#c-7 .entry-more').exists()).toBe(false)
    expect(wrapper.get('#copy-7').classes()).not.toContain('is-clamped')
    wrapper.unmount()
  })

  it('works out 今天 and 昨天 again when the tab comes back, and retries a failed load once when online', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      vi.setSystemTime(new Date('2026-08-13T10:00:00Z'))
      setAdminTimeZone('UTC')
      const store = useAdminStore()
      store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'; store.comments = [comment()]
      const wrapper = mount(CommentManagementView, {})
      expect(wrapper.get('.day-name').text()).toBe('今天')
      vi.setSystemTime(new Date('2026-08-14T10:00:00Z'))
      document.dispatchEvent(new Event('visibilitychange'))
      await nextTick()
      expect(wrapper.get('.day-name').text()).toBe('昨天')
      const list = vi.spyOn(adminApi, 'listComments').mockRejectedValueOnce(new ApiError(0, 'offline')).mockResolvedValue(page([comment()]))
      await store.loadComments()
      await nextTick()
      expect(wrapper.find('.service-error').exists()).toBe(true)
      window.dispatchEvent(new Event('online'))
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(list).toHaveBeenCalledTimes(2)
      expect(wrapper.find('.service-error').exists()).toBe(false)
      wrapper.unmount()
    } finally { vi.useRealTimers() }
  })

  it('focuses the site ID for a new site and does not ask to discard when the current site is picked again', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site(), site({ id: 'site-b', name: 'B' })]; store.selectedSiteId = 'site-a'
    const wrapper = mount(SiteManagementView, { attachTo: document.body })
    await wrapper.get('#site-name').setValue('未保存的名称')
    const navigate = vi.spyOn(store, 'requestNavigation')
    await wrapper.get('.site-trigger').trigger('click')
    await nextTick()
    await wrapper.get('.site-option[aria-selected="true"]').trigger('click')
    expect(navigate).not.toHaveBeenCalled()
    expect(store.discardRequested).toBe(false)
    navigate.mockRestore()
    await wrapper.get('.savebar .button-quiet').trigger('click')
    await nextTick()
    expect(document.activeElement?.id).toBe('sites-title')
    await wrapper.get('#new-site-button').trigger('click')
    await nextTick(); await nextTick()
    expect(document.activeElement?.id).toBe('site-id')
    wrapper.unmount()
  })

  it('moves through the site menu with one tab stop, type-ahead, Home/End and Escape', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.selectedSiteId = 'site-b'
    store.sites = [site({ id: 'site-a', name: 'Alpha' }), site({ id: 'site-b', name: 'Beta' }), site({ id: 'site-c', name: 'Bravo' })]
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    const trigger = wrapper.get('.site-trigger')
    ;(trigger.element as HTMLElement).focus()
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    const options = () => wrapper.findAll('.site-option')
    expect(document.activeElement).toBe(options()[1]!.element)
    expect(options().map((option) => option.attributes('tabindex'))).toEqual(['-1', '0', '-1'])
    await options()[1]!.trigger('keydown', { key: 'b' })
    expect(document.activeElement).toBe(options()[2]!.element)
    await options()[2]!.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(options()[0]!.element)
    await options()[0]!.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(options()[2]!.element)
    expect(options().map((option) => option.attributes('tabindex'))).toEqual(['-1', '-1', '0'])
    await options()[2]!.trigger('keydown', { key: 'Escape' })
    expect(wrapper.find('.site-menu').exists()).toBe(false)
    expect(document.activeElement).toBe(trigger.element)
    wrapper.unmount()
  })

  it('jumps to a site by its ID when the name cannot be typed with one key', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.selectedSiteId = 'archive'
    store.sites = [site({ id: 'archive', name: 'Archive' }), site({ id: 'notes', name: '笔记' }), site({ id: 'blog', name: '博客' })]
    const wrapper = mount(CommentManagementView, { attachTo: document.body })
    const trigger = wrapper.get('.site-trigger')
    ;(trigger.element as HTMLElement).focus()
    await trigger.trigger('keydown', { key: 'ArrowDown' })
    await nextTick()
    const options = () => wrapper.findAll('.site-option')
    await options()[0]!.trigger('keydown', { key: 'n' })
    expect(document.activeElement).toBe(options()[1]!.element)
    // A pause ends the typed prefix; a name still matches as before.
    await new Promise((resolve) => setTimeout(resolve, 550))
    await options()[1]!.trigger('keydown', { key: '博' })
    expect(document.activeElement).toBe(options()[2]!.element)
    wrapper.unmount()
  })

  it('keeps the server order of sites after creating one', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site({ id: 'b-site', name: 'Zed' }), site({ id: 'd-site', name: 'Alpha' })]; store.selectedSiteId = 'b-site'
    vi.spyOn(adminApi, 'createSite').mockResolvedValue(site({ id: 'c-site', name: 'Aardvark' }))
    vi.spyOn(adminApi, 'updateSite').mockImplementation(async (input) => site({ ...input, name: 'AAA' }))
    await store.saveSite(site({ id: 'c-site' }), true)
    expect(store.sites.map((item) => item.id)).toEqual(['b-site', 'c-site', 'd-site'])
    await store.saveSite(site({ id: 'd-site' }), false)
    expect(store.sites.map((item) => item.id)).toEqual(['b-site', 'c-site', 'd-site'])
  })

  it('keeps edits typed while a site save runs, with the save bar still showing them', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    let finish: ((value: SiteSummary) => void) | undefined
    vi.spyOn(adminApi, 'updateSite').mockImplementation(() => new Promise((resolve) => { finish = resolve }))
    const wrapper = mount(SiteManagementView, { attachTo: document.body })
    await wrapper.get('#site-name').setValue('第一次保存')
    await wrapper.get('.save-button').trigger('click')
    expect(wrapper.get('.save-button').attributes('aria-disabled')).toBe('true')
    expect(wrapper.get('.save-button').text()).toBe('保存中…')
    expect(wrapper.get('.savebar-status').text()).toBe('正在保存…')
    await wrapper.get('#site-name').setValue('保存时继续输入')
    finish?.(site({ name: '第一次保存', revision: 2 }))
    await flushPromises()
    expect((wrapper.get('#site-name').element as HTMLInputElement).value).toBe('保存时继续输入')
    expect(wrapper.find('.savebar').exists()).toBe(true)
    expect(store.dirtyView).toBe('sites')
    await wrapper.get('#site-name').setValue('第一次保存')
    expect(wrapper.find('.savebar').exists()).toBe(false)
    wrapper.unmount()
  })

  it('shows a field error on save, re-checks it on input and counts fixes live', async () => {
    const store = useAdminStore()
    store.authenticated = true; store.sites = [site()]; store.selectedSiteId = 'site-a'
    const update = vi.spyOn(adminApi, 'updateSite')
    const wrapper = mount(SiteManagementView, { attachTo: document.body })
    await wrapper.get('#site-url').setValue('not a url')
    await wrapper.get('#site-url').trigger('focusout')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    await wrapper.get('#site-placeholder').setValue('')
    await wrapper.get('.save-button').trigger('click')
    await nextTick()
    expect(update).not.toHaveBeenCalled()
    expect(wrapper.get('.savebar-status').text()).toBe('有 2 处需要修改')
    await wrapper.get('#site-url').setValue('https://blog.example.test')
    expect(wrapper.get('#site-url').attributes('aria-invalid')).toBe('false')
    expect(wrapper.get('.savebar-status').text()).toBe('有 1 处需要修改')
    await wrapper.get('#site-placeholder').setValue('写点什么')
    expect(wrapper.find('.field-error').exists()).toBe(false)
    expect(wrapper.get('.savebar-status').text()).toBe('有未保存的修改')
    wrapper.unmount()
  })

  it('offers 载入最新版本 or 继续编辑 when the settings were changed elsewhere', async () => {
    const store = useAdminStore(); store.authenticated = true
    const saved: CaptchaSettings = { provider: 'turnstile', turnstile: { sitekey: 'public', secret: '', secretSet: true }, cap: { instanceUrl: '', sitekey: '', secret: '', secretSet: false }, revision: 4 }
    store.captchaSettings = saved
    vi.spyOn(adminApi, 'saveCaptcha').mockRejectedValue(new ApiError(409, '验证设置已被其他会话更新'))
    const latest = vi.spyOn(adminApi, 'getCaptcha').mockResolvedValue({ ...saved, turnstile: { sitekey: 'newer', secret: '', secretSet: true }, revision: 5 })
    const wrapper = mount(SecurityView, { attachTo: document.body })
    await wrapper.get('#turnstile-sitekey').setValue('mine')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(store.captchaConflict).toBe(true)
    expect(wrapper.get('.notice-warn').text()).toContain('设置已在别处被修改。')
    expect(wrapper.get('.savebar-status').text()).toBe(saveFailedText('captcha', messages.settingsConflict))
    await wrapper.get('.notice-actions .button-quiet').trigger('click')
    await nextTick()
    expect(wrapper.find('.notice-actions').exists()).toBe(false)
    expect(document.activeElement?.id).toBe('security-title')
    expect((wrapper.get('#turnstile-sitekey').element as HTMLInputElement).value).toBe('mine')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    await wrapper.get('.notice-actions .button').trigger('click')
    expect(store.discardRequested).toBe(true)
    expect(store.discardCopy).toBe(messages.loadLatestCopy)
    store.resolveNavigation(true)
    await flushPromises()
    expect(latest).toHaveBeenCalledTimes(1)
    expect((wrapper.get('#turnstile-sitekey').element as HTMLInputElement).value).toBe('newer')
    expect(store.toastMessage).toBe(messages.latestLoaded)
    expect(store.dirtyView).toBeNull()
    wrapper.unmount()
  })

  it('announces both channels in one message and shows 正在发送… while a test is on its way', async () => {
    const store = useAdminStore(); store.authenticated = true; store.notificationSettings = notifications()
    vi.spyOn(adminApi, 'saveEmail').mockImplementation(async (settings) => ({ ...settings, revision: 3 }))
    vi.spyOn(adminApi, 'saveTelegram').mockImplementation(async (settings) => ({ ...settings, token: '', revision: 3 }))
    let sent: (() => void) | undefined
    const test = vi.spyOn(adminApi, 'testEmail').mockImplementation(() => new Promise((resolve) => { sent = () => resolve(undefined) }))
    const wrapper = mount(NotificationSettingsView, { attachTo: document.body })
    await wrapper.get('#email-user').setValue('changed')
    await wrapper.get('#telegram-token').setValue('new-token')
    await wrapper.get('.save-button').trigger('click')
    await flushPromises()
    expect(store.toastMessage).toBe(messages.notificationsSaved)
    expect(document.activeElement?.id).toBe('notifications-title')
    const button = wrapper.get('#email-test')
    ;(button.element as HTMLElement).focus()
    await button.trigger('click')
    await nextTick()
    const feedback = wrapper.get('#email-test + .feedback')
    expect(feedback.text()).toBe('正在发送…')
    expect(feedback.classes()).toContain('is-pending')
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(document.activeElement).toBe(button.element)
    await button.trigger('click')
    expect(test).toHaveBeenCalledTimes(1)
    sent?.()
    await flushPromises()
    expect(feedback.text()).toBe('测试邮件已发送')
    wrapper.unmount()
  })

  it('merges recipients without regard to case and keeps the first spelling', () => {
    expect(normalizeItems('email', ['Owner@Example.com', ' owner@example.com ', 'b@example.com'])).toEqual(['Owner@Example.com', 'b@example.com'])
    expect(rowIssue('email', ['Owner@Example.com', 'OWNER@example.com'], 1)).toEqual({ text: '与第 1 项重复，保存时合并', soft: true })
  })

  it('translates the new states, failures and warnings', () => {
    setAdminLocale('en')
    try {
      expect(translateAdminText('邮件设置保存失败：服务端暂时无法完成操作，数据没有被修改。')).toBe('Email settings could not be saved: The server could not complete the operation; no data was changed.')
      expect(translateAdminText('登录将在 1 分钟后过期。有未保存的修改时请先保存。')).toBe('Your session expires in 1 minute. Save any unsaved changes first.')
      expect(translateAdminText('已删除中有 2 条匹配')).toBe('2 matches in deleted')
      expect(translateAdminText('展开全文')).toBe('Show all')
      setAdminLocale('zh-Hant')
      expect(translateAdminText('Telegram 设置保存失败：设置已在别处被修改。')).toBe('Telegram 設定儲存失敗：設定已在別處被修改。')
      expect(translateAdminText('已发布中有 3 条匹配')).toBe('已發布中有 3 則符合')
    } finally { setAdminLocale('zh-CN') }
  })

  it('styles busy controls like disabled ones and adds the v20 edge-state rules', () => {
    const here = path.dirname(fileURLToPath(import.meta.url))
    const css = fs.readFileSync(path.join(here, 'style.css'), 'utf8')
    expect(css).toContain('[aria-disabled="true"] { cursor: not-allowed; }')
    expect(css).toContain('.button[aria-disabled="true"] { opacity: 0.38; }')
    expect(css).toMatch(/\.site-menu \{[^}]*overscroll-behavior: contain;/)
    expect(css).toMatch(/^\.setting \{[^}]*grid-template-columns: minmax\(var\(--label-w\), max-content\) minmax\(0, 1fr\);/m)
    expect(css).toMatch(/^\.rule \{[^}]*grid-template-columns: minmax\(var\(--label-w\), max-content\) minmax\(0, 1fr\);/m)
    expect(css).toMatch(/\.savebar-status \{[^}]*font-variant-numeric: tabular-nums;/)
    expect(css).toContain('border-radius: calc(var(--radius) + var(--savebar-pad));')
    expect(css).toContain('width: max(100%, 44px); height: max(100%, 44px);')
    expect(css).toMatch(/@media \(forced-colors: active\) \{[^@]*mark\.hit \{ outline: 1px solid CanvasText;/)
    expect(css).toContain('html.is-scroll-locked { overflow: hidden; }')
  })
})
