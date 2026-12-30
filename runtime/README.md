# Runtime tracing

repomapo's board shows how code *could* run, read from the source. This folder is the start of
showing how it *does* run: a real request, traced through the code, matched back to the same
functions on the board.

Phase 0 ran Mordi as it is, with the OpenTelemetry Java agent attached, and looks at what comes
through. Nothing in Mordi changes: `mordi/compose.trace.yml` is laid over Mordi's own
`docker-compose.yml`.

## Running it

Needs Docker, Node, and Mordi checked out next to this repo (`../mordi`, or set `MORDI`).

1. The agent, from Maven Central (the `.sha256` beside it is the checksum to compare):

   ```bash
   mkdir -p .cache/otel
   curl -fsSo .cache/otel/opentelemetry-javaagent.jar https://repo1.maven.org/maven2/io/opentelemetry/javaagent/opentelemetry-javaagent/2.34.0/opentelemetry-javaagent-2.34.0.jar
   ```

2. Optional: the list of methods to trace, from a repomapo index of Mordi. Without it you get
   free tracing only (requests, controllers, repositories, SQL, Redis).

   ```bash
   node runtime/methods.mjs public/data/threads.json > .cache/otel/methods.txt
   ```

3. Start it, make some traffic, read the traces:

   ```bash
   runtime/mordi/trace.sh up
   node runtime/mordi/traffic.mjs
   node runtime/summarize.mjs mordi-backend --minutes 5
   node runtime/save.mjs mordi-backend --minutes 5
   ```

   Jaeger's own UI is at http://localhost:16686. `runtime/mordi/trace.sh down -v` stops it all
   and drops the test data.

`trace.sh` runs as its own compose project (`mordi-trace`) with throwaway secrets in
`.cache/otel/mordi.env`, so it never touches another copy of Mordi or its data. Mail, push,
calendar feeds and the admin page stay off because their keys are not set.

## Files

| File | What it does |
| --- | --- |
| `mordi/compose.trace.yml` | Adds the agent and Jaeger to Mordi's compose setup |
| `mordi/trace.sh` | Builds and starts it; any other arguments go to `docker compose` |
| `mordi/traffic.mjs` | A fixed walk through the API: sign-up, a goal shared with a second user, to-dos, notes, an event, a password change, an export, sign-out and back in, a reset request |
| `methods.mjs` | Turns an index into the agent's `methods.include` list |
| `summarize.mjs` | Prints Jaeger's traces as indented plain-English lines, and a tally by kind |
| `save.mjs` | Saves the runs a Jaeger already holds as a recording the board replays (`public/data/runtime.json`) |
| `record.mjs` | `npm run record`: phase 2, below |
| `lib/compose.mjs` | Turns a repo's resolved compose setup into a traced one |
| `lib/recording.mjs` | Reads runs from Jaeger, writes them as OTLP JSON |
| `lib/routes.mjs` | Start here's routes, read with the app's own TypeScript under Node |

## What phase 0 found

Free, with no list and no change to Mordi:

- Every request, with its route (`PUT /api/account/password`), status and time.
- The controller method (`AccountController.changePassword`), every Spring Data repository call
  (`UserRepository.findByEmail`), the SQL under it, and each Redis command of the rate limiter.
- Work handed to another thread stays in its request's trace: the `@Async` notifier that runs
  after a goal message is committed shows up under that request.
- Scheduled jobs: each run of `CalendarFeedScheduler.refresh` and `ReminderScheduler.tick` is a
  trace of its own, which is what a timer should be.

Not free:

- **The layer in between.** Services, helpers and listeners have no spans, so a trace jumps from
  the controller straight to repositories. The method list from the index fills this in: with it,
  `POST /api/goals/{id}/messages` reads controller → `MessageService.post` → `GoalAccess.joined` →
  repositories, then `TogetherNotifier.onMessagePosted` → `PushService.notify`. That is the same
  shape as the board's flow for the route.
- **Noise.** Startup (Flyway, connection setup) makes hundreds of traces with no request at the
  top; tiny helpers (`AccountEmails.escape`, 0–20 µs) crowd the method spans. A view should keep
  traces that start at a request or a job, and fold helpers under a time threshold.
- **A trap in the method list.** A span on `main` stays open for the whole startup, and jobs
  scheduled during it inherited it: the first reminder tick showed up inside a 4.9-second
  `BackendApplication.main` trace. `methods.mjs` now leaves `main` out.
- **Logs.** Jaeger takes traces only, so logs are off (`OTEL_LOGS_EXPORTER=none`). Phase 1 sends
  them to our own receiver.

Matching traces back to the board:

- 407 of 450 code spans (90%) matched a function in the index by `code.namespace` +
  `code.function`. The rest were Spring Data methods a repository inherits (`save`, `findById`),
  which are not in the repo, and one method renamed since the index was built.
- 18 of 30 routes matched a Start here label exactly. The other 12 come from a stale index: the
  source has moved since it was indexed, so those definitions point one line off and the label
  loses its path. Re-indexing Mordi should bring this to all of them.

## Phase 1: runs on the board

Runs live in the board's **Start here** panel. Each starting point (a route, a timer, a listener)
shows how many times it ran and how long it usually took; the ones never seen running are dimmed, and
*Only what ran* hides them. Runs that went through no starting point are listed last. Open a count
to see each run, and pick one to replay it: the board numbers the functions it went through in the
order they ran. Play (or Space, or ← →) steps through it with a dot along each call. The card
beside it logs every step of the trace, SQL included, indented by depth, with a bar under each line
for when it ran and for how long; click a line to jump to its function.

The card also sets the run against its flow, read from the code:

- functions that ran as the flow says;
- functions that ran under the starting point that the flow does not show, ringed on the board.
  This is where reading the code misses something: work handed to another thread (`@Async`), an
  implementation picked while it ran. On a Mordi message post: `TogetherNotifier.onMessagePosted`
  and `PushService.notify`;
- functions the flow could reach that were not seen in this run, faint and dotted on the board.

Runs come from two places:

- **A recording.** `npm run record` (phase 2), or `node runtime/save.mjs mordi-backend --minutes 30`, saves the runs Jaeger
  holds as OTLP JSON in `public/data/runtime.json`, next to the index. No backend is needed to
  replay it. Like `threads.json`, it carries the indexed repo's SQL and routes, so it is
  gitignored and never deployed.
- **Live**, on the dev server only. Vite sends `/jaeger` to `localhost:16686`. When a Jaeger is
  there, Start here offers *Go live*: it reads new traces every 1.5 s, and each run that comes
  in lights up its path on the board once as it happens.

How a trace is matched (`src/data/runtime.ts`):

- A function span's `code.namespace` + `code.function` becomes the index's SCIP descriptor
  (`com/acme/Foo#bar`, a nested `Foo$Inner` as `Foo#Inner`), so no line numbers are involved and a
  stale index still matches whatever has not been renamed.
- A function that ran for under 10 µs and called nothing else on the board stays in the log but
  off the board, so helpers do not bury the steps.
- SQL, Redis and outgoing calls belong to the function they ran under.
- Traces with no request or job at the top and no function in them (the program starting) are
  left out.

## Phase 2: record any repo with a compose file

```bash
npm run record -- ../some-repo --index public/data/threads.json --traffic my-traffic.mjs
```

It reads the repo's compose setup through `docker compose config`, adds the agent to every JVM
service and Jaeger beside them, builds and starts it, makes traffic, saves the runs to
`public/data/runtime.json` and takes it all down. Phase 0's `trace.sh` and its override file
are this, written by hand for Mordi. The same Mordi walk through `npm run record` gave 36 runs
and 844 spans, 404 of 447 function spans matched, with nothing left running after.

Traffic, the first that applies:

| Option | Traffic |
| --- | --- |
| `--traffic <script>` | Runs it with the program's address as its argument (and as `API`). `runtime/mordi/traffic.mjs` is one. |
| `--for <seconds>` | Waits while you use the program yourself. |
| `--index` alone | A GET to each route of the index, `{params}` as 1: a smoke test. Signed out, most stop at the auth check (Mordi: 18 × 401), so the runs never reach your code. |
| nothing | Waits for Enter while you use it. |

Other options: `--service <name>` (repeatable) when it cannot tell which services are JVMs,
`--file` for a compose file under another name, `--keep` to leave it running, `--dry-run` to
write the compose setup to `.cache/record/<repo>/compose.json` and stop, `--timeout` for a slow
start (300 s), `--force` to write the recording even when it is empty.

It takes the project down however it ends: done, failed (a build that breaks, a program that never
answers, a traffic script that cannot be run), or stopped with Ctrl-C, SIGTERM or
SIGHUP. Only `--keep` leaves it running. When Jaeger holds no runs at the end, it writes nothing
and exits with an error that says where it looked, so a good recording is never replaced by an
empty one; `node runtime/save.mjs` does the same. `--force` on either writes it anyway.

**This builds and runs the repo's code on your machine.** Only point it at code you would run
anyway. What it does to keep that contained:

- Everything is compose project `repomapo-<repo>`. Compose's resolved config names volumes and
  networks after the repo (`mordi_postgres_data`); those names are dropped, so the recording gets
  volumes of its own and `down -v` never touches the repo's data.
- `container_name` and restart policies are dropped. A service it builds gets an image tag of its
  own, so a registry tag the repo pulls (`ghcr.io/...:latest`) is never overwritten.
- Every port of every service is published on 127.0.0.1 only, at a port of its own: its own number
  when nothing here uses it (on any address, nor a running container), another when it is taken
  or already handed to another service. That includes ports the repo lists without a host port,
  which Docker would otherwise publish on every address at a random port, and ranges, which get
  one port.
- The repo's `.env` and your shell's variables are not passed in: a repo of your own may keep real
  keys there. Neither is what its `env_file:` entries set, which compose would otherwise copy
  into the services: only the names in those files are read, never the values, and each such
  variable is taken out unless the compose file itself names it. Variables named like passwords
  and secrets get made-up values instead, kept in `.cache/record/<repo>/secrets.json` so a rerun
  matches. Other keys stay blank, which usually turns their feature off instead of calling out
  with a fake key. Only the compose file itself is scanned for `env_file:`: entries in files it
  pulls in with `include:` or `extends:` are not found, so their variables stay in.
- Folders of the repo that a service mounts are mounted read-only, so the run can read the repo
  but never write into it. A service that writes into a mounted folder of the repo (a database
  keeping its data in `./data`, say) fails to start: that is the safe way round, since the
  alternative is untrusted code changing your checkout. Give it a named volume instead.
- It refuses to run a setup that reaches the machine outside its containers, and says which
  service and which key:
  - `privileged: true`, `cap_add`, `devices`, and `security_opt` that turns a wall off
    (`seccomp:unconfined`, `apparmor:unconfined`, `label:disable`);
  - the host's namespaces: `network_mode`, `pid`, `ipc`, `uts`, `cgroup` or `userns_mode` set to
    `host`, or `container:<name>` for a container outside the project (`service:<name>`, and
    `container:` naming one of the project's own services, are fine);
  - bind mounts, build contexts and `additional_contexts` outside the repo (symlinks are followed
    first, so a link in the repo cannot lead out of it), and `volumes_from` a container outside
    the project;
  - `env_file:`, top-level `secrets:` and `configs:` read from files outside the repo, and an
    `env_file:` path written with a variable, which cannot be checked;
  - builds with `network: host`, `privileged`, `entitlements` or `ssh`;
  - external volumes and networks, volumes with `driver_opts` or a driver other than `local`, and
    networks that are not bridges (`host`, `macvlan`, ...).
- Jaeger joins every network a traced service is on, and nothing else.

What it does not stop: the containers can still reach the internet, and on Docker Desktop the
machine itself through `host.docker.internal`, as any container can. A build runs the repo's
Dockerfile, with the network. Docker is still Docker: anyone who can run it is close to root on
the machine, and this is a fence against mistakes and the obvious ways out, not a sandbox.

Only the Java agent is wired up so far: a repo needs at least one JVM service. Node and Python
have agents that switch on the same way (an environment variable and a package in the image),
but they need the image changed, which is a step further.
