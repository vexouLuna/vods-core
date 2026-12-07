import { ProblemError, parseRetryAfter } from '@vex/platform-web'
import type { ChatReportReason, RawDrive, RawEmoteSets, RawUpload, RawVod } from '../../index'
import type { RawTag } from '../lib/vodTags'
import type { HomeCard, LegacyHomeCard, PlayDefault, SiteOptionsView } from '../lib/siteOptions'

// Client for twitch-archive's worker admin API, as described in docs/admin-api.md. The browser holds no key: a
// password login gives it an HttpOnly session cookie, and every change carries the session's CSRF token.

/** A v1 job state, as /admin/health counts and /admin/storage folders report them (`done` is v2's `succeeded`). */
/** A live job's gap review answer for one long hole (twitch-archive steps/gaps.py). */
export type GapDecision = 'fill' | 'skip' | 'keep'

export type JobState = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled'

export interface Session {
  authenticated: boolean
  csrf: string | null
  expiresAt: string | null
  /**
   * Whether the password is offered to this address: false when the archive has none configured, or when this
   * address is outside ARCHIVE_ADMIN_PASSWORD_NETWORKS (the local network by default).
   */
  passwordLogin: boolean
  /** Whether "Sign in with Twitch" (through vex-auth) is set up on the worker. Older workers omit it. */
  twitchLogin?: boolean
  /** The signed-in Twitch user; null for a password login. */
  user?: AdminUser | null
}

/**
 * POST /admin/session {code}: the worker's answer to a vex-auth code (admin/quiet.ts). An admin gets the dashboard
 * session (the same as GET /admin/session's, with `admin: true`); anyone else `{admin: false}` and no cookie.
 */
export type CodeSession = (Session & { admin: true }) | { admin: false }

export interface AdminUser {
  id: string
  login: string
  displayName: string
  avatar?: string | null
  color?: string | null
}

/** The YouTube Data API units spent since midnight Pacific, when Google's daily count starts again. */
export interface YoutubeQuota {
  used: number
  /** The project's daily units (the worker's `youtube_daily_quota` setting). */
  limit: number
  resetsAt: string
  /** Calls by API method, e.g. `videos.insert` (1600 units each). */
  calls: Record<string, number>
}

/** One thing wrong with a VOD's uploads. `bad`: part of the VOD isn't watchable there; `warn`: it is, with a catch. */
export interface YoutubeIssue {
  kind: 'removed' | 'rejected' | 'failed' | 'processing' | 'blocked' | 'ageRestricted' | 'shorter' | 'missingPart' | 'incomplete'
  severity: 'bad' | 'warn'
  detail: string
  /** The copy: `vod` (Twitch's VOD) or `live` (the live recording). */
  type?: string
  part?: number
  /** The YouTube video id; null for a missing part, absent for the whole copy. */
  video?: string | null
}

export interface YoutubeCopy {
  type: string
  parts: number
  /** Seconds the watchable parts hold, by YouTube's own length. */
  seconds: number
  /** Ad breaks a live recording missed, which count as covered. */
  gaps: number
  /** seconds over the VOD's length, at most 1. */
  share: number
}

export interface YoutubeVodReport {
  id: string
  title: string | null
  /** When the VOD was streamed; absent from a check made by an older worker. */
  createdAt?: string | null
  /** The VOD's length. */
  seconds: number
  /** What the uploads were meant to hold: the VOD less the restricted games' chapters. */
  planned: number
  /** The best copy's share of the VOD. */
  share: number
  copies: YoutubeCopy[]
  issues: YoutubeIssue[]
}

/** The last check of every upload on YouTube (the worker runs it every `youtube_check_hours`). */
export interface YoutubeCheck {
  checkedAt: string
  videos: number
  vods: number
  /** VODs with nothing bad. */
  whole: number
  /** VODs with something bad, and VODs with only warnings. */
  bad: number
  warn: number
  /** All VODs' length, and how much of it is on YouTube. */
  seconds: number
  onYoutube: number
  /** Only the VODs with an issue. */
  problems: YoutubeVodReport[]
}

export interface YoutubeVideos {
  running: boolean
  /** Null before the first check. */
  last: YoutubeCheck | null
}

export interface Health {
  worker: { ok: boolean; runningJobs: number; startedAt?: string | null }
  api: { ok: boolean } | null
  youtube: {
    authorized: boolean
    valid: boolean
    error: string | null
    checkedAt?: string | null
    /** The channel uploads go to; null when the account has none (then valid is false), absent if unknown. */
    channel?: { id: string; title: string; url: string; status?: YoutubeChannelStatus } | null
    /** What Google granted at the last connect or refresh; null for a token that never recorded it. Absent from an older worker. */
    grantedScopes?: string[] | null
    /** When the account was connected; null for a token imported from the legacy archive. */
    connectedAt?: string | null
    /** When Google said the refresh token ends (only for a time-limited grant). */
    refreshTokenExpiresAt?: string | null
    /** API units the worker spent today (it counts its own calls; Google shows none), absent from an older worker. */
    quota?: YoutubeQuota | null
  } | null
  live: { live: boolean; streamId: string | null; startedAt: string | null } | null
  /** The linked ad-free Twitch account; absent from a worker that predates it. */
  twitchViewer?: TwitchViewerStatus | null
  /** The connection to doomtp-bot (its chat log); absent from a worker that predates it. */
  doomtp?: DoomtpStatus | null
  /** The Twitch app (client credentials) behind Helix and IGDB, which the censor check uses; absent from an older worker. */
  twitchApp?: TwitchAppStatus | null
  /** Counts over every job, legacy ones too; the job runs themselves come from /api/v2/jobs (platform.ts). */
  jobs: { counts: Partial<Record<JobState, number>> }
}

/** What decides whether the channel may upload (channels.list's `status`); a field is null when YouTube left it out. */
export interface YoutubeChannelStatus {
  /** `allowed`, `eligible` (can be turned on by verifying the channel) or `disallowed`. */
  longUploadsStatus: string | null
  /** A channel not linked to a Google account can't upload. */
  isLinked: boolean | null
  privacyStatus: string | null
}

/** The worker's Twitch app: not a user's account, so apart from the ad-free viewer. */
export interface TwitchAppStatus {
  configured: boolean
  /** Masked (first and last four characters). */
  clientId: string | null
  /** Whether Twitch gives it a token; null when not configured. */
  tokenOk: boolean | null
  error: string | null
}

/** Whether the worker reaches doomtp-bot, and whether the bot is in the channel's chat (its /log/coverage, asked at most once a minute). */
export interface DoomtpStatus {
  /** Whether the worker has the bot's URL; without it bot chat is off and nothing else is set. */
  configured: boolean
  /** Whether it reads with an API key (moderation and removed messages included). */
  keyed: boolean
  /** The channel on the bot. */
  login: string
  /** Whether the bot answered; null when not configured. */
  ok: boolean | null
  /** Whether the bot is in the channel's chat now; null when it didn't answer. */
  listening: boolean | null
  /** Since when it has been in chat, or when it left. */
  since: string | null
  error: string | null
  checkedAt: string
}

/**
 * The Twitch account the worker asks for live playback tokens as, so a live recording has no stitched ads (the
 * account needs Turbo, or a sub where the channel gives subs ad-free viewing). The token itself never leaves the worker.
 */
export interface TwitchViewerStatus {
  linked: boolean
  /** Whether Twitch still accepts the token. */
  valid: boolean
  error: string | null
  login?: string | null
  userId?: string | null
  clientId?: string | null
  /** How it was linked: Twitch's device flow, or a pasted token. */
  method?: 'device' | 'paste' | null
  connectedAt?: string | null
  /** When the access token ends (the worker refreshes a device-flow one); null when it doesn't. */
  expiresAt?: string | null
  checkedAt?: string | null
}

/** POST /admin/twitch/viewer/device: the code to enter at Twitch, and the flow to poll. */
export interface TwitchDeviceFlow {
  flowId: string
  userCode: string
  verificationUri: string
  /** Seconds until the code ends. */
  expiresIn: number
  /** Seconds to wait between polls. */
  interval: number
}

export type TwitchDevicePoll =
  | { state: 'pending' }
  | { state: 'linked'; status: TwitchViewerStatus | null }
  | { state: 'failed'; error: string }

export interface ActionResult {
  error: false
  msg: string
  jobId?: number
}

/** GET /admin/vods/{id}: the VOD as the public API renders it, plus what only admins need. */
/** What the last bot_chat job read from doomtp-bot's log for a VOD (twitch-archive `vods.bot_chat`). */
export interface BotChatInfo {
  fetched_at: string
  /** The span asked for (the VOD's, ISO). */
  since?: string
  until?: string
  /** Read with a doomtp key, so removals (deletes, timeouts) and their reasons are included. */
  keyed: boolean
  /** Messages stored for the VOD. */
  rows?: number
  /** When the bot was listening; `gaps` are the spans it missed (ms since the epoch). */
  coverage?: { gaps?: { from: number; to: number; reason?: string | null }[] } | null
}

export interface AdminVod extends RawVod {
  /** Hidden VODs are gone from the public site (list, watch page, games, chat) but kept here. */
  hidden?: boolean
  chaptersLocked: boolean
  /** Null (or missing, from older workers) until a bot_chat job has read it. */
  botChat?: BotChatInfo | null
  /** Merges and splits touching this VOD, oldest first (undone ones included, with `undoneAt`). */
  splices?: Splice[]
  /** What the uploads hide (missing from older workers): applied to every upload made after it was saved. */
  censor?: CensorRange[]
}

export type CensorCover = 'blur' | 'black' | 'pixelate' | 'color'

/** A box over the picture: fractions of the frame (0-1) from its top-left corner. */
export interface CensorRegion {
  x: number
  y: number
  w: number
  h: number
}

/** A VOD's file still on the server, for the preview (GET /api/v2/vods/:id/media). */
export type MediaName = 'source' | 'covered' | 'censored'

export interface MediaFile {
  name: MediaName
  label: string
  size: number
  modified_at: string
}

/** Who holds the one lease to stream the server's files (one browser tab on the whole server). */
export interface MediaHolder {
  /** The Twitch login; null for the password login or the API key. */
  login: string | null
  kind: string
  /** "Firefox on Windows". */
  browser: string
  vod_id: string | null
  file: MediaName | null
  acquired_at: string
  heartbeat_at: string
  /** Held by the tab that asked. */
  yours: boolean
}

export interface MediaList {
  items: MediaFile[]
  lease: MediaHolder | null
  /** The cleanup keeps the source MP4 (ARCHIVE_KEEP_MP4). */
  keep_mp4: boolean
  /** The cleanup waits this many days (0: right after the job). */
  keep_files_days: number
}

/** A stretch of the VOD hidden in its YouTube uploads, for what Twitch allows and YouTube doesn't. */
export interface CensorRange {
  /** VOD seconds. */
  start: number
  end: number
  /** How the picture is covered (the whole frame, or only `region`); null leaves it. */
  video: CensorCover | null
  /** The fill of a `color` cover, `#rrggbb`. */
  color?: string
  /** Only this box is covered, not the whole frame. */
  region?: CensorRegion
  /** Written over the cover (its box, or the whole frame), at most 60 characters on one line. Only with a `video`. */
  text?: string
  /** Treat the sound (as `audio` says). A range covers the picture, treats the sound, or both. */
  mute: boolean
  /** What `mute` does: absent (or "mute") silences, "muffle" low-passes it, "song" loops `song` over it instead. */
  audio?: CensorAudio
  /** With `audio: "song"`: the id of a song in the library (`songs()`). */
  song?: string
  /** With `audio: "song"`: the song's volume, 0 to 1 (absent: 1). */
  volume?: number
  /** Why (at most 200 characters). */
  note?: string
}

/** An unfinished custom upload (GET /api/v2/uploads). */
export interface CustomUpload {
  id: string
  filename: string
  size_bytes: number
  received_bytes: number
  /** The most one PUT may carry. */
  chunk_bytes: number
  created_at: string
  updated_at: string
  created_by: string | null
}

export type UploadPrivacy = 'private' | 'unlisted' | 'public'

/** What YouTube gets for a custom upload. */
export interface CustomUploadDetails {
  title: string
  description: string
  privacy: UploadPrivacy
}

/** One line of the thumbnail template: `text` (with `{field}`s) drawn at `x`/`y` (0–1 of the frame; `y` its top,
 * `x` its left, centre or right edge as `align` says), `size` (0.02–0.3 of the frame's height), in `color`, over a
 * `box` of that colour or, with none, outlined. The contract is the worker's docs/admin-api.md "Thumbnails". */
export interface ThumbnailLine {
  text: string
  x: number
  y: number
  align: 'left' | 'center' | 'right'
  size: number
  color: string
  box: string | null
}

/** The YouTube thumbnail template: the frame `at` (0–1) into the part, with `lines` over it. */
export interface ThumbnailTemplate {
  at: number
  lines: ThumbnailLine[]
}

export interface ThumbnailTemplateState {
  template: ThumbnailTemplate
  /** False: none saved yet, so this is the worker's default. */
  saved: boolean
  /** The `{field}`s a line's text can use. */
  fields: string[]
}

export type CensorAudio = 'mute' | 'muffle' | 'song'

/** A song of the censor song library (GET /api/v2/songs). */
export interface CensorSong {
  id: string
  name: string
  duration_seconds: number
  size_bytes: number
  created_at: string
  created_by: string | null
}

/** POST /api/v2/vods/:id/youtube/delete, with `msg` and the VOD as GET /admin/vods/:id has it. */
export interface DeleteUploadsResult extends ActionResult {
  /** Gone from YouTube and the VOD's list (one already gone from YouTube counts). */
  deleted: string[]
  /** YouTube refused these; they stay listed. */
  failed: { id: string; error: string }[]
  /** The describe jobs rewriting the remaining parts' descriptions. */
  describeJobs: number[]
  vod: AdminVod
}

/** The fields the header panel and details editor change (PATCH /api/v2/vods/:id, snake_case there). A merged VOD takes only `hidden`. */
export interface VodPatch {
  title?: string
  hidden?: boolean
  /** An http(s) URL, or null for the default (YouTube's). */
  thumbnailUrl?: string | null
  /** HH:MM:SS; refused when chapters run past it. */
  duration?: string
  /** ISO 8601 with an offset. */
  createdAt?: string
  /** Why the VOD was cut (500 characters at most), or null for none. */
  cutReason?: string | null
  /** Replaces the VOD's tags (the automatic ones included: the archive keeps only known site tags). */
  tags?: string[]
}

/** GET /admin/site/tags: how each VOD tag shows on the site, in order (docs/admin-api.md, "Site tags"). */
export interface SiteTags {
  tags: RawTag[]
  updatedAt: string | null
  updatedBy: string | null
}

/** A tag as PUT /admin/site/tags takes it: everything but the shape, which is uploaded on its own. */
export type TagInput = Omit<RawTag, 'shape'>

export type SettingType = 'bool' | 'int' | 'float' | 'text' | 'list' | 'choice' | 'steps'
export type SettingValue = boolean | number | string | string[] | Record<string, string[]>

/** One worker setting the dashboard can change (GET /api/v2/settings). */
export interface RuntimeSetting {
  key: string
  value: SettingValue
  /** The env value (or the built-in default): what Reset goes back to. */
  default: SettingValue
  overridden: boolean
  type: SettingType
  group: 'Capture' | 'YouTube' | 'Pipeline' | 'Runner' | string
  /** "now": the next check, pick or step; "next job": jobs read it when they start or resume. */
  applies: 'now' | 'next job'
  help: string
  min: number | null
  max: number | null
  updated_at: string | null
  updated_by: string | null
  /** For `steps`: each job kind's steps. */
  choices?: Record<string, string[]> | null
  /** For `choice`: the values it can take. */
  options?: string[] | null
  /** A bool setting this one does nothing without. */
  requires?: string | null
}

/** A folder the worker keeps on disk (GET /api/v2/storage). */
export interface StorageFolder {
  area: 'vods' | 'live'
  name: string
  /** `<area>/<name>`, relative to the data directory. */
  path: string
  bytes: number
  files: number
  modified_at: string | null
  vod: { id: string; title: string | null; hidden: boolean } | null
  jobs: { active: StorageJob[]; last: StorageJob | null }
  /** No job for it is queued, running or paused, and it has no VOD or its last job failed or was cancelled. */
  stale: boolean
}
export interface StorageJob {
  id: number
  kind: string
  state: JobState
  step: string | null
  updated_at: string | null
}
export interface StorageView {
  disk: { total: number; used: number; free: number } | null
  folders: StorageFolder[]
  cache_seconds: number
}

/** A merge (`otherId` appended to `vodId` at `offset`) or split (`vodId` from `offset` on became `otherId`). */
export interface Splice {
  id: number
  kind: 'merge' | 'split'
  vodId: string
  otherId: string
  /** Seconds into `vodId`. */
  offset: number
  /** Merges only: seconds the stream was down between the two (negative when they overlapped). */
  gap: number | null
  detail: Record<string, unknown>
  createdAt: string
  undoneAt: string | null
  /** False while a later splice on either VOD has to be undone first. */
  undoable: boolean
}

/** Whether Twitch's VOD of this id no longer matches it (merged or split), so the Twitch re-fetches refuse it. */
export const isSpliced = (v: Pick<AdminVod, 'merged_into' | 'splices'>) => !!v.merged_into || (v.splices ?? []).some((s) => !s.undoneAt)

/** GET /api/v2/vods/{id}/merge-candidates?hours=: a VOD starting less than `hours` after this one ends, or ending less
 * than that before it starts. */
export interface MergeCandidate {
  id: string
  stream_id: string | null
  title: string | null
  created_at: string
  /** "HH:MM:SS". */
  duration: string | null
  /** Seconds from the earlier one's end to the later one's start; negative when they overlap. */
  gap: number
  titles_match: boolean
}

/** POST /api/v2/vods/{id}/merge: this VOD and `sources`, in start order; `gaps[i]` the seconds before the (i+1)-th
 * (null: where it started); `id` defaults to the first one's and `-m`. The archive hides the sources. */
export interface MergeInput {
  sources: string[]
  gaps?: (number | null)[]
  /** One per join: the gap chapter's name (null: "Technical difficulties"). */
  gapLabels?: (string | null)[]
  id?: string
}

/** The fields PATCH /api/v2/vods/:id changes here. `tags` replaces the VOD's list; only site tags are taken. */
export interface VodPatchV2 {
  title?: string
  hidden?: boolean
  thumbnail_url?: string | null
  duration?: string
  created_at?: string
  cut_reason?: string | null
  tags?: string[]
}

/** A row of GET /api/v2/vods: every VOD, hidden, merged and synthetic ones too. */
export interface VodListRow {
  id: string
  title: string | null
  created_at: string
  duration: string | null
  duration_seconds: number | null
  thumbnail_url: string | null
  stream_id: string | null
  hidden: boolean
  merged_into: { id: string; offset: number } | null
  /** `vods` on a real VOD and a merge or split; a playthrough is tagged `playthroughs`. */
  tags: string[]
  /** Set on a synthetic VOD. */
  synthetic: { supersedes?: boolean } | null
  /** It has YouTube parts. */
  uploaded: boolean
  /** Its queued, running and paused jobs, oldest first. */
  active_jobs: VodActiveJob[]
}

export interface VodActiveJob {
  id: number
  kind: string
  state: 'queued' | 'running' | 'paused'
  step: string | null
}

/** A window `[start, end)` of a real VOD, placed at `at` on the synthetic VOD's timeline (seconds). */
export interface SyntheticSegment {
  vod_id: string
  /** Null: from the source's start. */
  start: number | null
  /** Null: to the source's end. */
  end: number | null
  /** Null on the way in: right after the segment before. */
  at: number | null
  label: string | null
  /** The name of the gap chapter before this segment (a merge's join); null: "Technical difficulties". */
  gap_label?: string | null
  stream?: string
}

/** GET/PUT /api/v2/synthetic/{id}: a VOD made of windows of real ones (a merge, a split or a playthrough). */
export interface SyntheticVod {
  id: string
  title: string | null
  /** Always false from an archive with ADR 0005: a merge's sources are hidden instead. */
  supersedes: boolean
  tags: string[]
  hidden: boolean
  duration: string | null
  created_at: string | null
  /** When it was made, and when its segments, title or tags last changed. */
  made_at: string | null
  changed_at: string | null
  /** The games it follows: its segments are every window of any of them, oldest VOD first, kept so by the archive. Null: by
   * hand. One made before it could follow several (or by an older archive) has `game_id` instead: read it with `followedGames`. */
  auto: { game_ids: string[] } | { game_id: string } | null
  segments: SyntheticSegment[]
  /** Set when it has compiled uploads; outdated: its segments changed since they were made. Absent from older archives. */
  compiled?: { outdated: boolean } | null
}

/** A source's DMCA claims from one of its done DMCA jobs. */
export interface SourceDmcaClaim {
  vod_id: string
  /** The part the claims are on; null: the whole VOD. Ranges are seconds of that part or VOD. */
  part: number | null
  mute: [number, number][]
  blackout: [number, number][]
  /** False: a live copy's claims, which couldn't be placed on the VOD's time, so they count as overlapping. */
  placed: boolean
}

/** GET /api/v2/synthetic/{id}/dmca: `overlapping` are ranges in a window the synthetic VOD plays (a compile copies
 * them), `other` the rest of those sources' claims. */
export interface SyntheticDmca {
  overlapping: SourceDmcaClaim[]
  other: SourceDmcaClaim[]
}

/** POST /api/v2/synthetic (with `id`) or PUT /api/v2/synthetic/{id} (only the fields sent change). */
export interface SyntheticInput {
  /** New ones only; not only digits (those are Twitch's). */
  id?: string
  /** Null: the first source's. */
  title?: string | null
  supersedes?: boolean
  tags?: string[]
  segments?: Partial<SyntheticSegment>[]
  /** Follow games (their windows replace `segments`); null stops. Segments sent without it stop it too. `game_ids` needs
   * twitch-archive#239; `game_id` (one game) is the older shape. */
  auto?: { game_ids: string[] } | { game_id: string } | null
}

/** The games `auto` follows, either shape; none when it follows nothing. */
export const followedGames = (auto: SyntheticVod['auto']): string[] => (!auto ? [] : 'game_ids' in auto ? auto.game_ids : [auto.game_id])

/** GET /api/v2/playthrough-candidates: a window of a real, shown VOD playing the game, oldest first. */
export interface PlaythroughWindow {
  vod_id: string
  title: string | null
  created_at: string
  start: number
  end: number
  length: number
  /** Ready to send as a segment. */
  segment: { vod_id: string; start: number; end: number; label: string }
}

/** A chapter as PUT /admin/vods/{id}/chapters takes it. Times in seconds; `length`, not an end time. */
export interface ChapterEdit {
  name: string | null
  gameId: string | null
  imageTemplate?: string | null
  start: number
  length: number
  restricted: boolean
  /** "gap" keeps a merge's gap chapter one (the worker drops nothing else it doesn't know). */
  kind?: 'gap'
}

export interface YoutubeEdit {
  id: string
  type: RawUpload['type']
  part: number
  /** Seconds; omit to keep what the archive has. */
  duration?: number
}

export interface TwitchGame {
  gameId: string
  name: string
  imageTemplate: string | null
}

/** GET /admin/twitch/videos: a past broadcast Twitch still keeps for the channel, and what the archive has of it. */
export interface TwitchVideo {
  id: string
  title: string | null
  createdAt: string
  duration: string
  thumbnailUrl: string | null
  /** The VOD has a row. */
  inArchive: boolean
  /** It has YouTube parts. */
  uploaded: boolean
  /** A queued, running or paused archive job for it. */
  archiveJob: { id: number; state: string; step: string | null } | null
}

/** POST /admin/twitch/import: the archive jobs queued, and the VODs left out with why. */
export interface TwitchImportResult extends ActionResult {
  added: { vodId: string; jobId: number }[]
  skipped: { vodId: string; reason: string }[]
}

/** GET /api/v2/vods/{id}/emotes: the saved row, its own keys snake_case. */
export interface AdminEmotes extends RawEmoteSets {
  vod_id?: string
  created_at?: string
  updated_at?: string
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>

/** A user viewers reported (GET /api/v2/chat-reports/users), most recently reported first. */
export interface ChatReportedUser {
  /** What their reports are grouped by: `login:<login>`, else `id:<twitch id>`, else `name:<display name>`. */
  user_key: string
  user_id: string | null
  user_login: string | null
  display_name: string | null
  report_count: number
  /** Distinct addresses still kept: a report whose address was purged counts in `report_count` only. */
  reporter_count: number
  latest_report_id: number
  latest_report_at: string
}

/** One report of a chat message (GET /api/v2/chat-reports). */
export interface ChatReport {
  id: number
  vod_id: string
  /** Seconds into the VOD where the message was. */
  offset_seconds: number
  source: 'replay' | 'bot'
  message_id: string
  user_key: string
  user_id: string | null
  user_login: string | null
  display_name: string | null
  message_text: string | null
  reason: ChatReportReason
  note: string | null
  /** Null once purged (90 days). */
  reporter_ip: string | null
  ip_purged: boolean
  created_at: string
}

export class AdminClient {
  /** The admin API's URL, without a trailing slash. The app sets it once, before the first request (configureAdmin). */
  base: string
  private readonly fetcher: Fetch
  /** Sent as X-CSRF-Token on every change; set from the session. */
  csrf: string | null = null
  /** Called when a request comes back 401/403, so the app can send the admin to the login page. */
  onUnauthorized: (() => void) | null = null

  constructor(opts: { base: string; fetch?: Fetch }) {
    this.base = opts.base.replace(/\/+$/, '')
    this.fetcher = opts.fetch ?? ((input, init) => globalThis.fetch(input, init))
  }

  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    signal?: AbortSignal,
    credentials: RequestCredentials = 'same-origin',
  ): Promise<T> {
    const headers: Record<string, string> = { accept: 'application/json' }
    // A Blob (an uploaded file) goes as it is, with its own type; anything else as JSON.
    const raw = body instanceof Blob
    if (body !== undefined) headers['content-type'] = raw ? body.type || 'application/octet-stream' : 'application/json'
    if (method !== 'GET' && this.csrf) headers['x-csrf-token'] = this.csrf
    const res = await this.fetcher(`${this.base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : raw ? body : JSON.stringify(body),
      credentials,
      signal,
    })
    if (res.status === 204) return undefined as T
    let data: unknown = null
    try {
      data = await res.json()
    } catch {
      // not JSON (a proxy error page, say)
    }
    if (!res.ok) {
      // v1 answers {msg} (or {message}); /api/v2 answers problem details. ProblemError reads both.
      const body = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
      const err = new ProblemError(res.status, body, parseRetryAfter(res.headers.get('retry-after')), res.statusText)
      if (err.unauthorized && path !== '/admin/session') this.onUnauthorized?.()
      throw err
    }
    return data as T
  }

  // ---- session ----
  session(signal?: AbortSignal): Promise<Session> {
    return this.request('GET', '/admin/session', undefined, signal)
  }
  login(password: string): Promise<Session> {
    return this.request('POST', '/admin/session', { password })
  }
  logout(): Promise<void> {
    return this.request('DELETE', '/admin/session')
  }
  /** Trades a vex-auth code (POST /v2/codes) for a dashboard session, if the account is one of the admins. */
  codeSession(code: string): Promise<CodeSession> {
    return this.request('POST', '/admin/session', { code }, undefined, 'include')
  }

  // ---- overview ----
  health(signal?: AbortSignal): Promise<Health> {
    return this.request('GET', '/admin/health', undefined, signal)
  }
  youtubeAuthUrl(): Promise<{ url: string }> {
    return this.request('GET', '/admin/youtube/auth')
  }
  /** The last check of every upload on YouTube. */
  youtubeVideos(signal?: AbortSignal): Promise<YoutubeVideos> {
    return this.request('GET', '/admin/youtube/videos', undefined, signal)
  }
  /** Checks them now (a few API units); 409 while a check runs. */
  checkYoutubeVideos(): Promise<YoutubeVideos> {
    return this.request('POST', '/admin/youtube/videos/check')
  }
  /** The linked ad-free Twitch account, checked with Twitch now (null when the check itself failed). */
  twitchViewer(): Promise<TwitchViewerStatus | null> {
    return this.request('GET', '/admin/twitch/viewer')
  }
  /** Start linking with Twitch's device flow: the broadcaster enters the code at Twitch. */
  twitchViewerStart(): Promise<TwitchDeviceFlow> {
    return this.request('POST', '/admin/twitch/viewer/device')
  }
  twitchViewerPoll(flowId: string): Promise<TwitchDevicePoll> {
    return this.request('GET', `/admin/twitch/viewer/device/${encodeURIComponent(flowId)}`)
  }
  /** Link by pasting a token (twitch.tv's auth-token cookie); the worker checks it with Twitch. */
  twitchViewerPaste(token: string): Promise<TwitchViewerStatus | null> {
    return this.request('PUT', '/admin/twitch/viewer', { token })
  }
  /** Forget the account (the token isn't revoked: sign out on Twitch for that). */
  twitchViewerUnlink(): Promise<ActionResult> {
    return this.request('DELETE', '/admin/twitch/viewer')
  }

  // ---- VODs ----
  vod(id: string, signal?: AbortSignal): Promise<AdminVod> {
    return this.request('GET', `/admin/vods/${enc(id)}`, undefined, signal)
  }
  // The writes go to /api/v2. Those answering a VOD read it back from GET /admin/vods/:id, which has what the v2 VOD
  // lacks (the public shape's games, superseded_by, appears_in), so the editors keep one shape.
  async updateVod(id: string, patch: VodPatch): Promise<AdminVod> {
    const { thumbnailUrl, createdAt, cutReason, ...rest } = patch
    await this.patchVod(id, { ...rest, thumbnail_url: thumbnailUrl, created_at: createdAt, cut_reason: cutReason })
    return this.vod(id)
  }
  async saveChapters(id: string, chapters: ChapterEdit[], locked: boolean): Promise<AdminVod> {
    await this.request('PUT', `/api/v2/vods/${enc(id)}/chapters`, { chapters, locked })
    return this.vod(id)
  }
  async saveYoutube(id: string, youtube: YoutubeEdit[]): Promise<AdminVod> {
    await this.request('PUT', `/api/v2/vods/${enc(id)}/youtube`, { youtube })
    return this.vod(id)
  }
  async saveDrive(id: string, drive: RawDrive[]): Promise<AdminVod> {
    await this.request('PUT', `/api/v2/vods/${enc(id)}/drive`, { drive })
    return this.vod(id)
  }
  /** Replaces the censor ranges. The uploads already on YouTube keep what they had: re-archive for that. */
  async saveCensor(id: string, censor: CensorRange[]): Promise<AdminVod> {
    await this.request('PUT', `/api/v2/vods/${enc(id)}/censor`, { censor })
    return this.vod(id)
  }
  /** The VOD's files still on the server, and who holds the lease to stream them (`yours` when it's `lease`). */
  vodMedia(id: string, lease: string, signal?: AbortSignal): Promise<MediaList> {
    return this.request('GET', `/api/v2/vods/${enc(id)}/media?lease=${encodeURIComponent(lease)}`, undefined, signal)
  }
  /** Takes the lease for this tab: 409 `media_in_use` (`extra.holder`) while another tab has it, unless `take_over`. */
  claimMedia(body: { lease_id: string; vod_id: string; file: MediaName | null; take_over?: boolean }): Promise<MediaHolder> {
    return this.request('POST', '/api/v2/media/lease', body)
  }
  /** The heartbeat: 410 `lease_lost` (`extra.holder`) once another tab took it. */
  renewMedia(lease: string): Promise<void> {
    return this.request('PUT', `/api/v2/media/lease/${encodeURIComponent(lease)}`)
  }
  /** Lets go of the lease. `keepalive` lets it finish while the page unloads. */
  releaseMedia(lease: string, keepalive = false): Promise<void> {
    if (!keepalive) return this.request('DELETE', `/api/v2/media/lease/${encodeURIComponent(lease)}`)
    const headers: Record<string, string> = this.csrf ? { 'x-csrf-token': this.csrf } : {}
    return this.fetcher(`${this.base}/api/v2/media/lease/${encodeURIComponent(lease)}`, { method: 'DELETE', headers, credentials: 'same-origin', keepalive }).then(
      () => undefined,
      () => undefined,
    )
  }
  /** The file's URL for a <video>, streamed while `lease` holds the lease. */
  mediaUrl(id: string, name: MediaName, lease: string): string {
    return `${this.base}/api/v2/vods/${enc(id)}/media/${name}?lease=${encodeURIComponent(lease)}`
  }
  // ---- custom uploads (a video sent in chunks, published with no Twitch VOD behind it) ----
  /** Room for the file: at most the worker's custom_upload_max_gb (413), with twice its size free on disk (507). */
  startUpload(filename: string, size_bytes: number): Promise<CustomUpload> {
    return this.request('POST', '/api/v2/uploads', { filename, size_bytes })
  }
  /** The unfinished uploads, newest first: a page that lost its upload resumes one of these. */
  uploads(signal?: AbortSignal): Promise<{ items: CustomUpload[] }> {
    return this.request('GET', '/api/v2/uploads', undefined, signal)
  }
  upload(id: string, signal?: AbortSignal): Promise<CustomUpload> {
    return this.request('GET', `/api/v2/uploads/${enc(id)}`, undefined, signal)
  }
  /** The bytes from `offset` (at most `chunk_bytes`); 409 `offset_mismatch` carries `received_bytes` to go on from. */
  putChunk(id: string, offset: number, chunk: Blob, signal?: AbortSignal): Promise<CustomUpload> {
    const raw = chunk.type ? chunk : new Blob([chunk], { type: 'application/octet-stream' })
    return this.request('PUT', `/api/v2/uploads/${enc(id)}?offset=${offset}`, raw, signal)
  }
  cancelUpload(id: string): Promise<CustomUpload> {
    return this.request('DELETE', `/api/v2/uploads/${enc(id)}`)
  }
  /** The whole file is there: checked by ffprobe (422 `not_video`), made a hidden `upload-…` VOD, its job queued. */
  finishUpload(id: string, details: CustomUploadDetails): Promise<{ vod_id: string; job_id: number; duration_seconds: number }> {
    return this.request('POST', `/api/v2/uploads/${enc(id)}/finish`, details)
  }
  // ---- YouTube thumbnail template ----
  thumbnailTemplate(signal?: AbortSignal): Promise<ThumbnailTemplateState> {
    return this.request('GET', '/api/v2/thumbnail/template', undefined, signal)
  }
  /** 422 `invalid_template` says what the worker refused. */
  saveThumbnailTemplate(template: ThumbnailTemplate): Promise<ThumbnailTemplateState> {
    return this.request('PUT', '/api/v2/thumbnail/template', { template })
  }
  /** The template drawn by the worker as a JPEG, over a frame of `vodId`'s file on the worker (or a plain one). */
  async thumbnailPreview(template: ThumbnailTemplate, vodId: string | null, signal?: AbortSignal): Promise<Blob> {
    const headers: Record<string, string> = { accept: 'image/jpeg', 'content-type': 'application/json' }
    if (this.csrf) headers['x-csrf-token'] = this.csrf
    const res = await this.fetcher(`${this.base}/api/v2/thumbnail/preview`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ template, vod_id: vodId || null }),
      credentials: 'same-origin',
      signal,
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new ProblemError(res.status, body && typeof body === 'object' ? body : {}, null, res.statusText)
    }
    return res.blob()
  }
  /** A job setting the template's thumbnail again on the VOD's uploads of `type` (only `parts`, if given). */
  async thumbnailsAgain(id: string, type: 'vod' | 'live' | 'compiled', parts?: number[]): Promise<ActionResult> {
    const r = await this.request<{ job_id: number; message: string }>('POST', `/api/v2/vods/${enc(id)}/thumbnails`, {
      type,
      ...(parts?.length ? { parts } : {}),
    })
    return { error: false, msg: r.message, jobId: r.job_id }
  }
  // ---- censor song library ----
  /** Every song, newest first: the worker sends them a page at a time (?cursor=&limit=, at most 500). */
  async songs(signal?: AbortSignal): Promise<{ items: CensorSong[] }> {
    const items: CensorSong[] = []
    let cursor: string | null = null
    do {
      const q = cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''
      const page: { items: CensorSong[]; next_cursor?: string | null } = await this.request('GET', `/api/v2/songs?limit=500${q}`, undefined, signal)
      items.push(...page.items)
      cursor = page.next_cursor ?? null
    } while (cursor)
    return { items }
  }
  /** The audio file as it is; the worker keeps it only if it reads as audio (422 `not_audio`), at most 25 MB (413). */
  addSong(name: string, file: Blob): Promise<CensorSong> {
    return this.request('POST', `/api/v2/songs?name=${encodeURIComponent(name)}`, file.type ? file : new Blob([file], { type: 'application/octet-stream' }))
  }
  /** 409 `file_in_use` (`extra.file` {kind, id}, `extra.used_by` [{kind: 'vod', id}]) while a censor range plays it. */
  deleteSong(id: string): Promise<CensorSong> {
    return this.request('DELETE', `/api/v2/songs/${enc(id)}`)
  }
  /** The stored song, for an `<audio>` (the session cookie signs it in). */
  songUrl(id: string): string {
    return `${this.base}/api/v2/songs/${enc(id)}/audio`
  }
  /** Answers a job the censor check paused: "upload" resumes it (with the censor ranges set by now), "cut" first
   * leaves the flagged games' chapters out of the uploads (marks them restricted, locks the chapters). */
  censorReview(jobId: number, decision: 'upload' | 'cut'): Promise<{ message: string }> {
    return this.request('POST', `/api/v2/jobs/${jobId}/censor-review`, { decision })
  }
  /** Answers a live job its gap review paused, or `gap_fill` failed (one decision per hole of `payload.gap_review`, in
   * order), and resumes or retries it:
   * "fill" puts the VOD copy into the hole, "skip" leaves out the part that holds it, "keep" uploads it as a gap. */
  gapReview(jobId: number, decisions: GapDecision[]): Promise<{ message: string }> {
    return this.request('POST', `/api/v2/jobs/${jobId}/gap-review`, { decisions })
  }
  /** Deletes uploads (ids from the VOD's list) from YouTube, 50 quota units each, and takes them off the VOD. */
  async deleteUploads(id: string, videos: string[]): Promise<DeleteUploadsResult> {
    const r = await this.request<Pick<DeleteUploadsResult, 'deleted' | 'failed'> & { describe_jobs: number[] }>(
      'POST',
      `/api/v2/vods/${enc(id)}/youtube/delete`,
      { videos },
    )
    const msg = `Deleted ${r.deleted.length} upload(s) from YouTube` + (r.failed.length ? `, ${r.failed.length} failed` : '')
    return { error: false, msg, deleted: r.deleted, failed: r.failed, describeJobs: r.describe_jobs, vod: await this.vod(id) }
  }
  /** Uploads the VOD (or one part) again with today's settings and censor ranges; each old upload is deleted from
   * YouTube once its replacement is up. The source is `path`, the local copy, or Twitch while it still has it. */
  async rearchive(id: string, opts: { type?: 'vod' | 'live'; part?: number; path?: string } = {}): Promise<ActionResult> {
    const r = await this.request<{ job_id: number; message: string }>('POST', `/api/v2/vods/${enc(id)}/rearchive`, opts)
    return { error: false, msg: r.message, jobId: r.job_id }
  }
  vodEmotes(id: string, signal?: AbortSignal): Promise<AdminEmotes | null> {
    return this.request('GET', `/api/v2/vods/${enc(id)}/emotes`, undefined, signal)
  }
  searchGames(query: string, signal?: AbortSignal): Promise<TwitchGame[]> {
    return this.request('GET', `/admin/twitch/games?query=${encodeURIComponent(query)}`, undefined, signal)
  }

  // ---- merges and splits: synthetic VODs that hide their sources (ADR 0005 in twitch-archive) ----
  mergeCandidates(id: string, hours = 24, signal?: AbortSignal): Promise<{ items: MergeCandidate[] }> {
    return this.request('GET', `/api/v2/vods/${enc(id)}/merge-candidates?hours=${hours}`, undefined, signal)
  }
  merge(id: string, body: MergeInput): Promise<SyntheticVod> {
    return this.request('POST', `/api/v2/vods/${enc(id)}/merge`, body)
  }
  /** Two synthetic VODs, before and after `at` (seconds); `ids` defaults to `<id>-1` and `<id>-2`. */
  split(id: string, at: number, ids?: [string, string]): Promise<SyntheticVod[]> {
    return this.request('POST', `/api/v2/vods/${enc(id)}/split`, ids ? { at, ids } : { at })
  }

  // ---- /api/v2: the VOD list and synthetic VODs ----
  /** Newest first; `q` is an exact id or part of a title; `synthetic` keeps only those (or only real ones);
   * `uploaded` is whether any part is on YouTube, `busy` whether a job is queued, running or paused for it, `fully_cut`
   * whether every chapter is restricted (nothing left to upload; a server older than that filter ignores it). */
  vodList(
    q: {
      q?: string
      hidden?: boolean
      synthetic?: boolean
      /** Custom uploads only (true) or none (false); an older worker ignores it. */
      custom?: boolean
      tag?: string
      uploaded?: boolean
      busy?: boolean
      fully_cut?: boolean
      cursor?: string
      limit?: number
    } = {},
    signal?: AbortSignal,
  ): Promise<{ items: VodListRow[]; next_cursor: string | null }> {
    return this.request('GET', `/api/v2/vods${query(q)}`, undefined, signal)
  }
  /** Changes the fields sent (audited as `vod.update`): hide or show it, replace its tags, and so on. */
  patchVod(id: string, patch: VodPatchV2): Promise<VodListRow> {
    return this.request('PATCH', `/api/v2/vods/${enc(id)}`, patch)
  }
  synthetic(id: string, signal?: AbortSignal): Promise<SyntheticVod> {
    return this.request('GET', `/api/v2/synthetic/${enc(id)}`, undefined, signal)
  }
  /** Compiling a synthetic VOD with any of these (in either list) needs `accept_dmca: true` in the job's payload. */
  syntheticDmca(id: string, signal?: AbortSignal): Promise<SyntheticDmca> {
    return this.request('GET', `/api/v2/synthetic/${enc(id)}/dmca`, undefined, signal)
  }
  createSynthetic(body: SyntheticInput & { id: string }): Promise<SyntheticVod> {
    return this.request('POST', '/api/v2/synthetic', body)
  }
  updateSynthetic(id: string, body: SyntheticInput): Promise<SyntheticVod> {
    return this.request('PUT', `/api/v2/synthetic/${enc(id)}`, body)
  }
  /** The whole undo: its sources were never changed, so they list and play as before. */
  deleteSynthetic(id: string): Promise<SyntheticVod> {
    return this.request('DELETE', `/api/v2/synthetic/${enc(id)}`)
  }
  /** Several games (twitch-archive#239): every window of any of them, oldest first, back-to-back ones as one. */
  playthroughCandidates(gameIds: string | string[], signal?: AbortSignal): Promise<{ items: PlaythroughWindow[] }> {
    const q = [gameIds].flat().map((id) => `game_id=${encodeURIComponent(id)}`).join('&')
    return this.request('GET', `/api/v2/playthrough-candidates?${q}`, undefined, signal)
  }

  // ---- VOD jobs and fixes (the worker's existing routes) ----
  /** Chapters from Twitch; `force` also replaces chapters edited by hand. */
  refetchChapters(vodId: string, force = false): Promise<ActionResult> {
    return this.request('POST', '/admin/chapters', { vodId, force: force || undefined })
  }
  /** Fill the VOD's missing emote sets; `force` replaces the saved ones with today's. */
  captureEmotes(vodId: string, force = false): Promise<ActionResult> {
    return this.request('POST', '/admin/emotes', { vodId, force: force || undefined })
  }
  saveChat(vodId: string): Promise<ActionResult> {
    return this.request('POST', '/admin/logs', { vodId })
  }
  refreshDuration(vodId: string): Promise<ActionResult & { duration?: string }> {
    return this.request('POST', '/admin/duration', { vodId })
  }
  /** Download again (whole VOD or a part range), split and upload. */
  redownload(vodId: string, opts: { type?: 'vod' | 'live'; startPart?: number; endPart?: number } = {}): Promise<ActionResult> {
    return this.request('POST', '/admin/download', { vodId, ...opts })
  }
  reuploadPart(vodId: string, part: number, type: 'vod' | 'live' = 'vod'): Promise<ActionResult> {
    return this.request('POST', '/admin/reupload', { vodId, part, type })
  }
  /** Mute (audio) or black out (video) one part's blocking claims, as YouTube Studio's `receivedClaims` for that part's
   * video has them, and upload the part again. */
  partDmca(vodId: string, part: number, type: 'vod' | 'live', receivedClaims: unknown[]): Promise<ActionResult> {
    return this.request('POST', '/admin/part/dmca', { vodId, part, type, receivedClaims })
  }
  updateDescriptions(vodId: string, type: RawUpload['type'] = 'vod'): Promise<ActionResult> {
    return this.request('POST', '/admin/youtube/parts', { vodId, type })
  }
  /** Removes the VOD with its chat, emotes and game uploads from the archive (not from YouTube). */
  deleteVod(vodId: string): Promise<ActionResult> {
    return this.request('DELETE', '/admin/delete', { vodId })
  }
  /** A VOD the monitor missed: create it from Twitch and run the whole archive pipeline. */
  archiveFromTwitch(vodId: string): Promise<ActionResult> {
    return this.request('POST', '/admin/hls/download', { vodId })
  }
  /** The channel's past broadcasts still on Twitch (7 to 60 days back), newest first. */
  async twitchVideos(signal?: AbortSignal): Promise<TwitchVideo[]> {
    return (await this.request<{ data: TwitchVideo[] }>('GET', '/admin/twitch/videos', undefined, signal)).data
  }
  /** An archive job for each VOD (its row created from Twitch when missing), paused before its first step unless
   * `paused` is false. VODs gone from Twitch or already with an archive job come back in `skipped`. */
  importFromTwitch(vodIds: string[], paused = true): Promise<TwitchImportResult> {
    return this.request('POST', '/admin/twitch/import', { vodIds, paused })
  }
  /** Create the VOD row from Twitch (plus its chapters and emotes) without downloading anything. */
  createFromTwitch(vodId: string): Promise<ActionResult> {
    return this.request('POST', '/admin/generate/vod', { vodId })
  }
  backfillGlobalEmotes(vodIds?: string[]): Promise<ActionResult> {
    return this.request('POST', '/admin/emotes/backfill', vodIds?.length ? { vodIds } : {})
  }
  /** Read the VOD's chat from doomtp-bot's log (adds or updates rows; 409 while one runs for it). */
  botChat(vodId: string): Promise<ActionResult> {
    return this.request('POST', '/admin/bot-chat', { vodId })
  }
  /** Bot chat for every VOD without it, or only `vodIds`; merged or split VODs are skipped. */
  botChatBackfill(vodIds?: string[]): Promise<ActionResult> {
    return this.request('POST', '/admin/bot-chat/backfill', vodIds?.length ? { vodIds } : {})
  }

  // ---- settings and storage ----
  settings(signal?: AbortSignal): Promise<{ items: RuntimeSetting[] }> {
    return this.request('GET', '/api/v2/settings', undefined, signal)
  }
  /** All of them or none (the problem names the refused one). */
  saveSettings(changes: Record<string, SettingValue>): Promise<{ items: RuntimeSetting[] }> {
    return this.request('PATCH', '/api/v2/settings', changes)
  }
  resetSetting(key: string): Promise<{ items: RuntimeSetting[] }> {
    return this.request('DELETE', `/api/v2/settings/${enc(key)}`)
  }
  // ---- site options ----
  siteOptions(signal?: AbortSignal): Promise<SiteOptionsView> {
    return this.request('GET', '/admin/site/options', undefined, signal)
  }
  /** The options sent change (all or none); the others keep their value. */
  saveSiteOptions(changes: { cards?: HomeCard[]; homeCards?: LegacyHomeCard[]; playDefault?: PlayDefault }): Promise<SiteOptionsView> {
    return this.request('PUT', '/admin/site/options', changes)
  }
  // ---- site tags ----
  siteTags(signal?: AbortSignal): Promise<SiteTags> {
    return this.request('GET', '/admin/site/tags', undefined, signal)
  }
  /** Replaces the whole list (all or nothing); a tag left out loses its shape too. */
  saveSiteTags(tags: TagInput[]): Promise<SiteTags> {
    return this.request('PUT', '/admin/site/tags', { tags })
  }
  /** The tag's vector shape: an SVG, which the archive cleans before keeping. The tag has to be saved first. */
  uploadTagShape(name: string, svg: Blob): Promise<SiteTags> {
    return this.request('PUT', `/admin/site/tags/${enc(name)}/shape`, svg.type ? svg : new Blob([svg], { type: 'image/svg+xml' }))
  }
  /** Back to the placeholder. */
  deleteTagShape(name: string): Promise<SiteTags> {
    return this.request('DELETE', `/admin/site/tags/${enc(name)}/shape`)
  }
  // ---- chat reports (viewers' reports of chat messages; read-only for now) ----
  chatReportUsers(cursor?: string | null, signal?: AbortSignal): Promise<{ items: ChatReportedUser[]; next_cursor: string | null }> {
    return this.request('GET', `/api/v2/chat-reports/users${query({ limit: 50, cursor: cursor ?? undefined })}`, undefined, signal)
  }
  /** One user's reports (`userKey`), newest first; all of them without one. */
  chatReports(userKey?: string, cursor?: string | null, signal?: AbortSignal): Promise<{ items: ChatReport[]; next_cursor: string | null }> {
    return this.request('GET', `/api/v2/chat-reports${query({ user_key: userKey, limit: 50, cursor: cursor ?? undefined })}`, undefined, signal)
  }
  storage(refresh = false, signal?: AbortSignal): Promise<StorageView> {
    return this.request('GET', `/api/v2/storage${refresh ? '?refresh=true' : ''}`, undefined, signal)
  }
  /** 409 while a job for the folder is queued, running or paused. */
  deleteFolder(area: string, name: string): Promise<{ path: string; bytes: number; files: number }> {
    return this.request('DELETE', `/api/v2/storage/${enc(area)}/${enc(name)}`)
  }
}

const enc = encodeURIComponent
/** `?a=1&b=x` from the set fields of `q` (undefined and '' left out), or '' when none are. */
function query(q: Record<string, string | number | boolean | undefined>): string {
  const params = new URLSearchParams()
  for (const [k, v] of Object.entries(q)) if (v !== undefined && v !== '') params.set(k, String(v))
  const qs = params.toString()
  return qs ? `?${qs}` : ''
}
