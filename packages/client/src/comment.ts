import styles from './style.css?inline'
import {
  DEFAULT_COMMENT_FORM_CONFIG,
  normalizePageKey,
  type CommentFormConfig,
  type EcokuLocale,
  type ResolvedEcokuConfig,
} from './config'
import {
  EcokuRequestError,
  fetchComments,
  submitComment,
  type CommentData,
  type CommentDraft,
  type CommentListTarget,
  type CommentPage,
  type CommentSort,
  type EcokuListPrefetch,
} from './fetch'
import {
  loadVisitorIdentity,
  saveVisitorIdentity,
  type StoredVisitorIdentity,
} from './identity-store'
import { getMessages, SERVER_CHALLENGE_REQUIRED, type ClientMessages } from './messages'
import { mountChallenge, type ChallengeWidget } from './captcha'
import {
  codePointLength,
  commentIdFromHash,
  createElement,
  DEFAULT_DISPLAY_TIME_ZONE,
  formatCommentTime,
  formatTimeZoneTitle,
  isAbortError,
  isEmailForClient,
  normalizeWebsite,
  prefersReducedMotion,
  resolveTimeZone,
  safeHTTPURL,
} from './util'
import { loadSmojiManifest, renderSmojiContent, smojiMarker, type SmojiManifest } from './smoji'

const MAX_NICKNAME_LENGTH = 80
// Roots are depth zero; the server refuses replies to comments at this depth.
const MAX_REPLY_PARENT_DEPTH = 16
const COMPOSER_ROWS = 7
// A read, a post or a sticker load shorter than this shows no loading state, so it never flickers.
const BUSY_DELAY_MS = 300
// A deep-linked or just-published comment keeps its highlight this long (matches the CSS animation).
const HIGHLIGHT_MS = 1200
// Controls whose focus a re-render moves to the same control of the same comment.
const FOCUS_CONTROLS = [
  'ecoku-collapse-button',
  'ecoku-reply-action',
  'ecoku-comment-time',
  'ecoku-comment-author',
  'ecoku-reply-context',
  'ecoku-comment-row',
]
const STICKER_KEYS = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']
let instanceSequence = 0

// One composer (the root form or an inline reply) as far as validation and posting are concerned.
interface ComposerFields {
  form: HTMLFormElement
  nickname: HTMLInputElement
  email: HTMLInputElement
  website: HTMLInputElement
  textarea: HTMLTextAreaElement
  error: HTMLParagraphElement
  counter: HTMLElement
  submit: HTMLButtonElement
  // The field whose problem the error line shows; null for a submission message.
  errorFor: HTMLElement | null
  slowTimer: number
}

interface ActiveReply extends ComposerFields {
  parentId: number
  trigger: HTMLButtonElement
  identityGrid: HTMLDivElement
  captchaSlot: HTMLDivElement
  captchaGeneration: number
  captchaKey: string
  captchaMounting: boolean
  widget: ChallengeWidget | null
  smojiControl: HTMLElement
}

interface LoadOptions {
  // Keep the view and controls as they are while loading, and fail quietly on screen.
  silent?: boolean
  // Reload the view on screen rather than navigate (keeps folds; waits for a reply draft).
  refresh?: boolean
  // Replace a list request still in flight instead of yielding to it.
  force?: boolean
  // The control that started this load; it keeps focus, and a pager or sort load scrolls
  // the list start into view.
  origin?: HTMLElement
  scrollToList?: boolean
  // An `around` load for a `#ecoku-comment-ID` link reports a comment it cannot find.
  linked?: boolean
  // The follow-up read after a post keeps 「评论已发布。」, even when it fails.
  keepStatus?: boolean
}

interface FocusSnapshot {
  element: HTMLElement
  commentId: string | null
  control: string | null
}

type IdentityDraft = StoredVisitorIdentity
type ListTarget = CommentListTarget
type StatusKind = 'error' | 'notice' | 'posted'

const setAriaDisabled = (control: HTMLElement, disabled: boolean): void => {
  if (disabled) control.setAttribute('aria-disabled', 'true')
  else control.removeAttribute('aria-disabled')
}
const isAriaDisabled = (control: HTMLElement): boolean => control.getAttribute('aria-disabled') === 'true'
const scrollBehavior = (): ScrollBehavior => (prefersReducedMotion() ? 'auto' : 'smooth')

export class CommentSurface {
  private config: ResolvedEcokuConfig
  // Assigned in the constructor before any copy is written, so an SDK `i18n` override
  // applies even when the first load fails.
  private messages: ClientMessages
  private readonly instanceId = ++instanceSequence
  private readonly root = createElement('div', 'ecoku-comments')
  private readonly core = createElement('div', 'ecoku-core')
  private readonly serviceError = createElement('section', 'ecoku-service-error')
  private readonly retryButton = createElement('button', 'ecoku-secondary-button')
  private readonly sectionHeading = createElement('div', 'ecoku-section-heading')
  private readonly count = createElement('h2', 'ecoku-section-title')
  private readonly sortPicker = createElement('div', 'ecoku-sort-picker')
  private readonly sortTrigger = createElement('button', 'ecoku-sort-trigger')
  private readonly sortTriggerLabel = createElement('span', '')
  private readonly sortMenu = createElement('div', 'ecoku-sort-menu')
  private readonly sortOptions: HTMLButtonElement[] = []
  private readonly rootForm = createElement('form', 'ecoku-composer')
  private readonly nickname = createElement('input', 'ecoku-input')
  private readonly email = createElement('input', 'ecoku-input')
  private readonly website = createElement('input', 'ecoku-input')
  private readonly rootContent = createElement('textarea', 'ecoku-textarea')
  private readonly rootCaptcha = createElement('div', 'ecoku-turnstile-slot ecoku-captcha-slot')
  private readonly rootError = createElement('p', 'ecoku-form-error')
  private readonly characterCount = createElement('span', 'ecoku-character-count', `0/${DEFAULT_COMMENT_FORM_CONFIG.lengthLimit}`)
  private readonly rootSubmit = createElement('button', 'ecoku-primary-button')
  private readonly rootFields: ComposerFields = {
    form: this.rootForm,
    nickname: this.nickname,
    email: this.email,
    website: this.website,
    textarea: this.rootContent,
    error: this.rootError,
    counter: this.characterCount,
    submit: this.rootSubmit,
    errorFor: null,
    slowTimer: 0,
  }
  private readonly statusLine = createElement('p', 'ecoku-status-line')
  private readonly emptyState = createElement('section', 'ecoku-empty-state')
  private readonly threadList = createElement('div', 'ecoku-thread-list')
  private readonly pagination = createElement('nav', 'ecoku-pagination')
  private readonly previousPageButton = createElement('button', 'ecoku-pager-button')
  private readonly paginationStatus = createElement('span', 'ecoku-pagination-status', '1/1')
  private readonly nextPageButton = createElement('button', 'ecoku-pager-button')
  private readonly poweredBy = createElement('p', 'ecoku-powered-by')
  private readonly poweredByLink = createElement('a', '', 'Ecoku')
  private comments: CommentData[] = []
  // Whether a list for the current page key has been shown; failures before that replace the
  // whole comment area with the retry block, failures after it only report in the status line.
  private loaded = false
  private currentPage = 0
  private pageCount = 0
  private rootTotal = 0
  private commentTotal = 0
  private sort: CommentSort | undefined
  private formConfig: CommentFormConfig = { ...DEFAULT_COMMENT_FORM_CONFIG }
  private timeZone = DEFAULT_DISPLAY_TIME_ZONE
  private listController: AbortController | null = null
  private submitController: AbortController | null = null
  private activeReply: ActiveReply | null = null
  // A same-page refresh that arrived while the open reply held a draft. The list is not
  // re-rendered under that draft; the result is applied once the reply is cancelled or sent.
  private deferredList: {
    page: CommentPage
    revision: number
    sort: CommentSort | undefined
    target: ListTarget
    refresh: boolean
  } | null = null
  private refreshRootPreview: () => void = () => {}
  private pendingSort: CommentSort | undefined
  // Threads the visitor folded; kept across refreshes of the same page, cleared on navigation.
  private readonly collapsedThreads = new Set<number>()
  private rootWidget: ChallengeWidget | null = null
  // The provider, sitekey, instance, theme and language the root challenge was mounted for.
  private rootCaptchaKey = ''
  private rootCaptchaMounting = false
  private captchaGeneration = 0
  private requestVersion = 0
  private pageRevision = 0
  private identityRevision = 0
  private identitySaveTail = Promise.resolve()
  private listBusy = false
  // Page the visitor navigated to that is not on screen yet (loading, or held for a reply):
  // a page number, or the page around a linked or just-published comment. Like `pendingSort`,
  // any later request for the current view asks for it instead.
  private pendingTarget: ListTarget | undefined
  // A `#ecoku-comment-ID` link that arrived while a list was loading; it is resolved next.
  private queuedReveal: number | null = null
  // Unsent reply text per parent comment, kept in memory only while this page key is shown.
  private readonly replyDrafts = new Map<number, string>()
  private statusKind: StatusKind | null = null
  private statusToken = 0
  private dimTimer = 0
  private highlightTimer = 0
  private highlighted: HTMLElement | null = null
  // Counts edits and submissions in the open reply, so a list request can tell whether the
  // visitor has written or sent anything since it began.
  private replyActivity = 0
  private submissionBusy = false
  private destroyed = false
  // Outside close listens to click, so a touch scroll that starts on the page keeps menus open.
  private readonly handleDocumentClick = (event: MouseEvent): void => {
    const target = event.target as Node
    if (!this.sortMenu.hidden && !this.sortPicker.contains(target)) this.toggleSortMenu(false)
    for (const control of this.smojiControls) {
      if (!control.contains(target)) this.closeSmojiControl(control)
    }
  }
  private readonly handleHashChange = (): void => {
    const id = commentIdFromHash(window.location.hash)
    if (id !== null) this.revealComment(id)
  }
  private readonly smojiControls = new Set<HTMLElement>()
  private smojiSequence = 0
  private smojiManifestPromise: Promise<SmojiManifest> | null = null
  private smojiManifestController: AbortController | null = null

  // Adopted by the first list request only; later pages always fetch.
  private listPrefetch: EcokuListPrefetch | null

  constructor(config: ResolvedEcokuConfig, listPrefetch?: EcokuListPrefetch) {
    this.config = config
    this.listPrefetch = listPrefetch ?? null
    this.messages = getMessages(config.i18n ?? 'zh-CN')
    this.buildSurface()
  }

  async mount(): Promise<void> {
    this.config.container.replaceChildren(this.root)
    window.addEventListener('hashchange', this.handleHashChange)
    void this.restoreVisitorIdentity().catch(() => {})
    // A `#ecoku-comment-ID` link in the host page opens the page that holds that comment.
    const linked = commentIdFromHash(window.location.hash)
    await this.loadPage(linked === null ? 1 : { around: linked }, { linked: linked !== null })
  }

  async reload(): Promise<void> {
    await this.loadPage(this.viewTarget(), { refresh: true })
  }

  async setPageKey(value: string, pageTitle = ''): Promise<void> {
    const pageKey = normalizePageKey(value)
    this.config = { ...this.config, pageTitle: pageTitle.trim() }
    if (pageKey === this.config.pageKey) {
      await this.loadPage(this.viewTarget(), { silent: true, refresh: true })
      return
    }
    this.pageRevision += 1
    this.deferredList = null
    this.pendingTarget = undefined
    this.queuedReveal = null
    this.abortRequests()
    this.smojiManifestController?.abort()
    this.smojiManifestController = null
    this.smojiManifestPromise = null
    this.closeReply(false)
    this.replyDrafts.clear()
    this.config = { ...this.config, pageKey }
    this.comments = []
    this.loaded = false
    this.currentPage = 0
    this.pageCount = 0
    this.rootTotal = 0
    this.commentTotal = 0
    this.count.textContent = ''
    this.clearRootContent()
    this.clearFormError(this.rootFields)
    this.clearStatus()
    await this.loadPage(1)
  }

  destroy(): void {
    if (this.destroyed) return
    this.destroyed = true
    this.smojiManifestController?.abort()
    this.smojiManifestPromise = null
    this.pageRevision += 1
    this.abortRequests()
    this.closeReply(false)
    this.replyDrafts.clear()
    this.rootWidget?.remove()
    this.rootWidget = null
    window.clearTimeout(this.highlightTimer)
    window.clearTimeout(this.rootFields.slowTimer)
    document.removeEventListener('click', this.handleDocumentClick)
    window.removeEventListener('hashchange', this.handleHashChange)
    this.root.remove()
  }

  private buildSurface(): void {
    this.root.dataset.theme = this.config.theme
    this.root.setAttribute('lang', this.locale())
    this.retryButton.textContent = this.messages.retry
    // Nothing is counted before the first successful read, so the live heading stays silent.
    this.count.textContent = ''
    this.sortTriggerLabel.textContent = this.messages.sortOldest
    this.rootSubmit.textContent = this.messages.submitComment
    this.previousPageButton.textContent = this.messages.previousPage
    this.nextPageButton.textContent = this.messages.nextPage

    if (!this.config.cssURL) {
      const style = createElement('style')
      style.textContent = styles
      this.root.append(style)
    }

    const section = createElement('section', 'ecoku-comment-section')
    section.setAttribute('aria-label', this.messages.ariaComments)
    const heading = this.sectionHeading
    this.count.setAttribute('aria-live', 'polite')
    this.sortTrigger.type = 'button'
    this.sortTrigger.setAttribute('aria-haspopup', 'listbox')
    this.sortTrigger.setAttribute('aria-expanded', 'false')
    this.sortTrigger.setAttribute('aria-label', `${this.messages.ariaSort}: ${this.messages.sortOldest}`)
    const chevron = createElement('span', 'ecoku-sort-chevron')
    chevron.setAttribute('aria-hidden', 'true')
    this.sortTrigger.append(this.sortTriggerLabel, chevron)
    this.sortMenu.setAttribute('role', 'listbox')
    this.sortMenu.setAttribute('aria-label', this.messages.ariaSort)
    this.sortMenu.hidden = true
    const newest = createElement('button', 'ecoku-sort-option', this.messages.sortNewest)
    newest.type = 'button'
    newest.dataset.sort = 'newest'
    newest.setAttribute('role', 'option')
    newest.setAttribute('aria-selected', 'false')
    const oldestButton = createElement('button', 'ecoku-sort-option', this.messages.sortOldest)
    oldestButton.type = 'button'
    oldestButton.dataset.sort = 'oldest'
    oldestButton.setAttribute('role', 'option')
    oldestButton.setAttribute('aria-selected', 'true')
    this.sortOptions.push(newest, oldestButton)
    this.sortMenu.append(newest, oldestButton)
    this.sortPicker.append(this.sortTrigger, this.sortMenu)
    heading.append(this.count, this.sortPicker)

    this.serviceError.hidden = true
    this.serviceError.setAttribute('aria-live', 'polite')
    this.serviceError.setAttribute('aria-atomic', 'true')
    const errorTitle = createElement('h3', '', this.messages.serviceErrorTitle)
    const errorBody = createElement('p', '', this.messages.serviceErrorBody)
    this.retryButton.type = 'button'
    this.serviceError.append(errorTitle, errorBody, this.retryButton)

    this.buildRootComposer()
    this.statusLine.setAttribute('role', 'status')
    this.statusLine.setAttribute('aria-live', 'polite')
    this.statusLine.setAttribute('aria-atomic', 'true')
    this.statusLine.tabIndex = -1

    this.emptyState.hidden = true
    this.emptyState.append(createElement('p', '', this.emptyMessage(this.formConfig.emptyMessage)))
    this.threadList.setAttribute('role', 'list')
    this.threadList.hidden = true
    this.threadList.setAttribute('aria-busy', 'true')
    this.pagination.setAttribute('aria-label', this.messages.paginationLabel)
    this.pagination.hidden = true
    this.previousPageButton.type = 'button'
    this.nextPageButton.type = 'button'
    this.paginationStatus.setAttribute('aria-live', 'polite')
    this.paginationStatus.setAttribute('aria-atomic', 'true')
    const firstSeparator = createElement('span', 'ecoku-pagination-separator', '｜')
    const secondSeparator = createElement('span', 'ecoku-pagination-separator', '｜')
    firstSeparator.setAttribute('aria-hidden', 'true')
    secondSeparator.setAttribute('aria-hidden', 'true')
    this.pagination.append(
      this.previousPageButton,
      firstSeparator,
      this.paginationStatus,
      secondSeparator,
      this.nextPageButton,
    )

    // The credit appears once the list has rendered, whether or not there are more pages.
    this.poweredBy.hidden = true
    this.poweredByLink.href = this.docsHome()
    this.poweredByLink.target = '_blank'
    this.poweredByLink.rel = 'noopener'
    this.poweredBy.append('Powered by ', this.poweredByLink)

    this.core.append(
      this.rootForm,
      heading,
      this.statusLine,
      this.emptyState,
      this.threadList,
      this.pagination,
      this.poweredBy,
    )
    section.append(this.serviceError, this.core)
    this.root.append(section)

    // Busy controls stay focusable (aria-disabled) and return early instead of being disabled.
    this.sortTrigger.addEventListener('click', () => {
      if (isAriaDisabled(this.sortTrigger)) return
      this.toggleSortMenu(this.sortMenu.hidden !== false, true)
    })
    this.sortTrigger.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !this.sortMenu.hidden) {
        event.preventDefault()
        this.toggleSortMenu(false)
        return
      }
      if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault()
        if (isAriaDisabled(this.sortTrigger)) return
        this.toggleSortMenu(true, true)
      }
    })
    this.sortMenu.addEventListener('click', (event) => {
      const option = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-sort]')
      if (option) this.chooseSort(option.dataset.sort === 'newest' ? 'newest' : 'oldest')
    })
    this.sortMenu.addEventListener('keydown', (event) => this.handleSortMenuKeydown(event))
    this.sortMenu.addEventListener('focusin', (event) => {
      const option = (event.target as HTMLElement).closest<HTMLButtonElement>('[data-sort]')
      if (option) this.setSortRovingFocus(option)
    })
    // Keyboard focus moving to a control outside the picker closes the menu. A missing
    // relatedTarget (a window switch, a click on plain text) is left to the outside click.
    this.sortPicker.addEventListener('focusout', (event) => {
      const next = event.relatedTarget
      if (!this.sortMenu.hidden && next instanceof Node && !this.sortPicker.contains(next)) this.toggleSortMenu(false)
    })
    document.addEventListener('click', this.handleDocumentClick)
    this.retryButton.addEventListener('click', () => this.retry())
    this.previousPageButton.addEventListener('click', () => void this.goToPage(this.currentPage - 1, this.previousPageButton))
    this.nextPageButton.addEventListener('click', () => void this.goToPage(this.currentPage + 1, this.nextPageButton))
  }

  private retry(): void {
    if (isAriaDisabled(this.retryButton) || this.listBusy || this.destroyed) return
    // Before the first list arrives a `#ecoku-comment-ID` link still decides the page.
    const linked = this.loaded ? null : commentIdFromHash(window.location.hash)
    void this.loadPage(linked === null ? Math.max(1, this.currentPage) : { around: linked }, {
      origin: this.retryButton,
      linked: linked !== null,
    })
  }

  private toggleSortMenu(open: boolean, focusSelected = false): void {
    if (isAriaDisabled(this.sortTrigger)) open = false
    this.sortMenu.hidden = !open
    this.sortTrigger.setAttribute('aria-expanded', String(open))
    if (!open) return
    // One tab stop: only the selected option is in the tab order.
    const selected = this.sortOptions.find((option) => option.getAttribute('aria-selected') === 'true') ?? this.sortOptions[0]
    this.setSortRovingFocus(selected)
    if (focusSelected) window.setTimeout(() => { if (!this.sortMenu.hidden) selected?.focus() }, 0)
  }

  private setSortRovingFocus(current: HTMLButtonElement | undefined): void {
    for (const option of this.sortOptions) option.tabIndex = option === current ? 0 : -1
  }

  private handleSortMenuKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      this.toggleSortMenu(false)
      this.sortTrigger.focus()
      return
    }
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return
    event.preventDefault()
    const currentIndex = this.sortOptions.indexOf(document.activeElement as HTMLButtonElement)
    const nextIndex = event.key === 'Home'
      ? 0
      : event.key === 'End'
        ? this.sortOptions.length - 1
        : (currentIndex + (event.key === 'ArrowDown' ? 1 : -1) + this.sortOptions.length) % this.sortOptions.length
    this.setSortRovingFocus(this.sortOptions[nextIndex])
    this.sortOptions[nextIndex]?.focus()
  }

  // `pendingSort` is the order the visitor asked for and is still loading; any list request,
  // including a background refresh, uses it. `this.sort` describes the list on screen and only
  // changes when a list in that order arrives. A failed request drops the pending choice.
  private chooseSort(nextSort: CommentSort): void {
    this.toggleSortMenu(false)
    this.sortTrigger.focus()
    if (nextSort === this.requestedSort() || this.listBusy || isAriaDisabled(this.sortTrigger)) {
      this.syncSortUI()
      return
    }
    this.pendingSort = nextSort
    this.syncSortUI()
    void this.loadPage(1, { origin: this.sortTrigger, scrollToList: true })
  }

  // The page the current view is heading to: a pending navigation, else the page on screen.
  private viewTarget(): ListTarget {
    return this.pendingTarget ?? Math.max(1, this.currentPage)
  }

  private requestedSort(): CommentSort {
    return this.pendingSort ?? this.sort ?? this.formConfig.defaultSort
  }

  private setSortDisabled(disabled: boolean): void {
    setAriaDisabled(this.sortTrigger, disabled)
    if (disabled && !this.sortMenu.hidden) this.toggleSortMenu(false)
  }

  private buildRootComposer(): void {
    this.rootForm.noValidate = true
    const identityGrid = createElement('div', 'ecoku-identity-grid')
    this.configureInput(this.nickname, 'text', 'nickname', MAX_NICKNAME_LENGTH * 2)
    this.configureInput(this.email, 'email', 'email', 254)
    this.configureInput(this.website, 'url', 'url', 2048)
    this.nickname.required = true
    identityGrid.append(
      this.field(this.messages.nickname, this.nickname),
      this.field(this.messages.email, this.email),
      this.field(this.messages.website, this.website),
    )

    const messageLabel = createElement('label', 'ecoku-message-field')
    const visuallyHidden = createElement('span', 'ecoku-visually-hidden', this.messages.commentContent)
    this.rootContent.name = 'comment'
    this.rootContent.maxLength = this.formConfig.lengthLimit * 2
    this.rootContent.rows = COMPOSER_ROWS
    this.rootContent.required = true
    this.rootContent.placeholder = this.messages.commentPlaceholder
    messageLabel.append(visuallyHidden, this.rootContent)

    this.rootError.id = `ecoku-root-error-${this.instanceId}`
    this.rootError.setAttribute('role', 'alert')
    this.rootError.tabIndex = -1
    this.rootError.hidden = true

    const footer = createElement('div', 'ecoku-composer-footer')
    this.characterCount.id = `ecoku-root-count-${this.instanceId}`
    this.rootContent.setAttribute('aria-describedby', `${this.rootError.id} ${this.characterCount.id}`)
    const end = createElement('div', 'ecoku-composer-end')
    const previewControl = this.createPreviewControl(this.rootContent, this.messages.commentPreview)
    this.refreshRootPreview = previewControl.refresh
    // 发布 stays enabled: a problem is explained when the visitor tries to post.
    this.rootSubmit.type = 'submit'
    end.append(this.createSmojiControl(this.rootContent), previewControl.button, this.rootSubmit)
    footer.append(this.characterCount, end)
    this.rootForm.append(identityGrid, messageLabel, previewControl.preview, this.rootCaptcha, this.rootError, footer)
    this.applyFormConfig(this.formConfig, false)
    this.bindComposerKeys(this.rootFields)

    for (const control of [this.nickname, this.email, this.website, this.rootContent]) {
      control.addEventListener('input', () => {
        this.onFieldInput(this.rootFields, control)
        if (control !== this.rootContent && this.activeReply?.identityGrid.hidden) {
          const identity = this.identity()
          this.setIdentityControls(
            this.activeReply.nickname,
            this.activeReply.email,
            this.activeReply.website,
            identity,
          )
          this.updateReplyIdentityMode(this.activeReply)
          this.updateReplyFormState(this.activeReply)
        }
      })
    }
    this.rootForm.addEventListener('submit', (event) => void this.handleRootSubmit(event))
  }

  private configureInput(input: HTMLInputElement, type: string, autocomplete: string, maxLength: number): void {
    input.type = type
    input.setAttribute('autocomplete', autocomplete)
    input.maxLength = maxLength
    for (const event of ['input', 'change']) {
      input.addEventListener(event, () => { this.identityRevision += 1 })
    }
  }

  private field(labelText: string, input: HTMLInputElement): HTMLLabelElement {
    const label = createElement('label', 'ecoku-field')
    const labelElement = createElement('span', 'ecoku-field-label', labelText)
    label.append(labelElement, input)
    return label
  }

  private renderAuthor(comment: CommentData): HTMLElement {
    const website = comment.url ? safeHTTPURL(comment.url) : null
    let author: HTMLElement
    if (website) {
      const link = createElement('a', 'ecoku-comment-author', comment.username)
      link.href = website.toString()
      link.target = '_blank'
      link.rel = 'nofollow ugc noopener noreferrer'
      link.referrerPolicy = 'no-referrer'
      author = link
    } else {
      author = createElement('span', 'ecoku-comment-author', comment.username)
    }
    // The default badge follows the comment language; a badge the site chose is shown as written.
    const badgeText = this.formConfig.bloggerBadge === DEFAULT_COMMENT_FORM_CONFIG.bloggerBadge
      ? this.messages.bloggerBadge
      : this.formConfig.bloggerBadge
    if (!comment.isBlogger || !badgeText) return author
    const wrap = createElement('span', 'ecoku-comment-author-wrap')
    const badge = createElement('span', 'ecoku-blogger-badge', badgeText)
    badge.title = this.messages.blogger
    wrap.append(author, badge)
    return wrap
  }

  private applyTimeZone(value?: string): void {
    this.timeZone = resolveTimeZone(value)
  }

  private applyFormConfig(next: CommentFormConfig, initializeSort = true): void {
    const previousSmoji = this.formConfig.smoji
    this.formConfig = { ...next, captcha: { ...next.captcha }, smoji: { ...next.smoji } }
    this.messages = getMessages(this.config.i18n ?? next.locale)
    this.applyLocale()
    if (previousSmoji.manifestUrl !== next.smoji.manifestUrl
      || previousSmoji.imageOrigin !== next.smoji.imageOrigin || previousSmoji.enabled !== next.smoji.enabled) {
      this.smojiManifestController?.abort()
      this.smojiManifestPromise = null
      for (const control of this.smojiControls) {
        this.closeSmojiControl(control)
        const panel = control.querySelector<HTMLElement>('.ecoku-smoji-panel')
        if (panel) { panel.replaceChildren(); delete panel.dataset.loaded }
      }
      for (const form of [this.rootForm, this.activeReply?.form]) {
        const preview = form?.querySelector<HTMLElement>('.ecoku-composer-preview')
        if (preview) { preview.hidden = true; preview.replaceChildren() }
        form?.querySelector('.ecoku-preview-trigger')?.setAttribute('aria-pressed', 'false')
      }
    }
    for (const control of this.smojiControls) control.hidden = !next.smoji.enabled
    this.email.required = next.emailRequired
    this.website.required = next.websiteRequired
    this.website.removeAttribute('placeholder')
    this.rootContent.placeholder = next.placeholder === DEFAULT_COMMENT_FORM_CONFIG.placeholder
      ? this.messages.commentPlaceholder
      : next.placeholder
    this.rootContent.maxLength = next.lengthLimit * 2
    if (initializeSort && this.sort === undefined) {
      this.sort = next.defaultSort
      this.syncSortUI()
    } else if (this.sort === undefined) {
      this.syncSortUI()
    }
    const emptyCopy = this.emptyState.querySelector('p')
    if (emptyCopy) emptyCopy.textContent = this.emptyMessage(next.emptyMessage)
    if (this.activeReply) {
      this.activeReply.email.required = next.emailRequired
      this.activeReply.website.required = next.websiteRequired
      this.activeReply.textarea.maxLength = next.lengthLimit * 2
      // The grid is decided when the reply opens; a new config may reveal it, never hide it.
      this.revealReplyIdentityIfNeeded(this.activeReply)
      this.updateReplyFormState(this.activeReply)
    }
    this.updateRootFormState()
    // Every list read carries the form config. A challenge is remounted only when what it was
    // mounted for changes (or an earlier mount failed), so a solved Cap token or a passed
    // Turnstile survives a page turn and the slot does not empty and refill.
    if (this.rootCaptchaKey !== this.captchaKey() || this.captchaNeedsRetry(this.rootWidget, this.rootCaptchaMounting)) {
      this.syncRootCaptcha()
    }
    const reply = this.activeReply
    if (reply && (reply.captchaKey !== this.captchaKey() || this.captchaNeedsRetry(reply.widget, reply.captchaMounting))) {
      void this.syncReplyCaptcha(reply)
    }
  }

  private captchaKey(): string {
    const { provider, sitekey, instanceUrl } = this.formConfig.captcha
    return provider === 'off' ? 'off' : [provider, sitekey, instanceUrl, this.config.theme, this.locale()].join('\n')
  }

  private captchaNeedsRetry(widget: ChallengeWidget | null, mounting: boolean): boolean {
    return this.formConfig.captcha.provider !== 'off' && !widget && !mounting
  }

  // The SDK `i18n` option wins over the site's saved language.
  private locale(): EcokuLocale {
    return this.config.i18n ?? this.formConfig.locale
  }

  // The site defaults are stored in Simplified Chinese; only a custom message is shown as written.
  private emptyMessage(value: string): string {
    return value === DEFAULT_COMMENT_FORM_CONFIG.emptyMessage
      ? `${this.messages.emptyTitle}\n${this.messages.emptyBody}`
      : value
  }

  // Documentation home in the comment area's language.
  private docsHome(): string {
    const locale = this.locale()
    if (locale === 'en') return 'https://ecoku.zsh.moe/en/'
    if (locale === 'zh-Hant') return 'https://ecoku.zsh.moe/zh-hant/'
    return 'https://ecoku.zsh.moe/'
  }

  private applyLocale(): void {
    this.root.setAttribute('lang', this.locale())
    this.poweredByLink.href = this.docsHome()
    this.root.querySelector<HTMLElement>('.ecoku-comment-section')?.setAttribute('aria-label', this.messages.ariaComments)
    this.retryButton.textContent = this.messages.retry
    this.previousPageButton.textContent = this.messages.previousPage
    this.nextPageButton.textContent = this.messages.nextPage
    if (!this.submissionBusy) this.rootSubmit.textContent = this.messages.submitComment
    this.sortOptions[0].textContent = this.messages.sortNewest
    this.sortOptions[1].textContent = this.messages.sortOldest
    this.sortMenu.setAttribute('aria-label', this.messages.ariaSort)
    this.sortTrigger.setAttribute('aria-label', `${this.messages.ariaSort}: ${this.sortTriggerLabel.textContent}`)
    this.pagination.setAttribute('aria-label', this.messages.paginationLabel)
    const errorTitle = this.serviceError.querySelector('h3')
    const errorBody = this.serviceError.querySelector('p')
    if (errorTitle) errorTitle.textContent = this.messages.serviceErrorTitle
    if (errorBody) errorBody.textContent = this.messages.serviceErrorBody
    const labels = this.rootForm.querySelectorAll<HTMLElement>('.ecoku-field-label')
    ;[this.messages.nickname, this.messages.email, this.messages.website].forEach((value, index) => {
      if (labels[index]) labels[index].textContent = value
    })
    const contentLabel = this.rootForm.querySelector('.ecoku-visually-hidden')
    if (contentLabel) contentLabel.textContent = this.messages.commentContent
    for (const button of this.rootForm.querySelectorAll('.ecoku-preview-trigger')) button.textContent = this.messages.preview
    for (const preview of this.rootForm.querySelectorAll('.ecoku-composer-preview')) preview.setAttribute('aria-label', this.messages.commentPreview)
    for (const control of this.smojiControls) {
      const trigger = control.querySelector('.ecoku-smoji-trigger')
      if (trigger) trigger.textContent = this.messages.sticker
      control.querySelector('.ecoku-smoji-panel')?.setAttribute('aria-label', this.messages.sticker)
      control.querySelector('.ecoku-smoji-tabs')?.setAttribute('aria-label', this.messages.stickerPack)
    }
    this.sortTriggerLabel.textContent = this.sort === 'oldest' ? this.messages.sortOldest : this.messages.sortNewest
  }

  private syncRootCaptcha(): void {
    const generation = ++this.captchaGeneration
    this.rootCaptchaKey = this.captchaKey()
    this.rootWidget?.remove()
    this.rootWidget = null
    this.rootCaptcha.replaceChildren()
    this.rootCaptchaMounting = false
    if (this.formConfig.captcha.provider === 'off') return
    this.rootCaptchaMounting = true
    void mountChallenge(this.rootCaptcha, this.formConfig.captcha, this.config.theme, this.locale()).then((widget) => {
      if (this.destroyed || generation !== this.captchaGeneration) {
        widget?.remove()
        return
      }
      this.rootWidget = widget
    }).catch(() => undefined).finally(() => {
      if (generation === this.captchaGeneration) this.rootCaptchaMounting = false
    })
  }

  private async syncReplyCaptcha(reply: ActiveReply): Promise<void> {
    const generation = ++reply.captchaGeneration
    reply.captchaKey = this.captchaKey()
    reply.widget?.remove()
    reply.widget = null
    reply.captchaSlot.replaceChildren()
    reply.captchaMounting = false
    if (this.formConfig.captcha.provider === 'off') return
    reply.captchaMounting = true
    try {
      const widget = await mountChallenge(reply.captchaSlot, this.formConfig.captcha, this.config.theme, this.locale())
      if (this.destroyed || this.activeReply !== reply || generation !== reply.captchaGeneration) {
        widget?.remove()
        return
      }
      reply.widget = widget
    } catch {
      if (generation === reply.captchaGeneration) reply.widget = null
    } finally {
      if (generation === reply.captchaGeneration) reply.captchaMounting = false
    }
  }

  private syncSortUI(sort = this.requestedSort()): void {
    this.sortTriggerLabel.textContent = sort === 'oldest' ? this.messages.sortOldest : this.messages.sortNewest
    this.sortTrigger.setAttribute('aria-label', `${this.messages.ariaSort}: ${this.sortTriggerLabel.textContent}`)
    for (const option of this.sortOptions) option.setAttribute('aria-selected', String(option.dataset.sort === sort))
  }

  // `silent` keeps the current view and controls while loading. `refresh` marks a reload of the
  // page already on screen (as opposed to navigating to another page, order or key): it keeps
  // collapsed threads. `force` replaces a list request still in flight instead of yielding to it.
  // A refresh asks for the pending page and order (see `viewTarget`), so it carries on any
  // navigation it replaces rather than undoing it.
  //
  // An `{ around: id }` target asks the server for the page that holds that comment; the page
  // it chose comes back in the response, and the comment is then revealed.
  //
  // An open reply with a draft is replaced only by a navigation the visitor chose while that
  // same draft was already there and has not changed since. Any other result (a refresh, or a
  // result arriving after the reply was opened, edited or sent) waits until the reply closes.
  // A new navigation supersedes a navigation held this way; a held refresh of the view on
  // screen stays.
  private async loadPage(targetPage: ListTarget, options: LoadOptions = {}): Promise<void> {
    const silent = options.silent ?? false
    const refresh = options.refresh ?? false
    if (this.destroyed || (this.listBusy && !silent && !options.force)) return
    const target: ListTarget = typeof targetPage === 'number' ? Math.max(1, targetPage) : targetPage
    if (!refresh) {
      this.pendingTarget = target
      if (this.deferredList && !this.deferredList.refresh) this.deferredList = null
    }
    const controller = this.beginListRequest(silent)
    const version = this.requestVersion
    const revision = this.pageRevision
    const sort = this.pendingSort ?? this.sort
    const replyAtStart = this.activeReply
    const activityAtStart = this.replyActivity
    let received = false
    if (!silent && !this.loaded) this.hideListParts()

    try {
      const prefetch = this.listPrefetch
      this.listPrefetch = null
      let result = await fetchComments(this.config, target, sort, controller.signal, prefetch)
      if (!this.isCurrentRequest(version, revision)) return
      if (!result.comments.length && result.pageCount > 0 && result.page > result.pageCount) {
        result = await fetchComments(this.config, result.pageCount, sort, controller.signal)
        if (!this.isCurrentRequest(version, revision)) return
      }
      received = true
      // A link to a comment this page key does not hold keeps the list already on screen.
      if (typeof target === 'object' && options.linked === true && this.loaded
        && !result.comments.some((item) => item.id === target.around)) {
        if (this.pendingTarget === target) this.pendingTarget = undefined
        this.setStatus(this.messages.deepLinkMissing, 'notice')
        return
      }
      const landed = typeof target === 'number' ? target : result.page
      const keepsPlace = refresh && sort === this.sort && landed === this.currentPage
      const reply = this.activeReply
      if (reply && this.replyHasUnsavedInput(reply)
        && (refresh || reply !== replyAtStart || this.replyActivity !== activityAtStart)) {
        // `this.sort` keeps describing the list on screen; a pending order stays pending.
        this.deferredList = { page: result, revision, sort, target, refresh: keepsPlace }
        return
      }
      this.sort = sort
      if (this.pendingSort === sort) this.pendingSort = undefined
      if (this.pendingTarget === target) this.pendingTarget = undefined
      this.applyListPage(result, keepsPlace, { keepPosted: options.keepStatus === true || refresh })
      this.afterListShown(target, options)
    } catch (error) {
      if (isAbortError(error) || !this.isCurrentRequest(version, revision)) return
      if (silent && this.currentPage > 0 && sort === this.sort && target === this.currentPage) return
      this.showListFailure(error, !this.loaded, options)
    } finally {
      if (version === this.requestVersion) {
        // A failed request drops its pending page and order, unless a list for them is already
        // held for a reply.
        if (!received && this.deferredList?.sort !== this.pendingSort) this.pendingSort = undefined
        if (!received && this.deferredList?.target !== this.pendingTarget) this.pendingTarget = undefined
        this.listBusy = false
        this.setListLoading(false)
        this.setSortDisabled(this.submissionBusy)
        this.updatePagination()
        this.syncSortUI()
        this.runQueuedReveal()
      }
    }
  }

  private applyListPage(result: CommentPage, refresh: boolean, status: { keepPosted: boolean }): void {
    this.deferredList = null
    if (!refresh) this.collapsedThreads.clear()
    this.comments = result.comments
    this.loaded = true
    this.currentPage = Math.max(1, Math.min(result.page, result.pageCount))
    this.pageCount = result.pageCount
    this.rootTotal = result.rootTotal
    this.commentTotal = result.commentTotal
    this.applyTimeZone(result.timeZone)
    this.applyFormConfig(result.formConfig)
    this.hideServiceError()
    // A list on screen answers any earlier read failure or missing link; a post's confirmation
    // stays through the reads that follow it.
    if (this.statusKind !== 'posted' || !status.keepPosted) this.clearStatus()
    this.renderComments()
  }

  // Focus and scrolling once a list a visitor asked for is on screen.
  private afterListShown(target: ListTarget, options: LoadOptions): void {
    if (typeof target === 'object' && this.revealLoaded(target.around, options.linked === true)) return
    const origin = options.origin
    if (!origin) return
    const active = document.activeElement
    if (origin === this.retryButton) {
      // The retry block has gone, so reading continues from the count heading.
      if (!active || active === document.body || active === origin) this.focusCountHeading()
      return
    }
    // A page turn from the pager below the list brings the list start back into view, and
    // keyboard focus moves with it.
    if (options.scrollToList && this.revealListStart() && active === origin) this.focusCountHeading()
  }

  // Applies a list held back for a reply draft once that reply has closed.
  private flushDeferredList(): void {
    const deferred = this.deferredList
    this.deferredList = null
    if (!deferred || this.destroyed || this.activeReply || deferred.revision !== this.pageRevision) return
    this.sort = deferred.sort
    if (this.pendingSort === deferred.sort) this.pendingSort = undefined
    if (this.pendingTarget === deferred.target) this.pendingTarget = undefined
    this.applyListPage(deferred.page, deferred.refresh, { keepPosted: true })
    if (!this.listBusy) this.syncSortUI()
  }

  private async goToPage(targetPage: number, origin: HTMLButtonElement): Promise<void> {
    if (
      this.destroyed
      || isAriaDisabled(origin)
      || this.listBusy
      || this.submissionBusy
      || targetPage < 1
      || targetPage > this.pageCount
      || targetPage === this.currentPage
    ) return
    await this.loadPage(targetPage, { origin, scrollToList: true })
  }

  private beginListRequest(silent: boolean): AbortController {
    this.listController?.abort()
    this.listController = new AbortController()
    this.requestVersion += 1
    this.listBusy = !silent
    this.setListLoading(this.listBusy)
    this.setSortDisabled(this.listBusy || this.submissionBusy)
    this.updatePagination()
    return this.listController
  }

  // The old list stays in place while a read runs (aria-busy); it dims only once the read takes
  // longer than BUSY_DELAY_MS, so a quick page turn never flickers.
  private setListLoading(busy: boolean): void {
    window.clearTimeout(this.dimTimer)
    setAriaDisabled(this.retryButton, busy)
    if (busy) {
      this.threadList.setAttribute('aria-busy', 'true')
      this.dimTimer = window.setTimeout(() => {
        if (this.listBusy) this.threadList.dataset.loading = 'slow'
      }, BUSY_DELAY_MS)
      return
    }
    this.threadList.setAttribute('aria-busy', 'false')
    delete this.threadList.dataset.loading
  }

  private isCurrentRequest(version: number, revision: number): boolean {
    return !this.destroyed && version === this.requestVersion && revision === this.pageRevision
  }

  // Before the first list of a page key arrives there is nothing to show below the composer.
  private hideListParts(): void {
    this.emptyState.hidden = true
    this.threadList.hidden = true
    this.pagination.hidden = true
    this.poweredBy.hidden = true
  }

  private hideServiceError(): void {
    this.serviceError.hidden = true
    this.core.hidden = false
  }

  private showListFailure(error: unknown, initial: boolean, options: LoadOptions): void {
    if (initial) {
      this.core.hidden = true
      this.serviceError.hidden = false
      // Focus moves only when the visitor asked for the retry or was inside the comment area
      // that just went away; a failed first load leaves the reader where they are.
      const active = document.activeElement
      if (options.origin === this.retryButton || (active instanceof Node && this.core.contains(active))) {
        this.retryButton.focus({ preventScroll: true })
      }
      return
    }
    // A failed read after a post keeps 「评论已发布。」: the comment was accepted either way.
    if (options.keepStatus && this.statusKind === 'posted') return
    this.setStatus(this.listErrorMessage(error), 'error')
  }

  private listErrorMessage(error: unknown): string {
    if (error instanceof EcokuRequestError) {
      if (error.status === 403) return this.messages.list403
      if (error.status === 429) return this.messages.list429
    }
    return this.messages.listFailure
  }

  // Bring the list start back into view only when it is off screen. Returns whether it scrolled.
  private revealListStart(): boolean {
    const top = this.sectionHeading.getBoundingClientRect().top
    if (top >= 0 && top <= window.innerHeight) return false
    this.sectionHeading.scrollIntoView?.({ behavior: scrollBehavior(), block: 'start' })
    return true
  }

  // The count heading is where reading continues when the control that held focus goes away.
  private focusCountHeading(): void {
    this.count.tabIndex = -1
    this.count.focus({ preventScroll: true })
  }

  // A `#ecoku-comment-ID` link: reveal it here when it is on the page on screen, otherwise load
  // the page that holds it. A link that arrives while a list loads is resolved after that load.
  private revealComment(id: number): void {
    if (this.destroyed) return
    if (this.listBusy) {
      this.queuedReveal = id
      return
    }
    const comment = this.loaded ? this.comments.find((item) => item.id === id) : undefined
    if (comment) {
      if (this.unfoldAncestors(comment)) this.renderComments()
      this.presentComment(id)
      return
    }
    void this.loadPage({ around: id }, { linked: true })
  }

  private runQueuedReveal(): void {
    const id = this.queuedReveal
    if (id === null || this.listBusy) return
    this.queuedReveal = null
    queueMicrotask(() => this.revealComment(id))
  }

  // Reveals a comment in the list just shown. Returns whether it was found and presented.
  private revealLoaded(id: number, linked: boolean): boolean {
    const comment = this.comments.find((item) => item.id === id)
    if (!comment) {
      if (linked) this.setStatus(this.messages.deepLinkMissing, 'notice')
      return false
    }
    if (this.unfoldAncestors(comment)) this.renderComments()
    return this.presentComment(id)
  }

  private unfoldAncestors(comment: CommentData): boolean {
    const byID = new Map(this.comments.map((item) => [item.id, item]))
    const visited = new Set<number>()
    let changed = false
    let parent = comment.parent
    while (parent !== 0 && !visited.has(parent)) {
      visited.add(parent)
      if (this.collapsedThreads.delete(parent)) changed = true
      parent = byID.get(parent)?.parent ?? 0
    }
    return changed
  }

  private rowFor(id: number): HTMLElement | null {
    return this.threadList.querySelector<HTMLElement>(`[data-comment-id="${id}"] > .ecoku-comment-row`)
  }

  // Scrolls a comment into view, moves focus to its row and highlights it for HIGHLIGHT_MS.
  private presentComment(id: number): boolean {
    const row = this.rowFor(id)
    if (!row || this.threadList.hidden || row.closest('[hidden]')) return false
    row.tabIndex = -1
    row.focus({ preventScroll: true })
    row.scrollIntoView?.({ behavior: scrollBehavior(), block: 'center' })
    this.highlight(row)
    return true
  }

  private highlight(row: HTMLElement): void {
    window.clearTimeout(this.highlightTimer)
    this.highlighted?.removeAttribute('data-highlight')
    // Restart the animation when the same row is highlighted again.
    row.removeAttribute('data-highlight')
    void row.offsetWidth
    row.dataset.highlight = 'true'
    this.highlighted = row
    this.highlightTimer = window.setTimeout(() => {
      row.removeAttribute('data-highlight')
      if (this.highlighted === row) this.highlighted = null
    }, HIGHLIGHT_MS)
  }

  private captureFocus(): FocusSnapshot | null {
    const active = document.activeElement
    if (!(active instanceof HTMLElement) || !this.threadList.contains(active)) return null
    return {
      element: active,
      commentId: active.closest<HTMLElement>('[data-comment-id]')?.dataset.commentId ?? null,
      control: FOCUS_CONTROLS.find((name) => active.classList.contains(name)) ?? null,
    }
  }

  // After a re-render, focus returns to the same element (a reply composer that was put back)
  // or to the equivalent control of the same comment.
  private restoreFocus(snapshot: FocusSnapshot | null): void {
    if (!snapshot) return
    const active = document.activeElement
    if (active && active !== document.body && active !== snapshot.element && active.isConnected) return
    if (snapshot.element.isConnected && !snapshot.element.closest('[hidden]')) {
      if (active !== snapshot.element) snapshot.element.focus({ preventScroll: true })
      return
    }
    if (!snapshot.commentId || !snapshot.control) return
    const row = this.threadList.querySelector<HTMLElement>(`[data-comment-id="${snapshot.commentId}"] > .ecoku-comment-row`)
    const target = snapshot.control === 'ecoku-comment-row' ? row : row?.querySelector<HTMLElement>(`.${snapshot.control}`)
    if (!target || target.closest('[hidden]')) return
    if (target === row) row.tabIndex = -1
    target.focus({ preventScroll: true })
  }

  private renderComments(): void {
    const focus = this.captureFocus()
    // An open reply is taken out and put back into its comment, so its draft, identity and
    // pending outcome survive a re-render.
    const reply = this.activeReply
    reply?.form.remove()
    this.highlighted = null
    this.threadList.replaceChildren()
    const byParent = new Map<number, CommentData[]>()
    const roots: CommentData[] = []
    const byID = new Map(this.comments.map((comment) => [comment.id, comment]))
    const knownIds = new Set(byID.keys())
    for (const comment of this.comments) {
      if (comment.parent === 0) {
        roots.push(comment)
      } else if (knownIds.has(comment.parent)) {
        const siblings = byParent.get(comment.parent) || []
        siblings.push(comment)
        byParent.set(comment.parent, siblings)
      }
    }

    const rendered = new Set<number>()
    for (const root of roots) {
      const node = this.renderComment(root, 0, byParent, byID, new Set<number>(), rendered)
      if (node) this.threadList.append(node)
    }
    if (reply) this.reattachReply(reply)

    const visibleCommentTotal = Math.max(this.commentTotal, rendered.size)
    this.count.textContent = visibleCommentTotal > 0 ? this.messages.commentCount(visibleCommentTotal) : this.messages.noCommentCount
    const empty = rendered.size === 0
    this.emptyState.hidden = !empty
    this.threadList.hidden = empty
    this.poweredBy.hidden = false
    this.updatePagination(empty)
    this.root.dataset.rootTotal = String(this.rootTotal)
    this.restoreFocus(focus)
  }

  private reattachReply(reply: ActiveReply): void {
    const row = this.rowFor(reply.parentId)
    const trigger = row?.querySelector<HTMLButtonElement>('.ecoku-reply-action')
    const slot = row?.querySelector<HTMLElement>('.ecoku-reply-slot')
    if (!trigger || !slot) {
      // The comment is not on this page (or can no longer take replies); the draft stays in
      // memory and comes back when its reply is opened again.
      this.closeReply(false, false)
      return
    }
    reply.trigger = trigger
    slot.append(reply.form)
    // A challenge frame does not survive being moved, so it starts again in its new place.
    if (this.formConfig.captcha.provider !== 'off') void this.syncReplyCaptcha(reply)
  }

  // Pager buttons are never `disabled`, so a focused button keeps focus through a load and at
  // either end; `data-edge` styles the end, aria-disabled covers both end and busy.
  private updatePagination(empty = this.comments.length === 0): void {
    const normalizedPageCount = Math.max(1, this.pageCount)
    const normalizedCurrentPage = Math.min(normalizedPageCount, Math.max(1, this.currentPage))
    this.pagination.hidden = !this.loaded || empty || this.pageCount <= 1
    this.paginationStatus.textContent = `${normalizedCurrentPage}/${normalizedPageCount}`
    const busy = this.listBusy || this.submissionBusy
    this.setPagerButton(this.previousPageButton, normalizedCurrentPage <= 1, busy)
    this.setPagerButton(this.nextPageButton, normalizedCurrentPage >= normalizedPageCount, busy)
  }

  private setPagerButton(button: HTMLButtonElement, atEdge: boolean, busy: boolean): void {
    if (atEdge) button.dataset.edge = 'true'
    else delete button.dataset.edge
    setAriaDisabled(button, atEdge || busy)
  }

  private renderComment(
    comment: CommentData,
    depth: number,
    byParent: Map<number, CommentData[]>,
    byID: Map<number, CommentData>,
    ancestors: Set<number>,
    rendered: Set<number>,
  ): HTMLElement | null {
    if (ancestors.has(comment.id) || rendered.has(comment.id)) return null
    rendered.add(comment.id)
    const nextAncestors = new Set(ancestors)
    nextAncestors.add(comment.id)
    const children = byParent.get(comment.id) || []
    const article = createElement('article', `ecoku-comment-node${comment.deleted ? ' ecoku-deleted' : ''}`)
    article.setAttribute('role', 'listitem')
    article.setAttribute('aria-level', String(depth + 1))
    article.dataset.commentId = String(comment.id)
    article.dataset.depth = String(depth + 1)

    const row = createElement('div', 'ecoku-comment-row')
    row.id = `ecoku-comment-${comment.id}`
    row.style.setProperty('--ecoku-depth', String(Math.min(depth, 3)))
    const meta = createElement('header', 'ecoku-comment-meta')
    const metaMain = createElement('div', 'ecoku-comment-meta-main')
    const contentShell = createElement('div', 'ecoku-collapsible-content')
    const childrenContainer = createElement('div', 'ecoku-children')
    childrenContainer.setAttribute('role', 'group')

    if (comment.deleted) {
      metaMain.append(createElement('span', 'ecoku-comment-author', this.messages.deletedAuthor))
    } else {
      metaMain.append(this.renderAuthor(comment))
    }

    const timeLink = createElement('a', 'ecoku-comment-time')
    timeLink.href = `#${row.id}`
    const timeLabel = formatCommentTime(comment.created_at, this.timeZone, this.messages.unknownTime)
    const zoneTitle = formatTimeZoneTitle(this.timeZone)
    const time = createElement('time', '', timeLabel)
    if (comment.created_at) time.dateTime = comment.created_at
    timeLink.title = zoneTitle
    timeLink.setAttribute('aria-label', `${timeLabel}, ${zoneTitle}`)
    timeLink.append(time)
    metaMain.append(timeLink)

    let collapse: HTMLButtonElement | null = null
    const foldedSummary = createElement('span', 'ecoku-folded-summary')
    foldedSummary.hidden = true
    if (children.length > 0) {
      collapse = createElement('button', 'ecoku-collapse-button', '[-]')
      collapse.type = 'button'
      collapse.title = this.messages.collapse
      collapse.setAttribute('aria-label', this.messages.collapse)
      collapse.setAttribute('aria-expanded', 'true')
      metaMain.append(collapse)
    }
    metaMain.append(foldedSummary)

    let replyContext: HTMLElement | null = null
    if (depth >= 3 && comment.parent !== 0) {
      const parent = byID.get(comment.parent)
      if (parent) {
        const replyTarget = createElement('a', 'ecoku-reply-context', this.messages.replyTo(parent.username))
        replyTarget.href = `#ecoku-comment-${parent.id}`
        replyTarget.title = this.messages.replyTarget
        replyContext = replyTarget
      } else {
        replyContext = createElement('span', 'ecoku-reply-context', this.messages.replyTo(this.messages.parentComment))
      }
      metaMain.append(replyContext)
    }

    let replySlot: HTMLElement | null = null
    let replyButton: HTMLButtonElement | null = null
    if (!comment.deleted && depth < MAX_REPLY_PARENT_DEPTH) {
      const trigger = createElement('button', 'ecoku-text-action ecoku-reply-action', this.messages.reply)
      replyButton = trigger
      trigger.type = 'button'
      // The accessible name says whom the reply goes to.
      trigger.setAttribute('aria-label', this.messages.replyAction(comment.username))
      trigger.disabled = this.submissionBusy
      replySlot = createElement('div', 'ecoku-reply-slot')
      trigger.addEventListener('click', () => this.openReply(comment, trigger, replySlot as HTMLElement))
      metaMain.append(trigger)
    }

    meta.append(metaMain)

    const copy = createElement('div', 'ecoku-comment-copy')
    const paragraph = createElement('p')
    if (comment.deleted) paragraph.textContent = this.messages.deletedBody
    else this.renderContent(paragraph, comment.content)
    copy.append(paragraph)
    contentShell.append(copy)
    if (replySlot) contentShell.append(replySlot)

    row.append(meta, contentShell)
    article.append(row)
    for (const child of children) {
      const childNode = this.renderComment(child, depth + 1, byParent, byID, nextAncestors, rendered)
      if (childNode) childrenContainer.append(childNode)
    }
    if (childrenContainer.childElementCount > 0) article.append(childrenContainer)

    if (collapse) {
      const toggle = collapse
      const descendantCount = childrenContainer.querySelectorAll('.ecoku-comment-node').length
      const setCollapsed = (collapsing: boolean): void => {
        toggle.setAttribute('aria-expanded', String(!collapsing))
        toggle.textContent = collapsing ? '[+]' : '[-]'
        toggle.title = collapsing ? this.messages.expand : this.messages.collapse
        toggle.setAttribute('aria-label', toggle.title)
        contentShell.hidden = collapsing
        childrenContainer.hidden = collapsing
        foldedSummary.hidden = !collapsing
        foldedSummary.textContent = collapsing ? this.messages.collapsed(descendantCount) : ''
        if (replyButton) replyButton.hidden = collapsing
        if (replyContext) replyContext.hidden = collapsing
      }
      // A refresh of the same page keeps threads the visitor folded.
      if (this.collapsedThreads.has(comment.id)) setCollapsed(true)
      // Folding hides an open reply in this thread with it; the reply, its draft and any
      // outcome still being sent come back when the thread is unfolded.
      toggle.addEventListener('click', () => {
        const collapsing = toggle.getAttribute('aria-expanded') === 'true'
        if (collapsing) this.collapsedThreads.add(comment.id)
        else this.collapsedThreads.delete(comment.id)
        setCollapsed(collapsing)
      })
    }
    return article
  }

  private openReply(comment: CommentData, trigger: HTMLButtonElement, slot: HTMLElement): void {
    if (this.destroyed || this.submissionBusy || comment.deleted) return
    if (this.activeReply?.parentId === comment.id) {
      const target = this.activeReply.identityGrid.hidden
        ? this.activeReply.textarea
        : this.firstInvalidIdentityControl(this.activeReply) ?? this.activeReply.textarea
      target.focus()
      return
    }
    // The current reply's draft is already kept in `replyDrafts`; switching never asks.
    this.closeReply(false, false)
    // The new reply holds no draft yet, so a refresh held for the previous reply is applied
    // first and the new reply opens in the refreshed list.
    if (this.deferredList) {
      this.flushDeferredList()
      const row = this.root.querySelector<HTMLElement>(`[data-comment-id="${comment.id}"] > .ecoku-comment-row`)
      const freshTrigger = row?.querySelector<HTMLButtonElement>('.ecoku-reply-action')
      const freshSlot = row?.querySelector<HTMLElement>('.ecoku-reply-slot')
      const freshComment = this.comments.find((item) => item.id === comment.id)
      if (!freshTrigger || !freshSlot || !freshComment || freshComment.deleted) return
      this.openReply(freshComment, freshTrigger, freshSlot)
      return
    }
    const form = createElement('form', 'ecoku-composer ecoku-reply-composer')
    form.noValidate = true
    const nickname = createElement('input', 'ecoku-input')
    const email = createElement('input', 'ecoku-input')
    const website = createElement('input', 'ecoku-input')
    this.configureInput(nickname, 'text', 'nickname', MAX_NICKNAME_LENGTH * 2)
    this.configureInput(email, 'email', 'email', 254)
    this.configureInput(website, 'url', 'url', 2048)
    nickname.required = true
    email.required = this.formConfig.emailRequired
    website.required = this.formConfig.websiteRequired
    const identityGrid = createElement('div', 'ecoku-identity-grid ecoku-reply-identity-grid')
    identityGrid.append(
      this.field(this.messages.nickname, nickname),
      this.field(this.messages.email, email),
      this.field(this.messages.website, website),
    )

    const currentIdentity = this.identity()
    this.setIdentityControls(nickname, email, website, currentIdentity)
    const textarea = createElement('textarea', 'ecoku-textarea')
    textarea.maxLength = this.formConfig.lengthLimit * 2
    textarea.rows = COMPOSER_ROWS
    textarea.placeholder = this.messages.replyPlaceholder
    const messageLabel = createElement('label', 'ecoku-message-field')
    const visuallyHidden = createElement('span', 'ecoku-visually-hidden', this.messages.submitReply)
    messageLabel.append(visuallyHidden, textarea)
    const error = createElement('p', 'ecoku-form-error')
    error.id = `ecoku-reply-error-${this.instanceId}-${comment.id}`
    error.setAttribute('role', 'alert')
    error.tabIndex = -1
    error.hidden = true
    const footer = createElement('div', 'ecoku-composer-footer ecoku-reply-footer')
    const counter = createElement('span', 'ecoku-character-count', `0/${this.formConfig.lengthLimit}`)
    counter.id = `ecoku-reply-count-${this.instanceId}-${comment.id}`
    textarea.setAttribute('aria-describedby', `${error.id} ${counter.id}`)
    const end = createElement('div', 'ecoku-composer-end')
    const cancel = createElement('button', 'ecoku-secondary-button', this.messages.cancel)
    cancel.type = 'button'
    // 回复 stays enabled: a problem is explained when the visitor tries to send.
    const submit = createElement('button', 'ecoku-primary-button', this.messages.submitReply)
    submit.type = 'submit'
    const smojiControl = this.createSmojiControl(textarea)
    const previewControl = this.createPreviewControl(textarea, this.messages.replyPreview)
    end.append(smojiControl, previewControl.button, cancel, submit)
    footer.append(counter, end)
    const captchaSlot = createElement('div', 'ecoku-turnstile-slot ecoku-captcha-slot')
    form.append(identityGrid, messageLabel, previewControl.preview, captchaSlot, error, footer)
    // A reply reopened on the same comment picks up the draft it had.
    textarea.value = this.replyDrafts.get(comment.id) ?? ''
    slot.append(form)
    const reply: ActiveReply = {
      parentId: comment.id,
      trigger,
      form,
      nickname,
      email,
      website,
      identityGrid,
      textarea,
      captchaSlot,
      widget: null,
      captchaGeneration: 0,
      captchaKey: '',
      captchaMounting: false,
      error,
      counter,
      submit,
      errorFor: null,
      slowTimer: 0,
      smojiControl,
    }
    this.activeReply = reply
    form.addEventListener('input', () => { this.replyActivity += 1 })
    void this.syncReplyCaptcha(reply)
    this.updateReplyIdentityMode(reply)
    for (const control of [nickname, email, website]) {
      control.addEventListener('input', () => {
        this.onFieldInput(reply, control)
        this.syncReplyIdentityToRoot(reply)
      })
    }
    textarea.addEventListener('input', () => {
      if (textarea.value) this.replyDrafts.set(reply.parentId, textarea.value)
      else this.replyDrafts.delete(reply.parentId)
      this.onFieldInput(reply, textarea)
    })
    cancel.addEventListener('click', () => this.cancelReply())
    // Escape in an empty reply cancels it; the sticker panel handles its own Escape first.
    form.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented || this.submissionBusy) return
      if (event.target instanceof Element && event.target.closest('.ecoku-smoji-panel')) return
      if (textarea.value.trim()) return
      event.preventDefault()
      this.cancelReply()
    })
    this.bindComposerKeys(reply)
    form.addEventListener('submit', (event) => void this.handleReplySubmit(event))
    this.updateReplyFormState(reply)
    if (identityGrid.hidden) textarea.focus()
    else (this.firstInvalidIdentityControl(reply) ?? nickname).focus()
  }

  // 取消 discards this comment's draft; any other close keeps it for the next time.
  private cancelReply(): void {
    if (!this.activeReply) return
    this.replyDrafts.delete(this.activeReply.parentId)
    this.closeReply(true)
  }

  // `applyDeferred` is false where the caller still holds nodes from the current render,
  // such as opening another reply.
  private closeReply(restoreFocus: boolean, applyDeferred = true): void {
    if (!this.activeReply) return
    const { form, trigger, widget, smojiControl, parentId, slowTimer } = this.activeReply
    window.clearTimeout(slowTimer)
    widget?.remove()
    this.smojiControls.delete(smojiControl)
    this.activeReply = null
    form.remove()
    if (applyDeferred && this.deferredList) this.flushDeferredList()
    if (!restoreFocus) return
    const target = trigger.isConnected
      ? trigger
      : this.root.querySelector<HTMLButtonElement>(`[data-comment-id="${parentId}"] > .ecoku-comment-row .ecoku-reply-action`)
    target?.focus()
  }

  // The sticker panel is one tab stop: only the current pack tab or sticker is in the tab order,
  // and arrow keys move across the pack tabs and the grid. Packs load on first open only.
  private createSmojiControl(textarea: HTMLTextAreaElement): HTMLElement {
    const wrapper = createElement('div', 'ecoku-smoji-control')
    const trigger = createElement('button', 'ecoku-smoji-trigger', this.messages.sticker)
    const panel = createElement('div', 'ecoku-smoji-panel')
    trigger.type = 'button'
    trigger.setAttribute('aria-haspopup', 'dialog')
    trigger.setAttribute('aria-expanded', 'false')
    panel.id = `ecoku-smoji-${this.instanceId}-${++this.smojiSequence}`
    panel.setAttribute('role', 'dialog')
    panel.setAttribute('aria-label', this.messages.sticker)
    panel.tabIndex = -1
    trigger.setAttribute('aria-controls', panel.id)
    panel.hidden = true
    wrapper.hidden = !this.formConfig.smoji.enabled
    wrapper.append(trigger, panel)
    this.smojiControls.add(wrapper)

    let showPack: ((index: number) => void) | null = null
    const tabsOf = (): HTMLButtonElement[] => Array.from(panel.querySelectorAll<HTMLButtonElement>('.ecoku-smoji-tab'))
    const itemsOf = (): HTMLButtonElement[] => Array.from(panel.querySelectorAll<HTMLButtonElement>('.ecoku-smoji-item'))
    const setRoving = (current: HTMLButtonElement | undefined): void => {
      for (const control of [...tabsOf(), ...itemsOf()]) control.tabIndex = control === current ? 0 : -1
    }
    const moveTo = (target: HTMLButtonElement | undefined): void => {
      if (!target) return
      setRoving(target)
      target.focus()
    }
    const rovingStop = (): HTMLButtonElement | undefined =>
      [...tabsOf(), ...itemsOf()].find((control) => control.tabIndex === 0) ?? itemsOf()[0] ?? tabsOf()[0]
    const gridColumns = (): number => {
      const grid = panel.querySelector<HTMLElement>('.ecoku-smoji-grid')
      const tracks = grid ? getComputedStyle(grid).gridTemplateColumns : ''
      const count = tracks && tracks !== 'none' ? tracks.split(/\s+/).filter(Boolean).length : 0
      // The default and structural stylesheets both lay the grid out in five columns.
      return count || 5
    }

    wrapper.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && !panel.hidden) {
        event.preventDefault()
        event.stopPropagation()
        this.closeSmojiControl(wrapper)
        trigger.focus()
      }
    })

    panel.addEventListener('keydown', (event) => {
      const target = event.target as HTMLElement
      if (panel.hidden || event.isComposing || !STICKER_KEYS.includes(event.key)
        || event.altKey || event.ctrlKey || event.metaKey) return
      event.preventDefault()
      const tabs = tabsOf()
      const items = itemsOf()
      const forward = getComputedStyle(panel).direction === 'rtl' ? 'ArrowLeft' : 'ArrowRight'
      const backward = forward === 'ArrowLeft' ? 'ArrowRight' : 'ArrowLeft'
      // Focus on the panel itself (while loading, or after a pointer press) resumes the stop.
      if (target === panel) {
        moveTo(rovingStop())
        return
      }
      const tabIndex = tabs.indexOf(target as HTMLButtonElement)
      if (tabIndex >= 0) {
        if (event.key === 'ArrowDown') {
          moveTo(items[0])
          return
        }
        const next = event.key === forward
          ? tabs[(tabIndex + 1) % tabs.length]
          : event.key === backward
            ? tabs[(tabIndex - 1 + tabs.length) % tabs.length]
            : event.key === 'Home'
              ? tabs[0]
              : event.key === 'End'
                ? tabs[tabs.length - 1]
                : undefined
        // A pack tab is activated as focus reaches it.
        if (next && next !== target) showPack?.(tabs.indexOf(next))
        moveTo(next)
        return
      }
      const index = items.indexOf(target as HTMLButtonElement)
      if (index < 0) return
      const columns = gridColumns()
      const selectedTab = tabs.find((tab) => tab.getAttribute('aria-selected') === 'true') ?? tabs[0]
      const next = event.key === forward
        ? items[Math.min(items.length - 1, index + 1)]
        : event.key === backward
          ? items[Math.max(0, index - 1)]
          : event.key === 'ArrowDown'
            ? items[index + columns]
            : event.key === 'ArrowUp'
              ? (index - columns >= 0 ? items[index - columns] : selectedTab)
              : event.key === 'Home'
                ? items[0]
                : items[items.length - 1]
      moveTo(next)
    })

    // Close when focus moves to another control. A missing relatedTarget (a window switch, a
    // click on plain text) is left to the outside click.
    panel.addEventListener('focusout', (event) => {
      const next = event.relatedTarget
      if (panel.hidden || !(next instanceof Element) || panel.contains(next)) return
      if (next === trigger) {
        // A press on 表情 toggles the panel through its own click; keyboard focus arriving on
        // 表情 (Shift+Tab) shows as :focus-visible and closes the panel here.
        window.setTimeout(() => {
          let keyboard = false
          try { keyboard = trigger.matches(':focus-visible') } catch { keyboard = false }
          if (!panel.hidden && keyboard) this.closeSmojiControl(wrapper)
        }, 0)
        return
      }
      this.closeSmojiControl(wrapper)
    })

    const populate = (manifest: SmojiManifest): void => {
      const tabs = createElement('div', 'ecoku-smoji-tabs')
      const grid = createElement('div', 'ecoku-smoji-grid')
      tabs.setAttribute('role', 'tablist')
      tabs.setAttribute('aria-label', this.messages.stickerPack)
      grid.setAttribute('role', 'tabpanel')
      grid.id = `${panel.id}-grid`
      showPack = (index: number): void => {
        grid.replaceChildren()
        manifest.packs[index].items.forEach((item) => {
          const button = createElement('button', 'ecoku-smoji-item')
          button.type = 'button'
          button.title = item.label
          button.tabIndex = -1
          const image = createElement('img')
          image.src = item.src
          image.alt = item.label
          image.loading = 'lazy'
          image.decoding = 'async'
          image.referrerPolicy = 'no-referrer'
          button.append(image)
          button.addEventListener('click', () => {
            if (this.submissionBusy || textarea.disabled) return
            const start = textarea.selectionStart ?? textarea.value.length
            const end = textarea.selectionEnd ?? start
            this.closeSmojiControl(wrapper)
            this.insertText(textarea, smojiMarker(item), start, end)
          })
          grid.append(button)
        })
        grid.setAttribute('aria-labelledby', `${panel.id}-tab-${index}`)
        Array.from(tabs.children).forEach((tab, tabIndex) => {
          tab.setAttribute('aria-selected', String(tabIndex === index))
        })
      }
      manifest.packs.forEach((pack, index) => {
        const tab = createElement('button', 'ecoku-smoji-tab', pack.label)
        tab.type = 'button'
        tab.tabIndex = -1
        tab.setAttribute('role', 'tab')
        tab.id = `${panel.id}-tab-${index}`
        tab.setAttribute('aria-controls', grid.id)
        tab.addEventListener('click', () => {
          showPack?.(index)
          setRoving(tab)
        })
        tabs.append(tab)
      })
      panel.replaceChildren(tabs, grid)
      panel.dataset.loaded = 'true'
      showPack(0)
      setRoving(itemsOf()[0] ?? tabsOf()[0])
    }

    trigger.addEventListener('click', async () => {
      if (this.submissionBusy || textarea.disabled) return
      const opening = panel.hidden
      if (opening) {
        for (const control of this.smojiControls) {
          if (control !== wrapper) this.closeSmojiControl(control)
        }
      }
      panel.hidden = !opening
      trigger.setAttribute('aria-expanded', String(opening))
      if (!opening) return
      if (panel.dataset.loaded === 'true') {
        moveTo(rovingStop())
        return
      }
      panel.focus()
      panel.replaceChildren()
      // A quick manifest never flashes a loading line.
      const loadingTimer = window.setTimeout(() => {
        if (panel.dataset.loaded !== 'true' && !panel.hasChildNodes()) {
          panel.replaceChildren(createElement('p', 'ecoku-smoji-state', this.messages.loadingStickers))
        }
      }, BUSY_DELAY_MS)
      let pending: Promise<SmojiManifest> | null = null
      try {
        if (!this.smojiManifestPromise) {
          const controller = new AbortController()
          this.smojiManifestController = controller
          this.smojiManifestPromise = loadSmojiManifest(this.formConfig.smoji.manifestUrl, controller.signal, this.formConfig.smoji.imageOrigin)
            .finally(() => {
              if (this.smojiManifestController === controller) this.smojiManifestController = null
            })
        }
        pending = this.smojiManifestPromise
        const manifest = await pending
        if (!this.destroyed && pending === this.smojiManifestPromise && this.smojiControls.has(wrapper)) {
          populate(manifest)
          // Focus waiting on the panel moves to the first sticker once the packs arrive.
          if (!panel.hidden && document.activeElement === panel) moveTo(rovingStop())
        }
      } catch {
        if (pending !== this.smojiManifestPromise) return
        this.smojiManifestPromise = null
        if (!this.destroyed && this.smojiControls.has(wrapper)) panel.replaceChildren(createElement('p', 'ecoku-smoji-state', this.messages.stickerLoadFailed))
      } finally {
        window.clearTimeout(loadingTimer)
      }
    })
    return wrapper
  }

  // Inserts text so the browser's undo history keeps it (Ctrl+Z); older engines fall back to
  // `setRangeText`, which cannot be undone.
  private insertText(textarea: HTMLTextAreaElement, text: string, start: number, end: number): void {
    textarea.focus()
    textarea.setSelectionRange(start, end)
    const before = textarea.value
    let inserted = false
    try {
      inserted = typeof document.execCommand === 'function'
        && document.activeElement === textarea
        && document.execCommand('insertText', false, text)
        && textarea.value !== before
    } catch {
      inserted = false
    }
    if (inserted) return
    textarea.setRangeText(text, start, end, 'end')
    textarea.dispatchEvent(new Event('input', { bubbles: true }))
  }

  private closeSmojiControl(control: HTMLElement): void {
    const panel = control.querySelector<HTMLElement>('.ecoku-smoji-panel')
    const trigger = control.querySelector<HTMLButtonElement>('.ecoku-smoji-trigger')
    if (!panel || !trigger || panel.hidden) return
    panel.hidden = true
    trigger.setAttribute('aria-expanded', 'false')
  }

  private renderContent(target: HTMLElement, content: string): void {
    const { enabled, manifestUrl, imageOrigin } = this.formConfig.smoji
    renderSmojiContent(target, content, enabled, manifestUrl, imageOrigin, this.messages.stickerAlt)
  }

  private clearRootContent(): void {
    this.rootContent.value = ''
    this.updateRootFormState()
    this.refreshRootPreview()
  }

  private createPreviewControl(textarea: HTMLTextAreaElement, label: string): { button: HTMLButtonElement; preview: HTMLElement; refresh: () => void } {
    const button = createElement('button', 'ecoku-secondary-button ecoku-preview-trigger', this.messages.preview)
    const preview = createElement('div', 'ecoku-composer-preview')
    button.type = 'button'
    button.setAttribute('aria-pressed', 'false')
    preview.hidden = true
    preview.setAttribute('role', 'region')
    preview.setAttribute('aria-label', label)

    const render = (): void => {
      preview.replaceChildren()
      const content = textarea.value.trim()
      if (!content) {
        preview.textContent = this.messages.noPreview
        return
      }
      this.renderContent(preview, content)
    }
    button.addEventListener('click', () => {
      const opening = preview.hidden
      preview.hidden = !opening
      button.setAttribute('aria-pressed', String(opening))
      if (opening) render()
    })
    const refresh = (): void => {
      if (!preview.hidden) render()
    }
    textarea.addEventListener('input', refresh)
    return { button, preview, refresh }
  }

  private async handleRootSubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    if (this.submissionBusy || this.destroyed) return
    if (!this.validateForSubmit(this.rootFields)) return
    const identity = this.identity()
    const draft = this.createDraft(this.rootContent.value, 0, identity)
    await this.performSubmission(draft, identity, this.rootFields, false)
  }

  private async handleReplySubmit(event: SubmitEvent): Promise<void> {
    event.preventDefault()
    const reply = this.activeReply
    if (!reply || this.submissionBusy || this.destroyed) return
    if (!this.validateForSubmit(reply)) return
    const identity = this.identityFromControls(reply.nickname, reply.email, reply.website)
    this.setIdentityControls(this.nickname, this.email, this.website, identity)
    this.updateRootFormState()
    const draft = this.createDraft(reply.textarea.value, reply.parentId, identity)
    await this.performSubmission(draft, identity, reply, true)
  }

  private async performSubmission(
    draft: CommentDraft,
    identity: IdentityDraft,
    fields: ComposerFields,
    reply: boolean,
  ): Promise<void> {
    if (this.submissionBusy) return
    this.submissionBusy = true
    if (reply) this.replyActivity += 1
    const revision = this.pageRevision
    this.submitController?.abort()
    const controller = new AbortController()
    this.submitController = controller
    const isCurrent = (): boolean => !this.destroyed && revision === this.pageRevision && this.submitController === controller
    this.clearFormError(fields)
    this.setSubmissionControls(true, fields)
    this.root.setAttribute('aria-busy', 'true')
    const widget = reply ? this.activeReply?.widget : this.rootWidget
    let challengeAttempted = false
    let postedId = 0
    let unconfirmed = false
    try {
      if (this.formConfig.captcha.provider !== 'off') {
        let token = ''
        try { token = await widget?.waitForToken() ?? '' } catch { token = '' }
        if (!isCurrent()) return
        if (!token) {
          this.showFormMessage(fields, this.messages.challengeRequired)
          return
        }
        draft.captchaToken = token
        challengeAttempted = true
      }
      const submitted = await submitComment(this.config, draft, controller.signal)
      if (!isCurrent()) return
      this.identityRevision += 1
      if (submitted.data.isBlogger || this.looksLikeBloggerProofAttempt(identity)) {
        if (submitted.data.isBlogger) {
          this.nickname.value = ''
          this.updateRootFormState()
        }
      } else {
        const { serverURL, siteId } = this.config
        const savedIdentity = { ...identity }
        // Serialize optional saves so an older submission cannot persist last.
        this.identitySaveTail = this.identitySaveTail.then(async () => {
          await saveVisitorIdentity(serverURL, siteId, savedIdentity)
        }).catch(() => {})
      }
      postedId = submitted.data.id
      if (reply) {
        // The reload below replaces any list that was held back for this reply.
        this.deferredList = null
        this.replyDrafts.delete(draft.parent ?? 0)
        this.closeReply(false)
      } else {
        this.clearRootContent()
      }
      this.setStatus(reply ? this.messages.replySubmitted : this.messages.submitted, 'posted')
      // Re-read the thread and land on the page that holds the new comment in the current
      // order; it is then scrolled into view, focused and highlighted. Nothing is rendered
      // before the server returns it. The read replaces any list request or page change still
      // in flight and, like any refresh, waits while another reply holds a draft.
      const target = { around: postedId }
      this.pendingTarget = target
      await this.loadPage(target, { refresh: true, force: true, keepStatus: true })
    } catch (error) {
      if (!isCurrent()) return
      this.showFormMessage(fields, this.submissionErrorMessage(error))
      unconfirmed = this.isUnconfirmed(error)
    } finally {
      if (isCurrent()) {
        if (challengeAttempted) widget?.reset()
        this.submitController = null
        this.submissionBusy = false
        this.root.removeAttribute('aria-busy')
        this.setSubmissionControls(false, fields)
        this.updateRootFormState()
      }
    }
    if (this.destroyed || revision !== this.pageRevision || this.submissionBusy) return
    if (postedId) {
      // The new comment holds focus once revealed; otherwise (a held or failed read) focus
      // returns to where the visitor was writing.
      if (document.activeElement === this.rowFor(postedId)) return
      if (reply) {
        this.root.querySelector<HTMLButtonElement>(`[data-comment-id="${draft.parent}"] > .ecoku-comment-row .ecoku-reply-action`)
          ?.focus({ preventScroll: true })
      } else {
        this.rootContent.focus({ preventScroll: true })
      }
      return
    }
    // The comment may have been stored before the connection failed. One quiet read (never a
    // resend) lets the visitor check, unless a reply draft is holding the list.
    if (unconfirmed && !(this.activeReply && this.replyHasUnsavedInput(this.activeReply))) {
      void this.loadPage(this.viewTarget(), { silent: true, refresh: true })
    }
  }

  // A lost connection, an unreadable answer or a server error may come after the comment was
  // stored, so the outcome is unknown.
  private isUnconfirmed(error: unknown): boolean {
    const message = this.submissionErrorMessage(error)
    return message === this.messages.submitNetwork || message === this.messages.submit500
  }

  private createDraft(content: string, parent: number, identity: IdentityDraft): CommentDraft {
    const draft: CommentDraft = {
      username: identity.username,
      content: content.trim(),
      parent,
    }
    if (identity.email) draft.email = identity.email
    if (identity.url) draft.url = identity.url
    return draft
  }

  private setSubmissionControls(busy: boolean, fields: ComposerFields): void {
    this.nickname.disabled = busy
    this.email.disabled = busy
    this.website.disabled = busy
    this.rootContent.disabled = busy
    for (const trigger of this.rootForm.querySelectorAll<HTMLButtonElement>('.ecoku-smoji-trigger')) trigger.disabled = busy
    this.setSortDisabled(busy || this.listBusy)
    this.updatePagination()
    for (const action of this.root.querySelectorAll<HTMLButtonElement>('.ecoku-text-action')) {
      action.disabled = busy
    }
    if (this.activeReply) {
      this.activeReply.nickname.disabled = busy
      this.activeReply.email.disabled = busy
      this.activeReply.website.disabled = busy
      this.activeReply.textarea.disabled = busy
      for (const button of this.activeReply.form.querySelectorAll<HTMLButtonElement>('button')) {
        if (button !== this.activeReply.submit) button.disabled = busy
      }
    }
    // Submit buttons stay focusable while a post is in flight (aria-disabled + early return).
    setAriaDisabled(this.rootSubmit, busy)
    if (this.activeReply) setAriaDisabled(this.activeReply.submit, busy)
    // A slow post swaps the label only after BUSY_DELAY_MS, so a quick one never flickers.
    window.clearTimeout(fields.slowTimer)
    if (busy) {
      fields.slowTimer = window.setTimeout(() => {
        if (this.submissionBusy) fields.submit.textContent = this.messages.submitting
      }, BUSY_DELAY_MS)
    } else {
      fields.submit.textContent = fields === this.rootFields ? this.messages.submitComment : this.messages.submitReply
    }
  }

  private identity(): IdentityDraft {
    return {
      username: this.nickname.value.trim(),
      email: this.email.value.trim(),
      url: this.website.value.trim(),
    }
  }

  private async restoreVisitorIdentity(): Promise<void> {
    const revision = this.pageRevision
    const identityRevision = this.identityRevision
    const identity = await loadVisitorIdentity(this.config.serverURL, this.config.siteId)
    // A late restore must not undo edits (even edits cleared back to empty),
    // a successful submission, or navigation while optional storage was pending.
    if (!identity || this.destroyed || this.submissionBusy
      || revision !== this.pageRevision || identityRevision !== this.identityRevision
      || [...this.root.querySelectorAll<HTMLInputElement>('.ecoku-input')].some((input) => input.value)) return
    this.setIdentityControls(this.nickname, this.email, this.website, identity)
    this.updateRootFormState()
    if (this.activeReply) {
      this.setIdentityControls(this.activeReply.nickname, this.activeReply.email, this.activeReply.website, identity)
      this.updateReplyIdentityMode(this.activeReply)
      this.updateReplyFormState(this.activeReply)
    }
  }

  private identityFromControls(
    nickname: HTMLInputElement,
    email: HTMLInputElement,
    website: HTMLInputElement,
  ): IdentityDraft {
    return {
      username: nickname.value.trim(),
      email: email.value.trim(),
      url: website.value.trim(),
    }
  }

  private setIdentityControls(
    nickname: HTMLInputElement,
    email: HTMLInputElement,
    website: HTMLInputElement,
    identity: IdentityDraft,
  ): void {
    nickname.value = identity.username
    email.value = identity.email
    website.value = identity.url
  }

  private looksLikeBloggerProofAttempt(identity: IdentityDraft): boolean {
    return this.formConfig.bloggerProofEnabled
      && Boolean(identity.username)
      && identity.email === ''
      && identity.url === ''
  }

  private identityIsCompleteGuest(identity: IdentityDraft): boolean {
    return Boolean(identity.username)
      && codePointLength(identity.username) <= MAX_NICKNAME_LENGTH
      && ((!this.formConfig.emailRequired && identity.email === '')
        || (identity.email !== '' && isEmailForClient(identity.email)))
      && ((!this.formConfig.websiteRequired && identity.url === '')
        || (identity.url !== '' && Boolean(safeHTTPURL(identity.url))))
  }

  private firstInvalidIdentityControl(reply: ActiveReply): HTMLInputElement | null {
    return [reply.nickname, reply.email, reply.website].find((control) => this.problemFor(reply, control) !== '') ?? null
  }

  private updateReplyIdentityMode(reply: ActiveReply): void {
    reply.identityGrid.hidden = this.identityIsCompleteGuest(
      this.identityFromControls(reply.nickname, reply.email, reply.website),
    )
  }

  // Shows the reply identity grid when the shared identity stops being complete. It never
  // hides the grid, so fields are not taken away while the visitor uses them.
  private revealReplyIdentityIfNeeded(reply: ActiveReply): void {
    if (!this.identityIsCompleteGuest(this.identityFromControls(reply.nickname, reply.email, reply.website))) {
      reply.identityGrid.hidden = false
    }
  }

  private updateReplyFormState(reply: ActiveReply): void {
    this.updateCounter(reply)
  }

  private syncReplyIdentityToRoot(reply: ActiveReply): void {
    const identity = this.identityFromControls(reply.nickname, reply.email, reply.website)
    this.setIdentityControls(this.nickname, this.email, this.website, identity)
    this.updateRootFormState()
  }

  private replyHasUnsavedInput(reply: ActiveReply): boolean {
    return Boolean(reply.textarea.value.trim())
  }

  private validateContent(value: string): string | null {
    if (!value.trim()) return this.messages.contentRequired
    if (codePointLength(value.trim()) > this.formConfig.lengthLimit) return this.messages.contentTooLong(this.formConfig.lengthLimit)
    return null
  }

  private updateRootFormState(): void {
    this.updateCounter(this.rootFields)
  }

  // The counter counts trimmed text by code point, as validation and the server do. Over the
  // limit it says by how much, so the state is not carried by colour alone.
  private updateCounter(fields: ComposerFields): void {
    const limit = this.formConfig.lengthLimit
    const length = codePointLength(fields.textarea.value.trim())
    const over = length - limit
    fields.counter.textContent = over > 0 ? this.messages.overLimit(over) : `${length}/${limit}`
    if (over > 0) fields.counter.dataset.over = 'true'
    else delete fields.counter.dataset.over
  }

  /* Validation: problems are reported late (on submit, or on blur for a non-empty email or
     website) and cleared early (as soon as the field becomes valid). */

  // The problem with one field of a composer, or '' when it is fine.
  private problemFor(fields: ComposerFields, control: HTMLElement): string {
    if (control === fields.textarea) return this.validateContent(fields.textarea.value) ?? ''
    const identity = this.identityFromControls(fields.nickname, fields.email, fields.website)
    if (control === fields.nickname) {
      if (!identity.username) return this.messages.nicknameRequired
      return codePointLength(identity.username) > MAX_NICKNAME_LENGTH ? this.messages.nicknameTooLong : ''
    }
    // A nickname alone is the blogger passphrase form when the site has one configured.
    if (this.looksLikeBloggerProofAttempt(identity)) return ''
    if (control === fields.email) {
      const valid = (!this.formConfig.emailRequired && identity.email === '')
        || (identity.email !== '' && isEmailForClient(identity.email))
      if (valid) return ''
      return this.formConfig.emailRequired ? this.messages.emailRequiredInvalid : this.messages.emailInvalid
    }
    if (control === fields.website) {
      const valid = (!this.formConfig.websiteRequired && identity.url === '')
        || (identity.url !== '' && Boolean(safeHTTPURL(identity.url)))
      if (valid) return ''
      return this.formConfig.websiteRequired ? this.messages.websiteRequiredInvalid : this.messages.websiteInvalid
    }
    return ''
  }

  // Reports the first problem in field order: the error line shows it, the field is marked
  // aria-invalid and takes focus. Returns whether the composer may be sent.
  private validateForSubmit(fields: ComposerFields): boolean {
    const controls: HTMLElement[] = [fields.nickname, fields.email, fields.website, fields.textarea]
    const problems = controls
      .map((control) => ({ control, message: this.problemFor(fields, control) }))
      .filter((problem) => problem.message)
    for (const control of controls) {
      if (!problems.some((problem) => problem.control === control)) control.removeAttribute('aria-invalid')
    }
    if (problems.length === 0) {
      this.clearFormError(fields)
      return true
    }
    const [first] = problems
    const reply = this.activeReply
    if (reply === fields && first.control !== reply.textarea) reply.identityGrid.hidden = false
    this.showProblem(fields, first.control, first.message)
    first.control.focus()
    return false
  }

  private onFieldInput(fields: ComposerFields, control: HTMLElement): void {
    if (control === fields.textarea) this.updateCounter(fields)
    // A shown problem goes away as soon as its field is valid; identity fields depend on each
    // other (the passphrase form), so every marked field is checked again.
    for (const marked of [fields.nickname, fields.email, fields.website, fields.textarea]) {
      if (marked.getAttribute('aria-invalid') === 'true' && !this.problemFor(fields, marked)) this.clearProblem(fields, marked)
    }
  }

  private onFieldBlur(fields: ComposerFields, control: HTMLInputElement): void {
    if (control.disabled) return
    // Forgiving input: a website gets https:// when it has no scheme, an email loses spaces.
    const normalized = control === fields.website ? normalizeWebsite(control.value) : control.value.trim()
    if (normalized !== control.value) {
      control.value = normalized
      // Keeps a reply's shared identity in step with the root composer.
      control.dispatchEvent(new Event('input', { bubbles: true }))
    }
    if (!control.value) return
    const message = this.problemFor(fields, control)
    if (message) this.showProblem(fields, control, message)
    else this.clearProblem(fields, control)
  }

  // Ctrl/Cmd+Enter in a composer's textarea sends that composer; there are no page-wide keys.
  private bindComposerKeys(fields: ComposerFields): void {
    for (const control of [fields.email, fields.website]) {
      control.addEventListener('blur', () => this.onFieldBlur(fields, control))
    }
    fields.textarea.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' || !(event.ctrlKey || event.metaKey) || event.altKey || event.shiftKey || event.isComposing) return
      event.preventDefault()
      if (typeof fields.form.requestSubmit === 'function') fields.form.requestSubmit()
      else fields.form.dispatchEvent(new SubmitEvent('submit', { bubbles: true, cancelable: true }))
    })
  }

  // A field problem: only content and identity validation marks a field aria-invalid.
  private showProblem(fields: ComposerFields, control: HTMLElement, message: string): void {
    control.setAttribute('aria-invalid', 'true')
    fields.error.textContent = message
    fields.error.hidden = false
    fields.errorFor = control
  }

  private clearProblem(fields: ComposerFields, control: HTMLElement): void {
    control.removeAttribute('aria-invalid')
    if (fields.errorFor === control) this.clearFormError(fields)
  }

  // A submission outcome (verification, network, rate limit, server): no field is at fault.
  private showFormMessage(fields: ComposerFields, message: string): void {
    fields.error.textContent = message
    fields.error.hidden = false
    fields.errorFor = null
    if (fields.error.isConnected) fields.error.focus({ preventScroll: true })
  }

  private clearFormError(fields: ComposerFields): void {
    fields.error.textContent = ''
    fields.error.hidden = true
    fields.errorFor = null
  }

  private submissionErrorMessage(error: unknown): string {
    if (!(error instanceof EcokuRequestError) || error.kind !== 'http') return this.messages.submitNetwork
    if (error.status === 400) {
      return error.message === SERVER_CHALLENGE_REQUIRED ? this.messages.challengeRequired : this.messages.submit400
    }
    if (error.status === 403) return this.messages.submit403
    if (error.status === 413) return this.messages.submit413
    if (error.status === 422) return this.messages.submit422
    if (error.status === 429) return this.messages.submit429
    if (error.status >= 500) return this.messages.submit500
    return error.status >= 400 && error.status < 500 ? this.messages.submit400 : this.messages.submitNetwork
  }

  // The status line speaks through a live region; it is emptied first so a repeated message
  // is announced again.
  private setStatus(message: string, kind: StatusKind): void {
    const token = ++this.statusToken
    this.statusKind = kind
    this.statusLine.textContent = ''
    queueMicrotask(() => {
      if (!this.destroyed && token === this.statusToken) this.statusLine.textContent = message
    })
  }

  private clearStatus(): void {
    this.statusToken += 1
    this.statusKind = null
    this.statusLine.textContent = ''
  }

  private abortRequests(): void {
    this.requestVersion += 1
    this.listController?.abort()
    this.submitController?.abort()
    this.listController = null
    this.submitController = null
    this.listBusy = false
    this.submissionBusy = false
    this.setListLoading(false)
    this.root.removeAttribute('aria-busy')
    this.setSubmissionControls(false, this.rootFields)
  }
}
