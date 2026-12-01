// A viewer's report of a chat message (archive-api's POST /api/v2/chat-reports, no account needed). The server reads
// who sent it and what it said from the stored message, so the report names only the message and where it was.
import type { ChatSource } from '../api/types'

export const CHAT_REPORT_REASONS = ['spam', 'harassment', 'hate', 'sexual', 'violence', 'other'] as const
export type ChatReportReason = (typeof CHAT_REPORT_REASONS)[number]

/** What each reason is called to a viewer and to a manager. */
export const CHAT_REPORT_LABELS: Record<ChatReportReason, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  hate: 'Hate speech',
  sexual: 'Sexual content',
  violence: 'Violence or threats',
  other: 'Something else',
}

/** The longest note the archive keeps. */
export const CHAT_REPORT_NOTE_MAX = 500

export interface ChatReportBody {
  vod_id: string
  /** Seconds into the VOD where the message was. */
  offset_seconds: number
  source: ChatSource
  message_id: string
  reason: ChatReportReason
  note?: string
}
