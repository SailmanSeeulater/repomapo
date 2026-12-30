// The colours chosen last time, put on the page before the first paint (src/theme.ts does it again,
// with more care). A file of its own, because the site does not allow scripts inside the page.
try {
  var root = document.documentElement
  var kept = function (key) { return localStorage.getItem('repomapo-' + key) || '' }
  if (/^(light|dark)$/.test(kept('theme'))) {
    root.dataset.theme = kept('theme')
    if (/^[a-z]+$/.test(kept('paper'))) root.dataset.paper = kept('paper')
  }
  if (/^[a-z]+(,[a-z]+){1,4}$/.test(kept('sides')))
    kept('sides').split(',').forEach(function (colour, i) {
      root.style.setProperty('--' + ['front', 'back', 'data', 'logic', 'helpers'][i] + '-colour', 'var(--c-' + colour + ')')
    })
} catch (e) { /* storage is off */ }
