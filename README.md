# repomapo

A map of a codebase, from the whole repo down to single lines.

Five plain views come first. Each says what the code does in sentences made from its function
names and routes, and shows a recorded run when there is one (see `runtime/README.md`):

- **Map.** The first page. Each folder is a body in space, as large as it has functions. The largest
  has the middle, and folders that call each other most have places side by side. The same
  code always gives the same map. They float: the largest pulls hardest, the second and third
  compete with it, and everything leans one way and then the other around its place. Point at a
  folder and everything stops until you move off. "Stop floating" lets everything fall slowly
  together around the largest and come to rest; with less motion asked for by the system, it is there
  at once. "Frontend and backend" splits the map into the two sides each folder is probably on, with
  the reason on hover, and leaves what nothing settles in between (`src/data/guess.ts`). Search for something the code does and its path is drawn from
  folder to folder, step by step. Zoom in or click a folder to see its functions.
- **List.** Everything the code does, line by line; pick a line to see its steps.
- **Story.** One request as an article, read from top to bottom.
- **Timeline.** The recording by the clock; replay a request in slow motion.
- **Layers.** How the folders are stacked, from what comes in down to the database.

The map and Layers colour the folders by whichever of these says the most about the repo
(`src/data/tones.ts`), and a key says what the colours mean and picks one out:

1. **Frontend, backend and database**, when there are both sides. Read from what a file imports,
   whether it touches the page or takes requests, and who calls it (`src/data/sides.ts`).
2. **What each folder is for**, in other apps: screens, requests, logic, data and helpers. Read from
   the code first, then from what folders are usually called, then from who calls whom
   (`src/data/jobs.ts`). A folder that holds everything about one thing, as `owner/` with its own
   controller and repository, gets a band of colour for each.
3. **Folders that work together**, where that says little, as in most libraries: groups found from the
   calls alone.
4. **None**, when nothing is clear. Whatever does not fit stays grey.

Databases (Supabase, Firebase, Convex, Prisma, Drizzle, MongoDB, SQLAlchemy, Django, JPA, Room and
others, in `src/data/databases.ts`) are recognised by how the code asks them as well as by imports,
because most files ask a client made elsewhere in the repo. Layers names the ones it finds.

"Colours" in the menu at the bottom right has ten colours for each kind of folder and eight
backgrounds besides white and black. The choice is kept in the browser.

Press `?` for every keyboard shortcut. The arrow keys move across the map, `C` copies a link to what
is on screen, and a GitHub link pasted anywhere opens that repo. The last five repos opened are kept
in the browser, under "Open another repo".

The menu at the bottom right (or the keys 1 to 5) switches between them and stays with what is
open. It also leads to the views for digging:

- **Dots** (`view=space`). The whole repo on one board you drag and zoom. A folder is a region,
  a file is a sun, and the file's functions orbit it, the most called on the
  inside and drawn larger. Pick a function and its calls light up: teal for what
  calls it, red for what it calls. Double-click it (or press "See its orbit") to
  put it in the middle, with what it calls on orbits to its right and what calls
  it to its left, one, two or three calls away. The filter bar finds functions by
  name and makes entry points, the most called or leaves stand out; the folder
  list is the key to the colours and makes a folder stand out. "Start here"
  lists where work begins (HTTP routes, scheduled jobs, listeners, startup code,
  and functions nothing in the repo calls); pick one and everything it sets off
  lights up in the order the code calls it, to walk step by step with the arrow
  keys. A call to an interface's method goes on into the methods that implement
  it, when the index records them.
- **Repo map.** Every file, grouped by folder. Hover a file to see which files it
  uses and which use it. Click it to open it in the thread view.
- **Functions.** Every function as a card: what calls it on the left, what it
  calls on the right. Filter by name, folder, entry points, leaves or most called.
- **Function page.** One function read like a case study: a sentence stating its
  relations, its callers threaded into its code, its callees lined up with the
  lines that call them, what it touches, and the call path around it.
- **Thread view.** Up to four files side by side, with a thread from each
  symbol's definition to every usage. Click a name to lock it and jump to its
  definition; usages in files that are not open show as stubs you can click.

Search (Ctrl K, or ⌘K on a Mac) jumps to any function, type, file or view from
anywhere. The menu, or the switch at the top right, chooses light or dark; until it is used
the site follows the system.

All views read one index file and share one URL scheme, so any state is a link.
It runs entirely in the browser: no server, and an index you open from disk is
never uploaded.

## Run it

```bash
npm install
npm run dev
```

With no index of your own, the app shows Mordi's backend, a public repo
(`public/data/mordi.json`). `?data=data/sample.json` opens the small sample, three
Kotlin files.

## Map a public GitHub repo

Paste its link under "Map your own repo", or open it directly:

```
/?repo=honojs/hono
/?repo=owner/name/tree/main/some/folder
```

The browser reads the repo's TypeScript, JavaScript, Python, Java and Kotlin from GitHub, finds
the functions and works out which calls which. Nothing is built or run, and nothing goes to a
server of ours. Tests, generated code and settings are left out, and so are examples and docs
when there is other code. A repo with more than 1,500 files is shown in part. GitHub allows 60
lookups an hour for each visitor; a repo takes two, or one when it was open before and has not
changed. "Add a token" under the field raises that to 5,000 with a
[fine-grained GitHub token](https://github.com/settings/personal-access-tokens/new), which needs no
permissions. It is kept in the browser's local storage and sent only to `api.github.com`. Private
repos can't be mapped, with or without one.

Links are worked out from the source alone: names, imports, types and inheritance, and what is
passed around where no types are written. Compared with an exact tool (scip-java, the TypeScript
compiler, scip-python), "found" is how many of its links are on the map, and "right" is how many
of the map's links it has too:

| Repo | Language | Found | Right |
| --- | --- | --- | --- |
| Mordi's backend | Kotlin | 612 of 613 | 100% |
| bulletproof-react | TypeScript, React | 294 of 294 | 99% |
| hono | TypeScript | 1,043 of 1,051 | 98% |
| express | JavaScript, no types | 36 of 38 | 78% |
| flask | Python | 396 of 413 | 97% |
| httpie | Python | 443 of 449 | 97% |
| requests | Python, few types | 204 of 205 | 91% |

Some of what is not counted as right is real: calls through functions that were passed in, or
FastAPI's `Depends`, which those tools leave out. Where a call can't be placed it is left out.

## Index a repo

The index comes from [scip-java](https://github.com/scip-code/scip-java), which
hooks into the repo's own build. It supports Java through Gradle or Maven and
Kotlin through Gradle, needs Gradle 8+ and JDK 17+, and the repo has to compile.

```bash
npm run index -- /path/to/repo
```

This checks the repo's versions, downloads the pinned scip-java release
(sha256-verified) into `.cache/`, runs it, and writes `public/data/threads.json`,
which the app picks up on reload. That file contains the repo's source and is
ignored by git. Other options: `node scripts/build-index.mjs --help`.

Known limits: Lombok getters and setters are threaded to their field, other
generated members are not; method parameters and locals are left out unless you
pass `--locals`; Android modules are not supported by the indexer.

## Links

| Parameter | View | Meaning |
| --- | --- | --- |
| `view=list`, `story`, `timeline`, `layers` | all | a plain view; the floating map when absent. What is open in it follows the `#` |
| `#halves` | map | split into the likely frontend and backend; added to whatever else follows the `#` |
| `view=space`, `map`, `functions`, `function`, `threads` | all | a view for digging. With `fn` and no `view`, the board (`space`) |
| `data=<url>` | all | the index to load, same origin only |
| `focus=<path>` | map | pin a file and show its edges |
| `fn=<path>:<line>:<col>` | function, space | the symbol defined there; the path may be given by its ending. On the board it is the function picked |
| `orbit=1` | space | put that function in the middle, with its calls around it |
| `flow=1` | space | light up what that function sets off, to walk step by step |
| `files=a,b,c` | threads | files to open; a path may be given by its ending |
| `sym=<path>:<line>:<col>` | threads | lock the symbol defined there |
| `at=<path>:<line>` | threads | scroll to a line once |

## Layout

```
scripts/build-index.mjs   indexer runner and SCIP -> JSON converter (no dependencies)
scripts/map-repo.mjs      maps a public GitHub repo to an index file, the way the site does
sample/                   the small Kotlin project behind the sample index
src/repo/                 a pasted GitHub link to an index, all in the browser: github.ts lists and
                          fetches the files, read-*.ts say what is in each, worker.ts runs it all.
                          Java and Kotlin are linked by package (ir.ts, link.ts); TypeScript,
                          JavaScript and Python by file (mod-ir.ts, find-mod.ts for imports,
                          link-mod.ts, and lib-mod.ts for what libraries hand back)
src/data/                 loading the index, lookup tables, and the call graph
                          (callGraph.ts: each usage belongs to the function it sits in)
                          and where work begins (flows.ts: routes, timers, listeners,
                          main, and the steps each one sets off)
src/fn/                   functions gallery, function page, call path, and the
                          sentences the index alone can state about a symbol
src/data/model.ts         what the plain views share: the things the code does, as sentences,
                          with their steps and recorded runs
src/data/tones.ts         which way of colouring a repo says the most, and the colours it gives;
                          sides.ts, jobs.ts and databases.ts read the code for it
src/views/                the plain views, one folder each, loaded when opened; links.ts keeps
                          the same thing open from one to the next
src/views/map/sky.ts      the gravity that floats the map's folders
src/views/map/places.ts   where each folder belongs, from what calls what, and where it falls to
src/views/map/halves.ts   the map split into a frontend and a backend
src/space/                the board: layout.ts places folders, files and functions
                          (and one function's orbits), Space.tsx draws them on a canvas
src/Palette.tsx           search: jump to a function, type, file or view
src/theme.ts              light or dark, by the system or by the switch
src/map/                  repo map: file graph, layout, React view
src/threads/              thread view: stage.ts draws panes and threads in plain DOM,
                          React owns the inspector, the file tree and the state
src/url.ts, src/nav.tsx   the shared URL scheme and in-app links
tests/                    Vitest: converter, index, URL scheme, layout, geometry, store
prototype/                the two single-file pages this app was ported from
drafts/                   seven redesign drafts and their pictures; the app follows
                          3 (case study), 2 (gallery) and 4 (call path)
deploy/, DEPLOY.md        nginx config and how the site is deployed
```

## Checks

```bash
npm test
npm run build
```
