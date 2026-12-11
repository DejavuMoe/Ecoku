import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('./identity-store', () => ({
  loadVisitorIdentity: vi.fn(),
  saveVisitorIdentity: vi.fn(),
}))

import Ecoku from './ecoku'
import * as captcha from './captcha'
import * as smoji from './smoji'
import { resolveConfig } from './config'
import {
  loadVisitorIdentity,
  saveVisitorIdentity,
  type StoredVisitorIdentity,
} from './identity-store'
import { getMessages, zhCN } from './messages'

type RawComment = Record<string, unknown>

const regressionFormConfig = {
  emailRequired: true, websiteRequired: false, placeholder: zhCN.commentPlaceholder,
  captcha: { provider: 'off' as const, sitekey: '' },
  smoji: { enabled: true, manifestUrl: 'https://stickers.example/manifest.json' },
}
const regressionManifest: smoji.SmojiManifest = {
  version: 1,
  packs: [{ id: 'custom', label: 'Custom pack', items: [{ id: 'wave', label: 'Wave', src: 'https://stickers.example/wave.png' }] }],
}

const activeClients: Ecoku[] = []

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: unknown) => void
  const promise = new Promise<T>((onResolve, onReject) => { resolve = onResolve; reject = onReject })
  return { promise, resolve, reject }
}

function comment(id: number, parent: number, content: string, extra: RawComment = {}): RawComment {
  return {
    id,
    site_id: 'site-a',
    mark: 'article-a',
    parent,
    username: `Author ${id}`,
    content,
    deleted: false,
    created_at: `2026-08-12T0${Math.min(id, 9)}:00:00Z`,
    updated_at: `2026-08-12T0${Math.min(id, 9)}:00:00Z`,
    ...extra,
  }
}

function jsonResponse(status: number, data: unknown, message = 'ok'): Response {
  return new Response(JSON.stringify({ code: status, message, data }), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function listResponse(
  comments: RawComment[],
  options: {
    page?: number
    pageCount?: number
    total?: number
    commentTotal?: number
    formConfig?: {
      i18n?: 'zh-CN' | 'zh-Hant' | 'en'
      emailRequired: boolean
      websiteRequired: boolean
      placeholder: string
      defaultSort?: 'oldest' | 'newest'
      lengthLimit?: number
      emptyMessage?: string
      bloggerBadge?: string
      turnstileSitekey?: string
      bloggerProofEnabled?: boolean
      captcha?: { provider: 'off' | 'turnstile' | 'cap'; sitekey: string; instanceUrl?: string }
      smoji?: { enabled: boolean; manifestUrl: string; imageOrigin?: string }
    }
    timeZone?: string
  } = {},
): Response {
  return jsonResponse(200, {
    data: comments,
    total: options.total ?? comments.filter((item) => item.parent === 0).length,
    commentTotal: options.commentTotal ?? comments.length,
    page: options.page ?? 1,
    pageSize: 3,
    pageCount: options.pageCount ?? (comments.length > 0 ? 1 : 0),
    timeZone: options.timeZone ?? 'Asia/Shanghai',
    formConfig: options.formConfig ?? {
      emailRequired: true,
      websiteRequired: false,
      placeholder: zhCN.commentPlaceholder,
      defaultSort: 'newest',
      lengthLimit: 1000,
      emptyMessage: '还没有评论\n成为第一个留下评论的人。',
    },
  })
}

function createClient(
  fetchMock: typeof fetch,
  pageKey = 'article-a',
  options: { i18n?: 'zh-CN' | 'zh-Hant' | 'en' } = {},
): { client: Ecoku; container: HTMLElement } {
  vi.stubGlobal('fetch', fetchMock)
  const container = document.createElement('div')
  document.body.append(container)
  const client = new Ecoku({
    container,
    serverURL: 'https://comments.example/base/',
    siteId: 'site-a',
    pageKey,
    pageTitle: '测试文章',
    pageSize: 3,
    theme: 'light',
    ...options,
  })
  activeClients.push(client)
  return { client, container }
}

function setValue(control: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  control.value = value
  control.dispatchEvent(new Event('input', { bubbles: true }))
}

function fillIdentityAndContent(container: HTMLElement, content = 'Root submission'): HTMLFormElement {
  const form = container instanceof HTMLFormElement ? container : container.querySelector<HTMLFormElement>('.ecoku-composer')!
  setValue(form.querySelector<HTMLInputElement>('input[type="text"]')!, 'Guest')
  setValue(form.querySelector<HTMLInputElement>('input[type="email"]')!, 'guest@example.com')
  setValue(form.querySelector<HTMLInputElement>('input[type="url"]')!, 'https://guest.example/profile')
  setValue(form.querySelector<HTMLTextAreaElement>('.ecoku-textarea')!, content)
  return form
}

async function submitForm(form: HTMLFormElement): Promise<void> {
  form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
  await Promise.resolve()
}

beforeEach(() => {
  document.body.replaceChildren()
  vi.mocked(loadVisitorIdentity).mockReset().mockResolvedValue(null)
  vi.mocked(saveVisitorIdentity).mockReset().mockResolvedValue(true)
})

afterEach(() => {
  for (const client of activeClients.splice(0)) client.destroy()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('approved production comment surface', () => {
  it('supports three locales and rejects an unknown SDK override', () => {
    const base = { container: document.createElement('div'), serverURL: 'https://example.test', siteId: 'blog', pageKey: '/' }
    for (const i18n of ['zh-CN', 'zh-Hant', 'en'] as const) expect(resolveConfig({ ...base, i18n }).i18n).toBe(i18n)
    expect(() => resolveConfig({ ...base, i18n: 'fr' as never })).toThrow(/i18n/)
  })
  it('validates the explicit container, server, site, page, page size, and theme contract', () => {
    const container = document.createElement('div')
    document.body.append(container)
    const valid = {
      container,
      serverURL: 'https://comments.example/',
      siteId: 'site-a',
      pageKey: 'article-a',
    }
    expect(resolveConfig(valid).serverURL).toBe('https://comments.example/')
    expect(resolveConfig({ ...valid, serverURL: undefined, apiBaseUrl: 'https://legacy.example' }).serverURL).toBe('https://legacy.example/')
    expect(() => resolveConfig({ ...valid, container: '#missing' })).toThrow(/container/)
    expect(() => resolveConfig({ ...valid, serverURL: 'ftp://comments.example' })).toThrow(/serverURL/)
    expect(() => resolveConfig({ ...valid, siteId: 'bad site' })).toThrow(/siteId/)
    expect(() => resolveConfig({ ...valid, pageKey: '  ' })).toThrow(/pageKey/)
    expect(() => resolveConfig({ ...valid, pageSize: 101 })).toThrow(/pageSize/)
    expect(() => resolveConfig({ ...valid, theme: 'neon' as 'light' })).toThrow(/theme/)
    expect(resolveConfig(valid).cssURL).toBe('')
    expect(resolveConfig({ ...valid, cssURL: 'none' }).cssURL).toBe('none')
    expect(resolveConfig({ ...valid, cssURL: 'https://cdn.example/theme.css' }).cssURL).toBe('https://cdn.example/theme.css')
    expect(() => resolveConfig({ ...valid, cssURL: 'javascript:alert(1)' })).toThrow(/cssURL/)
  })

  it('renders the approved form without explanatory prompt copy', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([])))
    await client.init()

    expect(Array.from(container.querySelectorAll('.ecoku-field-label')).map((label) => label.textContent))
      .toEqual(['昵称', '邮箱', '网址'])
    expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.required).toBe(true)
    expect(container.querySelector<HTMLInputElement>('input[type="email"]')?.required).toBe(true)
    expect(container.querySelector<HTMLInputElement>('input[type="url"]')?.required).toBe(false)
    expect(container.querySelector<HTMLInputElement>('input[type="url"]')?.placeholder).toBe('')
    expect(container.querySelector('.ecoku-identity-requirements')).toBeNull()
    expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.placeholder)
      .toBe(zhCN.commentPlaceholder)
    expect(container.querySelector('.ecoku-composer-guidance')).toBeNull()
    expect(container.querySelector('.ecoku-comments style')).not.toBeNull()
    expect(container.querySelector('.ecoku-loading-state')).toBeNull()
  })

  it.each([undefined, null])('BUG-004 rejects a missing JavaScript siteId (%s) before mounting or fetching', async (siteId) => {
    const fetchMock = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetchMock)
    const container = document.createElement('div')
    const client = new Ecoku({ container, serverURL: 'https://comments.example', siteId: siteId as never, pageKey: '/' })
    activeClients.push(client)
    await expect(client.init()).rejects.toThrow('Ecoku: siteId is invalid.')
    expect(client.isInitialized()).toBe(false)
    expect(container.childElementCount).toBe(0)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('skips injected styles when cssURL is none', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(listResponse([])))
    const container = document.createElement('div')
    document.body.append(container)
    const client = new Ecoku({
      container,
      serverURL: 'https://comments.example/base/',
      siteId: 'site-a',
      pageKey: 'article-a',
      cssURL: 'none',
    })
    activeClients.push(client)
    await client.init()
    expect(container.querySelector('.ecoku-comments style')).toBeNull()
    expect(container.querySelector('.ecoku-composer')).not.toBeNull()
  })

  it('applies site-configured optional email, required website, and custom placeholder to validation and submission', async () => {
    const posts: Record<string, unknown>[] = []
    const formConfig = {
      emailRequired: false,
      websiteRequired: true,
      placeholder: '说说你对这篇文章的看法',
      defaultSort: 'oldest' as const,
      lengthLimit: 321,
      emptyMessage: '暂时没有评论',
    }
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return jsonResponse(201, { id: 41 }, 'submitted')
      }
      return listResponse([], { formConfig })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()

    const nickname = container.querySelector<HTMLInputElement>('input[type="text"]')!
    const email = container.querySelector<HTMLInputElement>('input[type="email"]')!
    const website = container.querySelector<HTMLInputElement>('input[type="url"]')!
    const content = container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')!
    const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
    expect(email.required).toBe(false)
    expect(website.required).toBe(true)
    expect(content.placeholder).toBe(formConfig.placeholder)
    expect(container.querySelector('.ecoku-identity-requirements')).toBeNull()
    expect(content.maxLength).toBe(642)
    expect(container.textContent).toContain('暂时没有评论')

    setValue(nickname, 'Guest')
    setValue(content, 'Configured submission')
    setValue(email, 'not-an-email')
    setValue(website, 'https://guest.example/profile')
    await submitForm(form)
    expect(container.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.emailInvalid)

    setValue(email, '')
    setValue(website, '')
    await submitForm(form)
    expect(container.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.websiteRequiredInvalid)

    setValue(website, 'https://guest.example/profile')
    await submitForm(form)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      siteId: 'site-a',
      mark: 'article-a',
      pageTitle: '测试文章',
      username: 'Guest',
      url: 'https://guest.example/profile',
      content: 'Configured submission',
      parent: 0,
    })
  })

  it('falls back to the approved comment placeholder when a response contains an empty or oversized value', async () => {
    for (const placeholder of ['   ', '字'.repeat(81)]) {
      const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([], {
        formConfig: { emailRequired: true, websiteRequired: false, placeholder },
      })))
      await client.init()
      expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.placeholder)
        .toBe(zhCN.commentPlaceholder)
      client.destroy()
    }
  })

  it('renders approved roots and descendants beyond three levels with capped visual indentation', async () => {
    const comments = [
      comment(1, 0, 'root'),
      comment(2, 1, 'child'),
      comment(3, 2, 'grandchild'),
      comment(4, 3, 'great-grandchild'),
      comment(5, 4, 'semantic level five'),
      comment(6, 5, 'semantic level six'),
    ]
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments))
    const { client, container } = createClient(fetchMock)
    await client.init()

    const rows = container.querySelectorAll<HTMLElement>('.ecoku-comment-row')
    expect(rows).toHaveLength(6)
    expect(container.textContent).toContain('semantic level six')
    expect(rows[5]?.parentElement?.getAttribute('aria-level')).toBe('6')
    expect(rows[5]?.style.getPropertyValue('--ecoku-depth')).toBe('3')
    const replyTarget = rows[5]?.parentElement?.querySelector<HTMLAnchorElement>('.ecoku-reply-context')
    expect(replyTarget?.textContent).toBe('@Author 5')
    expect(replyTarget?.getAttribute('href')).toBe('#ecoku-comment-5')
    expect(replyTarget?.title).toBe(zhCN.replyTarget)
    expect(rows[5]?.querySelectorAll('.ecoku-text-action')).toHaveLength(1)
    expect(rows[5]?.querySelector('.ecoku-comment-meta .ecoku-text-action')?.textContent).toBe(zhCN.reply)
    expect(rows[5]?.querySelector('.ecoku-comment-actions')).toBeNull()
    const requestURL = new URL(String(fetchMock.mock.calls[0]?.[0]))
    expect(requestURL.searchParams.has('sort')).toBe(false)
  })

  it('orders composer actions, previews Smoji safely, and closes the picker on an outside click', async () => {
    const manifestUrl = 'https://static.example.test/smoji.json'
    const marker = '![smoji:挥手](https://static.example.test/wave.webp)'
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input) === manifestUrl) {
        return new Response(JSON.stringify({
          version: 1,
          packs: [{ id: 'demo', label: '示例', items: [{ id: 'wave', label: '挥手', src: './wave.webp' }] }],
        }), { status: 200, headers: { 'content-type': 'application/json' } })
      }
      return listResponse([], {
        formConfig: {
          emailRequired: false,
          websiteRequired: false,
          placeholder: '评论',
          smoji: { enabled: true, manifestUrl },
        },
      })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
    const labels = Array.from(form.querySelectorAll<HTMLButtonElement>('.ecoku-composer-end > button, .ecoku-composer-end > .ecoku-smoji-control > button'))
      .map((button) => button.textContent)
    expect(labels).toEqual(['表情', '预览', '发布'])

    const textarea = form.querySelector<HTMLTextAreaElement>('textarea')!
    setValue(textarea, `正文 ${marker}`)
    form.querySelector<HTMLButtonElement>('.ecoku-preview-trigger')!.click()
    expect(form.querySelector<HTMLImageElement>('.ecoku-composer-preview img')?.alt).toBe('[表情：挥手]')

    form.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!.click()
    await vi.waitFor(() => expect(form.querySelectorAll('.ecoku-smoji-item')).toHaveLength(1))
    const panel = form.querySelector<HTMLElement>('.ecoku-smoji-panel')!
    expect(panel.hidden).toBe(false)
    expect(panel.getAttribute('role')).toBe('dialog')
    const tab = panel.querySelector<HTMLElement>('[role=tab]')!
    expect(document.getElementById(tab.getAttribute('aria-controls')!)?.getAttribute('aria-labelledby')).toBe(tab.id)
    panel.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(panel.hidden).toBe(true)
    expect(document.activeElement).toBe(form.querySelector('.ecoku-smoji-trigger'))
    form.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!.click()
    form.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
    expect(panel.hidden).toBe(true)
    expect(textarea.value).toContain(marker)
    form.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!.click()
    // A pointer press alone (the start of a text selection or a scroll) keeps the panel open;
    // only a completed click outside closes it.
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(panel.hidden).toBe(false)
    document.body.click()
    expect(panel.hidden).toBe(true)
    expect(form.querySelector('.ecoku-smoji-trigger')?.getAttribute('aria-expanded')).toBe('false')
  })

  it('keeps fold controls after the timestamp and hides reply while collapsed', async () => {
    const comments = [
      comment(1, 0, 'root'),
      comment(2, 1, 'child'),
      comment(3, 0, 'leaf root'),
    ]
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments, {
      timeZone: 'Asia/Singapore',
    })))
    await client.init()

    const parent = container.querySelector<HTMLElement>('[data-comment-id="1"]')!
    const leaf = container.querySelector<HTMLElement>('[data-comment-id="3"]')!
    const collapse = parent.querySelector<HTMLButtonElement>('.ecoku-collapse-button')!
    const timeLink = parent.querySelector<HTMLAnchorElement>('.ecoku-comment-time')!
    const reply = parent.querySelector<HTMLButtonElement>('.ecoku-reply-action')!
    expect(leaf.querySelector('.ecoku-collapse-button')).toBeNull()
    expect(leaf.querySelector('.ecoku-collapse-placeholder')).toBeNull()
    expect(timeLink.nextElementSibling).toBe(collapse)
    expect(collapse.textContent).toBe('[-]')
    expect(collapse.getAttribute('aria-expanded')).toBe('true')
    expect(collapse.getAttribute('aria-label')).toBe(zhCN.collapse)
    expect(timeLink.textContent).toBe('2026-08-12 09:00')
    expect(timeLink.title).toBe('Asia/Singapore UTC+8')
    expect(timeLink.getAttribute('aria-label')).toBe('2026-08-12 09:00, Asia/Singapore UTC+8')
    expect(reply.hidden).toBe(false)
    collapse.click()
    expect(collapse.textContent).toBe('[+]')
    expect(collapse.getAttribute('aria-expanded')).toBe('false')
    expect(collapse.getAttribute('aria-label')).toBe(zhCN.expand)
    expect(reply.hidden).toBe(true)
    expect(parent.querySelector('.ecoku-folded-summary')?.textContent).toBe('已折叠 1 条回复')
    expect(parent.parentElement?.querySelector<HTMLElement>('.ecoku-children')?.hidden).toBe(true)
  })

  it('offers no reply on comments at the deepest level the server accepts', async () => {
    // Seventeen levels: the root is depth zero and comment 17 sits at depth 16.
    const comments = Array.from({ length: 17 }, (_, index) => comment(index + 1, index, `level ${index}`))
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments)))
    await client.init()

    const replyOn = (id: number) => container.querySelector(`[data-comment-id="${id}"] > .ecoku-comment-row .ecoku-reply-action`)
    expect(replyOn(16)).not.toBeNull()
    expect(replyOn(17)).toBeNull()
    expect(container.querySelector('[data-comment-id="17"]')?.getAttribute('aria-level')).toBe('17')
  })

  it('shows a blogger badge after matching nicknames and hides it when the mark is empty', async () => {
    const comments = [
      comment(1, 0, 'blogger note', { username: 'Dejavu Moe', url: 'https://blog.example.test/', isBlogger: true }),
      comment(2, 0, 'guest note', { username: '访客', isBlogger: false }),
    ]
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments, {
      formConfig: {
        emailRequired: true,
        websiteRequired: false,
        placeholder: zhCN.commentPlaceholder,
        bloggerBadge: '[OP]',
      },
    }))
    const { client, container } = createClient(fetchMock)
    await client.init()

    const blogger = container.querySelector('[data-comment-id="1"]')!
    const guest = container.querySelector('[data-comment-id="2"]')!
    expect(blogger.querySelector('.ecoku-comment-author')?.textContent).toBe('Dejavu Moe')
    expect(blogger.querySelector('.ecoku-blogger-badge')?.textContent).toBe('[OP]')
    expect(guest.querySelector('.ecoku-blogger-badge')).toBeNull()

    fetchMock.mockResolvedValue(listResponse(comments, {
      formConfig: {
        emailRequired: true,
        websiteRequired: false,
        placeholder: zhCN.commentPlaceholder,
        bloggerBadge: '',
      },
    }))
    await client.reload()
    expect(container.querySelector('.ecoku-blogger-badge')).toBeNull()
  })

  it('lets a blogger submit only a passphrase and does not store it as visitor identity', async () => {
    const restore = deferred<StoredVisitorIdentity | null>()
    vi.mocked(loadVisitorIdentity).mockReturnValue(restore.promise)
    const posts: Record<string, unknown>[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return jsonResponse(201, { id: 12, isBlogger: true }, 'submitted')
      }
      return listResponse([], {
        formConfig: {
          emailRequired: true,
          websiteRequired: false,
          placeholder: zhCN.commentPlaceholder,
          bloggerProofEnabled: true,
        },
      })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
    // Programmatic prefill emits no edit event: success itself must invalidate restoration.
    container.querySelector<HTMLInputElement>('input[type="text"]')!.value = 'correct-horse-battery'
    setValue(container.querySelector<HTMLTextAreaElement>('.ecoku-composer .ecoku-textarea')!, 'Blogger note')
    await submitForm(form)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({
      username: 'correct-horse-battery',
      content: 'Blogger note',
    })
    expect(posts[0]).not.toHaveProperty('email')
    expect(posts[0]).not.toHaveProperty('url')
    expect(saveVisitorIdentity).not.toHaveBeenCalled()
    await vi.waitFor(() => {
      expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('')
      expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.disabled).toBe(false)
    })
    restore.resolve({ username: 'Old Guest', email: 'old@example.com', url: '' })
    await restore.promise
    expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('')
    expect(container.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe('')
    expect(saveVisitorIdentity).not.toHaveBeenCalled()
  })

  it('keeps the reply identity grid visible when only a passphrase-like nickname is filled', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(listResponse(
      [comment(1, 0, 'existing root')],
      {
        formConfig: {
          emailRequired: true,
          websiteRequired: false,
          placeholder: zhCN.commentPlaceholder,
          bloggerProofEnabled: true,
        },
      },
    ))
    const { client, container } = createClient(fetchMock)
    await client.init()
    setValue(container.querySelector<HTMLInputElement>('.ecoku-composer input[type="text"]')!, 'correct-horse-battery')
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-text-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    expect(reply.querySelector<HTMLElement>('.ecoku-reply-identity-grid')?.hidden).toBe(false)
  })

  it('renders a 52-comment fixture with complete one-to-six-level semantics and the approved count-only heading', async () => {
    const comments: RawComment[] = [comment(1, 0, 'root level one')]
    for (let id = 2; id <= 6; id += 1) comments.push(comment(id, id - 1, `nested level ${id}`))
    for (let id = 7; id <= 52; id += 1) comments.push(comment(id, 0, `root fixture ${id}`))
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments, {
      total: 47,
      commentTotal: 52,
    })))
    await client.init()

    expect(container.querySelectorAll('.ecoku-comment-row')).toHaveLength(52)
    expect(container.querySelector('.ecoku-section-title')?.textContent).toBe('52 条评论')
    expect(container.querySelector('.ecoku-section-heading')?.textContent).not.toContain('讨论')
    const composer = container.querySelector('.ecoku-composer')
    const heading = container.querySelector('.ecoku-section-heading')
    expect(composer).not.toBeNull()
    expect(heading).not.toBeNull()
    expect(composer!.compareDocumentPosition(heading!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(container.querySelector('.ecoku-composer-footer')?.firstElementChild?.classList.contains('ecoku-character-count')).toBe(true)
    expect(container.querySelector('.ecoku-composer .ecoku-primary-button')?.textContent).toBe('发布')
    expect(container.querySelector('[data-depth="6"]')?.getAttribute('aria-level')).toBe('6')
  })

  it('uses a themed keyboard-operable sorter with the approved labels and reloads newest comments', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(listResponse([comment(1, 0, 'root')]))
    const { client, container } = createClient(fetchMock)
    await client.init()

    expect(container.querySelector('select')).toBeNull()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    expect(trigger.textContent).toContain(zhCN.sortNewest)
    trigger.click()
    const oldest = Array.from(container.querySelectorAll<HTMLButtonElement>('.ecoku-sort-option'))
      .find((option) => option.textContent === zhCN.sortOldest)!
    oldest.click()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.get('sort')).toBe('oldest')
    expect(trigger.textContent).toContain(zhCN.sortOldest)
    expect(trigger.getAttribute('aria-expanded')).toBe('false')
  })

  it('applies the server locale to the whole public surface and keeps custom copy intact', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([], {
      formConfig: {
        i18n: 'en', emailRequired: true, websiteRequired: false,
        placeholder: zhCN.commentPlaceholder, emptyMessage: 'No custom comments yet',
        defaultSort: 'oldest', lengthLimit: 1000,
      },
    })))
    await client.init()

    expect(container.querySelector('.ecoku-comments')?.getAttribute('lang')).toBe('en')
    expect(container.querySelector('.ecoku-comment-section')?.getAttribute('aria-label')).toBe('Comments')
    expect(container.querySelector('.ecoku-sort-option[data-sort="newest"]')?.textContent).toBe('Newest')
    expect(container.querySelector('.ecoku-sort-option[data-sort="oldest"]')?.textContent).toBe('Oldest')
    expect(container.querySelector<HTMLTextAreaElement>('.ecoku-textarea')?.placeholder).toBe('Write a plain-text comment')
    expect(container.querySelector('.ecoku-empty-state')?.textContent).toContain('No custom comments yet')
  })

  it('lets the SDK i18n option override the site language for copy, lang and the challenge widget', async () => {
    const mount = vi.spyOn(captcha, 'mountChallenge').mockResolvedValue(null)
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([], {
      formConfig: {
        i18n: 'en', emailRequired: true, websiteRequired: false,
        placeholder: zhCN.commentPlaceholder, emptyMessage: '还没有评论\n成为第一个留下评论的人。',
        captcha: { provider: 'cap', sitekey: 'cap-site', instanceUrl: 'https://cap.example' },
      },
    })), 'article-a', { i18n: 'zh-Hant' })
    await client.init()

    expect(container.querySelector('.ecoku-comments')?.getAttribute('lang')).toBe('zh-Hant')
    expect(container.querySelector('.ecoku-composer .ecoku-primary-button')?.textContent).toBe('發布')
    expect(container.querySelector('.ecoku-empty-state')?.textContent).toBe('還沒有評論\n成為第一個留下評論的人。')
    await vi.waitFor(() => expect(mount).toHaveBeenCalled())
    expect(mount.mock.calls.every(call => call[3] === 'zh-Hant')).toBe(true)
  })

  it('writes the SDK language into the first-paint and failure copy before any site config arrives', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(500, null)), 'article-a', { i18n: 'en' })
    await client.init().catch(() => undefined)

    await vi.waitFor(() => expect(container.querySelector<HTMLElement>('.ecoku-service-error')?.hidden).toBe(false))
    expect(container.querySelector('.ecoku-service-error h3')?.textContent).toBe('Comments are temporarily unavailable')
    expect(container.querySelector('.ecoku-service-error button')?.textContent).toBe('Reload')
    // The count heading stays empty until a list has loaded, so a failure never claims "No comments".
    expect(container.querySelector('.ecoku-section-title')?.textContent).toBe('')
    expect(container.querySelector('.ecoku-pagination')?.textContent).toContain('Next ›')
  })

  it('localizes the default blogger badge and the reply action, but keeps a custom badge as written', async () => {
    const comments = [comment(1, 0, 'note', { username: 'Owner', isBlogger: true })]
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments, {
      formConfig: { i18n: 'zh-Hant', emailRequired: true, websiteRequired: false, placeholder: zhCN.commentPlaceholder, bloggerBadge: '[博主]' },
    }))
    const { client, container } = createClient(fetchMock, 'article-a', { i18n: 'en' })
    await client.init()
    expect(container.querySelector('.ecoku-blogger-badge')?.textContent).toBe('[Blogger]')
    expect(container.querySelector('.ecoku-reply-action')?.textContent).toBe('Reply')

    fetchMock.mockResolvedValue(listResponse(comments, {
      formConfig: { i18n: 'zh-Hant', emailRequired: true, websiteRequired: false, placeholder: zhCN.commentPlaceholder, bloggerBadge: '[OP]' },
    }))
    await client.reload()
    expect(container.querySelector('.ecoku-blogger-badge')?.textContent).toBe('[OP]')
  })

  it('uses Traditional Chinese for every reply action', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([comment(1, 0, 'note')], {
      formConfig: { i18n: 'zh-Hant', emailRequired: true, websiteRequired: false, placeholder: zhCN.commentPlaceholder },
    })))
    await client.init()
    expect(container.querySelector('.ecoku-reply-action')?.textContent).toBe('回覆')
  })

  it('renders hostile content only as text and never renders private response fields', async () => {
    const hostile = '<script>window.__ecoku_xss = true</script>\n**not markdown**'
    const comments = [
      comment(1, 0, hostile, {
        email: 'private@example.com',
        management_key: 'private-management-key',
      }),
    ]
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments, { commentTotal: 1 })))
    await client.init()

    const copy = container.querySelector('.ecoku-comment-copy p')
    expect(copy?.textContent).toBe(hostile)
    expect(copy?.querySelector('script')).toBeNull()
    expect(container.textContent).not.toContain('private@example.com')
    expect(container.textContent).not.toContain('private-management-key')
  })

  it('renders a fixed tombstone with descendants and no reply entry on the tombstone', async () => {
    const comments = [
      comment(1, 0, 'deleted secret', {
        deleted: true,
        username: 'Deleted Private Author',
        url: 'https://deleted.example/private',
      }),
      comment(2, 1, 'surviving child'),
    ]
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments)))
    await client.init()

    const tombstone = container.querySelector<HTMLElement>('[data-comment-id="1"]')!
    const tombstoneRow = tombstone.firstElementChild as HTMLElement
    expect(tombstoneRow.textContent).toContain(zhCN.deletedBody)
    expect(tombstoneRow.textContent).not.toContain('deleted secret')
    expect(tombstoneRow.textContent).not.toContain('Deleted Private Author')
    expect(tombstoneRow.querySelector('.ecoku-text-action')).toBeNull()
    expect(container.textContent).toContain('surviving child')
  })

  it('accepts only safe author websites and applies the approved relationship attributes', async () => {
    const comments = [
      comment(1, 0, 'safe link', { url: 'https://author.example/profile' }),
      comment(2, 0, 'unsafe link', { url: 'javascript:alert(1)' }),
    ]
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse(comments)))
    await client.init()

    const safeAuthor = container.querySelector<HTMLAnchorElement>('[data-comment-id="1"] .ecoku-comment-author')!
    expect(safeAuthor.href).toBe('https://author.example/profile')
    expect(new Set(safeAuthor.rel.split(/\s+/))).toEqual(new Set(['nofollow', 'ugc', 'noopener', 'noreferrer']))
    expect(safeAuthor.target).toBe('_blank')
    expect(container.querySelector('[data-comment-id="2"] a.ecoku-comment-author')).toBeNull()
    expect(container.querySelector('.ecoku-comment-permalink')).toBeNull()
    expect(container.textContent).not.toContain('链接')
  })

  it('submits root comments and replies with the exact public API fields', async () => {
    const posts: Record<string, unknown>[] = []
    const initialComments = [comment(1, 0, 'existing root')]
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return jsonResponse(201, { id: posts.length + 10 }, 'submitted')
      }
      return listResponse(initialComments)
    })
    const { client, container } = createClient(fetchMock)
    await client.init()

    await submitForm(fillIdentityAndContent(container))
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-text-action')).not.toBeNull())
    expect(posts[0]).toEqual({
      siteId: 'site-a',
      mark: 'article-a',
      pageTitle: '测试文章',
      username: 'Guest',
      email: 'guest@example.com',
      url: 'https://guest.example/profile',
      content: 'Root submission',
      parent: 0,
    })

    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted))
    container.querySelector<HTMLButtonElement>('.ecoku-text-action')!.click()
    const replyContent = container.querySelector<HTMLTextAreaElement>('.ecoku-reply-composer textarea')!
    setValue(replyContent, 'Nested reply')
    await submitForm(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!)
    await vi.waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]?.parent).toBe(1)
    expect(posts[1]?.content).toBe('Nested reply')
  })

  it('opens an inline reply identity form instead of redirecting an unidentified visitor to the root composer', async () => {
    const { client, container } = createClient(
      vi.fn<typeof fetch>().mockResolvedValue(listResponse([comment(1, 0, 'existing root')])),
    )
    await client.init()

    const rootNickname = container.querySelector<HTMLInputElement>('.ecoku-composer input[type="text"]')!
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-text-action')!.click()

    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    const replyGrid = reply.querySelector<HTMLElement>('.ecoku-reply-identity-grid')!
    const replyNickname = reply.querySelector<HTMLInputElement>('input[type="text"]')!
    expect(replyGrid.hidden).toBe(false)
    expect(document.activeElement).toBe(replyNickname)
    expect(rootNickname.value).toBe('')
    expect(container.querySelector('.ecoku-root-identity-error')).toBeNull()
    expect(reply.textContent).not.toContain('回复 Author 1')
    expect(reply.querySelector('.ecoku-reply-heading')).toBeNull()
    expect(reply.querySelector('.ecoku-reply-identity-summary')).toBeNull()
    expect(reply.querySelector('.ecoku-identity-change')).toBeNull()
    expect(reply.querySelector('.ecoku-primary-button')?.textContent).toBe(zhCN.submitReply)
    expect(Number(reply.querySelector('textarea')?.rows)).toBe(7)
    expect(Number(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.rows)).toBe(7)
    expect(reply.classList.contains('ecoku-composer')).toBe(true)
    expect(reply.querySelector('.ecoku-identity-grid')).not.toBeNull()
    expect(reply.querySelector('.ecoku-message-field textarea')).not.toBeNull()
    expect(reply.querySelector('.ecoku-composer-footer')?.firstElementChild?.classList.contains('ecoku-character-count')).toBe(true)
    expect(Array.from(reply.querySelectorAll<HTMLButtonElement>('.ecoku-composer-end button')).map((button) => button.textContent))
      .toEqual(['表情', '预览', zhCN.cancel, zhCN.submitReply])
  })

  it('submits an inline reply with the identity entered beside that reply and remembers it after success', async () => {
    const persistence = deferred<boolean>()
    vi.mocked(saveVisitorIdentity).mockReturnValue(persistence.promise)
    const posts: Record<string, unknown>[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)) as Record<string, unknown>)
        return jsonResponse(201, { id: 2 }, 'submitted')
      }
      return listResponse([comment(1, 0, 'existing root')])
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-text-action')!.click()

    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    setValue(reply.querySelector<HTMLInputElement>('input[type="text"]')!, 'Reply Guest')
    setValue(reply.querySelector<HTMLInputElement>('input[type="email"]')!, 'reply@example.com')
    setValue(reply.querySelector<HTMLInputElement>('input[type="url"]')!, 'https://reply.example/profile')
    setValue(reply.querySelector<HTMLTextAreaElement>('textarea')!, 'Inline reply')
    await submitForm(reply)

    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toEqual({
      siteId: 'site-a',
      mark: 'article-a',
      pageTitle: '测试文章',
      username: 'Reply Guest',
      email: 'reply@example.com',
      url: 'https://reply.example/profile',
      content: 'Inline reply',
      parent: 1,
    })
    await vi.waitFor(() => {
      expect(saveVisitorIdentity).toHaveBeenCalledWith(
        'https://comments.example/base/',
        'site-a',
        { username: 'Reply Guest', email: 'reply@example.com', url: 'https://reply.example/profile' },
      )
    })
    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.replySubmitted))
    expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    persistence.reject(new Error('storage unavailable'))
    await persistence.promise.catch(() => {})
    expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.replySubmitted)
    expect(container.querySelector('.ecoku-form-error')?.textContent).toBe('')
  })

  it('reuses a valid stored identity in the inline reply composer without displaying private fields', async () => {
    vi.mocked(loadVisitorIdentity).mockResolvedValue({
      username: 'Returning Guest',
      email: 'returning@example.com',
      url: 'https://returning.example/profile',
    })
    const { client, container } = createClient(
      vi.fn<typeof fetch>().mockResolvedValue(listResponse([comment(1, 0, 'existing root')])),
    )
    await client.init()
    await vi.waitFor(() => {
      expect(container.querySelector<HTMLInputElement>('.ecoku-composer input[type="text"]')?.value)
        .toBe('Returning Guest')
    })

    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-text-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    expect(reply.querySelector<HTMLElement>('.ecoku-reply-identity-grid')?.hidden).toBe(true)
    expect(reply.querySelector('.ecoku-reply-identity-summary')).toBeNull()
    expect(reply.querySelector('.ecoku-identity-change')).toBeNull()
    expect(reply.textContent).not.toContain('以 Returning Guest 回复')
    expect(reply.textContent).not.toContain('更换')
    expect(document.activeElement).toBe(reply.querySelector('textarea'))
  })

  it('prevents duplicate submissions while the first request is unresolved', async () => {
    let resolvePost: ((response: Response) => void) | undefined
    let postCalls = 0
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        postCalls += 1
        return new Promise<Response>((resolve) => { resolvePost = resolve })
      }
      return Promise.resolve(listResponse([]))
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container)
    await submitForm(form)
    expect(container.querySelector<HTMLInputElement>('input[type="email"]')?.disabled).toBe(true)
    expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.disabled).toBe(true)
    await submitForm(form)
    expect(postCalls).toBe(1)
    resolvePost?.(jsonResponse(201, { id: 9 }))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-primary-button')?.textContent).toBe(zhCN.submitComment))
  })

  it('announces submission success before a slow refresh and keeps duplicate protection active', async () => {
    const persistence = deferred<boolean>()
    vi.mocked(saveVisitorIdentity).mockReturnValue(persistence.promise)
    let listCalls = 0
    let resolveRefresh: ((response: Response) => void) | undefined
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) return Promise.resolve(jsonResponse(201, { id: 20 }))
      listCalls += 1
      if (listCalls === 1) return Promise.resolve(listResponse([]))
      return new Promise<Response>((resolve) => { resolveRefresh = resolve })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container, 'Slow refresh submission')
    await submitForm(form)
    await vi.waitFor(() => expect(resolveRefresh).toBeTypeOf('function'))
    expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted)
    expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')?.value).toBe('')
    form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    const postCalls = fetchMock.mock.calls.filter(([input]) => new URL(String(input)).pathname.endsWith('/api/comment/submit'))
    expect(postCalls).toHaveLength(1)
    resolveRefresh?.(listResponse([]))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-primary-button')?.textContent).toBe(zhCN.submitComment))
    persistence.resolve(false)
    await persistence.promise
    expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted)
    expect(container.querySelector('.ecoku-form-error')?.textContent).toBe('')
  })

  it('queues newer identity saves without delaying submission success or stopping after a failed save', async () => {
    const firstSave = deferred<boolean>()
    vi.mocked(saveVisitorIdentity).mockReturnValueOnce(firstSave.promise)
    const posts: Record<string, unknown>[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)))
        return jsonResponse(201, { id: posts.length })
      }
      return listResponse([])
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container, 'First submission')
    const content = form.querySelector<HTMLTextAreaElement>('textarea')!
    await submitForm(form)
    await vi.waitFor(() => {
      expect(saveVisitorIdentity).toHaveBeenCalledTimes(1)
      expect(content.disabled).toBe(false)
      expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted)
    })
    const newerIdentity = { username: 'New Guest', email: 'new@example.com', url: 'https://new.example/' }
    setValue(form.querySelector<HTMLInputElement>('input[type="text"]')!, newerIdentity.username)
    setValue(form.querySelector<HTMLInputElement>('input[type="email"]')!, newerIdentity.email)
    setValue(form.querySelector<HTMLInputElement>('input[type="url"]')!, newerIdentity.url)
    setValue(content, 'Second submission')
    await submitForm(form)
    await vi.waitFor(() => {
      expect(posts).toHaveLength(2)
      expect(content.value).toBe('')
      expect(content.disabled).toBe(false)
      expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted)
    })
    expect(saveVisitorIdentity).toHaveBeenCalledTimes(1)
    expect(saveVisitorIdentity).toHaveBeenLastCalledWith(
      'https://comments.example/base/', 'site-a',
      { username: 'Guest', email: 'guest@example.com', url: 'https://guest.example/profile' },
    )
    setValue(form.querySelector<HTMLInputElement>('input[type="text"]')!, 'Unsubmitted edit')
    firstSave.reject(new Error('first save failed'))
    await vi.waitFor(() => expect(saveVisitorIdentity).toHaveBeenCalledTimes(2))
    expect(saveVisitorIdentity).toHaveBeenLastCalledWith('https://comments.example/base/', 'site-a', newerIdentity)
    expect(form.querySelector('.ecoku-form-error')?.textContent).toBe('')
  })

  it.each([
    [400, zhCN.submit400],
    [403, zhCN.submit403],
    [413, zhCN.submit413],
    [422, zhCN.submit422],
    [429, zhCN.submit429],
    [500, zhCN.submit500],
  ])('maps HTTP %i to a safe localized submission error', async (status, expected) => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        return Promise.resolve(jsonResponse(status, null, '<img src=x onerror=alert(1)>'))
      }
      return Promise.resolve(listResponse([]))
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    await submitForm(fillIdentityAndContent(container))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-form-error')?.textContent).toBe(expected))
    expect(container.querySelector('.ecoku-form-error img')).toBeNull()
  })

  it('recognizes the server challenge error in every comment language', async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) return Promise.resolve(jsonResponse(400, null, '请完成验证后再发布。'))
      return Promise.resolve(listResponse([], {
        formConfig: { i18n: 'en', emailRequired: true, websiteRequired: false, placeholder: zhCN.commentPlaceholder },
      }))
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    await submitForm(fillIdentityAndContent(container))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-form-error')?.textContent).toBe('Complete the verification before posting.'))
  })

  describe.each(['root', 'reply'] as const)('unconfirmed %s submissions', (composer) => {
    it.each<{
      name: string
      respond: (init?: RequestInit) => Promise<Response>
      message: 'submitNetwork' | 'submit500'
    }>([
      { name: 'transport failure', respond: () => Promise.reject(new TypeError('offline')), message: 'submitNetwork' },
      { name: 'unexpected error', respond: () => Promise.reject(new Error('unknown')), message: 'submitNetwork' },
      { name: 'unexpected transport abort', respond: () => Promise.reject(new DOMException('Aborted', 'AbortError')), message: 'submitNetwork' },
      {
        name: 'timeout after sending the request',
        respond: (init) => new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(new DOMException('Timed out', 'AbortError')), { once: true })
        }),
        message: 'submitNetwork',
      },
      { name: 'malformed HTTP 200 JSON', respond: () => Promise.resolve(new Response('{', { status: 200 })), message: 'submitNetwork' },
      { name: 'malformed HTTP 201 envelope', respond: () => Promise.resolve(new Response('null', { status: 201 })), message: 'submitNetwork' },
      { name: 'failure envelope with HTTP 200', respond: () => Promise.resolve(new Response('{"code":500,"data":null}', { status: 200 })), message: 'submitNetwork' },
      { name: 'invalid success ID', respond: () => Promise.resolve(jsonResponse(201, { id: 0 })), message: 'submitNetwork' },
      { name: 'HTTP 500', respond: () => Promise.resolve(jsonResponse(500, null)), message: 'submit500' },
      { name: 'HTTP 503', respond: () => Promise.resolve(jsonResponse(503, null)), message: 'submit500' },
    ])('preserves the draft without retrying after $name', async ({ respond, message }) => {
      let postCalls = 0
      const fetchMock = vi.fn<typeof fetch>((input, init) => {
        if (new URL(String(input)).pathname.endsWith('/api/comment/submit')) {
          postCalls += 1
          return respond(init)
        }
        return Promise.resolve(listResponse([comment(1, 0, 'existing root')]))
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      if (composer === 'reply') container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
      const form = container.querySelector<HTMLFormElement>(composer === 'reply' ? '.ecoku-reply-composer' : '.ecoku-composer')!
      fillIdentityAndContent(form, 'Keep this draft')
      const statusBefore = container.querySelector('.ecoku-status-line')?.textContent
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await submitForm(form)
      await vi.advanceTimersByTimeAsync(20_000)
      expect(form.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN[message])
      expect(form.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Keep this draft')
      expect(form.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false)
      expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(statusBefore)
      expect(saveVisitorIdentity).not.toHaveBeenCalled()
      expect(postCalls).toBe(1)
      // The comment may have been stored, so the list is read once more without a word in the
      // status line; an open reply holding this draft keeps the list where it is instead.
      expect(fetchMock).toHaveBeenCalledTimes(composer === 'root' ? 3 : 2)
      if (composer === 'root') {
        const refresh = new URL(String(fetchMock.mock.calls[2]?.[0]))
        expect(refresh.pathname).toBe('/base/api/comment/list')
        expect(refresh.searchParams.get('page')).toBe('1')
        expect(refresh.searchParams.has('around')).toBe(false)
      }
    })
  })

  it.each(['page', 'destroy'])('ignores a submission abort after a %s change', async (change) => {
    const post = deferred<Response>()
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes('/api/comment/submit')) return post.promise
      return listResponse([])
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container, 'Old page draft')
    const content = form.querySelector<HTMLTextAreaElement>('textarea')!
    await submitForm(form)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    if (change === 'page') await client.setPageKey('article-b')
    else client.destroy()
    post.reject(new DOMException('Navigation aborted the request', 'AbortError'))
    await vi.waitFor(() => expect(content.disabled).toBe(false))
    expect(form.querySelector('.ecoku-form-error')?.textContent).toBe('')
    expect(container.querySelector('.ecoku-status-line')?.textContent ?? '').toBe('')
    expect(saveVisitorIdentity).not.toHaveBeenCalled()
  })

  it('paginates by complete root threads without retaining the previous page', async () => {
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const page = new URL(String(input)).searchParams.get('page')
      if (page === '2') return Promise.resolve(listResponse([comment(3, 0, 'second root')], { page: 2, pageCount: 2, total: 2, commentTotal: 3 }))
      return Promise.resolve(listResponse([comment(1, 0, 'first root'), comment(2, 1, 'first child')], { page: 1, pageCount: 2, total: 2, commentTotal: 3 }))
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const pagination = container.querySelector<HTMLElement>('.ecoku-pagination')!
    const previous = pagination.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[0]!
    const next = pagination.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!
    expect(pagination.getAttribute('aria-label')).toBe(zhCN.paginationLabel)
    expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('1/2')
    // Edge buttons stay focusable and announce themselves as unavailable instead of disappearing
    // from the tab order.
    expect(previous.disabled).toBe(false)
    expect(previous.getAttribute('aria-disabled')).toBe('true')
    expect(previous.dataset.edge).toBe('true')
    expect(next.hasAttribute('aria-disabled')).toBe(false)
    expect(container.querySelector('.ecoku-load-more')).toBeNull()
    previous.click()
    expect(fetchMock).toHaveBeenCalledTimes(1)

    next.click()
    await vi.waitFor(() => expect(container.textContent).toContain('second root'))
    expect(container.textContent).not.toContain('first child')
    expect(container.querySelectorAll('.ecoku-comment-row')).toHaveLength(1)
    expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('2/2')
    expect(container.querySelector('.ecoku-pagination-status')?.getAttribute('aria-live')).toBe('polite')
    expect(container.querySelector('.ecoku-status-line')?.textContent).toBe('')
    expect(previous.hasAttribute('aria-disabled')).toBe(false)
    expect(next.getAttribute('aria-disabled')).toBe('true')
    expect(next.dataset.edge).toBe('true')

    previous.click()
    await vi.waitFor(() => expect(container.textContent).toContain('first child'))
    expect(container.textContent).not.toContain('second root')
    expect(container.querySelectorAll('.ecoku-comment-row')).toHaveLength(2)
    expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('1/2')
    expect(new URL(String(fetchMock.mock.calls[1]?.[0])).searchParams.get('page')).toBe('2')
    expect(new URL(String(fetchMock.mock.calls[2]?.[0])).searchParams.get('page')).toBe('1')
  })

  it('credits Ecoku at the bottom right after the list renders, with or without more pages', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([comment(1, 0, 'only root')])))
    const credit = () => container.querySelector<HTMLElement>('.ecoku-powered-by')!
    await client.init()

    expect(credit().hidden).toBe(false)
    expect(container.querySelector<HTMLElement>('.ecoku-pagination')?.hidden).toBe(true)
    expect(credit().previousElementSibling?.classList.contains('ecoku-pagination')).toBe(true)
    expect(credit().textContent).toBe('Powered by Ecoku')
    const link = credit().querySelector('a')!
    expect(link.textContent).toBe('Ecoku')
    expect(link.getAttribute('href')).toBe('https://ecoku.zsh.moe/')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener')
  })

  it.each([
    ['en', 'https://ecoku.zsh.moe/en/'],
    ['zh-Hant', 'https://ecoku.zsh.moe/zh-hant/'],
  ] as const)('links the credit to the %s documentation', async (i18n, href) => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([])), 'article-a', { i18n })
    await client.init()
    expect(container.querySelector<HTMLElement>('.ecoku-powered-by')?.hidden).toBe(false)
    expect(container.querySelector('.ecoku-powered-by a')?.getAttribute('href')).toBe(href)
  })

  it('keeps the credit off a failed first load', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(jsonResponse(500, null)))
    await client.init().catch(() => undefined)
    await vi.waitFor(() => expect(container.querySelector<HTMLElement>('.ecoku-service-error')?.hidden).toBe(false))
    expect(container.querySelector<HTMLElement>('.ecoku-core')?.hidden).toBe(true)
  })

  it('does not let an obsolete page request overwrite a newer page key', async () => {
    let resolveOld: ((response: Response) => void) | undefined
    let resolveNew: ((response: Response) => void) | undefined
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const key = new URL(String(input)).searchParams.get('key')
      return new Promise<Response>((resolve) => {
        if (key === 'old-page') resolveOld = resolve
        else resolveNew = resolve
      })
    })
    const { client, container } = createClient(fetchMock, 'old-page')
    const initial = client.init()
    await vi.waitFor(() => expect(resolveOld).toBeTypeOf('function'))
    const pageChange = client.setPageKey('new-page')
    await vi.waitFor(() => expect(resolveNew).toBeTypeOf('function'))
    resolveNew?.(listResponse([comment(2, 0, 'new page comment', { mark: 'new-page' })]))
    await pageChange
    resolveOld?.(listResponse([comment(1, 0, 'obsolete comment', { mark: 'old-page' })]))
    await initial
    expect(container.textContent).toContain('new page comment')
    expect(container.textContent).not.toContain('obsolete comment')
  })

  it.each([
    { remaining: 1, silent: false }, { remaining: 0, silent: false },
    { remaining: 1, silent: true }, { remaining: 0, silent: true },
  ])('BUG-001 recovers after the last page disappears (remaining=$remaining, silent=$silent)', async ({ remaining, silent }) => {
    let total = 4
    const pages: number[] = []
    const fetchMock = vi.fn<typeof fetch>(async input => {
      const page = Number(new URL(String(input)).searchParams.get('page'))
      pages.push(page)
      const rows = Array.from({ length: total }, (_, index) => comment(index + 1, 0, `root ${index + 1}`))
      return listResponse(rows.slice((page - 1) * 3, page * 3), { page, pageCount: Math.ceil(total / 3), total, commentTotal: total })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!.click()
    await vi.waitFor(() => expect(container.textContent).toContain('root 4'))
    total = remaining
    if (silent) await client.setPageKey('article-a')
    else await client.reload()
    expect(container.querySelectorAll('.ecoku-comment-row')).toHaveLength(remaining)
    expect(container.querySelector<HTMLElement>('.ecoku-empty-state')!.hidden).toBe(remaining > 0)
    expect(pages).toEqual(remaining > 0 ? [1, 2, 2, 1] : [1, 2, 2])
    await client.reload()
    expect(pages.at(-1)).toBe(1)
    expect(container.querySelector('.ecoku-pagination-status')!.textContent).toBe('1/1')
  })

  it.each(['page', 'destroy'])('BUG-001 ignores a recovery response after a %s change', async change => {
    const recovery = deferred<Response>()
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(listResponse([comment(1, 0, 'first page')], { pageCount: 2, total: 4 }))
      .mockResolvedValueOnce(listResponse([comment(4, 0, 'last page')], { page: 2, pageCount: 2, total: 4 }))
      .mockResolvedValueOnce(listResponse([], { page: 2, pageCount: 1, total: 1 }))
      .mockReturnValueOnce(recovery.promise)
      .mockResolvedValue(listResponse([comment(5, 0, 'new article', { mark: 'article-b' })]))
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!.click()
    await vi.waitFor(() => expect(container.textContent).toContain('last page'))
    const reload = client.reload()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(4))
    const signal = fetchMock.mock.calls[3]![1]!.signal!
    if (change === 'page') await client.setPageKey('article-b')
    else client.destroy()
    expect(signal.aborted).toBe(true)
    recovery.resolve(listResponse([comment(1, 0, 'obsolete recovery')]))
    await reload
    expect(container.textContent).not.toContain('obsolete recovery')
    if (change === 'page') expect(container.textContent).toContain('new article')
    else expect(container.childElementCount).toBe(0)
  })

  it('keeps the Turnstile slot empty unless the public formConfig includes a sitekey', async () => {
    const { client, container } = createClient(vi.fn<typeof fetch>().mockResolvedValue(listResponse([])))
    await client.init()
    expect(container.querySelector('.ecoku-turnstile-slot')?.childElementCount).toBe(0)
    client.destroy()
  })

  it('mounts Turnstile in the composer and sends the one-time token with the comment', async () => {
    const render = vi.fn((_container: HTMLElement, options: Record<string, unknown>) => {
      queueMicrotask(() => (options.callback as ((token: string) => void) | undefined)?.('cf-token'))
      return 'widget-1'
    })
    vi.stubGlobal('turnstile', {
      render,
      reset: vi.fn(),
      remove: vi.fn(),
      getResponse: () => 'cf-token',
      execute: vi.fn(),
    })
    const posts: unknown[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) {
        posts.push(JSON.parse(String(init?.body)))
        return jsonResponse(201, { id: 11 })
      }
      return listResponse([], {
        formConfig: {
          emailRequired: true,
          websiteRequired: false,
          placeholder: zhCN.commentPlaceholder,
          defaultSort: 'newest',
          lengthLimit: 1000,
          emptyMessage: '还没有评论\n成为第一个留下评论的人。',
          turnstileSitekey: 'public-sitekey',
        },
      })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    await vi.waitFor(() => expect(render).toHaveBeenCalled())
    await submitForm(fillIdentityAndContent(container, 'Verified comment'))
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ content: 'Verified comment', captchaToken: 'cf-token' })
    expect(posts[0]).not.toHaveProperty('turnstileToken')
    expect(JSON.stringify(posts[0])).not.toContain('secret')
  })

  it('delegates visitor identity persistence without cookies, localStorage, or URL writes', async () => {
    const storageWrite = vi.spyOn(Storage.prototype, 'setItem')
    const initialURL = window.location.href
    const fetchMock = vi.fn<typeof fetch>((input) => {
      const url = new URL(String(input))
      if (url.pathname.endsWith('/api/comment/submit')) return Promise.resolve(jsonResponse(201, { id: 9 }))
      return Promise.resolve(listResponse([]))
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    await submitForm(fillIdentityAndContent(container, 'Remember this identity'))
    await vi.waitFor(() => expect(saveVisitorIdentity).toHaveBeenCalledTimes(1))
    expect(storageWrite).not.toHaveBeenCalled()
    expect(document.cookie).toBe('')
    expect(window.location.href).toBe(initialURL)
    client.destroy()
    expect(container.textContent).toBe('')
  })
})

describe('optional identity restoration', () => {
  const storedIdentity = { username: 'Returning Guest', email: 'returning@example.com', url: 'https://returning.example/' }

  it('loads and reloads comments while storage is pending, then fills an untouched root and open reply', async () => {
    const restore = deferred<StoredVisitorIdentity | null>()
    vi.mocked(loadVisitorIdentity).mockReturnValue(restore.promise)
    const fetchMock = vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'existing root')]))
    const { client, container } = createClient(fetchMock)
    const initial = client.init()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1))
    await initial
    expect(container.textContent).toContain('existing root')
    await client.reload()
    expect(fetchMock).toHaveBeenCalledTimes(2)
    container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    setValue(reply.querySelector<HTMLTextAreaElement>('textarea')!, 'Reply draft')
    restore.resolve(storedIdentity)
    await restore.promise
    for (const form of container.querySelectorAll<HTMLFormElement>('.ecoku-composer')) {
      expect(form.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe(storedIdentity.username)
      expect(form.querySelector<HTMLInputElement>('input[type="email"]')?.value).toBe(storedIdentity.email)
      expect(form.querySelector<HTMLInputElement>('input[type="url"]')?.value).toBe(storedIdentity.url)
    }
    expect(reply.querySelector<HTMLTextAreaElement>('textarea')?.value).toBe('Reply draft')
    expect(reply.querySelector<HTMLButtonElement>('.ecoku-primary-button')?.disabled).toBe(false)
    expect(reply.querySelector<HTMLElement>('.ecoku-reply-identity-grid')?.hidden).toBe(true)
    expect(loadVisitorIdentity).toHaveBeenCalledTimes(1)
  })

  it.each([
    ['root', 'input'], ['root', 'change'], ['reply', 'input'], ['reply', 'change'],
  ])('does not restore over %s identity edited then cleared with %s events', async (composer, event) => {
    const restore = deferred<StoredVisitorIdentity | null>()
    vi.mocked(loadVisitorIdentity).mockReturnValue(restore.promise)
    const { client, container } = createClient(vi.fn(async () => listResponse([comment(1, 0, 'root')])))
    await client.init()
    if (composer === 'reply') container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    const form = container.querySelector<HTMLFormElement>(composer === 'reply' ? '.ecoku-reply-composer' : '.ecoku-composer')!
    const nickname = form.querySelector<HTMLInputElement>('input[type="text"]')!
    for (const value of ['Edited Guest', '']) {
      nickname.value = value
      nickname.dispatchEvent(new Event(event, { bubbles: true }))
    }
    if (composer === 'root') await client.reload()
    restore.resolve(storedIdentity)
    await restore.promise
    expect(nickname.value).toBe('')
    for (const input of container.querySelectorAll<HTMLInputElement>('.ecoku-input')) expect(input.value).toBe('')
  })

  it.each(['page', 'site', 'server', 'destroy'])('ignores a late identity after a %s change', async (change) => {
    const restore = deferred<StoredVisitorIdentity | null>()
    vi.mocked(loadVisitorIdentity).mockReturnValueOnce(restore.promise)
    const { client, container } = createClient(vi.fn(async () => listResponse([])))
    await client.init()
    const oldNickname = container.querySelector<HTMLInputElement>('input[type="text"]')!
    if (change === 'page') await client.setPageKey('article-b')
    else {
      client.destroy()
      if (change !== 'destroy') {
        vi.mocked(loadVisitorIdentity).mockResolvedValue({ username: 'New Scope', email: '', url: '' })
        const serverURL = change === 'server' ? 'https://other.example/' : 'https://comments.example/base/'
        const siteId = change === 'site' ? 'site-b' : 'site-a'
        await client.init({ container, serverURL, siteId, pageKey: 'article-a' })
        expect(loadVisitorIdentity).toHaveBeenLastCalledWith(serverURL, siteId)
        expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('New Scope')
      }
    }
    restore.resolve(storedIdentity)
    await restore.promise
    expect(oldNickname.value).toBe('')
    if (change === 'site' || change === 'server') {
      expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('New Scope')
    }
    if (change === 'destroy') expect(container.childElementCount).toBe(0)
  })

  it('preserves a prefilled reply even when no edit event was dispatched', async () => {
    const restore = deferred<StoredVisitorIdentity | null>()
    vi.mocked(loadVisitorIdentity).mockReturnValue(restore.promise)
    const { client, container } = createClient(vi.fn(async () => listResponse([comment(1, 0, 'root')])))
    await client.init()
    container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    const nickname = container.querySelector<HTMLInputElement>('.ecoku-reply-composer input[type="text"]')!
    nickname.value = 'Prefilled Guest'
    restore.resolve(storedIdentity)
    await restore.promise
    expect(nickname.value).toBe('Prefilled Guest')
    expect(container.querySelector<HTMLInputElement>('.ecoku-composer input[type="email"]')?.value).toBe('')
  })

  it('ignores rejected storage reads without rejecting initialization', async () => {
    vi.mocked(loadVisitorIdentity).mockRejectedValue(new Error('storage unavailable'))
    const { client, container } = createClient(vi.fn(async () => listResponse([comment(1, 0, 'loaded')])))
    await client.init()
    expect(container.textContent).toContain('loaded')
    expect(container.querySelector<HTMLInputElement>('input[type="text"]')?.value).toBe('')
  })

  it.each([true, false])('does not persist blogger or possible-passphrase submissions (isBlogger=%s)', async (isBlogger) => {
    const fetchMock = vi.fn<typeof fetch>(async (input) => {
      if (String(input).includes('/api/comment/submit')) return jsonResponse(201, { id: 12, isBlogger })
      return listResponse([], {
        formConfig: { emailRequired: false, websiteRequired: false, placeholder: '', bloggerProofEnabled: true },
      })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container)
    if (!isBlogger) {
      setValue(form.querySelector<HTMLInputElement>('input[type="email"]')!, '')
      setValue(form.querySelector<HTMLInputElement>('input[type="url"]')!, '')
    }
    await submitForm(form)
    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.submitted))
    expect(saveVisitorIdentity).not.toHaveBeenCalled()
  })
})

it('updates the article title with the page key and clears an omitted title', async () => {
  const posts: Record<string, unknown>[] = []
  const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/api/comment/submit')) {
      posts.push(JSON.parse(String(init?.body)))
      return jsonResponse(201, { id: 41 }, 'submitted')
    }
    return listResponse([])
  })
  const { client, container } = createClient(fetchMock)
  await client.init()
  await client.setPageKey('article-b', '文章 B')
  expect(container.querySelector('.ecoku-status-line')?.textContent).toBe('')
  await submitForm(fillIdentityAndContent(container))
  await vi.waitFor(() => expect(posts).toHaveLength(1))
  expect(posts[0]).toMatchObject({ mark: 'article-b', pageTitle: '文章 B' })
  await vi.waitFor(() => expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')!.disabled).toBe(false))
  await client.setPageKey('article-c')
  await submitForm(fillIdentityAndContent(container))
  await vi.waitFor(() => expect(posts).toHaveLength(2))
  expect(posts[1]).toMatchObject({ mark: 'article-c', pageTitle: '' })
})

it.each(['a'.repeat(201), '中'.repeat(201), '😀'.repeat(101)])('BUG-003 normalizes navigation titles like initial titles (%#)', async title => {
  const posts: Record<string, unknown>[] = []
  const { client, container } = createClient(vi.fn<typeof fetch>(async (input, init) => {
    if (String(input).includes('/api/comment/submit')) {
      posts.push(JSON.parse(String(init?.body)))
      return jsonResponse(201, { id: 41 })
    }
    return listResponse([])
  }))
  const initialTitle = resolveConfig({ container, serverURL: 'https://comments.example', siteId: 'site-a', pageKey: '/', pageTitle: ` ${title} ` }).pageTitle
  expect(initialTitle).toBe(title.slice(0, 200))
  await client.init()
  for (const pageKey of ['article-a', 'article-b']) {
    await client.setPageKey(pageKey, ` ${title} `)
    await submitForm(fillIdentityAndContent(container))
    await vi.waitFor(() => expect(posts.at(-1)).toMatchObject({ mark: pageKey, pageTitle: initialTitle }))
    await vi.waitFor(() => expect(container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')!.disabled).toBe(false))
  }
})

it('removes a reply challenge that resolves after the reply closes', async () => {
  let resolveWidget!: (widget: captcha.ChallengeWidget) => void
  vi.spyOn(captcha, 'mountChallenge').mockResolvedValueOnce(null)
    .mockImplementationOnce(() => new Promise((resolve) => { resolveWidget = resolve }))
  const { client, container } = createClient(vi.fn(async () => listResponse([comment(1, 0, 'root')], {
    formConfig: { emailRequired: false, websiteRequired: false, placeholder: '评论', captcha: { provider: 'turnstile', sitekey: 'test' } },
  })))
  await client.init()
  container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
  const cancel = Array.from(container.querySelectorAll<HTMLButtonElement>('.ecoku-reply-composer button')).find(button => button.textContent === zhCN.cancel)!
  cancel.click()
  const widget = { remove: vi.fn(), reset: vi.fn(), waitForToken: vi.fn() }
  resolveWidget(widget)
  await vi.waitFor(() => expect(widget.remove).toHaveBeenCalledOnce())
})

it('invalidates Smoji requests, picker and preview when the trust settings change', async () => {
  const manifestUrl = 'https://blog.example/smoji.json'
  const config = { enabled: true, manifestUrl, imageOrigin: 'https://old.example' }
  let resolveOld!: (value: smoji.SmojiManifest) => void
  let signal: AbortSignal | undefined
  const loader = vi.spyOn(smoji, 'loadSmojiManifest')
    .mockImplementationOnce((_url, incoming) => { signal = incoming; return new Promise(resolve => { resolveOld = resolve }) })
    .mockResolvedValue({ version: 1, packs: [{ id: 'new', label: '新', items: [{ id: 'face', label: '脸', src: 'https://new.example/face.webp' }] }] })
  const { client, container } = createClient(vi.fn(async () => listResponse([], {
    formConfig: { emailRequired: false, websiteRequired: false, placeholder: '评论', smoji: config },
  })))
  await client.init()
  const textarea = container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')!
  setValue(textarea, '![smoji:旧](https://old.example/face.webp)')
  const preview = container.querySelector<HTMLElement>('.ecoku-composer-preview')!
  container.querySelector<HTMLButtonElement>('.ecoku-preview-trigger')!.click()
  expect(preview.querySelector('img')).not.toBeNull()
  const trigger = container.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!
  trigger.click()
  config.imageOrigin = 'https://new.example'
  await client.reload()
  expect(signal?.aborted).toBe(true)
  expect(preview.hidden).toBe(true)
  expect(preview.querySelector('img')).toBeNull()
  resolveOld({ version: 1, packs: [{ id: 'old', label: '旧', items: [{ id: 'face', label: '旧', src: 'https://old.example/face.webp' }] }] })
  await Promise.resolve()
  expect(container.querySelector('.ecoku-smoji-item')).toBeNull()
  trigger.click()
  await vi.waitFor(() => expect(container.querySelector('.ecoku-smoji-item img')?.getAttribute('src')).toBe('https://new.example/face.webp'))
  expect(loader).toHaveBeenLastCalledWith(manifestUrl, expect.any(AbortSignal), 'https://new.example')
  config.enabled = false
  await client.reload()
  expect(trigger.parentElement?.hidden).toBe(true)
  expect(container.querySelector('.ecoku-smoji-item')).toBeNull()
})

it('aborts Smoji on destroy and ignores a late manifest', async () => {
  let resolveManifest!: (manifest: smoji.SmojiManifest) => void
  let signal: AbortSignal | undefined
  vi.spyOn(smoji, 'loadSmojiManifest').mockImplementation((_url, incoming) => {
    signal = incoming
    return new Promise(resolve => { resolveManifest = resolve })
  })
  const { client, container } = createClient(vi.fn(async () => listResponse([], {
    formConfig: { emailRequired: false, websiteRequired: false, placeholder: '评论', smoji: { enabled: true, manifestUrl: 'https://static.example.test/smoji.json' } },
  })))
  await client.init()
  container.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!.click()
  const panel = container.querySelector<HTMLElement>('.ecoku-smoji-panel')!
  client.destroy()
  expect(signal?.aborted).toBe(true)
  resolveManifest({ version: 1, packs: [{ id: 'demo', label: '包', items: [{ id: 'one', label: '笑', src: 'https://static.example.test/one.png' }] }] })
  await Promise.resolve()
  expect(panel.querySelector('.ecoku-smoji-item')).toBeNull()
})

it('counts non-BMP comment input by code point while retaining a safe native ceiling', async () => {
  const { client, container } = createClient(vi.fn(async () => listResponse([], {
    formConfig: { emailRequired: false, websiteRequired: false, placeholder: '评论', lengthLimit: 2 },
  })))
  await client.init()
  fillIdentityAndContent(container, '😀😀')
  const input = container.querySelector<HTMLTextAreaElement>('.ecoku-composer textarea')!
  const submit = container.querySelector<HTMLButtonElement>('.ecoku-composer .ecoku-primary-button')!
  const counter = container.querySelector<HTMLElement>('.ecoku-composer .ecoku-character-count')!
  expect(input.maxLength).toBe(4)
  expect(submit.disabled).toBe(false)
  expect(counter.textContent).toBe('2/2')
  expect(counter.dataset.over).toBeUndefined()
  expect(input.getAttribute('aria-describedby')?.split(' ')).toContain(counter.id)
  setValue(input, '😀😀😀')
  // Publishing stays available; the counter says how far over the limit the draft is and the
  // submit attempt names the problem on the field.
  expect(submit.disabled).toBe(false)
  expect(counter.textContent).toBe(zhCN.overLimit(1))
  expect(counter.textContent).toBe('超出 1 字')
  expect(counter.dataset.over).toBe('true')
  setValue(input, '  😀😀  ')
  expect(counter.textContent).toBe('2/2')
  setValue(input, '😀😀😀')
  await submitForm(input.form!)
  expect(container.querySelector('.ecoku-composer .ecoku-form-error')?.textContent).toBe(zhCN.contentTooLong(2))
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.activeElement).toBe(input)
})

describe('verified client regressions', () => {
  it.each([
    { server: 'en' as const, override: undefined },
    { server: 'zh-Hant' as const, override: undefined },
    { server: 'zh-Hant' as const, override: 'en' as const },
  ])('EC-01 updates retained root controls for $server with SDK override $override', async ({ server, override }) => {
    vi.spyOn(smoji, 'loadSmojiManifest').mockResolvedValue(regressionManifest)
    let locale: 'en' | 'zh-Hant' = server
    const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'root')], {
      formConfig: { ...regressionFormConfig, i18n: locale },
    })), 'article-a', { i18n: override })
    await client.init()
    const root = container.querySelector<HTMLFormElement>('.ecoku-composer')!
    const assertLabels = (form: HTMLElement) => {
      const copy = getMessages(override ?? locale)
      expect.soft(form.querySelector('.ecoku-preview-trigger')?.textContent).toBe(copy.preview)
      const previewLabel = form.classList.contains('ecoku-reply-composer') ? copy.replyPreview : copy.commentPreview
      expect.soft(form.querySelector('.ecoku-composer-preview')?.getAttribute('aria-label')).toBe(previewLabel)
      expect.soft(form.querySelector('.ecoku-composer-preview')?.getAttribute('role')).toBe('region')
      expect.soft(form.querySelector('.ecoku-smoji-trigger')?.textContent).toBe(copy.sticker)
      expect.soft(form.querySelector('.ecoku-smoji-panel')?.getAttribute('aria-label')).toBe(copy.sticker)
    }
    assertLabels(root)
    root.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!.click()
    await vi.waitFor(() => expect(root.querySelector('.ecoku-smoji-tab')?.textContent).toBe('Custom pack'))
    locale = server === 'en' ? 'zh-Hant' : 'en'
    await client.reload()
    assertLabels(root)
    expect(root.querySelector('.ecoku-smoji-tabs')?.getAttribute('aria-label')).toBe(getMessages(override ?? locale).stickerPack)
    expect(root.querySelector('.ecoku-smoji-tab')?.textContent).toBe('Custom pack')
    container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    assertLabels(container.querySelector('.ecoku-reply-composer')!)
  })

  it('EC-02 ignores an owned Turnstile timeout while the new page reply is awaiting its token', async () => {
    const host = { render: vi.fn(() => 'widget'), reset: vi.fn(), remove: vi.fn(), getResponse: () => '', execute: vi.fn() }
    vi.stubGlobal('turnstile', host)
    const posts: unknown[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) { posts.push(init?.body); return jsonResponse(201, { id: 2 }) }
      return listResponse([comment(1, 0, 'root', { mark: new URL(String(input)).searchParams.get('key') })], {
        formConfig: { ...regressionFormConfig, captcha: { provider: 'turnstile', sitekey: 'local-test' } },
      })
    })
    const { client, container } = createClient(fetchMock)
    await client.init()
    await vi.waitFor(() => expect(host.render).toHaveBeenCalledTimes(1))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const root = fillIdentityAndContent(container, 'Old draft')
    await submitForm(root)
    expect(host.execute).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1000)
    await client.setPageKey('article-b')
    container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    await vi.advanceTimersByTimeAsync(0)
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, 'New reply')
    await submitForm(reply)
    expect(host.execute).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(11000)
    expect.soft(root.querySelector('.ecoku-form-error')?.textContent).toBe('')
    expect.soft(container.querySelector('.ecoku-comments')?.getAttribute('aria-busy')).toBe('true')
    expect.soft(reply.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true)
    // The busy submit button keeps focus and refuses a second press instead of leaving the tab order.
    expect.soft(reply.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(false)
    expect.soft(reply.querySelector<HTMLButtonElement>('[type="submit"]')?.getAttribute('aria-disabled')).toBe('true')
    expect.soft(reply.querySelector<HTMLButtonElement>('[type="submit"]')?.textContent).toBe(zhCN.submitting)
    await submitForm(reply)
    expect.soft(host.execute).toHaveBeenCalledTimes(2)
    expect(posts).toHaveLength(0)
    await vi.advanceTimersByTimeAsync(1000)
    expect(reply.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.challengeRequired)
    expect(reply.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false)
  })

  it.each(['token', 'error'] as const)('EC-02 ignores obsolete CAPTCHA %s without posting or releasing a newer POST', async (outcome) => {
    const oldToken = deferred<string>()
    const oldWidget = { waitForToken: vi.fn(() => oldToken.promise), reset: vi.fn(), remove: vi.fn() }
    const newWidget = { waitForToken: vi.fn(async () => 'new-token'), reset: vi.fn(), remove: vi.fn() }
    vi.spyOn(captcha, 'mountChallenge').mockResolvedValue(newWidget).mockResolvedValueOnce(oldWidget)
    const post = deferred<Response>()
    const posts: Record<string, unknown>[] = []
    const { client, container } = createClient(vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) { posts.push(JSON.parse(String(init?.body))); return post.promise }
      return listResponse([comment(1, 0, 'root', { mark: new URL(String(input)).searchParams.get('key') })], {
        formConfig: { ...regressionFormConfig, captcha: { provider: 'cap', sitekey: 'local-test', instanceUrl: 'https://cap.example/' } },
      })
    }))
    await client.init()
    const root = fillIdentityAndContent(container, 'Old draft')
    await submitForm(root)
    expect(oldWidget.waitForToken).toHaveBeenCalledOnce()
    await client.setPageKey('article-b', 'New title')
    container.querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
    await Promise.resolve()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, 'New reply')
    await submitForm(reply)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]).toMatchObject({ mark: 'article-b', pageTitle: 'New title', content: 'New reply', captchaToken: 'new-token' })
    if (outcome === 'token') oldToken.resolve('obsolete-token')
    else oldToken.reject(new Error('obsolete provider error'))
    await new Promise(resolve => setTimeout(resolve, 0))
    expect.soft(posts).toHaveLength(1)
    expect.soft(root.querySelector('.ecoku-form-error')?.textContent).toBe('')
    expect.soft(container.querySelector('.ecoku-comments')?.getAttribute('aria-busy')).toBe('true')
    expect.soft(reply.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true)
    await submitForm(reply)
    expect.soft(newWidget.waitForToken).toHaveBeenCalledOnce()
    post.resolve(jsonResponse(201, { id: 2 }))
    await vi.waitFor(() => expect(container.querySelector('.ecoku-reply-composer')).toBeNull())
    await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))
    expect(oldWidget.reset).not.toHaveBeenCalled()
  })

  it.each(['page', 'destroy'] as const)('EC-02 restores controls immediately on %s without waiting for the obsolete CAPTCHA', async (change) => {
    const token = deferred<string>()
    vi.spyOn(captcha, 'mountChallenge').mockResolvedValue({ waitForToken: () => token.promise, reset: vi.fn(), remove: vi.fn() })
    const fetchMock = vi.fn<typeof fetch>(async () => listResponse([], {
      formConfig: { ...regressionFormConfig, captcha: { provider: 'cap', sitekey: 'local-test', instanceUrl: 'https://cap.example/' } },
    }))
    const { client, container } = createClient(fetchMock)
    await client.init()
    const root = fillIdentityAndContent(container)
    await submitForm(root)
    expect(root.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(true)
    if (change === 'page') await client.setPageKey('article-b')
    else client.destroy()
    expect.soft(root.querySelector<HTMLTextAreaElement>('textarea')?.disabled).toBe(false)
    token.resolve('obsolete-token')
    await new Promise(resolve => setTimeout(resolve, 0))
    expect(fetchMock.mock.calls.filter(([input]) => String(input).includes('/api/comment/submit'))).toHaveLength(0)
    expect(root.querySelector('.ecoku-form-error')?.textContent).toBe('')
  })

  it.each(['sort', 'page'] as const)('EC-03 a newer %s result wins over a pending same-key refresh', async (action) => {
    const refresh = deferred<Response>()
    const newer = deferred<Response>()
    const fetchMock = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(listResponse([comment(1, 0, 'initial')], { pageCount: 2, total: 4 }))
      .mockReturnValueOnce(refresh.promise).mockReturnValueOnce(newer.promise)
    const { client, container } = createClient(fetchMock)
    await client.init()
    const pending = client.setPageKey('article-a')
    expect(fetchMock).toHaveBeenCalledTimes(2)
    const control = action === 'sort'
      ? container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!
      : container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!
    expect(control.disabled).toBe(false)
    control.click()
    expect(fetchMock).toHaveBeenCalledTimes(3)
    const request = new URL(String(fetchMock.mock.calls[2][0]))
    expect(request.searchParams.get(action === 'sort' ? 'sort' : 'page')).toBe(action === 'sort' ? 'oldest' : '2')
    newer.resolve(listResponse([comment(2, 0, 'newer result')], { page: action === 'page' ? 2 : 1, pageCount: 2, total: 4, commentTotal: 7 }))
    await vi.waitFor(() => expect(container.textContent).toContain('newer result'))
    refresh.resolve(listResponse([comment(3, 0, 'obsolete refresh')], { pageCount: 1, total: 1 }))
    await pending
    expect.soft(container.textContent).toContain('newer result')
    expect.soft(container.textContent).not.toContain('obsolete refresh')
    expect.soft(container.querySelector('.ecoku-pagination-status')?.textContent).toBe(action === 'page' ? '2/2' : '1/2')
    expect.soft(container.querySelector('.ecoku-section-title')?.textContent).toBe(zhCN.commentCount(7))
    if (action === 'sort') expect(container.querySelector('.ecoku-sort-trigger')?.textContent).toContain(zhCN.sortOldest)
  })

  describe.each(['reject', 'timeout'] as const)('EC-03 review refresh %s', (failure) => {
    it.each(['initial', 'navigation', 'loaded empty'] as const)('keeps failure recovery appropriate for %s', async (state) => {
      const fetchMock = vi.fn<typeof fetch>(async () => listResponse([]))
      const { client, container } = createClient(fetchMock)
      if (state !== 'initial') await client.init()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      let pending: Promise<void> | undefined
      let oldSignal: AbortSignal | undefined
      if (state !== 'loaded empty') {
        const old = deferred<Response>()
        fetchMock.mockImplementationOnce((_input, init) => {
          oldSignal = init?.signal ?? undefined
          oldSignal?.addEventListener('abort', () => old.reject(new DOMException('Superseded', 'AbortError')), { once: true })
          return old.promise
        })
        pending = state === 'initial' ? client.init() : client.setPageKey('article-b')
      }
      const replacement = deferred<Response>()
      fetchMock.mockImplementationOnce((_input, init) => {
        init?.signal?.addEventListener('abort', () => replacement.reject(new DOMException('Timed out', 'AbortError')), { once: true })
        return replacement.promise
      })
      const refresh = client.setPageKey(state === 'navigation' ? 'article-b' : 'article-a', 'Updated title')
      if (state !== 'loaded empty') expect(oldSignal?.aborted).toBe(true)
      if (failure === 'timeout') await vi.advanceTimersByTimeAsync(10_000)
      else replacement.reject(new TypeError('offline'))
      await Promise.all([pending, refresh])

      const loaded = state === 'loaded empty'
      const error = container.querySelector<HTMLElement>('.ecoku-service-error')!
      expect.soft(error.hidden).toBe(loaded)
      expect.soft(container.querySelector<HTMLElement>('.ecoku-core')?.hidden).toBe(!loaded)
      expect(container.querySelector('.ecoku-status-line')?.textContent).toBe('')
      if (loaded) {
        expect(container.querySelector<HTMLElement>('.ecoku-empty-state')?.hidden).toBe(false)
      } else {
        const retry = error.querySelector<HTMLButtonElement>('button')!
        // A failed load the visitor did not ask for leaves focus where it was.
        expect.soft(document.activeElement).toBe(document.body)
        expect(container.querySelector('.ecoku-section-title')?.textContent).toBe('')
        retry.click()
        await vi.waitFor(() => expect(container.querySelector<HTMLElement>('.ecoku-empty-state')?.hidden).toBe(false))
        expect(error.hidden).toBe(true)
        expect(container.querySelector<HTMLElement>('.ecoku-core')?.hidden).toBe(false)
        // The retry button went away with the error, so reading continues at the count heading.
        expect(document.activeElement).toBe(container.querySelector('.ecoku-section-title'))
        expect(container.querySelector('.ecoku-section-title')?.textContent).toBe(zhCN.noCommentCount)
      }
    })
  })

  it('EC-04 preserves the draft and restores sticker editing after a rejected POST', async () => {
    vi.spyOn(smoji, 'loadSmojiManifest').mockResolvedValue(regressionManifest)
    const post = deferred<Response>()
    const posts: Record<string, unknown>[] = []
    const { client, container } = createClient(vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) { posts.push(JSON.parse(String(init?.body))); return post.promise }
      return listResponse([], { formConfig: regressionFormConfig })
    }))
    await client.init()
    const root = fillIdentityAndContent(container, 'Keep this draft')
    const textarea = root.querySelector<HTMLTextAreaElement>('textarea')!
    const trigger = root.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!
    const panel = root.querySelector<HTMLElement>('.ecoku-smoji-panel')!
    trigger.click()
    await vi.waitFor(() => expect(root.querySelector('.ecoku-smoji-item')).not.toBeNull())
    expect(panel.hidden).toBe(false)
    await submitForm(root)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].content).toBe('Keep this draft')
    expect(textarea.disabled).toBe(true)
    expect(trigger.disabled).toBe(true)
    root.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
    expect(textarea.value).toBe('Keep this draft')

    post.reject(new TypeError('offline'))
    await vi.waitFor(() => expect(textarea.disabled).toBe(false))
    expect(root.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.submitNetwork)
    expect(textarea.value).toBe('Keep this draft')
    expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false)
    expect(trigger.disabled).toBe(false)
    expect(root.querySelector<HTMLButtonElement>('[type="submit"]')?.disabled).toBe(false)
    for (const input of root.querySelectorAll<HTMLInputElement>('input')) expect(input.disabled).toBe(false)
    if (!panel.hidden) trigger.click()
    expect(panel.hidden).toBe(true)
    trigger.click()
    expect(panel.hidden).toBe(false)
    textarea.setSelectionRange(textarea.value.length, textarea.value.length)
    root.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
    expect(textarea.value).toBe(`Keep this draft${smoji.smojiMarker(regressionManifest.packs[0].items[0])}`)
    expect(panel.hidden).toBe(true)
    expect(posts).toHaveLength(1)
  })

  it.each(['closed', 'open', 'late'] as const)('EC-04 prevents sticker edits during a POST with a %s picker', async (state) => {
    const manifest = deferred<smoji.SmojiManifest>()
    vi.spyOn(smoji, 'loadSmojiManifest').mockReturnValue(manifest.promise)
    const post = deferred<Response>()
    const posts: Record<string, unknown>[] = []
    const { client, container } = createClient(vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) { posts.push(JSON.parse(String(init?.body))); return post.promise }
      return listResponse([], { formConfig: regressionFormConfig })
    }))
    await client.init()
    const root = fillIdentityAndContent(container, 'Sent draft')
    const textarea = root.querySelector<HTMLTextAreaElement>('textarea')!
    const trigger = root.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!
    if (state !== 'closed') trigger.click()
    if (state !== 'late') {
      manifest.resolve(regressionManifest)
      if (state === 'open') await vi.waitFor(() => expect(root.querySelector('.ecoku-smoji-item')).not.toBeNull())
    }
    await submitForm(root)
    await vi.waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].content).toBe('Sent draft')
    expect(textarea.disabled).toBe(true)
    expect.soft(trigger.disabled).toBe(true)
    if (state === 'closed') {
      trigger.click()
      expect.soft(root.querySelector<HTMLElement>('.ecoku-smoji-panel')?.hidden).toBe(true)
    } else {
      if (state === 'late') {
        manifest.resolve(regressionManifest)
        await vi.waitFor(() => expect(root.querySelector('.ecoku-smoji-item')).not.toBeNull())
      }
      root.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
      expect.soft(textarea.value).toBe('Sent draft')
    }
    post.resolve(jsonResponse(201, { id: 1 }))
    await vi.waitFor(() => expect(textarea.disabled).toBe(false))
    expect(textarea.value).toBe('')
    expect(trigger.disabled).toBe(false)
    const panel = root.querySelector<HTMLElement>('.ecoku-smoji-panel')!
    if (panel.hidden) trigger.click()
    await vi.waitFor(() => expect(root.querySelector('.ecoku-smoji-item')).not.toBeNull())
    root.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
    expect(textarea.value).toContain('![smoji:Wave]')
  })
})

describe('state ownership across overlapping requests', () => {
  type Reply = Response | Promise<Response> | (() => Promise<Response>)
  function routedFetch(lists: Reply[], posts: Reply[]) {
    const sent: Record<string, unknown>[] = []
    const listURLs: URL[] = []
    const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
      if (String(input).includes('/api/comment/submit')) {
        sent.push(JSON.parse(String(init?.body)))
        const next = posts.shift()
        if (!next) throw new Error('unexpected POST')
        return typeof next === 'function' ? next() : next
      }
      listURLs.push(new URL(String(input)))
      const next = lists.shift()
      if (!next) throw new Error('unexpected list request')
      return typeof next === 'function' ? next() : next
    })
    return { fetchMock, sent, listURLs }
  }

  async function openReplyDraft(container: HTMLElement, content: string): Promise<HTMLFormElement> {
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, content)
    await submitForm(reply)
    return reply
  }

  it.each([
    ['setPageKey', 'refresh first'],
    ['setPageKey', 'POST first'],
    ['reload', 'refresh first'],
    ['reload', 'POST first'],
  ] as const)(
    'keeps an unconfirmed reply draft through a same-page %s (%s)',
    async (entry, order) => {
      const refresh = deferred<Response>()
      const post = deferred<Response>()
      const { fetchMock, sent } = routedFetch(
        [listResponse([comment(1, 0, 'Parent')]), refresh.promise],
        [post.promise],
      )
      const { client, container } = createClient(fetchMock)
      await client.init()
      const refreshing = entry === 'reload' ? client.reload() : client.setPageKey('article-a', 'Renamed article')
      const reply = await openReplyDraft(container, 'Reply that must survive')
      await vi.waitFor(() => expect(sent).toHaveLength(1))

      const settleRefresh = async () => {
        refresh.resolve(listResponse([comment(1, 0, 'Parent'), comment(2, 0, 'Arrived meanwhile')]))
        await refreshing
      }
      if (order === 'refresh first') await settleRefresh()
      post.reject(new TypeError('offline'))
      await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))
      if (order === 'POST first') await settleRefresh()

      expect(reply.isConnected).toBe(true)
      expect(reply.querySelector('textarea')!.value).toBe('Reply that must survive')
      expect(reply.querySelector('.ecoku-form-error')!.textContent).toBe(zhCN.submitNetwork)
      expect(reply.querySelector<HTMLElement>('.ecoku-form-error')!.hidden).toBe(false)
      expect(sent).toHaveLength(1)
      expect(sent[0].parent).toBe(1)
      expect(container.textContent).not.toContain('Arrived meanwhile')

      // Cancelling the reply applies the refresh that was held back and returns focus.
      reply.querySelector<HTMLButtonElement>('.ecoku-secondary-button:not(.ecoku-preview-trigger)')!.click()
      expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
      expect(container.textContent).toContain('Arrived meanwhile')
      expect(document.activeElement).toBe(container.querySelector('[data-comment-id="1"] .ecoku-reply-action'))
      expect(sent).toHaveLength(1)
    },
  )

  it('replaces the list under an open reply that holds no draft', async () => {
    const { fetchMock } = routedFetch(
      [listResponse([comment(1, 0, 'Parent')]), listResponse([comment(1, 0, 'Parent'), comment(2, 0, 'Fresh')])],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    expect(container.querySelector('.ecoku-reply-composer')).not.toBeNull()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    await client.setPageKey('article-a')
    expect(container.textContent).toContain('Fresh')
    // The empty reply box moves into the re-rendered thread instead of vanishing.
    expect(reply.isConnected).toBe(true)
    expect(container.querySelectorAll('.ecoku-reply-composer')).toHaveLength(1)
    expect(container.querySelector('[data-comment-id="1"] .ecoku-reply-slot')?.contains(reply)).toBe(true)
  })

  it('drops a held refresh when the reply is sent, and reloads the list once', async () => {
    const refresh = deferred<Response>()
    const post = deferred<Response>()
    const { fetchMock, listURLs } = routedFetch(
      [
        listResponse([comment(1, 0, 'Parent')]),
        refresh.promise,
        listResponse([comment(1, 0, 'Parent'), comment(3, 1, 'Sent reply')]),
      ],
      [post.promise],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const refreshing = client.setPageKey('article-a')
    await openReplyDraft(container, 'Sent reply')
    refresh.resolve(listResponse([comment(1, 0, 'Parent'), comment(2, 0, 'Stale refresh')]))
    await refreshing
    post.resolve(jsonResponse(201, { id: 3 }))
    await vi.waitFor(() => expect(container.textContent).toContain('Sent reply'))
    expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
    expect(container.textContent).not.toContain('Stale refresh')
    expect(listURLs).toHaveLength(3)
  })

  it('discards a refresh held for a reply after switching pages or destroying the surface', async () => {
    const refresh = deferred<Response>()
    const post = deferred<Response>()
    const { fetchMock } = routedFetch(
      [listResponse([comment(1, 0, 'Parent')]), refresh.promise, listResponse([comment(5, 0, 'Other page', { mark: 'article-b' })])],
      [post.promise],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const refreshing = client.setPageKey('article-a')
    const reply = await openReplyDraft(container, 'Reply on page A')
    refresh.resolve(listResponse([comment(1, 0, 'Parent'), comment(2, 0, 'Page A refresh')]))
    await refreshing
    await client.setPageKey('article-b')
    expect(reply.isConnected).toBe(false)
    expect(container.textContent).toContain('Other page')
    post.reject(new TypeError('offline'))
    await Promise.resolve()
    expect(container.textContent).not.toContain('Page A refresh')
    expect(container.textContent).not.toContain('Reply on page A')
    client.destroy()
    expect(container.childElementCount).toBe(0)
  })

  it.each(['page change', 'accepted submission'] as const)('resets an open root preview after a %s clears the draft', async (cause) => {
    const { fetchMock } = routedFetch(
      [listResponse([]), listResponse([])],
      [jsonResponse(201, { id: 9 })],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const form = fillIdentityAndContent(container, 'Belongs to the first draft')
    form.querySelector<HTMLButtonElement>('.ecoku-preview-trigger')!.click()
    const preview = form.querySelector<HTMLElement>('.ecoku-composer-preview')!
    expect(preview.textContent).toBe('Belongs to the first draft')
    if (cause === 'page change') await client.setPageKey('article-b')
    else {
      await submitForm(form)
      await vi.waitFor(() => expect(form.querySelector('textarea')!.value).toBe(''))
    }
    expect(form.querySelector('textarea')!.value).toBe('')
    expect(preview.textContent).toBe(zhCN.noPreview)
    expect(form.querySelector('.ecoku-character-count')!.textContent).toBe('0/1000')
  })

  it('reverts a failed sort choice and lets the same choice retry', async () => {
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Older root')]
    const { fetchMock, listURLs } = routedFetch(
      [
        listResponse(newestFirst),
        () => Promise.reject(new TypeError('offline')),
        listResponse([...newestFirst].reverse()),
      ],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    const oldest = container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!
    const order = () => Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent)

    trigger.click()
    oldest.click()
    expect(trigger.textContent).toContain(zhCN.sortOldest)
    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')!.textContent).toBe(zhCN.listFailure))
    expect(trigger.textContent).toContain(zhCN.sortNewest)
    expect(trigger.getAttribute('aria-label')).toContain(zhCN.sortNewest)
    expect(oldest.getAttribute('aria-selected')).toBe('false')
    expect(order()).toEqual(['Newer root', 'Older root'])
    expect(document.activeElement).toBe(trigger)

    trigger.click()
    oldest.click()
    await vi.waitFor(() => expect(order()).toEqual(['Older root', 'Newer root']))
    expect(listURLs).toHaveLength(3)
    expect(listURLs[2].searchParams.get('sort')).toBe('oldest')
    expect(trigger.textContent).toContain(zhCN.sortOldest)
    expect(oldest.getAttribute('aria-selected')).toBe('true')
  })

  it('lets a same-page refresh started during a sort change load the chosen order', async () => {
    const sortRequest = deferred<Response>()
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Older root')]
    const { fetchMock, listURLs } = routedFetch(
      [listResponse(newestFirst), sortRequest.promise, listResponse([...newestFirst].reverse())],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await vi.waitFor(() => expect(listURLs).toHaveLength(2))
    await client.setPageKey('article-a', 'Renamed article')
    sortRequest.resolve(listResponse(newestFirst))
    await Promise.resolve()
    expect(listURLs[2].searchParams.get('sort')).toBe('oldest')
    expect(trigger.textContent).toContain(zhCN.sortOldest)
    expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
      .toEqual(['Older root', 'Newer root'])
  })

  it.each(['sort request', 'refresh that replaced it'] as const)(
    'keeps a reply opened while a sort change is loading, then shows the new order (%s returns)',
    async (path) => {
      const sortRequest = deferred<Response>()
      const refresh = deferred<Response>()
      const post = deferred<Response>()
      const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Parent')]
      const oldestFirst = [...newestFirst].reverse()
      const lists: Reply[] = [listResponse(newestFirst), sortRequest.promise]
      if (path === 'refresh that replaced it') lists.push(refresh.promise)
      const { fetchMock, sent, listURLs } = routedFetch(lists, [post.promise])
      const { client, container } = createClient(fetchMock)
      await client.init()
      const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
      trigger.click()
      container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
      await vi.waitFor(() => expect(listURLs).toHaveLength(2))
      const refreshing = path === 'refresh that replaced it' ? client.setPageKey('article-a', 'Renamed article') : null
      if (refreshing) await vi.waitFor(() => expect(listURLs).toHaveLength(3))

      const reply = await openReplyDraft(container, 'Reply opened after the order was chosen')
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      if (refreshing) {
        refresh.resolve(listResponse(oldestFirst))
        await refreshing
        sortRequest.resolve(listResponse(newestFirst))
      } else {
        sortRequest.resolve(listResponse(oldestFirst))
      }
      post.reject(new TypeError('offline'))
      await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))
      await vi.waitFor(() => expect(reply.querySelector<HTMLElement>('.ecoku-form-error')!.hidden).toBe(false))

      expect(reply.isConnected).toBe(true)
      expect(reply.querySelector('textarea')!.value).toBe('Reply opened after the order was chosen')
      expect(reply.querySelector('.ecoku-form-error')!.textContent).toBe(zhCN.submitNetwork)
      expect(sent).toHaveLength(1)
      // The list on screen keeps its order; the chosen order is still the one requested.
      expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
        .toEqual(['Newer root', 'Parent'])
      expect(trigger.textContent).toContain(zhCN.sortOldest)

      reply.querySelector<HTMLButtonElement>('.ecoku-secondary-button:not(.ecoku-preview-trigger)')!.click()
      expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
      expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
        .toEqual(['Parent', 'Newer root'])
      expect(trigger.textContent).toContain(zhCN.sortOldest)
      expect(listURLs.at(-1)!.searchParams.get('sort')).toBe('oldest')
      expect(document.activeElement).toBe(container.querySelector('[data-comment-id="1"] .ecoku-reply-action'))
    },
  )

  it('still shows a new order chosen while a reply draft was already open', async () => {
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Parent')]
    const { fetchMock } = routedFetch(
      [listResponse(newestFirst), listResponse([...newestFirst].reverse())],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Draft')
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await vi.waitFor(() => expect(container.querySelector('.ecoku-comment-copy')?.textContent).toBe('Parent'))
    expect(trigger.textContent).toContain(zhCN.sortOldest)
  })

  it.each([false, true])(
    'keeps a reply written and sent in an already open form while a sort change loads (prior draft: %s)',
    async (priorDraft) => {
      const sortRequest = deferred<Response>()
      const post = deferred<Response>()
      const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Parent')]
      const { fetchMock, sent, listURLs } = routedFetch(
        [listResponse(newestFirst), sortRequest.promise],
        [post.promise],
      )
      const { client, container } = createClient(fetchMock)
      await client.init()
      container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
      const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
      if (priorDraft) fillIdentityAndContent(reply, 'Written before the order was chosen')
      const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
      trigger.click()
      container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
      await vi.waitFor(() => expect(listURLs).toHaveLength(2))
      fillIdentityAndContent(reply, 'Written after the order was chosen')
      await submitForm(reply)
      await vi.waitFor(() => expect(sent).toHaveLength(1))
      sortRequest.resolve(listResponse([...newestFirst].reverse()))
      post.reject(new TypeError('offline'))
      await vi.waitFor(() => expect(reply.querySelector<HTMLElement>('.ecoku-form-error')!.hidden).toBe(false))

      expect(reply.isConnected).toBe(true)
      expect(reply.querySelector('textarea')!.value).toBe('Written after the order was chosen')
      expect(reply.querySelector('.ecoku-form-error')!.textContent).toBe(zhCN.submitNetwork)
      expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
        .toEqual(['Newer root', 'Parent'])
      expect(trigger.textContent).toContain(zhCN.sortOldest)
      reply.querySelector<HTMLButtonElement>('.ecoku-secondary-button:not(.ecoku-preview-trigger)')!.click()
      expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
        .toEqual(['Parent', 'Newer root'])
    },
  )

  it('does not bring back a held order the visitor has since replaced', async () => {
    const sortRequest = deferred<Response>()
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Parent')]
    const { fetchMock, listURLs } = routedFetch(
      [listResponse(newestFirst), sortRequest.promise, () => Promise.reject(new TypeError('offline'))],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await vi.waitFor(() => expect(listURLs).toHaveLength(2))
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, 'Draft')
    expect(trigger.disabled).toBe(false)
    expect(trigger.getAttribute('aria-disabled')).toBe('true')
    sortRequest.resolve(listResponse([...newestFirst].reverse()))
    await vi.waitFor(() => expect(trigger.hasAttribute('aria-disabled')).toBe(false))
    expect(trigger.textContent).toContain(zhCN.sortOldest)

    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="newest"]')!.click()
    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')!.textContent).toBe(zhCN.listFailure))
    expect(trigger.textContent).toContain(zhCN.sortNewest)
    reply.querySelector<HTMLButtonElement>('.ecoku-secondary-button:not(.ecoku-preview-trigger)')!.click()
    expect(trigger.textContent).toContain(zhCN.sortNewest)
    expect(Array.from(container.querySelectorAll('.ecoku-comment-copy')).map((node) => node.textContent))
      .toEqual(['Newer root', 'Parent'])
  })

  it('reloads after an accepted reply even when a sort request was still loading', async () => {
    const sortRequest = deferred<Response>()
    const post = deferred<Response>()
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Parent')]
    const { fetchMock, listURLs } = routedFetch(
      [
        listResponse(newestFirst),
        sortRequest.promise,
        listResponse([comment(1, 0, 'Parent'), comment(3, 1, 'Accepted reply'), comment(2, 0, 'Newer root')]),
      ],
      [post.promise],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await vi.waitFor(() => expect(listURLs).toHaveLength(2))
    await openReplyDraft(container, 'Accepted reply')
    post.resolve(jsonResponse(201, { id: 3 }))
    await vi.waitFor(() => expect(container.textContent).toContain('Accepted reply'))
    // The stale order request arrives late and is ignored.
    sortRequest.resolve(listResponse([...newestFirst].reverse()))
    await Promise.resolve()
    expect(listURLs).toHaveLength(3)
    expect(listURLs[2].searchParams.get('sort')).toBe('oldest')
    expect(container.textContent).toContain('Accepted reply')
    expect(trigger.textContent).toContain(zhCN.sortOldest)
  })

  const pageOne = (extra: RawComment[] = []) =>
    listResponse([comment(1, 0, 'Parent'), ...extra], { page: 1, pageCount: 2, total: 2 + extra.length })
  const pageTwo = (extra: RawComment[] = []) =>
    listResponse([comment(5, 0, 'Second page root'), ...extra], { page: 2, pageCount: 2, total: 2 + extra.length })
  const rootForm = (container: HTMLElement) =>
    container.querySelector<HTMLFormElement>('.ecoku-composer:not(.ecoku-reply-composer)')!
  const cancelReply = (reply: HTMLFormElement) =>
    reply.querySelector<HTMLButtonElement>('.ecoku-secondary-button:not(.ecoku-preview-trigger)')!.click()
  const nextPage = (container: HTMLElement) =>
    container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!.click()

  it.each(['reload', 'sort change before the reply was opened', 'page change before the reply was opened'] as const)(
    'keeps another reply draft when a root comment is accepted during a %s',
    async (pending) => {
      const inFlight = deferred<Response>()
      const post = deferred<Response>()
      const { fetchMock, listURLs } = routedFetch(
        [
          pageOne(),
          inFlight.promise,
          pending === 'page change before the reply was opened'
            ? pageTwo([comment(9, 0, 'New root')])
            : pageOne([comment(9, 0, 'New root')]),
        ],
        [post.promise],
      )
      const { client, container } = createClient(fetchMock)
      await client.init()
      if (pending === 'page change before the reply was opened') nextPage(container)
      if (pending === 'sort change before the reply was opened') {
        container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!.click()
        container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
      }
      container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
      const reply = fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Reply draft')
      if (pending === 'reload') void client.reload()
      await vi.waitFor(() => expect(listURLs).toHaveLength(2))

      const root = rootForm(container)
      fillIdentityAndContent(root, 'New root')
      await submitForm(root)
      post.resolve(jsonResponse(201, { id: 9 }, 'submitted'))
      await vi.waitFor(() => expect(listURLs).toHaveLength(3))
      await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))
      inFlight.resolve(pageOne([comment(8, 0, 'Stale list')]))
      await new Promise(resolve => setTimeout(resolve, 0))

      const targetPage = pending === 'page change before the reply was opened' ? '2' : '1'
      // The accepted comment is re-read by id; the server answers with the page that holds it.
      expect(listURLs[2].searchParams.get('around')).toBe('9')
      expect(listURLs[2].searchParams.has('page')).toBe(false)
      expect(listURLs[2].searchParams.get('sort'))
        .toBe(pending === 'sort change before the reply was opened' ? 'oldest' : 'newest')
      expect(reply.isConnected).toBe(true)
      expect(reply.querySelector('textarea')!.value).toBe('Reply draft')
      expect(container.textContent).not.toContain('New root')
      cancelReply(reply)
      expect(container.textContent).toContain('New root')
      expect(container.textContent).not.toContain('Stale list')
      expect(container.querySelector('.ecoku-pagination-status')?.textContent)
        .toBe(`${targetPage}/2`)
    },
  )

  it.each([
    ['reply', 'GET first'],
    ['reply', 'POST first'],
    ['root comment', 'GET first'],
    ['root comment', 'POST first'],
  ] as const)(
    'shows the page holding an accepted %s over an earlier page change (%s)',
    async (sentFrom, order) => {
      const pageRequest = deferred<Response>()
      const post = deferred<Response>()
      const { fetchMock, listURLs } = routedFetch(
        [pageOne(), pageRequest.promise, pageTwo([comment(9, sentFrom === 'reply' ? 5 : 0, 'After acceptance')])],
        [post.promise],
      )
      const { client, container } = createClient(fetchMock)
      await client.init()
      nextPage(container)
      await vi.waitFor(() => expect(listURLs).toHaveLength(2))
      container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
      const reply = fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Reply')
      const form = sentFrom === 'reply' ? reply : fillIdentityAndContent(rootForm(container), 'Root')
      await submitForm(form)
      if (order === 'GET first') {
        pageRequest.resolve(pageTwo())
        // Drain response/JSON continuations so this covers a held result, not an in-flight GET.
        await new Promise(resolve => setTimeout(resolve, 0))
      }
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('1/2')
      post.resolve(jsonResponse(201, { id: 9 }, 'submitted'))
      await vi.waitFor(() => expect(listURLs).toHaveLength(3))
      await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))
      if (order === 'POST first') {
        pageRequest.resolve(pageTwo([comment(8, 0, 'Stale page')]))
        await new Promise(resolve => setTimeout(resolve, 0))
      }

      expect(listURLs[2].searchParams.get('around')).toBe('9')
      expect(listURLs[2].searchParams.has('page')).toBe(false)
      if (sentFrom === 'root comment') {
        expect(reply.isConnected).toBe(true)
        cancelReply(reply)
      }
      await vi.waitFor(() => expect(container.textContent).toContain('After acceptance'))
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('2/2')
      expect(container.textContent).not.toContain('Stale page')
    },
  )

  it.each([
    ['loading', true],
    ['loading', false],
    ['held', true],
    ['held', false],
  ] as const)('keeps pagination intent through a same-key refresh (%s, succeeds: %s)', async (stage, succeeds) => {
    const pageRequest = deferred<Response>()
    const refresh = deferred<Response>()
    const { fetchMock, listURLs } = routedFetch([pageOne(), pageRequest.promise, refresh.promise], [])
    const { client, container } = createClient(fetchMock)
    await client.init()
    nextPage(container)
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    const reply = fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Draft')
    if (stage === 'held') {
      pageRequest.resolve(pageTwo([comment(7, 0, 'Held page')]))
      await vi.waitFor(() => expect(container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!.hasAttribute('aria-disabled')).toBe(false))
    }

    const refreshing = client.setPageKey('article-a', 'Updated title')
    expect(listURLs[2].searchParams.get('page')).toBe('2')
    if (succeeds) refresh.resolve(pageTwo([comment(9, 0, 'Newer page')]))
    else refresh.reject(new TypeError('offline'))
    await refreshing
    if (stage === 'loading') {
      pageRequest.resolve(pageTwo([comment(8, 0, 'Stale page')]))
      await new Promise(resolve => setTimeout(resolve, 0))
    }
    expect(reply.isConnected).toBe(true)
    expect(reply.querySelector('textarea')!.value).toBe('Draft')
    if (!succeeds) expect(container.querySelector('.ecoku-status-line')!.textContent).toBe(zhCN.listFailure)
    cancelReply(reply)
    expect(container.querySelector('.ecoku-pagination-status')?.textContent)
      .toBe(succeeds || stage === 'held' ? '2/2' : '1/2')
    if (succeeds) expect(container.textContent).toContain('Newer page')
    else if (stage === 'held') expect(container.textContent).toContain('Held page')
    expect(container.textContent).not.toContain('Stale page')
  })

  it('reports and reverts a sort change when the refresh that replaced it fails', async () => {
    const sortRequest = deferred<Response>()
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Older root')]
    const { fetchMock } = routedFetch(
      [listResponse(newestFirst), sortRequest.promise, () => Promise.reject(new TypeError('offline'))],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await client.setPageKey('article-a')
    await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')!.textContent).toBe(zhCN.listFailure))
    expect(trigger.textContent).toContain(zhCN.sortNewest)
    expect(container.querySelector('.ecoku-comment-copy')?.textContent).toBe('Newer root')
  })

  it('keeps an open reply and its held refresh while the thread is folded', async () => {
    const refresh = deferred<Response>()
    const thread = [comment(1, 0, 'Parent'), comment(3, 1, 'Child')]
    const { fetchMock } = routedFetch(
      [listResponse(thread), refresh.promise, listResponse([...thread, comment(4, 0, 'Should not load')])],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] > .ecoku-comment-row .ecoku-reply-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, 'Unsent reply')
    const refreshing = client.setPageKey('article-a')
    refresh.resolve(listResponse([...thread, comment(2, 0, 'New root')], { commentTotal: 3 }))
    await refreshing
    expect(container.textContent).not.toContain('New root')

    const isHidden = (node: Element): boolean => {
      for (let current: Element | null = node; current; current = current.parentElement) {
        if ((current as HTMLElement).hidden) return true
      }
      return false
    }
    const fold = () => container.querySelector<HTMLButtonElement>('[data-comment-id="1"] > .ecoku-comment-row .ecoku-collapse-button')!
    fold().click()
    // Folding hides the reply with its thread; nothing is discarded and nothing is asked.
    expect(reply.isConnected).toBe(true)
    expect(isHidden(reply)).toBe(true)
    expect(fold().getAttribute('aria-expanded')).toBe('false')
    expect(container.querySelector<HTMLElement>('[data-comment-id="1"] > .ecoku-children')!.hidden).toBe(true)
    expect(container.textContent).not.toContain('New root')

    fold().click()
    expect(isHidden(reply)).toBe(false)
    expect(reply.querySelector('textarea')!.value).toBe('Unsent reply')
    cancelReply(reply)
    expect(container.textContent).toContain('New root')
    expect(container.querySelector('.ecoku-section-title')!.textContent).toBe(zhCN.commentCount(3))
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('keeps a reply that is being sent when its thread is folded', async () => {
    const post = deferred<Response>()
    const { fetchMock } = routedFetch(
      [listResponse([comment(1, 0, 'Parent'), comment(3, 1, 'Child')])],
      [post.promise],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] > .ecoku-comment-row .ecoku-reply-action')!.click()
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    fillIdentityAndContent(reply, 'Reply in flight')
    await submitForm(reply)
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] > .ecoku-comment-row .ecoku-collapse-button')!.click()
    post.reject(new TypeError('offline'))
    await vi.waitFor(() => expect(reply.querySelector('.ecoku-form-error')!.textContent).toBe(zhCN.submitNetwork))
    expect(reply.isConnected).toBe(true)
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] > .ecoku-comment-row .ecoku-collapse-button')!.click()
    expect(reply.querySelector('textarea')!.value).toBe('Reply in flight')
  })

  it('applies a held refresh before opening a different reply and keeps the first draft', async () => {
    const refresh = deferred<Response>()
    const { fetchMock } = routedFetch(
      [listResponse([comment(1, 0, 'First'), comment(2, 0, 'Second')]), refresh.promise],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Draft to keep')
    const refreshing = client.setPageKey('article-a')
    refresh.resolve(listResponse([comment(1, 0, 'First'), comment(2, 0, 'Second'), comment(5, 0, 'Fresh root')]))
    await refreshing
    const confirm = vi.fn(() => false)
    vi.stubGlobal('confirm', confirm)
    container.querySelector<HTMLButtonElement>('[data-comment-id="2"] .ecoku-reply-action')!.click()
    expect(confirm).not.toHaveBeenCalled()
    expect(container.textContent).toContain('Fresh root')
    const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    expect(container.querySelectorAll('.ecoku-reply-composer')).toHaveLength(1)
    expect(reply.closest('[data-comment-id]')?.getAttribute('data-comment-id')).toBe('2')
    expect(reply.isConnected).toBe(true)
    expect(reply.querySelector('textarea')!.value).toBe('')

    // The first reply's text waits in memory and returns when that reply is opened again.
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    const reopened = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
    expect(reopened.closest('[data-comment-id]')?.getAttribute('data-comment-id')).toBe('1')
    expect(reopened.querySelector('textarea')!.value).toBe('Draft to keep')
    // Cancelling discards it for good.
    cancelReply(reopened)
    container.querySelector<HTMLButtonElement>('[data-comment-id="1"] .ecoku-reply-action')!.click()
    expect(container.querySelector<HTMLFormElement>('.ecoku-reply-composer textarea')!.value).toBe('')
    expect(confirm).not.toHaveBeenCalled()
  })

  it('keeps the newer sort when an older list response arrives late', async () => {
    const stale = deferred<Response>()
    const newestFirst = [comment(2, 0, 'Newer root'), comment(1, 0, 'Older root')]
    const { fetchMock } = routedFetch(
      [listResponse(newestFirst), stale.promise, listResponse([...newestFirst].reverse())],
      [],
    )
    const { client, container } = createClient(fetchMock)
    await client.init()
    const refreshing = client.setPageKey('article-a')
    const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
    trigger.click()
    container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
    await vi.waitFor(() => expect(container.querySelector('.ecoku-comment-copy')?.textContent).toBe('Older root'))
    stale.resolve(listResponse(newestFirst))
    await refreshing
    expect(container.querySelector('.ecoku-comment-copy')?.textContent).toBe('Older root')
    expect(trigger.textContent).toContain(zhCN.sortOldest)
  })
})

describe('comment section v20 behavior', () => {
  const scrolled: Array<{ element: Element; options: unknown }> = []
  const originalScrollIntoView = Element.prototype.scrollIntoView

  beforeEach(() => {
    scrolled.length = 0
    Element.prototype.scrollIntoView = function (this: Element, options?: unknown) {
      scrolled.push({ element: this, options })
    } as typeof Element.prototype.scrollIntoView
  })

  afterEach(() => {
    Element.prototype.scrollIntoView = originalScrollIntoView
    window.location.hash = ''
  })

  // The DOM queues `hashchange` as a task; waiting one task lets it arrive like a real navigation.
  const setHash = async (hash: string) => {
    window.location.hash = hash
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const listURL = (fetchMock: ReturnType<typeof vi.fn>, index: number) => new URL(String(fetchMock.mock.calls[index]?.[0]))
  const rowOf = (container: HTMLElement, id: number) =>
    container.querySelector<HTMLElement>(`[data-comment-id="${id}"] > .ecoku-comment-row`)!
  const isHidden = (node: Element): boolean => {
    for (let current: Element | null = node; current; current = current.parentElement) {
      if ((current as HTMLElement).hidden) return true
    }
    return false
  }

  describe('comment links', () => {
    it('opens the page holding a linked comment, then focuses and briefly highlights it', async () => {
      await setHash('#ecoku-comment-7')
      const fetchMock = vi.fn<typeof fetch>(async () => listResponse(
        [comment(5, 0, 'Second page root'), comment(6, 5, 'Child'), comment(7, 6, 'Linked reply')],
        { page: 2, pageCount: 3, total: 7 },
      ))
      const { client, container } = createClient(fetchMock)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await client.init()
      const request = listURL(fetchMock, 0)
      expect(request.searchParams.get('around')).toBe('7')
      expect(request.searchParams.has('page')).toBe(false)
      expect(request.searchParams.get('pageSize')).toBe('3')
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('2/3')
      const row = rowOf(container, 7)
      await vi.waitFor(() => expect(document.activeElement).toBe(row))
      expect(row.tabIndex).toBe(-1)
      expect(row.dataset.highlight).toBe('true')
      expect(scrolled.some((entry) => entry.element === row)).toBe(true)
      await vi.advanceTimersByTimeAsync(1200)
      expect(row.hasAttribute('data-highlight')).toBe(false)
      // The SDK reads the address; it never rewrites it.
      expect(window.location.hash).toBe('#ecoku-comment-7')
    })

    it('scrolls instantly when the visitor prefers reduced motion', async () => {
      vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({ matches: query.includes('reduce'), media: query }) as MediaQueryList)
      await setHash('#ecoku-comment-1')
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Linked')])))
      await client.init()
      await vi.waitFor(() => expect(document.activeElement).toBe(rowOf(container, 1)))
      expect(scrolled.find((entry) => entry.element === rowOf(container, 1))?.options).toEqual({ behavior: 'auto', block: 'center' })
    })

    it('says so when the linked comment is not on the page the server returned', async () => {
      await setHash('#ecoku-comment-99')
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'First page root')])))
      await client.init()
      await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.deepLinkMissing))
      expect(container.textContent).toContain('First page root')
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('1/1')
    })

    it('reveals a comment on the current page through a hash change without a request, unfolding its thread', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root'), comment(2, 1, 'Folded child')]))
      const { client, container } = createClient(fetchMock)
      await client.init()
      rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-collapse-button')!.click()
      expect(isHidden(rowOf(container, 2))).toBe(true)

      await setHash('#ecoku-comment-2')
      await vi.waitFor(() => expect(document.activeElement).toBe(rowOf(container, 2)))
      expect(isHidden(rowOf(container, 2))).toBe(false)
      expect(rowOf(container, 1).querySelector('.ecoku-collapse-button')?.getAttribute('aria-expanded')).toBe('true')
      expect(rowOf(container, 2).dataset.highlight).toBe('true')
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('loads the page around a comment linked after the list has loaded', async () => {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const around = new URL(String(input)).searchParams.get('around')
        if (around === '8') return listResponse([comment(8, 0, 'Third page root')], { page: 3, pageCount: 3, total: 7 })
        return listResponse([comment(1, 0, 'First page root')], { page: 1, pageCount: 3, total: 7 })
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      await setHash('#ecoku-comment-8')
      await vi.waitFor(() => expect(document.activeElement).toBe(rowOf(container, 8)))
      const request = listURL(fetchMock, fetchMock.mock.calls.length - 1)
      expect(request.searchParams.get('around')).toBe('8')
      expect(request.searchParams.has('page')).toBe(false)
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('3/3')
    })

    it('keeps the page on screen when a later link points at a comment it cannot find', async () => {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input))
        if (url.searchParams.get('around') === '99') return listResponse([comment(1, 0, 'First page root')], { page: 1, pageCount: 3, total: 7 })
        return listResponse([comment(8, 0, 'Third page root')], { page: 3, pageCount: 3, total: 7 })
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('3/3')
      await setHash('#ecoku-comment-99')
      await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.deepLinkMissing))
      expect(listURL(fetchMock, fetchMock.mock.calls.length - 1).searchParams.get('around')).toBe('99')
      expect(container.textContent).toContain('Third page root')
      expect(container.textContent).not.toContain('First page root')
      expect(container.querySelector('.ecoku-pagination-status')?.textContent).toBe('3/3')
    })

    it.each(['#comments', '#ecoku-comment-abc', '#ecoku-comment-0'])('ignores the unrelated hash %s', async (hash) => {
      const fetchMock = vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root')]))
      await setHash(hash)
      const { client, container } = createClient(fetchMock)
      await client.init()
      expect(listURL(fetchMock, 0).searchParams.get('page')).toBe('1')
      expect(listURL(fetchMock, 0).searchParams.has('around')).toBe(false)
      window.dispatchEvent(new HashChangeEvent('hashchange'))
      await Promise.resolve()
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(document.activeElement).toBe(document.body)
      expect(container.querySelector('.ecoku-status-line')?.textContent).toBe('')
    })
  })

  describe('after posting', () => {
    it.each(['root', 'reply'] as const)('re-reads the page around a new %s and lands on it', async (composer) => {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/api/comment/submit')) return jsonResponse(201, { id: 9 }, 'submitted')
        if (url.searchParams.get('around') === '9') {
          return listResponse([comment(1, 0, 'Root'), comment(9, composer === 'reply' ? 1 : 0, 'Fresh post')], { page: 1, pageCount: 2, total: 4 })
        }
        return listResponse([comment(1, 0, 'Root')], { page: 1, pageCount: 2, total: 3 })
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!.click()
      container.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!.click()
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
      await vi.waitFor(() => expect(container.querySelector('.ecoku-sort-trigger')?.hasAttribute('aria-disabled')).toBe(false))
      if (composer === 'reply') rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
      const form = container.querySelector<HTMLFormElement>(composer === 'reply' ? '.ecoku-reply-composer' : '.ecoku-composer')!
      await submitForm(fillIdentityAndContent(form, 'Fresh post'))
      await vi.waitFor(() => expect(document.activeElement).toBe(rowOf(container, 9)))
      const request = listURL(fetchMock, 3)
      expect(request.searchParams.get('around')).toBe('9')
      expect(request.searchParams.get('sort')).toBe('oldest')
      expect(request.searchParams.has('page')).toBe(false)
      expect(rowOf(container, 9).dataset.highlight).toBe('true')
      expect(container.querySelector('.ecoku-status-line')?.textContent)
        .toBe(composer === 'reply' ? '回复已发布。' : '评论已发布。')
      expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
    })

    it('keeps the posted message when the follow-up read fails, and clears a stale list error on success', async () => {
      let listFails = false
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        const url = new URL(String(input))
        if (url.pathname.endsWith('/api/comment/submit')) return jsonResponse(201, { id: 9 }, 'submitted')
        if (listFails) throw new TypeError('offline')
        return listResponse([comment(1, 0, 'Root')])
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      const status = () => container.querySelector('.ecoku-status-line')?.textContent

      listFails = true
      await client.reload()
      await vi.waitFor(() => expect(status()).toBe(zhCN.listFailure))
      listFails = false
      await client.reload()
      expect(status()).toBe('')

      listFails = true
      await submitForm(fillIdentityAndContent(container, 'Posted while reads fail'))
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(5))
      await vi.waitFor(() => expect(status()).toBe(zhCN.submitted))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(status()).toBe(zhCN.submitted)
      // The cleared composer keeps focus for the next comment.
      expect(document.activeElement).toBe(container.querySelector('.ecoku-composer textarea'))
    })

    it('does not refresh quietly after an unconfirmed reply while that reply holds its draft', async () => {
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        if (new URL(String(input)).pathname.endsWith('/api/comment/submit')) throw new TypeError('offline')
        return listResponse([comment(1, 0, 'Root')])
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
      const reply = fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Unsure')
      await submitForm(reply)
      await vi.waitFor(() => expect(reply.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.submitNetwork))
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(fetchMock).toHaveBeenCalledTimes(2)
      // A submission outcome names no field.
      expect(reply.querySelectorAll('[aria-invalid="true"]')).toHaveLength(0)
    })

    it('shows 正在提交… only once a submission takes longer than 300 ms', async () => {
      const post = deferred<Response>()
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        if (new URL(String(input)).pathname.endsWith('/api/comment/submit')) return post.promise
        return listResponse([])
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      const submit = container.querySelector<HTMLButtonElement>('.ecoku-composer .ecoku-primary-button')!
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      await submitForm(fillIdentityAndContent(container))
      expect(submit.getAttribute('aria-disabled')).toBe('true')
      expect(submit.textContent).toBe(zhCN.submitComment)
      await vi.advanceTimersByTimeAsync(299)
      expect(submit.textContent).toBe(zhCN.submitComment)
      await vi.advanceTimersByTimeAsync(1)
      expect(submit.textContent).toBe(zhCN.submitting)
      post.resolve(jsonResponse(429, null))
      await vi.waitFor(() => expect(submit.hasAttribute('aria-disabled')).toBe(false))
      expect(submit.textContent).toBe(zhCN.submitComment)
      expect(container.querySelector('.ecoku-composer .ecoku-form-error')?.textContent).toBe(zhCN.submit429)
      expect(container.querySelectorAll('.ecoku-composer [aria-invalid="true"]')).toHaveLength(0)
    })
  })

  describe('list loading', () => {
    it('marks the list busy, dims it after 300 ms and keeps focus on the pager', async () => {
      const second = deferred<Response>()
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        if (new URL(String(input)).searchParams.get('page') === '2') return second.promise
        return listResponse([comment(1, 0, 'First page root')], { page: 1, pageCount: 2, total: 2 })
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      const list = container.querySelector<HTMLElement>('.ecoku-thread-list')!
      const [previous, next] = Array.from(container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button'))
      expect(list.getAttribute('aria-busy')).toBe('false')
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      next.focus()
      next.click()
      expect(list.getAttribute('aria-busy')).toBe('true')
      expect(list.hasAttribute('data-loading')).toBe(false)
      expect(next.getAttribute('aria-disabled')).toBe('true')
      expect(previous.getAttribute('aria-disabled')).toBe('true')
      next.click()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(300)
      expect(list.dataset.loading).toBe('slow')
      expect(document.activeElement).toBe(next)

      // The list start is out of view, so it scrolls back and focus follows to the count heading.
      const heading = container.querySelector<HTMLElement>('.ecoku-section-heading')!
      vi.spyOn(heading, 'getBoundingClientRect').mockReturnValue({ top: -400 } as DOMRect)
      second.resolve(listResponse([comment(3, 0, 'Second page root')], { page: 2, pageCount: 2, total: 2 }))
      await vi.waitFor(() => expect(container.textContent).toContain('Second page root'))
      expect(list.getAttribute('aria-busy')).toBe('false')
      expect(list.hasAttribute('data-loading')).toBe(false)
      expect(scrolled.some((entry) => entry.element === heading)).toBe(true)
      expect(document.activeElement).toBe(container.querySelector('.ecoku-section-title'))
    })

    it('keeps the sort trigger focusable but inert while a list loads', async () => {
      const second = deferred<Response>()
      const fetchMock = vi.fn<typeof fetch>(async (input) => {
        if (new URL(String(input)).searchParams.get('page') === '2') return second.promise
        return listResponse([comment(1, 0, 'Root')], { page: 1, pageCount: 2, total: 2 })
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
      const menu = container.querySelector<HTMLElement>('.ecoku-sort-menu')!
      container.querySelectorAll<HTMLButtonElement>('.ecoku-pager-button')[1]!.click()
      expect(trigger.disabled).toBe(false)
      expect(trigger.getAttribute('aria-disabled')).toBe('true')
      trigger.click()
      expect(menu.hidden).toBe(true)
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      expect(menu.hidden).toBe(true)
      second.resolve(listResponse([comment(3, 0, 'Second')], { page: 2, pageCount: 2, total: 2 }))
      await vi.waitFor(() => expect(trigger.hasAttribute('aria-disabled')).toBe(false))
      trigger.click()
      expect(menu.hidden).toBe(false)
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(menu.hidden).toBe(true)
    })

    it('moves through sort options with one tab stop and closes on Escape', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root')])))
      await client.init()
      const trigger = container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!
      const menu = container.querySelector<HTMLElement>('.ecoku-sort-menu')!
      const newest = menu.querySelector<HTMLButtonElement>('[data-sort="newest"]')!
      const oldest = menu.querySelector<HTMLButtonElement>('[data-sort="oldest"]')!
      trigger.click()
      await vi.waitFor(() => expect(document.activeElement).toBe(newest))
      expect([newest.tabIndex, oldest.tabIndex]).toEqual([0, -1])
      newest.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }))
      expect(document.activeElement).toBe(oldest)
      expect([newest.tabIndex, oldest.tabIndex]).toEqual([-1, 0])
      oldest.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true }))
      expect(document.activeElement).toBe(newest)
      newest.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
      expect(menu.hidden).toBe(true)
      expect(document.activeElement).toBe(trigger)
    })

    it('closes the sort menu on an outside click but not on a pointer press', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root')])))
      await client.init()
      const menu = container.querySelector<HTMLElement>('.ecoku-sort-menu')!
      container.querySelector<HTMLButtonElement>('.ecoku-sort-trigger')!.click()
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      expect(menu.hidden).toBe(false)
      document.body.click()
      expect(menu.hidden).toBe(true)
    })

    it('keeps the composer after a failed refresh once a list has loaded, even with no comments', async () => {
      let fail = false
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => {
        if (fail) throw new TypeError('offline')
        return listResponse([])
      }))
      await client.init()
      expect(container.querySelector('.ecoku-section-title')?.textContent).toBe(zhCN.noCommentCount)
      fail = true
      await client.reload()
      expect(container.querySelector<HTMLElement>('.ecoku-core')?.hidden).toBe(false)
      expect(container.querySelector<HTMLElement>('.ecoku-service-error')?.hidden).toBe(true)
      await vi.waitFor(() => expect(container.querySelector('.ecoku-status-line')?.textContent).toBe(zhCN.listFailure))
    })

    it('keeps the retry button focusable but inert while it reloads', async () => {
      const retryLoad = deferred<Response>()
      const fetchMock = vi.fn<typeof fetch>()
        .mockRejectedValueOnce(new TypeError('offline'))
        .mockReturnValueOnce(retryLoad.promise)
      const { client, container } = createClient(fetchMock)
      await client.init().catch(() => undefined)
      const retry = container.querySelector<HTMLButtonElement>('.ecoku-service-error button')!
      await vi.waitFor(() => expect(retry.closest<HTMLElement>('.ecoku-service-error')?.hidden).toBe(false))
      retry.focus()
      retry.click()
      expect(retry.getAttribute('aria-disabled')).toBe('true')
      retry.click()
      expect(fetchMock).toHaveBeenCalledTimes(2)
      retryLoad.resolve(listResponse([comment(1, 0, 'Back')]))
      await vi.waitFor(() => expect(container.textContent).toContain('Back'))
      expect(document.activeElement).toBe(container.querySelector('.ecoku-section-title'))
    })

    it('leaves the count heading empty until the first list arrives', async () => {
      const first = deferred<Response>()
      const { client, container } = createClient(vi.fn<typeof fetch>().mockReturnValue(first.promise))
      const loading = client.init()
      await Promise.resolve()
      expect(container.querySelector('.ecoku-section-title')?.textContent).toBe('')
      expect(container.querySelector('.ecoku-thread-list')?.getAttribute('aria-busy')).toBe('true')
      first.resolve(listResponse([comment(1, 0, 'Root')]))
      await loading
      expect(container.querySelector('.ecoku-section-title')?.textContent).toBe(zhCN.commentCount(1))
    })
  })

  describe('captcha', () => {
    it('keeps the challenge mounted through list reloads and remounts it when its settings change', async () => {
      const widgets: Array<{ waitForToken: ReturnType<typeof vi.fn>; reset: ReturnType<typeof vi.fn>; remove: ReturnType<typeof vi.fn> }> = []
      const mount = vi.spyOn(captcha, 'mountChallenge').mockImplementation(async () => {
        const widget = { waitForToken: vi.fn(async () => 'token'), reset: vi.fn(), remove: vi.fn() }
        widgets.push(widget)
        return widget
      })
      let sitekey = 'site-key-a'
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root')], {
        formConfig: { ...regressionFormConfig, captcha: { provider: 'turnstile', sitekey } },
      })))
      await client.init()
      await vi.waitFor(() => expect(mount).toHaveBeenCalledTimes(1))
      await client.reload()
      await client.reload()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mount).toHaveBeenCalledTimes(1)
      expect(widgets[0]?.remove).not.toHaveBeenCalled()

      sitekey = 'site-key-b'
      await client.reload()
      await vi.waitFor(() => expect(mount).toHaveBeenCalledTimes(2))
      expect(widgets[0]?.remove).toHaveBeenCalled()
      expect(mount.mock.calls[1]?.[1]).toMatchObject({ sitekey: 'site-key-b' })
      expect(container.querySelector('.ecoku-composer')).not.toBeNull()
    })
  })

  describe('composer validation', () => {
    it('keeps 发布 enabled and names the first problem on submit', async () => {
      const fetchMock = vi.fn<typeof fetch>(async () => listResponse([]))
      const { client, container } = createClient(fetchMock)
      await client.init()
      const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
      const submit = form.querySelector<HTMLButtonElement>('.ecoku-primary-button')!
      const nickname = form.querySelector<HTMLInputElement>('input[type="text"]')!
      const email = form.querySelector<HTMLInputElement>('input[type="email"]')!
      const content = form.querySelector<HTMLTextAreaElement>('textarea')!
      expect(submit.disabled).toBe(false)
      expect(submit.hasAttribute('aria-disabled')).toBe(false)
      await submitForm(form)
      expect(form.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.nicknameRequired)
      expect(nickname.getAttribute('aria-invalid')).toBe('true')
      expect(document.activeElement).toBe(nickname)
      // The error clears as soon as the field is valid.
      setValue(nickname, 'Guest')
      expect(nickname.hasAttribute('aria-invalid')).toBe(false)
      expect(form.querySelector('.ecoku-form-error')?.textContent).toBe('')
      await submitForm(form)
      expect(form.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.emailRequiredInvalid)
      expect(document.activeElement).toBe(email)
      setValue(email, 'guest@example.com')
      await submitForm(form)
      expect(form.querySelector('.ecoku-form-error')?.textContent).toBe(zhCN.contentRequired)
      expect(content.getAttribute('aria-invalid')).toBe('true')
      expect(document.activeElement).toBe(content)
      expect(fetchMock).toHaveBeenCalledTimes(1)
    })

    it('checks a non-empty email or website when the field is left, and tidies both', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([])))
      await client.init()
      const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
      const email = form.querySelector<HTMLInputElement>('input[type="email"]')!
      const website = form.querySelector<HTMLInputElement>('input[type="url"]')!
      const error = form.querySelector<HTMLElement>('.ecoku-form-error')!

      // Typing alone never interrupts with an error; an empty field is left alone on blur.
      setValue(email, 'guest@')
      expect(error.textContent).toBe('')
      email.dispatchEvent(new FocusEvent('blur'))
      expect(error.textContent).toBe(zhCN.emailRequiredInvalid)
      expect(email.getAttribute('aria-invalid')).toBe('true')
      setValue(email, 'guest@example.com')
      expect(error.textContent).toBe('')
      expect(email.hasAttribute('aria-invalid')).toBe(false)
      setValue(email, '  guest@example.com  ')
      email.dispatchEvent(new FocusEvent('blur'))
      expect(email.value).toBe('guest@example.com')

      setValue(website, 'guest.example/profile')
      website.dispatchEvent(new FocusEvent('blur'))
      expect(website.value).toBe('https://guest.example/profile')
      expect(error.textContent).toBe('')
      setValue(website, 'ftp://guest.example')
      website.dispatchEvent(new FocusEvent('blur'))
      expect(error.textContent).toBe(zhCN.websiteInvalid)
      setValue(website, '')
      website.dispatchEvent(new FocusEvent('blur'))
      expect(error.textContent).toBe('')
      expect(website.hasAttribute('aria-invalid')).toBe(false)
    })

    it('submits the composer with Ctrl+Enter or Cmd+Enter', async () => {
      const posts: Record<string, unknown>[] = []
      const fetchMock = vi.fn<typeof fetch>(async (input, init) => {
        if (new URL(String(input)).pathname.endsWith('/api/comment/submit')) {
          posts.push(JSON.parse(String(init?.body)))
          return jsonResponse(201, { id: 10 + posts.length }, 'submitted')
        }
        return listResponse([comment(1, 0, 'Root')])
      })
      const { client, container } = createClient(fetchMock)
      await client.init()
      const form = fillIdentityAndContent(container, 'By keyboard')
      const textarea = form.querySelector<HTMLTextAreaElement>('textarea')!
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', shiftKey: true, ctrlKey: true, bubbles: true, cancelable: true }))
      expect(posts).toHaveLength(0)
      const keydown = new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true })
      textarea.dispatchEvent(keydown)
      expect(keydown.defaultPrevented).toBe(true)
      await vi.waitFor(() => expect(posts).toHaveLength(1))
      expect(posts[0]).toMatchObject({ content: 'By keyboard', parent: 0 })
      await vi.waitFor(() => expect(container.querySelector('.ecoku-comments')?.hasAttribute('aria-busy')).toBe(false))

      rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-reply-action')!.click()
      const reply = fillIdentityAndContent(container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!, 'Reply by keyboard')
      reply.querySelector('textarea')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(posts).toHaveLength(2))
      expect(posts[1]).toMatchObject({ content: 'Reply by keyboard', parent: 1 })
    })
  })

  describe('reply composer', () => {
    it('names the reply target and labels the reply preview', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root', { username: 'Alice' })])))
      await client.init()
      const action = rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-reply-action')!
      expect(action.textContent).toBe(zhCN.reply)
      expect(action.getAttribute('aria-label')).toBe('回复 Alice')
      action.click()
      const reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
      const preview = reply.querySelector<HTMLElement>('.ecoku-composer-preview')!
      expect(preview.getAttribute('role')).toBe('region')
      expect(preview.getAttribute('aria-label')).toBe(zhCN.replyPreview)
      const counter = reply.querySelector<HTMLElement>('.ecoku-character-count')!
      expect(reply.querySelector('textarea')?.getAttribute('aria-describedby')?.split(' ')).toContain(counter.id)
    })

    it('cancels an empty reply with Escape and keeps a non-empty one', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([comment(1, 0, 'Root')])))
      await client.init()
      const action = rowOf(container, 1).querySelector<HTMLButtonElement>('.ecoku-reply-action')!
      action.click()
      let reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
      const textarea = reply.querySelector<HTMLTextAreaElement>('textarea')!
      setValue(textarea, 'Keep me')
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(reply.isConnected).toBe(true)
      setValue(textarea, '   ')
      textarea.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(container.querySelector('.ecoku-reply-composer')).toBeNull()
      expect(document.activeElement).toBe(rowOf(container, 1).querySelector('.ecoku-reply-action'))
      action.click()
      reply = container.querySelector<HTMLFormElement>('.ecoku-reply-composer')!
      expect(reply.querySelector('textarea')?.value).toBe('')
    })
  })

  describe('sticker panel', () => {
    const manifest: smoji.SmojiManifest = {
      version: 1,
      packs: [
        { id: 'one', label: 'One', items: [
          { id: 'a', label: 'A', src: 'https://stickers.example/a.png' },
          { id: 'b', label: 'B', src: 'https://stickers.example/b.png' },
          { id: 'c', label: 'C', src: 'https://stickers.example/c.png' },
        ] },
        { id: 'two', label: 'Two', items: [{ id: 'd', label: 'D', src: 'https://stickers.example/d.png' }] },
      ],
    }

    async function openPanel() {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([], { formConfig: regressionFormConfig })))
      await client.init()
      const form = container.querySelector<HTMLFormElement>('.ecoku-composer')!
      const trigger = form.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')!
      const panel = form.querySelector<HTMLElement>('.ecoku-smoji-panel')!
      return { container, form, trigger, panel }
    }

    it('is one tab stop moved with arrow keys, Home and End, and closes on Escape', async () => {
      vi.spyOn(smoji, 'loadSmojiManifest').mockResolvedValue(manifest)
      const { trigger, panel } = await openPanel()
      trigger.click()
      await vi.waitFor(() => expect(panel.querySelectorAll('.ecoku-smoji-item')).toHaveLength(3))
      const items = () => Array.from(panel.querySelectorAll<HTMLButtonElement>('.ecoku-smoji-item'))
      const tabs = () => Array.from(panel.querySelectorAll<HTMLButtonElement>('.ecoku-smoji-tab'))
      const stops = () => [...tabs(), ...items()].filter((control) => control.tabIndex === 0)
      const press = (key: string) => (document.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await vi.waitFor(() => expect(document.activeElement).toBe(items()[0]))
      expect(stops()).toEqual([items()[0]])
      press('ArrowRight')
      expect(document.activeElement).toBe(items()[1])
      expect(stops()).toEqual([items()[1]])
      press('End')
      expect(document.activeElement).toBe(items()[2])
      press('Home')
      expect(document.activeElement).toBe(items()[0])
      press('ArrowLeft')
      expect(document.activeElement).toBe(items()[0])
      press('ArrowUp')
      expect(document.activeElement).toBe(tabs()[0])
      press('ArrowRight')
      expect(document.activeElement).toBe(tabs()[1])
      expect(tabs()[1]?.getAttribute('aria-selected')).toBe('true')
      expect(items().map((item) => item.title)).toEqual(['D'])
      press('ArrowDown')
      expect(document.activeElement).toBe(items()[0])
      expect(stops()).toEqual([items()[0]])
      press('Escape')
      expect(panel.hidden).toBe(true)
      expect(document.activeElement).toBe(trigger)
    })

    it('closes when keyboard focus leaves for another control', async () => {
      vi.spyOn(smoji, 'loadSmojiManifest').mockResolvedValue(manifest)
      const { form, trigger, panel } = await openPanel()
      trigger.click()
      await vi.waitFor(() => expect(panel.querySelectorAll('.ecoku-smoji-item')).toHaveLength(3))
      const outside = form.querySelector<HTMLButtonElement>('.ecoku-primary-button')!
      panel.querySelector('.ecoku-smoji-item')!.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }))
      expect(panel.hidden).toBe(true)
      expect(trigger.getAttribute('aria-expanded')).toBe('false')
    })

    it('shows the loading line only when the sticker list is slow', async () => {
      const pending = deferred<smoji.SmojiManifest>()
      vi.spyOn(smoji, 'loadSmojiManifest').mockReturnValue(pending.promise)
      const { trigger, panel } = await openPanel()
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      trigger.click()
      expect(panel.hidden).toBe(false)
      expect(panel.textContent).toBe('')
      await vi.advanceTimersByTimeAsync(300)
      expect(panel.textContent).toBe(zhCN.loadingStickers)
      pending.resolve(manifest)
      await vi.waitFor(() => expect(panel.querySelectorAll('.ecoku-smoji-item')).toHaveLength(3))
      expect(document.activeElement).toBe(panel.querySelector('.ecoku-smoji-item'))
    })

    it('inserts a sticker through the editing history when the browser supports it', async () => {
      vi.spyOn(smoji, 'loadSmojiManifest').mockResolvedValue(manifest)
      const { form, trigger, panel } = await openPanel()
      const textarea = form.querySelector<HTMLTextAreaElement>('textarea')!
      setValue(textarea, 'Hi ')
      const execCommand = vi.fn((command: string, _ui?: boolean, value?: string) => {
        if (command !== 'insertText') return false
        textarea.setRangeText(value ?? '', textarea.selectionStart, textarea.selectionEnd, 'end')
        textarea.dispatchEvent(new Event('input', { bubbles: true }))
        return true
      })
      Object.defineProperty(document, 'execCommand', { configurable: true, value: execCommand })
      try {
        trigger.click()
        await vi.waitFor(() => expect(panel.querySelectorAll('.ecoku-smoji-item')).toHaveLength(3))
        panel.querySelector<HTMLButtonElement>('.ecoku-smoji-item')!.click()
        expect(execCommand).toHaveBeenCalledWith('insertText', false, expect.stringContaining('![smoji:A]'))
        expect(textarea.value.startsWith('Hi ![smoji:A]')).toBe(true)
        expect(document.activeElement).toBe(textarea)
      } finally {
        delete (document as { execCommand?: unknown }).execCommand
      }
    })
  })

  describe('localized fallbacks', () => {
    it('labels an unknown comment time in the comment area language', async () => {
      const { client, container } = createClient(vi.fn<typeof fetch>(async () => listResponse([
        comment(1, 0, 'Root', { created_at: 'not a time', updated_at: 'not a time' }),
      ])), 'article-a', { i18n: 'en' })
      await client.init()
      expect(rowOf(container, 1).querySelector('.ecoku-comment-time')?.textContent).toContain('Unknown time')
    })
  })
})
