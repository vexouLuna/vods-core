// What a viewer hides from chat replay, in their own browser: lines with a filtered word, and lines from blocked
// chatters. Pure functions; the settings and the saved block list wrap them (useChatSettings, useBlocked).
import type { ChatLine } from '../../chat/message'
import type { AccountLink } from '../../accountProgress'

export const FILTER_WORDS_MAX = 50
export const FILTER_WORD_MAX = 40
export const BLOCKED_MAX = 150
const NAME_MAX = 25

/** Saved filter words: trimmed, lower-cased for comparing, no blanks or repeats, and within the limits. */
export function cleanWords(v: unknown): string[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  for (const w of v) {
    const t = typeof w === 'string' ? w.trim().slice(0, FILTER_WORD_MAX) : ''
    if (t) seen.add(t.toLowerCase())
    if (seen.size >= FILTER_WORDS_MAX) break
  }
  return [...seen]
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A message as plain text: its words, the codes of its emotes and a GIF's title. */
export function lineText(line: ChatLine): string {
  return line.tokens.map((t) => (t.kind === 'text' ? t.text : t.kind === 'emote' ? t.emote.code : t.title)).join(' ')
}

/**
 * A test for lines to hide: true when one of `words` appears in the message as a whole word (case-insensitive, so
 * "ass" doesn't hide "class"). Null when there are no words.
 * shortcut: whole words only, no patterns; add a `*` wildcard or regex entries when someone asks for them.
 */
export function wordFilter(words: string[]): ((line: ChatLine) => boolean) | null {
  const clean = cleanWords(words)
  if (!clean.length) return null
  const re = new RegExp(`(?<![\\p{L}\\p{N}_])(?:${clean.map(escape).join('|')})(?![\\p{L}\\p{N}_])`, 'iu')
  return (line) => re.test(lineText(line))
}

/** A blocked chatter: by Twitch user id when the chat has it, and by username; either one matches their lines. */
export interface Blocked {
  id?: string
  login?: string
  /** What the unblock list shows. */
  name: string
}

/** What to block for a line, or null when it can't say who sent it (a VOD-recording chatter with no plain username). */
export function blockedFrom(line: ChatLine): Blocked | null {
  const id = line.userId || undefined
  const login = line.login?.toLowerCase() || undefined
  if (!id && !login) return null
  return { ...(id && { id }), ...(login && { login }), name: (line.user || login || id || '').slice(0, NAME_MAX) }
}

export const matches = (b: Blocked, o: Pick<Blocked, 'id' | 'login'>) =>
  (!!b.id && b.id === o.id) || (!!b.login && b.login === o.login)

export function isBlocked(list: Blocked[], line: ChatLine): boolean {
  const who = { id: line.userId || undefined, login: line.login?.toLowerCase() || undefined }
  return list.some((b) => matches(b, who))
}

/** The key the unblock list uses for an entry. */
export const blockKey = (b: Blocked) => (b.id ? `id:${b.id}` : `login:${b.login}`)

/** A saved block list: only well-formed entries, no repeats, at most BLOCKED_MAX. */
export function cleanBlocked(v: unknown): Blocked[] {
  if (!Array.isArray(v)) return []
  return mergeBlocked([], v.map(toBlocked).filter((b): b is Blocked => !!b))
}

function toBlocked(v: unknown): Blocked | null {
  if (!v || typeof v !== 'object') return null
  const o = v as Record<string, unknown>
  const str = (x: unknown, max: number) => (typeof x === 'string' && x.trim() ? x.trim().slice(0, max) : undefined)
  const id = str(o.id, 20)
  const login = str(o.login, NAME_MAX)?.toLowerCase()
  if (!id && !login) return null
  return { ...(id && { id }), ...(login && { login }), name: str(o.name, NAME_MAX) ?? login ?? id! }
}

/** Everyone in `a` and `b` once; an entry that shares an id or username with an earlier one fills its gaps. */
export function mergeBlocked(a: Blocked[], b: Blocked[]): Blocked[] {
  const out: Blocked[] = []
  for (const e of [...a, ...b]) {
    const same = out.find((x) => matches(x, e))
    if (same) {
      same.id ??= e.id
      same.login ??= e.login
    } else if (out.length < BLOCKED_MAX) out.push({ ...e })
  }
  return out
}

/** vex-auth's presets (`/v2/presets/{kind}/{name}`) hold the signed-in viewer's list: one preset, `{ users: [...] }`. */
const PRESET = '/v2/presets/vods.chat/blocked'
const PRESETS = '/v2/presets/vods.chat'

export class BlockedSync {
  constructor(private readonly account: AccountLink) {}

  /** The account's list; null when signed out or the service can't be reached. */
  async load(): Promise<Blocked[] | null> {
    if (!this.account.signedIn()) return null
    try {
      const res = await this.account.request(PRESETS)
      if (!res.ok) return null
      const body = (await res.json()) as { items?: { name: string; value?: { users?: unknown } }[] }
      return cleanBlocked(body.items?.find((i) => i.name === 'blocked')?.value?.users)
    } catch {
      return null
    }
  }

  async save(list: Blocked[]): Promise<boolean> {
    if (!this.account.signedIn()) return false
    try {
      const res = await this.account.request(PRESET, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ value: { users: list } }),
      })
      return res.ok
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
