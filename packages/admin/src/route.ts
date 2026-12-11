import type { CommentStatus, MainView } from './types'

// Only non-secret view state goes into the address: the view, the site, and on the comment list the status,
// page and sort, e.g. #/comments?site=notes&status=deleted&page=2. A comment search is sent with the list
// request only; it is never written to the address or to browser storage.

export interface AdminRoute {
  view: MainView
  site: string | null
  status: CommentStatus
  page: number
  sort: 'newest' | 'oldest'
}

export interface RouteState {
  view: MainView
  selectedSiteId: string
  status: CommentStatus
  page: number
  sort: 'newest' | 'oldest'
}

const VIEWS: readonly MainView[] = ['comments', 'sites', 'notifications', 'security']
const MAX_PAGE = 1_000_000

export function routeHash(state: RouteState): string {
  const params = new URLSearchParams()
  if ((state.view === 'comments' || state.view === 'sites') && state.selectedSiteId) params.set('site', state.selectedSiteId)
  if (state.view === 'comments') {
    if (state.status !== 'published') params.set('status', state.status)
    if (state.page > 1) params.set('page', String(state.page))
    if (state.sort !== 'newest') params.set('sort', state.sort)
  }
  const query = params.toString()
  return `#/${state.view}${query ? `?${query}` : ''}`
}

/** Reads an address written by routeHash. Unknown views give null; unknown values fall back to defaults. */
export function parseRoute(hash: string): AdminRoute | null {
  const match = /^#\/([a-z]+)(?:\?(.*))?$/.exec(hash || '')
  if (!match || !VIEWS.includes(match[1] as MainView)) return null
  const params = new URLSearchParams(match[2] ?? '')
  const rawPage = params.get('page') ?? '1'
  const page = /^\d{1,7}$/.test(rawPage) ? Number(rawPage) : 1
  return {
    view: match[1] as MainView,
    site: params.get('site') || null,
    status: params.get('status') === 'deleted' ? 'deleted' : 'published',
    page: page >= 1 && page <= MAX_PAGE ? page : 1,
    sort: params.get('sort') === 'oldest' ? 'oldest' : 'newest',
  }
}

/** Writes the address without reloading; a pushed entry is a step Back and Forward can return to. */
export function writeRoute(hash: string, mode: 'push' | 'replace'): void {
  if (typeof window === 'undefined' || window.location.hash === hash) return
  try {
    if (mode === 'push') history.pushState(null, '', hash)
    else history.replaceState(history.state, '', hash)
  } catch {
    /* an address that cannot be written leaves the page working */
  }
}
