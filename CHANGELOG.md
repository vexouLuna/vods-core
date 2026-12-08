# @vex/vods-core

## 0.52.0

### Minor Changes

- 0445ecb: Manage's job page shows a live job's recording gaps (from its timeline) and answers the worker's new gap review: a live
  job paused for a hole of 5 minutes or more gets Fill from the VOD / Skip its part / Keep the gap per hole, and
  "Apply and resume" (`admin.gapReview`, `POST /api/v2/jobs/{id}/gap-review`). Needs twitch-archive with the gap review.

## 0.51.0

### Minor Changes

- cd95b3f: Chat replay: a viewer's own filter words hide messages (whole words, any case; an entry written `/pattern/` is a regular expression, and one that doesn't compile is ignored and flagged; entries are typed one per Enter (`UiTagInput` with `comma-splits` off, which needs vex-ui and keeki-vods with that prop: on older ones a comma still splits an entry), so a regex can hold a comma, and pasted lines add one each; a regex with a repeat inside a repeat, like `(a+)+`, is refused, each pattern reads at most 500 characters of a message, and one that takes over 20 ms on a message is switched off and flagged), a "Flip chat side" setting puts chat on the left (above the video on phones), and Block in a chatter's user card hides their lines. The block list is kept in the browser, and synced to the account through vex-auth presets (kind `vods.chat.blocked`, split into parts so it has no small cap) while signed in. Each block or unblock is dated, so the later change wins between browsers; unblocks are kept as tombstones for 90 days. Blocked users are listed in the chat settings, where they can be unblocked.
- d9b760c: Chat replay: a Report button in a chatter's user card (next to Block) sends a viewer's report of that message to the archive (a reason and an optional note, no account needed; `ArchiveClient.reportChat`). New Manage page `/manage/reports` (the `reports` page of `createVodsApp`'s Manage set, for a worker with `/api/v2/chat-reports`) lists reported users and, for each, the reports: where in the VOD (a link to the watch page at that time), the reason, the note, the message and the reporter's address or "purged".

## 0.50.2

### Patch Changes

- 0d9fdb1: The admin mock (`@vex/vods-core/dev`) takes `payload` on `PATCH /api/v2/jobs/{id}` the way vex-platform 0.12 does
  (any run not running; a 409 when `expected_updated_at` is stale), audits it as `job.payload.update`, and seeds a
  finished `reupload` run with an `uploaded` part to try the job page's payload editor on.

## 0.50.1

### Patch Changes

- 5845a20: Manage → VOD's preview shows and plays the censor ranges as the worker now makes them: in the list's own order (no longer sorted on save; ↑ ↓ in the censor editor reorder them), each over the ones before. Boxes, text size and outline, and the blur radius come from the worker's own maths in the frame's pixels, the text measured and drawn in the worker's font (DejaVu Sans Bold, shipped unmodified with its licence and loaded only by the preview); the sound is silenced, muffled (ffmpeg's two 400 Hz low-passes) or replaced by the library song looped from its range's start at its volume. The editor's help says ranges apply in list order.

## 0.50.0

### Minor Changes

- 347b14c: Censor editor: a range can write text over its cover, muffle the sound, or put a looped song from the new song library over it, at a volume. The library (upload, listen, delete) sits under the ranges. Needs a twitch-archive worker with `/api/v2/songs` and the new range keys (`text`, `audio`, `song`, `volume`); against an older worker the library stays empty and saving those keys is refused.
- ece7b93: Manage → Upload: send a video with no Twitch VOD behind it to YouTube through the censor step. The file goes up in chunks with progress, pauses and resumes (also after a reload: pick the same file again), then becomes a hidden `upload-…` VOD that waits for review on its VOD page; Upload to YouTube sends it and the page shows the link. The VOD list gets a "Custom" kind filter and chip. Adds the optional `manage.upload` page to `VodsPages`. Needs a twitch-archive worker with `/api/v2/uploads`.
- 50d9818: Manage: a Duplicate button on a synthetic VOD opens the new-VOD form filled from it, with a free id (`<id>-copy`); the id check now follows the archive's rule (lowercase).
- bf1b3c2: Settings: a `choice` setting type (a select over the setting's `options`).
- 6034b9c: Manage gets a Thumbnails page (`/manage/thumbnails`, optional `manage.thumbnails` page): the YouTube thumbnail template's
  lines of text with `{fields}` over a frame of the part, a live preview drawn by the worker, saving, and a button that
  makes the thumbnails again for a VOD's existing uploads. `AdminClient` gains `thumbnailTemplate`,
  `saveThumbnailTemplate`, `thumbnailPreview` and `thumbnailsAgain`. Needs a twitch-archive worker with
  `/api/v2/thumbnail`. No new `Ui*` controls.

## 0.49.1

### Patch Changes

- 004c372: Fix player, chat and progress state slips: a seek to another part while YouTube buffers or starts a part keeps
  playing instead of stopping; `playing` turns false when a part fails; a new player clears the last one's load
  `error`; chat follows a seek or a change of source VOD while paused instead of staying stale or blank; and, signed
  in, a save the account missed (kept in the browser) is offered back when the account has none or an older one.

## 0.49.0

### Minor Changes

- 014a478: Manage: a Schedules page (/manage/schedules) for the worker's recurring jobs: pause, resume, run now, and create, edit and delete them (UTC cron). Needs vex-platform 0.10 on the worker and a platform-web with SchedulesBrowser.
- 22e5e71: VOD lists leave out the VODs cut in full by default (nothing is playable in them); the "Hide cut" filter becomes a "Show cut VODs" toggle (`?cut=show`). An archive older than `$cut` still lists them.
- 42a8eed: Watch page: a VOD with both a live recording and Twitch's VOD gets a Track switch (Unmuted | Muted) in the player settings, at the same moment. The track picked there is remembered in the browser and used for the following parts and videos; with no pick it's Unmuted. When a part can't play, a big centred card (like the next-stream handoff) counts down (stoppable, 8 s) to the same moment on the other track, for that part only: the next part goes back to the picked track. When no track has it (a track that already failed there is never picked again), it counts down twice as long (16 s) to the next part. Every centred card (next stream, end of the VOD, a part that can't play) has a minimize button that folds it small at the bottom, leaving the player visible and clickable.

### Patch Changes

- 427724b: Admin overview: failed runs that were dismissed no longer show under recent failures (they stay in a VOD's job history).
- 708cc99: The account menu says so when signing out of the account fails, and no longer leaves the manage pages then.

## 0.48.0

### Minor Changes

- d4138fb: The home "Latest playthroughs" strip no longer shows an "ongoing" chip, only "complete". An admin can name each gap chapter of a merge: a label per join in Manage's merge panel and on the synthetic VOD page ("Technical difficulties" stays the default). Needs twitch-archive#292 for the merge call's `gapLabels` and the segments' `gap_label`.
- bfb66b8: Watch page: no site header (a back button over the player instead) and the title and day along the bottom of the
  controls. Theater mode is gone: an arrow on the controls' top edge collapses them, and the same arrow over the video
  brings them back (`h` too). Volume is one control: a small window with a vertical slider above the button, on hover
  or a tap, over the bar so the row never moves; with a mouse the button mutes. Player settings gets a captions switch
  and holds copy link, download and the keyboard shortcuts. On phones the related VODs (a playthrough's streams, the
  playthroughs a VOD is in) are in the part picker's menu, so the bar fits one row. The settings icon is a gear (chat
  settings too). Chat width gets a "Largest video" setting. The game marks above the seek bar are gone and part changes
  are a dotted line through the bar. The buttons over the video have no background and fade after 2s without the
  pointer moving over the player. The next-stream and end-of-VOD cards put their buttons beside the countdown again.
  
  Fixes: a YouTube player that throws while being made no longer leaves its 15s timer running; a hand-edited saved
  emote setting that isn't a boolean is ignored; the player no longer throws on load while YouTube has no volume to
  report yet, so `mountYouTube` resolves.
  
  New token `--vods-player-control` (32px): the control bar's button height, for a theme to put on its controls in
  `.vods-player-controls`, so every site's bar has the same sizes. A site's theme should map it (keeki-vods does).

### Patch Changes

- fad8c13: Fix admin and chat-replay bugs from the bug hunt: a media lease claimed after the page was left is released; slow VOD/emote/synthetic loads no longer overwrite a newer one; the game search no longer picks a stale result on Enter; chat replay keeps comments when a page fetch fails; "set from playhead" clears unreadable time text; removing a selected censor range clears the selection; the tag save bar counts a removal plus an addition as 2; the preview clock shows the right tenth; home cards never share an id.

## 0.47.1

### Patch Changes

- 31fadc4: Manage: a blocked or rejected upload in the YouTube check gets "Fix claim…", which links the video's Copyright page in YouTube Studio and takes the `receivedClaims` pasted from it to the worker's part DMCA job (mute or black out, upload the part again).

## 0.47.0

### Minor Changes

- a5a9d90: VOD lists: the search box ("Search VODs or games…") matches chapter game names as well as titles (`search` in `VodListOptions`); a "Hide cut" filter leaves out VODs cut in full (`hideCut`, the archive's `$cut=false`; an older archive ignores it); a VOD cut in full shows "Cut · Not on YouTube" on its card, dimmed, with no length or NEW stamp. New site option `vodTitle: 'original' | 'generated'`: generated headlines a plain VOD with its date and games (stream title moves to the small line), and viewers can switch in the list's View menu (kept in this browser). Home: the hero skips cut VODs and, under a short chapter list, shows the few VODs before it; the latest-playthrough cards drop the repeated line under the title and the second "complete".
- f60c92c: Watch page: a heading strip above the player (under it on phones; gone in theater mode) with the full title as an
  `h1`, the day, the length and the games. The timeline labels each chapter's game (box art, alone when it's crowded)
  or each playthrough stream's day instead of YouTube parts, draws a line where the game changes, and moves part ticks
  to a hairline under the bar. A playthrough's parts read "Stream 2 · Aug 9 · part 1 of 2" instead of "S2-P1", and
  the chapter line drops "ch n/n" when there's one chapter per stream. New tokens `--vods-player-heading`,
  `--vods-player-text` and `--vods-player-time`, and a `.vods-player-controls` hook on the control bar where a theme
  can size its controls. The Player settings popover is wide enough for the speed row.

## 0.46.1

### Patch Changes

- 4439d46: Player fixes: seeking back from one clip into an earlier clip of the same video (a multi-clip VOD) no longer skips straight past it while YouTube still reports the old time; and a YouTube player that misses the ready timeout is destroyed, so a late start no longer plays under the "didn't load" error. Manage: linking the ad-free Twitch account no longer piles up an abort listener on every poll.

## 0.46.0

### Minor Changes

- 9d4c4cb: Manage overview: every status tile is there from the first paint, saying Loading until its answer comes. The stream
  moves out of the tiles into its own row above them, with links to the running live and archive captures and the job
  counts by state (the Jobs section it replaces is gone). Stuck VODs leave out the ones whose every chapter was cut
  (`fully_cut=false` on the VOD list; a worker without that filter ignores it and lists them as before). The frame around
  a VOD's states on /manage/vods takes its radius from the new `--vods-radius-group` token (default `999px`).
- 9291d89: Watch page: the volume button opens a vertical slider with the percentage and mute; the "place saved" note is gone;
  YouTube's own controls are on by default (a saved choice stays); in theater mode the "show controls" tab sits over the
  video's bottom edge instead of taking a strip under it. The player keeps a seek's target as the time until YouTube
  reaches it (the playhead no longer jumps to the part's start while a part loads), and mute toggles from what was last
  asked for, so one click is enough while paused. `WatchPlayer` gains `toggleMuted()`.

## 0.45.0

### Minor Changes

- 09318ec: The account progress store and the admin code exchange now use vex-auth's `/v2` (`/v2/progress`, `/v2/codes`, `/v2/me`): snake_case entries with ISO `updated_at`, the progress list followed page by page, merge answered with 204, and `X-CSRF-Token` on the code request. A site takes this together with a `@vex/ui` whose `account.request()` sends `X-CSRF-Token`, which `/v1` refuses. `Progress` is unchanged.

## 0.44.0

### Minor Changes

- add0e7e: A `UiIcon` control: the watch page's icons now come from the site's set (`Icon` in `createVodsApp({ ui })`, Deep Field's `VxIcon`). It's optional: a site that passes none gets the app's own drawings, the same 16 names and props.

## 0.43.0

### Minor Changes

- d1044c8: The home page has a heading (the site's name, for screen readers and outlines). Chat and the watch page say what
  happened and what to do next ("No messages at this point yet.", "Chat didn't load (…). It tries again as the video
  plays.", a blocked player points at ad/content blockers), and theater mode's show/hide strip is 24px tall.
- 922571c: Player, progress and chat say what state they're in. `WatchPlayer` has a `buffering` event; `mountYouTube` rejects
  when the player isn't ready within `readyTimeoutMs` (15s by default) instead of waiting forever. `ProgressStore.set`
  can say where a save went (`SaveStatus`: `saved` with the account, `local` in this browser only, `failed`), which
  `LocalProgressStore` and `AccountProgressStore` do, and `useProgress` returns it as `status`. `useChat` returns
  `loading` (the first page is on its way) and `noChat` (the VOD has no chat). The watch page shows a spinner while
  the video loads, a short "place saved" note, and "Loading chat…" / "This VOD has no chat recording." in chat.
- 3eb57b8: `useWatchPlayer` (vue entry): a watch page's player without a look, so a site with its own watch page doesn't copy
  the app's wiring. It mounts the YouTube player across a VOD's parts and returns its state as refs (`time`,
  `playing`, `buffering`, `rate`, `volume`, `muted`, `partIndex`, `status`, `error`), the controls (`seek`,
  `playPart`, `togglePlay`, `setVolume`, `toggleMute`, `setRate`…), chat replay in step with it, and watch progress
  (`resume`, `saved`). `useWatchView` is now the app's layer over it. `chatSourceFor` moved to the vue entry
  (`useChatSettings` still re-exports it).
- 6d7f3df: Watch page: YouTube's own controls are hidden by default; a "YouTube controls" switch in the new player settings
  brings them back (remembered in this browser). The page has its own play/pause and mute buttons, and the settings
  add volume and playback speed (0.5–2×). `WatchPlayer` gains `setVolume`, `setMuted`, `setRate` and a `volume`
  event, and keeps the chosen speed across parts; `PlayerLike` now needs `setVolume`, `getVolume`, `setPlaybackRate`
  and `getPlaybackRate` (YT.Player has them). The seek bar and part labels are 24px to hit (the bar still looks thin),
  the controls use drawn icons instead of text glyphs, the shortcuts button is hidden on touch screens, and `m` mutes.

### Patch Changes

- 5a8cfaa: Re-copy the Deep Field rules from @vex/ui v0.33.0 (type-scale tokens, `--vx-scrim` ring, input focus); pin @vex/ui v0.33.0 and @vex/platform-web v0.14.0.

## 0.42.1

### Patch Changes

- 24ddb09: The watch page tells a merge or split from a playthrough by its stream count, not by `synthetic.supersedes`, which the
  archive stopped setting in its 0022 migration (ADR 0005): a VOD of one stream gets no stream breaks on the seek bar and
  keeps P1, P2… part labels. With the twitch-archive fix that numbers a merge as one stream again, a merge's page, and a
  playthrough that plays one, show that broadcast as one stream.
- 1be1fcb: When a part isn't playable on YouTube, the watch page shows a small box at the bottom middle of the player instead
  of a panel over the whole video. The embed stays visible and clickable, so YouTube's own message and its "Sign in to
  confirm you're not a bot" button still work; the box keeps the skip-to-another-part buttons.

## 0.42.0

### Minor Changes

- 8a2583b: A compilation's segments panel has a "Follows" field while "Keep up to date" is on: the games it follows, by name, with
  a game search to add more and × to drop one. Saving sends `auto: { game_ids }` and the archive rebuilds the segments
  from every window of any of them, oldest VOD first. "Build a playthrough…" takes several games too: it lists the
  same windows (back-to-back games in one VOD as one) and fills Follows with all of them. Needs twitch-archive#239 on the
  server. `playthroughCandidates()` takes one id or several. `SyntheticVod.auto` is now
  `{ game_ids } | { game_id } | null` (an older row keeps `game_id`); `followedGames(auto)` reads either. The dev mock
  rebuilds a followed compilation's segments, loads the public archive's synthetic VODs, and takes `game_id` more than
  once for playthrough candidates.

## 0.41.0

### Minor Changes

- da9e343: The Settings page's game lists (restricted games, games uploaded without the IGDB check) pick games from Twitch's categories like the chapters do, keep typed names for games Twitch can't find, and keep "No category". `GameSearch` gains `freeText` and `blank` props.
- b5a1edc: Overview: the YouTube tile shows what decides whether uploads are allowed (the channel's long-upload status, whether
  it is linked, its privacy and the granted scopes), warning on what makes YouTube refuse an upload; and a "Twitch app"
  tile shows the app client the censor check uses (masked id, whether it gets a token), apart from the ad-free account.
  New `Health` fields `youtube.channel.status`, `youtube.grantedScopes` and `twitchApp`, read from twitch-archive's
  `/admin/health` (vexouLuna/twitch-archive#215); an older worker leaves them out and the tiles look as before.
- d80e09f: Remove the games rows (the old per-game YouTube uploads), which nothing writes any more. **Breaking:** `Vod.games` and
  the `GameUpload` type are gone, `normalizeVod` no longer reads `games`, `AdminClient.games()`/`saveGames()` and the
  `GameRow` type are gone, and `VodsPages` has no `games` page (a site passing one fails its type check; drop it). The
  `/games/:id` route and page are gone, and the admin VOD page loses its Games tab. `/v1/games-played` (the most played
  lists) and the chapters' game picker are unchanged. Release this before twitch-archive stops sending `games`; an older
  API that still sends it is fine, the field is ignored.

### Patch Changes

- d6ac7a3: Manage → VOD's preview no longer takes the server file's lease when the page opens. It shows a Load button, or, when
  another tab has the files, the warning (who, since when, which VOD) with a Load anyway button that takes them over.
- 68390db: Manage → Synthetic: a segment's VOD may be any VOD id (a merged `<id>-m` one or another synthetic included), not only
  digits, and a row's error shows on its own line so the VOD field stays level with the rest of the row.

## 0.40.1

### Patch Changes

- 8ba9abc: The list page's tag filter draws each tag turned as on the thumbnails and fits it to its 44×18 slot at any size and
  rotation, so a big or turned tag no longer stretches its menu row. The fitted marks (here and on Manage → Tags) no
  longer sit on a text line, so a site's line height can't push them off center.
- 3d6adda: Manage → Tags: a collapsed row's drawn tag is scaled to fit its 70 px slot at any size and rotation, and a chip takes
  the room its label needs, so neither runs into the tag's name.

## 0.40.0

### Minor Changes

- 3e5aa9e: Manage → Homepage: "Add a card" offers Latest live, Latest VOD, Latest 2 and Most played games, and each Latest card
  picks its tag in its own dropdown ("All VODs" or a home category). Any card can be on the page twice, 12 cards at
  most. Cards are `{id, type, tag?, count?}`, read from the archive's
  `cards` and saved as `cards`; against an archive without `cards`, the homepage and `/manage/home` read its old
  `{kind, tag}` `homeCards`, and `/manage/home` saves that shape (one of each). The "A synthetic VOD with a compiled
  upload plays" setting moves to a "Watch page" group on Manage → Settings, with its own Save.
- 9449b28: Manage → Tags: each tag is a row (its mark, name and label, badges for page, drawn and automatic, and ↑/↓) that opens
  to its form; several can be open, and "Expand all" opens every one. A row with unsaved changes has a dot, new tags
  start open, and Save opens the rows with errors. The page keeps its one Save.
- df53762: Manage: regular and synthetic VODs share one header panel (title, visibility switch, tags, cut reason) on
  `/manage/vods/:id` and `/manage/synthetic/:id`. The synthetic page gains its thumbnail, the Actions and the Jobs
  panels (on a synthetic VOD, Actions only says its Twitch and YouTube jobs run on its sources); its thumbnail is read from the archive's `synthetic.thumbnailUrl` (`RawSynthetic.thumbnailUrl`), and empty
  means its first source's. Tags are picked with the new `UiTagInput` role, which shows the VOD's states (hidden, synthetic, merged) and
  its automatic tags first, locked. The VOD list boxes those states apart from the tags. A site's `ui` now needs a
  `TagInput` control (Deep Field maps it to vex-ui's `VxTagInput`; keeki-vods needs a `KTagInput`).
  
  Manage → Settings: list settings are edited with the same tag input (type, then Enter or comma) instead of one per line.
- 5d916f6: Manage → VOD: a Timeline workbench keeps the preview in view beside the Chapters, Games and Censor editors, which
  now sit under tabs. On wide screens the preview is a sticky left column; on phones it sticks to the top edge at a
  smaller height. Each tab shows its row count, and a draft reads "Chapters 7 → 6 •" (on phones "Chapters 7→6•"). A link to `#censor` opens the
  Censor tab and scrolls to the panel. YouTube parts, Drive files and Emotes follow it, unchanged. The three editors
  emit `draft` (row count, unsaved) as their drafts change.

### Patch Changes

- bb333d6: Manage → Merge and split: the "Merge N VODs" button lines up with the Id box again (its help text now sits under the row).

## 0.39.0

### Minor Changes

- 5ef3597: The app moves onto the shared parts. From vex-platform-web v0.13.0: StartJob (StartJobDialog.vue is gone), the admin session on useAdminSession with signInTarget and safeNext, and the job/audit filter helpers. From vex-ui v0.30.0, as new `Ui*` roles every site's `ui` must now hand over: `Confirm`, `DateInput`, `LoadState`, `NavBar`, `PageHead`, `SaveBar`, `StatTile`, `Textarea` (Deep Field maps them to the `Vx*` ones), plus the `.vods-facts` class. Manage's draft editors share `EditorRows` and `TimeStrip`, and the reorderable lists `lib/reorder`. The "Streamed on" date is typed as `YYYY-MM-DD`.

## 0.38.0

### Minor Changes

- 501a05a: The dashboard's settings, storage and VOD writes (details, games, chapters, YouTube and Drive lists, censor ranges,
  deleting uploads, re-archiving, the censor review) and its emotes read go to twitch-archive's `/api/v2` instead of
  `/admin` (vexouLuna/twitch-archive#216, which a worker must have before a site takes this). `RuntimeSetting`,
  `StorageView` and `AdminEmotes` are in v2's snake_case, and `settings()` answers `{ items }`. A write that answers a
  VOD still reads it from `GET /admin/vods/:id`, so the editors keep one shape.
- 42bad23: Manage → VOD has a preview (needs twitch-archive with migration 0023): the VOD's file on the server (the source, or
  the censored one) or its YouTube uploads, with play/pause, ±1 s and ±1 frame steps and a timeline of the censor
  ranges (click to seek, drag a selected range's ends). Only one browser tab on the whole server streams a server file:
  another tab sees who has it (Twitch login or "the password login", browser, since when), can use YouTube instead, or
  take it over behind a warning; the tab that lost it stops and can take it back. Drafts are never lost.
  
  - Censor ranges can cover only a box drawn, moved and resized over the preview, and cover it (or the whole frame)
    with blur, pixelate, black or any colour (`CensorRange.video` `"pixelate"`/`"color"`, `color`, `region`). The
    preview shows them roughly as they'll look; "Duplicate" makes a second box at the same time.
  - The chapters, games and censor times can be set from the preview's playhead and jump it there.
  - The dev mock serves the preview's files from `VODS_MOCK_MEDIA` (a local MP4) and runs the same lease.
- c6df452: `site.mostPlayed: 'wall'` lays the home's Most played out as a straight row of framed posters, each with a plaque
  under it (name and count), for a site that wants a cinema's wall instead of the fanned hand (`'hand'`, the default).
- fb44e14: The tag model of twitch-archive's ADR 0005 (needs twitch-archive with migration 0022):
  
  - A tag with a page is a home category: Manage → Tags has one "Home category" switch (sets the page and its title), and the homepage drops a tag card whose tag isn't one, whatever was saved.
  - /vods lists the `vods` tag when the archive has it (every VOD, merges and splits too), else the archive's default list. `vods` and `compilation` are never chips. `playthroughs` replaces `compilation` in the built-in tags and the default homepage.
  - New homepage card "Latest VOD" (`{kind: "one", tag}`): a home category's newest VOD in the big panel. The others read "Latest live" and "Latest 2".
  - Merge panel: suggestions within 24 h either side, add or remove VODs by id, one gap per join (filled from the start times), a custom id (default `<first id>-m`), one Merge button. Split takes custom ids. Both use `/api/v2` (the old `/admin` routes are gone from the archive).
  - Synthetic VOD page: no "Played to the end" or "Stands in for its sources" checkboxes; "Hide all sources" / "Show all sources"; the site's tags as one-click suggestions; the playthrough builder adds `playthroughs`.
  - A hidden VOD that two or more synthetic VODs play opens a page listing them (`Vod.hidden`); one that one plays still redirects.
  - The tag colour hint suggests `var(--vods-tag-new)`, which every site defines (#93).

### Patch Changes

- fd2d4cf: Manage: editing a playthrough no longer sends its saved segment positions, so its windows pack back to back
  instead of leaving "Technical difficulties" gaps after an edit. Merges and splits keep theirs.
- c5a341d: VOD cards line the date, tag chips and game names up on one baseline, so the mono date no longer sits lower than
  the game names.

## 0.37.0

### Minor Changes

- acfc15d: Add `--vods-caution` (amber, between warn and bad); the Deep Field skin maps it to vex-ui's `--vx-caution`. Pins vex-ui v0.29.0 and vex-platform-web v0.12.0.

## 0.36.4

### Patch Changes

- 707e3bd: Chat replay treats the archive's new "No chat at or after offset" answer as an empty page, as it did the old "Failed to retrieve comments from offset" one. The dev admin mock's toasts and errors use the archive's current wording.

## 0.36.3

### Patch Changes

- badb3e0: Manage: a synthetic VOD's page now says "Hide it, or change its chapters and the like, on its VOD page." in place of a sentence that didn't parse.
- 84659df: Deep Field: `--vods-accent` (the timeline snail, the "new" tag and the rest) follows the site's accent again instead of vex-ui's default accent.

## 0.36.2

### Patch Changes

- 049a035: Deep Field panels use vex-ui v0.28.0's shared glass instead of copying it: `.vods-panel` takes `--vx-glass-panel`, and every panel carries vex-ui's `.vx-glass-rim` class for the lit rim (inert off Deep Field). The page sky now stays put on screen while scrolling (from vex-ui v0.28.0). No other visual change.

## 0.36.1

### Patch Changes

- c9464b8: Deep Field panels, headings and buttons match vex-ui v0.27.0 again: panels get the window reflection and the lit rim, headings take the accent-tinted gradient, and buttons have the glass edge instead of a blur. A test now checks each copied rule against the installed @vex/ui, so a vex-ui change can't drift unnoticed. Solid buttons ("See all", "Stop timer") drop the glass edge.
- 383fef1: Manage is only in the account menu now, with the Twitch mark beside it, as on dtp.vexoul.net: the header's Manage button is gone. An admin signed in with the dashboard password alone still gets the menu, as "admin", with Manage in it. The Twitch mark now sits inline beside its text in every site's controls.

## 0.36.0

### Minor Changes

- bc6b163: A playthrough can keep itself up to date: on the synthetic VOD page, "Keep up to date" (offered once it was built from a game) has the archive keep its segments to every window of that game. `SyntheticVod` and `SyntheticInput` gained `auto`.
- 4841978: A synthetic VOD can be compiled into one file: "Compile" on its manage page starts the archive's `compile` job, whose uploads have the new upload type `compiled`. The watch page plays the segments or that file (`?play=segments|compiled`, with a switcher beside the parts menu), defaulting to the new site option `playDefault`, set on /manage/home. `UploadType` and `RawUpload.type` gained `'compiled'`; `useWatch` takes a third `play` argument and returns `hasCompiled`, and `segments` stays set on a synthetic VOD while its compiled file plays. When the segments change after (by hand or a playthrough following its game), the manage page shows the compiled uploads as outdated and offers Recompile (`SyntheticVod.compiled`). A gap between segments no longer stops a compile: the file plays the runs back to back and each upload's `gaps` keeps the timeline right. Compile first checks the sources for DMCA claims (`AdminClient.syntheticDmca`, `SourceDmcaClaim`): when there are some, a warning lists each VOD and its claimed ranges in the windows used (`SyntheticDmca.overlapping`), with the rest of those sources' claims in a collapsed "Other claims in stitched videos" (`other`), and needs "I understand the risks" before the job is queued with `accept_dmca`.
- 072ce56: Removes the `kit` entry (`@vex/vods-core/kit`). Its only user, keeki-vods, now runs `createVodsApp()` with its own controls.
- cb5d5b4: Homepage cards come from the archive (`GET /v1/site/options`): which cards show and in what order (the latest VOD, the newest VODs with a tag, the most played games). The new Manage page `/manage/home` edits them, and `pages.manage` takes an optional `home` page for it. `LatestPlaythroughs` became `LatestTagged`, which takes a `tag`.
- 2600cef: - Tag types: a tag on /manage/tags can have its own page and menu entry (`page`, `pageLabel`) and can feed a
    homepage card (`homeCard`). Playthroughs is now the `compilation` tag's page; a new type (highlights, say) needs
    only its tag set up. A path no tag has is "not found".
  - Breaking for kit users: `TABS` is gone; `tabs()` lists the list pages from the tag config.
- be4d1b1: A VOD can carry why it was cut (`cut_reason` from the archive, `Vod.cutReason`). Manage's Details form edits it, and
  the page for a VOD cut in full shows it instead of the generic text when set. Needs twitch-archive with `cutReason`.

### Patch Changes

- f8a80c6: Sign in stays greyed out until the account check finishes, with the tooltip "Checking sign-in…" (UiAccountMenu gets a `checking` prop; keeki-vods' KAccountMenu has it); Space plays and pauses after a click on the timeline; the Manage tag color picker highlights the swatch for colors saved as `var(--vx-*)` or `var(--k-*)`.
- 62260f6: Depends on `@vex/platform-web` v0.11.0 (batch retry of succeeded runs behind a confirm, `admin` for the password sign-in) and builds against `@vex/ui` v0.27.0.
- 2a0790a: - The admin 🔧 on VOD cards, the latest VOD and the live card is back at the thumbnail's top-right corner.
- 5264712: Manage: the merge note says either VOD may have no uploads (a lost first or last section).

## 0.35.0

### Minor Changes

- b01eb4f: Bot-chat notices that carry the chatter's own message (a resub's) now show their system line over a normal chat line,
  with the chatter's colour, badges and emotes. Chat lines carry Twitch's message type (`messageType`: highlighted,
  intro, gigantified emote, message effect), and GIFs come through as `gif` tokens (`GifToken`). Needs
  @vex/platform-web with chat message types.
- d9f8215: The app is look-neutral: its pages use `Ui*` controls that the site hands to `createVodsApp({ ui })`, and style
  themselves with `--vods-*` tokens and `vods-*` utility classes (`styles/tokens.css`). Deep Field moves to the new
  `@vex/vods-core/deep-field` entry (`deepField`, plus `@vex/vods-core/deep-field.css`). Breaking: `ui` is required, and
  the app no longer imports `@vex/ui/platform.css` or styles `vx-*` classes itself.
  
  `art.playhead` swaps the timeline's snail for the site's own playhead.
- d2edd1c: Manage: a job paused by the worker's IGDB censor check shows the flagged games on its page, with a link to the censor ranges and "Cut these games" (`admin.censorReview`); the merge panel says a VOD whose footage was lost can take the rest. The dev mock has the check's job, route and settings.
- 655cfaa: - A VOD cut in full gets its own page (what was cut and why) instead of "no VOD uploads yet".
  - While the channel is live, the home page shows the stream (Twitch preview, LIVE tag, its VOD page) in the latest
    VOD's place. New `ArchiveClient.liveStatus()` and `LiveStatus` type (`/v1/status`).
  - Signed-in admins get a 🔧 on each VOD card, the latest VOD and the watch page, to that VOD's Manage page.
  - Tags take a `rotate` (degrees; unset keeps the −4° tilt), set on /manage/tags. Needs twitch-archive to store it;
    an archive without it drops the field.
  - /manage/storage's disk bar splits the archive's folders, stale folders and everything else.
  - adminMock: `MOCK_LIVE=yes` and `MOCK_FULLY_CUT=<vod id>`.

## 0.34.0

### Minor Changes

- 0374a9e: The package is now `@vex/vods-core`, installed from `github:vexouLuna/vods-core`, on `@vex/ui` 0.25.0 and
  `@vex/platform-web` 0.9.0. Sites change their imports from `@vexoulz/vods-core` (and `/vue`, `/app`, `/kit`, the CSS)
  to `@vex/vods-core` when they bump, together with `@vex/ui` and `@vex/platform-web`; the build keeps both as externals
  under their new names, so a site still gets one copy of each. The quiet admin check sends `X-Vex-CSRF` (vex-auth
  accepts both names), and the dev mock's fake auth checks the same header. Docs, the mock's Twitch admin and the
  example config use the new names and the `vexouluna` login.

## 0.33.0

### Minor Changes

- 108d8e4: Chat replay: clicking a chatter's name opens their user card (platform-web's `UserCard`): picture, Twitch id, account
  age, partner or affiliate, bio and a link to their channel. `createVodsApp({ userLookupUrl })` names doomtp-bot's
  `/api/v2/twitch/users` for the profiles (the site's origin must be in the bot's USER_LOOKUP_ORIGINS); unset, the card
  shows what the chat line knows. Live (bot) chat looks a chatter up by id, VOD chat by username; a VOD-chat name that
  isn't plain ASCII has no username, so its card says so. `ChatMessage.userId` comes from the archive's `user_id`. Needs
  @vexoulz/platform-web 0.8.0.

## 0.32.0

### Minor Changes

- 436b31d: Manage: a DTP bot tile on the overview (whether the worker reaches doomtp-bot and the bot is in chat, from `Health.doomtp`),
  and the overview's YouTube uploads list only VODs from the last 14 days; the rest are on the new `/manage/youtube` page
  (`YoutubeProblems`, linked from the Manage bar). `VodsPages.manage` takes a `youtube` page. The kit adds `DoomtpStatus`,
  `doomtpLine`, `splitProblems` and `RECENT_PROBLEM_DAYS`, and `YoutubeVodReport.createdAt`.

## 0.31.1

### Patch Changes

- 276632c: Manage's jobs use @vexoulz/platform-web 0.7.0: a job waiting for a YouTube daily limit to lift reads "scheduled", with when it starts again and why.

## 0.31.0

### Minor Changes

- 4344b00: Manage: censor ranges per VOD (blur, black out or mute stretches of the YouTube uploads), deleting uploads from YouTube, and re-archiving a VOD or one part so its old uploads are replaced. The admin client gains `saveCensor`, `deleteUploads` and `rearchive`, `AdminVod.censor`, and the censor draft helpers in `/kit`; the dev mock serves the three routes.

## 0.30.0

### Minor Changes

- ddcb477: Batch actions on /manage/vods: tick VODs to queue them to archive, refetch their chapters, chat or emotes, hide or show
  them, or add or take off a tag (`useVodBatch`, `vodBatchTargets` and `VOD_BATCH` in `/kit`, on the new
  `admin.patchVod`). An Upload filter (All, Archived, Details only, Stuck) uses the worker's new `uploaded` and `busy`
  list filters. The overview gains tiles for the YouTube quota spent today (`Health.youtube.quota`), the stuck VODs and
  the disk, with their words in `/kit` (`quotaLine`, `stuckLine`, `diskLine`, `stuckVods`) for other sites' overviews.
  Needs twitch-archive with the quota count and the list filters.
- 705818b: YouTube upload check on the overview: how much of the archive is on YouTube, and each VOD with a removed, rejected,
  cut or blocked upload, a missing part or less than planned there, with Check now. `admin.youtubeVideos()` and
  `admin.checkYoutubeVideos()` (twitch-archive's `/admin/youtube/videos`), and `youtubeCheckLine`, `percent`,
  `sortedProblems`, `issueWhere`, `issueLink` and `YOUTUBE_ISSUES` in `/kit` for keeki's overview. Needs a worker with
  the check; an older one shows no tile.

## 0.29.0

### Minor Changes

- df7efbc: Admin VODs table gets a Status column (uploaded, details only, and each VOD's queued, running or paused jobs, linked to the job) and a "Find on Twitch" button; `/kit` exports `uploadStatus` and `jobStatus` so sites word statuses the same way.

## 0.28.0

### Minor Changes

- 64c6007: Admin client: `twitchVideos()` lists the channel's VODs still on Twitch with what the archive has of each, and `importFromTwitch(vodIds, paused?)` queues archive jobs for them, paused before their first step by default (twitch-archive's `/admin/twitch/videos` and `/admin/twitch/import`; the dev mock has both).

## 0.27.2

### Patch Changes

- 54448fe: The `app` entry imports `@vexoulz/ui/platform.css` instead of keeping its own copy of the `--vxp-*` mapping, so a
  site on the `app` entry needs `@vexoulz/ui` v0.23.0 or later. Inside the site shell, platform-web's accent (Manage's
  primary buttons, accent chips, chat tags and notices) is now the site's accent instead of the neutral one.

## 0.27.1

### Patch Changes

- 9eaf492: Watch timeline and chapters editor hatch with `@vexoulz/ui`'s `--vx-hatch*` tokens (ui v0.22.0, platform-web v0.5.0). Cuts are a little brighter, and restricted chapters in the editor use the finer -45° stripe.

## 0.27.0

### Minor Changes

- 15da5ef: The quiet admin check no longer leaves the page. `installVodsSession` mints a one-time code at vexoulz-auth
  (`POST /v1/codes`, vexoulz-auth ≥ v0.3.0) and hands it to the worker (`POST /admin/session {code}`, twitch-archive
  ≥ v0.14.0), so an admin signed in to the account gets the dashboard session, and Manage, without a reload; a viewer,
  someone signed out, or an answer it can't read shows nothing and isn't asked again until the next page load. Nothing
  is kept in localStorage or sessionStorage, and the `?admin=` answer is gone from URLs. The archive's client id is a
  new option, `adminClientId` on `createVodsApp()` and `installVodsSession()` (default `vods-admin`). New in the `kit`
  entry: `quietAdminCheck`, `signInWithCode`, `ADMIN_CLIENT_ID`, `AdminCheck` and `AuthRequests`.
  
  **Breaking (kit):** `answerOf`, `recall`, `remember`, `forget`, `shouldCheck`, the `Answer` type and `quietLoginUrl`
  are removed. A site that wired the check itself calls `installVodsSession(router, account)` instead, and drops
  `forget()` from its sign-out. The dev mock serves a fake vexoulz-auth at `/auth-mock` and the worker's code hand-off;
  `MOCK_ADMIN_QUIET` is gone (sign in with `?as=viewer` or `MOCK_ACCOUNT=viewer` instead).

## 0.26.0

### Minor Changes

- 5f4bf4c: The kit exports `viewerTile` and `linkTwitch`, so a site with its own Manage screens can show the ad-free Twitch account tile.

## 0.25.0

### Minor Changes

- cd5f120: Manage's Overview gains a "Twitch (ad-free)" tile: the broadcaster links the Twitch account live recordings are asked
  for as (one with no ads on the channel, so the recording has no ad gaps) with Twitch's device flow, or by pasting a
  token, and can switch or unlink it. `Health.twitchViewer` and the `AdminClient.twitchViewer*` methods talk to the
  worker's `/admin/twitch/viewer` routes; a worker without them hides the tile.
- b6e3418: Uploads carry the archive's `gaps` (a live recording's ad breaks, `Upload.gaps`), and `Timeline` places each upload's
  footage where it was recorded: the delay is only what is missing before the first frame, and the gaps are skipped like
  cuts. `PlayableTimeline` gains `missing` and `missingAt()`; the watch timeline hatches the missing spans and names them
  on hover. Without gaps nothing changes.

## 0.24.0

### Minor Changes

- eb2690f: The archive and admin clients throw `@vexoulz/platform-web`'s `ProblemError` (platform-web 0.4.0), which the root entry
  re-exports. `ApiError`, `AdminApiError` and the kit's `errorMessage` are gone: use `ProblemError`, `errorText()` and, for
  a rate-limited login, `retryAfterText()`. A 409's split points and later edits come from `validPoints(e)` and
  `editedSince(e)`.

### Patch Changes

- 86ee049: VodCard's missing thumbnail and Most played's missing box art use vexoulz-ui 0.21's `<VxPlaceholder flush>` instead of
  restyling `.vx-ph` through `:deep()`. `NoThumbnail` takes `flush`.

## 0.23.0

### Minor Changes

- a61be88: The kit exports the wiring `createVodsApp()` uses around its router, so a site with its own UI stops copying it:
  `vodsRoutes(pages)` (the route table, with the site's own pages) and `installVodsSession(router, account, { manageLogin })`
  (the Manage guard, the expired-session handler, the tab title, the quiet admin check, and watch progress that follows
  the account; it returns the `progress` store for `createVods`). The Manage guard now matches only `/manage` and the
  pages under it (`isManagePath`), not `/managefoo`.
- 1a46fb8: kit: export `useWatchView`, `useTimeline`, `useSplice` and `useChaptersDraft` (the logic of WatchView, WatchTimeline, SplicePanel and ChaptersEditor, which now use them), plus `partOffset`, `streamEntered`, `clamp`, `clampX` and the `Notify` type, so a site with its own UI binds its markup to them instead of copying the scripts. WatchTimeline's `time` prop also takes a getter, and the watch page no longer re-renders on every player tick: only its clock line does.
- a1e5827: The built-in tags (`DEFAULT_TAGS`) are colored with `var(--vods-tag-new)`, `var(--vods-tag-updated)` and `var(--vods-tag-complete)` instead of Deep Field's `--vx-accent`, `--vx-info` and `--vx-ok`. `createVodsApp()` maps them to those, so a vexoulz-ui site looks the same. A site with its own UI (the `kit` entry) now defines `--vods-tag-*` itself and no longer needs to alias `--vx-*`.
- ce6872b: Remove `AdminClient.vods()` (GET /admin/vods) and its `AdminVodRow` type from the `kit` and `app` entries: nothing used them since Manage's list moved to `vodList()` (/api/v2/vods), which returns `VodListRow`s.

### Patch Changes

- 7b350db: The dev entry's mock archive checks tag names and colors with the site's own rules (`isTagColor`, `TAG_NAME`, now in an import-free `lib/tagRules.ts` that `vodTags` re-exports) instead of a copy.
- a851f48: `SegmentTimeline.locate` finds the clip by binary search instead of scanning every clip, with the same results.

## 0.22.1

### Patch Changes

- Depends on `@vexoulz/platform-web` v0.3.1 (emote image URLs built once, `usePoll` idle on hidden tabs).
- ef4dacf: Less work during playback and sign-in: the watch timeline places its fixed marks once per timeline instead of on
  every tick, the emote menu re-renders only when it moves, 7TV's global emotes are fetched once, a synthetic VOD's
  segments reuse the emotes they've loaded, and moving progress to the account rewrites local storage once per batch
  (`LocalProgressStore.remove` takes several ids). Admin chapter and game checks share one span check.

## 0.22.0

### Minor Changes

- 48f3b92: `createVodsApp()` takes the site's own art (`art.noThumbnail`, `art.twitchGlyph`) for a VOD with no thumbnail and the Twitch mark on Manage and "Sign in with Twitch"; without it the app draws plain placeholders.

## 0.21.0

### Minor Changes

- 816147c: The admin health's `youtube` carries `connectedAt` and `refreshTokenExpiresAt`. The overview's YouTube tile shows how long the token has left ("token ends in 5 days", in the warning colour under two days), or when it was connected if Google gave no end.

## 0.20.0

### Minor Changes

- 26f15f0: The admin health's `youtube` carries the `channel` uploads go to. The overview's YouTube tile links it, says "No channel" when the connected account has none, and offers "Switch account" while connected.

## 0.19.2

### Patch Changes

- c1b7f5e: Tag colors take any site's theme tokens (`var(--k-accent)`, `oklch(from var(--k-ok) calc(l - 0.1) c h)`), not only `var(--vx-…)`, so keeki's swatches and relative colors validate. The admin mock checks the same.

## 0.19.1

### Patch Changes

- 010363b: Manage: Start a job on a VOD the archive doesn't have yet says so and links to VODs → Add from Twitch (`/manage/vods?add=<id>`), instead of the worker's bare "no VOD".

## 0.19.0

### Minor Changes

- 2863a29: New `kit` entry: the app's logic without components, styles or vexoulz-ui, and `setupVodsSite()`, for a site that draws its own pages. `VodsSite.id` is now any string. The kit also exports the quiet admin check (`quietLoginUrl`, `recall`, `remember`, `forget`, `answerOf`, `shouldCheck`).

### Patch Changes

- 3f12ba6: The tab's title goes back to the site's name when you leave a VOD, a game page or a Manage page for one without a title of its own.

## 0.18.0

### Minor Changes

- 0a056b0: The vods site moves here from vexoulz-vods, so every vods site shares it: `@vexoulz/vods-core/app` has the pages,
  the Manage dashboard, the router and `createVodsApp()`, which takes the channel config and the site's branding
  (its vexoulz-ui site id, name, Twitch link and tags), the admin API's and vexoulz-auth's URLs and the commit.
  Its styles are `@vexoulz/vods-core/app.css`. `@vexoulz/vods-core/dev` has `adminMock()`, the dev server's admin
  API. The root and `vue` entries are unchanged. `@vexoulz/ui`, `vue-router` and (for `dev`) `vite` are new
  optional peers.

### Patch Changes

- a566618: Depend on `@vexoulz/platform-web` v0.3.0, the version the sites use, instead of v0.1.1.

## 0.17.0

### Minor Changes

- a14813d: VOD lists can filter by tags (`tags`, every one of them) and by when the footage was live (`firstLiveFrom`,
  `firstLiveBefore`, `lastLiveFrom`; the archive's `firstLiveAt`/`lastLiveAt` filters).

## 0.16.0

### Minor Changes

- b5f9fd9: Seek-bar previews: `Upload.preview` (the layout of the archive's preview sheets for an upload, or null) and
  `previewFrame(upload, offset, apiBase)`, the sheet URL and tile position nearest a moment of an upload.

## 0.15.1

### Patch Changes

- b712270: Depend on `@vexoulz/platform-web` v0.1.1, the version the sites use, so they install one copy.

## 0.15.0

### Minor Changes

- 17c2efc: Chat parsing (tokens, emote sets and images, badges, modifiers) moved to `@vexoulz/platform-web`, which doomtp-web
  shares; vods-core depends on it and re-exports the same names, so imports don't change. `ChatMessage` is now
  platform-web's `ChatLine` plus `at` and `source`. Also re-exports `chatName`, `removalNote`, `ChatLine` and `NameMode`.

## 0.14.0

### Minor Changes

- 519d2bf: Synthetic VODs: merges, splits and playthroughs made of windows of other VODs.
  
  - `Vod` gains `tags`, `synthetic` (its segments), `supersededBy` and `appearsIn`; `GameUpload` gains `sourceVodId`.
  - `SegmentTimeline` plays a synthetic VOD from its sources' uploads, each source keeping its own delay and cuts. It
    and `Timeline` share the `PlayableTimeline` interface, which `WatchPlayer` now takes; a part can start and stop
    inside its video (`partStart`, `partEnd`), and back-to-back clips of one video seek instead of reloading.
  - Each `Segment` has a `stream` (0-based): the archive can send it, else a new stream starts where the source VOD
    changes. `SegmentTimeline.streams()` gives each stream's span, and `clipInStream(i)` numbers a clip's video within
    its stream (for "S1-P2" labels), and `jumps()` lists where a stream skips ahead (or back) within its VOD.
  - `useWatch` loads a synthetic VOD's sources too (`sources`, `segments`); its `timeline` is a `PlayableTimeline`.
  - `useChat({ segments })` replays each segment's source chat, limited to the segment's window, and loads that
    source's emotes. It returns `vodId`: whose chat is showing.
  - `supersededTarget(vod, t)`: where a moment of a merged or split VOD plays now; `redirectTarget(vod, t)` also
    covers `mergedInto`. `pickUploadType` takes anything with `uploads`.
  - `vodListQuery({ tag })`: lists leave tagged VODs out unless asked (`compilation`, or `*` for all).
  - `Synthetic` gains `madeAt`, `changedAt` (when what it plays last changed), `firstLiveAt` and `lastLiveAt`.
  - Progress: finished entries are kept instead of removed (only a restart near 0 removes one), so a synthetic VOD
    that grows after someone finished it can resume where the new part starts. `resumeAt(p, { duration })` gives
    that position (the saved one, or the old end of a finished entry when the VOD is now longer), and
    `resumeProgress(p, duration)` the entry with `t` moved there; `isResumable`
    takes the same `duration`, and `useProgress`'s `resume.t` is that position. `isFinished(p)` is exported, and the
    stores' `endMargin` option is deprecated (unused).

## 0.13.0

### Minor Changes

- 587f256: Bot chat from the archive: comments carry their `source` (`replay` or `bot`), and `ChatMessage` gains `login`,
  `source`, `kind`/`noticeType` (subs, raids, redemptions), `action` (/me), `bits`, `reward` and `removed` (deleted or
  timed out, with the reason). `commentsAt` and `ChatReplay` take a `source`; `ChatReplay.sources` and `useChat`'s
  `sources` say how many messages each chat has, and `useChat({ chatSource })` switches chat live (`served` is the one
  shown). `loginOf` derives a username for replay messages.

## 0.12.0

### Minor Changes

- b531498: `AccountProgressStore`: watch progress kept with the viewer's vexoulz account (vexoulz-auth's `/v1/progress`), falling
  back to the browser's `LocalProgressStore` while signed out or offline. `merge()` moves the local entries into the
  account on sign-in, newest winning per VOD, in batches of `MERGE_BATCH`.

## 0.11.0

### Minor Changes

- 41da260: `emotePage()` links a 7TV, BTTV or FFZ emote to its page on the provider's site (null for Twitch emotes). Modifiers
  now carry their emote `id`, for their image or page.

## 0.10.0

### Minor Changes

- 4e5072d: Chat tokens stack zero-width emotes and carry emote modifiers. 7TV zero-width emotes (flag on the saved set entry or
  the emote), BTTV's overlay emotes and emotes after BTTV's `z!` become `overlays` of the emote before them. BTTV modifiers
  (`w! h! v! l! r! c! p! s!`) apply to the emote after them, FFZ's (`ffzW ffzX ffzY ffzCursed`) to the emote before, as
  `modifiers` on that layer. New exports: `EmoteToken`, `EmoteLayer`, `Modifier`, `ModifierEffect`, `modifierOf`,
  `BTTV_MODIFIERS`, `FFZ_MODIFIERS`, `BTTV_OVERLAYS`.

## 0.9.0

### Minor Changes

- 53f3e5c: `youtubeThumb(url, size)`: a YouTube thumbnail at another of YouTube's sizes (`mqdefault` 320×180, `maxresdefault`
  1280×720), for showing a VOD's thumbnail sharp when it's large or on high-density screens.

## 0.8.0

### Minor Changes

- 1dfad80: `WatchPlayer` reports playback speed: a `rate` event, fed by YouTube's `onPlaybackRateChange` through `mountYouTube`
  (or `handleRate` for other players).

## 0.7.0

### Minor Changes

- 103d131: Add `boxArt(url, width)` next to `vodThumbnail`, so every site sizes Twitch box art the same way. Chat replay does less
  work per tick: each comment is converted to a message once (not all 200 on screen on every update), badges are looked
  up in a per-payload index, and the badges payload is fetched once per client instead of on every VOD.
  
  `useVods` takes `{ append: true }` for "load more" lists and returns the last `page` loaded.

## 0.6.1

### Patch Changes

- c05bf2c: Chat: seeking past the last message is an empty chat instead of an error, and legacy-route errors show their
  `msg` (it said "true").

## 0.6.0

### Minor Changes

- 4dfe149: VOD merges and splits: chapters carry `kind` (`"gap"` for the cut a merge puts between two VODs of one broadcast,
  always restricted, left out of `gamesOf`), and `Vod.mergedInto` (`{id, offset}`, from the archive's `merged_into`)
  says where a merged-away VOD's footage lives now.

## 0.5.0

### Minor Changes

- c03996a: `vodThumbnail(vod)` and `watchPath(vod, t?)`: the thumbnail and watch-page path the vods site shows for a VOD, so
  other sites linking to a VOD (the stream card on vexoulz.net) pick the same ones.

## 0.4.0

### Minor Changes

- c7e6b41: `GamePlayed` gains `seconds` and `watchableSeconds`: how long each game was streamed in total, and how much of that
  can still be watched (without chapters cut from the uploads). Both are null when the archive doesn't send them.

## 0.3.0

### Minor Changes

- ea51b48: `loadEmotes` uses the global 7TV / BTTV / FFZ sets the archive now saves with each VOD (`global_emotes`), so old chat shows the globals of that time. Rows saved before globals were kept (or whose 7TV capture failed) still get 7TV's current global set. `RawEmoteSets` gains `global_emotes`, `global_emotes_source` and `global_emotes_at`.

## 0.2.0

### Minor Changes

- ffa7254: Uses the archive API's new endpoints.
  
  - `ArchiveClient.gamesPlayed()` reads `/v1/games-played` (every game with VOD and chapter counts, latest box art).
  - The game filter is exact (`chapters[name][$eq]`); `NO_CATEGORY` finds uncategorised chapters (`chapters[gameId]=null`).
  - `loadEmotes` keeps a VOD with saved sets to those (plus 7TV's global set, from `SEVENTV_GLOBAL`), so old chat shows
    what was an emote back then. VODs without saved sets use the archive-cached current sets (`/v1/emotes/third-party`,
    new `ArchiveClient.thirdPartyEmotes()`) instead of calling BTTV / FFZ / 7TV from the browser. **Breaking:** its
    `twitchId` option and the `EMOTE_API` export are gone.
  - Emote images load from each provider's official CDN (`cdn.7tv.app`, `cdn.betterttv.net`, `cdn.frankerfacez.com`,
    `static-cdn.jtvnw.net`), which fixes 7TV emotes whose ids were migrated.
  - Chapters use the archive's `length` and `imageTemplate` when present; VODs use `duration_seconds`. Chapters with no
    Twitch category are named `NO_CATEGORY` instead of crashing name-based code.
  - `useChat` renders the messages on screen again once emotes or badges finish loading, so comments that arrive first
    (e.g. right after a seek) no longer stay plain text.

## 0.1.0

### Minor Changes

- 8324817: First release: archive API client, timeline (parts, restricted chapters, delay), YouTube player control, chat replay with emotes and badges, local watch progress, and Vue composables.
