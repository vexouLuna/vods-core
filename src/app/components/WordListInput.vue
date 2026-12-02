<script setup lang="ts">
// A list of words typed one at a time: Enter adds the text as one entry (a comma stays part of it, which a
// `/regex{3,}/` needs), and pasted lines add one entry each. An entry is a chip; click it to remove it. `problems`
// marks entries the filter can't use. Built from the shared Ui* controls, so every site gets the same behaviour.
import { computed, ref } from 'vue'

const model = defineModel<string[]>({ required: true })
const props = defineProps<{
  id?: string
  placeholder?: string
  max: number
  /** A reason an entry is refused (shown under the input), or null. */
  validate?: (entry: string) => string | null
  /** Why an entry already in the list isn't used, by entry (its chip is marked and says why on hover). */
  problems?: Record<string, string>
}>()

const text = ref('')
const refused = ref<string | null>(null)
const full = computed(() => model.value.length >= props.max)

/** `list` with the entry added, or as it was when the entry is blank, refused (`refused` says why) or already there. */
function added(list: string[], raw: string): string[] {
  const entry = raw.trim()
  if (!entry) return list
  const why = props.validate?.(entry)
  if (why) {
    refused.value = why
    return list
  }
  refused.value = null
  return list.includes(entry) || list.includes(entry.toLowerCase()) ? list : [...list, entry]
}

function onEnter() {
  if (full.value) return
  model.value = added(model.value, text.value)
  if (!refused.value) text.value = ''
}

function onPaste(e: ClipboardEvent) {
  const pasted = e.clipboardData?.getData('text') ?? ''
  if (!/[\r\n]/.test(pasted)) return // a single line is typed text: it lands in the input as usual
  e.preventDefault()
  let list = model.value
  for (const line of pasted.split(/\r\n|\r|\n/)) if (list.length < props.max) list = added(list, line)
  model.value = list
}

const remove = (entry: string) => (model.value = model.value.filter((w) => w !== entry))
</script>

<template>
  <div class="words">
    <span v-if="model.length" class="chips">
      <UiChip
        v-for="w in model"
        :key="w"
        clickable
        :tone="problems?.[w] ? 'bad' : 'default'"
        class="vods-mono"
        :title="problems?.[w] ? `${problems[w]} Click to remove.` : 'Click to remove'"
        @click="remove(w)"
      >{{ w }} ×</UiChip>
    </span>
    <UiInput
      :id="id"
      v-model="text"
      :placeholder="full ? `At most ${max}` : placeholder"
      :disabled="full"
      :invalid="!!refused"
      @keydown.enter.prevent="onEnter"
      @paste="onPaste"
    />
    <span v-if="refused" class="warn small" role="alert">{{ refused }}</span>
  </div>
</template>

<style scoped>
.words { display: flex; flex-direction: column; gap: 6px; width: 100%; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.small { font-size: 11px; }
.warn { color: var(--vods-warn); line-height: 1.4; }
</style>
