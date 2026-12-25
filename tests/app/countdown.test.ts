import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'
import { useCountdown } from '../../src/app/composables/useCountdown'

describe('useCountdown', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup() {
    const done = vi.fn()
    const scope = effectScope()
    return { done, scope, ...scope.run(() => useCountdown(done))! }
  }

  it('counts down and is done once', () => {
    const c = setup()
    expect(c.left.value).toBeNull()
    c.start(8)
    expect(c.left.value).toBe(8)
    vi.advanceTimersByTime(3000)
    expect(c.left.value).toBe(5)
    vi.advanceTimersByTime(20_000)
    expect(c.done).toHaveBeenCalledOnce()
    expect(c.left.value).toBeNull()
  })

  it('stopped, restarted or gone with its scope, the old count never ends', () => {
    const c = setup()
    c.start(1)
    c.stop()
    vi.advanceTimersByTime(2000)
    c.start(1)
    c.start(5)
    vi.advanceTimersByTime(2000)
    expect(c.left.value).toBe(3)
    c.scope.stop()
    vi.advanceTimersByTime(10_000)
    expect(c.done).not.toHaveBeenCalled()
  })
})
