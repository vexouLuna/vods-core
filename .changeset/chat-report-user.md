---
'@vex/vods-core': minor
---

Chat replay: a Report button in a chatter's user card (next to Block) sends a viewer's report of that message to the archive (a reason and an optional note, no account needed; `ArchiveClient.reportChat`). New Manage page `/manage/reports` (the `reports` page of `createVodsApp`'s Manage set, for a worker with `/api/v2/chat-reports`) lists reported users and, for each, the reports: where in the VOD (a link to the watch page at that time), the reason, the note, the message and the reporter's address or "purged".
