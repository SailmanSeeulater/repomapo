/** The key that goes with a letter for a command, as it is written on this keyboard. */
export const MOD = typeof navigator !== 'undefined' && !/Mac|iPhone|iPad/.test(navigator.platform) ? 'Ctrl' : '⌘'

/** Whether a key press is meant for the page: not a browser command, and not something being typed. */
export const forPage = (e: KeyboardEvent) => !e.metaKey && !e.ctrlKey && !e.altKey && !e.defaultPrevented && !(e.target as Element).closest?.('input,textarea,select,[contenteditable]')

export interface Spot { x: number; y: number }
/**
 * The spot an arrow key leads to: the nearest one that way, where being off to the side counts
 * double. -1 when there is none.
 */
export function toward(from: Spot, spots: Spot[], key: string): number {
  const [dx, dy] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[key] ?? [0, 0]
  let best = -1, least = Infinity
  spots.forEach((s, i) => {
    const x = s.x - from.x, y = s.y - from.y
    const on = x * dx + y * dy, off = Math.abs(x * dy - y * dx)
    // more to the side than ahead belongs to another key
    if (on < 4 || off > on * 1.8) return
    if (on + off * 2 < least) (least = on + off * 2), (best = i)
  })
  return best
}
