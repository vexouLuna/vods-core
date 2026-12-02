// What a viewer hides from chat replay, in their own browser: lines with a filtered word, and lines from blocked
// chatters. Pure functions; the settings and the saved block list wrap them (useChatSettings, useBlocked).
import type { ChatLine } from '../../chat/message'
import type { AccountLink } from '../../accountProgress'

export const FILTER_WORDS_MAX = 50
export const FILTER_WORD_MAX = 100
const NAME_MAX = 25

// ── filter words ─────────────────────────────────────────────────────────────

/** An entry written `/pattern/` (or `/pattern/i`) is a regular expression; anything else is a whole word. */
const REGEX_ENTRY = /^\/(.+)\/i?$/s

export const isRegexEntry = (entry: string) => REGEX_ENTRY.test(entry)

/** The regex an entry stands for (always case-insensitive), or null when it doesn't compile. */
function compileRegex(entry: string): RegExp | null {
  try {
    return new RegExp(REGEX_ENTRY.exec(entry)![1]!, 'iu')
  } catch {
    return null
  }
}

/** Saved entries: trimmed, no blanks or repeats, within the limits. Plain words are lower-cased; a regex is kept as typed. */
export function cleanWords(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  for (const w of v) {
    const t = typeof w === 'string' ? w.trim().slice(0, FILTER_WORD_MAX) : ''
    if (t) seen.add(isRegexEntry(t) ? t : t.toLowerCase())
    if (seen.size >= FILTER_WORDS_MAX) break
  }
  return [...seen]
}

/**
 * Why a regex entry can't be used, or null. `invalid`: it doesn't compile. `risky`: a repeated group that itself
 * repeats or has alternatives, like `(a+)+` or `(a|aa)*`, which can take exponential time on a message (a "ReDoS").
 * Plain words are always fine.
 */
export type EntryProblem = 'invalid' | 'risky'

export function entryProblem(entry: string): EntryProblem | null {
  if (!isRegexEntry(entry)) return null
  if (!compileRegex(entry)) return 'invalid'
  return isRisky(REGEX_ENTRY.exec(entry)![1]!) ? 'risky' : null
}

/**
 * Whether a pattern repeats something that can match in more than one way: a group with an unbounded repeat or an
 * alternative inside, followed by an unbounded repeat. A scan, not a proof: it also refuses a few harmless ones
 * (`(a|b)+`, which can be written `[ab]+`), and leaves slow-but-polynomial ones (`.*.*.*`) to the time budget.
 */
function isRisky(pattern: string): boolean {
  const stack: { loose: boolean }[] = [{ loose: false }]
  const unbounded = (i: number): boolean => pattern[i] === '*' || pattern[i] === '+' || /^\{\d+,\}/.test(pattern.slice(i))
  let inClass = false
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i]!
    if (c === '\\') i++
    else if (inClass) inClass = c !== ']'
    else if (c === '[') inClass = true
    else if (c === '(') stack.push({ loose: false })
    else if (c === '|') stack.at(-1)!.loose = true
    else if (c === ')' && stack.length > 1) {
      const group = stack.pop()!
      const repeated = unbounded(i + 1)
      if (repeated && group.loose) return true
      stack.at(-1)!.loose ||= group.loose && repeated
    } else if (unbounded(i)) stack.at(-1)!.loose = true
  }
  return false
}

/** The entries that can't be used (they're ignored by `wordFilter`), by why. */
export const entryProblems = (words: string[]): Record<string, EntryProblem> =>
  Object.fromEntries(words.flatMap((w) => { const p = entryProblem(w); return p ? [[w, p]] : [] }))

/** A message is matched on at most this many characters, which bounds what a slow pattern can cost. */
export const MATCH_CHARS = 500
/** A pattern that takes longer than this on one message (ms) is switched off, and reported. */
export const REGEX_BUDGET_MS = 20

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A message as plain text: its words, the codes of its emotes and a GIF's title. */
export function lineText(line: ChatLine): string {
  return line.tokens.map((t) => (t.kind === 'text' ? t.text : t.kind === 'emote' ? t.emote.code : t.title)).join(' ')
}

/**
 * A test for lines to hide, built once from the entries: true when a plain word appears in the message as a whole
 * word (case-insensitive, so "ass" doesn't hide "class") or a `/regex/` entry matches. A regex that doesn't compile
 * or is risky (see `entryProblem`) is ignored. Each regex sees at most MATCH_CHARS of the message, and one that takes
 * more than `budgetMs` on a message is switched off and passed to `onSlow`. Null when nothing is left to match.
 */
export function wordFilter(
  words: string[],
  onSlow?: (entry: string) => void,
  budgetMs = REGEX_BUDGET_MS,
): ((line: ChatLine) => boolean) | null {
  const clean = cleanWords(words)
  const plain = clean.filter((w) => !isRegexEntry(w))
  const regexes = clean.filter((w) => isRegexEntry(w) && !entryProblem(w)).map((entry) => ({ entry, re: compileRegex(entry)!, off: false }))
  const word = plain.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${plain.map(escape).join('|')})(?![\\p{L}\\p{N}_])`, 'iu') : null
  if (!regexes.length && !word) return null
  return (line) => {
    const text = lineText(line).slice(0, MATCH_CHARS)
    if (word?.test(text)) return true
    for (const r of regexes) {
      if (r.off) continue
      const t0 = performance.now()
      const hit = r.re.test(text)
      if (performance.now() - t0 > budgetMs) {
        r.off = true
        onSlow?.(r.entry)
      }
      if (hit) return true
    }
    return false
  }
}

// ── blocked chatters ─────────────────────────────────────────────────────────

/**
 * A blocked chatter: by Twitch user id when the chat has it, and by username; either one matches their lines.
 * Unblocking keeps the entry as a tombstone (`gone`) so the change wins over an older block in another browser.
 */
export interface Blocked {
  id?: string
  login?: string
  /** What the unblock list shows. */
  name: string
  /** When it was last blocked or unblocked (ms); 0 for a list saved before this was recorded. */
  at: number
  /** Unblocked: kept only so the account and other browsers learn of it. */
  gone?: true
}

/** Tombstones older than this are dropped. */
export const TOMBSTONE_DAYS = 90
/** Entries kept in all (tombstones included), well inside what the account's presets hold (see BlockedSync). */
export const BLOCKED_MAX = 3000

/** What to block for a line, or null when it can't say who sent it (a VOD-recording chatter with no plain username). */
export function blockedFrom(line: ChatLine, now = Date.now()): Blocked | null {
  const id = line.userId || undefined
  const login = line.login?.toLowerCase() || undefined
  if (!id && !login) return null
  return { ...(id && { id }), ...(login && { login }), name: (line.user || login || id || '').slice(0, NAME_MAX), at: now }
}

export const matches = (b: Pick<Blocked, 'id' | 'login'>, o: Pick<Blocked, 'id' | 'login'>) =>
  (!!b.id && b.id === o.id) || (!!b.login && b.login === o.login)

/** Whether a line comes from one of `list` (the entries still blocked; tombstones don't count). */
export function isBlocked(list: Blocked[], line: ChatLine): boolean {
  const who = { id: line.userId || undefined, login: line.login?.toLowerCase() || undefined }
  return list.some((b) => !b.gone && matches(b, who))
}

/** The key the unblock list uses for an entry. */
export const blockKey = (b: Blocked) => (b.id ? `id:${b.id}` : `login:${b.login}`)

/** A saved block list: well-formed entries only, no repeats, old tombstones dropped. An entry without a time is 0. */
export function cleanBlocked(v: unknown, now = Date.now()): Blocked[] {
  if (!Array.isArray(v)) return []
  return mergeBlocked([], v.map(toBlocked).filter((b): b is Blocked => !!b), now)
}

function toBlocked(v: unknown): Blocked | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const str = (x: unknown, max: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined)
  const id = str(o.id, 20)
  const login = str(o.login, NAME_MAX)?.toLowerCase()
  if (!id && !login) return null
  const at = typeof o.at === 'number' && Number.isFinite(o.at) && o.at > 0 ? Math.floor(o.at) : 0
  return { ...(id && { id }), ...(login && { login }), name: str(o.name, NAME_MAX) ?? login ?? id!, at, ...(o.gone === true && { gone: true as const }) }
}

/**
 * Everyone in `a` and `b` once. An entry sharing an id or username with an earlier one is the same chatter: the
 * later change (block or unblock) wins, and the ids and usernames are joined. Tombstones past TOMBSTONE_DAYS go.
 */
export function mergeBlocked(a: Blocked[], b: Blocked[], now = Date.now()): Blocked[] {
  const out: Blocked[] = []
  for (const e of [...a, ...b]) {
    const same = out.find((x) => matches(x, e))
    if (!same) {
      out.push({ ...e })
      continue
    }
    const win = e.at > same.at ? e : same
    const id = same.id ?? e.id
    const login = same.login ?? e.login
    same.name = win.name
    same.at = win.at
    if (win.gone) same.gone = true
    else delete same.gone
    if (id) same.id = id
    if (login) same.login = login
  }
  const cutoff = now - TOMBSTONE_DAYS * 86_400_000
  return out.filter((e) => !(e.gone && e.at < cutoff)).slice(0, BLOCKED_MAX)
}

// ── syncing with the account ─────────────────────────────────────────────────

/**
 * vex-auth's presets (`/v2/presets/{kind}/{name}`) hold the signed-in viewer's list, split into parts
 * `part-001`, `part-002`… of `{ users: [...] }`, each under PART_BYTES of JSON (the service allows 16,384 a value and
 * 50 presets a kind). An entry is about 90 bytes (200 in the worst case), so a part holds ~170 chatters and the
 * 50 parts ~8,500 (3,700 worst case); BLOCKED_MAX keeps the list inside that.
 */
const KIND = 'vods.chat.blocked'
export const PART_BYTES = 15_000
const PARTS_MAX = 50
const partName = (i: number) => `part-${String(i + 1).padStart(3, '0')}`
const bytes = (s: string) => new TextEncoder().encode(s).length

/** The list cut into parts of at most PART_BYTES of JSON each (at least one, possibly empty). */
export function chunkBlocked(list: Blocked[]): Blocked[][] {
  const parts: Blocked[][] = [[]]
  let size = 0
  for (const e of list) {
    const n = bytes(JSON.stringify(e)) + 1
    if (size + n > PART_BYTES && parts.at(-1)!.length) {
      parts.push([])
      size = 0
    }
    parts.at(-1)!.push(e)
    size += n
  }
  return parts.slice(0, PARTS_MAX)
}

export class BlockedSync {
  /** What the account is known to hold, by part name: only changed parts are sent, and spare ones deleted. */
  private known: Map<string, string> | null = null

  constructor(private readonly account: AccountLink) {}

  /** The account's list, from all its parts; null when signed out or the service can't be reached. */
  async load(): Promise<Blocked[] | null> {
    if (!this.account.signedIn()) return null
    try {
      const res = await this.account.request(`/v2/presets/${KIND}`)
      if (!res.ok) return null
      const body = (await res.json()) as { items?: { name: string; value?: { users?: unknown } }[] }
      const parts = (body.items ?? []).filter((i) => /^part-\d+$/.test(i.name)).sort((a, b) => a.name.localeCompare(b.name))
      this.known = new Map(parts.map((p) => [p.name, JSON.stringify(p.value?.users ?? [])]))
      return mergeBlocked([], parts.flatMap((p) => cleanBlocked(p.value?.users)))
    } catch {
      return null
    }
  }

  /** Writes the changed parts and removes the ones the list no longer fills. False when something failed. */
  async save(list: Blocked[]): Promise<boolean> {
    if (!this.account.signedIn()) return false
    if (!this.known && (await this.load()) === null) return false
    const known = this.known!
    try {
      const parts = chunkBlocked(list)
      for (const [i, users] of parts.entries()) {
        const name = partName(i)
        const json = JSON.stringify(users)
        if (known.get(name) === json) continue
        const res = await this.account.request(`/v2/presets/${KIND}/${name}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ value: { users } }),
        })
        if (!res.ok) return false
        known.set(name, json)
      }
      const keep = new Set(parts.map((_, i) => partName(i)))
      for (const name of [...known.keys()].filter((n) => !keep.has(n))) {
        const res = await this.account.request(`/v2/presets/${KIND}/${name}`, { method: 'DELETE' })
        if (!res.ok) return false
        known.delete(name)
      }
      return true
    } catch {
      return false
    }
  }

  /** The union of this browser's list and the account's, saved to the account when it adds to it. Null: unreachable. */
  async merge(local: Blocked[]): Promise<Blocked[] | null> {
    const remote = await this.load()
    if (!remote) return null
    const all = mergeBlocked(remote, local)
    if (JSON.stringify(all) !== JSON.stringify(remote)) await this.save(all)
    return all
  }
}
