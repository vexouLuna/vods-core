// @vitest-environment happy-dom
import { createApp, defineComponent, h, nextTick, ref } from 'vue'
import { describe, expect, it } from 'vitest'
import WordListInput from '../../src/app/components/WordListInput.vue'

// The site's controls, as plain elements: an input that takes v-model and passes keydown/paste through, a chip button.
const UiInput = defineComponent({
  props: ['modelValue'],
  emits: ['update:modelValue'],
  setup: (props, { emit }) => () => h('input', { value: props.modelValue, onInput: (e: Event) => emit('update:modelValue', (e.target as HTMLInputElement).value) }),
})
const UiChip = defineComponent({ setup: (_, { slots }) => () => h('button', { class: 'chip' }, slots.default?.()) })

function mount(validate?: (v: string) => string | null, max = 50) {
  const words = ref<string[]>([])
  const el = document.createElement('div')
  const app = createApp({ render: () => h(WordListInput, { modelValue: words.value, 'onUpdate:modelValue': (v: string[]) => (words.value = v), max, validate }) })
  app.component('UiInput', UiInput).component('UiChip', UiChip).mount(el)
  const input = el.querySelector('input')!
  const type = async (text: string) => {
    input.value = text
    input.dispatchEvent(new Event('input'))
    await nextTick()
  }
  const key = async (k: string) => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }))
    await nextTick()
  }
  return { words, el, input, type, key }
}

describe('WordListInput', () => {
  it('adds an entry on Enter, and a comma stays part of it', async () => {
    const { words, type, key, input } = mount()
    await type('/^fi{3,}sh$/')
    await key(',')
    expect(words.value).toEqual([])
    await key('Enter')
    expect(words.value).toEqual(['/^fi{3,}sh$/'])
    expect(input.value).toBe('')
  })

  it('does not add a blank or a repeated entry', async () => {
    const { words, type, key } = mount()
    await type('  ')
    await key('Enter')
    await type('word')
    await key('Enter')
    await type('word')
    await key('Enter')
    expect(words.value).toEqual(['word'])
  })

  it('refuses what validate refuses, and says why', async () => {
    const { words, type, key, el } = mount((v) => (v === 'bad' ? 'Nope.' : null))
    await type('bad')
    await key('Enter')
    expect(words.value).toEqual([])
    expect(el.textContent).toContain('Nope.')
  })

  it('adds one entry for each pasted line', async () => {
    const { words, input } = mount()
    const paste = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(paste, 'clipboardData', { value: { getData: () => 'one\r\n/a,b/\n\ntwo' } })
    input.dispatchEvent(paste)
    await nextTick()
    expect(paste.defaultPrevented).toBe(true)
    expect(words.value).toEqual(['one', '/a,b/', 'two'])
  })
})
