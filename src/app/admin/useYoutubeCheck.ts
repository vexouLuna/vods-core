import { useToast } from '@vex/ui/utils'
import { errorText } from '@vex/platform-web'
import { usePoll } from '@vex/platform-web/vue'
import { ref } from 'vue'
import { youtubeCheckMessage } from './health'
import { admin } from './session'

/** The worker's last look at the uploads on YouTube (GET /admin/youtube/videos), polled, and `check` to look again now. */
export function useYoutubeCheck() {
  const toast = useToast()
  const { data, error, loading, refresh } = usePoll((signal) => admin.youtubeVideos(signal), 60_000)
  const checking = ref(false)
  async function check() {
    checking.value = true
    try {
      const res = await admin.checkYoutubeVideos()
      data.value = res
      if (res.last) toast.show(youtubeCheckMessage(res.last), { duration: 4000 })
    } catch (e) {
      toast.show(`Couldn't check the uploads on YouTube: ${errorText(e)}`, { kind: 'error', duration: 6000 })
      void refresh()
    } finally {
      checking.value = false
    }
  }
  return { data, error, loading, refresh, checking, check }
}
