import { onScopeDispose, ref } from 'vue'

/** Counts down to `done`, for the player's cards: `left` is the seconds to go, null while stopped (and once done). */
export function useCountdown(done: () => void) {
  const left = ref<number | null>(null)
  let timer: ReturnType<typeof setInterval> | undefined
  function stop() {
    clearInterval(timer)
    left.value = null
  }
  function start(seconds: number) {
    stop()
    left.value = seconds
    const until = Date.now() + seconds * 1000
    timer = setInterval(() => {
      left.value = Math.max(0, (until - Date.now()) / 1000)
      if (left.value > 0) return
      stop()
      done()
    }, 100)
  }
  onScopeDispose(stop)
  return { left, start, stop }
}
