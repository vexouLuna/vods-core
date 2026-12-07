---
"@vex/vods-core": minor
---

Manage's job page shows a live job's recording gaps (from its timeline) and answers the worker's new gap review: a live
job paused for a hole of 5 minutes or more gets Fill from the VOD / Skip its part / Keep the gap per hole, and
"Apply and resume" (`admin.gapReview`, `POST /api/v2/jobs/{id}/gap-review`). Needs twitch-archive with the gap review.
