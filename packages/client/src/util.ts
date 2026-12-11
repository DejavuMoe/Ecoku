export const codePointLength = (value: string): number => Array.from(value).length

export function createElement<K extends keyof HTMLElementTagNameMap>(
  tagName: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tagName)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

export function safeHTTPURL(value: string): URL | null {
  if (!value || codePointLength(value) > 2048) return null
  try {
    const parsed = new URL(value)
    if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password || !parsed.host) {
      return null
    }
    return parsed
  } catch {
    return null
  }
}

export function isEmailForClient(value: string): boolean {
  if (!value || codePointLength(value) > 254 || /\s/.test(value)) return false
  const separator = value.lastIndexOf('@')
  return separator > 0 && separator < value.length - 1
}

export const DEFAULT_DISPLAY_TIME_ZONE = 'Asia/Shanghai'

export function resolveTimeZone(value?: string): string {
  const timeZone = (value || '').trim() || DEFAULT_DISPLAY_TIME_ZONE
  try {
    new Intl.DateTimeFormat('en-US', { timeZone }).format(new Date())
    return timeZone
  } catch {
    return DEFAULT_DISPLAY_TIME_ZONE
  }
}

export function utcOffsetLabel(timeZone: string, date = new Date()): string {
  const name = new Intl.DateTimeFormat('en-US', {
    timeZone,
    timeZoneName: 'shortOffset',
  }).formatToParts(date).find((part) => part.type === 'timeZoneName')?.value || 'UTC'
  return name.replace(/^GMT/, 'UTC')
}

export function formatTimeZoneTitle(timeZone: string, date = new Date()): string {
  const resolved = resolveTimeZone(timeZone)
  return `${resolved} ${utcOffsetLabel(resolved, date)}`
}

// `unknown` is the label for a missing or unreadable time, in the comment area's language.
export function formatCommentTime(value: string | undefined, timeZone: string, unknown: string): string {
  if (!value) return unknown
  const timestamp = Date.parse(value)
  if (!Number.isFinite(timestamp)) return unknown
  const parts = new Intl.DateTimeFormat('zh-CN', {
    timeZone: resolveTimeZone(timeZone),
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(timestamp)
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]))
  return `${values.year}-${values.month}-${values.day} ${values.hour}:${values.minute}`
}

// The comment a host page URL points at (`#ecoku-comment-<id>`), or null for any other hash.
export function commentIdFromHash(hash: string): number | null {
  const match = /^#ecoku-comment-(\d{1,15})$/.exec(hash)
  if (!match) return null
  const id = Number(match[1])
  return Number.isSafeInteger(id) && id > 0 ? id : null
}

// Forgiving website input: `example.com` becomes `https://example.com`. A value that already
// names a scheme (including an unsafe one) is left for validation to judge.
export function normalizeWebsite(value: string): string {
  const trimmed = value.trim()
  if (!trimmed || /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^[a-z][a-z0-9+.-]*:(?!\d)/i.test(trimmed)) return trimmed
  return `https://${trimmed.replace(/^\/+/, '')}`
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'AbortError'
}
