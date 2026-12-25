import { isActive } from '@vex/platform-web'
import { usePoll } from '@vex/platform-web/vue'
import { computed } from 'vue'
import { platform, vodSubject } from './platform'

/** A VOD's latest jobs, polled on their own so the page's open forms keep their drafts (none while there's no id). */
export function useVodJobs(id: () => string | undefined) {
  const { data, refresh: refreshJobs } = usePoll((signal) => {
    const vodId = id()
    return vodId ? platform.jobs({ subject: vodSubject(vodId), limit: 20 }, signal) : Promise.resolve(null)
  }, 5_000)
  const jobs = computed(() => data.value?.items ?? [])
  const activeJobs = computed(() => jobs.value.filter((j) => isActive(j.state)).length)
  return { jobs, activeJobs, refreshJobs }
}
