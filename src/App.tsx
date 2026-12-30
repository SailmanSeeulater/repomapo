import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Palette } from './Palette'
import { findSymbol, indexFromFile, loadIndex } from './data/index'
import { FunctionPage } from './fn/FunctionPage'
import { Gallery } from './fn/Gallery'
import { RepoMap } from './map/RepoMap'
import { Go, NavContext, placeOf, type Nav } from './nav'
import { Space } from './space/Space'
import { useTheme } from './theme'
import { ThreadView, type ThreadsLink } from './threads/ThreadView'
import { modelOf, type Model } from './data/model'
import { Forming } from './repo/Forming'
import { openRepo, type Progress } from './repo/open'
import { OpenRepo } from './repo/Paste'
import { parseRepo, repoKey, Told } from './repo/github'
import { remember } from './repo/recent'
import type { Index, Sym } from './types'
import { readLink, writeLink, type Link, type View } from './url'
import { hashTo, isPlain, PLAIN, thingIn, type PlainView } from './views/links'
import { PlainViews } from './views/PlainViews'
import { forPage } from './views/keys'
import { Shortcuts } from './views/Shortcuts'
import { ViewMenu } from './views/ViewMenu'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

export default function App() {
  const [link, setLink] = useState<Link>(() => readLink(location.search))
  const [index, setIndex] = useState<Index | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** GitHub stopped for want of a token. */
  const [needsToken, setNeedsToken] = useState(false)
  /** An index picked from disk replaces whatever the link names until the page is reloaded. */
  const [picked, setPicked] = useState<Index | null>(null)
  /** What the thread view last showed, so the tab comes back to the same panes. */
  const threads = useRef<ThreadsLink | null>(null)
  /** The function last picked on the board, so the tab comes back to it. */
  const board = useRef<Partial<Link>>({ view: 'space' })
  const picker = useRef<HTMLInputElement>(null)
  const [searching, setSearching] = useState(false)
  /** The dialog that asks for another repo. */
  const [asking, setAsking] = useState(false)
  const [progress, setProgress] = useState<Progress | null>(null)
  const dark = useTheme((s) => s.dark)
  const setTheme = useTheme((s) => s.set)
  const flip = useTheme((s) => s.flip)
  /** The list of every key there is. */
  const [helping, setHelping] = useState(false)
  /** A short word on what just happened; the number makes the same words news again. */
  const [note, setNote] = useState<{ text: string; n: number } | null>(null)
  const say = (text: string) => setNote((was) => ({ text, n: (was?.n ?? 0) + 1 }))
  useEffect(() => {
    if (!note) return
    const id = setTimeout(() => setNote(null), 2600)
    return () => clearTimeout(id)
  }, [note])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault()
        setSearching((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    let stale = false
    setIndex(null)
    setError(null)
    setNeedsToken(false)
    setProgress(null)
    const opened = link.repo ? openRepo(link.repo, (p) => !stale && setProgress(p)) : null
    ;(opened?.index ?? loadIndex(link.data)).then(
      (i) => !stale && setIndex(i),
      (e) => {
        if (stale) return
        setError(String(e?.message ?? e))
        setNeedsToken(e instanceof Told && e.token)
      },
    )
    return () => {
      stale = true
      opened?.stop()
    }
  }, [link.data, link.repo])

  useEffect(() => {
    const onPop = () => setLink(readLink(location.search))
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  /** A full link from the parts a view names; the index in use carries over. */
  const fill = useCallback((next: Partial<Link>): Link => ({ view: 'home', focus: null, fn: null, orbit: false, flow: false, files: [], sym: null, at: null, ...next, data: next.repo ? null : (next.data ?? link.data), repo: next.data ? null : (next.repo ?? link.repo) }), [link.data, link.repo])
  const nav = useMemo<Nav>(
    () => ({
      href: (next) => location.pathname + writeLink(fill(next)),
      go: (next) => {
        const full = fill(next)
        history.pushState(null, '', location.pathname + writeLink(full))
        setLink(full)
        window.scrollTo(0, 0)
        // the plain views read their place from the address themselves
        dispatchEvent(new PopStateEvent('popstate'))
      },
    }),
    [fill],
  )

  /** Rewrite the address bar without adding a history entry or re-rendering. */
  const replace = useCallback((next: Partial<Link>) => {
    try {
      history.replaceState(null, '', location.pathname + writeLink(next))
    } catch {
      /* not allowed on some origins */
    }
  }, [])

  /** Where a dock tab leads: the thread view comes back to its panes, the map to the file last used. */
  const toView = (view: View): Partial<Link> => {
    const t = threads.current
    if (view === 'threads') return { view, files: t?.files ?? [], sym: t?.sym ?? null }
    if (view === 'map') return { view, focus: link.view === 'threads' ? (t?.recent ?? null) : link.focus }
    if (view === 'space') return board.current
    return { view }
  }
  const openFile = (path: string): Partial<Link> => ({ view: 'threads', files: [path] })

  const onThreads = useCallback(
    (t: ThreadsLink) => {
      threads.current = t
      replace({ view: 'threads', data: link.data, repo: link.repo, files: t.files, sym: t.sym })
    },
    [replace, link.data, link.repo],
  )
  const onPin = useCallback((path: string | null) => replace({ view: 'map', data: link.data, repo: link.repo, focus: path }), [replace, link.data, link.repo])

  const pick = async (file: File | undefined) => {
    if (!file) return
    try {
      threads.current = null
      board.current = { view: 'space' }
      setPicked(await indexFromFile(file))
      setError(null)
      // a place in the last repo means nothing in this one
      if (location.hash) history.replaceState(null, '', location.pathname + location.search)
    } catch (e) {
      setError(String((e as Error)?.message ?? e))
    }
  }

  const toRepo = (repo: string) => {
    threads.current = null
    board.current = { view: 'space' }
    setPicked(null)
    // asked again for the one that failed
    if (repo === link.repo && error) return location.reload()
    nav.go({ view: plain ?? 'home', repo })
  }

  const shown = picked ?? index
  const plain = isPlain(link.view) ? link.view : null
  const [model, setModel] = useState<Model | null>(null)
  useEffect(() => {
    if (!shown || !plain) return
    let stale = false
    // the old one goes at once: it belongs to another index
    setModel((m) => (m?.index === shown ? m : null))
    modelOf(shown).then((m) => !stale && setModel(m))
    return () => void (stale = true)
  }, [shown, plain])
  /** Another plain view, open at the same thing. */
  const toPlain = (view: PlainView) => {
    const thing = plain && model ? thingIn(plain, location.hash, model) : null
    const full = fill({ view })
    history.pushState(null, '', location.pathname + writeLink(full) + (model ? hashTo(view, thing, model) : ''))
    window.scrollTo(0, 0)
    setLink(full)
  }
  const copyLink = async () => {
    // a file from this computer has no address that would open it again
    if (picked) return say('This came from a file on your computer, so there is no link to it')
    try {
      await navigator.clipboard.writeText(location.href)
      say('Link copied')
    } catch {
      say('The link could not be copied. It is in the address bar.')
    }
  }
  const plainKeys = useRef((_: KeyboardEvent) => {})
  plainKeys.current = (e) => {
    if (!plain || searching || asking || helping || e.repeat || !forPage(e)) return
    const to = PLAIN[Number(e.key) - 1], key = e.key.toLowerCase()
    if (to) return void (to.view !== plain && toPlain(to.view))
    if (key === '?') setHelping(true)
    else if (key === 'o') setAsking(true)
    else if (key === 'd') flip()
    else if (key === 'c') copyLink()
    // the map and the list have a field of their own for this
    else if (key === '/' && plain !== 'home' && plain !== 'list') setSearching(true)
    else return
    e.preventDefault()
  }
  useEffect(() => {
    const on = (e: KeyboardEvent) => plainKeys.current(e)
    addEventListener('keydown', on)
    return () => removeEventListener('keydown', on)
  }, [])
  // a link to a repo, pasted anywhere but in a field, opens it
  const pasted = useRef((_: ClipboardEvent) => {})
  pasted.current = (e) => {
    const text = e.clipboardData?.getData('text').trim() ?? ''
    if (asking || searching || (e.target as Element).closest?.('input,textarea,[contenteditable]') || !/^(https?:\/\/|git@)?(www\.)?github\.com[/:]/i.test(text)) return
    const ref = parseRepo(text)
    if (!ref) return
    e.preventDefault()
    setHelping(false)
    toRepo(repoKey(ref))
  }
  useEffect(() => {
    const on = (e: ClipboardEvent) => pasted.current(e)
    addEventListener('paste', on)
    return () => removeEventListener('paste', on)
  }, [])
  // only one that could be read is worth going back to
  useEffect(() => {
    // right after another one is asked for, the last one is still here
    const from = index?.meta.from?.url.toLowerCase().replace('https://github.com/', '')
    if (from && link.repo && !error && (link.repo.toLowerCase() + '/').startsWith(from + '/')) remember(link.repo)
  }, [index, link.repo, error])
  useEffect(() => {
    if (!plain) document.title = 'repomapo'
  }, [plain])
  const section: View = link.view === 'function' ? 'functions' : link.view
  const tab = (view: View, label: string) => (
    <Go to={toView(view)} className="tab" aria-current={section === view ? 'page' : undefined}>
      {label}
    </Go>
  )
  const fn = shown && (link.view === 'function' || link.view === 'space') ? findSymbol(shown, link.fn) : null
  if (link.view === 'space') board.current = { view: 'space', fn: link.fn, orbit: link.orbit, flow: link.flow }
  /** The board picked a function. A pick is not a new page; putting one in the middle is. */
  const onBoard = (sym: Sym | null, how: 'pick' | 'orbit' | 'flow', push: boolean) => {
    const next = fill({ view: 'space', fn: sym && shown ? placeOf(shown, sym) : null, orbit: how === 'orbit', flow: how === 'flow' })
    if (push) return nav.go(next)
    replace(next)
    setLink(next)
  }

  let body: ReactNode
  if (error && !shown)
    body = (
      <div className="plate flex max-w-[72ch] flex-col gap-2">
        <h1 className="m-0 text-[22px] font-normal tracking-[-0.01em]">No index loaded.</h1>
        <p className="m-0">{error}</p>
        <p className="m-0 text-muted">
          Build one with <code className="font-mono text-[0.9em]">npm run index -- /path/to/repo</code>, or open a GitHub repo with the button above.
        </p>
      </div>
    )
  else if (!shown)
    body = (
      <div role="status" aria-label="Loading the index" className="flex flex-col gap-[22px]">
        <div className="skeleton h-[112px] max-w-[760px]" />
        <div className="skeleton h-[520px]" />
      </div>
    )
  else if (link.view === 'threads') body = <ThreadView key={shown.source} index={shown} link={link} onLink={onThreads} />
  else if (link.view === 'space') body = <Space key={shown.source} index={shown} fn={fn} orbit={link.orbit} flow={link.flow} onSelect={onBoard} />
  else if (fn) body = <FunctionPage key={shown.source + fn.id} index={shown} sym={fn} />
  else if (link.view === 'functions' || link.view === 'function') body = <Gallery key={shown.source} index={shown} />
  else body = <RepoMap key={shown.source} index={shown} focus={link.focus} hrefFor={(p) => nav.href(openFile(p))} onOpen={(p) => nav.go(openFile(p))} onPin={onPin} />

  const extras = (
    <>
      <input ref={picker} type="file" accept="application/json,.json" hidden onChange={(e) => (pick(e.target.files?.[0]), (e.target.value = ''))} />
      {asking && <OpenRepo onRepo={toRepo} onFile={() => picker.current?.click()} onClose={() => setAsking(false)} />}
      {searching && <Palette index={shown} view={link.view} onClose={() => setSearching(false)} />}
      {helping && <Shortcuts onClose={() => setHelping(false)} />}
      <p key={note?.n} role="status" className="said">
        {note?.text}
      </p>
    </>
  )
  if (link.repo && !(shown && (!plain || model?.index === shown)))
    return (
      <NavContext.Provider value={nav}>
        <Forming key={link.repo} repo={link.repo} source={`https://github.com/${link.repo}`} progress={progress} error={shown ? null : error} needsToken={needsToken} onRepo={toRepo} />
        {extras}
      </NavContext.Provider>
    )
  if (plain && !(error && !shown))
    return (
      <NavContext.Provider value={nav}>
        {shown && model?.index === shown ? <PlainViews key={shown.source} view={plain} model={model} onRepo={toRepo} onAsk={() => setAsking(true)} /> : <p className="reading" role="status">Reading the code</p>}
        <ViewMenu meanings={model?.key ?? []} view={plain} onView={toPlain} onSearch={() => setSearching(true)} onOpen={() => setAsking(true)} onCopy={copyLink} onHelp={() => setHelping(true)} error={error} />
        {extras}
      </NavContext.Provider>
    )

  const stats = shown?.meta.stats
  return (
    <NavContext.Provider value={nav}>
      <div className="mx-auto flex max-w-[1560px] flex-col gap-[26px] px-4 pt-3.5 pb-28">
        <header className="relative z-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-[13px]">
          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
            <Go to={{ view: 'home' }} className="mr-2 text-[15px] font-semibold tracking-[-0.02em] text-ink no-underline">
              repomapo
            </Go>
            {shown && (
              <>
                <span className="chip">{shown.meta.repo ?? shown.source}</span>
                <span className="chip tabular-nums">{plural(shown.files.length, 'file')}</span>
                {stats?.symbols != null && <span className="chip tabular-nums max-[640px]:hidden">{stats.symbols} symbols</span>}
                <span className="chip tabular-nums max-[640px]:hidden">{plural(shown.graph.edges, 'call edge')}</span>
              </>
            )}
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1">
            {error && shown && (
              <span role="alert" className="text-thread">
                {error}
              </span>
            )}
            {shown && <span className="truncate text-muted max-[900px]:hidden">{shown.source}</span>}
            <button className="btn" onClick={() => setAsking(true)}>
              Open another repo
            </button>
            <button className="btn" onClick={() => setTheme(dark ? 'light' : 'dark')} aria-label={dark ? 'Switch to light' : 'Switch to dark'} title={dark ? 'Switch to light' : 'Switch to dark'}>
              <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" aria-hidden="true">
                {dark ? <path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1M10.8 8a2.8 2.8 0 1 1-5.6 0 2.8 2.8 0 0 1 5.6 0Z" /> : <path d="M13.6 9.6A5.9 5.9 0 0 1 6.4 2.4a5.9 5.9 0 1 0 7.2 7.2Z" />}
              </svg>
              {dark ? 'Light' : 'Dark'}
            </button>
          </div>
        </header>
        {body}
      </div>
      <nav className="dock" aria-label="Views">
        <Go to={{ view: 'home' }} className="mark" aria-label="Back to the map">
          rm
        </Go>
        {tab('space', 'Dots')}
        {tab('functions', 'Functions')}
        {tab('map', 'Files')}
        {tab('threads', 'Threads')}
        <span className="sep" />
        <button className="tab" onClick={() => setSearching(true)} title="Jump to a function, a file or a view (Ctrl K, or ⌘K on a Mac)">
          <svg width="15" height="15" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" aria-hidden="true">
            <circle cx="7" cy="7" r="4.5" />
            <path d="m10.5 10.5 3.5 3.5" />
          </svg>
          <span className="ml-1.5 max-[520px]:hidden">Search</span>
          <kbd className="max-[760px]:hidden">⌘K</kbd>
        </button>
      </nav>
      {extras}
    </NavContext.Provider>
  )
}
