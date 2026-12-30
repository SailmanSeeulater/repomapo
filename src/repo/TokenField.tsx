import { useEffect, useRef, useState } from 'react'
import { allowance, MY_TOKENS, NEW_TOKEN, saveToken, savedToken, wrongToken, type Allowance } from './token'

const ask = (token: string) => allowance(token, (url, init) => fetch(url, init))
const REFUSED = 'GitHub does not accept this token. It may have expired, or been deleted.'

/** One line that unfolds into a field for a GitHub token, or says how the one that is kept is doing. */
export function TokenField({ needed = false, onChange }: { /** It is what stands in the way: show the field at once. */ needed?: boolean; /** One was saved, or taken away. */ onChange?(): void }) {
  const [token, setToken] = useState(savedToken)
  const [open, setOpen] = useState(needed)
  const [state, setState] = useState<Allowance | null>(null)
  const [text, setText] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [removed, setRemoved] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const here = useRef(true)
  useEffect(() => {
    here.current = true
    return () => void (here.current = false)
  }, [])
  useEffect(() => {
    if (!token) return
    let stale = false
    void ask(token).then((a) => !stale && setState((had) => (a === 'unknown' && had ? had : a)))
    return () => void (stale = true)
  }, [token])

  const refuse = (why: string) => {
    setWrong(why)
    setBusy(false)
    field.current?.focus()
  }
  const save = async () => {
    const t = text.trim(), bad = wrongToken(t)
    if (bad) return refuse(bad)
    setBusy(true)
    const got = await ask(t)
    if (!here.current) return
    if (got === 'refused') return refuse(REFUSED)
    if (got === 'unknown') return refuse('GitHub could not be asked about this token. Try again in a minute.')
    if (!saveToken(t)) return refuse('This browser does not let the site keep it, so it was not saved.')
    setState(got)
    setToken(t)
    setText('')
    setBusy(false)
    setOpen(false)
    onChange?.()
  }
  const remove = () => {
    saveToken(null)
    setToken(null)
    setState(null)
    setOpen(false)
    setRemoved(true)
    onChange?.()
  }

  if (token && state !== 'refused')
    return (
      <p className="token">
        Using your GitHub token{state && state !== 'unknown' ? `: ${state.left.toLocaleString('en')} of ${state.of.toLocaleString('en')} lookups left this hour` : ''}.{' '}
        <button type="button" onClick={remove}>
          Remove
        </button>
      </p>
    )
  const refused = !!token
  if (!open && !refused)
    return (
      <p className="token" role={removed ? 'status' : undefined}>
        {removed ? (
          <>
            The token is gone from this browser. To switch it off altogether,{' '}
            <a href={MY_TOKENS} target="_blank" rel="noreferrer">
              delete it on GitHub
            </a>
            .
          </>
        ) : (
          <>
            GitHub allows 60 lookups an hour.{' '}
            <button type="button" onClick={() => (setOpen(true), requestAnimationFrame(() => field.current?.focus()))}>
              Add a token
            </button>{' '}
            for 5,000.
          </>
        )}
      </p>
    )
  return (
    <form
      className="paste token"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy) void save()
      }}
    >
      <p>
        <a href={NEW_TOKEN} target="_blank" rel="noreferrer">
          Make a fine-grained token
        </a>{' '}
        on GitHub and paste it here. It needs no permissions.
      </p>
      <div>
        <input ref={field} type="password" value={text} onChange={(e) => (setText(e.target.value), setWrong(null))} aria-label="GitHub token" aria-invalid={!!wrong || undefined} aria-describedby="token-note" placeholder="github_pat_…" spellCheck={false} autoCapitalize="none" autoComplete="off" />
        <button type="submit" disabled={busy}>
          {busy ? 'Checking' : 'Save'}
        </button>
      </div>
      <p id="token-note" role={wrong || refused ? 'alert' : undefined} className={wrong || refused ? 'wrong' : undefined}>
        {wrong ?? (refused ? `${REFUSED} Paste a new one.` : 'It stays in this browser and is sent only to GitHub. It does not open private repos.')}
      </p>
      {refused && (
        <p>
          Or{' '}
          <button type="button" onClick={remove}>
            remove it
          </button>{' '}
          and go on with 60 lookups an hour.
        </p>
      )}
    </form>
  )
}
