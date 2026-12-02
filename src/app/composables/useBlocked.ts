// The chatters this viewer blocked: kept in this browser, and synced to the account (vex-auth presets) while signed
// in. Anyone can block signed out; signing in merges what this browser has into the account's list. Unblocking
// leaves a dated tombstone so it wins over an older block elsewhere (see mergeBlocked).
import { reactive, watch } from 'vue'
import type { AccountLink } from '../../accountProgress'
import type { ChatLine } from '../../chat/message'
import { BLOCKED_MAX, BlockedSync, blockKey, blockedFrom, cleanBlocked, matches, mergeBlocked, type Blocked } from '../lib/chatFilter'

const KEY = 'vods.chat.blocked.v1'

export interface BlockedList {
  /** Who is blocked now. */
  readonly users: Blocked[]
  readonly full: boolean
  /** False when the line's chatter can't be identified, or the list is full. */
  block(line: ChatLine): boolean
  unblock(b: Blocked): void
  /** Merges this browser's list with the account's (signed in only). Call on sign-in. */
  sync(): Promise<void>
}

let shared: BlockedList | null = null
let link: BlockedSync | null = null

/** Points the list at the signed-in account (null: this browser only). The router does this once. */
export function linkBlocked(account: AccountLink | null): void {
  link = account ? new BlockedSync(account) : null
}

export function useBlocked(): BlockedList {
  if (shared) return shared
  let saved: unknown = []
  try {
    saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') // a list saved before dates were kept loads with at: 0
  } catch {
    // none, or storage is blocked: start empty
  }
  // Everything kept, tombstones too; `users` shows only who is still blocked.
  const state = reactive({ all: cleanBlocked(saved) })
  let fromAccount = false // a list that just came from the account needn't be sent back
  watch(
    () => state.all,
    (all) => {
      try {
        localStorage.setItem(KEY, JSON.stringify(all))
      } catch {
        // not saved; still works for this visit
      }
      if (!fromAccount) void link?.save(all)
    },
    { deep: true, flush: 'sync' },
  )
  shared = {
    get users() {
      return state.all.filter((b) => !b.gone)
    },
    get full() {
      return state.all.length >= BLOCKED_MAX
    },
    block(line) {
      const b = blockedFrom(line)
      if (!b) return false
      const same = state.all.find((x) => matches(x, b))
      if (same && !same.gone) return true
      if (same) {
        delete same.gone
        same.at = b.at
        return true
      }
      if (state.all.length >= BLOCKED_MAX) return false
      state.all.push(b)
      return true
    },
    unblock(b) {
      const same = state.all.find((x) => blockKey(x) === blockKey(b))
      if (same && !same.gone) {
        same.gone = true
        same.at = Date.now()
      }
    },
    async sync() {
      const all = await link?.merge(state.all)
      if (!all) return
      fromAccount = true
      state.all = mergeBlocked(all, [])
      fromAccount = false
    },
  }
  return shared
}
