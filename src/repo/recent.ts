/** The repos opened last, newest first. Kept in this browser only. */
const KEY = 'repomapo-recent', MOST = 5

export function recent(): string[] {
  try {
    const kept: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(kept) ? kept.filter((r): r is string => typeof r === 'string' && /^[\w.-]+\/[\w.-]+(\/|$)/.test(r)).slice(0, MOST) : []
  } catch {
    return []
  }
}
const keep = (all: string[]) => {
  try {
    if (all.length) localStorage.setItem(KEY, JSON.stringify(all))
    else localStorage.removeItem(KEY)
  } catch {
    /* storage is off: nothing is remembered */
  }
}
export const remember = (repo: string) => keep([repo, ...recent().filter((r) => r.toLowerCase() !== repo.toLowerCase())].slice(0, MOST))
export const forget = () => keep([])
