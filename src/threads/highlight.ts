/** The close mark, drawn: one stroke weight wherever it appears. */
export const ICON_CLOSE = '<svg width="12" height="12" viewBox="0 0 12 12" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" aria-hidden="true"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>'

export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const WORDS = {
  jvm: 'package|import|class|data|fun|val|var|private|public|protected|internal|return|require|interface|object|enum|record|static|final|abstract|override|void|new|if|else|for|while|do|when|switch|case|try|catch|finally|throw|throws|extends|implements|this|super|null|true|false|in|is|as|suspend|companion|boolean|int|long|double',
  js: 'import|export|from|default|const|let|var|function|async|await|return|class|extends|implements|interface|type|enum|new|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|typeof|instanceof|in|of|as|this|super|null|undefined|true|false|static|private|public|protected|readonly|yield|delete|void|satisfies',
  py: 'import|from|as|def|class|return|async|await|if|elif|else|for|while|in|is|not|and|or|try|except|finally|raise|with|yield|lambda|pass|break|continue|global|nonlocal|assert|del|None|True|False|self|match|case',
}
// Runs on escaped text, so a string literal is &quot;...&quot;.
const DOUBLE = '&quot;(?:[^&]|&(?!quot;))*&quot;', SINGLE = "(?<!\\w)'(?:[^'\\\\]|\\\\.)*'(?!\\w)"
const rule = (words: string, strings: string) => new RegExp(`(${strings})|(@\\w+)|\\b(${words})\\b`, 'g')
const RULES = { jvm: rule(WORDS.jvm, DOUBLE), js: rule(WORDS.js, `${DOUBLE}|${SINGLE}|\`[^\`]*\``), py: rule(WORDS.py, `${DOUBLE}|${SINGLE}`) }
export type Tongue = keyof typeof RULES
export const tongueOf = (path: string): Tongue => (/\.py$/.test(path) ? 'py' : /\.[mc]?[jt]sx?$/.test(path) ? 'js' : 'jvm')

/** Escapes a stretch of code and wraps strings, annotations and keywords in spans. */
export function highlight(code: string, tongue: Tongue = 'jvm'): string {
  return esc(code).replace(RULES[tongue], (m, str, ann) => (str ? '<span class="s">' + m + '</span>' : ann ? '<span class="a">' + m + '</span>' : '<span class="k">' + m + '</span>'))
}
