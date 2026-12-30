// The colours chosen last time, put on the page before the first paint (src/theme.ts does it again,
// with more care). A file of its own, because the site does not allow scripts inside the page.
try {
  var root = document.documentElement
  var kept = function (key) { return localStorage.getItem('repomapo-' + key) || '' }
  if (/^(light|dark)$/.test(kept('theme'))) {
    root.dataset.theme = kept('theme')
    if (/^[a-z]+$/.test(kept('paper'))) root.dataset.paper = kept('paper')
  }
  var sides = /^([a-z]+),([a-z]+)$/.exec(kept('sides'))
  if (sides) {
    root.style.setProperty('--front-colour', 'var(--c-' + sides[1] + ')')
    root.style.setProperty('--back-colour', 'var(--c-' + sides[2] + ')')
  }
} catch (e) { /* storage is off */ }
