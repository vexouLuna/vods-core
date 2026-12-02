import { describe, expect, it } from 'vitest'
import type { ChatLine } from '../../src/chat/message'
import { readSaved } from '../../src/app/composables/useChatSettings'
import {
  BlockedSync,
  PART_BYTES,
  TOMBSTONE_DAYS,
  blockedFrom,
  chunkBlocked,
  cleanBlocked,
  cleanWords,
  entryProblem,
  entryProblems,
  MATCH_CHARS,
  isBlocked,
  mergeBlocked,
  wordFilter,
  type Blocked,
} from '../../src/app/lib/chatFilter'

const line = (text: string, over: Partial<ChatLine> = {}): ChatLine =>
  ({ id: '1', user: 'Chat_Er', login: 'chat_er', userId: '42', tokens: [{ kind: 'text', text }], ...over }) as ChatLine
const emoteLine = (code: string) => line('', { tokens: [{ kind: 'emote', emote: { code }, overlays: [], modifiers: [] }] as never })

describe('wordFilter', () => {
  it('is null without words', () => expect(wordFilter([' ', ''])).toBeNull())
  it('matches whole words in any case', () => {
    const hide = wordFilter(['Spoiler', 'c++'])!
    expect(hide(line('big SPOILER here'))).toBe(true)
    expect(hide(line('no spoilers'))).toBe(false)
    expect(hide(line('I like c++!'))).toBe(true)
    expect(hide(line('class'))).toBe(false)
  })
  it('matches an emote code', () => {
    expect(wordFilter(['kekw'])!(emoteLine('KEKW'))).toBe(true)
  })
})

describe('regex entries', () => {
  it('matches a /pattern/ entry, case-insensitively, next to plain words', () => {
    const hide = wordFilter(['/^!\\w+/', '/f[ou]+ck/i', 'spoiler'])!
    expect(hide(line('!discord now'))).toBe(true)
    expect(hide(line('FUUCK'))).toBe(true)
    expect(hide(line('a spoiler'))).toBe(true)
    expect(hide(line('hello !discord'))).toBe(false)
  })
  it('matches an emote code with a regex', () => {
    expect(wordFilter(['/^kek/'])!(emoteLine('KEKW'))).toBe(true)
  })
  it('ignores a regex that does not compile, without throwing, and reports it', () => {
    expect(wordFilter(['/(/'])).toBeNull()
    expect(entryProblem('/(/')).toBe('invalid')
    expect(wordFilter(['/(/', 'ok'])!(line('ok'))).toBe(true)
    expect(entryProblems(['/(/', '/ok/', 'word'])).toEqual({ '/(/': 'invalid' })
  })
  it('keeps a regex as typed and lower-cases plain words', () => {
    expect(cleanWords(['/\\S+/', 'ABC'])).toEqual(['/\\S+/', 'abc'])
  })
})

describe('slow regex guard', () => {
  it('refuses a repeat inside a repeat, and a repeated group with alternatives', () => {
    for (const bad of ['/(a+)+$/', '/(a*)*b/', '/(a|aa)+c/', '/(.*a){3,}/', '/(x+x+)+y/']) expect(entryProblem(bad), bad).toBe('risky')
  })
  it('allows ordinary patterns, including a comma in a repeat', () => {
    for (const ok of ['/^fi{3,}sh$/', String.raw`/^!\w+/`, '/(ab)+/', '/a+b+/', '/[a+]+/', '/(foo|bar)/', String.raw`/\(a+\)+/`, '/f[ou]{2,5}ck/']) expect(entryProblem(ok), ok).toBeNull()
  })
  it('ignores a risky entry, so a pathological pattern costs nothing', () => {
    const hide = wordFilter(['/(a+)+$/'])
    expect(hide).toBeNull()
    const evil = line(`${'a'.repeat(40)}!`)
    const t0 = performance.now()
    expect(wordFilter(['/(a+)+$/', 'zzz'])!(evil)).toBe(false)
    expect(performance.now() - t0).toBeLessThan(200)
  })
  it('only reads the first characters of a message', () => {
    const hide = wordFilter(['/needle/'])!
    expect(hide(line(`${'x'.repeat(MATCH_CHARS)} needle`))).toBe(false)
    expect(hide(line('needle'))).toBe(true)
  })
  it('switches off a pattern that goes over its time budget and says which', () => {
    const slow: string[] = []
    const hide = wordFilter(['/(x.*){6}y/', 'word'], (e) => slow.push(e), 0)! // a budget of 0 ms: any run is "slow"
    expect(hide(line('xxxxxxxxxx'))).toBe(false)
    expect(hide(line('xxxxxxxxxx'))).toBe(false)
    expect(slow).toEqual(['/(x.*){6}y/']) // reported once, then not run again
    expect(hide(line('a word here'))).toBe(true) // plain words keep working
  })
})

describe('cleanWords', () => {
  it('trims, lower-cases, drops blanks and repeats and non-strings', () => {
    expect(cleanWords([' A ', 'a', '', 3, 'b'])).toEqual(['a', 'b'])
    expect(cleanWords('x')).toEqual([])
  })
})

const NOW = 1_800_000_000_000
const b = (o: Partial<Blocked>): Blocked => ({ name: 'x', at: NOW, ...o })

describe('block list', () => {
  it('blocks by id and by username, and not a line that names no one', () => {
    expect(blockedFrom(line('x'), NOW)).toEqual({ id: '42', login: 'chat_er', name: 'Chat_Er', at: NOW })
    expect(blockedFrom(line('x', { userId: null, login: null }))).toBeNull()
    const list = [b({ id: '42' })]
    expect(isBlocked(list, line('x', { login: null }))).toBe(true)
    expect(isBlocked([b({ login: 'chat_er' })], line('x', { userId: null, login: 'Chat_Er' }))).toBe(true)
    expect(isBlocked(list, line('x', { userId: '7', login: 'other' }))).toBe(false)
    expect(isBlocked([b({ id: '42', gone: true })], line('x'))).toBe(false)
  })

  it('merges to a union, joining entries that share an id or username', () => {
    const m = mergeBlocked(
      [b({ id: '1', name: 'A' }), b({ login: 'b', name: 'B' })],
      [b({ id: '1', login: 'a', name: 'A' }), b({ id: '2', login: 'b', name: 'B' }), b({ id: '3', name: 'C' })],
      NOW,
    )
    expect(m).toEqual([b({ id: '1', login: 'a', name: 'A' }), b({ login: 'b', id: '2', name: 'B' }), b({ id: '3', name: 'C' })])
  })

  it('lets the later change win between browsers: an unblock beats an older block, a re-block beats an older unblock', () => {
    const blockedEarly = [b({ id: '1', at: NOW - 1000 })]
    const unblockedLater = [b({ id: '1', at: NOW, gone: true })]
    expect(mergeBlocked(blockedEarly, unblockedLater, NOW)).toEqual(unblockedLater)
    expect(mergeBlocked(unblockedLater, blockedEarly, NOW)).toEqual(unblockedLater)
    const reblocked = [b({ id: '1', at: NOW + 5 })]
    expect(mergeBlocked(unblockedLater, reblocked, NOW)).toEqual(reblocked)
  })

  it('drops tombstones older than the limit and keeps newer ones', () => {
    const old = b({ id: '1', at: NOW - (TOMBSTONE_DAYS + 1) * 86_400_000, gone: true })
    const recent = b({ id: '2', at: NOW - 86_400_000, gone: true })
    expect(mergeBlocked([old, recent], [], NOW)).toEqual([recent])
  })

  it('loads a list saved before dates (no at) without losing entries, and it loses to any later change', () => {
    const legacy = cleanBlocked([{ id: '1', login: 'a', name: 'A' }, { login: 'b', name: 'B' }], NOW)
    expect(legacy).toEqual([
      { id: '1', login: 'a', name: 'A', at: 0 },
      { login: 'b', name: 'B', at: 0 },
    ])
    expect(mergeBlocked(legacy, [b({ id: '1', at: NOW - 5, gone: true })], NOW)[0]).toMatchObject({ gone: true })
  })

  it('cleans saved junk', () => {
    expect(cleanBlocked([null, 5, {}, { name: 'x' }, { login: 'OK' }], NOW)).toEqual([{ login: 'ok', name: 'ok', at: 0 }])
  })

  it('cuts the list into parts under the preset limit, keeping every entry in order', () => {
    const many = Array.from({ length: 1000 }, (_, i) => b({ id: String(1_000_000 + i), login: `user_number_${i}`, name: 'ケーキちゃんケーキちゃん' }))
    const parts = chunkBlocked(many)
    expect(parts.length).toBeGreaterThan(1)
    for (const p of parts) expect(new TextEncoder().encode(JSON.stringify({ users: p })).length).toBeLessThan(16_384)
    expect(PART_BYTES).toBeLessThan(16_384)
    expect(parts.flat()).toEqual(many)
    expect(chunkBlocked([])).toEqual([[]])
  })
})

describe('BlockedSync', () => {
  /** An account with presets stored by name, as vex-auth answers /v2/presets/{kind}[/{name}]. */
  function fake(initial: Record<string, Blocked[]>, signedIn = true) {
    const store = new Map(Object.entries(initial))
    const calls: { path: string; method: string }[] = []
    const account = {
      signedIn: () => signedIn,
      async request(path: string, init?: RequestInit) {
        const method = init?.method ?? 'GET'
        calls.push({ path, method })
        const name = path.split('/')[4]
        if (method === 'PUT') store.set(name!, JSON.parse(String(init!.body)).value.users)
        else if (method === 'DELETE') store.delete(name!)
        else return new Response(JSON.stringify({ items: [...store].map(([n, users]) => ({ name: n, value: { users } })) }), { status: 200 })
        return new Response('{}', { status: 200 })
      },
    }
    return { sync: new BlockedSync(account), calls, store }
  }
  const T = Date.now()
  const e = (id: string, o: Partial<Blocked> = {}): Blocked => ({ id, name: id, at: T, ...o })
  const crowd = () => Array.from({ length: 600 }, (_, i) => e(String(1_000_000 + i), { login: `user_number_${i}`, name: 'some chatter name' }))

  it('saves the union to the account when this browser had more', async () => {
    const { sync, store } = fake({ 'part-001': [e('1')] })
    const all = await sync.merge([e('2')])
    expect(all).toEqual([e('1'), e('2')])
    expect(store.get('part-001')).toEqual(all)
  })

  it('writes nothing when the account already has everything, and nothing when signed out', async () => {
    const a = fake({ 'part-001': [e('1')] })
    await a.sync.merge([e('1')])
    expect(a.calls.map((c) => c.method)).toEqual(['GET'])
    const s = fake({}, false)
    expect(await s.sync.merge([e('1')])).toBeNull()
    expect(s.calls).toEqual([])
  })

  it('reads every part back, and removes spare parts when the list shrinks', async () => {
    const many = crowd()
    const { sync, store } = fake({})
    expect(await sync.save(many)).toBe(true)
    expect(store.size).toBeGreaterThan(1)
    expect(await sync.load()).toEqual(many)
    expect(await sync.save(many.slice(0, 3))).toBe(true)
    expect([...store.keys()]).toEqual(['part-001'])
    expect(await sync.load()).toEqual(many.slice(0, 3))
  })

  it('only sends the parts that changed', async () => {
    const many = crowd()
    const { sync, calls } = fake({})
    await sync.save(many)
    calls.length = 0
    await sync.save([...many, e('9')])
    expect(calls.filter((c) => c.method === 'PUT').length).toBe(1)
  })

  it('an unblock in one browser beats an older block in another after merging', async () => {
    const { sync, store } = fake({ 'part-001': [e('1', { at: T + 10, gone: true })] }) // account: unblocked
    const all = await sync.merge([e('1', { at: T })]) // this browser still has the older block
    expect(all).toEqual([e('1', { at: T + 10, gone: true })])
    expect(store.get('part-001')).toEqual(all)
  })
})

describe('chat settings', () => {
  const from = (v: unknown) => (k: string) => (k === 'vods.chat.v3' ? JSON.stringify(v) : null)
  it('defaults flip off and no filter words, and coerces odd saves', () => {
    expect(readSaved(from({}))).toMatchObject({ flip: false, filterWords: [] })
    expect(readSaved(from({ flip: true, filterWords: ['A', 'a', 7] }))).toMatchObject({ flip: true, filterWords: ['a'] })
    expect(readSaved(from({ flip: 'yes', filterWords: 'x' }))).toMatchObject({ flip: false, filterWords: [] })
  })
})
