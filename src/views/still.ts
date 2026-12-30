import { create } from 'zustand'

const KEY = 'repomapo-still'
const asked = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const stored = () => {
  try {
    return localStorage.getItem(KEY)
  } catch {
    return null
  }
}

/** Whether the map holds still instead of floating: chosen with its button, else as the system asks. */
export const useStill = create<{ still: boolean; setStill(v: boolean): void }>((set) => ({
  still: stored() ? stored() === '1' : asked(),
  setStill: (still) => {
    try {
      localStorage.setItem(KEY, still ? '1' : '0')
    } catch {
      /* storage is off: the choice lasts until the page is closed */
    }
    set({ still })
  },
}))
