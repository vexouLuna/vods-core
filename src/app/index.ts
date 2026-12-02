// The vods site itself: its pages, the Manage dashboard, the router and the wiring between them. A site is this plus
// its own config, branding and look (`ui`): its main.ts calls createVodsApp() and mounts what it returns.
import { useToast } from '@vex/ui/utils'
import { createAccount } from '@vex/ui/account'
import { twitchUserLookup } from '@vex/platform-web/chat'
import { createPlatformUi } from '@vex/platform-web/vue'
import { createApp, type App as VueApp } from 'vue'
import { createRouter, createWebHistory, RouterLink, type Router } from 'vue-router'

import type { VodsConfig } from '../config'
import { createVods } from '../vue'

import './styles/tokens.css'

import App from './App.vue'
import { configureArt, type VodsArt } from './art'
import { setupVodsSite } from './setup'
import { installVodsSession, vodsRoutes } from './router'
import type { VodsSite } from './site'
import { installUi, type VodsUi } from './ui'

export { DEFAULT_TAGS, site, type TagStyle, type VodsSite } from './site'
export { art, type VodsArt } from './art'
export type { UiShellComponent, VodsUi, VodsUiComponents } from './ui'

export interface VodsAppOptions {
  /** The channel and its archive API (`defineVodsConfig`). */
  config: VodsConfig
  /** What tells this site from the other vods sites: its network id, name, Twitch link, and tags. */
  site: Partial<VodsSite> & Pick<VodsSite, 'id' | 'name' | 'twitchUrl'>
  /**
   * The site's look: the controls the pages are built from (registered as Ui*) and its shell. `deepField` from
   * `@vex/vods-core/deep-field` for a Deep Field site, with its `deep-field.css`.
   */
  ui: VodsUi
  /** The worker's admin API, for the Manage pages. Default `/backend-admin` on the same origin. */
  adminBase?: string
  /**
   * vex-auth's URL, the shared *.vexoul.net sign-in. Empty turns sign-in off (the menu's "Sign in" is greyed
   * out); a site that isn't registered with vex-auth leaves it empty.
   */
  authBase?: string
  /**
   * The archive's client id at vex-auth, for the quiet admin check: the worker's ARCHIVE_ADMIN_AUTH_CLIENT_ID.
   * Default `vods-admin`.
   */
  adminClientId?: string
  /** The commit the site was built from, shown in the footer. */
  commit?: string
  /**
   * The site's own art for the app's stand-ins (a VOD with no thumbnail, the Twitch mark). Unset, plain placeholders:
   * e.g. vex-ui's `{ noThumbnail: VxNoThumbnail, twitchGlyph: VxTwitchGlyph }`.
   */
  art?: VodsArt
  /**
   * Where chat's user cards look a chatter up on Twitch: doomtp-bot's `/api/v2/twitch/users`, with this site's origin
   * in the bot's USER_LOOKUP_ORIGINS. Unset, a card shows only what the chat line knows.
   */
  userLookupUrl?: string
}

export interface VodsApp {
  app: VueApp
  router: Router
}

/** The site's app, ready to mount: `createVodsApp({...}).app.mount('#app')`. Call it once. */
export function createVodsApp(options: VodsAppOptions): VodsApp {
  setupVodsSite(options)
  configureArt(options.art)
  const account = createAccount({ authBase: options.authBase ?? '' })

  const router = createRouter({
    history: createWebHistory(),
    routes: vodsRoutes({
      home: () => import('./pages/HomePage.vue'),
      list: () => import('./pages/VodsPage.vue'),
      watch: () => import('./pages/WatchPage.vue'),
      notFound: () => import('./pages/NotFoundPage.vue'),
      manage: {
        login: () => import('./pages/admin/AdminLoginPage.vue'),
        overview: () => import('./pages/admin/AdminOverviewPage.vue'),
        jobs: () => import('./pages/admin/AdminJobsPage.vue'),
        job: () => import('./pages/admin/AdminJobPage.vue'),
        schedules: () => import('./pages/admin/AdminSchedulesPage.vue'),
        vods: () => import('./pages/admin/AdminVodsPage.vue'),
        vod: () => import('./pages/admin/AdminVodPage.vue'),
        synthetic: () => import('./pages/admin/AdminSyntheticPage.vue'),
        storage: () => import('./pages/admin/AdminStoragePage.vue'),
        upload: () => import('./pages/admin/AdminUploadPage.vue'),
        thumbnails: () => import('./pages/admin/AdminThumbnailPage.vue'),
        reports: () => import('./pages/admin/AdminReportsPage.vue'),
        youtube: () => import('./pages/admin/AdminYoutubePage.vue'),
        settings: () => import('./pages/admin/AdminSettingsPage.vue'),
        tags: () => import('./pages/admin/AdminTagsPage.vue'),
        home: () => import('./pages/admin/AdminHomePage.vue'),
        audit: () => import('./pages/admin/AdminAuditPage.vue'),
      },
    }),
    scrollBehavior: (to, from, saved) => saved ?? (to.path !== from.path ? { top: 0 } : undefined),
  })
  // The Manage guard, the tab's title, the quiet admin check and progress that follows the account (router.ts).
  const { progress } = installVodsSession(router, account, { adminClientId: options.adminClientId })

  const app = createApp(App)
  installUi(app, options.ui, options.commit ?? '')
  app
    .use(router)
    .use(account)
    .use(createVods(options.config, { progress }))
    // The shared jobs, audit and chat-line components: where a job or a subject (vod:<id>, job:<id>) lives, and toasts.
    .use(
      createPlatformUi({
        link: RouterLink,
        jobHref: (id) => `/manage/jobs/${id}`,
        subjectHref: (s) => {
          const m = /^(vod|job):(.+)$/.exec(s)
          if (!m) return null
          return m[1] === 'vod' ? `/manage/vods/${encodeURIComponent(m[2]!)}` : `/manage/jobs/${encodeURIComponent(m[2]!)}`
        },
        notify: (msg, kind) => useToast().show(msg, { kind, duration: kind === 'error' ? 5000 : 3000 }),
        appName: 'worker',
        userLookup: options.userLookupUrl ? twitchUserLookup(options.userLookupUrl) : undefined,
      }),
    )
  return { app, router }
}
