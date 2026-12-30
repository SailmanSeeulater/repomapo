import { buildIndex } from '../data/index'
import type { Index } from '../types'
import { Told, type Listing } from './github'
import { savedToken } from './token'
import type { Said } from './worker'

export interface Progress {
  listing: Listing
  /** The files read so far, with how many functions each has. */
  read: Map<string, number>
}

/**
 * Makes a map of a public GitHub repo, all in this browser: a worker lists the files, reads them,
 * finds the functions and works out who calls whom. `on` hears how far it is.
 */
export function openRepo(repo: string, on: (p: Progress) => void): { index: Promise<Index>; stop(): void } {
  const worker = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
  const index = new Promise<Index>((resolve, reject) => {
    let progress: Progress | null = null
    worker.onmessage = ({ data }: MessageEvent<Said>) => {
      if (data.is === 'listed') on((progress = { listing: data.listing, read: new Map() }))
      else if (data.is === 'read') {
        progress!.read.set(data.path, data.functions)
        on(progress!)
      } else if (data.is === 'failed') {
        worker.terminate()
        reject(new Told(data.why, data.token))
      } else if (data.is === 'over') worker.terminate()
      else {
        resolve(buildIndex(data.raw, `https://github.com/${repo}`))
      }
    }
    worker.onerror = () => reject(new Error('The part that reads repos did not start. Reload the page to try again.'))
    worker.postMessage({ repo, token: savedToken() })
  })
  return { index, stop: () => worker.terminate() }
}
