import { shallowRef } from 'vue'
import { resumeProgress, type Progress, type Vod } from '../../index'
import { useVodsContext } from '../../vue/index'

/** Loads the saved positions, for a list of VODs. */
export function useResume() {
  const { progress } = useVodsContext()
  const saved = shallowRef(new Map<string, Progress>())
  progress
    .list(500)
    .then((all) => (saved.value = new Map(all.map((p) => [p.vodId, p]))))
    .catch(() => undefined)
  /** Where to pick a VOD up, if anywhere: one that grew since it was finished (a playthrough's new stream) at the new part. */
  return (v: Vod) => resumeProgress(saved.value.get(v.id), v.duration)
}
