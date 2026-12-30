# Phase 3 plan: map a public repo from a pasted URL

Status: plan only. Nothing here is built, pushed or switched on. Every outward step is in the owner checklist below.

Phase 3 ships in two steps. **3a** publishes the map (the index). **3b** adds recorded runs, behind the same approval, once 3a works. The recorder is the largest compute and network surface, and its smoke traffic mostly stops at sign-in (Mordi: 18 requests, all 401), so it comes second.

## What a visitor gets

- A "Map a public repo" box on the board and in search (Ctrl K). It takes `https://github.com/o/r`, `o/r`, a trailing `.git` or `/tree/...` (the ref is ignored). Anything that is not github.com is refused on the spot.
- **Already mapped:** the board opens at once. A banner that cannot be closed says: "github.com/o/r at 3f2c1a9, built automatically on 20 Nov 2026 from a public repo. Not made or checked by repomapo. Report or remove." The page title becomes "o/r (automatic map)".
- **Not mapped:** a short card says: you need a GitHub account; the request is a public GitHub issue; a person reviews every request, usually within a day; the repo is built on a throwaway GitHub machine, never on this server; the result is public for 30 days; Java or Kotlin with Gradle 8+ or Maven and JDK 17+ only. A button opens the request form on GitHub, already filled in.
- **Waiting:** if the tab stays open, it checks for the result every 20 s, then every 60 s, and stops after 2 hours with "check the issue". GitHub notifies the visitor as the bot comments "queued", then the link or a reason.
- **Failures** have a stable reason code and a fixed message written in the app, never raw build output: `not_public`, `not_found`, `too_big`, `archived`, `blocked`, `rate_limited`, `paused`, `declined`, `no_build_tool`, `gradle_too_old`, `android`, `build_failed` (with a link to the GitHub log), `index_empty`, `timeout`, `internal`. In 3b also `no_compose`, `no_jvm_service`, `refused` (with the compose key), `start_timeout`, `no_runs`.
- **Links:** `?repo=github.com/o/r` opens the latest map of that repo (it moves). `?data=r/gh/o/r/<sha>/threads.json` opens one snapshot (it never changes). "Copy link" always pins the sha, because `fn=`, `sym=` and `at=` use line numbers. This keeps the existing rule that everything is a query parameter.
- **3b:** Start here shows runs, honestly labelled: "Runs: a smoke test, one GET per route, signed out. 18 of 30 stopped at the auth check (401)."

## How it works end to end

Terms used below. **GitHub Actions** runs **workflows** (YAML files in `.github/workflows/`). A workflow has **jobs**; each job gets a fresh, throwaway virtual machine called a **runner**. Each job gets a **GITHUB_TOKEN**, a short-lived token whose rights are set by the job's `permissions:` block. An **environment** is a named gate a job can declare: it can hold secrets and require a named person (a **required reviewer**) to click Approve before the job starts. An **artifact** is a file a job uploads for later jobs in the same run. An **issue form** is a template that turns a GitHub issue into fields.

1. The visitor pastes a URL. The app reduces it to lowercase `o/r` (owner `^[a-z0-9][a-z0-9-]{0,38}$`, repo `^[a-z0-9._-]{1,100}$`, not `.` or `..`) and fetches `/r/gh/o/r/latest.json` from this site. If it exists, the map opens. No GitHub API call is made from the browser; the CSP blocks it anyway.
2. Otherwise the app opens `https://github.com/<owner>/repomapo-runs/issues/new?template=map.yml&repo=o/r`. The visitor signs in to GitHub and submits.
3. The issue starts `map.yml` in the separate public repo `repomapo-runs`. Issue-triggered workflows always run the copy on the default branch, so a visitor cannot change the workflow.
4. Job `intake` (no stranger code) parses the issue, applies the limits, resolves the default branch head to a full commit sha, comments "queued, waiting for review" and writes a short summary for the owner (size, languages, license, age, stars, build files, links to the repo at that sha).
5. Job `sandbox` waits for the owner to approve it. Then it clones the repo at that sha and runs the indexer inside a locked-down container (3b: then the recorder). It uploads an artifact.
6. Job `publish` treats the artifact as hostile bytes. It checks it, rewrites it from typed fields only, writes `result.json` and `latest.json` itself from intake's outputs, and copies the files to the VPS with a key that can only write into one folder.
7. Job `report` comments the link or a fixed reason, then closes the issue.
8. nginx serves the folder at `/r/` as JSON only. The board loads it with the existing same-origin `?data=` loader, plus `runtime.json` next to it when present.

```text
browser ── latest.json? ──> repomapo.latesailor.dev/r/   (static JSON, no backend)
   │ no
   └─ prefilled issue ──> repomapo-runs (public, no repo secrets)
        intake   : reads issue + API, no stranger code        token: issues:write, actions:read
        sandbox  : [owner approves] clone, index in container  token: none, no secrets
                   (3b: record)                ──artifact──┐
        publish  : validate, rewrite, rsync    <───────────┘  secret: RUNS_SSH_KEY (env "publish")
        report   : fixed-text comment, close                   token: issues:write
                                   │ rrsync, write-only, one folder
                                   v
        VPS: /srv/repomapo-runs (5 GB filesystem) ── nginx /r/ ── browser
```

## Trust boundaries

**The repomapo repo and VPS_SSH_KEY are untouched.** No workflow that sees stranger content is ever added here. Why a separate repo: the Actions **cache** (files a job saves for later runs, such as npm downloads) is shared across a repository's runs. `deploy.yml` restores the npm cache through `setup-node cache: npm` and then uses VPS_SSH_KEY, whose user has `sudo rsync`. A sandbox job in this repo could plant a poisoned cache entry. A separate repo removes that path. Secrets are also per repository, and issue spam stays off the product repo.

**repomapo-runs** is public, has no repository secrets, a read-only default GITHUB_TOKEN, only GitHub-owned actions pinned by full commit sha, and no workflow in it restores a cache or runs `npm install`. Its tools are copied in from repomapo by an export script that writes a `TOOLS.lock` (source commit and sha256 of each file), so nothing needs a token to fetch repomapo, and drift is checkable (build step 10).

| Job | Sees stranger input | Runs stranger code | Holds |
| --- | --- | --- | --- |
| intake | issue text, API data | no | GITHUB_TOKEN: issues write, actions read |
| sandbox | the cloned repo | yes, assume the VM is fully taken over | GITHUB_TOKEN with no rights; no secrets |
| publish | the artifact, as bytes | no; never runs, imports or installs anything from it | RUNS_SSH_KEY via environment `publish`; actions read |
| report | intake outputs, status values | no | GITHUB_TOKEN: issues write |

- **Script injection** (issue text pasted into a shell command by `${{ }}` expansion) is avoided: the issue body reaches a Node parser only through an `env:` variable, never inside `run:`. Every value intake outputs is re-checked against its regex first.
- **Sandbox.** Gradle and Maven builds are stranger code. Indexing runs in a container from a pinned image with scip-java baked in and sha256-checked before any stranger code exists; no environment variables passed, no docker.sock, `--cap-drop ALL`, `--security-opt no-new-privileges`, `--pids-limit 2048`, `--memory 12g`, `--cpus 3`; network on, because builds download dependencies. So the build cannot read the runner's `ACTIONS_RUNTIME_TOKEN` (the token behind artifact and cache uploads) from its environment. Before anything runs, a `DOCKER-USER` firewall rule drops container traffic to the cloud metadata addresses 169.254.169.254 and 168.63.129.16. The clone is anonymous (`credential.helper=`, `GIT_TERMINAL_PROMPT=0`), so a private repo simply fails. If the VM is taken over anyway, the attacker can upload junk (validation catches it), write to this repo's cache (no workflow reads it), and use the network until the timeout. It cannot comment, push, read RUNS_SSH_KEY or reach the VPS.
- **Publish.** Its code comes from repomapo-runs at the run's commit, which the sandbox cannot change. It checks byte sizes before parsing. Identity (repo, sha, issue, commit date) comes from intake's outputs, never from the artifact. The secret is an environment secret, which GitHub gives only to jobs that name the environment; the environment's branch rule limits it to the default branch.
- **The VPS.** RUNS_SSH_KEY is a new key for a new user `repomapo-runs` with no sudo and no shell. Its `authorized_keys` line forces `rrsync -wo -no-del /srv/repomapo-runs` (**rrsync** is a script shipped with rsync that limits an SSH key to rsync inside one folder; `-wo` is write-only, `-no-del` refuses deletes; flags to confirm with `rrsync -h` on the VPS). The folder is a fixed 5 GB filesystem, so nothing can fill the disk the other sites share. Removal and pruning run on the VPS, not through the key. The folder is outside `/var/www/repomapo`, so deploy.yml's `rsync --delete` never touches it.

**Checking untrusted output** (`runs/validate.mjs`, no dependencies):

- Raw size caps before parsing (threads 30 MB, runtime 10 MB). `JSON.parse` with a reviver that refuses `__proto__`, `constructor`, `prototype`; depth cap 64.
- Index: only `files`, `symbols`, `libs`, `meta`. At most 5,000 files; each path relative, `[A-Za-z0-9_./ -]{1,300}`, no `..`, no leading `/`, no backslash. Lines are strings, at most 4,000 characters each and 1.5 M in total. At most 300k symbols; `id` and `name` strings capped at 300 and 200; `kind` from a fixed set; every position an integer that fits its file and line (`line >= 1`, `col >= 0`, `len > 0`, `col + len <=` line length); `impl` integers in range. `meta` keys from an allowlist. Then written fresh from those fields.
- Runtime: its own OTLP reader (not the app's TypeScript), at most 2,000 traces and 200k spans. Attributes kept: `http.request.method`, `http.route`, `http.response.status_code`, `url.path` without query, `code.namespace`, `code.function`, `db.system`, `db.operation`, `db.statement` (2,000 chars), `rpc.*`, `messaging.destination.name`, `thread.name`. Headers, user agents, peer addresses, exception messages and stack traces are dropped. Durations clamped.
- The sandbox's reason code must be one of the fixed list; anything else becomes `internal`. No sandbox text goes into comments.
- In the browser: `isRawIndex` gets the same per-field checks, `data-sym` is escaped in `stage.ts` and `CodeBlock.tsx` even though sym ids are internal, and a hostile-fixture test renders `<img onerror>` and `</script>` through every view and asserts no element is created. The CSP stays `script-src 'self'`.

**Not the owner's content.** Results live only under `/r/gh/<owner>/<repo>/<sha>/`. nginx serves `.json` only there (anything else 404), with `nosniff`, `X-Robots-Tag: noindex, nofollow` and an extra `Content-Security-Policy: sandbox; default-src 'none'`. The `/r/` location re-includes `repomapo-headers.conf`, because a location with its own `add_header` drops the inherited ones; the two CSP headers are both enforced, so the stricter one wins. The app adds a robots `noindex` meta tag, the banner and the title on these maps. `result.json` names the issue, not the requester's login.

## Abuse and cost limits

Money: GitHub's standard runners are free for public repos, as far as we know (verify). The real exposures are the owner's GitHub account standing (mining or attacks from Actions break GitHub's terms) and the VPS disk.

| Limit | Value | Where |
| --- | --- | --- |
| Kill switch | `MAPS_OPEN` must be `true`, else reply `paused` | intake, first check |
| Account | GitHub account at least 14 days old | intake |
| Per person | 1 open request, 2 accepted per 24 h | intake, from the issues API |
| Accepted per day | 30 (`MAPS_DAILY_ACCEPT`); later ones closed as "full today" | intake |
| Approved runs per day | 20 (`MAPS_DAILY_RUNS`), counted from the Actions API | intake |
| Same repo | an open request for o/r gets a link to it, no new run; a mapped sha gets its link | intake |
| Repo | public, not archived, API size at most 150 MB, not in `blocklist.txt` | intake |
| Human gate | owner approves every sandbox job; pending approvals expire after 30 days | environment `sandbox` |
| Time | sandbox 35 min (index 20, record 12); intake 5; publish 10; report 3 | `timeout-minutes` and inner `timeout` |
| Build | worktree 1 GB after clone; container 12 GB RAM, 3 CPUs, 2,048 processes | sandbox |
| Output | threads 30 MB, runtime 10 MB; artifacts kept 2 days | sandbox and publish |
| VPS disk | 5 GB filesystem; non-latest shas pruned after 30 days, everything after 90; oldest first above 80% | systemd timer on the VPS |

Worst case: 20 approved runs × 35 min, about 12 runner-hours a day, every one seen by the owner. The approval cannot spot a miner hidden in a Gradle plugin; it bounds how many builds run and lets the owner refuse odd repos. Flooding the queue with throwaway accounts is bounded by account age, per-person caps and the daily accept cap; GitHub's interaction limits are the fallback.

No global `concurrency:` group. GitHub keeps one pending run per group and cancels the older one, which would drop requests silently. Duplicates are refused by intake instead, and `report` also handles a cancelled or rejected sandbox (`declined`).

## What the owner must do or approve

Decisions first:

- [ ] Approve this plan, the 3a/3b split and the repo name `repomapo-runs`.
- [ ] Read GitHub's current Actions terms and pricing for public repos: free standard runners, runner size, and whether building strangers' repos on request is acceptable use. Accept the account-standing risk or stop here.
- [ ] License policy: refuse repos with no license (API `license` is null), or allow and rely on takedown. Where takedown requests go.
- [ ] Approve the public wording: banner, request card, failure messages.

Outward-facing:

- [ ] Create the public repo `repomapo-runs`. Settings > Actions > General: workflow permissions "Read repository contents"; "Allow GitHub Actions to create and approve pull requests" off; allow only GitHub-owned actions; fork pull request workflows need approval for all outside collaborators. Issues on; wiki, projects, discussions off. Protect the default branch so only you push.
- [ ] Environment `sandbox`: you as required reviewer, default branch only, no secrets.
- [ ] Environment `publish`: default branch only, secret `RUNS_SSH_KEY`. No repository secrets anywhere in this repo. Never add VPS_SSH_KEY.
- [ ] Repo variables: `MAPS_OPEN=false`, `MAPS_DAILY_ACCEPT=30`, `MAPS_DAILY_RUNS=20`, `RECORD_RUNS=false`.
- [ ] VPS: create user `repomapo-runs` (no sudo, nologin shell); create a 5 GB loop filesystem mounted at `/srv/repomapo-runs`, owned by that user, group `www-data`, mode 2755; check `rrsync -h` lists `-wo` and `-no-del`.
- [ ] Generate a new ed25519 key on your machine. Public half into `~repomapo-runs/.ssh/authorized_keys` as `restrict,command="rrsync -wo -no-del /srv/repomapo-runs" ssh-ed25519 ...`; private half into `RUNS_SSH_KEY`.
- [ ] VPS: install the reviewed nginx `/r/` location (build step 11), then `sudo nginx -t && sudo systemctl reload nginx`. No DNS or certificate change.
- [ ] VPS: install the prune script and its systemd timer, and the `repomapo-runs-remove o/r` script for takedowns.
- [ ] Push the exported `repomapo-runs` tree (workflow, issue form, scripts, `TOOLS.lock`, blocklist).
- [ ] Merge and deploy the repomapo app changes through the existing deploy.yml.
- [ ] First live test: an issue with `MAPS_OPEN=false` is refused. Set `true`. Request a small Java repo you trust, approve, open the link, check headers with `curl -I`. Reject one run and see `declined`. Try a private URL and an oversized repo, both refused without a sandbox job.
- [ ] 3b only: on one trusted repo, check in the run log that the egress rule blocks container traffic, then set `RECORD_RUNS=true`.
- [ ] Ongoing: approve or reject runs; for a takedown, run the remove script and add o/r to `blocklist.txt`; kill switches are `MAPS_OPEN=false`, disabling the workflow, and interaction limits.

## Build steps

Each step is a commit in repomapo after your go-ahead, tested locally, touching nothing outward-facing. New code lives in a top-level `runs/` folder; workflow drafts sit in `runs/github/`, not `.github/`, so they never run here.

1. **Runs next to the index.** `useRuns.ts` fixes `RECORDING = 'data/runtime.json'`; resolve it against the loaded index URL instead, keeping the local default. Done: Vitest for both cases, `npm test` green.
2. **App hardening.** Per-field `isRawIndex`, escaped `data-sym`, hostile-fixture render test over the thread view, function page and board log. Done: the test fails before the change and passes after.
3. **Indexer.** In `scripts/build-index.mjs`, refuse document paths that are absolute, contain `..` or resolve outside the repo; add `--report <file>` writing `{status, reason, detail, durationS, stats, toolVersions}` with the reason codes above. Done: symlink fixture test and `detect()` tests on small fixture trees, no Gradle run.
4. **Validator.** `runs/validate.mjs` as specified. Done: tests with hostile fixtures (HTML in every field, `../`, NaN and out-of-range positions, `__proto__`, 50 MB lines, deep nesting), a round-trip of `sample.json`, and a check that validated runtime output gives the same runs through the app's `parseOtlp`.
5. **Intake and result.** `runs/intake.mjs`: pure functions from issue body, repo JSON, user JSON and counts to a decision or reason code. `runs/result.mjs`: writes `result.json` (`schema: "repomapo.result/1"`: source repo, sha, commit date, license, issue, build time, tool versions, stage statuses and reason codes, file sizes and sha256) and `latest.json`, from intake outputs only; `latest.json` moves only to a newer commit date. Done: fixture tests, including "nothing from the artifact reaches either file".
6. **Visitor screens.** Paste box, `?repo=` resolution, request card, waiting poll, banner and title, failure messages per code, copy link pins the sha, robots meta. Done: Vitest for URL normalising and the poll reducer; seen in `npm run dev`.
7. **Offline end to end.** `runs/simulate.mjs` runs intake on a fixture, validate and result on a fixture artifact, and "publishes" into `public/r/gh/...`. Gitignore `public/r/`; extend deploy.yml's guard so a `dist/r` fails the build. Done: the banner and map show from an `r/` path in `npm run dev`.
8. **Sandbox image.** `runs/Dockerfile` (pinned temurin 21 digest, Node, scip-java sha256-checked) and `runs/index-in-container.sh`. Done: with your go-ahead, run once on your machine against `sample/`.
9. **Workflow drafts.** `runs/github/workflows/map.yml` (four jobs, per-job permissions, environments, timeouts, sha-pinned actions) and `runs/github/ISSUE_TEMPLATE/map.yml` plus `config.yml` (no blank issues). A Node test fails on: `${{ github.event.issue` inside `run:`, `actions/cache`, any `cache:` key, `secrets.` outside `publish`, any job without `permissions:`. Done: test green; actionlint and zizmor clean if you approve installing them.
10. **Export.** `runs/export.mjs <dir>` assembles the repomapo-runs tree with `TOOLS.lock`; `--check <dir>` reports drift. Done: test on a temp folder.
11. **Deploy files and docs.** The `/r/` location in `deploy/nginx/repomapo.conf`, `deploy/runs/` prune, timer and remove scripts, a "Maps on request" section in DEPLOY.md, README and runtime/README updates. Done: reviewed by you; `nginx -t` run by you on the VPS.
12. **3b, recorder CI mode.** `record.mjs --ci`: no prompts, refuses `--traffic`, `--for`, `--keep`; `--report`; per-service `cpus: 1.5`, `mem_limit: 3g`, `pids_limit: 512`, at most 12 services; build and pull first, then a fixed egress-off step (`DOCKER-USER` drop for container traffic leaving the compose networks), then start. Ports stay on 127.0.0.1 so the smoke traffic comes from the runner. Done: pure compose tests in `tests/record.test.mjs`, no docker.
13. **3b, workflow.** A record step in `sandbox`, only when `RECORD_RUNS=true`. Done: grep test still green; live check is your checklist item.

## Deferred, and why

- Auto-approval (allowlist, starred repos, requesters with history): approval is the main abuse bound until there is data.
- Visitor traffic scripts, signed-in traffic, timed windows: they run visitor-chosen behaviour; smoke test only.
- Repos without a compose file, Node and Python agents: each needs its own detection and image.
- Branches, tags, other hosts, re-mapping on push, history across shas: default branch head only keeps it bounded.
- Live build status on the site: needs a backend or a token-holding job writing on every issue.
- A separate origin for results: needs DNS and CSP changes; the data is inert JSON behind a sandbox CSP for now.
- Closing build-phase egress with an allowlist proxy: real work, and builds need many registries.
- `summary.json` for phase 4: deriving it runs the app's analysis on hostile data in a trusted job; do it in the sandbox and validate it, or in justgitit, when phase 4 starts. `result.json` already carries what phase 4 needs to find a map.
- A gallery or search of mapped repos; a self-hosted runner (never on the VPS); private repos (never).

## Open questions for the owner

1. Keep the owner approval on every run indefinitely, or plan for auto-approval after a month of data?
2. License policy and takedown contact (above).
3. Is 3b worth it, given smoke runs are thin and the compose stack is the largest abuse surface?
4. Are the numbers right: 14-day accounts, 20 runs a day, 150 MB repos, 30/90-day retention, a 5 GB filesystem?
5. Should the request card warn that the request issue is public and tied to the visitor's GitHub account, or is the form enough?
6. Unverified GitHub behaviour to confirm during the first live test: issue-form prefill from the query string, required reviewers on public repos being free, environment secrets withheld from other jobs, the pending-run rule in concurrency groups, current runner size, and the egress rule on hosted runners.
