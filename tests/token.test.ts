import { describe, expect, it, vi } from 'vitest'
import { allowance, saveToken, savedToken, withToken, wrongToken } from '../src/repo/token'

const TOKEN = 'github_pat_' + 'x'.repeat(40)
const res = (body: string, status = 200, headers = {}) => new Response(body, { status, headers })
/** A fetch that notes what it was asked, and with which token. */
const spy = (answer: (auth: string | undefined) => Response = () => res('')) => {
  const asked: [string, string | undefined][] = []
  const get = async (url: string, init?: RequestInit) => {
    const auth = (init?.headers as Record<string, string> | undefined)?.Authorization
    asked.push([url, auth])
    return answer(auth)
  }
  return { asked, get }
}

describe('a GitHub token', () => {
  it('goes to the API and nowhere else', async () => {
    const { asked, get } = spy(), mine = withToken(get, TOKEN)
    for (const url of ['https://api.github.com/repos/a/b', 'https://raw.githubusercontent.com/a/b/c/x.ts', 'https://api.github.com.evil.com/', 'http://api.github.com/', '/assets/x.wasm']) await mine(url, { headers: { Accept: 'x' } })
    expect(asked.map(([, auth]) => auth)).toEqual([`Bearer ${TOKEN}`, undefined, undefined, undefined, undefined])
  })
  it('keeps the other headers, and changes nothing when there is none', async () => {
    const get = vi.fn(async () => res(''))
    await withToken(get, TOKEN)('https://api.github.com/x', { headers: { Accept: 'sha' } })
    expect(get).toHaveBeenCalledWith('https://api.github.com/x', { headers: { Accept: 'sha', Authorization: `Bearer ${TOKEN}` } })
    expect(withToken(get, null)).toBe(get)
  })
  it('is left out where an organisation turns it away, but not when it is used up', async () => {
    const turned = spy((auth) => (auth ? res('', 403, { 'x-ratelimit-remaining': '4000' }) : res('ok')))
    expect(await (await withToken(turned.get, TOKEN)('https://api.github.com/x')).text()).toBe('ok')
    const spent = spy(() => res('', 403, { 'x-ratelimit-remaining': '0' }))
    expect((await withToken(spent.get, TOKEN)('https://api.github.com/x')).status).toBe(403)
    expect(spent.asked).toHaveLength(1)
  })
  it('is told from other things that get pasted', () => {
    expect(wrongToken(TOKEN)).toBeNull()
    expect(wrongToken('ghp_' + 'x'.repeat(36))).toContain('another kind')
    for (const t of ['', 'github_pat_', 'hunter2', TOKEN + ' ' + TOKEN]) expect(wrongToken(t), t).toContain('not a fine-grained')
  })
  it('says how much it has left, or that it is no good', async () => {
    expect(await allowance(TOKEN, async () => res('{"resources":{"core":{"limit":5000,"remaining":4980}}}'))).toEqual({ left: 4980, of: 5000 })
    expect(await allowance(TOKEN, async () => res('', 401))).toBe('refused')
    expect(await allowance(TOKEN, async () => res('', 500))).toBe('unknown')
    expect(await allowance(TOKEN, async () => Promise.reject(new TypeError()))).toBe('unknown')
  })
  it('copes with a browser that keeps nothing', () => {
    vi.stubGlobal('localStorage', { getItem: () => { throw new Error() }, setItem: () => { throw new Error() }, removeItem: () => { throw new Error() } })
    expect(savedToken()).toBeNull()
    expect(saveToken(TOKEN)).toBe(false)
    vi.unstubAllGlobals()
  })
})
