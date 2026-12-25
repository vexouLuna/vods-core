import { readFileSync } from 'node:fs'
import { vi } from 'vitest'
import { normalizeVod } from '../src/api/normalize'
import type { RawCommentPage, RawVod } from '../src/api/types'
import { YT_STATE, type PlayerLike } from '../src/player'
import type { KeyValueStorage } from '../src/progress'
import type { Chapter, Upload, Vod } from '../src/types'

export function rawFixture<T = RawVod>(name: string): T {
  return JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8')) as T
}

export const fixtureVod = (name: string): Vod => normalizeVod(rawFixture(name))
export const fixtureComments = (): RawCommentPage => rawFixture<RawCommentPage>('comments-plain-0')

/** A YouTube player that does what it's told at once; `state` is what it reports. */
export function fakePlayer() {
  const state = { id: '', t: 0, s: YT_STATE.UNSTARTED as number, vol: 100, muted: false, rate: 1 }
  const player: PlayerLike & { state: typeof state } = {
    state,
    loadVideoById: vi.fn((id: string, start = 0) => Object.assign(state, { id, t: start, s: YT_STATE.PLAYING })),
    cueVideoById: vi.fn((id: string, start = 0) => Object.assign(state, { id, t: start, s: YT_STATE.CUED })),
    seekTo: vi.fn((t: number) => (state.t = t)),
    playVideo: vi.fn(() => (state.s = YT_STATE.PLAYING)),
    pauseVideo: vi.fn(() => (state.s = YT_STATE.PAUSED)),
    getCurrentTime: () => state.t,
    getPlayerState: () => state.s,
    mute: vi.fn(() => (state.muted = true)),
    unMute: vi.fn(() => (state.muted = false)),
    isMuted: () => state.muted,
    setVolume: vi.fn((v: number) => (state.vol = v)),
    getVolume: () => state.vol,
    setPlaybackRate: vi.fn((r: number) => (state.rate = r)),
    getPlaybackRate: () => state.rate,
    destroy: vi.fn(),
  }
  return player
}

/** A browser storage in memory. */
export function memoryStorage(): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}

/** A made-up VOD for edge cases the real ones don't cover. */
export function makeVod(opts: { duration: number; parts: (number | null)[]; chapters?: Partial<Chapter>[]; type?: 'vod' | 'live' }): Vod {
  const uploads: Upload[] = opts.parts.map((d, i) => ({ id: `yt${i + 1}`, type: opts.type ?? 'vod', part: i + 1, duration: d, thumbnail: null, preview: null }))
  return {
    id: 'v1',
    title: 'test',
    createdAt: new Date('2026-01-01T00:00:00Z'),
    duration: opts.duration,
    chapters: (opts.chapters ?? []).map((c) => ({ name: 'Game', gameId: null, image: null, start: 0, end: 0, restricted: false, ...c })),
    uploads,
    drive: [],
    thumbnail: null,
    streamId: null,
    tags: [],
  }
}
