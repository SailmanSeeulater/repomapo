import { useEffect, useRef, useState } from 'react'
import { parseRepo, repoKey } from './github'
import { forget, recent } from './recent'
import { TokenField } from './TokenField'

/** The field a GitHub link goes in, with a couple of repos to try. */
export function Paste({ first = '', onRepo, focus = false, needsToken = false }: { first?: string; onRepo(key: string): void; focus?: boolean; /** The repo in the field waits for a token. */ needsToken?: boolean }) {
  const [text, setText] = useState(first)
  const [wrong, setWrong] = useState(false)
  const field = useRef<HTMLInputElement>(null)
  const [lately, setLately] = useState(recent)
  useEffect(() => {
    if (focus) field.current?.focus()
  }, [focus])
  const open = (value: string) => {
    const ref = parseRepo(value)
    if (!ref) return setWrong(true), field.current?.focus()
    onRepo(repoKey(ref))
  }
  return (
    <div className="pasting">
      <form
        className="paste"
        onSubmit={(e) => {
          e.preventDefault()
          open(text)
        }}
      >
        <div>
          <input ref={field} value={text} onChange={(e) => (setText(e.target.value), setWrong(false))} aria-label="Link to a GitHub repo" aria-invalid={wrong || undefined} aria-describedby="paste-note" placeholder="github.com/owner/name" spellCheck={false} autoCapitalize="none" autoComplete="off" inputMode="url" />
          <button type="submit">Map it</button>
        </div>
        <p id="paste-note" role={wrong ? 'alert' : undefined} className={wrong ? 'wrong' : undefined}>
          {wrong ? 'That is not a link to a GitHub repo. It looks like github.com/owner/name.' : 'Any public repo in TypeScript, JavaScript, Python, Java or Kotlin. Your browser reads it straight from GitHub; nothing is run or sent anywhere else.'}
        </p>
        <p>
          {lately.length ? 'Opened lately:' : 'Or try'}{' '}
          {(lately.length ? lately : ['honojs/hono', 'pallets/flask', 'spring-projects/spring-petclinic']).map((r, i, all) => (
            <span key={r}>
              {i > 0 && (i === all.length - 1 ? (lately.length ? ' and ' : ' or ') : ', ')}
              <button type="button" title={r} onClick={() => open(r)}>
                {r.split('/')[1]}
              </button>
            </span>
          ))}
          .
          {lately.length > 0 && (
            <>
              {' '}
              <button type="button" className="forget" onClick={() => (forget(), setLately([]))}>
                Forget {lately.length > 1 ? 'these' : 'it'}
              </button>
            </>
          )}
        </p>
      </form>
      <TokenField needed={needsToken} onChange={needsToken ? () => open(text) : undefined} />
    </div>
  )
}

/** "Open another repo": over whatever is showing. */
export function OpenRepo({ onRepo, onFile, onClose }: { onRepo(key: string): void; onFile(): void; onClose(): void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => box.current?.showModal(), [])
  return (
    <dialog
      ref={box}
      className="open-repo"
      aria-labelledby="open-repo-title"
      onClose={onClose}
      // the views listen to the same keys
      onKeyDown={(e) => e.stopPropagation()}
      onClick={(e) => e.target === box.current && box.current.close()}
    >
      <div>
        <h2 id="open-repo-title">Map a GitHub repo</h2>
        <Paste
          focus
          onRepo={(key) => {
            box.current?.close()
            onRepo(key)
          }}
        />
        <hr />
        <p>
          Made an index yourself?{' '}
          <button
            type="button"
            onClick={() => {
              box.current?.close()
              onFile()
            }}
          >
            Open the file
          </button>
        </p>
      </div>
    </dialog>
  )
}
