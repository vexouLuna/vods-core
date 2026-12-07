// Dev-only stand-in for the worker admin API (docs/admin-api.md), so `npm run dev` can show /manage without a real
// archive. Fake data, in memory; jobs advance on their own. Password: "admin"; "Sign in with Twitch" signs in a fake
// Twitch admin at once. It also serves a fake vex-auth (at `/auth-mock`, for a site whose VITE_AUTH_BASE points
// there), so the quiet admin check runs without the real one. The `dev` entry: only a site's vite config imports it,
// never its build.
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, statSync } from 'node:fs'
import type { Plugin } from 'vite'
import { isTagColor, TAG_NAME } from '../app/lib/tagRules'

type State = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled'
const STATES: State[] = ['queued', 'running', 'paused', 'done', 'failed', 'cancelled']
// Same kinds and steps as the worker (twitch-archive README, "Job kinds"). manualSteps are the kind's default pause gates.
const KINDS: Record<string, { steps: string[]; manualSteps: string[]; description?: string; cooperative?: boolean }> = {
  archive: { steps: ['capture', 'finalize', 'chapters', 'chat', 'emotes', 'censor_check', 'censor', 'split', 'upload', 'describe', 'cleanup'], manualSteps: [], description: 'Record a live stream and publish it', cooperative: true },
  download: { steps: ['ensure_source', 'chapters', 'censor_check', 'censor', 'split', 'upload', 'describe', 'cleanup'], manualSteps: [], description: 'Download a Twitch VOD and upload it to YouTube' },
  reupload: { steps: ['ensure_source', 'censor_check', 'censor', 'split', 'upload', 'describe', 'cleanup'], manualSteps: ['upload'] },
  dmca: { steps: ['ensure_source', 'dmca_edit', 'censor_check', 'censor', 'split', 'upload', 'describe', 'cleanup'], manualSteps: ['upload'] },
  live: { steps: ['live_record', 'resolve_vod', 'finalize', 'chapters', 'chat', 'emotes', 'gap_review', 'gap_fill', 'censor_check', 'censor', 'split', 'upload', 'describe', 'cleanup'], manualSteps: ['upload'], description: 'Record the live stream itself' },
  chat: { steps: ['chat'], manualSteps: [] },
  chapters: { steps: ['chapters'], manualSteps: [] },
  emotes: { steps: ['emotes'], manualSteps: [] },
  describe: { steps: ['describe'], manualSteps: [] },
  global_emotes_backfill: { steps: ['global_emotes_backfill'], manualSteps: [] },
  bot_chat: { steps: ['bot_chat'], manualSteps: [] },
  bot_chat_backfill: { steps: ['bot_chat_backfill'], manualSteps: [] },
}

interface Schedule {
  id: number; name: string; kind: string; subject: string | null; payload: Record<string, unknown>; cron: string
  pausedAt: string | null; lastRunAt: string | null; nextRunAt: string; createdAt: string
}
const SCHEDULABLE = ['global_emotes_backfill', 'bot_chat_backfill']
const schedules: Schedule[] = []
let nextScheduleId = 1
const addSchedule = (name: string, kind: string, cron: string, extra: Partial<Schedule> = {}) =>
  schedules.push({ id: nextScheduleId++, name, kind, subject: null, payload: {}, cron, pausedAt: null, lastRunAt: null, nextRunAt: iso(-3_600_000 * 5), createdAt: iso(86_400_000 * 9), ...extra })
const v2Schedule = (s: Schedule) => ({
  id: s.id, name: s.name, kind: s.kind, subject: s.subject, payload: s.payload, cron: s.cron, paused_at: s.pausedAt,
  last_run_at: s.lastRunAt, next_run_at: s.nextRunAt, actor: { kind: 'system', id: 'scheduler', login: null, via: 'system' },
  created_at: s.createdAt, updated_at: s.createdAt,
})

interface Job {
  id: number; kind: string; vodId: string | null; state: State; step: string | null; attempts: number
  lastError: string | null; payload: Record<string, unknown>; notBefore: string | null
  pauseBefore: string[] | null; pauseNext: boolean; createdAt: string; updatedAt: string
  ticks: number; cancelRequested: boolean; actor: { kind: string; id: string | null; login: string | null; via: string }
  parentId?: number | null
  dismissedAt?: string | null
}
interface Event { seq: number; at: string; level: 'info' | 'warning' | 'error'; step: string | null; message: string; progress: { done: number; total: number; unit: string } | null }

const iso = (ms = 0) => new Date(Date.now() - ms).toISOString()
let nextId = 1
const jobs: Job[] = []
const events = new Map<number, Event[]>()
let seq = 0

function log(job: Job, message: string, level: Event['level'] = 'info', progress: Event['progress'] = null) {
  const list = events.get(job.id) ?? []
  list.push({ seq: ++seq, at: iso(), level, step: job.step, message, progress })
  events.set(job.id, list.slice(-1000))
}

function add(kind: string, vodId: string | null, state: State, stepIndex: number, ageMin: number, extra: Partial<Job> = {}) {
  const steps = KINDS[kind]!.steps
  const job: Job = {
    id: nextId++, kind, vodId, state, step: state === 'done' ? null : steps[Math.min(stepIndex, steps.length - 1)]!,
    attempts: state === 'failed' ? 3 : 1, lastError: null, payload: {}, notBefore: null, pauseBefore: null, pauseNext: false,
    cancelRequested: false, actor: { kind: 'system', id: null, login: null, via: 'job' },
    createdAt: iso(ageMin * 60_000), updatedAt: iso(ageMin * 30_000), ticks: 0, ...extra,
  }
  jobs.unshift(job)
  log(job, `Job created (${kind})`)
  return job
}

// Seed: a history of finished work plus a few in flight.
addSchedule('Bot chat backfill', 'bot_chat_backfill', '0 4 * * 0', { lastRunAt: iso(86_400_000 * 3), nextRunAt: iso(-86_400_000 * 4) })
addSchedule('Global emotes', 'global_emotes_backfill', '30 2 * * *', { pausedAt: iso(3_600_000 * 20), lastRunAt: iso(86_400_000 * 2) })
for (let i = 0; i < 70; i++) add(i % 3 ? 'archive' : 'chapters', String(2300000000 + i * 7919), 'done', 99, 60 * 24 * (70 - i))
add('dmca', '2301234567', 'cancelled', 1, 60 * 30)
add('reupload', '2309876543', 'failed', 1, 60 * 5, { lastError: 'YouTube quota exceeded (403 quotaExceeded); retry after midnight Pacific.' })
// A finished upload whose payload remembers the part it put on YouTube (the job page can edit it: PATCH payload).
add('reupload', '2307777777', 'done', 99, 60 * 8, {
  payload: {
    type: 'vod', total_parts: 1, mp4: '/data/vods/2307777777/2307777777.mp4',
    parts: [{ number: 1, start: 0, end: 7260.5, path: '/data/vods/2307777777/2307777777.mp4' }],
    uploaded: { 1: { id: '_u9ZzJ6HcDw', part: 1, type: 'vod', duration: 7260, thumbnail_url: 'https://i.ytimg.com/vi/_u9ZzJ6HcDw/mqdefault.jpg' } },
  },
})
add('chat', '2304444444', 'failed', 0, 60 * 50, { lastError: 'Twitch GQL 500 (internal error)', dismissedAt: iso(60_000 * 20) })
add('download', '2311111111', 'paused', 2, 90, { pauseBefore: ['upload'] })
// Paused by the censor check (POST /api/v2/jobs/{id}/censor-review answers it).
add('download', '2309876543', 'paused', 3, 70, {
  payload: { censor_review: { games: [{ gameId: '1469308723', name: "Baldur's Gate 3", igdbId: 119171, matched: ['Partial Nudity', 'Sexual Content'] }] } },
})
add('archive', '2312345678', 'running', 6, 40)
// Paused by the gap review: a 27-minute worker outage in the recording, then ad breaks (POST /api/v2/jobs/{id}/gap-review).
add('live', '2312345678', 'paused', 7, 50, {
  payload: {
    type: 'live',
    timeline: [[0, 1796522402.771, 46567.483], [46567.483, 1796570598.254, 48823.917], [95391.4, 1796619424.17, 13.133], [95404.533, 1796619438.319, 5000]],
    gap_review: { holes: [{ at: 46567.483, wall: 1796568970.254, vod_at: 46564.254, seconds: 1628, decision: null }] },
  },
})
add('emotes', '2312345678', 'queued', 0, 1)
// A backfill and the bot_chat runs it queued (GET /api/v2/jobs/{id}/related shows them as a tree).
const backfillJob = add('bot_chat_backfill', null, 'done', 99, 25)
for (const [i, vodId] of ['2312345678', '2311111111', '2309876543'].entries()) {
  add('bot_chat', vodId, i < 2 ? 'done' : 'running', 0, 24 - i * 2, { parentId: backfillJob.id, payload: { backfill: true }, actor: childActor(backfillJob) })
}

/** The actor of a run another run queued (vex-platform's StepContext.enqueue). */
function childActor(parent: Job): Job['actor'] {
  return { kind: 'job', id: String(parent.id), login: parent.kind, via: 'job' }
}

function advance() {
  const queuedBy: Job[] = []
  for (const job of jobs) {
    if (job.state === 'queued') {
      job.state = 'running'
      job.updatedAt = iso()
      log(job, `Step ${job.step} started`)
      continue
    }
    if (job.state !== 'running') continue
    if (job.cancelRequested) {
      job.state = 'cancelled'
      job.cancelRequested = false
      job.updatedAt = iso()
      log(job, 'Cancelled', 'warning')
      continue
    }
    const steps = KINDS[job.kind]!.steps
    job.ticks++
    const total = 8
    if (job.ticks < total) {
      log(job, `${job.step}: part ${job.ticks}/${total}`, 'info', { done: job.ticks, total, unit: 'parts' })
      continue
    }
    job.ticks = 0
    const i = steps.indexOf(job.step!)
    log(job, `Step ${job.step} finished`)
    job.updatedAt = iso()
    if (i + 1 >= steps.length) {
      job.state = 'done'
      job.step = null
      log(job, 'Job done')
      if (job.kind === 'bot_chat' && job.vodId) botChats.set(job.vodId, fakeBotChat(job.vodId))
      if (job.kind === 'bot_chat_backfill') queuedBy.push(job)
    } else {
      job.step = steps[i + 1]!
      if (job.pauseNext || job.pauseBefore?.includes(job.step)) {
        job.state = 'paused'
        job.pauseNext = false
        log(job, `Paused before ${job.step}`, 'warning')
      } else log(job, `Step ${job.step} started`)
    }
  }
  // Like the worker's backfill: one bot_chat run per VOD without bot chat, queued by the backfill.
  for (const parent of queuedBy) {
    const ids = [...vods.keys()].filter((id) => !botChats.has(id)).slice(0, 4)
    for (const vodId of ids.length ? ids : ['2312345678', '2311111111']) {
      const child = add('bot_chat', vodId, 'queued', 0, 0, { parentId: parent.id, payload: { backfill: true }, actor: childActor(parent) })
      log(parent, `queued bot chat for ${vodId}: job ${child.id}`)
    }
  }
}

/** GET /api/v2/jobs' shape (vex-platform JobOut); inside, the mock keeps v1's names. */
const v2Job = (j: Job) => {
  const finished = ['done', 'failed', 'cancelled'].includes(j.state)
  return {
    id: j.id, kind: j.kind, subject: j.vodId ? `vod:${j.vodId}` : null, scope: null, parent_id: j.parentId ?? null,
    state: j.state === 'done' ? 'succeeded' : j.state, step: j.step, steps: KINDS[j.kind]!.steps, payload: j.payload,
    attempts: j.attempts, last_error: j.lastError, not_before: j.notBefore, pause_before: j.pauseBefore, pause_next: j.pauseNext,
    cancel_requested: j.cancelRequested, actor: j.actor, created_at: j.createdAt, updated_at: j.updatedAt,
    dismissed_at: j.dismissedAt ?? null,
    started_at: j.state === 'queued' && j.attempts <= 1 ? null : j.createdAt, finished_at: finished ? j.updatedAt : null,
  }
}
const v2State = (s: string): State => (s === 'succeeded' ? 'done' : (s as State))
const counts = () => Object.fromEntries(STATES.map((s) => [s, jobs.filter((j) => j.state === s && !j.dismissedAt).length]))

// ---- sessions ----
type User = { id: string; login: string; displayName: string; avatar: null; color: string }
const sessions = new Map<string, { csrf: string; expires: number; user: User | null }>()
const TWITCH_ADMIN: User = { id: '42', login: 'vexouluna', displayName: 'vexouLuna', avatar: null, color: '#9146FF' }
const COOKIE = 'archive_admin'
const failures: number[] = []

function sessionOf(req: IncomingMessage) {
  const m = /(?:^|;\s*)archive_admin=([^;]+)/.exec(req.headers.cookie ?? '')
  const s = m ? sessions.get(m[1]!) : undefined
  return s && s.expires > Date.now() ? { token: m![1]!, ...s } : null
}

// ---- a fake vex-auth: its session, /v2/me and /v2/codes, and the codes the worker takes back ----
// /login signs in the fake admin (id 42), or a plain viewer with ?as=viewer or MOCK_ACCOUNT=viewer.
const VIEWER: User = { id: '7', login: 'viewer', displayName: 'viewer', avatar: null, color: '#1E90FF' }
const AUTH_COOKIE = 'mock_auth'
const authSessions = new Map<string, { csrf: string; user: User }>()
const authCodes = new Map<string, { user: User; expires: number }>()
/** The archive's client id there (the worker's ARCHIVE_ADMIN_AUTH_CLIENT_ID). */
const ARCHIVE_CLIENT_ID = 'vods-admin'

function authSessionOf(req: IncomingMessage) {
  const m = /(?:^|;\s*)mock_auth=([^;]+)/.exec(req.headers.cookie ?? '')
  const s = m ? authSessions.get(m[1]!) : undefined
  return s ? { token: m![1]!, ...s } : null
}

function newSession(user: User | null) {
  const token = randomBytes(24).toString('hex')
  sessions.set(token, { csrf: randomBytes(16).toString('hex'), expires: Date.now() + 8 * 3600_000, user })
  return token
}
const sessionCookie = (token: string) => `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`
const sessionJson = (s: ReturnType<typeof sessionOf>) => ({
  authenticated: !!s, csrf: s?.csrf ?? null, expiresAt: s ? new Date(s.expires).toISOString() : null,
  passwordLogin: true, twitchLogin: true, user: s?.user ?? null,
})

/** The body as sent, for routes that don't take JSON (a tag's SVG). */
const rawBodies = new WeakMap<IncomingMessage, string>()
async function body(req: IncomingMessage): Promise<Record<string, unknown>> {
  let raw = ''
  for await (const chunk of req) raw += chunk
  rawBodies.set(req, raw)
  if (!/json/.test(req.headers['content-type'] ?? 'json')) return {}
  try {
    return raw ? JSON.parse(raw) : {}
  } catch {
    return {}
  }
}

// ---- the preview's server files (twitch-archive's api_v2_media.py): one lease for the whole server ----
// Every VOD "has" the file at VODS_MOCK_MEDIA (an MP4 on this machine), as its source and its censored file; without
// it, none has a file, as after a job's cleanup.
const MEDIA_TTL = 30_000
let mediaLease: { id: string; holder: Json; acquired: number; beat: number } | null = null
const mediaFile = () => {
  const path = process.env.VODS_MOCK_MEDIA
  try {
    return path ? { path, size: statSync(path).size, mtime: statSync(path).mtime.toISOString() } : null
  } catch {
    return null
  }
}
const freshLease = () => (mediaLease && Date.now() - mediaLease.beat < MEDIA_TTL ? mediaLease : null)
const holderJson = (l: NonNullable<typeof mediaLease>, mine: string | null) => ({
  ...l.holder, acquired_at: new Date(l.acquired).toISOString(), heartbeat_at: new Date(l.beat).toISOString(), yours: l.id === mine,
})
function browserOf(ua = ''): string {
  const name = [['Edg/', 'Edge'], ['OPR/', 'Opera'], ['Firefox/', 'Firefox'], ['Chrome/', 'Chrome'], ['Safari/', 'Safari']].find(([k]) => ua.includes(k!))?.[1] ?? 'A browser'
  const os = [['iPhone', 'iOS'], ['iPad', 'iOS'], ['Android', 'Android'], ['Windows', 'Windows'], ['Mac OS X', 'macOS'], ['Linux', 'Linux']].find(([k]) => ua.includes(k!))?.[1]
  return os ? `${name} on ${os}` : name
}

function send(res: ServerResponse, status: number, data?: unknown, headers: Record<string, string> = {}) {
  res.writeHead(status, { 'content-type': 'application/json', ...headers })
  res.end(data === undefined ? undefined : JSON.stringify(data))
}
const fail = (res: ServerResponse, status: number, msg: string) => send(res, status, { error: true, msg })
/** vex-platform's errors: RFC 9457 problem details. */
const problem = (res: ServerResponse, status: number, code: string, detail: string, errors?: Record<string, unknown>[], extra: Record<string, unknown> = {}) =>
  send(res, status, { type: 'about:blank', title: code, status, detail, code, ...(errors ? { errors } : {}), ...extra }, { 'content-type': 'application/problem+json' })
const ok = (res: ServerResponse, msg: string, job?: Job) => send(res, 200, { error: false, msg, jobId: job?.id })

// ---- the thumbnail template, in memory (the worker's default to start with) ----
const THUMB_FIELDS = ['part', 'total', 'games', 'label', 'title', 'date', 'channel']
let thumbSaved = false
let thumbTemplate: Json = {
  at: 0.25,
  lines: [
    { text: '{label}', x: 0.04, y: 0.06, align: 'left', size: 0.07, color: '#ffffff', box: '#9146ff' },
    { text: 'PART {part}/{total}', x: 0.96, y: 0.06, align: 'right', size: 0.07, color: '#ffffff', box: '#000000' },
    { text: '{games}', x: 0.5, y: 0.8, align: 'center', size: 0.08, color: '#ffffff', box: '#000000' },
  ],
}
/** The template as the worker would keep it, or what it would say is wrong (a shorter check than thumbnails.py). */
function thumbProblem(raw: unknown): Json | string {
  const t = raw as Json | null
  if (!t || typeof t !== 'object' || !Array.isArray(t.lines)) return 'the template must be an object with at and lines'
  if (!(typeof t.at === 'number' && t.at >= 0 && t.at <= 1)) return 'at must be a number from 0 to 1'
  if (t.lines.length > 8) return 'lines must be a list of at most 8'
  for (const [i, l] of (t.lines as Json[]).entries()) {
    const text = String(l.text ?? '')
    if (!text.trim() || text.length > 120) return `line ${i + 1}: text must be 1 to 120 characters on one line`
    const unknown = [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!).find((f) => !THUMB_FIELDS.includes(f))
    if (unknown) return `line ${i + 1}: unknown field {${unknown}}`
  }
  return t
}
const xmlText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
function thumbSvg(t: Json, values: Record<string, string | number>): string {
  const lines = (t.lines as Json[]).map((l) => {
    const text = String(l.text).replace(/\{(\w+)\}/g, (_m, f: string) => String(values[f] ?? '')).trim()
    if (!text) return ''
    const size = Number(l.size) * 720, x = Number(l.x) * 1280, y = Number(l.y) * 720
    const anchor = { left: 'start', center: 'middle', right: 'end' }[String(l.align)] ?? 'start'
    const w = text.length * size * 0.62, left = anchor === 'start' ? x : anchor === 'end' ? x - w : x - w / 2
    const box = l.box ? `<rect x="${left - size / 4}" y="${y - size / 4}" width="${w + size / 2}" height="${size * 1.5}" fill="${l.box}" fill-opacity="0.85"/>` : ''
    return `${box}<text x="${x}" y="${y + size}" font-size="${size}" font-family="DejaVu Sans, sans-serif" font-weight="bold" text-anchor="${anchor}" fill="${l.color}"${l.box ? '' : ' stroke="black" stroke-width="2"'}>${xmlText(text)}</text>`
  })
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1280 720"><rect width="1280" height="720" fill="#1b2130"/>${lines.join('')}</svg>`
}

// ---- the censor song library, in memory (one song to start with) ----
const songs = new Map<string, Json>([
  ['song-0a1b2c3d4e5f', { id: 'song-0a1b2c3d4e5f', name: 'Elevator music', duration_seconds: 94.2, size_bytes: 1_532_000, created_at: '2026-11-10T18:00:00Z', created_by: 'vexouluna' }],
])
/** Two seconds of a quiet 440 Hz tone, as a WAV: what every mock song plays. */
function toneWav(): Buffer {
  const rate = 8000
  const n = rate * 2
  const buf = Buffer.alloc(44 + n * 2)
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16)
  buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22); buf.writeUInt32LE(rate, 24); buf.writeUInt32LE(rate * 2, 28)
  buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40)
  for (let i = 0; i < n; i++) buf.writeInt16LE(Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 3000), 44 + i * 2)
  return buf
}

// ---- VODs: real ones from the public archive API, edited in memory ----
type Json = Record<string, any>
const vods = new Map<string, Json>()
const deleted = new Set<string>()
const locked = new Set<string>()
/** vods.bot_chat, set when a mock bot_chat job finishes. */
const botChats = new Map<string, Json>()
function fakeBotChat(vodId: string): Json {
  const now = Date.now()
  const odd = Number(vodId.slice(-1)) % 2 === 1
  return {
    fetched_at: new Date(now).toISOString(),
    keyed: odd,
    rows: 1000 + (Number(vodId.slice(-4)) % 5000),
    coverage: { gaps: odd ? [] : [{ from: now - 3_600_000, to: now - 3_540_000, reason: 'reconnect' }] },
  }
}
const emoteRows = new Map<string, Json | null>()
/** vods.hidden: the mock's public API answers 404 for these. */
const hidden = new Set<string>()
/** Games rows edited in the mock, by VOD id (the rest come from the public API). */
const audit: Json[] = []
// Fake viewer reports of chat messages, newest first (GET /api/v2/chat-reports).
const chatReports = (() => {
  const now = Date.now()
  const rows: { who: [string, string | null, string]; vod: string; at: number; reason: string; note: string | null; text: string; ip: string | null; ago: number }[] = [
    { who: ['login:spammer99', '1001', 'Spammer99'], vod: '2703890458', at: 2110.4, reason: 'spam', note: 'same link every minute', text: 'buy followers at example dot com', ip: '203.0.113.9', ago: 3 },
    { who: ['login:spammer99', '1001', 'Spammer99'], vod: '2703890458', at: 2230, reason: 'spam', note: null, text: 'buy followers at example dot com', ip: '198.51.100.4', ago: 20 },
    { who: ['login:grumpy_gus', '1002', 'Grumpy_Gus'], vod: '2703890458', at: 5504.8, reason: 'harassment', note: 'keeps targeting one chatter', text: 'nobody wants you here', ip: '203.0.113.9', ago: 90 },
    { who: ['login:spammer99', '1001', 'Spammer99'], vod: '2698001122', at: 612, reason: 'spam', note: null, text: 'free skins', ip: null, ago: 24 * 100 },
    { who: ['name:ケーキちゃん', null, 'ケーキちゃん'], vod: '2698001122', at: 9020, reason: 'other', note: 'not sure this is allowed', text: 'spoilers for the ending of the game', ip: '192.0.2.77', ago: 60 * 24 * 2 },
  ]
  return rows.map((r, i) => ({
    id: rows.length - i, vod_id: r.vod, offset_seconds: r.at, source: i % 2 ? 'bot' : 'replay', message_id: `mock-${i}`,
    user_key: r.who[0], user_id: r.who[1], user_login: r.who[0].startsWith('login:') ? r.who[0].slice(6) : null, display_name: r.who[2],
    message_text: r.text, reason: r.reason, note: r.note, reporter_ip: r.ip, ip_purged: r.ip === null,
    created_at: new Date(now - r.ago * 60_000).toISOString(),
  }))
})()
let auditId = 0
// The linked ad-free Twitch account (never a token: the worker keeps that) and device flows by id → polls so far.
let viewer: { login: string; method: 'device' | 'paste'; connectedAt: string } | null = null
const viewerFlows = new Map<string, number>()
let viewerFlowSeq = 0
/** A request body for the audit log: a pasted token never lands there (the worker logs only who it belonged to). */
const redact = (b: Json): Json => ('token' in b ? { ...b, token: '(redacted)' } : b)
const viewerStatus = () => ({
  linked: !!viewer, valid: !!viewer, error: null, login: viewer?.login ?? null, userId: viewer ? '38656648' : null,
  clientId: viewer ? 'mock-client' : null, method: viewer?.method ?? null, connectedAt: viewer?.connectedAt ?? null,
  expiresAt: null, checkedAt: new Date().toISOString(),
})

async function publicJson(api: string, path: string): Promise<unknown> {
  const res = await fetch(`${api}${path}`)
  if (!res.ok) throw new Error(`public API ${res.status}`)
  return res.json()
}

async function mockLive(api: string, res: ServerResponse) {
  try {
    const { vod } = (await publicJson(api, '/v1/status')) as { vod: Json | null }
    const startedAt = new Date(Date.now() - 83 * 60_000).toISOString()
    const game = { name: 'Celeste', gameId: '504461', image: null, imageTemplate: 'https://static-cdn.jtvnw.net/ttv-boxart/504461-{width}x{height}.jpg' }
    send(res, 200, { live: true, stream: { id: '1', started_at: startedAt, title: 'Mock stream: strawberries all the way down', game }, vod })
  } catch (e) {
    send(res, 502, { name: 'BadGateway', message: String(e), code: 502 })
  }
}
async function mockFullyCut(api: string, id: string, res: ServerResponse) {
  try {
    const vod = (await publicJson(api, `/vods/${encodeURIComponent(id)}`)) as Json
    // The reason set on Manage, as the archive's public JSON carries it (only when there is one).
    const reason = vods.get(id)?.cut_reason
    const chapters = ((vod.chapters ?? []) as Json[]).map((c) => ({ ...c, restricted: true }))
    send(res, 200, { ...vod, chapters, ...(reason ? { cut_reason: reason } : {}) })
  } catch (e) {
    send(res, 404, { name: 'NotFound', message: String(e), code: 404 })
  }
}

/** The list's `firstLiveAt` / `lastLiveAt` filters (vexouLuna/twitch-archive#57) until the public API has them: the
 * rest of the query from the public API, unpaged, then filtered and paged here. A regular VOD's are its createdAt. */
async function liveFiltered(api: string, rawUrl: string, res: ServerResponse) {
  const url = new URL(rawUrl, 'http://x')
  const range = { firstLiveAt: {} as Record<string, number>, lastLiveAt: {} as Record<string, number> }
  const rest = new URLSearchParams()
  for (const [k, v] of url.searchParams) {
    const m = /^(firstLiveAt|lastLiveAt)\[(\$gte|\$lt)\]$/.exec(k)
    if (m) range[m[1] as keyof typeof range][m[2]!] = Date.parse(v)
    else if (k !== '$limit' && k !== '$skip') rest.append(k, v)
  }
  const limit = Number(url.searchParams.get('$limit') ?? 20)
  const skip = Number(url.searchParams.get('$skip') ?? 0)
  rest.set('$limit', '500')
  try {
    const all = ((await publicJson(api, `/vods?${rest}`)) as { data: Json[] }).data
    const at = (v: Json, f: keyof typeof range) => Date.parse(((v.synthetic as Json | null)?.[f] as string) ?? (v.createdAt as string))
    const inRange = (v: Json, f: keyof typeof range) =>
      (range[f].$gte == null || at(v, f) >= range[f].$gte) && (range[f].$lt == null || at(v, f) < range[f].$lt)
    const found = all.filter((v) => inRange(v, 'firstLiveAt') && inRange(v, 'lastLiveAt'))
    return send(res, 200, { total: found.length, limit, skip, data: found.slice(skip, skip + limit) })
  } catch (e) {
    return send(res, 502, { name: 'BadGateway', message: String(e), code: 502 })
  }
}

// What the worker's YouTube calls spent today: an upload is 1600 units, so a few uploads show.
function quotaJson() {
  const now = new Date()
  const pacific = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }))
  const reset = new Date(now.getTime() + (24 * 3600_000 - (pacific.getHours() * 3600 + pacific.getMinutes() * 60 + pacific.getSeconds()) * 1000))
  return { used: 3 * 1600 + 4 * 50 + 9, limit: 10_000, resetsAt: reset.toISOString(), calls: { 'videos.insert': 3, 'videos.update': 4, 'videos.list': 6, 'channels.list': 3 } }
}

// The worker's YouTube check (GET /admin/youtube/videos), over the newest VODs with uploads and their best copy: the newest has its last
// part removed, the next was cut short in Studio and the third is blocked in two countries; the rest are whole.
let ytCheck: Json | null = null
async function youtubeCheckJson(api: string): Promise<Json> {
  const { page } = await listVods(api, new URLSearchParams({ limit: '30' }), null)
  const uploaded = page.filter((v) => ((v.youtube as Json[] | undefined) ?? []).length > 0)
  const reports = uploaded.map((v, n) => {
    const seconds = durOf(v)
    const issues: Json[] = []
    const byType = new Map<string, Json[]>()
    for (const u of (v.youtube as Json[]) ?? []) byType.set(u.type ?? 'vod', [...(byType.get(u.type ?? 'vod') ?? []), u])
    const copies = [...byType].map(([type, parts]) => {
      parts.sort((x, y) => x.part - y.part)
      const held = parts.reduce((sum, u) => sum + (Number(u.duration) || seconds / parts.length), 0)
      return { type, parts, held }
    })
    const best = copies.reduce((x, y) => (y.held > x.held ? y : x))
    const last = best.parts[best.parts.length - 1]!
    if (n === 0) {
      const lost = Number(last.duration) || seconds / best.parts.length
      best.held -= lost
      issues.push({ kind: 'removed', severity: 'bad', detail: 'Not on YouTube any more: deleted, or not visible to the connected channel', type: best.type, part: last.part ?? 1, video: last.id })
      issues.push({ kind: 'incomplete', severity: 'bad', detail: `${Math.round(lost / 60)} min of the planned uploads isn't on YouTube`, type: best.type })
    } else if (n === 1) {
      best.held -= 754
      issues.push({ kind: 'shorter', severity: 'warn', detail: 'Cut on YouTube: 12:34 shorter than uploaded', type: best.type, part: last.part ?? 1, video: last.id })
    } else if (n === 2) {
      issues.push({ kind: 'blocked', severity: 'warn', detail: 'Blocked in 2 countries: DE, FR', type: best.type, part: best.parts[0]!.part ?? 1, video: best.parts[0]!.id })
    }
    const share = (held: number) => (seconds ? Math.min(1, Math.max(0, held) / seconds) : 0)
    return {
      id: String(v.id), title: v.title ?? null, createdAt: v.createdAt ?? null, seconds: Math.round(seconds), planned: Math.round(seconds), share: share(best.held),
      copies: copies.map((c) => ({ type: c.type, parts: c.parts.length, seconds: Math.round(Math.max(0, c.held)), gaps: 0, share: share(c.held) })),
      issues,
    }
  })
  const problems = reports.filter((r) => r.issues.length)
  const bad = problems.filter((r) => r.issues.some((i) => i.severity === 'bad')).length
  return {
    checkedAt: iso(), videos: uploaded.reduce((n, v) => n + (v.youtube as Json[]).length, 0), vods: reports.length,
    whole: reports.length - bad, bad, warn: problems.length - bad,
    seconds: reports.reduce((n, r) => n + r.seconds, 0), onYoutube: Math.round(reports.reduce((n, r) => n + r.share * r.seconds, 0)),
    problems,
  }
}

async function vodOf(api: string, id: string): Promise<Json | null> {
  if (!id || deleted.has(id)) return null
  const sv = await adopt(api, id)
  if (sv) return synthVod(sv)
  if (!vods.has(id)) {
    try {
      vods.set(id, (await publicJson(api, `/vods/${encodeURIComponent(id)}`)) as Json)
    } catch {
      return null
    }
  }
  return vods.get(id)!
}

// The channel's VODs still on Twitch (GET /admin/twitch/videos): the archive's newest few, plus some it doesn't have.
type TwitchVideo = { id: string; title: string; createdAt: string; duration: string; thumbnailUrl: string | null }
/** Twitch-only VODs added through POST /admin/twitch/import (the mock has no row for them). */
const imported = new Set<string>()
let twitchSeed: TwitchVideo[] | null = null
async function twitchVideos(api: string): Promise<TwitchVideo[]> {
  if (!twitchSeed) {
    const newest = ((await publicJson(api, '/vods?$limit=4&$sort[createdAt]=-1').catch(() => ({ data: [] }))) as { data: Json[] }).data
    for (const v of newest) vods.set(String(v.id), v)
    const latest = Date.parse(newest[0]?.createdAt ?? iso(3 * 86_400_000))
    const base = Math.max(...newest.map((v) => Number(v.id)).filter(Number.isFinite), 2300000000)
    const fresh = [3, 2, 1].map((n) => ({
      id: String(base + n * 1013), title: `Not archived yet #${n}`, createdAt: new Date(latest + n * 86_400_000).toISOString(),
      duration: hms(3600 * (2 + n) + 754), thumbnailUrl: null,
    }))
    twitchSeed = [...fresh, ...newest.map((v) => ({
      id: String(v.id), title: String(v.title ?? ''), createdAt: String(v.createdAt), duration: String(v.duration),
      thumbnailUrl: (v.thumbnail_url as string | null) ?? null,
    }))]
  }
  return twitchSeed.filter((v) => !deleted.has(v.id))
}

// Synthetic VODs: windows of real ones, placed on their own timeline.
type Synth = {
  id: string; title: string | null; supersedes: boolean; tags: string[]; created_at: string | null; made_at: string; changed_at: string; segments: Json[]
  cut_reason?: string | null; thumbnail_url?: string | null
}
const synthetics = new Map<string, Synth>()
const synthLen = (sv: Synth) => sv.segments.reduce((n, g) => Math.max(n, g.at + g.end - g.start), 0)
// The games each follows ({game_ids}, or an older one's {game_id}): sent with a POST or PUT, its segments are every window
// of those games (`gameWindows`), but the mock doesn't keep them up to date afterwards.
const autos = new Map<string, Json>()
const keepAuto = (id: string, b: Json) => {
  if (b.auto) autos.set(id, b.auto as Json)
  else if ('auto' in b || 'segments' in b) autos.delete(id)
}
const followed = (auto: Json): string[] => (Array.isArray(auto.game_ids) ? auto.game_ids.map(String) : auto.game_id ? [String(auto.game_id)] : [])

/** Where the public archive's newest shown VODs play any of `games`, oldest first, as playthrough-candidates items: a
 * VOD's chapters of them less than a second apart (or with a merge's gap between) make one window, like the worker's.
 * Public chapters keep the legacy shape: `end` is the length. */
async function gameWindows(api: string, games: string[]): Promise<Json[]> {
  const recent = ((await publicJson(api, '/vods?$limit=50&$sort[createdAt]=-1')) as { data: Json[] }).data
  return recent
    .filter((v) => !hidden.has(String(v.id)) && !(v.tags as string[] | undefined)?.includes('compilation'))
    .sort((a, c) => Date.parse(a.createdAt) - Date.parse(c.createdAt))
    .flatMap((v) => {
      vods.set(String(v.id), v)
      const out: [number, number][] = []
      let reach: number | null = null
      for (const c of [...((v.chapters as Json[]) ?? [])].sort((a, c) => (Number(a.start) || 0) - (Number(c.start) || 0))) {
        const start = Number(c.start) || 0
        const end = Math.min(start + (Number(c.end) || 0), durOf(v) || Infinity)
        if (end <= start) continue
        if (c.kind === 'gap') reach = reach != null && start - reach < 1 ? Math.max(reach, end) : reach
        else if (c.restricted === true) reach = null
        else if (games.includes(String(c.gameId))) {
          const last = out[out.length - 1]
          if (last && reach != null && start - reach < 1) last[1] = Math.max(last[1], end)
          else out.push([start, end])
          reach = out[out.length - 1]![1]
        }
      }
      const label = String(v.createdAt).slice(0, 10)
      return out.map(([start, end]) => ({
        vod_id: String(v.id), title: v.title ?? null, created_at: v.createdAt, start, end, length: end - start, segment: { vod_id: String(v.id), start, end, label },
      }))
    })
}
type Problem = { status: number; code: string; error: string }
/** A body's segments from its `auto`, when it has one (the worker ignores the segments sent with it). */
async function withAuto(api: string, b: Json): Promise<Json | Problem> {
  if (!b.auto) return b
  const games = followed(b.auto as Json)
  if (!games.length) return { status: 422, code: 'invalid_synthetic', error: 'auto must be {"game_ids": ["<game id>", ...]}' }
  const windows = await gameWindows(api, games)
  if (!windows.length) return { status: 422, code: 'invalid_synthetic', error: `No VOD plays ${games.join(', ')}.` }
  return { ...b, segments: windows.map((w) => w.segment) }
}
/** A synthetic VOD the public archive has and the mock doesn't yet: its segments and, tagged compilation, the game most
 * of it plays as an older archive's {game_id} (the public API doesn't say what it follows). */
async function adopt(api: string, id: string): Promise<Synth | undefined> {
  if (synthetics.has(id) || deleted.has(id) || (vods.has(id) && !vods.get(id)!.synthetic)) return synthetics.get(id)
  const v = (await publicJson(api, `/vods/${encodeURIComponent(id)}`).catch(() => null)) as Json | null
  const segs = (v?.synthetic as Json | null)?.segments as Json[] | undefined
  if (v && !segs) vods.set(id, v)
  if (!v || !segs) return undefined
  const sv: Synth = {
    id, title: v.title ?? null, supersedes: !!v.synthetic.supersedes, tags: v.tags ?? [], created_at: v.createdAt ?? null,
    made_at: v.createdAt, changed_at: v.updatedAt ?? v.createdAt, thumbnail_url: v.thumbnail_url ?? null,
    segments: segs.map((g) => ({ vod_id: String(g.vodId), start: g.start, end: g.end, at: g.at, label: g.label ?? null, stream: String(g.stream) })),
  }
  for (const g of sv.segments) await vodOf(api, g.vod_id)
  synthetics.set(id, sv)
  const counts = new Map<string, number>()
  for (const c of (v.chapters as Json[]) ?? []) if (c.gameId) counts.set(String(c.gameId), (counts.get(String(c.gameId)) ?? 0) + (Number(c.end) || 0))
  const top = [...counts].sort((a, b) => b[1] - a[1])[0]
  if (top && sv.tags.includes('compilation')) autos.set(id, { game_id: top[0] })
  return sv
}
const syntheticView = (sv: Synth) => ({ ...sv, auto: autos.get(sv.id) ?? null, hidden: hidden.has(sv.id), duration: hms(synthLen(sv)) })
/** The synthetic VOD as /admin/vods/{id} and the v2 list show it. */
const synthVod = (sv: Synth): Json => ({
  id: sv.id, title: sv.title, createdAt: sv.created_at, duration: hms(synthLen(sv)), duration_seconds: synthLen(sv),
  thumbnail_url: sv.thumbnail_url ?? vods.get(sv.segments[0]?.vod_id ?? '')?.thumbnail_url ?? null, stream_id: null, tags: sv.tags,
  chapters: sv.segments.flatMap((g) =>
    ((vods.get(g.vod_id)?.chapters as Json[] | undefined) ?? []).flatMap((c) => {
      const from = Math.max(Number(c.start) || 0, g.start)
      const to = Math.min((Number(c.start) || 0) + (Number(c.end) || 0), g.end)
      return to > from ? [{ ...c, start: g.at + from - g.start, end: to - from }] : []
    }),
  ),
  youtube: [], drive: [],
  ...(sv.cut_reason ? { cut_reason: sv.cut_reason } : {}),
  synthetic: {
    supersedes: sv.supersedes, thumbnailUrl: sv.thumbnail_url ?? null,
    segments: sv.segments.map((g) => ({ vodId: g.vod_id, start: g.start, end: g.end, at: g.at, label: g.label })),
  },
})
/** Checks a POST or PUT body the way the worker does, filling start/end/at from the sources. */
async function buildSynthetic(api: string, id: string, b: Json, was: Synth | null): Promise<Synth | { status: number; code: string; error: string }> {
  const raw = Array.isArray(b.segments) ? (b.segments as Json[]) : []
  if (!raw.length) return { status: 422, code: 'invalid_synthetic', error: 'It needs at least one segment.' }
  const segments: Json[] = []
  let at = 0
  let first: Json | null = null
  for (const [i, g] of raw.entries()) {
    const src = await vodOf(api, String(g.vod_id ?? ''))
    if (!src) return { status: 404, code: 'vod_not_found', error: `Segment ${i + 1}: no VOD ${g.vod_id}.` }
    first ??= src
    const start = g.start ?? 0
    const end = g.end ?? durOf(src)
    if (end <= start) return { status: 422, code: 'invalid_synthetic', error: `Segment ${i + 1}: the end must come after the start.` }
    const place = g.at ?? at
    segments.push({ vod_id: String(src.id), start, end, at: place, label: g.label ?? null, ...(i > 0 && g.gap_label ? { gap_label: g.gap_label } : {}), stream: String(src.stream_id ?? src.id) })
    at = place + end - start
  }
  const now = iso()
  return {
    id, title: (b.title as string | null) ?? null, supersedes: !!b.supersedes, tags: (b.tags as string[]) ?? [],
    created_at: first!.createdAt ?? null, made_at: was?.made_at ?? now, changed_at: now, segments,
  }
}

async function listVods(api: string, sp: URLSearchParams, before: string | null) {
  const q = (sp.get('q') ?? '').trim()
  const limit = Math.min(Number(sp.get('limit')) || 30, 200)
  const want = sp.get('hidden')
  const beforeAt = before ? (await vodOf(api, before))?.createdAt : null
  const params = [`$limit=${limit + 1}`, '$sort[createdAt]=-1']
  if (beforeAt) params.push(`createdAt[$lt]=${encodeURIComponent(beforeAt)}`)
  let found: Json[]
  if (/^\d+$/.test(q)) {
    const one = await vodOf(api, q)
    found = one ? [one] : []
  } else {
    if (q) params.push(`title=${encodeURIComponent(q)}`)
    found = ((await publicJson(api, `/vods?${params.join('&')}`)) as { data: Json[] }).data
  }
  // Hidden VODs are gone from the public API: the mock adds back the ones it hid (on the first page).
  const extra = before ? [] : [...hidden].map((h) => vods.get(h)).filter((v): v is Json => !!v && !found.some((f) => String(f.id) === String(v.id)))
  const rows = [...found.map((v) => vods.get(String(v.id)) ?? v), ...extra]
    .filter((v) => !deleted.has(String(v.id)))
    .filter((v) => (want === 'true' ? hidden.has(String(v.id)) : want === 'false' ? !hidden.has(String(v.id)) : true))
    .filter((v) => !q || /^\d+$/.test(q) || String(v.title ?? '').toLowerCase().includes(q.toLowerCase()))
    .sort((a, c) => Date.parse(c.createdAt) - Date.parse(a.createdAt))
  const page = rows.slice(0, limit)
  return { page, more: found.length > limit && page.length > 0 }
}

const adminVod = (v: Json) => ({
  ...v,
  hidden: hidden.has(String(v.id)),
  chaptersLocked: locked.has(String(v.id)),
  botChat: botChats.get(String(v.id)) ?? null,
  splices: splicesOf(String(v.id)),
  censor: v.censor ?? [],
})

const hms = (s: number) => [Math.floor(s / 3600), Math.floor(s / 60) % 60, Math.floor(s % 60)].map((n) => String(n).padStart(2, '0')).join(':')
const secondsOf = (hhmmss: unknown) => String(hhmmss ?? '0').split(':').reduce((t, p) => t * 60 + Number(p), 0)

/** Same checks as the worker's vod_edits.chapters. */
function checkChapters(items: unknown, duration: number): Json[] {
  if (!Array.isArray(items)) throw new Error('chapters must be a list')
  let prevStart: number | null = null
  let prevEnd: number | null = null
  return items.map((c: Json, i) => {
    const where = `chapters[${i}]`
    const start = Number(c.start), length = Number(c.length)
    if (!(start >= 0)) throw new Error(`${where}.start must be a number of seconds >= 0`)
    if (!(length > 0)) throw new Error(`${where}.length must be a number of seconds > 0`)
    if (prevStart != null && start < prevStart) throw new Error(`${where} starts before chapters[${i - 1}]; sort chapters by start`)
    if (prevEnd != null && start < prevEnd - 0.001) throw new Error(`${where} starts at ${start}s, inside chapters[${i - 1}] (which ends at ${prevEnd}s)`)
    if (duration > 0 && start + length > duration + 1) throw new Error(`${where} ends at ${start + length}s, after the end of the VOD (${duration}s)`)
    prevStart = start
    prevEnd = start + length
    const t = (c.imageTemplate as string | null) ?? null
    return {
      gameId: c.gameId ?? null, name: c.name ?? null, image: t ? t.replace('{width}', '40').replace('{height}', '53') : null,
      imageTemplate: t, duration: hms(start), start, end: length, length, restricted: !!c.restricted,
      ...(c.kind === 'gap' ? { kind: 'gap' } : {}),
    }
  })
}

// ---- merges and splits (twitch-archive's splices.py, simplified: one upload type, no chat or games rows) ----
interface SpliceRow {
  id: number; kind: 'merge' | 'split'; vodId: string; otherId: string; offset: number; gap: number | null
  detail: Json; createdAt: string; undoneAt: string | null
  before: Record<string, Json | null>; after: Record<string, string>
}
const splices: SpliceRow[] = []
/** VODs whose rows a splice changed: the public side (`/backend/vods/:id`) answers these from here. */
const spliced = new Set<string>()
const GAP_NAME = 'Technical difficulties'
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const durOf = (v: Json) => Number(v.duration_seconds) || secondsOf(v.duration)
const setDur = (v: Json, s: number) => ((v.duration = hms(s)), (v.duration_seconds = s))
const chapterLen = (c: Json) => Number(c.length ?? c.end) || 0
const touches = (o: SpliceRow, sp: SpliceRow) => [o.vodId, o.otherId].some((x) => x === sp.vodId || x === sp.otherId)
const laterThan = (sp: SpliceRow) => splices.filter((o) => !o.undoneAt && o.id > sp.id && touches(o, sp))

function spliceJson(sp: SpliceRow) {
  const { before: _b, after: _a, ...rest } = sp
  return { ...rest, undoable: !sp.undoneAt && laterThan(sp).length === 0 }
}
const splicesOf = (id: string) => splices.filter((sp) => sp.vodId === id || sp.otherId === id).map(spliceJson)
const played = (v: Json) => (((v.youtube as Json[]) ?? []).some((u) => u.type === 'live') ? 'live' : 'vod')

/** Where each part of the played type ends, in VOD time (the site's model: delay at the start, cuts skipped). */
function partEnds(v: Json): { at: number; from: number; to: number }[] {
  const type = played(v)
  const parts = ((v.youtube as Json[]) ?? []).filter((u) => u.type === type).sort((a, b) => a.part - b.part)
  const cuts = ((v.chapters as Json[]) ?? []).filter((c) => c.restricted).map((c) => ({ start: Number(c.start), end: Number(c.start) + chapterLen(c) }))
  const total = parts.reduce((t, u) => t + (Number(u.duration) || 0), 0)
  const delay = Math.max(0, durOf(v) - total - cuts.reduce((t, c) => t + c.end - c.start, 0))
  const out: { at: number; from: number; to: number }[] = []
  let u = 0
  for (const part of parts.slice(0, -1)) {
    u += Number(part.duration) || 0
    let t = u + delay
    for (const c of cuts) if (c.start < t - 0.5) t += c.end - c.start
    const cut = cuts.find((c) => Math.abs(c.start - t) < 1)
    out.push({ at: Math.round(t), from: Math.round(t), to: Math.round(cut ? cut.end : t) })
  }
  return out
}

function recordSplice(kind: SpliceRow['kind'], a: Json, b: Json, offset: number, gap: number | null, before: SpliceRow['before'], detail: Json = {}) {
  const sp: SpliceRow = {
    id: splices.length + 1, kind, vodId: String(a.id), otherId: String(b.id), offset, gap, detail: { offset, gap, ...detail },
    createdAt: iso(), undoneAt: null, before, after: { [a.id]: JSON.stringify(a), [b.id]: JSON.stringify(b) },
  }
  splices.push(sp)
  spliced.add(String(a.id))
  spliced.add(String(b.id))
  locked.add(String(a.id))
  return sp
}

const spliceError = (status: number, msg: string, extra: Json = {}) => Object.assign(new Error(msg), { status, extra })

function mergeVods(a: Json, b: Json, gapIn: unknown) {
  if (a.id === b.id) throw spliceError(400, 'A VOD cannot be merged with itself')
  if (a.merged_into || b.merged_into) throw spliceError(409, `${a.merged_into ? a.id : b.id} is already merged into another VOD`)
  if (Date.parse(b.createdAt) < Date.parse(a.createdAt)) throw spliceError(409, `${b.id} started before ${a.id}; merge the later VOD into the earlier one`)
  const aDur = durOf(a)
  const measured = Math.round((Date.parse(b.createdAt) - Date.parse(a.createdAt)) / 1000) - aDur
  if (gapIn == null && measured < 0) throw spliceError(409, `The VODs overlap by ${-measured}s; pass gap to set the real one`)
  const gap = gapIn == null ? measured : Number(gapIn)
  if (!(gap >= 0) || !Number.isInteger(gap)) throw spliceError(400, 'gap must be a whole number of seconds >= 0')
  const before = { [a.id]: clone(a), [b.id]: clone(b) }
  const offset = aDur + gap
  const shift = (c: Json) => ({ ...c, start: Number(c.start) + offset })
  const gapChapter = gap > 0 ? [{ name: GAP_NAME, gameId: null, image: null, imageTemplate: null, duration: hms(aDur), start: aDur, end: gap, length: gap, restricted: true, kind: 'gap' }] : []
  a.chapters = [...((a.chapters as Json[]) ?? []), ...gapChapter, ...((b.chapters as Json[]) ?? []).map(shift)]
  const count: Record<string, number> = {}
  a.youtube = [...((a.youtube as Json[]) ?? []), ...((b.youtube as Json[]) ?? [])].map((u) => ({ ...u, part: (count[u.type] = (count[u.type] ?? 0) + 1) }))
  a.drive = [...((a.drive as Json[]) ?? []), ...((b.drive as Json[]) ?? [])]
  setDur(a, offset + durOf(b))
  Object.assign(b, { chapters: [], youtube: [], drive: [], merged_into: { id: a.id, offset } })
  return recordSplice('merge', a, b, offset, gap, before, { playedType: played(a) })
}

function splitVod(a: Json, at: number) {
  if (a.merged_into) throw spliceError(409, `${a.id} is already merged into ${a.merged_into.id}`)
  const join = splices.findLast((sp) => sp.kind === 'merge' && !sp.undoneAt && sp.vodId === a.id && at >= sp.offset - (sp.gap ?? 0) - 2 && at <= sp.offset + 2)
  if (join) return { undid: undo(join, false) }
  const ends = partEnds(a)
  const hit = ends.find((p) => at >= p.from - 2 && at <= p.to + 2)
  if (!hit) {
    const validPoints = [...ends].sort((x, y) => Math.abs(x.at - at) - Math.abs(y.at - at)).slice(0, 4)
    throw spliceError(409, `${hms(at)} is inside an upload; split where one part ends and the next starts`, { validPoints })
  }
  const cut = Math.round(at)
  let n = 2
  while (vods.has(`${a.id}-${n}`) && !deleted.has(`${a.id}-${n}`)) n++
  const id = `${a.id}-${n}`
  const before: Record<string, Json | null> = { [a.id]: clone(a), [id]: null }
  const type = played(a)
  const parts = ((a.youtube as Json[]) ?? []).filter((u) => u.type === type)
  const idx = ends.indexOf(hit) + 1
  const b: Json = {
    ...clone(a), id, createdAt: new Date(Date.parse(a.createdAt) + cut * 1000).toISOString(),
    chapters: ((a.chapters as Json[]) ?? []).filter((c) => Number(c.start) + chapterLen(c) > cut).map((c) => {
      const start = Math.max(0, Number(c.start) - cut)
      const length = Number(c.start) + chapterLen(c) - cut - start
      return { ...c, start, end: length, length }
    }),
    youtube: parts.slice(idx).map((u, i) => ({ ...u, part: i + 1 })), drive: [],
  }
  setDur(b, durOf(a) - cut)
  a.chapters = ((a.chapters as Json[]) ?? []).filter((c) => Number(c.start) < cut).map((c) => {
    const length = Math.min(chapterLen(c), cut - Number(c.start))
    return { ...c, end: length, length }
  })
  a.youtube = parts.slice(0, idx)
  setDur(a, cut)
  vods.set(id, b)
  deleted.delete(id)
  return { splice: recordSplice('split', a, b, cut, null, before), newVodId: id }
}

function undo(sp: SpliceRow, force: boolean) {
  const later = laterThan(sp).at(-1)
  if (later) throw spliceError(409, `${later.vodId} was ${later.kind === 'merge' ? 'merged with' : 'split into'} ${later.otherId} since (splice ${later.id}); undo that first`)
  const edited = Object.entries(sp.after).flatMap(([id, was]) => {
    const now = vods.get(id)
    if (!now) return []
    const old = JSON.parse(was) as Json
    return ['title', 'chapters', 'youtube', 'duration'].filter((k) => JSON.stringify(now[k]) !== JSON.stringify(old[k])).map((k) => `${id}.${k}`)
  })
  if (edited.length && !force)
    throw spliceError(409, `Edited since the ${sp.kind}: ${edited.join(', ')}. Undoing it restores the rows as they were before, losing those edits; pass force to do it anyway`, { edited })
  for (const [id, row] of Object.entries(sp.before)) {
    if (row) vods.set(id, clone(row))
    else deleted.add(id)
  }
  sp.undoneAt = iso()
  return spliceJson(sp)
}

// ---- runtime settings (the worker's runtime_settings.ENTRIES) ----
interface SettingSpec { key: string; type: string; group: string; applies: string; help: string; default: unknown; min?: number; max?: number; options?: string[] }
const SETTINGS: SettingSpec[] = [
  { key: 'vod_download', type: 'bool', group: 'Capture', applies: 'now', help: "Archive every stream's Twitch VOD", default: true },
  { key: 'chat_download', type: 'bool', group: 'Capture', applies: 'next job', help: 'Save the chat replay', default: true },
  { key: 'live_record', type: 'bool', group: 'Capture', applies: 'now', help: 'Record the live stream itself', default: true },
  { key: 'multi_track', type: 'bool', group: 'Capture', applies: 'now', help: 'Upload both the VOD copy and the live copy', default: false },
  { key: 'monitor_interval_seconds', type: 'int', group: 'Capture', applies: 'now', help: 'How often Twitch is checked for a live stream', default: 60, min: 5, max: 3600 },
  { key: 'youtube_upload', type: 'bool', group: 'YouTube', applies: 'next job', help: 'Upload to YouTube', default: true },
  { key: 'youtube_public', type: 'bool', group: 'YouTube', applies: 'next job', help: 'Public instead of unlisted (for the main copy)', default: false },
  { key: 'youtube_description', type: 'text', group: 'YouTube', applies: 'next job', help: 'Last line of every description', default: 'Archived by vods.vexoul.net' },
  { key: 'youtube_keepalive_hours', type: 'float', group: 'YouTube', applies: 'now', help: 'How often the YouTube token is refreshed (from the next refresh)', default: 72, min: 1, max: 720 },
  { key: 'restricted_games', type: 'list', group: 'Pipeline', applies: 'next job', help: 'Chapters of these games are left out of uploads', default: ['Music'] },
  { key: 'censor_descriptors', type: 'list', group: 'Pipeline', applies: 'next job', help: 'A game whose IGDB content descriptors or themes contain one of these pauses the job for a censor review before upload (empty: no check)', default: ['Sexual Content', 'Nudity'] },
  { key: 'censor_allow_games', type: 'list', group: 'Pipeline', applies: 'next job', help: 'Games uploaded without the IGDB check (restricted games are still cut)', default: [] },
  { key: 'split_duration', type: 'int', group: 'Pipeline', applies: 'next job', help: 'Maximum YouTube part length in seconds', default: 43200, min: 600, max: 43200 },
  { key: 'keep_hls', type: 'bool', group: 'Pipeline', applies: 'next job', help: 'Keep the HLS segments after upload', default: false },
  { key: 'keep_mp4', type: 'bool', group: 'Pipeline', applies: 'next job', help: 'Keep the MP4 after upload', default: false },
  { key: 'short_chapter_minutes', type: 'float', group: 'Pipeline', applies: 'next job', help: 'A chapter shorter than this many minutes (a mistaken category change) is merged into a neighbour when chapters are fetched; 0 = off', default: 5, min: 0, max: 120 },
  { key: 'short_chapter_merge', type: 'choice', options: ['following', 'previous'], group: 'Pipeline', applies: 'next job', help: 'Which neighbour takes a short chapter; the first or last chapter goes the other way', default: 'following' },
  { key: 'manual_steps', type: 'steps', group: 'Pipeline', applies: 'now', help: "Steps a job pauses before until resumed, per job kind (a job's own list wins)", default: {} },
  { key: 'runner_concurrency', type: 'int', group: 'Runner', applies: 'now', help: 'Jobs run at once', default: 2, min: 1, max: 16 },
  { key: 'max_attempts', type: 'int', group: 'Runner', applies: 'now', help: 'Tries of a failing step before its job fails', default: 3, min: 1, max: 10 },
]
const overrides = new Map<string, { value: unknown; updatedAt: string; updatedBy: string }>()
const settingsJson = () =>
  SETTINGS.map((e) => {
    const o = overrides.get(e.key)
    return {
      key: e.key, value: o ? o.value : e.default, default: e.default, overridden: !!o, type: e.type, group: e.group, applies: e.applies,
      help: e.help, min: e.min ?? null, max: e.max ?? null, updated_at: o?.updatedAt ?? null, updated_by: o?.updatedBy ?? null,
      ...(e.type === 'choice' ? { options: e.options } : {}),
      ...(e.type === 'steps' ? { choices: Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, v.steps])) } : {}),
    }
  })
function checkSetting(key: string, v: unknown): string | null {
  const e = SETTINGS.find((x) => x.key === key)
  if (!e) return `No setting ${key}`
  const range = (n: number) => ((e.min != null && n < e.min) || (e.max != null && n > e.max) ? `${key} must be between ${e.min} and ${e.max}` : null)
  switch (e.type) {
    case 'bool': return typeof v === 'boolean' ? null : `${key} must be true or false`
    case 'int': return typeof v === 'number' && Number.isInteger(v) ? range(v) : `${key} must be a whole number`
    case 'float': return typeof v === 'number' && Number.isFinite(v) ? range(v) : `${key} must be a number`
    case 'text': return typeof v === 'string' && v.length <= 500 ? null : `${key} must be text of at most 500 characters`
    case 'choice': return e.options?.includes(v as string) ? null : `${key} must be one of: ${e.options?.join(', ')}`
    case 'list': return Array.isArray(v) && v.every((x) => typeof x === 'string' && x.trim()) ? null : `${key} must be a list of names`
    case 'steps': {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return `${key} must map job kinds to lists of steps`
      for (const [kind, steps] of Object.entries(v as Json)) {
        if (!KINDS[kind]) return `Unknown job kind ${kind}`
        if (!Array.isArray(steps)) return `${key}.${kind} must be a list of steps`
        const bad = steps.find((x) => !KINDS[kind]!.steps.includes(x))
        if (bad) return `${kind} has no step ${bad}`
      }
      return null
    }
  }
  return null
}

// ---- site tags (docs/admin-api.md, "Site tags"); MOCK_SITE_TAGS=no answers 404, like an archive without them ----
interface SiteTag {
  name: string; label: string; drawn: boolean; color: string | null; width: number | null; height: number | null; rotate: number | null
  text: string | null; textColor: string | null; textSize: number | null; textX: number | null; textY: number | null; textRotate: number | null
  pattern: 'stripes' | 'checks' | null; patternColor: string | null; patternSize: number | null
  /** A home category (ADR 0005): its page and title; homeCard follows the page. */
  page: string | null; pageLabel: string | null; homeCard: boolean
}
const NO_TEXT = { text: null, textColor: null, textSize: null, textX: null, textY: null, textRotate: null, pattern: null, patternColor: null, patternSize: null }
const NO_PAGE = { page: null, pageLabel: null, homeCard: false }
const pageOf = (page: string, pageLabel: string) => ({ page, pageLabel, homeCard: true })
let siteTags: SiteTag[] = [
  { name: 'vods', label: 'VOD', drawn: false, color: null, width: null, height: null, rotate: null, ...NO_TEXT, ...pageOf('vods', 'VODs') },
  { name: 'new', label: 'new', drawn: true, color: 'var(--vods-tag-new)', width: null, height: null, rotate: null, ...NO_TEXT, ...NO_PAGE },
  { name: 'updated', label: 'updated', drawn: true, color: 'var(--vods-tag-updated)', width: null, height: null, rotate: null, ...NO_TEXT, ...NO_PAGE },
  { name: 'complete', label: 'complete', drawn: true, color: 'var(--vods-tag-complete)', width: null, height: null, rotate: null, ...NO_TEXT, ...NO_PAGE },
  { name: 'playthroughs', label: 'playthrough', drawn: false, color: null, width: null, height: null, rotate: null, ...NO_TEXT, ...pageOf('playthroughs', 'Playthroughs') },
  { name: 'compilation', label: 'auto-updating', drawn: false, color: null, width: null, height: null, rotate: null, ...NO_TEXT, ...NO_PAGE },
]
/** Cleaned SVGs by tag name, with the hash that versions their URL. */
const tagShapes = new Map<string, { svg: string; v: string }>()
let tagsChanged: { at: string; by: string } | null = null
/** The homepage cards in the archive's per-card shape; `homeCards` (the old `{kind, tag}`) is served alongside. */
let cards: Json[] = [{ id: 'c0', type: 'live' }, { id: 'c1', type: 'vods', tag: 'playthroughs', count: 2 }, { id: 'c2', type: 'games' }]
/** The archive's site_options.load: a tag card only while its tag is a home category (`vods` always). */
const shownCards = () => cards.filter((c) => c.type !== 'vods' || c.tag === 'vods' || siteTags.some((t) => t.name === c.tag && t.page))
const oldCards = (cs: Json[]) => cs.map((c) => (c.type === 'live' ? { kind: 'latest' } : c.type === 'games' ? { kind: 'games' } : { kind: c.count === 1 ? 'one' : 'tag', tag: c.tag }))
const newCards = (cs: Json[]) =>
  cs.map((c, i) => (c.kind === 'latest' ? { id: `c${i}`, type: 'live' } : c.kind === 'games' ? { id: `c${i}`, type: 'games' } : { id: `c${i}`, type: 'vods', tag: c.tag, count: c.kind === 'one' ? 1 : 2 }))
const optionsJson = (cs: Json[]) => ({ homeCards: oldCards(cs), cards: cs, playDefault })
let playDefault = 'segments'
let optionsChanged: { updatedAt: string | null; updatedBy: string | null } = { updatedAt: null, updatedBy: null }
const siteTagsOff = () => process.env.MOCK_SITE_TAGS === 'no'
const siteTagsJson = (admin: boolean) => ({
  tags: siteTags.map((t) => {
    const sh = tagShapes.get(t.name)
    return { ...t, shape: sh ? `v1/site/tags/${t.name}.svg?v=${sh.v}` : null }
  }),
  ...(admin ? { updatedAt: tagsChanged?.at ?? null, updatedBy: tagsChanged?.by ?? null } : {}),
})
function checkTags(list: unknown): SiteTag[] | string {
  if (!Array.isArray(list) || list.length > 32) return 'tags must be a list of at most 32'
  const seen = new Set<string>()
  const out: SiteTag[] = []
  for (const t of list as Json[]) {
    if (!t || typeof t.name !== 'string' || !TAG_NAME.test(t.name)) return `Bad tag name ${JSON.stringify(t?.name)}`
    if (seen.has(t.name)) return `${t.name} is listed twice`
    seen.add(t.name)
    if (typeof t.label !== 'string' || !t.label.trim() || t.label.length > 40) return `${t.name}: label must be 1–40 characters`
    if (typeof t.drawn !== 'boolean') return `${t.name}: drawn must be true or false`
    if (t.color != null && (typeof t.color !== 'string' || !isTagColor(t.color))) return `${t.name}: not a color the site takes`
    for (const k of ['width', 'height'] as const) {
      if (t[k] != null && !(Number.isInteger(t[k]) && t[k] >= 8 && t[k] <= 200)) return `${t.name}: ${k} must be 8–200`
    }
    if (t.rotate != null && !(Number.isInteger(t.rotate) && t.rotate >= -180 && t.rotate <= 180)) return `${t.name}: rotate must be -180 to 180`
    const text = t.text == null ? null : typeof t.text === 'string' ? t.text.trim() : undefined
    if (text === undefined || text === '' || (text && text.length > 24)) return `${t.name}: text must be 1–24 characters, or null`
    if (t.textColor != null && (typeof t.textColor !== 'string' || !isTagColor(t.textColor))) return `${t.name}: textColor is not a color the site takes`
    if (t.textSize != null && !(Number.isInteger(t.textSize) && t.textSize >= 6 && t.textSize <= 48)) return `${t.name}: textSize must be 6–48`
    for (const k of ['textX', 'textY'] as const) {
      if (t[k] != null && !(Number.isInteger(t[k]) && t[k] >= -100 && t[k] <= 100)) return `${t.name}: ${k} must be -100 to 100`
    }
    if (t.pattern != null && t.pattern !== 'stripes' && t.pattern !== 'checks') return `${t.name}: pattern must be stripes, checks or null`
    if (t.patternColor != null && (typeof t.patternColor !== 'string' || !isTagColor(t.patternColor))) return `${t.name}: patternColor is not a color the site takes`
    if (t.patternSize != null && !(Number.isInteger(t.patternSize) && t.patternSize >= 2 && t.patternSize <= 40)) return `${t.name}: patternSize must be 2–40`
    if (t.textRotate != null && !(Number.isInteger(t.textRotate) && t.textRotate >= -180 && t.textRotate <= 180)) return `${t.name}: textRotate must be -180 to 180`
    const pattern = t.pattern ? { pattern: t.pattern, patternColor: t.patternColor ?? null, patternSize: t.patternSize ?? null } : { pattern: null, patternColor: null, patternSize: null }
    const style = text ? { textColor: t.textColor ?? null, textSize: t.textSize ?? null, textX: t.textX ?? null, textY: t.textY ?? null, textRotate: t.textRotate ?? null } : NO_TEXT
    const page = typeof t.page === 'string' && t.page ? t.page : null
    if (page && (t.name === 'vods' ? page !== 'vods' : ['vods', 'live', 'youtube', 'games', 'manage', 'admin', 'playthrough'].includes(page))) return `${t.name}: page ${page} is the site's own`
    const type = page ? pageOf(page, String(t.pageLabel ?? page)) : NO_PAGE
    out.push({ name: t.name, label: t.label.trim(), drawn: t.drawn, color: t.color ?? null, width: t.width ?? null, height: t.height ?? null, rotate: t.rotate ?? null, ...style, text, ...pattern, ...type })
  }
  const gone = ['new', 'updated', 'compilation', 'vods'].find((name) => !seen.has(name))
  if (gone) return `${gone} is set automatically and can't be removed`
  return out
}
/**
 * A rough stand-in for the archive's SVG cleaning: refuses what that would strip (scripts, handlers, outside
 * references, entities, embedded images). The archive parses it and keeps an allow-list instead; see the contract.
 */
function cleanSvg(svg: string): string | null {
  const t = svg.trim()
  if (!/^(<\?xml[^>]*>\s*)?<svg[\s>]/i.test(t) || !/<\/svg>\s*$/i.test(t)) return null
  if (/<!(DOCTYPE|ENTITY)|<script|<foreignObject|<iframe|<image|\son\w+\s*=|javascript:|(?:xlink:)?href\s*=\s*["'](?!#)|url\(\s*["']?(?!#)|@import/i.test(t)) return null
  return t
}

// ---- storage: made-up folders under vods/ and live/ ----
interface Folder { area: 'vods' | 'live'; name: string; bytes: number; files: number; ageH: number }
const GB = 1024 ** 3
const folders: Folder[] = [
  { area: 'vods' as const, name: '2311111111', bytes: 18.4 * GB, files: 12, ageH: 3 },
  { area: 'vods' as const, name: '2309876543', bytes: 42.1 * GB, files: 31, ageH: 72 },
  { area: 'vods' as const, name: '9999999901', bytes: 7.2 * GB, files: 4, ageH: 400 },
  { area: 'live' as const, name: '318204917655', bytes: 23.9 * GB, files: 1804, ageH: 1 },
  { area: 'live' as const, name: '318100000001', bytes: 11.5 * GB, files: 902, ageH: 900 },
  { area: 'vods' as const, name: '2300000002', bytes: 512 * 1024 ** 2, files: 2, ageH: 1500 },
].map((f) => ({ ...f, bytes: Math.round(f.bytes) }))
/** Not finished yet: queued, running or paused. */
const isActive = (j: { state: State }) => j.state === 'queued' || j.state === 'running' || j.state === 'paused'
const activeJobsFor = (name: string) => jobs.filter((j) => j.vodId === name && isActive(j))
function storageJson() {
  const used = folders.reduce((t, f) => t + f.bytes, 0) + 120 * GB
  const job = (j: Job) => ({ id: j.id, kind: j.kind, state: j.state, step: j.step, updated_at: j.updatedAt })
  return {
    disk: { total: 500 * GB, used, free: 500 * GB - used },
    folders: folders.map((f) => {
      const known = vods.get(f.name)
      // Folders named 23… stand for VODs the archive has; the others are left over.
      const vod = f.area === 'vods' ? (known ? { id: String(known.id), title: known.title ?? null } : f.name.startsWith('23') ? { id: f.name, title: `Stream ${f.name}` } : null) : null
      const active = activeJobsFor(f.name)
      const last = jobs.filter((j) => j.vodId === f.name).sort((a, c) => c.id - a.id)[0] ?? null
      return {
        area: f.area, name: f.name, path: `${f.area}/${f.name}`, bytes: f.bytes, files: f.files, modified_at: iso(f.ageH * 3600_000),
        vod: vod ? { ...vod, hidden: hidden.has(f.name) } : null,
        jobs: { active: active.map(job), last: last ? job(last) : null },
        stale: !active.length && (!vod || !!(last && ['failed', 'cancelled'].includes(last.state))),
      }
    }),
    cache_seconds: 30,
  }
}

/**
 * The fake vex-auth. `MOCK_AUTH_CODES=<status>` makes POST /v2/codes answer that status instead (429, 409...), and
 * `MOCK_ADMIN_CODE=<status>` does the same for the worker's POST /admin/session {code} (503, 502...).
 */
async function fakeAuth(req: IncomingMessage, res: ServerResponse, url: URL) {
  const path = url.pathname
  const method = req.method ?? 'GET'
  const s = authSessionOf(req)
  if (path === '/login' && method === 'GET') {
    const user = (url.searchParams.get('as') ?? process.env.MOCK_ACCOUNT) === 'viewer' ? VIEWER : TWITCH_ADMIN
    const token = randomBytes(24).toString('hex')
    authSessions.set(token, { csrf: randomBytes(16).toString('hex'), user })
    let back = url.searchParams.get('return') ?? '/'
    if (!/^(\/(?!\/)|https?:\/\/(127\.0\.0\.1|localhost)[:/])/.test(back)) back = '/'
    res.writeHead(302, { location: back, 'set-cookie': `${AUTH_COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/` })
    return res.end()
  }
  if (path === '/v2/me' && method === 'GET') {
    if (!s) return problem(res, 401, 'signed_out', 'Not signed in')
    return send(res, 200, { ...s.user, csrf: s.csrf })
  }
  if ((path === '/v1/logout' || path === '/v2/logout') && method === 'POST') {
    if (s) authSessions.delete(s.token)
    res.writeHead(204, { 'set-cookie': `${AUTH_COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0` })
    return res.end()
  }
  if (path === '/v2/codes' && method === 'POST') {
    if (!s) return problem(res, 401, 'signed_out', 'Not signed in')
    if (req.headers['x-csrf-token'] !== s.csrf) return problem(res, 403, 'csrf', 'Missing or wrong X-CSRF-Token')
    const forced = Number(process.env.MOCK_AUTH_CODES)
    if (forced) return problem(res, forced, 'mock', `MOCK_AUTH_CODES=${forced}`)
    const { client_id } = await body(req)
    if (client_id !== ARCHIVE_CLIENT_ID) return problem(res, 400, 'unknown_client', `No client ${String(client_id)}`)
    const code = randomBytes(16).toString('hex')
    authCodes.set(code, { user: s.user, expires: Date.now() + 60_000 })
    return send(res, 200, { code })
  }
  // Watch progress isn't kept here: the site falls back to the browser's.
  return problem(res, 404, 'not_found', 'Not in the mock')
}

export function adminMock(base = '/backend-admin', publicApi = 'https://vods.vexoul.net/backend', authBase = '/auth-mock'): Plugin {
  return {
    name: 'vods-admin-mock',
    apply: 'serve',
    configureServer(server) {
      const timer = setInterval(advance, 2000)
      timer.unref()
      server.httpServer?.on('close', () => clearInterval(timer))
      // The public API reads the same rows: VODs a mock merge or split changed answer from here.
      server.middlewares.use('/backend', (req, res, next) => {
        const tagsPath = (req.url ?? '').split('?')[0]!
        if (tagsPath === '/v1/site/tags' && !siteTagsOff()) return send(res, 200, siteTagsJson(false))
        if (tagsPath === '/v1/site/options') return send(res, 200, optionsJson(shownCards()))
        // The public archive may predate ADR 0005 (no `vods` or `playthroughs` tags on its VODs): ask it what they
        // were then, the default list and `compilation`.
        if (tagsPath === '/vods') req.url = req.url!.replace(/([?&])\$tag=vods(&|$)/, '$1').replace(/([?&]\$tag=)playthroughs(&|$)/, '$1compilation$2')
        const shm = /^\/v1\/site\/tags\/([a-z0-9-]+)\.svg$/.exec(tagsPath)
        if (shm && !siteTagsOff()) {
          const sh = tagShapes.get(shm[1]!)
          if (!sh) return send(res, 404, { name: 'NotFound', message: 'No shape', code: 404 })
          res.writeHead(200, {
            'content-type': 'image/svg+xml', 'x-content-type-options': 'nosniff', 'cache-control': 'public, max-age=31536000, immutable',
            'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
          })
          return res.end(sh.svg)
        }
        // MOCK_LIVE=yes: the channel is live, recording into the latest VOD. MOCK_FULLY_CUT=<vod id>: every chapter of
        // that VOD is cut from the uploads. Both only to try those pages without waiting for the real thing.
        if (tagsPath === '/v1/status' && process.env.MOCK_LIVE === 'yes') return void mockLive(publicApi, res)
        if (process.env.MOCK_FULLY_CUT && tagsPath === `/vods/${process.env.MOCK_FULLY_CUT}`) return void mockFullyCut(publicApi, process.env.MOCK_FULLY_CUT!, res)
        if (tagsPath === '/vods' && /[?&](first|last)LiveAt%5B|[?&](first|last)LiveAt\[/.test(req.url ?? '')) return liveFiltered(publicApi, req.url!, res)
        const pm = /^\/vods\/([^/?]+)(?:\?.*)?$/.exec(req.url ?? '')
        const id = pm ? decodeURIComponent(pm[1]!) : ''
        if (pm && hidden.has(id)) return send(res, 404, { name: 'NotFound', message: `Nothing has the id '${id}'`, code: 404 })
        if (!pm || !spliced.has(id)) return next()
        if (deleted.has(id)) return send(res, 404, { name: 'NotFound', message: `Nothing has the id '${id}'`, code: 404 })
        const { chaptersLocked: _c, botChat: _b, splices: _s, hidden: _h, ...pub } = adminVod(vods.get(id)!)
        return send(res, 200, pub)
      })
      server.middlewares.use(authBase, (req, res) => void fakeAuth(req, res, new URL(req.url ?? '/', 'http://x')))
      server.middlewares.use(base, async (req, res) => {
        const url = new URL(req.url ?? '/', 'http://x')
        // The dashboard's /api/v2 VOD writes are answered by the /admin handlers below (v1's names inside); `v2` makes
        // those answer in v2's shape.
        const v2 = /^\/api\/v2\/vods\/([^/]+)\/(games|chapters|youtube|drive|censor|youtube\/delete|rearchive|emotes)$/.exec(url.pathname)
        let path = v2 ? `/admin/vods/${v2[1]}/${v2[2]}` : url.pathname
        const method = req.method ?? 'GET'
        const s = sessionOf(req)

        if (path === '/admin/session') {
          if (method === 'GET') return send(res, 200, sessionJson(s))
          if (method === 'POST') {
            const sent = await body(req)
            // A vex-auth code (the quiet admin check): the fake admin gets a session, anyone else {admin: false}.
            if (typeof sent.code === 'string') {
              const forced = Number(process.env.MOCK_ADMIN_CODE)
              if (forced) return problem(res, forced, forced === 503 ? 'unavailable' : 'misconfigured', `MOCK_ADMIN_CODE=${forced}`)
              const c = authCodes.get(sent.code)
              authCodes.delete(sent.code)
              if (!c || c.expires < Date.now()) return problem(res, 400, 'invalid_code', 'Unknown, expired or used code')
              if (c.user.id !== TWITCH_ADMIN.id) return send(res, 200, { admin: false })
              const token = newSession(TWITCH_ADMIN)
              return send(res, 200, { admin: true, ...sessionJson({ token, ...sessions.get(token)! }) }, { 'set-cookie': sessionCookie(token) })
            }
            const now = Date.now()
            while (failures.length && failures[0]! < now - 300_000) failures.shift()
            if (failures.length >= 5) return send(res, 429, { error: true, msg: 'Too many attempts' }, { 'retry-after': '300' })
            if (sent.password !== 'admin') {
              failures.push(now)
              return fail(res, 401, 'Wrong password')
            }
            const token = newSession(null)
            return send(res, 200, sessionJson({ token, ...sessions.get(token)! }), { 'set-cookie': sessionCookie(token) })
          }
          if (method === 'DELETE') {
            if (s) sessions.delete(s.token)
            res.writeHead(204, { 'set-cookie': `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0` })
            return res.end()
          }
        }

        // The worker goes through vex-auth here; the mock signs the fake Twitch admin in straight away.
        if (path === '/admin/signin' && method === 'GET') {
          let next = url.searchParams.get('next') ?? ''
          if (!next.startsWith('/') || next.startsWith('//')) next = '/manage'
          res.writeHead(302, { location: next, 'set-cookie': sessionCookie(newSession(TWITCH_ADMIN)) })
          return res.end()
        }

        // The worker answers 403 for both a missing and an expired session.
        if (!s) return fail(res, 403, 'Session expired; log in again')
        if (method !== 'GET' && req.headers['x-csrf-token'] !== s.csrf) return fail(res, 403, 'Missing or wrong X-CSRF-Token')
        const b: Json = method === 'GET' ? {} : await body(req)
        if (method !== 'GET') {
          res.on('finish', () => {
            if (res.statusCode >= 400) return
            const am = /\/(?:admin|api\/v2)\/(vods|jobs)\/([^/]+)/.exec(path)
            const target = am ? `${am[1] === 'vods' ? 'vod' : 'job'}:${am[2]}` : b.vodId ? `vod:${b.vodId}` : typeof b.subject === 'string' ? b.subject : null
            // vex-platform names its own job actions (job.enqueue, job.pause…); the worker's v1 routes keep the route as the name.
            const jm = /^\/api\/v2\/jobs(?:\/\d+(?:\/(\w+))?)?$/.exec(path)
            const action = jm ? `job.${jm[1] ?? (method === 'PATCH' ? ('payload' in b ? 'payload.update' : 'update') : 'enqueue')}` : `${method} ${path.replace(/\/\d+/g, '/{id}')}`
            // GET /api/v2/audit's shape (the worker names actions "vod.update" and so on; the mock keeps the route).
            audit.unshift({
              id: ++auditId, at: iso(), actor_kind: 'user', actor_id: s.user ? s.user.id : 'password', actor_login: s.user?.login ?? null,
              via: 'web', action, target, scope: null, outcome: 'ok',
              before: null, after: null, detail: Object.keys(b).length ? redact(b) : null, request_id: null, job_run_id: null,
            })
          })
        }

        if (path === '/admin/health' && method === 'GET')
          return send(res, 200, {
            worker: { ok: true, runningJobs: jobs.filter((j) => j.state === 'running').length, startedAt: iso(3 * 86400_000) },
            api: { ok: true },
            youtube: { authorized: true, valid: true, error: null, checkedAt: iso(4 * 60_000), channel: { id: 'UCmock', title: 'vexoul VODs', url: 'https://www.youtube.com/@vexoul', status: { longUploadsStatus: 'allowed', isLinked: true, privacyStatus: 'public' } }, grantedScopes: ['https://www.googleapis.com/auth/youtube'], connectedAt: iso(3 * 86_400_000), refreshTokenExpiresAt: null, quota: quotaJson() },
            live: { live: false, streamId: null, startedAt: null },
            twitchViewer: viewerStatus(),
            twitchApp: { configured: true, clientId: 'k3x9…q7wz', tokenOk: true, error: null },
            doomtp: { configured: true, keyed: true, login: 'vexouluna', ok: true, listening: true, since: iso(26 * 3_600_000), error: null, checkedAt: iso(30_000) },
            jobs: { counts: counts() },
          })
        if (path === '/admin/youtube/auth') return send(res, 200, { url: 'https://accounts.google.com/' })
        // ---- the linked ad-free Twitch account: the device flow links on the second poll ----
        if (path === '/admin/twitch/viewer' && method === 'GET') return send(res, 200, viewerStatus())
        if (path === '/admin/twitch/viewer/device' && method === 'POST') {
          const flowId = `flow-${++viewerFlowSeq}`
          viewerFlows.set(flowId, 0)
          return send(res, 200, { flowId, userCode: 'MOCKCODE', verificationUri: 'https://www.twitch.tv/activate?device-code=MOCKCODE', expiresIn: 1800, interval: 2 })
        }
        const vf = /^\/admin\/twitch\/viewer\/device\/([^/]+)$/.exec(path)
        if (vf && method === 'GET') {
          const id = decodeURIComponent(vf[1]!)
          const polls = viewerFlows.get(id)
          if (polls === undefined) return send(res, 200, { state: 'failed', error: 'This link expired; start again' })
          if (polls < 1) {
            viewerFlows.set(id, polls + 1)
            return send(res, 200, { state: 'pending' })
          }
          viewerFlows.delete(id)
          viewer = { login: s.user?.login ?? 'vexoul', method: 'device', connectedAt: iso() }
          return send(res, 200, { state: 'linked', status: viewerStatus() })
        }
        if (path === '/admin/twitch/viewer' && method === 'PUT') {
          const token = String(b.token ?? '').trim()
          if (!token) return fail(res, 400, 'token is required')
          // Anything that isn't 30 characters is what Twitch would refuse.
          if (token.replace(/^OAuth /, '').length !== 30) return fail(res, 400, 'Twitch refused the token: invalid access token')
          viewer = { login: s.user?.login ?? 'vexoul', method: 'paste', connectedAt: iso() }
          return send(res, 200, viewerStatus())
        }
        if (path === '/admin/twitch/viewer' && method === 'DELETE') {
          viewer = null
          return send(res, 200, { error: false, msg: 'Twitch account unlinked' })
        }
        if (path === '/api/v2/job-kinds' && method === 'GET')
          return send(res, 200, Object.entries(KINDS).map(([name, k]) => ({
            name, description: k.description ?? '', steps: k.steps, pause_before: k.manualSteps,
            cancel_mode: k.cooperative ? 'cooperative' : 'interrupt', max_attempts: 3,
          })))

        // ---- the preview's server files and their lease ----
        const mm = /^\/api\/v2\/vods\/([^/]+)\/media(?:\/(source|covered|censored))?$/.exec(path)
        if (mm && method === 'GET') {
          const f = mediaFile()
          const lease = url.searchParams.get('lease')
          if (!mm[2]) {
            const items = f ? (['source', 'censored'] as const).map((name) => ({ name, label: name === 'source' ? 'Source (uncensored)' : 'Censored', size: f.size, modified_at: f.mtime })) : []
            const l = freshLease()
            return send(res, 200, { items, lease: l ? holderJson(l, lease) : null, keep_mp4: false, keep_files_days: 3 })
          }
          const l = freshLease()
          if (!l || l.id !== lease) return problem(res, 410, 'lease_lost', "This tab doesn't hold the server's video files", undefined, { holder: l ? holderJson(l, null) : null })
          if (!f) return problem(res, 404, 'media_not_found', `no ${mm[2]} file on the server`)
          const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
          const start = m?.[1] ? Number(m[1]) : m?.[2] ? Math.max(0, f.size - Number(m[2])) : 0
          const end = m?.[1] && m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1
          res.writeHead(m ? 206 : 200, { 'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': String(end - start + 1), ...(m ? { 'content-range': `bytes ${start}-${end}/${f.size}` } : {}) })
          return void createReadStream(f.path, { start, end }).pipe(res)
        }
        if (path === '/api/v2/media/lease' && method === 'POST') {
          const id = String(b.lease_id ?? '')
          if (!/^[A-Za-z0-9_-]{16,64}$/.test(id)) return problem(res, 422, 'invalid_lease', 'lease_id must be 16-64 letters, digits, - or _')
          const l = freshLease()
          if (l && l.id !== id && !b.take_over) return problem(res, 409, 'media_in_use', "Another tab is using the server's video files", undefined, { holder: holderJson(l, null) })
          const now = Date.now()
          const holder = { login: s.user?.login ?? null, kind: s.user ? 'twitch' : 'password', browser: browserOf(req.headers['user-agent']), vod_id: b.vod_id ?? null, file: b.file ?? null }
          mediaLease = { id, holder, acquired: l?.id === id ? l.acquired : now, beat: now }
          return send(res, 200, holderJson(mediaLease, id))
        }
        const ml = /^\/api\/v2\/media\/lease\/([^/]+)$/.exec(path)
        if (ml && method === 'PUT') {
          if (!mediaLease || mediaLease.id !== ml[1]) return problem(res, 410, 'lease_lost', "Another tab took the server's video files", undefined, { holder: freshLease() ? holderJson(freshLease()!, null) : null })
          mediaLease.beat = Date.now()
          return send(res, 204)
        }
        if (ml && method === 'DELETE') {
          if (mediaLease?.id === ml[1]) mediaLease = null
          return send(res, 204)
        }

        // ---- VOD list (every VOD, hidden and merged ones too) ----
        if (path === '/admin/vods' && method === 'GET') {
          const before = url.searchParams.get('before')
          const { page, more } = await listVods(publicApi, url.searchParams, before)
          return send(res, 200, {
            data: page.map((v) => ({
              id: String(v.id), title: v.title ?? null, createdAt: v.createdAt, duration: v.duration, duration_seconds: durOf(v),
              thumbnail_url: v.thumbnail_url ?? null, stream_id: v.stream_id ?? null, hidden: hidden.has(String(v.id)), merged_into: v.merged_into?.id ?? null,
            })),
            next: more ? String(page[page.length - 1]!.id) : null,
          })
        }
        // v2: the same, with synthetic VODs (?synthetic=), snake_case and an opaque cursor (here, the last id).
        if (path === '/api/v2/vods' && method === 'GET') {
          const cursor = url.searchParams.get('cursor')
          const kind = url.searchParams.get('synthetic')
          const { page, more } =
            kind === 'true' ? { page: [] as Json[], more: false } : await listVods(publicApi, url.searchParams, cursor)
          const q = (url.searchParams.get('q') ?? '').trim().toLowerCase()
          const want = url.searchParams.get('hidden')
          const synth = cursor || kind === 'false' ? [] : [...synthetics.values()]
            .filter((sv) => !q || sv.id === q || String(sv.title ?? '').toLowerCase().includes(q))
            .filter((sv) => (want === 'true' ? hidden.has(sv.id) : want === 'false' ? !hidden.has(sv.id) : true))
            .map(synthVod)
          const allCut = (v: Json) => ((v.chapters as Json[] | undefined) ?? []).length > 0 && (v.chapters as Json[]).every((c) => c.restricted === true)
          const cutIds = new Set([...synth, ...page].filter(allCut).map((v) => String(v.id)))
          const items = [...synth, ...page].map((v) => ({
            id: String(v.id), title: v.title ?? null, created_at: v.createdAt, duration: v.duration ?? null, duration_seconds: durOf(v),
            thumbnail_url: v.thumbnail_url ?? null, stream_id: v.stream_id ?? null, hidden: hidden.has(String(v.id)),
            merged_into: v.merged_into ?? null, tags: v.tags ?? [], synthetic: v.synthetic ? { supersedes: v.synthetic.supersedes } : null,
            uploaded: ((v.youtube as Json[] | undefined) ?? []).length > 0,
            active_jobs: activeJobsFor(String(v.id)).sort((a, b) => a.id - b.id).map((j) => ({ id: j.id, kind: j.kind, state: j.state, step: j.step })),
          }))
          // The worker filters uploaded and busy in SQL; here a fetched page is filtered, so a page can come back short.
          const flag = (k: string) => (url.searchParams.has(k) ? url.searchParams.get(k) === 'true' : null)
          const uploaded = flag('uploaded')
          const busy = flag('busy')
          const fullyCut = flag('fully_cut')
          const kept = items.filter((v) => (uploaded == null || v.uploaded === uploaded) && (busy == null || v.active_jobs.length > 0 === busy) && (fullyCut == null || cutIds.has(v.id) === fullyCut))
          return send(res, 200, { items: kept, next_cursor: more ? String(page[page.length - 1]!.id) : null })
        }
        // v2 PATCH: hidden and tags (the batch actions on /manage/vods); the details editor's fields go to /admin's PATCH.
        const v2vod = /^\/api\/v2\/vods\/([^/]+)$/.exec(path)
        if (v2vod && method === 'PATCH' && Object.keys(b).some((k) => k !== 'hidden' && k !== 'tags')) {
          for (const [k, v1] of [['thumbnail_url', 'thumbnailUrl'], ['created_at', 'createdAt'], ['cut_reason', 'cutReason']] as const)
            if (k in b) [b[v1], b[k]] = [b[k], undefined]
          for (const k of Object.keys(b)) if (b[k] === undefined) delete b[k]
          path = `/admin/vods/${v2vod[1]}`
        } else if (v2vod && method === 'PATCH') {
          const id = decodeURIComponent(v2vod[1]!)
          const vod = await vodOf(publicApi, id)
          if (!vod) return problem(res, 404, 'vod_not_found', `no VOD ${id}`)
          if ('hidden' in b) {
            if (typeof b.hidden !== 'boolean') return problem(res, 422, 'invalid_vod', 'hidden must be true or false')
            if (b.hidden) hidden.add(id)
            else hidden.delete(id)
          }
          if ('tags' in b) {
            if (!Array.isArray(b.tags)) return problem(res, 422, 'invalid_vod', 'tags must be a list')
            // A synthetic VOD's row is its Synth (vodOf hands back a copy).
            ;(synthetics.get(id) ?? vod).tags = [...new Set((b.tags as unknown[]).map((t) => String(t).trim()).filter(Boolean))]
          }
          const tags = synthetics.get(id)?.tags ?? vod.tags ?? []
          return send(res, 200, { id, title: vod.title ?? null, hidden: hidden.has(id), tags })
        }

        // ---- synthetic VODs (/api/v2/synthetic) ----
        const dm = /^\/api\/v2\/synthetic\/([^/]+)\/dmca$/.exec(path)
        if (dm && method === 'GET') {
          // Made-up claims on its first source, one in a window and one not, so Compile shows the warning.
          const sv = synthetics.get(decodeURIComponent(dm[1]!))
          if (!sv) return problem(res, 404, 'vod_not_found', 'No such synthetic VOD.')
          const first = sv.segments[0]
          const claim = (mute: number[][]) => ({ vod_id: first!.vod_id, part: 1, mute, blackout: [], placed: true })
          return send(res, 200, first ? { overlapping: [claim([[120, 185]])], other: [claim([[9000, 9030]])] } : { overlapping: [], other: [] })
        }
        // ---- v2 merge and split: synthetic VODs tagged vods that hide their sources (ADR 0005) ----
        const vs = /^\/api\/v2\/vods\/([^/]+)\/(merge-candidates|merge|split)$/.exec(path)
        if (vs) {
          const vod = await vodOf(publicApi, decodeURIComponent(vs[1]!))
          if (!vod) return problem(res, 404, 'vod_not_found', `No VOD ${vs[1]}.`)
          const ends = (v: Json) => Date.parse(v.createdAt) + durOf(v) * 1000
          if (vs[2] === 'merge-candidates' && method === 'GET') {
            // The worker's ?hours=: VODs starting less than that after this one ends, or ending less than that before it starts.
            const hours = Number(url.searchParams.get('hours')) || 24
            const from = new Date(Date.parse(vod.createdAt) - (hours * 3600 + 86400) * 1000).toISOString()
            const to = new Date(ends(vod) + hours * 3600 * 1000).toISOString()
            const page = (await publicJson(publicApi, `/vods?createdAt[$gt]=${encodeURIComponent(from)}&createdAt[$lt]=${encodeURIComponent(to)}&$sort[createdAt]=1&$limit=50`)) as { data: Json[] }
            const norm = (t: unknown) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
            const items = page.data
              .filter((c) => String(c.id) !== String(vod.id) && !deleted.has(String(c.id)) && ends(c) > Date.parse(vod.createdAt) - hours * 3600 * 1000)
              .map((c) => {
                const [first, then] = Date.parse(c.createdAt) >= Date.parse(vod.createdAt) ? [vod, c] : [c, vod]
                const gap = Math.round((Date.parse(then.createdAt) - ends(first)) / 1000)
                return { id: String(c.id), stream_id: c.stream_id ?? null, title: c.title, created_at: c.createdAt, duration: c.duration, gap, titles_match: norm(c.title) === norm(vod.title) }
              })
            return send(res, 200, { items })
          }
          if (vs[2] === 'merge' && method === 'POST') {
            const ids = [String(vod.id), ...((b.sources as string[] | undefined) ?? (b.source ? [String(b.source)] : []))]
            const all: Json[] = []
            for (const i of new Set(ids)) {
              const v = await vodOf(publicApi, i)
              if (!v) return problem(res, 404, 'vod_not_found', `No VOD ${i}.`)
              all.push(v)
            }
            if (all.length < 2) return problem(res, 422, 'invalid_merge', 'A merge needs two or more different VODs')
            all.sort((x, y) => Date.parse(x.createdAt) - Date.parse(y.createdAt))
            const gaps = (b.gaps as (number | null)[] | undefined) ?? all.slice(1).map(() => null)
            if (gaps.length !== all.length - 1) return problem(res, 422, 'invalid_merge', `gaps must have one entry per join (${all.length - 1}), each a number or null`)
            let at = 0
            const segments = all.map((v, i) => {
              if (i) at += durOf(all[i - 1]!) + (gaps[i - 1] ?? Math.round((Date.parse(v.createdAt) - ends(all[i - 1]!)) / 1000))
              return { vod_id: String(v.id), start: 0, end: durOf(v), at: Math.max(0, at) }
            })
            const nid = String(b.id ?? '').trim() || (b.sources ? `${all[0]!.id}-m` : `${vod.id}+${b.source}`)
            if (synthetics.has(nid) || vods.has(nid)) return problem(res, 409, 'synthetic_conflict', `${nid} already exists.`)
            const made = await buildSynthetic(publicApi, nid, { tags: ['vods'], segments }, null)
            if ('error' in made) return problem(res, made.status, made.code, made.error)
            synthetics.set(nid, made)
            for (const v of all) hidden.add(String(v.id))
            return send(res, 201, syntheticView(made))
          }
          if (vs[2] === 'split' && method === 'POST') {
            const cut = Number(b.at)
            if (!(cut > 0 && cut < durOf(vod))) return problem(res, 422, 'invalid_split', 'Split inside the VOD.')
            const ids = (b.ids as [string, string] | undefined) ?? [`${vod.id}-1`, `${vod.id}-2`]
            const made: Synth[] = []
            for (const [i, nid] of ids.entries()) {
              if (synthetics.has(nid) || vods.has(nid)) return problem(res, 409, 'synthetic_conflict', `${nid} already exists.`)
              const seg = i ? { vod_id: String(vod.id), start: cut } : { vod_id: String(vod.id), end: cut }
              const one = await buildSynthetic(publicApi, nid, { tags: ['vods'], segments: [seg] }, null)
              if ('error' in one) return problem(res, one.status, one.code, one.error)
              made.push(one)
            }
            for (const m of made) synthetics.set(m.id, m)
            hidden.add(String(vod.id))
            return send(res, 201, made.map(syntheticView))
          }
        }
        const sm = /^\/api\/v2\/synthetic(?:\/([^/]+))?$/.exec(path)
        if (sm) {
          const id = sm[1] ? decodeURIComponent(sm[1]) : null
          if (!id && method === 'POST') {
            const nid = String(b.id ?? '').trim()
            // The archive's compose.check_id.
            if (!/^[a-z0-9][a-z0-9+_-]{0,99}$/.test(nid) || /^\d+$/.test(nid)) return problem(res, 422, 'invalid_synthetic', 'The id must be lowercase letters, digits, + _ - (not only digits), at most 100.')
            if (synthetics.has(nid) || vods.has(nid)) return problem(res, 409, 'synthetic_conflict', `${nid} already exists.`)
            const body = await withAuto(publicApi, b)
            if ('error' in body) return problem(res, body.status, body.code, body.error)
            const made = await buildSynthetic(publicApi, nid, body, null)
            if ('error' in made) return problem(res, made.status, made.code, made.error)
            synthetics.set(nid, made)
            keepAuto(nid, b)
            return send(res, 201, syntheticView(made))
          }
          const sv = id ? await adopt(publicApi, id) : undefined
          if (!sv) return problem(res, 404, 'vod_not_found', `No synthetic VOD ${id}.`)
          if (method === 'GET') return send(res, 200, syntheticView(sv))
          if (method === 'PUT') {
            const body = await withAuto(publicApi, b)
            if ('error' in body) return problem(res, body.status, body.code, body.error)
            const next = await buildSynthetic(publicApi, sv.id, { ...sv, ...body }, sv)
            if ('error' in next) return problem(res, next.status, next.code, next.error)
            synthetics.set(sv.id, next)
            keepAuto(sv.id, b)
            return send(res, 200, syntheticView(next))
          }
          if (method === 'DELETE') {
            synthetics.delete(sv.id)
            return send(res, 200, syntheticView(sv))
          }
        }
        if (path === '/api/v2/playthrough-candidates' && method === 'GET') {
          const games = url.searchParams.getAll('game_id').filter(Boolean)
          if (!games.length) return problem(res, 422, 'invalid_request', 'game_id is required.')
          return send(res, 200, { items: await gameWindows(publicApi, games) })
        }

        // ---- runtime settings ----
        if (path === '/api/v2/settings' && method === 'GET') return send(res, 200, { items: settingsJson(), next_cursor: null })
        if (path === '/api/v2/settings' && method === 'PATCH') {
          if (!Object.keys(b).length) return fail(res, 400, 'Send at least one setting')
          for (const [k, v] of Object.entries(b)) {
            const problem = checkSetting(k, v)
            if (problem) return fail(res, 400, problem)
          }
          for (const [k, v] of Object.entries(b)) overrides.set(k, { value: v, updatedAt: iso(), updatedBy: s.user ? `twitch:${s.user.id}` : 'password' })
          return send(res, 200, { items: settingsJson(), next_cursor: null })
        }
        const setm = /^\/api\/v2\/settings\/([\w-]+)$/.exec(path)
        if (setm && method === 'DELETE') {
          if (!SETTINGS.some((x) => x.key === setm[1])) return fail(res, 404, `No setting ${setm[1]}`)
          overrides.delete(setm[1]!)
          return send(res, 200, { items: settingsJson(), next_cursor: null })
        }

        // ---- site options ----
        if (path === '/admin/site/options' && method === 'GET') return send(res, 200, { ...optionsJson(cards), ...optionsChanged })
        if (path === '/admin/site/options' && method === 'PUT') {
          // Only the options sent change; cards come as `cards` or the old `homeCards`, never both.
          if ('cards' in b && 'homeCards' in b) return fail(res, 400, 'Send cards or homeCards, not both')
          const sent = 'cards' in b ? b.cards : 'homeCards' in b ? b.homeCards : undefined
          if (sent !== undefined && (!Array.isArray(sent) || sent.length > 12)) return fail(res, 400, 'cards must be a list of at most 12 cards')
          const next = Array.isArray(sent) ? ('cards' in b ? (sent as Json[]).map((c, i) => ({ ...c, id: c.id || `n${i}` })) : newCards(sent as Json[])) : cards
          cards = next
          if (b.playDefault === 'segments' || b.playDefault === 'compiled') playDefault = b.playDefault
          optionsChanged = { updatedAt: iso(), updatedBy: s.user ? `twitch:${s.user.id}` : 'password' }
          return send(res, 200, { ...optionsJson(cards), ...optionsChanged })
        }

        // ---- site tags ----
        if (path.startsWith('/admin/site/tags') && siteTagsOff()) return fail(res, 404, 'Not found')
        const by = s.user ? `twitch:${s.user.id}` : 'password'
        if (path === '/admin/site/tags' && method === 'GET') return send(res, 200, siteTagsJson(true))
        if (path === '/admin/site/tags' && method === 'PUT') {
          const list = checkTags(b.tags)
          if (typeof list === 'string') return fail(res, 400, list)
          for (const name of tagShapes.keys()) if (!list.some((t) => t.name === name)) tagShapes.delete(name)
          siteTags = list
          tagsChanged = { at: iso(), by }
          return send(res, 200, siteTagsJson(true))
        }
        const tsm = /^\/admin\/site\/tags\/([^/]+)\/shape$/.exec(path)
        if (tsm) {
          const name = decodeURIComponent(tsm[1]!)
          if (!siteTags.some((t) => t.name === name)) return fail(res, 404, `No tag ${name}`)
          if (method === 'PUT') {
            if (!/^image\/svg\+xml\b/.test(req.headers['content-type'] ?? '')) return fail(res, 415, 'Send the SVG as image/svg+xml')
            const raw = rawBodies.get(req) ?? ''
            if (Buffer.byteLength(raw) > 64 * 1024) return fail(res, 413, 'Over 64 KB')
            const svg = cleanSvg(raw)
            if (!svg) return fail(res, 400, 'Not an SVG the site can use (scripts, outside references and embedded images are refused)')
            tagShapes.set(name, { svg, v: createHash('sha256').update(svg).digest('hex').slice(0, 12) })
            tagsChanged = { at: iso(), by }
            return send(res, 200, siteTagsJson(true))
          }
          if (method === 'DELETE') {
            tagShapes.delete(name)
            tagsChanged = { at: iso(), by }
            return send(res, 200, siteTagsJson(true))
          }
        }

        // ---- YouTube check ----
        if (path === '/admin/youtube/videos' && method === 'GET') {
          ytCheck ??= await youtubeCheckJson(publicApi)
          return send(res, 200, { running: false, last: ytCheck })
        }
        if (path === '/admin/youtube/videos/check' && method === 'POST') {
          await new Promise((r) => setTimeout(r, 600))
          ytCheck = await youtubeCheckJson(publicApi)
          return send(res, 200, { running: false, last: ytCheck })
        }

        // ---- censor song library (twitch-archive's api_v2_songs.py) ----
        if (path === '/api/v2/songs' && method === 'GET') return send(res, 200, { items: [...songs.values()].reverse(), next_cursor: null }) // one page: the mock's few songs
        if (path === '/api/v2/songs' && method === 'POST') {
          const name = (url.searchParams.get('name') ?? '').trim().replace(/\s+/g, ' ')
          if (!name || name.length > 80) return problem(res, 422, 'invalid_song', 'a song needs a name (at most 80 characters)')
          const raw = rawBodies.get(req) ?? ''
          if (raw.length > 25 * 1024 * 1024) return problem(res, 413, 'too_large', 'a song file is at most 25 MB')
          // The worker asks ffprobe; the mock takes anything that starts like MP3, MP4, OGG, WAV or FLAC.
          const head = raw.slice(0, 12)
          if (!/^(ID3|RIFF|OggS|fLaC)/.test(head) && head.slice(4, 8) !== 'ftyp' && head.charCodeAt(0) !== 0xfffd) return problem(res, 422, 'not_audio', 'ffprobe could not read the file as audio')
          const id = `song-${randomBytes(6).toString('hex')}`
          const song = { id, name, duration_seconds: 30, size_bytes: raw.length, created_at: iso(), created_by: by }
          songs.set(id, song)
          return send(res, 201, song)
        }
        const songm = /^\/api\/v2\/songs\/([^/]+)(\/audio)?$/.exec(path)
        if (songm) {
          const song = songs.get(decodeURIComponent(songm[1]!))
          if (!song) return problem(res, 404, 'song_not_found', `no song ${songm[1]}`)
          if (songm[2] && method === 'GET') {
            res.writeHead(200, { 'content-type': 'audio/wav' })
            return res.end(toneWav())
          }
          if (!songm[2] && method === 'DELETE') {
            const using = [...vods.values()].filter((v) => ((v.censor as Json[]) ?? []).some((c) => c.song === song.id)).map((v) => String(v.id))
            if (using.length)
              return problem(res, 409, 'file_in_use', `censor ranges of ${using.join(', ')} play this song; give them another song first`, undefined, {
                file: { kind: 'song', id: song.id },
                used_by: using.map((id) => ({ kind: 'vod', id })),
              })
            songs.delete(song.id)
            return send(res, 200, song)
          }
        }

        // ---- YouTube thumbnail template (twitch-archive's api_v2_thumbnails.py) ----
        if (path === '/api/v2/thumbnail/template' && method === 'GET') return send(res, 200, { template: thumbTemplate, saved: thumbSaved, fields: THUMB_FIELDS })
        if (path === '/api/v2/thumbnail/template' && method === 'PUT') {
          const bad = thumbProblem((await body(req)).template)
          if (typeof bad === 'string') return problem(res, 422, 'invalid_template', bad)
          thumbTemplate = bad
          thumbSaved = true
          return send(res, 200, { template: thumbTemplate, saved: true, fields: THUMB_FIELDS })
        }
        if (path === '/api/v2/thumbnail/preview' && method === 'POST') {
          const b = await body(req)
          const bad = thumbProblem(b.template)
          if (typeof bad === 'string') return problem(res, 422, 'invalid_template', bad)
          const vod = b.vod_id ? vods.get(String(b.vod_id)) : null
          if (b.vod_id && !vod) return problem(res, 404, 'vod_not_found', `no VOD ${b.vod_id}`)
          // The worker draws a JPEG with ffmpeg; the mock an SVG of the same lines, near enough to edit with.
          res.writeHead(200, { 'content-type': 'image/svg+xml', 'cache-control': 'no-store' })
          return res.end(thumbSvg(bad, { part: 2, total: 3, games: 'Elden Ring · Celeste', label: 'VOD', title: String(vod?.title ?? 'Stream title'), date: '2026-01-31', channel: 'vexouluna' }))
        }
        const thm = /^\/api\/v2\/vods\/([^/]+)\/thumbnails$/.exec(path)
        if (thm && method === 'POST') {
          const vod = vods.get(decodeURIComponent(thm[1]!))
          if (!vod) return problem(res, 404, 'vod_not_found', `no VOD ${thm[1]}`)
          const b = await body(req)
          const type = String(b.type ?? 'vod')
          if (!((vod.youtube as Json[]) ?? []).some((e) => (e.type ?? 'vod') === type)) return problem(res, 409, 'no_uploads', `${vod.id} has no ${type} uploads`)
          const job = add('thumbnail', String(vod.id), 'queued', 0, 0, { payload: { type, ...(b.parts ? { only_parts: b.parts } : {}) } })
          return send(res, 202, { job_id: job.id, message: `Making the ${type} thumbnails of ${vod.id} again` })
        }

        // ---- censor review (a job the censor check paused) ----
        const crm = /^\/api\/v2\/jobs\/(\d+)\/censor-review$/.exec(path)
        if (crm && method === 'POST') {
          const job = jobs.find((j) => j.id === Number(crm[1]))
          if (!job) return fail(res, 404, 'No such job')
          const games = ((job.payload.censor_review as Json | undefined)?.games ?? []) as Json[]
          if (job.state !== 'paused' || !games.length) return fail(res, 409, `Job ${job.id} is not paused for a censor review`)
          if (b.decision !== 'upload' && b.decision !== 'cut') return fail(res, 400, 'decision must be "upload" or "cut"')
          if (b.decision === 'cut') {
            const ids = new Set(games.map((g) => String(g.gameId)))
            const vod = job.vodId ? await vodOf(publicApi, job.vodId) : null
            if (vod) {
              vod.chapters = ((vod.chapters ?? []) as Json[]).map((c) => (ids.has(String(c.gameId)) ? { ...c, restricted: true } : c))
              locked.add(String(vod.id))
            }
          }
          job.state = 'queued'
          log(job, `Censor review: ${b.decision}; resumed`)
          return send(res, 200, { message: `Job ${job.id} resumed at step ${job.step} (${b.decision})` })
        }

        // ---- gap review (a live job paused for a long hole in its recording) ----
        const grm = /^\/api\/v2\/jobs\/(\d+)\/gap-review$/.exec(path)
        if (grm && method === 'POST') {
          const job = jobs.find((j) => j.id === Number(grm[1]))
          if (!job) return fail(res, 404, 'No such job')
          const holes = ((job.payload.gap_review as Json | undefined)?.holes ?? []) as Json[]
          if (!['paused', 'failed'].includes(job.state) || job.step !== 'gap_fill' || !holes.length) return problem(res, 409, 'not_in_review', `Job ${job.id} is not paused for a gap review`)
          const d = (b.decisions ?? []) as string[]
          if (d.length !== holes.length) return problem(res, 422, 'wrong_count', `Job ${job.id} has ${holes.length} gap(s) to answer, not ${d.length}`)
          holes.forEach((h, i) => (h.decision = d[i] === 'keep' ? null : d[i]))
          job.state = 'queued'
          log(job, `Gap review: ${d.join(', ')}; resumed`)
          return send(res, 200, { message: `Job ${job.id} resumed at step ${job.step} (gaps: ${d.join(', ')})` })
        }

        // ---- chat reports (GET /api/v2/chat-reports[/users]; the cursor is the last id or index served) ----
        if (path === '/api/v2/chat-reports/users' && method === 'GET') {
          const from = Number(url.searchParams.get('cursor')) || 0
          const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 500)
          const keys = [...new Set(chatReports.map((r) => r.user_key))]
          const users = keys.map((k) => {
            const mine = chatReports.filter((r) => r.user_key === k)
            const latest = mine[0]! // newest first
            return {
              user_key: k, user_id: latest.user_id, user_login: latest.user_login, display_name: latest.display_name,
              report_count: mine.length, reporter_count: new Set(mine.map((r) => r.reporter_ip).filter(Boolean)).size,
              latest_report_id: latest.id, latest_report_at: latest.created_at,
            }
          }).sort((a, b) => b.latest_report_id - a.latest_report_id)
          const items = users.slice(from, from + limit)
          return send(res, 200, { items, next_cursor: from + limit < users.length ? String(from + limit) : null })
        }
        if (path === '/api/v2/chat-reports' && method === 'GET') {
          const before = Number(url.searchParams.get('cursor')) || Infinity
          const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 500)
          const key = url.searchParams.get('user_key')
          const rows = chatReports.filter((r) => r.id < before && (!key || r.user_key === key))
          const items = rows.slice(0, limit)
          return send(res, 200, { items, next_cursor: rows.length > limit ? String(items.at(-1)!.id) : null })
        }

        // ---- storage ----
        if (path === '/api/v2/storage' && method === 'GET') return send(res, 200, storageJson())
        const stm = /^\/api\/v2\/storage\/([^/]+)\/([^/]+)$/.exec(path)
        if (stm && method === 'DELETE') {
          const area = decodeURIComponent(stm[1]!)
          const name = decodeURIComponent(stm[2]!)
          if (!/^[\w-]+$/.test(name)) return fail(res, 400, 'Bad folder name')
          const f = folders.find((x) => x.area === area && x.name === name)
          if (!f) return fail(res, 404, `No folder ${area}/${name}`)
          const active = activeJobsFor(f.name)
          if (active.length) return fail(res, 409, `Job ${active[0]!.id} (${active[0]!.kind}) is ${active[0]!.state} for ${area}/${name}`)
          folders.splice(folders.indexOf(f), 1)
          return send(res, 200, { path: `${area}/${name}`, bytes: f.bytes, files: f.files })
        }

        // ---- schedules: vex-platform's /api/v2/schedules ----
        if (path === '/api/v2/schedules' && method === 'GET') return send(res, 200, { items: schedules.map(v2Schedule), kinds: SCHEDULABLE })
        if (path === '/api/v2/schedules' && method === 'POST') {
          const { name, kind, cron } = b as { name?: string; kind?: string; cron?: string }
          if (!name || !kind || !cron) return problem(res, 422, 'invalid', 'name, kind and cron are required')
          if (!SCHEDULABLE.includes(kind)) return problem(res, 422, 'invalid', `'${kind}' cannot be scheduled; schedulable kinds: ${SCHEDULABLE.join(', ')}`)
          if (cron.trim().split(/\s+/).length !== 5) return problem(res, 422, 'invalid', `'${cron}' is not a five-field cron expression`)
          if (schedules.some((s) => s.name === name)) return problem(res, 409, 'job_conflict', `a schedule named '${name}' exists`)
          addSchedule(name, kind, cron.trim(), { subject: (b.subject as string | null) ?? null, payload: (b.payload as Record<string, unknown>) ?? {} })
          return send(res, 201, v2Schedule(schedules[schedules.length - 1]!))
        }
        const schm = /^\/api\/v2\/schedules\/(\d+)(?:\/(pause|resume|run-now))?$/.exec(path)
        if (schm) {
          const sched = schedules.find((s) => s.id === Number(schm[1]))
          if (!sched) return problem(res, 404, 'schedule_not_found', `No schedule ${schm[1]}`)
          const action = schm[2]
          if (!action && method === 'DELETE') {
            schedules.splice(schedules.indexOf(sched), 1)
            res.statusCode = 204
            return res.end()
          }
          if (!action && method === 'PATCH') {
            if (typeof b.cron === 'string') {
              if (b.cron.trim().split(/\s+/).length !== 5) return problem(res, 422, 'invalid', `'${b.cron}' is not a five-field cron expression`)
              sched.cron = b.cron.trim()
            }
            if ('subject' in b) sched.subject = (b.subject as string | null) ?? null
            if (b.payload) sched.payload = b.payload as Record<string, unknown>
            return send(res, 200, v2Schedule(sched))
          }
          if (action === 'pause' && method === 'POST') {
            sched.pausedAt ??= iso()
            return send(res, 200, v2Schedule(sched))
          }
          if (action === 'resume' && method === 'POST') {
            sched.pausedAt = null
            sched.nextRunAt = iso(-3_600_000 * 3)
            return send(res, 200, v2Schedule(sched))
          }
          if (action === 'run-now' && method === 'POST') {
            sched.lastRunAt = iso()
            return send(res, 201, v2Job(add(sched.kind, null, 'queued', 0, 0, { payload: sched.payload })))
          }
        }

        // ---- jobs: vex-platform's /api/v2/jobs ----
        if (path === '/api/v2/jobs' && method === 'GET') {
          const wanted = url.searchParams.getAll('state').map(v2State)
          const subject = url.searchParams.get('subject')
          const kind = url.searchParams.get('kind')
          const parent = Number(url.searchParams.get('parent')) || null
          const before = Number(url.searchParams.get('cursor')) || Infinity
          const dismissed = url.searchParams.get('dismissed')
          const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 200)
          const rows = jobs.filter((j) => j.id < before && (!wanted.length || wanted.includes(j.state)) && (!subject || (j.vodId && `vod:${j.vodId}` === subject)) && (!kind || j.kind === kind) && (!parent || j.parentId === parent) && (dismissed == null || !!j.dismissedAt === (dismissed === 'true')))
          const items = rows.slice(0, limit)
          return send(res, 200, { items: items.map(v2Job), next_cursor: rows.length > limit ? String(items[items.length - 1]!.id) : null })
        }
        if (path === '/api/v2/jobs/counts' && method === 'GET') {
          const kind = url.searchParams.get('kind')
          const subject = url.searchParams.get('subject')
          const since = Date.parse(url.searchParams.get('since') ?? '') || 0
          const withDismissed = url.searchParams.get('include_dismissed') === 'true'
          const rows = jobs.filter((j) => (withDismissed || !j.dismissedAt) && (!kind || j.kind === kind) && (!subject || `vod:${j.vodId}` === subject))
            .filter((j) => isActive(j) || !since || Date.parse(v2Job(j).finished_at ?? '') >= since)
          const n = Object.fromEntries(['queued', 'running', 'paused', 'succeeded', 'failed', 'cancelled'].map((s) => [s, rows.filter((j) => j.state === v2State(s)).length]))
          return send(res, 200, { counts: n, total: rows.length })
        }
        if (path === '/api/v2/jobs' && method === 'POST') {
          const kind = String(b.kind ?? '')
          if (!KINDS[kind]) return problem(res, 422, 'invalid', 'Invalid request', [{ loc: ['body', 'kind'], msg: `unknown kind ${kind}`, type: 'value_error' }])
          const subject = b.subject == null ? null : String(b.subject)
          if (subject && !/^vod:\d+$/.test(subject)) return problem(res, 422, 'invalid', 'Invalid request', [{ loc: ['body', 'subject'], msg: 'expected vod:<id>', type: 'value_error' }])
          const steps = KINDS[kind]!.steps
          const from = typeof b.step === 'string' && b.step ? steps.indexOf(b.step) : 0
          if (from < 0) return problem(res, 422, 'invalid', 'Invalid request', [{ loc: ['body', 'step'], msg: `not a step of ${kind}`, type: 'value_error' }])
          const job = add(kind, subject ? subject.slice(4) : null, b.paused ? 'paused' : 'queued', from, 0, {
            payload: (b.payload as Record<string, unknown>) ?? {},
            pauseBefore: Array.isArray(b.pause_before) ? (b.pause_before as string[]) : null,
            actor: { kind: 'user', id: s.user?.id ?? null, login: s.user?.login ?? null, via: 'session' },
          })
          return send(res, 201, v2Job(job))
        }

        const m = /^\/api\/v2\/jobs\/(\d+)(?:\/([\w-]+))?$/.exec(path)
        const job = m ? jobs.find((j) => j.id === Number(m[1])) : undefined
        if (m && !job) return problem(res, 404, 'not_found', `No job ${m[1]}`)
        if (m && job) {
          const action = m[2]
          const conflict = (why: string) => problem(res, 409, 'job_conflict', `Job ${job.id} is ${v2Job(job).state}; ${why}`)
          const done = () => {
            job.updatedAt = iso()
            return send(res, 200, v2Job(job))
          }
          if (!action && method === 'GET') return send(res, 200, v2Job(job))
          if (action === 'related' && method === 'GET') {
            let root = job
            for (let up = root; up.parentId != null; ) {
              const p = jobs.find((j) => j.id === up.parentId)
              if (!p) break
              root = up = p
            }
            const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 200)
            const tree = [root]
            for (let i = 0; i < tree.length; i++) tree.push(...jobs.filter((j) => j.parentId === tree[i]!.id))
            const items = tree.sort((a, b) => a.id - b.id).slice(0, limit)
            return send(res, 200, { root_id: root.id, items: items.map(v2Job), truncated: tree.length > limit })
          }
          if (!action && method === 'PATCH') {
            // A payload edit (vex-platform 0.12): any run not running, unless it changed since it was read.
            if ('payload' in b) {
              const p = b.payload
              if (!p || typeof p !== 'object' || Array.isArray(p)) return problem(res, 422, 'invalid', 'payload must be a JSON object')
              if (job.state === 'running') return conflict('its payload can be edited once it stops')
              if (b.expected_updated_at && b.expected_updated_at !== job.updatedAt) return conflict('it changed since it was read; load it again and redo the edit')
              if ((('pause_before' in b) || ('pause_next' in b)) && !isActive(job)) return conflict('only unfinished jobs can be changed')
              job.payload = p as Record<string, unknown>
            } else if (!isActive(job)) return conflict('only unfinished jobs can be changed')
            if ('pause_before' in b) job.pauseBefore = (b.pause_before as string[] | null) ?? null
            if ('pause_next' in b) job.pauseNext = !!b.pause_next
            return done()
          }
          if (action === 'events' && method === 'GET') {
            // The cursor is the last event id served; next_cursor is never null, so the page can keep following.
            const after = Number(url.searchParams.get('cursor')) || 0
            const limit = Math.min(Number(url.searchParams.get('limit')) || 200, 1000)
            const items = (events.get(job.id) ?? []).filter((e) => e.seq > after).slice(0, limit)
              .map(({ seq: id, ...e }) => ({ id, ...e }))
            return send(res, 200, { items, next_cursor: String(items.length ? items[items.length - 1]!.id : after) })
          }
          if (method !== 'POST') return problem(res, 405, 'method_not_allowed', 'Method not allowed')
          if (action === 'pause') {
            if (job.state === 'queued') job.state = 'paused'
            else if (job.state === 'running') job.pauseNext = true
            else return conflict('only queued or running jobs can be paused')
            log(job, 'Pause requested', 'warning')
            return done()
          }
          if (action === 'resume') {
            if (job.state !== 'paused') return conflict('only paused jobs can be resumed')
            job.state = 'queued'
            job.pauseNext = !!b.once
            log(job, 'Resumed')
            return done()
          }
          if (action === 'retry') {
            if (!['failed', 'cancelled'].includes(job.state)) return conflict('only failed or cancelled jobs can be retried')
            if (typeof b.step === 'string' && b.step) {
              if (!KINDS[job.kind]!.steps.includes(b.step)) return problem(res, 422, 'invalid', `${b.step} is not a step of ${job.kind}`)
              job.step = b.step
            }
            job.state = 'queued'
            job.attempts++
            job.lastError = null
            job.dismissedAt = null
            log(job, `Retried from ${job.step}`)
            return done()
          }
          if (action === 'dismiss') {
            if (!['failed', 'cancelled'].includes(job.state)) return conflict('only failed or cancelled jobs can be dismissed')
            job.dismissedAt ??= iso()
            log(job, 'Dismissed')
            return done()
          }
          if (action === 'cancel') {
            if (!['queued', 'paused', 'running'].includes(job.state)) return conflict('only unfinished jobs can be cancelled')
            if (job.state === 'running' && KINDS[job.kind]!.cooperative) {
              job.cancelRequested = true
              log(job, 'Cancel requested', 'warning')
            } else {
              job.state = 'cancelled'
              log(job, 'Cancelled', 'warning')
            }
            return done()
          }
        }
        // ---- VODs ----
        const vm = /^\/admin\/vods\/([^/]+)(?:\/([\w-]+(?:\/[\w-]+)?))?$/.exec(path)
        if (vm) {
          const id = decodeURIComponent(vm[1]!)
          const vod = await vodOf(publicApi, id)
          if (!vod) return fail(res, 404, 'No such VOD')
          const part = vm[2]
          try {
            if (!part && method === 'GET') return send(res, 200, adminVod(vod))
            if (part === 'merge-candidates' && method === 'GET') {
              // The worker lists VODs that started up to 30 minutes after this one ended. Real back-to-back VODs are
              // rare, so the mock offers the next three whatever the gap, to have something to show.
              const aDur = durOf(vod)
              const ends = Date.parse(vod.createdAt) + aDur * 1000
              const page = (await publicJson(publicApi, `/vods?createdAt[$gt]=${encodeURIComponent(vod.createdAt)}&$sort[createdAt]=1&$limit=3`)) as { data: Json[] }
              const norm = (t: unknown) => String(t ?? '').trim().replace(/\s+/g, ' ').toLowerCase()
              return send(res, 200, {
                vod: { id: vod.id, streamId: vod.stream_id ?? null, title: vod.title, createdAt: vod.createdAt, duration: vod.duration, endsAt: new Date(ends).toISOString(), mergedInto: vod.merged_into ?? null },
                withinMinutes: 30,
                candidates: page.data.filter((c) => !vods.get(String(c.id))?.merged_into && !deleted.has(String(c.id))).map((c) => {
                  const gap = Math.round((Date.parse(c.createdAt) - Date.parse(vod.createdAt)) / 1000) - aDur
                  return { id: c.id, streamId: c.stream_id ?? null, title: c.title, createdAt: c.createdAt, duration: c.duration, gap, overlaps: gap < 0, titlesMatch: norm(c.title) === norm(vod.title) }
                }),
              })
            }
            if (part === 'merge' && method === 'POST') {
              const src = await vodOf(publicApi, String(b.source ?? ''))
              if (!src) return fail(res, 404, `No such VOD: ${b.source}`)
              const sp = mergeVods(vod, src, b.gap)
              return send(res, 200, { error: false, msg: `Merged ${src.id} into ${id} at ${sp.offset}s`, splice: spliceJson(sp), warnings: [], vod: adminVod(vod) })
            }
            if (part === 'unmerge' && method === 'POST') {
              const sp = splices.findLast((x) => x.kind === 'merge' && !x.undoneAt && x.vodId === id && x.otherId === String(b.source))
              if (!sp) return fail(res, 404, `${b.source} is not merged into ${id}`)
              const out = undo(sp, !!b.force)
              return send(res, 200, { error: false, msg: `Unmerged ${sp.otherId} from ${id}`, splice: out, vod: adminVod(vods.get(id)!) })
            }
            if (part === 'split' && method === 'POST') {
              if (typeof b.at !== 'number') return fail(res, 400, 'at must be a number of seconds')
              const r = splitVod(vod, b.at)
              if (r.undid)
                return send(res, 200, { error: false, msg: `${b.at}s is where ${r.undid.otherId} was merged in; undid that merge`, undid: 'merge', splice: r.undid, vod: adminVod(vods.get(id)!) })
              return send(res, 200, { error: false, msg: `Split ${id} at ${r.splice.offset}s into ${r.newVodId}`, splice: spliceJson(r.splice), newVodId: r.newVodId, vod: adminVod(vods.get(id)!) })
            }
            if (part === 'unsplit' && method === 'POST') {
              const sp = splices.findLast((x) => x.kind === 'split' && !x.undoneAt && x.vodId === id && (!b.source || x.otherId === String(b.source)))
              if (!sp) return fail(res, 404, `${id} has no split to undo`)
              const out = undo(sp, !!b.force)
              return send(res, 200, { error: false, msg: `Joined ${sp.otherId} back into ${id}`, splice: out, vod: adminVod(vods.get(id)!) })
            }
            if (!part && method === 'PATCH') {
              const FIELDS = ['title', 'hidden', 'thumbnailUrl', 'duration', 'createdAt', 'cutReason', 'tags']
              const unknown = Object.keys(b).filter((k) => !FIELDS.includes(k))
              if (!Object.keys(b).length) return fail(res, 400, `Send at least one of ${FIELDS.join(', ')}`)
              if (unknown.length) return fail(res, 400, `unknown field(s) ${unknown.join(', ')}; these can be changed: ${FIELDS.join(', ')}`)
              if (vod.merged_into && Object.keys(b).some((k) => k !== 'hidden')) return fail(res, 409, `vod ${id} is merged into ${vod.merged_into.id}; only hidden can change`)
              if ('title' in b && (typeof b.title !== 'string' || !b.title.trim())) return fail(res, 400, 'title must be a non-empty string')
              if ('hidden' in b && typeof b.hidden !== 'boolean') return fail(res, 400, 'hidden must be true or false')
              if ('thumbnailUrl' in b && b.thumbnailUrl && !/^https?:\/\/\S+$/.test(String(b.thumbnailUrl))) return fail(res, 400, 'thumbnailUrl must be an http(s) URL or null')
              if ('cutReason' in b && b.cutReason != null && (typeof b.cutReason !== 'string' || b.cutReason.trim().length > 500))
                return fail(res, 400, 'cutReason must be text of at most 500 characters, or null')
              if ('duration' in b && !/^\d+:[0-5]\d:[0-5]\d$/.test(String(b.duration))) return fail(res, 400, 'duration must be HH:MM:SS')
              if ('createdAt' in b && (!/(Z|[+-]\d\d:?\d\d)$/.test(String(b.createdAt)) || Number.isNaN(Date.parse(String(b.createdAt)))))
                return fail(res, 400, 'createdAt must be an ISO date and time with an offset, e.g. 2026-09-30T18:00:00Z')
              if ('duration' in b) {
                const d = secondsOf(b.duration)
                const lastChapter = Math.max(0, ...((vod.chapters as Json[]) ?? []).map((c) => Number(c.start) + chapterLen(c)))
                if (lastChapter > d + 1) return fail(res, 400, `duration ${b.duration} is shorter than the chapters (they run to ${hms(lastChapter)})`)
                setDur(vod, d)
              }
              if ('tags' in b && !Array.isArray(b.tags)) return fail(res, 400, 'tags must be a list')
              // A synthetic VOD's row is the Synth: it takes the same fields but its length and date (from its segments).
              const sv = synthetics.get(id)
              if (sv && ('duration' in b || 'createdAt' in b)) return fail(res, 400, "a synthetic VOD's duration and date come from its segments")
              const row: Json = sv ?? vod
              if ('tags' in b) row.tags = [...new Set((b.tags as unknown[]).map((t) => String(t).trim()).filter(Boolean))]
              if ('title' in b) row.title = b.title.trim()
              if ('hidden' in b) {
                if (b.hidden) hidden.add(id)
                else hidden.delete(id)
              }
              if ('thumbnailUrl' in b) row.thumbnail_url = b.thumbnailUrl || null
              if ('createdAt' in b) vod.createdAt = new Date(String(b.createdAt)).toISOString()
              if ('cutReason' in b) row.cut_reason = b.cutReason?.trim() || null
              return send(res, 200, adminVod(sv ? synthVod(sv) : vod))
            }
            if (part === 'chapters' && method === 'PUT') {
              if (typeof b.locked !== 'boolean') return fail(res, 400, 'locked must be true or false')
              vod.chapters = checkChapters(b.chapters, durOf(vod))
              if (b.locked) locked.add(id)
              else locked.delete(id)
              return send(res, 200, adminVod(vod))
            }
            if (part === 'youtube' && method === 'PUT') {
              const old = new Map<unknown, Json>(((vod.youtube as Json[]) ?? []).map((y) => [y.id, y]))
              vod.youtube = ((b.youtube as Json[]) ?? []).map((y) => ({
                id: y.id, type: y.type, duration: y.duration ?? old.get(y.id)?.duration ?? null, part: y.part,
                thumbnail_url: old.get(y.id)?.thumbnail_url ?? `https://i.ytimg.com/vi/${y.id}/mqdefault.jpg`,
              }))
              return send(res, 200, adminVod(vod))
            }
            if (part === 'censor' && method === 'PUT') {
              if (vod.merged_into) return fail(res, 409, `vod ${id} is merged into ${vod.merged_into.id}`)
              if (!Array.isArray(b.censor)) return fail(res, 400, 'censor must be a list')
              const dur = durOf(vod)
              const out: Json[] = []
              for (const [i, c] of (b.censor as Json[]).entries()) {
                const start = Number(c.start)
                const end = Number(c.end)
                if (!Number.isFinite(start) || start < 0) return fail(res, 400, `censor[${i}].start must be a number of seconds >= 0`)
                if (!Number.isFinite(end) || end <= start) return fail(res, 400, `censor[${i}] must end after it starts`)
                if (dur > 0 && end > dur + 1) return fail(res, 400, `censor[${i}] ends at ${end}s, after the end of the VOD (${dur}s)`)
                if (![null, 'blur', 'black', 'pixelate', 'color'].includes(c.video ?? null)) return fail(res, 400, `censor[${i}].video must be blur, black, pixelate, color or null`)
                if (c.video === 'color' && !/^#[0-9a-f]{6}$/i.test(String(c.color))) return fail(res, 400, `censor[${i}].color must be #rrggbb`)
                const r = c.region as Json | undefined
                if (r && (!c.video || ![r.x, r.y, r.w, r.h].every(Number.isFinite) || r.x < 0 || r.y < 0 || r.w < 0.01 || r.h < 0.01 || r.x + r.w > 1 || r.y + r.h > 1))
                  return fail(res, 400, `censor[${i}].region must be a box inside the frame, on a range that covers the video`)
                if (typeof c.mute !== 'boolean') return fail(res, 400, `censor[${i}].mute must be true or false`)
                if (!c.video && !c.mute) return fail(res, 400, `censor[${i}] neither covers the video nor mutes`)
                const note = typeof c.note === 'string' && c.note.trim() ? c.note.trim() : undefined
                const text = typeof c.text === 'string' && c.text.trim() ? c.text.trim().replace(/\s+/g, ' ') : undefined
                if (text && !c.video) return problem(res, 422, 'invalid_censor', `censor[${i}].text needs a video cover`)
                if (text && text.length > 60) return problem(res, 422, 'invalid_censor', `censor[${i}].text is longer than 60 characters`)
                if (c.audio != null && !['mute', 'muffle', 'song'].includes(c.audio)) return problem(res, 422, 'invalid_censor', `censor[${i}].audio must be 'mute', 'muffle', 'song' or absent`)
                if (c.audio && c.audio !== 'mute' && !c.mute) return problem(res, 422, 'invalid_censor', `censor[${i}].audio needs mute: true`)
                if (c.audio === 'song' && !songs.has(String(c.song))) return problem(res, 422, 'invalid_censor', `censor[${i}].song ${c.song} is not in the song library`)
                const volume = c.audio === 'song' ? Math.round(Number(c.volume ?? 1) * 100) / 100 : undefined
                if (volume !== undefined && !(volume >= 0 && volume <= 1)) return problem(res, 422, 'invalid_censor', `censor[${i}].volume must be a number from 0 to 1`)
                const sound = c.audio === 'muffle' ? { audio: 'muffle' } : c.audio === 'song' ? { audio: 'song', song: c.song, volume } : {}
                out.push({ start, end, video: c.video ?? null, ...(c.video === 'color' ? { color: String(c.color).toLowerCase() } : {}), ...(r ? { region: r } : {}), ...(text ? { text } : {}), mute: c.mute, ...sound, ...(note ? { note } : {}) })
              }
              vod.censor = out // in the order sent, as the worker keeps it
              return send(res, 200, adminVod(vod))
            }
            if (part === 'youtube/delete' && method === 'POST') {
              const listed = new Set(((vod.youtube as Json[]) ?? []).map((y) => String(y.id)))
              const asked = Array.isArray(b.videos) ? (b.videos as unknown[]).map(String) : []
              if (!asked.length) return fail(res, 400, 'videos must be a non-empty list of video ids')
              const unknown = asked.filter((v) => !listed.has(v))
              if (unknown.length) return fail(res, 400, `not uploads of ${id}: ${unknown.join(', ')}`)
              // A video id ending in "x" stands for one YouTube refuses to delete.
              const failed = asked.filter((v) => v.endsWith('x')).map((v) => ({ id: v, error: 'forbidden: the connected channel doesn’t own it' }))
              const gone = new Set(asked.filter((v) => !v.endsWith('x')))
              vod.youtube = ((vod.youtube as Json[]) ?? []).filter((y) => !gone.has(String(y.id)))
              const types = [...new Set(((vod.youtube as Json[]) ?? []).map((y) => y.type ?? 'vod'))]
              const describeJobs = gone.size ? types.map((type) => add('describe', id, 'queued', 0, 0, { payload: { vodId: id, type } }).id) : []
              const msg = `Deleted ${gone.size} of ${asked.length} from YouTube`
              if (v2) return send(res, 200, { deleted: [...gone], failed, describe_jobs: describeJobs, vod: adminVod(vod) })
              return send(res, 200, { error: false, msg, deleted: [...gone], failed, describeJobs, vod: adminVod(vod) })
            }
            if (part === 'rearchive' && method === 'POST') {
              if (vod.merged_into || splicesOf(id).some((sp) => !sp.undoneAt)) return fail(res, 409, `vod ${id} was merged or split; it no longer matches Twitch's VOD of that id`)
              const type = b.type ?? 'vod'
              if (!['vod', 'live'].includes(type)) return fail(res, 400, 'type must be vod or live')
              if (b.part != null && !(Number.isInteger(b.part) && b.part >= 1)) return fail(res, 400, 'part must be a whole number >= 1')
              const job = add(b.part != null ? 'reupload' : 'download', id, 'queued', 0, 0, { payload: { vodId: id, type, ...(b.part != null ? { part: b.part } : {}), replace: true } })
              const message = b.part != null ? `Re-archiving ${id} part ${b.part}; the old upload goes once the new one is up` : `Re-archiving ${id}; the old uploads go once the new ones are up`
              return v2 ? send(res, 202, { job_id: job.id, message }) : ok(res, message, job)
            }
            if (part === 'drive' && method === 'PUT') {
              vod.drive = ((b.drive as Json[]) ?? []).map((d) => ({ id: d.id, type: d.type }))
              return send(res, 200, adminVod(vod))
            }
            if (part === 'emotes' && method === 'GET') {
              if (!emoteRows.has(id)) {
                const page = (await publicJson(publicApi, `/emotes?vod_id=${encodeURIComponent(id)}&$limit=1`)) as { data: Json[] }
                emoteRows.set(id, page.data[0] ?? null)
              }
              const row = emoteRows.get(id)
              if (!v2 || !row) return send(res, 200, row)
              const { vodId, createdAt, updatedAt, ...sets } = row
              return send(res, 200, { ...sets, vod_id: vodId, created_at: createdAt, updated_at: updatedAt })
            }
          } catch (e) {
            const err = e as Error & { status?: number; extra?: Json }
            return send(res, err.status ?? 400, { error: true, msg: err.message, ...(err.extra ?? {}) })
          }
        }
        if (path === '/admin/twitch/videos' && method === 'GET') {
          return send(res, 200, { data: (await twitchVideos(publicApi)).map((v) => {
            const job = jobs.find((j) => j.kind === 'archive' && j.vodId === v.id && isActive(j))
            const row = imported.has(v.id) ? null : vods.get(v.id)
            return {
              id: v.id, title: v.title, createdAt: v.createdAt, duration: v.duration, thumbnailUrl: v.thumbnailUrl,
              inArchive: imported.has(v.id) || !!row, uploaded: !!(row?.youtube as Json[] | undefined)?.length,
              archiveJob: job ? { id: job.id, state: job.state, step: job.step } : null,
            }
          }) })
        }
        if (path === '/admin/twitch/import' && method === 'POST') {
          const ids = b.vodIds as unknown
          if (!Array.isArray(ids) || !ids.length || !ids.every((v) => typeof v === 'string' && v)) return fail(res, 400, 'vodIds must be a list of VOD ids')
          const paused = b.paused !== false
          const onTwitch = new Set((await twitchVideos(publicApi)).map((v) => v.id))
          const added: Json[] = [], skipped: Json[] = []
          for (const id of new Set(ids as string[])) {
            const active = jobs.find((j) => j.kind === 'archive' && j.vodId === id && isActive(j))
            if (!onTwitch.has(id)) skipped.push({ vodId: id, reason: 'Not on Twitch' })
            else if (active) skipped.push({ vodId: id, reason: `Archive job ${active.id} is already ${active.state}` })
            else {
              if (!vods.has(id)) imported.add(id)
              const job = add('archive', id, paused ? 'paused' : 'queued', 0, 0, { payload: { type: 'vod', stream_id: null } })
              added.push({ vodId: id, jobId: job.id })
            }
          }
          return send(res, 200, { error: false, msg: `${added.length} archive job(s) ${paused ? 'paused' : 'queued'}, ${skipped.length} skipped`, added, skipped })
        }
        if (path === '/admin/twitch/games') {
          const q = (url.searchParams.get('query') ?? '').trim().toLowerCase()
          if (!q) return fail(res, 400, 'Missing parameter: query')
          // Stand-in for Helix category search: the archive's own games.
          const games = (await publicJson(publicApi, '/v1/games-played')) as Json[]
          return send(res, 200, games
            .filter((g) => g.gameId && String(g.name).toLowerCase().includes(q))
            .slice(0, 10)
            .map((g) => ({ gameId: g.gameId, name: g.name, imageTemplate: g.imageTemplate ?? null })))
        }
        if (path === '/api/v2/audit') {
          // The cursor is opaque to the page; here it is just the last id served.
          const before = Number(url.searchParams.get('cursor')) || Infinity
          const limit = Math.min(Number(url.searchParams.get('limit')) || 50, 500)
          const p = (k: string) => url.searchParams.get(k)?.trim() || ''
          // action and target: a prefix ending in . or :, else exact.
          const match = (v: string, want: string) => !want || (/[.:]$/.test(want) ? v.startsWith(want) : v === want)
          const actor = p('actor').replace(/^@/, '').toLowerCase()
          const who = actor === 'me' ? (s.user?.login ?? '').toLowerCase() : actor
          const rows = audit.filter((a) =>
            (a.id as number) < before &&
            match(String(a.action), p('action')) &&
            match(String(a.target ?? ''), p('target')) &&
            (!p('actor_kind') || a.actor_kind === p('actor_kind')) &&
            (!p('outcome') || a.outcome === p('outcome')) &&
            (!actor || String(a.actor_login ?? '').toLowerCase() === who))
          const items = rows.slice(0, limit)
          return send(res, 200, { items, next_cursor: rows.length > limit ? String(items[items.length - 1]!.id) : null })
        }

        // ---- the worker's VOD routes: each starts a job ----
        const vodId = b.vodId ? String(b.vodId) : ''
        const start = (kind: string, msg: string) => ok(res, msg, add(kind, vodId || null, 'queued', 0, 0, { payload: { ...b } }))
        if (method === 'POST' || method === 'DELETE') {
          const needsVod = ['/admin/bot-chat', '/admin/chapters', '/admin/emotes', '/admin/logs', '/admin/duration', '/admin/youtube/parts', '/admin/download', '/admin/reupload', '/admin/part/dmca', '/admin/delete']
          if (needsVod.includes(path) && !(await vodOf(publicApi, vodId))) return fail(res, 404, 'No such VOD')
          // A merged or split VOD no longer matches Twitch's VOD of that id: the worker refuses to re-fetch it.
          const twitch = ['/admin/chapters', '/admin/emotes', '/admin/logs', '/admin/duration', '/admin/download', '/admin/reupload', '/admin/delete', '/admin/hls/download', '/admin/bot-chat']
          if (twitch.includes(path) && (vods.get(vodId)?.merged_into || splicesOf(vodId).some((sp) => !sp.undoneAt)))
            return fail(res, 409, `vod ${vodId} was merged or split; it no longer matches Twitch's VOD of that id`)
          switch (path) {
            case '/admin/chapters': return start('chapters', `Saving Chapters for ${vodId}`)
            case '/admin/emotes': return start('emotes', b.force ? 'Saving emotes (overwriting)…' : 'Saving emotes…')
            case '/admin/emotes/backfill': return start('global_emotes_backfill', 'Backfilling global emotes…')
            case '/admin/bot-chat':
              if (jobs.some((j) => j.kind === 'bot_chat' && j.vodId === vodId && isActive(j)))
                return fail(res, 409, `A bot chat job for ${vodId} is already running`)
              return start('bot_chat', `Reading bot chat for ${vodId}…`)
            case '/admin/bot-chat/backfill': return start('bot_chat_backfill', 'Backfilling bot chat…')
            case '/admin/logs': return start('chat', 'Getting the chat logs…')
            case '/admin/youtube/parts': return start('describe', `Updating YouTube descriptions for ${vodId}`)
            case '/admin/download': return start('download', 'Starting the download…')
            case '/admin/reupload': return start('reupload', `Re-uploading ${vodId} part ${b.part}…`)
            case '/admin/part/dmca': return start('part_dmca', `Trimming the DMCA content from ${vodId} part ${b.part}…`)
            case '/admin/hls/download': return start('archive', `Downloading ${vodId} via HLS…`)
            case '/admin/generate/vod': return start('chapters', `Created vod ${vodId}`)
            case '/admin/duration': return send(res, 200, { error: false, msg: 'Saved duration!', duration: (await vodOf(publicApi, vodId))!.duration })
            case '/admin/delete':
              deleted.add(vodId)
              return send(res, 200, { error: false, msg: `Deleted ${vodId} (vod, logs, emotes, games)` })
          }
        }
        return fail(res, 404, 'Not in the dev mock')
      })
    },
  }
}
