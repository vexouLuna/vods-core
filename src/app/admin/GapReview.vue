<script setup lang="ts">
// A live job's gaps: where its recording jumps ahead in wall-clock time (`payload.timeline`, [recording start,
// wall-clock start, length] per stretch), as twitch-archive's planning.timeline_holes finds them. Ad breaks are a
// few seconds each; a hole of 5 minutes or more (an outage) pauses the job before `gap_fill` (`payload.gap_review`)
// until each is answered here: fill it from the VOD copy, skip the part that holds it, or keep it as a gap.
import { errorText, type JobOut } from '@vex/platform-web'
import { useToast } from '@vex/ui/utils'
import { computed, ref, watch } from 'vue'
import { toClock } from '../../time'
import type { GapDecision } from './api'
import { admin } from './session'

type Hole = { at: number; wall: number; vod_at?: number; seconds: number; decision?: GapDecision | null; filled?: boolean }

const TOLERANCE = 1 // s of clock jitter that is not a gap (planning.TIMELINE_TOLERANCE)
const REVIEW_SECONDS = 300 // planning.GAP_REVIEW_SECONDS

const props = defineProps<{ job: JobOut }>()
const emit = defineEmits<{ resumed: [] }>()
const toast = useToast()

const holes = computed<Hole[]>(() => {
  const timeline = props.job.payload?.timeline as [number, number, number][] | undefined
  if (!Array.isArray(timeline) || timeline.length < 2) return []
  const out: Hole[] = []
  const [, firstWall, firstLength] = timeline[0]!
  let end = firstWall + firstLength
  for (const [at, wall, length] of timeline.slice(1)) {
    if (wall - end > TOLERANCE) out.push({ at, wall: end, seconds: wall - end })
    end = Math.max(end, wall + length)
  }
  return out
})
const missing = computed(() => holes.value.reduce((n, h) => n + h.seconds, 0))
const long = computed(() => holes.value.filter((h) => h.seconds >= REVIEW_SECONDS))

const review = computed<Hole[]>(() => ((props.job.payload?.gap_review as { holes?: Hole[] } | undefined)?.holes ?? []))
// Paused for the review, or failed filling (the VOD copy is encoded otherwise): answer, and it resumes or retries.
const answering = computed(() => ['paused', 'failed'].includes(props.job.state) && props.job.step === 'gap_fill' && review.value.length > 0)
const skipped = computed(() => (props.job.payload?.skipped_parts as number[] | undefined) ?? [])
const decisions = ref<GapDecision[]>([])
watch(review, (r) => (decisions.value = r.map((h) => h.decision ?? 'keep')), { immediate: true })

const busy = ref(false)
async function answer() {
  busy.value = true
  try {
    toast.show((await admin.gapReview(props.job.id, decisions.value)).message)
    emit('resumed')
  } catch (e) {
    toast.show(errorText(e), { kind: 'error', duration: 5000 })
  } finally {
    busy.value = false
  }
}

const OUTCOME: Record<GapDecision, string> = { fill: 'filled from the VOD copy', skip: 'its part not uploaded', keep: 'kept as a gap' }
function outcome(h: Hole): string {
  return h.filled ? 'filled from the VOD copy' : OUTCOME[h.decision ?? 'keep']
}
</script>

<template>
  <div v-if="holes.length || review.length" class="gaps" :class="{ answering }" role="note">
    <strong>Recording gaps:</strong>
    <span>{{ holes.length }} missing {{ toClock(missing) }} in all<template v-if="long.length">, {{ long.length }} of 5 min or more</template></span>
    <span v-if="skipped.length" class="vods-muted">Not uploaded: part {{ skipped.join(', ') }}</span>

    <form v-if="answering" class="review" @submit.prevent="answer">
      <p class="vods-muted">
        The recording missed these. Fill one from the VOD copy (its audio can be muted where Twitch muted the VOD; only if it is encoded as the recording is), skip the
        upload of the part that holds it (the other parts are uploaded), or keep it as a gap the player jumps over.
      </p>
      <fieldset v-for="(h, i) in review" :key="h.wall">
        <legend>
          {{ toClock(h.seconds) }} missing at {{ toClock(h.at) }} of the recording<template v-if="h.vod_at != null"> ({{ toClock(h.vod_at) }} of the VOD)</template>
        </legend>
        <label class="vxp-check"><input v-model="decisions[i]" type="radio" value="fill" :disabled="busy" /> Fill from the VOD</label>
        <label class="vxp-check"><input v-model="decisions[i]" type="radio" value="skip" :disabled="busy" /> Skip its part</label>
        <label class="vxp-check"><input v-model="decisions[i]" type="radio" value="keep" :disabled="busy" /> Keep the gap</label>
      </fieldset>
      <button type="submit" class="vxp-btn primary" :disabled="busy" :aria-busy="busy">{{ job.state === 'failed' ? 'Apply and retry' : 'Apply and resume' }}</button>
    </form>
    <ul v-else-if="review.length" class="answered">
      <li v-for="h in review" :key="h.wall">{{ toClock(h.seconds) }} at {{ toClock(h.at) }}: {{ outcome(h) }}</li>
    </ul>

    <details v-if="holes.length">
      <summary>Every gap</summary>
      <table class="vods-mono">
        <thead><tr><th scope="col">At (recording)</th><th scope="col">Missing</th></tr></thead>
        <tbody>
          <tr v-for="h in holes" :key="h.wall" :class="{ long: h.seconds >= REVIEW_SECONDS }">
            <td>{{ toClock(h.at) }}</td>
            <td>{{ h.seconds < 60 ? `${h.seconds.toFixed(1)} s` : toClock(h.seconds) }}</td>
          </tr>
        </tbody>
      </table>
    </details>
  </div>
</template>

<style scoped>
.gaps { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; flex-basis: 100%; font-size: 13px; }
.review, .answered, details { flex-basis: 100%; }
.review { display: flex; flex-direction: column; gap: 8px; }
.review p { margin: 0; }
fieldset { display: flex; flex-wrap: wrap; gap: 6px 14px; margin: 0; padding: 6px 10px; border: 1px solid currentColor; border-radius: 6px; }
legend { padding: 0 4px; font-weight: 600; }
.review button { align-self: flex-start; }
.answered { margin: 0; padding-left: 18px; }
table { border-collapse: collapse; margin-top: 6px; }
th, td { padding: 2px 12px 2px 0; text-align: left; }
tr.long { font-weight: 700; }
</style>
