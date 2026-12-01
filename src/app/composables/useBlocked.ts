// The chatters this viewer blocked: kept in this browser, and synced to the account (vex-auth presets) while signed
// in. Anyone can block signed out; signing in merges what this browser has into the account's list.
import { reactive, watch } from 'vue'
import type { AccountLink } from '../../accountProgress'
import type { ChatLine } from '../../chat/message'
import { BLOCKED_MAX, BlockedSync, blockKey, blockedFrom, cleanBlocked, matches, type Blocked } from '../lib/chatFilter'

const KEY = 'vods.chat.blocked.v1'

export interface BlockedList {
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
    saved = JSON.parse(localStorage.getItem(KEY) ?? '[]')
  } catch {
    // none, or storage is blocked: start empty
  }
  const state = reactive({ users: cleanBlocked(saved) })
  let fromAccount = false // a list that just came from the account needn't be sent back
  watch(
    () => state.users,
    (users) => {
      try {
        localStorage.setItem(KEY, JSON.stringify(users))
      } catch {
        // not saved; still works for this visit
      }
      if (!fromAccount) void link?.save(users)
    },
    { deep: true, flush: 'sync' },
  )
  shared = {
    get users() {
      return state.users
    },
    get full() {
      return state.users.length >= BLOCKED_MAX
    },
    block(line) {
      const b = blockedFrom(line)
      if (!b) return false
      if (state.users.some((x) => matches(x, b))) return true
      if (state.users.length >= BLOCKED_MAX) return false
      state.users.push(b)
      return true
    },
    unblock(b) {
      state.users = state.users.filter((x) => blockKey(x) !== blockKey(b))
    },
    async sync() {
      const all = await link?.merge(state.users)
      if (!all) return
      fromAccount = true
      state.users = all
      fromAccount = false
    },
  }
  return shared
}
