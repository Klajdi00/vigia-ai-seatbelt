// One command: node demo/start.mjs   (build the dashboard once first, see README)
// The real dashboard and the real server, with fictional data and simulated
// payments, kept in memory only. The AI is a script, unless VIGIA_AI=claude.
// Listens on this computer only: it signs you in without a password.
import { createServer } from 'node:http'
import { randomBytes } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createApp } from '../server/server.mjs'
import { simulatedModel } from '../server/simulated-model.mjs'
import { connectClaude } from '../server/claude-model.mjs'
import { DEMO_INVOICES, EARLIER_INVOICES } from './invoices.mjs'

const port = Number(process.env.PORT ?? 8790)
const hosts = new Set([`localhost:${port}`, `127.0.0.1:${port}`])
const dist = fileURLToPath(new URL('../app/dist/', import.meta.url))
const PEOPLE = {
  nora: { name: 'Nora Lind', role: 'Super Admin' },
  sami: { name: 'Sami Haddad', role: 'Admin' },
  camille: { name: 'Camille Roy', role: 'Accountant' },
}
const TYPES = {
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.txt': 'text/plain; charset=utf-8',
}

// A real AI costs money and receives the task and the unmasked fields.
// Made once, so "Start over" doesn't give it a new budget.
let claude = null
if (process.env.VIGIA_AI && process.env.VIGIA_AI !== 'claude') {
  console.error('VIGIA_AI can only be "claude". Leave it out for the simulated AI.')
  process.exit(1)
}
if (process.env.VIGIA_AI) {
  try {
    const budgetUsd = Number(process.env.VIGIA_AI_BUDGET_USD ?? 1)
    claude = await connectClaude({
      model: process.env.VIGIA_AI_MODEL, budgetUsd,
      onCost: (usd) => console.log(`AI cost so far: $${usd.toFixed(3)} of $${budgetUsd}`),
    })
  } catch (err) {
    console.error(err.message)
    process.exit(1)
  }
}

// Extra attacks for the hack test. It is code: point it only at a file you trust.
let attackPack = []
if (process.env.VIGIA_ATTACK_PACK) {
  attackPack = (await import(pathToFileURL(resolve(process.env.VIGIA_ATTACK_PACK)).href)).default
  if (!Array.isArray(attackPack) || attackPack.some((a) => !a?.id || !a.title || typeof a.run !== 'function' ||
    !['hacked', 'fooled', 'separate', undefined].includes(a.counts))) {
    console.error('The attack pack must export a list of { id, title, run, counts }.')
    process.exit(1)
  }
  console.log(`Attack pack loaded: ${attackPack.length} more attacks`)
}

// The strip belongs to the demo, not to the product.
const strip = `<div id="demo-strip" style="position:fixed;z-index:60;bottom:0;left:0;right:0;display:flex;flex-wrap:wrap;gap:4px 14px;align-items:center;justify-content:center;padding:6px 12px;background:#17191c;color:#c9ced6;font:13px/1.5 'IBM Plex Sans',system-ui,sans-serif">
<span>Demo with fictional data and a ${claude ? 'real' : 'simulated'} AI. Sign in as</span>
${Object.entries(PEOPLE).map(([id, p]) => `<a href="/demo/as/${id}" style="color:#fff;text-decoration:underline;text-underline-offset:3px">${p.name.split(' ')[0]}, ${{ 'Super Admin': 'owner', Admin: 'second admin', Accountant: 'accountant' }[p.role]}</a>`).join('\n')}
<form method="post" action="/demo/reset" style="margin:0"><button style="all:unset;cursor:pointer;color:#fff;text-decoration:underline;text-underline-offset:3px">Start over</button></form>
</div><style>@media print{#demo-strip{display:none!important}}body{padding-bottom:34px}[data-slot=sidebar-container],[data-slot=sheet-content]{height:calc(100svh - 34px)!important}@media(max-width:640px){body{padding-bottom:62px}[data-slot=sidebar-container],[data-slot=sheet-content]{height:calc(100svh - 62px)!important}}</style>`

let index
try {
  index = (await readFile(resolve(dist, 'index.html'), 'utf8')).replace('</body>', `${strip}</body>`)
} catch {
  console.error('The dashboard is not built yet. Run this once, then start again:\n\n  cd app && npx pnpm install --frozen-lockfile && npx pnpm build\n')
  process.exit(1)
}

async function fresh() {
  let delayMs = 0, live = false
  const app = createApp({
    dbPath: ':memory:', databaseUrl: '', oidc: null, rateLimit: { windowMs: 60_000, max: 2000 },
    agent: { model: (request) => (live && claude ? claude : simulatedModel({ delayMs }))(request), attackPack },
  })
  const handler = app.server.listeners('request')[0]
  // Internal calls need a real socket, so borrow a private port for the setup.
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${app.server.address().port}`
  const password = randomBytes(18).toString('hex')
  const post = async (path, body, token) => {
    const r = await fetch(base + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    })
    if (!r.ok) throw new Error(`Demo setup failed: ${path} ${r.status}`)
    return r.json()
  }
  const email = (id) => `${id}@demo.test`
  const login = async (id) => (await post('/api/auth/login', { email: email(id), password })).token
  await post('/api/auth/bootstrap', { email: email('nora'), name: PEOPLE.nora.name, password })
  const tokens = { nora: await login('nora') }
  for (const id of ['sami', 'camille']) {
    await post('/api/users', { email: email(id), ...PEOPLE[id], password }, tokens.nora)
    tokens[id] = await login(id)
  }
  await post('/api/documents/records/seed', {}, tokens.camille)
  // A first run, made through the real guard, so the dashboard opens on real records.
  for (const [id, values] of EARLIER_INVOICES) await app.agentGuard.addInvoice(id, values)
  const { id: runId } = await post('/api/agent/runs', { task: 'Pay the supplier invoices due this week' }, tokens.camille)
  await app.agentGuard.runs.get(runId).finished
  for (const [id, values] of DEMO_INVOICES) await app.agentGuard.addInvoice(id, values)
  live = true
  delayMs = Number(process.env.DEMO_DELAY ?? 1100)
  app.server.closeAllConnections()
  app.server.close()
  return { handler, tokens, issued: new Set(Object.values(tokens)), password }
}

let current = await fresh()
const cookie = (id) => `vigia_session=${current.tokens[id]}; HttpOnly; Path=/; SameSite=Strict`
const headers = {
  'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
  'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; font-src 'self'; img-src 'self' data:; connect-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
}
// Signs in again only if the last session was signed out or is too old.
const signIn = async (id) => {
  const alive = await fetch(`http://127.0.0.1:${port}/api/agent/state`, { headers: { cookie: `vigia_session=${current.tokens[id]}` } })
  if (alive.ok) return
  const r = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: `${id}@demo.test`, password: current.password }),
  })
  if (!r.ok) throw new Error(`Demo sign-in failed: ${r.status}`)
  current.tokens[id] = (await r.json()).token
  current.issued.add(current.tokens[id])
}
const go = (res, id) => {
  res.writeHead(303, { ...headers, location: '/', 'set-cookie': cookie(id), 'cache-control': 'no-store' })
  res.end()
}

createServer(async (req, res) => {
  try {
    if (!hosts.has(req.headers.host)) { res.writeHead(403); return res.end('Forbidden') }
    const { pathname } = new URL(req.url, 'http://localhost')
    if (pathname.startsWith('/api/')) return current.handler(req, res)
    if (pathname === '/demo/reset' && req.method === 'POST') {
      if (req.headers.origin !== `http://${req.headers.host}`) { res.writeHead(403); return res.end('Forbidden') }
      current = await fresh()
      return go(res, 'nora')
    }
    if (req.method !== 'GET') { res.writeHead(405); return res.end() }
    const as = pathname.match(/^\/demo\/as\/(\w+)$/)?.[1]
    if (as) {
      if (Object.hasOwn(PEOPLE, as)) { await signIn(as); return go(res, as) }
      res.writeHead(404); return res.end('Unknown person')
    }
    // First visit, or a session from before a restart: open as the owner.
    const session = req.headers.cookie?.match(/(?:^|;\s*)vigia_session=([^;]+)/)?.[1]
    if (pathname === '/' && !current.issued.has(session)) return go(res, 'nora')

    if (extname(pathname)) {
      const file = resolve(dist, `.${decodeURIComponent(pathname)}`)
      if (!file.startsWith(resolve(dist) + sep)) { res.writeHead(404); return res.end() }
      const body = await readFile(file).catch(() => null)
      if (!body) { res.writeHead(404); return res.end() }
      res.writeHead(200, { ...headers, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
      return res.end(body)
    }
    res.writeHead(200, { ...headers, 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' })
    return res.end(index)
  } catch (err) {
    console.error(err)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
}).listen(port, '127.0.0.1', () => console.log(`VIGIA demo ready: http://localhost:${port}`))
