import { describe, expect, it } from 'vitest'
import type { ChatLine } from '../../src/chat/message'
import { readSaved } from '../../src/app/composables/useChatSettings'
import { BlockedSync, blockedFrom, cleanBlocked, cleanWords, isBlocked, mergeBlocked, wordFilter, BLOCKED_MAX } from '../../src/app/lib/chatFilter'

const line = (text: string, over: Partial<ChatLine> = {}): ChatLine =>
  ({ id: '1', user: 'Chat_Er', login: 'chat_er', userId: '42', tokens: [{ kind: 'text', text }], ...over }) as ChatLine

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
    const emote = { kind: 'emote', emote: { code: 'KEKW' }, overlays: [], modifiers: [] }
    expect(wordFilter(['kekw'])!(line('', { tokens: [emote] as never }))).toBe(true)
  })
})

describe('cleanWords', () => {
  it('trims, lower-cases, drops blanks and repeats and non-strings', () => {
    expect(cleanWords([' A ', 'a', '', 3, 'b'])).toEqual(['a', 'b'])
    expect(cleanWords('x')).toEqual([])
  })
})

describe('block list', () => {
  it('blocks by id and by username, and not a line that names no one', () => {
    expect(blockedFrom(line('x'))).toEqual({ id: '42', login: 'chat_er', name: 'Chat_Er' })
    expect(blockedFrom(line('x', { userId: null, login: null }))).toBeNull()
    const list = [{ id: '42', name: 'a' }]
    expect(isBlocked(list, line('x', { login: null }))).toBe(true)
    expect(isBlocked([{ login: 'chat_er', name: 'a' }], line('x', { userId: null, login: 'Chat_Er' }))).toBe(true)
    expect(isBlocked(list, line('x', { userId: '7', login: 'other' }))).toBe(false)
  })

  it('merges to a union, joining entries that share an id or username', () => {
    const m = mergeBlocked([{ id: '1', name: 'A' }, { login: 'b', name: 'B' }], [{ id: '1', login: 'a', name: 'A' }, { id: '2', login: 'b', name: 'B' }, { id: '3', name: 'C' }])
    expect(m).toEqual([{ id: '1', login: 'a', name: 'A' }, { login: 'b', id: '2', name: 'B' }, { id: '3', name: 'C' }])
  })

  it('cleans saved junk and caps the size', () => {
    expect(cleanBlocked([null, 5, {}, { name: 'x' }, { login: 'OK' }])).toEqual([{ login: 'ok', name: 'ok' }])
    expect(cleanBlocked(Array.from({ length: 400 }, (_, i) => ({ id: String(i), name: 'n' }))).length).toBe(BLOCKED_MAX)
  })
})

describe('BlockedSync', () => {
  function fake(remote: unknown[], signedIn = true) {
    const calls: { path: string; method: string; body?: unknown }[] = []
    const account = {
      signedIn: () => signedIn,
      async request(path: string, init?: RequestInit) {
        calls.push({ path, method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : undefined })
        return new Response(JSON.stringify({ items: [{ name: 'blocked', value: { users: remote } }] }), { status: 200 })
      },
    }
    return { sync: new BlockedSync(account), calls }
  }

  it('saves the union to the preset when this browser had more', async () => {
    const { sync, calls } = fake([{ id: '1', name: 'A' }])
    const all = await sync.merge([{ id: '2', name: 'B' }])
    expect(all).toEqual([{ id: '1', name: 'A' }, { id: '2', name: 'B' }])
    expect(calls.at(-1)).toMatchObject({ path: '/v2/presets/vods.chat/blocked', method: 'PUT', body: { value: { users: all } } })
  })

  it('writes nothing when the account already has everything, and nothing when signed out', async () => {
    const a = fake([{ id: '1', name: 'A' }])
    await a.sync.merge([{ id: '1', name: 'A' }])
    expect(a.calls.map((c) => c.method)).toEqual(['GET'])
    const b = fake([], false)
    expect(await b.sync.merge([{ id: '1', name: 'A' }])).toBeNull()
    expect(b.calls).toEqual([])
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
