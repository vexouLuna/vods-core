<script setup lang="ts">
// "Report" in a chatter's user card: tell the managers about one chat message. No account needed. A reason and an
// optional note go to the archive, which keeps the message, who sent it and where in the VOD it was.
import { errorText } from '@vex/platform-web'
import { computed, ref, watch } from 'vue'
import { CHAT_REPORT_LABELS, CHAT_REPORT_NOTE_MAX, CHAT_REPORT_REASONS, ProblemError, type ChatMessage, type ChatReportReason } from '../../index'
import { useVodsContext } from '../../vue/index'
import { lineText } from '../lib/chatFilter'

const props = defineProps<{
  /** The message being reported; null keeps the dialog closed. */
  line: ChatMessage | null
  vodId: string
}>()
const emit = defineEmits<{ close: [] }>()

const { client } = useVodsContext()

const reasonOpts = CHAT_REPORT_REASONS.map((value) => ({ value, label: CHAT_REPORT_LABELS[value] }))
const reason = ref<ChatReportReason | undefined>(undefined)
const note = ref('')
const state = ref<'idle' | 'sending' | 'sent'>('idle')
const error = ref<string | null>(null)

// A fresh form for each message.
watch(
  () => props.line,
  () => {
    reason.value = undefined
    note.value = ''
    state.value = 'idle'
    error.value = null
  },
)

const left = computed(() => CHAT_REPORT_NOTE_MAX - note.value.length)
const canSend = computed(() => !!props.line && !!reason.value && left.value >= 0 && state.value === 'idle')

/** What went wrong, in words: the archive's refusals the viewer can act on, else its own detail. */
function whyNot(e: unknown): string {
  if (e instanceof ProblemError) {
    if (e.status === 429) return `You've sent a lot of reports. ${e.retryAfterText()}`
    if (e.code === 'message_not_found' || e.code === 'vod_not_found') return "The archive can't find that message any more."
  }
  return `Couldn't send the report (${errorText(e)}).`
}

async function send() {
  const m = props.line
  if (!m || !reason.value) return
  state.value = 'sending'
  error.value = null
  try {
    await client.reportChat({
      vod_id: props.vodId,
      offset_seconds: Math.max(0, m.at),
      source: m.source,
      message_id: m.id,
      reason: reason.value,
      ...(note.value.trim() && { note: note.value.trim() }),
    })
    state.value = 'sent'
  } catch (e) {
    error.value = whyNot(e)
    state.value = 'idle'
  }
}
</script>

<template>
  <UiDialog :open="!!line" title="Report this message" width="440px" @update:open="(v: boolean) => !v && emit('close')">
    <template v-if="line">
      <p v-if="state === 'sent'" class="sent" role="status">Sent. Thank you: the managers will take a look.</p>
      <template v-else>
        <blockquote class="quote">
          <span class="who">{{ line.user }}</span>
          <span class="said">{{ lineText(line) }}</span>
        </blockquote>
        <UiField label="Why?">
          <template #default="{ id }">
            <UiSelect :id="id" v-model="reason" :options="reasonOpts" placeholder="Pick a reason" width="100%" />
          </template>
        </UiField>
        <UiField label="Anything to add? (optional)" :error="left < 0 ? `${-left} too many characters` : undefined">
          <UiTextarea v-model="note" :rows="3" :invalid="left < 0" placeholder="What the managers should know" />
        </UiField>
        <p class="vods-muted small count" :class="{ over: left < 0 }">{{ left }} characters left</p>
        <UiCallout v-if="error" tone="error" title="Not sent">{{ error }}</UiCallout>
        <p class="vods-muted small">No account needed. The archive keeps the message, where in the VOD it was, and your address for 90 days.</p>
      </template>
    </template>
    <template #actions="{ close }">
      <UiButton @click="close">{{ state === 'sent' ? 'Close' : 'Cancel' }}</UiButton>
      <UiButton v-if="state !== 'sent'" variant="primary" :disabled="!canSend" :loading="state === 'sending'" @click="send">Send report</UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.quote { margin: 0 0 12px; padding: 8px 10px; border-left: 3px solid var(--vods-line); background: var(--vods-surface); font-size: 13px; overflow-wrap: anywhere; }
.who { font-weight: 600; margin-right: 6px; }
.small { font-size: 12px; }
.count { margin: 2px 0 8px; text-align: right; }
.count.over { color: var(--vods-bad, var(--vods-accent)); }
.sent { margin: 0; }
</style>
