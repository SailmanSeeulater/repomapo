import type { Body, P } from './ir'

/**
 * What a file of TypeScript, JavaScript or Python says. These languages have no packages and few
 * written types: a file is a module, a function is a value, and a name means what was last put in it.
 * read-ts.ts and read-py.ts write this; link-mod.ts finds out what each name means.
 */

/** A type somebody wrote. */
export type T =
  | { k: 'ref'; path: { n: string; p: P }[]; args: T[] }
  | { k: 'tup'; of: T[] }
  /** Either, or both at once: what a member is looked for in. */
  | { k: 'or'; of: T[] }
  | { k: 'shape'; d: Cls }
  | { k: 'fn'; tps: string[]; ps: Param[]; ret: T | null }
  | { k: 'typeof'; e: X }
  /** `T['name']`; without a name, what is in it. */
  | { k: 'at'; o: T; n: string | null }
  | { k: 'lit'; n: string }
  /** Python's Annotated: a type, and code written next to it. */
  | { k: 'with'; t: T; es: X[] }

/** What is on the left of a `=`. */
export type Pat =
  | { k: 'id'; n: string; p: P }
  | { k: 'obj'; ps: { n: string; p: P; v: Pat }[]; rest: Pat | null }
  | { k: 'arr'; es: (Pat | null)[]; rest: Pat | null }
  | { k: 'or'; v: Pat; e: X }
  /** Something else that is assigned to: `this.x`, `a[i]`. */
  | { k: 'ex'; e: X }

export type X =
  | { k: 'name'; n: string; p: P }
  | { k: 'get'; o: X; n: string; p: P }
  | { k: 'at'; o: X; i: X }
  /** `names`: Python's keyword arguments, in step with `args`. */
  | { k: 'call'; f: X; args: X[]; ts: T[]; names?: (string | null)[]; make?: boolean; /** What the program starts with. */ main?: boolean }
  | { k: 'fn'; d: Fn }
  | { k: 'cls'; d: Cls }
  | { k: 'alias'; n: string; p: P; body: Body; tps: string[]; t: T }
  | { k: 'space'; n: string; p: P; code: X[] }
  | { k: 'obj'; ps: Prop[] }
  | { k: 'arr'; es: X[]; tup?: boolean }
  | { k: 'lit'; n: string; v?: string }
  | { k: 'this' }
  | { k: 'super'; p: P }
  | { k: 'as'; e: X; t: T }
  | { k: 'wait'; e: X }
  /** One of what is in it: a loop's variable. */
  | { k: 'elem'; e: X }
  /** What `with x as y` gives. */
  | { k: 'enter'; e: X }
  /** Any of these, in order; its own value is that of the first `out` that has one. */
  | { k: 'all'; es: X[]; out: X[] }
  | { k: 'block'; es: X[]; out: X | null }
  | { k: 'var'; pat: Pat; t: T | null; e: X | null; body: Body }
  | { k: 'set'; to: X; e: X }
  | { k: 'ret'; e: X | null; give?: boolean }
  | { k: 'type'; t: T }
  | { k: 'jsx'; f: X | null; ps: Prop[]; kids: X[] }
  /** `require('./x')`, `import('./x')`. */
  | { k: 'load'; from: string; late?: boolean }
  /** `n` is "*" for the module itself, "default", or a name in it. `all`: every name in it. */
  | { k: 'imp'; from: string; n: string; as: string; p: P; all?: boolean }
  /** `export { a as b } from './x'`: `from` null when it is this module's own. */
  | { k: 'exp'; n: string; as: string; from: string | null; p: P; e?: X }

export interface Prop {
  /** Null for a spread. */
  n: string | null
  p: P
  e: X
}

export interface Param {
  pat: Pat
  t: T | null
  e: X | null
  rest?: boolean
}

export interface Fn {
  n: string
  p: P
  body: Body
  kind: 'function' | 'method' | 'constructor' | 'getter' | 'setter'
  /** It is a function of the map; one that is not belongs to the function around it. */
  own: boolean
  tps: string[]
  ps: Param[]
  ret: T | null
  code: X[]
  /** `=> value`. */
  gives: X | null
  async?: boolean
  gen?: boolean
  /** An arrow: `this` is that of the code around it. */
  arrow?: boolean
  still?: boolean
  /** Its first parameter is the object (or, when `still`, the class): Python. */
  self?: boolean
  /** Only its shape: an interface's method, an overload, an abstract one. */
  bare?: boolean
  notes: X[]
  /** Written in the decorators, or where it is handed over: what sets it off. */
  route?: { verb: string; path: string; on: X | null }
}

export interface Fld {
  n: string
  p: P
  body: Body
  t: T | null
  e: X | null
  still?: boolean
  /** Set in this method, where `e` is to be read. */
  within?: Fn
  notes: X[]
}

export interface Cls {
  n: string
  p: P
  body: Body
  kind: 'class' | 'interface' | 'enum'
  tps: string[]
  supers: { e: X; args: T[] }[]
  impls: T[]
  flds: Fld[]
  funs: Fn[]
  code: X[]
  notes: X[]
  /** An interface that is itself called: `{ (c: Context): string }`. */
  calls?: T[]
}

export interface Mod {
  path: string
  lang: 'ts' | 'python'
  code: X[]
  /** How many functions of the map are in it. */
  count: number
}

export const NOWHERE: P = [0, 0, 0]
export const some = (es: X[], out: X[] = []): X => (es.length === 1 && out.length === 1 && out[0] === es[0] ? es[0] : { k: 'all', es, out })
/** A function inside another one is its own when it is this many lines long. */
export const LONG = 3
