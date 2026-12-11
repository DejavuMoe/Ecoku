// Menus (the site picker and the sort order) are one tab stop: the chosen option takes focus when the menu
// opens, Arrow keys, Home and End move between options, and in the site list typing the start of a name
// or a site ID jumps to it (IDs are ASCII, so a site with a CJK name is reachable from the keyboard too).
export function menuMove(key: string, index: number, count: number): number | null {
  if (!count) return null
  if (key === 'ArrowDown') return (index + 1) % count
  if (key === 'ArrowUp') return (index - 1 + count) % count
  if (key === 'Home') return 0
  if (key === 'End') return count - 1
  return null
}

export function isTypeAhead(event: KeyboardEvent): boolean {
  return event.key.length === 1 && event.key !== ' ' && !event.altKey && !event.ctrlKey && !event.metaKey
}

// Letters typed within half a second build one prefix; one letter pressed repeatedly cycles through the
// options whose labels start with it. An option may have several labels, such as a name and an ID.
export function createTypeAhead(delay = 500) {
  let buffer = ''
  let timer: ReturnType<typeof setTimeout> | undefined
  return (labels: (string | string[])[], index: number, key: string): number | null => {
    if (timer !== undefined) clearTimeout(timer)
    timer = setTimeout(() => {
      buffer = ''
    }, delay)
    buffer += key.toLocaleLowerCase()
    const repeat = [...buffer].every((ch) => ch === buffer[0])
    const needle = repeat ? buffer[0]! : buffer
    const start = repeat ? index + 1 : index
    for (let step = 0; step < labels.length; step += 1) {
      const next = (start + step) % labels.length
      const names = ([] as string[]).concat(labels[next]!)
      if (names.some((name) => name.toLocaleLowerCase().startsWith(needle))) return next
    }
    return null
  }
}
