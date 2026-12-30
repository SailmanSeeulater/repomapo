// A short, fixed walk through Mordi's API, so every run makes the same traces: a new test user
// signs up, makes a goal, logs it, adds a to-do, a note and an event, posts in the goal's
// thread, changes the password, exports the account, and signs out.
//
//   node runtime/mordi/traffic.mjs [http://localhost:8080]
//
// Each call prints its status. A failed call is reported and the walk goes on.

const API = process.argv[2] ?? 'http://localhost:8080'
const email = `trace-${Date.now()}@example.test`
const password = 'trace-password-1'
let token = null
let cookie = null

async function call(method, path, body) {
  const headers = { 'content-type': 'application/json' }
  if (token) headers.authorization = `Bearer ${token}`
  if (cookie) headers.cookie = cookie
  const res = await fetch(API + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    /* not JSON */
  }
  console.log(`${res.status}  ${method} ${path}`)
  return json
}

const today = new Date().toISOString().slice(0, 10)
const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10)

const signedUp = await call('POST', '/api/auth/register', { email, password, name: 'Trace' })
token = signedUp?.token
if (!token) {
  console.error('sign-up gave no token, so the rest would all be 401s')
  process.exit(1)
}

await call('GET', '/api/account/preferences')
await call('POST', '/api/categories', { name: 'Outdoors', icon: 'leaf' })
await call('GET', '/api/categories')
const goal = await call('POST', '/api/goals', { title: 'Walk', description: 'Every morning', frequency: 'daily', category: 'fitness', icon: 'run', targetPerWeek: 5 })
await call('GET', '/api/goals')
if (goal?.id) {
  await call('POST', '/api/behaviors', { goalId: goal.id, completed: true, note: 'Around the park', mood: 'good', logDate: today })
  await call('GET', `/api/goals/${goal.id}/together`)
  // A second person joins through an invite, so the goal is shared and a message sets off the
  // notifier, which runs on another thread (@Async): the test of whether a trace survives that.
  const invite = await call('POST', `/api/goals/${goal.id}/invites`)
  if (invite?.code) {
    const owner = token
    const friend = await call('POST', '/api/auth/register', { email: 'friend-' + email, password, name: 'Friend' })
    token = friend?.token
    await call('POST', '/api/invites/preview', { code: invite.code })
    await call('POST', '/api/invites/accept', { code: invite.code })
    await call('POST', `/api/goals/${goal.id}/messages`, { body: 'Count me in' })
    token = owner
    await call('POST', `/api/goals/${goal.id}/messages`, { body: 'Morning walk done' })
    await call('GET', `/api/goals/${goal.id}/messages`)
  }
}
await call('GET', '/api/behaviors/today')
await call('GET', `/api/behaviors/range?start=${weekAgo}&end=${today}`)

const todo = await call('POST', '/api/todos', { text: 'Buy shoes', done: false })
if (todo?.id) await call('PUT', `/api/todos/${todo.id}`, { text: 'Buy shoes', done: true, completedOn: today })
await call('GET', '/api/todos')
await call('GET', `/api/todos/done?start=${weekAgo}&end=${today}`)

const note = await call('POST', '/api/notes', { title: 'Route', body: 'Park, river, back', pinned: false })
if (note?.id) await call('PUT', `/api/notes/${note.id}`, { title: 'Route', body: 'Park, river, bridge, back', pinned: true })
await call('GET', '/api/notes')

await call('POST', '/api/events', { title: 'Run club', startsAt: `${today}T18:00:00`, endsAt: `${today}T19:00:00`, allDay: false })
await call('GET', `/api/events?start=${weekAgo}&end=${today}`)

await call('PUT', '/api/account/password', { currentPassword: password, newPassword: password + '-new' })
await call('GET', '/api/account/export')
await call('POST', '/api/auth/refresh')
await call('POST', '/api/auth/logout')
token = null
await call('POST', '/api/auth/login', { email, password: password + '-new' })
await call('POST', '/api/auth/forgot', { email })
