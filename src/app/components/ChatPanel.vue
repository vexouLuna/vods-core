<script setup lang="ts">
// Chat replay beside (or under) the player. Follows the newest line unless you scroll up; then a button takes you
// back down. Settings (which recording, delay, timestamps, badges, names, name colours, emote sources, size) are
// the viewer's own. The live recording (doomtp-bot's) also has notices (subs, raids, redemptions), rewards, bits and
// removed messages; the VOD recording (Twitch's replay) has none of those. A chatter's name opens their user card.
import { toClock, type ChatLine as Line, type ChatMessage, type ChatSource, type ChatSources, type EmoteToken } from '../../index'
import { ChatLine, UserCard } from '@vex/platform-web/vue'
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import EmoteMenu from './EmoteMenu.vue'
import ReportDialog from './ReportDialog.vue'
import { useBlocked } from '../composables/useBlocked'
import { blockKey, blockedFrom, entryProblem, entryProblems, isBlocked, wordFilter, FILTER_WORDS_MAX, FILTER_WORD_MAX } from '../lib/chatFilter'
import WordListInput from './WordListInput.vue'
import { DELAY_LIMIT, WIDTH_DEFAULT, WIDTH_MAX, WIDTH_MIN, type ChatSettings } from '../composables/useChatSettings'

const props = defineProps<{
  messages: ChatMessage[]
  settings: ChatSettings
  error?: string | null
  /** The first page is on its way. */
  loading?: boolean
  /** The archive has no chat for this VOD. */
  noChat?: boolean
  playing: boolean
  /** Messages each recording has for this VOD; null until chat's first page (or from an older archive). */
  sources?: ChatSources | null
  /** The recording being shown. */
  served?: ChatSource | null
  /** The VOD being watched, which a report names; without it the Report button is hidden. */
  vodId?: string
}>()
const emit = defineEmits<{ hide: [] }>()

const blocked = useBlocked()
/** What's shown: without lines that have a filtered word or come from a blocked chatter. */
// Compiled when the words change, not per message. A regex that turns out slow on a message is switched off by the
// filter and listed here (set after the fact, so the list can change what's shown without a loop).
const slow = ref<string[]>([])
watch(() => props.settings.filterWords, () => (slow.value = []))
const hideWords = computed(() =>
  wordFilter(props.settings.filterWords, (entry) => queueMicrotask(() => { if (!slow.value.includes(entry)) slow.value = [...slow.value, entry] })),
)
const WHY = {
  invalid: 'Not a valid regular expression, so it is ignored.',
  risky: 'A repeat inside a repeat, like (a+)+, can freeze the page, so it is ignored.',
  slow: 'This pattern took too long on a message, so it is switched off.',
}
/** The entries the filter isn't using, with why. */
const wordProblems = computed<Record<string, string>>(() => ({
  ...Object.fromEntries(Object.entries(entryProblems(props.settings.filterWords)).map(([w, p]) => [w, WHY[p]])),
  ...Object.fromEntries(slow.value.map((w) => [w, WHY.slow])),
}))
/** Refuses what the filter couldn't use: too long, or a /regex/ that doesn't compile or is risky. */
function checkWord(v: string): string | null {
  if (v.length > FILTER_WORD_MAX) return `At most ${FILTER_WORD_MAX} characters`
  const p = entryProblem(v.trim())
  return p ? WHY[p].replace(', so it is ignored.', '.') : null
}
const shown = computed(() => {
  const hide = hideWords.value
  const users = blocked.users
  if (!hide && !users.length) return props.messages
  return props.messages.filter((m) => !(hide?.(m) ?? false) && !isBlocked(users, m))
})
/** The message a Report from this card is about: the archive finds it by its source and id, so a line without those can't be reported. */
function reportable(line: Line): ChatMessage | null {
  const m = line as ChatMessage
  if (!props.vodId || !m.id || !m.source || typeof m.at !== 'number') return null
  return m.kind === 'message' || m.system ? m : null // a notice with no message of its own has no text to report
}
const reporting = shallowRef<ChatMessage | null>(null)
const blockedOpts = computed(() => blocked.users.map((b) => ({ value: blockKey(b), label: b.name })))
const unblockAll = (keys: string[]) => {
  for (const b of [...blocked.users]) if (!keys.includes(blockKey(b))) blocked.unblock(b)
}
const noFilter = computed(() => !!props.messages.length && !shown.value.length)

const lines = ref<HTMLElement | null>(null)
const following = ref(true)

function atBottom(el: HTMLElement) {
  return el.scrollHeight - el.clientHeight - el.scrollTop < 48
}
function onScroll() {
  if (lines.value) following.value = atBottom(lines.value)
}
function toBottom() {
  following.value = true
  if (lines.value) lines.value.scrollTop = lines.value.scrollHeight
}
// The emote menu, for one emote at a time: clicking the open one again closes it. Chat holds still while it's open
// (new lines would scroll its emote away), and catches up once it closes.
const menu = shallowRef<{ token: EmoteToken; anchor: HTMLElement } | null>(null)
function toggleMenu(token: EmoteToken, anchor: HTMLElement) {
  card.value = null
  menu.value = menu.value?.anchor === anchor ? null : { token, anchor }
}
// The user card a name opens works the same way.
const card = shallowRef<{ line: Line; anchor: HTMLElement } | null>(null)
function toggleCard(line: Line, anchor: HTMLElement) {
  menu.value = null
  card.value = card.value?.anchor === anchor ? null : { line, anchor }
}

watch([shown, menu, card], async () => {
  if (!following.value || menu.value || card.value) return
  await nextTick()
  if (lines.value) lines.value.scrollTop = lines.value.scrollHeight
})

const fmtDelay = (d: number) => `${d > 0 ? '+' : ''}${d.toFixed(1)}s`
const colorOpts = [
  { value: 'readable' as const, label: 'readable' },
  { value: 'raw' as const, label: 'exact' },
]
const SOURCE_LABEL: Record<ChatSource, string> = { bot: 'Live', replay: 'VOD' }
const sourceOpts = computed(() =>
  (['bot', 'replay'] as const).map((value) => {
    const disabled = props.sources?.[value] === 0
    return { value, label: SOURCE_LABEL[value], disabled, title: disabled ? `No ${SOURCE_LABEL[value].toLowerCase()} chat for this VOD` : undefined }
  }),
)
/** The switch shows the recording on screen; picking one saves it as the viewer's choice. */
const source = computed<ChatSource>({
  get: () => props.served ?? props.settings.source,
  set: (v) => {
    props.settings.source = v
  },
})
const missing = computed(() => sourceOpts.value.filter((o) => o.disabled).map((o) => o.label))
/** The VOD recording has no usernames to trust, so it shows display names only (the saved choice stays). */
const vodChat = computed(() => source.value === 'replay')
const nameOpts = computed(() =>
  [
    { value: 'display' as const, label: 'Display name' },
    { value: 'login' as const, label: 'Username' },
    { value: 'both' as const, label: 'Both' },
  ].map((o) => {
    const off = vodChat.value && o.value !== 'display'
    return { ...o, disabled: off, title: off ? 'Live chat only' : undefined }
  }),
)
const names = computed<ChatSettings['names']>({
  get: () => (vodChat.value ? 'display' : props.settings.names),
  set: (v) => {
    props.settings.names = v
  },
})

const widthOpts = [
  { value: 'fixed', label: 'Fixed' },
  { value: 'auto', label: 'Largest video' },
]
const widthMode = computed({
  get: () => (props.settings.autoWidth ? 'auto' : 'fixed'),
  set: (v: string | undefined) => {
    if (v) props.settings.autoWidth = v === 'auto'
  },
})
const sizeOpts = [
  { value: 's' as const, label: 'S' },
  { value: 'm' as const, label: 'M' },
  { value: 'l' as const, label: 'L' },
]
</script>

<template>
  <aside class="chat" :class="`size-${settings.size}`" aria-label="Chat replay">
    <div class="head">
      <UiButton size="sm" variant="ghost" icon label="Hide chat" @click="emit('hide')">{{ settings.flip ? '⇤' : '⇥' }}</UiButton>
      <span class="vods-eyebrow">Chat replay</span>
      <span class="spacer"></span>
      <UiChip v-if="settings.delay" clickable tone="accent" class="vods-mono" title="Chat delay: click to reset" @click="settings.delay = 0">
        {{ fmtDelay(settings.delay) }}
      </UiChip>
      <UiPopover align="right" width="min(300px, calc(100vw - 24px))" role="dialog">
        <template #trigger="{ toggle, open }">
          <UiButton size="sm" variant="ghost" icon label="Chat settings" class="cog" :pressed="open" @click="toggle"><UiIcon name="settings" /></UiButton>
        </template>
        <div class="settings">
          <div class="vods-eyebrow">Chat settings</div>
          <div class="set col">
            <span>Chat recording</span>
            <UiSegmented v-model="source" :options="sourceOpts" label="Chat recording" />
            <span v-for="l in missing" :key="l" class="vods-muted small">No {{ l.toLowerCase() }} chat for this VOD.</span>
            <span v-if="vodChat" class="warn small" role="note"
              >VOD chat has less: no subs, raids, redemptions, bits or removed messages, and display names only.</span
            >
          </div>
          <div class="set col">
            <span>Chat delay <span class="vods-muted small">shift-click for ±1s</span></span>
            <span class="row">
              <UiStepper v-model="settings.delay" :step="0.1" :min="-DELAY_LIMIT" :max="DELAY_LIMIT" size="sm" unit="s" label="Chat delay in seconds" />
              <UiButton size="sm" variant="ghost" :disabled="!settings.delay" @click="settings.delay = 0">reset</UiButton>
            </span>
          </div>
          <div class="set"><label for="chat-ts">Timestamps</label><UiSwitch id="chat-ts" v-model="settings.timestamps" /></div>
          <div class="set"><label for="chat-badges">Badges</label><UiSwitch id="chat-badges" v-model="settings.badges" /></div>
          <div class="set col">
            <span>Names</span>
            <UiSegmented v-model="names" :options="nameOpts" label="Names" />
          </div>
          <div class="set col">
            <span>Name colours <span class="vods-muted small">as chosen by each chatter</span></span>
            <UiSegmented v-model="settings.colors" :options="colorOpts" label="Name colours" />
          </div>
          <div class="set">
            <span>Emotes</span>
            <span class="row">
              <UiChip v-for="(on, k) in settings.emotes" :key="k" clickable :active="on" @click="settings.emotes[k] = !on">{{ k }}</UiChip>
            </span>
          </div>
          <div class="set"><span>Text size</span><UiSegmented v-model="settings.size" :options="sizeOpts" label="Text size" /></div>
          <div class="set">
            <label for="chat-flip">Flip chat side <span class="vods-muted small">left, or above the video on phones</span></label>
            <UiSwitch id="chat-flip" v-model="settings.flip" />
          </div>
          <div class="set col">
            <label for="chat-filter">Filter words <span class="vods-muted small">hides messages with them</span></label>
            <WordListInput id="chat-filter" v-model="settings.filterWords" :max="FILTER_WORDS_MAX" :validate="checkWord" :problems="wordProblems" placeholder="add a word or /regex/, then Enter" />
            <span class="vods-muted small">Whole words, any case. Between slashes it's a regular expression: /pattern/. Click an entry to remove it.</span>
          </div>
          <div class="set col">
            <label for="chat-blocked">Blocked users <span class="vods-muted small">remove one to unblock</span></label>
            <UiTagInput v-if="blockedOpts.length" id="chat-blocked" :model-value="blockedOpts.map((o) => o.value)" :options="blockedOpts" @update:model-value="unblockAll" />
            <span v-else class="vods-muted small">Nobody. Block someone from their name's card.</span>
          </div>
          <div class="set col">
            <span>Chat width <span class="vods-muted small">on phones chat sits below</span></span>
            <UiSegmented v-model="widthMode" :options="widthOpts" label="Chat width" />
            <span v-if="!settings.autoWidth" class="row wide">
              <UiSlider v-model="settings.width" :min="WIDTH_MIN" :max="WIDTH_MAX" :step="10" label="Chat width in pixels" class="grow" />
              <span class="vods-mono small pct">{{ settings.width }}px</span>
              <UiButton size="sm" variant="ghost" :disabled="settings.width === WIDTH_DEFAULT" @click="settings.width = WIDTH_DEFAULT">reset</UiButton>
            </span>
          </div>
        </div>
      </UiPopover>
    </div>

    <div ref="lines" class="lines" aria-live="off" @scroll.passive="onScroll">
      <p v-if="error" class="note vods-muted">Chat didn't load ({{ error }}). It tries again as the video plays.</p>
      <p v-else-if="noChat" class="note vods-muted">This VOD has no chat recording.</p>
      <p v-else-if="loading && !messages.length" class="note vods-muted"><UiSpinner :size="12" /> Loading chat…</p>
      <p v-else-if="noFilter" class="note vods-muted">Every message here is filtered or blocked.</p>
      <p v-else-if="!messages.length" class="note vods-muted">{{ playing ? 'No messages at this point yet.' : 'Chat replays along with the video. Press play to start it.' }}</p>
      <ChatLine
        v-for="m in shown"
        :key="m.id"
        class="line"
        :line="m"
        :badges="settings.badges"
        :colors="settings.colors"
        :names="names"
        :emotes="settings.emotes"
        :open-token="menu?.token ?? null"
        user-cards
        :user-open="card?.line === m"
        @emote-menu="toggleMenu"
        @user="toggleCard"
      >
        <template v-if="settings.timestamps" #before><span class="ts vods-mono">{{ toClock(m.at) }}</span></template>
      </ChatLine>
    </div>
    <EmoteMenu v-if="menu" :token="menu.token" :anchor="menu.anchor" :enabled="settings.emotes" @close="menu = null" />
    <UserCard v-if="card" :line="card.line" :anchor="card.anchor" :colors="settings.colors" @close="card = null">
      <template #actions="{ line, close }">
        <UiButton v-if="blockedFrom(line)" size="sm" variant="ghost" :disabled="blocked.full" :title="blocked.full ? 'The block list is full' : undefined" @click="blocked.block(line); close()">Block</UiButton>
        <UiButton v-if="reportable(line)" size="sm" variant="ghost" @click="reporting = reportable(line); close()">Report</UiButton>
      </template>
    </UserCard>
    <ReportDialog :line="reporting" :vod-id="vodId ?? ''" @close="reporting = null" />
    <UiButton v-if="!following" class="jump" size="sm" variant="primary" @click="toBottom">↓ Latest messages</UiButton>
  </aside>
</template>

<style scoped>
.chat { position: relative; display: flex; flex-direction: column; min-height: 0; background: #0b0b0d; }
.head { display: flex; align-items: center; gap: 6px; height: 40px; padding: 0 6px; border-bottom: 1px solid var(--vods-line); flex: none; }
.spacer { flex: 1; }
.settings { display: flex; flex-direction: column; padding: 8px; gap: 2px; }
.set { display: flex; justify-content: space-between; align-items: center; gap: 10px; padding: 6px 0; font-size: 13px; }
.set.col { flex-direction: column; align-items: flex-start; gap: 6px; }
.row { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.row.wide { width: 100%; flex-wrap: nowrap; }
.grow { flex: 1; min-width: 0; }
.pct { width: 5.5ch; text-align: right; }
.small { font-size: 11px; }
.warn { color: var(--vods-warn); line-height: 1.4; }
.cog { color: var(--vods-ink); font-size: 17px; }
.lines {
  flex: 1; min-height: 0; overflow-y: auto; padding: 8px 12px; display: flex; flex-direction: column; gap: 3px;
  font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; scrollbar-width: thin; scrollbar-color: var(--vods-line) transparent;
}
.size-s .lines { font-size: 12px; }
.size-l .lines { font-size: 15px; }
.note { margin: auto; text-align: center; font-size: 13px; }
.ts { color: var(--vods-muted); font-size: 10px; margin-right: 6px; opacity: 0.7; }
.jump { position: absolute; left: 50%; bottom: 12px; transform: translateX(-50%); }
</style>
