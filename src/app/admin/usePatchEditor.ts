// The scaffold of the two forms over a VOD's own fields (its details, its header): a draft made from the VOD (again
// whenever the VOD's copy changes), its problems, and a save that sends only what changed.
import { computed, ref, watch, type Ref } from 'vue'
import { errorText } from '@vex/platform-web'
import type { AdminVod, VodPatch } from './api'
import { admin } from './session'

export function usePatchEditor<Draft extends object>(opts: {
  vod: () => AdminVod
  draft: (vod: AdminVod) => Draft
  /** Field → problem. Saving is blocked while there are any. */
  validate: (draft: Draft) => Map<keyof Draft, string>
  patch: (draft: Draft, vod: AdminVod) => VodPatch
  saved: (vod: AdminVod) => void
}) {
  const draft = ref(opts.draft(opts.vod())) as Ref<Draft>
  const error = ref<string | null>(null)
  const saving = ref(false)
  function reset() {
    draft.value = opts.draft(opts.vod())
    error.value = null
  }
  watch(() => JSON.stringify(opts.draft(opts.vod())), reset)

  const errors = computed(() => opts.validate(draft.value))
  const patch = computed(() => opts.patch(draft.value, opts.vod()))
  const dirty = computed(() => Object.keys(patch.value).length > 0)
  /** A VOD merged into another takes only `hidden`. */
  const merged = computed(() => !!opts.vod().merged_into)

  async function save() {
    if (errors.value.size || !dirty.value) return
    saving.value = true
    error.value = null
    try {
      opts.saved(await admin.updateVod(opts.vod().id, patch.value))
    } catch (e) {
      error.value = errorText(e)
    } finally {
      saving.value = false
    }
  }

  return { draft, error, saving, errors, dirty, merged, reset, save }
}
