export { defineVodsConfig, DEFAULT_PART_DURATION, type VodsConfig, type VodsConfigInput } from './config'
export { toSeconds, toHMS, toClock, parseTimestamp } from './time'
export type * from './types'

export { ArchiveClient, type ArchiveClientOptions, type Fetch } from './api/client'
export { ProblemError } from '@vex/platform-web'
export { normalizeVod, normalizeChapter, normalizeUploads, normalizeSynthetic, gamesOf, normalizeGamePlayed, NO_CATEGORY } from './api/normalize'
export { vodThumbnail, watchPath, boxArt, youtubeThumb } from './links'
export { previewFrame, type PreviewFrame } from './preview'
export { toQueryString, vodListQuery, type QueryObject, type QueryValue, type VodFilter, type VodListOptions } from './api/query'
export type * from './api/types'

export { Timeline, pickUploadType, restrictedSpans, chapterAt, type PlayableTimeline, type Position, type Span, type TimelineOptions } from './timeline'
export { SegmentTimeline, pickSyntheticUploadType, redirectTarget, sourceIds, supersededTarget, type Clip, type Jump, type SegmentPosition, type StreamSpan } from './composite'
export {
  WatchPlayer,
  mountYouTube,
  loadYouTubeApi,
  statusFromYouTubeError,
  YT_STATE,
  type PlayerLike,
  type PartStatus,
  type PlayerEvents,
  type WatchPlayerOptions,
} from './player'

export {
  EmoteSet,
  loadEmotes,
  emoteImage,
  emotePage,
  modifierOf,
  EMOTE_CDN,
  SEVENTV_GLOBAL,
  BTTV_MODIFIERS,
  FFZ_MODIFIERS,
  BTTV_OVERLAYS,
  type Emote,
  type EmoteImage,
  type EmoteProvider,
  type LoadEmotesOptions,
  type ModifierEffect,
} from './chat/emotes'
export { tokenize, resolveBadges, toChatMessage, loginOf, chatName, removalNote, type ChatLine, type NameMode, type Removal, type Token, type EmoteToken, type GifToken, type EmoteLayer, type Modifier, type Badge, type ChatMessage } from './chat/message'
export { CHAT_REPORT_REASONS, CHAT_REPORT_LABELS, CHAT_REPORT_NOTE_MAX, type ChatReportReason, type ChatReportBody } from './chat/report'
export { ChatReplay, type CommentSource, type ReplayOptions, type ReplayUpdate } from './chat/replay'

export { LocalProgressStore, isFinished, isResumable, resumeAt, resumeProgress, type Progress, type ResumeOptions, type ProgressStore, type SaveStatus, type KeyValueStorage, type LocalProgressOptions } from './progress'
export { AccountProgressStore, MERGE_BATCH, type AccountLink, type AccountProgressOptions } from './accountProgress'
