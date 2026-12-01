---
'@vex/vods-core': minor
---

Chat replay: a viewer's own filter words hide messages (whole words, any case; an entry written `/pattern/` is a regular expression, and one that doesn't compile is ignored and flagged), a "Flip chat side" setting puts chat on the left (above the video on phones), and Block in a chatter's user card hides their lines. The block list is kept in the browser, and synced to the account through vex-auth presets (kind `vods.chat.blocked`, split into parts so it has no small cap) while signed in. Each block or unblock is dated, so the later change wins between browsers; unblocks are kept as tombstones for 90 days. Blocked users are listed in the chat settings, where they can be unblocked.
