// VIGIA backend — zero-dependency Node 24 API.
// Auth (scrypt + hashed session tokens), role-based field masking enforced
// server-side BEFORE any AI sees data, SIEM event ingestion + detections,
// hash-chained audit log persisted in SQLite (node:sqlite).
import { createServer } from 'node:http'
import { createHash, createHmac, createPublicKey, createCipheriv, createDecipheriv, randomBytes, scryptSync, timingSafeEqual, verify as cryptoVerify } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import {
  DOCUMENTS,
  FIELD_ROLES,
  DEFAULT_FIELD_RULES,
  evaluateDocument,
  maskValue,
} from '../app/src/lib/fields.ts'
import {
  DEFAULT_DETECTION_RULES,
  evaluateDetections,
  normalizeEvent,
} from '../app/src/lib/siem.ts'
import {
  answerQuestion,
  maskRecordsForRole,
  seedInvoiceRecords,
} from './assistant.mjs'
import { createAgentGuard } from './agent.mjs'

const GENESIS = '0'.repeat(64)
const ADMIN_ROLES = new Set(['Super Admin', 'Admin'])
// Roles allowed to deposit documents (and load the demo invoices).
const DEPOSIT_ROLES = new Set([...ADMIN_ROLES, 'Accountant'])
const sha256 = (s) => createHash('sha256').update(s).digest('hex')

// Pre-English databases stored French role, document, field and action names.
// They are translated once at startup so existing installs keep working.
const LEGACY_LABELS = {
  'Grand administrateur': 'Super Admin',
  Administrateur: 'Admin',
  Paie: 'Payroll',
  RH: 'HR',
  Comptable: 'Accountant',
  Commercial: 'Sales',
  'Service client': 'Customer Service',
  'Développeur': 'Developer',
  'Fiches de paie': 'Payslips',
  'Fiches de paie (détail)': 'Payslips (detail)',
  'Fiches de paie (total)': 'Payslips (summary)',
  'Factures clients': 'Client Invoices',
  'Marges commerciales': 'Sales Margins',
  'Dossiers employés': 'Employee Records',
  'Clients CRM': 'CRM Clients',
  Contrats: 'Contracts',
  'Dossier santé / RH': 'Health / HR Records',
  'Tickets support': 'Support Tickets',
  'Code / secrets': 'Code / Secrets',
  'Finance / trésorerie': 'Finance / Treasury',
  Emails: 'Emails',
  Voir: 'View',
  Exporter: 'Export',
  Envoyer: 'Send',
  Modifier: 'Edit',
  Nom: 'Name',
  'Numéro': 'Number',
  Poste: 'Job Title',
  'Salaire brut': 'Gross Salary',
  'Salaire net': 'Net Salary',
  Adresse: 'Address',
  'Émis le': 'Issue Date',
  'Échéance': 'Due Date',
  Statut: 'Status',
  Montant: 'Amount',
  Marge: 'Margin',
  'IBAN client': 'Client IBAN',
  Téléphone: 'Phone',
  Entreprise: 'Company',
  'Email personnel': 'Personal Email',
  'Chiffre d’affaires': 'Annual Revenue',
  "Chiffre d'affaires": 'Annual Revenue',
  'Notes internes': 'Internal Notes',
  Partie: 'Party',
  Objet: 'Subject',
  'Clause pénale': 'Penalty Clause',
  'Arrêt maladie': 'Sick Leave',
  'Motif médical': 'Medical Reason',
  Aménagement: 'Workplace Accommodation',
  Sujet: 'Subject',
  'Mot de passe partagé': 'Shared Password',
  'Note interne': 'Internal Note',
  Dépôt: 'Repository',
  Fichier: 'File',
  'Clé API': 'API Key',
  'Mot de passe base': 'Database Password',
  'Token déploiement': 'Deployment Token',
  Compte: 'Account',
  Solde: 'Balance',
  'Virements en attente': 'Pending Transfers',
  Prévision: 'Forecast',
  Expéditeur: 'Sender',
  Corps: 'Body',
  'Pièce jointe': 'Attachment',
  'Dossier personnel': 'Personal File',
}
const legacyLabel = (v) => (Object.hasOwn(LEGACY_LABELS, v) ? LEGACY_LABELS[v] : v)
const clip = (v, max) => String(v ?? '').slice(0, max)
const MAX_EMAIL = 254

export function hashPassword(password, salt = randomBytes(16).toString('hex')) {
  return { salt, hash: scryptSync(password, salt, 64).toString('hex') }
}
function verifyPassword(password, salt, expected) {
  const got = Buffer.from(scryptSync(password, salt, 64).toString('hex'))
  const want = Buffer.from(expected)
  return got.length === want.length && timingSafeEqual(got, want)
}
// Checked when the email is unknown, so the answer takes as long either way.
const NOBODY = hashPassword(randomBytes(16).toString('hex'))


// --- TOTP MFA (RFC 6238, SHA-1, 30s, 6 digits) ---------------------------
const B32='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
export function base32Encode(buf){let bits=0,val=0,out='';for(const b of buf){val=(val<<8)|b;bits+=8;while(bits>=5){out+=B32[(val>>>(bits-5))&31];bits-=5}}if(bits>0)out+=B32[(val<<(5-bits))&31];return out}
export function base32Decode(str){let bits=0,val=0;const out=[];for(const c of str.toUpperCase().replace(/[^A-Z2-7]/g,'')){val=(val<<5)|B32.indexOf(c);bits+=5;if(bits>=8){out.push((val>>>(bits-8))&255);bits-=8}}return Buffer.from(out)}
export function totpCode(secretB32, timeMs=Date.now()){
  const counter=Math.floor(timeMs/30000);const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(counter))
  const h=createHmac('sha1',base32Decode(secretB32)).update(msg).digest()
  const o=h[h.length-1]&15;const code=((h[o]&127)<<24)|((h[o+1]&255)<<16)|((h[o+2]&255)<<8)|(h[o+3]&255)
  return String(code%1000000).padStart(6,'0')
}
export function verifyTotp(secretB32, code, timeMs=Date.now()){
  if(!/^\d{6}$/.test(String(code??'')))return false
  return [-30000,0,30000].some(d=>{const a=Buffer.from(totpCode(secretB32,timeMs+d)),b=Buffer.from(String(code));return a.length===b.length&&timingSafeEqual(a,b)})
}
// MFA secret at rest: AES-256-GCM when VIGIA_SECRET_KEY (64 hex) set, else plain (dev only, warned in README).
function encSecret(plain,keyHex){if(!keyHex)return plain;const iv=randomBytes(12);const c=createCipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),iv);const ct=Buffer.concat([c.update(plain,'utf8'),c.final()]);return 'enc:'+Buffer.concat([iv,c.getAuthTag(),ct]).toString('base64')}
function decSecret(stored,keyHex){if(!stored?.startsWith('enc:'))return stored;const raw=Buffer.from(stored.slice(4),'base64');const d=createDecipheriv('aes-256-gcm',Buffer.from(keyHex,'hex'),raw.subarray(0,12));d.setAuthTag(raw.subarray(12,28));return Buffer.concat([d.update(raw.subarray(28)),d.final()]).toString('utf8')}
// --- OIDC id_token verification (RS256 via JWKS) --------------------------
const b64url=(s)=>Buffer.from(s.replace(/-/g,'+').replace(/_/g,'/'),'base64')
export async function verifyIdToken(token,{issuer,audience,nonce,jwks}){
  const [h,p,sig]=String(token).split('.');if(!h||!p||!sig)throw new Error('bad_jwt')
  const header=JSON.parse(b64url(h));const claims=JSON.parse(b64url(p))
  if(header.alg!=='RS256')throw new Error('alg_not_rs256')
  const jwk=(jwks.keys??[]).find(k=>k.kid===header.kid);if(!jwk)throw new Error('kid_not_found')
  const key=createPublicKey({key:jwk,format:'jwk'})
  if(!cryptoVerify('RSA-SHA256',Buffer.from(`${h}.${p}`),key,b64url(sig)))throw new Error('bad_signature')
  if(claims.iss!==issuer)throw new Error('bad_iss')
  const aud=Array.isArray(claims.aud)?claims.aud:[claims.aud]
  if(!aud.includes(audience))throw new Error('bad_aud')
  if(!(claims.exp*1000>Date.now()))throw new Error('expired')
  if(nonce&&claims.nonce!==nonce)throw new Error('bad_nonce')
  return claims
}
export const pgPlaceholders=(sql)=>{let i=0;return sql.replace(/\?/g,()=>'$'+(++i))}

export function createApp({
  dbPath = process.env.VIGIA_DB ?? 'data/vigia.sqlite',
  sessionTtlMs = 8 * 3600_000,
  rateLimit = { windowMs: 60_000, max: 300 },
  secureCookies = process.env.VIGIA_SECURE_COOKIES === '1',
  databaseUrl = process.env.DATABASE_URL,
  secretKey = process.env.VIGIA_SECRET_KEY,
  // Optional comma-separated list of browser origins allowed to call the API
  // with credentials (only needed when the dashboard is served from another
  // origin; the Vite dev server proxies /api so same-origin works out of the box).
  appOrigins = (process.env.VIGIA_APP_ORIGIN ?? '').split(',').map((o) => o.trim()).filter(Boolean),
  // Set only behind a reverse proxy that writes X-Forwarded-For itself.
  // Otherwise anyone could send the header and escape the limits.
  trustProxy = process.env.VIGIA_TRUST_PROXY === '1',
  loginMaxAttempts = 10,
  loginWindowMs = 15 * 60_000,
  oidc = process.env.OIDC_ISSUER ? {
    issuer: process.env.OIDC_ISSUER, clientId: process.env.OIDC_CLIENT_ID,
    clientSecret: process.env.OIDC_CLIENT_SECRET,
    redirectUri: process.env.OIDC_REDIRECT_URI,
    defaultRole: process.env.OIDC_DEFAULT_ROLE ?? 'Customer Service',
    allowedDomain: process.env.OIDC_ALLOWED_DOMAIN,
    appUrl: process.env.VIGIA_APP_URL ?? '/',
  } : null,
  fetchImpl = fetch,
  // AI agent guard, off unless configured: { model, limits?, payer?, now? }
  agent = null,
} = {}) {
  // Store: SQLite by default (zero-dep). Postgres when DATABASE_URL set
  // (requires optional `pg` package: npm i pg). Same SQL, ? -> $n for PG.
  let store
  if (databaseUrl) {
    store = { dialect: 'pg', pool: null,
      async init() {
        let pg
        try { pg = await import('pg') } catch { throw new Error('DATABASE_URL set but pg package missing: run npm install pg in server/') }
        this.pool = new pg.default.Pool({ connectionString: databaseUrl })
        // Without a listener, a database restart would stop the API.
        this.pool.on('error', (err) => console.error('Postgres connection lost:', err.message))
      },
      async all(sql, params = []) { return (await this.pool.query(pgPlaceholders(sql), params)).rows },
      async run(sql, params = []) { await this.pool.query(pgPlaceholders(sql), params) },
    }
  } else {
    if (dbPath !== ':memory:') mkdirSync(dirname(dbPath), { recursive: true })
    const sqlite = new DatabaseSync(dbPath)
    store = { dialect: 'sqlite', raw: sqlite,
      async init() {},
      async all(sql, params = []) { return sqlite.prepare(sql).all(...params) },
      async run(sql, params = []) { sqlite.prepare(sql).run(...params) },
    }
  }
  const qa = (sql, params) => store.all(sql, params)
  const qr = (sql, params) => store.run(sql, params)
  const q1 = async (sql, params) => (await store.all(sql, params))[0]
  async function migrateLegacyLabels() {
    for (const u of await qa('SELECT id, role FROM users')) {
      const role = legacyLabel(u.role)
      if (role !== u.role) await qr('UPDATE users SET role=? WHERE id=?', [role, u.id])
    }
    for (const r of await qa('SELECT id, role, document, field, action FROM field_rules')) {
      const next = [legacyLabel(r.role), legacyLabel(r.document), legacyLabel(r.field), legacyLabel(r.action)]
      if (next[0] !== r.role || next[1] !== r.document || next[2] !== r.field || next[3] !== r.action)
        await qr('UPDATE field_rules SET role=?, document=?, field=?, action=? WHERE id=?', [...next, r.id])
    }
    for (const d of await qa('SELECT id, type, data FROM documents')) {
      const type = legacyLabel(d.type)
      let data = d.data
      try {
        const values = JSON.parse(d.data)
        const mapped = {}
        for (const [k, v] of Object.entries(values)) mapped[legacyLabel(k)] = v
        data = JSON.stringify(mapped)
      } catch {}
      if (type !== d.type || data !== d.data)
        await qr('UPDATE documents SET type=?, data=? WHERE id=?', [type, data, d.id])
    }
    for (const e of await qa('SELECT id, actor_role, action, data FROM events')) {
      const next = [legacyLabel(e.actor_role), legacyLabel(e.action), legacyLabel(e.data)]
      if (next[0] !== e.actor_role || next[1] !== e.action || next[2] !== e.data)
        await qr('UPDATE events SET actor_role=?, action=?, data=? WHERE id=?', [...next, e.id])
    }
  }
  const ready = (async () => {
    await store.init()
    const idCol = store.dialect === 'pg' ? 'SERIAL PRIMARY KEY' : 'INTEGER PRIMARY KEY'
    const big = store.dialect === 'pg' ? 'BIGINT' : 'INTEGER'
    for (const ddl of [
      `CREATE TABLE IF NOT EXISTS users(id ${idCol}, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, salt TEXT NOT NULL, pass_hash TEXT NOT NULL, created_at TEXT NOT NULL, mfa_secret TEXT, mfa_enabled INTEGER DEFAULT 0, oidc_sub TEXT)`,
      `CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at ${big} NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS field_rules(id TEXT PRIMARY KEY, role TEXT NOT NULL, document TEXT NOT NULL, field TEXT NOT NULL, action TEXT NOT NULL, effect TEXT NOT NULL, enabled INTEGER NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS events(id TEXT PRIMARY KEY, timestamp TEXT NOT NULL, source TEXT, agent_id TEXT, actor_role TEXT, type TEXT, action TEXT, data TEXT, decision TEXT, detail TEXT)`,
      `CREATE TABLE IF NOT EXISTS audit(seq INTEGER PRIMARY KEY, timestamp TEXT NOT NULL, actor TEXT NOT NULL, request TEXT NOT NULL, decision TEXT NOT NULL, detail TEXT NOT NULL, prev_hash TEXT NOT NULL, hash TEXT NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS alert_status(id TEXT PRIMARY KEY, status TEXT NOT NULL, updated_by TEXT, updated_at TEXT)`,
      `CREATE TABLE IF NOT EXISTS oidc_states(state TEXT PRIMARY KEY, nonce TEXT NOT NULL, expires_at ${big} NOT NULL)`,
      `CREATE TABLE IF NOT EXISTS documents(id TEXT PRIMARY KEY, type TEXT NOT NULL, label TEXT NOT NULL, data TEXT NOT NULL, created_by TEXT, created_at TEXT NOT NULL)`,
    ]) await qr(ddl)
    for (const col of ['mfa_secret TEXT','mfa_enabled INTEGER DEFAULT 0','oidc_sub TEXT'])
      try { await qr(`ALTER TABLE users ADD COLUMN ${col}`) } catch {}
    const ruleCount = Number((await q1('SELECT COUNT(*) c FROM field_rules')).c)
    if (ruleCount === 0)
      for (const r of DEFAULT_FIELD_RULES)
        await qr('INSERT INTO field_rules VALUES (?,?,?,?,?,?,?)',
          [r.id, r.role, r.document, r.field, r.action, r.effect, r.enabled ? 1 : 0])
    await migrateLegacyLabels()
  })()

  const getRules = async () =>
    (await qa('SELECT * FROM field_rules')).map((r) => ({
      ...r,
      enabled: !!r.enabled,
    }))

  // Audit appends are serialised: the previous hash must be read and the new
  // entry inserted without another append slipping in between (otherwise two
  // concurrent requests would pick the same seq / prev_hash).
  let auditQueue = Promise.resolve()
  let setupQueue = Promise.resolve()
  function audit(actor, request, decision, detail) {
    const run = async () => {
      const prev = await q1('SELECT * FROM audit ORDER BY seq DESC LIMIT 1')
      const entry = {
        seq: prev ? prev.seq + 1 : 1,
        timestamp: new Date().toISOString(),
        actor: clip(actor, MAX_EMAIL + 20),
        request: clip(request, 200),
        decision: clip(decision, 20),
        detail: clip(detail, 2000),
        prev_hash: prev ? prev.hash : GENESIS,
      }
      entry.hash = sha256(
        JSON.stringify([
          entry.seq, entry.timestamp, entry.actor, entry.request,
          entry.decision, entry.detail, entry.prev_hash,
        ])
      )
      await qr('INSERT INTO audit VALUES (?,?,?,?,?,?,?,?)', [entry.seq, entry.timestamp, entry.actor, entry.request,
        entry.decision, entry.detail, entry.prev_hash, entry.hash])
      return entry
    }
    const next = auditQueue.then(run, run)
    auditQueue = next.catch(() => {})
    return next
  }

  const agentGuard = agent ? createAgentGuard({ ...agent, qa, qr, q1, audit, recordEvent, storeReady: ready }) : null

  async function verifyChain() {
    const rows = await qa('SELECT * FROM audit ORDER BY seq')
    let prev = GENESIS
    for (const [i, r] of rows.entries()) {
      if (r.seq !== i + 1 || r.prev_hash !== prev)
        return { valid: false, checked: i, brokenAtSeq: r.seq }
      const h = sha256(JSON.stringify([
        r.seq, r.timestamp, r.actor, r.request, r.decision, r.detail, r.prev_hash,
      ]))
      if (h !== r.hash) return { valid: false, checked: i, brokenAtSeq: r.seq }
      prev = r.hash
    }
    return { valid: true, checked: rows.length }
  }

  // The server chooses every id, so an event can never replace another one.
  // The prefix says who reported it: 'evt' this server, 'gw' an admin's
  // gateway, 'ext' any other signed-in user.
  async function recordEvent(input, origin = 'evt') {
    const e = normalizeEvent({
      id: `${origin}-${randomBytes(9).toString('hex')}`,
      timestamp: input.timestamp ?? new Date().toISOString(),
      source: clip(input.source ?? 'agent-gateway', 60),
      agentId: clip(input.agentId ?? 'agent-demo', 100),
      actorRole: clip(input.actorRole, 60),
      type: clip(input.type ?? 'policy_decision', 40),
      action: clip(input.action, 60),
      data: clip(input.data, 200),
      decision: input.decision == null ? undefined : clip(input.decision, 20),
      detail: clip(input.detail, 500),
    })
    await qr('INSERT INTO events VALUES (?,?,?,?,?,?,?,?,?,?)', [e.id, e.timestamp, e.source, e.agentId, e.actorRole, e.type,
      e.action, e.data, e.decision ?? null, e.detail])
    return e
  }
  const getEvents = async (limit = 1000, where = '') =>
    (await qa(`SELECT * FROM events ${where} ORDER BY timestamp DESC LIMIT ?`, [limit]))
      .map((r) => ({
        id: r.id, timestamp: r.timestamp, source: r.source,
        agentId: r.agent_id, actorRole: r.actor_role, type: r.type,
        action: r.action, data: r.data,
        decision: r.decision ?? undefined, detail: r.detail,
      }))
      .reverse()
  // Each origin has its own window, so reported events can't push out real ones.
  const eventsForAlerts = async () =>
    [
      ...(await getEvents(1000, "WHERE id NOT LIKE 'ext-%' AND id NOT LIKE 'gw-%'")),
      ...(await getEvents(1000, "WHERE id LIKE 'gw-%'")),
      ...(await getEvents(1000, "WHERE id LIKE 'ext-%'")),
    ].sort((a, b) => a.timestamp.localeCompare(b.timestamp))

  // --- HTTP plumbing -------------------------------------------------------
  const hits = new Map()
  function rateLimited(ip) {
    const now = Date.now()
    const arr = (hits.get(ip) ?? []).filter((t) => now - t < rateLimit.windowMs)
    arr.push(now)
    hits.set(ip, arr)
    if (hits.size > 10_000)
      for (const [k, v] of hits) if (now - v.at(-1) >= rateLimit.windowMs) hits.delete(k)
    return arr.length > rateLimit.max
  }

  // The proxy adds the visitor's address last; anything before it is untrusted.
  const addressOf = (req) =>
    (trustProxy && clip(req.headers['x-forwarded-for'], 2000).split(',').at(-1).trim().slice(0, 60)) ||
    req.socket.remoteAddress || 'unknown'

  function send(res, status, body, extraHeaders = {}) {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'x-content-type-options': 'nosniff',
      'x-frame-options': 'DENY',
      'referrer-policy': 'no-referrer',
      'cache-control': 'no-store',
      'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
      ...(res.vigiaCors ?? {}),
      ...extraHeaders,
    })
    res.end(JSON.stringify(body))
  }

  // Login brute-force throttle: per IP + email, sliding window.
  const loginFails = new Map()
  function loginBlocked(key) {
    const now = Date.now()
    const t = loginFails.get(key)
    if (!t) return null
    if (t.resetAt <= now) { loginFails.delete(key); return null }
    return t.count >= loginMaxAttempts ? t.resetAt - now : null
  }
  function noteLoginFail(key) {
    const now = Date.now()
    const t = loginFails.get(key)
    if (!t || t.resetAt <= now) loginFails.set(key, { count: 1, resetAt: now + loginWindowMs })
    else t.count += 1
    if (loginFails.size > 10_000)
      for (const [k, v] of loginFails) if (v.resetAt <= now) loginFails.delete(k)
  }

  async function readJson(req) {
    const chunks = []
    let size = 0
    for await (const c of req) {
      size += c.length
      if (size > 1_000_000) throw new Error('payload_too_large')
      chunks.push(c)
    }
    if (!chunks.length) return {}
    return JSON.parse(Buffer.concat(chunks).toString('utf8'))
  }

  async function sessionUser(req) {
    const cookie = req.headers.cookie ?? ''
    const token = cookie.match(/(?:^|;\s*)vigia_session=([^;]+)/)?.[1]
    const bearer = req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
    const raw = token ?? bearer
    if (!raw) return null
    const row = await q1(
      'SELECT u.* FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?',
      [sha256(raw), Date.now()])
    return row ? { id: row.id, email: row.email, name: row.name, role: row.role, mfaEnabled: !!row.mfa_enabled } : null
  }

  async function makeSession(userRow) {
    const token = randomBytes(32).toString('hex')
    await qr('INSERT INTO sessions VALUES (?,?,?)', [sha256(token), userRow.id, Date.now() + sessionTtlMs])
    return token
  }
  const cookieHeader = (token) =>
    `vigia_session=${token}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${sessionTtlMs / 1000}` +
    (secureCookies ? '; Secure' : '')
  // Lax, not Strict: the provider sends the browser back from another site.
  const stateCookie = (state, seconds) =>
    `vigia_sso=${state}; HttpOnly; Path=/api/auth/oidc; SameSite=Lax; Max-Age=${seconds}` +
    (secureCookies ? '; Secure' : '')
  let oidcDiscovery = null
  async function discover() {
    if (!oidcDiscovery) {
      const r = await fetchImpl(`${oidc.issuer.replace(/\/$/, '')}/.well-known/openid-configuration`)
      if (!r.ok) throw new Error('oidc_discovery_failed')
      oidcDiscovery = await r.json()
    }
    return oidcDiscovery
  }

  const validAccount = (email, password) =>
    typeof email === 'string' && email !== '' && email.length <= MAX_EMAIL &&
    typeof password === 'string' && password.length >= 12

  const allowedOrigins = new Set(appOrigins)
  const corsFor = (req) => {
    const origin = req.headers.origin
    if (!origin || !allowedOrigins.has(origin)) return {}
    return {
      'access-control-allow-origin': origin,
      'access-control-allow-credentials': 'true',
      'vary': 'Origin',
    }
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const path = url.pathname
      const address = addressOf(req)
      res.vigiaCors = corsFor(req)
      if (req.method === 'OPTIONS' && res.vigiaCors['access-control-allow-origin']) {
        res.writeHead(204, {
          ...res.vigiaCors,
          'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
          'access-control-allow-headers': 'content-type,authorization',
          'access-control-max-age': '600',
        })
        return res.end()
      }
      await ready
      if (rateLimited(address))
        return send(res, 429, { error: 'rate_limited' })

      if (path === '/api/health')
        return send(res, 200, { ok: true, service: 'vigia', time: new Date().toISOString() })

      // Bootstrap: first user becomes Super Admin. After that,
      // only admins create users. No public self-signup in production.
      if (path === '/api/auth/bootstrap' && req.method === 'POST') {
        // Read the request first: a slow one must not pass the check early and
        // finish after the real owner. Then one setup at a time.
        const { email, name, password } = await readJson(req)
        const setup = async () => {
          const count = Number((await q1('SELECT COUNT(*) c FROM users')).c)
          if (count > 0) return 'already_bootstrapped'
          if (!validAccount(email, password)) return 'email_and_password_min_12_required'
          const { salt, hash } = hashPassword(password)
          await qr('INSERT INTO users(email,name,role,salt,pass_hash,created_at) VALUES (?,?,?,?,?,?)', [email.toLowerCase(), clip(name ?? email, 120), 'Super Admin', salt, hash, new Date().toISOString()])
        }
        const turn = setupQueue.then(setup)
        setupQueue = turn.catch(() => {})
        const problem = await turn
        if (problem) return send(res, problem === 'already_bootstrapped' ? 409 : 400, { error: problem })
        await audit(email, 'bootstrap', 'rule', 'First Super Admin created')
        return send(res, 201, { ok: true, role: 'Super Admin' })
      }

      if (path === '/api/auth/login' && req.method === 'POST') {
        const { email, password, totp } = await readJson(req)
        // No account can have such an email, so there is nothing to record.
        if (String(email ?? '').length > MAX_EMAIL)
          return send(res, 401, { error: 'invalid_credentials' })
        const loginKey = `${address}|${String(email ?? '').toLowerCase()}`
        const blockedFor = loginBlocked(loginKey)
        if (blockedFor !== null) {
          await audit(String(email ?? '?'), 'login_throttled', 'deny', 'Too many login attempts')
          return send(res, 429, { error: 'too_many_attempts', retryAfterMs: blockedFor })
        }
        const user = await q1('SELECT * FROM users WHERE email=?', [String(email ?? '').toLowerCase()])
        const { salt, pass_hash } = user ?? { salt: NOBODY.salt, pass_hash: NOBODY.hash }
        if (!verifyPassword(String(password ?? ''), salt, pass_hash) || !user) {
          noteLoginFail(loginKey)
          await audit(String(email ?? '?'), 'login', 'deny', 'Login failed')
          return send(res, 401, { error: 'invalid_credentials' })
        }
        if (user.mfa_enabled && !verifyTotp(decSecret(user.mfa_secret, secretKey), totp)) {
          // A wrong/missing code counts toward the same throttle (an attacker
          // who knows the password must not be able to guess TOTP codes
          // freely). A correct code resets nothing until the login succeeds.
          if (totp) noteLoginFail(loginKey)
          await audit(user.email, 'login_mfa', 'deny', 'Missing or invalid MFA code')
          return send(res, 401, { error: totp ? 'invalid_totp' : 'mfa_required' })
        }
        loginFails.delete(loginKey)
        const token = await makeSession(user)
        await audit(user.email, 'login', 'allow', `Login with role ${user.role}`)
        return send(
          res, 200,
          { ok: true, user: { email: user.email, name: user.name, role: user.role }, token },
          { 'set-cookie': cookieHeader(token) }
        )
      }


      // SSO OIDC (generic): authorization code + PKCE-less confidential client,
      // id_token RS256 verified against provider JWKS, state+nonce enforced.
      if (path === '/api/auth/oidc/login' && req.method === 'GET') {
        if (!oidc) return send(res, 404, { error: 'oidc_not_configured' })
        const d = await discover()
        const state = randomBytes(24).toString('hex')
        const nonce = randomBytes(24).toString('hex')
        await qr('DELETE FROM oidc_states WHERE expires_at<=?', [Date.now()])
        await qr('INSERT INTO oidc_states VALUES (?,?,?)', [state, nonce, Date.now() + 600_000])
        const u = new URL(d.authorization_endpoint)
        u.searchParams.set('response_type', 'code')
        u.searchParams.set('client_id', oidc.clientId)
        u.searchParams.set('redirect_uri', oidc.redirectUri)
        u.searchParams.set('scope', 'openid email profile')
        u.searchParams.set('state', state)
        u.searchParams.set('nonce', nonce)
        // Ties the sign-in to this browser: the callback must bring it back.
        res.writeHead(302, { location: u.toString(), 'cache-control': 'no-store', 'set-cookie': stateCookie(state, 600) })
        return res.end()
      }
      if (path === '/api/auth/oidc/callback' && req.method === 'GET') {
        if (!oidc) return send(res, 404, { error: 'oidc_not_configured' })
        const code = url.searchParams.get('code')
        const state = url.searchParams.get('state')
        const started = (req.headers.cookie ?? '').match(/(?:^|;\s*)vigia_sso=([^;]+)/)?.[1]
        const st = state && state === started && await q1('SELECT * FROM oidc_states WHERE state=? AND expires_at>?', [state, Date.now()])
        if (!code || !st) return send(res, 400, { error: 'invalid_state' })
        await qr('DELETE FROM oidc_states WHERE state=?', [state])
        const d = await discover()
        const tokRes = await fetchImpl(d.token_endpoint, {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code', code,
            redirect_uri: oidc.redirectUri, client_id: oidc.clientId,
            client_secret: oidc.clientSecret,
          }).toString(),
        })
        if (!tokRes.ok) return send(res, 401, { error: 'token_exchange_failed' })
        const tok = await tokRes.json()
        const jwks = await (await fetchImpl(d.jwks_uri)).json()
        let claims
        try {
          claims = await verifyIdToken(tok.id_token, {
            issuer: oidc.issuer, audience: oidc.clientId, nonce: st.nonce, jwks,
          })
        } catch (e) { return send(res, 401, { error: 'invalid_id_token', detail: e.message }) }
        const email = String(claims.email ?? '').toLowerCase()
        if (!claims.sub || !email || email.length > MAX_EMAIL)
          return send(res, 401, { error: 'sub_and_email_required' })
        if (oidc.allowedDomain && !email.endsWith('@' + oidc.allowedDomain.toLowerCase()))
          return send(res, 403, { error: 'domain_not_allowed' })
        // The provider's own id decides who this is. An email only links an
        // account the first time, and only when the provider has verified it.
        const sub = String(claims.sub)
        let userRow = await q1('SELECT * FROM users WHERE oidc_sub=?', [sub])
        if (!userRow) {
          if (claims.email_verified !== true)
            return send(res, 401, { error: 'email_not_verified' })
          userRow = await q1('SELECT * FROM users WHERE email=?', [email])
          if (userRow?.oidc_sub) return send(res, 403, { error: 'account_linked_to_another_identity' })
          if (userRow) {
            await qr('UPDATE users SET oidc_sub=? WHERE id=?', [sub, userRow.id])
            await audit(userRow.email, 'oidc_link', 'rule', 'SSO identity linked to this account')
          }
        }
        if (!userRow) {
          if (!oidc.allowedDomain) return send(res, 403, { error: 'allowed_domain_required' })
          if (!FIELD_ROLES.includes(oidc.defaultRole))
            return send(res, 500, { error: 'bad_default_role' })
          const { salt, hash } = hashPassword(randomBytes(32).toString('hex'))
          await qr('INSERT INTO users(email,name,role,salt,pass_hash,created_at,oidc_sub) VALUES (?,?,?,?,?,?,?)',
            [email, clip(claims.name ?? email, 120), oidc.defaultRole, salt, hash, new Date().toISOString(), sub])
          userRow = await q1('SELECT * FROM users WHERE email=?', [email])
          await audit(email, 'oidc_provision', 'rule', `SSO account created with role ${oidc.defaultRole}`)
        }
        const token = await makeSession(userRow)
        await audit(userRow.email, 'login_oidc', 'allow', `SSO login with role ${userRow.role}`)
        res.writeHead(302, { location: oidc.appUrl, 'set-cookie': [cookieHeader(token), stateCookie('', 0)], 'cache-control': 'no-store' })
        return res.end()
      }

      const user = await sessionUser(req)
      if (!user) return send(res, 401, { error: 'unauthenticated' })
      const isAdmin = ADMIN_ROLES.has(user.role)

      if (path === '/api/auth/me') return send(res, 200, { user })
      if (agentGuard && path.startsWith('/api/agent/'))
        return await agentGuard.handle({
          path, method: req.method, user, isAdmin,
          readBody: () => readJson(req),
          send: (status, body) => send(res, status, body),
        })
      if (path === '/api/auth/mfa/enroll' && req.method === 'POST') {
        // Replacing it means switching it off first, which needs a code.
        if (user.mfaEnabled) return send(res, 409, { error: 'mfa_already_enabled' })
        const secret = base32Encode(randomBytes(20))
        await qr('UPDATE users SET mfa_secret=?, mfa_enabled=0 WHERE id=?',
          [encSecret(secret, secretKey), user.id])
        await audit(user.email, 'mfa_enroll', 'rule', 'MFA setup started')
        return send(res, 200, {
          secret,
          otpauth: `otpauth://totp/VIGIA:${encodeURIComponent(user.email)}?secret=${secret}&issuer=VIGIA&digits=6&period=30`,
        })
      }
      if (path === '/api/auth/mfa/confirm' && req.method === 'POST') {
        const { code } = await readJson(req)
        const row = await q1('SELECT mfa_secret FROM users WHERE id=?', [user.id])
        if (!row?.mfa_secret || !verifyTotp(decSecret(row.mfa_secret, secretKey), code))
          return send(res, 400, { error: 'invalid_totp' })
        await qr('UPDATE users SET mfa_enabled=1 WHERE id=?', [user.id])
        await audit(user.email, 'mfa_enable', 'rule', 'MFA TOTP enabled')
        return send(res, 200, { ok: true, mfaEnabled: true })
      }
      if (path === '/api/auth/mfa/disable' && req.method === 'POST') {
        const { code } = await readJson(req)
        const key = `mfa|${user.id}`
        const blockedFor = loginBlocked(key)
        if (blockedFor !== null) return send(res, 429, { error: 'too_many_attempts', retryAfterMs: blockedFor })
        const row = await q1('SELECT mfa_secret FROM users WHERE id=?', [user.id])
        if (!row?.mfa_secret || !verifyTotp(decSecret(row.mfa_secret, secretKey), code))
{
          noteLoginFail(key)
          await audit(user.email, 'mfa_disable', 'deny', 'Wrong MFA code')
          return send(res, 400, { error: 'invalid_totp' })
        }
        loginFails.delete(key)
        await qr('UPDATE users SET mfa_enabled=0, mfa_secret=NULL WHERE id=?', [user.id])
        await audit(user.email, 'mfa_disable', 'rule', 'MFA TOTP disabled')
        return send(res, 200, { ok: true, mfaEnabled: false })
      }

      if (path === '/api/auth/logout' && req.method === 'POST') {
        const cookie = req.headers.cookie ?? ''
        const raw =
          cookie.match(/(?:^|;\s*)vigia_session=([^;]+)/)?.[1] ??
          req.headers.authorization?.match(/^Bearer (.+)$/)?.[1]
        if (raw) await qr('DELETE FROM sessions WHERE token_hash=?', [sha256(raw)])
        return send(res, 200, { ok: true })
      }

      if (path === '/api/users' && req.method === 'POST') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        const { email, name, password, role } = await readJson(req)
        if (!FIELD_ROLES.includes(role))
          return send(res, 400, { error: 'unknown_role', roles: FIELD_ROLES })
        if (!validAccount(email, password))
          return send(res, 400, { error: 'email_and_password_min_12_required' })
        const { salt, hash } = hashPassword(password)
        try {
          await qr('INSERT INTO users(email,name,role,salt,pass_hash,created_at) VALUES (?,?,?,?,?,?)', [email.toLowerCase(), clip(name ?? email, 120), role, salt, hash, new Date().toISOString()])
        } catch {
          return send(res, 409, { error: 'email_exists' })
        }
        await audit(user.email, 'create_user', 'rule', `${email} role ${role}`)
        return send(res, 201, { ok: true, email, role })
      }
      if (path === '/api/users' && req.method === 'GET') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        return send(res, 200, {
          users: await qa('SELECT email,name,role,created_at FROM users'),
        })
      }

      if (path === '/api/documents' && req.method === 'GET')
        return send(res, 200, {
          documents: DOCUMENTS.map((d) => ({
            name: d.name,
            fields: d.fields.map((f) => ({ name: f.name, sensitive: f.sensitive })),
          })),
          roles: FIELD_ROLES,
        })

      // --- MVP flow: deposit documents → masked view → guarded answer -----
      const listRecords = async () =>
        (await qa('SELECT * FROM documents ORDER BY created_at, id')).map((r) => ({
          id: r.id,
          type: r.type,
          label: r.label,
          values: JSON.parse(r.data),
          createdBy: r.created_by,
          createdAt: r.created_at,
        }))

      if (path === '/api/documents/records' && req.method === 'GET') {
        const masked = maskRecordsForRole(await getRules(), user.role, await listRecords())
        return send(res, 200, {
          role: user.role,
          records: masked.visibleRecords,
          access: masked.access,
          deniedDocuments: masked.deniedDocuments,
          hidden: masked.hidden,
        })
      }

      if (path === '/api/documents/records' && req.method === 'POST') {
        if (!DEPOSIT_ROLES.has(user.role))
          return send(res, 403, { error: 'deposit_role_forbidden' })
        const { type, label, values } = await readJson(req)
        const doc = DOCUMENTS.find((d) => d.name === type)
        if (!doc) return send(res, 400, { error: 'unknown_document_type' })
        if (!values || typeof values !== 'object' || Array.isArray(values))
          return send(res, 400, { error: 'values_object_required' })
        const clean = {}
        for (const f of doc.fields) {
          const v = values[f.name]
          if (v === undefined || v === null) continue
          const text = String(v).trim().slice(0, 500)
          if (text !== '') clean[f.name] = text
        }
        if (Object.keys(clean).length === 0)
          return send(res, 400, { error: 'no_known_field_values' })
        const id = `doc-${randomBytes(6).toString('hex')}`
        const name =
          String(label ?? '').trim().slice(0, 120) ||
          [clean.Number, clean.Client, clean.Name, clean.Subject, clean.Repository]
            .filter(Boolean).join(' · ').slice(0, 120) ||
          `${type} ${id}`
        await qr(
          'INSERT INTO documents(id,type,label,data,created_by,created_at) VALUES (?,?,?,?,?,?)',
          [id, type, name, JSON.stringify(clean), user.email, new Date().toISOString()]
        )
        await audit(user.email, `deposit:${type}`, 'rule', `Document ${id} deposited`)
        await recordEvent({
          actorRole: user.role, type: 'data_access', action: 'Deposit',
          data: type, decision: 'allow', detail: `Deposit ${id}`, source: 'vigia-api',
        })
        return send(res, 201, { ok: true, id, type, label: name })
      }

      if (path === '/api/documents/records/seed' && req.method === 'POST') {
        if (!DEPOSIT_ROLES.has(user.role))
          return send(res, 403, { error: 'deposit_role_forbidden' })
        let inserted = 0
        for (const r of seedInvoiceRecords(new Date())) {
          if (await q1('SELECT id FROM documents WHERE id=?', [r.id])) continue
          await qr(
            'INSERT INTO documents(id,type,label,data,created_by,created_at) VALUES (?,?,?,?,?,?)',
            [r.id, r.type, r.label, JSON.stringify(r.values), user.email, r.createdAt]
          )
          inserted += 1
        }
        if (inserted > 0) {
          await audit(user.email, 'seed_demo', 'rule', `${inserted} demo invoice(s) loaded`)
          await recordEvent({
            actorRole: user.role, type: 'data_access', action: 'Deposit',
            data: 'Client Invoices', decision: 'allow',
            detail: `Demo seed: ${inserted} invoice(s)`, source: 'vigia-api',
          })
        }
        return send(res, 200, { ok: true, inserted })
      }

      // The assistant receives the masked view only; forbidden values never
      // reach the answer engine and therefore cannot appear in the answer.
      if (path === '/api/assistant/ask' && req.method === 'POST') {
        const { question } = await readJson(req)
        if (typeof question !== 'string' || !question.trim())
          return send(res, 400, { error: 'question_required' })
        if (question.length > 500)
          return send(res, 400, { error: 'question_too_long' })
        const masked = maskRecordsForRole(await getRules(), user.role, await listRecords())
        const result = answerQuestion(question.trim(), masked, new Date())
        await audit(
          user.email,
          `ask:${result.intent}`,
          masked.visibleRecords.length ? 'allow' : 'deny',
          // The answer stays out: whoever reads the record may not be allowed to see it.
          `"${question.trim().slice(0, 140)}"`
        )
        await recordEvent({
          actorRole: user.role, type: 'tool_call', action: 'Ask',
          data: 'Assistant', decision: masked.visibleRecords.length ? 'allow' : 'deny',
          detail: question.trim().slice(0, 140), source: 'vigia-api',
        })
        return send(res, 200, { ...result, role: user.role })
      }

      // THE core: masking enforced server-side. The caller sends raw field
      // values; only allowed/masked values ever leave this process, so an
      // AI downstream physically cannot see forbidden fields.
      if (path === '/api/documents/evaluate' && req.method === 'POST') {
        const { document, action = 'View', values = {} } = await readJson(req)
        const decision = evaluateDocument(await getRules(), user.role, document, action)
        const fields = decision.fields.map((f) => {
          const raw = values[f.field]
          const display =
            f.effect === 'allow'
              ? String(raw ?? f.display)
              : f.effect === 'mask'
                ? maskValue(String(raw ?? f.display))
                : f.display
          return { field: f.field, effect: f.effect, display, reason: f.reason }
        })
        const verdict = decision.documentDenied ? 'deny' : 'allow'
        await audit(user.email, `evaluate:${document}`, verdict, decision.summary)
        await recordEvent({
          actorRole: user.role, action, data: document,
          decision: verdict, detail: decision.summary, source: 'vigia-api',
        })
        return send(res, 200, { ...decision, fields, role: user.role })
      }

      if (path === '/api/rules' && req.method === 'GET')
        return send(res, 200, { rules: await getRules() })
      if (path === '/api/rules' && req.method === 'PUT') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        const r = await readJson(req)
        if (!r.id || !FIELD_ROLES.includes(r.role) ||
            !['allow', 'mask', 'deny', 'approval'].includes(r.effect))
          return send(res, 400, { error: 'invalid_rule' })
        const known = DOCUMENTS.some((d) => d.name === r.document)
        if (!known) return send(res, 400, { error: 'unknown_document' })
        const previous = await q1('SELECT * FROM field_rules WHERE id=?', [r.id])
        await qr(
          `INSERT INTO field_rules VALUES (?,?,?,?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET role=excluded.role,
             document=excluded.document, field=excluded.field,
             action=excluded.action, effect=excluded.effect,
             enabled=excluded.enabled`
        , [r.id, r.role, r.document, r.field ?? '*', r.action ?? 'View',
              r.effect, r.enabled === false ? 0 : 1])
        const before = previous
          ? `${previous.role} ${previous.document}/${previous.field} = ${previous.effect}${previous.enabled ? '' : ' (disabled)'}`
          : 'none'
        const off = r.enabled === false ? ' (disabled)' : ''
        await audit(user.email, 'rule_upsert', 'rule',
          `${r.id} ${r.role} ${r.document}/${r.field ?? '*'} → ${r.effect}${off} (previous: ${before})`)
        await recordEvent({
          actorRole: user.role, type: 'rule_change', action: 'Edit',
          data: r.document, decision: 'rule',
          detail: `Rule ${clip(r.id, 80)} → ${r.effect}${off}`, source: 'vigia-api',
        })
        return send(res, 200, { ok: true })
      }

      // SIEM ingestion: agents/gateways POST events; detections evaluated
      // over stored events with persisted alert status.
      if (path === '/api/events' && req.method === 'POST') {
        const body = await readJson(req)
        const list = Array.isArray(body) ? body : [body]
        if (list.length > 500) return send(res, 400, { error: 'max_500_events' })
        // Non-admin callers cannot spoof another role or forge rule changes:
        // their events are stamped with their own role and limited types.
        const now = new Date().toISOString()
        // An admin's gateway may report late, never in the future.
        const when = (v) => {
          const d = new Date(typeof v === 'string' ? v : NaN)
          return isAdmin && d.getTime() <= Date.now() ? d.toISOString() : now
        }
        const saved = []
        for (const e of list) {
          const type = e?.type ?? 'data_access'
          if (!isAdmin && (type === 'rule_change' || type === 'auth'))
            return send(res, 403, { error: 'event_type_forbidden' })
          saved.push(await recordEvent({
            ...e,
            actorRole: isAdmin ? (e.actorRole ?? user.role) : user.role,
            type,
            action: e.action ?? 'View',
            data: e.data ?? 'unknown',
            timestamp: when(e.timestamp),
            source: isAdmin ? e.source : 'reported by a user',
          }, isAdmin ? 'gw' : 'ext'))
        }
        return send(res, 201, { ok: true, ingested: saved.length })
      }
      if (path === '/api/events' && req.method === 'GET') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        const limit = Math.trunc(Number(url.searchParams.get('limit')))
        return send(res, 200, { events: await getEvents(limit >= 1 ? Math.min(limit, 5000) : 200) })
      }

      if (path === '/api/alerts' && req.method === 'GET') {
        const alerts = evaluateDetections(await eventsForAlerts(), DEFAULT_DETECTION_RULES)
          // Everyone sees alerts about their own role; admins see them all.
          .filter((a) => isAdmin || a.actorRole === user.role)
        const statuses = Object.fromEntries(
          (await qa('SELECT id,status,updated_at FROM alert_status')).map((r) => [r.id, r])
        )
        // Resolved means "dealt with so far": if it happens again, it reopens.
        const statusOf = (a) => {
          const s = statuses[a.id]
          return !s || (s.status === 'resolved' && a.lastSeen > s.updated_at) ? a.status : s.status
        }
        return send(res, 200, {
          alerts: alerts.map((a) => ({ ...a, status: statusOf(a) })),
        })
      }
      const alertMatch = path.match(/^\/api\/alerts\/(.+)\/status$/)
      if (alertMatch && req.method === 'POST') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        const { status } = await readJson(req)
        if (!['open', 'acknowledged', 'resolved'].includes(status))
          return send(res, 400, { error: 'invalid_status' })
        const id = decodeURIComponent(alertMatch[1])
        await qr(
          `INSERT INTO alert_status VALUES (?,?,?,?)
           ON CONFLICT(id) DO UPDATE SET status=excluded.status,
             updated_by=excluded.updated_by, updated_at=excluded.updated_at`
        , [id, status, user.email, new Date().toISOString()])
        await audit(user.email, 'alert_status', 'rule', `${id} → ${status}`)
        return send(res, 200, { ok: true, id, status })
      }

      if (path === '/api/audit' && req.method === 'GET') {
        if (!isAdmin) return send(res, 403, { error: 'admin_only' })
        return send(res, 200, {
          entries: await qa('SELECT * FROM audit ORDER BY seq DESC LIMIT 500'),
          verification: await verifyChain(),
        })
      }

      return send(res, 404, { error: 'not_found' })
    } catch (err) {
      // The answer already started: nothing more can be sent, so just close.
      if (res.headersSent) return res.destroy()
      if (err.message === 'payload_too_large')
        return send(res, 413, { error: 'payload_too_large' })
      return send(res, 400, { error: 'bad_request', detail: String(err.message).slice(0, 200) })
    }
  })

  return { server, store, ready, verifyChain, agentGuard }
}

// Works on Windows too: process.argv[1] is a plain path there, so compare
// against its file:// URL instead of string-concatenating "file://".
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const port = Number(process.env.PORT ?? 8787)
  const { server } = createApp()
  server.listen(port, () =>
    console.log(`VIGIA API listening on :${port} (db ${process.env.VIGIA_DB ?? 'data/vigia.sqlite'})`)
  )
}
