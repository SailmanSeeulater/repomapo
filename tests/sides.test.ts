import { describe, expect, it } from 'vitest'
import { areaSides, saidBy, type Side } from '../src/data/sides'
import { buildIndex } from '../src/data/index'
import { buildModel } from '../src/data/model'

const said = (path: string, code: string, doors = false) => saidBy(path, code.split('\n'), doors)

describe('which side a file is on', () => {
  it('goes by what it imports', () => {
    expect(said('src/use.ts', "import { useState } from 'react'")).toBe('front')
    expect(said('src/a.ts', "import {\n  a,\n  b,\n} from 'vue'")).toBe('front')
    expect(said('src/app.ts', "import express from 'express'")).toBe('back')
    expect(said('src/app.js', "const { Pool } = require('pg')")).toBe('back')
    expect(said('src/main.ts', "import { Module } from '@nestjs/common'")).toBe('back')
    expect(said('app/models.py', 'from django.db import models')).toBe('back')
    expect(said('ui.py', 'import streamlit as st')).toBe('front')
    expect(said('A.java', 'import org.springframework.stereotype.Service;')).toBe('back')
    expect(said('Main.kt', 'import androidx.compose.runtime.Composable')).toBe('front')
  })
  it('goes by the page it touches, the markup in it and the requests it takes', () => {
    expect(said('src/menu.ts', "document.querySelector('a')\nwindow.scrollTo(0, 0)")).toBe('front')
    expect(said('src/Menu.tsx', 'export const Menu = () => <nav />')).toBe('front')
    expect(said('src/users.ts', 'export const list = 1', true)).toBe('back')
    expect(said('src/save.ts', "'use server'\nimport { x } from 'react'")).toBe('back')
  })
  it('says nothing when the code does not', () => {
    expect(said('src/sum.ts', 'export const sum = (a: number, b: number) => a + b')).toBeNull()
    // reading files is what build tools do; one look at window, what libraries do
    expect(said('src/compile.ts', "import fs from 'node:fs'")).toBeNull()
    expect(said('src/env.ts', "export const inPage = typeof window !== 'undefined' && window.document")).toBeNull()
    expect(said('src/types.ts', "import type { Request } from 'express'")).toBeNull()
    expect(said('src/a.ts', "// import x from 'react'")).toBeNull()
  })
})

describe('which side an area is on', () => {
  const F: Side = 'front', B: Side = 'back'
  const area = (...files: number[]) => ({ files })
  it('marks what is clearly on one, and leaves the rest', () => {
    expect(areaSides([area(0, 0, 0), area(1, 1, 1), area(0, 1)], [F, B])).toEqual(['front', 'back', null])
  })
  it('marks nothing when there is one side, or when most of the code does not say', () => {
    expect(areaSides([area(0), area(1)], [B, B])).toEqual([null, null])
    expect(areaSides([area(0), area(1), area(2, 2, 2, 2)], [F, B, null])).toEqual([null, null, null])
  })
})

describe('the sides of a repo', () => {
  const fn = (name: string, file: number, line: number, len: number, refs: [number, number, number][] = []) => ({ id: name, name, kind: 'function', def: { file, line, col: 9, len: name.length }, body: [line, 0, line, len] as [number, number, number, number], refs: refs.map(([f, l, col]) => ({ file: f, line: l, col, len: name.length })) })
  it('passes a side on to code that only that side calls', () => {
    const files = [
      { path: 'web/Page.tsx', lines: ['function Page() { return tidy() }'] },
      { path: 'text/tidy.ts', lines: ['function tidy() {}'] },
      { path: 'api/app.py', lines: ['import flask', 'def     serve(): pass'] },
    ]
    const model = buildModel(buildIndex({ files, symbols: [fn('Page', 0, 1, 33), fn('tidy', 1, 1, 18, [[0, 1, 25]]), { ...fn('serve', 2, 2, 21), def: { file: 2, line: 2, col: 8, len: 5 } }] }, 'x'), [])
    expect(Object.fromEntries(model.folders.map((f) => [f.path, f.tone]))).toEqual({ web: 'front', text: 'front', api: 'back' })
    expect([model.by, model.key.map((k) => k.name)]).toEqual(['sides', ['Frontend', 'Backend']])
  })
})
