<script setup lang="ts">
// /manage/youtube: every problem the last YouTube check found (GET /admin/youtube/videos), the last two weeks' first and
// then the older ones, which the overview leaves out. Some of those will never be fixed (a removed upload of an old VOD).
import { timeAgo } from '../../lib/time'
import { computed, onMounted } from 'vue'
import { RECENT_PROBLEM_DAYS, splitProblems } from '../../admin/health'
import ManageShell from '../../admin/ManageShell.vue'
import YoutubeProblems from '../../admin/YoutubeProblems.vue'
import { useYoutubeCheck } from '../../admin/useYoutubeCheck'
import { site } from '../../site'

const { data, error, refresh, checking, check } = useYoutubeCheck()
const split = computed(() => splitProblems(data.value?.last))
onMounted(() => (document.title = `YouTube uploads · Manage · ${site.name}`))
</script>

<template>
  <ManageShell title="YouTube uploads">
    <template #actions>
      <UiButton to="/manage">Overview</UiButton>
      <UiButton :loading="checking || !!data?.running" title="Look up every upload on YouTube now (1 API unit per 50 videos)" @click="check">Check now</UiButton>
    </template>

    <UiLoadState
      :error="error"
      :loading="!data"
      :empty="!data?.last"
      error-title="Couldn't load the YouTube check"
      :rows="1"
      row-height="120px"
      @retry="refresh"
    >
      <template #empty>
        <p class="vods-muted small">Not checked yet.</p>
      </template>
      <template v-if="data?.last">
        <p class="vods-muted small">
          Checked {{ timeAgo(data.last.checkedAt) }}: {{ data.last.videos }} uploads of {{ data.last.vods }} VODs.
        </p>
        <section>
          <h2 class="vods-eyebrow">Last {{ RECENT_PROBLEM_DAYS }} days ({{ split.recent.length }})</h2>
          <YoutubeProblems v-if="split.recent.length" :problems="split.recent" />
          <p v-else class="vods-muted small">No problems with VODs from the last {{ RECENT_PROBLEM_DAYS }} days.</p>
        </section>
        <section>
          <h2 class="vods-eyebrow">Older ({{ split.older.length }})</h2>
          <YoutubeProblems v-if="split.older.length" :problems="split.older" />
          <p v-else class="vods-muted small">No problems with older VODs.</p>
        </section>
      </template>
    </UiLoadState>
  </ManageShell>
</template>

<style scoped>
section { margin: 20px 0 28px; }
h2 { margin: 0 0 10px; }
.small { font-size: 12px; }
</style>
