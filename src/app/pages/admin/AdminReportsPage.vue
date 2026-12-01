<script setup lang="ts">
// /manage/reports: chat messages viewers reported (GET /api/v2/chat-reports/users). Users first, most recently reported
// first; /manage/reports?user_key=login:someone lists that user's reports with where each one was (a link to the VOD at
// that time), the reason, the viewer's note and the message. Both are paged. Read-only: a "handled" mark is to come, as
// another column of the reports table.
import { errorText } from '@vex/platform-web'
import type { TableColumn } from '@vex/ui'
import { computed, onMounted, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { CHAT_REPORT_LABELS, toClock } from '../../../index'
import type { ChatReport, ChatReportedUser } from '../../admin/api'
import ManageShell from '../../admin/ManageShell.vue'
import { admin } from '../../admin/session'
import { timeAgo } from '../../lib/time'
import { site } from '../../site'

const route = useRoute()
/** The user whose reports are open, or null for the list of users. */
const userKey = computed(() => (typeof route.query.user_key === 'string' && route.query.user_key ? route.query.user_key : null))

const users = ref<ChatReportedUser[]>([])
const reports = ref<ChatReport[]>([])
const next = ref<string | null>(null)
const loading = ref(false)
const error = ref<string | null>(null)

async function load(more = false) {
  loading.value = true
  error.value = null
  try {
    if (userKey.value) {
      const page = await admin.chatReports(userKey.value, more ? next.value : null)
      reports.value = more ? [...reports.value, ...page.items] : page.items
      next.value = page.next_cursor
    } else {
      const page = await admin.chatReportUsers(more ? next.value : null)
      users.value = more ? [...users.value, ...page.items] : page.items
      next.value = page.next_cursor
    }
  } catch (e) {
    error.value = errorText(e)
  } finally {
    loading.value = false
  }
}

watch(userKey, () => {
  users.value = []
  reports.value = []
  next.value = null
  void load()
})
onMounted(() => {
  document.title = `Reports · Manage · ${site.name}`
  void load()
})

const name = (u: { display_name: string | null; user_login: string | null; user_key: string }) =>
  u.display_name ?? u.user_login ?? u.user_key.replace(/^[a-z]+:/, '')
/** The title of the open user's page: from the newest report. */
const heading = computed(() => (reports.value[0] ? name(reports.value[0]) : userKey.value?.replace(/^[a-z]+:/, '') ?? ''))

const userColumns: TableColumn[] = [
  { key: 'user', label: 'User' },
  { key: 'count', label: 'Reports', align: 'right', mono: true },
  { key: 'reporters', label: 'Reporters', align: 'right', mono: true },
  { key: 'latest', label: 'Latest' },
]
const userRows = computed(() => users.value.map((u) => ({ key: u.user_key, u })))

const reportColumns: TableColumn[] = [
  { key: 'when', label: 'Reported' },
  { key: 'where', label: 'Where in the VOD' },
  { key: 'reason', label: 'Reason' },
  { key: 'message', label: 'Message and note' },
  { key: 'ip', label: 'Reporter' },
]
const reportRows = computed(() => reports.value.map((r) => ({ key: String(r.id), r })))
/** The watch page at that time (the site picks the copy that exists, as /youtube/:id does). */
const at = (r: ChatReport) => `/youtube/${encodeURIComponent(r.vod_id)}?t=${Math.floor(r.offset_seconds)}s`
</script>

<template>
  <ManageShell :title="userKey ? `Reports: ${heading}` : 'Reports'">
    <p v-if="userKey" class="back"><RouterLink to="/manage/reports">← All reported users</RouterLink></p>
    <p v-else class="vods-muted intro">Chat messages viewers reported, no account needed. Addresses are kept for 90 days.</p>

    <UiLoadState
      :error="error"
      :loading="loading && !(userKey ? reports : users).length"
      :empty="!loading && !(userKey ? reports : users).length"
      error-title="Couldn't load the reports"
      :rows="4"
      row-height="44px"
      @retry="load()"
    >
      <template #empty><p class="vods-muted">{{ userKey ? 'No reports for this user.' : 'Nobody has been reported.' }}</p></template>

      <div v-if="!userKey" class="table">
        <UiTable :columns="userColumns" :rows="userRows" row-key="key" label="Reported users">
          <template #cell-user="{ row }">
            <RouterLink :to="{ path: '/manage/reports', query: { user_key: row.u.user_key } }">{{ name(row.u) }}</RouterLink>
            <span v-if="row.u.user_login && row.u.user_login !== name(row.u).toLowerCase()" class="vods-muted vods-mono small"> {{ row.u.user_login }}</span>
          </template>
          <template #cell-count="{ row }">{{ row.u.report_count }}</template>
          <template #cell-reporters="{ row }"><span :title="'Distinct addresses still kept'">{{ row.u.reporter_count }}</span></template>
          <template #cell-latest="{ row }"><span :title="row.u.latest_report_at">{{ timeAgo(row.u.latest_report_at) }}</span></template>
        </UiTable>
      </div>

      <div v-else class="table">
        <UiTable :columns="reportColumns" :rows="reportRows" row-key="key" label="Reports">
          <template #cell-when="{ row }"><span :title="row.r.created_at">{{ timeAgo(row.r.created_at) }}</span></template>
          <template #cell-where="{ row }">
            <RouterLink :to="at(row.r)" class="vods-mono" :title="`Open the VOD at this time`">{{ toClock(row.r.offset_seconds) }}</RouterLink>
            <span class="vods-muted vods-mono small"> in {{ row.r.vod_id }} · {{ row.r.source === 'bot' ? 'live chat' : 'VOD chat' }}</span>
          </template>
          <template #cell-reason="{ row }"><UiChip tone="warn">{{ CHAT_REPORT_LABELS[row.r.reason] ?? row.r.reason }}</UiChip></template>
          <template #cell-message="{ row }">
            <p class="msg">{{ row.r.message_text ?? '(the message is gone)' }}</p>
            <p v-if="row.r.note" class="note vods-muted">“{{ row.r.note }}”</p>
          </template>
          <template #cell-ip="{ row }">
            <span v-if="row.r.reporter_ip" class="vods-mono small">{{ row.r.reporter_ip }}</span>
            <span v-else class="vods-muted small">purged</span>
          </template>
        </UiTable>
      </div>

      <p v-if="next" class="more"><UiButton :loading="loading" @click="load(true)">Load more</UiButton></p>
    </UiLoadState>
  </ManageShell>
</template>

<style scoped>
.intro, .back { margin: 0 0 12px; font-size: 13px; }
.table { overflow-x: auto; }
.small { font-size: 12px; }
.msg { margin: 0; overflow-wrap: anywhere; }
.note { margin: 4px 0 0; font-size: 12px; overflow-wrap: anywhere; }
.more { margin: 12px 0 0; }
</style>
