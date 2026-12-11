import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchComments } from './fetch'
import { resolveConfig } from './config'
import { prefetchCommentList, resolveEcokuSDKURL, setupEcokuLoader } from './loader-core'

// The loader prefetches the first page. Keep tests off the network: requests
// stay pending until aborted.
function stubPendingFetch() {
  return vi.spyOn(window, 'fetch').mockImplementation((_input, init) => new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')), { once: true })
  }))
}

beforeEach(() => { stubPendingFetch() })
afterEach(() => { vi.restoreAllMocks() })

describe('Ecoku hosted loader', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
    delete (window as Window & { Ecoku?: unknown }).Ecoku
  })

  it('resolves the UMD asset next to the hosted loader', () => {
    expect(resolveEcokuSDKURL(
      'https://ecoku.example/client/ecoku-loader.js',
      'https://ignored.example',
    )).toBe('https://ecoku.example/client/ecoku.umd.js')
  })

  it('requests the SDK by content hash when the build embeds one', () => {
    expect(resolveEcokuSDKURL(
      'https://ecoku.example/client/ecoku-loader.js',
      'https://ignored.example',
      '0123456789ab',
    )).toBe('https://ecoku.example/client/ecoku.umd.js?v=0123456789ab')
  })

  it('prefetches the exact first-page URL the SDK requests', async () => {
    const response = new Response(JSON.stringify({ code: 200, message: 'ok', data: { data: [], total: 0, page: 1, pageCount: 0 } }))
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(response)
    const prefetch = prefetchCommentList(window, 'https://ecoku.example/base//', 'blog', '/posts/测试/', 12)
    expect(prefetch).toBeDefined()
    expect(fetchSpy).toHaveBeenCalledOnce()
    const container = document.createElement('div')
    const config = resolveConfig({ container, serverURL: 'https://ecoku.example/base//', siteId: 'blog', pageKey: '/posts/测试/', pageSize: 12 })
    const sdkFetch = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', sdkFetch)
    try {
      const page = await fetchComments(config, 1, undefined, undefined, prefetch)
      expect(page.page).toBe(1)
      expect(sdkFetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('prefetches the page around a linked comment with the URL the SDK requests', async () => {
    const response = new Response(JSON.stringify({ code: 200, message: 'ok', data: { data: [], total: 0, page: 3, pageCount: 4 } }))
    const fetchSpy = vi.spyOn(window, 'fetch').mockResolvedValue(response)
    const prefetch = prefetchCommentList(window, 'https://ecoku.example/', 'blog', '/a/', 10, 42)
    expect(prefetch?.url).toBe('https://ecoku.example/api/comment/list?siteId=blog&key=%2Fa%2F&around=42&pageSize=10')
    expect(fetchSpy).toHaveBeenCalledOnce()
    const container = document.createElement('div')
    const config = resolveConfig({ container, serverURL: 'https://ecoku.example/', siteId: 'blog', pageKey: '/a/' })
    const sdkFetch = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', sdkFetch)
    try {
      const page = await fetchComments(config, { around: 42 }, undefined, undefined, prefetch)
      // The server says which page holds the comment.
      expect(page.page).toBe(3)
      expect(sdkFetch).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('aborts a prefetch the SDK cannot use and fetches on its own', async () => {
    const abort = vi.fn()
    const container = document.createElement('div')
    const config = resolveConfig({ container, serverURL: 'https://ecoku.example', siteId: 'blog', pageKey: '/a/' })
    const sdkFetch = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({ code: 200, message: 'ok', data: { data: [] } })))
    vi.stubGlobal('fetch', sdkFetch)
    try {
      await fetchComments(config, 2, 'oldest', undefined, { url: 'https://ecoku.example/api/comment/list?siteId=blog&key=%2Fa%2F&page=1&pageSize=10', response: new Promise<Response>(() => {}), abort })
      expect(abort).toHaveBeenCalledOnce()
      expect(sdkFetch).toHaveBeenCalledOnce()
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('does not prefetch for an invalid server URL', () => {
    expect(prefetchCommentList(window, 'ftp://ecoku.example', 'blog', '/', 10)).toBeUndefined()
    expect(prefetchCommentList(window, 'not a url', 'blog', '/', 10)).toBeUndefined()
  })

  it('hands the prefetch to the SDK and releases it once init settles', async () => {
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/prefetch/">
        <div data-ecoku-loader><span data-ecoku-status></span>
          <button data-ecoku-retry type="button" hidden></button></div>
        <div data-ecoku-mount></div>
      </section>`
    let received: { listPrefetch?: { url: string, response: Promise<Response> } } = {}
    const init = vi.fn().mockResolvedValue(undefined)
    const Constructor = vi.fn(function (this: { init: typeof init }, options: typeof received) {
      received = options
      this.init = init
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
    expect(received.listPrefetch?.url).toBe('https://ecoku.example/api/comment/list?siteId=blog&key=%2Fposts%2Fprefetch%2F&page=1&pageSize=10')
    // An unadopted request is aborted rather than left open.
    await expect(received.listPrefetch?.response).rejects.toThrow('aborted')
  })

  it.each([
    ['#ecoku-comment-17', 'around=17'],
    ['#ecoku-comment-0', 'page=1'],
    ['#ecoku-comment-x', 'page=1'],
    ['#comments', 'page=1'],
  ])('prefetches for the page hash %s with %s', async (hash, expected) => {
    window.location.hash = hash
    try {
      document.body.innerHTML = `
        <section data-ecoku-comments data-server-url="https://ecoku.example"
          data-site-id="blog" data-page-key="/posts/linked/">
          <div data-ecoku-loader><span data-ecoku-status></span>
            <button data-ecoku-retry type="button" hidden></button></div>
          <div data-ecoku-mount></div>
        </section>`
      let received: { listPrefetch?: { url: string } } = {}
      const init = vi.fn().mockResolvedValue(undefined)
      ;(window as Window & { Ecoku?: unknown }).Ecoku = vi.fn(function (this: { init: typeof init }, options: typeof received) {
        received = options
        this.init = init
      })
      setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
      await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
      expect(received.listPrefetch?.url).toBe(`https://ecoku.example/api/comment/list?siteId=blog&key=%2Fposts%2Flinked%2F&${expected}&pageSize=10`)
      // The loader reads the hash; it never rewrites it.
      expect(window.location.hash).toBe(hash)
    } finally {
      window.location.hash = ''
    }
  })

  it('initializes every declared comment mount without embedding credentials', async () => {
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/test/" data-page-title="测试"
        data-page-size="12" data-theme="dark" aria-busy="false">
        <div data-ecoku-loader><span data-ecoku-status></span>
          <button data-ecoku-retry type="button" hidden></button></div>
        <div id="ecoku-mount" data-ecoku-mount></div>
      </section>`
    const init = vi.fn().mockResolvedValue(undefined)
    const Constructor = vi.fn(function (this: { init: typeof init }) {
      this.init = init
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())

    expect(Constructor).toHaveBeenCalledWith(expect.objectContaining({
      serverURL: 'https://ecoku.example',
      siteId: 'blog',
      pageKey: '/posts/test/',
      pageTitle: '测试',
      pageSize: 12,
      theme: 'dark',
    }))
    expect(document.querySelector('[data-ecoku-comments]')?.getAttribute('aria-busy')).toBe('false')
  })

  it('starts loading immediately without waiting for intersection', async () => {
    class IdleIntersectionObserver implements IntersectionObserver {
      readonly root = null
      readonly rootMargin = '0px'
      readonly scrollMargin = '0px'
      readonly thresholds = [0]
      disconnect(): void {}
      observe(): void {}
      takeRecords(): IntersectionObserverEntry[] {
        return []
      }
      unobserve(): void {}
    }
    Object.defineProperty(window, 'IntersectionObserver', {
      configurable: true,
      value: IdleIntersectionObserver,
    })
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/eager/">
        <div data-ecoku-loader><span data-ecoku-status>评论区将在滚动到附近时加载。</span>
          <button data-ecoku-retry type="button" hidden></button></div>
        <div data-ecoku-mount></div>
      </section>`
    const init = vi.fn().mockResolvedValue(undefined)
    const Constructor = vi.fn(function (this: { init: typeof init }) {
      this.init = init
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
    expect(document.querySelector('[data-ecoku-status]')?.textContent).toBe('')
    expect((document.querySelector('[data-ecoku-loader]') as HTMLElement | null)?.hidden).toBe(true)
  })

  it('still initializes legacy Twikoo-era class names until hosts migrate', async () => {
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/legacy/">
        <div class="comment-loader"><span class="comment-status"></span>
          <button class="comment-retry" type="button" hidden></button></div>
        <div id="tcomment"></div>
      </section>`
    const init = vi.fn().mockResolvedValue(undefined)
    const Constructor = vi.fn(function (this: { init: typeof init }) {
      this.init = init
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
    expect(Constructor).toHaveBeenCalledWith(expect.objectContaining({
      pageKey: '/posts/legacy/',
    }))
  })

  it('loads a host stylesheet and skips injecting when data-css-url is set', async () => {
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/custom-css/"
        data-css-url="https://cdn.example/ecoku.unstyled.css" aria-busy="false">
        <div data-ecoku-loader hidden><span data-ecoku-status></span>
          <button data-ecoku-retry type="button" hidden></button></div>
        <div data-ecoku-mount></div>
      </section>`
    const init = vi.fn().mockResolvedValue(undefined)
    const Constructor = vi.fn(function (this: { init: typeof init }) {
      this.init = init
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    // Assert the link insertion without fetching the placeholder host.
    const append = vi.spyOn(document.head, 'appendChild').mockImplementation((node) => node)
    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(init).toHaveBeenCalledOnce())
    expect(Constructor).toHaveBeenCalledWith(expect.objectContaining({
      cssURL: 'https://cdn.example/ecoku.unstyled.css',
    }))
    expect(append).toHaveBeenCalledOnce()
    const link = append.mock.calls[0][0] as HTMLLinkElement
    expect(link.dataset.ecokuCss).toBe('')
    expect(link?.href).toBe('https://cdn.example/ecoku.unstyled.css')
    expect(link?.rel).toBe('stylesheet')
  })

  it('passes data-i18n to the SDK and reports failures in that language', async () => {
    document.body.innerHTML = `
      <section data-ecoku-comments data-server-url="https://ecoku.example"
        data-site-id="blog" data-page-key="/posts/english/" data-i18n="en">
        <div data-ecoku-loader hidden><span data-ecoku-status></span>
          <button data-ecoku-retry type="button" hidden></button></div>
        <div data-ecoku-mount></div>
      </section>`
    const init = vi.fn().mockRejectedValue(new Error('offline'))
    const Constructor = vi.fn(function (this: { init: typeof init; destroy: () => void }) {
      this.init = init
      this.destroy = () => {}
    })
    ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

    setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
    await vi.waitFor(() => expect(document.querySelector('[data-ecoku-status]')?.textContent)
      .toBe('The comment service could not start. Try again later.'))
    expect(Constructor).toHaveBeenCalledWith(expect.objectContaining({ i18n: 'en' }))
  })

  it('falls back to the page language and ignores an unsupported data-i18n', async () => {
    document.documentElement.lang = 'zh-TW'
    try {
      document.body.innerHTML = `
        <section data-ecoku-comments data-server-url="https://ecoku.example"
          data-site-id="blog" data-page-key="/posts/hant/" data-i18n="fr">
          <div data-ecoku-loader hidden><span data-ecoku-status></span>
            <button data-ecoku-retry type="button" hidden></button></div>
          <div data-ecoku-mount></div>
        </section>`
      const init = vi.fn().mockRejectedValue(new Error('offline'))
      const Constructor = vi.fn(function (this: { init: typeof init; destroy: () => void }) {
        this.init = init
        this.destroy = () => {}
      })
      ;(window as Window & { Ecoku?: unknown }).Ecoku = Constructor

      setupEcokuLoader(document, window, 'https://ecoku.example/client/ecoku-loader.js')
      await vi.waitFor(() => expect(document.querySelector('[data-ecoku-status]')?.textContent)
        .toBe('評論服務初始化失敗，請稍後重試。'))
      expect(Constructor).toHaveBeenCalledWith(expect.not.objectContaining({ i18n: expect.anything() }))
    } finally { document.documentElement.lang = '' }
  })
})

describe('loader retry races', () => {
  afterEach(() => { vi.useRealTimers(); delete (window as Window & { Ecoku?: unknown }).Ecoku })
  const shell = () => {
    document.body.innerHTML = `<section data-ecoku-comments data-server-url="https://ecoku.example" data-site-id="blog" data-page-key="/">
      <div data-ecoku-loader><span data-ecoku-status></span><button data-ecoku-retry hidden></button></div><div data-ecoku-mount></div></section>`
  }
  it('removes a stalled script and ignores its late load after retry', async () => {
    vi.useFakeTimers(); vi.resetModules(); shell()
    delete (window as Window & { Ecoku?: unknown }).Ecoku
    const { setupEcokuLoader: setup } = await import('./loader-core')
    const append = document.body.appendChild.bind(document.body)
    vi.spyOn(document.body, 'appendChild').mockImplementation((node) => {
      // Keep the node attached but inert; this test controls load/error timing.
      if (node instanceof HTMLScriptElement) node.type = 'application/json'
      return append(node)
    })
    setup(document, window)
    const oldScript = document.querySelector('script[data-ecoku-sdk]')!
    expect(oldScript).not.toBeNull()
    expect(oldScript.isConnected).toBe(true)
    expect(document.querySelector('[data-ecoku-status]')?.textContent).toBe('')
    await vi.advanceTimersByTimeAsync(12000)
    expect(oldScript.isConnected).toBe(false)
    expect(document.querySelector('[data-ecoku-status]')?.textContent).toBe('评论服务响应超时，请稍后重试。')
    ;(document.querySelector('[data-ecoku-retry]') as HTMLElement).click()
    const newScript = document.querySelector('script[data-ecoku-sdk]')!
    expect(newScript).not.toBeNull()
    expect(newScript).not.toBe(oldScript)
    expect(newScript.isConnected).toBe(true)
    const init = vi.fn().mockResolvedValue(undefined)
    ;(window as Window & { Ecoku?: unknown }).Ecoku = class { init = init; destroy() {} }
    oldScript.dispatchEvent(new Event('load'))
    newScript.dispatchEvent(new Event('load'))
    await vi.advanceTimersByTimeAsync(0)
    expect(init).toHaveBeenCalledOnce()
    expect(document.querySelector('[data-ecoku-comments]')?.getAttribute('aria-busy')).toBe('false')
  })
  it('destroys a timed out instance and ignores its late rejection', async () => {
    vi.useFakeTimers(); shell()
    let rejectOld!: (error: Error) => void
    const destroy = vi.fn()
    let calls = 0
    ;(window as Window & { Ecoku?: unknown }).Ecoku = class {
      destroy = destroy
      init() { return ++calls === 1 ? new Promise<void>((_resolve, reject) => { rejectOld = reject }) : Promise.resolve() }
    }
    setupEcokuLoader(document, window)
    await vi.advanceTimersByTimeAsync(12000)
    expect(destroy).toHaveBeenCalledOnce()
    ;(document.querySelector('[data-ecoku-retry]') as HTMLElement).click()
    await vi.advanceTimersByTimeAsync(0)
    rejectOld(new Error('late'))
    await vi.advanceTimersByTimeAsync(0)
    expect(calls).toBe(2)
    expect((document.querySelector('[data-ecoku-loader]') as HTMLElement).hidden).toBe(true)
  })
})
