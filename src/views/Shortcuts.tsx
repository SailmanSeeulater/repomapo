import { useEffect, useRef } from 'react'
import { MOD } from './keys'

const KEYS: [string, [string, string][]][] = [
  ['Anywhere', [
    ['1 – 5', 'Switch between the views'],
    ['/', 'Search what the code does'],
    [`${MOD} K`, 'Search all code'],
    ['O', 'Open another repo'],
    [`${MOD} V`, 'Open the GitHub link you copied'],
    ['C', 'Copy a link to what is on screen'],
    ['D', 'Light or dark'],
    ['Esc', 'Back'],
  ]],
  ['On the map', [
    ['← ↑ → ↓', 'Move between folders, or the functions in one'],
    ['Enter', 'Look inside'],
    ['+  −', 'Zoom in and out'],
    ['0', 'Show the whole map'],
    ['F', 'Stop or start floating'],
    ['S', 'Split into frontend and backend'],
    ['K', 'Bring out the next colour'],
  ]],
  ['While following a request', [
    ['←  →', 'One step back or on'],
    ['Space', 'Play or pause'],
  ]],
]

/** Every key there is, over whatever is showing. */
export function Shortcuts({ onClose }: { onClose(): void }) {
  const box = useRef<HTMLDialogElement>(null)
  useEffect(() => box.current?.showModal(), [])
  return (
    <dialog
      ref={box}
      className="open-repo keys"
      aria-labelledby="keys-title"
      onClose={onClose}
      // the views listen to the same keys
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === '?') box.current?.close()
      }}
      onClick={(e) => e.target === box.current && box.current.close()}
    >
      <div>
        <h2 id="keys-title">Keyboard shortcuts</h2>
        {KEYS.map(([where, keys]) => (
          <section key={where}>
            <h3>{where}</h3>
            <dl>
              {keys.map(([key, does]) => (
                <div key={key}>
                  <dt>{does}</dt>
                  <dd>
                    <kbd>{key}</kbd>
                  </dd>
                </div>
              ))}
            </dl>
          </section>
        ))}
      </div>
    </dialog>
  )
}
