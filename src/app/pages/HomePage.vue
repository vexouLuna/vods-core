<script setup lang="ts">
// The home page: the cards set on /manage/home, in order (lib/siteOptions): the newest VOD in its own panel (the live
// stream instead, while the channel is live), the newest VOD of a tag in that panel, the two newest of a tag
// (playthroughs) with what each one is, and the most played games. A tag card shows only while its tag is a home
// category, whatever the saved cards say. The full lists are their own pages (the header and each card's "see all" button); a game card
// opens the VODs list narrowed to that game.
import type { LiveStatus } from '../../index'
import { useVods, useVodsContext } from '../../vue/index'
import { computed, shallowRef } from 'vue'
import { useRouter } from 'vue-router'
import LatestOne from '../components/LatestOne.vue'
import LatestTagged from '../components/LatestTagged.vue'
import LatestVod from '../components/LatestVod.vue'
import LiveNow from '../components/LiveNow.vue'
import MostPlayed from '../components/MostPlayed.vue'
import VodsShell from '../components/VodsShell.vue'
import { useGamesPlayed } from '../composables/useGamesPlayed'
import { useResume } from '../composables/useResume'
import { shownHomeCards, siteOptions } from '../lib/siteOptions'
import { tagConfig } from '../lib/vodTags'
import { site } from '../site'
import { listPath, parseListQuery, toApiFilter, toListQuery } from '../lib/listQuery'

const { client } = useVodsContext()
const router = useRouter()

const cards = computed(() => shownHomeCards(siteOptions.value.homeCards, tagConfig.value))

// Only VODs with something to play (an archive without `$cut` sends cut ones too).
const { vods: latestVods } = useVods(() => ({ ...toApiFilter(parseListQuery({}, 'vods')), hideCut: true, page: 1, perPage: 4 }))
const latest = computed(() => latestVods.value[0] ?? null)
// The ones before it, under its chapters.
const earlier = computed(() => latestVods.value.slice(1))

// Offline, or the status call failed: the latest VOD shows as usual.
const live = shallowRef<LiveStatus | null>(null)
client.liveStatus().then((s) => (live.value = s)).catch(() => undefined)

const { games, gamesError, fetchGames } = useGamesPlayed()
const openGame = (game: string) => router.push({ path: listPath('vods'), query: toListQuery({ ...parseListQuery({}), game }) })

const resumeOf = useResume()
</script>

<template>
  <VodsShell>
    <!-- The page's heading for screen readers and outlines; the header already shows the name. -->
    <h1 class="sr-only">{{ site.name }}</h1>
    <section class="top">
      <template v-for="c in cards" :key="c.id">
        <template v-if="c.type === 'live'">
          <LiveNow v-if="live" :live="live" />
          <LatestVod v-else-if="latest" :vod="latest" :progress="resumeOf(latest)" :earlier="earlier" />
        </template>
        <LatestOne v-else-if="c.type === 'vods' && c.count === 1" :tag="c.tag" :resume="resumeOf" />
        <LatestTagged v-else-if="c.type === 'vods'" :tag="c.tag" :resume="resumeOf" />
        <MostPlayed v-else :games="games" :error="gamesError" @game="openGame" @retry="fetchGames(true)" />
      </template>
    </section>
  </VodsShell>
</template>

<style scoped>
.sr-only { position: absolute; width: 1px; height: 1px; margin: -1px; padding: 0; overflow: hidden; clip-path: inset(50%); white-space: nowrap; border: 0; }
.top { display: flex; flex-direction: column; gap: 10px; }
</style>
