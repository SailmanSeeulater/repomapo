/**
 * The visitor's own GitHub token: GitHub then counts lookups against their account, 5,000 an hour
 * instead of 60. It is kept in this browser and goes to api.github.com, nowhere else.
 */
const KEY = 'repomapo-github-token'
const API = 'https://api.github.com/'

type Fetch = (url: string, init?: RequestInit) => Promise<Response>

/** GitHub's form for a new one, filled in as far as it can be. One without permissions reads every public repo. */
export const NEW_TOKEN = 'https://github.com/settings/personal-access-tokens/new?name=repomapo&description=Reads+public+repos+for+repomapo&expires_in=90'
export const MY_TOKENS = 'https://github.com/settings/personal-access-tokens'

export function savedToken(): string | null {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}
/** False when this browser does not let the site keep anything. */
export function saveToken(token: string | null): boolean {
  try {
    if (token) localStorage.setItem(KEY, token)
    else localStorage.removeItem(KEY)
    return true
  } catch {
    return false
  }
}

/** What is wrong with it by the look of it; null when it may well be one. */
export function wrongToken(text: string): string | null {
  if (/^gh[a-z]_/.test(text)) return 'That is another kind of token, which may be able to do more than read. Make a fine-grained one: it starts with github_pat_.'
  return /^github_pat_\w{20,255}$/.test(text) ? null : 'That is not a fine-grained token. It starts with github_pat_.'
}

/** Sends the token along, to GitHub's API only: the files come from another address, which refuses it. */
export function withToken(get: Fetch, token: string | null): Fetch {
  if (!token) return get
  return async (url, init) => {
    if (!url.startsWith(API)) return get(url, init)
    const res = await get(url, { ...init, headers: { ...(init?.headers as Record<string, string>), Authorization: `Bearer ${token}` } })
    // some organisations turn tokens away from repos that anyone can read without one
    return res.status === 403 && res.headers.get('x-ratelimit-remaining') !== '0' ? get(url, init) : res
  }
}

export type Allowance = { left: number; of: number } | 'refused' | 'unknown'
/** How many lookups it has left this hour. Asking costs none. */
export async function allowance(token: string, get: Fetch): Promise<Allowance> {
  try {
    const res = await get(API + 'rate_limit', { headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}` } })
    if (res.status === 401) return 'refused'
    const core = res.ok ? ((await res.json()) as { resources?: { core?: { limit: number; remaining: number } } }).resources?.core : null
    return core ? { left: core.remaining, of: core.limit } : 'unknown'
  } catch {
    return 'unknown'
  }
}
