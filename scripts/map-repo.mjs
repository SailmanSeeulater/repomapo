#!/usr/bin/env node
// Maps a public GitHub repo to an index file, the way the site does for a pasted link.
//
//   node scripts/map-repo.mjs <owner/name or link> <out.json> [--name Mordi]
//
// Everything in the file comes from GitHub without signing in, so nothing private can be in it.
import { readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { Language, Parser } from 'web-tree-sitter'
import { runnerImport } from 'vite'

const [link, out, ...rest] = process.argv.slice(2)
if (!link || !out) {
  console.error('usage: node scripts/map-repo.mjs <owner/name or link> <out.json> [--name <name>]')
  process.exit(1)
}
const { module: github } = await runnerImport('./src/repo/github.ts')
const { module: reading } = await runnerImport('./src/repo/reader.ts')
const file = createRequire(import.meta.url).resolve

try {
  const ref = github.parseRepo(link)
  if (!ref) throw new Error(`${link} is not a GitHub repo`)
  const { commit, folder } = await github.resolve(ref, fetch)
  const listing = await github.list(ref, commit, folder, fetch)
  await Parser.init()
  const wasm = {
    java: 'tree-sitter-java/tree-sitter-java.wasm',
    kotlin: '@tree-sitter-grammars/tree-sitter-kotlin/tree-sitter-kotlin.wasm',
    python: 'tree-sitter-python/tree-sitter-python.wasm',
    tsx: 'tree-sitter-typescript/tree-sitter-tsx.wasm',
    typescript: 'tree-sitter-typescript/tree-sitter-typescript.wasm',
  }
  const grammars = {}
  for (const g of new Set(listing.paths.map(reading.grammarOf))) grammars[g] = await Language.load(readFileSync(file(wasm[g])))
  const reader = new reading.Reader(new Parser(), grammars)
  const settings = []
  await github.readAll({ ...listing, paths: listing.settings }, fetch, (path, text) => text != null && settings.push({ path, text }))
  const lost = await github.readAll(listing, fetch, (path, text) => text != null && reader.add(path, text))
  if (lost) throw new Error(`${lost} files could not be read; try again`)
  const name = rest[rest.indexOf('--name') + 1]
  const { index } = reader.finish({ repo: rest.includes('--name') && name ? name : ref.name, from: { url: `https://github.com/${ref.owner}/${ref.name}`, commit, path: folder || undefined }, left: listing.of - listing.paths.length || undefined }, settings)
  writeFileSync(out, JSON.stringify(index))
  console.log(`${out}: ${index.files.length} files, ${index.meta.stats.symbols} symbols, ${index.meta.stats.refs} usages, from ${commit.slice(0, 7)}`)
} catch (e) {
  console.error(e.message)
  process.exit(1)
}
